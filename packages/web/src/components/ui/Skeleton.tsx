import React from 'react';
import { cn } from '@/lib/cn';

interface SkeletonProps extends React.HTMLAttributes<HTMLDivElement> {
  className?: string;
  /** Accessible description for screen readers */
  'aria-label'?: string;
}

/**
 * LedgerGuard Skeleton — loading placeholder.
 * Use in place of content while data is being fetched.
 * Never display zero values in numeric fields while loading.
 */
export function Skeleton({
  className,
  'aria-label': ariaLabel = 'Loading…',
  ...props
}: SkeletonProps): React.JSX.Element {
  return (
    <div
      role="status"
      aria-label={ariaLabel}
      className={cn(
        'animate-pulse rounded-md bg-[var(--lg-bg-elevated)]',
        className
      )}
      {...props}
    />
  );
}

/** Convenience composition for a card-shaped skeleton */
export function SkeletonCard({ className }: { className?: string }): React.JSX.Element {
  return (
    <div
      role="status"
      aria-label="Loading…"
      className={cn(
        'rounded-xl border border-[var(--lg-border)] bg-[var(--lg-bg-surface)] p-5 space-y-3',
        className
      )}
    >
      <Skeleton className="h-4 w-1/3" />
      <Skeleton className="h-8 w-1/2" />
      <Skeleton className="h-3 w-2/3" />
    </div>
  );
}

/** Convenience composition for a table-row skeleton */
export function SkeletonRow({ columns = 4 }: { columns?: number }): React.JSX.Element {
  return (
    <div
      role="status"
      aria-label="Loading row…"
      className="flex items-center gap-4 py-3 px-4"
    >
      {Array.from({ length: columns }).map((_, i) => (
        <Skeleton
          key={i}
          className="h-4 flex-1"
          style={{ opacity: 1 - i * 0.1 }}
        />
      ))}
    </div>
  );
}

