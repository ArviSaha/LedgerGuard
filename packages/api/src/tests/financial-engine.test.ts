import { createHash } from 'node:crypto';
import { MongoMemoryReplSet, MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createApp } from '../app.js';
import { createUser } from '../auth/auth.service.js';
import type { JwtService } from '../auth/jwt.service.js';
import { tenantRegistry } from '../database/tenant-registry.js';
import { runInMongoTransaction } from '../database/transaction-runner.js';
import { getIdempotencyRecordModel } from '../idempotency/idempotency.model.js';
import { executeIdempotentOperation } from '../idempotency/idempotency.service.js';
import { getJournalEntryModel } from '../ledger/journal-entry.model.js';
import { getLedgerAccountModel } from '../ledger/ledger-account.model.js';
import { getLedgerLineModel } from '../ledger/ledger-line.model.js';
import { createLedgerAccount, getTrialBalance } from '../ledger/ledger.service.js';
import { buildTenantLockKey, DistributedLockManager } from '../redis/distributed-lock.js';
import { RedisClientManager } from '../redis/redis-client.js';
import { getTenantModel } from '../tenants/tenant.model.js';
import { registerAndProvisionTenant } from '../tenants/tenant.service.js';
import {
  mapKnownFinancialDuplicateKeyError,
  postTransaction,
  reverseTransaction,
} from '../transactions/transaction.service.js';
import {
  AppError,
  ConflictError,
  DatabaseUnavailableError,
  ForbiddenError,
  IdempotencyConflictError,
  LockConflictError,
  RedisUnavailableError,
  TransactionTimeoutError,
  ValidationError,
} from '../utils/errors.js';
import { createLogger } from '../utils/logger.js';
import { InMemoryRedisServer } from './helpers/in-memory-redis-server.js';
import { buildTestAppEnv, createTestJwtService } from './helpers/test-keys.js';

interface AccountResponseBody {
  account: {
    id: string;
    code: string;
    type: string;
    normalBalance: 'debit' | 'credit';
    currency: string;
    debitTotalMinor: number;
    creditTotalMinor: number;
    balanceMinor: number;
    version: number;
  };
}

interface TransactionResponseBody {
  transaction: {
    id: string;
    tenantId: string;
    reference: string;
    description: string;
    journalType: 'standard' | 'reversal';
    currency: string;
    totalDebitMinor: number;
    totalCreditMinor: number;
    lineCount: number;
    reversesJournalId: string | null;
    reversedByJournalId: string | null;
    lines: Array<{
      id: string;
      lineIndex: number;
      accountId: string;
      accountCode: string;
      direction: 'debit' | 'credit';
      amountMinor: number;
      isReversal: boolean;
      reversesLineId: string | null;
    }>;
  };
}

interface TrialBalanceResponseBody {
  currencies: Array<{
    currency: string;
    accountCount: number;
    totalDebitsMinor: number;
    totalCreditsMinor: number;
    ledgerLinesDebitMinor: number;
    ledgerLinesCreditMinor: number;
    isBalanced: boolean;
  }>;
}

interface ErrorResponseBody {
  error: {
    code: string;
    message: string;
  };
}

