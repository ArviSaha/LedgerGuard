import { randomUUID } from 'node:crypto';
import type { Redis } from 'ioredis';
import {
  type AppError,
  LockConflictError,
  RedisUnavailableError,
  ValidationError,
} from '../utils/errors.js';
import type { Logger } from '../utils/logger.js';
import { redisManager } from './redis-client.js';

const RELEASE_LOCK_LUA = `
if redis.call("GET", KEYS[1]) == ARGV[1] then
  return redis.call("DEL", KEYS[1])
else
  return 0
end
`;

const EXTEND_LOCK_LUA = `
if redis.call("GET", KEYS[1]) == ARGV[1] then
  return redis.call("PEXPIRE", KEYS[1], ARGV[2])
else
  return 0
end
`;

export interface RedisProvider {
  getClient(): Redis;
}

export interface AcquireLockParams {
  tenantId: string;
  scope: string;
  resourceId: string;
  ttlMs?: number;
  acquireTimeoutMs?: number;
  pollIntervalMs?: number;
  abortIf?: () => Promise<boolean>;
}

export interface AcquireOrderedLocksParams {
  tenantId: string;
  scope: string;
  resourceIds: string[];
  ttlMs?: number;
  acquireTimeoutMs?: number;
  pollIntervalMs?: number;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function validateLockSegment(label: string, value: string): string {
  const trimmed = value.trim();
  if (trimmed.length === 0 || /[\s:]/.test(trimmed)) {
    throw new ValidationError(`Invalid distributed lock ${label}`);
  }
  return trimmed;
}

/**
 * Builds an isolated, tenant-namespaced Redis lock key.
 */
export function buildTenantLockKey(tenantId: string, scope: string, resourceId: string): string {
  const t = validateLockSegment('tenantId', tenantId);
  const s = validateLockSegment('scope', scope);
  const r = validateLockSegment('resourceId', resourceId);
  return `lg:lock:t:${t}:${s}:${r}`;
}

function wrapRedisCommandError(action: string, err: unknown): RedisUnavailableError {
  if (err instanceof RedisUnavailableError) {
    return err;
  }
  const msg = err instanceof Error ? err.message : String(err);
  return new RedisUnavailableError(`Redis ${action} failed: ${msg}`, err);
}

/**
 * Represents a single held Redis distributed lock lease bound to an unguessable owner token.
 */
export class DistributedLockLease {
  public readonly key: string;
  public readonly token: string;
  public readonly ttlMs: number;
  private expiresAtMs: number;
  private released = false;
  private ownershipLost = false;
  private ownershipLostReason: AppError | null = null;
  private expiryTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly abortController = new AbortController();
  private readonly redisProvider: RedisProvider;

  constructor(params: {
    key: string;
    token: string;
    ttlMs: number;
    acquiredAtMs: number;
    redisProvider: RedisProvider;
  }) {
    this.key = params.key;
    this.token = params.token;
    this.ttlMs = params.ttlMs;
    this.expiresAtMs = params.acquiredAtMs + params.ttlMs;
    this.redisProvider = params.redisProvider;
    this.scheduleLocalExpiryWatchdog(params.acquiredAtMs);
  }

  private clearExpiryWatchdog(): void {
    if (this.expiryTimer !== null) {
      clearTimeout(this.expiryTimer);
      this.expiryTimer = null;
    }
  }

  private scheduleLocalExpiryWatchdog(nowMs = Date.now()): void {
    this.clearExpiryWatchdog();
    if (this.released || this.ownershipLost) {
      return;
    }
    const delayMs = this.expiresAtMs - nowMs;
    if (delayMs <= 0) {
      return;
    }
    this.expiryTimer = setTimeout(() => {
      this.expiryTimer = null;
      this.markOwnershipLost();
    }, delayMs);
    this.expiryTimer.unref();
  }

  public get signal(): AbortSignal {
    return this.abortController.signal;
  }

  public get ownershipLossReason(): AppError | null {
    return this.ownershipLostReason;
  }

  public remainingTtlMs(nowMs = Date.now()): number {
    if (this.released || this.ownershipLost) {
      return 0;
    }
    return Math.max(0, this.expiresAtMs - nowMs);
  }

  public isLocallyExpired(nowMs = Date.now()): boolean {
    return this.released || this.ownershipLost || nowMs >= this.expiresAtMs;
  }

  private markOwnershipLost(reason?: AppError): void {
    this.clearExpiryWatchdog();
    if (this.ownershipLost) {
      return;
    }
    const resolvedReason =
      reason ??
      new LockConflictError(
        `Distributed lock lease "${this.key}" expired or ownership was lost`,
        'LOCK_OWNERSHIP_LOST'
      );
    this.ownershipLost = true;
    this.ownershipLostReason = resolvedReason;
    this.abortController.abort(resolvedReason);
  }

