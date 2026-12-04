import type { Redis } from 'ioredis';
import { describe, expect, it } from 'vitest';
import {
  buildTenantLockKey,
  DistributedLockLease,
  DistributedLockManager,
  type RedisProvider,
} from '../redis/distributed-lock.js';
import { RedisClientManager, sanitizeRedisError } from '../redis/redis-client.js';
import { evaluateSystemHealth } from '../services/health.service.js';
import { LockConflictError, RedisUnavailableError, ValidationError } from '../utils/errors.js';
import { createLogger } from '../utils/logger.js';
import { buildTestAppEnv } from './helpers/test-keys.js';

/**
 * PURE UNIT TESTS (No external or TCP Redis sockets; uses an in-memory RedisProvider stub).
 * Integration scenarios live separately in redis-lock.test.ts and integration/redis-real.integration.ts.
 */
function createMockRedisProvider(handlers: {
  set?: (...args: unknown[]) => Promise<unknown>;
  get?: (key: string) => Promise<string | null>;
  eval?: (...args: unknown[]) => Promise<unknown>;
}): RedisProvider {
  const fakeClient = {
    set: handlers.set ?? (() => Promise.resolve('OK')),
    get: handlers.get ?? (() => Promise.resolve(null)),
    eval: handlers.eval ?? (() => Promise.resolve(1)),
  } as unknown as Redis;

  return {
    getClient: () => fakeClient,
  };
}