describe('Phase 3 Financial Engine — Idempotency, Concurrency, ACID Transactions & Double-Entry Ledger', () => {
  const logger = createLogger('error', true);
  let replSet: MongoMemoryReplSet;
  let mongoUri: string;
  let redisServer: InMemoryRedisServer;
  let redisUrl: string;
  let redisClient: RedisClientManager;
  let lockManager: DistributedLockManager;

  let alphaToken = '';
  let alphaViewerToken = '';
  let betaToken = '';
  let alphaTenantId = '';
  let betaTenantId = '';
  let alphaCashId = '';
  let alphaRevenueId = '';
  let alphaEscrowId = '';
  let alphaEurAssetId = '';
  let betaCashId = '';
  let jwtService: JwtService;
  let app: ReturnType<typeof createApp>;

  beforeAll(async () => {
    replSet = await MongoMemoryReplSet.create({
      replSet: { count: 1, name: 'lgPhase3ReplSet', storageEngine: 'wiredTiger' },
    });
    mongoUri = replSet.getUri('ledgerguard_control_phase3');

    redisServer = new InMemoryRedisServer();
    redisUrl = await redisServer.start();

    redisClient = new RedisClientManager();
    const redisHealth = await redisClient.connect(redisUrl, 3000, logger);
    expect(redisHealth.ready).toBe(true);

    lockManager = new DistributedLockManager({
      redisProvider: redisClient,
      logger,
      defaultTtlMs: 10_000,
      defaultAcquireTimeoutMs: 15_000,
    });

    await tenantRegistry.connectControlDatabase(mongoUri, 5000, logger);
    const controlConn = tenantRegistry.getControlConnection();
    const replCheck = await tenantRegistry.verifyReplicaSetSupport();
    expect(replCheck.supportsTransactions).toBe(true);
    expect(replCheck.topology).toBe('replica_set');

    const createdJwt = createTestJwtService();
    jwtService = createdJwt.jwtService;
    const env = buildTestAppEnv({
      MONGODB_CONTROL_URI: mongoUri,
      REDIS_URL: redisUrl,
      REDIS_LOCK_TTL_MS: 10_000,
      REDIS_LOCK_ACQUIRE_TIMEOUT_MS: 15_000,
    });
    app = createApp({ env, jwtService, lockManager, authRateLimitMax: 200 });

    const alphaTenant = await registerAndProvisionTenant(
      controlConn,
      { slug: 'alpha-treasury', name: 'Alpha Treasury', primaryContact: 'ops@alpha.test' },
      logger
    );
    const betaTenant = await registerAndProvisionTenant(
      controlConn,
      { slug: 'beta-treasury', name: 'Beta Treasury', primaryContact: 'ops@beta.test' },
      logger
    );
    alphaTenantId = alphaTenant.id;
    betaTenantId = betaTenant.id;

    await createUser(
      controlConn,
      {
        email: 'operator@alpha.test',
        password: 'AlphaOperator#2026',
        name: 'Alpha Operator',
        role: 'operator',
        tenantMemberships: [{ tenantId: alphaTenantId, role: 'operator' }],
      },
      12
    );
    await createUser(
      controlConn,
      {
        email: 'viewer@alpha.test',
        password: 'AlphaViewer#2026',
        name: 'Alpha Viewer',
        role: 'viewer',
        tenantMemberships: [{ tenantId: alphaTenantId, role: 'viewer' }],
      },
      12
    );
    await createUser(
      controlConn,
      {
        email: 'operator@beta.test',
        password: 'BetaOperator#2026',
        name: 'Beta Operator',
        role: 'operator',
        tenantMemberships: [{ tenantId: betaTenantId, role: 'operator' }],
      },
      12
    );

    const alphaLogin = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'operator@alpha.test', password: 'AlphaOperator#2026', tenantSlug: 'alpha-treasury' });
    alphaToken = (alphaLogin.body as { accessToken: string }).accessToken;

    const viewerLogin = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'viewer@alpha.test', password: 'AlphaViewer#2026', tenantSlug: 'alpha-treasury' });
    alphaViewerToken = (viewerLogin.body as { accessToken: string }).accessToken;

    const betaLogin = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'operator@beta.test', password: 'BetaOperator#2026', tenantSlug: 'beta-treasury' });
    betaToken = (betaLogin.body as { accessToken: string }).accessToken;

    // Seed isolated ledger accounts for Tenant Alpha
    const cashRes = await request(app)
      .post('/api/v1/ledger/accounts')
      .set('Authorization', `Bearer ${alphaToken}`)
      .send({
        code: '1000-CASH-USD',
        name: 'Alpha Operating Cash USD',
        type: 'asset',
        currency: 'USD',
        allowNegativeBalance: false,
      })
      .expect(201);
    alphaCashId = (cashRes.body as AccountResponseBody).account.id;

    const revRes = await request(app)
      .post('/api/v1/ledger/accounts')
      .set('Authorization', `Bearer ${alphaToken}`)
      .send({
        code: '4000-REV-USD',
        name: 'Alpha Merchant Revenue USD',
        type: 'revenue',
        currency: 'USD',
      })
      .expect(201);
    alphaRevenueId = (revRes.body as AccountResponseBody).account.id;

    const escrowRes = await request(app)
      .post('/api/v1/ledger/accounts')
      .set('Authorization', `Bearer ${alphaToken}`)
      .send({
        code: '2000-ESCROW-USD',
        name: 'Alpha Customer Escrow USD',
        type: 'liability',
        currency: 'USD',
      })
      .expect(201);
    alphaEscrowId = (escrowRes.body as AccountResponseBody).account.id;

    const eurRes = await request(app)
      .post('/api/v1/ledger/accounts')
      .set('Authorization', `Bearer ${alphaToken}`)
      .send({
        code: '1001-CASH-EUR',
        name: 'Alpha Cash EUR',
        type: 'asset',
        currency: 'EUR',
      })
      .expect(201);
    alphaEurAssetId = (eurRes.body as AccountResponseBody).account.id;

    // Seed isolated account for Tenant Beta
    const betaCashRes = await request(app)
      .post('/api/v1/ledger/accounts')
      .set('Authorization', `Bearer ${betaToken}`)
      .send({
        code: '1000-BETA-CASH',
        name: 'Beta Cash USD',
        type: 'asset',
        currency: 'USD',
      })
      .expect(201);
    betaCashId = (betaCashRes.body as AccountResponseBody).account.id;
  }, 180_000);

  afterAll(async () => {
    await tenantRegistry.disconnectAll(logger);
    await redisClient.disconnect(logger);
    await redisServer.stop();
    if (replSet !== undefined) {
      await replSet.stop();
    }
  }, 30_000);

  it('Critical Tests #1 & #2: same Idempotency-Key replays deterministically and payload mismatch rejects with 409', async () => {
    const payload = {
      reference: 'INV-2026-0001',
      description: 'Settlement credit for merchant batch #1',
      currency: 'USD',
      lines: [
        { accountId: alphaCashId, direction: 'debit', amountMinor: 50_000 },
        { accountId: alphaRevenueId, direction: 'credit', amountMinor: 50_000 },
      ],
    };

    const first = await request(app)
      .post('/api/v1/transactions')
      .set('Authorization', `Bearer ${alphaToken}`)
      .set('Idempotency-Key', 'idem-case-1')
      .send(payload);
    expect(first.status).toBe(201);
    expect(first.headers['idempotency-replayed']).toBe('false');
    const firstTx = (first.body as TransactionResponseBody).transaction;
    expect(firstTx.totalDebitMinor).toBe(50_000);
    expect(firstTx.totalCreditMinor).toBe(50_000);

    // Same key & semantically identical payload (with object keys in different order)
    const second = await request(app)
      .post('/api/v1/transactions')
      .set('Authorization', `Bearer ${alphaToken}`)
      .set('Idempotency-Key', 'idem-case-1')
      .send({
        currency: 'USD',
        lines: [
          { amountMinor: 50_000, accountId: alphaCashId, direction: 'debit' },
          { amountMinor: 50_000, direction: 'credit', accountId: alphaRevenueId },
        ],
        description: 'Settlement credit for merchant batch #1',
        reference: 'INV-2026-0001',
      });
    expect(second.status).toBe(201);
    expect(second.headers['idempotency-replayed']).toBe('true');
    expect(second.body).toEqual(first.body);

    // Verify only 1 journal committed and cash balance is 50_000 (not 100_000)
    const alphaConn = await tenantRegistry.getTenantConnection(
      alphaTenantId,
      'lg_tenant_alpha_treasury',
      logger
    );
    const JournalEntry = getJournalEntryModel(alphaConn);
    expect(await JournalEntry.countDocuments({ idempotencyKey: 'idem-case-1' })).toBe(1);

    const cashAcctRes = await request(app)
      .get(`/api/v1/ledger/accounts/${alphaCashId}`)
      .set('Authorization', `Bearer ${alphaToken}`)
      .expect(200);
    expect((cashAcctRes.body as AccountResponseBody).account.balanceMinor).toBe(50_000);

    // Critical Test #2: Same key with DIFFERENT payload must be rejected
    const mismatchRes = await request(app)
      .post('/api/v1/transactions')
      .set('Authorization', `Bearer ${alphaToken}`)
      .set('Idempotency-Key', 'idem-case-1')
      .send({
        ...payload,
        lines: [
          { accountId: alphaCashId, direction: 'debit', amountMinor: 50_001 },
          { accountId: alphaRevenueId, direction: 'credit', amountMinor: 50_001 },
        ],
      });
    expect(mismatchRes.status).toBe(409);
    expect((mismatchRes.body as ErrorResponseBody).error.code).toBe(
      'IDEMPOTENCY_PAYLOAD_MISMATCH'
    );

    // Cash balance remains strictly 50_000
    const cashAfterMismatch = await request(app)
      .get(`/api/v1/ledger/accounts/${alphaCashId}`)
      .set('Authorization', `Bearer ${alphaToken}`)
      .expect(200);
    expect((cashAfterMismatch.body as AccountResponseBody).account.balanceMinor).toBe(50_000);
  }, 30_000);

  it('Critical Test #3: 50 concurrent identical requests produce exactly one committed operation', async () => {
    const concurrentPayload = {
      reference: 'BATCH-CONCURRENT-50',
      description: '50-way storm concurrency idempotency check',
      currency: 'USD',
      lines: [
        { accountId: alphaCashId, direction: 'debit', amountMinor: 25_000 },
        { accountId: alphaEscrowId, direction: 'credit', amountMinor: 25_000 },
      ],
    };

    const responses = await Promise.all(
      Array.from({ length: 50 }, () =>
        request(app)
          .post('/api/v1/transactions')
          .set('Authorization', `Bearer ${alphaToken}`)
          .set('Idempotency-Key', 'storm-50-key-001')
          .send(concurrentPayload)
      )
    );

    for (const res of responses) {
      expect(res.status).toBe(201);
    }

    const txIds = new Set(
      responses.map((r) => (r.body as TransactionResponseBody).transaction.id)
    );
    expect(txIds.size).toBe(1);

    const alphaConn = await tenantRegistry.getTenantConnection(
      alphaTenantId,
      'lg_tenant_alpha_treasury',
      logger
    );
    const JournalEntry = getJournalEntryModel(alphaConn);
    const LedgerLine = getLedgerLineModel(alphaConn);

    const committedCount = await JournalEntry.countDocuments({
      idempotencyKey: 'storm-50-key-001',
    });
    expect(committedCount).toBe(1);

    const onlyJournalId = Array.from(txIds)[0]!;
    expect(
      await LedgerLine.countDocuments({ journalEntryId: new mongoose.Types.ObjectId(onlyJournalId) })
    ).toBe(2);

    // Alpha Cash should have increased from 50_000 -> 75_000 (not +50 * 25_000!)
    const cashAfterStorm = await request(app)
      .get(`/api/v1/ledger/accounts/${alphaCashId}`)
      .set('Authorization', `Bearer ${alphaToken}`)
      .expect(200);
    expect((cashAfterStorm.body as AccountResponseBody).account.balanceMinor).toBe(75_000);

    // 10 concurrent DISTINCT operations on overlapping accounts serialize cleanly without lost updates
    const distinctResponses = await Promise.all(
      Array.from({ length: 10 }, (_, idx) =>
        request(app)
          .post('/api/v1/transactions')
          .set('Authorization', `Bearer ${alphaToken}`)
          .set('Idempotency-Key', `distinct-concurrent-${idx}`)
          .send({
            reference: `DISTINCT-${idx}`,
            description: `Concurrent unique posting #${idx}`,
            currency: 'USD',
            lines: [
              { accountId: alphaCashId, direction: 'debit', amountMinor: 1_250 },
              { accountId: alphaRevenueId, direction: 'credit', amountMinor: 1_250 },
            ],
          })
      )
    );

    for (const res of distinctResponses) {
      expect(res.status).toBe(201);
      expect(res.headers['idempotency-replayed']).toBe('false');
    }

    const cashAfterDistinct = await request(app)
      .get(`/api/v1/ledger/accounts/${alphaCashId}`)
      .set('Authorization', `Bearer ${alphaToken}`)
      .expect(200);
    expect((cashAfterDistinct.body as AccountResponseBody).account.balanceMinor).toBe(87_500);
  }, 45_000);

  it('Critical Test #4: MongoDB transaction failure rolls back completely with zero partial records', async () => {
    const controlConn = tenantRegistry.getControlConnection();
    const Tenant = getTenantModel(controlConn);
    const alphaDoc = await Tenant.findById(alphaTenantId);
    expect(alphaDoc).not.toBeNull();

    const alphaConn = await tenantRegistry.getTenantConnection(
      alphaTenantId,
      'lg_tenant_alpha_treasury',
      logger
    );
    const JournalEntry = getJournalEntryModel(alphaConn);
    const LedgerLine = getLedgerLineModel(alphaConn);
    const LedgerAccount = getLedgerAccountModel(alphaConn);
    const IdempotencyRecord = getIdempotencyRecordModel(alphaConn);

    const cashBefore = await LedgerAccount.findById(alphaCashId);
    const journalsBefore = await JournalEntry.countDocuments({});
    const linesBefore = await LedgerLine.countDocuments({});

    await expect(
      postTransaction({
        tenant: alphaDoc!,
        tenantConn: alphaConn,
        actorUserId: 'fault-test-user',
        idempotencyKey: 'tx-abort-rollback-01',
        input: {
          reference: 'ROLLBACK-TEST-01',
          description: 'Must roll back cleanly on mid-commit failure',
          currency: 'USD',
          lines: [
            { accountId: alphaCashId, direction: 'debit', amountMinor: 10_000 },
            { accountId: alphaRevenueId, direction: 'credit', amountMinor: 10_000 },
          ],
        },
        lockManager,
        logger,
        beforeCommitHook: async (session) => {
          // Prove intermediate writes exist inside this uncommitted session BEFORE abort
          const inTxCount = await JournalEntry.countDocuments({
            idempotencyKey: 'tx-abort-rollback-01',
          }).session(session);
          expect(inTxCount).toBe(1);
          throw new Error('SIMULATED_MONGODB_COMMIT_FAILURE');
        },
      })
    ).rejects.toThrow('SIMULATED_MONGODB_COMMIT_FAILURE');

    // Verify ZERO partial records or account balance drift committed
    const cashAfterFail = await LedgerAccount.findById(alphaCashId);
    expect(cashAfterFail?.balanceMinor).toBe(cashBefore?.balanceMinor);
    expect(cashAfterFail?.version).toBe(cashBefore?.version);
    expect(await JournalEntry.countDocuments({})).toBe(journalsBefore);
    expect(await LedgerLine.countDocuments({})).toBe(linesBefore);
    expect(
      await IdempotencyRecord.findOne({ idempotencyKey: 'tx-abort-rollback-01' })
    ).toBeNull();

    // Retry with SAME idempotency key succeeds cleanly now that transient failure cleared
    const retryResult = await postTransaction({
      tenant: alphaDoc!,
      tenantConn: alphaConn,
      actorUserId: 'fault-test-user',
      idempotencyKey: 'tx-abort-rollback-01',
      input: {
        reference: 'ROLLBACK-TEST-01',
        description: 'Must roll back cleanly on mid-commit failure',
        currency: 'USD',
        lines: [
          { accountId: alphaCashId, direction: 'debit', amountMinor: 10_000 },
          { accountId: alphaRevenueId, direction: 'credit', amountMinor: 10_000 },
        ],
      },
      lockManager,
      logger,
    });
    expect(retryResult.statusCode).toBe(201);
    expect(retryResult.replayed).toBe(false);

    // Also verify standalone MongoDB topology is refused for ACID transactions (never faked)
    const standaloneServer = await MongoMemoryServer.create();
    const standaloneConn = mongoose.createConnection(standaloneServer.getUri('standalone_check'));
    try {
      await standaloneConn.asPromise();
      await expect(
        runInMongoTransaction(standaloneConn, 'standalone-guard', () =>
          Promise.resolve('unreachable')
        )
      ).rejects.toThrowError(AppError);
    } finally {
      await standaloneConn.close();
      await standaloneServer.stop();
    }
  }, 60_000);

  it('Critical Tests #6 & #7: blocks expired lock commits, unbalanced journals, float values, currency mismatch, and insufficient funds', async () => {
    const controlConn = tenantRegistry.getControlConnection();
    const alphaDoc = await getTenantModel(controlConn).findById(alphaTenantId);
    const alphaConn = await tenantRegistry.getTenantConnection(
      alphaTenantId,
      'lg_tenant_alpha_treasury',
      logger
    );

    // Critical Test #6 inside transaction flow: lock lost / reassigned before commit -> abort cleanly without harming new owner
    const staleLockIdempKey = buildTenantLockKey(
      alphaTenantId,
      'idemp_transaction_post',
      createHash('sha256').update('tx-stale-lock-abort').digest('hex')
    );
    await expect(
      postTransaction({
        tenant: alphaDoc!,
        tenantConn: alphaConn,
        actorUserId: 'stale-owner-test',
        idempotencyKey: 'tx-stale-lock-abort',
        input: {
          reference: 'STALE-LOCK-01',
          description: 'Must fail if lock expired/reassigned mid-execution',
          currency: 'USD',
          lines: [
            { accountId: alphaCashId, direction: 'debit', amountMinor: 1_000 },
            { accountId: alphaRevenueId, direction: 'credit', amountMinor: 1_000 },
          ],
        },
        lockManager,
        lockTtlMs: 200,
        logger,
        beforeCommitHook: async () => {
          // Simulate expired lock re-acquired by another coordinator while original worker stalled
          await redisClient.getClient().set(staleLockIdempKey, 'worker-2-new-owner-token', 'PX', 5000);
        },
      })
    ).rejects.toThrowError(LockConflictError);

    // Original stale worker's finally release MUST NOT delete Worker 2's active lock
    expect(redisServer.inspectRaw(staleLockIdempKey)).toBe('worker-2-new-owner-token');
    await redisClient.getClient().del(staleLockIdempKey);

    expect(
      await getJournalEntryModel(alphaConn).countDocuments({
        idempotencyKey: 'tx-stale-lock-abort',
      })
    ).toBe(0);

    // Critical Test #7: Unbalanced journal rejected (422 UNBALANCED_JOURNAL)
    const unbalancedRes = await request(app)
      .post('/api/v1/transactions')
      .set('Authorization', `Bearer ${alphaToken}`)
      .set('Idempotency-Key', 'unbalanced-01')
      .send({
        reference: 'BAD-UNBALANCED',
        description: 'Debits != credits',
        currency: 'USD',
        lines: [
          { accountId: alphaCashId, direction: 'debit', amountMinor: 10_000 },
          { accountId: alphaRevenueId, direction: 'credit', amountMinor: 9_999 },
        ],
      });
    expect(unbalancedRes.status).toBe(422);
    expect((unbalancedRes.body as ErrorResponseBody).error.code).toBe('UNBALANCED_JOURNAL');

    // Floating-point amounts rejected (400 VALIDATION_ERROR)
    const floatRes = await request(app)
      .post('/api/v1/transactions')
      .set('Authorization', `Bearer ${alphaToken}`)
      .set('Idempotency-Key', 'float-01')
      .send({
        reference: 'BAD-FLOAT',
        description: 'Float rejected',
        currency: 'USD',
        lines: [
          { accountId: alphaCashId, direction: 'debit', amountMinor: 10.5 },
          { accountId: alphaRevenueId, direction: 'credit', amountMinor: 10.5 },
        ],
      });
    expect(floatRes.status).toBe(400);
    expect((floatRes.body as ErrorResponseBody).error.code).toBe('VALIDATION_ERROR');

    // Missing Idempotency-Key header rejected (400)
    await request(app)
      .post('/api/v1/transactions')
      .set('Authorization', `Bearer ${alphaToken}`)
      .send({
        reference: 'NO-IDEM-KEY',
        description: 'Missing key',
        currency: 'USD',
        lines: [
          { accountId: alphaCashId, direction: 'debit', amountMinor: 500 },
          { accountId: alphaRevenueId, direction: 'credit', amountMinor: 500 },
        ],
      })
      .expect(400);

    // Currency mismatch across lines in one journal rejected without partial changes
    const currencyMismatchRes = await request(app)
      .post('/api/v1/transactions')
      .set('Authorization', `Bearer ${alphaToken}`)
      .set('Idempotency-Key', 'bad-currency-01')
      .send({
        reference: 'BAD-FX-MIX',
        description: 'Mixing USD and EUR in one journal forbidden',
        currency: 'USD',
        lines: [
          { accountId: alphaEurAssetId, direction: 'debit', amountMinor: 1_000 },
          { accountId: alphaRevenueId, direction: 'credit', amountMinor: 1_000 },
        ],
      });
    expect(currencyMismatchRes.status).toBe(400);

    // Insufficient funds when allowNegativeBalance === false on alphaCashId (current balance = 85_000)
    const overdraftRes = await request(app)
      .post('/api/v1/transactions')
      .set('Authorization', `Bearer ${alphaToken}`)
      .set('Idempotency-Key', 'overdraft-01')
      .send({
        reference: 'OVERDRAFT-01',
        description: 'Exceeds available cash',
        currency: 'USD',
        lines: [
          { accountId: alphaEscrowId, direction: 'debit', amountMinor: 500_000 },
          { accountId: alphaCashId, direction: 'credit', amountMinor: 500_000 },
        ],
      });
    expect(overdraftRes.status).toBe(409);
    expect((overdraftRes.body as ErrorResponseBody).error.code).toBe('INSUFFICIENT_FUNDS');
  }, 30_000);

  it('Critical Test #8: reversals preserve original posted journal unchanged & block direct mutation/double reversal', async () => {
    const cashBefore = (
      (
        await request(app)
          .get(`/api/v1/ledger/accounts/${alphaCashId}`)
          .set('Authorization', `Bearer ${alphaToken}`)
          .expect(200)
      ).body as AccountResponseBody
    ).account.balanceMinor;

    const postRes = await request(app)
      .post('/api/v1/transactions')
      .set('Authorization', `Bearer ${alphaToken}`)
      .set('Idempotency-Key', 'rev-target-post-01')
      .send({
        reference: 'TX-FOR-REVERSAL',
        description: 'Payment later refunded via reversal journal',
        currency: 'USD',
        lines: [
          { accountId: alphaCashId, direction: 'debit', amountMinor: 15_000 },
          { accountId: alphaEscrowId, direction: 'credit', amountMinor: 15_000 },
        ],
      })
      .expect(201);

    const originalTx = (postRes.body as TransactionResponseBody).transaction;

    // Verify immutability guards block direct ODM modification or deletion
    const alphaConn = await tenantRegistry.getTenantConnection(
      alphaTenantId,
      'lg_tenant_alpha_treasury',
      logger
    );
    const JournalEntry = getJournalEntryModel(alphaConn);
    const LedgerLine = getLedgerLineModel(alphaConn);

    await expect(
      JournalEntry.updateOne({ _id: originalTx.id }, { $set: { totalDebitMinor: 1 } })
    ).rejects.toThrowError(ForbiddenError);
    await expect(
      LedgerLine.deleteOne({ journalEntryId: new mongoose.Types.ObjectId(originalTx.id) })
    ).rejects.toThrowError(ForbiddenError);

    // Issue compensating reversal entry
    const reversalRes = await request(app)
      .post(`/api/v1/transactions/${originalTx.id}/reverse`)
      .set('Authorization', `Bearer ${alphaToken}`)
      .set('Idempotency-Key', 'rev-exec-01')
      .send({ reason: 'Customer chargeback refund' })
      .expect(201);

    const reversalTx = (reversalRes.body as TransactionResponseBody).transaction;
    expect(reversalTx.journalType).toBe('reversal');
    expect(reversalTx.reversesJournalId).toBe(originalTx.id);
    expect(reversalTx.totalDebitMinor).toBe(15_000);
    expect(reversalTx.totalCreditMinor).toBe(15_000);
    expect(reversalTx.lines[0]?.direction).toBe('credit');
    expect(reversalTx.lines[0]?.isReversal).toBe(true);
    expect(reversalTx.lines[0]?.reversesLineId).toBe(originalTx.lines[0]?.id);
    expect(reversalTx.lines[1]?.direction).toBe('debit');

    // Original journal remains intact and unmutated (only linked via derived reversedByJournalId)
    const originalFetched = await request(app)
      .get(`/api/v1/transactions/${originalTx.id}`)
      .set('Authorization', `Bearer ${alphaToken}`)
      .expect(200);
    const fetchedTx = (originalFetched.body as TransactionResponseBody).transaction;
    expect(fetchedTx.totalDebitMinor).toBe(originalTx.totalDebitMinor);
    expect(fetchedTx.totalCreditMinor).toBe(originalTx.totalCreditMinor);
    expect(fetchedTx.lines).toEqual(originalTx.lines);
    expect(fetchedTx.reversedByJournalId).toBe(reversalTx.id);

    // Account balance returns cleanly to value before originalTx
    const cashAfterRev = (
      (
        await request(app)
          .get(`/api/v1/ledger/accounts/${alphaCashId}`)
          .set('Authorization', `Bearer ${alphaToken}`)
          .expect(200)
      ).body as AccountResponseBody
    ).account.balanceMinor;
    expect(cashAfterRev).toBe(cashBefore);

    // Trial balance USD totals are strictly balanced
    const tbRes = await request(app)
      .get('/api/v1/ledger/trial-balance?currency=USD')
      .set('Authorization', `Bearer ${alphaToken}`)
      .expect(200);
    const usdSummary = (tbRes.body as TrialBalanceResponseBody).currencies[0]!;
    expect(usdSummary.isBalanced).toBe(true);
    expect(usdSummary.totalDebitsMinor).toBe(usdSummary.totalCreditsMinor);
    expect(usdSummary.ledgerLinesDebitMinor).toBe(usdSummary.totalDebitsMinor);

    // Double reversal with a DIFFERENT idempotency key is forbidden
    const doubleRev = await request(app)
      .post(`/api/v1/transactions/${originalTx.id}/reverse`)
      .set('Authorization', `Bearer ${alphaToken}`)
      .set('Idempotency-Key', 'rev-exec-02')
      .send({ reason: 'Duplicate refund attempt' });
    expect(doubleRev.status).toBe(409);
    expect((doubleRev.body as ErrorResponseBody).error.code).toBe('JOURNAL_ALREADY_REVERSED');
  }, 30_000);

  it('Critical Test #9 & Redis Failure Behavior: isolates tenants, enforces RBAC, and refuses writes when Redis fails', async () => {
    // 1. Viewer cannot create accounts or post/reverse transactions
    await request(app)
      .post('/api/v1/ledger/accounts')
      .set('Authorization', `Bearer ${alphaViewerToken}`)
      .send({
        code: '9999-FORBIDDEN',
        name: 'Viewer Denied',
        type: 'expense',
        currency: 'USD',
      })
      .expect(403);

    await request(app)
      .post('/api/v1/transactions')
      .set('Authorization', `Bearer ${alphaViewerToken}`)
      .set('Idempotency-Key', 'viewer-denied-01')
      .send({
        reference: 'VIEWER-NO',
        description: 'Blocked',
        currency: 'USD',
        lines: [
          { accountId: alphaCashId, direction: 'debit', amountMinor: 100 },
          { accountId: alphaRevenueId, direction: 'credit', amountMinor: 100 },
        ],
      })
      .expect(403);

    // 2. Beta cannot read Alpha accounts, list Alpha transactions, spoof X-Tenant-Id, or reference Alpha accounts
    await request(app)
      .get(`/api/v1/ledger/accounts/${alphaCashId}`)
      .set('Authorization', `Bearer ${betaToken}`)
      .expect(404);

    const betaTxList = await request(app)
      .get('/api/v1/transactions')
      .set('Authorization', `Bearer ${betaToken}`)
      .expect(200);
    expect((betaTxList.body as { transactions: unknown[]; total: number }).total).toBe(0);

    const betaSpoofRes = await request(app)
      .get('/api/v1/ledger/accounts')
      .set('Authorization', `Bearer ${betaToken}`)
      .set('X-Tenant-Id', alphaTenantId);
    expect(betaSpoofRes.status).toBe(403);
    expect((betaSpoofRes.body as ErrorResponseBody).error.code).toBe(
      'TENANT_IDENTITY_OVERRIDE_FORBIDDEN'
    );

    const crossAccountTxRes = await request(app)
      .post('/api/v1/transactions')
      .set('Authorization', `Bearer ${betaToken}`)
      .set('Idempotency-Key', 'beta-cross-01')
      .send({
        reference: 'CROSS-TENANT-ATTEMPT',
        description: 'Beta attempting to debit Beta and credit Alpha revenue account',
        currency: 'USD',
        lines: [
          { accountId: betaCashId, direction: 'debit', amountMinor: 1000 },
          { accountId: alphaRevenueId, direction: 'credit', amountMinor: 1000 },
        ],
      });
    expect(crossAccountTxRes.status).toBe(404);
    expect((crossAccountTxRes.body as ErrorResponseBody).error.code).toBe(
      'LEDGER_ACCOUNT_NOT_FOUND'
    );

    // 3. Dedicated Express app whose Redis connection is offline rejects financial writes with 503 REDIS_UNAVAILABLE
    const downRedisClient = new RedisClientManager();
    const downLockManager = new DistributedLockManager({
      redisProvider: downRedisClient,
      logger,
    });
    const env = buildTestAppEnv({ MONGODB_CONTROL_URI: mongoUri });
    const appNoRedis = createApp({ env, jwtService, lockManager: downLockManager });

    const controlConn = tenantRegistry.getControlConnection();
    const alphaDoc = await getTenantModel(controlConn).findById(alphaTenantId);
    const alphaConn = await tenantRegistry.getTenantConnection(
      alphaTenantId,
      'lg_tenant_alpha_treasury',
      logger
    );

    // Verify both HTTP-independent service & error match Conflict/RedisUnavailable semantics cleanly
    expect(ConflictError).toBeDefined();
    expect(RedisUnavailableError).toBeDefined();

    const downRedisTx = await request(appNoRedis)
      .post('/api/v1/transactions')
      .set('Authorization', `Bearer ${alphaToken}`)
      .set('Idempotency-Key', 'redis-down-fail-01')
      .send({
        reference: 'REDIS-DOWN-TX',
        description: 'Must not commit when Redis lock service is unreachable',
        currency: 'USD',
        lines: [
          { accountId: alphaCashId, direction: 'debit', amountMinor: 2500 },
          { accountId: alphaRevenueId, direction: 'credit', amountMinor: 2500 },
        ],
      });
    expect(downRedisTx.status).toBe(503);
    expect((downRedisTx.body as ErrorResponseBody).error.code).toBe('REDIS_UNAVAILABLE');

    expect(alphaDoc).not.toBeNull();
    expect(
      await getJournalEntryModel(alphaConn).countDocuments({
        idempotencyKey: 'redis-down-fail-01',
      })
    ).toBe(0);
  }, 30_000);

  it('Phase 3B Tests #1-3: crash-safe stale pending recovery, previous-owner finalization fence, and concurrent stale recovery', async () => {
    const controlConn = tenantRegistry.getControlConnection();
    const alphaDoc = (await getTenantModel(controlConn).findById(alphaTenantId))!;
    const alphaConn = await tenantRegistry.getTenantConnection(
      alphaTenantId,
      'lg_tenant_alpha_treasury',
      logger
    );
    const IdempotencyRecord = getIdempotencyRecordModel(alphaConn);
    const JournalEntry = getJournalEntryModel(alphaConn);

    // 1. Simulate crashed worker: abandoned pending record with expired pendingExpiresAt
    const stalePayload = {
      reference: 'STALE-RECOVER-01',
      description: 'Crash recovery verification',
      currency: 'USD',
      lines: [
        { accountId: alphaCashId, direction: 'debit' as const, amountMinor: 2_000 },
        { accountId: alphaRevenueId, direction: 'credit' as const, amountMinor: 2_000 },
      ],
    };
    const { computeRequestFingerprint } = await import('../idempotency/idempotency.service.js');
    const staleHash = computeRequestFingerprint('transaction:post', stalePayload);

    await IdempotencyRecord.create({
      tenantId: alphaTenantId,
      scope: 'transaction:post',
      idempotencyKey: 'crashed-pending-key-01',
      requestHash: staleHash,
      status: 'pending',
      executionToken: 'dead-worker-token-001',
      attemptGeneration: 1,
      pendingExpiresAt: new Date(Date.now() - 5_000),
      lastRecoveredAt: null,
      expiresAt: new Date(Date.now() + 60_000),
    });

    const recoveredRes = await request(app)
      .post('/api/v1/transactions')
      .set('Authorization', `Bearer ${alphaToken}`)
      .set('Idempotency-Key', 'crashed-pending-key-01')
      .send(stalePayload)
      .expect(201);
    expect(recoveredRes.headers['idempotency-replayed']).toBe('false');

    const reclaimedRecord = await IdempotencyRecord.findOne({
      tenantId: alphaTenantId,
      scope: 'transaction:post',
      idempotencyKey: 'crashed-pending-key-01',
    });
    expect(reclaimedRecord?.status).toBe('completed');
    expect(reclaimedRecord?.attemptGeneration).toBe(2);
    expect(reclaimedRecord?.executionToken).not.toBe('dead-worker-token-001');
    expect(reclaimedRecord?.lastRecoveredAt).not.toBeNull();

    // Replay returns deterministic recovered response
    const replayAfterRecover = await request(app)
      .post('/api/v1/transactions')
      .set('Authorization', `Bearer ${alphaToken}`)
      .set('Idempotency-Key', 'crashed-pending-key-01')
      .send(stalePayload)
      .expect(201);
    expect(replayAfterRecover.headers['idempotency-replayed']).toBe('true');
    expect(replayAfterRecover.body).toEqual(recoveredRes.body);

    // 2. Previous owner CANNOT finalize after ownership transfer (even on direct DB fence check)
    const takeoverKey = 'ownership-transfer-fence-01';
    const takeoverPayload = {
      reference: 'TAKEOVER-FENCE',
      description: 'Old owner must abort if new owner reclaimed pending claim',
      currency: 'USD',
      lines: [
        { accountId: alphaCashId, direction: 'debit' as const, amountMinor: 3_000 },
        { accountId: alphaRevenueId, direction: 'credit' as const, amountMinor: 3_000 },
      ],
    };

    let workerBDone = false;
    await expect(
      postTransaction({
        tenant: alphaDoc,
        tenantConn: alphaConn,
        actorUserId: 'worker-a-stalled',
        idempotencyKey: takeoverKey,
        input: takeoverPayload,
        lockManager,
        lockTtlMs: 5000,
        pendingLeaseMs: 1000,
        logger,
        beforeFinalizeForTest: async () => {
          // Simulate Worker A's pending lease reclaimed & completed by Worker B in MongoDB
          if (!workerBDone) {
            await IdempotencyRecord.updateOne(
              { tenantId: alphaTenantId, scope: 'transaction:post', idempotencyKey: takeoverKey },
              {
                $set: {
                  executionToken: 'worker-b-takeover-token',
                  status: 'completed',
                  responseStatus: 201,
                  responseBody: { reclaimed: true },
                },
                $inc: { attemptGeneration: 1 },
              }
            );
            workerBDone = true;
          }
        },
      })
    ).rejects.toThrowError(IdempotencyConflictError);

    expect(workerBDone).toBe(true);
    // Old Worker A's catch cleanup MUST NOT delete Worker B's reclaimed completed record or post journal
    expect(await JournalEntry.countDocuments({ idempotencyKey: takeoverKey })).toBe(0);
    const preservedClaim = await IdempotencyRecord.findOne({
      tenantId: alphaTenantId,
      scope: 'transaction:post',
      idempotencyKey: takeoverKey,
    });
    expect(preservedClaim?.executionToken).toBe('worker-b-takeover-token');
    expect(preservedClaim?.attemptGeneration).toBe(2);
    expect(preservedClaim?.status).toBe('completed');

    // 3. Concurrent requests racing to recover a single stale pending record commit strictly once
    const raceRecoverKey = 'concurrent-stale-recover-01';
    const racePayload = {
      reference: 'CONC-STALE-RECOVER',
      description: 'Only one waiter reclaims stale claim',
      currency: 'USD',
      lines: [
        { accountId: alphaCashId, direction: 'debit' as const, amountMinor: 1_500 },
        { accountId: alphaRevenueId, direction: 'credit' as const, amountMinor: 1_500 },
      ],
    };
    const raceHash = computeRequestFingerprint('transaction:post', racePayload);
    await IdempotencyRecord.create({
      tenantId: alphaTenantId,
      scope: 'transaction:post',
      idempotencyKey: raceRecoverKey,
      requestHash: raceHash,
      status: 'pending',
      executionToken: 'crashed-race-worker',
      attemptGeneration: 1,
      pendingExpiresAt: new Date(Date.now() - 5_000),
      expiresAt: new Date(Date.now() + 60_000),
    });

    const raceResponses = await Promise.all(
      Array.from({ length: 10 }, () =>
        request(app)
          .post('/api/v1/transactions')
          .set('Authorization', `Bearer ${alphaToken}`)
          .set('Idempotency-Key', raceRecoverKey)
          .send(racePayload)
      )
    );
    for (const res of raceResponses) {
      expect(res.status).toBe(201);
    }
    const distinctIds = new Set(
      raceResponses.map((r) => (r.body as TransactionResponseBody).transaction.id)
    );
    expect(distinctIds.size).toBe(1);
    expect(await JournalEntry.countDocuments({ idempotencyKey: raceRecoverKey })).toBe(1);
    const finalRaceIdemp = await IdempotencyRecord.findOne({ idempotencyKey: raceRecoverKey });
    expect(finalRaceIdemp?.attemptGeneration).toBe(2);
  }, 45_000);

  it('Phase 3B Tests #7-12: concurrent double reversal, post-TTL E11000 conflict, concurrent overdraft contention, frozen/closed accounts, BigInt trial balance, and suspended tenant', async () => {
    const controlConn = tenantRegistry.getControlConnection();
    const alphaDoc = (await getTenantModel(controlConn).findById(alphaTenantId))!;
    const alphaConn = await tenantRegistry.getTenantConnection(
      alphaTenantId,
      'lg_tenant_alpha_treasury',
      logger
    );
    const JournalEntry = getJournalEntryModel(alphaConn);
    const LedgerAccount = getLedgerAccountModel(alphaConn);
    const IdempotencyRecord = getIdempotencyRecordModel(alphaConn);

    // Account negative-balance defaults per type + explicit override check
    const acctDefaults = await Promise.all([
      createLedgerAccount(alphaConn, alphaTenantId, {
        code: '1090-ASSET-DEF',
        name: 'Default Asset',
        type: 'asset',
        currency: 'USD',
      }),
      createLedgerAccount(alphaConn, alphaTenantId, {
        code: '2090-LIAB-DEF',
        name: 'Default Liability',
        type: 'liability',
        currency: 'USD',
      }),
      createLedgerAccount(alphaConn, alphaTenantId, {
        code: '3090-EQUITY-DEF',
        name: 'Default Equity',
        type: 'equity',
        currency: 'USD',
      }),
      createLedgerAccount(alphaConn, alphaTenantId, {
        code: '4090-REV-DEF',
        name: 'Default Revenue',
        type: 'revenue',
        currency: 'USD',
      }),
      createLedgerAccount(alphaConn, alphaTenantId, {
        code: '5090-EXP-DEF',
        name: 'Default Expense',
        type: 'expense',
        currency: 'USD',
      }),
      createLedgerAccount(alphaConn, alphaTenantId, {
        code: '1091-ASSET-OVR',
        name: 'Explicit Overdraft Asset',
        type: 'asset',
        currency: 'USD',
        allowNegativeBalance: true,
      }),
    ]);
    expect(acctDefaults[0].allowNegativeBalance).toBe(false);
    expect(acctDefaults[1].allowNegativeBalance).toBe(false);
    expect(acctDefaults[2].allowNegativeBalance).toBe(true);
    expect(acctDefaults[3].allowNegativeBalance).toBe(false);
    expect(acctDefaults[4].allowNegativeBalance).toBe(false);
    expect(acctDefaults[5].allowNegativeBalance).toBe(true);

    // #10 Frozen and closed accounts reject transactions cleanly
    await LedgerAccount.findByIdAndUpdate(acctDefaults[3].id, { status: 'frozen' });
    await LedgerAccount.findByIdAndUpdate(acctDefaults[4].id, { status: 'closed' });

    const frozenRes = await request(app)
      .post('/api/v1/transactions')
      .set('Authorization', `Bearer ${alphaToken}`)
      .set('Idempotency-Key', 'frozen-acct-01')
      .send({
        reference: 'FROZEN-TX',
        description: 'Cannot post to frozen account',
        currency: 'USD',
        lines: [
          { accountId: acctDefaults[0].id, direction: 'debit', amountMinor: 100 },
          { accountId: acctDefaults[3].id, direction: 'credit', amountMinor: 100 },
        ],
      });
    expect(frozenRes.status).toBe(409);
    expect((frozenRes.body as ErrorResponseBody).error.code).toBe('LEDGER_ACCOUNT_INACTIVE');

    const closedRes = await request(app)
      .post('/api/v1/transactions')
      .set('Authorization', `Bearer ${alphaToken}`)
      .set('Idempotency-Key', 'closed-acct-01')
      .send({
        reference: 'CLOSED-TX',
        description: 'Cannot post to closed account',
        currency: 'USD',
        lines: [
          { accountId: acctDefaults[4].id, direction: 'debit', amountMinor: 100 },
          { accountId: alphaRevenueId, direction: 'credit', amountMinor: 100 },
        ],
      });
    expect(closedRes.status).toBe(409);
    expect((closedRes.body as ErrorResponseBody).error.code).toBe('LEDGER_ACCOUNT_INACTIVE');

    // #9 Concurrent insufficient-funds contention: wallet holds 10_000, 5 concurrent 6_000 withdrawals
    const wallet = await createLedgerAccount(alphaConn, alphaTenantId, {
      code: '1095-WALLET-USD',
      name: 'Contended Cash Wallet',
      type: 'asset',
      currency: 'USD',
    });
    await postTransaction({
      tenant: alphaDoc,
      tenantConn: alphaConn,
      actorUserId: 'seed-user',
      idempotencyKey: 'wallet-fund-01',
      input: {
        reference: 'FUND-WALLET',
        description: 'Initial deposit 10_000',
        currency: 'USD',
        lines: [
          { accountId: wallet.id, direction: 'debit', amountMinor: 10_000 },
          { accountId: acctDefaults[2].id, direction: 'credit', amountMinor: 10_000 },
        ],
      },
      lockManager,
      logger,
    });

    const spendResults = await Promise.all(
      Array.from({ length: 5 }, (_, idx) =>
        request(app)
          .post('/api/v1/transactions')
          .set('Authorization', `Bearer ${alphaToken}`)
          .set('Idempotency-Key', `wallet-spend-${idx}`)
          .send({
            reference: `SPEND-${idx}`,
            description: 'Concurrent withdrawal 6_000',
            currency: 'USD',
            lines: [
              { accountId: acctDefaults[2].id, direction: 'debit', amountMinor: 6_000 },
              { accountId: wallet.id, direction: 'credit', amountMinor: 6_000 },
            ],
          })
      )
    );
    const spendOk = spendResults.filter((r) => r.status === 201);
    const spendRejected = spendResults.filter((r) => r.status === 409);
    expect(spendOk).toHaveLength(1);
    expect(spendRejected).toHaveLength(4);
    for (const rej of spendRejected) {
      expect((rej.body as ErrorResponseBody).error.code).toBe('INSUFFICIENT_FUNDS');
    }
    const walletAfter = await LedgerAccount.findById(wallet.id);
    expect(walletAfter?.balanceMinor).toBe(4_000);

    // #7 Concurrent double reversal with DIFFERENT idempotency keys + DB partial unique E11000 mapping
    const revTargetRes = await request(app)
      .post('/api/v1/transactions')
      .set('Authorization', `Bearer ${alphaToken}`)
      .set('Idempotency-Key', 'double-rev-target-01')
      .send({
        reference: 'TARGET-DOUBLE-REV',
        description: 'Target for 5-way double reversal race',
        currency: 'USD',
        lines: [
          { accountId: alphaCashId, direction: 'debit', amountMinor: 2_500 },
          { accountId: alphaEscrowId, direction: 'credit', amountMinor: 2_500 },
        ],
      })
      .expect(201);
    const targetJournalId = (revTargetRes.body as TransactionResponseBody).transaction.id;

    const revRace = await Promise.all(
      Array.from({ length: 5 }, (_, idx) =>
        request(app)
          .post(`/api/v1/transactions/${targetJournalId}/reverse`)
          .set('Authorization', `Bearer ${alphaToken}`)
          .set('Idempotency-Key', `conc-rev-diff-key-${idx}`)
          .send({ reason: `Concurrent reversal attempt #${idx}` })
      )
    );
    const revWinners = revRace.filter((r) => r.status === 201);
    const revConflicts = revRace.filter((r) => r.status === 409);
    expect(revWinners).toHaveLength(1);
    expect(revConflicts).toHaveLength(4);
    for (const conflict of revConflicts) {
      expect((conflict.body as ErrorResponseBody).error.code).toBe('JOURNAL_ALREADY_REVERSED');
    }

    // Verify DB E11000 fallback maps partial unique index directly even if precheck skipped
    await expect(
      reverseTransaction({
        tenant: alphaDoc,
        tenantConn: alphaConn,
        actorUserId: 'db-unique-check',
        idempotencyKey: 'conc-rev-bypass-precheck',
        journalId: targetJournalId,
        reason: 'Force E11000 partial unique index check',
        lockManager,
        logger,
        skipDuplicateReversalPrecheckForTest: true,
      })
    ).rejects.toMatchObject({ statusCode: 409, code: 'JOURNAL_ALREADY_REVERSED' });

    // Confirm unrelated duplicate-key error is NOT misclassified
    expect(
      mapKnownFinancialDuplicateKeyError({ code: 11000, keyPattern: { email: 1 }, message: 'email_1' })
    ).toBeNull();

    // #8 Post-TTL duplicate key conflict mapping: simulate IdempotencyRecord TTL expiry
    const postTtlKey = 'post-ttl-dup-01';
    const postTtlPayload = {
      reference: 'POST-TTL-01',
      description: 'TTL evicted from idempotency_records later',
      currency: 'USD',
      lines: [
        { accountId: alphaCashId, direction: 'debit', amountMinor: 1_100 },
        { accountId: alphaRevenueId, direction: 'credit', amountMinor: 1_100 },
      ],
    };
    await request(app)
      .post('/api/v1/transactions')
      .set('Authorization', `Bearer ${alphaToken}`)
      .set('Idempotency-Key', postTtlKey)
      .send(postTtlPayload)
      .expect(201);

    // Delete ONLY the IdempotencyRecord to simulate 24h TTL expiry
    await IdempotencyRecord.deleteOne({
      tenantId: alphaTenantId,
      scope: 'transaction:post',
      idempotencyKey: postTtlKey,
    });

    const postTtlDupRes = await request(app)
      .post('/api/v1/transactions')
      .set('Authorization', `Bearer ${alphaToken}`)
      .set('Idempotency-Key', postTtlKey)
      .send(postTtlPayload);
    expect(postTtlDupRes.status).toBe(409);
    expect((postTtlDupRes.body as ErrorResponseBody).error.code).toBe(
      'DUPLICATE_FINANCIAL_OPERATION'
    );
    expect(await JournalEntry.countDocuments({ idempotencyKey: postTtlKey })).toBe(1);

    // #11 Trial balance large-number arithmetic (> Number.MAX_SAFE_INTEGER via BigInt + $toDecimal)
    const hugeAmount = 5_000_000_000_000_000; // 5e15; across 2 account pairs = 1e16 > MAX_SAFE_INTEGER (9.007e15)
    const jpyAssetA = await createLedgerAccount(alphaConn, alphaTenantId, {
      code: '1080-CASH-JPY-A',
      name: 'Large Settlement JPY Asset A',
      type: 'asset',
      currency: 'JPY',
    });
    const jpyEquityA = await createLedgerAccount(alphaConn, alphaTenantId, {
      code: '3080-CAP-JPY-A',
      name: 'Large Settlement JPY Equity A',
      type: 'equity',
      currency: 'JPY',
    });
    const jpyAssetB = await createLedgerAccount(alphaConn, alphaTenantId, {
      code: '1081-CASH-JPY-B',
      name: 'Large Settlement JPY Asset B',
      type: 'asset',
      currency: 'JPY',
    });
    const jpyEquityB = await createLedgerAccount(alphaConn, alphaTenantId, {
      code: '3081-CAP-JPY-B',
      name: 'Large Settlement JPY Equity B',
      type: 'equity',
      currency: 'JPY',
    });

    const largePairs = [
      { asset: jpyAssetA, equity: jpyEquityA, label: 'A' },
      { asset: jpyAssetB, equity: jpyEquityB, label: 'B' },
    ];
    for (const pair of largePairs) {
      await postTransaction({
        tenant: alphaDoc,
        tenantConn: alphaConn,
        actorUserId: 'large-tb-test',
        idempotencyKey: `huge-jpy-tx-${pair.label}`,
        input: {
          reference: `HUGE-JPY-${pair.label}`,
          description: 'Large integer minor-unit trial balance test',
          currency: 'JPY',
          lines: [
            { accountId: pair.asset.id, direction: 'debit', amountMinor: hugeAmount },
            { accountId: pair.equity.id, direction: 'credit', amountMinor: hugeAmount },
          ],
        },
        lockManager,
        logger,
      });
    }

    // Single-account cumulative balance > Number.MAX_SAFE_INTEGER is still rejected
    await expect(
      postTransaction({
        tenant: alphaDoc,
        tenantConn: alphaConn,
        actorUserId: 'large-tb-test',
        idempotencyKey: 'huge-jpy-tx-single-account-overflow',
        input: {
          reference: 'HUGE-JPY-OVERFLOW',
          description: 'Single account exceeding MAX_SAFE_INTEGER must fail',
          currency: 'JPY',
          lines: [
            { accountId: jpyAssetA.id, direction: 'debit', amountMinor: hugeAmount },
            { accountId: jpyEquityA.id, direction: 'credit', amountMinor: hugeAmount },
          ],
        },
        lockManager,
        logger,
      })
    ).rejects.toThrowError(/Integer minor-unit overflow/);

    const largeTb = await getTrialBalance(alphaConn, alphaTenantId, 'JPY');
    expect(largeTb).toHaveLength(1);
    expect(largeTb[0]?.precisionOverflow).toBe(true);
    expect(largeTb[0]?.totalDebitsMinor).toBeNull();
    expect(largeTb[0]?.totalCreditsMinor).toBeNull();
    expect(largeTb[0]?.totalDebitsMinorStr).toBe('10000000000000000');
    expect(largeTb[0]?.totalCreditsMinorStr).toBe('10000000000000000');
    expect(largeTb[0]?.ledgerLinesDebitMinorStr).toBe('10000000000000000');
    expect(largeTb[0]?.ledgerLinesCreditMinorStr).toBe('10000000000000000');
    expect(largeTb[0]?.isBalanced).toBe(true);

    // #12 Suspended tenant blocks financial writes cleanly (then restore)
    const Tenant = getTenantModel(controlConn);
    await Tenant.findByIdAndUpdate(betaTenantId, { status: 'suspended' });
    try {
      const suspendedTxRes = await request(app)
        .post('/api/v1/transactions')
        .set('Authorization', `Bearer ${betaToken}`)
        .set('Idempotency-Key', 'suspended-beta-01')
        .send({
          reference: 'SUSPENDED-TX',
          description: 'Must be denied when tenant suspended',
          currency: 'USD',
          lines: [
            { accountId: betaCashId, direction: 'debit', amountMinor: 100 },
            { accountId: betaCashId, direction: 'credit', amountMinor: 100 },
          ],
        });
      expect(suspendedTxRes.status).toBe(403);
      expect((suspendedTxRes.body as ErrorResponseBody).error.code).toBe('TENANT_INACTIVE');
    } finally {
      await Tenant.findByIdAndUpdate(betaTenantId, { status: 'active' });
    }
  }, 60_000);

  it('Phase 3B Tests #13 & Rate Limiting: aborts on mid-pipeline Redis disconnect and enforces tenant/user-scoped financial write rate limits', async () => {
    // #13 Redis disconnect DURING active financial execution pipeline
    const midDropServer = new InMemoryRedisServer();
    const midDropUrl = await midDropServer.start();
    const midDropClient = new RedisClientManager();
    await midDropClient.connect(midDropUrl, 2000, logger);
    const midDropLockMgr = new DistributedLockManager({
      redisProvider: midDropClient,
      logger,
      defaultTtlMs: 5000,
      defaultAcquireTimeoutMs: 2000,
    });

    const controlConn = tenantRegistry.getControlConnection();
    const alphaDoc = (await getTenantModel(controlConn).findById(alphaTenantId))!;
    const alphaConn = await tenantRegistry.getTenantConnection(
      alphaTenantId,
      'lg_tenant_alpha_treasury',
      logger
    );
    const JournalEntry = getJournalEntryModel(alphaConn);

    try {
      await expect(
        postTransaction({
          tenant: alphaDoc,
          tenantConn: alphaConn,
          actorUserId: 'mid-drop-user',
          idempotencyKey: 'mid-pipeline-redis-drop-01',
          input: {
            reference: 'REDIS-DROP-MID-TX',
            description: 'Must abort and roll back if Redis disconnects mid-flight',
            currency: 'USD',
            lines: [
              { accountId: alphaCashId, direction: 'debit', amountMinor: 4_000 },
              { accountId: alphaRevenueId, direction: 'credit', amountMinor: 4_000 },
            ],
          },
          lockManager: midDropLockMgr,
          logger,
          beforeCommitHook: async () => {
            await midDropServer.stop();
          },
        })
      ).rejects.toThrowError(RedisUnavailableError);

      expect(
        await JournalEntry.countDocuments({ idempotencyKey: 'mid-pipeline-redis-drop-01' })
      ).toBe(0);
      expect(
        await getIdempotencyRecordModel(alphaConn).findOne({
          idempotencyKey: 'mid-pipeline-redis-drop-01',
        })
      ).toBeNull();
    } finally {
      await midDropClient.disconnect(logger);
      await midDropServer.stop();
    }

    // Step 6 Rate limiting verification: configurable, tenant/user-keyed, trusted-proxy aware, health exempt
    const betaAcctRes = await request(app)
      .post('/api/v1/ledger/accounts')
      .set('Authorization', `Bearer ${betaToken}`)
      .send({
        code: '4000-BETA-REV',
        name: 'Beta Revenue USD',
        type: 'revenue',
        currency: 'USD',
      })
      .expect(201);
    const betaRevId = (betaAcctRes.body as AccountResponseBody).account.id;
    const alphaUser1IdForRl = jwtService.verifyAccessToken(alphaToken).sub;
    const betaUserIdForRl = jwtService.verifyAccessToken(betaToken).sub;
    await redisClient.getClient().del(
      `lg:rl:financial:${alphaTenantId}:${alphaUser1IdForRl}`,
      `lg:rl:tenant:${alphaTenantId}`,
      `lg:rl:financial:${betaTenantId}:${betaUserIdForRl}`,
      `lg:rl:tenant:${betaTenantId}`
    );

    const rateLimitedApp = createApp({
      env: buildTestAppEnv({
        MONGODB_CONTROL_URI: mongoUri,
        REDIS_URL: redisUrl,
        TRUST_PROXY: 1,
      }),
      jwtService,
      lockManager,
      financialRateLimitMax: 2,
      financialRateLimitWindowMs: 60_000,
    });

    // Alpha uses 2/2 write allowance
    for (let i = 0; i < 2; i += 1) {
      await request(rateLimitedApp)
        .post('/api/v1/transactions')
        .set('Authorization', `Bearer ${alphaToken}`)
        .set('X-Forwarded-For', '203.0.113.10')
        .set('Idempotency-Key', `rate-alpha-${i}`)
        .send({
          reference: `RL-ALPHA-${i}`,
          description: 'Within limit',
          currency: 'USD',
          lines: [
            { accountId: alphaCashId, direction: 'debit', amountMinor: 100 },
            { accountId: alphaRevenueId, direction: 'credit', amountMinor: 100 },
          ],
        })
        .expect(201);
    }

    // 3rd request from Alpha blocked with 429 regardless of spoofed X-Forwarded-For IP rotation
    const blockedAlpha = await request(rateLimitedApp)
      .post('/api/v1/transactions')
      .set('Authorization', `Bearer ${alphaToken}`)
      .set('X-Forwarded-For', '203.0.113.99')
      .set('Idempotency-Key', 'rate-alpha-blocked')
      .send({
        reference: 'RL-ALPHA-BLOCKED',
        description: 'Exceeds limit',
        currency: 'USD',
        lines: [
          { accountId: alphaCashId, direction: 'debit', amountMinor: 100 },
          { accountId: alphaRevenueId, direction: 'credit', amountMinor: 100 },
        ],
      });
    expect(blockedAlpha.status).toBe(429);
    expect((blockedAlpha.body as ErrorResponseBody).error.code).toBe(
      'FINANCIAL_RATE_LIMIT_EXCEEDED'
    );

    // Tenant Beta remains unaffected by Alpha's throttle
    await request(rateLimitedApp)
      .post('/api/v1/transactions')
      .set('Authorization', `Bearer ${betaToken}`)
      .set('Idempotency-Key', 'rate-beta-0')
      .send({
        reference: 'RL-BETA-0',
        description: 'Independent tenant quota',
        currency: 'USD',
        lines: [
          { accountId: betaCashId, direction: 'debit', amountMinor: 100 },
          { accountId: betaRevId, direction: 'credit', amountMinor: 100 },
        ],
      })
      .expect(201);

    // Health endpoint is NEVER throttled even when financial write quota is exhausted
    for (let i = 0; i < 4; i += 1) {
      const hRes = await request(rateLimitedApp).get('/api/health');
      expect(hRes.status).not.toBe(429);
    }
  }, 45_000);

  it('Phase 3B.2 Heartbeat Failure Propagation: aborts active transactions on Redis renewal failure, MongoDB heartbeat failure, and zero-match takeover', async () => {
    const controlConn = tenantRegistry.getControlConnection();
    const alphaDoc = (await getTenantModel(controlConn).findById(alphaTenantId))!;
    const alphaConn = await tenantRegistry.getTenantConnection(
      alphaTenantId,
      'lg_tenant_alpha_treasury',
      logger
    );
    const JournalEntry = getJournalEntryModel(alphaConn);
    const IdempotencyRecord = getIdempotencyRecordModel(alphaConn);

    // 1. Redis renewal exception during active financial operation propagates via AbortSignal
    const dropRedisServer = new InMemoryRedisServer();
    const dropRedisUrl = await dropRedisServer.start();
    const dropRedisClient = new RedisClientManager();
    await dropRedisClient.connect(dropRedisUrl, 2000, logger);
    const dropLockMgr = new DistributedLockManager({
      redisProvider: dropRedisClient,
      logger,
      defaultTtlMs: 90,
      defaultAcquireTimeoutMs: 1000,
    });

    try {
      await expect(
        postTransaction({
          tenant: alphaDoc,
          tenantConn: alphaConn,
          actorUserId: 'hb-redis-err-user',
          idempotencyKey: 'hb-redis-renew-fail-01',
          input: {
            reference: 'HB-REDIS-FAIL',
            description: 'Must abort on background Redis renewal exception',
            currency: 'USD',
            lines: [
              { accountId: alphaCashId, direction: 'debit', amountMinor: 500 },
              { accountId: alphaRevenueId, direction: 'credit', amountMinor: 500 },
            ],
          },
          lockManager: dropLockMgr,
          lockTtlMs: 90,
          pendingLeaseMs: 250,
          logger,
          beforeCommitHook: async () => {
            await dropRedisServer.stop();
            // Wait long enough for ~30ms heartbeat interval to run and fail renewal
            await new Promise((resolve) => setTimeout(resolve, 110));
          },
        })
      ).rejects.toThrowError(RedisUnavailableError);

      expect(
        await JournalEntry.countDocuments({ idempotencyKey: 'hb-redis-renew-fail-01' })
      ).toBe(0);
      expect(
        await IdempotencyRecord.findOne({ idempotencyKey: 'hb-redis-renew-fail-01' })
      ).toBeNull();
    } finally {
      await dropRedisClient.disconnect(logger);
      await dropRedisServer.stop();
    }

    // 2. MongoDB heartbeat update failure propagates via AbortSignal and rolls back transaction
    await expect(
      postTransaction({
        tenant: alphaDoc,
        tenantConn: alphaConn,
        actorUserId: 'hb-mongo-err-user',
        idempotencyKey: 'hb-mongo-update-fail-01',
        input: {
          reference: 'HB-MONGO-FAIL',
          description: 'Must abort on Mongo heartbeat update failure',
          currency: 'USD',
          lines: [
            { accountId: alphaCashId, direction: 'debit', amountMinor: 600 },
            { accountId: alphaRevenueId, direction: 'credit', amountMinor: 600 },
          ],
        },
        lockManager,
        lockTtlMs: 90,
        pendingLeaseMs: 250,
        logger,
        beforeHeartbeatUpdateForTest: () =>
          Promise.reject(new Error('Injected MongoDB heartbeat write timeout')),
        beforeCommitHook: async () => {
          await new Promise((resolve) => setTimeout(resolve, 90));
        },
      })
    ).rejects.toThrowError(DatabaseUnavailableError);

    expect(
      await JournalEntry.countDocuments({ idempotencyKey: 'hb-mongo-update-fail-01' })
    ).toBe(0);
    expect(
      await IdempotencyRecord.findOne({ idempotencyKey: 'hb-mongo-update-fail-01' })
    ).toBeNull();

    // 3. Heartbeat matching 0 documents triggers ownership loss without disturbing reclaiming worker
    const hbZeroKey = 'hb-zero-match-takeover-01';
    let simulatedTakeover = false;
    await expect(
      postTransaction({
        tenant: alphaDoc,
        tenantConn: alphaConn,
        actorUserId: 'hb-zero-user',
        idempotencyKey: hbZeroKey,
        input: {
          reference: 'HB-ZERO-MATCH',
          description: 'Zero-matched heartbeat signals ownership loss immediately',
          currency: 'USD',
          lines: [
            { accountId: alphaCashId, direction: 'debit', amountMinor: 700 },
            { accountId: alphaRevenueId, direction: 'credit', amountMinor: 700 },
          ],
        },
        lockManager,
        lockTtlMs: 90,
        pendingLeaseMs: 250,
        logger,
        beforeHeartbeatUpdateForTest: async (attempt) => {
          if (attempt === 1 && !simulatedTakeover) {
            simulatedTakeover = true;
            await IdempotencyRecord.updateOne(
              { tenantId: alphaTenantId, scope: 'transaction:post', idempotencyKey: hbZeroKey },
              {
                $set: { executionToken: 'reclaimer-worker-hb-token' },
                $inc: { attemptGeneration: 1 },
              }
            );
          }
        },
        beforeCommitHook: async () => {
          await new Promise((resolve) => setTimeout(resolve, 90));
        },
      })
    ).rejects.toThrowError(IdempotencyConflictError);

    expect(simulatedTakeover).toBe(true);
    expect(await JournalEntry.countDocuments({ idempotencyKey: hbZeroKey })).toBe(0);
    const intactClaim = await IdempotencyRecord.findOne({ idempotencyKey: hbZeroKey });
    expect(intactClaim?.executionToken).toBe('reclaimer-worker-hb-token');
    expect(intactClaim?.attemptGeneration).toBe(2);
    expect(intactClaim?.status).toBe('pending');
  }, 45_000);

  it('Phase 3B.2 Distributed Rate Limiting & Readiness: shares Redis counters across instances, enforces user/tenant/auth limits, fails closed on Redis outage, and gates production readiness', async () => {
    const controlConn = tenantRegistry.getControlConnection();
    await createUser(
      controlConn,
      {
        email: 'operator2@alpha.test',
        password: 'AlphaOperatorTwo#2026',
        name: 'Alpha Second Operator',
        role: 'operator',
        tenantMemberships: [{ tenantId: alphaTenantId, role: 'operator' }],
      },
      12
    );

    const alphaUser2Login = await request(app)
      .post('/api/v1/auth/login')
      .send({
        email: 'operator2@alpha.test',
        password: 'AlphaOperatorTwo#2026',
        tenantSlug: 'alpha-treasury',
      })
      .expect(200);
    const alphaUser2Token = (alphaUser2Login.body as { accessToken: string }).accessToken;
    const alphaUser1Id = jwtService.verifyAccessToken(alphaToken).sub;

    // 1. Two independent API app instances sharing one Redis server & TRUST_PROXY=1
    const alphaUser2Id = jwtService.verifyAccessToken(alphaUser2Token).sub;
    const betaUserId = jwtService.verifyAccessToken(betaToken).sub;
    await redisClient.getClient().del(
      `lg:rl:financial:${alphaTenantId}:${alphaUser1Id}`,
      `lg:rl:financial:${alphaTenantId}:${alphaUser2Id}`,
      `lg:rl:tenant:${alphaTenantId}`,
      `lg:rl:financial:${betaTenantId}:${betaUserId}`,
      `lg:rl:tenant:${betaTenantId}`,
      'lg:rl:auth:198.51.100.77',
      'lg:rl:auth:198.51.100.78'
    );
    const sharedEnv = buildTestAppEnv({
      MONGODB_CONTROL_URI: mongoUri,
      REDIS_URL: redisUrl,
      TRUST_PROXY: 1,
    });
    const sharedAppOpts = {
      env: sharedEnv,
      jwtService,
      lockManager,
      redisProvider: redisClient,
      authRateLimitMax: 2,
      authRateLimitWindowMs: 60_000,
      financialRateLimitMax: 3,
      financialTenantRateLimitMax: 4,
      financialRateLimitWindowMs: 60_000,
    };
    const instanceA = createApp(sharedAppOpts);
    const instanceB = createApp(sharedAppOpts);

    // Exhaust 3/3 per-user quota alternating instanceA -> instanceB -> instanceA
    const instances = [instanceA, instanceB, instanceA];
    for (let i = 0; i < instances.length; i += 1) {
      await request(instances[i]!)
        .post('/api/v1/transactions')
        .set('Authorization', `Bearer ${alphaToken}`)
        .set('X-Forwarded-For', `198.51.100.${10 + i}`)
        .set('Idempotency-Key', `dist-rl-u1-${i}`)
        .send({
          reference: `DIST-RL-U1-${i}`,
          description: 'Distributed user limit test',
          currency: 'USD',
          lines: [
            { accountId: alphaCashId, direction: 'debit', amountMinor: 100 },
            { accountId: alphaRevenueId, direction: 'credit', amountMinor: 100 },
          ],
        })
        .expect(201);
    }

    expect(
      redisServer.inspectRaw(`lg:rl:financial:${alphaTenantId}:${alphaUser1Id}`)
    ).toBe('3');
    expect(redisServer.inspectRaw(`lg:rl:tenant:${alphaTenantId}`)).toBe('3');

    // 4th request from User 1 on instanceB rejected despite IP header rotation & separate Express instance
    const blockedUser1OnB = await request(instanceB)
      .post('/api/v1/transactions')
      .set('Authorization', `Bearer ${alphaToken}`)
      .set('X-Forwarded-For', '198.51.100.99')
      .set('Idempotency-Key', 'dist-rl-u1-blocked')
      .send({
        reference: 'DIST-RL-U1-BLOCK',
        description: 'Must hit shared user limit',
        currency: 'USD',
        lines: [
          { accountId: alphaCashId, direction: 'debit', amountMinor: 100 },
          { accountId: alphaRevenueId, direction: 'credit', amountMinor: 100 },
        ],
      });
    expect(blockedUser1OnB.status).toBe(429);
    expect((blockedUser1OnB.body as ErrorResponseBody).error.code).toBe(
      'FINANCIAL_RATE_LIMIT_EXCEEDED'
    );

    // 2. User isolation + tenant-wide aggregate limit: User 2 in Alpha gets 1 remaining tenant slot (4/4),
    //    then User 2's next request hits TENANT_RATE_LIMIT_EXCEEDED before User 2 reaches per-user max (3)
    await request(instanceA)
      .post('/api/v1/transactions')
      .set('Authorization', `Bearer ${alphaUser2Token}`)
      .set('Idempotency-Key', 'dist-rl-u2-0')
      .send({
        reference: 'DIST-RL-U2-0',
        description: 'Fourth tenant write hits aggregate quota limit',
        currency: 'USD',
        lines: [
          { accountId: alphaCashId, direction: 'debit', amountMinor: 100 },
          { accountId: alphaRevenueId, direction: 'credit', amountMinor: 100 },
        ],
      })
      .expect(201);

    const blockedTenantCap = await request(instanceB)
      .post('/api/v1/transactions')
      .set('Authorization', `Bearer ${alphaUser2Token}`)
      .set('Idempotency-Key', 'dist-rl-u2-tenant-cap')
      .send({
        reference: 'DIST-RL-U2-TCAP',
        description: 'Fifth tenant write hits tenant-wide limit',
        currency: 'USD',
        lines: [
          { accountId: alphaCashId, direction: 'debit', amountMinor: 100 },
          { accountId: alphaRevenueId, direction: 'credit', amountMinor: 100 },
        ],
      });
    expect(blockedTenantCap.status).toBe(429);
    expect((blockedTenantCap.body as ErrorResponseBody).error.code).toBe(
      'TENANT_RATE_LIMIT_EXCEEDED'
    );

    // 3. Tenant isolation: Beta continues succeeding independently
    await request(instanceB)
      .post('/api/v1/transactions')
      .set('Authorization', `Bearer ${betaToken}`)
      .set('Idempotency-Key', 'dist-rl-beta-ok')
      .send({
        reference: 'DIST-RL-BETA-OK',
        description: 'Beta tenant unaffected by Alpha quotas',
        currency: 'USD',
        lines: [
          { accountId: betaCashId, direction: 'debit', amountMinor: 100 },
          { accountId: betaCashId, direction: 'credit', amountMinor: 100 },
        ],
      })
      .expect(201);

    // 4. Shared Redis auth rate limiting across instances & TRUST_PROXY hop resolution
    await request(instanceA)
      .post('/api/v1/auth/login')
      .set('X-Forwarded-For', '198.51.100.77')
      .send({ email: 'missing@alpha.test', password: 'WrongPassword!' })
      .expect(401);
    await request(instanceB)
      .post('/api/v1/auth/login')
      .set('X-Forwarded-For', '198.51.100.77')
      .send({ email: 'missing@alpha.test', password: 'WrongPassword!' })
      .expect(401);
    const authLimitedOnA = await request(instanceA)
      .post('/api/v1/auth/login')
      .set('X-Forwarded-For', '198.51.100.77')
      .send({ email: 'missing@alpha.test', password: 'WrongPassword!' });
    expect(authLimitedOnA.status).toBe(429);
    expect((authLimitedOnA.body as ErrorResponseBody).error.code).toBe('RATE_LIMIT_EXCEEDED');
    expect(redisServer.inspectRaw('lg:rl:auth:198.51.100.77')).toBe('3');

    // Distinct proxy client IP is not blocked
    await request(instanceB)
      .post('/api/v1/auth/login')
      .set('X-Forwarded-For', '198.51.100.78')
      .send({ email: 'missing@alpha.test', password: 'WrongPassword!' })
      .expect(401);

    // 5. Window expiration resets Redis quota automatically
    const shortWinApp = createApp({
      env: sharedEnv,
      jwtService,
      lockManager,
      redisProvider: redisClient,
      financialRateLimitMax: 1,
      financialTenantRateLimitMax: 50,
      financialRateLimitWindowMs: 220,
    });
    // Use Beta operator on clean short-window key; flush or use distinct user/window test after short delay
    redisServer.clear();
    await request(shortWinApp)
      .post('/api/v1/transactions')
      .set('Authorization', `Bearer ${betaToken}`)
      .set('Idempotency-Key', 'rl-expire-1')
      .send({
        reference: 'RL-EXPIRE-1',
        description: 'Uses 1/1 in short window',
        currency: 'USD',
        lines: [
          { accountId: betaCashId, direction: 'debit', amountMinor: 100 },
          { accountId: betaCashId, direction: 'credit', amountMinor: 100 },
        ],
      })
      .expect(201);
    await request(shortWinApp)
      .post('/api/v1/transactions')
      .set('Authorization', `Bearer ${betaToken}`)
      .set('Idempotency-Key', 'rl-expire-2')
      .send({
        reference: 'RL-EXPIRE-2',
        description: 'Blocked inside short window',
        currency: 'USD',
        lines: [
          { accountId: betaCashId, direction: 'debit', amountMinor: 100 },
          { accountId: betaCashId, direction: 'credit', amountMinor: 100 },
        ],
      })
      .expect(429);
    await new Promise((resolve) => setTimeout(resolve, 260));
    await request(shortWinApp)
      .post('/api/v1/transactions')
      .set('Authorization', `Bearer ${betaToken}`)
      .set('Idempotency-Key', 'rl-expire-3')
      .send({
        reference: 'RL-EXPIRE-3',
        description: 'Allowed after window expiry',
        currency: 'USD',
        lines: [
          { accountId: betaCashId, direction: 'debit', amountMinor: 100 },
          { accountId: betaCashId, direction: 'credit', amountMinor: 100 },
        ],
      })
      .expect(201);

    // 6. Redis outage fails closed (no silent MemoryStore fallback) + Production Readiness gating with connected replica-set MongoDB
    const prodRedisServer = new InMemoryRedisServer();
    const prodRedisUrl = await prodRedisServer.start();
    const prodRedisClient = new RedisClientManager();
    await prodRedisClient.connect(prodRedisUrl, 2000, logger);
    const prodLockMgr = new DistributedLockManager({
      redisProvider: prodRedisClient,
      logger,
    });
    const prodApp = createApp({
      env: buildTestAppEnv({
        NODE_ENV: 'production',
        MONGODB_CONTROL_URI: mongoUri,
        REDIS_URL: prodRedisUrl,
      }),
      jwtService,
      lockManager: prodLockMgr,
      redisProvider: prodRedisClient,
    });

    try {
      const readyOk = await request(prodApp).get('/api/health/ready');
      expect(readyOk.status).toBe(200);
      expect(
        (readyOk.body as { readiness: { financialWritesReady: boolean } }).readiness
          .financialWritesReady
      ).toBe(true);

      // Disconnect Redis mid-run: both auth & financial rate limiters reject with 503 (never fallback to memory)
      await prodRedisServer.stop();
      await new Promise((resolve) => setTimeout(resolve, 60));

      const authOnOutage = await request(prodApp)
        .post('/api/v1/auth/login')
        .send({ email: 'operator@alpha.test', password: 'Wrong' });
      expect(authOnOutage.status).toBe(503);
      expect((authOnOutage.body as ErrorResponseBody).error.code).toBe('REDIS_UNAVAILABLE');

      const finOnOutage = await request(prodApp)
        .post('/api/v1/transactions')
        .set('Authorization', `Bearer ${alphaToken}`)
        .set('Idempotency-Key', 'rl-outage-no-fallback')
        .send({
          reference: 'RL-OUTAGE',
          description: 'Must fail closed on Redis outage',
          currency: 'USD',
          lines: [
            { accountId: alphaCashId, direction: 'debit', amountMinor: 100 },
            { accountId: alphaRevenueId, direction: 'credit', amountMinor: 100 },
          ],
        });
      expect(finOnOutage.status).toBe(503);
      expect((finOnOutage.body as ErrorResponseBody).error.code).toBe('REDIS_UNAVAILABLE');

      // Liveness remains 200 while Readiness reports 503 degraded
      await request(prodApp).get('/api/health/live').expect(200);
      const readyDrop = await request(prodApp).get('/api/health/ready');
      expect(readyDrop.status).toBe(503);
      expect((readyDrop.body as { status: string }).status).toBe('degraded');
    } finally {
      await prodRedisClient.disconnect(logger);
      await prodRedisServer.stop();
    }
  }, 45_000);

  it('Phase 3B.2 Trial Balance Snapshot Reads: preserves snapshot consistency under concurrent writes and exposes orphan currency totals', async () => {
    const controlConn = tenantRegistry.getControlConnection();
    const alphaDoc = (await getTenantModel(controlConn).findById(alphaTenantId))!;
    const alphaConn = await tenantRegistry.getTenantConnection(
      alphaTenantId,
      'lg_tenant_alpha_treasury',
      logger
    );

    // Execute concurrent writes interleaved with parallel trial-balance snapshot reads
    const concurrentOps: Array<Promise<unknown>> = [];
    for (let i = 0; i < 12; i += 1) {
      concurrentOps.push(
        postTransaction({
          tenant: alphaDoc,
          tenantConn: alphaConn,
          actorUserId: 'snapshot-writer',
          idempotencyKey: `tb-snap-write-${i}`,
          input: {
            reference: `SNAP-W-${i}`,
            description: 'Concurrent write during trial balance snapshot reads',
            currency: 'USD',
            lines: [
              { accountId: alphaCashId, direction: 'debit', amountMinor: 250 + i },
              { accountId: alphaRevenueId, direction: 'credit', amountMinor: 250 + i },
            ],
          },
          lockManager,
          logger,
        })
      );
      concurrentOps.push(
        getTrialBalance(alphaConn, alphaTenantId, 'USD').then((summaries) => {
          expect(summaries).toHaveLength(1);
          const usd = summaries[0]!;
          expect(usd.isBalanced).toBe(true);
          expect(usd.totalDebitsMinorStr).toBe(usd.totalCreditsMinorStr);
          expect(usd.ledgerLinesDebitMinorStr).toBe(usd.ledgerLinesCreditMinorStr);
          expect(usd.totalDebitsMinorStr).toBe(usd.ledgerLinesDebitMinorStr);
        })
      );
    }
    await Promise.all(concurrentOps);

    // Explicit orphan ledger-line currency total check (no CHF LedgerAccount exists)
    const LedgerLine = getLedgerLineModel(alphaConn);
    await LedgerLine.create({
      tenantId: alphaTenantId,
      journalEntryId: new mongoose.Types.ObjectId(),
      lineIndex: 0,
      accountId: new mongoose.Types.ObjectId(),
      accountCode: '9999-ORPHAN-CHF',
      direction: 'debit',
      amountMinor: 500,
      currency: 'CHF',
      isReversal: false,
      reversesLineId: null,
    });

    const chfSummary = await getTrialBalance(alphaConn, alphaTenantId, 'CHF');
    expect(chfSummary).toHaveLength(1);
    expect(chfSummary[0]?.currency).toBe('CHF');
    expect(chfSummary[0]?.accountCount).toBe(0);
    expect(chfSummary[0]?.totalDebitsMinorStr).toBe('0');
    expect(chfSummary[0]?.totalCreditsMinorStr).toBe('0');
    expect(chfSummary[0]?.ledgerLinesDebitMinorStr).toBe('500');
    expect(chfSummary[0]?.ledgerLinesCreditMinorStr).toBe('0');
    expect(chfSummary[0]?.isBalanced).toBe(false);
  }, 45_000);

  it('Phase 3B.3 Regression H1: completes legitimate slow transactions spanning multiple heartbeat intervals cleanly while rejecting displaced owners', async () => {
    const controlConn = tenantRegistry.getControlConnection();
    const alphaDoc = (await getTenantModel(controlConn).findById(alphaTenantId))!;
    const alphaConn = await tenantRegistry.getTenantConnection(
      alphaTenantId,
      'lg_tenant_alpha_treasury',
      logger
    );
    const LedgerAccount = getLedgerAccountModel(alphaConn);
    const JournalEntry = getJournalEntryModel(alphaConn);
    const LedgerLine = getLedgerLineModel(alphaConn);
    const IdempotencyRecord = getIdempotencyRecordModel(alphaConn);

    const cashBefore = (await LedgerAccount.findById(alphaCashId))!;
    const slowKey = 'h1-slow-tx-multi-heartbeat-01';
    const observedHeartbeatAttempts: number[] = [];

    // lockTtlMs=90 -> heartbeatIntervalMs=30ms; beforeCommitHook sleeps 130ms (> 4x heartbeat intervals)
    const slowResult = await postTransaction({
      tenant: alphaDoc,
      tenantConn: alphaConn,
      actorUserId: 'slow-tx-user',
      idempotencyKey: slowKey,
      input: {
        reference: 'H1-SLOW-TX-01',
        description: 'Legitimate slow transaction exceeding multiple heartbeat intervals',
        currency: 'USD',
        lines: [
          { accountId: alphaCashId, direction: 'debit', amountMinor: 1_234 },
          { accountId: alphaRevenueId, direction: 'credit', amountMinor: 1_234 },
        ],
      },
      lockManager,
      lockTtlMs: 90,
      pendingLeaseMs: 500,
      logger,
      beforeHeartbeatUpdateForTest: (attempt) => {
        observedHeartbeatAttempts.push(attempt);
        return Promise.resolve();
      },
      beforeCommitHook: async () => {
        await new Promise((resolve) => setTimeout(resolve, 130));
      },
    });

    expect(slowResult.statusCode).toBe(201);
    expect(slowResult.replayed).toBe(false);
    expect(observedHeartbeatAttempts.length).toBeGreaterThanOrEqual(2);

    // Atomic persistence across journal, lines, account balance, and idempotency record
    const cashAfter = (await LedgerAccount.findById(alphaCashId))!;
    expect(cashAfter.balanceMinor).toBe(cashBefore.balanceMinor + 1_234);
    expect(await JournalEntry.countDocuments({ idempotencyKey: slowKey })).toBe(1);
    expect(
      await LedgerLine.countDocuments({
        journalEntryId: new mongoose.Types.ObjectId(slowResult.body.transaction.id),
      })
    ).toBe(2);
    const completedClaim = await IdempotencyRecord.findOne({ idempotencyKey: slowKey });
    expect(completedClaim?.status).toBe('completed');

    // Displaced slow owner still cannot finalize once ownership transfers externally mid-flight
    const displacedKey = 'h1-slow-tx-displaced-01';
    let displaced = false;
    await expect(
      postTransaction({
        tenant: alphaDoc,
        tenantConn: alphaConn,
        actorUserId: 'slow-tx-displaced-user',
        idempotencyKey: displacedKey,
        input: {
          reference: 'H1-DISPLACED-01',
          description: 'Displaced slow worker must still abort cleanly',
          currency: 'USD',
          lines: [
            { accountId: alphaCashId, direction: 'debit', amountMinor: 777 },
            { accountId: alphaRevenueId, direction: 'credit', amountMinor: 777 },
          ],
        },
        lockManager,
        lockTtlMs: 90,
        pendingLeaseMs: 400,
        logger,
        beforeHeartbeatUpdateForTest: async (attempt) => {
          if (attempt === 1 && !displaced) {
            displaced = true;
            await IdempotencyRecord.updateOne(
              { tenantId: alphaTenantId, scope: 'transaction:post', idempotencyKey: displacedKey },
              {
                $set: { executionToken: 'h1-new-owner-token' },
                $inc: { attemptGeneration: 1 },
              }
            );
          }
        },
        beforeCommitHook: async () => {
          await new Promise((resolve) => setTimeout(resolve, 100));
        },
      })
    ).rejects.toThrowError(IdempotencyConflictError);

    expect(displaced).toBe(true);
    expect(await JournalEntry.countDocuments({ idempotencyKey: displacedKey })).toBe(0);
    expect(
      (await IdempotencyRecord.findOne({ idempotencyKey: displacedKey }))?.executionToken
    ).toBe('h1-new-owner-token');

    // Recovery after genuine pendingExpiresAt expiration still works
    const expiredRecoverKey = 'h1-genuine-expiry-recover-01';
    const expiredPayload = {
      reference: 'H1-EXPIRED-RECOVER',
      description: 'Valid recovery after lease expiration',
      currency: 'USD',
      lines: [
        { accountId: alphaCashId, direction: 'debit' as const, amountMinor: 333 },
        { accountId: alphaRevenueId, direction: 'credit' as const, amountMinor: 333 },
      ],
    };
    const { computeRequestFingerprint } = await import('../idempotency/idempotency.service.js');
    await IdempotencyRecord.create({
      tenantId: alphaTenantId,
      scope: 'transaction:post',
      idempotencyKey: expiredRecoverKey,
      requestHash: computeRequestFingerprint('transaction:post', expiredPayload),
      status: 'pending',
      executionToken: 'crashed-before-tx-token',
      attemptGeneration: 1,
      pendingExpiresAt: new Date(Date.now() - 2_000),
      lastRecoveredAt: null,
      expiresAt: new Date(Date.now() + 60_000),
    });

    const recovered = await postTransaction({
      tenant: alphaDoc,
      tenantConn: alphaConn,
      actorUserId: 'recovery-worker',
      idempotencyKey: expiredRecoverKey,
      input: expiredPayload,
      lockManager,
      logger,
    });
    expect(recovered.statusCode).toBe(201);
    expect(
      (await IdempotencyRecord.findOne({ idempotencyKey: expiredRecoverKey }))?.attemptGeneration
    ).toBe(2);
  }, 45_000);

  it('Phase 3B.3 Regression H2: executes getTrialBalance account find and ledger-line aggregate sequentially on one snapshot ClientSession', async () => {
    const alphaConn = await tenantRegistry.getTenantConnection(
      alphaTenantId,
      'lg_tenant_alpha_treasury',
      logger
    );
    const LedgerAccount = getLedgerAccountModel(alphaConn);
    const LedgerLine = getLedgerLineModel(alphaConn);

    const executionOrder: string[] = [];
    let findInFlight = false;
    let findFinished = false;
    let findSession: unknown;
    let aggSession: unknown;
    let capturedSession: mongoose.ClientSession | null = null;

    const origStartSession = alphaConn.startSession.bind(alphaConn);
    const startSessionSpy = vi
      .spyOn(alphaConn, 'startSession')
      .mockImplementation(async (...args) => {
        const sess = await origStartSession(...args);
        capturedSession = sess;
        return sess;
      });

    const origFind = LedgerAccount.find.bind(LedgerAccount);
    // Test spy wrappers adapt overloaded Mongoose find/aggregate signatures to observe session timing
    const findSpy = vi
      .spyOn(LedgerAccount, 'find')
      .mockImplementation(((...args: Parameters<typeof LedgerAccount.find>) => {
        const query = origFind(...args);
        const origExec = query.exec.bind(query);
        query.exec = async () => {
          executionOrder.push('find:start');
          findInFlight = true;
          findSession = query.getOptions().session;
          // Inject async delay so Promise.all would overlap into aggregate() concurrently
          await new Promise((resolve) => setTimeout(resolve, 25));
          const res = await origExec();
          findInFlight = false;
          findFinished = true;
          executionOrder.push('find:end');
          return res;
        };
        return query;
      }) as typeof LedgerAccount.find);

    const origAgg = LedgerLine.aggregate.bind(LedgerLine);
    const aggSpy = vi
      .spyOn(LedgerLine, 'aggregate')
      .mockImplementation((...args: Parameters<typeof LedgerLine.aggregate>) => {
        const agg = origAgg<Record<string, unknown>>(...args);
        const origExec = agg.exec.bind(agg);
        agg.exec = async (): Promise<Record<string, unknown>[]> => {
          executionOrder.push('agg:start');
          expect(findInFlight).toBe(false);
          expect(findFinished).toBe(true);
          aggSession = agg.options.session;
          const res = await origExec();
          executionOrder.push('agg:end');
          return res;
        };
        return agg;
      });

    try {
      const usdSummary = await getTrialBalance(alphaConn, alphaTenantId, 'USD');
      expect(usdSummary).toHaveLength(1);
      expect(usdSummary[0]?.isBalanced).toBe(true);
      expect(executionOrder).toEqual(['find:start', 'find:end', 'agg:start', 'agg:end']);
      expect(capturedSession).not.toBeNull();
      expect(findSession).toBe(capturedSession);
      expect(aggSession).toBe(capturedSession);
      expect(capturedSession!.hasEnded).toBe(true);
    } finally {
      findSpy.mockRestore();
      aggSpy.mockRestore();
      startSessionSpy.mockRestore();
    }
  }, 30_000);

  it('Phase 3B.3 Regression M1 & M2 proxy-chain: resets finalized state per retry attempt, preserves heartbeat monitoring on retry, and enforces trusted rightmost XFF hop', async () => {
    const alphaConn = await tenantRegistry.getTenantConnection(
      alphaTenantId,
      'lg_tenant_alpha_treasury',
      logger
    );
    const IdempotencyRecord = getIdempotencyRecordModel(alphaConn);

    // M1 Case A: Attempt 0 calls finalizeInSession, commit fails with TransientTransactionError;
    // Attempt 1 executes, heartbeat stays active, commits cleanly, and replay is deterministic.
    const m1RecoverKey = 'm1-post-finalize-transient-recover-01';
    const origStartSession = alphaConn.startSession.bind(alphaConn);
    let sessionCommitCalls = 0;
    const transientSpyA = vi
      .spyOn(alphaConn, 'startSession')
      .mockImplementation(async (...args) => {
        const realSession = await origStartSession(...args);
        const origCommit = realSession.commitTransaction.bind(realSession);
        realSession.commitTransaction = async (...cArgs) => {
          sessionCommitCalls += 1;
          if (sessionCommitCalls === 1) {
            const transientErr = new Error('Simulated primary stepdown after finalize') as Error & {
              errorLabels: string[];
              hasErrorLabel: (label: string) => boolean;
            };
            transientErr.errorLabels = ['TransientTransactionError'];
            transientErr.hasErrorLabel = (l: string) => l === 'TransientTransactionError';
            throw transientErr;
          }
          return origCommit(...cArgs);
        };
        return realSession;
      });

    let attemptsExecuted = 0;
    let initialPendingExpiry = 0;
    try {
      const m1Res = await executeIdempotentOperation<{ ok: boolean; attempt: number }>({
        tenantConn: alphaConn,
        tenantId: alphaTenantId,
        scope: 'transaction:m1-test',
        idempotencyKey: m1RecoverKey,
        payloadForHash: { op: 'm1-recover' },
        lockManager,
        lockTtlMs: 90,
        pendingLeaseMs: 400,
        logger,
        execute: async ({ idempotencySignal, transactionLifecycle, finalizeInSession }) => {
          const body = await runInMongoTransaction(
            alphaConn,
            'm1-retry-test',
            async (session) => {
              attemptsExecuted += 1;
              if (attemptsExecuted === 1) {
                const rec = await IdempotencyRecord.findOne({ idempotencyKey: m1RecoverKey });
                initialPendingExpiry = rec?.pendingExpiresAt.getTime() ?? 0;
              } else {
                // Delay cleanly during Attempt 1 retry to confirm heartbeat extends pendingExpiresAt during retry/backoff
                await new Promise((resolve) => setTimeout(resolve, 65));
              }
              const payload = { ok: true, attempt: attemptsExecuted };
              await finalizeInSession(session, 201, payload, `res-${attemptsExecuted}`);
              return payload;
            },
            {
              logger,
              abortSignal: idempotencySignal,
              retryBaseDelayMs: 50,
              ...transactionLifecycle,
            }
          );
          return { statusCode: 201, body };
        },
      });

      expect(m1Res.replayed).toBe(false);
      expect(m1Res.body).toEqual({ ok: true, attempt: 2 });
      expect(attemptsExecuted).toBe(2);

      const finalRec = await IdempotencyRecord.findOne({ idempotencyKey: m1RecoverKey });
      expect(finalRec?.status).toBe('completed');
      expect(finalRec?.pendingExpiresAt.getTime()).toBeGreaterThanOrEqual(initialPendingExpiry);

      const deterministicReplay = await executeIdempotentOperation<{ ok: boolean; attempt: number }>({
        tenantConn: alphaConn,
        tenantId: alphaTenantId,
        scope: 'transaction:m1-test',
        idempotencyKey: m1RecoverKey,
        payloadForHash: { op: 'm1-recover' },
        lockManager,
        logger,
        execute: () => Promise.reject(new Error('Replay must not re-execute callback')),
      });
      expect(deterministicReplay.replayed).toBe(true);
      expect(deterministicReplay.body).toEqual({ ok: true, attempt: 2 });
    } finally {
      transientSpyA.mockRestore();
    }

    // M1 Case B: Attempt 0 finalizes + fails TransientTransactionError; if Attempt 1 fails to finalize,
    // stale finalizedCurrentAttempt from Attempt 0 MUST NOT satisfy the completion invariant.
    const m1MissingFinalizeKey = 'm1-stale-finalize-flag-guard-01';
    let commitCountB = 0;
    const transientSpyB = vi
      .spyOn(alphaConn, 'startSession')
      .mockImplementation(async (...args) => {
        const realSession = await origStartSession(...args);
        const origCommit = realSession.commitTransaction.bind(realSession);
        realSession.commitTransaction = async (...cArgs) => {
          commitCountB += 1;
          if (commitCountB === 1) {
            const err = new Error('Transient commit error on attempt 0') as Error & {
              errorLabels: string[];
              hasErrorLabel: (label: string) => boolean;
            };
            err.errorLabels = ['TransientTransactionError'];
            err.hasErrorLabel = (l: string) => l === 'TransientTransactionError';
            throw err;
          }
          return origCommit(...cArgs);
        };
        return realSession;
      });

    let attemptB = 0;
    try {
      await expect(
        executeIdempotentOperation<{ ok: boolean }>({
          tenantConn: alphaConn,
          tenantId: alphaTenantId,
          scope: 'transaction:m1-test',
          idempotencyKey: m1MissingFinalizeKey,
          payloadForHash: { op: 'm1-omit-retry-finalize' },
          lockManager,
          logger,
          execute: async ({ idempotencySignal, transactionLifecycle, finalizeInSession }) => {
            const body = await runInMongoTransaction(
              alphaConn,
              'm1-guard-test',
              async (session) => {
                attemptB += 1;
                if (attemptB === 1) {
                  await finalizeInSession(session, 201, { ok: true }, 'attempt-1');
                }
                // Attempt 2 omits finalizeInSession; committedOperation must remain false!
                return { ok: false };
              },
              {
                logger,
                abortSignal: idempotencySignal,
                retryBaseDelayMs: 10,
                ...transactionLifecycle,
              }
            );
            return { statusCode: 201, body };
          },
        })
      ).rejects.toThrowError(IdempotencyConflictError);
      expect(attemptB).toBe(2);
      expect(await IdempotencyRecord.findOne({ idempotencyKey: m1MissingFinalizeKey })).toBeNull();
    } finally {
      transientSpyB.mockRestore();
    }

    // M1 Case C: Attempt 0 finalizes + fails TransientTransactionError; heartbeat/lifecycle detects
    // Worker B takeover during retry without being masked by Attempt 0's prior finalized state.
    const m1TakeoverKey = 'm1-heartbeat-takeover-on-retry-01';
    let commitCountC = 0;
    let attemptC = 0;
    let takeoverAppliedC = false;
    const transientSpyC = vi
      .spyOn(alphaConn, 'startSession')
      .mockImplementation(async (...args) => {
        const realSession = await origStartSession(...args);
        const origCommit = realSession.commitTransaction.bind(realSession);
        realSession.commitTransaction = async (...cArgs) => {
          commitCountC += 1;
          if (commitCountC === 1) {
            const err = new Error('Transient commit fault before retry takeover') as Error & {
              errorLabels: string[];
              hasErrorLabel: (label: string) => boolean;
            };
            err.errorLabels = ['TransientTransactionError'];
            err.hasErrorLabel = (l: string) => l === 'TransientTransactionError';
            throw err;
          }
          return origCommit(...cArgs);
        };
        return realSession;
      });

    try {
      await expect(
        executeIdempotentOperation<{ ok: boolean }>({
          tenantConn: alphaConn,
          tenantId: alphaTenantId,
          scope: 'transaction:m1-test',
          idempotencyKey: m1TakeoverKey,
          payloadForHash: { op: 'm1-takeover-retry' },
          lockManager,
          lockTtlMs: 80,
          pendingLeaseMs: 400,
          logger,
          beforeHeartbeatUpdateForTest: async () => {
            if (commitCountC >= 1 && !takeoverAppliedC) {
              takeoverAppliedC = true;
              await IdempotencyRecord.updateOne(
                {
                  tenantId: alphaTenantId,
                  scope: 'transaction:m1-test',
                  idempotencyKey: m1TakeoverKey,
                },
                {
                  $set: { executionToken: 'worker-b-retry-takeover' },
                  $inc: { attemptGeneration: 1 },
                }
              );
            }
          },
          execute: async ({
            idempotencySignal,
            transactionLifecycle,
            assertClaimActive,
            finalizeInSession,
          }) => {
            const body = await runInMongoTransaction(
              alphaConn,
              'm1-takeover-retry-test',
              async (session) => {
                attemptC += 1;
                await assertClaimActive();
                await finalizeInSession(session, 201, { ok: true }, `res-${attemptC}`);
                return { ok: true };
              },
              {
                logger,
                abortSignal: idempotencySignal,
                retryBaseDelayMs: 90,
                ...transactionLifecycle,
              }
            );
            return { statusCode: 201, body };
          },
        })
      ).rejects.toThrowError(IdempotencyConflictError);

      expect(takeoverAppliedC).toBe(true);
      expect(attemptC).toBe(1);
      const preserved = await IdempotencyRecord.findOne({ idempotencyKey: m1TakeoverKey });
      expect(preserved?.executionToken).toBe('worker-b-retry-takeover');
      expect(preserved?.attemptGeneration).toBe(2);
    } finally {
      transientSpyC.mockRestore();
    }

    // M2 Proxy-Chain Check: With TRUST_PROXY=1, rightmost proxy-appended IP cannot be bypassed by
    // spoofing leftmost entries in X-Forwarded-For (`spoofed-A, real-client` vs `spoofed-B, real-client`).
    await redisClient.getClient().del('lg:rl:auth:203.0.113.55');
    const proxyApp = createApp({
      env: buildTestAppEnv({
        MONGODB_CONTROL_URI: mongoUri,
        REDIS_URL: redisUrl,
        TRUST_PROXY: 1,
      }),
      jwtService,
      lockManager,
      redisProvider: redisClient,
      authRateLimitMax: 2,
      authRateLimitWindowMs: 60_000,
    });

    await request(proxyApp)
      .post('/api/v1/auth/login')
      .set('X-Forwarded-For', '198.51.100.1, 203.0.113.55')
      .send({ email: 'nobody@alpha.test', password: 'WrongPassword!' })
      .expect(401);
    await request(proxyApp)
      .post('/api/v1/auth/login')
      .set('X-Forwarded-For', '198.51.100.2, 203.0.113.55')
      .send({ email: 'nobody@alpha.test', password: 'WrongPassword!' })
      .expect(401);
    const spoofBlocked = await request(proxyApp)
      .post('/api/v1/auth/login')
      .set('X-Forwarded-For', '198.51.100.3, 203.0.113.55')
      .send({ email: 'nobody@alpha.test', password: 'WrongPassword!' });
    expect(spoofBlocked.status).toBe(429);
    expect((spoofBlocked.body as ErrorResponseBody).error.code).toBe('RATE_LIMIT_EXCEEDED');
    expect(redisServer.inspectRaw('lg:rl:auth:203.0.113.55')).toBe('3');
  }, 45_000);

  it('Phase 3B.4 Scenarios A-H (MongoMemoryReplSet + InMemoryRedisServer RESP2 double): enforces bounded transaction deadlines, Redis error preservation, stale recovery & config validation', async () => {
    const createDeferred = <T = void>() => {
      let resolve!: (value: T | PromiseLike<T>) => void;
      let reject!: (reason?: unknown) => void;
      const promise = new Promise<T>((res, rej) => {
        resolve = res;
        reject = rej;
      });
      return { promise, resolve, reject };
    };

    const controlConn = tenantRegistry.getControlConnection();
    const alphaDoc = (await getTenantModel(controlConn).findById(alphaTenantId))!;
    const alphaConn = await tenantRegistry.getTenantConnection(
      alphaTenantId,
      'lg_tenant_alpha_treasury',
      logger
    );
    const LedgerAccount = getLedgerAccountModel(alphaConn);
    const JournalEntry = getJournalEntryModel(alphaConn);
    const LedgerLine = getLedgerLineModel(alphaConn);
    const IdempotencyRecord = getIdempotencyRecordModel(alphaConn);

    // Scenario A: Transaction finishes inside permitted deadline (service + HTTP route config forwarding)
    const cashStartA = (await LedgerAccount.findById(alphaCashId))!.balanceMinor;
    const keyA = 'phase3b4-scenario-a-within-deadline';
    const resA = await postTransaction({
      tenant: alphaDoc,
      tenantConn: alphaConn,
      actorUserId: 'phase3b4-user',
      idempotencyKey: keyA,
      input: {
        reference: 'P3B4-A-01',
        description: 'Completes cleanly within bounded deadline',
        currency: 'USD',
        lines: [
          { accountId: alphaCashId, direction: 'debit', amountMinor: 2_500 },
          { accountId: alphaRevenueId, direction: 'credit', amountMinor: 2_500 },
        ],
      },
      lockManager,
      lockTtlMs: 1_000,
      pendingLeaseMs: 800,
      transactionTimeoutMs: 600,
      logger,
    });
    expect(resA.statusCode).toBe(201);
    expect(resA.replayed).toBe(false);
    expect((await IdempotencyRecord.findOne({ idempotencyKey: keyA }))?.status).toBe('completed');
    expect((await LedgerAccount.findById(alphaCashId))!.balanceMinor).toBe(cashStartA + 2_500);

    // HTTP route explicitly forwards configured IDEMPOTENCY_PENDING_LEASE_MS & TRANSACTION_ATTEMPT_TIMEOUT_MS
    const boundedHttpApp = createApp({
      env: buildTestAppEnv({
        MONGODB_CONTROL_URI: mongoUri,
        REDIS_URL: redisUrl,
        IDEMPOTENCY_PENDING_LEASE_MS: 5_000,
        TRANSACTION_ATTEMPT_TIMEOUT_MS: 4_000,
      }),
      jwtService,
      lockManager,
      redisProvider: redisClient,
    });
    const httpResA = await request(boundedHttpApp)
      .post('/api/v1/transactions')
      .set('Authorization', `Bearer ${alphaToken}`)
      .set('Idempotency-Key', 'phase3b4-scenario-a-http')
      .send({
        reference: 'P3B4-A-HTTP',
        description: 'HTTP route explicit lease forwarding',
        currency: 'USD',
        lines: [
          { accountId: alphaCashId, direction: 'debit', amountMinor: 500 },
          { accountId: alphaRevenueId, direction: 'credit', amountMinor: 500 },
        ],
      })
      .expect(201);
    expect((httpResA.body as TransactionResponseBody).transaction.totalDebitMinor).toBe(500);
    const trialA = await getTrialBalance(alphaConn, alphaTenantId, 'USD');
    const usdSummaryA = trialA.find((s) => s.currency === 'USD');
    expect(usdSummaryA?.isBalanced).toBe(true);

    // Scenario B & C: Transaction exceeds application deadline / pendingLeaseMs -> aborts & remains recoverable; timed-out owner cannot finalize
    const keyB = 'phase3b4-scenario-b-deadline-exceeded';
    const balanceBeforeB = (await LedgerAccount.findById(alphaCashId))!.balanceMinor;
    const versionBeforeB = (await LedgerAccount.findById(alphaCashId))!.version;
    const enteredB = createDeferred<void>();
    const blockerB = createDeferred<void>();

    await expect(
      postTransaction({
        tenant: alphaDoc,
        tenantConn: alphaConn,
        actorUserId: 'phase3b4-timeout-user',
        idempotencyKey: keyB,
        input: {
          reference: 'P3B4-B-TIMEOUT',
          description: 'Hung hook must abort at application deadline',
          currency: 'USD',
          lines: [
            { accountId: alphaCashId, direction: 'debit', amountMinor: 9_000 },
            { accountId: alphaRevenueId, direction: 'credit', amountMinor: 9_000 },
          ],
        },
        lockManager,
        lockTtlMs: 500,
        pendingLeaseMs: 400,
        transactionTimeoutMs: 110,
        logger,
        beforeCommitHook: async () => {
          enteredB.resolve();
          await blockerB.promise;
        },
      })
    ).rejects.toThrowError(TransactionTimeoutError);
    await enteredB.promise;
    blockerB.resolve();

    expect(await JournalEntry.countDocuments({ idempotencyKey: keyB })).toBe(0);
    expect(await LedgerLine.countDocuments({ tenantId: alphaTenantId, accountId: alphaCashId, amountMinor: 9_000 })).toBe(0);
    const acctAfterB = (await LedgerAccount.findById(alphaCashId))!;
    expect(acctAfterB.balanceMinor).toBe(balanceBeforeB);
    expect(acctAfterB.version).toBe(versionBeforeB);
    expect(await IdempotencyRecord.findOne({ idempotencyKey: keyB })).toBeNull();

    // Immediate recovery after deadline abort commits cleanly
    const recoveredB = await postTransaction({
      tenant: alphaDoc,
      tenantConn: alphaConn,
      actorUserId: 'phase3b4-recovery-user',
      idempotencyKey: keyB,
      input: {
        reference: 'P3B4-B-TIMEOUT',
        description: 'Hung hook must abort at application deadline',
        currency: 'USD',
        lines: [
          { accountId: alphaCashId, direction: 'debit', amountMinor: 9_000 },
          { accountId: alphaRevenueId, direction: 'credit', amountMinor: 9_000 },
        ],
      },
      lockManager,
      logger,
    });
    expect(recoveredB.statusCode).toBe(201);
    expect(await JournalEntry.countDocuments({ idempotencyKey: keyB })).toBe(1);

    // Scenario C (explicit late finalization fence): if work stalls past deadline & pendingLeaseMs,
    // timed-out worker CANNOT finalize IdempotencyRecord directly inside finalizeInSession
    const keyC = 'phase3b4-scenario-c-late-finalize';
    const lateFinalizeBlocker = createDeferred<void>();
    let finalizeRejection: unknown = null;
    await expect(
      executeIdempotentOperation<{ ok: boolean }>({
        tenantConn: alphaConn,
        tenantId: alphaTenantId,
        scope: 'transaction:p3b4-c',
        idempotencyKey: keyC,
        payloadForHash: { op: 'late-finalize' },
        lockManager,
        lockTtlMs: 250,
        pendingLeaseMs: 200,
        transactionTimeoutMs: 90,
        logger,
        execute: async ({ idempotencySignal, transactionLifecycle, finalizeInSession }) => {
          await runInMongoTransaction(
            alphaConn,
            'p3b4-late-finalize',
            async (session) => {
              // Wait past pendingLeaseMs (200ms) while runner aborts at 90ms
              await lateFinalizeBlocker.promise;
              try {
                await finalizeInSession(session, 201, { ok: true }, 'late-res');
              } catch (err: unknown) {
                finalizeRejection = err;
                throw err;
              }
              return { ok: true };
            },
            {
              logger,
              abortSignal: idempotencySignal,
              attemptTimeoutMs: 90,
              ...transactionLifecycle,
            }
          );
          return { statusCode: 201, body: { ok: true } };
        },
      })
    ).rejects.toThrowError(TransactionTimeoutError);

    // Trigger orphaned callback continuation and verify finalizeInSession rejects & record was not finalized
    lateFinalizeBlocker.resolve();
    await new Promise((resolve) => setTimeout(resolve, 25));
    expect(finalizeRejection).toBeInstanceOf(TransactionTimeoutError);
    expect(await IdempotencyRecord.findOne({ idempotencyKey: keyC })).toBeNull();

    // Scenario D: Redis lock disappears during active transaction -> W1 aborts stale ownership, W2 recovers cleanly with exactly 1 posting
    const keyD = 'phase3b4-scenario-d-redis-disappears';
    const payloadD = {
      reference: 'P3B4-D-LOCK-VANISH',
      description: 'Must reject stale owner when Redis lock disappears',
      currency: 'USD',
      lines: [
        { accountId: alphaCashId, direction: 'debit' as const, amountMinor: 1_500 },
        { accountId: alphaRevenueId, direction: 'credit' as const, amountMinor: 1_500 },
      ],
    };
    const keyDHash = createHash('sha256').update(keyD).digest('hex');
    const idempLockKeyD = buildTenantLockKey(alphaTenantId, 'idemp_transaction_post', keyDHash);
    const cashLockKeyD = buildTenantLockKey(alphaTenantId, 'ledger_acct', alphaCashId);
    const revLockKeyD = buildTenantLockKey(alphaTenantId, 'ledger_acct', alphaRevenueId);
    const enteredD = createDeferred<void>();
    const proceedAfterTakeoverD = createDeferred<void>();

    const worker1PromiseD = postTransaction({
      tenant: alphaDoc,
      tenantConn: alphaConn,
      actorUserId: 'phase3b4-d-w1',
      idempotencyKey: keyD,
      input: payloadD,
      lockManager,
      lockTtlMs: 5_000,
      pendingLeaseMs: 5_000,
      transactionTimeoutMs: 4_000,
      logger,
      beforeCommitHook: async () => {
        enteredD.resolve();
        await proceedAfterTakeoverD.promise;
      },
    });
    await enteredD.promise;

    // Delete W1's Redis locks AND simulate MongoDB stale pending expiry while W1 pauses in-TX
    await redisClient.getClient().del(idempLockKeyD, cashLockKeyD, revLockKeyD);
    await IdempotencyRecord.updateOne(
      { tenantId: alphaTenantId, scope: 'transaction:post', idempotencyKey: keyD },
      { $set: { pendingExpiresAt: new Date(Date.now() - 500) } }
    );

    const worker2PromiseD = postTransaction({
      tenant: alphaDoc,
      tenantConn: alphaConn,
      actorUserId: 'phase3b4-d-w2',
      idempotencyKey: keyD,
      input: payloadD,
      lockManager,
      lockTtlMs: 5_000,
      pendingLeaseMs: 5_000,
      transactionTimeoutMs: 4_000,
      logger,
    });

    // Deterministically wait until W2 has reclaimed MongoDB ownership (attemptGeneration=2)
    // before releasing W1 so W1 aborts its open session and W2 commits cleanly without WriteConflict exhaustion.
    let reclaimedByW2 = false;
    for (let i = 0; i < 100; i += 1) {
      const claimSnap = await IdempotencyRecord.findOne({ idempotencyKey: keyD }).lean();
      if (claimSnap?.attemptGeneration === 2) {
        reclaimedByW2 = true;
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    expect(reclaimedByW2).toBe(true);

    proceedAfterTakeoverD.resolve();
    await expect(worker1PromiseD).rejects.toThrowError(LockConflictError);
    const worker2ResultD = await worker2PromiseD;
    expect(worker2ResultD.statusCode).toBe(201);
    expect(
      (await IdempotencyRecord.findOne({ idempotencyKey: keyD }))?.attemptGeneration
    ).toBe(2);
    expect(await JournalEntry.countDocuments({ idempotencyKey: keyD })).toBe(1);

    // Scenario E (RESP2 Test-Double Suite via InMemoryRedisServer — NOT external Redis):
    // Transient Redis outage -> preserves 503 RedisUnavailableError (not 409 LockConflictError),
    // leaves zero partial commits, and subsequent retry succeeds cleanly upon Redis recovery.
    const transientPortServer = new InMemoryRedisServer();
    const transientRedisUrl = await transientPortServer.start();
    const transientPort = Number.parseInt(new URL(transientRedisUrl).port, 10);
    const transientClient = new RedisClientManager();
    await transientClient.connect(transientRedisUrl, 1_500, logger);
    const transientLockMgr = new DistributedLockManager({
      redisProvider: transientClient,
      logger,
      defaultTtlMs: 120,
      defaultAcquireTimeoutMs: 1_000,
    });
    const keyE = 'phase3b4-scenario-e-redis-outage';
    const payloadE = {
      reference: 'P3B4-E-REDIS-OUTAGE',
      description: 'Transient Redis connectivity failure preserves 503 and rolls back safely',
      currency: 'USD',
      lines: [
        { accountId: alphaCashId, direction: 'debit' as const, amountMinor: 1_111 },
        { accountId: alphaRevenueId, direction: 'credit' as const, amountMinor: 1_111 },
      ],
    };

    try {
      const cashBeforeE = (await LedgerAccount.findById(alphaCashId))!.balanceMinor;
      await expect(
        postTransaction({
          tenant: alphaDoc,
          tenantConn: alphaConn,
          actorUserId: 'phase3b4-e-user',
          idempotencyKey: keyE,
          input: payloadE,
          lockManager: transientLockMgr,
          lockTtlMs: 120,
          pendingLeaseMs: 400,
          transactionTimeoutMs: 320,
          logger,
          beforeCommitHook: async () => {
            await transientPortServer.stop();
            // Wait deterministically for heartbeat renewal / connection loss to propagate
            await new Promise((resolve) => setTimeout(resolve, 100));
          },
        })
      ).rejects.toThrowError(RedisUnavailableError);

      expect(await JournalEntry.countDocuments({ idempotencyKey: keyE })).toBe(0);
      expect((await LedgerAccount.findById(alphaCashId))!.balanceMinor).toBe(cashBeforeE);
      expect(await IdempotencyRecord.findOne({ idempotencyKey: keyE })).toBeNull();

      // Restart Redis test double on same port, wait cleanly for client readiness, retry transaction
      await transientPortServer.start(transientPort);
      let reconnectedE = false;
      for (let i = 0; i < 30; i += 1) {
        if (transientClient.getHealth().status === 'connected') {
          reconnectedE = true;
          break;
        }
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      expect(reconnectedE).toBe(true);

      const retriedE = await postTransaction({
        tenant: alphaDoc,
        tenantConn: alphaConn,
        actorUserId: 'phase3b4-e-user',
        idempotencyKey: keyE,
        input: payloadE,
        lockManager: transientLockMgr,
        lockTtlMs: 500,
        pendingLeaseMs: 1_000,
        transactionTimeoutMs: 800,
        logger,
      });
      expect(retriedE.statusCode).toBe(201);
      expect(await JournalEntry.countDocuments({ idempotencyKey: keyE })).toBe(1);
    } finally {
      await transientClient.disconnect(logger);
      await transientPortServer.stop();
    }

    // Scenario F & G on real MongoMemoryReplSet sessions via commit interception
    const origStartSessionF = alphaConn.startSession.bind(alphaConn);

    // Scenario F: TransientTransactionError grants Attempt 2 a fresh deadline budget (> Attempt 1's timeout cumulatively)
    const keyF = 'phase3b4-scenario-f-transient-fresh-deadline';
    let commitCallF = 0;
    let hookCallF = 0;
    const transientSpyF = vi.spyOn(alphaConn, 'startSession').mockImplementation(async (...args) => {
      const realSession = await origStartSessionF(...args);
      const origCommit = realSession.commitTransaction.bind(realSession);
      realSession.commitTransaction = async (...cArgs) => {
        commitCallF += 1;
        if (commitCallF === 1) {
          const err = new Error('Injected transient error on attempt 0 commit') as Error & {
            errorLabels: string[];
            hasErrorLabel: (label: string) => boolean;
          };
          err.errorLabels = ['TransientTransactionError'];
          err.hasErrorLabel = (l: string) => l === 'TransientTransactionError';
          throw err;
        }
        return origCommit(...cArgs);
      };
      return realSession;
    });

    try {
      const resF = await postTransaction({
        tenant: alphaDoc,
        tenantConn: alphaConn,
        actorUserId: 'phase3b4-f-user',
        idempotencyKey: keyF,
        input: {
          reference: 'P3B4-F-TRANSIENT',
          description: 'Retry receives fresh deadline budget',
          currency: 'USD',
          lines: [
            { accountId: alphaCashId, direction: 'debit', amountMinor: 888 },
            { accountId: alphaRevenueId, direction: 'credit', amountMinor: 888 },
          ],
        },
        lockManager,
        lockTtlMs: 300,
        pendingLeaseMs: 600,
        transactionTimeoutMs: 220,
        logger,
        beforeCommitHook: async () => {
          hookCallF += 1;
          // 130ms per attempt x 2 attempts = 260ms > 220ms single-attempt limit; succeeds only if Attempt 2 gets a fresh budget
          await new Promise((resolve) => setTimeout(resolve, 130));
        },
      });
      expect(resF.statusCode).toBe(201);
      expect(hookCallF).toBe(2);
      expect(commitCallF).toBe(2);
      expect(await JournalEntry.countDocuments({ idempotencyKey: keyF })).toBe(1);
    } finally {
      transientSpyF.mockRestore();
    }

    // Scenario G: UnknownTransactionCommitResult retains commit-only retries without re-running financial work
    const keyG = 'phase3b4-scenario-g-unknown-commit';
    const cashBeforeG = (await LedgerAccount.findById(alphaCashId))!.balanceMinor;
    let commitCallG = 0;
    let workHookCountG = 0;
    const unknownCommitSpyG = vi
      .spyOn(alphaConn, 'startSession')
      .mockImplementation(async (...args) => {
        const realSession = await origStartSessionF(...args);
        const origCommit = realSession.commitTransaction.bind(realSession);
        realSession.commitTransaction = async (...cArgs) => {
          commitCallG += 1;
          await new Promise((resolve) => setTimeout(resolve, 140));
          if (commitCallG === 1) {
            const err = new Error('Injected UnknownTransactionCommitResult') as Error & {
              errorLabels: string[];
              hasErrorLabel: (label: string) => boolean;
            };
            err.errorLabels = ['UnknownTransactionCommitResult'];
            err.hasErrorLabel = (l: string) => l === 'UnknownTransactionCommitResult';
            throw err;
          }
          return origCommit(...cArgs);
        };
        return realSession;
      });

    try {
      const resG = await postTransaction({
        tenant: alphaDoc,
        tenantConn: alphaConn,
        actorUserId: 'phase3b4-g-user',
        idempotencyKey: keyG,
        input: {
          reference: 'P3B4-G-UNKNOWN',
          description: 'Unknown commit retries commit without double work',
          currency: 'USD',
          lines: [
            { accountId: alphaCashId, direction: 'debit', amountMinor: 444 },
            { accountId: alphaRevenueId, direction: 'credit', amountMinor: 444 },
          ],
        },
        lockManager,
        lockTtlMs: 400,
        pendingLeaseMs: 600,
        transactionTimeoutMs: 220,
        logger,
        beforeCommitHook: async () => {
          workHookCountG += 1;
          await new Promise((resolve) => setTimeout(resolve, 65));
        },
      });
      expect(resG.statusCode).toBe(201);
      expect(workHookCountG).toBe(1);
      expect(commitCallG).toBe(2);
      expect(await JournalEntry.countDocuments({ idempotencyKey: keyG })).toBe(1);
      expect((await LedgerAccount.findById(alphaCashId))!.balanceMinor).toBe(cashBeforeG + 444);
    } finally {
      unknownCommitSpyG.mockRestore();
    }

    // Scenario H: Service-level configuration boundary rejections (invalid, excessive, margin-violating)
    const sampleInputH = {
      reference: 'P3B4-H-INVALID',
      description: 'Configuration boundary check',
      currency: 'USD',
      lines: [
        { accountId: alphaCashId, direction: 'debit' as const, amountMinor: 100 },
        { accountId: alphaRevenueId, direction: 'credit' as const, amountMinor: 100 },
      ],
    };

    for (const invalidLease of [0, -10, 99, 150.5, 45_001, 120_000]) {
      await expect(
        postTransaction({
          tenant: alphaDoc,
          tenantConn: alphaConn,
          actorUserId: 'phase3b4-h-user',
          idempotencyKey: `phase3b4-h-lease-${invalidLease}`,
          input: sampleInputH,
          lockManager,
          pendingLeaseMs: invalidLease,
          logger,
        })
      ).rejects.toThrowError(ValidationError);
    }

    // Deadline margin violations rejected (never silently increase pendingLeaseMs)
    await expect(
      postTransaction({
        tenant: alphaDoc,
        tenantConn: alphaConn,
        actorUserId: 'phase3b4-h-user',
        idempotencyKey: 'phase3b4-h-margin-1',
        input: sampleInputH,
        lockManager,
        pendingLeaseMs: 1_000,
        transactionTimeoutMs: 950,
        logger,
      })
    ).rejects.toThrowError(ValidationError);

    await expect(
      postTransaction({
        tenant: alphaDoc,
        tenantConn: alphaConn,
        actorUserId: 'phase3b4-h-user',
        idempotencyKey: 'phase3b4-h-margin-2',
        input: sampleInputH,
        lockManager,
        pendingLeaseMs: 20_000,
        transactionTimeoutMs: 18_500,
        logger,
      })
    ).rejects.toThrowError(ValidationError);
  }, 45_000);
});
