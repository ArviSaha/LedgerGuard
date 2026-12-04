import mongoose, { type Connection, type Document, type Model, type Types } from 'mongoose';

export type LedgerAccountType = 'asset' | 'liability' | 'equity' | 'revenue' | 'expense';
export type NormalBalance = 'debit' | 'credit';
export type LedgerAccountStatus = 'active' | 'frozen' | 'closed';

const ACCOUNT_NORMAL_BALANCE: Record<LedgerAccountType, NormalBalance> = {
  asset: 'debit',
  expense: 'debit',
  liability: 'credit',
  equity: 'credit',
  revenue: 'credit',
};

/**
 * Default negative-balance policy per GAAP/IFRS account classification:
 * - asset (debit normal): false — cash, bank, and receivables must not silently overdraft.
 * - liability (credit normal): false — escrow / merchant payables must not go negative below held funds.
 * - equity (credit normal): true — accumulated deficit / capital drawings / offset equity can legitimately hold negative balances.
 * - revenue (credit normal): false — revenue defaults non-negative unless explicitly marked as contra/refund clearing.
 * - expense (debit normal): false — expense defaults non-negative unless explicitly marked as rebate/recovery clearing.
 */
const DEFAULT_ALLOW_NEGATIVE_BY_TYPE: Record<LedgerAccountType, boolean> = {
  asset: false,
  liability: false,
  equity: true,
  revenue: false,
  expense: false,
};

export function getNormalBalanceForType(type: LedgerAccountType): NormalBalance {
  return ACCOUNT_NORMAL_BALANCE[type];
}

export function getDefaultAllowNegativeBalanceForType(type: LedgerAccountType): boolean {
  return DEFAULT_ALLOW_NEGATIVE_BY_TYPE[type];
}

export function isSafeIntegerValue(value: unknown): boolean {
  return typeof value === 'number' && Number.isSafeInteger(value);
}

export interface LedgerAccountDocument extends Document<Types.ObjectId> {
  tenantId: string;
  code: string;
  name: string;
  type: LedgerAccountType;
  normalBalance: NormalBalance;
  currency: string;
  debitTotalMinor: number;
  creditTotalMinor: number;
  balanceMinor: number;
  allowNegativeBalance: boolean;
  status: LedgerAccountStatus;
  version: number;
  createdAt: Date;
  updatedAt: Date;
}

const ledgerAccountSchema = new mongoose.Schema<LedgerAccountDocument>(
  {
    tenantId: {
      type: String,
      required: true,
      immutable: true,
    },
    code: {
      type: String,
      required: true,
      trim: true,
      uppercase: true,
      minlength: 2,
      maxlength: 48,
      immutable: true,
    },
    name: {
      type: String,
      required: true,
      trim: true,
      minlength: 2,
      maxlength: 120,
    },
    type: {
      type: String,
      enum: ['asset', 'liability', 'equity', 'revenue', 'expense'],
      required: true,
      immutable: true,
    },
    normalBalance: {
      type: String,
      enum: ['debit', 'credit'],
      required: true,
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
    debitTotalMinor: {
      type: Number,
      required: true,
      default: 0,
      validate: {
        validator: (v: number): boolean => Number.isSafeInteger(v) && v >= 0,
        message: 'debitTotalMinor must be a non-negative integer minor-unit amount',
      },
    },
    creditTotalMinor: {
      type: Number,
      required: true,
      default: 0,
      validate: {
        validator: (v: number): boolean => Number.isSafeInteger(v) && v >= 0,
        message: 'creditTotalMinor must be a non-negative integer minor-unit amount',
      },
    },
    balanceMinor: {
      type: Number,
      required: true,
      default: 0,
      validate: {
        validator: isSafeIntegerValue,
        message: 'balanceMinor must be an integer minor-unit amount',
      },
    },
    allowNegativeBalance: {
      type: Boolean,
      required: true,
      default: function defaultAllowNegative(this: { type?: LedgerAccountType }): boolean {
        return this.type !== undefined ? getDefaultAllowNegativeBalanceForType(this.type) : false;
      },
    },
    status: {
      type: String,
      enum: ['active', 'frozen', 'closed'],
      required: true,
      default: 'active',
    },
    version: {
      type: Number,
      required: true,
      default: 0,
      validate: {
        validator: (v: number): boolean => Number.isSafeInteger(v) && v >= 0,
        message: 'version must be a non-negative integer',
      },
    },
  },
  {
    timestamps: true,
    collection: 'ledger_accounts',
  }
);

ledgerAccountSchema.index({ tenantId: 1, code: 1 }, { unique: true });
ledgerAccountSchema.index({ tenantId: 1, currency: 1, type: 1 });

/**
 * Registers or retrieves the LedgerAccount model strictly on the tenant's isolated DB connection.
 */
export function getLedgerAccountModel(tenantConnection: Connection): Model<LedgerAccountDocument> {
  const existing = tenantConnection.models['LedgerAccount'] as
    | Model<LedgerAccountDocument>
    | undefined;
  if (existing !== undefined) {
    return existing;
  }
  return tenantConnection.model<LedgerAccountDocument>('LedgerAccount', ledgerAccountSchema);
}
