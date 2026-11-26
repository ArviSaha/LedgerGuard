import React from 'react';
import { ErrorState } from '@/components/ui/ErrorState';

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string | null;
}

interface ErrorBoundaryProps {
  children: React.ReactNode;
  fallback?: React.ReactNode;
}

/**
 * LedgerGuard ErrorBoundary — top-level React error boundary.
 *
 * Catches unhandled render errors.
 * Never exposes stack traces or internal error details to the user.
 * Logs the error (to console.error — replace with structured telemetry in production).
 */
export class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, errorMessage: null };
  }

  static getDerivedStateFromError(_error: Error): ErrorBoundaryState {
    // Do not expose error details to the render output
    return { hasError: true, errorMessage: null };
  }

  override componentDidCatch(error: Error, info: React.ErrorInfo): void {
    // In production, replace with a structured error reporting service
    console.error('[LedgerGuard] Unhandled render error:', {
      name: error.name,
      message: error.message,
      componentStack: info.componentStack,
    });
  }

  handleRetry = (): void => {
    this.setState({ hasError: false, errorMessage: null });
  };

  override render(): React.ReactNode {
    if (this.state.hasError) {
      if (this.props.fallback) {
        return this.props.fallback;
      }
      return (
        <div className="flex items-center justify-center min-h-screen bg-[var(--lg-bg-app)]">
          <ErrorState
            title="Application error"
            description="An unexpected error occurred. The issue has been recorded. Please try again."
            onRetry={this.handleRetry}
          />
        </div>
      );
    }
    return this.props.children;
  }
}

