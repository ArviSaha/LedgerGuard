import { createContext } from 'react';

export type ToastType = 'success' | 'error' | 'info';

export interface ToastMessage {
  id: string;
  type: ToastType;
  title: string;
  description?: string;
}

export interface ToastContextValue {
  showToast: (title: string, options?: { description?: string; type?: ToastType }) => void;
}

export const ToastContext = createContext<ToastContextValue | null>(null);

