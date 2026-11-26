/**
 * Navigation types — LedgerGuard application shell
 */

export interface NavItem {
  label: string;
  href: string;
  icon: string; // Lucide icon name — rendered via dynamic lookup
  end?: boolean; // If true, only matches exact path
}

export interface NavGroup {
  label: string;
  items: NavItem[];
}

