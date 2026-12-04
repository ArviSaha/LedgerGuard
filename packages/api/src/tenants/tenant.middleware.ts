import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { type Connection, Types } from 'mongoose';
import { getAuthContext } from '../auth/auth.middleware.js';
import { getUserModel } from '../auth/user.model.js';
import { tenantRegistry } from '../database/tenant-registry.js';
import {
  AuthenticationError,
  ForbiddenError,
  NotFoundError,
} from '../utils/errors.js';
import { asyncHandler } from '../utils/async-handler.js';
import type { Logger } from '../utils/logger.js';
import { getTenantModel, type TenantDocument } from './tenant.model.js';

export interface TenantContext {
  tenant: TenantDocument;
  connection: Connection;
}

const tenantContexts = new WeakMap<Request, TenantContext>();

export function getTenantContext(req: Request): TenantContext {
  const ctx = tenantContexts.get(req);
  if (ctx === undefined) {
    throw new ForbiddenError('Verified tenant context is missing', 'TENANT_CONTEXT_REQUIRED');
  }
  return ctx;
}

/**
 * Resolves and verifies server-side tenant membership, active registry status, and isolated
 * Mongoose database connection strictly from authenticated JWT claims.
 *
 * Security invariants:
 * - Client-supplied X-Tenant-Id header NEVER authorizes tenant access or switches DB connections.
 * - Cross-tenant URL params or spoofed headers are rejected with 403.
 */
export function createResolveTenantContext(logger?: Logger): RequestHandler {
  return asyncHandler(async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
    const auth = getAuthContext(req);

    // Reject client attempts to inject or override tenant identity via headers
    const clientHeaderTenantId = req.header('x-tenant-id');
    if (clientHeaderTenantId !== undefined && clientHeaderTenantId.trim().length > 0) {
      if (auth.tenantId === null || clientHeaderTenantId.trim() !== auth.tenantId) {
        throw new ForbiddenError(
          'Client-supplied X-Tenant-Id cannot override authenticated tenant context',
          'TENANT_IDENTITY_OVERRIDE_FORBIDDEN'
        );
      }
    }

    if (auth.tenantId === null) {
      throw new ForbiddenError(
        'Tenant-scoped authentication context is required',
        'TENANT_CONTEXT_REQUIRED'
      );
    }

    // Prevent cross-tenant access via route parameter substitution
    const paramTenantId = req.params['tenantId'];
    if (paramTenantId !== undefined && paramTenantId !== auth.tenantId) {
      throw new ForbiddenError(
        'Cross-tenant resource access is forbidden',
        'CROSS_TENANT_ACCESS_DENIED'
      );
    }

    if (!Types.ObjectId.isValid(auth.tenantId)) {
      throw new AuthenticationError('Invalid tenant identifier in token', 'INVALID_TOKEN');
    }

    const controlConn = tenantRegistry.getControlConnection();
    const Tenant = getTenantModel(controlConn);
    const tenant = await Tenant.findById(auth.tenantId);

    if (tenant === null) {
      throw new NotFoundError('Tenant does not exist in central registry', 'TENANT_NOT_FOUND');
    }

    if (tenant.status !== 'active' || tenant.dbStatus !== 'provisioned') {
      throw new ForbiddenError(
        `Tenant "${tenant.slug}" is inactive or not provisioned`,
        'TENANT_INACTIVE'
      );
    }

    if (!Types.ObjectId.isValid(auth.userId)) {
      throw new AuthenticationError('Invalid user identifier in token', 'INVALID_TOKEN');
    }

    const User = getUserModel(controlConn);
    const user = await User.findById(auth.userId);
    if (user === null || user.status !== 'active') {
      throw new AuthenticationError('User account unavailable or disabled', 'UNAUTHENTICATED');
    }

    if (user.role !== 'super_admin') {
      const stillMember = user.tenantMemberships.some((m) => m.tenantId.equals(tenant._id));
      if (!stillMember) {
        throw new ForbiddenError(
          'User tenant membership has been revoked',
          'TENANT_MEMBERSHIP_REVOKED'
        );
      }
    }

    const connection = await tenantRegistry.getTenantConnection(
      tenant._id.toString(),
      tenant.databaseName,
      logger
    );

    tenantContexts.set(req, { tenant, connection });
    next();
  });
}
