import React, { useState, useMemo, useEffect } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Search,
  ChevronLeft,
  ChevronRight,
  Download,
  Clock,
} from 'lucide-react';
import { Card, CardContent } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { Drawer } from '@/components/ui/Drawer';
import { financeService } from '@/services/financeService';
import { formatCurrency, formatDate } from '@/lib/formatters';
import { useToast } from '@/hooks/useToast';
import type { Invoice, InvoiceStatus } from '@/types/domain';

export default function InvoicesPage(): React.JSX.Element {
  const { showToast } = useToast();

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<InvoiceStatus | 'all'>('all');
  const [page, setPage] = useState(1);
  const [pageSize] = useState(10);
  const [selectedInvoice, setSelectedInvoice] = useState<Invoice | null>(null);

  const [searchParams] = useSearchParams();
  const inspectId = searchParams.get('inspect');

  useEffect(() => {
    if (inspectId) {
      const all = financeService.getInvoices({ pageSize: 50 }).data;
      const inv = all.find((i) => i.id === inspectId || i.number === inspectId);
      if (inv) setSelectedInvoice(inv);
    }
  }, [inspectId]);

  const result = useMemo(() => {
    return financeService.getInvoices({
      search,
      status: statusFilter,
      page,
      pageSize,
    });
  }, [search, statusFilter, page, pageSize]);

  const handleDownloadPdf = (e: React.MouseEvent, invNumber: string) => {
    e.stopPropagation();
    showToast('PDF Export', {
      description: `Downloading signed invoice ${invNumber}`,
      type: 'info',
    });
  };

  return (
    <div className="space-y-6">
      {/* ── Page Header ── */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pb-2 border-b border-[var(--lg-border)]">
        <div>
          <h2 className="text-xl sm:text-2xl font-semibold text-[var(--lg-text-primary)] tracking-tight">
            Invoices & Billing
          </h2>
          <p className="text-xs text-[var(--lg-text-muted)] mt-0.5">
            Simulated billing lifecycle and receivable statements (Demonstration Records).
          </p>
        </div>

        <div className="flex items-center gap-2">
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-[var(--lg-warning)]/30 bg-[var(--lg-warning-muted)] text-[11px] font-medium text-[var(--lg-warning)]">
            <span className="w-1.5 h-1.5 rounded-full bg-[var(--lg-warning)]" />
            DEMO INVOICES
          </span>
          <Button
            variant="outline"
            size="sm"
            onClick={() => showToast('Batch billing schedule simulated', { type: 'info' })}
            className="h-8"
          >
            <Clock size={13} className="mr-1.5" />
            Billing Cycle: Monthly
          </Button>
        </div>
      </div>

      {/* ── Filter Bar ── */}
      <Card elevated>
        <CardContent className="p-3.5 space-y-3">
          <div className="flex flex-col md:flex-row gap-3">
            <div className="flex-1">
              <Input
                placeholder="Search invoice number, client, email..."
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setPage(1);
                }}
                leadingIcon={<Search size={14} />}
                className="h-8 text-xs bg-[var(--lg-bg-surface)]"
              />
            </div>

            <div className="flex items-center gap-1.5 text-xs">
              {(['all', 'paid', 'open', 'past_due'] as const).map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => {
                    setStatusFilter(st);
                    setPage(1);
                  }}
                  className={`px-2.5 py-1 rounded-md text-xs font-medium capitalize transition-colors cursor-pointer ${
                    statusFilter === st
                      ? 'bg-[var(--lg-accent)] text-white'
                      : 'bg-[var(--lg-bg-surface)] text-[var(--lg-text-secondary)] border border-[var(--lg-border)] hover:text-[var(--lg-text-primary)]'
                  }`}
                >
                  {st.replace('_', ' ')}
                </button>
              ))}
            </div>
          </div>
        </CardContent>
      </Card>

      {/* ── Invoices List & Table ── */}
      <Card>
        <CardContent className="p-0">
          {/* Mobile Card List (sm / mobile screens) */}
          <div className="divide-y divide-[var(--lg-border)] md:hidden">
            {result.data.length > 0 ? (
              result.data.map((inv) => (
                <div
                  key={inv.id}
                  onClick={() => setSelectedInvoice(inv)}
                  className="p-4 space-y-2 hover:bg-[var(--lg-interactive-hover)] cursor-pointer transition-colors"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="font-mono font-medium text-xs text-[var(--lg-text-primary)]">
                        {inv.number}
                      </p>
                      <p className="text-xs text-[var(--lg-text-secondary)] font-medium">
                        {inv.tenantName}
                      </p>
                    </div>
                    <div className="text-right">
                      <p className="font-mono font-medium text-xs text-[var(--lg-text-primary)] tabular-nums">
                        {formatCurrency(inv.amount, inv.currency)}
                      </p>
                      <StatusBadge status={inv.status} size="sm" />
                    </div>
                  </div>

                  <div className="flex items-center justify-between text-[11px] pt-1 text-[var(--lg-text-muted)] border-t border-[var(--lg-border-subtle)]">
                    <span className="truncate max-w-[180px]">{inv.customerName}</span>
                    <span className="font-mono text-[10px]">Due: {formatDate(inv.dueDate)}</span>
                  </div>
                </div>
              ))
            ) : (
              <div className="py-12 text-center text-xs text-[var(--lg-text-muted)]">
                No invoices found matching the filter criteria.
              </div>
            )}
          </div>

          {/* Desktop Table (md+ screens) */}
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-left text-xs min-w-[780px] table-fixed">
              <colgroup>
                <col style={{ width: '16%' }} />
                <col style={{ width: '18%' }} />
                <col style={{ width: '20%' }} />
                <col style={{ width: '14%' }} />
                <col style={{ width: '12%' }} />
                <col style={{ width: '10%' }} />
                <col style={{ width: '10%' }} />
              </colgroup>
              <thead className="bg-[var(--lg-bg-elevated)] border-b border-[var(--lg-border)] text-[11px] text-[var(--lg-text-muted)] uppercase tracking-wider font-medium">
                <tr>
                  <th className="py-2.5 px-4">Invoice #</th>
                  <th className="py-2.5 px-4">Tenant</th>
                  <th className="py-2.5 px-4">Recipient</th>
                  <th className="py-2.5 px-4 text-right">Amount</th>
                  <th className="py-2.5 px-4">Status</th>
                  <th className="py-2.5 px-4 text-right">Issue Date</th>
                  <th className="py-2.5 px-4 text-right">Due Date</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--lg-border)]">
                {result.data.map((inv) => (
                  <tr
                    key={inv.id}
                    onClick={() => setSelectedInvoice(inv)}
                    className="hover:bg-[var(--lg-interactive-hover)] cursor-pointer transition-colors"
                  >
                    <td className="py-3 px-4 font-mono font-medium text-[11px] text-[var(--lg-text-primary)] truncate">
                      {inv.number}
                    </td>

                    <td className="py-3 px-4 text-[var(--lg-text-secondary)] font-medium truncate">
                      {inv.tenantName}
                    </td>

                    <td className="py-3 px-4 truncate">
                      <div>
                        <p className="font-medium text-[var(--lg-text-primary)] truncate">{inv.customerName}</p>
                        <p className="text-[10px] text-[var(--lg-text-muted)] truncate">{inv.customerEmail}</p>
                      </div>
                    </td>

                    <td className="py-3 px-4 text-right font-mono font-medium text-[var(--lg-text-primary)] tabular-nums">
                      {formatCurrency(inv.amount, inv.currency)}
                    </td>

                    <td className="py-3 px-4">
                      <StatusBadge status={inv.status} />
                    </td>

                    <td className="py-3 px-4 text-right text-[11px] text-[var(--lg-text-muted)] font-mono whitespace-nowrap">
                      {formatDate(inv.issueDate)}
                    </td>

                    <td className="py-3 px-4 text-right text-[11px] text-[var(--lg-text-muted)] font-mono whitespace-nowrap">
                      {formatDate(inv.dueDate)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Pagination */}
          <div className="flex items-center justify-between px-4 py-3 border-t border-[var(--lg-border)] text-xs text-[var(--lg-text-muted)]">
            <div>
              Showing <span className="font-mono text-[var(--lg-text-primary)]">{result.data.length}</span> of{' '}
              <span className="font-mono text-[var(--lg-text-primary)]">{result.total}</span> invoices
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

      {/* Invoice Detail Drawer */}
      <Drawer
        open={selectedInvoice !== null}
        onOpenChange={(isOpen) => !isOpen && setSelectedInvoice(null)}
        title={`Invoice ${selectedInvoice?.number}`}
        description={`Issued for ${selectedInvoice?.tenantName}`}
      >
        {selectedInvoice && (
          <div className="space-y-6">
            <div className="p-4 rounded-xl border border-[var(--lg-border)] bg-[var(--lg-bg-elevated)] space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <span className="text-xs text-[var(--lg-text-muted)] font-medium">Billed Balance</span>
                  <span className="px-2 py-0.5 rounded text-[10px] font-semibold bg-[var(--lg-warning-muted)] text-[var(--lg-warning)] border border-[var(--lg-warning)]/30">
                    DEMO INVOICE
                  </span>
                </div>
                <StatusBadge status={selectedInvoice.status} />
              </div>
              <div className="text-3xl font-semibold text-[var(--lg-text-primary)] font-mono tabular-nums">
                {formatCurrency(selectedInvoice.amount, selectedInvoice.currency)}
              </div>
              <div className="flex justify-between text-xs text-[var(--lg-text-muted)] pt-1">
                <span>Due Date: {formatDate(selectedInvoice.dueDate)}</span>
                {selectedInvoice.paidAt && (
                  <span className="text-[var(--lg-success)]">Paid on {formatDate(selectedInvoice.paidAt)}</span>
                )}
              </div>
            </div>

            {/* Line items table */}
            <div className="space-y-2">
              <h4 className="text-xs font-semibold uppercase tracking-wider text-[var(--lg-text-muted)]">
                Invoice Line Items
              </h4>
              <div className="rounded-lg border border-[var(--lg-border)] overflow-hidden text-xs">
                <table className="w-full text-left">
                  <thead className="bg-[var(--lg-bg-elevated)] border-b border-[var(--lg-border)] text-[11px] text-[var(--lg-text-muted)] font-medium">
                    <tr>
                      <th className="py-2 px-3">Description</th>
                      <th className="py-2 px-3 text-right">Qty</th>
                      <th className="py-2 px-3 text-right">Unit Price</th>
                      <th className="py-2 px-3 text-right">Amount</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--lg-border)]">
                    {selectedInvoice.items.map((item, idx) => (
                      <tr key={idx} className="text-[11px]">
                        <td className="py-2.5 px-3 text-[var(--lg-text-primary)]">{item.description}</td>
                        <td className="py-2.5 px-3 text-right font-mono text-[var(--lg-text-muted)]">
                          {item.quantity}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono text-[var(--lg-text-muted)]">
                          {formatCurrency(item.unitPrice, selectedInvoice.currency)}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono font-medium text-[var(--lg-text-primary)]">
                          {formatCurrency(item.amount, selectedInvoice.currency)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <Button
              variant="outline"
              size="sm"
              onClick={(e) => handleDownloadPdf(e, selectedInvoice.number)}
              className="w-full h-9"
            >
              <Download size={14} className="mr-1.5" />
              Download Statement PDF
            </Button>
          </div>
        )}
      </Drawer>
    </div>
  );
}
