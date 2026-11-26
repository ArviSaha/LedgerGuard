import React, { useState } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { ShieldCheck, Eye, EyeOff, ArrowRight } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Card, CardContent } from '@/components/ui/Card';
import { APP_NAME, APP_TAGLINE } from '@/lib/constants';

export default function LoginPage(): React.JSX.Element {
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!email.trim()) {
      setError('Email address is required');
      return;
    }

    if (!email.includes('@')) {
      setError('Please provide a valid email address');
      return;
    }

    if (password.length < 6) {
      setError('Password must be at least 6 characters');
      return;
    }

    setLoading(true);

    // Simulate authenticating session
    setTimeout(() => {
      setLoading(false);
      void navigate('/');
    }, 700);
  };

  const handleUseDemo = () => {
    setEmail('operator@ledgerguard.io');
    setPassword('demoguard2026!');
    setError(null);
  };

  return (
    <div className="min-h-screen flex flex-col justify-center items-center px-4 py-12 bg-[var(--lg-bg-app)]">
      <div className="w-full max-w-[380px] space-y-6">
        {/* Brand identity */}
        <div className="flex flex-col items-center text-center space-y-2">
          <div className="flex items-center justify-center w-10 h-10 rounded-xl bg-[var(--lg-accent)] shadow-sm">
            <ShieldCheck size={22} className="text-white" strokeWidth={2} />
          </div>
          <div>
            <h1 className="text-xl font-semibold text-[var(--lg-text-primary)] tracking-tight">
              {APP_NAME}
            </h1>
            <p className="text-xs text-[var(--lg-text-muted)] mt-0.5">
              {APP_TAGLINE}
            </p>
          </div>
        </div>

        {/* Demo environment banner */}
        <div className="p-3 rounded-lg border border-[var(--lg-warning)]/30 bg-[var(--lg-warning-muted)] text-xs text-[var(--lg-text-secondary)] space-y-1.5">
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-1.5 font-medium text-[var(--lg-warning)]">
              <span className="w-1.5 h-1.5 rounded-full bg-[var(--lg-warning)]" />
              Frontend Demonstration Mode
            </span>
            <button
              type="button"
              onClick={handleUseDemo}
              className="text-[var(--lg-accent)] hover:underline font-medium cursor-pointer text-[11px]"
            >
              Auto-fill demo
            </button>
          </div>
          <p className="text-[11px] text-[var(--lg-text-muted)] leading-relaxed">
            Client-side mock session only. No real backend authorization or RS256 JWT validation occurs in this prototype.
          </p>
        </div>

        {/* Login form card */}
        <Card elevated>
          <CardContent className="pt-6 pb-6">
            <form onSubmit={handleSubmit} className="space-y-4">
              {error && (
                <div
                  role="alert"
                  className="p-3 rounded-lg bg-[var(--lg-error-muted)] border border-[var(--lg-error)]/20 text-xs text-[var(--lg-error)] font-medium"
                >
                  {error}
                </div>
              )}

              <Input
                label="Work Email"
                type="email"
                placeholder="operator@company.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                autoComplete="email"
                required
              />

              <div className="relative">
                <Input
                  label="Password"
                  type={showPassword ? 'text' : 'password'}
                  placeholder="••••••••••••"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  autoComplete="current-password"
                  required
                  trailingIcon={
                    <button
                      type="button"
                      onClick={() => setShowPassword((prev) => !prev)}
                      className="cursor-pointer text-[var(--lg-text-muted)] hover:text-[var(--lg-text-primary)] transition-colors p-1"
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                    >
                      {showPassword ? <EyeOff size={15} /> : <Eye size={15} />}
                    </button>
                  }
                />
              </div>

              <Button
                type="submit"
                variant="primary"
                loading={loading}
                className="w-full mt-2 h-9"
              >
                Sign In to Console
                <ArrowRight size={14} className="ml-1.5" />
              </Button>
            </form>
          </CardContent>
        </Card>

        {/* Footer info */}
        <div className="text-center text-xs text-[var(--lg-text-muted)] space-y-2">
          <p className="text-[11px]">
            Auth Target: <span className="font-mono">POST /api/v1/auth/login</span> (Pending Backend Workstream)
          </p>
          <p>
            <Link to="/" className="text-[var(--lg-accent)] hover:underline">
              Continue to dashboard directly &rarr;
            </Link>
          </p>
        </div>
      </div>
    </div>
  );
}
