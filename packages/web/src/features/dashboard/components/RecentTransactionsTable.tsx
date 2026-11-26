import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Copy, Check } from 'lucide-react';
import { Card, CardHeader, CardTitle, CardContent } from '@/components/ui/Card';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { formatCurrency, formatDateTime } from '@/lib/formatters';
import type { Transaction } from '@/types/domain';

interface RecentTransactionsTableProps {
  transactions: Transaction[];
  onSelectTransaction: (tx: Transaction) => void;
}

/**
 * RecentTransactionsTable — Section 5.1 F of LG-UX-REDESIGN-2026-01.
 * High-density financial data table adhering to Stripe × Linear design standards.
 * Features strict column widths, right-aligned currency, tabular numerals,
 * and an automatic mobile card view.
 */
export function RecentTransactionsTable({
  transactions,
  onSelectTransaction,
}: RecentTransactionsTableProps): React.JSX.Element {
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const handleCopyId = (e: React.MouseEvent, id: string) => {
    e.stopPropagation();
    void navigator.clipboard.writeText(id);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1500);
  };

  return (
    <Card className="min-w-0 overflow-hidden">
      <CardHeader className="flex flex-row items-center justify-between pb-3">
        <div>
          <div className="flex items-center gap-2">
            <CardTitle>Recent Settlement Activity</CardTitle>
            <span className="text-[10px] font-mono px-1.5 py-0.5 rounded border border-[var(--lg-border)] bg-[var(--lg-bg-elevated)] text-[var(--lg-text-muted)]">
              Latest 5
            </span>
          </div>
          <p className="text-xs text-[var(--lg-text-muted)] mt-0.5">
            Immutable settlement log recorded across tenant database partitions.
          </p>
        </div>

        <Link
          to="/transactions"
          className="text-xs font-medium text-[var(--lg-accent)] hover:underline inline-flex items-center gap-1 group"
        >
          View all in ledger
          <ArrowRight size={13} className="transition-transform group-hover:translate-x-0.5" />
        </Link>
      </CardHeader>

      <CardContent className="p-0">
        {/* Mobile View (< md screens): Compact card list */}
        <div className="divide-y divide-[var(--lg-border)] md:hidden">
          {transactions.map((tx) => (
            <div
              key={tx.id}
              onClick={() => onSelectTransaction(tx)}
              className="p-3.5 space-y-2 hover:bg-[var(--lg-interactive-hover)] cursor-pointer transition-colors"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="font-semibold text-xs text-[var(--lg-text-primary)] truncate">
                    {tx.tenantName}
                  </p>
                  <p className="text-[11px] text-[var(--lg-text-muted)] truncate">
                    {tx.customerEmail}
                  </p>
                </div>
                <div className="text-right shrink-0">
                  <p className="font-mono font-medium text-xs text-[var(--lg-text-primary)] tabular-nums">
                    {formatCurrency(tx.amount, tx.currency)}
                  </p>
                  <StatusBadge status={tx.status} size="sm" />
                </div>
              </div>

              <div className="flex items-center justify-between text-[11px] pt-1 border-t border-[var(--lg-border-subtle)]">
                <div className="flex items-center gap-1.5 font-mono text-[10px] text-[var(--lg-text-muted)]">
                  <span>{tx.id.substring(0, 14)}…</span>
                  <button
                    type="button"
                    onClick={(e) => handleCopyId(e, tx.id)}
                    className="p-2 sm:p-1.5 text-[var(--lg-text-muted)] hover:text-[var(--lg-text-primary)] transition-colors inline-flex items-center justify-center min-w-[44px] min-h-[44px] sm:min-w-[28px] sm:min-h-[28px]"
                    aria-label="Copy ID"
                  >
                    {copiedId === tx.id ? (
                      <Check size={12} className="text-[var(--lg-success)]" />
                    ) : (
                      <Copy size={12} />
                    )}
                  </button>
                </div>
                <span className="text-[10px] text-[var(--lg-text-muted)] font-mono">
                  {formatDateTime(tx.createdAt)}
                </span>
              </div>
            </div>
          ))}
        </div>

        {/* Desktop View (md+ screens): Professional financial data grid */}
        <div className="hidden md:block overflow-x-auto">
          <table className="w-full text-left text-xs table-fixed min-w-[700px]">
            <colgroup>
              <col style={{ width: '20%' }} />
              <col style={{ width: '28%' }} />
              <col style={{ width: '18%' }} />
              <col style={{ width: '16%' }} />
              <col style={{ width: '18%' }} />
            </colgroup>
            <thead className="bg-[var(--lg-bg-elevated)] border-y border-[var(--lg-border)] text-[11px] text-[var(--lg-text-muted)] uppercase tracking-wider font-medium">
              <tr>
                <th className="py-2.5 px-4 text-left">Transaction ID</th>
                <th className="py-2.5 px-4 text-left">Tenant Partition</th>
                <th className="py-2.5 px-4 pr-6 text-right">Settled Amount</th>
                <th className="py-2.5 pl-4 pr-4 text-left">Status</th>
                <th className="py-2.5 px-4 text-right">Timestamp</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--lg-border)]">
              {transactions.map((tx) => (
                <tr
                  key={tx.id}
                  onClick={() => onSelectTransaction(tx)}
                  className="hover:bg-[var(--lg-interactive-hover)] cursor-pointer transition-colors group"
                >
                  {/* Column 1: Transaction ID with copy */}
                  <td className="py-3 px-4 font-mono text-[11px] text-[var(--lg-text-primary)]">
                    <div className="flex items-center gap-1.5">
                      <span className="truncate">{tx.id.substring(0, 16)}…</span>
                      <button
                        type="button"
                        onClick={(e) => handleCopyId(e, tx.id)}
                        className="opacity-0 group-hover:opacity-100 p-0.5 text-[var(--lg-text-muted)] hover:text-[var(--lg-text-primary)] transition-opacity shrink-0"
                        aria-label="Copy ID"
                      >
                        {copiedId === tx.id ? (
                          <Check size={11} className="text-[var(--lg-success)]" />
                        ) : (
                          <Copy size={11} />
                        )}
                      </button>
                    </div>
                  </td>

                  {/* Column 2: Tenant Partition & Customer */}
                  <td className="py-3 px-4">
                    <p className="font-semibold text-xs text-[var(--lg-text-primary)] truncate">
                      {tx.tenantName}
                    </p>
                    <p className="text-[10px] text-[var(--lg-text-muted)] font-mono truncate">
                      {tx.customerEmail}
                    </p>
                  </td>

                  {/* Column 3: Amount (Right aligned, tabular numerals, with gutter) */}
                  <td className="py-3 px-4 pr-6 text-right font-mono font-medium text-xs text-[var(--lg-text-primary)] tabular-nums">
                    {formatCurrency(tx.amount, tx.currency)}
                  </td>

                  {/* Column 4: Status Badge */}
                  <td className="py-3 pl-4 pr-4">
                    <StatusBadge status={tx.status} size="sm" />
                  </td>

                  {/* Column 5: Timestamp (Right aligned) */}
                  <td className="py-3 px-4 text-right text-[11px] text-[var(--lg-text-muted)] font-mono whitespace-nowrap">
                    {formatDateTime(tx.createdAt)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </CardContent>
    </Card>
  );
}
