import React, { useState, useCallback, useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { Menu, X } from 'lucide-react';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { cn } from '@/lib/cn';
import { Sidebar } from './Sidebar';

/**
 * LedgerGuard MobileNav — drawer-based navigation for mobile viewports.
 *
 * Renders a hamburger trigger in the header area.
 * Closes automatically when the user navigates to a new route.
 * Traps focus within the drawer when open (Radix Dialog handles this).
 */
export function MobileNav(): React.JSX.Element {
  const [open, setOpen] = useState(false);
  const location = useLocation();

  // Close on route change
  useEffect(() => {
    setOpen(false);
  }, [location.pathname]);

  const handleClose = useCallback(() => setOpen(false), []);

  return (
    <DialogPrimitive.Root open={open} onOpenChange={setOpen}>
      <DialogPrimitive.Trigger asChild>
        <button
          aria-label={open ? 'Close navigation' : 'Open navigation'}
          aria-expanded={open}
          aria-controls="mobile-nav-drawer"
          className={cn(
            'flex items-center justify-center w-11 h-11 min-w-[44px] min-h-[44px] rounded-lg',
            'text-[var(--lg-text-secondary)]',
            'hover:text-[var(--lg-text-primary)] hover:bg-[var(--lg-interactive-hover)]',
            'transition-colors duration-150',
            'focus-visible:outline-2 focus-visible:outline-[var(--lg-focus-ring)] focus-visible:outline-offset-1',
            'md:hidden' // only visible on mobile
          )}
        >
          {open ? (
            <X size={18} strokeWidth={1.75} />
          ) : (
            <Menu size={18} strokeWidth={1.75} />
          )}
        </button>
      </DialogPrimitive.Trigger>

      <DialogPrimitive.Portal>
        {/* Overlay */}
        <DialogPrimitive.Overlay
          className={cn(
            'fixed inset-0 z-40 bg-black/60',
            'data-[state=open]:animate-in data-[state=open]:fade-in-0',
            'data-[state=closed]:animate-out data-[state=closed]:fade-out-0'
          )}
        />

        {/* Drawer */}
        <DialogPrimitive.Content
          id="mobile-nav-drawer"
          aria-label="Navigation menu"
          className={cn(
            'fixed inset-y-0 left-0 z-50 w-[280px]',
            'data-[state=open]:animate-in data-[state=open]:slide-in-from-left',
            'data-[state=closed]:animate-out data-[state=closed]:slide-out-to-left',
            'duration-200'
          )}
        >
          <Sidebar onNavigate={handleClose} className="h-full w-full" />
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

