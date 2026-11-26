import { createContext, useContext } from 'react';
import type { ThemeContextValue } from '@/types/theme';

export const ThemeContext = createContext<ThemeContextValue | null>(null);

/** Must be used within ThemeProvider. Throws if called outside. */
export function useThemeContext(): ThemeContextValue {
  const ctx = useContext(ThemeContext);
  if (ctx === null) {
    throw new Error('useThemeContext must be used within ThemeProvider');
  }
  return ctx;
}

