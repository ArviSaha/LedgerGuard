import React from 'react';
import { AppRouter } from '@/app/router';
import { Providers } from '@/app/providers';
import { ErrorBoundary } from '@/components/feedback/ErrorBoundary';

/**
 * LedgerGuard App — root component.
 *
 * Composition order (outer → inner):
 *   ErrorBoundary → Providers (ThemeProvider) → AppRouter
 *
 * ErrorBoundary must be outermost to catch errors from any descendant.
 * Providers must wrap AppRouter so theme is available to all routes.
 */
export default function App(): React.JSX.Element {
  return (
    <ErrorBoundary>
      <Providers>
        <AppRouter />
      </Providers>
    </ErrorBoundary>
  );
}

