import React from 'react';
import { Activity, ShieldCheck, Database, Zap } from 'lucide-react';

interface OperationalStatusStripProps {
  activeTenants: number;
  totalTenants: number;
}

/**
 * OperationalStatusStrip — Section 5.1 B of LG-UX-REDESIGN-2026-01 / 2026-02.
 * Provides financial operators with an immediate, restrained system pulse.
 * Fully responsive across mobile (2-column wrapping) and desktop (4-column strip).
 */
export function OperationalStatusStrip({
  activeTenants,
  totalTenants,
}: OperationalStatusStripProps): React.JSX.Element {
  return (
    <div className="rounded-xl border border-[var(--lg-border)] bg-[var(--lg-bg-surface)] p-3 sm:p-3.5 text-xs">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5 lg:gap-4 lg:divide-x lg:divide-[var(--lg-border)]">
        {/* Metric 1: Processing Engine */}
        <div className="flex items-start gap-2.5">
          <span className="flex h-2 w-2 relative shrink-0 mt-1">
            <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-[var(--lg-success)] opacity-75" />
            <span className="relative inline-flex rounded-full h-2 w-2 bg-[var(--lg-success)]" />
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5 text-[11px] text-[var(--lg-text-muted)] font-medium">
              <Activity size={12} strokeWidth={1.75} className="text-[var(--lg-text-secondary)] shrink-0" />
              <span className="truncate">Ingestion Pipeline</span>
            </div>
            <p className="font-semibold text-[var(--lg-text-primary)] text-xs mt-0.5 leading-tight">
              Online <span className="text-[10px] text-[var(--lg-text-muted)] font-normal block sm:inline">• Simulated</span>
            </p>
          </div>
        </div>

        {/* Metric 2: Settlement Invariant Engine */}
        <div className="flex items-start gap-2.5 lg:pl-4">
          <span className="inline-flex rounded-full h-2 w-2 bg-[var(--lg-success)] shrink-0 mt-1" />
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5 text-[11px] text-[var(--lg-text-muted)] font-medium">
              <ShieldCheck size={12} strokeWidth={1.75} className="text-[var(--lg-success)] shrink-0" />
              <span className="truncate">Settlement Engine</span>
            </div>
            <p className="font-semibold text-[var(--lg-text-primary)] text-xs mt-0.5 font-mono leading-tight">
              $0.00 <span className="text-[10px] text-[var(--lg-text-muted)] font-sans font-normal block sm:inline">(Mock Balanced)</span>
            </p>
          </div>
        </div>

        {/* Metric 3: Zero-Knowledge Tenant Isolation */}
        <div className="flex items-start gap-2.5 lg:pl-4">
          <span className="inline-flex rounded-full h-2 w-2 bg-[var(--lg-info)] shrink-0 mt-1" />
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5 text-[11px] text-[var(--lg-text-muted)] font-medium">
              <Database size={12} strokeWidth={1.75} className="text-[var(--lg-info)] shrink-0" />
              <span className="truncate">Tenant Partitions</span>
            </div>
            <p className="font-semibold text-[var(--lg-text-primary)] text-xs mt-0.5 font-mono leading-tight">
              {activeTenants} / {totalTenants} <span className="text-[10px] text-[var(--lg-text-muted)] font-sans font-normal block sm:inline">Isolated</span>
            </p>
          </div>
        </div>

        {/* Metric 4: Ingestion Performance */}
        <div className="flex items-start gap-2.5 lg:pl-4">
          <span className="inline-flex rounded-full h-2 w-2 bg-[var(--lg-accent)] shrink-0 mt-1" />
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5 text-[11px] text-[var(--lg-text-muted)] font-medium">
              <Zap size={12} strokeWidth={1.75} className="text-[var(--lg-accent)] shrink-0" />
              <span className="truncate">Processing Latency</span>
            </div>
            <p className="font-semibold text-[var(--lg-text-primary)] text-xs mt-0.5 font-mono leading-tight">
              38 ms <span className="text-[10px] text-[var(--lg-text-muted)] font-sans font-normal block sm:inline">(&lt;112ms Target)</span>
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
