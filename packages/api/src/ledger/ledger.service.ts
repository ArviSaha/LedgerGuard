import { type Connection, Types } from 'mongoose';
import { runInMongoReadSnapshot } from '../database/transaction-runner.js';
import { getIdempotencyRecordModel } from '../idempotency/idempotency.model.js';
import {
  ConflictError,
  NotFoundError,
  UnbalancedJournalError,
  ValidationError,
} from '../utils/errors.js';
import {
  getJournalEntryModel,
} from './journal-entry.model.js';
import {
  getDefaultAllowNegativeBalanceForType,
  getLedgerAccountModel,
  getNormalBalanceForType,
  type LedgerAccountDocument,
  type LedgerAccountStatus,
  type LedgerAccountType,
  type NormalBalance,
} from './ledger-account.model.js';
import { getLedgerLineModel, type EntryDirection } from './ledger-line.model.js';

export interface CreateLedgerAccountInput {
  code: string;
  name: string;
  type: LedgerAccountType;
  currency: string;
  allowNegativeBalance?: boolean;
}

export interface LedgerAccountDto {
  id: string;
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
  createdAt: string;
  updatedAt: string;
}

export interface JournalLineInput {
  accountId: string;
  direction: EntryDirection;
  amountMinor: number;
}

export interface ValidatedJournalSummary {
  currency: string;
  totalDebitMinor: number;
  totalCreditMinor: number;
  lines: Array<{
    accountId: string;
    direction: EntryDirection;
    amountMinor: number;
  }>;
}

export interface TrialBalanceCurrencySummary {
  currency: string;
  accountCount: number;
  totalDebitsMinor: number | null;
  totalCreditsMinor: number | null;
  ledgerLinesDebitMinor: number | null;
  ledgerLinesCreditMinor: number | null;
  totalDebitsMinorStr: string;
  totalCreditsMinorStr: string;
  ledgerLinesDebitMinorStr: string;
  ledgerLinesCreditMinorStr: string;
  precisionOverflow: boolean;
  isBalanced: boolean;
  accounts: LedgerAccountDto[];
}

const MAX_SAFE_BIGINT = BigInt(Number.MAX_SAFE_INTEGER);

function toBigIntMinor(value: unknown, contextLabel: string): bigint {
  if (typeof value === 'bigint') {
    return value;
  }
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value)) {
      throw new ValidationError(`Non-safe numeric value encountered in ${contextLabel}`);
    }
    return BigInt(value);
  }
  if (value instanceof Types.Decimal128) {
    const str = value.toString().trim();
    const match = /^(-?\d+)(?:\.0+)?$/.exec(str);
    if (match !== null && match[1] !== undefined) {
      return BigInt(match[1]);
    }
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    const match = /^(-?\d+)(?:\.0+)?$/.exec(trimmed);
    if (match !== null && match[1] !== undefined) {
      return BigInt(match[1]);
    }
  }
  throw new ValidationError(`Invalid minor-unit value encountered in ${contextLabel}`);
}

function toSafeJsonNumberOrNull(value: bigint): number | null {
  if (value < -MAX_SAFE_BIGINT || value > MAX_SAFE_BIGINT) {
    return null;
  }
  return Number(value);
}

const initializedLedgerConnections = new WeakMap<Connection, Promise<void>>();

function isDuplicateKeyError(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    (err as { code?: unknown }).code === 11000
  );
}

export function assertValidCurrency(raw: string): string {
  const normalized = raw.trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(normalized)) {
    throw new ValidationError(`Currency "${raw}" must be a 3-letter ISO 4217 code`);
  }
  return normalized;
}

export function assertPositiveSafeIntegerMinor(amount: unknown, label = 'amountMinor'): number {
  if (typeof amount !== 'number' || !Number.isSafeInteger(amount) || amount <= 0) {
    throw new ValidationError(
      `${label} must be a positive safe integer in minor currency units (floating-point values are forbidden)`
    );
  }
  return amount;
}

/**
 * Computes account balance impact according to normal accounting balance rules using integer math.
 */
