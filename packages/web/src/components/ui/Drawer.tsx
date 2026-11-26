import React from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { X } from 'lucide-react';
import { cn } from '@/lib/cn';

interface DrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  children: React.ReactNode;
  width?: string;
}

export function Drawer({
  open,
  onOpenChange,
  title,
  description,
  children,
  width = 'max-w-xl',
}: DrawerProps): React.JSX.Element {
  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        {/* Backdrop */}
        <DialogPrimitive.Overlay
          className={cn(
            'fixed inset-0 z-50 bg-black/50 backdrop-blur-[2px]',
            'data-[state=open]:animate-in data-[state=open]:fade-in-0',
            'data-[state=closed]:animate-out data-[state=closed]:fade-out-0'
          )}
        />

        {/* Slide-over panel */}
        <DialogPrimitive.Content
          aria-label={title}
          className={cn(
            'fixed inset-y-0 right-0 z-50 flex flex-col w-full',
            'bg-[var(--lg-bg-surface)] border-l border-[var(--lg-border)] shadow-2xl',
            'duration-200 ease-out',
            'data-[state=open]:animate-in data-[state=open]:slide-in-from-right',
            'data-[state=closed]:animate-out data-[state=closed]:slide-out-to-right',
            width
          )}
        >
          {/* Header */}
          <div className="flex items-center justify-between px-6 py-4 border-b border-[var(--lg-border)] shrink-0">
            <div>
              <DialogPrimitive.Title className="text-base font-semibold text-[var(--lg-text-primary)]">
                {title}
              </DialogPrimitive.Title>
              {description && (
                <DialogPrimitive.Description className="text-xs text-[var(--lg-text-muted)] mt-0.5">
                  {description}
                </DialogPrimitive.Description>
              )}
            </div>

            <DialogPrimitive.Close asChild>
              <button
                aria-label="Close panel"
                className={cn(
                  'flex items-center justify-center w-11 h-11 min-w-[44px] min-h-[44px] sm:w-8 sm:h-8 sm:min-w-0 sm:min-h-0 rounded-lg',
                  'text-[var(--lg-text-muted)] hover:text-[var(--lg-text-primary)]',
                  'hover:bg-[var(--lg-interactive-hover)] transition-colors'
                )}
              >
                <X size={16} strokeWidth={1.75} />
              </button>
            </DialogPrimitive.Close>
          </div>

          {/* Body */}
          <div className="flex-1 overflow-y-auto p-6 space-y-6">
            {children}
          </div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

