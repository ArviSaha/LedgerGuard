import express, { type RequestHandler, type Router } from 'express';
import { z } from 'zod';
import { createRequireAuth, getAuthContext, requireRoles } from '../auth/auth.middleware.js';
import type { JwtService } from '../auth/jwt.service.js';
import type { AppEnv } from '../config/env.js';
import { getValidated, validateRequest } from '../middleware/validate.js';
import type { DistributedLockManager } from '../redis/distributed-lock.js';
import { createResolveTenantContext, getTenantContext } from '../tenants/tenant.middleware.js';
import { asyncHandler } from '../utils/async-handler.js';
import { ValidationError } from '../utils/errors.js';
import type { Logger } from '../utils/logger.js';
import {
  getTransactionById,
  listTransactions,
  postTransaction,
  reverseTransaction,
} from './transaction.service.js';

const journalLineSchema = z.object({
  accountId: z.string().trim().min(1),
  direction: z.enum(['debit', 'credit']),
  amountMinor: z
    .number({ invalid_type_error: 'amountMinor must be a positive safe integer in minor units' })
    .int('amountMinor must be an integer minor-unit value (no floating-point numbers)')
    .positive('amountMinor must be greater than zero')
    .safe('amountMinor exceeds maximum safe integer'),
});

const postTransactionBodySchema = z.object({
  reference: z.string().trim().min(1).max(120),
  description: z.string().trim().min(1).max(500),
  currency: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{3}$/, 'Currency must be a 3-letter ISO 4217 code'),
  lines: z.array(journalLineSchema).min(2).max(100),
});

const reverseTransactionBodySchema = z.object({
  reason: z.string().trim().min(3).max(500),
});

const journalIdParamSchema = z.object({
  journalId: z.string().trim().min(1),
});

const listTransactionsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
});

type PostTransactionBody = z.infer<typeof postTransactionBodySchema>;
type ReverseTransactionBody = z.infer<typeof reverseTransactionBodySchema>;
type JournalIdParam = z.infer<typeof journalIdParamSchema>;
type ListTransactionsQuery = z.infer<typeof listTransactionsQuerySchema>;

export interface CreateTransactionRouterOptions {
  env: AppEnv;
  jwtService: JwtService;
  lockManager: DistributedLockManager;
  logger?: Logger;
  financialWriteLimiter?: RequestHandler | RequestHandler[];
}

function extractRequiredIdempotencyKey(rawHeader: string | undefined): string {
  const key = rawHeader?.trim() ?? '';
  if (key.length === 0 || key.length > 128) {
    throw new ValidationError(
      'Idempotency-Key header is required and must be 1 to 128 characters'
    );
  }
  return key;
}

/**
 * Exposes idempotent, Redis-coordinated, ACID double-entry transaction & reversal endpoints.
 */
export function createTransactionRouter({
  env,
  jwtService,
  lockManager,
  logger,
  financialWriteLimiter,
}: CreateTransactionRouterOptions): Router {
  const router = express.Router();
  const requireAuth = createRequireAuth(jwtService);
  const resolveTenantContext = createResolveTenantContext(logger);
  const writeRateGuard: RequestHandler[] =
    financialWriteLimiter === undefined
      ? []
      : Array.isArray(financialWriteLimiter)
        ? financialWriteLimiter
        : [financialWriteLimiter];

  router.post(
    '/',
    requireAuth,
    requireRoles('tenant_admin', 'operator'),
    resolveTenantContext,
    ...writeRateGuard,
    validateRequest({ body: postTransactionBodySchema }),
    asyncHandler(async (req, res): Promise<void> => {
      const idempotencyKey = extractRequiredIdempotencyKey(req.header('idempotency-key'));
      const auth = getAuthContext(req);
      const { tenant, connection } = getTenantContext(req);
      const { body } = getValidated<PostTransactionBody>(req);

      const result = await postTransaction({
        tenant,
        tenantConn: connection,
        actorUserId: auth.userId,
        idempotencyKey,
        input: body,
        lockManager,
        lockTtlMs: env.REDIS_LOCK_TTL_MS,
        pendingLeaseMs: env.IDEMPOTENCY_PENDING_LEASE_MS,
        transactionTimeoutMs: env.TRANSACTION_ATTEMPT_TIMEOUT_MS,
        acquireTimeoutMs: env.REDIS_LOCK_ACQUIRE_TIMEOUT_MS,
        logger,
      });

      res.setHeader('Idempotency-Replayed', String(result.replayed));
      res.status(result.statusCode).json(result.body);
    })
  );

  router.post(
    '/:journalId/reverse',
    requireAuth,
    requireRoles('tenant_admin', 'operator'),
    resolveTenantContext,
    ...writeRateGuard,
    validateRequest({ params: journalIdParamSchema, body: reverseTransactionBodySchema }),
    asyncHandler(async (req, res): Promise<void> => {
      const idempotencyKey = extractRequiredIdempotencyKey(req.header('idempotency-key'));
      const auth = getAuthContext(req);
      const { tenant, connection } = getTenantContext(req);
      const { params, body } = getValidated<ReverseTransactionBody, unknown, JournalIdParam>(req);

      const result = await reverseTransaction({
        tenant,
        tenantConn: connection,
        actorUserId: auth.userId,
        idempotencyKey,
        journalId: params.journalId,
        reason: body.reason,
        lockManager,
        lockTtlMs: env.REDIS_LOCK_TTL_MS,
        pendingLeaseMs: env.IDEMPOTENCY_PENDING_LEASE_MS,
        transactionTimeoutMs: env.TRANSACTION_ATTEMPT_TIMEOUT_MS,
        acquireTimeoutMs: env.REDIS_LOCK_ACQUIRE_TIMEOUT_MS,
        logger,
      });

      res.setHeader('Idempotency-Replayed', String(result.replayed));
      res.status(result.statusCode).json(result.body);
    })
  );

  router.get(
    '/',
    requireAuth,
    resolveTenantContext,
    validateRequest({ query: listTransactionsQuerySchema }),
    asyncHandler(async (req, res): Promise<void> => {
      const { tenant, connection } = getTenantContext(req);
      const { query } = getValidated<unknown, ListTransactionsQuery>(req);
      const result = await listTransactions(connection, tenant._id.toString(), query);
      res.status(200).json(result);
    })
  );

  router.get(
    '/:journalId',
    requireAuth,
    resolveTenantContext,
    validateRequest({ params: journalIdParamSchema }),
    asyncHandler(async (req, res): Promise<void> => {
      const { tenant, connection } = getTenantContext(req);
      const { params } = getValidated<unknown, unknown, JournalIdParam>(req);
      const transaction = await getTransactionById(
        connection,
        tenant._id.toString(),
        params.journalId
      );
      res.status(200).json({ transaction });
    })
  );

  return router;
}
