import mongoose, { type Connection, type Document, type Model, type Types } from 'mongoose';

export type TenantStatus = 'provisioning' | 'active' | 'suspended';
export type TenantDbStatus = 'provisioning' | 'provisioned' | 'failed';
export type TenantPlan = 'starter' | 'scale' | 'enterprise';

export interface TenantDocument extends Document<Types.ObjectId> {
  slug: string;
  name: string;
  status: TenantStatus;
  dbStatus: TenantDbStatus;
  databaseName: string;
  region: string;
  plan: TenantPlan;
  primaryContact: string;
  createdAt: Date;
  updatedAt: Date;
}

const tenantSchema = new mongoose.Schema<TenantDocument>(
  {
    slug: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
      immutable: true,
      match: /^[a-z0-9][a-z0-9-]{1,30}[a-z0-9]$/,
    },
    name: {
      type: String,
      required: true,
      trim: true,
    },
    status: {
      type: String,
      enum: ['provisioning', 'active', 'suspended'],
      required: true,
      default: 'provisioning',
    },
    dbStatus: {
      type: String,
      enum: ['provisioning', 'provisioned', 'failed'],
      required: true,
      default: 'provisioning',
    },
    databaseName: {
      type: String,
      required: true,
      unique: true,
      immutable: true,
      match: /^lg_tenant_[a-z0-9_]{2,48}$/,
    },
    region: {
      type: String,
      required: true,
      trim: true,
      default: 'us-east-1',
    },
    plan: {
      type: String,
      enum: ['starter', 'scale', 'enterprise'],
      required: true,
      default: 'enterprise',
    },
    primaryContact: {
      type: String,
      required: true,
      lowercase: true,
      trim: true,
    },
  },
  {
    timestamps: true,
    collection: 'tenants',
  }
);

/**
 * Retrieves or registers the central control-plane Tenant model on the control DB connection.
 */
export function getTenantModel(controlConnection: Connection): Model<TenantDocument> {
  const existing = controlConnection.models['Tenant'] as Model<TenantDocument> | undefined;
  if (existing !== undefined) {
    return existing;
  }
  return controlConnection.model<TenantDocument>('Tenant', tenantSchema);
}
