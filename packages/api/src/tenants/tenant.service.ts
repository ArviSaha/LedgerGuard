import { randomUUID } from 'node:crypto';
import { type Connection, Types } from 'mongoose';
import { tenantRegistry } from '../database/tenant-registry.js';
import { ConflictError, NotFoundError, ValidationError } from '../utils/errors.js';
import type { Logger } from '../utils/logger.js';
import { getTenantWorkspaceModel } from './tenant-workspace.model.js';
import {
  getTenantModel,
  type TenantDocument,
  type TenantPlan,
  type TenantStatus,
} from './tenant.model.js';

export interface RegisterTenantInput {
  slug: string;
  name: string;
  region?: string;
  plan?: TenantPlan;
  primaryContact: string;
}

export interface TenantDto {
  id: string;
  slug: string;
  name: string;
  status: TenantStatus;
  dbStatus: string;
  databaseName: string;
  region: string;
  plan: TenantPlan;
  primaryContact: string;
  createdAt: string;
  updatedAt: string;
}

export interface TenantWorkspaceDto {
  tenantId: string;
  slug: string;
  databaseName: string;
  displayName: string;
  isolationNonce: string;
  updatedByUserId: string | null;
  updatedAt: string;
}

export function deriveTenantDatabaseName(slug: string): string {
  const normalized = slug.trim().toLowerCase().replace(/-/g, '_');
  if (!/^[a-z0-9_]{3,32}$/.test(normalized)) {
    throw new ValidationError(
      'Tenant slug must be 3-32 lowercase alphanumeric characters or hyphens'
    );
  }
  return `lg_tenant_${normalized}`;
}

export function toTenantDto(tenant: TenantDocument): TenantDto {
  return {
    id: tenant._id.toString(),
    slug: tenant.slug,
    name: tenant.name,
    status: tenant.status,
    dbStatus: tenant.dbStatus,
    databaseName: tenant.databaseName,
    region: tenant.region,
    plan: tenant.plan,
    primaryContact: tenant.primaryContact,
    createdAt: tenant.createdAt.toISOString(),
    updatedAt: tenant.updatedAt.toISOString(),
  };
}

/**
 * Registers a tenant in the central control registry and provisions an isolated MongoDB
 * database (`lg_tenant_<slug>`) with an initial workspace collection document.
 */
export async function registerAndProvisionTenant(
  controlConn: Connection,
  input: RegisterTenantInput,
  logger?: Logger
): Promise<TenantDto> {
  const Tenant = getTenantModel(controlConn);
  const slug = input.slug.trim().toLowerCase();
  const databaseName = deriveTenantDatabaseName(slug);

  const existing = await Tenant.findOne({
    $or: [{ slug }, { databaseName }],
  }).lean();

  if (existing !== null) {
    throw new ConflictError(`Tenant "${slug}" already exists in registry`);
  }

  const tenant = await Tenant.create({
    slug,
    name: input.name.trim(),
    status: 'provisioning',
    dbStatus: 'provisioning',
    databaseName,
    region: input.region?.trim() || 'us-east-1',
    plan: input.plan ?? 'enterprise',
    primaryContact: input.primaryContact.trim().toLowerCase(),
  });

  const tenantId = tenant._id.toString();

  try {
    const tenantConn = await tenantRegistry.getTenantConnection(tenantId, databaseName, logger);
    const Workspace = getTenantWorkspaceModel(tenantConn);

    await Workspace.create({
      tenantId,
      slug,
      displayName: tenant.name,
      isolationNonce: randomUUID(),
      updatedByUserId: null,
    });

    tenant.status = 'active';
    tenant.dbStatus = 'provisioned';
    await tenant.save();

    return toTenantDto(tenant);
  } catch (err: unknown) {
    tenant.dbStatus = 'failed';
    await tenant.save().catch(() => undefined);
    await tenantRegistry.disconnectTenant(databaseName, logger).catch(() => undefined);
    throw err;
  }
}

export async function listTenants(controlConn: Connection): Promise<TenantDto[]> {
  const Tenant = getTenantModel(controlConn);
  const docs = await Tenant.find({}).sort({ createdAt: -1 });
  return docs.map(toTenantDto);
}

export async function getTenantById(
  controlConn: Connection,
  tenantId: string
): Promise<TenantDto> {
  if (!Types.ObjectId.isValid(tenantId)) {
    throw new ValidationError(`Invalid tenantId "${tenantId}"`);
  }
  const Tenant = getTenantModel(controlConn);
  const doc = await Tenant.findById(tenantId);
  if (doc === null) {
    throw new NotFoundError(`Tenant "${tenantId}" not found`, 'TENANT_NOT_FOUND');
  }
  return toTenantDto(doc);
}

export async function updateTenantStatus(
  controlConn: Connection,
  tenantId: string,
  nextStatus: Extract<TenantStatus, 'active' | 'suspended'>,
  logger?: Logger
): Promise<TenantDto> {
  if (!Types.ObjectId.isValid(tenantId)) {
    throw new ValidationError(`Invalid tenantId "${tenantId}"`);
  }

  const Tenant = getTenantModel(controlConn);
  const tenant = await Tenant.findById(tenantId);
  if (tenant === null) {
    throw new NotFoundError(`Tenant "${tenantId}" not found`, 'TENANT_NOT_FOUND');
  }

  tenant.status = nextStatus;
  await tenant.save();

  if (nextStatus === 'suspended') {
    await tenantRegistry.disconnectTenant(tenant.databaseName, logger);
  }

  return toTenantDto(tenant);
}

export async function getIsolatedTenantWorkspace(
  tenant: TenantDocument,
  tenantConn: Connection
): Promise<TenantWorkspaceDto> {
  const Workspace = getTenantWorkspaceModel(tenantConn);
  const record = await Workspace.findOne({ tenantId: tenant._id.toString() });

  if (record === null) {
    throw new NotFoundError(
      `Workspace record missing inside isolated database ${tenant.databaseName}`,
      'WORKSPACE_NOT_INITIALIZED'
    );
  }

  return {
    tenantId: record.tenantId,
    slug: record.slug,
    databaseName: tenantConn.db?.databaseName ?? tenant.databaseName,
    displayName: record.displayName,
    isolationNonce: record.isolationNonce,
    updatedByUserId: record.updatedByUserId,
    updatedAt: record.updatedAt.toISOString(),
  };
}

export async function updateIsolatedTenantWorkspace(
  tenant: TenantDocument,
  tenantConn: Connection,
  displayName: string,
  actorUserId: string
): Promise<TenantWorkspaceDto> {
  const Workspace = getTenantWorkspaceModel(tenantConn);
  const record = await Workspace.findOneAndUpdate(
    { tenantId: tenant._id.toString() },
    {
      $set: {
        displayName: displayName.trim(),
        updatedByUserId: actorUserId,
      },
    },
    { new: true }
  );

  if (record === null) {
    throw new NotFoundError(
      `Workspace record missing inside isolated database ${tenant.databaseName}`,
      'WORKSPACE_NOT_INITIALIZED'
    );
  }

  return {
    tenantId: record.tenantId,
    slug: record.slug,
    databaseName: tenantConn.db?.databaseName ?? tenant.databaseName,
    displayName: record.displayName,
    isolationNonce: record.isolationNonce,
    updatedByUserId: record.updatedByUserId,
    updatedAt: record.updatedAt.toISOString(),
  };
}
