import net from 'node:net';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import type { AppEnv } from '../config/env.js';
import { tenantRegistry } from '../database/tenant-registry.js';
import { startBackendServer } from '../server.js';
import { createLogger } from '../utils/logger.js';

function getEphemeralPort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      if (addr === null || typeof addr === 'string') {
        srv.close();
        reject(new Error('Failed to acquire ephemeral port'));
        return;
      }
      const { port } = addr;
      srv.close((err) => {
        if (err) {
          reject(err);
          return;
        }
        resolve(port);
      });
    });
  });
}

describe('Server startup and graceful shutdown lifecycle', () => {
  it('starts HTTP server, serves /api/health honestly, and closes cleanly on shutdown', async () => {
    const port = await getEphemeralPort();
    const { buildTestAppEnv } = await import('./helpers/test-keys.js');
    const env: AppEnv = buildTestAppEnv({
      PORT: port,
      // Use an unreachable port quickly so connectControlDatabase finishes deterministically
      MONGODB_CONTROL_URI: 'mongodb://127.0.0.1:27099/ledgerguard_control_test',
      MONGODB_CONNECT_TIMEOUT_MS: 500,
    });

    const running = await startBackendServer({
      env,
      logger: createLogger('error', true),
      exitOnShutdown: false,
    });

    expect(running.server.listening).toBe(true);

    const healthResponse = await request(`http://127.0.0.1:${port}`).get('/api/health');
    expect(healthResponse.status).toBe(503);
    expect((healthResponse.body as { status: string }).status).toBe('degraded');

    await running.shutdown('SIGTERM');
    expect(running.server.listening).toBe(false);
    expect(tenantRegistry.getControlDatabaseHealth().status).toBe('disconnected');

    // Repeated shutdown invocation must be idempotent
    await expect(running.shutdown('SIGINT')).resolves.toBeUndefined();
  });
});
