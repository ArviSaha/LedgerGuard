import React, { useState, useMemo } from 'react';
import {
  Search,
  Database,
  Plus,
} from 'lucide-react';
import { Card, CardContent } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { Drawer } from '@/components/ui/Drawer';
import { financeService } from '@/services/financeService';
import { formatCurrency, formatNumber, formatDate } from '@/lib/formatters';
import { useToast } from '@/hooks/useToast';
import type { Tenant, TenantStatus } from '@/types/domain';

export default function TenantsPage(): React.JSX.Element {
  const { showToast } = useToast();

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<TenantStatus | 'all'>('all');
  const [selectedTenant, setSelectedTenant] = useState<Tenant | null>(null);

  const tenants = useMemo(() => {
    return financeService.getTenants({ search, status: statusFilter });
  }, [search, statusFilter]);

  const handleProvisionTenant = () => {
    showToast('Provisioning Workflow', {
      description: 'Dynamic tenant database provisioning is executed via the Control Plane API.',
      type: 'info',
    });
  };

  return (
    <div className="space-y-6">
      {/* ── Page Header ── */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pb-2 border-b border-[var(--lg-border)]">
        <div>
          <h2 className="text-xl sm:text-2xl font-semibold text-[var(--lg-text-primary)] tracking-tight">
            Tenant Infrastructure
          </h2>
          <p className="text-xs text-[var(--lg-text-muted)] mt-0.5">
            Multi-tenant database enclave directory (Demonstration Environment — Backend Provisioning Pending).
          </p>
        </div>

        <div className="flex items-center gap-2">
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-[var(--lg-warning)]/30 bg-[var(--lg-warning-muted)] text-[11px] font-medium text-[var(--lg-warning)]">
            <span className="w-1.5 h-1.5 rounded-full bg-[var(--lg-warning)]" />
            DEMO DIRECTORY
          </span>
          <Button variant="primary" size="sm" onClick={handleProvisionTenant} className="h-8">
            <Plus size={14} className="mr-1.5" />
            Provision Tenant
          </Button>
        </div>
      </div>

      {/* ── Filter Bar ── */}
      <Card elevated>
        <CardContent className="p-3.5 space-y-3">
          <div className="flex flex-col md:flex-row gap-3">
            <div className="flex-1">
              <Input
                placeholder="Search tenant name, slug, contact..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                leadingIcon={<Search size={14} />}
                className="h-8 text-xs bg-[var(--lg-bg-surface)]"
              />
            </div>

            <div className="flex items-center gap-1.5 text-xs">
              {(['all', 'active', 'provisioning', 'suspended'] as const).map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setStatusFilter(st)}
                  className={`px-2.5 py-1 rounded-md text-xs font-medium capitalize transition-colors cursor-pointer ${
                    statusFilter === st
                      ? 'bg-[var(--lg-accent)] text-white'
                      : 'bg-[var(--lg-bg-surface)] text-[var(--lg-text-secondary)] border border-[var(--lg-border)] hover:text-[var(--lg-text-primary)]'
                  }`}
                >
                  {st}
                </button>
              ))}
            </div>
          </div>
        </CardContent>
      </Card>

      {/* ── Tenants List & Table ── */}
      <Card>
        <CardContent className="p-0">
          {/* Mobile Card List (sm / mobile screens) */}
          <div className="divide-y divide-[var(--lg-border)] md:hidden">
            {tenants.map((t) => (
              <div
                key={t.id}
                onClick={() => setSelectedTenant(t)}
                className="p-4 space-y-2.5 hover:bg-[var(--lg-interactive-hover)] cursor-pointer transition-colors"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="font-semibold text-xs text-[var(--lg-text-primary)]">{t.name}</p>
                    <p className="text-[11px] font-mono text-[var(--lg-text-muted)]">{t.slug}</p>
                  </div>
                  <div className="text-right">
                    <p className="font-mono font-medium text-xs text-[var(--lg-text-primary)] tabular-nums">
                      {formatCurrency(t.totalVolume)}
                    </p>
                    <p className="text-[10px] text-[var(--lg-text-muted)] font-mono">{t.region}</p>
                  </div>
                </div>

                <div className="flex items-center justify-between pt-1 text-[11px]">
                  <div className="flex items-center gap-2">
                    <StatusBadge status={t.status} size="sm" />
                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-[var(--lg-bg-elevated)] border border-[var(--lg-border)] text-[var(--lg-text-muted)] font-mono uppercase">
                      {t.plan}
                    </span>
                  </div>
                  <span className="text-[10px] text-[var(--lg-text-muted)] font-mono">
                    {formatDate(t.createdAt)}
                  </span>
                </div>
              </div>
            ))}
          </div>

          {/* Desktop Table (md+ screens) */}
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-left text-xs min-w-[780px] table-fixed">
              <colgroup>
                <col style={{ width: '22%' }} />
                <col style={{ width: '16%' }} />
                <col style={{ width: '12%' }} />
                <col style={{ width: '14%' }} />
                <col style={{ width: '10%' }} />
                <col style={{ width: '14%' }} />
                <col style={{ width: '12%' }} />
              </colgroup>
              <thead className="bg-[var(--lg-bg-elevated)] border-b border-[var(--lg-border)] text-[11px] text-[var(--lg-text-muted)] uppercase tracking-wider font-medium">
                <tr>
                  <th className="py-2.5 px-4">Organization</th>
                  <th className="py-2.5 px-4">Tenant Slug</th>
                  <th className="py-2.5 px-4">Account Status</th>
                  <th className="py-2.5 px-4">Database Enclave</th>
                  <th className="py-2.5 px-4">Region</th>
                  <th className="py-2.5 px-4 text-right">Processed Volume</th>
                  <th className="py-2.5 px-4 text-right">Provisioned</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--lg-border)]">
                {tenants.map((t) => (
                  <tr
                    key={t.id}
                    onClick={() => setSelectedTenant(t)}
                    className="hover:bg-[var(--lg-interactive-hover)] cursor-pointer transition-colors"
                  >
                    <td className="py-3 px-4 truncate">
                      <div>
                        <p className="font-medium text-[var(--lg-text-primary)] truncate">{t.name}</p>
                        <p className="text-[10px] text-[var(--lg-text-muted)] truncate">{t.primaryContact}</p>
                      </div>
                    </td>

                    <td className="py-3 px-4 font-mono text-[11px] text-[var(--lg-text-secondary)] truncate">
                      {t.slug}
                    </td>

                    <td className="py-3 px-4">
                      <StatusBadge status={t.status} />
                    </td>

                    <td className="py-3 px-4">
                      <div className="flex items-center gap-1.5 font-mono text-[11px]">
                        <StatusBadge status={t.dbStatus} />
                      </div>
                    </td>

                    <td className="py-3 px-4 text-[var(--lg-text-secondary)] font-mono text-[11px]">
                      {t.region}
                    </td>

                    <td className="py-3 px-4 text-right font-mono font-medium text-[var(--lg-text-primary)] tabular-nums">
                      {formatCurrency(t.totalVolume)}
                    </td>

                    <td className="py-3 px-4 text-right text-[11px] text-[var(--lg-text-muted)] font-mono whitespace-nowrap">
                      {formatDate(t.createdAt)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>

      {/* ── Tenant Detail Drawer ── */}
      <Drawer
        open={selectedTenant !== null}
        onOpenChange={(isOpen) => !isOpen && setSelectedTenant(null)}
        title={selectedTenant?.name ?? 'Tenant Partition'}
        description={`Identifier: ${selectedTenant?.slug}`}
      >
        {selectedTenant && (
          <div className="space-y-6">
            {/* Status summary */}
            <div className="p-4 rounded-xl border border-[var(--lg-border)] bg-[var(--lg-bg-elevated)] space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs text-[var(--lg-text-muted)] font-medium">Tenant State</span>
                <StatusBadge status={selectedTenant.status} />
              </div>
              <div className="flex items-baseline justify-between">
                <div>
                  <span className="text-2xl font-semibold text-[var(--lg-text-primary)] font-mono tabular-nums">
                    {formatCurrency(selectedTenant.totalVolume)}
                  </span>
                  <p className="text-[11px] text-[var(--lg-text-muted)] mt-0.5">
                    {formatNumber(selectedTenant.monthlyTransactions)} monthly operations processed
                  </p>
                </div>
                <span className="text-xs uppercase tracking-wider font-semibold px-2 py-0.5 rounded bg-[var(--lg-accent-muted)] text-[var(--lg-accent)]">
                  {selectedTenant.plan}
                </span>
              </div>
            </div>

            {/* Multi-Tenant Isolation Specifications */}
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <h4 className="text-xs font-semibold uppercase tracking-wider text-[var(--lg-text-muted)]">
                  Database Isolation Parameters (Demo)
                </h4>
                <span className="text-[10px] text-[var(--lg-accent)] font-medium font-mono">
                  Specification Target
                </span>
              </div>

              <div className="space-y-2 text-xs">
                <div className="flex items-center justify-between p-2.5 rounded-lg border border-[var(--lg-border)] bg-[var(--lg-bg-surface)]">
                  <span className="text-[var(--lg-text-muted)]">Enclave Database Target</span>
                  <span className="font-mono text-[11px] text-[var(--lg-text-primary)]">
                    {selectedTenant.databaseName}
                  </span>
                </div>

                <div className="flex items-center justify-between p-2.5 rounded-lg border border-[var(--lg-border)] bg-[var(--lg-bg-surface)]">
                  <span className="text-[var(--lg-text-muted)]">Target Deployment Region</span>
                  <span className="font-mono text-[11px] text-[var(--lg-text-primary)]">
                    {selectedTenant.region}
                  </span>
                </div>

                <div className="flex items-center justify-between p-2.5 rounded-lg border border-[var(--lg-border)] bg-[var(--lg-bg-surface)]">
                  <span className="text-[var(--lg-text-muted)]">Provisioning State</span>
                  <StatusBadge status={selectedTenant.dbStatus} />
                </div>

                <div className="flex items-center justify-between p-2.5 rounded-lg border border-[var(--lg-border)] bg-[var(--lg-bg-surface)]">
                  <span className="text-[var(--lg-text-muted)]">Simulated Active Users</span>
                  <span className="font-mono text-[var(--lg-text-primary)]">
                    {selectedTenant.activeUsers} operators
                  </span>
                </div>

                <div className="flex items-center justify-between p-2.5 rounded-lg border border-[var(--lg-border)] bg-[var(--lg-bg-surface)]">
                  <span className="text-[var(--lg-text-muted)]">Primary Contact</span>
                  <span className="text-[var(--lg-text-primary)]">{selectedTenant.primaryContact}</span>
                </div>
              </div>
            </div>

            {/* Architecture Notice */}
            <div className="p-3.5 rounded-lg border border-[var(--lg-border)] bg-[var(--lg-bg-app)] text-xs text-[var(--lg-text-secondary)] space-y-1">
              <p className="font-semibold text-[var(--lg-text-primary)] flex items-center gap-1.5">
                <Database size={13} className="text-[var(--lg-accent)]" />
                Server-Constructed Isolation Architecture
              </p>
              <p className="text-[11px] leading-relaxed text-[var(--lg-text-muted)]">
                In the Week 1 backend workstream, <code className="font-mono text-[var(--lg-text-primary)]">tenant-registry.ts</code> will lazily construct and cache isolated Mongoose connections. Clients supply only validated JWTs and never connection strings or credentials.
              </p>
            </div>
          </div>
        )}
      </Drawer>
    </div>
  );
}
