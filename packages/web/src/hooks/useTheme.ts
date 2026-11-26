import { useThemeContext } from '@/app/providers/ThemeContext';
import type { ThemeContextValue } from '@/types/theme';

/**
 * Convenience hook for accessing theme state.
 */
export function useTheme(): ThemeContextValue {
  return useThemeContext();
}
