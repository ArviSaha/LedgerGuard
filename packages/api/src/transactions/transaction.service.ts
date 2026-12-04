import { type ClientSession, type Connection, Types } from 'mongoose';
import {
  runInMongoTransaction,
  type TransactionAttemptContext,
} from '../database/transaction-runner.js';
import { DEFAULT_IDEMPOTENCY_PENDING_LEASE_MS } from '../idempotency/idempotency.policy.js';
import { executeIdempotentOperation } from '../idempotency/idempotency.service.js';
import { getJournalEntryModel, type JournalEntryDocument } from '../ledger/journal-entry.model.js';
import { getLedgerAccountModel } from '../ledger/ledger-account.model.js';
import { getLedgerLineModel, type EntryDirection, type LedgerLineDocument } from '../ledger/ledger-line.model.js';
import {
  computeNormalBalanceDelta,
  ensureLedgerInfrastructure,
  validateBalancedJournalInput,
  type JournalLineInput,
} from '../ledger/ledger.service.js';
import type { DistributedLockManager } from '../redis/distributed-lock.js';
import type { TenantDocument } from '../tenants/tenant.model.js';
import {
  type AppError,
  ConflictError,
  NotFoundError,
  ValidationError,
} from '../utils/errors.js';
import type { Logger } from '../utils/logger.js';

export interface LedgerLineDto {
  id: string;
  lineIndex: number;
  accountId: string;
  accountCode: string;
  direction: EntryDirection;
  amountMinor: number;
  currency: string;
  isReversal: boolean;
  reversesLineId: string | null;
}

export interface TransactionDto {
  id: string;
  tenantId: string;
  reference: string;
  description: string;
  journalType: 'standard' | 'reversal';
  status: 'posted';
  currency: string;
  totalDebitMinor: number;
  totalCreditMinor: number;
  lineCount: number;
  reversesJournalId: string | null;
  reversedByJournalId: string | null;
  reversalReason: string | null;
  createdByUserId: string;
  idempotencyKey: string;
  postedAt: string;
  lines: LedgerLineDto[];
}

export interface PostTransactionInput {
  reference: string;
  description: string;
  currency: string;
  lines: JournalLineInput[];
}

export interface PostTransactionResult {
  replayed: boolean;
  statusCode: number;
  body: {
    transaction: TransactionDto;
  };
}

/**
 * Maps known MongoDB E11000 duplicate-key violations on financial collections to explicit
 * domain-level 409 ConflictError responses without masking unrelated database errors.
 */
export function mapKnownFinancialDuplicateKeyError(err: unknown): AppError | null {
  if (typeof err !== 'object' || err === null) {
    return null;
  }
  const candidate = err as {
    code?: unknown;
    keyPattern?: Record<string, unknown>;
    message?: unknown;
  };
  if (candidate.code !== 11000) {
    return null;
  }

  const keyNames =
    candidate.keyPattern !== undefined && typeof candidate.keyPattern === 'object'
      ? Object.keys(candidate.keyPattern)
      : [];
  const message = typeof candidate.message === 'string' ? candidate.message : '';

  if (keyNames.includes('reversesJournalId') || message.includes('reversesJournalId')) {
    return new ConflictError(
      'Journal entry has already been reversed',
      'JOURNAL_ALREADY_REVERSED'
    );
  }

  if (
    (keyNames.includes('idempotencyKey') && keyNames.includes('journalType')) ||
    message.includes('idempotencyKey_1_journalType_1')
  ) {
    return new ConflictError(
      'A financial operation with this Idempotency-Key has already been committed',
      'DUPLICATE_FINANCIAL_OPERATION'
    );
  }

  if (
    (keyNames.includes('journalEntryId') && keyNames.includes('lineIndex')) ||
    message.includes('journalEntryId_1_lineIndex_1')
  ) {
    return new ConflictError(
      'Duplicate ledger line index encountered for journal entry',
      'DUPLICATE_LEDGER_LINE'
    );
  }

  return null;
}

function toLineDto(doc: LedgerLineDocument): LedgerLineDto {
  return {
    id: doc._id.toString(),
    lineIndex: doc.lineIndex,
    accountId: doc.accountId.toString(),
    accountCode: doc.accountCode,
    direction: doc.direction,
    amountMinor: doc.amountMinor,
    currency: doc.currency,
    isReversal: doc.isReversal,
    reversesLineId: doc.reversesLineId !== null ? doc.reversesLineId.toString() : null,
  };
}

