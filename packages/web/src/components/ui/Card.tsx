import React from 'react';
import { cn } from '@/lib/cn';

interface CardProps {
  children: React.ReactNode;
  className?: string;
  /** Elevated variant uses --lg-bg-elevated for a subtle lifted appearance */
  elevated?: boolean;
  /** Pass an accessible heading or aria-label for screen readers */
  'aria-label'?: string;
  as?: 'div' | 'section' | 'article';
}

interface CardHeaderProps {
  children: React.ReactNode;
  className?: string;
}

interface CardTitleProps {
  children: React.ReactNode;
  className?: string;
  as?: 'h1' | 'h2' | 'h3' | 'h4';
}

interface CardDescriptionProps {
  children: React.ReactNode;
  className?: string;
}

interface CardContentProps {
  children: React.ReactNode;
  className?: string;
}

interface CardFooterProps {
  children: React.ReactNode;
  className?: string;
}

/**
 * LedgerGuard Card — primary surface container.
 * Composed of Card, CardHeader, CardTitle, CardDescription, CardContent, CardFooter.
 */
export function Card({
  children,
  className,
  elevated = false,
  'aria-label': ariaLabel,
  as: Tag = 'div',
}: CardProps): React.JSX.Element {
  return (
    <Tag
      aria-label={ariaLabel}
      className={cn(
        'rounded-xl border border-[var(--lg-border)] min-w-0 overflow-hidden',
        elevated ? 'bg-[var(--lg-bg-elevated)]' : 'bg-[var(--lg-bg-surface)]',
        className
      )}
    >
      {children}
    </Tag>
  );
}

export function CardHeader({ children, className }: CardHeaderProps): React.JSX.Element {
  return (
    <div className={cn('px-5 pt-5 pb-0', className)}>
      {children}
    </div>
  );
}

export function CardTitle({
  children,
  className,
  as: Tag = 'h3',
}: CardTitleProps): React.JSX.Element {
  return (
    <Tag
      className={cn(
        'text-sm font-semibold text-[var(--lg-text-primary)] tracking-tight',
        className
      )}
    >
      {children}
    </Tag>
  );
}

export function CardDescription({ children, className }: CardDescriptionProps): React.JSX.Element {
  return (
    <p className={cn('text-xs text-[var(--lg-text-muted)] mt-0.5', className)}>
      {children}
    </p>
  );
}

export function CardContent({ children, className }: CardContentProps): React.JSX.Element {
  return <div className={cn('px-5 py-5', className)}>{children}</div>;
}

export function CardFooter({ children, className }: CardFooterProps): React.JSX.Element {
  return (
    <div
      className={cn(
        'px-5 py-4 border-t border-[var(--lg-border)] flex items-center gap-3',
        className
      )}
    >
      {children}
    </div>
  );
}

