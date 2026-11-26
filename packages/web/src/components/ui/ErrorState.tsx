import React from 'react';
import { AlertTriangle } from 'lucide-react';
import { cn } from '@/lib/cn';
import { Button } from './Button';

interface ErrorStateProps {
  title?: string;
  description?: string;
  onRetry?: () => void;
  className?: string;
}

/**
 * LedgerGuard ErrorState — structured error presentation.
 * Never expose stack traces, server internals or secrets.
 * Always provide a retry path where recovery is possible.
 */
export function ErrorState({
  title = 'Something went wrong',
  description = 'An unexpected error occurred. Please try again.',
  onRetry,
  className,
}: ErrorStateProps): React.JSX.Element {
  return (
    <div
      role="alert"
      className={cn(
        'flex flex-col items-center justify-center gap-3 py-16 px-6 text-center',
        className
      )}
    >
      <div
        className="flex items-center justify-center w-12 h-12 rounded-xl bg-[var(--lg-error-muted)] text-[var(--lg-error)]"
        aria-hidden="true"
      >
        <AlertTriangle size={22} strokeWidth={1.5} />
      </div>
      <div className="space-y-1 max-w-xs">
        <p className="text-sm font-medium text-[var(--lg-text-primary)]">{title}</p>
        <p className="text-xs text-[var(--lg-text-muted)] leading-relaxed">{description}</p>
      </div>
      {onRetry && (
        <Button variant="secondary" size="sm" onClick={onRetry} className="mt-1">
          Try again
        </Button>
      )}
    </div>
  );
}

