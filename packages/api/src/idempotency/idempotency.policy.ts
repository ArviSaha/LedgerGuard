import { ConfigurationError, ValidationError } from '../utils/errors.js';

export const DEFAULT_IDEMPOTENCY_WINDOW_MS = 24 * 60 * 60 * 1000;

/**
 * Operational bounds for MongoDB pending-idempotency leases (`IDEMPOTENCY_PENDING_LEASE_MS`).
 *
 * - Default (`20_000`ms) preserves safe operational headroom for normal ACID ledger postings.
 * - Environment min (`5_000`ms) avoids premature stale-claim contention once an explicit commit
 *   safety margin (`>= 1_000`ms) is subtracted.
 * - Hard upper bound (`45_000`ms) remains strictly below MongoDB's default 60s
 *   `transactionLifetimeLimitSeconds`, leaving >= 15s for commit replication / commit retries
 *   while capping worst-case orphaned pending-claim recovery wait after worker crash.
 * - Programmatic calls in tests may specify shorter leases down to `100`ms.
 */
export const MIN_SERVICE_PENDING_LEASE_MS = 100;
export const ENV_MIN_IDEMPOTENCY_PENDING_LEASE_MS = 5_000;
export const DEFAULT_IDEMPOTENCY_PENDING_LEASE_MS = 20_000;
export const MAX_IDEMPOTENCY_PENDING_LEASE_MS = 45_000;

export const MIN_DEADLINE_SAFETY_MARGIN_MS = 25;
export const ENV_MIN_DEADLINE_SAFETY_MARGIN_MS = 1_000;
export const MAX_DEADLINE_SAFETY_MARGIN_MS = 5_000;
export const DEFAULT_DEADLINE_SAFETY_MARGIN_RATIO = 0.2;
export const MIN_DEADLINE_SAFETY_MARGIN_RATIO = 0.1;
export const MIN_ATTEMPT_TIMEOUT_MS = 25;
export const ENV_MIN_TRANSACTION_ATTEMPT_TIMEOUT_MS = 500;

export interface ResolvedAttemptBudget {
  pendingLeaseMs: number;
  attemptTimeoutMs: number;
  safetyMarginMs: number;
}

/**
 * Returns the minimum required safety margin separating the application transaction attempt
 * deadline from `pendingLeaseMs`, preventing `pendingExpiresAt` from lapsing before commit.
 */
export function computeMinimumSafetyMarginMs(pendingLeaseMs: number): number {
  const floor =
    pendingLeaseMs >= ENV_MIN_IDEMPOTENCY_PENDING_LEASE_MS
      ? ENV_MIN_DEADLINE_SAFETY_MARGIN_MS
      : MIN_DEADLINE_SAFETY_MARGIN_MS;
  return Math.max(floor, Math.floor(pendingLeaseMs * MIN_DEADLINE_SAFETY_MARGIN_RATIO));
}

/**
 * Computes the default safety margin (20% of pendingLeaseMs, bounded by operational floor/ceiling).
 */
export function computeDefaultSafetyMarginMs(pendingLeaseMs: number): number {
  const minMargin = computeMinimumSafetyMarginMs(pendingLeaseMs);
  const proportional = Math.floor(pendingLeaseMs * DEFAULT_DEADLINE_SAFETY_MARGIN_RATIO);
  return Math.min(MAX_DEADLINE_SAFETY_MARGIN_MS, Math.max(minMargin, proportional));
}

/**
 * Validates `pendingLeaseMs` as a safe positive integer within bounded limits.
 */
