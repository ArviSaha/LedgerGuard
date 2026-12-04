import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import dotenv from 'dotenv';
import { z } from 'zod';
import {
  DEFAULT_IDEMPOTENCY_PENDING_LEASE_MS,
  ENV_MIN_DEADLINE_SAFETY_MARGIN_MS,
  ENV_MIN_IDEMPOTENCY_PENDING_LEASE_MS,
  ENV_MIN_TRANSACTION_ATTEMPT_TIMEOUT_MS,
  MAX_IDEMPOTENCY_PENDING_LEASE_MS,
  resolveTransactionAttemptBudget,
} from '../idempotency/idempotency.policy.js';
import { ConfigurationError } from '../utils/errors.js';

export type TrustProxySetting = boolean | number | string | string[];

const NAMED_EXPRESS_PROXY_SUBNETS = new Set(['loopback', 'linklocal', 'uniquelocal']);

function isValidIpOrCidr(token: string): boolean {
  // Reject IPv6 zone identifiers (e.g., fe80::1%lo) because Express proxy-addr rejects them
  // despite Node's net.isIP() accepting interface zone suffixes.
  if (token.includes('%')) {
    return false;
  }

  const slashIdx = token.indexOf('/');
  if (slashIdx === -1) {
    return net.isIP(token) !== 0;
  }
  const ip = token.slice(0, slashIdx);
  const prefixStr = token.slice(slashIdx + 1);
  const ipVersion = net.isIP(ip);
  if (ipVersion === 4) {
    // Reject /0 (0.0.0.0/0 trusts all hosts and throws TypeError inside Express proxy-addr)
    return /^(?:[1-9]|[12]\d|3[0-2])$/.test(prefixStr);
  }
  if (ipVersion === 6) {
    // Reject /0 (::/0 trusts all hosts and throws TypeError inside Express proxy-addr)
    return /^(?:[1-9]|[1-9]\d|1[01]\d|12[0-8])$/.test(prefixStr);
  }
  return false;
}

/**
 * Parses TRUST_PROXY safely without silently coercing invalid strings to false or accepting
 * unrestricted `TRUST_PROXY=true` (which permits X-Forwarded-For IP spoofing on proxy-facing APIs).
 */
function parseTrustProxySetting(raw: string): TrustProxySetting | null {
  const trimmed = raw.trim();
  const lower = trimmed.toLowerCase();

  if (lower === 'false' || lower === '0') {
    return false;
  }

  // Explicitly disallow bare "true" because it trusts arbitrary client-supplied proxy headers
  if (lower === 'true') {
    return null;
  }

  if (/^(?:[1-9]|10)$/.test(lower)) {
    return Number.parseInt(lower, 10);
  }

  if (trimmed.length === 0) {
    return null;
  }

  const tokens = trimmed
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part.length > 0);

  if (tokens.length === 0) {
    return null;
  }

  const allValid = tokens.every(
    (token) => NAMED_EXPRESS_PROXY_SUBNETS.has(token.toLowerCase()) || isValidIpOrCidr(token)
  );
  if (!allValid) {
    return null;
  }

  const normalized = tokens.map((token) =>
    NAMED_EXPRESS_PROXY_SUBNETS.has(token.toLowerCase()) ? token.toLowerCase() : token
  );
  return normalized.length === 1 ? normalized[0]! : normalized;
}

function isValidHttpUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

const rawEnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error']).default('info'),
  MONGODB_CONTROL_URI: z
    .string({ required_error: 'MONGODB_CONTROL_URI is required' })
    .trim()
    .min(1, 'MONGODB_CONTROL_URI cannot be empty')
    .refine(
      (uri) => uri.startsWith('mongodb://') || uri.startsWith('mongodb+srv://'),
      'MONGODB_CONTROL_URI must start with mongodb:// or mongodb+srv://'
    ),
  MONGODB_CONNECT_TIMEOUT_MS: z.coerce.number().int().min(500).max(30000).default(3000),
  CORS_ALLOWED_ORIGINS: z
    .string({ required_error: 'CORS_ALLOWED_ORIGINS is required' })
    .trim()
    .min(1, 'CORS_ALLOWED_ORIGINS cannot be empty')
    .transform((raw) =>
      raw
        .split(',')
        .map((item) => item.trim())
        .filter((item) => item.length > 0)
    )
    .refine(
      (origins) => origins.length > 0 && origins.every(isValidHttpUrl),
      'CORS_ALLOWED_ORIGINS must contain one or more valid http:// or https:// origins'
    ),
  REDIS_URL: z
    .string()
    .trim()
    .optional()
    .transform((val) => (val && val.length > 0 ? val : undefined))
    .refine(
      (uri) => uri === undefined || uri.startsWith('redis://') || uri.startsWith('rediss://'),
      'REDIS_URL must start with redis:// or rediss://'
    ),
  REDIS_CONNECT_TIMEOUT_MS: z.coerce.number().int().min(500).max(30000).default(3000),
  REDIS_LOCK_TTL_MS: z.coerce.number().int().min(500).max(120000).default(10000),
  REDIS_LOCK_ACQUIRE_TIMEOUT_MS: z.coerce.number().int().min(500).max(60000).default(10000),
  IDEMPOTENCY_PENDING_LEASE_MS: z.coerce
    .number()
    .int('IDEMPOTENCY_PENDING_LEASE_MS must be an integer')
    .min(
      ENV_MIN_IDEMPOTENCY_PENDING_LEASE_MS,
      `IDEMPOTENCY_PENDING_LEASE_MS must be >= ${ENV_MIN_IDEMPOTENCY_PENDING_LEASE_MS}ms`
    )
    .max(
      MAX_IDEMPOTENCY_PENDING_LEASE_MS,
      `IDEMPOTENCY_PENDING_LEASE_MS must be <= ${MAX_IDEMPOTENCY_PENDING_LEASE_MS}ms to remain compatible with MongoDB 60s default transaction lifetime limit`
    )
    .default(DEFAULT_IDEMPOTENCY_PENDING_LEASE_MS),
  TRANSACTION_ATTEMPT_TIMEOUT_MS: z.preprocess(
    (val) => (typeof val === 'string' && val.trim() === '' ? undefined : val),
    z.coerce
      .number()
      .int('TRANSACTION_ATTEMPT_TIMEOUT_MS must be an integer')
      .min(
        ENV_MIN_TRANSACTION_ATTEMPT_TIMEOUT_MS,
        `TRANSACTION_ATTEMPT_TIMEOUT_MS must be >= ${ENV_MIN_TRANSACTION_ATTEMPT_TIMEOUT_MS}ms`
      )
      .max(
        MAX_IDEMPOTENCY_PENDING_LEASE_MS - ENV_MIN_DEADLINE_SAFETY_MARGIN_MS,
        `TRANSACTION_ATTEMPT_TIMEOUT_MS cannot exceed ${MAX_IDEMPOTENCY_PENDING_LEASE_MS - ENV_MIN_DEADLINE_SAFETY_MARGIN_MS}ms`
      )
      .optional()
  ),
  TRUST_PROXY: z
    .string()
    .optional()
    .default('false')
    .superRefine((raw, ctx) => {
      if (parseTrustProxySetting(raw) === null) {
        const lower = raw.trim().toLowerCase();
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message:
            lower === 'true'
              ? 'TRUST_PROXY="true" is unsafe and forbidden; specify "false", hop count "1"-"10", or loopback/linklocal/uniquelocal/IP-CIDR list'
              : 'TRUST_PROXY must be "false", an integer hop count between 1 and 10, or comma-separated loopback/linklocal/uniquelocal/valid non-zero IP/CIDR entries (no % zone IDs)',
        });
      }
    })
    .transform((raw): TrustProxySetting => parseTrustProxySetting(raw) ?? false),
  FINANCIAL_WRITE_RATE_LIMIT_WINDOW_MS: z.coerce
    .number()
    .int()
    .min(1000)
    .max(3600000)
    .default(60000),
  FINANCIAL_WRITE_RATE_LIMIT_MAX: z.coerce
    .number()
    .int()
    .min(1)
    .max(100000)
    .default(120),
  FINANCIAL_TENANT_RATE_LIMIT_MAX: z.coerce
    .number()
    .int()
    .min(1)
    .max(500000)
    .default(600),
  AUTH_RATE_LIMIT_WINDOW_MS: z.coerce
    .number()
    .int()
    .min(1000)
    .max(3600000)
    .default(900000),
  AUTH_RATE_LIMIT_MAX: z.coerce
    .number()
    .int()
    .min(1)
    .max(10000)
    .default(25),
  RSA_PRIVATE_KEY_PATH: z.string().trim().min(1).default('./keys/private.pem'),
  RSA_PUBLIC_KEY_PATH: z.string().trim().min(1).default('./keys/public.pem'),
  JWT_ACCESS_EXPIRY: z.string().trim().min(1).default('15m'),
  JWT_REFRESH_EXPIRY: z.string().trim().min(1).default('7d'),
  JWT_ISSUER: z.string().trim().min(1).default('ledgerguard-api'),
  JWT_AUDIENCE: z.string().trim().min(1).default('ledgerguard-clients'),
  BCRYPT_ROUNDS: z.coerce
    .number()
    .int()
    .min(12, 'BCRYPT_ROUNDS must be at least 12 for password security')
    .max(15)
    .default(12),
});

