import mongoose, { type Connection, type Document, type Model, type Types } from 'mongoose';

/**
 * Isolated per-tenant workspace metadata stored exclusively inside each tenant's own database
 * (lg_tenant_<slug>). Demonstrates dedicated DB provisioning and read/write isolation prior to
 * financial transaction modules.
 */
export interface TenantWorkspaceDocument extends Document<Types.ObjectId> {
  tenantId: string;
  slug: string;
  displayName: string;
  isolationNonce: string;
  updatedByUserId: string | null;
  createdAt: Date;
  updatedAt: Date;
}

const tenantWorkspaceSchema = new mongoose.Schema<TenantWorkspaceDocument>(
  {
    tenantId: {
      type: String,
      required: true,
      immutable: true,
    },
    slug: {
      type: String,
      required: true,
      immutable: true,
    },
    displayName: {
      type: String,
      required: true,
      trim: true,
    },
    isolationNonce: {
      type: String,
      required: true,
      immutable: true,
    },
    updatedByUserId: {
      type: String,
      default: null,
    },
  },
  {
    timestamps: true,
    collection: 'tenant_workspaces',
  }
);

/**
 * Retrieves or registers TenantWorkspace model strictly on an isolated tenant DB connection.
 */
export function getTenantWorkspaceModel(
  tenantConnection: Connection
): Model<TenantWorkspaceDocument> {
  const existing = tenantConnection.models['TenantWorkspace'] as
    | Model<TenantWorkspaceDocument>
    | undefined;
  if (existing !== undefined) {
    return existing;
  }
  return tenantConnection.model<TenantWorkspaceDocument>(
    'TenantWorkspace',
    tenantWorkspaceSchema
  );
}
