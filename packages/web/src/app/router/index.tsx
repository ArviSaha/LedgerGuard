import React, { lazy, Suspense } from 'react';
import { createBrowserRouter, RouterProvider } from 'react-router-dom';
import { AppShell } from '@/components/layout/AppShell';
import { Skeleton } from '@/components/ui/Skeleton';
import { ErrorState } from '@/components/ui/ErrorState';
import OverviewPage from '@/features/dashboard/OverviewPage';

/** Lazy-loaded secondary route pages */
const TransactionsPage = lazy(() => import('@/features/transactions/TransactionsPage'));
const InvoicesPage     = lazy(() => import('@/features/invoices/InvoicesPage'));
const TenantsPage      = lazy(() => import('@/features/tenants/TenantsPage'));
const AnalyticsPage    = lazy(() => import('@/features/analytics/AnalyticsPage'));
const SettingsPage     = lazy(() => import('@/features/settings/SettingsPage'));
const LoginPage        = lazy(() => import('@/features/auth/LoginPage'));
const NotFoundPage     = lazy(() => import('@/pages/NotFound'));

function PageFallback(): React.JSX.Element {
  return (
    <div className="space-y-4 py-8">
      <Skeleton className="h-6 w-48" />
      <Skeleton className="h-4 w-72" />
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 mt-6">
        {Array.from({ length: 4 }).map((_, i) => (
          <Skeleton key={i} className="h-28 rounded-xl" />
        ))}
      </div>
    </div>
  );
}

function RouteErrorElement(): React.JSX.Element {
  return (
    <ErrorState
      title="Page failed to load"
      description="This route encountered an error. Please refresh the page."
      onRetry={() => window.location.reload()}
    />
  );
}

function withSuspense(Component: React.LazyExoticComponent<() => React.JSX.Element>) {
  return (
    <Suspense fallback={<PageFallback />}>
      <Component />
    </Suspense>
  );
}

const router = createBrowserRouter([
  {
    path: '/login',
    element: withSuspense(LoginPage),
    errorElement: <RouteErrorElement />,
  },
  {
    path: '/',
    element: <AppShell />,
    errorElement: <RouteErrorElement />,
    children: [
      { index: true,              element: <OverviewPage /> },
      { path: 'transactions',     element: withSuspense(TransactionsPage) },
      { path: 'invoices',         element: withSuspense(InvoicesPage) },
      { path: 'tenants',          element: withSuspense(TenantsPage) },
      { path: 'analytics',        element: withSuspense(AnalyticsPage) },
      { path: 'settings',         element: withSuspense(SettingsPage) },
      { path: '*',                element: withSuspense(NotFoundPage) },
    ],
  },
]);

export function AppRouter(): React.JSX.Element {
  return <RouterProvider router={router} />;
}
