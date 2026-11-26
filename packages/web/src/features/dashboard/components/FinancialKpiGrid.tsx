import React from 'react';
import {
  TrendingUp,
  CheckCircle2,
  AlertTriangle,
  Users,
  BarChart2,
  ShieldCheck,
} from 'lucide-react';
import { Card, CardContent } from '@/components/ui/Card';
import { formatCurrency, formatNumber } from '@/lib/formatters';
import { calculateSettlementClassification } from '@/lib/financialClassification';
import type { MetricSummary } from '@/types/domain';

interface FinancialKpiGridProps {
  metrics: MetricSummary;
  peakDailyVolume: number;
  peakDailyOps: number;
}

/**
 * FinancialKpiGrid — Section 5.1 C of LG-UX-REDESIGN-2026-01 / 2026-02.
 * Delivers 6 high-precision financial metrics with explicit measurement periods,
 * operational meaning, and comparative benchmarks.
 * Optimized for mobile: 2-column layout with full-width cards for primary financial totals.
 */
export function FinancialKpiGrid({
  metrics,
  peakDailyVolume,
  peakDailyOps,
}: FinancialKpiGridProps): React.JSX.Element {
  // Authoritative classification for 30-day completed operations & pipeline
  const stats = calculateSettlementClassification(
    metrics.successfulTransactions,
    metrics.failedTransactions,
    18
  );

  const kpis = [
    {
      id: 'total-processed',
      label: 'Total Processed Volume',
      value: formatCurrency(metrics.totalProcessed),
      period: 'Last 30 days',
      change: `+${metrics.totalVolumeChange}%`,
      changeType: 'positive' as const,
      changeLabel: 'vs previous 30d',
      meaning: 'Cumulative gross value settled across tenant ledgers',
      icon: <TrendingUp size={14} className="text-[var(--lg-accent)]" strokeWidth={1.75} />,
      mobileFullWidth: true,
    },
    {
      id: 'successful-tx',
      label: 'Settled Operations',
      value: formatNumber(stats.settled),
      period: 'Last 30 days',
      change: `${stats.completedSuccessRate}%`,
      changeType: 'positive' as const,
      changeLabel: `of completed (${stats.completedTotal.toLocaleString()})`,
      meaning: 'Completed operations satisfying double-entry invariant verification',
      icon: <CheckCircle2 size={14} className="text-[var(--lg-success)]" strokeWidth={1.75} />,
      mobileFullWidth: false,
    },
    {
      id: 'failed-tx',
      label: 'Settlement Anomalies',
      value: formatNumber(stats.anomalies),
      period: 'Last 30 days',
      change: `${stats.completedAnomalyRate}%`,
      changeType: 'negative' as const,
      changeLabel: 'anomaly rate',
      meaning: 'Failed authorizations or ledger invariant discrepancies',
      icon: <AlertTriangle size={14} className="text-[var(--lg-error)]" strokeWidth={1.75} />,
      mobileFullWidth: false,
    },
    {
      id: 'active-tenants',
      label: 'Provisioned Partitions',
      value: `${metrics.activeTenants}`,
      period: 'Active fleet',
      change: `+${metrics.newTenantsThisMonth}`,
      changeType: 'neutral' as const,
      changeLabel: 'new this month',
      meaning: 'Isolated zero-knowledge tenant database partitions',
      icon: <Users size={14} className="text-[var(--lg-text-secondary)]" strokeWidth={1.75} />,
      mobileFullWidth: false,
    },
    {
      id: 'peak-throughput',
      label: 'Peak Daily Volume',
      value: formatCurrency(peakDailyVolume),
      period: 'Single-day peak (Feb 17)',
      change: `${formatNumber(peakDailyOps)} ops`,
      changeType: 'neutral' as const,
      changeLabel: 'peak ops',
      meaning: 'Maximum single-day settlement volume without lock contention',
      icon: <BarChart2 size={14} className="text-[var(--lg-info)]" strokeWidth={1.75} />,
      mobileFullWidth: false,
    },
    {
      id: 'success-rate',
      label: 'Transaction Success Rate',
      value: `${stats.completedSuccessRate}%`,
      period: `30-day completed (${stats.completedTotal.toLocaleString()})`,
      change: '99.98%',
      changeType: 'positive' as const,
      changeLabel: 'target idempotency rate',
      meaning: 'Operations processed without duplicate retry or rollback',
      icon: <ShieldCheck size={14} className="text-[var(--lg-success)]" strokeWidth={1.75} />,
      mobileFullWidth: true,
    },
  ];

  return (
    <div className="grid grid-cols-2 lg:grid-cols-3 gap-3 sm:gap-3.5">
      {kpis.map((kpi) => (
        <Card
          key={kpi.id}
          elevated
          className={`border-[var(--lg-border)] ${
            kpi.mobileFullWidth ? 'col-span-2 lg:col-span-1' : 'col-span-1'
          }`}
        >
          <CardContent className="p-3 sm:p-4 space-y-1.5 sm:space-y-2">
            <div className="flex items-center justify-between text-xs text-[var(--lg-text-muted)]">
              <span className="font-medium text-[var(--lg-text-secondary)] truncate">
                {kpi.label}
              </span>
              <span className="p-1 rounded-md bg-[var(--lg-bg-surface)] border border-[var(--lg-border)] shrink-0">
                {kpi.icon}
              </span>
            </div>

            <div className="space-y-0.5 sm:space-y-1">
              <div className="text-lg sm:text-2xl font-bold font-mono tabular-nums tracking-tight text-[var(--lg-text-primary)] truncate">
                {kpi.value}
              </div>

              <div className="flex flex-wrap items-center gap-1 sm:gap-1.5 text-[10px] sm:text-[11px] font-mono leading-tight">
                <span
                  className={
                    kpi.changeType === 'positive'
                      ? 'text-[var(--lg-success)] font-semibold'
                      : kpi.changeType === 'negative'
                      ? 'text-[var(--lg-error)] font-semibold'
                      : 'text-[var(--lg-text-primary)] font-medium'
                  }
                >
                  {kpi.change}
                </span>
                <span className="text-[var(--lg-text-muted)] font-sans">{kpi.changeLabel}</span>
              </div>
            </div>

            <p
              className="text-[10px] sm:text-[11px] text-[var(--lg-text-muted)] pt-1 border-t border-[var(--lg-border-subtle)] truncate"
              title={kpi.meaning}
            >
              {kpi.meaning}
            </p>
          </CardContent>
        </Card>
      ))}
    </div>
  );
}