function toTransactionDto(
  journal: JournalEntryDocument,
  lines: LedgerLineDocument[],
  reversedByJournalId: string | null = null
): TransactionDto {
  return {
    id: journal._id.toString(),
    tenantId: journal.tenantId,
    reference: journal.reference,
    description: journal.description,
    journalType: journal.journalType,
    status: journal.status,
    currency: journal.currency,
    totalDebitMinor: journal.totalDebitMinor,
    totalCreditMinor: journal.totalCreditMinor,
    lineCount: journal.lineCount,
    reversesJournalId:
      journal.reversesJournalId !== null ? journal.reversesJournalId.toString() : null,
    reversedByJournalId,
    reversalReason: journal.reversalReason,
    createdByUserId: journal.createdByUserId,
    idempotencyKey: journal.idempotencyKey,
    postedAt: journal.postedAt.toISOString(),
    lines: lines.map(toLineDto),
  };
}

/**
 * Applies multi-line accounting updates across LedgerAccount documents inside an active ACID session.
 */
async function applyAccountMutationsInSession(params: {
  tenantConn: Connection;
  tenantId: string;
  currency: string;
  lines: Array<{ accountId: Types.ObjectId; direction: EntryDirection; amountMinor: number }>;
  session: ClientSession;
  txContext: TransactionAttemptContext;
}): Promise<Map<string, string>> {
  const { tenantConn, tenantId, currency, lines, session, txContext } = params;
  const LedgerAccount = getLedgerAccountModel(tenantConn);

  txContext.assertWithinDeadline('account_lookup');
  const lookupRemainingMs = txContext.remainingTimeMs();
  const uniqueAccountIds = Array.from(new Set(lines.map((l) => l.accountId.toString())));
  const accountsQuery = LedgerAccount.find({
    _id: { $in: uniqueAccountIds.map((id) => new Types.ObjectId(id)) },
    tenantId,
  }).session(session);
  if (lookupRemainingMs !== null) {
    accountsQuery.maxTimeMS(Math.max(1, lookupRemainingMs));
  }
  const accounts = await accountsQuery;

  const accountMap = new Map(accounts.map((a) => [a._id.toString(), a]));

  for (const accountId of uniqueAccountIds) {
    const acct = accountMap.get(accountId);
    if (acct === undefined) {
      throw new NotFoundError(
        `Ledger account "${accountId}" not found for tenant`,
        'LEDGER_ACCOUNT_NOT_FOUND'
      );
    }
    if (acct.status !== 'active') {
      throw new ConflictError(
        `Ledger account "${acct.code}" is not active (status=${acct.status})`,
        'LEDGER_ACCOUNT_INACTIVE'
      );
    }
    if (acct.currency !== currency) {
      throw new ValidationError(
        `Currency mismatch: journal is "${currency}" but account "${acct.code}" is "${acct.currency}"`
      );
    }
  }

  // Aggregate per-account integer deltas deterministically before updating DB documents
  const accountCodeMap = new Map<string, string>();
  const deltas = new Map<
    string,
    { debitAdd: number; creditAdd: number; balanceDelta: number }
  >();

  for (const line of lines) {
    const idStr = line.accountId.toString();
    const acct = accountMap.get(idStr)!;
    accountCodeMap.set(idStr, acct.code);

    const existingDelta = deltas.get(idStr) ?? { debitAdd: 0, creditAdd: 0, balanceDelta: 0 };
    if (line.direction === 'debit') {
      existingDelta.debitAdd += line.amountMinor;
    } else {
      existingDelta.creditAdd += line.amountMinor;
    }
    existingDelta.balanceDelta += computeNormalBalanceDelta(
      acct.normalBalance,
      line.direction,
      line.amountMinor
    );
    deltas.set(idStr, existingDelta);
  }

  for (const [idStr, delta] of deltas.entries()) {
    txContext.assertWithinDeadline('account_mutation');
    const acct = accountMap.get(idStr)!;
    const nextDebit = acct.debitTotalMinor + delta.debitAdd;
    const nextCredit = acct.creditTotalMinor + delta.creditAdd;
    const nextBalance = acct.balanceMinor + delta.balanceDelta;

    if (
      !Number.isSafeInteger(nextDebit) ||
      !Number.isSafeInteger(nextCredit) ||
      !Number.isSafeInteger(nextBalance)
    ) {
      throw new ValidationError(`Integer minor-unit overflow updating account "${acct.code}"`);
    }

    if (!acct.allowNegativeBalance && nextBalance < 0) {
      throw new ConflictError(
        `Insufficient balance in ledger account "${acct.code}"`,
        'INSUFFICIENT_FUNDS'
      );
    }

    const updateRemainingMs = txContext.remainingTimeMs();
    const updated = await LedgerAccount.findOneAndUpdate(
      { _id: acct._id, tenantId, version: acct.version },
      {
        $set: {
          debitTotalMinor: nextDebit,
          creditTotalMinor: nextCredit,
          balanceMinor: nextBalance,
          version: acct.version + 1,
        },
      },
      {
        session,
        new: true,
        ...(updateRemainingMs !== null ? { maxTimeMS: Math.max(1, updateRemainingMs) } : {}),
      }
    );

    if (updated === null) {
      throw new ConflictError(
        `Concurrent modification conflict detected on ledger account "${acct.code}"`,
        'LEDGER_OPTIMISTIC_LOCK_CONFLICT'
      );
    }
  }

  return accountCodeMap;
}