export function computeNormalBalanceDelta(
  normalBalance: NormalBalance,
  direction: EntryDirection,
  amountMinor: number
): number {
  const positive = assertPositiveSafeIntegerMinor(amountMinor);
  const delta = normalBalance === direction ? positive : -positive;
  if (!Number.isSafeInteger(delta)) {
    throw new ValidationError('Integer minor-unit balance overflow');
  }
  return delta;
}

/**
 * Validates double-entry lines for integer minor units and exact debit == credit equality.
 */
export function validateBalancedJournalInput(
  lines: JournalLineInput[],
  expectedCurrency: string
): ValidatedJournalSummary {
  const currency = assertValidCurrency(expectedCurrency);
  if (lines.length < 2) {
    throw new ValidationError('A double-entry journal requires at least two posting lines');
  }

  let debitSum = 0n;
  let creditSum = 0n;
  let hasDebit = false;
  let hasCredit = false;

  const normalizedLines = lines.map((line, index) => {
    const accountId = line.accountId.trim();
    if (!Types.ObjectId.isValid(accountId)) {
      throw new ValidationError(`Invalid accountId at line ${index}`);
    }
    if (line.direction !== 'debit' && line.direction !== 'credit') {
      throw new ValidationError(`Invalid entry direction at line ${index}`);
    }
    const amountMinor = assertPositiveSafeIntegerMinor(line.amountMinor, `lines[${index}].amountMinor`);

    if (line.direction === 'debit') {
      hasDebit = true;
      debitSum += BigInt(amountMinor);
    } else {
      hasCredit = true;
      creditSum += BigInt(amountMinor);
    }

    return {
      accountId,
      direction: line.direction,
      amountMinor,
    };
  });

  if (debitSum > BigInt(Number.MAX_SAFE_INTEGER) || creditSum > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new ValidationError('Journal total exceeds maximum safe integer minor units');
  }

  const totalDebitMinor = Number(debitSum);
  const totalCreditMinor = Number(creditSum);

  if (!hasDebit || !hasCredit || totalDebitMinor !== totalCreditMinor) {
    const differenceMinor = Number(debitSum > creditSum ? debitSum - creditSum : creditSum - debitSum);
    throw new UnbalancedJournalError(
      `Journal entry is unbalanced: totalDebitMinor (${totalDebitMinor}) !== totalCreditMinor (${totalCreditMinor})`,
      {
        currency,
        totalDebitMinor,
        totalCreditMinor,
        differenceMinor,
      }
    );
  }

  return {
    currency,
    totalDebitMinor,
    totalCreditMinor,
    lines: normalizedLines,
  };
}

export function toLedgerAccountDto(doc: LedgerAccountDocument): LedgerAccountDto {
  return {
    id: doc._id.toString(),
    tenantId: doc.tenantId,
    code: doc.code,
    name: doc.name,
    type: doc.type,
    normalBalance: doc.normalBalance,
    currency: doc.currency,
    debitTotalMinor: doc.debitTotalMinor,
    creditTotalMinor: doc.creditTotalMinor,
    balanceMinor: doc.balanceMinor,
    allowNegativeBalance: doc.allowNegativeBalance,
    status: doc.status,
    version: doc.version,
    createdAt: doc.createdAt.toISOString(),
    updatedAt: doc.updatedAt.toISOString(),
  };
}

/**
 * Ensures collections and unique indexes exist on the tenant DB outside multi-document ACID
 * transactions, preventing DDL catalog conflicts during concurrent transaction execution.
 */
