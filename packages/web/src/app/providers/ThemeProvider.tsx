import React, {
  useCallback,
  useEffect,
  useMemo,
  useState,
} from 'react';
import { THEME_STORAGE_KEY, DEFAULT_THEME } from '@/lib/constants';
import type { ThemeContextValue, ThemePreference, ResolvedTheme } from '@/types/theme';
import { ThemeContext } from './ThemeContext';

function resolveTheme(preference: ThemePreference): ResolvedTheme {
  if (preference === 'system') {
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }
  return preference;
}

function readStoredPreference(): ThemePreference {
  try {
    const params = new URLSearchParams(window.location.search);
    const queryTheme = params.get('theme');
    if (queryTheme === 'dark' || queryTheme === 'light' || queryTheme === 'system') {
      return queryTheme;
    }
    const stored = localStorage.getItem(THEME_STORAGE_KEY);
    if (stored === 'dark' || stored === 'light' || stored === 'system') {
      return stored;
    }
  } catch {
    // localStorage unavailable — fall through to default
  }
  return DEFAULT_THEME;
}

function applyThemeToDOM(resolved: ResolvedTheme): void {
  document.documentElement.setAttribute('data-theme', resolved);
}

interface ThemeProviderProps {
  children: React.ReactNode;
}

export function ThemeProvider({ children }: ThemeProviderProps): React.JSX.Element {
  const [preference, setPreferenceState] = useState<ThemePreference>(readStoredPreference);
  const [resolved, setResolved] = useState<ResolvedTheme>(() => resolveTheme(readStoredPreference()));

  const setTheme = useCallback((next: ThemePreference): void => {
    setPreferenceState(next);
    const nextResolved = resolveTheme(next);
    setResolved(nextResolved);
    applyThemeToDOM(nextResolved);
    try {
      localStorage.setItem(THEME_STORAGE_KEY, next);
    } catch {
      // localStorage unavailable — theme will not persist across reloads
    }
  }, []);

  // Keep theme in sync with OS preference when set to "system"
  useEffect(() => {
    if (preference !== 'system') return;

    const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');

    function handleChange(): void {
      const nextResolved = resolveTheme('system');
      setResolved(nextResolved);
      applyThemeToDOM(nextResolved);
    }

    mediaQuery.addEventListener('change', handleChange);
    return () => {
      mediaQuery.removeEventListener('change', handleChange);
    };
  }, [preference]);

  // Apply theme on initial mount (in case the inline script missed a race)
  useEffect(() => {
    applyThemeToDOM(resolved);
  }, [resolved]);

  const value = useMemo<ThemeContextValue>(
    () => ({ preference, resolved, setTheme }),
    [preference, resolved, setTheme]
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}
