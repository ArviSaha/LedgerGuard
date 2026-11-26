/** Application-wide constants */

export const APP_NAME = 'LedgerGuard' as const;
export const APP_TAGLINE = 'Financial Infrastructure, Made Observable.' as const;

/** localStorage key for theme preference */
export const THEME_STORAGE_KEY = 'ledgerguard-theme' as const;

/** Default theme applied when no preference is stored */
export const DEFAULT_THEME = 'dark' as const;

/** Sidebar width in pixels (desktop) */
export const SIDEBAR_WIDTH = 240 as const;

/** Sidebar collapsed width */
export const SIDEBAR_COLLAPSED_WIDTH = 64 as const;

/** Header height in pixels */
export const HEADER_HEIGHT = 64 as const;

/** Mobile breakpoint (matches Tailwind's md) */
export const MOBILE_BREAKPOINT = 768 as const;

/** Demo data indicator text — must appear on any page using non-production data */
export const DEMO_INDICATOR = 'DEMO DATA' as const;

