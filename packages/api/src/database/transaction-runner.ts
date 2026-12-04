import mongoose, { type ClientSession, type Connection } from 'mongoose';
import {
  AppError,
  DatabaseUnavailableError,
  LockConflictError,
  TransactionTimeoutError,
  ValidationError,
} from '../utils/errors.js';
import type { Logger } from '../utils/logger.js';

export interface TransactionAttemptContext {
  attempt: number;
  abortSignal: AbortSignal;
  deadlineAtMs: number | null;
  attemptTimeoutMs: number | null;
  remainingTimeMs: () => number | null;
  assertWithinDeadline: (stage: string) => void;
}

export interface MongoTransactionOptions {
  logger?: Logger;
  maxTransientRetries?: number;
  abortSignal?: AbortSignal;
  attemptTimeoutMs?: number;
  retryBaseDelayMs?: number;
  onBeforeAttemptStart?: (attempt: number, context: TransactionAttemptContext) => Promise<void>;
  onAttemptSettled?: (attempt: number, committed: boolean) => void;
}

function sleep(ms: number, abortSignal?: AbortSignal): Promise<void> {
  if (abortSignal?.aborted) {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    const onAbort = (): void => {
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(() => {
      abortSignal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    timer.unref();
    abortSignal?.addEventListener('abort', onAbort, { once: true });
  });
}

function resolveAbortError(abortSignal: AbortSignal, stage: string): Error {
  const reason: unknown = abortSignal.reason;
  if (reason instanceof AppError) {
    return reason;
  }
  if (reason instanceof Error) {
    return new LockConflictError(
      `MongoDB transaction aborted before ${stage}: ${reason.message}`,
      'LOCK_OWNERSHIP_LOST'
    );
  }
  return new LockConflictError(
    `MongoDB transaction cancelled before ${stage} due to lost lock ownership`,
    'LOCK_OWNERSHIP_LOST'
  );
}

function throwIfAborted(abortSignal: AbortSignal | undefined, stage: string): void {
  if (abortSignal === undefined || !abortSignal.aborted) {
    return;
  }
  throw resolveAbortError(abortSignal, stage);
}

function raceWithAbort<T>(
  promise: Promise<T>,
  abortSignal: AbortSignal | undefined,
  stage: string
): Promise<T> {
  if (abortSignal === undefined) {
    return promise;
  }
  if (abortSignal.aborted) {
    return Promise.reject(resolveAbortError(abortSignal, stage));
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = (): void => {
      reject(resolveAbortError(abortSignal, stage));
    };
    abortSignal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (value) => {
        abortSignal.removeEventListener('abort', onAbort);
        resolve(value);
      },
      (err: unknown) => {
        abortSignal.removeEventListener('abort', onAbort);
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    );
  });
}

function hasMongoErrorLabel(err: unknown, label: string): boolean {
  if (typeof err !== 'object' || err === null) {
    return false;
  }
  const candidate = err as { hasErrorLabel?: (name: string) => boolean; errorLabels?: unknown };
  if (typeof candidate.hasErrorLabel === 'function') {
    return candidate.hasErrorLabel(label);
  }
  return Array.isArray(candidate.errorLabels) && candidate.errorLabels.includes(label);
}

/**
 * Verifies on the target connection itself that the MongoDB topology supports multi-document ACID transactions.
 */
export async function assertConnectionSupportsTransactions(conn: Connection): Promise<void> {
  if (conn.readyState !== mongoose.ConnectionStates.connected || conn.db === undefined) {
    throw new DatabaseUnavailableError(
      'Tenant database connection is not established for ACID transaction execution'
    );
  }

  const hello = await conn.db.admin().command({ hello: 1 });
  const isReplicaSet = typeof hello['setName'] === 'string' && hello['setName'].length > 0;
  const isMongos = hello['msg'] === 'isdbgrid';

  if (!isReplicaSet && !isMongos) {
    throw new AppError(
      503,
      'TRANSACTIONS_UNSUPPORTED',
      'MongoDB deployment topology does not support multi-document ACID transactions (replica set or mongos required)'
    );
  }
}

/**
 * Shared ACID session executor supporting snapshot read/write transactions and read-only snapshot
 * queries with TransientTransactionError retry, UnknownTransactionCommitResult safety, and AbortSignal checks.
 */
async function executeSessionTransaction<T>(
  conn: Connection,
  operationName: string,
  readOnlySnapshot: boolean,
  fn: (session: ClientSession, context: TransactionAttemptContext) => Promise<T>,
  options?: MongoTransactionOptions
): Promise<T> {
  const attemptTimeoutMs = options?.attemptTimeoutMs;
  if (
    attemptTimeoutMs !== undefined &&
    (!Number.isSafeInteger(attemptTimeoutMs) || attemptTimeoutMs < 20)
  ) {
    throw new ValidationError('MongoDB transaction attemptTimeoutMs must be a safe integer >= 20ms');
  }

  await assertConnectionSupportsTransactions(conn);

  const maxRetries = options?.maxTransientRetries ?? 3;
  const baseDelayMs = options?.retryBaseDelayMs ?? 20;
  const ownershipSignal = options?.abortSignal;
  const logger = options?.logger;
  const session = await conn.startSession();

  try {
    for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
      // Check ownership cancellation BEFORE starting attempt / retry
      throwIfAborted(ownershipSignal, attempt === 0 ? 'transaction_start' : 'transient_retry');

      const attemptStartedAtMs = Date.now();
      const deadlineAtMs =
        attemptTimeoutMs !== undefined ? attemptStartedAtMs + attemptTimeoutMs : null;
      const attemptDeadlineController =
        attemptTimeoutMs !== undefined ? new AbortController() : null;
      let attemptTimer: ReturnType<typeof setTimeout> | null = null;

      const clearAttemptTimer = (): void => {
        if (attemptTimer !== null) {
          clearTimeout(attemptTimer);
          attemptTimer = null;
        }
      };

      if (attemptDeadlineController !== null && attemptTimeoutMs !== undefined) {
        attemptTimer = setTimeout(() => {
          attemptTimer = null;
          attemptDeadlineController.abort(
            new TransactionTimeoutError(
              `MongoDB transaction "${operationName}" exceeded attempt deadline (${attemptTimeoutMs}ms)`,
              'TRANSACTION_TIMEOUT'
            )
          );
        }, attemptTimeoutMs);
        attemptTimer.unref();
      }

      const attemptSignal =
        attemptDeadlineController !== null
          ? ownershipSignal !== undefined
            ? AbortSignal.any([ownershipSignal, attemptDeadlineController.signal])
            : attemptDeadlineController.signal
          : ownershipSignal;

      const fallbackSignal =
        attemptSignal ?? attemptDeadlineController?.signal ?? new AbortController().signal;

      const attemptContext: TransactionAttemptContext = {
        attempt,
        abortSignal: fallbackSignal,
        deadlineAtMs,
        attemptTimeoutMs: attemptTimeoutMs ?? null,
        remainingTimeMs: () => {
          if (deadlineAtMs === null) {
            return null;
          }
          return Math.max(0, deadlineAtMs - Date.now());
        },
        assertWithinDeadline: (stage: string) => {
          throwIfAborted(attemptSignal, stage);
          if (deadlineAtMs !== null && Date.now() >= deadlineAtMs) {
            const timeoutErr = new TransactionTimeoutError(
              `MongoDB transaction "${operationName}" exceeded attempt deadline (${attemptTimeoutMs}ms) before ${stage}`,
              'TRANSACTION_DEADLINE_EXCEEDED'
            );
            if (attemptDeadlineController !== null && !attemptDeadlineController.signal.aborted) {
              attemptDeadlineController.abort(timeoutErr);
            }
            throw timeoutErr;
          }
        },
      };

      try {
        if (options?.onBeforeAttemptStart !== undefined) {
          const beforeStartPromise = options.onBeforeAttemptStart(attempt, attemptContext);
          void beforeStartPromise.catch(() => undefined);
          await raceWithAbort(beforeStartPromise, attemptSignal, 'pre_transaction_start');
        }

        attemptContext.assertWithinDeadline('transaction_start');

        session.startTransaction(
          readOnlySnapshot
            ? { readConcern: { level: 'snapshot' } }
            : { readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' } }
        );

        // Check cancellation & deadline BEFORE executing transactional work
        attemptContext.assertWithinDeadline('transaction_work');

        const workPromise = fn(session, attemptContext);
        // Prevent UnhandledPromiseRejection if slow work resolves/rejects after timeout abort
        void workPromise.catch(() => undefined);
        const result = await raceWithAbort(workPromise, attemptSignal, 'transaction_work');

        // Check cancellation & deadline BEFORE sending commit to MongoDB
        attemptContext.assertWithinDeadline('transaction_commit');

        // Disarm the application work timer before commit so UnknownTransactionCommitResult
        // retries can resolve an ambiguous wire commit instead of blindly aborting it.
        clearAttemptTimer();

        // Separate commit retry loop handles UnknownTransactionCommitResult ONLY by retrying
        // commitTransaction() — NEVER rerunning fn(session) when commit outcome is uncertain.
        for (let commitAttempt = 0; commitAttempt <= maxRetries; commitAttempt += 1) {
          try {
            await session.commitTransaction();
            options?.onAttemptSettled?.(attempt, true);
            return result;
          } catch (commitErr: unknown) {
            if (
              hasMongoErrorLabel(commitErr, 'UnknownTransactionCommitResult') &&
              commitAttempt < maxRetries
            ) {
              logger?.warn('Retrying MongoDB commit on UnknownTransactionCommitResult', {
                operationName,
                commitAttempt: commitAttempt + 1,
              });
              await sleep(baseDelayMs * (commitAttempt + 1));
              continue;
            }
            throw commitErr;
          }
        }
      } catch (err: unknown) {
        clearAttemptTimer();
        if (session.inTransaction()) {
          await session.abortTransaction().catch((abortErr: unknown) => {
            logger?.error('Error aborting failed MongoDB transaction', {
              operationName,
              error: abortErr instanceof Error ? abortErr.message : String(abortErr),
            });
          });
        }
        options?.onAttemptSettled?.(attempt, false);

        // If ownership/cancellation triggered, do not retry even if error had a transient label
        throwIfAborted(ownershipSignal, 'post_abort');

        // Timed-out attempts must abort cleanly and MUST NOT retry under TransientTransactionError
        if (attemptDeadlineController !== null && attemptDeadlineController.signal.aborted) {
          throw resolveAbortError(attemptDeadlineController.signal, 'post_abort');
        }
        if (err instanceof TransactionTimeoutError) {
          throw err;
        }

        if (hasMongoErrorLabel(err, 'TransientTransactionError') && attempt < maxRetries) {
          logger?.warn('Retrying MongoDB transaction on TransientTransactionError', {
            operationName,
            attempt: attempt + 1,
            maxRetries,
          });
          await sleep(baseDelayMs * (attempt + 1), ownershipSignal);
          throwIfAborted(ownershipSignal, 'post_backoff_retry');
          continue;
        }

        throw err;
      } finally {
        clearAttemptTimer();
      }
    }

    throw new DatabaseUnavailableError(
      `MongoDB transaction "${operationName}" exhausted maximum retry attempts`
    );
  } finally {
    await session.endSession().catch((endErr: unknown) => {
      logger?.error('Error closing MongoDB session cleanly', {
        operationName,
        error: endErr instanceof Error ? endErr.message : String(endErr),
      });
    });
  }
}

/**
 * Executes an atomic multi-document write operation inside a Mongoose ClientSession transaction.
 */
export async function runInMongoTransaction<T>(
  conn: Connection,
  operationName: string,
  fn: (session: ClientSession, context: TransactionAttemptContext) => Promise<T>,
  options?: MongoTransactionOptions
): Promise<T> {
  return executeSessionTransaction(conn, operationName, false, fn, options);
}

/**
 * Executes read queries inside a consistent MongoDB snapshot ClientSession without writing records.
 */
export async function runInMongoReadSnapshot<T>(
  conn: Connection,
  operationName: string,
  fn: (session: ClientSession, context: TransactionAttemptContext) => Promise<T>,
  options?: MongoTransactionOptions
): Promise<T> {
  return executeSessionTransaction(conn, operationName, true, fn, options);
}
