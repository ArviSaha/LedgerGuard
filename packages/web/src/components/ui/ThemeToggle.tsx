import React from 'react';
import * as DropdownMenuPrimitive from '@radix-ui/react-dropdown-menu';
import { Monitor, Moon, Sun } from 'lucide-react';
import { cn } from '@/lib/cn';
import { useTheme } from '@/hooks/useTheme';
import type { ThemePreference } from '@/types/theme';

interface ThemeOption {
  value: ThemePreference;
  label: string;
  icon: React.ReactNode;
}

const themeOptions: ThemeOption[] = [
  { value: 'light', label: 'Light', icon: <Sun size={14} strokeWidth={1.75} /> },
  { value: 'dark',  label: 'Dark',  icon: <Moon size={14} strokeWidth={1.75} /> },
  { value: 'system', label: 'System', icon: <Monitor size={14} strokeWidth={1.75} /> },
];

function CurrentThemeIcon({ preference }: { preference: ThemePreference }): React.JSX.Element {
  switch (preference) {
    case 'light':  return <Sun size={16} strokeWidth={1.75} />;
    case 'dark':   return <Moon size={16} strokeWidth={1.75} />;
    case 'system': return <Monitor size={16} strokeWidth={1.75} />;
  }
}

/**
 * LedgerGuard ThemeToggle — three-way theme selector dropdown.
 * Persists selection to localStorage.
 * Icon-only button includes accessible label.
 */
export function ThemeToggle(): React.JSX.Element {
  const { preference, setTheme } = useTheme();

  return (
    <DropdownMenuPrimitive.Root>
      <DropdownMenuPrimitive.Trigger asChild>
        <button
          aria-label={`Theme: ${preference}. Click to change.`}
          className={cn(
            'flex items-center justify-center w-11 h-11 min-w-[44px] min-h-[44px] sm:w-8 sm:h-8 sm:min-w-0 sm:min-h-0 rounded-lg',
            'text-[var(--lg-text-muted)]',
            'hover:text-[var(--lg-text-primary)] hover:bg-[var(--lg-interactive-hover)]',
            'transition-colors duration-150',
            'focus-visible:outline-2 focus-visible:outline-[var(--lg-focus-ring)] focus-visible:outline-offset-1'
          )}
        >
          <CurrentThemeIcon preference={preference} />
        </button>
      </DropdownMenuPrimitive.Trigger>

      <DropdownMenuPrimitive.Portal>
        <DropdownMenuPrimitive.Content
          align="end"
          sideOffset={8}
          className={cn(
            'z-50 min-w-[140px] p-1 rounded-xl',
            'bg-[var(--lg-bg-elevated)] border border-[var(--lg-border)]',
            'shadow-lg',
            'animate-in fade-in-0 zoom-in-95 data-[state=closed]:animate-out data-[state=closed]:fade-out-0'
          )}
        >
          {themeOptions.map((opt) => (
            <DropdownMenuPrimitive.Item
              key={opt.value}
              onSelect={() => setTheme(opt.value)}
              className={cn(
                'flex items-center gap-2.5 px-3 py-2.5 sm:px-2.5 sm:py-1.5 min-h-[44px] sm:min-h-0 rounded-lg',
                'text-xs font-medium cursor-pointer outline-none',
                'transition-colors duration-100',
                preference === opt.value
                  ? 'text-[var(--lg-accent)] bg-[var(--lg-accent-muted)]'
                  : 'text-[var(--lg-text-secondary)] hover:text-[var(--lg-text-primary)] hover:bg-[var(--lg-interactive-hover)]'
              )}
            >
              <span className="shrink-0">{opt.icon}</span>
              {opt.label}
              {preference === opt.value && (
                <span className="ml-auto w-1.5 h-1.5 rounded-full bg-[var(--lg-accent)]" />
              )}
            </DropdownMenuPrimitive.Item>
          ))}
        </DropdownMenuPrimitive.Content>
      </DropdownMenuPrimitive.Portal>
    </DropdownMenuPrimitive.Root>
  );
}

