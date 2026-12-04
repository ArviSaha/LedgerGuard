import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../app.js';
import { createUser } from '../auth/auth.service.js';
import { createJwtServiceFromEnv, JwtService } from '../auth/jwt.service.js';
import { getUserModel } from '../auth/user.model.js';
import { tenantRegistry } from '../database/tenant-registry.js';
import { RedisClientManager } from '../redis/redis-client.js';
import { registerAndProvisionTenant } from '../tenants/tenant.service.js';
import { ConfigurationError } from '../utils/errors.js';
import { createLogger } from '../utils/logger.js';
import { InMemoryRedisServer } from './helpers/in-memory-redis-server.js';
import {
  buildTestAppEnv,
  createTempKeyFiles,
  createTestJwtService,
  generateTestRsaKeyPair,
} from './helpers/test-keys.js';

interface TokenPayloadResponse {
  accessToken: string;
  refreshToken: string;
  tokenType: string;
  expiresInSeconds: number;
  user: {
    id: string;
    email: string;
    name: string;
    role: string;
    status: string;
    tenantMemberships: Array<{ tenantId: string; role: string }>;
  };
  tenant: {
    id: string;
    slug: string;
    name: string;
    databaseName: string;
  } | null;
}

interface ErrorResponse {
  error: {
    code: string;
    message: string;
    requestId?: string;
  };
}

