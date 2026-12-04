import express, { type RequestHandler, type Router } from 'express';
import { z } from 'zod';
import { createRequireAuth, requireRoles } from '../auth/auth.middleware.js';
import type { JwtService } from '../auth/jwt.service.js';
import { getValidated, validateRequest } from '../middleware/validate.js';
import { createResolveTenantContext, getTenantContext } from '../tenants/tenant.middleware.js';
import { asyncHandler } from '../utils/async-handler.js';
import type { Logger } from '../utils/logger.js';
import {
  createLedgerAccount,
  getLedgerAccountById,
  getTrialBalance,
  listLedgerAccounts,
} from './ledger.service.js';

const createAccountBodySchema = z.object({
  code: z
    .string()
    .trim()
    .toUpperCase()
    .min(2)
    .max(48)
    .regex(/^[A-Z0-9_-]+$/, 'Account code must contain uppercase alphanumeric, dash, or underscore characters'),
  name: z.string().trim().min(2).max(120),
  type: z.enum(['asset', 'liability', 'equity', 'revenue', 'expense']),
  currency: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{3}$/, 'Currency must be a 3-letter ISO 4217 code'),
  allowNegativeBalance: z.boolean().optional(),
});

const listAccountsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
});

const trialBalanceQuerySchema = z.object({
  currency: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{3}$/)
    .optional(),
});

const accountIdParamSchema = z.object({
  accountId: z.string().trim().min(1),
});

type CreateAccountBody = z.infer<typeof createAccountBodySchema>;
type ListAccountsQuery = z.infer<typeof listAccountsQuerySchema>;
type TrialBalanceQuery = z.infer<typeof trialBalanceQuerySchema>;
type AccountIdParam = z.infer<typeof accountIdParamSchema>;

export interface CreateLedgerRouterOptions {
  jwtService: JwtService;
  logger?: Logger;
  financialWriteLimiter?: RequestHandler | RequestHandler[];
}

/**
 * Exposes tenant-isolated double-entry ledger account and trial-balance endpoints.
 */
export function createLedgerRouter({
  jwtService,
  logger,
  financialWriteLimiter,
}: CreateLedgerRouterOptions): Router {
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
    '/accounts',
    requireAuth,
    requireRoles('tenant_admin', 'operator'),
    resolveTenantContext,
    ...writeRateGuard,
    validateRequest({ body: createAccountBodySchema }),
    asyncHandler(async (req, res): Promise<void> => {
      const { tenant, connection } = getTenantContext(req);
      const { body } = getValidated<CreateAccountBody>(req);
      const account = await createLedgerAccount(connection, tenant._id.toString(), body);
      res.status(201).json({ account });
    })
  );

  router.get(
    '/accounts',
    requireAuth,
    resolveTenantContext,
    validateRequest({ query: listAccountsQuerySchema }),
    asyncHandler(async (req, res): Promise<void> => {
      const { tenant, connection } = getTenantContext(req);
      const { query } = getValidated<unknown, ListAccountsQuery>(req);
      const result = await listLedgerAccounts(connection, tenant._id.toString(), query);
      res.status(200).json(result);
    })
  );

  router.get(
    '/accounts/:accountId',
    requireAuth,
    resolveTenantContext,
    validateRequest({ params: accountIdParamSchema }),
    asyncHandler(async (req, res): Promise<void> => {
      const { tenant, connection } = getTenantContext(req);
      const { params } = getValidated<unknown, unknown, AccountIdParam>(req);
      const account = await getLedgerAccountById(
        connection,
        tenant._id.toString(),
        params.accountId
      );
      res.status(200).json({ account });
    })
  );

  router.get(
    '/trial-balance',
    requireAuth,
    resolveTenantContext,
    validateRequest({ query: trialBalanceQuerySchema }),
    asyncHandler(async (req, res): Promise<void> => {
      const { tenant, connection } = getTenantContext(req);
      const { query } = getValidated<unknown, TrialBalanceQuery>(req);
      const currencies = await getTrialBalance(connection, tenant._id.toString(), query.currency);
      res.status(200).json({ currencies });
    })
  );

  return router;
}
