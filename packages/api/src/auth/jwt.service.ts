import { createPrivateKey, createPublicKey, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import type { AppEnv } from '../config/env.js';
import { AuthenticationError, ConfigurationError } from '../utils/errors.js';
import type { UserRole } from './user.model.js';

export interface RsaKeyPair {
  privateKeyPem: string;
  publicKeyPem: string;
}

export interface JwtConfig {
  privateKeyPem: string;
  publicKeyPem: string;
  issuer: string;
  audience: string;
  accessExpirySeconds: number;
  refreshExpirySeconds: number;
}

export interface AccessTokenPayload {
  sub: string;
  email: string;
  role: UserRole;
  globalRole: UserRole;
  tenantId: string | null;
  tokenType: 'access';
  jti: string;
  iss: string;
  aud: string;
  iat: number;
  exp: number;
}

export interface RefreshTokenPayload {
  sub: string;
  tenantId: string | null;
  tokenType: 'refresh';
  jti: string;
  iss: string;
  aud: string;
  iat: number;
  exp: number;
}

const accessTokenPayloadSchema = z.object({
  sub: z.string().min(1),
  email: z.string().email(),
  role: z.enum(['super_admin', 'tenant_admin', 'operator', 'viewer']),
  globalRole: z.enum(['super_admin', 'tenant_admin', 'operator', 'viewer']),
  tenantId: z.string().min(1).nullable(),
  tokenType: z.literal('access'),
  jti: z.string().min(1),
  iss: z.string().min(1),
  aud: z.string().min(1),
  iat: z.number().int(),
  exp: z.number().int(),
});

const refreshTokenPayloadSchema = z.object({
  sub: z.string().min(1),
  tenantId: z.string().min(1).nullable(),
  tokenType: z.literal('refresh'),
  jti: z.string().min(1),
  iss: z.string().min(1),
  aud: z.string().min(1),
  iat: z.number().int(),
  exp: z.number().int(),
});

const DURATION_MULTIPLIERS: Record<string, number> = {
  s: 1,
  m: 60,
  h: 3600,
  d: 86400,
};

/**
 * Converts JWT duration expressions (e.g., "15m", "7d", "3600") into positive integer seconds.
 */
export function parseExpiryToSeconds(spec: string): number {
  const match = /^(\d+)([smhd])?$/i.exec(spec.trim());
  if (match === null) {
    throw new ConfigurationError(
      `Invalid JWT expiry duration "${spec}". Use positive integers with optional s/m/h/d suffix.`
    );
  }

  const amount = Number.parseInt(match[1] ?? '0', 10);
  const unit = (match[2] ?? 's').toLowerCase();
  const multiplier = DURATION_MULTIPLIERS[unit];

  if (!Number.isSafeInteger(amount) || amount <= 0 || multiplier === undefined) {
    throw new ConfigurationError(`Invalid JWT expiry duration "${spec}"`);
  }

  return amount * multiplier;
}

function validateRsaKeyPair(privateKeyPem: string, publicKeyPem: string): void {
  try {
    const priv = createPrivateKey(privateKeyPem);
    const pub = createPublicKey(publicKeyPem);

    if (priv.asymmetricKeyType !== 'rsa' || pub.asymmetricKeyType !== 'rsa') {
      throw new ConfigurationError('Configured JWT keys must be asymmetric RSA keys');
    }
    const modulusLength = priv.asymmetricKeyDetails?.modulusLength ?? 0;
    if (modulusLength < 2048) {
      throw new ConfigurationError(
        `RSA private key modulus length (${modulusLength}) must be at least 2048 bits`
      );
    }
  } catch (err: unknown) {
    if (err instanceof ConfigurationError) {
      throw err;
    }
    throw new ConfigurationError('Configured RSA PEM keys are unreadable or invalid', err);
  }
}

function resolveKeyPath(configuredPath: string): string {
  if (path.isAbsolute(configuredPath)) {
    return configuredPath;
  }
  const cwdCandidate = path.resolve(process.cwd(), configuredPath);
  if (fs.existsSync(cwdCandidate)) {
    return cwdCandidate;
  }
  const apiRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
  return path.resolve(apiRoot, configuredPath);
}

/**
 * Loads RSA private/public keypair from disk using configured paths and validates key strength.
 */
export function loadRsaKeyPairFromEnv(env: AppEnv): RsaKeyPair {
  const privatePath = resolveKeyPath(env.RSA_PRIVATE_KEY_PATH);
  const publicPath = resolveKeyPath(env.RSA_PUBLIC_KEY_PATH);

  if (!fs.existsSync(privatePath) || !fs.existsSync(publicPath)) {
    throw new ConfigurationError(
      `RSA key files not found (private: ${env.RSA_PRIVATE_KEY_PATH}, public: ${env.RSA_PUBLIC_KEY_PATH}). ` +
        'Run "npm run keygen --workspace=packages/api" to generate a local 4096-bit RSA keypair.'
    );
  }

  const privateKeyPem = fs.readFileSync(privatePath, 'utf8');
  const publicKeyPem = fs.readFileSync(publicPath, 'utf8');
  validateRsaKeyPair(privateKeyPem, publicKeyPem);

  return { privateKeyPem, publicKeyPem };
}

/**
 * RS256-only JWT signing and strict verification service (algorithm, issuer, audience, exp).
 */
export class JwtService {
  private readonly config: JwtConfig;

  constructor(config: JwtConfig) {
    validateRsaKeyPair(config.privateKeyPem, config.publicKeyPem);
    this.config = config;
  }

  public get accessExpirySeconds(): number {
    return this.config.accessExpirySeconds;
  }

  public signAccessToken(claims: {
    userId: string;
    email: string;
    role: UserRole;
    globalRole: UserRole;
    tenantId: string | null;
  }): string {
    return jwt.sign(
      {
        sub: claims.userId,
        email: claims.email,
        role: claims.role,
        globalRole: claims.globalRole,
        tenantId: claims.tenantId,
        tokenType: 'access',
      },
      this.config.privateKeyPem,
      {
        algorithm: 'RS256',
        issuer: this.config.issuer,
        audience: this.config.audience,
        expiresIn: this.config.accessExpirySeconds,
        jwtid: randomUUID(),
      }
    );
  }

  public signRefreshToken(claims: { userId: string; tenantId: string | null }): string {
    return jwt.sign(
      {
        sub: claims.userId,
        tenantId: claims.tenantId,
        tokenType: 'refresh',
      },
      this.config.privateKeyPem,
      {
        algorithm: 'RS256',
        issuer: this.config.issuer,
        audience: this.config.audience,
        expiresIn: this.config.refreshExpirySeconds,
        jwtid: randomUUID(),
      }
    );
  }

  public verifyAccessToken(token: string): AccessTokenPayload {
    const decoded = this.verifyRawJwt(token);
    const parsed = accessTokenPayloadSchema.safeParse(decoded);
    if (!parsed.success) {
      throw new AuthenticationError('Invalid access token claims', 'INVALID_TOKEN');
    }
    return parsed.data;
  }

  public verifyRefreshToken(token: string): RefreshTokenPayload {
    const decoded = this.verifyRawJwt(token);
    const parsed = refreshTokenPayloadSchema.safeParse(decoded);
    if (!parsed.success) {
      throw new AuthenticationError('Invalid refresh token claims', 'INVALID_TOKEN');
    }
    return parsed.data;
  }

  private verifyRawJwt(token: string): unknown {
    try {
      return jwt.verify(token, this.config.publicKeyPem, {
        algorithms: ['RS256'],
        issuer: this.config.issuer,
        audience: this.config.audience,
        complete: false,
      });
    } catch (err: unknown) {
      if (err instanceof jwt.TokenExpiredError) {
        throw new AuthenticationError('Authentication token has expired', 'TOKEN_EXPIRED');
      }
      throw new AuthenticationError('Invalid or tampered authentication token', 'INVALID_TOKEN');
    }
  }
}

export function createJwtServiceFromEnv(env: AppEnv): JwtService {
  const keys = loadRsaKeyPairFromEnv(env);
  return new JwtService({
    privateKeyPem: keys.privateKeyPem,
    publicKeyPem: keys.publicKeyPem,
    issuer: env.JWT_ISSUER,
    audience: env.JWT_AUDIENCE,
    accessExpirySeconds: parseExpiryToSeconds(env.JWT_ACCESS_EXPIRY),
    refreshExpirySeconds: parseExpiryToSeconds(env.JWT_REFRESH_EXPIRY),
  });
}
