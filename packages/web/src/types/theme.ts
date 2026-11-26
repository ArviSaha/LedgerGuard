/**
 * Theme types — LedgerGuard design system
 *
 * "system" defers to the operating-system preference.
 * "dark" and "light" are explicit overrides.
 */

export type ThemePreference = 'dark' | 'light' | 'system';

export type ResolvedTheme = 'dark' | 'light';

export interface ThemeContextValue {
  /** The user's stored preference (may be "system") */
  preference: ThemePreference;
  /** The resolved theme currently applied to the DOM */
  resolved: ResolvedTheme;
  /** Set a new theme preference and persist it */
  setTheme: (theme: ThemePreference) => void;
}

