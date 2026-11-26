import React, { useState, useCallback, useMemo } from 'react';
import { CheckCircle2, AlertCircle, Info, X } from 'lucide-react';
import { cn } from '@/lib/cn';
import { ToastContext, type ToastMessage, type ToastType } from './ToastContext';

export function ToastProvider({ children }: { children: React.ReactNode }): React.JSX.Element {
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const showToast = useCallback(
    (title: string, options?: { description?: string; type?: ToastType }) => {
      const id = Math.random().toString(36).substring(2, 9);
      const newToast: ToastMessage = {
        id,
        title,
        description: options?.description,
        type: options?.type ?? 'info',
      };

      setToasts((prev) => [...prev, newToast]);

      setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, 4000);
    },
    []
  );

  const removeToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const value = useMemo(() => ({ showToast }), [showToast]);

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div
        aria-live="polite"
        className="fixed bottom-5 right-5 z-50 flex flex-col gap-2 max-w-sm w-full pointer-events-none"
      >
        {toasts.map((toast) => (
          <div
            key={toast.id}
            role="status"
            className={cn(
              'pointer-events-auto flex items-start gap-3 p-3.5 rounded-lg border shadow-lg',
              'bg-[var(--lg-bg-elevated)] border-[var(--lg-border)] text-[var(--lg-text-primary)]',
              'animate-in fade-in-0 slide-in-from-bottom-2 duration-150'
            )}
          >
            <div className="shrink-0 mt-0.5" aria-hidden="true">
              {toast.type === 'success' && (
                <CheckCircle2 size={16} className="text-[var(--lg-success)]" />
              )}
              {toast.type === 'error' && (
                <AlertCircle size={16} className="text-[var(--lg-error)]" />
              )}
              {toast.type === 'info' && (
                <Info size={16} className="text-[var(--lg-accent)]" />
              )}
            </div>
            <div className="flex-1 min-w-0">
              <p className="text-xs font-semibold leading-tight">{toast.title}</p>
              {toast.description && (
                <p className="text-[11px] text-[var(--lg-text-muted)] mt-0.5 leading-normal">
                  {toast.description}
                </p>
              )}
            </div>
            <button
              onClick={() => removeToast(toast.id)}
              aria-label="Dismiss notification"
              className="shrink-0 text-[var(--lg-text-muted)] hover:text-[var(--lg-text-primary)] transition-colors p-0.5 rounded cursor-pointer"
            >
              <X size={14} />
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}
