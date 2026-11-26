import React from 'react';
import { cn } from '@/lib/cn';
import type { TransactionStatus, InvoiceStatus, TenantStatus, DbProvisioningStatus } from '@/types/domain';

type AnyStatus = TransactionStatus | InvoiceStatus | TenantStatus | DbProvisioningStatus;

interface StatusBadgeProps {
  status: AnyStatus;
  size?: 'sm' | 'md';
  className?: string;
}

const statusConfig: Record<
  string,
  { label: string; dotClass: string; bgClass: string; textClass: string }
> = {
  // Transactions
  succeeded: {
    label: 'Succeeded',
    dotClass: 'bg-[var(--lg-success)]',
    bgClass: 'bg-[var(--lg-success-muted)]',
    textClass: 'text-[var(--lg-success)]',
  },
  pending: {
    label: 'Pending',
    dotClass: 'bg-[var(--lg-warning)]',
    bgClass: 'bg-[var(--lg-warning-muted)]',
    textClass: 'text-[var(--lg-warning)]',
  },
  failed: {
    label: 'Failed',
    dotClass: 'bg-[var(--lg-error)]',
    bgClass: 'bg-[var(--lg-error-muted)]',
    textClass: 'text-[var(--lg-error)]',
  },
  refunded: {
    label: 'Refunded',
    dotClass: 'bg-[var(--lg-neutral)]',
    bgClass: 'bg-[var(--lg-neutral-muted)]',
    textClass: 'text-[var(--lg-neutral)]',
  },

  // Invoices
  paid: {
    label: 'Paid',
    dotClass: 'bg-[var(--lg-success)]',
    bgClass: 'bg-[var(--lg-success-muted)]',
    textClass: 'text-[var(--lg-success)]',
  },
  open: {
    label: 'Open',
    dotClass: 'bg-[var(--lg-warning)]',
    bgClass: 'bg-[var(--lg-warning-muted)]',
    textClass: 'text-[var(--lg-warning)]',
  },
  past_due: {
    label: 'Past Due',
    dotClass: 'bg-[var(--lg-error)]',
    bgClass: 'bg-[var(--lg-error-muted)]',
    textClass: 'text-[var(--lg-error)]',
  },
  void: {
    label: 'Void',
    dotClass: 'bg-[var(--lg-text-muted)]',
    bgClass: 'bg-[var(--lg-bg-elevated)]',
    textClass: 'text-[var(--lg-text-muted)]',
  },

  // Tenants
  active: {
    label: 'Active',
    dotClass: 'bg-[var(--lg-success)]',
    bgClass: 'bg-[var(--lg-success-muted)]',
    textClass: 'text-[var(--lg-success)]',
  },
  suspended: {
    label: 'Suspended',
    dotClass: 'bg-[var(--lg-error)]',
    bgClass: 'bg-[var(--lg-error-muted)]',
    textClass: 'text-[var(--lg-error)]',
  },
  provisioning: {
    label: 'Provisioning',
    dotClass: 'bg-[var(--lg-warning)]',
    bgClass: 'bg-[var(--lg-warning-muted)]',
    textClass: 'text-[var(--lg-warning)]',
  },

  // Database Provisioning
  provisioned: {
    label: 'Provisioned',
    dotClass: 'bg-[var(--lg-success)]',
    bgClass: 'bg-[var(--lg-success-muted)]',
    textClass: 'text-[var(--lg-success)]',
  },
  migrating: {
    label: 'Migrating',
    dotClass: 'bg-[var(--lg-accent)]',
    bgClass: 'bg-[var(--lg-accent-muted)]',
    textClass: 'text-[var(--lg-accent)]',
  },
};

export function StatusBadge({ status, size = 'md', className }: StatusBadgeProps): React.JSX.Element {
  const config = statusConfig[status] ?? {
    label: status,
    dotClass: 'bg-[var(--lg-text-muted)]',
    bgClass: 'bg-[var(--lg-bg-elevated)]',
    textClass: 'text-[var(--lg-text-secondary)]',
  };

  const sizeClasses =
    size === 'sm'
      ? 'px-1.5 py-0.5 text-[10px] gap-1'
      : 'px-2 py-0.5 text-xs gap-1.5';

  return (
    <span
      className={cn(
        'inline-flex items-center rounded font-medium tracking-tight',
        sizeClasses,
        config.bgClass,
        config.textClass,
        className
      )}
      aria-label={`Status: ${config.label}`}
    >
      <span
        className={cn(
          'rounded-full shrink-0',
          size === 'sm' ? 'w-1 h-1' : 'w-1.5 h-1.5',
          config.dotClass
        )}
        aria-hidden="true"
      />
      {config.label}
    </span>
  );
}