/**
 * Posts a balanced double-entry journal inside a Redis-coordinated, idempotent MongoDB ACID transaction.
 */
export async function postTransaction(params: {
  tenant: TenantDocument;
  tenantConn: Connection;
  actorUserId: string;
  idempotencyKey: string;
  input: PostTransactionInput;
  lockManager: DistributedLockManager;
  lockTtlMs?: number;
  pendingLeaseMs?: number;
  transactionTimeoutMs?: number;
  acquireTimeoutMs?: number;
  logger?: Logger;
  beforeCommitHook?: (session: ClientSession) => Promise<void>;
  beforeFinalizeForTest?: () => Promise<void>;
  beforeHeartbeatUpdateForTest?: (attempt: number) => Promise<void>;
}): Promise<PostTransactionResult> {
  const {
    tenant,
    tenantConn,
    actorUserId,
    idempotencyKey,
    input,
    lockManager,
    lockTtlMs = 10_000,
    pendingLeaseMs = DEFAULT_IDEMPOTENCY_PENDING_LEASE_MS,
    transactionTimeoutMs,
    acquireTimeoutMs = 15_000,
    logger,
    beforeCommitHook,
    beforeFinalizeForTest,
    beforeHeartbeatUpdateForTest,
  } = params;

  const tenantId = tenant._id.toString();
  const reference = input.reference.trim();
  const description = input.description.trim();
  if (reference.length === 0 || description.length === 0) {
    throw new ValidationError('Transaction reference and description cannot be empty');
  }

  // Validate structural integrity and exact debit == credit balance before acquiring DB/lock claims
  const summary = validateBalancedJournalInput(input.lines, input.currency);

  await ensureLedgerInfrastructure(tenantConn);

  return executeIdempotentOperation<{ transaction: TransactionDto }>({
    tenantConn,
    tenantId,
    scope: 'transaction:post',
    idempotencyKey,
    payloadForHash: {
      reference,
      description,
      currency: summary.currency,
      lines: summary.lines,
    },
    lockManager,
    lockTtlMs,
    pendingLeaseMs,
    transactionTimeoutMs,
    acquireTimeoutMs,
    logger,
    beforeFinalizeForTest,
    beforeHeartbeatUpdateForTest,
    execute: async ({
      idempotencyLease,
      idempotencySignal,
      transactionTimeoutMs: attemptTimeoutMs,
      transactionLifecycle,
      assertClaimActive,
      finalizeInSession,
    }) => {
      const accountIds = summary.lines.map((l) => l.accountId);

      // Acquire deadlock-free sorted Redis locks across all touched accounts
      return lockManager.withOrderedLocks(
        {
          tenantId,
          scope: 'ledger_acct',
          resourceIds: accountIds,
          ttlMs: lockTtlMs,
          acquireTimeoutMs,
        },
        async (accountLeases) => {
          // Verify both idempotency and account locks before starting DB work
          await idempotencyLease.assertValid();
          await Promise.all(accountLeases.map((l) => l.assertValid()));

          const combinedSignal = AbortSignal.any([
            idempotencySignal,
            ...accountLeases.map((l) => l.signal),
          ]);

          const createdDto = await runInMongoTransaction(
            tenantConn,
            'transaction:post',
            async (session, txContext) => {
              try {
                txContext.assertWithinDeadline('claim_verification');
                await assertClaimActive();
                await Promise.all(accountLeases.map((l) => l.assertValid()));

                const typedLines = summary.lines.map((l) => ({
                  accountId: new Types.ObjectId(l.accountId),
                  direction: l.direction,
                  amountMinor: l.amountMinor,
                }));

                const accountCodeMap = await applyAccountMutationsInSession({
                  tenantConn,
                  tenantId,
                  currency: summary.currency,
                  lines: typedLines,
                  session,
                  txContext,
                });

                txContext.assertWithinDeadline('journal_create');

                const JournalEntry = getJournalEntryModel(tenantConn);
                const LedgerLine = getLedgerLineModel(tenantConn);

                const [journal] = await JournalEntry.create(
                  [
                    {
                      tenantId,
                      reference,
                      description,
                      journalType: 'standard',
                      status: 'posted',
                      currency: summary.currency,
                      totalDebitMinor: summary.totalDebitMinor,
                      totalCreditMinor: summary.totalCreditMinor,
                      lineCount: typedLines.length,
                      reversesJournalId: null,
                      reversalReason: null,
                      createdByUserId: actorUserId,
                      idempotencyKey: idempotencyKey.trim(),
                      postedAt: new Date(),
                    },
                  ],
                  { session }
                );

                if (journal === undefined) {
                  throw new Error('Failed to insert JournalEntry document');
                }

                txContext.assertWithinDeadline('ledger_lines_insert');

                const insertedLines = await LedgerLine.insertMany(
                  typedLines.map((line, index) => ({
                    tenantId,
                    journalEntryId: journal._id,
                    lineIndex: index,
                    accountId: line.accountId,
                    accountCode: accountCodeMap.get(line.accountId.toString()) ?? 'UNKNOWN',
                    direction: line.direction,
                    amountMinor: line.amountMinor,
                    currency: summary.currency,
                    isReversal: false,
                    reversesLineId: null,
                  })),
                  { session, ordered: true }
                );

                const transactionDto = toTransactionDto(journal, insertedLines, null);

                if (beforeCommitHook !== undefined) {
                  await beforeCommitHook(session);
                }

                // Ensure timed-out or displaced owners cannot finalize commit
                txContext.assertWithinDeadline('pre_finalize');
                await idempotencyLease.assertValid();
                await Promise.all(accountLeases.map((l) => l.assertValid()));

                await finalizeInSession(
                  session,
                  201,
                  { transaction: transactionDto },
                  journal._id.toString()
                );

                return transactionDto;
              } catch (err: unknown) {
                const mappedConflict = mapKnownFinancialDuplicateKeyError(err);
                if (mappedConflict !== null) {
                  throw mappedConflict;
                }
                throw err;
              }
            },
            {
              logger,
              abortSignal: combinedSignal,
              attemptTimeoutMs,
              ...transactionLifecycle,
            }
          );

          return {
            statusCode: 201,
            body: { transaction: createdDto },
          };
        }
      );
    },
  });
}

