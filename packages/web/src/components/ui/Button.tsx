import React from 'react';
import { Slot } from '@radix-ui/react-slot';
import { cn } from '@/lib/cn';

type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'outline';
type ButtonSize = 'sm' | 'md' | 'lg';

interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  /** Render as child element via Radix Slot (useful for Link-as-button patterns) */
  asChild?: boolean;
}

const variantStyles: Record<ButtonVariant, string> = {
  primary: [
    'bg-[var(--lg-accent)] text-white',
    'hover:bg-[var(--lg-accent-hover)]',
    'focus-visible:ring-2 focus-visible:ring-[var(--lg-focus-ring)] focus-visible:ring-offset-1',
    'disabled:opacity-50 disabled:cursor-not-allowed',
  ].join(' '),

  secondary: [
    'bg-[var(--lg-bg-elevated)] text-[var(--lg-text-primary)] border border-[var(--lg-border)]',
    'hover:bg-[var(--lg-interactive-hover)]',
    'focus-visible:ring-2 focus-visible:ring-[var(--lg-focus-ring)] focus-visible:ring-offset-1',
    'disabled:opacity-50 disabled:cursor-not-allowed',
  ].join(' '),

  ghost: [
    'text-[var(--lg-text-secondary)]',
    'hover:bg-[var(--lg-interactive-hover)] hover:text-[var(--lg-text-primary)]',
    'focus-visible:ring-2 focus-visible:ring-[var(--lg-focus-ring)]',
    'disabled:opacity-50 disabled:cursor-not-allowed',
  ].join(' '),

  outline: [
    'border border-[var(--lg-border)] text-[var(--lg-text-primary)] bg-transparent',
    'hover:border-[var(--lg-text-muted)] hover:bg-[var(--lg-interactive-hover)]',
    'focus-visible:ring-2 focus-visible:ring-[var(--lg-focus-ring)]',
    'disabled:opacity-50 disabled:cursor-not-allowed',
  ].join(' '),

  danger: [
    'bg-[var(--lg-error)] text-white',
    'hover:opacity-90',
    'focus-visible:ring-2 focus-visible:ring-[var(--lg-error)] focus-visible:ring-offset-1',
    'disabled:opacity-50 disabled:cursor-not-allowed',
  ].join(' '),
};

const sizeStyles: Record<ButtonSize, string> = {
  sm: 'h-8 px-3 text-xs gap-1.5',
  md: 'h-9 px-4 text-sm gap-2',
  lg: 'h-10 px-5 text-sm gap-2',
};

/**
 * LedgerGuard Button — primary interactive control.
 *
 * Supports all standard button variants, three sizes, loading state,
 * and disabled state. Use `asChild` with Radix Slot to render as a
 * React Router Link while maintaining button styles.
 */
export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  (
    {
      variant = 'primary',
      size = 'md',
      loading = false,
      asChild = false,
      disabled,
      className,
      children,
      ...props
    },
    ref
  ) => {
    const Comp = asChild ? Slot : 'button';

    return (
      <Comp
        ref={ref}
        disabled={disabled ?? loading}
        aria-disabled={disabled ?? loading}
        className={cn(
          'inline-flex items-center justify-center font-medium rounded-lg',
          'transition-colors duration-150',
          'whitespace-nowrap select-none',
          variantStyles[variant],
          sizeStyles[size],
          className
        )}
        {...props}
      >
        {loading ? (
          <>
            <span className="sr-only">Loading</span>
            <svg
              className="animate-spin h-4 w-4 shrink-0"
              xmlns="http://www.w3.org/2000/svg"
              fill="none"
              viewBox="0 0 24 24"
              aria-hidden="true"
            >
              <circle
                className="opacity-25"
                cx="12"
                cy="12"
                r="10"
                stroke="currentColor"
                strokeWidth="4"
              />
              <path
                className="opacity-75"
                fill="currentColor"
                d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z"
              />
            </svg>
            {children}
          </>
        ) : (
          children
        )}
      </Comp>
    );
  }
);

Button.displayName = 'Button';

