import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../app.js';
import {
  buildTenantLockKey,
  DistributedLockLease,
  DistributedLockManager,
} from '../redis/distributed-lock.js';
import { RedisClientManager, redisManager } from '../redis/redis-client.js';
import { LockConflictError, RedisUnavailableError } from '../utils/errors.js';
import { createLogger } from '../utils/logger.js';
import { InMemoryRedisServer } from './helpers/in-memory-redis-server.js';
import { buildTestAppEnv } from './helpers/test-keys.js';

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

/**
 * RESP2 TCP PROTOCOL TEST-DOUBLE INTEGRATION SUITE:
 * Exercises unmodified `ioredis` over real 127.0.0.1 TCP sockets against `InMemoryRedisServer`
 * because Docker / standalone `redis-server` / Memurai is not installed on this Windows host.
 * For tests against an actual Redis-compatible daemon, see `integration/redis-real.integration.ts`.
 */
describe('Phase 3A Redis TCP & Distributed Lock Tests (RESP2 Test-Double Suite)', () => {
  const logger = createLogger('error', true);
  let redisServer: InMemoryRedisServer;
  let redisUrl: string;
  let clientManager: RedisClientManager;

  beforeAll(async () => {
    redisServer = new InMemoryRedisServer();
    redisUrl = await redisServer.start();
  });

  afterEach(async () => {
    if (clientManager !== undefined) {
      await clientManager.disconnect(logger);
    }
    await redisManager.disconnect(logger);
  });

  afterAll(async () => {
    await redisServer.stop();
  });

  it('Scenarios 1-4: acquires lock, rejects competing worker, releases with owner token, and rejects wrong owner', async () => {
    clientManager = new RedisClientManager();
    const health = await clientManager.connect(redisUrl, 2000, logger);
    expect(health.status).toBe('connected');
    expect(health.ready).toBe(true);

    const lockMgr = new DistributedLockManager({
      redisProvider: clientManager,
      logger,
      defaultTtlMs: 2000,
      defaultAcquireTimeoutMs: 120,
    });

    // 1. Successful lock acquisition
    const leaseA = await lockMgr.acquireStrict({
      tenantId: 'tenant-alpha',
      scope: 'ledger_acct',
      resourceId: 'acct-cash-01',
      ttlMs: 2000,
    });
    expect(leaseA.token.length).toBeGreaterThan(10);
    expect(redisServer.inspectRaw(leaseA.key)).toBe(leaseA.token);

    // 2. Rejection of competing acquisition while locked
    const contendingB = await lockMgr.acquire({
      tenantId: 'tenant-alpha',
      scope: 'ledger_acct',
      resourceId: 'acct-cash-01',
      ttlMs: 2000,
      acquireTimeoutMs: 60,
    });
    expect(contendingB).toBeNull();
    await expect(
      lockMgr.acquireStrict({
        tenantId: 'tenant-alpha',
        scope: 'ledger_acct',
        resourceId: 'acct-cash-01',
        ttlMs: 2000,
        acquireTimeoutMs: 40,
      })
    ).rejects.toThrowError(LockConflictError);

    // Cross-tenant resource isolation uses disjoint keys
    const tenantBetaLease = await lockMgr.acquireStrict({
      tenantId: 'tenant-beta',
      scope: 'ledger_acct',
      resourceId: 'acct-cash-01',
      ttlMs: 2000,
    });
    expect(tenantBetaLease.key).not.toBe(leaseA.key);
    await expect(tenantBetaLease.release()).resolves.toBe(true);

    // 4. Incorrect-owner release (and renewal) rejection
    const wrongOwnerLease = new DistributedLockLease({
      key: leaseA.key,
      token: 'forged-wrong-owner-token',
      ttlMs: 2000,
      acquiredAtMs: Date.now(),
      redisProvider: clientManager,
    });
    await expect(wrongOwnerLease.release()).resolves.toBe(false);
    await expect(wrongOwnerLease.renew(4000)).resolves.toBe(false);
    expect(redisServer.inspectRaw(leaseA.key)).toBe(leaseA.token);

    // 3. Owner-authorized release frees key cleanly for next worker
    await expect(leaseA.release()).resolves.toBe(true);
    expect(redisServer.inspectRaw(leaseA.key)).toBeNull();

    const acquiredAfterRelease = await lockMgr.acquireStrict({
      tenantId: 'tenant-alpha',
      scope: 'ledger_acct',
      resourceId: 'acct-cash-01',
      ttlMs: 2000,
      acquireTimeoutMs: 80,
    });
    await expect(acquiredAfterRelease.release()).resolves.toBe(true);
  });

  it('Scenarios 5-7: enforces lock expiration, stale-owner protection + AbortSignal, and lease renewal', async () => {
    clientManager = new RedisClientManager();
    await clientManager.connect(redisUrl, 2000, logger);

    const lockMgr = new DistributedLockManager({
      redisProvider: clientManager,
      logger,
      defaultTtlMs: 2000,
      defaultAcquireTimeoutMs: 500,
    });

    // 5. Expired lock behaviour + 6. Stale-owner protection
    const staleLeaseA = await lockMgr.acquireStrict({
      tenantId: 'tenant-alpha',
      scope: 'lock_expiry',
      resourceId: 'job-01',
      ttlMs: 60,
    });

    await sleep(110);

    const freshLeaseB = await lockMgr.acquireStrict({
      tenantId: 'tenant-alpha',
      scope: 'lock_expiry',
      resourceId: 'job-01',
      ttlMs: 2000,
    });
    expect(freshLeaseB.token).not.toBe(staleLeaseA.token);

    expect(staleLeaseA.isLocallyExpired()).toBe(true);
    await expect(staleLeaseA.verifyOwnership()).resolves.toBe(false);
    expect(staleLeaseA.signal.aborted).toBe(true);
    await expect(staleLeaseA.assertValid()).rejects.toThrowError(LockConflictError);
    await expect(staleLeaseA.renew(2000)).resolves.toBe(false);
    await expect(staleLeaseA.release()).resolves.toBe(false);

    // Fresh owner B's key remains untouched
    expect(redisServer.inspectRaw(freshLeaseB.key)).toBe(freshLeaseB.token);
    await expect(freshLeaseB.release()).resolves.toBe(true);

    // 7. Manual & automatic background lease renewal past initial short TTL
    const heldExtended = await lockMgr.withLock(
      {
        tenantId: 'tenant-alpha',
        scope: 'renewal',
        resourceId: 'long-op-01',
        ttlMs: 90,
      },
      async (lease) => {
        // Sleep 2.2x initial TTL so auto-renewal (at ~30ms intervals) must keep it alive
        await sleep(200);
        expect(lease.signal.aborted).toBe(false);
        await expect(lease.verifyOwnership()).resolves.toBe(true);

        // Competing worker MUST still be rejected because background renewal extended TTL
        const intruder = await lockMgr.acquire({
          tenantId: 'tenant-alpha',
          scope: 'renewal',
          resourceId: 'long-op-01',
          ttlMs: 500,
          acquireTimeoutMs: 40,
        });
        expect(intruder).toBeNull();

        // Explicit manual renew also succeeds
        await expect(lease.renew(500)).resolves.toBe(true);
        return 'completed-under-valid-lease';
      }
    );
    expect(heldExtended).toBe('completed-under-valid-lease');
  });

  it('Scenarios 8-9: handles Redis disconnection, /api/health reporting (connected/error/disconnected), and reconnection', async () => {
    const dedicatedServer = new InMemoryRedisServer();
    const dedicatedUrl = await dedicatedServer.start();
    const dedicatedPort = new URL(dedicatedUrl).port;
    const portNum = Number.parseInt(dedicatedPort, 10);

    try {
      const initialHealth = await redisManager.connect(dedicatedUrl, 1500, logger);
      expect(initialHealth.status).toBe('connected');
      expect(initialHealth.ready).toBe(true);

      const app = createApp({ env: buildTestAppEnv({ REDIS_URL: dedicatedUrl }) });
      const lockMgr = new DistributedLockManager({
        redisProvider: redisManager,
        logger,
        defaultTtlMs: 1000,
        defaultAcquireTimeoutMs: 250,
      });

      const preDropLease = await lockMgr.acquireStrict({
        tenantId: 'tenant-alpha',
        scope: 'reconnect',
        resourceId: 'res-1',
      });
      await preDropLease.release();

      // 8. Redis disconnection: drop live server mid-session
      await dedicatedServer.stop();
      await sleep(60);

      const healthAfterDrop = redisManager.getHealth();
      expect(['disconnected', 'error']).toContain(healthAfterDrop.status);
      expect(healthAfterDrop.ready).toBe(false);

      const httpHealthDuringDrop = await request(app).get('/api/health');
      expect(httpHealthDuringDrop.status).toBe(503);
      expect(
        (httpHealthDuringDrop.body as { dependencies: { redis: { status: string; ready: boolean } } })
          .dependencies.redis.ready
      ).toBe(false);

      await expect(
        lockMgr.acquire({
          tenantId: 'tenant-alpha',
          scope: 'reconnect',
          resourceId: 'res-1',
        })
      ).rejects.toThrowError(RedisUnavailableError);

      // 9a. Reconnection (automatic recovery once Redis returns on the same port)
      await dedicatedServer.start(portNum);
      let recovered = false;
      for (let i = 0; i < 20; i += 1) {
        if (redisManager.getHealth().status === 'connected') {
          recovered = true;
          break;
        }
        await sleep(100);
      }
      expect(recovered).toBe(true);

      const postAutoReconnectLease = await lockMgr.acquireStrict({
        tenantId: 'tenant-alpha',
        scope: 'reconnect',
        resourceId: 'res-1',
      });
      await postAutoReconnectLease.release();

      // 9b. Explicit manual disconnect() -> disconnected state -> reconnect() -> connected
      await redisManager.disconnect(logger);
      expect(redisManager.getHealth().status).toBe('disconnected');
      const httpHealthDisconnected = await request(app).get('/api/health');
      expect(
        (httpHealthDisconnected.body as { dependencies: { redis: { status: string } } }).dependencies
          .redis.status
      ).toBe('disconnected');

      const manualReconnect = await redisManager.reconnect(logger);
      expect(manualReconnect.status).toBe('connected');
      expect(manualReconnect.ready).toBe(true);

      // Unreachable endpoint reports 'error' cleanly
      const failingClient = new RedisClientManager();
      const errorHealth = await failingClient.connect('redis://127.0.0.1:27999', 500, logger);
      expect(errorHealth.status).toBe('error');
      expect(errorHealth.ready).toBe(false);
      await failingClient.disconnect(logger);
    } finally {
      await dedicatedServer.stop();
    }
  });

  it('Scenario 10: guarantees mutual exclusion under high concurrency (25-way race and serialized critical section)', async () => {
    clientManager = new RedisClientManager();
    await clientManager.connect(redisUrl, 2000, logger);

    const lockMgr = new DistributedLockManager({
      redisProvider: clientManager,
      logger,
      defaultTtlMs: 2000,
      defaultAcquireTimeoutMs: 5000,
    });

    // Part A: Zero-wait 25-way parallel race -> at most 1 succeeds while locked
    const key = buildTenantLockKey('tenant-alpha', 'race', 'slot-1');
    const raceResults = await Promise.all(
      Array.from({ length: 25 }, () =>
        lockMgr.acquire({
          tenantId: 'tenant-alpha',
          scope: 'race',
          resourceId: 'slot-1',
          ttlMs: 2000,
          acquireTimeoutMs: 0,
        })
      )
    );

    const winners = raceResults.filter((lease): lease is DistributedLockLease => lease !== null);
    const losers = raceResults.filter((lease) => lease === null);
    expect(winners).toHaveLength(1);
    expect(losers).toHaveLength(24);
    expect(redisServer.inspectRaw(key)).toBe(winners[0]!.token);
    await winners[0]!.release();

    // Part B: 15 concurrent workers contending via withLock strictly serialize (maxActiveInside === 1)
    let activeInside = 0;
    let maxActiveInside = 0;
    let completedCount = 0;

    await Promise.all(
      Array.from({ length: 15 }, (_, idx) =>
        lockMgr.withLock(
          {
            tenantId: 'tenant-alpha',
            scope: 'critical',
            resourceId: 'shared-account',
            ttlMs: 2000,
            acquireTimeoutMs: 5000,
            pollIntervalMs: 10,
          },
          async (lease) => {
            expect(lease.signal.aborted).toBe(false);
            activeInside += 1;
            maxActiveInside = Math.max(maxActiveInside, activeInside);
            await sleep(8);
            completedCount += 1;
            activeInside -= 1;
            return idx;
          }
        )
      )
    );

    expect(maxActiveInside).toBe(1);
    expect(completedCount).toBe(15);
  });
});
