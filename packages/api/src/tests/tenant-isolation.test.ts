import { MongoMemoryReplSet } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../app.js';
import { createUser } from '../auth/auth.service.js';
import { tenantRegistry } from '../database/tenant-registry.js';
import { RedisClientManager } from '../redis/redis-client.js';
import { getTenantWorkspaceModel } from '../tenants/tenant-workspace.model.js';
import { createLogger } from '../utils/logger.js';
import { InMemoryRedisServer } from './helpers/in-memory-redis-server.js';
import { buildTestAppEnv, createTestJwtService } from './helpers/test-keys.js';

interface LoginResponseBody {
  accessToken: string;
  refreshToken: string;
  tenant: {
    id: string;
    slug: string;
    name: string;
    databaseName: string;
  } | null;
}

interface TenantResponseBody {
  tenant: {
    id: string;
    slug: string;
    name: string;
    status: string;
    dbStatus: string;
    databaseName: string;
  };
}

interface WorkspaceResponseBody {
  workspace: {
    tenantId: string;
    slug: string;
    databaseName: string;
    displayName: string;
    isolationNonce: string;
    updatedByUserId: string | null;
  };
}

interface ErrorResponseBody {
  error: {
    code: string;
    message: string;
  };
}

describe('Multi-Tenant Provisioning, Database Isolation, Connection Reuse & Cleanup', () => {
  const testLogger = createLogger('error', true);
  let replSet: MongoMemoryReplSet;
  let controlUri: string;
  let redisServer: InMemoryRedisServer;
  let redisUrl: string;
  let redisClient: RedisClientManager;

  beforeAll(async () => {
    replSet = await MongoMemoryReplSet.create({
      replSet: { count: 1, name: 'lgReplSet', storageEngine: 'wiredTiger' },
    });
    controlUri = replSet.getUri('ledgerguard_control_iso_test');
    redisServer = new InMemoryRedisServer();
    redisUrl = await redisServer.start();
    redisClient = new RedisClientManager();
    await redisClient.connect(redisUrl, 2000, testLogger);
  }, 180_000);

  afterEach(async () => {
    redisServer.clear();
    await tenantRegistry.disconnectAll();
  });

  afterAll(async () => {
    await redisClient.disconnect(testLogger);
    await redisServer.stop();
    await tenantRegistry.disconnectAll();
    if (replSet !== undefined) {
      await replSet.stop();
    }
  }, 30_000);

  it('provisions two independent tenant databases, enforces strict isolation, and manages connection reuse & cleanup', async () => {
    await tenantRegistry.connectControlDatabase(controlUri, 5000, testLogger);
    const controlConn = tenantRegistry.getControlConnection();

    // Verify actual replica-set deployment capability honestly
    const replCheck = await tenantRegistry.verifyReplicaSetSupport();
    expect(replCheck.supportsTransactions).toBe(true);
    expect(replCheck.topology).toBe('replica_set');
    expect(replCheck.replicaSetName).toBe('lgReplSet');

    const { jwtService } = createTestJwtService();
    const env = buildTestAppEnv({ MONGODB_CONTROL_URI: controlUri, REDIS_URL: redisUrl });
    const app = createApp({ env, jwtService, redisProvider: redisClient, authRateLimitMax: 200 });

    // Create super_admin directly in control plane to bootstrap provisioning flows via HTTP API
    await createUser(
      controlConn,
      {
        email: 'founder@ledgerguard.io',
        password: 'FounderPassword#2026!',
        name: 'Platform Super Admin',
        role: 'super_admin',
      },
      12
    );

    const adminLoginRes = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'founder@ledgerguard.io', password: 'FounderPassword#2026!' });
    expect(adminLoginRes.status).toBe(200);
    const adminToken = (adminLoginRes.body as LoginResponseBody).accessToken;

    // 1. Register & provision two completely independent tenants via API
    const alphaCreateRes = await request(app)
      .post('/api/v1/tenants')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        slug: 'alpha',
        name: 'Alpha Treasury Corp',
        region: 'us-east-1',
        plan: 'enterprise',
        primaryContact: 'finance@alpha.example',
      });
    expect(alphaCreateRes.status).toBe(201);
    const alphaTenant = (alphaCreateRes.body as TenantResponseBody).tenant;
    expect(alphaTenant.databaseName).toBe('lg_tenant_alpha');
    expect(alphaTenant.status).toBe('active');
    expect(alphaTenant.dbStatus).toBe('provisioned');

    const betaCreateRes = await request(app)
      .post('/api/v1/tenants')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        slug: 'beta',
        name: 'Beta Payments Ltd',
        region: 'eu-west-1',
        plan: 'scale',
        primaryContact: 'finance@beta.example',
      });
    expect(betaCreateRes.status).toBe(201);
    const betaTenant = (betaCreateRes.body as TenantResponseBody).tenant;
    expect(betaTenant.databaseName).toBe('lg_tenant_beta');
    expect(betaTenant.status).toBe('active');

    // Verify at MongoDB server level that TWO independent tenant DBs exist alongside control DB
    const dbListResult = await controlConn.db!.admin().listDatabases();
    const dbNames = dbListResult.databases.map((d) => d.name);
    expect(dbNames).toContain('ledgerguard_control_iso_test');
    expect(dbNames).toContain('lg_tenant_alpha');
    expect(dbNames).toContain('lg_tenant_beta');

    // 2. Create users belonging strictly to each respective tenant
    await request(app)
      .post('/api/v1/auth/users')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        email: 'ops@alpha.example',
        password: 'AlphaUserPass#2026!',
        name: 'Alpha Operator',
        role: 'operator',
        tenantMemberships: [{ tenantId: alphaTenant.id, role: 'operator' }],
      })
      .expect(201);

    await request(app)
      .post('/api/v1/auth/users')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        email: 'viewer@alpha.example',
        password: 'AlphaViewPass#2026!',
        name: 'Alpha Viewer',
        role: 'viewer',
        tenantMemberships: [{ tenantId: alphaTenant.id, role: 'viewer' }],
      })
      .expect(201);

    await request(app)
      .post('/api/v1/auth/users')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        email: 'ops@beta.example',
        password: 'BetaUserPass#2026!',
        name: 'Beta Operator',
        role: 'operator',
        tenantMemberships: [{ tenantId: betaTenant.id, role: 'operator' }],
      })
      .expect(201);

    // Log in users
    const alphaOpsLogin = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'ops@alpha.example', password: 'AlphaUserPass#2026!', tenantSlug: 'alpha' });
    expect(alphaOpsLogin.status).toBe(200);
    const alphaOpsToken = (alphaOpsLogin.body as LoginResponseBody).accessToken;
    const alphaOpsRefresh = (alphaOpsLogin.body as LoginResponseBody).refreshToken;

    const alphaViewerLogin = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'viewer@alpha.example', password: 'AlphaViewPass#2026!', tenantSlug: 'alpha' });
    const alphaViewerToken = (alphaViewerLogin.body as LoginResponseBody).accessToken;

    const betaOpsLogin = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'ops@beta.example', password: 'BetaUserPass#2026!', tenantSlug: 'beta' });
    expect(betaOpsLogin.status).toBe(200);
    const betaOpsToken = (betaOpsLogin.body as LoginResponseBody).accessToken;

    // 3. Same-tenant reads/writes hit separate isolated databases cleanly
    const alphaWsRead = await request(app)
      .get('/api/v1/tenants/current/workspace')
      .set('Authorization', `Bearer ${alphaOpsToken}`);
    expect(alphaWsRead.status).toBe(200);
    const alphaWs = (alphaWsRead.body as WorkspaceResponseBody).workspace;
    expect(alphaWs.databaseName).toBe('lg_tenant_alpha');

    const betaWsRead = await request(app)
      .get('/api/v1/tenants/current/workspace')
      .set('Authorization', `Bearer ${betaOpsToken}`);
    expect(betaWsRead.status).toBe(200);
    const betaWs = (betaWsRead.body as WorkspaceResponseBody).workspace;
    expect(betaWs.databaseName).toBe('lg_tenant_beta');
    expect(alphaWs.isolationNonce).not.toBe(betaWs.isolationNonce);

    // Mutate Alpha workspace -> verify Beta workspace in lg_tenant_beta is unaffected
    const alphaWsUpdate = await request(app)
      .put('/api/v1/tenants/current/workspace')
      .set('Authorization', `Bearer ${alphaOpsToken}`)
      .send({ displayName: 'Alpha Isolated Treasury Production' });
    expect(alphaWsUpdate.status).toBe(200);
    expect((alphaWsUpdate.body as WorkspaceResponseBody).workspace.displayName).toBe(
      'Alpha Isolated Treasury Production'
    );

    const betaConnDirect = await tenantRegistry.getTenantConnection(betaTenant.id, 'lg_tenant_beta');
    const BetaWorkspace = getTenantWorkspaceModel(betaConnDirect);
    const betaDocs = await BetaWorkspace.find({});
    expect(betaDocs).toHaveLength(1);
    expect(betaDocs[0]?.displayName).toBe('Beta Payments Ltd');
    expect(betaDocs[0]?.slug).toBe('beta');

    // Viewer RBAC enforcement inside tenant
    await request(app)
      .get('/api/v1/tenants/current/workspace')
      .set('Authorization', `Bearer ${alphaViewerToken}`)
      .expect(200);

    await request(app)
      .put('/api/v1/tenants/current/workspace')
      .set('Authorization', `Bearer ${alphaViewerToken}`)
      .send({ displayName: 'Unauthorized Mutation' })
      .expect(403);

    // 4. Cross-tenant access prevention
    const alphaToBetaParam = await request(app)
      .get(`/api/v1/tenants/${betaTenant.id}/workspace`)
      .set('Authorization', `Bearer ${alphaOpsToken}`);
    expect(alphaToBetaParam.status).toBe(403);
    expect((alphaToBetaParam.body as ErrorResponseBody).error.code).toBe(
      'CROSS_TENANT_ACCESS_DENIED'
    );

    const betaToAlphaParam = await request(app)
      .get(`/api/v1/tenants/${alphaTenant.id}/workspace`)
      .set('Authorization', `Bearer ${betaOpsToken}`);
    expect(betaToAlphaParam.status).toBe(403);
    expect((betaToAlphaParam.body as ErrorResponseBody).error.code).toBe(
      'CROSS_TENANT_ACCESS_DENIED'
    );

    // Client-supplied X-Tenant-Id spoofing attempt MUST be rejected
    const spoofHeaderRes = await request(app)
      .get('/api/v1/tenants/current/workspace')
      .set('Authorization', `Bearer ${alphaOpsToken}`)
      .set('X-Tenant-Id', betaTenant.id);
    expect(spoofHeaderRes.status).toBe(403);
    expect((spoofHeaderRes.body as ErrorResponseBody).error.code).toBe(
      'TENANT_IDENTITY_OVERRIDE_FORBIDDEN'
    );

    // Super admin without tenantId also cannot escalate via X-Tenant-Id header
    const adminSpoofRes = await request(app)
      .get('/api/v1/tenants/current/workspace')
      .set('Authorization', `Bearer ${adminToken}`)
      .set('X-Tenant-Id', alphaTenant.id);
    expect(adminSpoofRes.status).toBe(403);

    // Alpha user cannot log into Beta tenant without membership
    const wrongTenantLogin = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'ops@alpha.example', password: 'AlphaUserPass#2026!', tenantSlug: 'beta' });
    expect(wrongTenantLogin.status).toBe(403);

    // 5. Unknown tenant handling
    const unknownLogin = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'ops@alpha.example', password: 'AlphaUserPass#2026!', tenantSlug: 'ghost' });
    expect(unknownLogin.status).toBe(404);
    expect((unknownLogin.body as ErrorResponseBody).error.code).toBe('TENANT_NOT_FOUND');

    const missingObjectId = new mongoose.Types.ObjectId().toString();
    const unknownTenantStatus = await request(app)
      .patch(`/api/v1/tenants/${missingObjectId}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'suspended' });
    expect(unknownTenantStatus.status).toBe(404);

    // Deleted/non-existent tenant referenced inside a validly signed token returns 404
    const orphanToken = jwtService.signAccessToken({
      userId: new mongoose.Types.ObjectId().toString(),
      email: 'ops@alpha.example',
      role: 'operator',
      globalRole: 'operator',
      tenantId: missingObjectId,
    });
    const unknownTenantReq = await request(app)
      .get('/api/v1/tenants/current/workspace')
      .set('Authorization', `Bearer ${orphanToken}`);
    expect(unknownTenantReq.status).toBe(404);
    expect((unknownTenantReq.body as ErrorResponseBody).error.code).toBe('TENANT_NOT_FOUND');

    // 6. Connection reuse verification
    const reusedConnA1 = await tenantRegistry.getTenantConnection(alphaTenant.id, 'lg_tenant_alpha');
    const reusedConnA2 = await tenantRegistry.getTenantConnection(alphaTenant.id, 'lg_tenant_alpha');
    expect(reusedConnA1).toBe(reusedConnA2);
    expect(Number(reusedConnA1.readyState)).toBe(1);

    const poolStatsBeforeSuspend = tenantRegistry.getTenantPoolStats();
    expect(poolStatsBeforeSuspend.cachedCount).toBe(2);
    expect(poolStatsBeforeSuspend.databases).toEqual(['lg_tenant_alpha', 'lg_tenant_beta']);

    // 7. Inactive / suspended tenant blocks access, login, refresh, AND evicts cached connection
    const suspendRes = await request(app)
      .patch(`/api/v1/tenants/${alphaTenant.id}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'suspended' });
    expect(suspendRes.status).toBe(200);
    expect((suspendRes.body as TenantResponseBody).tenant.status).toBe('suspended');

    // Evicted connection should be closed and pool count reduced to Beta only
    expect(Number(reusedConnA1.readyState)).toBe(0);
    expect(tenantRegistry.getTenantPoolStats().cachedCount).toBe(1);
    expect(tenantRegistry.getTenantPoolStats().databases).toEqual(['lg_tenant_beta']);

    const suspendedWorkspaceRes = await request(app)
      .get('/api/v1/tenants/current/workspace')
      .set('Authorization', `Bearer ${alphaOpsToken}`);
    expect(suspendedWorkspaceRes.status).toBe(403);
    expect((suspendedWorkspaceRes.body as ErrorResponseBody).error.code).toBe('TENANT_INACTIVE');

    const suspendedLoginRes = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'ops@alpha.example', password: 'AlphaUserPass#2026!', tenantSlug: 'alpha' });
    expect(suspendedLoginRes.status).toBe(403);

    const suspendedRefreshRes = await request(app)
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: alphaOpsRefresh });
    expect(suspendedRefreshRes.status).toBe(403);

    // Beta remains completely operational while Alpha is suspended
    await request(app)
      .get('/api/v1/tenants/current/workspace')
      .set('Authorization', `Bearer ${betaOpsToken}`)
      .expect(200);

    // Reactivate Alpha cleanly
    await request(app)
      .patch(`/api/v1/tenants/${alphaTenant.id}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'active' })
      .expect(200);

    await request(app)
      .get('/api/v1/tenants/current/workspace')
      .set('Authorization', `Bearer ${alphaOpsToken}`)
      .expect(200);

    // 8. Graceful per-tenant disconnect & full pool cleanup
    expect(tenantRegistry.getTenantPoolStats().cachedCount).toBe(2);
    await tenantRegistry.disconnectTenant('lg_tenant_alpha');
    expect(tenantRegistry.getTenantPoolStats().cachedCount).toBe(1);

    await tenantRegistry.disconnectAll();
    expect(tenantRegistry.getTenantPoolStats().cachedCount).toBe(0);
    expect(tenantRegistry.getControlDatabaseHealth().status).toBe('disconnected');
  }, 60_000);
});