/**
 * Issues a compensating double-entry reversal journal atomically while preserving the original
 * posted journal and ledger lines completely unchanged.
 */
export async function reverseTransaction(params: {
  tenant: TenantDocument;
  tenantConn: Connection;
  actorUserId: string;
  idempotencyKey: string;
  journalId: string;
  reason: string;
  lockManager: DistributedLockManager;
  lockTtlMs?: number;
  pendingLeaseMs?: number;
  transactionTimeoutMs?: number;
  acquireTimeoutMs?: number;
  logger?: Logger;
  beforeCommitHook?: (session: ClientSession) => Promise<void>;
  skipDuplicateReversalPrecheckForTest?: boolean;
}): Promise<PostTransactionResult> {
  const {
    tenant,
    tenantConn,
    actorUserId,
    idempotencyKey,
    journalId,
    reason,
    lockManager,
    lockTtlMs = 10_000,
    pendingLeaseMs = DEFAULT_IDEMPOTENCY_PENDING_LEASE_MS,
    transactionTimeoutMs,
    acquireTimeoutMs = 15_000,
    logger,
    beforeCommitHook,
    skipDuplicateReversalPrecheckForTest = false,
  } = params;

  if (!Types.ObjectId.isValid(journalId)) {
    throw new ValidationError(`Invalid journalId "${journalId}"`);
  }
  const normalizedReason = reason.trim();
  if (normalizedReason.length < 3 || normalizedReason.length > 500) {
    throw new ValidationError('Reversal reason must be between 3 and 500 characters');
  }

  const tenantId = tenant._id.toString();
  await ensureLedgerInfrastructure(tenantConn);

  const JournalEntry = getJournalEntryModel(tenantConn);
  const LedgerLine = getLedgerLineModel(tenantConn);

  const original = await JournalEntry.findOne({ _id: journalId, tenantId });
  if (original === null) {
    throw new NotFoundError(`Journal "${journalId}" not found for tenant`, 'JOURNAL_NOT_FOUND');
  }
  if (original.journalType === 'reversal') {
    throw new ConflictError('A reversal journal cannot itself be reversed', 'REVERSAL_NOT_ALLOWED');
  }

  const originalLines = await LedgerLine.find({
    tenantId,
    journalEntryId: original._id,
  }).sort({ lineIndex: 1 });

  if (originalLines.length < 2) {
    throw new ConflictError(
      `Original journal "${journalId}" has incomplete ledger lines`,
      'CORRUPT_JOURNAL_STATE'
    );
  }

  return executeIdempotentOperation<{ transaction: TransactionDto }>({
    tenantConn,
    tenantId,
    scope: 'transaction:reverse',
    idempotencyKey,
    payloadForHash: {
      journalId,
      reason: normalizedReason,
    },
    lockManager,
    lockTtlMs,
    pendingLeaseMs,
    transactionTimeoutMs,
    acquireTimeoutMs,
    logger,
    execute: async ({
      idempotencyLease,
      idempotencySignal,
      transactionTimeoutMs: attemptTimeoutMs,
      transactionLifecycle,
      assertClaimActive,
      finalizeInSession,
    }) => {
      const resourceIds = [
        `journal_${original._id.toString()}`,
        ...originalLines.map((l) => l.accountId.toString()),
      ];

      return lockManager.withOrderedLocks(
        {
          tenantId,
          scope: 'ledger_rev',
          resourceIds,
          ttlMs: lockTtlMs,
          acquireTimeoutMs,
        },
        async (accountLeases) => {
          await idempotencyLease.assertValid();
          await Promise.all(accountLeases.map((l) => l.assertValid()));

          const combinedSignal = AbortSignal.any([
            idempotencySignal,
            ...accountLeases.map((l) => l.signal),
          ]);

          const reversalDto = await runInMongoTransaction(
            tenantConn,
            'transaction:reverse',
            async (session, txContext) => {
              try {
                txContext.assertWithinDeadline('claim_verification');
                await assertClaimActive();
                await Promise.all(accountLeases.map((l) => l.assertValid()));

                if (!skipDuplicateReversalPrecheckForTest) {
                  const existingReversalQuery = JournalEntry.findOne({
                    tenantId,
                    reversesJournalId: original._id,
                  }).session(session);
                  const lookupRemainingMs = txContext.remainingTimeMs();
                  if (lookupRemainingMs !== null) {
                    existingReversalQuery.maxTimeMS(Math.max(1, lookupRemainingMs));
                  }
                  const existingReversal = await existingReversalQuery;

                  if (existingReversal !== null) {
                    throw new ConflictError(
                      `Journal "${journalId}" has already been reversed by "${existingReversal._id.toString()}"`,
                      'JOURNAL_ALREADY_REVERSED'
                    );
                  }
                }

                const invertedLines: Array<{
                  accountId: Types.ObjectId;
                  direction: EntryDirection;
                  amountMinor: number;
                  reversesLineId: Types.ObjectId;
                }> = originalLines.map((line) => ({
                  accountId: line.accountId,
                  direction: line.direction === 'debit' ? 'credit' : 'debit',
                  amountMinor: line.amountMinor,
                  reversesLineId: line._id,
                }));

                const accountCodeMap = await applyAccountMutationsInSession({
                  tenantConn,
                  tenantId,
                  currency: original.currency,
                  lines: invertedLines,
                  session,
                  txContext,
                });

                txContext.assertWithinDeadline('journal_create');

                const [reversalJournal] = await JournalEntry.create(
                  [
                    {
                      tenantId,
                      reference: `REV-${original.reference}`.slice(0, 120),
                      description: `Reversal of ${original.reference}: ${normalizedReason}`.slice(
                        0,
                        500
                      ),
                      journalType: 'reversal',
                      status: 'posted',
                      currency: original.currency,
                      totalDebitMinor: original.totalCreditMinor,
                      totalCreditMinor: original.totalDebitMinor,
                      lineCount: invertedLines.length,
                      reversesJournalId: original._id,
                      reversalReason: normalizedReason,
                      createdByUserId: actorUserId,
                      idempotencyKey: idempotencyKey.trim(),
                      postedAt: new Date(),
                    },
                  ],
                  { session }
                );

                if (reversalJournal === undefined) {
                  throw new Error('Failed to create reversal JournalEntry document');
                }

                txContext.assertWithinDeadline('ledger_lines_insert');

                const insertedLines = await LedgerLine.insertMany(
                  invertedLines.map((line, index) => ({
                    tenantId,
                    journalEntryId: reversalJournal._id,
                    lineIndex: index,
                    accountId: line.accountId,
                    accountCode: accountCodeMap.get(line.accountId.toString()) ?? 'UNKNOWN',
                    direction: line.direction,
                    amountMinor: line.amountMinor,
                    currency: original.currency,
                    isReversal: true,
                    reversesLineId: line.reversesLineId,
                  })),
                  { session, ordered: true }
                );

                const dto = toTransactionDto(reversalJournal, insertedLines, null);

                if (beforeCommitHook !== undefined) {
                  await beforeCommitHook(session);
                }

                txContext.assertWithinDeadline('pre_finalize');
                await idempotencyLease.assertValid();
                await Promise.all(accountLeases.map((l) => l.assertValid()));
                await finalizeInSession(
                  session,
                  201,
                  { transaction: dto },
                  reversalJournal._id.toString()
                );

                return dto;
              } catch (err: unknown) {
                const mappedConflict = mapKnownFinancialDuplicateKeyError(err);
                if (mappedConflict !== null) {
                  throw mappedConflict;
                }
                throw err;
              }
            },
            {
              logger,
              abortSignal: combinedSignal,
              attemptTimeoutMs,
              ...transactionLifecycle,
            }
          );

          return {
            statusCode: 201,
            body: { transaction: reversalDto },
          };
        }
      );
    },
  });
}

