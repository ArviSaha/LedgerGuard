import React, { useState } from 'react';
import {
  AreaChart,
  Area,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
} from 'recharts';
import { Card, CardHeader, CardTitle, CardContent } from '@/components/ui/Card';
import { financeService } from '@/services/financeService';
import { formatCurrency, formatNumber } from '@/lib/formatters';

export default function AnalyticsPage(): React.JSX.Element {
  const [range, setRange] = useState<'24h' | '7d' | '30d' | '90d'>('7d');

  const volumeHistory = financeService.getVolumeHistory();
  const tenants = financeService.getTenants();

  const tenantVolumeData = tenants
    .slice(0, 5)
    .map((t) => ({
      name: t.name.length > 15 ? `${t.name.substring(0, 15)}…` : t.name,
      volume: t.totalVolume,
    }));

  return (
    <div className="space-y-6">
      {/* ── Page Header ── */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pb-2 border-b border-[var(--lg-border)]">
        <div>
          <h2 className="text-xl sm:text-2xl font-semibold text-[var(--lg-text-primary)] tracking-tight">
            Financial Analytics
          </h2>
          <p className="text-xs text-[var(--lg-text-muted)] mt-0.5">
            Demonstration trends, simulated settlement distributions, and mock tenant usage metrics.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-[var(--lg-warning)]/30 bg-[var(--lg-warning-muted)] text-[11px] font-medium text-[var(--lg-warning)]">
            <span className="w-1.5 h-1.5 rounded-full bg-[var(--lg-warning)]" />
            DEMO ANALYTICS
          </span>
          {/* Date range filter tabs */}
          <div className="flex items-center gap-1 bg-[var(--lg-bg-elevated)] p-1 rounded-lg border border-[var(--lg-border)] text-xs">
            {(['24h', '7d', '30d', '90d'] as const).map((r) => (
              <button
                key={r}
                type="button"
                onClick={() => setRange(r)}
                className={`px-3 py-1 rounded-md font-medium transition-colors cursor-pointer ${
                  range === r
                    ? 'bg-[var(--lg-accent)] text-white'
                    : 'text-[var(--lg-text-muted)] hover:text-[var(--lg-text-primary)]'
                }`}
              >
                {r.toUpperCase()}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* ── Top Metric Highlights ── */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <Card elevated>
          <CardContent className="py-4 px-4 space-y-1">
            <span className="text-xs text-[var(--lg-text-muted)] font-medium">Daily Avg Volume</span>
            <div className="text-2xl font-semibold text-[var(--lg-text-primary)] font-mono tabular-nums">
              $104,200.00
            </div>
            <p className="text-[11px] text-[var(--lg-success)]">Standard deviation: ±$18.4k</p>
          </CardContent>
        </Card>

        <Card elevated>
          <CardContent className="py-4 px-4 space-y-1">
            <span className="text-xs text-[var(--lg-text-muted)] font-medium">API Ingestion Rate</span>
            <div className="text-2xl font-semibold text-[var(--lg-text-primary)] font-mono tabular-nums">
              42.8 req/sec
            </div>
            <p className="text-[11px] text-[var(--lg-text-muted)]">P99 execution: 184ms</p>
          </CardContent>
        </Card>

        <Card elevated>
          <CardContent className="py-4 px-4 space-y-1">
            <span className="text-xs text-[var(--lg-text-muted)] font-medium">Settlement Health</span>
            <div className="text-2xl font-semibold text-[var(--lg-success)] font-mono tabular-nums">
              99.43%
            </div>
            <p className="text-[11px] text-[var(--lg-text-muted)]">Simulated zero-variance ledger model</p>
          </CardContent>
        </Card>
      </div>

      {/* ── Visualizations Grid ── */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Settlement Volume Over Time */}
        <Card>
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <div>
              <CardTitle>Settlement Volume Over Time</CardTitle>
              <p className="text-xs text-[var(--lg-text-muted)] mt-0.5">
                Aggregate daily volume in USD
              </p>
            </div>
          </CardHeader>
          <CardContent className="pt-2">
            <div className="h-[250px] w-full">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart
                  data={volumeHistory}
                  margin={{ top: 10, right: 10, left: -20, bottom: 0 }}
                >
                  <defs>
                    <linearGradient id="analyticsVolume" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#8275F5" stopOpacity={0.3} />
                      <stop offset="95%" stopColor="#8275F5" stopOpacity={0.0} />
                    </linearGradient>
                  </defs>
                  <XAxis
                    dataKey="date"
                    stroke="#687386"
                    fontSize={11}
                    tickLine={false}
                    axisLine={false}
                  />
                  <YAxis
                    stroke="#687386"
                    fontSize={11}
                    tickLine={false}
                    axisLine={false}
                    tickFormatter={(v: number) => `$${v / 1000}k`}
                  />
                  <Tooltip
                    content={({ active, payload, label }) => {
                      if (!active || !payload?.length) return null;
                      const item = payload[0]?.payload as { volume: number };
                      return (
                        <div className="p-2.5 rounded-lg border border-[var(--lg-border)] bg-[var(--lg-bg-elevated)] shadow-lg text-xs">
                          <p className="font-semibold text-[var(--lg-text-primary)]">{label}</p>
                          <p className="text-[var(--lg-accent)] font-mono font-medium">
                            {formatCurrency(item.volume)}
                          </p>
                        </div>
                      );
                    }}
                  />
                  <Area
                    type="monotone"
                    dataKey="volume"
                    stroke="#8275F5"
                    strokeWidth={2}
                    fill="url(#analyticsVolume)"
                    isAnimationActive={false}
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </CardContent>
        </Card>

        {/* Success vs Failure Count Bar Chart */}
        <Card>
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <div>
              <CardTitle>Transaction Status Distribution</CardTitle>
              <p className="text-xs text-[var(--lg-text-muted)] mt-0.5">
                Comparison of succeeded vs failed executions
              </p>
            </div>
          </CardHeader>
          <CardContent className="pt-2">
            <div className="h-[250px] w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={volumeHistory}
                  margin={{ top: 10, right: 10, left: -20, bottom: 0 }}
                >
                  <XAxis
                    dataKey="date"
                    stroke="#687386"
                    fontSize={11}
                    tickLine={false}
                    axisLine={false}
                  />
                  <YAxis
                    stroke="#687386"
                    fontSize={11}
                    tickLine={false}
                    axisLine={false}
                  />
                  <Tooltip
                    content={({ active, payload, label }) => {
                      if (!active || !payload?.length) return null;
                      const item = payload[0]?.payload as { succeeded: number; failed: number };
                      return (
                        <div className="p-2.5 rounded-lg border border-[var(--lg-border)] bg-[var(--lg-bg-elevated)] shadow-lg text-xs space-y-1">
                          <p className="font-semibold text-[var(--lg-text-primary)]">{label}</p>
                          <p className="text-[var(--lg-success)] font-mono">
                            {formatNumber(item.succeeded)} succeeded
                          </p>
                          <p className="text-[var(--lg-error)] font-mono">
                            {formatNumber(item.failed)} failed
                          </p>
                        </div>
                      );
                    }}
                  />
                  <Bar dataKey="succeeded" fill="#32B58A" radius={[4, 4, 0, 0]} isAnimationActive={false} />
                  <Bar dataKey="failed" fill="#E36D75" radius={[4, 4, 0, 0]} isAnimationActive={false} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </CardContent>
        </Card>

        {/* Tenant Volume Distribution */}
        <Card className="lg:col-span-2">
          <CardHeader className="pb-2">
            <CardTitle>Top Tenant Ingestion Breakdown</CardTitle>
            <p className="text-xs text-[var(--lg-text-muted)] mt-0.5">
              Cumulative processed volume across top enterprise accounts
            </p>
          </CardHeader>
          <CardContent className="pt-2">
            <div className="h-[220px] w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  layout="vertical"
                  data={tenantVolumeData}
                  margin={{ top: 10, right: 20, left: 20, bottom: 0 }}
                >
                  <XAxis
                    type="number"
                    stroke="#687386"
                    fontSize={11}
                    tickLine={false}
                    axisLine={false}
                    tickFormatter={(v: number) => `$${v / 1000}k`}
                  />
                  <YAxis
                    type="category"
                    dataKey="name"
                    stroke="#687386"
                    fontSize={11}
                    tickLine={false}
                    axisLine={false}
                    width={110}
                  />
                  <Tooltip
                    content={({ active, payload }) => {
                      if (!active || !payload?.length) return null;
                      const item = payload[0]?.payload as { name: string; volume: number };
                      return (
                        <div className="p-2.5 rounded-lg border border-[var(--lg-border)] bg-[var(--lg-bg-elevated)] shadow-lg text-xs">
                          <p className="font-semibold text-[var(--lg-text-primary)]">{item.name}</p>
                          <p className="text-[var(--lg-accent)] font-mono font-medium">
                            {formatCurrency(item.volume)}
                          </p>
                        </div>
                      );
                    }}
                  />
                  <Bar dataKey="volume" fill="#8275F5" radius={[0, 4, 4, 0]} isAnimationActive={false} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
