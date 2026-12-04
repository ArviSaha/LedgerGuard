import type { Request, RequestHandler } from 'express';
import {
  rateLimit,
  type ClientRateLimitInfo,
  type IncrementResponse,
  type Options,
  type Store,
} from 'express-rate-limit';
import { getAuthContext } from '../auth/auth.middleware.js';
import type { AppEnv } from '../config/env.js';
import type { RedisProvider } from '../redis/distributed-lock.js';
import { redisManager } from '../redis/redis-client.js';
import { getTenantContext } from '../tenants/tenant.middleware.js';
import { AppError, RedisUnavailableError } from '../utils/errors.js';

const RATE_LIMIT_INCREMENT_LUA = `
local current = redis.call("INCR", KEYS[1])
if current == 1 then
  redis.call("PEXPIRE", KEYS[1], ARGV[1])
else
  local ttl = redis.call("PTTL", KEYS[1])
  if ttl < 0 then
    redis.call("PEXPIRE", KEYS[1], ARGV[1])
  end
end
local remaining = redis.call("PTTL", KEYS[1])
if remaining < 0 then
  remaining = tonumber(ARGV[1])
end
return { current, remaining }
`;

function wrapRedisRateLimitError(action: string, err: unknown): RedisUnavailableError {
  if (err instanceof RedisUnavailableError) {
    return err;
  }
  const msg = err instanceof Error ? err.message : String(err);
  return new RedisUnavailableError(`Redis rate-limit ${action} failed: ${msg}`, err);
}

/**
 * Shared Redis-backed fixed-window rate-limit Store for multi-instance API deployments.
 *
 * Failure posture: ALWAYS fails closed with 503 REDIS_UNAVAILABLE when Redis is unconfigured or
 * disconnected. Never silently falls back to per-process in-memory counting.
 */
export class RedisRateLimitStore implements Store {
  public readonly localKeys = false;
  public readonly prefix: string;
  private readonly redisProvider: RedisProvider;
  private windowMs = 60_000;

  constructor(params: { prefix: string; redisProvider?: RedisProvider }) {
    this.prefix = params.prefix;
    this.redisProvider = params.redisProvider ?? redisManager;
  }

  public init(options: Options): void {
    this.windowMs = options.windowMs;
  }

  public async get(key: string): Promise<ClientRateLimitInfo | undefined> {
    const fullKey = `${this.prefix}${key}`;
    try {
      const client = this.redisProvider.getClient();
      const rawVal = await client.get(fullKey);
      if (rawVal === null) {
        return undefined;
      }
      const totalHits = Number.parseInt(rawVal, 10);
      if (!Number.isSafeInteger(totalHits) || totalHits < 0) {
        return undefined;
      }
      const pttl = await client.pttl(fullKey);
      return {
        totalHits,
        resetTime: pttl > 0 ? new Date(Date.now() + pttl) : undefined,
      };
    } catch (err: unknown) {
      throw wrapRedisRateLimitError('read', err);
    }
  }

  public async increment(key: string): Promise<IncrementResponse> {
    const fullKey = `${this.prefix}${key}`;
    try {
      const client = this.redisProvider.getClient();
      const rawReply = await client.eval(
        RATE_LIMIT_INCREMENT_LUA,
        1,
        fullKey,
        String(this.windowMs)
      );
      if (!Array.isArray(rawReply) || rawReply.length < 2) {
        throw new Error('Unexpected Redis EVAL rate-limit response shape');
      }
      const totalHits = Number(rawReply[0]);
      const ttlMs = Math.max(1, Number(rawReply[1]));
      if (!Number.isSafeInteger(totalHits) || totalHits < 1) {
        throw new Error(`Invalid rate-limit counter reply: ${String(rawReply[0])}`);
      }
      return {
        totalHits,
        resetTime: new Date(Date.now() + ttlMs),
      };
    } catch (err: unknown) {
      throw wrapRedisRateLimitError('increment', err);
    }
  }

  public async decrement(key: string): Promise<void> {
    const fullKey = `${this.prefix}${key}`;
    try {
      const client = this.redisProvider.getClient();
      await client.decr(fullKey);
    } catch (err: unknown) {
      throw wrapRedisRateLimitError('decrement', err);
    }
  }