export async function listTransactions(
  tenantConn: Connection,
  tenantId: string,
  pagination: { page: number; limit: number }
): Promise<{ transactions: TransactionDto[]; total: number; page: number; limit: number }> {
  const JournalEntry = getJournalEntryModel(tenantConn);
  const LedgerLine = getLedgerLineModel(tenantConn);

  const skip = (pagination.page - 1) * pagination.limit;
  const [journals, total] = await Promise.all([
    JournalEntry.find({ tenantId }).sort({ postedAt: -1, _id: -1 }).skip(skip).limit(pagination.limit),
    JournalEntry.countDocuments({ tenantId }),
  ]);

  if (journals.length === 0) {
    return { transactions: [], total, page: pagination.page, limit: pagination.limit };
  }

  const journalIds = journals.map((j) => j._id);
  const [allLines, reversals] = await Promise.all([
    LedgerLine.find({ tenantId, journalEntryId: { $in: journalIds } }).sort({ lineIndex: 1 }),
    JournalEntry.find({ tenantId, reversesJournalId: { $in: journalIds } }),
  ]);

  const linesByJournal = new Map<string, LedgerLineDocument[]>();
  for (const line of allLines) {
    const key = line.journalEntryId.toString();
    const list = linesByJournal.get(key) ?? [];
    list.push(line);
    linesByJournal.set(key, list);
  }

  const reversedByMap = new Map<string, string>();
  for (const rev of reversals) {
    if (rev.reversesJournalId !== null) {
      reversedByMap.set(rev.reversesJournalId.toString(), rev._id.toString());
    }
  }

  return {
    transactions: journals.map((journal) => {
      const id = journal._id.toString();
      return toTransactionDto(journal, linesByJournal.get(id) ?? [], reversedByMap.get(id) ?? null);
    }),
    total,
    page: pagination.page,
    limit: pagination.limit,
  };
}

export async function getTransactionById(
  tenantConn: Connection,
  tenantId: string,
  journalId: string
): Promise<TransactionDto> {
  if (!Types.ObjectId.isValid(journalId)) {
    throw new ValidationError(`Invalid journalId "${journalId}"`);
  }

  const JournalEntry = getJournalEntryModel(tenantConn);
  const LedgerLine = getLedgerLineModel(tenantConn);

  const journal = await JournalEntry.findOne({ _id: journalId, tenantId });
  if (journal === null) {
    throw new NotFoundError(`Journal "${journalId}" not found for tenant`, 'JOURNAL_NOT_FOUND');
  }

  const [lines, reversal] = await Promise.all([
    LedgerLine.find({ tenantId, journalEntryId: journal._id }).sort({ lineIndex: 1 }),
    JournalEntry.findOne({ tenantId, reversesJournalId: journal._id }),
  ]);

  return toTransactionDto(
    journal,
    lines,
    reversal !== null ? reversal._id.toString() : null
  );
}
