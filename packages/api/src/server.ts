import type { Server } from 'node:http';
import { fileURLToPath } from 'node:url';
import { createApp } from './app.js';
import { createJwtServiceFromEnv, type JwtService } from './auth/jwt.service.js';
import { loadEnv, type AppEnv } from './config/env.js';
import { tenantRegistry } from './database/tenant-registry.js';
import { redisManager } from './redis/redis-client.js';
import { createLogger, type Logger } from './utils/logger.js';

export interface RunningBackend {
  server: Server;
  env: AppEnv;
  logger: Logger;
  shutdown: (signal: string) => Promise<void>;
}

/**
 * Starts the HTTP server, initializes control-plane DB connectivity, and wires graceful shutdown.
 */
export async function startBackendServer(options?: {
  env?: AppEnv;
  logger?: Logger;
  jwtService?: JwtService;
  exitOnShutdown?: boolean;
}): Promise<RunningBackend> {
  const env = options?.env ?? loadEnv();
  const logger = options?.logger ?? createLogger(env.LOG_LEVEL);
  const jwtService = options?.jwtService ?? createJwtServiceFromEnv(env);
  const exitOnShutdown = options?.exitOnShutdown ?? true;

  const [dbHealth, redisHealth] = await Promise.all([
    tenantRegistry.connectControlDatabase(
      env.MONGODB_CONTROL_URI,
      env.MONGODB_CONNECT_TIMEOUT_MS,
      logger
    ),
    redisManager.connect(env.REDIS_URL, env.REDIS_CONNECT_TIMEOUT_MS, logger),
  ]);

  const app = createApp({ env, logger, jwtService });

  const server = await new Promise<Server>((resolve, reject) => {
    const httpServer = app.listen(env.PORT, () => {
      resolve(httpServer);
    });
    httpServer.once('error', (err) => {
      reject(err);
    });
  });

  logger.info('LedgerGuard API server started', {
    port: env.PORT,
    environment: env.NODE_ENV,
    mongodbStatus: dbHealth.status,
    redisStatus: redisHealth.status,
  });

  if (env.NODE_ENV === 'production' && !redisHealth.ready) {
    logger.warn(
      'Production API instance lacks an active Redis connection; readiness endpoints will report 503 degraded and auth/financial endpoints will reject requests with 503 REDIS_UNAVAILABLE',
      {
        redisStatus: redisHealth.status,
        configured: redisHealth.configured,
      }
    );
  }

  let shutdownPromise: Promise<void> | null = null;

  const shutdown = (signal: string): Promise<void> => {
    if (shutdownPromise !== null) {
      return shutdownPromise;
    }

    shutdownPromise = (async () => {
      logger.info('Graceful shutdown initiated', { signal });

      const forceTimer = setTimeout(() => {
        logger.error('Graceful shutdown timed out; forcing process exit');
        if (exitOnShutdown) {
          process.exit(1);
        }
      }, 10_000);
      forceTimer.unref();

      let hadError = false;

      try {
        await new Promise<void>((resolve, reject) => {
          server.close((err) => {
            if (err) {
              reject(err);
              return;
            }
            resolve();
          });
        });
        logger.info('HTTP server closed');
      } catch (err: unknown) {
        hadError = true;
        logger.error('Error closing HTTP server', {
          error: err instanceof Error ? err.message : String(err),
        });
      }

      try {
        await Promise.all([
          tenantRegistry.disconnectAll(logger),
          redisManager.disconnect(logger),
        ]);
      } catch (err: unknown) {
        hadError = true;
        logger.error('Error disconnecting database or Redis connections', {
          error: err instanceof Error ? err.message : String(err),
        });
      }

      clearTimeout(forceTimer);
      logger.info('Graceful shutdown complete', { hadError });

      if (exitOnShutdown) {
        process.exit(hadError ? 1 : 0);
      }
    })();

    return shutdownPromise;
  };

  return { server, env, logger, shutdown };
}

async function main(): Promise<void> {
  try {
    const running = await startBackendServer({ exitOnShutdown: true });

    process.on('SIGINT', () => {
      void running.shutdown('SIGINT');
    });
    process.on('SIGTERM', () => {
      void running.shutdown('SIGTERM');
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    process.stderr.write(`[LedgerGuard API] Startup failed:\n${message}\n`);
    process.exit(1);
  }
}

const isEntrypoint =
  process.argv[1] !== undefined && fileURLToPath(import.meta.url) === process.argv[1];

if (isEntrypoint) {
  void main();
}