  public async resetKey(key: string): Promise<void> {
    const fullKey = `${this.prefix}${key}`;
    try {
      const client = this.redisProvider.getClient();
      await client.del(fullKey);
    } catch (err: unknown) {
      throw wrapRedisRateLimitError('resetKey', err);
    }
  }
}

export interface FinancialRateLimiterOptions {
  env: AppEnv;
  redisProvider?: RedisProvider;
  maxRequests?: number;
  tenantMaxRequests?: number;
  windowMs?: number;
}

export interface AuthRateLimiterOptions {
  env: AppEnv;
  redisProvider?: RedisProvider;
  maxRequests?: number;
  windowMs?: number;
}

function normalizeRateLimitSegment(raw: string): string {
  const trimmed = raw.trim();
  return trimmed.length > 0 ? encodeURIComponent(trimmed) : 'unknown';
}

/**
 * Protects financial mutation endpoints with shared Redis-backed rate limiting:
 *   1. Per-user + tenant bucket: `lg:rl:financial:<tenantId>:<userId>`
 *   2. Tenant-wide aggregate ceiling: `lg:rl:tenant:<tenantId>`
 *
 * Must be mounted AFTER `requireAuth` and `resolveTenantContext` so tenant/user identities
 * come exclusively from verified server-side WeakMap context (never from X-Tenant-Id headers).
 */
export function createFinancialWriteRateLimiters({
  env,
  redisProvider,
  maxRequests,
  tenantMaxRequests,
  windowMs,
}: FinancialRateLimiterOptions): RequestHandler[] {
  const effectiveWindowMs = windowMs ?? env.FINANCIAL_WRITE_RATE_LIMIT_WINDOW_MS;

  const perUserLimiter = rateLimit({
    windowMs: effectiveWindowMs,
    limit: maxRequests ?? env.FINANCIAL_WRITE_RATE_LIMIT_MAX,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    passOnStoreError: false,
    store: new RedisRateLimitStore({
      prefix: 'lg:rl:financial:',
      redisProvider,
    }),
    keyGenerator: (req: Request): string => {
      const tenantId = normalizeRateLimitSegment(getTenantContext(req).tenant._id.toString());
      const userId = normalizeRateLimitSegment(getAuthContext(req).userId);
      return `${tenantId}:${userId}`;
    },
    handler: (_req, _res, next) => {
      next(
        new AppError(
          429,
          'FINANCIAL_RATE_LIMIT_EXCEEDED',
          'Too many financial write requests; please retry shortly'
        )
      );
    },
  });

  const perTenantLimiter = rateLimit({
    windowMs: effectiveWindowMs,
    limit: tenantMaxRequests ?? env.FINANCIAL_TENANT_RATE_LIMIT_MAX,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    passOnStoreError: false,
    store: new RedisRateLimitStore({
      prefix: 'lg:rl:tenant:',
      redisProvider,
    }),
    keyGenerator: (req: Request): string =>
      normalizeRateLimitSegment(getTenantContext(req).tenant._id.toString()),
    handler: (_req, _res, next) => {
      next(
        new AppError(
          429,
          'TENANT_RATE_LIMIT_EXCEEDED',
          'Tenant financial write aggregate rate limit exceeded; please retry shortly'
        )
      );
    },
  });

  return [perUserLimiter, perTenantLimiter];
}

/**
 * Protects authentication routes via shared Redis-backed counters (`lg:rl:auth:<identity>`).
 * Fails closed with 503 REDIS_UNAVAILABLE during Redis outages.
 */
export function createAuthRateLimiter({
  env,
  redisProvider,
  maxRequests,
  windowMs,
}: AuthRateLimiterOptions): RequestHandler {
  return rateLimit({
    windowMs: windowMs ?? env.AUTH_RATE_LIMIT_WINDOW_MS,
    limit: maxRequests ?? env.AUTH_RATE_LIMIT_MAX,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    passOnStoreError: false,
    store: new RedisRateLimitStore({
      prefix: 'lg:rl:auth:',
      redisProvider,
    }),
    keyGenerator: (req: Request): string => normalizeRateLimitSegment(req.ip ?? 'unknown'),
    handler: (_req, _res, next) => {
      next(
        new AppError(
          429,
          'RATE_LIMIT_EXCEEDED',
          'Too many authentication requests, please retry later'
        )
      );
    },
  });
}