export async function ensureLedgerInfrastructure(tenantConn: Connection): Promise<void> {
  const existingPromise = initializedLedgerConnections.get(tenantConn);
  if (existingPromise !== undefined) {
    return existingPromise;
  }

  const initPromise = (async () => {
    const LedgerAccount = getLedgerAccountModel(tenantConn);
    const JournalEntry = getJournalEntryModel(tenantConn);
    const LedgerLine = getLedgerLineModel(tenantConn);
    const IdempotencyRecord = getIdempotencyRecordModel(tenantConn);

    await Promise.all([
      LedgerAccount.createCollection().catch(() => undefined),
      JournalEntry.createCollection().catch(() => undefined),
      LedgerLine.createCollection().catch(() => undefined),
      IdempotencyRecord.createCollection().catch(() => undefined),
    ]);

    await Promise.all([
      LedgerAccount.createIndexes(),
      JournalEntry.createIndexes(),
      LedgerLine.createIndexes(),
      IdempotencyRecord.createIndexes(),
    ]);
  })();

  initializedLedgerConnections.set(tenantConn, initPromise);
  try {
    await initPromise;
  } catch (err: unknown) {
    initializedLedgerConnections.delete(tenantConn);
    throw err;
  }
}

export async function createLedgerAccount(
  tenantConn: Connection,
  tenantId: string,
  input: CreateLedgerAccountInput
): Promise<LedgerAccountDto> {
  await ensureLedgerInfrastructure(tenantConn);

  const currency = assertValidCurrency(input.currency);
  const code = input.code.trim().toUpperCase();
  const name = input.name.trim();
  const normalBalance = getNormalBalanceForType(input.type);

  const LedgerAccount = getLedgerAccountModel(tenantConn);

  try {
    const account = await LedgerAccount.create({
      tenantId,
      code,
      name,
      type: input.type,
      normalBalance,
      currency,
      debitTotalMinor: 0,
      creditTotalMinor: 0,
      balanceMinor: 0,
      allowNegativeBalance:
        input.allowNegativeBalance ?? getDefaultAllowNegativeBalanceForType(input.type),
      status: 'active',
      version: 0,
    });

    return toLedgerAccountDto(account);
  } catch (err: unknown) {
    if (isDuplicateKeyError(err)) {
      throw new ConflictError(
        `Ledger account with code "${code}" already exists for this tenant`,
        'LEDGER_ACCOUNT_EXISTS'
      );
    }
    throw err;
  }
}

export async function listLedgerAccounts(
  tenantConn: Connection,
  tenantId: string,
  pagination: { page: number; limit: number }
): Promise<{ accounts: LedgerAccountDto[]; total: number; page: number; limit: number }> {
  const LedgerAccount = getLedgerAccountModel(tenantConn);
  const skip = (pagination.page - 1) * pagination.limit;

  const [docs, total] = await Promise.all([
    LedgerAccount.find({ tenantId }).sort({ code: 1 }).skip(skip).limit(pagination.limit),
    LedgerAccount.countDocuments({ tenantId }),
  ]);

  return {
    accounts: docs.map(toLedgerAccountDto),
    total,
    page: pagination.page,
    limit: pagination.limit,
  };
}

export async function getLedgerAccountById(
  tenantConn: Connection,
  tenantId: string,
  accountId: string
): Promise<LedgerAccountDto> {
  if (!Types.ObjectId.isValid(accountId)) {
    throw new ValidationError(`Invalid ledger accountId "${accountId}"`);
  }

  const LedgerAccount = getLedgerAccountModel(tenantConn);
  const doc = await LedgerAccount.findOne({ _id: accountId, tenantId });
  if (doc === null) {
    throw new NotFoundError(`Ledger account "${accountId}" not found`, 'LEDGER_ACCOUNT_NOT_FOUND');
  }

  return toLedgerAccountDto(doc);
}

