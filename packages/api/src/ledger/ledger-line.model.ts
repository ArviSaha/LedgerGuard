import mongoose, { type Connection, type Document, type Model, type Types } from 'mongoose';
import { ForbiddenError } from '../utils/errors.js';

export type EntryDirection = 'debit' | 'credit';

export interface LedgerLineDocument extends Document<Types.ObjectId> {
  tenantId: string;
  journalEntryId: Types.ObjectId;
  lineIndex: number;
  accountId: Types.ObjectId;
  accountCode: string;
  direction: EntryDirection;
  amountMinor: number;
  currency: string;
  isReversal: boolean;
  reversesLineId: Types.ObjectId | null;
  createdAt: Date;
}

const ledgerLineSchema = new mongoose.Schema<LedgerLineDocument>(
  {
    tenantId: {
      type: String,
      required: true,
      immutable: true,
    },
    journalEntryId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'JournalEntry',
      required: true,
      immutable: true,
    },
    lineIndex: {
      type: Number,
      required: true,
      immutable: true,
      validate: {
        validator: (v: number): boolean => Number.isSafeInteger(v) && v >= 0,
        message: 'lineIndex must be a non-negative integer',
      },
    },
    accountId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'LedgerAccount',
      required: true,
      immutable: true,
    },
    accountCode: {
      type: String,
      required: true,
      immutable: true,
    },
    direction: {
      type: String,
      enum: ['debit', 'credit'],
      required: true,
      immutable: true,
    },
    amountMinor: {
      type: Number,
      required: true,
      immutable: true,
      validate: {
        validator: (v: number): boolean => Number.isSafeInteger(v) && v > 0,
        message: 'amountMinor must be a positive integer minor-unit amount',
      },
    },
    currency: {
      type: String,
      required: true,
      uppercase: true,
      trim: true,
      match: /^[A-Z]{3}$/,
      immutable: true,
    },
    isReversal: {
      type: Boolean,
      required: true,
      default: false,
      immutable: true,
    },
    reversesLineId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'LedgerLine',
      default: null,
      immutable: true,
    },
  },
  {
    timestamps: { createdAt: true, updatedAt: false },
    collection: 'ledger_lines',
  }
);

ledgerLineSchema.index({ tenantId: 1, journalEntryId: 1, lineIndex: 1 }, { unique: true });
ledgerLineSchema.index({ tenantId: 1, accountId: 1, createdAt: -1 });

// Schema-level immutability enforcement: posted debit/credit lines can NEVER be mutated or deleted.
ledgerLineSchema.pre('save', function enforceImmutableLine(next) {
  if (!this.isNew) {
    next(
      new ForbiddenError(
        'Posted ledger line records are immutable; issue a reversal entry instead',
        'IMMUTABLE_LEDGER_RECORD'
      )
    );
    return;
  }
  next();
});

const rejectLineMutation = function rejectMutation(next: (err?: Error) => void): void {
  next(
    new ForbiddenError(
      'Posted ledger line records are immutable; issue a reversal entry instead',
      'IMMUTABLE_LEDGER_RECORD'
    )
  );
};

ledgerLineSchema.pre('updateOne', rejectLineMutation);
ledgerLineSchema.pre('updateMany', rejectLineMutation);
ledgerLineSchema.pre('findOneAndUpdate', rejectLineMutation);
ledgerLineSchema.pre('replaceOne', rejectLineMutation);
ledgerLineSchema.pre('deleteOne', rejectLineMutation);
ledgerLineSchema.pre('deleteMany', rejectLineMutation);
ledgerLineSchema.pre('findOneAndDelete', rejectLineMutation);

/**
 * Registers or retrieves the immutable LedgerLine model on the tenant's isolated DB connection.
 */
export function getLedgerLineModel(tenantConnection: Connection): Model<LedgerLineDocument> {
  const existing = tenantConnection.models['LedgerLine'] as Model<LedgerLineDocument> | undefined;
  if (existing !== undefined) {
    return existing;
  }
  return tenantConnection.model<LedgerLineDocument>('LedgerLine', ledgerLineSchema);
}
