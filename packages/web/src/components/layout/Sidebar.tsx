import React from 'react';
import { NavLink, useLocation, useNavigate } from 'react-router-dom';
import {
  LayoutDashboard,
  ArrowLeftRight,
  FileText,
  Users,
  BarChart2,
  Settings,
  ShieldCheck,
  LogOut,
} from 'lucide-react';
import { cn } from '@/lib/cn';
import { APP_NAME } from '@/lib/constants';

interface NavItemDef {
  label: string;
  href: string;
  icon: React.ReactNode;
  end?: boolean;
}

interface NavGroupDef {
  label: string;
  items: NavItemDef[];
}

const navGroups: NavGroupDef[] = [
  {
    label: 'Main',
    items: [
      { label: 'Overview',     href: '/',             icon: <LayoutDashboard size={15} strokeWidth={1.75} />, end: true },
      { label: 'Transactions', href: '/transactions',  icon: <ArrowLeftRight  size={15} strokeWidth={1.75} /> },
      { label: 'Invoices',     href: '/invoices',      icon: <FileText        size={15} strokeWidth={1.75} /> },
      { label: 'Tenants',      href: '/tenants',       icon: <Users           size={15} strokeWidth={1.75} /> },
    ],
  },
  {
    label: 'Insights',
    items: [
      { label: 'Analytics', href: '/analytics', icon: <BarChart2 size={15} strokeWidth={1.75} /> },
    ],
  },
  {
    label: 'System',
    items: [
      { label: 'Settings', href: '/settings', icon: <Settings size={15} strokeWidth={1.75} /> },
    ],
  },
];

interface SidebarProps {
  onNavigate?: () => void;
  className?: string;
}

function NavItem({
  item,
  onNavigate,
}: {
  item: NavItemDef;
  onNavigate?: () => void;
}): React.JSX.Element {
  const location = useLocation();
  const isActive = item.end
    ? location.pathname === item.href
    : location.pathname.startsWith(item.href);

  return (
    <NavLink
      to={item.href}
      end={item.end}
      onClick={onNavigate}
      aria-current={isActive ? 'page' : undefined}
      className={cn(
        'group flex items-center justify-between px-3 py-2.5 md:py-1.5 md:px-2.5 min-h-[44px] md:min-h-0 rounded-md',
        'text-xs font-medium transition-colors duration-100',
        'outline-none focus-visible:ring-1 focus-visible:ring-[var(--lg-focus-ring)]',
        isActive
          ? 'bg-[var(--lg-accent-muted)] text-[var(--lg-accent)] font-semibold'
          : 'text-[var(--lg-text-secondary)] hover:bg-[var(--lg-interactive-hover)] hover:text-[var(--lg-text-primary)]'
      )}
    >
      <div className="flex items-center gap-2.5">
        <span
          className={cn(
            'shrink-0 transition-colors',
            isActive ? 'text-[var(--lg-accent)]' : 'text-[var(--lg-text-muted)] group-hover:text-[var(--lg-text-primary)]'
          )}
          aria-hidden="true"
        >
          {item.icon}
        </span>
        <span>{item.label}</span>
      </div>

      {isActive && (
        <span className="w-1 h-3 rounded-full bg-[var(--lg-accent)]" aria-hidden="true" />
      )}
    </NavLink>
  );
}

export function Sidebar({ onNavigate, className }: SidebarProps): React.JSX.Element {
  const navigate = useNavigate();

  return (
    <nav
      aria-label="Primary navigation"
      className={cn(
        'flex flex-col h-full',
        'bg-[var(--lg-bg-sidebar)] border-r border-[var(--lg-border)] select-none',
        className
      )}
    >
      {/* ── Brand & Workspace Context ── */}
      <div className="flex items-center justify-between px-3 h-14 border-b border-[var(--lg-border)] shrink-0">
        <div className="flex items-center gap-2">
          <div
            className="flex items-center justify-center w-6 h-6 rounded-md bg-[var(--lg-accent)] text-white shadow-xs"
            aria-hidden="true"
          >
            <ShieldCheck size={14} strokeWidth={2.2} />
          </div>
          <div className="flex flex-col">
            <span className="text-xs font-semibold text-[var(--lg-text-primary)] tracking-tight leading-none">
              {APP_NAME}
            </span>
            <span className="text-[10px] text-[var(--lg-text-muted)] font-mono leading-tight mt-0.5">
              Control Plane
            </span>
          </div>
        </div>

        <span className="text-[10px] font-mono px-1.5 py-0.5 rounded border border-[var(--lg-warning)]/40 bg-[var(--lg-warning-muted)] text-[var(--lg-warning)] font-medium">
          DEMO
        </span>
      </div>

      {/* ── Navigation groups ── */}
      <div className="flex-1 overflow-y-auto py-3 px-2 space-y-4">
        {navGroups.map((group) => (
          <div key={group.label}>
            <p className="px-2 mb-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--lg-text-muted)]">
              {group.label}
            </p>
            <ul role="list" className="space-y-0.5">
              {group.items.map((item) => (
                <li key={item.href}>
                  <NavItem item={item} onNavigate={onNavigate} />
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>

      {/* ── Operator Profile Footer ── */}
      <div className="shrink-0 p-2 border-t border-[var(--lg-border)]">
        <div className="flex items-center justify-between p-1.5 rounded-md hover:bg-[var(--lg-interactive-hover)] transition-colors">
          <div className="flex items-center gap-2 min-w-0">
            <div
              aria-hidden="true"
              className="w-6 h-6 rounded-full bg-[var(--lg-bg-elevated)] border border-[var(--lg-border)] flex items-center justify-center shrink-0 text-[10px] font-medium text-[var(--lg-text-secondary)]"
            >
              OP
            </div>
            <div className="min-w-0">
              <p className="text-xs font-medium text-[var(--lg-text-primary)] truncate leading-tight">
                Operator
              </p>
              <p className="text-[10px] text-[var(--lg-text-muted)] truncate font-mono">
                super_admin
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              void navigate('/login');
            }}
            aria-label="Sign out to login"
            className="p-1 text-[var(--lg-text-muted)] hover:text-[var(--lg-error)] transition-colors cursor-pointer"
            title="Sign out"
          >
            <LogOut size={13} />
          </button>
        </div>
      </div>
    </nav>
  );
}
