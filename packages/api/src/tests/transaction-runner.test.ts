import mongoose, { type ClientSession, type Connection } from 'mongoose';
import { describe, expect, it } from 'vitest';
import { runInMongoReadSnapshot, runInMongoTransaction } from '../database/transaction-runner.js';
import { LockConflictError, TransactionTimeoutError } from '../utils/errors.js';
import { createLogger } from '../utils/logger.js';

function createDeferred<T = void>(): {
  promise: Promise<T>;
  resolve: (value: T | PromiseLike<T>) => void;
  reject: (reason?: unknown) => void;
} {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

interface FakeSessionControls {
  conn: Connection;
  counts: {
    startTransaction: number;
    commitTransaction: number;
    abortTransaction: number;
    endSession: number;
  };
}

function createLabeledMongoError(message: string, labels: string[]): Error {
  const err = new Error(message) as Error & {
    errorLabels: string[];
    hasErrorLabel: (label: string) => boolean;
  };
  err.errorLabels = labels;
  err.hasErrorLabel = (target: string) => labels.includes(target);
  return err;
}

function createFakeReplicaConnection(handlers: {
  onCommit: (attempt: number) => Promise<void>;
}): FakeSessionControls {
  const counts = {
    startTransaction: 0,
    commitTransaction: 0,
    abortTransaction: 0,
    endSession: 0,
  };

  let active = false;

  const fakeSession = {
    inTransaction: (): boolean => active,
    startTransaction: (): void => {
      counts.startTransaction += 1;
      active = true;
    },
    commitTransaction: async (): Promise<void> => {
      counts.commitTransaction += 1;
      const attempt = counts.commitTransaction;
      await handlers.onCommit(attempt);
      active = false;
    },
    abortTransaction: (): Promise<void> => {
      counts.abortTransaction += 1;
      active = false;
      return Promise.resolve();
    },
    endSession: (): Promise<void> => {
      counts.endSession += 1;
      return Promise.resolve();
    },
  } as unknown as ClientSession;

  const fakeConn = {
    readyState: mongoose.ConnectionStates.connected,
    db: {
      admin: () => ({
        command: (): Promise<Record<string, unknown>> =>
          Promise.resolve({ setName: 'mockReplicaSet', ok: 1 }),
      }),
    },
    startSession: (): Promise<ClientSession> => Promise.resolve(fakeSession),
  } as unknown as Connection;

  return { conn: fakeConn, counts };
}

describe('Transaction Runner — Retry Safety, Uncertain Commit Handling & AbortSignal Cancellation', () => {
  const logger = createLogger('error', true);

  it('Critical Test #4 (Unit Fault Injection): retries TransientTransactionError and closes session cleanly', async () => {
    const fake = createFakeReplicaConnection({
      onCommit: () => Promise.resolve(),
    });

    let workAttempts = 0;
    const result = await runInMongoTransaction(
      fake.conn,
      'transient-retry-test',
      () => {
        workAttempts += 1;
        if (workAttempts < 3) {
          return Promise.reject(
            createLabeledMongoError(`WriteConflict #${workAttempts}`, ['TransientTransactionError'])
          );
        }
        return Promise.resolve('committed-on-attempt-3');
      },
      { logger, maxTransientRetries: 3, retryBaseDelayMs: 5 }
    );

    expect(result).toBe('committed-on-attempt-3');
    expect(workAttempts).toBe(3);
    expect(fake.counts.startTransaction).toBe(3);
    expect(fake.counts.abortTransaction).toBe(2);
    expect(fake.counts.commitTransaction).toBe(1);
    expect(fake.counts.endSession).toBe(1);
  });

  it('Critical Test #5 (Unit Fault Injection): retries commit on UnknownTransactionCommitResult WITHOUT rerunning financial work', async () => {
    const fake = createFakeReplicaConnection({
      onCommit: (attempt) => {
        if (attempt < 3) {
          return Promise.reject(
            createLabeledMongoError(`Unknown commit #${attempt}`, ['UnknownTransactionCommitResult'])
          );
        }
        return Promise.resolve();
      },
    });

    let workExecutions = 0;
    const result = await runInMongoTransaction(
      fake.conn,
      'unknown-commit-test',
      () => {
        workExecutions += 1;
        return Promise.resolve({ journalId: 'j-123' });
      },
      { logger, maxTransientRetries: 3, retryBaseDelayMs: 5 }
    );

    expect(result).toEqual({ journalId: 'j-123' });
    // CRITICAL INVARIANT: work function executed ONCE even though commitTransaction retried 3 times
    expect(workExecutions).toBe(1);
    expect(fake.counts.startTransaction).toBe(1);
    expect(fake.counts.abortTransaction).toBe(0);
    expect(fake.counts.commitTransaction).toBe(3);
    expect(fake.counts.endSession).toBe(1);
  });

  it('Critical Test #6 (Unit Fault Injection): respects AbortSignal cancellation before retry, before work, and before commit', async () => {
    // Case A: Already aborted signal prevents starting transaction work
    const preAborted = new AbortController();
    preAborted.abort(new LockConflictError('Lease expired beforehand', 'LOCK_OWNERSHIP_LOST'));
    const fakeA = createFakeReplicaConnection({ onCommit: () => Promise.resolve() });

    let preAbortWorkCount = 0;
    await expect(
      runInMongoTransaction(
        fakeA.conn,
        'pre-abort',
        () => {
          preAbortWorkCount += 1;
          return Promise.resolve('never');
        },
        { logger, abortSignal: preAborted.signal, retryBaseDelayMs: 5 }
      )
    ).rejects.toThrowError(LockConflictError);
    expect(preAbortWorkCount).toBe(0);
    expect(fakeA.counts.startTransaction).toBe(0);
    expect(fakeA.counts.endSession).toBe(1);

    // Case B: Signal aborts inside work before commit -> aborts transaction and never calls commitTransaction
    const commitAborted = new AbortController();
    const fakeB = createFakeReplicaConnection({ onCommit: () => Promise.resolve() });

    await expect(
      runInMongoTransaction(
        fakeB.conn,
        'commit-abort',
        () => {
          commitAborted.abort(new LockConflictError('Lease lost before commit', 'LOCK_OWNERSHIP_LOST'));
          return Promise.resolve('should-not-commit');
        },
        { logger, abortSignal: commitAborted.signal, retryBaseDelayMs: 5 }
      )
    ).rejects.toThrowError(LockConflictError);
    expect(fakeB.counts.abortTransaction).toBe(1);
    expect(fakeB.counts.commitTransaction).toBe(0);
    expect(fakeB.counts.endSession).toBe(1);

    // Case C: Signal aborts after TransientTransactionError -> suppresses retry loop immediately
    const retryAborted = new AbortController();
    const fakeC = createFakeReplicaConnection({ onCommit: () => Promise.resolve() });
    let retryWorkAttempts = 0;

    await expect(
      runInMongoTransaction(
        fakeC.conn,
        'retry-abort',
        () => {
          retryWorkAttempts += 1;
          retryAborted.abort(new LockConflictError('Lost lock on transient fault', 'LOCK_OWNERSHIP_LOST'));
          return Promise.reject(
            createLabeledMongoError('WriteConflict during stall', ['TransientTransactionError'])
          );
        },
        { logger, abortSignal: retryAborted.signal, maxTransientRetries: 3, retryBaseDelayMs: 5 }
      )
    ).rejects.toThrowError(LockConflictError);
    expect(retryWorkAttempts).toBe(1);
    expect(fakeC.counts.startTransaction).toBe(1);
    expect(fakeC.counts.abortTransaction).toBe(1);
    expect(fakeC.counts.commitTransaction).toBe(0);
    expect(fakeC.counts.endSession).toBe(1);
  });

  it('Phase 3B.2: interrupts transient retry backoff immediately on AbortSignal and supports snapshot reads', async () => {
    const midBackoffController = new AbortController();
    const fakeD = createFakeReplicaConnection({ onCommit: () => Promise.resolve() });
    let attempts = 0;

    setTimeout(() => {
      midBackoffController.abort(new LockConflictError('Heartbeat failed during backoff', 'LOCK_OWNERSHIP_LOST'));
    }, 30);

    const startedAt = Date.now();
    await expect(
      runInMongoTransaction(
        fakeD.conn,
        'backoff-abort-test',
        () => {
          attempts += 1;
          return Promise.reject(
            createLabeledMongoError('Transient conflict', ['TransientTransactionError'])
          );
        },
        {
          logger,
          abortSignal: midBackoffController.signal,
          maxTransientRetries: 3,
          retryBaseDelayMs: 5000,
        }
      )
    ).rejects.toThrowError(LockConflictError);

    expect(Date.now() - startedAt).toBeLessThan(1500);
    expect(attempts).toBe(1);
    expect(fakeD.counts.endSession).toBe(1);

    const fakeSnap = createFakeReplicaConnection({ onCommit: () => Promise.resolve() });
    const snapValue = await runInMongoReadSnapshot(
      fakeSnap.conn,
      'snapshot-read-test',
      () => Promise.resolve({ consistent: true }),
      { logger }
    );
    expect(snapValue).toEqual({ consistent: true });
    expect(fakeSnap.counts.startTransaction).toBe(1);
    expect(fakeSnap.counts.commitTransaction).toBe(1);
    expect(fakeSnap.counts.endSession).toBe(1);
  });

  it('Phase 3B.4 Task 2: enforces per-attempt deadline across hung work, refreshes budget on TransientTransactionError, and preserves UnknownTransactionCommitResult commit retries', async () => {
    // 1. Hung transaction work is aborted deterministically at attemptTimeoutMs without calling commitTransaction
    const fakeHung = createFakeReplicaConnection({ onCommit: () => Promise.resolve() });
    const hungStarted = createDeferred<void>();
    const neverSettled = createDeferred<string>();
    const onSettledCalls: Array<{ attempt: number; committed: boolean }> = [];

    await expect(
      runInMongoTransaction(
        fakeHung.conn,
        'hung-deadline-test',
        async (_session, ctx) => {
          expect(ctx.attemptTimeoutMs).toBe(60);
          expect(ctx.remainingTimeMs()).toBeGreaterThan(0);
          hungStarted.resolve();
          return neverSettled.promise;
        },
        {
          logger,
          attemptTimeoutMs: 60,
          maxTransientRetries: 3,
          onAttemptSettled: (attempt, committed) => {
            onSettledCalls.push({ attempt, committed });
          },
        }
      )
    ).rejects.toThrowError(TransactionTimeoutError);

    await hungStarted.promise;
    expect(fakeHung.counts.startTransaction).toBe(1);
    expect(fakeHung.counts.abortTransaction).toBe(1);
    expect(fakeHung.counts.commitTransaction).toBe(0);
    expect(fakeHung.counts.endSession).toBe(1);
    expect(onSettledCalls).toEqual([{ attempt: 0, committed: false }]);
    // Release deferred so no pending timers/promises leak
    neverSettled.resolve('late-ignored');

    // 2. TransientTransactionError grants each retry a fresh attemptTimeoutMs deadline
    const fakeTransient = createFakeReplicaConnection({ onCommit: () => Promise.resolve() });
    const deadlines: Array<number | null> = [];
    let transientAttempt = 0;

    const transientResult = await runInMongoTransaction(
      fakeTransient.conn,
      'fresh-deadline-on-retry',
      async (_session, ctx) => {
        transientAttempt += 1;
        deadlines.push(ctx.deadlineAtMs);
        await new Promise((resolve) => setTimeout(resolve, 65));
        if (transientAttempt === 1) {
          throw createLabeledMongoError('Simulated WriteConflict', ['TransientTransactionError']);
        }
        ctx.assertWithinDeadline('pre_return');
        return 'retried-with-fresh-deadline';
      },
      { logger, attemptTimeoutMs: 110, maxTransientRetries: 2, retryBaseDelayMs: 15 }
    );

    expect(transientResult).toBe('retried-with-fresh-deadline');
    expect(transientAttempt).toBe(2);
    expect(deadlines).toHaveLength(2);
    expect(deadlines[1]!).toBeGreaterThan(deadlines[0]!);
    expect(fakeTransient.counts.commitTransaction).toBe(1);
    expect(fakeTransient.counts.abortTransaction).toBe(1);

    // 3. UnknownTransactionCommitResult retains commit-only retries even if commit exceeds work budget
    const fakeUncertain = createFakeReplicaConnection({
      onCommit: async (attempt) => {
        await new Promise((resolve) => setTimeout(resolve, 45));
        if (attempt < 3) {
          throw createLabeledMongoError(`Ambiguous commit #${attempt}`, [
            'UnknownTransactionCommitResult',
          ]);
        }
      },
    });
    let uncertainWorkCount = 0;

    const uncertainResult = await runInMongoTransaction(
      fakeUncertain.conn,
      'unknown-commit-with-deadline',
      async (_session, ctx) => {
        uncertainWorkCount += 1;
        await new Promise((resolve) => setTimeout(resolve, 30));
        ctx.assertWithinDeadline('pre_commit');
        return 'committed-after-ambiguous-network-error';
      },
      { logger, attemptTimeoutMs: 80, maxTransientRetries: 3, retryBaseDelayMs: 5 }
    );

    expect(uncertainResult).toBe('committed-after-ambiguous-network-error');
    expect(uncertainWorkCount).toBe(1);
    expect(fakeUncertain.counts.commitTransaction).toBe(3);
    expect(fakeUncertain.counts.abortTransaction).toBe(0);
    expect(fakeUncertain.counts.endSession).toBe(1);
  });
});