export async function getTrialBalance(
  tenantConn: Connection,
  tenantId: string,
  currencyFilter?: string
): Promise<TrialBalanceCurrencySummary[]> {
  const LedgerAccount = getLedgerAccountModel(tenantConn);
  const LedgerLine = getLedgerLineModel(tenantConn);

  const normalizedCurrency =
    currencyFilter !== undefined ? assertValidCurrency(currencyFilter) : undefined;

  const accountQuery =
    normalizedCurrency !== undefined
      ? { tenantId, currency: normalizedCurrency }
      : { tenantId };

  const { accounts, lineAgg } = await runInMongoReadSnapshot(
    tenantConn,
    'ledger:trial-balance',
    async (session) => {
      // MongoDB ClientSession transactions forbid parallel operations (Promise.all) on one session
      const snapshotAccounts = await LedgerAccount.find(accountQuery)
        .sort({ currency: 1, code: 1 })
        .session(session);
      const snapshotLineAgg = await LedgerLine.aggregate<{
        _id: { currency: string; direction: EntryDirection };
        totalMinor: unknown;
      }>([
        { $match: accountQuery },
        {
          $group: {
            _id: { currency: '$currency', direction: '$direction' },
            // $toDecimal uses IEEE-754 Decimal128 (34 digits) inside MongoDB to avoid BSON Double overflow
            totalMinor: { $sum: { $toDecimal: '$amountMinor' } },
          },
        },
      ]).session(session);
      return { accounts: snapshotAccounts, lineAgg: snapshotLineAgg };
    }
  );

  const byCurrency = new Map<string, LedgerAccountDocument[]>();
  for (const acct of accounts) {
    const list = byCurrency.get(acct.currency) ?? [];
    list.push(acct);
    byCurrency.set(acct.currency, list);
  }

  const lineTotals = new Map<string, { debit: bigint; credit: bigint }>();
  for (const row of lineAgg) {
    const cur = lineTotals.get(row._id.currency) ?? { debit: 0n, credit: 0n };
    const exactMinor = toBigIntMinor(row.totalMinor, `ledgerLines(${row._id.currency})`);
    if (row._id.direction === 'debit') {
      cur.debit += exactMinor;
    } else {
      cur.credit += exactMinor;
    }
    lineTotals.set(row._id.currency, cur);
  }

  // Include union of account currencies and ledger-line currencies so orphan line totals are surfaced explicitly
  const allCurrencies = Array.from(new Set([...byCurrency.keys(), ...lineTotals.keys()])).sort(
    (a, b) => a.localeCompare(b)
  );

  const summaries: TrialBalanceCurrencySummary[] = [];
  for (const currency of allCurrencies) {
    const currencyAccounts = byCurrency.get(currency) ?? [];
    let totalDebitsBig = 0n;
    let totalCreditsBig = 0n;
    for (const acct of currencyAccounts) {
      totalDebitsBig += toBigIntMinor(acct.debitTotalMinor, `account(${acct.code}).debitTotalMinor`);
      totalCreditsBig += toBigIntMinor(
        acct.creditTotalMinor,
        `account(${acct.code}).creditTotalMinor`
      );
    }
    const lineSummary = lineTotals.get(currency) ?? { debit: 0n, credit: 0n };
    const precisionOverflow =
      totalDebitsBig > MAX_SAFE_BIGINT ||
      totalCreditsBig > MAX_SAFE_BIGINT ||
      lineSummary.debit > MAX_SAFE_BIGINT ||
      lineSummary.credit > MAX_SAFE_BIGINT;

    summaries.push({
      currency,
      accountCount: currencyAccounts.length,
      totalDebitsMinor: toSafeJsonNumberOrNull(totalDebitsBig),
      totalCreditsMinor: toSafeJsonNumberOrNull(totalCreditsBig),
      ledgerLinesDebitMinor: toSafeJsonNumberOrNull(lineSummary.debit),
      ledgerLinesCreditMinor: toSafeJsonNumberOrNull(lineSummary.credit),
      totalDebitsMinorStr: totalDebitsBig.toString(),
      totalCreditsMinorStr: totalCreditsBig.toString(),
      ledgerLinesDebitMinorStr: lineSummary.debit.toString(),
      ledgerLinesCreditMinorStr: lineSummary.credit.toString(),
      precisionOverflow,
      isBalanced:
        totalDebitsBig === totalCreditsBig &&
        lineSummary.debit === lineSummary.credit &&
        totalDebitsBig === lineSummary.debit,
      accounts: currencyAccounts.map(toLedgerAccountDto),
    });
  }

  return summaries;
}
