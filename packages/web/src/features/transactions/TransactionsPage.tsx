import React, { useState, useMemo, useEffect } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Search,
  ChevronLeft,
  ChevronRight,
  Copy,
  Check,
  Download,
  ArrowUpDown,
  Filter,
} from 'lucide-react';
import { Card, CardContent } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { TransactionDetailDrawer } from './TransactionDetailDrawer';
import { financeService } from '@/services/financeService';
import { formatCurrency, formatDateTime } from '@/lib/formatters';
import { useToast } from '@/hooks/useToast';
import type { Transaction, TransactionStatus } from '@/types/domain';

export default function TransactionsPage(): React.JSX.Element {
  const { showToast } = useToast();

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<TransactionStatus | 'all'>('all');
  const [tenantFilter, setTenantFilter] = useState<string>('all');
  const [page, setPage] = useState(1);
  const [pageSize] = useState(10);
  const [sortBy, setSortBy] = useState<'createdAt' | 'amount'>('createdAt');
  const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>('desc');
  const [selectedTx, setSelectedTx] = useState<Transaction | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const [searchParams] = useSearchParams();
  const inspectId = searchParams.get('inspect');

  useEffect(() => {
    if (inspectId) {
      const tx = financeService.getTransactionById(inspectId);
      if (tx) setSelectedTx(tx);
    }
  }, [inspectId]);

  const tenants = useMemo(() => financeService.getTenants(), []);

  const result = useMemo(() => {
    return financeService.getTransactions({
      search,
      status: statusFilter,
      tenantId: tenantFilter,
      page,
      pageSize,
      sortBy,
      sortOrder,
    });
  }, [search, statusFilter, tenantFilter, page, pageSize, sortBy, sortOrder]);

  const handleCopyId = (e: React.MouseEvent, id: string) => {
    e.stopPropagation();
    void navigator.clipboard.writeText(id);
    setCopiedId(id);
    showToast('Copied to clipboard', { description: id, type: 'success' });
    setTimeout(() => setCopiedId(null), 1500);
  };

  const handleExportCsv = () => {
    showToast('Export initiated', {
      description: `Exporting ${result.total} transactions to CSV`,
      type: 'info',
    });
  };

  const toggleSort = (field: 'createdAt' | 'amount') => {
    if (sortBy === field) {
      setSortOrder((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortBy(field);
      setSortOrder('desc');
    }
  };

  return (
    <div className="space-y-6 w-full max-w-full min-w-0">
      {/* ── Page Header ── */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pb-2 border-b border-[var(--lg-border)]">
        <div>
          <h2 className="text-xl sm:text-2xl font-semibold text-[var(--lg-text-primary)] tracking-tight">
            Transaction Ledger
          </h2>
          <p className="text-xs text-[var(--lg-text-muted)] mt-0.5">
            Simulated immutable settlement log across isolated tenant database partitions (Demo Data).
          </p>
        </div>

        <div className="flex items-center gap-2">
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-[var(--lg-warning)]/30 bg-[var(--lg-warning-muted)] text-[11px] font-medium text-[var(--lg-warning)]">
            <span className="w-1.5 h-1.5 rounded-full bg-[var(--lg-warning)]" />
            DEMO LEDGER
          </span>
          <Button variant="outline" size="sm" onClick={handleExportCsv} className="h-8">
            <Download size={13} className="mr-1.5" />
            Export CSV
          </Button>
        </div>
      </div>

      {/* ── Filter & Search Bar ── */}
      <Card elevated>
        <CardContent className="p-3.5 space-y-3">
          <div className="flex flex-col md:flex-row gap-3">
            {/* Search Input */}
            <div className="flex-1">
              <Input
                placeholder="Search transaction ID, customer, amount..."
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setPage(1);
                }}
                leadingIcon={<Search size={14} />}
                className="h-8 text-xs bg-[var(--lg-bg-surface)]"
              />
            </div>

            {/* Tenant Filter */}
            <div className="flex items-center gap-2">
              <label htmlFor="tenant-select" className="sr-only">
                Filter by Tenant
              </label>
              <select
                id="tenant-select"
                value={tenantFilter}
                onChange={(e) => {
                  setTenantFilter(e.target.value);
                  setPage(1);
                }}
                className="h-8 px-2.5 rounded-lg border border-[var(--lg-border)] bg-[var(--lg-bg-surface)] text-xs text-[var(--lg-text-primary)] outline-none focus:border-[var(--lg-accent)] cursor-pointer"
              >
                <option value="all">All Tenants</option>
                {tenants.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Status Pill Tabs */}
          <div className="flex items-center gap-1.5 overflow-x-auto pb-1 text-xs max-w-full">
            <span className="text-[11px] text-[var(--lg-text-muted)] mr-1 flex items-center gap-1 shrink-0">
              <Filter size={11} />
              Status:
            </span>
            {(['all', 'succeeded', 'pending', 'failed', 'refunded'] as const).map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => {
                  setStatusFilter(st);
                  setPage(1);
                }}
                className={`px-2.5 py-1 rounded-md text-xs font-medium capitalize transition-colors cursor-pointer shrink-0 ${
                  statusFilter === st
                    ? 'bg-[var(--lg-accent)] text-white'
                    : 'bg-[var(--lg-bg-surface)] text-[var(--lg-text-secondary)] border border-[var(--lg-border)] hover:text-[var(--lg-text-primary)]'
                }`}
              >
                {st}
              </button>
            ))}
          </div>
        </CardContent>
      </Card>

      {/* ── Transaction List & Table ── */}
      <Card>
        <CardContent className="p-0">
          {/* Mobile Card List (sm / mobile screens) */}
          <div className="divide-y divide-[var(--lg-border)] md:hidden">
            {result.data.length > 0 ? (
              result.data.map((tx) => (
                <div
                  key={tx.id}
                  onClick={() => setSelectedTx(tx)}
                  className="p-4 space-y-2.5 hover:bg-[var(--lg-interactive-hover)] cursor-pointer transition-colors"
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
                        className="p-0.5 text-[var(--lg-text-muted)] hover:text-[var(--lg-text-primary)] transition-colors"
                        aria-label="Copy ID"
                      >
                        {copiedId === tx.id ? (
                          <Check size={11} className="text-[var(--lg-success)]" />
                        ) : (
                          <Copy size={11} />
                        )}
                      </button>
                    </div>
                    <span className="text-[10px] text-[var(--lg-text-muted)] font-mono">
                      {formatDateTime(tx.createdAt)}
                    </span>
                  </div>
                </div>
              ))
            ) : (
              <div className="py-12 text-center text-xs text-[var(--lg-text-muted)]">
                No transactions found matching the filter criteria.
              </div>
            )}
          </div>

          {/* Desktop Table (md+ screens) */}
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-left text-xs min-w-[820px] table-fixed">
              <colgroup>
                <col style={{ width: '22%' }} />
                <col style={{ width: '22%' }} />
                <col style={{ width: '16%' }} />
                <col style={{ width: '14%' }} />
                <col style={{ width: '13%' }} />
                <col style={{ width: '13%' }} />
              </colgroup>
              <thead className="bg-[var(--lg-bg-elevated)] border-b border-[var(--lg-border)] text-[11px] text-[var(--lg-text-muted)] uppercase tracking-wider font-medium">
                <tr>
                  <th className="py-2.5 px-4 text-left">Transaction ID</th>
                  <th className="py-2.5 px-4 text-left">Tenant</th>
                  <th
                    className="py-2.5 px-4 text-left cursor-pointer hover:text-[var(--lg-text-primary)] select-none"
                    onClick={() => toggleSort('amount')}
                  >
                    <span className="inline-flex items-center gap-1">
                      Amount
                      <ArrowUpDown size={11} />
                    </span>
                  </th>
                  <th className="py-2.5 px-4 text-left">Status</th>
                  <th className="py-2.5 px-4 text-left">Instrument</th>
                  <th
                    className="py-2.5 px-4 text-right cursor-pointer hover:text-[var(--lg-text-primary)] select-none"
                    onClick={() => toggleSort('createdAt')}
                  >
                    <span className="inline-flex items-center justify-end gap-1">
                      Timestamp
                      <ArrowUpDown size={11} />
                    </span>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--lg-border)]">
                {result.data.length > 0 ? (
                  result.data.map((tx) => (
                    <tr
                      key={tx.id}
                      onClick={() => setSelectedTx(tx)}
                      className="hover:bg-[var(--lg-interactive-hover)] cursor-pointer transition-colors group"
                    >
                      <td className="py-3 px-4 font-mono text-[11px] text-[var(--lg-text-primary)] truncate">
                        <div className="flex items-center gap-1.5">
                          <span className="truncate">{tx.id.substring(0, 16)}…</span>
                          <button
                            type="button"
                            onClick={(e) => handleCopyId(e, tx.id)}
                            className="opacity-0 group-hover:opacity-100 p-0.5 text-[var(--lg-text-muted)] hover:text-[var(--lg-text-primary)] transition-opacity shrink-0"
                            aria-label="Copy ID"
                          >
                            {copiedId === tx.id ? (
                              <Check size={12} className="text-[var(--lg-success)]" />
                            ) : (
                              <Copy size={12} />
                            )}
                          </button>
                        </div>
                      </td>

                      <td className="py-3 px-4 font-medium text-[var(--lg-text-primary)] truncate">
                        <div>
                          <p className="truncate">{tx.tenantName}</p>
                          <p className="text-[10px] text-[var(--lg-text-muted)] truncate max-w-[180px]">
                            {tx.customerEmail}
                          </p>
                        </div>
                      </td>

                      <td className="py-3 px-4 text-left font-mono font-medium text-[var(--lg-text-primary)] tabular-nums">
                        {formatCurrency(tx.amount, tx.currency)}
                      </td>

                      <td className="py-3 px-4">
                        <StatusBadge status={tx.status} />
                      </td>

                      <td className="py-3 px-4 text-[var(--lg-text-secondary)] text-[11px] truncate">
                        {tx.paymentMethod}
                      </td>

                      <td className="py-3 px-4 text-right text-[11px] text-[var(--lg-text-muted)] font-mono whitespace-nowrap">
                        {formatDateTime(tx.createdAt)}
                      </td>
                    </tr>
                  ))
                ) : (
                  <tr>
                    <td colSpan={6} className="py-12 text-center text-[var(--lg-text-muted)]">
                      No transactions found matching the filter criteria.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          {/* ── Pagination Footer ── */}
          <div className="flex items-center justify-between px-4 py-3 border-t border-[var(--lg-border)] text-xs text-[var(--lg-text-muted)]">
            <div>
              Showing <span className="font-mono text-[var(--lg-text-primary)]">{result.data.length}</span> of{' '}
              <span className="font-mono text-[var(--lg-text-primary)]">{result.total}</span> entries
            </div>

            <div className="flex items-center gap-1.5">
              <Button
                variant="outline"
                size="sm"
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="h-7 px-2"
                aria-label="Previous page"
              >
                <ChevronLeft size={14} />
              </Button>
              <span className="px-2 font-mono text-[11px] text-[var(--lg-text-primary)]">
                {page} / {result.totalPages}
              </span>
              <Button
                variant="outline"
                size="sm"
                disabled={page >= result.totalPages}
                onClick={() => setPage((p) => Math.min(result.totalPages, p + 1))}
                className="h-7 px-2"
                aria-label="Next page"
              >
                <ChevronRight size={14} />
              </Button>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Slide-over Transaction Detail Drawer */}
      <TransactionDetailDrawer
        transaction={selectedTx}
        open={selectedTx !== null}
        onClose={() => setSelectedTx(null)}
      />
    </div>
  );
}
