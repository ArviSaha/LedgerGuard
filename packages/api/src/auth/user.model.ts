import mongoose, { type Connection, type Document, type Model, type Types } from 'mongoose';

export type UserRole = 'super_admin' | 'tenant_admin' | 'operator' | 'viewer';
export type TenantMemberRole = Exclude<UserRole, 'super_admin'>;
export type UserStatus = 'active' | 'disabled';

export interface TenantMembership {
  tenantId: Types.ObjectId;
  role: TenantMemberRole;
}

export interface UserDocument extends Document<Types.ObjectId> {
  email: string;
  passwordHash: string;
  name: string;
  role: UserRole;
  tenantMemberships: TenantMembership[];
  status: UserStatus;
  createdAt: Date;
  updatedAt: Date;
}

const tenantMembershipSchema = new mongoose.Schema<TenantMembership>(
  {
    tenantId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Tenant',
      required: true,
    },
    role: {
      type: String,
      enum: ['tenant_admin', 'operator', 'viewer'],
      required: true,
    },
  },
  { _id: false }
);

const userSchema = new mongoose.Schema<UserDocument>(
  {
    email: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
    },
    passwordHash: {
      type: String,
      required: true,
      select: false,
    },
    name: {
      type: String,
      required: true,
      trim: true,
    },
    role: {
      type: String,
      enum: ['super_admin', 'tenant_admin', 'operator', 'viewer'],
      required: true,
      default: 'operator',
    },
    tenantMemberships: {
      type: [tenantMembershipSchema],
      default: [],
    },
    status: {
      type: String,
      enum: ['active', 'disabled'],
      required: true,
      default: 'active',
    },
  },
  {
    timestamps: true,
    collection: 'users',
  }
);

userSchema.index({ 'tenantMemberships.tenantId': 1 });

/**
 * Retrieves or registers the User model strictly on the supplied control-plane Mongoose connection.
 */
export function getUserModel(controlConnection: Connection): Model<UserDocument> {
  const existing = controlConnection.models['User'] as Model<UserDocument> | undefined;
  if (existing !== undefined) {
    return existing;
  }
  return controlConnection.model<UserDocument>('User', userSchema);
}
