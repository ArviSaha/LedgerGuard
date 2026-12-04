import { createHash, randomUUID } from 'node:crypto';
import type { ClientSession, Connection } from 'mongoose';
import type { TransactionAttemptContext } from '../database/transaction-runner.js';
import type { DistributedLockLease, DistributedLockManager } from '../redis/distributed-lock.js';
import {
  AppError,
  DatabaseUnavailableError,
  IdempotencyConflictError,
  LockConflictError,
  TransactionTimeoutError,
  ValidationError,
} from '../utils/errors.js';
import type { Logger } from '../utils/logger.js';
import { getIdempotencyRecordModel } from './idempotency.model.js';
import {
  DEFAULT_IDEMPOTENCY_PENDING_LEASE_MS,
  DEFAULT_IDEMPOTENCY_WINDOW_MS,
  resolveTransactionAttemptBudget,
} from './idempotency.policy.js';

function canonicalizeValue(value: unknown): unknown {
  if (value === null || typeof value !== 'object') {
    return value;
  }
  if (value instanceof Date) {
    return value.toISOString();
  }
  if (Array.isArray(value)) {
    return value.map((item) => canonicalizeValue(item));
  }
  const sorted: Record<string, unknown> = {};
  for (const key of Object.keys(value).sort()) {
    const val = (value as Record<string, unknown>)[key];
    if (val !== undefined) {
      sorted[key] = canonicalizeValue(val);
    }
  }
  return sorted;
}

/**
 * Computes a deterministic SHA-256 fingerprint for an operation scope and request payload.
 */
export function computeRequestFingerprint(scope: string, payload: unknown): string {
  const canonicalJson = JSON.stringify(canonicalizeValue({ scope, payload }));
  return createHash('sha256').update(canonicalJson).digest('hex');
}

function isMongoDuplicateKeyError(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    (err as { code?: unknown }).code === 11000
  );
}

export interface IdempotentExecutionResult<TBody> {
  replayed: boolean;
  statusCode: number;
  body: TBody;
}

export interface ExecuteIdempotentParams<TBody> {
  tenantConn: Connection;
  tenantId: string;
  scope: string;
  idempotencyKey: string;
  payloadForHash: unknown;
  lockManager: DistributedLockManager;
  lockTtlMs?: number;
  pendingLeaseMs?: number;
  transactionTimeoutMs?: number;
  acquireTimeoutMs?: number;
  logger?: Logger;
  beforeFinalizeForTest?: () => Promise<void>;
  beforeHeartbeatUpdateForTest?: (attempt: number) => Promise<void>;
  execute: (helpers: {
    idempotencyLease: DistributedLockLease;
    idempotencySignal: AbortSignal;
    attemptGeneration: number;
    pendingLeaseMs: number;
    transactionTimeoutMs: number;
    transactionLifecycle: {
      onBeforeAttemptStart: (attempt: number, context?: TransactionAttemptContext) => Promise<void>;
      onAttemptSettled: (attempt: number, committed: boolean) => void;
    };
    assertClaimActive: () => Promise<void>;
    finalizeInSession: (
      session: ClientSession,
      statusCode: number,
      body: TBody,
      resourceId: string | null
    ) => Promise<void>;
  }) => Promise<{ statusCode: number; body: TBody }>;
}

/**
 * Coordinates tenant-scoped idempotent execution using Redis distributed locks for concurrency
 * throttling and MongoDB unique constraints + lease-fenced generation claims + ACID commits as the
 * authoritative source of truth.
 */
