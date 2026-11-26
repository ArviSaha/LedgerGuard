import React from 'react';
import { Outlet } from 'react-router-dom';
import { cn } from '@/lib/cn';
import { Sidebar } from './Sidebar';
import { Header } from './Header';
import { MobileNav } from './MobileNav';
import { SIDEBAR_WIDTH } from '@/lib/constants';

/**
 * LedgerGuard AppShell — root layout component.
 *
 * Desktop layout:
 *   [Sidebar 240px] | [Header (top)] + [Main content (flex-1)]
 *
 * Mobile layout:
 *   [Header with hamburger] + [Main content full-width]
 *   Sidebar becomes a Radix Dialog drawer.
 *
 * Outlet renders the matched child route's page component.
 */
export function AppShell(): React.JSX.Element {
  return (
    <div className="flex h-dvh w-full overflow-hidden bg-[var(--lg-bg-app)]">
      {/* ── Desktop sidebar — hidden on mobile ── */}
      <div
        className="hidden md:flex md:flex-col md:shrink-0"
        style={{ width: SIDEBAR_WIDTH }}
        aria-hidden="false"
      >
        <Sidebar className="h-full" />
      </div>

      {/* ── Main area: header + scrollable content ── */}
      <div className="flex flex-col flex-1 min-w-0 overflow-hidden">
        <Header mobileNavTrigger={<MobileNav />} />

        <main
          id="main-content"
          tabIndex={-1}
          className={cn(
            'flex-1 overflow-y-auto overflow-x-hidden',
            'bg-[var(--lg-bg-app)]',
            'focus:outline-none'
          )}
        >
          {/* Skip to main content target */}
          <a
            href="#main-content"
            className={cn(
              'sr-only focus:not-sr-only',
              'focus:fixed focus:top-4 focus:left-4 focus:z-50',
              'focus:px-4 focus:py-2 focus:rounded-lg',
              'focus:bg-[var(--lg-accent)] focus:text-white focus:text-sm focus:font-medium'
            )}
          >
            Skip to main content
          </a>

          <div className="p-4 sm:p-6 md:p-8 max-w-[1400px] mx-auto w-full min-w-0">
            <Outlet />
          </div>
        </main>
      </div>
    </div>
  );
}