export const envSchema = rawEnvSchema
  .superRefine((data, ctx) => {
    if (data.TRANSACTION_ATTEMPT_TIMEOUT_MS !== undefined) {
      try {
        resolveTransactionAttemptBudget({
          pendingLeaseMs: data.IDEMPOTENCY_PENDING_LEASE_MS,
          attemptTimeoutMs: data.TRANSACTION_ATTEMPT_TIMEOUT_MS,
          minLeaseMs: ENV_MIN_IDEMPOTENCY_PENDING_LEASE_MS,
          source: 'env',
        });
      } catch (err: unknown) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['TRANSACTION_ATTEMPT_TIMEOUT_MS'],
          message: err instanceof Error ? err.message : String(err),
        });
      }
    }
  })
  .transform((data) => {
    const budget = resolveTransactionAttemptBudget({
      pendingLeaseMs: data.IDEMPOTENCY_PENDING_LEASE_MS,
      attemptTimeoutMs: data.TRANSACTION_ATTEMPT_TIMEOUT_MS,
      minLeaseMs: ENV_MIN_IDEMPOTENCY_PENDING_LEASE_MS,
      source: 'env',
    });
    return {
      ...data,
      IDEMPOTENCY_PENDING_LEASE_MS: budget.pendingLeaseMs,
      TRANSACTION_ATTEMPT_TIMEOUT_MS: budget.attemptTimeoutMs,
    };
  });

export type AppEnv = z.infer<typeof envSchema>;

export interface EnvValidationIssue {
  field: string;
  message: string;
}

/**
 * Validates environment variables using Zod without logging or exposing secret values.
 */
export function parseEnv(rawEnv: Record<string, string | undefined>): AppEnv {
  const result = envSchema.safeParse(rawEnv);

  if (!result.success) {
    const issues: EnvValidationIssue[] = result.error.issues.map((issue) => ({
      field: issue.path.join('.') || 'env',
      message: issue.message,
    }));

    const summary = issues.map((item) => `  - ${item.field}: ${item.message}`).join('\n');
    throw new ConfigurationError(`Environment validation failed:\n${summary}`, issues);
  }

  return result.data;
}

function locateDotEnvFile(): string | undefined {
  const candidates = [
    path.resolve(process.cwd(), '.env'),
    path.resolve(process.cwd(), '../../.env'),
  ];
  return candidates.find((candidate) => fs.existsSync(candidate));
}

/**
 * Loads optional .env file from disk and validates process.env strictly at startup.
 */
export function loadEnv(): AppEnv {
  const dotEnvPath = locateDotEnvFile();
  if (dotEnvPath !== undefined) {
    dotenv.config({ path: dotEnvPath });
  }
  return parseEnv(process.env);
}
