import { generateKeyPairSync } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { JwtService, type RsaKeyPair } from '../../auth/jwt.service.js';
import type { AppEnv } from '../../config/env.js';
import {
  DEFAULT_IDEMPOTENCY_PENDING_LEASE_MS,
  resolveTransactionAttemptBudget,
} from '../../idempotency/idempotency.policy.js';

export interface TempKeyFiles extends RsaKeyPair {
  dir: string;
  privateKeyPath: string;
  publicKeyPath: string;
  cleanup: () => void;
}

/**
 * Generates an ephemeral RSA keypair in memory for unit/integration tests.
 */
export function generateTestRsaKeyPair(modulusLength = 2048): RsaKeyPair {
  const { publicKey, privateKey } = generateKeyPairSync('rsa', {
    modulusLength,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });

  return {
    privateKeyPem: privateKey,
    publicKeyPem: publicKey,
  };
}

/**
 * Writes an ephemeral RSA keypair to a temporary directory for tests exercising file-based env loading.
 */
export function createTempKeyFiles(modulusLength = 2048): TempKeyFiles {
  const keys = generateTestRsaKeyPair(modulusLength);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ledgerguard-test-keys-'));
  const privateKeyPath = path.join(dir, 'private.pem');
  const publicKeyPath = path.join(dir, 'public.pem');

  fs.writeFileSync(privateKeyPath, keys.privateKeyPem, { encoding: 'utf8', mode: 0o600 });
  fs.writeFileSync(publicKeyPath, keys.publicKeyPem, { encoding: 'utf8', mode: 0o644 });

  return {
    ...keys,
    dir,
    privateKeyPath,
    publicKeyPath,
    cleanup: () => {
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

/**
 * Builds an in-memory RS256 JwtService backed by ephemeral test keys.
 */
export function createTestJwtService(overrides?: {
  issuer?: string;
  audience?: string;
  accessExpirySeconds?: number;
  refreshExpirySeconds?: number;
  keys?: RsaKeyPair;
}): { jwtService: JwtService; keys: RsaKeyPair } {
  const keys = overrides?.keys ?? generateTestRsaKeyPair(2048);
  const jwtService = new JwtService({
    privateKeyPem: keys.privateKeyPem,
    publicKeyPem: keys.publicKeyPem,
    issuer: overrides?.issuer ?? 'ledgerguard-api',
    audience: overrides?.audience ?? 'ledgerguard-clients',
    accessExpirySeconds: overrides?.accessExpirySeconds ?? 900,
    refreshExpirySeconds: overrides?.refreshExpirySeconds ?? 604800,
  });
  return { jwtService, keys };
}

let cachedSharedTempKeys: TempKeyFiles | null = null;

/**
 * Returns shared temporary RSA PEM files for the current test process, cleaned up on exit.
 */
export function getSharedTestKeyFiles(): TempKeyFiles {
  if (cachedSharedTempKeys !== null && fs.existsSync(cachedSharedTempKeys.privateKeyPath)) {
    return cachedSharedTempKeys;
  }
  const files = createTempKeyFiles(2048);
  cachedSharedTempKeys = files;
  process.once('exit', () => {
    files.cleanup();
  });
  return files;
}

/**
 * Produces a complete test AppEnv conforming to the Phase 2 environment schema.
 */
export function buildTestAppEnv(overrides?: Partial<AppEnv>): AppEnv {
  const keyFiles = getSharedTestKeyFiles();
  const pendingLeaseMs =
    overrides?.IDEMPOTENCY_PENDING_LEASE_MS ?? DEFAULT_IDEMPOTENCY_PENDING_LEASE_MS;
  const resolvedAttemptTimeoutMs =
    overrides?.TRANSACTION_ATTEMPT_TIMEOUT_MS ??
    resolveTransactionAttemptBudget({ pendingLeaseMs }).attemptTimeoutMs;

  return {
    NODE_ENV: 'test',
    PORT: 3000,
    LOG_LEVEL: 'error',
    MONGODB_CONTROL_URI: 'mongodb://127.0.0.1:27017/ledgerguard_control',
    MONGODB_CONNECT_TIMEOUT_MS: 500,
    CORS_ALLOWED_ORIGINS: ['http://localhost:5173'],
    REDIS_URL: undefined,
    REDIS_CONNECT_TIMEOUT_MS: 3000,
    REDIS_LOCK_TTL_MS: 10000,
    REDIS_LOCK_ACQUIRE_TIMEOUT_MS: 10000,
    IDEMPOTENCY_PENDING_LEASE_MS: pendingLeaseMs,
    TRANSACTION_ATTEMPT_TIMEOUT_MS: resolvedAttemptTimeoutMs,
    TRUST_PROXY: false,
    FINANCIAL_WRITE_RATE_LIMIT_WINDOW_MS: 60000,
    FINANCIAL_WRITE_RATE_LIMIT_MAX: 120,
    FINANCIAL_TENANT_RATE_LIMIT_MAX: 600,
    AUTH_RATE_LIMIT_WINDOW_MS: 900000,
    AUTH_RATE_LIMIT_MAX: 25,
    RSA_PRIVATE_KEY_PATH: keyFiles.privateKeyPath,
    RSA_PUBLIC_KEY_PATH: keyFiles.publicKeyPath,
    JWT_ACCESS_EXPIRY: '15m',
    JWT_REFRESH_EXPIRY: '7d',
    JWT_ISSUER: 'ledgerguard-api',
    JWT_AUDIENCE: 'ledgerguard-clients',
    BCRYPT_ROUNDS: 12,
    ...overrides,
  };
}
