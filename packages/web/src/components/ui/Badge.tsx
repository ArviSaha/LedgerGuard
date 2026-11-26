import React from 'react';
import { cn } from '@/lib/cn';

type BadgeVariant = 'default' | 'success' | 'warning' | 'error' | 'accent' | 'outline';

interface BadgeProps {
  variant?: BadgeVariant;
  children: React.ReactNode;
  className?: string;
  /** Accessible label when colour alone is insufficient */
  'aria-label'?: string;
}

const variantStyles: Record<BadgeVariant, string> = {
  default: 'bg-[var(--lg-bg-elevated)] text-[var(--lg-text-secondary)] border border-[var(--lg-border)]',
  success: 'bg-[var(--lg-success-muted)] text-[var(--lg-success)]',
  warning: 'bg-[var(--lg-warning-muted)] text-[var(--lg-warning)]',
  error:   'bg-[var(--lg-error-muted)] text-[var(--lg-error)]',
  accent:  'bg-[var(--lg-accent-muted)] text-[var(--lg-accent)]',
  outline: 'bg-transparent text-[var(--lg-text-secondary)] border border-[var(--lg-border)]',
};

/**
 * LedgerGuard Badge — status indicator and label chip.
 *
 * IMPORTANT: Never rely on colour alone to communicate status.
 * Always pair with a text label (success/warning/error/etc.) inside the badge.
 */
export function Badge({
  variant = 'default',
  children,
  className,
  'aria-label': ariaLabel,
}: BadgeProps): React.JSX.Element {
  return (
    <span
      aria-label={ariaLabel}
      className={cn(
        'inline-flex items-center gap-1 px-2 py-0.5',
        'text-xs font-medium rounded-md',
        'whitespace-nowrap',
        variantStyles[variant],
        className
      )}
    >
      {children}
    </span>
  );
}

