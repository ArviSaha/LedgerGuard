import React, { useState } from 'react';
import { Download, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { TransactionDetailDrawer } from '@/features/transactions/TransactionDetailDrawer';
import { financeService } from '@/services/financeService';
import { calculateSettlementClassification } from '@/lib/financialClassification';
import { OperationalStatusStrip } from './components/OperationalStatusStrip';
import { FinancialKpiGrid } from './components/FinancialKpiGrid';
import { VolumeAnalyticsChart, type RangeOption } from './components/VolumeAnalyticsChart';
import { SettlementIntegrityPanel } from './components/SettlementIntegrityPanel';
import { RecentTransactionsTable } from './components/RecentTransactionsTable';
import { SystemActivityFeed } from './components/SystemActivityFeed';
import type { Transaction } from '@/types/domain';

/**
 * OverviewPage — Financial Operations Dashboard (Benchmark Reference Redesign).
 * Implemented per Directive LG-UX-REDESIGN-2026-01 under the design philosophy:
 * "Minimal Enterprise Financial Infrastructure" (Stripe × Linear × Ramp).
 */
export default function OverviewPage(): React.JSX.Element {
  const metrics = financeService.getMetrics();
  const { data: recentTransactions } = financeService.getTransactions({ pageSize: 5 });
  const systemEvents = financeService.getSystemEvents();

  const [selectedRange, setSelectedRange] = useState<RangeOption>('7D');
  const [selectedTx, setSelectedTx] = useState<Transaction | null>(null);
  const [isRefreshing, setIsRefreshing] = useState(false);

  // Derive peak metrics dynamically from the active range data
  const activeRangeData = financeService.getVolumeHistory(selectedRange);
  const peakDailyVolume = Math.max(...activeRangeData.map((v) => v.volume));
  const peakDailyOps = Math.max(...activeRangeData.map((v) => v.count));

  const handleRefresh = () => {
    setIsRefreshing(true);
    setTimeout(() => setIsRefreshing(false), 600);
  };

  const handleExportSummary = () => {
    const rangeData = financeService.getVolumeHistory(selectedRange);
    const rangeVol = rangeData.reduce((acc, pt) => acc + pt.volume, 0);
    const rangeSucceed = rangeData.reduce((acc, pt) => acc + pt.succeeded, 0);
    const rangeFail = rangeData.reduce((acc, pt) => acc + pt.failed, 0);
    const inFlightPipeline = selectedRange === '30D' ? 18 : 0;
    const stats = calculateSettlementClassification(rangeSucceed, rangeFail, inFlightPipeline);

    let csvContent =
      'data:text/csv;charset=utf-8,' +
      `LedgerGuard Financial Operations Summary — Trailing ${selectedRange} (Demo)\n` +
      `Export Timestamp,${new Date().toISOString()}\n\n` +
      'Metric,Value,Measurement Window,Benchmark Context\n' +
      `Period Gross Volume,${rangeVol},Trailing ${selectedRange},Cumulative settlements\n` +
      `Total Completed Operations,${stats.completedTotal},Trailing ${selectedRange},Closed ledger operations (Settled + Anomalies)\n` +
      `Settled Operations,${stats.settled},Trailing ${selectedRange},${stats.completedSuccessRate}% finalized success\n` +
      `Settlement Anomalies,${stats.anomalies},Trailing ${selectedRange},${stats.completedAnomalyRate}% anomaly rate\n` +
      (selectedRange === '30D'
        ? `In-Flight Queued Operations,${stats.pending},Pipeline,Awaiting lock/verification (<40ms)\n` +
          `Total Ingested Lifecycle,${stats.ingestedTotal},Trailing 30D + Pipeline,All operations ingested\n`
        : '') +
      `Active Tenant Partitions,${metrics.activeTenants},Fleet,18 isolated database partitions\n\n` +
      'Date,Volume (USD),Completed Operations (Count),Successful (Count),Failed (Count)\n';

    rangeData.forEach((row) => {
      csvContent += `${row.date},${row.volume},${row.count},${row.succeeded},${row.failed}\n`;
    });

    const encodedUri = encodeURI(csvContent);
    const link = document.createElement('a');
    link.setAttribute('href', encodedUri);
    link.setAttribute('download', `ledgerguard-summary-${selectedRange.toLowerCase()}-${new Date().toISOString().split('T')[0]}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  return (
    <div className="space-y-6 w-full max-w-full min-w-0">
      {/* ── Section A: Page Header ── */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pb-3 border-b border-[var(--lg-border)]">
        <div>
          <div className="flex items-center gap-2.5">
            <h1 className="text-xl sm:text-2xl font-bold text-[var(--lg-text-primary)] tracking-tight">
              Financial Operations
            </h1>
            <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md border border-[var(--lg-warning)]/40 bg-[var(--lg-warning-muted)] text-[10px] font-mono font-medium text-[var(--lg-warning)]">
              <span className="w-1.5 h-1.5 rounded-full bg-[var(--lg-warning)]" />
              DEMO ENVIRONMENT
            </span>
          </div>
          <p className="text-xs text-[var(--lg-text-muted)] mt-1">
            Real-time zero-knowledge ledger telemetry, settlement verification, and tenant partition health.
          </p>
        </div>

        {/* Header Actions */}
        <div className="flex flex-wrap items-center gap-2 justify-between sm:justify-end w-full sm:w-auto">
          <span className="text-xs font-mono text-[var(--lg-text-muted)] border border-[var(--lg-border)] bg-[var(--lg-bg-surface)] px-2.5 py-1.5 rounded-lg shrink-0">
            Trailing {selectedRange} (Demo)
          </span>

          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={handleRefresh}
              className="h-11 min-h-[44px] sm:h-9 sm:min-h-[36px] text-xs font-medium px-4 sm:px-3"
              disabled={isRefreshing}
            >
              <RefreshCw
                size={13}
                className={`mr-1.5 text-[var(--lg-text-muted)] ${isRefreshing ? 'animate-spin' : ''}`}
              />
              Sync
            </Button>

            <Button
              variant="secondary"
              size="sm"
              onClick={handleExportSummary}
              className="h-11 min-h-[44px] sm:h-9 sm:min-h-[36px] text-xs font-medium px-4 sm:px-3"
            >
              <Download size={13} className="mr-1.5 text-[var(--lg-text-muted)]" />
              Export Summary
            </Button>
          </div>
        </div>
      </div>

      {/* ── Section B: Operational Status Strip ── */}
      <OperationalStatusStrip
        activeTenants={metrics.activeTenants}
        totalTenants={metrics.activeTenants}
      />

      {/* ── Section C: Financial KPIs (6 Metrics with Context) ── */}
      <FinancialKpiGrid
        metrics={metrics}
        peakDailyVolume={peakDailyVolume}
        peakDailyOps={peakDailyOps}
      />

      {/* ── Section D & E: Analytics Visualization + Settlement Integrity ── */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        <div className="lg:col-span-8 min-w-0">
          <VolumeAnalyticsChart
            range={selectedRange}
            onRangeChange={(r) => setSelectedRange(r)}
          />
        </div>
        <div className="lg:col-span-4 min-w-0">
          <SettlementIntegrityPanel
            successfulCount={metrics.successfulTransactions}
            failedCount={metrics.failedTransactions}
            successRate={metrics.successRate}
          />
        </div>
      </div>

      {/* ── Section F: Recent Transactions Data Table + Control Plane Stream ── */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        <div className="lg:col-span-8 min-w-0">
          <RecentTransactionsTable
            transactions={recentTransactions}
            onSelectTransaction={(tx) => setSelectedTx(tx)}
          />
        </div>
        <div className="lg:col-span-4 min-w-0">
          <SystemActivityFeed events={systemEvents} />
        </div>
      </div>

      {/* Slide-over Transaction Detail Drawer */}
      <TransactionDetailDrawer
        transaction={selectedTx}
        open={selectedTx !== null}
        onClose={() => setSelectedTx(null)}
      />
    </div>
  );
}
