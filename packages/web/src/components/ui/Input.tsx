import React, { useId } from 'react';
import { cn } from '@/lib/cn';

interface InputProps extends React.InputHTMLAttributes<HTMLInputElement> {
  label?: string;
  error?: string;
  hint?: string;
  /** Left-side icon slot — renders inside the input boundary */
  leadingIcon?: React.ReactNode;
  /** Right-side icon slot — renders inside the input boundary */
  trailingIcon?: React.ReactNode;
}

/**
 * LedgerGuard Input — controlled text input with accessible label and error messaging.
 *
 * Always provide a `label` or pair with an external `aria-label`.
 */
export const Input = React.forwardRef<HTMLInputElement, InputProps>(
  (
    {
      label,
      error,
      hint,
      leadingIcon,
      trailingIcon,
      className,
      id: externalId,
      disabled,
      ...props
    },
    ref
  ) => {
    const generatedId = useId();
    const id = externalId ?? generatedId;
    const errorId = `${id}-error`;
    const hintId = `${id}-hint`;

    const describedBy = [
      error ? errorId : null,
      hint ? hintId : null,
    ]
      .filter(Boolean)
      .join(' ') || undefined;

    return (
      <div className="flex flex-col gap-1.5">
        {label && (
          <label
            htmlFor={id}
            className="text-xs font-medium text-[var(--lg-text-secondary)]"
          >
            {label}
          </label>
        )}

        <div className="relative flex items-center">
          {leadingIcon && (
            <span
              className="absolute left-3 text-[var(--lg-text-muted)] pointer-events-none"
              aria-hidden="true"
            >
              {leadingIcon}
            </span>
          )}

          <input
            ref={ref}
            id={id}
            disabled={disabled}
            aria-invalid={error ? 'true' : undefined}
            aria-describedby={describedBy}
            className={cn(
              'w-full h-9 rounded-lg border text-sm text-[var(--lg-text-primary)]',
              'bg-[var(--lg-bg-surface)] placeholder:text-[var(--lg-text-muted)]',
              'transition-colors duration-150 outline-none',
              'focus:border-[var(--lg-accent)] focus:ring-1 focus:ring-[var(--lg-focus-ring)]',
              error
                ? 'border-[var(--lg-error)]'
                : 'border-[var(--lg-border)] hover:border-[var(--lg-text-muted)]',
              disabled && 'opacity-50 cursor-not-allowed pointer-events-none',
              leadingIcon ? 'pl-9' : 'pl-3',
              trailingIcon ? 'pr-9' : 'pr-3',
              className
            )}
            {...props}
          />

          {trailingIcon && (
            <span className="absolute right-3 text-[var(--lg-text-muted)]">
              {trailingIcon}
            </span>
          )}
        </div>

        {error && (
          <p id={errorId} role="alert" className="text-xs text-[var(--lg-error)]">
            {error}
          </p>
        )}
        {hint && !error && (
          <p id={hintId} className="text-xs text-[var(--lg-text-muted)]">
            {hint}
          </p>
        )}
      </div>
    );
  }
);

Input.displayName = 'Input';

