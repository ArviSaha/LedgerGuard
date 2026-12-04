import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../app.js';
import type { AppEnv } from '../config/env.js';
import { buildTestAppEnv } from './helpers/test-keys.js';

const testEnv: AppEnv = buildTestAppEnv();

describe('Health endpoint and global Express security/error pipeline', () => {
  it('returns honest degraded 503 health report when MongoDB is disconnected', async () => {
    const app = createApp({ env: testEnv });

    const response = await request(app).get('/api/health');

    expect(response.status).toBe(503);
    expect(response.headers['x-powered-by']).toBeUndefined();
    expect(response.headers['x-content-type-options']).toBe('nosniff');
    expect(typeof response.headers['x-request-id']).toBe('string');

    const body = response.body as {
      status: string;
      service: string;
      dependencies: {
        mongodb: { status: string; readyState: number };
        redis: { status: string };
      };
    };

    expect(body.status).toBe('degraded');
    expect(body.service).toBe('@ledgerguard/api');
    expect(body.dependencies.mongodb.status).toBe('disconnected');
    expect(body.dependencies.mongodb.readyState).toBe(0);
    expect(body.dependencies.redis.status).toBe('not_configured');
  });

  it('Phase 3B.2: separates /api/health/live diagnostics (200) from /api/health/ready production Redis gating (503)', async () => {
    const prodMissingRedisEnv = buildTestAppEnv({
      NODE_ENV: 'production',
      REDIS_URL: undefined,
    });
    const prodMissingRedisApp = createApp({ env: prodMissingRedisEnv });

    const liveRes = await request(prodMissingRedisApp).get('/api/health/live');
    expect(liveRes.status).toBe(200);
    expect((liveRes.body as { status: string; check: string }).status).toBe('alive');
    expect((liveRes.body as { check: string }).check).toBe('liveness');

    const readyMissingRes = await request(prodMissingRedisApp).get('/api/health/ready');
    expect(readyMissingRes.status).toBe(503);
    const readyMissingBody = readyMissingRes.body as {
      status: string;
      check: string;
      readiness: {
        financialWritesReady: boolean;
        authenticationReady: boolean;
        diagnosticsReady: boolean;
        degradedReasons: string[];
      };
      dependencies: { redis: { status: string; ready: boolean } };
    };
    expect(readyMissingBody.status).toBe('degraded');
    expect(readyMissingBody.check).toBe('readiness');
    expect(readyMissingBody.readiness.financialWritesReady).toBe(false);
    expect(readyMissingBody.readiness.authenticationReady).toBe(false);
    expect(readyMissingBody.readiness.diagnosticsReady).toBe(true);
    expect(readyMissingBody.readiness.degradedReasons).toContain(
      'REDIS_NOT_CONFIGURED_IN_PRODUCTION'
    );
    expect(readyMissingBody.dependencies.redis.status).toBe('not_configured');

    const prodDisconnectedRedisApp = createApp({
      env: buildTestAppEnv({
        NODE_ENV: 'production',
        REDIS_URL: 'redis://127.0.0.1:6379',
      }),
    });
    const liveDuringDrop = await request(prodDisconnectedRedisApp).get('/api/health/live');
    expect(liveDuringDrop.status).toBe(200);

    const readyDisconnected = await request(prodDisconnectedRedisApp).get('/api/health/ready');
    expect(readyDisconnected.status).toBe(503);
    const readyDiscBody = readyDisconnected.body as {
      status: string;
      readiness: { financialWritesReady: boolean; degradedReasons: string[] };
      dependencies: { redis: { status: string; ready: boolean } };
    };
    expect(readyDiscBody.status).toBe('degraded');
    expect(readyDiscBody.readiness.financialWritesReady).toBe(false);
    expect(readyDiscBody.readiness.degradedReasons).toContain('REDIS_UNAVAILABLE');
    expect(readyDiscBody.dependencies.redis.status).toBe('disconnected');
  });

  it('reports Redis as disconnected (never healthy or not_configured) when REDIS_URL is configured but not connected', async () => {
    const envWithRedisUrl = buildTestAppEnv({
      REDIS_URL: 'redis://127.0.0.1:6379',
    });
    const app = createApp({ env: envWithRedisUrl });

    const response = await request(app).get('/api/health');

    expect(response.status).toBe(503);
    const body = response.body as {
      status: string;
      dependencies: {
        redis: { status: string; configured: boolean; ready: boolean };
      };
    };

    expect(body.status).toBe('degraded');
    expect(body.dependencies.redis.status).toBe('disconnected');
    expect(body.dependencies.redis.configured).toBe(true);
    expect(body.dependencies.redis.ready).toBe(false);
  });

  it('preserves a valid incoming X-Request-Id header', async () => {
    const app = createApp({ env: testEnv });
    const response = await request(app)
      .get('/api/health')
      .set('X-Request-Id', 'req-test-12345');

    expect(response.headers['x-request-id']).toBe('req-test-12345');
  });

  it('returns structured 404 JSON without stack traces for unknown routes', async () => {
    const app = createApp({ env: testEnv });
    const response = await request(app).get('/api/nonexistent-endpoint');

    expect(response.status).toBe(404);
    const body = response.body as {
      error: { code: string; message: string; requestId: string; stack?: string };
    };
    expect(body.error.code).toBe('NOT_FOUND');
    expect(body.error.requestId).toBeTruthy();
    expect(body.error.stack).toBeUndefined();
  });

  it('rejects disallowed CORS origins with 403 structured error', async () => {
    const app = createApp({ env: testEnv });
    const response = await request(app)
      .get('/api/health')
      .set('Origin', 'https://untrusted.example.com');

    expect(response.status).toBe(403);
    const body = response.body as { error: { code: string } };
    expect(body.error.code).toBe('CORS_ORIGIN_FORBIDDEN');
  });

  it('returns 400 INVALID_JSON when request contains malformed JSON syntax', async () => {
    const app = createApp({ env: testEnv });
    const response = await request(app)
      .post('/api/health')
      .set('Content-Type', 'application/json')
      .send('{"broken":');

    expect(response.status).toBe(400);
    const body = response.body as { error: { code: string; requestId: string } };
    expect(body.error.code).toBe('INVALID_JSON');
    expect(body.error.requestId).toBeTruthy();
  });
});