describe('RS256 Authentication, Token Security, and RBAC', () => {
  const testLogger = createLogger('error', true);
  let mongoServer: MongoMemoryServer;
  let mongoUri: string;
  let redisServer: InMemoryRedisServer;
  let redisUrl: string;
  let redisClient: RedisClientManager;

  beforeAll(async () => {
    mongoServer = await MongoMemoryServer.create();
    mongoUri = mongoServer.getUri('ledgerguard_control_auth_test');
    redisServer = new InMemoryRedisServer();
    redisUrl = await redisServer.start();
    redisClient = new RedisClientManager();
    await redisClient.connect(redisUrl, 2000, testLogger);
  }, 120_000);

  afterEach(async () => {
    redisServer.clear();
    await tenantRegistry.disconnectAll();
  });

  afterAll(async () => {
    await redisClient.disconnect(testLogger);
    await redisServer.stop();
    await tenantRegistry.disconnectAll();
    if (mongoServer !== undefined) {
      await mongoServer.stop();
    }
  }, 30_000);

  it('signs RS256 tokens, enforces bcrypt >= 12, refreshes tokens, and rejects token-type confusion', async () => {
    await tenantRegistry.connectControlDatabase(mongoUri, 5000, testLogger);
    const controlConn = tenantRegistry.getControlConnection();

    // Clean collections for isolated test run
    await Promise.all([
      controlConn.collection('tenants').deleteMany({}),
      controlConn.collection('users').deleteMany({}),
    ]);

    const { jwtService, keys } = createTestJwtService();
    const env = buildTestAppEnv({ MONGODB_CONTROL_URI: mongoUri, REDIS_URL: redisUrl });
    const app = createApp({ env, jwtService, redisProvider: redisClient });

    const alphaTenant = await registerAndProvisionTenant(controlConn, {
      slug: 'alpha-fin',
      name: 'Alpha Financial',
      primaryContact: 'ops@alpha-fin.example',
    });

    const password = 'StrongPassword#2026!';
    const operator = await createUser(
      controlConn,
      {
        email: 'operator@alpha-fin.example',
        password,
        name: 'Alpha Operator',
        role: 'operator',
        tenantMemberships: [{ tenantId: alphaTenant.id, role: 'operator' }],
      },
      12
    );

    // Verify passwordHash is stored with bcrypt cost >= 12 and omitted from DTO
    expect((operator as unknown as Record<string, unknown>)['passwordHash']).toBeUndefined();
    const User = getUserModel(controlConn);
    const storedUser = await User.findById(operator.id).select('+passwordHash');
    expect(storedUser).not.toBeNull();
    expect(bcrypt.getRounds(storedUser!.passwordHash)).toBeGreaterThanOrEqual(12);

    // 1. Valid login with tenantSlug
    const loginRes = await request(app)
      .post('/api/v1/auth/login')
      .send({
        email: 'operator@alpha-fin.example',
        password,
        tenantSlug: 'alpha-fin',
      });

    expect(loginRes.status).toBe(200);
    const loginBody = loginRes.body as TokenPayloadResponse;
    expect(loginBody.tokenType).toBe('Bearer');
    expect(loginBody.expiresInSeconds).toBe(900);
    expect(loginBody.tenant?.databaseName).toBe('lg_tenant_alpha_fin');

    const decodedHeader = jwt.decode(loginBody.accessToken, { complete: true });
    expect(decodedHeader?.header.alg).toBe('RS256');

    const verifiedAccess = jwtService.verifyAccessToken(loginBody.accessToken);
    expect(verifiedAccess.iss).toBe('ledgerguard-api');
    expect(verifiedAccess.aud).toBe('ledgerguard-clients');
    expect(verifiedAccess.tenantId).toBe(alphaTenant.id);
    expect(verifiedAccess.role).toBe('operator');

    // 2. Valid /me call with accessToken
    const meRes = await request(app)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${loginBody.accessToken}`);

    expect(meRes.status).toBe(200);
    expect((meRes.body as { user: { email: string } }).user.email).toBe(
      'operator@alpha-fin.example'
    );

    // 3. Reject refresh token presented as Bearer access token
    const refreshAsAccessRes = await request(app)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${loginBody.refreshToken}`);
    expect(refreshAsAccessRes.status).toBe(401);
    expect((refreshAsAccessRes.body as ErrorResponse).error.code).toBe('INVALID_TOKEN');

    // 4. Reject access token presented to /refresh endpoint
    const accessAsRefreshRes = await request(app)
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: loginBody.accessToken });
    expect(accessAsRefreshRes.status).toBe(401);
    expect((accessAsRefreshRes.body as ErrorResponse).error.code).toBe('INVALID_TOKEN');

    // 5. Valid /refresh flow produces fresh tokens verified against public key
    const refreshRes = await request(app)
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: loginBody.refreshToken });
    expect(refreshRes.status).toBe(200);
    const refreshed = refreshRes.body as TokenPayloadResponse;
    const verifiedRefreshed = jwt.verify(refreshed.accessToken, keys.publicKeyPem, {
      algorithms: ['RS256'],
      issuer: 'ledgerguard-api',
      audience: 'ledgerguard-clients',
    }) as jwt.JwtPayload;
    expect(verifiedRefreshed.sub).toBe(operator.id);
    expect(verifiedRefreshed['tenantId']).toBe(alphaTenant.id);
  }, 30_000);

  it('rejects wrong password, disabled user, missing/malformed auth, expired, tampered, HS256 downgrade, and mismatched iss/aud/key tokens', async () => {
    await tenantRegistry.connectControlDatabase(mongoUri, 5000, testLogger);
    const controlConn = tenantRegistry.getControlConnection();

    await Promise.all([
      controlConn.collection('tenants').deleteMany({}),
      controlConn.collection('users').deleteMany({}),
    ]);

    const { jwtService, keys } = createTestJwtService();
    const attackerKeys = generateTestRsaKeyPair(2048);
    const env = buildTestAppEnv({ MONGODB_CONTROL_URI: mongoUri, REDIS_URL: redisUrl });
    const app = createApp({ env, jwtService, redisProvider: redisClient });

    const tenant = await registerAndProvisionTenant(controlConn, {
      slug: 'sec-tenant',
      name: 'Security Tenant',
      primaryContact: 'sec@sec-tenant.example',
    });

    await createUser(
      controlConn,
      {
        email: 'active@sec-tenant.example',
        password: 'ValidPassword#1234',
        name: 'Active User',
        role: 'operator',
        tenantMemberships: [{ tenantId: tenant.id, role: 'operator' }],
      },
      12
    );

    const disabled = await createUser(
      controlConn,
      {
        email: 'disabled@sec-tenant.example',
        password: 'DisabledPassword#1234',
        name: 'Disabled User',
        role: 'viewer',
        tenantMemberships: [{ tenantId: tenant.id, role: 'viewer' }],
      },
      12
    );
    await getUserModel(controlConn).findByIdAndUpdate(disabled.id, { status: 'disabled' });

    // Invalid password
    const badPwd = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'active@sec-tenant.example', password: 'WrongPassword!' });
    expect(badPwd.status).toBe(401);

    // Disabled user rejected at login with 403 ACCOUNT_DISABLED
    const disabledLogin = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'disabled@sec-tenant.example', password: 'DisabledPassword#1234' });
    expect(disabledLogin.status).toBe(403);
    expect((disabledLogin.body as ErrorResponse).error.code).toBe('ACCOUNT_DISABLED');

    // Already-issued access token for a disabled user is rejected on /me
    const staleDisabledToken = jwtService.signAccessToken({
      userId: disabled.id,
      email: 'disabled@sec-tenant.example',
      role: 'viewer',
      globalRole: 'viewer',
      tenantId: tenant.id,
    });
    const disabledMeRes = await request(app)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${staleDisabledToken}`);
    expect(disabledMeRes.status).toBe(401);
    expect((disabledMeRes.body as ErrorResponse).error.code).toBe('UNAUTHENTICATED');

    // Missing Authorization header
    const noAuth = await request(app).get('/api/v1/auth/me');
    expect(noAuth.status).toBe(401);
    expect((noAuth.body as ErrorResponse).error.code).toBe('UNAUTHENTICATED');

    // Malformed Authorization header
    const badScheme = await request(app)
      .get('/api/v1/auth/me')
      .set('Authorization', 'Basic dXNlcjpwYXNz');
    expect(badScheme.status).toBe(401);
    expect((badScheme.body as ErrorResponse).error.code).toBe('INVALID_TOKEN');

    // Valid token baseline
    const validLogin = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'active@sec-tenant.example', password: 'ValidPassword#1234' });
    const validToken = (validLogin.body as TokenPayloadResponse).accessToken;

    // Tampered token signature
    const parts = validToken.split('.');
    const tamperedSig = parts[2]!.slice(0, -4) + (parts[2]!.endsWith('aaaa') ? 'bbbb' : 'aaaa');
    const tamperedRes = await request(app)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${parts[0]}.${parts[1]}.${tamperedSig}`);
    expect(tamperedRes.status).toBe(401);
    expect((tamperedRes.body as ErrorResponse).error.code).toBe('INVALID_TOKEN');

    // Expired RS256 token signed with valid private key
    const nowSeconds = Math.floor(Date.now() / 1000);
    const expiredToken = jwt.sign(
      {
        sub: disabled.id,
        email: 'active@sec-tenant.example',
        role: 'operator',
        globalRole: 'operator',
        tenantId: tenant.id,
        tokenType: 'access',
        jti: 'expired-jti',
        iat: nowSeconds - 120,
        exp: nowSeconds - 10,
      },
      keys.privateKeyPem,
      {
        algorithm: 'RS256',
        issuer: 'ledgerguard-api',
        audience: 'ledgerguard-clients',
      }
    );
    const expiredRes = await request(app)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${expiredToken}`);
    expect(expiredRes.status).toBe(401);
    expect((expiredRes.body as ErrorResponse).error.code).toBe('TOKEN_EXPIRED');

    // Token signed with wrong RSA private key
    const wrongKeyToken = jwt.sign(
      {
        sub: disabled.id,
        email: 'active@sec-tenant.example',
        role: 'operator',
        globalRole: 'operator',
        tenantId: tenant.id,
        tokenType: 'access',
        jti: 'wrong-key-jti',
      },
      attackerKeys.privateKeyPem,
      {
        algorithm: 'RS256',
        issuer: 'ledgerguard-api',
        audience: 'ledgerguard-clients',
        expiresIn: 300,
      }
    );
    const wrongKeyRes = await request(app)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${wrongKeyToken}`);
    expect(wrongKeyRes.status).toBe(401);

    // Algorithm confusion (HS256 signed with publicKey PEM string) MUST be rejected
    const hs256Downgrade = jwt.sign(
      {
        sub: disabled.id,
        email: 'active@sec-tenant.example',
        role: 'super_admin',
        globalRole: 'super_admin',
        tenantId: tenant.id,
        tokenType: 'access',
        jti: 'hs256-jti',
      },
      keys.publicKeyPem,
      {
        algorithm: 'HS256',
        issuer: 'ledgerguard-api',
        audience: 'ledgerguard-clients',
        expiresIn: 300,
      }
    );
    const hs256Res = await request(app)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${hs256Downgrade}`);
    expect(hs256Res.status).toBe(401);

    // Wrong issuer & wrong audience tokens rejected directly by JwtService
    const wrongIssuerService = new JwtService({
      privateKeyPem: keys.privateKeyPem,
      publicKeyPem: keys.publicKeyPem,
      issuer: 'untrusted-issuer',
      audience: 'ledgerguard-clients',
      accessExpirySeconds: 300,
      refreshExpirySeconds: 600,
    });
    const wrongIssToken = wrongIssuerService.signAccessToken({
      userId: disabled.id,
      email: 'active@sec-tenant.example',
      role: 'operator',
      globalRole: 'operator',
      tenantId: tenant.id,
    });
    expect(() => jwtService.verifyAccessToken(wrongIssToken)).toThrow(/Invalid or tampered/);

    const wrongAudienceService = new JwtService({
      privateKeyPem: keys.privateKeyPem,
      publicKeyPem: keys.publicKeyPem,
      issuer: 'ledgerguard-api',
      audience: 'other-audience',
      accessExpirySeconds: 300,
      refreshExpirySeconds: 600,
    });
    const wrongAudToken = wrongAudienceService.signAccessToken({
      userId: disabled.id,
      email: 'active@sec-tenant.example',
      role: 'operator',
      globalRole: 'operator',
      tenantId: tenant.id,
    });
    expect(() => jwtService.verifyAccessToken(wrongAudToken)).toThrow(/Invalid or tampered/);
  }, 30_000);

  it('enforces RBAC permissions, auth rate limiting, and fail-fast RSA key configuration errors', async () => {
    await tenantRegistry.connectControlDatabase(mongoUri, 5000, testLogger);
    const controlConn = tenantRegistry.getControlConnection();

    await Promise.all([
      controlConn.collection('tenants').deleteMany({}),
      controlConn.collection('users').deleteMany({}),
    ]);

    const { jwtService } = createTestJwtService();
    // Test explicit rate limiter enforcement with small threshold
    const env = buildTestAppEnv({ MONGODB_CONTROL_URI: mongoUri, REDIS_URL: redisUrl });
    const app = createApp({ env, jwtService, redisProvider: redisClient, authRateLimitMax: 3 });

    const tenant = await registerAndProvisionTenant(controlConn, {
      slug: 'rbac-org',
      name: 'RBAC Org',
      primaryContact: 'admin@rbac-org.example',
    });

    await createUser(
      controlConn,
      {
        email: 'viewer@rbac-org.example',
        password: 'ViewerPassword#1234',
        name: 'Viewer User',
        role: 'viewer',
        tenantMemberships: [{ tenantId: tenant.id, role: 'viewer' }],
      },
      12
    );

    const viewerToken = jwtService.signAccessToken({
      userId: '507f1f77bcf86cd799439011',
      email: 'viewer@rbac-org.example',
      role: 'viewer',
      globalRole: 'viewer',
      tenantId: tenant.id,
    });

    // Viewer cannot call super_admin POST /users
    const createUserForbidden = await request(app)
      .post('/api/v1/auth/users')
      .set('Authorization', `Bearer ${viewerToken}`)
      .send({
        email: 'new@rbac-org.example',
        password: 'ValidNewPassword#1234',
        name: 'Attempted User',
        role: 'operator',
      });
    expect(createUserForbidden.status).toBe(403);
    expect((createUserForbidden.body as ErrorResponse).error.code).toBe('FORBIDDEN');

    // Viewer cannot call super_admin POST /tenants or GET /tenants
    const listTenantsForbidden = await request(app)
      .get('/api/v1/tenants')
      .set('Authorization', `Bearer ${viewerToken}`);
    expect(listTenantsForbidden.status).toBe(403);

    // Rate limiter triggers 429 on 4th /api/v1/auth request when authRateLimitMax=3
    await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'viewer@rbac-org.example', password: 'wrong' });
    await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'viewer@rbac-org.example', password: 'wrong' });
    const rateLimitedRes = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'viewer@rbac-org.example', password: 'wrong' });
    expect(rateLimitedRes.status).toBe(429);
    expect((rateLimitedRes.body as ErrorResponse).error.code).toBe('RATE_LIMIT_EXCEEDED');

    // Verify key loading fails cleanly when RSA files are missing
    expect(() =>
      createJwtServiceFromEnv(
        buildTestAppEnv({
          RSA_PRIVATE_KEY_PATH: './nonexistent-private.pem',
          RSA_PUBLIC_KEY_PATH: './nonexistent-public.pem',
        })
      )
    ).toThrow(ConfigurationError);

    // Verify valid temp PEM files load through createJwtServiceFromEnv cleanly
    const tempFiles = createTempKeyFiles(2048);
    try {
      const loadedJwt = createJwtServiceFromEnv(
        buildTestAppEnv({
          RSA_PRIVATE_KEY_PATH: tempFiles.privateKeyPath,
          RSA_PUBLIC_KEY_PATH: tempFiles.publicKeyPath,
        })
      );
      const token = loadedJwt.signAccessToken({
        userId: '507f1f77bcf86cd799439011',
        email: 'smoke@rbac-org.example',
        role: 'super_admin',
        globalRole: 'super_admin',
        tenantId: null,
      });
      expect(loadedJwt.verifyAccessToken(token).role).toBe('super_admin');
    } finally {
      tempFiles.cleanup();
    }
  }, 30_000);
});
