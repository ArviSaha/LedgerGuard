import React from 'react';
import { cn } from '@/lib/cn';
import { Button } from './Button';

interface EmptyStateProps {
  icon?: React.ReactNode;
  title: string;
  description?: string;
  action?: {
    label: string;
    onClick: () => void;
  };
  className?: string;
}

/**
 * LedgerGuard EmptyState — structured placeholder for empty data views.
 * Provides context and a next step where appropriate.
 * Do not fabricate content to fill empty states.
 */
export function EmptyState({
  icon,
  title,
  description,
  action,
  className,
}: EmptyStateProps): React.JSX.Element {
  return (
    <div
      role="status"
      aria-label={title}
      className={cn(
        'flex flex-col items-center justify-center gap-3 py-16 px-6 text-center',
        className
      )}
    >
      {icon && (
        <div
          className="flex items-center justify-center w-12 h-12 rounded-xl bg-[var(--lg-bg-elevated)] text-[var(--lg-text-muted)]"
          aria-hidden="true"
        >
          {icon}
        </div>
      )}
      <div className="space-y-1 max-w-xs">
        <p className="text-sm font-medium text-[var(--lg-text-primary)]">{title}</p>
        {description && (
          <p className="text-xs text-[var(--lg-text-muted)] leading-relaxed">{description}</p>
        )}
      </div>
      {action && (
        <Button variant="secondary" size="sm" onClick={action.onClick} className="mt-1">
          {action.label}
        </Button>
      )}
    </div>
  );
}

