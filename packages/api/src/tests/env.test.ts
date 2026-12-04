import { describe, expect, it } from 'vitest';
import { createApp } from '../app.js';
import { parseEnv } from '../config/env.js';
import { ConfigurationError } from '../utils/errors.js';
import { createTestJwtService } from './helpers/test-keys.js';

const validBaseEnv: Record<string, string> = {
  NODE_ENV: 'development',
  PORT: '3000',
  MONGODB_CONTROL_URI: 'mongodb://localhost:27017/ledgerguard_control?replicaSet=rs0',
  CORS_ALLOWED_ORIGINS: 'http://localhost:5173',
};

describe('Environment configuration validation', () => {
  it('parses valid environment variables with defaults', () => {
    const parsed = parseEnv(validBaseEnv);

    expect(parsed.NODE_ENV).toBe('development');
    expect(parsed.PORT).toBe(3000);
    expect(parsed.LOG_LEVEL).toBe('info');
    expect(parsed.MONGODB_CONNECT_TIMEOUT_MS).toBe(3000);
    expect(parsed.CORS_ALLOWED_ORIGINS).toEqual(['http://localhost:5173']);
    expect(parsed.REDIS_URL).toBeUndefined();
    expect(parsed.REDIS_CONNECT_TIMEOUT_MS).toBe(3000);
    expect(parsed.REDIS_LOCK_TTL_MS).toBe(10000);
    expect(parsed.REDIS_LOCK_ACQUIRE_TIMEOUT_MS).toBe(10000);
    expect(parsed.IDEMPOTENCY_PENDING_LEASE_MS).toBe(20000);
    expect(parsed.TRANSACTION_ATTEMPT_TIMEOUT_MS).toBe(16000);
    expect(parsed.TRUST_PROXY).toBe(false);
    expect(parsed.FINANCIAL_WRITE_RATE_LIMIT_WINDOW_MS).toBe(60000);
    expect(parsed.FINANCIAL_WRITE_RATE_LIMIT_MAX).toBe(120);
    expect(parsed.FINANCIAL_TENANT_RATE_LIMIT_MAX).toBe(600);
    expect(parsed.AUTH_RATE_LIMIT_WINDOW_MS).toBe(900000);
    expect(parsed.AUTH_RATE_LIMIT_MAX).toBe(25);
    expect(parsed.RSA_PRIVATE_KEY_PATH).toBe('./keys/private.pem');
    expect(parsed.RSA_PUBLIC_KEY_PATH).toBe('./keys/public.pem');
    expect(parsed.JWT_ACCESS_EXPIRY).toBe('15m');
    expect(parsed.JWT_REFRESH_EXPIRY).toBe('7d');
    expect(parsed.JWT_ISSUER).toBe('ledgerguard-api');
    expect(parsed.JWT_AUDIENCE).toBe('ledgerguard-clients');
    expect(parsed.BCRYPT_ROUNDS).toBe(12);
  });

  it('rejects BCRYPT_ROUNDS below minimum cost factor 12', () => {
    expect(() =>
      parseEnv({
        ...validBaseEnv,
        BCRYPT_ROUNDS: '10',
      })
    ).toThrow(/BCRYPT_ROUNDS|12/);
  });

  it('parses multiple comma-separated CORS origins and optional REDIS_URL', () => {
    const parsed = parseEnv({
      ...validBaseEnv,
      CORS_ALLOWED_ORIGINS: 'http://localhost:5173, https://app.ledgerguard.example',
      REDIS_URL: 'rediss://default:secret@redis.example.com:6379',
    });

    expect(parsed.CORS_ALLOWED_ORIGINS).toEqual([
      'http://localhost:5173',
      'https://app.ledgerguard.example',
    ]);
    expect(parsed.REDIS_URL).toBe('rediss://default:secret@redis.example.com:6379');
  });

  it('throws clear ConfigurationError when required variables are missing', () => {
    expect(() => parseEnv({})).toThrowError(ConfigurationError);

    try {
      parseEnv({});
    } catch (err: unknown) {
      expect(err).toBeInstanceOf(ConfigurationError);
      const message = (err as ConfigurationError).message;
      expect(message).toContain('MONGODB_CONTROL_URI');
      expect(message).toContain('CORS_ALLOWED_ORIGINS');
    }
  });

  it('rejects malformed URIs, ports, and origins without leaking raw secret values', () => {
    const secretPassword = 'super_secret_password_987';
    expect(() =>
      parseEnv({
        NODE_ENV: 'production',
        PORT: 'not-a-number',
        MONGODB_CONTROL_URI: `https://user:${secretPassword}@wrong-protocol.example.com/db`,
        CORS_ALLOWED_ORIGINS: 'ftp://invalid-origin.example.com',
        REDIS_URL: 'http://invalid-redis-scheme',
      })
    ).toThrowError(ConfigurationError);

    try {
      parseEnv({
        PORT: '99999',
        MONGODB_CONTROL_URI: `https://user:${secretPassword}@wrong.example.com`,
        CORS_ALLOWED_ORIGINS: 'not-a-url',
      });
    } catch (err: unknown) {
      const message = (err as ConfigurationError).message;
      expect(message).toContain('PORT');
      expect(message).toContain('MONGODB_CONTROL_URI');
      expect(message).toContain('CORS_ALLOWED_ORIGINS');
      expect(message).not.toContain(secretPassword);
    }
  });

  it('Phase 3B.2 / 3B.3: parses explicit safe TRUST_PROXY values and auth/tenant rate limits, rejecting invalid, /0 CIDRs, % zone IDs, or unrestricted TRUST_PROXY', () => {
    expect(parseEnv({ ...validBaseEnv, TRUST_PROXY: '0' }).TRUST_PROXY).toBe(false);
    expect(parseEnv({ ...validBaseEnv, TRUST_PROXY: '1' }).TRUST_PROXY).toBe(1);
    expect(parseEnv({ ...validBaseEnv, TRUST_PROXY: '2' }).TRUST_PROXY).toBe(2);
    expect(parseEnv({ ...validBaseEnv, TRUST_PROXY: '10' }).TRUST_PROXY).toBe(10);
    expect(parseEnv({ ...validBaseEnv, TRUST_PROXY: 'loopback' }).TRUST_PROXY).toBe('loopback');
    expect(parseEnv({ ...validBaseEnv, TRUST_PROXY: 'linklocal' }).TRUST_PROXY).toBe('linklocal');
    expect(parseEnv({ ...validBaseEnv, TRUST_PROXY: 'uniquelocal' }).TRUST_PROXY).toBe(
      'uniquelocal'
    );
    expect(parseEnv({ ...validBaseEnv, TRUST_PROXY: '10.0.0.0/8' }).TRUST_PROXY).toBe(
      '10.0.0.0/8'
    );
    expect(parseEnv({ ...validBaseEnv, TRUST_PROXY: '2001:db8::/32' }).TRUST_PROXY).toBe(
      '2001:db8::/32'
    );
    expect(parseEnv({ ...validBaseEnv, TRUST_PROXY: 'loopback, 10.0.0.0/8' }).TRUST_PROXY).toEqual([
      'loopback',
      '10.0.0.0/8',
    ]);

    // Verify parsed TRUST_PROXY settings apply cleanly to Express without runtime proxy-addr errors
    const { jwtService } = createTestJwtService();
    for (const rawProxy of ['1', '2', 'loopback', '10.0.0.0/8', 'fc00::/7', '2001:db8::/32']) {
      const parsedProxyEnv = parseEnv({ ...validBaseEnv, TRUST_PROXY: rawProxy });
      const proxyApp = createApp({ env: parsedProxyEnv, jwtService });
      expect(proxyApp.get('trust proxy')).toEqual(parsedProxyEnv.TRUST_PROXY);
    }

    const configuredLimits = parseEnv({
      ...validBaseEnv,
      FINANCIAL_TENANT_RATE_LIMIT_MAX: '1500',
      AUTH_RATE_LIMIT_WINDOW_MS: '60000',
      AUTH_RATE_LIMIT_MAX: '40',
    });
    expect(configuredLimits.FINANCIAL_TENANT_RATE_LIMIT_MAX).toBe(1500);
    expect(configuredLimits.AUTH_RATE_LIMIT_WINDOW_MS).toBe(60000);
    expect(configuredLimits.AUTH_RATE_LIMIT_MAX).toBe(40);

    for (const invalidProxy of [
      'true',
      'TRUE',
      '0.0.0.0/0',
      '::/0',
      '10.0.0.1/0',
      'fe80::1%lo',
      'fe80::1%eth0/64',
      'yes',
      'invalid-proxy',
      '11',
      '01',
      '-1',
      '0x1',
      '1abc',
      '127.0.0.999',
      '10.0.0.1/33',
      '2001:db8::/129',
      '',
      '   ',
    ]) {
      expect(() =>
        parseEnv({
          ...validBaseEnv,
          NODE_ENV: 'production',
          TRUST_PROXY: invalidProxy,
        })
      ).toThrowError(ConfigurationError);
    }
  });

  it('Phase 3B.4 Config Boundaries: validates IDEMPOTENCY_PENDING_LEASE_MS bounds, independent scaling from Redis TTL, and deadline safety margin', () => {
    // Explicit lease independent of REDIS_LOCK_TTL_MS derives bounded attempt timeout
    const minLeaseEnv = parseEnv({
      ...validBaseEnv,
      REDIS_LOCK_TTL_MS: '60000',
      IDEMPOTENCY_PENDING_LEASE_MS: '5000',
    });
    expect(minLeaseEnv.REDIS_LOCK_TTL_MS).toBe(60000);
    expect(minLeaseEnv.IDEMPOTENCY_PENDING_LEASE_MS).toBe(5000);
    expect(minLeaseEnv.TRANSACTION_ATTEMPT_TIMEOUT_MS).toBe(4000);

    const maxLeaseEnv = parseEnv({
      ...validBaseEnv,
      IDEMPOTENCY_PENDING_LEASE_MS: '45000',
    });
    expect(maxLeaseEnv.IDEMPOTENCY_PENDING_LEASE_MS).toBe(45000);
    expect(maxLeaseEnv.TRANSACTION_ATTEMPT_TIMEOUT_MS).toBe(40000);

    const explicitValidTimeout = parseEnv({
      ...validBaseEnv,
      IDEMPOTENCY_PENDING_LEASE_MS: '20000',
      TRANSACTION_ATTEMPT_TIMEOUT_MS: '18000',
    });
    expect(explicitValidTimeout.TRANSACTION_ATTEMPT_TIMEOUT_MS).toBe(18000);

    // Invalid / excessive pending lease values must be rejected cleanly
    for (const badLease of ['0', '-500', '4999', '45001', '60000', '120000', '10000.5', 'abc']) {
      expect(() =>
        parseEnv({
          ...validBaseEnv,
          IDEMPOTENCY_PENDING_LEASE_MS: badLease,
        })
      ).toThrowError(ConfigurationError);
    }

    // Attempt timeouts violating safety margin below IDEMPOTENCY_PENDING_LEASE_MS must reject
    // (must never silently inflate IDEMPOTENCY_PENDING_LEASE_MS)
    for (const badTimeout of ['0', '-100', '499', '18001', '19500', '20000', '25000']) {
      expect(() =>
        parseEnv({
          ...validBaseEnv,
          IDEMPOTENCY_PENDING_LEASE_MS: '20000',
          TRANSACTION_ATTEMPT_TIMEOUT_MS: badTimeout,
        })
      ).toThrowError(ConfigurationError);
    }
  });
});
