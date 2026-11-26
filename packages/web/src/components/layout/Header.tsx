import React from 'react';
import { useLocation, Link } from 'react-router-dom';
import { cn } from '@/lib/cn';
import { ThemeToggle } from '@/components/ui/ThemeToggle';

const pageTitles: Record<string, string> = {
  '/':             'Overview',
  '/transactions': 'Transactions',
  '/invoices':     'Invoices',
  '/tenants':      'Tenants',
  '/analytics':    'Analytics',
  '/settings':     'Settings',
};

function getPageTitle(pathname: string): string {
  if (pageTitles[pathname]) return pageTitles[pathname];
  const segment = `/${pathname.split('/')[1] ?? ''}`;
  return pageTitles[segment] ?? 'Overview';
}

interface HeaderProps {
  mobileNavTrigger?: React.ReactNode;
  className?: string;
}

export function Header({ mobileNavTrigger, className }: HeaderProps): React.JSX.Element {
  const location = useLocation();
  const title = getPageTitle(location.pathname);

  return (
    <header
      className={cn(
        'flex items-center justify-between',
        'h-14 px-4 sm:px-6 shrink-0',
        'bg-[var(--lg-bg-sidebar)] border-b border-[var(--lg-border)]',
        className
      )}
    >
      {/* Left: mobile nav trigger + breadcrumb */}
      <div className="flex items-center gap-2.5">
        {mobileNavTrigger}
        <div className="flex items-center gap-1.5 text-xs text-[var(--lg-text-muted)]">
          <Link to="/" className="hover:text-[var(--lg-text-primary)] transition-colors">
            Console
          </Link>
          <span>/</span>
          <span className="text-xs font-semibold text-[var(--lg-text-primary)]">
            {title}
          </span>
        </div>
      </div>

      {/* Right: environment status & controls */}
      <div className="flex items-center gap-2.5">
        <div
          title="Frontend demonstration environment: Backend API not connected"
          className="hidden md:flex items-center gap-1.5 px-2 py-0.5 rounded border border-[var(--lg-border)] bg-[var(--lg-bg-surface)] text-[11px] font-mono text-[var(--lg-text-muted)]"
        >
          <span className="w-1.5 h-1.5 rounded-full bg-[var(--lg-warning)]" />
          <span className="text-[var(--lg-warning)] font-medium">DEMO MODE</span>
          <span className="text-[var(--lg-border)]">|</span>
          <span>API Disconnected</span>
        </div>

        <ThemeToggle />
      </div>
    </header>
  );
}