describe('Phase 3A Unit Tests — Lock Keys, Lease Protection & Redis Client State Machine', () => {
  const logger = createLogger('error', true);

  it('builds tenant-namespaced lock keys and rejects unsafe lock segments', () => {
    expect(buildTenantLockKey('tenant_1', 'ledger', 'acct_42')).toBe(
      'lg:lock:t:tenant_1:ledger:acct_42'
    );
    expect(() => buildTenantLockKey('', 'ledger', 'acct_42')).toThrowError(ValidationError);
    expect(() => buildTenantLockKey('tenant:1', 'ledger', 'acct_42')).toThrowError(ValidationError);
    expect(() => buildTenantLockKey('tenant_1', 'bad scope', 'acct_42')).toThrowError(
      ValidationError
    );
  });

  it('validates lock configuration bounds before executing Redis operations', async () => {
    const manager = new DistributedLockManager({
      redisProvider: createMockRedisProvider({}),
      logger,
    });

    await expect(
      manager.acquire({ tenantId: 't1', scope: 'tx', resourceId: 'r1', ttlMs: 10 })
    ).rejects.toThrowError(ValidationError);

    await expect(
      manager.acquire({
        tenantId: 't1',
        scope: 'tx',
        resourceId: 'r1',
        ttlMs: 1000,
        acquireTimeoutMs: -5,
      })
    ).rejects.toThrowError(ValidationError);
  });

  it('triggers AbortSignal and rejects stale renewal or verification when local lease expires', async () => {
    const now = Date.now();
    const provider = createMockRedisProvider({
      get: () => Promise.resolve('token-abc'),
      eval: () => Promise.resolve(1),
    });

    const expiredLease = new DistributedLockLease({
      key: 'lg:lock:t:t1:s:r1',
      token: 'token-abc',
      ttlMs: 50,
      acquiredAtMs: now - 200,
      redisProvider: provider,
    });

    expect(expiredLease.isLocallyExpired(now)).toBe(true);
    expect(expiredLease.remainingTtlMs(now)).toBe(0);
    await expect(expiredLease.verifyOwnership()).resolves.toBe(false);
    expect(expiredLease.signal.aborted).toBe(true);
    await expect(expiredLease.renew(1000)).resolves.toBe(false);
    await expect(expiredLease.assertValid()).rejects.toThrowError(LockConflictError);
  });

  it('aborts AbortSignal when remote Redis GET returns a different owner token', async () => {
    const provider = createMockRedisProvider({
      get: () => Promise.resolve('different-owner-token'),
    });

    const lease = new DistributedLockLease({
      key: 'lg:lock:t:t1:s:r1',
      token: 'my-owner-token',
      ttlMs: 5000,
      acquiredAtMs: Date.now(),
      redisProvider: provider,
    });

    await expect(lease.verifyOwnership()).resolves.toBe(false);
    expect(lease.signal.aborted).toBe(true);
    await expect(lease.assertValid()).rejects.toThrowError(LockConflictError);
  });

  it('sanitizes Redis URL passwords from diagnostic messages and enforces fail-closed states', async () => {
    const leaked = sanitizeRedisError(
      new Error('connect ECONNREFUSED rediss://default:s3cr3tPassword!@redis.example.com:6379')
    );
    expect(leaked).not.toContain('s3cr3tPassword!');
    expect(leaked).toContain('rediss://***:***@redis.example.com:6379');

    const unconfigured = new RedisClientManager();
    expect(unconfigured.getHealth().status).toBe('not_configured');
    expect(() => unconfigured.getClient()).toThrowError(RedisUnavailableError);
    await expect(unconfigured.ping()).resolves.toBe(false);

    const sysHealthNotConfigured = await evaluateSystemHealth(buildTestAppEnv());
    expect(sysHealthNotConfigured.payload.dependencies.redis.status).toBe('not_configured');

    const sysHealthConfiguredUninit = await evaluateSystemHealth(
      buildTestAppEnv({ REDIS_URL: 'redis://127.0.0.1:6379' })
    );
    expect(sysHealthConfiguredUninit.httpStatus).toBe(503);
    expect(sysHealthConfiguredUninit.payload.dependencies.redis.status).toBe('disconnected');
  });

  it('Phase 3B.2: fires local expiry watchdog automatically and propagates Redis renewal errors to AbortSignal', async () => {
    const failingRenewProvider = createMockRedisProvider({
      eval: () => Promise.reject(new Error('ETIMEDOUT simulated Redis renewal socket drop')),
    });

    const expiringLease = new DistributedLockLease({
      key: 'lg:lock:t:t1:s:local-expiry',
      token: 'tok-local',
      ttlMs: 35,
      acquiredAtMs: Date.now(),
      redisProvider: createMockRedisProvider({}),
    });
    expect(expiringLease.signal.aborted).toBe(false);
    await new Promise((resolve) => setTimeout(resolve, 75));
    expect(expiringLease.signal.aborted).toBe(true);
    expect(expiringLease.signal.reason).toBeInstanceOf(LockConflictError);

    const renewErrorLease = new DistributedLockLease({
      key: 'lg:lock:t:t1:s:renew-fail',
      token: 'tok-renew',
      ttlMs: 2000,
      acquiredAtMs: Date.now(),
      redisProvider: failingRenewProvider,
    });
    await expect(renewErrorLease.renew()).rejects.toThrowError(RedisUnavailableError);
    expect(renewErrorLease.signal.aborted).toBe(true);
    expect(renewErrorLease.signal.reason).toBeInstanceOf(RedisUnavailableError);
    expect(renewErrorLease.ownershipLossReason).toBeInstanceOf(RedisUnavailableError);
    // Task 3: assertValid() must preserve RedisUnavailableError instead of overwriting with LockConflictError
    await expect(renewErrorLease.assertValid()).rejects.toThrowError(RedisUnavailableError);
    await expect(renewErrorLease.release()).rejects.toThrowError(RedisUnavailableError);
  });

  it('Phase 3B.4 Task 3: preserves RedisUnavailableError in verifyOwnership/assertValid while keeping genuine ownership loss distinct', async () => {
    const failingGetProvider = createMockRedisProvider({
      get: () => Promise.reject(new Error('ECONNRESET read failed on verify')),
    });
    const unavailableLease = new DistributedLockLease({
      key: 'lg:lock:t:t1:s:verify-fail',
      token: 'tok-verify',
      ttlMs: 5000,
      acquiredAtMs: Date.now(),
      redisProvider: failingGetProvider,
    });

    await expect(unavailableLease.verifyOwnership()).rejects.toThrowError(RedisUnavailableError);
    expect(unavailableLease.signal.aborted).toBe(true);
    expect(unavailableLease.ownershipLossReason).toBeInstanceOf(RedisUnavailableError);
    await expect(unavailableLease.assertValid()).rejects.toThrowError(RedisUnavailableError);

    // Genuine ownership displacement via renew() returning 0 preserves LockConflictError
    const displacedProvider = createMockRedisProvider({
      eval: () => Promise.resolve(0),
    });
    const displacedLease = new DistributedLockLease({
      key: 'lg:lock:t:t1:s:displaced',
      token: 'tok-displaced',
      ttlMs: 5000,
      acquiredAtMs: Date.now(),
      redisProvider: displacedProvider,
    });
    await expect(displacedLease.renew()).resolves.toBe(false);
    expect(displacedLease.ownershipLossReason).toBeInstanceOf(LockConflictError);
    await expect(displacedLease.assertValid()).rejects.toThrowError(LockConflictError);
  });
});
