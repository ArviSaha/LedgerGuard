import express, { type Router } from 'express';
import type { AppEnv } from '../config/env.js';
import type { RedisProvider } from '../redis/distributed-lock.js';
import { redisManager } from '../redis/redis-client.js';
import {
  evaluateLivenessHealth,
  evaluateSystemHealth,
  type RedisHealthClient,
} from '../services/health.service.js';
import { asyncHandler } from '../utils/async-handler.js';

function resolveRedisHealthClient(redisProvider?: RedisProvider): RedisHealthClient {
  if (
    redisProvider !== undefined &&
    'getHealth' in redisProvider &&
    typeof redisProvider.getHealth === 'function' &&
    'ping' in redisProvider &&
    typeof redisProvider.ping === 'function'
  ) {
    return redisProvider as unknown as RedisHealthClient;
  }
  return redisManager;
}

/**
 * Exposes diagnostic liveness (/api/health/live) and operational readiness
 * (/api/health and /api/health/ready), always exempt from rate limiting.
 */
export function createHealthRouter(env: AppEnv, redisProvider?: RedisProvider): Router {
  const router = express.Router();
  const healthRedisClient = resolveRedisHealthClient(redisProvider);

  router.get('/health/live', (_req, res) => {
    const liveness = evaluateLivenessHealth(env, healthRedisClient);
    res.status(liveness.httpStatus).json(liveness.payload);
  });

  const handleReadiness = asyncHandler(async (_req, res) => {
    const evaluation = await evaluateSystemHealth(env, healthRedisClient);
    res.status(evaluation.httpStatus).json(evaluation.payload);
  });

  router.get('/health/ready', handleReadiness);
  router.get('/health', handleReadiness);

  return router;
}