export async function executeIdempotentOperation<TBody>({
  tenantConn,
  tenantId,
  scope,
  idempotencyKey,
  payloadForHash,
  lockManager,
  lockTtlMs = 10_000,
  pendingLeaseMs = DEFAULT_IDEMPOTENCY_PENDING_LEASE_MS,
  transactionTimeoutMs,
  acquireTimeoutMs = 15_000,
  logger,
  beforeFinalizeForTest,
  beforeHeartbeatUpdateForTest,
  execute,
}: ExecuteIdempotentParams<TBody>): Promise<IdempotentExecutionResult<TBody>> {
  const normalizedKey = idempotencyKey.trim();
  if (normalizedKey.length === 0 || normalizedKey.length > 128) {
    throw new ValidationError('Idempotency-Key header must be between 1 and 128 characters');
  }
  const resolvedBudget = resolveTransactionAttemptBudget({
    pendingLeaseMs,
    attemptTimeoutMs: transactionTimeoutMs,
    source: 'service',
  });
  const validatedPendingLeaseMs = resolvedBudget.pendingLeaseMs;
  const resolvedTxTimeoutMs = resolvedBudget.attemptTimeoutMs;

  const requestHash = computeRequestFingerprint(scope, payloadForHash);
  const IdempotencyRecord = getIdempotencyRecordModel(tenantConn);

  const inspectExistingRecord = async (): Promise<IdempotentExecutionResult<TBody> | null> => {
    const existing = await IdempotencyRecord.findOne({
      tenantId,
      scope,
      idempotencyKey: normalizedKey,
    }).lean();

    if (existing === null) {
      return null;
    }

    if (existing.requestHash !== requestHash) {
      throw new IdempotencyConflictError(
        `Idempotency-Key "${normalizedKey}" was already used with a different request payload`,
        'IDEMPOTENCY_PAYLOAD_MISMATCH'
      );
    }

    if (existing.status === 'completed' && existing.responseStatus !== null) {
      return {
        replayed: true,
        statusCode: existing.responseStatus,
        body: existing.responseBody as TBody,
      };
    }

    return null;
  };

  // Fast pre-check before touching Redis locks when an earlier identical/mismatched request is done
  const fastReplay = await inspectExistingRecord();
  if (fastReplay !== null) {
    return fastReplay;
  }

  // Hash key so lock segments are Redis-safe regardless of caller punctuation/colons
  const keyHash = createHash('sha256').update(normalizedKey).digest('hex');
  const lockScope = `idemp_${scope.replace(/[^a-zA-Z0-9_-]/g, '_')}`;

  // Coordinate concurrent callers via Redis. Redis outages surface immediately (503 REDIS_UNAVAILABLE).
  const lease = await lockManager.acquire({
    tenantId,
    scope: lockScope,
    resourceId: keyHash,
    ttlMs: lockTtlMs,
    acquireTimeoutMs,
    pollIntervalMs: 35,
    abortIf: async () => {
      const record = await IdempotencyRecord.findOne({
        tenantId,
        scope,
        idempotencyKey: normalizedKey,
      })
        .select('status requestHash')
        .lean();
      return (
        record !== null && (record.status === 'completed' || record.requestHash !== requestHash)
      );
    },
  });

  if (lease === null) {
    const postWaitReplay = await inspectExistingRecord();
    if (postWaitReplay !== null) {
      return postWaitReplay;
    }
    throw new IdempotencyConflictError(
      `Operation for Idempotency-Key "${normalizedKey}" is currently in progress`,
      'IDEMPOTENCY_IN_PROGRESS'
    );
  }

  let executionToken: string | null = null;
  let attemptGeneration = 0;
  let inActiveMongoTransaction = false;
  let usesTransactionLifecycle = false;
  let activeAttemptSignal: AbortSignal | null = null;
  let finalizedCurrentAttempt = false;
  let committedOperation = false;
  let heartbeatActive = true;
  let renewing = false;
  let heartbeatAttempt = 0;
  let inFlightHeartbeat: Promise<void> | null = null;
  let inFlightMongoHeartbeatWrite: Promise<unknown> | null = null;

  const ownershipAbortController = new AbortController();
  const combinedOwnershipSignal = AbortSignal.any([
    lease.signal,
    ownershipAbortController.signal,
  ]);

  const abortOwnership = (reason: AppError): void => {
    if (!ownershipAbortController.signal.aborted) {
      ownershipAbortController.abort(reason);
    }
  };

  // Renew Redis lease & monitor claim ownership while running:
  // - Outside active MongoDB transactions (lock-contention waits, retry backoff): extend pendingExpiresAt in MongoDB.
  // - Inside active MongoDB snapshot transactions: suspend MongoDB writes (preventing WiredTiger WriteConflict)
  //   while continuing Redis lock renewal, local expiry watchdog, and read-only claim existence checks.
  const heartbeatIntervalMs = Math.max(
    25,
    Math.floor(Math.min(lease.ttlMs, validatedPendingLeaseMs) / 3)
  );
  const renewTimer = setInterval(() => {
    if (!heartbeatActive || renewing || combinedOwnershipSignal.aborted) {
      return;
    }
    renewing = true;
    heartbeatAttempt += 1;
    const tickAttempt = heartbeatAttempt;

    const runTick = async (): Promise<void> => {
      try {
        if (!heartbeatActive) {
          return;
        }

        if (lease.isLocallyExpired()) {
          await lease.verifyOwnership().catch(() => false);
          const expiredErr =
            lease.ownershipLossReason ??
            new LockConflictError(
              `Distributed lock lease "${lease.key}" expired locally during idempotency execution`,
              'LOCK_OWNERSHIP_LOST'
            );
          abortOwnership(expiredErr);
          logger?.warn('Local Redis lease expired during active idempotency execution', {
            scope,
            key: lease.key,
            code: expiredErr.code,
          });
          return;
        }

        const redisOk = await lease.renew();
        if (!redisOk) {
          const lostErr = new LockConflictError(
            `Distributed lock lease "${lease.key}" lost during active operation renewal`,
            'LOCK_OWNERSHIP_LOST'
          );
          abortOwnership(lostErr);
          logger?.warn('Redis lock lease lost during active operation renewal', {
            scope,
            key: lease.key,
          });
          return;
        }

        if (!heartbeatActive) {
          return;
        }

        if (executionToken !== null && attemptGeneration >= 1) {
          if (beforeHeartbeatUpdateForTest !== undefined) {
            await beforeHeartbeatUpdateForTest(tickAttempt);
          }

          if (!heartbeatActive) {
            return;
          }

          let claimStillPending = false;
          if (inActiveMongoTransaction) {
            // Read-only ownership verification avoids advancing WiredTiger MVCC write timestamp
            // on IdempotencyRecord while an ACID snapshot transaction is open.
            const existsPending = await IdempotencyRecord.exists({
              tenantId,
              scope,
              idempotencyKey: normalizedKey,
              executionToken,
              attemptGeneration,
              status: 'pending',
            });
            claimStillPending = existsPending !== null;
          } else {
            const writePromise = IdempotencyRecord.updateOne(
              {
                tenantId,
                scope,
                idempotencyKey: normalizedKey,
                executionToken,
                attemptGeneration,
                status: 'pending',
              },
              {
                $set: {
                  pendingExpiresAt: new Date(Date.now() + validatedPendingLeaseMs),
                },
              }
            ).exec();
            inFlightMongoHeartbeatWrite = writePromise;
            try {
              const updateRes = await writePromise;
              claimStillPending = updateRes.matchedCount > 0;
            } finally {
              if (inFlightMongoHeartbeatWrite === writePromise) {
                inFlightMongoHeartbeatWrite = null;
              }
            }
          }

          if (!claimStillPending && heartbeatActive && !committedOperation) {
            const committedSelf = await IdempotencyRecord.exists({
              tenantId,
              scope,
              idempotencyKey: normalizedKey,
              executionToken,
              attemptGeneration,
              status: 'completed',
            });
            if (committedSelf === null) {
              const ownershipErr = new IdempotencyConflictError(
                'Idempotency claim ownership was lost or reclaimed during heartbeat',
                'IDEMPOTENCY_OWNERSHIP_LOST'
              );
              abortOwnership(ownershipErr);
              logger?.warn('Idempotency heartbeat detected missing/reclaimed pending claim', {
                tenantId,
                scope,
                attemptGeneration,
              });
            }
          }
        }
      } catch (err: unknown) {
        const mappedErr =
          err instanceof AppError
            ? err
            : new DatabaseUnavailableError(
                'Failed to renew idempotency pending-claim heartbeat in MongoDB',
                err
              );
        abortOwnership(mappedErr);
        logger?.error('Error renewing idempotency Redis lock or pending lease heartbeat', {
          scope,
          error: mappedErr.message,
        });
      } finally {
        renewing = false;
        if (inFlightHeartbeat === tickPromise) {
          inFlightHeartbeat = null;
        }
      }
    };

    const tickPromise = runTick().catch(() => undefined);
    inFlightHeartbeat = tickPromise;
  }, heartbeatIntervalMs);
  renewTimer.unref();

  const stopHeartbeat = async (): Promise<void> => {
    heartbeatActive = false;
    clearInterval(renewTimer);
    if (inFlightHeartbeat !== null) {
      await inFlightHeartbeat;
    }
  };

  try {
    // Re-check MongoDB under lock before claiming
    const lockedReplay = await inspectExistingRecord();
    if (lockedReplay !== null) {
      return lockedReplay;
    }

    const candidateToken = randomUUID();
    const now = new Date();
    const pendingExpiresAt = new Date(now.getTime() + validatedPendingLeaseMs);
    const expiresAt = new Date(now.getTime() + DEFAULT_IDEMPOTENCY_WINDOW_MS);

    try {
      const created = await IdempotencyRecord.create({
        tenantId,
        scope,
        idempotencyKey: normalizedKey,
        requestHash,
        status: 'pending',
        executionToken: candidateToken,
        attemptGeneration: 1,
        pendingExpiresAt,
        lastRecoveredAt: null,
        responseStatus: null,
        responseBody: null,
        resourceId: null,
        expiresAt,
      });
      executionToken = created.executionToken;
      attemptGeneration = created.attemptGeneration;
    } catch (createErr: unknown) {
      if (!isMongoDuplicateKeyError(createErr)) {
        throw createErr;
      }

      const dupReplay = await inspectExistingRecord();
      if (dupReplay !== null) {
        return dupReplay;
      }

      // Attempt atomic crash recovery if an abandoned pending lease has expired
      const recoverNow = new Date();
      const reclaimed = await IdempotencyRecord.findOneAndUpdate(
        {
          tenantId,
          scope,
          idempotencyKey: normalizedKey,
          requestHash,
          status: 'pending',
          pendingExpiresAt: { $lte: recoverNow },
        },
        {
          $set: {
            executionToken: candidateToken,
            pendingExpiresAt: new Date(recoverNow.getTime() + validatedPendingLeaseMs),
            lastRecoveredAt: recoverNow,
          },
          $inc: {
            attemptGeneration: 1,
          },
        },
        { new: true }
      );

      if (reclaimed !== null) {
        executionToken = reclaimed.executionToken;
        attemptGeneration = reclaimed.attemptGeneration;
        logger?.warn('Reclaimed stale pending idempotency claim after expired lease', {
          tenantId,
          scope,
          attemptGeneration,
        });
      } else {
        const postRaceReplay = await inspectExistingRecord();
        if (postRaceReplay !== null) {
          return postRaceReplay;
        }
        throw new IdempotencyConflictError(
          `Operation for Idempotency-Key "${normalizedKey}" is already in progress`,
          'IDEMPOTENCY_IN_PROGRESS'
        );
      }
    }

    const tokenForRun = executionToken;
    const generationForRun = attemptGeneration;

    const throwIfOwnershipAborted = (): void => {
      if (!combinedOwnershipSignal.aborted) {
        return;
      }
      const reason: unknown = combinedOwnershipSignal.reason;
      if (reason instanceof Error) {
        throw reason;
      }
      throw new IdempotencyConflictError(
        'Idempotency ownership signal aborted before completion',
        'IDEMPOTENCY_OWNERSHIP_LOST'
      );
    };

    const throwIfAttemptInvalid = (): void => {
      if (activeAttemptSignal?.aborted) {
        const reason: unknown = activeAttemptSignal.reason;
        if (reason instanceof Error) {
          throw reason;
        }
        throw new TransactionTimeoutError(
          'MongoDB transaction attempt exceeded permitted execution deadline',
          'TRANSACTION_TIMEOUT'
        );
      }
      if (usesTransactionLifecycle && !inActiveMongoTransaction) {
        throw new TransactionTimeoutError(
          'Transaction attempt is no longer active; idempotency claim cannot finalize',
          'TRANSACTION_DEADLINE_EXCEEDED'
        );
      }
    };

    const assertClaimActive = async (): Promise<void> => {
      throwIfOwnershipAborted();
      throwIfAttemptInvalid();
      await lease.assertValid();

      const stillActive = await IdempotencyRecord.exists({
        tenantId,
        scope,
        idempotencyKey: normalizedKey,
        executionToken: tokenForRun,
        attemptGeneration: generationForRun,
        status: 'pending',
      });
      if (stillActive === null) {
        throw new IdempotencyConflictError(
          'Idempotency claim ownership was lost or reclaimed by another worker',
          'IDEMPOTENCY_OWNERSHIP_LOST'
        );
      }
    };

    const finalizeInSession = async (
      session: ClientSession,
      statusCode: number,
      body: TBody,
      resourceId: string | null
    ): Promise<void> => {
      // Never finalize if heartbeat, Redis coordination ownership, or attempt deadline expired
      throwIfOwnershipAborted();
      throwIfAttemptInvalid();
      await lease.assertValid();

      if (beforeFinalizeForTest !== undefined) {
        await beforeFinalizeForTest();
      }

      throwIfOwnershipAborted();
      throwIfAttemptInvalid();
      await lease.assertValid();

      // Fence finalization to exact executionToken + attemptGeneration + pending status
      const updated = await IdempotencyRecord.findOneAndUpdate(
        {
          tenantId,
          scope,
          idempotencyKey: normalizedKey,
          executionToken: tokenForRun,
          attemptGeneration: generationForRun,
          status: 'pending',
        },
        {
          $set: {
            status: 'completed',
            responseStatus: statusCode,
            responseBody: body,
            resourceId,
          },
        },
        { session, new: true }
      );

      if (updated === null) {
        throw new IdempotencyConflictError(
          'Idempotency claim ownership was lost or reclaimed by another worker',
          'IDEMPOTENCY_OWNERSHIP_LOST'
        );
      }
      finalizedCurrentAttempt = true;
    };

    const transactionLifecycle = {
      onBeforeAttemptStart: async (
        _attempt: number,
        context?: TransactionAttemptContext
      ): Promise<void> => {
        usesTransactionLifecycle = true;
        finalizedCurrentAttempt = false;
        committedOperation = false;
        if (context?.abortSignal.aborted) {
          const reason: unknown = context.abortSignal.reason;
          throw reason instanceof Error
            ? reason
            : new TransactionTimeoutError(
                'MongoDB transaction attempt exceeded permitted execution deadline',
                'TRANSACTION_TIMEOUT'
              );
        }
        activeAttemptSignal = context?.abortSignal ?? null;
        throwIfOwnershipAborted();
        await lease.assertValid();

        // Pause heartbeat DB writes BEFORE waiting on any in-flight write, so no non-session
        // write timestamp can land after this attempt's snapshot timestamp T0 begins.
        inActiveMongoTransaction = true;
        try {
          if (inFlightMongoHeartbeatWrite !== null) {
            await inFlightMongoHeartbeatWrite.catch(() => undefined);
          }
          const preTxRefresh = await IdempotencyRecord.updateOne(
            {
              tenantId,
              scope,
              idempotencyKey: normalizedKey,
              executionToken: tokenForRun,
              attemptGeneration: generationForRun,
              status: 'pending',
            },
            {
              $set: {
                pendingExpiresAt: new Date(Date.now() + validatedPendingLeaseMs),
              },
            }
          );
          if (preTxRefresh.matchedCount === 0) {
            throw new IdempotencyConflictError(
              'Idempotency claim ownership was lost or reclaimed before transaction attempt',
              'IDEMPOTENCY_OWNERSHIP_LOST'
            );
          }
        } catch (err: unknown) {
          inActiveMongoTransaction = false;
          activeAttemptSignal = null;
          throw err;
        }
      },
      onAttemptSettled: (_attempt: number, committed: boolean): void => {
        inActiveMongoTransaction = false;
        activeAttemptSignal = null;
        if (committed && finalizedCurrentAttempt) {
          committedOperation = true;
        } else {
          finalizedCurrentAttempt = false;
          committedOperation = false;
        }
      },
    };

    const output = await execute({
      idempotencyLease: lease,
      idempotencySignal: combinedOwnershipSignal,
      attemptGeneration: generationForRun,
      pendingLeaseMs: validatedPendingLeaseMs,
      transactionTimeoutMs: resolvedTxTimeoutMs,
      transactionLifecycle,
      assertClaimActive,
      finalizeInSession,
    });

    await stopHeartbeat();

    const isProperlyFinalized = usesTransactionLifecycle
      ? committedOperation
      : finalizedCurrentAttempt;

    if (!isProperlyFinalized) {
      throw new IdempotencyConflictError(
        'Idempotent handler completed without finalizing and committing record inside ACID session',
        'IDEMPOTENCY_OWNERSHIP_LOST'
      );
    }

    return {
      replayed: false,
      statusCode: output.statusCode,
      body: output.body,
    };
  } catch (err: unknown) {
    await stopHeartbeat();
    if (executionToken !== null && attemptGeneration >= 1) {
      await IdempotencyRecord.deleteOne({
        tenantId,
        scope,
        idempotencyKey: normalizedKey,
        executionToken,
        attemptGeneration,
        status: 'pending',
      }).catch((cleanupErr: unknown) => {
        logger?.error('Failed to release pending idempotency claim after aborted attempt', {
          scope,
          error: cleanupErr instanceof Error ? cleanupErr.message : String(cleanupErr),
        });
      });
    }
    throw err;
  } finally {
    await stopHeartbeat();
    try {
      await lease.release();
    } catch (releaseErr: unknown) {
      logger?.warn('Redis lock release error after idempotency execution', {
        key: lease.key,
        error: releaseErr instanceof Error ? releaseErr.message : String(releaseErr),
      });
    }
  }
}