  /**
   * Verifies both local TTL deadline and live Redis key ownership matching this lease token.
   */
  public async verifyOwnership(): Promise<boolean> {
    if (this.isLocallyExpired()) {
      this.markOwnershipLost();
      return false;
    }

    try {
      const client = this.redisProvider.getClient();
      const currentOwner = await client.get(this.key);
      if (currentOwner !== this.token) {
        this.markOwnershipLost();
        return false;
      }
      return true;
    } catch (err: unknown) {
      const wrapped = wrapRedisCommandError('lock ownership verification', err);
      this.markOwnershipLost(wrapped);
      throw wrapped;
    }
  }

  /**
   * Throws the preserved ownership-loss cause (e.g. RedisUnavailableError when Redis failed,
   * or LockConflictError when expired or displaced by another owner).
   */
  public async assertValid(): Promise<void> {
    if (this.ownershipLost && this.ownershipLostReason !== null) {
      throw this.ownershipLostReason;
    }
    const owned = await this.verifyOwnership();
    if (!owned) {
      throw (
        this.ownershipLostReason ??
        new LockConflictError(
          `Distributed lock lease "${this.key}" expired or ownership was lost`,
          'LOCK_OWNERSHIP_LOST'
        )
      );
    }
  }

  /**
   * Atomically extends lock expiration only if locally unexpired and Redis key matches this owner token.
   */
  public async renew(ttlOverrideMs?: number): Promise<boolean> {
    if (this.isLocallyExpired()) {
      this.markOwnershipLost();
      return false;
    }

    const nextTtlMs = ttlOverrideMs ?? this.ttlMs;
    if (!Number.isSafeInteger(nextTtlMs) || nextTtlMs < 20) {
      throw new ValidationError('Lock TTL must be an integer >= 20ms');
    }

    try {
      const client = this.redisProvider.getClient();
      const nowBeforeCmd = Date.now();
      const result = await client.eval(EXTEND_LOCK_LUA, 1, this.key, this.token, String(nextTtlMs));
      const extended = Number(result) === 1;
      if (extended) {
        this.expiresAtMs = nowBeforeCmd + nextTtlMs;
        this.scheduleLocalExpiryWatchdog(nowBeforeCmd);
      } else {
        this.markOwnershipLost();
      }
      return extended;
    } catch (err: unknown) {
      const wrapped = wrapRedisCommandError('lock lease renewal', err);
      this.markOwnershipLost(wrapped);
      throw wrapped;
    }
  }

  /**
   * Atomically deletes the lock key only if its stored value equals this lease's owner token.
   */
  public async release(): Promise<boolean> {
    this.clearExpiryWatchdog();
    if (this.released) {
      return false;
    }

    try {
      const client = this.redisProvider.getClient();
      const result = await client.eval(RELEASE_LOCK_LUA, 1, this.key, this.token);
      this.released = true;
      return Number(result) === 1;
    } catch (err: unknown) {
      this.released = true;
      throw wrapRedisCommandError('lock release', err);
    }
  }
}

/**
 * Coordinates mutually exclusive distributed operations via Redis SET NX PX + Lua ownership checks.
 */
export class DistributedLockManager {
  private readonly redisProvider: RedisProvider;
  private readonly logger?: Logger;
  private readonly defaultTtlMs: number;
  private readonly defaultAcquireTimeoutMs: number;

  constructor(options?: {
    redisProvider?: RedisProvider;
    logger?: Logger;
    defaultTtlMs?: number;
    defaultAcquireTimeoutMs?: number;
  }) {
    this.redisProvider = options?.redisProvider ?? redisManager;
    this.logger = options?.logger;
    this.defaultTtlMs = options?.defaultTtlMs ?? 10_000;
    this.defaultAcquireTimeoutMs = options?.defaultAcquireTimeoutMs ?? 10_000;
  }

  public getRedisProvider(): RedisProvider {
    return this.redisProvider;
  }

  /**
   * Attempts single or retried acquisition of a tenant-scoped Redis distributed lock.
   * Returns null if contention timeout expires, or throws RedisUnavailableError if Redis is down.
   */
  public async acquire(params: AcquireLockParams): Promise<DistributedLockLease | null> {
    const ttlMs = params.ttlMs ?? this.defaultTtlMs;
    const acquireTimeoutMs = params.acquireTimeoutMs ?? this.defaultAcquireTimeoutMs;
    const basePollMs = params.pollIntervalMs ?? 20;

    if (!Number.isSafeInteger(ttlMs) || ttlMs < 20) {
      throw new ValidationError('Lock ttlMs must be an integer >= 20');
    }
    if (!Number.isSafeInteger(acquireTimeoutMs) || acquireTimeoutMs < 0) {
      throw new ValidationError('Lock acquireTimeoutMs must be a non-negative integer');
    }

    const key = buildTenantLockKey(params.tenantId, params.scope, params.resourceId);
    const token = randomUUID();
    const deadlineMs = Date.now() + acquireTimeoutMs;

    let attempt = 0;
    while (true) {
      let client: Redis;
      try {
        client = this.redisProvider.getClient();
        const attemptStart = Date.now();
        const reply = await client.set(key, token, 'PX', ttlMs, 'NX');
        if (reply === 'OK') {
          return new DistributedLockLease({
            key,
            token,
            ttlMs,
            acquiredAtMs: attemptStart,
            redisProvider: this.redisProvider,
          });
        }
      } catch (err: unknown) {
        throw wrapRedisCommandError('lock acquisition', err);
      }

      if (params.abortIf !== undefined && (await params.abortIf())) {
        return null;
      }

      const remainingMs = deadlineMs - Date.now();
      if (remainingMs <= 0) {
        return null;
      }

      attempt += 1;
      const jitter = Math.floor(Math.random() * 12);
      const waitMs = Math.min(remainingMs, Math.min(basePollMs + attempt * 5 + jitter, 75));
      await sleep(waitMs);
    }
  }

