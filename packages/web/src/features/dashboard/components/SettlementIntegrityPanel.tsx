import React from 'react';
import { ShieldCheck, CheckCircle2, Clock } from 'lucide-react';
import { Card, CardHeader, CardTitle, CardContent } from '@/components/ui/Card';
import { calculateSettlementClassification } from '@/lib/financialClassification';

interface SettlementIntegrityPanelProps {
  successfulCount: number;
  failedCount: number;
  successRate: number;
}

/**
 * SettlementIntegrityPanel — Section 5.1 E of LG-UX-REDESIGN-2026-01 / 2026-02.
 * Clearly articulates settlement operational states (Settled, In-Flight Pending, Anomalies)
 * and displays double-entry accounting invariant verification metrics under the authoritative model.
 */
export function SettlementIntegrityPanel({
  successfulCount,
  failedCount,
}: SettlementIntegrityPanelProps): React.JSX.Element {
  // Authoritative model: 18 in-flight operations in pipeline
  const pendingCount = 18;
  const stats = calculateSettlementClassification(successfulCount, failedCount, pendingCount);

  return (
    <Card className="flex flex-col justify-between min-w-0">
      <CardHeader className="pb-3">
        <div className="flex items-center justify-between">
          <CardTitle>Settlement & Financial Integrity</CardTitle>
          <span className="text-[10px] font-mono px-1.5 py-0.5 rounded border border-[var(--lg-warning)]/40 bg-[var(--lg-warning-muted)] text-[var(--lg-warning)] font-medium">
            Demo Model
          </span>
        </div>
        <p className="text-xs text-[var(--lg-text-muted)] mt-0.5">
          Real-time double-entry ledger balancing and invariant verification.
        </p>
      </CardHeader>

      <CardContent className="space-y-4 pt-0">
        {/* Settlement Health Distribution Bar */}
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between text-xs gap-1">
            <span className="text-[var(--lg-text-secondary)] font-medium">
              Settlement Execution State
            </span>
            <div className="flex items-center gap-1.5 font-mono text-[11px]">
              <span className="text-[var(--lg-success)] font-semibold">
                {stats.completedSuccessRate}% Finalized
              </span>
              <span className="text-[var(--lg-text-muted)]">
                ({stats.completedTotal.toLocaleString()} closed)
              </span>
            </div>
          </div>

          {/* Segmented status bar */}
          <div
            className="w-full h-2 rounded-full bg-[var(--lg-bg-elevated)] overflow-hidden flex"
            aria-label="Settlement health breakdown"
          >
            <div
              className="bg-[var(--lg-success)] h-full transition-all"
              style={{ width: `${stats.ingestedSettledPct}%` }}
              title={`Settled: ${stats.settled.toLocaleString()} (${stats.ingestedSettledPct}%)`}
            />
            <div
              className="bg-[var(--lg-warning)] h-full transition-all"
              style={{ width: `${stats.ingestedPendingPct}%` }}
              title={`In-Flight Pending: ${stats.pending} (${stats.ingestedPendingPct}%)`}
            />
            <div
              className="bg-[var(--lg-error)] h-full transition-all"
              style={{ width: `${stats.ingestedAnomalyPct}%` }}
              title={`Anomalies: ${stats.anomalies} (${stats.ingestedAnomalyPct}%)`}
            />
          </div>

          {/* Legend */}
          <div className="flex flex-wrap items-center justify-between text-[11px] font-mono pt-1 text-[var(--lg-text-muted)] gap-2">
            <div className="flex items-center gap-1.5">
              <span className="w-1.5 h-1.5 rounded-full bg-[var(--lg-success)] shrink-0" />
              <span>{stats.settled.toLocaleString()} Settled</span>
            </div>
            <div className="flex items-center gap-1.5">
              <span className="w-1.5 h-1.5 rounded-full bg-[var(--lg-warning)] shrink-0" />
              <span>{stats.pending} In-Flight</span>
            </div>
            <div className="flex items-center gap-1.5">
              <span className="w-1.5 h-1.5 rounded-full bg-[var(--lg-error)] shrink-0" />
              <span>{stats.anomalies} Anomalies</span>
            </div>
          </div>
        </div>

        {/* Invariant Health Checklist */}
        <div className="pt-3 border-t border-[var(--lg-border)] space-y-2.5 text-xs">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[var(--lg-text-secondary)] flex items-center gap-1.5 truncate">
              <ShieldCheck size={13} className="text-[var(--lg-success)] shrink-0" />
              Ledger Balance Invariant
            </span>
            <span className="font-mono text-[var(--lg-success)] font-medium shrink-0">
              $0.00 (Mock Balanced)
            </span>
          </div>

          <div className="flex items-center justify-between gap-2">
            <span className="text-[var(--lg-text-secondary)] flex items-center gap-1.5 truncate">
              <CheckCircle2 size={13} className="text-[var(--lg-info)] shrink-0" />
              Zero-Knowledge Boundary
            </span>
            <span className="font-mono text-[var(--lg-text-primary)] font-medium shrink-0">
              18 Partitions Enforced
            </span>
          </div>

          <div className="flex items-center justify-between gap-2">
            <span className="text-[var(--lg-text-secondary)] flex items-center gap-1.5 truncate">
              <CheckCircle2 size={13} className="text-[var(--lg-accent)] shrink-0" />
              Finalized Execution Rate
            </span>
            <span className="font-mono text-[var(--lg-text-primary)] font-medium shrink-0">
              {stats.completedSuccessRate}% Verified
            </span>
          </div>

          <div className="flex items-center justify-between gap-2">
            <span className="text-[var(--lg-text-secondary)] flex items-center gap-1.5 truncate">
              <Clock size={13} className="text-[var(--lg-text-muted)] shrink-0" />
              In-Flight Verification
            </span>
            <span className="font-mono text-[var(--lg-text-muted)] shrink-0">
              18 Queued (&lt;40ms)
            </span>
          </div>
        </div>

        {/* Explanatory footer note */}
        <div className="p-2.5 rounded-lg border border-[var(--lg-border-subtle)] bg-[var(--lg-bg-elevated)] text-[11px] text-[var(--lg-text-muted)] leading-relaxed">
          <span className="font-semibold text-[var(--lg-text-secondary)]">Classification Model:</span> Completed operations ({stats.completedTotal.toLocaleString()}) comprise {stats.settled.toLocaleString()} settled and {stats.anomalies} anomalies. {stats.pending} in-flight operations are actively undergoing invariant verification ({stats.ingestedTotal.toLocaleString()} total ingested).
        </div>
      </CardContent>
    </Card>
  );
}
