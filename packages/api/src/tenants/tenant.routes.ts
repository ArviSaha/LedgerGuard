import express, { type Router } from 'express';
import { z } from 'zod';
import { createRequireAuth, getAuthContext, requireRoles } from '../auth/auth.middleware.js';
import type { JwtService } from '../auth/jwt.service.js';
import { tenantRegistry } from '../database/tenant-registry.js';
import { getValidated, validateRequest } from '../middleware/validate.js';
import { asyncHandler } from '../utils/async-handler.js';
import type { Logger } from '../utils/logger.js';
import { createResolveTenantContext, getTenantContext } from './tenant.middleware.js';
import {
  getIsolatedTenantWorkspace,
  getTenantById,
  listTenants,
  registerAndProvisionTenant,
  updateIsolatedTenantWorkspace,
  updateTenantStatus,
} from './tenant.service.js';

const registerTenantBodySchema = z.object({
  slug: z
    .string()
    .trim()
    .toLowerCase()
    .regex(
      /^[a-z0-9][a-z0-9-]{1,30}[a-z0-9]$/,
      'Tenant slug must be 3-32 lowercase alphanumeric characters or hyphens'
    ),
  name: z.string().trim().min(2).max(120),
  region: z.string().trim().min(2).max(40).optional(),
  plan: z.enum(['starter', 'scale', 'enterprise']).optional(),
  primaryContact: z.string().trim().email().max(254),
});

const tenantIdParamSchema = z.object({
  tenantId: z.string().trim().min(1),
});

const updateStatusBodySchema = z.object({
  status: z.enum(['active', 'suspended']),
});

const updateWorkspaceBodySchema = z.object({
  displayName: z.string().trim().min(2).max(120),
});

type RegisterTenantBody = z.infer<typeof registerTenantBodySchema>;
type TenantIdParam = z.infer<typeof tenantIdParamSchema>;
type UpdateStatusBody = z.infer<typeof updateStatusBodySchema>;
type UpdateWorkspaceBody = z.infer<typeof updateWorkspaceBodySchema>;

export interface CreateTenantRouterOptions {
  jwtService: JwtService;
  logger?: Logger;
}

/**
 * Exposes control-plane tenant administration routes and isolated per-tenant workspace routes.
 */
export function createTenantRouter({ jwtService, logger }: CreateTenantRouterOptions): Router {
  const router = express.Router();
  const requireAuth = createRequireAuth(jwtService);
  const resolveTenantContext = createResolveTenantContext(logger);

  // Static /current/* workspace routes MUST be mounted before parameterized /:tenantId routes.
  router.get(
    '/current/workspace',
    requireAuth,
    resolveTenantContext,
    asyncHandler(async (req, res): Promise<void> => {
      const { tenant, connection } = getTenantContext(req);
      const workspace = await getIsolatedTenantWorkspace(tenant, connection);
      res.status(200).json({ workspace });
    })
  );

  router.put(
    '/current/workspace',
    requireAuth,
    requireRoles('tenant_admin', 'operator'),
    resolveTenantContext,
    validateRequest({ body: updateWorkspaceBodySchema }),
    asyncHandler(async (req, res): Promise<void> => {
      const auth = getAuthContext(req);
      const { tenant, connection } = getTenantContext(req);
      const { body } = getValidated<UpdateWorkspaceBody>(req);
      const workspace = await updateIsolatedTenantWorkspace(
        tenant,
        connection,
        body.displayName,
        auth.userId
      );
      res.status(200).json({ workspace });
    })
  );

  // Control-plane tenant registration and lifecycle management (super_admin only).
  router.post(
    '/',
    requireAuth,
    requireRoles('super_admin'),
    validateRequest({ body: registerTenantBodySchema }),
    asyncHandler(async (req, res): Promise<void> => {
      const { body } = getValidated<RegisterTenantBody>(req);
      const controlConn = tenantRegistry.getControlConnection();
      const tenant = await registerAndProvisionTenant(controlConn, body, logger);
      res.status(201).json({ tenant });
    })
  );

  router.get(
    '/',
    requireAuth,
    requireRoles('super_admin'),
    asyncHandler(async (_req, res): Promise<void> => {
      const controlConn = tenantRegistry.getControlConnection();
      const tenants = await listTenants(controlConn);
      res.status(200).json({ tenants, count: tenants.length });
    })
  );

  router.get(
    '/:tenantId',
    requireAuth,
    requireRoles('super_admin'),
    validateRequest({ params: tenantIdParamSchema }),
    asyncHandler(async (req, res): Promise<void> => {
      const { params } = getValidated<unknown, unknown, TenantIdParam>(req);
      const controlConn = tenantRegistry.getControlConnection();
      const tenant = await getTenantById(controlConn, params.tenantId);
      res.status(200).json({ tenant });
    })
  );

  router.patch(
    '/:tenantId/status',
    requireAuth,
    requireRoles('super_admin'),
    validateRequest({ params: tenantIdParamSchema, body: updateStatusBodySchema }),
    asyncHandler(async (req, res): Promise<void> => {
      const { params, body } = getValidated<UpdateStatusBody, unknown, TenantIdParam>(req);
      const controlConn = tenantRegistry.getControlConnection();
      const tenant = await updateTenantStatus(controlConn, params.tenantId, body.status, logger);
      res.status(200).json({ tenant });
    })
  );

  router.get(
    '/:tenantId/workspace',
    requireAuth,
    resolveTenantContext,
    asyncHandler(async (req, res): Promise<void> => {
      const { tenant, connection } = getTenantContext(req);
      const workspace = await getIsolatedTenantWorkspace(tenant, connection);
      res.status(200).json({ workspace });
    })
  );

  return router;
}
