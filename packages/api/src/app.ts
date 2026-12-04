import cors from 'cors';
import express, { type Express } from 'express';
import helmet from 'helmet';
import { createJwtServiceFromEnv, type JwtService } from './auth/jwt.service.js';
import type { AppEnv } from './config/env.js';
import { createErrorHandler, notFoundHandler } from './middleware/error-handler.js';
import { createRequestIdMiddleware } from './middleware/request-id.js';
import { DistributedLockManager, type RedisProvider } from './redis/distributed-lock.js';
import { redisManager } from './redis/redis-client.js';
import { createApiRouter } from './routes/index.js';
import { AppError } from './utils/errors.js';
import { createLogger, type Logger } from './utils/logger.js';

export interface CreateAppOptions {
  env: AppEnv;
  logger?: Logger;
  jwtService?: JwtService;
  lockManager?: DistributedLockManager;
  redisProvider?: RedisProvider;
  authRateLimitMax?: number;
  authRateLimitWindowMs?: number;
  financialRateLimitMax?: number;
  financialTenantRateLimitMax?: number;
  financialRateLimitWindowMs?: number;
}

/**
 * Constructs and configures the Express application instance without binding a network port.
 */
export function createApp({
  env,
  logger: providedLogger,
  jwtService: providedJwtService,
  lockManager: providedLockManager,
  redisProvider: providedRedisProvider,
  authRateLimitMax,
  authRateLimitWindowMs,
  financialRateLimitMax,
  financialTenantRateLimitMax,
  financialRateLimitWindowMs,
}: CreateAppOptions): Express {
  const logger = providedLogger ?? createLogger(env.LOG_LEVEL, env.NODE_ENV === 'test');
  const jwtService = providedJwtService ?? createJwtServiceFromEnv(env);
  const redisProvider =
    providedRedisProvider ?? providedLockManager?.getRedisProvider() ?? redisManager;
  const lockManager =
    providedLockManager ??
    new DistributedLockManager({
      redisProvider,
      logger,
      defaultTtlMs: env.REDIS_LOCK_TTL_MS,
      defaultAcquireTimeoutMs: env.REDIS_LOCK_ACQUIRE_TIMEOUT_MS,
    });
  const app = express();

  app.disable('x-powered-by');
  app.set('trust proxy', env.TRUST_PROXY);
  app.use(helmet());
  app.use(
    cors({
      origin: (origin, callback) => {
        if (origin === undefined || env.CORS_ALLOWED_ORIGINS.includes(origin)) {
          callback(null, true);
          return;
        }
        callback(new AppError(403, 'CORS_ORIGIN_FORBIDDEN', 'Origin is not permitted by CORS policy'));
      },
      credentials: true,
    })
  );
  app.use(express.json({ limit: '100kb' }));
  app.use(createRequestIdMiddleware(logger));

  app.use(
    '/api',
    createApiRouter({
      env,
      jwtService,
      lockManager,
      redisProvider,
      logger,
      authRateLimitMax,
      authRateLimitWindowMs,
      financialRateLimitMax,
      financialTenantRateLimitMax,
      financialRateLimitWindowMs,
    })
  );

  app.use(notFoundHandler);
  app.use(createErrorHandler(logger));

  return app;
}
