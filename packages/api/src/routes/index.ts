import express, { type Router } from 'express';
import { createAuthRouter } from '../auth/auth.routes.js';
import type { JwtService } from '../auth/jwt.service.js';
import type { AppEnv } from '../config/env.js';
import { createLedgerRouter } from '../ledger/ledger.routes.js';
import { createFinancialWriteRateLimiters } from '../middleware/rate-limit.js';
import type { DistributedLockManager, RedisProvider } from '../redis/distributed-lock.js';
import { createTenantRouter } from '../tenants/tenant.routes.js';
import { createTransactionRouter } from '../transactions/transaction.routes.js';
import type { Logger } from '../utils/logger.js';
import { createHealthRouter } from './health.routes.js';

export interface CreateApiRouterOptions {
  env: AppEnv;
  jwtService: JwtService;
  lockManager: DistributedLockManager;
  redisProvider?: RedisProvider;
  logger?: Logger;
  authRateLimitMax?: number;
  authRateLimitWindowMs?: number;
  financialRateLimitMax?: number;
  financialTenantRateLimitMax?: number;
  financialRateLimitWindowMs?: number;
}

/**
 * Aggregates modular API routes under /api.
 */
export function createApiRouter({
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
}: CreateApiRouterOptions): Router {
  const router = express.Router();
  const effectiveRedisProvider = redisProvider ?? lockManager.getRedisProvider();
  const financialWriteLimiter = createFinancialWriteRateLimiters({
    env,
    redisProvider: effectiveRedisProvider,
    maxRequests: financialRateLimitMax,
    tenantMaxRequests: financialTenantRateLimitMax,
    windowMs: financialRateLimitWindowMs,
  });

  router.use(createHealthRouter(env, effectiveRedisProvider));
  router.use(
    '/v1/auth',
    createAuthRouter({
      env,
      jwtService,
      redisProvider: effectiveRedisProvider,
      authRateLimitMax,
      authRateLimitWindowMs,
    })
  );
  router.use('/v1/tenants', createTenantRouter({ jwtService, logger }));
  router.use(
    '/v1/ledger',
    createLedgerRouter({ jwtService, logger, financialWriteLimiter })
  );
  router.use(
    '/v1/transactions',
    createTransactionRouter({ env, jwtService, lockManager, logger, financialWriteLimiter })
  );
  return router;
}
