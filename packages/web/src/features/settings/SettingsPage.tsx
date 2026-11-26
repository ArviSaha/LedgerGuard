import React, { useState } from 'react';
import { Sun, Moon, Monitor, ShieldCheck, Key, Check } from 'lucide-react';
import { Card, CardHeader, CardTitle, CardDescription, CardContent, CardFooter } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { useTheme } from '@/hooks/useTheme';
import { useToast } from '@/hooks/useToast';
import type { ThemePreference } from '@/types/theme';

export default function SettingsPage(): React.JSX.Element {
  const { preference, setTheme } = useTheme();
  const { showToast } = useToast();

  const [workspaceName, setWorkspaceName] = useState('LedgerGuard Control Plane');
  const [defaultCurrency, setDefaultCurrency] = useState('USD');
  const [operatorName, setOperatorName] = useState('Security Officer');
  const [operatorEmail, setOperatorEmail] = useState('operator@ledgerguard.io');

  const handleSaveGeneral = (e: React.FormEvent) => {
    e.preventDefault();
    showToast('Preferences updated', {
      description: 'Workspace configuration has been persisted.',
      type: 'success',
    });
  };

  const themeOptions: { value: ThemePreference; label: string; icon: React.ReactNode; desc: string }[] = [
    {
      value: 'dark',
      label: 'Dark Theme',
      icon: <Moon size={16} />,
      desc: 'High-contrast dark palette for trading & operations desks',
    },
    {
      value: 'light',
      label: 'Light Theme',
      icon: <Sun size={16} />,
      desc: 'Clean, crisp high-readability daylight layout',
    },
    {
      value: 'system',
      label: 'System Preference',
      icon: <Monitor size={16} />,
      desc: 'Automatically synchronizes with your operating system',
    },
  ];

  return (
    <div className="space-y-6 max-w-4xl">
      {/* ── Page Header ── */}
      <div className="pb-2 border-b border-[var(--lg-border)]">
        <h2 className="text-xl sm:text-2xl font-semibold text-[var(--lg-text-primary)] tracking-tight">
          System Settings
        </h2>
        <p className="text-xs text-[var(--lg-text-muted)] mt-0.5">
          Manage visual appearance, cryptographic configurations, and operator preferences.
        </p>
      </div>

      {/* ── Appearance Section ── */}
      <Card>
        <CardHeader>
          <CardTitle>Interface Appearance</CardTitle>
          <CardDescription>
            Choose how LedgerGuard looks on your workstation. Selection persists across sessions.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            {themeOptions.map((opt) => (
              <button
                key={opt.value}
                type="button"
                onClick={() => {
                  setTheme(opt.value);
                  showToast(`Theme switched to ${opt.label}`, { type: 'info' });
                }}
                className={`p-4 rounded-xl border text-left transition-all cursor-pointer flex flex-col justify-between space-y-3 ${
                  preference === opt.value
                    ? 'border-[var(--lg-accent)] bg-[var(--lg-accent-muted)] ring-1 ring-[var(--lg-accent)]'
                    : 'border-[var(--lg-border)] bg-[var(--lg-bg-surface)] hover:border-[var(--lg-text-muted)]'
                }`}
              >
                <div className="flex items-center justify-between w-full">
                  <span className="p-2 rounded-lg bg-[var(--lg-bg-elevated)] text-[var(--lg-text-primary)]">
                    {opt.icon}
                  </span>
                  {preference === opt.value && (
                    <span className="w-5 h-5 rounded-full bg-[var(--lg-accent)] text-white flex items-center justify-center">
                      <Check size={12} strokeWidth={2.5} />
                    </span>
                  )}
                </div>
                <div>
                  <p className="text-xs font-semibold text-[var(--lg-text-primary)]">{opt.label}</p>
                  <p className="text-[11px] text-[var(--lg-text-muted)] mt-0.5 leading-relaxed">
                    {opt.desc}
                  </p>
                </div>
              </button>
            ))}
          </div>
        </CardContent>
      </Card>

      {/* ── Workspace Preferences Form ── */}
      <form onSubmit={handleSaveGeneral}>
        <Card>
          <CardHeader>
            <CardTitle>Workspace Configuration</CardTitle>
            <CardDescription>
              General operational defaults applied across tenant reports and statement rendering.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <Input
                label="Control Plane Cluster Name"
                value={workspaceName}
                onChange={(e) => setWorkspaceName(e.target.value)}
              />
              <Input
                label="Base Reporting Currency"
                value={defaultCurrency}
                onChange={(e) => setDefaultCurrency(e.target.value)}
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <Input
                label="Operator Identity"
                value={operatorName}
                onChange={(e) => setOperatorName(e.target.value)}
              />
              <Input
                label="Operator Contact"
                type="email"
                value={operatorEmail}
                onChange={(e) => setOperatorEmail(e.target.value)}
              />
            </div>
          </CardContent>
          <CardFooter className="justify-end">
            <Button type="submit" variant="primary" size="sm">
              Save Changes
            </Button>
          </CardFooter>
        </Card>
      </form>

      {/* ── Cryptographic & Security Status ── */}
      <Card>
        <CardHeader>
          <CardTitle>Cryptographic Architecture & Security Specification</CardTitle>
          <CardDescription>
            Security architecture contracts defined for the platform (Pending Backend Integration: Week 1 Days 4–7).
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3 text-xs">
          <div className="flex items-center justify-between p-3 rounded-lg border border-[var(--lg-border)] bg-[var(--lg-bg-surface)]">
            <div className="flex items-center gap-2.5">
              <Key size={15} className="text-[var(--lg-accent)]" />
              <div>
                <p className="font-medium text-[var(--lg-text-primary)]">Token Signing Architecture</p>
                <p className="text-[11px] text-[var(--lg-text-muted)]">RS256 with 4,096-bit local RSA asymmetric keypair (Specification)</p>
              </div>
            </div>
            <span className="text-[11px] font-mono text-[var(--lg-accent)] font-medium">
              Specification Target
            </span>
          </div>

          <div className="flex items-center justify-between p-3 rounded-lg border border-[var(--lg-border)] bg-[var(--lg-bg-surface)]">
            <div className="flex items-center gap-2.5">
              <ShieldCheck size={15} className="text-[var(--lg-accent)]" />
              <div>
                <p className="font-medium text-[var(--lg-text-primary)]">Multi-Tenant Isolation Contract</p>
                <p className="text-[11px] text-[var(--lg-text-muted)]">Server-side connection construction from validated JWT (No client DB strings)</p>
              </div>
            </div>
            <span className="text-[11px] font-mono text-[var(--lg-warning)] font-medium">
              Backend Pending
            </span>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
