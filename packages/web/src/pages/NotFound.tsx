import React from 'react';
import { Link } from 'react-router-dom';
import { FileQuestion } from 'lucide-react';
import { Button } from '@/components/ui/Button';

/**
 * NotFound — 404 page.
 *
 * Deliberate, not an error. Reached only via unknown routes.
 * No debug information exposed.
 */
export default function NotFoundPage(): React.JSX.Element {
  return (
    <div className="flex flex-col items-center justify-center min-h-[60vh] gap-6 text-center px-6">
      <div className="flex items-center justify-center w-14 h-14 rounded-2xl bg-[var(--lg-bg-elevated)] text-[var(--lg-text-muted)]">
        <FileQuestion size={26} strokeWidth={1.5} />
      </div>

      <div className="space-y-2 max-w-xs">
        <h1 className="text-xl font-semibold text-[var(--lg-text-primary)]">
          Page not found
        </h1>
        <p className="text-sm text-[var(--lg-text-muted)] leading-relaxed">
          The route you requested does not exist in this application.
        </p>
      </div>

      <Button asChild variant="secondary" size="md">
        <Link to="/">Return to Overview</Link>
      </Button>
    </div>
  );
}

