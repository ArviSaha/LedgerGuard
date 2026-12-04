import mongoose, { type Connection, type Document, type Model, type Types } from 'mongoose';

export type IdempotencyStatus = 'pending' | 'completed';

export interface IdempotencyRecordDocument extends Document<Types.ObjectId> {
  tenantId: string;
  scope: string;
  idempotencyKey: string;
  requestHash: string;
  status: IdempotencyStatus;
  executionToken: string;
  attemptGeneration: number;
  pendingExpiresAt: Date;
  lastRecoveredAt: Date | null;
  responseStatus: number | null;
  responseBody: unknown;
  resourceId: string | null;
  expiresAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

const idempotencyRecordSchema = new mongoose.Schema<IdempotencyRecordDocument>(
  {
    tenantId: {
      type: String,
      required: true,
      immutable: true,
    },
    scope: {
      type: String,
      required: true,
      immutable: true,
    },
    idempotencyKey: {
      type: String,
      required: true,
      trim: true,
      minlength: 1,
      maxlength: 128,
      immutable: true,
    },
    requestHash: {
      type: String,
      required: true,
      immutable: true,
    },
    status: {
      type: String,
      enum: ['pending', 'completed'],
      required: true,
      default: 'pending',
    },
    executionToken: {
      type: String,
      required: true,
    },
    attemptGeneration: {
      type: Number,
      required: true,
      default: 1,
      validate: {
        validator: (v: number): boolean => Number.isSafeInteger(v) && v >= 1,
        message: 'attemptGeneration must be an integer >= 1',
      },
    },
    pendingExpiresAt: {
      type: Date,
      required: true,
    },
    lastRecoveredAt: {
      type: Date,
      default: null,
    },
    responseStatus: {
      type: Number,
      default: null,
    },
    responseBody: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
    },
    resourceId: {
      type: String,
      default: null,
    },
    expiresAt: {
      type: Date,
      required: true,
    },
  },
  {
    timestamps: true,
    collection: 'idempotency_records',
  }
);

idempotencyRecordSchema.index(
  { tenantId: 1, scope: 1, idempotencyKey: 1 },
  { unique: true }
);
idempotencyRecordSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

/**
 * Registers or retrieves the IdempotencyRecord model strictly on the tenant's isolated connection.
 */
export function getIdempotencyRecordModel(
  tenantConnection: Connection
): Model<IdempotencyRecordDocument> {
  const existing = tenantConnection.models['IdempotencyRecord'] as
    | Model<IdempotencyRecordDocument>
    | undefined;
  if (existing !== undefined) {
    return existing;
  }
  return tenantConnection.model<IdempotencyRecordDocument>(
    'IdempotencyRecord',
    idempotencyRecordSchema
  );
}
