import React from 'react';
import { Copy, Check, Clock, AlertCircle } from 'lucide-react';
import { Drawer } from '@/components/ui/Drawer';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { formatCurrency, formatDateTime } from '@/lib/formatters';
import { useToast } from '@/hooks/useToast';
import type { Transaction } from '@/types/domain';

interface TransactionDetailDrawerProps {
  transaction: Transaction | null;
  open: boolean;
  onClose: () => void;
}

export function TransactionDetailDrawer({
  transaction,
  open,
  onClose,
}: TransactionDetailDrawerProps): React.JSX.Element | null {
  const { showToast } = useToast();
  const [copiedId, setCopiedId] = React.useState(false);

  if (!transaction) return null;

  const handleCopyId = () => {
    void navigator.clipboard.writeText(transaction.id);
    setCopiedId(true);
    showToast('Transaction ID copied', { description: transaction.id, type: 'success' });
    setTimeout(() => setCopiedId(false), 2000);
  };

  return (
    <Drawer
      open={open}
      onOpenChange={(isOpen) => !isOpen && onClose()}
      title="Transaction Details"
      description={`Captured on ${formatDateTime(transaction.createdAt)}`}
    >
      {/* Primary financial header */}
      <div className="p-4 rounded-xl border border-[var(--lg-border)] bg-[var(--lg-bg-elevated)] space-y-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <span className="text-xs text-[var(--lg-text-muted)] font-medium">Gross Amount</span>
            <span className="px-2 py-0.5 rounded text-[10px] font-semibold bg-[var(--lg-warning-muted)] text-[var(--lg-warning)] border border-[var(--lg-warning)]/30">
              DEMO RECORD
            </span>
          </div>
          <StatusBadge status={transaction.status} />
        </div>
        <div className="flex items-baseline gap-2">
          <span className="text-3xl font-semibold text-[var(--lg-text-primary)] tabular-nums tracking-tight font-mono">
            {formatCurrency(transaction.amount, transaction.currency)}
          </span>
          <span className="text-xs font-mono text-[var(--lg-text-muted)]">{transaction.currency}</span>
        </div>
        <p className="text-xs text-[var(--lg-text-secondary)]">{transaction.description}</p>
      </div>

      {/* Identifiers & metadata grid */}
      <div className="space-y-3">
        <h4 className="text-xs font-semibold uppercase tracking-wider text-[var(--lg-text-muted)]">
          Identifiers & Routing
        </h4>

        <div className="space-y-2 text-xs">
          <div className="flex items-center justify-between p-2.5 rounded-lg border border-[var(--lg-border)] bg-[var(--lg-bg-surface)]">
            <span className="text-[var(--lg-text-muted)]">Transaction ID</span>
            <div className="flex items-center gap-1.5 font-mono text-[11px] text-[var(--lg-text-primary)]">
              <span>{transaction.id}</span>
              <button
                type="button"
                onClick={handleCopyId}
                aria-label="Copy transaction ID"
                className="p-1 text-[var(--lg-text-muted)] hover:text-[var(--lg-text-primary)] transition-colors cursor-pointer"
              >
                {copiedId ? <Check size={12} className="text-[var(--lg-success)]" /> : <Copy size={12} />}
              </button>
            </div>
          </div>

          <div className="flex items-center justify-between p-2.5 rounded-lg border border-[var(--lg-border)] bg-[var(--lg-bg-surface)]">
            <span className="text-[var(--lg-text-muted)]">Tenant</span>
            <span className="font-medium text-[var(--lg-text-primary)]">{transaction.tenantName}</span>
          </div>

          <div className="flex items-center justify-between p-2.5 rounded-lg border border-[var(--lg-border)] bg-[var(--lg-bg-surface)]">
            <span className="text-[var(--lg-text-muted)]">Tenant Partition ID</span>
            <span className="font-mono text-[11px] text-[var(--lg-text-secondary)]">{transaction.tenantId}</span>
          </div>

          <div className="flex items-center justify-between p-2.5 rounded-lg border border-[var(--lg-border)] bg-[var(--lg-bg-surface)]">
            <span className="text-[var(--lg-text-muted)]">Idempotency Key</span>
            <span className="font-mono text-[11px] text-[var(--lg-text-secondary)]">{transaction.idempotencyKey}</span>
          </div>

          <div className="flex items-center justify-between p-2.5 rounded-lg border border-[var(--lg-border)] bg-[var(--lg-bg-surface)]">
            <span className="text-[var(--lg-text-muted)]">Payment Instrument</span>
            <span className="text-[var(--lg-text-primary)] font-medium">{transaction.paymentMethod}</span>
          </div>

          <div className="flex items-center justify-between p-2.5 rounded-lg border border-[var(--lg-border)] bg-[var(--lg-bg-surface)]">
            <span className="text-[var(--lg-text-muted)]">Execution Latency</span>
            <span className="font-mono text-[var(--lg-text-primary)] flex items-center gap-1">
              <Clock size={12} className="text-[var(--lg-text-muted)]" />
              {transaction.processingTimeMs} ms
            </span>
          </div>
        </div>
      </div>

      {/* Failure reason if failed */}
      {transaction.failureReason && (
        <div className="p-3.5 rounded-xl border border-[var(--lg-error)]/30 bg-[var(--lg-error-muted)] space-y-1">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--lg-error)]">
            <AlertCircle size={14} />
            Execution Failure
          </div>
          <p className="text-xs text-[var(--lg-error)]/90 leading-relaxed font-mono">
            {transaction.failureReason}
          </p>
        </div>
      )}

      {/* Double-entry Ledger Breakdown */}
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <h4 className="text-xs font-semibold uppercase tracking-wider text-[var(--lg-text-muted)]">
            Ledger Journal Entries (Demo)
          </h4>
          <span className="text-[10px] text-[var(--lg-text-muted)] font-mono flex items-center gap-1">
            Simulated Accounting Pair
          </span>
        </div>

        {transaction.ledgerEntries.length > 0 ? (
          <div className="rounded-lg border border-[var(--lg-border)] overflow-hidden text-xs">
            <table className="w-full text-left">
              <thead className="bg-[var(--lg-bg-elevated)] border-b border-[var(--lg-border)] text-[11px] text-[var(--lg-text-muted)] font-medium">
                <tr>
                  <th className="py-2 px-3">Account</th>
                  <th className="py-2 px-3">Type</th>
                  <th className="py-2 px-3 text-right">Debit</th>
                  <th className="py-2 px-3 text-right">Credit</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--lg-border)]">
                {transaction.ledgerEntries.map((entry, idx) => (
                  <tr key={idx} className="font-mono text-[11px]">
                    <td className="py-2.5 px-3 text-[var(--lg-text-primary)]">{entry.account}</td>
                    <td className="py-2.5 px-3 uppercase text-[10px] text-[var(--lg-text-muted)]">
                      {entry.type}
                    </td>
                    <td className="py-2.5 px-3 text-right text-[var(--lg-text-primary)]">
                      {entry.type === 'debit' ? formatCurrency(entry.amount, entry.currency) : '—'}
                    </td>
                    <td className="py-2.5 px-3 text-right text-[var(--lg-text-primary)]">
                      {entry.type === 'credit' ? formatCurrency(entry.amount, entry.currency) : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="text-xs text-[var(--lg-text-muted)] italic">
            No journal entries recorded for non-settled transaction.
          </p>
        )}
      </div>

      {/* Raw Metadata JSON */}
      <div className="space-y-2">
        <h4 className="text-xs font-semibold uppercase tracking-wider text-[var(--lg-text-muted)]">
          Processing Metadata (Simulated Payload)
        </h4>
        <pre className="p-3 rounded-lg border border-[var(--lg-border)] bg-[var(--lg-bg-app)] text-[11px] font-mono text-[var(--lg-text-secondary)] overflow-x-auto">
          {JSON.stringify(transaction.metadata, null, 2)}
        </pre>
      </div>
    </Drawer>
  );
}