export function validatePendingLeaseMs(
  pendingLeaseMs: number,
  options?: { minMs?: number; source?: 'env' | 'service' }
): number {
  const minMs = options?.minMs ?? MIN_SERVICE_PENDING_LEASE_MS;
  const source = options?.source ?? 'service';
  const createError = (msg: string): Error =>
    source === 'env' ? new ConfigurationError(msg) : new ValidationError(msg);

  if (!Number.isSafeInteger(pendingLeaseMs) || pendingLeaseMs <= 0) {
    throw createError(
      `pendingLeaseMs must be a positive safe integer (${minMs}..${MAX_IDEMPOTENCY_PENDING_LEASE_MS}ms)`
    );
  }
  if (pendingLeaseMs < minMs) {
    throw createError(`pendingLeaseMs (${pendingLeaseMs}ms) must be >= ${minMs}ms`);
  }
  if (pendingLeaseMs > MAX_IDEMPOTENCY_PENDING_LEASE_MS) {
    throw createError(
      `pendingLeaseMs (${pendingLeaseMs}ms) cannot exceed ${MAX_IDEMPOTENCY_PENDING_LEASE_MS}ms (must remain safely below MongoDB 60s default transaction lifetime limit)`
    );
  }
  return pendingLeaseMs;
}

/**
 * Resolves and validates the bounded transaction attempt timeout (`attemptTimeoutMs`) against
 * `pendingLeaseMs`, rejecting any budget that violates the required safety margin.
 */
export function resolveTransactionAttemptBudget(params: {
  pendingLeaseMs: number;
  attemptTimeoutMs?: number;
  minLeaseMs?: number;
  source?: 'env' | 'service';
}): ResolvedAttemptBudget {
  const source = params.source ?? 'service';
  const createError = (msg: string): Error =>
    source === 'env' ? new ConfigurationError(msg) : new ValidationError(msg);

  const pendingLeaseMs = validatePendingLeaseMs(params.pendingLeaseMs, {
    minMs: params.minLeaseMs,
    source,
  });

  const minSafetyMarginMs = computeMinimumSafetyMarginMs(pendingLeaseMs);
  const maxAllowedAttemptMs = pendingLeaseMs - minSafetyMarginMs;

  if (maxAllowedAttemptMs < MIN_ATTEMPT_TIMEOUT_MS) {
    throw createError(
      `pendingLeaseMs (${pendingLeaseMs}ms) leaves insufficient budget after minimum safety margin (${minSafetyMarginMs}ms)`
    );
  }

  if (params.attemptTimeoutMs === undefined) {
    const defaultSafetyMarginMs = computeDefaultSafetyMarginMs(pendingLeaseMs);
    const attemptTimeoutMs = Math.max(
      MIN_ATTEMPT_TIMEOUT_MS,
      pendingLeaseMs - defaultSafetyMarginMs
    );
    return {
      pendingLeaseMs,
      attemptTimeoutMs,
      safetyMarginMs: pendingLeaseMs - attemptTimeoutMs,
    };
  }

  const attemptTimeoutMs = params.attemptTimeoutMs;
  const minAttemptMs =
    source === 'env' ? ENV_MIN_TRANSACTION_ATTEMPT_TIMEOUT_MS : MIN_ATTEMPT_TIMEOUT_MS;
  if (!Number.isSafeInteger(attemptTimeoutMs) || attemptTimeoutMs <= 0) {
    throw createError('Transaction attempt timeout must be a positive safe integer in milliseconds');
  }
  if (attemptTimeoutMs < minAttemptMs) {
    throw createError(
      `Transaction attempt timeout (${attemptTimeoutMs}ms) must be >= ${minAttemptMs}ms`
    );
  }
  if (attemptTimeoutMs > maxAllowedAttemptMs) {
    throw createError(
      `Transaction attempt timeout (${attemptTimeoutMs}ms) violates safety margin: must be <= ${maxAllowedAttemptMs}ms for pendingLeaseMs=${pendingLeaseMs}ms (minimum margin ${minSafetyMarginMs}ms)`
    );
  }

  return {
    pendingLeaseMs,
    attemptTimeoutMs,
    safetyMarginMs: pendingLeaseMs - attemptTimeoutMs,
  };
}
