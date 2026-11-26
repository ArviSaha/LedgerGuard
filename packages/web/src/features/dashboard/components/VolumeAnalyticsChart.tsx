import React, { useState } from 'react';
import {
  AreaChart,
  Area,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  CartesianGrid,
} from 'recharts';
import { Card, CardHeader, CardTitle, CardContent } from '@/components/ui/Card';
import { formatCurrency, formatNumber } from '@/lib/formatters';
import { calculateSettlementClassification } from '@/lib/financialClassification';
import { financeService } from '@/services/financeService';
import type { VolumeDataPoint } from '@/types/domain';

export type RangeOption = '7D' | '30D' | '90D';
export type MetricMode = 'volume' | 'count';

interface VolumeAnalyticsChartProps {
  range?: RangeOption;
  onRangeChange?: (range: RangeOption) => void;
  volumeHistory?: VolumeDataPoint[];
}

/**
 * VolumeAnalyticsChart — Section 5.1 D of LG-UX-REDESIGN-2026-01.
 * High-precision, minimal area visualization following Stripe & Linear standards.
 * Supports dual metrics (Volume in USD vs Operations count) and active range filtering (7D/30D/90D).
 */
export function VolumeAnalyticsChart({
  range: controlledRange,
  onRangeChange,
  volumeHistory: initialData,
}: VolumeAnalyticsChartProps): React.JSX.Element {
  const [metricMode, setMetricMode] = useState<MetricMode>('volume');
  const [internalRange, setInternalRange] = useState<RangeOption>('7D');

  const currentRange = controlledRange ?? internalRange;
  const activeData = initialData && controlledRange === undefined && internalRange === '7D'
    ? initialData
    : financeService.getVolumeHistory(currentRange);

  const totalRangeVolume = activeData.reduce((acc, pt) => acc + pt.volume, 0);
  const totalRangeSucceeded = activeData.reduce((acc, pt) => acc + pt.succeeded, 0);
  const totalRangeFailed = activeData.reduce((acc, pt) => acc + pt.failed, 0);
  const rangeClassification = calculateSettlementClassification(totalRangeSucceeded, totalRangeFailed, 0);
  const avgDaily = Math.round(totalRangeVolume / (activeData.length || 1));

  const handleRangeSelect = (newRange: RangeOption) => {
    setInternalRange(newRange);
    onRangeChange?.(newRange);
  };

  return (
    <Card className="min-w-0 overflow-hidden">
      <CardHeader className="flex flex-col sm:flex-row sm:items-center sm:justify-between pb-3 gap-3">
        <div>
          <div className="flex items-center gap-2">
            <CardTitle>Transaction Throughput Volume</CardTitle>
            <span className="text-[10px] font-mono px-1.5 py-0.5 rounded border border-[var(--lg-border)] bg-[var(--lg-bg-elevated)] text-[var(--lg-text-muted)]">
              {currentRange} Window
            </span>
          </div>
          <p className="text-xs text-[var(--lg-text-muted)] mt-0.5">
            Daily financial settlement value and operation execution cadence.
          </p>
        </div>

        {/* Controls: Metric Mode + Date Range Toggles */}
        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          {/* Metric Mode Toggle */}
          <div className="inline-flex items-center gap-1 rounded-lg border border-[var(--lg-border)] p-0.5 bg-[var(--lg-bg-elevated)] text-[11px] font-medium">
            <button
              type="button"
              onClick={() => setMetricMode('volume')}
              className={`min-h-[40px] sm:min-h-0 px-3 py-2 sm:px-2.5 sm:py-1 rounded-md transition-colors cursor-pointer ${
                metricMode === 'volume'
                  ? 'bg-[var(--lg-bg-surface)] text-[var(--lg-text-primary)] font-semibold shadow-xs border border-[var(--lg-border)]'
                  : 'text-[var(--lg-text-muted)] hover:text-[var(--lg-text-primary)]'
              }`}
            >
              Volume ($)
            </button>
            <button
              type="button"
              onClick={() => setMetricMode('count')}
              className={`min-h-[40px] sm:min-h-0 px-3 py-2 sm:px-2.5 sm:py-1 rounded-md transition-colors cursor-pointer ${
                metricMode === 'count'
                  ? 'bg-[var(--lg-bg-surface)] text-[var(--lg-text-primary)] font-semibold shadow-xs border border-[var(--lg-border)]'
                  : 'text-[var(--lg-text-muted)] hover:text-[var(--lg-text-primary)]'
              }`}
            >
              Operations (n)
            </button>
          </div>

          {/* Date Range Selector */}
          <div className="inline-flex items-center gap-1 rounded-lg border border-[var(--lg-border)] p-0.5 bg-[var(--lg-bg-elevated)] text-[11px] font-medium font-mono">
            {(['7D', '30D', '90D'] as const).map((r) => (
              <button
                key={r}
                type="button"
                onClick={() => handleRangeSelect(r)}
                className={`min-h-[40px] sm:min-h-0 px-3 py-2 sm:px-2.5 sm:py-1 rounded-md transition-colors cursor-pointer ${
                  currentRange === r
                    ? 'bg-[var(--lg-bg-surface)] text-[var(--lg-text-primary)] font-semibold shadow-xs border border-[var(--lg-border)]'
                    : 'text-[var(--lg-text-muted)] hover:text-[var(--lg-text-primary)]'
                }`}
              >
                {r}
              </button>
            ))}
          </div>
        </div>
      </CardHeader>

      <CardContent className="pt-2">
        {/* Chart Viewport */}
        <div className="h-[240px] w-full min-w-0">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart
              data={activeData}
              margin={{ top: 10, right: 28, left: -15, bottom: 0 }}
            >
              <defs>
                <linearGradient id="settlementGradient" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="var(--lg-accent)" stopOpacity={0.16} />
                  <stop offset="95%" stopColor="var(--lg-accent)" stopOpacity={0.0} />
                </linearGradient>
              </defs>

              <CartesianGrid
                strokeDasharray="3 3"
                vertical={false}
                stroke="var(--lg-border-subtle)"
              />

              <XAxis
                dataKey="date"
                stroke="var(--lg-text-muted)"
                fontSize={11}
                tickLine={false}
                axisLine={false}
                interval={currentRange === '30D' ? 4 : 0}
                padding={{ left: 8, right: 8 }}
              />

              <YAxis
                stroke="var(--lg-text-muted)"
                fontSize={11}
                tickLine={false}
                axisLine={false}
                tickFormatter={(v: number) =>
                  metricMode === 'volume' ? `$${Math.round(v / 1000)}k` : `${v}`
                }
              />

              <Tooltip
                content={({ active, payload, label }) => {
                  if (!active || !payload?.length) return null;
                  const item = payload[0]?.payload as VolumeDataPoint;
                  return (
                    <div className="p-3 rounded-lg border border-[var(--lg-border)] bg-[var(--lg-bg-elevated)] shadow-lg text-xs space-y-1.5 min-w-[170px]">
                      <div className="flex items-center justify-between border-b border-[var(--lg-border-subtle)] pb-1">
                        <span className="font-semibold text-[var(--lg-text-primary)]">{label}</span>
                        <span className="text-[10px] text-[var(--lg-text-muted)] font-mono">Settlement</span>
                      </div>
                      <div className="flex items-center justify-between">
                        <span className="text-[var(--lg-text-muted)]">Gross Value:</span>
                        <span className="font-mono font-medium text-[var(--lg-text-primary)]">
                          {formatCurrency(item.volume)}
                        </span>
                      </div>
                      <div className="flex items-center justify-between">
                        <span className="text-[var(--lg-text-muted)]">Completed Ops:</span>
                        <span className="font-mono font-medium text-[var(--lg-text-primary)]">
                          {formatNumber(item.count)} ops
                        </span>
                      </div>
                      <div className="flex items-center justify-between text-[11px] pt-1 border-t border-[var(--lg-border-subtle)]">
                        <span className="text-[var(--lg-success)]">✓ {item.succeeded} settled</span>
                        <span className="text-[var(--lg-error)]">✗ {item.failed} anomalies</span>
                      </div>
                    </div>
                  );
                }}
              />

              <Area
                type="monotone"
                dataKey={metricMode === 'volume' ? 'volume' : 'count'}
                stroke="var(--lg-accent)"
                strokeWidth={1.75}
                fillOpacity={1}
                fill="url(#settlementGradient)"
                isAnimationActive={false}
              />
            </AreaChart>
          </ResponsiveContainer>
        </div>

        {/* Bottom Summary Bar */}
        <div className="grid grid-cols-3 gap-2 pt-3 mt-2 border-t border-[var(--lg-border-subtle)] text-xs">
          <div>
            <span className="text-[11px] text-[var(--lg-text-muted)]">Period Gross</span>
            <p className="font-mono font-medium text-[var(--lg-text-primary)] tabular-nums mt-0.5">
              {formatCurrency(totalRangeVolume)}
            </p>
          </div>
          <div>
            <span className="text-[11px] text-[var(--lg-text-muted)]">
              {currentRange === '90D' ? 'Weekly Average' : 'Daily Average'}
            </span>
            <p className="font-mono font-medium text-[var(--lg-text-primary)] tabular-nums mt-0.5">
              {formatCurrency(avgDaily)}/{currentRange === '90D' ? 'wk' : 'day'}
            </p>
          </div>
          <div className="text-right">
            <span className="text-[11px] text-[var(--lg-text-muted)]">Completed Ops ({rangeClassification.completedSuccessRate}% ok)</span>
            <p className="font-mono font-medium text-[var(--lg-text-primary)] tabular-nums mt-0.5">
              {formatNumber(rangeClassification.completedTotal)} ops
            </p>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
