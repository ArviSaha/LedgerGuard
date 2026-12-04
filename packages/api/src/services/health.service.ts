import type { AppEnv } from '../config/env.js';
import {
  tenantRegistry,
  type DatabaseHealth,
  type ReplicaSetVerification,
} from '../database/tenant-registry.js';
import { redisManager, type RedisHealth } from '../redis/redis-client.js';

export interface RedisHealthClient {
  getHealth(): RedisHealth;
  ping(): Promise<boolean>;
}

export interface ReadinessFlags {
  financialWritesReady: boolean;
  authenticationReady: boolean;
  diagnosticsReady: boolean;
  degradedReasons: string[];
}

export interface LivenessPayload {
  status: 'alive';
  check: 'liveness';
  service: '@ledgerguard/api';
  version: string;
  environment: AppEnv['NODE_ENV'];
  timestamp: string;
  uptimeSeconds: number;
  dependencies: {
    mongodb: DatabaseHealth;
    redis: RedisHealth;
  };
}

export interface HealthPayload {
  status: 'ok' | 'degraded';
  check: 'readiness';
  service: '@ledgerguard/api';
  version: string;
  environment: AppEnv['NODE_ENV'];
  timestamp: string;
  uptimeSeconds: number;
  readiness: ReadinessFlags;
  dependencies: {
    mongodb: DatabaseHealth & {
      replicaSet?: ReplicaSetVerification;
    };
    redis: RedisHealth;
  };
}

export interface LivenessEvaluation {
  httpStatus: 200;
  payload: LivenessPayload;
}

export interface HealthEvaluation {
  httpStatus: 200 | 503;
  payload: HealthPayload;
}

function resolveRedisClientSnapshot(
  env: AppEnv,
  current: RedisHealth
): RedisHealth {
  if (!env.REDIS_URL) {
    return {
      status: 'not_configured',
      configured: false,
      ready: false,
      error: null,
      message:
        env.NODE_ENV === 'production'
          ? 'REDIS_URL is required in production for distributed locking and rate limiting'
          : 'REDIS_URL is not configured',
    };
  }
  if (!current.configured) {
    return {
      status: 'disconnected',
      configured: true,
      ready: false,
      error: current.error,
      message: current.error ?? 'REDIS_URL is configured but Redis client has not connected',
    };
  }
  return current;
}

/**
 * Evaluates lightweight non-blocking process liveness for /api/health/live.
 * Always returns HTTP 200 while Express can serve requests so diagnostics remain reachable
 * even when MongoDB or Redis infrastructure is degraded.
 */
export function evaluateLivenessHealth(
  env: AppEnv,
  redisHealthClient: RedisHealthClient = redisManager
): LivenessEvaluation {
  const mongodb = tenantRegistry.getControlDatabaseHealth();
  const redis = resolveRedisClientSnapshot(env, redisHealthClient.getHealth());

  return {
    httpStatus: 200,
    payload: {
      status: 'alive',
      check: 'liveness',
      service: '@ledgerguard/api',
      version: '0.1.0',
      environment: env.NODE_ENV,
      timestamp: new Date().toISOString(),
      uptimeSeconds: Number(process.uptime().toFixed(2)),
      dependencies: {
        mongodb,
        redis,
      },
    },
  };
}

/**
 * Evaluates live control-plane database and Redis readiness for financial and auth traffic.
 * Never fabricates healthy status when dependencies are disconnected, unconfigured in production,
 * or unresponsive to live pings.
 */
export async function evaluateSystemHealth(
  env: AppEnv,
  redisHealthClient: RedisHealthClient = redisManager
): Promise<HealthEvaluation> {
  const mongodb = tenantRegistry.getControlDatabaseHealth();
  const mongoHealthy = mongodb.status === 'connected';
  const replicaSet = mongoHealthy ? await tenantRegistry.verifyReplicaSetSupport() : undefined;

  let redis: RedisHealth;
  if (!env.REDIS_URL) {
    redis = resolveRedisClientSnapshot(env, redisHealthClient.getHealth());
  } else {
    const current = redisHealthClient.getHealth();
    if (!current.configured) {
      redis = resolveRedisClientSnapshot(env, current);
    } else {
      if (current.ready) {
        await redisHealthClient.ping();
      }
      redis = redisHealthClient.getHealth();
    }
  }

  const isProduction = env.NODE_ENV === 'production';
  const degradedReasons: string[] = [];

  if (!mongoHealthy) {
    degradedReasons.push('MONGODB_DISCONNECTED');
  } else if (replicaSet !== undefined && !replicaSet.supportsTransactions) {
    degradedReasons.push('MONGODB_TRANSACTIONS_UNSUPPORTED');
  }

  if (!env.REDIS_URL) {
    degradedReasons.push(
      isProduction ? 'REDIS_NOT_CONFIGURED_IN_PRODUCTION' : 'REDIS_NOT_CONFIGURED'
    );
  } else if (!redis.ready) {
    degradedReasons.push('REDIS_UNAVAILABLE');
  }

  const financialWritesReady =
    mongoHealthy && (replicaSet?.supportsTransactions ?? false) && redis.ready;
  const authenticationReady = mongoHealthy && redis.ready;

  // In production or when REDIS_URL is configured, Redis must be live and responsive for 200 ready;
  // in production MongoDB must also support multi-document ACID transactions.
  const redisReadyForOperationalHealth =
    isProduction || env.REDIS_URL !== undefined ? redis.ready : true;
  const mongoReadyForOperationalHealth = isProduction ? mongoHealthy && (replicaSet?.supportsTransactions ?? false) : mongoHealthy;
  const isHealthy = mongoReadyForOperationalHealth && redisReadyForOperationalHealth;

  return {
    httpStatus: isHealthy ? 200 : 503,
    payload: {
      status: isHealthy ? 'ok' : 'degraded',
      check: 'readiness',
      service: '@ledgerguard/api',
      version: '0.1.0',
      environment: env.NODE_ENV,
      timestamp: new Date().toISOString(),
      uptimeSeconds: Number(process.uptime().toFixed(2)),
      readiness: {
        financialWritesReady,
        authenticationReady,
        diagnosticsReady: true,
        degradedReasons,
      },
      dependencies: {
        mongodb: {
          ...mongodb,
          ...(replicaSet !== undefined ? { replicaSet } : {}),
        },
        redis,
      },
    },
  };
}
