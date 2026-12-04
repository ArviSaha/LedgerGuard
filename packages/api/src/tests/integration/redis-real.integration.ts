import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  DistributedLockLease,
  DistributedLockManager,
} from '../../redis/distributed-lock.js';
import { RedisClientManager } from '../../redis/redis-client.js';
import { LockConflictError, RedisUnavailableError } from '../../utils/errors.js';
import { createLogger } from '../../utils/logger.js';

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

/**
 * REAL REDIS INTEGRATION SUITE
 * Requires a live Redis-compatible server (set TEST_REDIS_URL or run local Redis on 127.0.0.1:6379).
 * Never substitutes mocks: fails loudly if Redis is unreachable.
 */
describe('Phase 3A Real Redis Server Integration Suite', () => {
  const logger = createLogger('error', true);
  const targetRedisUrl = process.env['TEST_REDIS_URL'] ?? 'redis://127.0.0.1:6379';
  const clientManager = new RedisClientManager();
  let lockManager: DistributedLockManager;

  beforeAll(async () => {
    const health = await clientManager.connect(targetRedisUrl, 2000, logger);
    if (!health.ready) {
      throw new RedisUnavailableError(
        `Real Redis server is unreachable at ${targetRedisUrl}: ${health.error ?? health.message}`
      );
    }
    lockManager = new DistributedLockManager({
      redisProvider: clientManager,
      logger,
      defaultTtlMs: 2000,
      defaultAcquireTimeoutMs: 4000,
    });
  }, 15_000);

  afterAll(async () => {
    await clientManager.disconnect(logger);
  });

  it('executes distributed lock lifecycle, Lua ownership checks, renewal, expiry, and concurrent contention on real Redis', async () => {
    const scope = 'real_redis_int';
    const resourceId = `res_${Date.now()}`;

    const leaseA = await lockManager.acquireStrict({
      tenantId: 'integration-tenant',
      scope,
      resourceId,
      ttlMs: 150,
    });

    const competing = await lockManager.acquire({
      tenantId: 'integration-tenant',
      scope,
      resourceId,
      ttlMs: 150,
      acquireTimeoutMs: 40,
    });
    expect(competing).toBeNull();

    const wrongLease = new DistributedLockLease({
      key: leaseA.key,
      token: 'forged-token',
      ttlMs: 150,
      acquiredAtMs: Date.now(),
      redisProvider: clientManager,
    });
    await expect(wrongLease.release()).resolves.toBe(false);
    await expect(leaseA.renew(250)).resolves.toBe(true);
    await expect(leaseA.release()).resolves.toBe(true);

    const shortLease = await lockManager.acquireStrict({
      tenantId: 'integration-tenant',
      scope,
      resourceId: `${resourceId}_exp`,
      ttlMs: 60,
    });
    await sleep(110);
    await expect(shortLease.assertValid()).rejects.toThrowError(LockConflictError);

    let maxConcurrent = 0;
    let active = 0;
    await Promise.all(
      Array.from({ length: 12 }, () =>
        lockManager.withLock(
          {
            tenantId: 'integration-tenant',
            scope,
            resourceId: `${resourceId}_conc`,
            ttlMs: 1000,
            acquireTimeoutMs: 4000,
          },
          async () => {
            active += 1;
            maxConcurrent = Math.max(maxConcurrent, active);
            await sleep(5);
            active -= 1;
          }
        )
      )
    );
    expect(maxConcurrent).toBe(1);
  }, 20_000);
});