  public async acquireStrict(params: AcquireLockParams): Promise<DistributedLockLease> {
    const lease = await this.acquire(params);
    if (lease === null) {
      throw new LockConflictError(
        `Timed out acquiring lock for "${params.scope}:${params.resourceId}"`,
        'LOCK_ACQUISITION_TIMEOUT'
      );
    }
    return lease;
  }

  /**
   * Acquires multiple tenant-scoped locks in canonical lexicographical order to avoid deadlocks.
   */
  public async acquireOrdered(params: AcquireOrderedLocksParams): Promise<DistributedLockLease[]> {
    const uniqueSorted = Array.from(new Set(params.resourceIds)).sort();
    const acquired: DistributedLockLease[] = [];

    try {
      for (const resourceId of uniqueSorted) {
        const lease = await this.acquireStrict({
          tenantId: params.tenantId,
          scope: params.scope,
          resourceId,
          ttlMs: params.ttlMs,
          acquireTimeoutMs: params.acquireTimeoutMs,
          pollIntervalMs: params.pollIntervalMs,
        });
        acquired.push(lease);
      }
      return acquired;
    } catch (err: unknown) {
      await this.releaseAllSafe(acquired);
      throw err;
    }
  }

  /**
   * Executes critical section under a renewed distributed lock lease and guarantees owner-safe release.
   */
  public async withLock<T>(
    params: AcquireLockParams,
    work: (lease: DistributedLockLease) => Promise<T>
  ): Promise<T> {
    const lease = await this.acquireStrict(params);
    return this.runWithRenewals([lease], async () => work(lease));
  }

  public async withOrderedLocks<T>(
    params: AcquireOrderedLocksParams,
    work: (leases: DistributedLockLease[]) => Promise<T>
  ): Promise<T> {
    const leases = await this.acquireOrdered(params);
    return this.runWithRenewals(leases, async () => work(leases));
  }

  private async runWithRenewals<T>(
    leases: DistributedLockLease[],
    work: () => Promise<T>
  ): Promise<T> {
    if (leases.length === 0) {
      return work();
    }

    const minTtlMs = Math.min(...leases.map((l) => l.ttlMs));
    const renewIntervalMs = Math.max(25, Math.floor(minTtlMs / 3));
    let active = true;
    let renewing = false;
    const pendingRenewals = new Set<Promise<void>>();

    const timer = setInterval(() => {
      if (!active || renewing) {
        return;
      }
      renewing = true;
      const batch = Promise.all(
        leases.map(async (lease) => {
          try {
            const ok = await lease.renew();
            if (!ok) {
              this.logger?.warn('Failed to renew distributed lock lease (lost ownership)', {
                key: lease.key,
              });
            }
          } catch (err: unknown) {
            this.logger?.error('Redis error during background lock lease renewal', {
              key: lease.key,
              error: err instanceof Error ? err.message : String(err),
            });
          }
        })
      )
        .then(
          () => undefined,
          () => undefined
        )
        .finally(() => {
          renewing = false;
          pendingRenewals.delete(batch);
        });
      pendingRenewals.add(batch);
    }, renewIntervalMs);
    timer.unref();

    try {
      return await work();
    } finally {
      active = false;
      clearInterval(timer);
      if (pendingRenewals.size > 0) {
        await Promise.all(Array.from(pendingRenewals));
      }
      await this.releaseAllSafe(leases);
    }
  }

  private async releaseAllSafe(leases: DistributedLockLease[]): Promise<void> {
    for (let i = leases.length - 1; i >= 0; i -= 1) {
      const lease = leases[i];
      if (lease === undefined) {
        continue;
      }
      try {
        const released = await lease.release();
        if (!released) {
          this.logger?.warn('Lock already expired or replaced before release', { key: lease.key });
        }
      } catch (err: unknown) {
        this.logger?.error('Redis error while releasing distributed lock', {
          key: lease.key,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }
  }
}

export const lockManager = new DistributedLockManager();
