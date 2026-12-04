import mongoose, { type Connection, type Document, type Model, type Types } from 'mongoose';
import { ForbiddenError } from '../utils/errors.js';

export type JournalType = 'standard' | 'reversal';
export type JournalStatus = 'posted';

export interface JournalEntryDocument extends Document<Types.ObjectId> {
  tenantId: string;
  reference: string;
  description: string;
  journalType: JournalType;
  status: JournalStatus;
  currency: string;
  totalDebitMinor: number;
  totalCreditMinor: number;
  lineCount: number;
  reversesJournalId: Types.ObjectId | null;
  reversalReason: string | null;
  createdByUserId: string;
  idempotencyKey: string;
  postedAt: Date;
  createdAt: Date;
}

const journalEntrySchema = new mongoose.Schema<JournalEntryDocument>(
  {
    tenantId: {
      type: String,
      required: true,
      immutable: true,
    },
    reference: {
      type: String,
      required: true,
      trim: true,
      minlength: 1,
      maxlength: 120,
      immutable: true,
    },
    description: {
      type: String,
      required: true,
      trim: true,
      minlength: 1,
      maxlength: 500,
      immutable: true,
    },
    journalType: {
      type: String,
      enum: ['standard', 'reversal'],
      required: true,
      default: 'standard',
      immutable: true,
    },
    status: {
      type: String,
      enum: ['posted'],
      required: true,
      default: 'posted',
      immutable: true,
    },
    currency: {
      type: String,
      required: true,
      uppercase: true,
      trim: true,
      match: /^[A-Z]{3}$/,
      immutable: true,
    },
    totalDebitMinor: {
      type: Number,
      required: true,
      immutable: true,
      validate: {
        validator: (v: number): boolean => Number.isSafeInteger(v) && v > 0,
        message: 'totalDebitMinor must be a positive integer minor-unit amount',
      },
    },
    totalCreditMinor: {
      type: Number,
      required: true,
      immutable: true,
      validate: {
        validator: (v: number): boolean => Number.isSafeInteger(v) && v > 0,
        message: 'totalCreditMinor must be a positive integer minor-unit amount',
      },
    },
    lineCount: {
      type: Number,
      required: true,
      immutable: true,
      validate: {
        validator: (v: number): boolean => Number.isSafeInteger(v) && v >= 2,
        message: 'lineCount must be an integer >= 2',
      },
    },
    reversesJournalId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'JournalEntry',
      default: null,
      immutable: true,
    },
    reversalReason: {
      type: String,
      default: null,
      trim: true,
      maxlength: 500,
      immutable: true,
    },
    createdByUserId: {
      type: String,
      required: true,
      immutable: true,
    },
    idempotencyKey: {
      type: String,
      required: true,
      immutable: true,
    },
    postedAt: {
      type: Date,
      required: true,
      default: () => new Date(),
      immutable: true,
    },
  },
  {
    timestamps: { createdAt: true, updatedAt: false },
    collection: 'journal_entries',
  }
);

journalEntrySchema.index({ tenantId: 1, postedAt: -1 });
journalEntrySchema.index({ tenantId: 1, idempotencyKey: 1, journalType: 1 }, { unique: true });
journalEntrySchema.index(
  { tenantId: 1, reversesJournalId: 1 },
  {
    unique: true,
    partialFilterExpression: { reversesJournalId: { $type: 'objectId' } },
  }
);

// Schema-level immutability enforcement: posted journals can NEVER be modified or deleted.
journalEntrySchema.pre('save', function enforceBalancedAndImmutable(next) {
  if (!this.isNew) {
    next(
      new ForbiddenError(
        'Posted journal entries are immutable; issue a reversal entry instead',
        'IMMUTABLE_LEDGER_RECORD'
      )
    );
    return;
  }
  if (this.totalDebitMinor !== this.totalCreditMinor) {
    next(new Error('Journal entry totalDebitMinor must equal totalCreditMinor'));
    return;
  }
  next();
});

const rejectMutation = function rejectJournalMutation(next: (err?: Error) => void): void {
  next(
    new ForbiddenError(
      'Posted journal entries are immutable; issue a reversal entry instead',
      'IMMUTABLE_LEDGER_RECORD'
    )
  );
};

journalEntrySchema.pre('updateOne', rejectMutation);
journalEntrySchema.pre('updateMany', rejectMutation);
journalEntrySchema.pre('findOneAndUpdate', rejectMutation);
journalEntrySchema.pre('replaceOne', rejectMutation);
journalEntrySchema.pre('deleteOne', rejectMutation);
journalEntrySchema.pre('deleteMany', rejectMutation);
journalEntrySchema.pre('findOneAndDelete', rejectMutation);

/**
 * Registers or retrieves the immutable JournalEntry model on the tenant's isolated DB connection.
 */
export function getJournalEntryModel(tenantConnection: Connection): Model<JournalEntryDocument> {
  const existing = tenantConnection.models['JournalEntry'] as
    | Model<JournalEntryDocument>
    | undefined;
  if (existing !== undefined) {
    return existing;
  }
  return tenantConnection.model<JournalEntryDocument>('JournalEntry', journalEntrySchema);
}
