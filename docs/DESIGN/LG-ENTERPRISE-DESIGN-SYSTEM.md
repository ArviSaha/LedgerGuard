# LedgerGuard — Enterprise Design System Specification

**Document ID:** LG-DS-2026-01  
**Status:** Canonical Design Standard  
**Benchmark:** Stripe × Linear × Ramp  
**Design Philosophy:** Minimal Enterprise Financial Infrastructure  
**Implementation:** Tailwind CSS v4 (CSS-first `@theme` + Semantic Custom Properties)

---

## 1. Design Philosophy & Architectural Principles

LedgerGuard is an enterprise financial operations platform responsible for dynamic multi-tenant billing, ledger immutability, and zero-knowledge financial settlement. The user interface reflects the rigor, security, and precision expected of core banking and clearing infrastructure.

### The Core Tenet: Minimal Interface. Complete Functionality. Zero Decoration.

We reject generic SaaS dashboard aesthetics characterized by vibrant decorative gradients, excessive glassmorphism, floating drop-shadows, and meaningless illustration. Instead, we establish a design language grounded in three industry benchmarks:

- **Stripe Precision:** Extreme clarity in financial figures, tabular data alignment, rigorous currency formatting, and unambiguous transaction lifecycle states.
- **Linear Density & Restraint:** High information density without visual clutter, crisp 1px borders, subtle surface elevations, keyboard-navigable controls, and fast micro-interactions.
- **Ramp Operational Trust:** Transparent accounting invariants, clear audit trails, honest status reporting, and zero ambiguity regarding simulated vs. live operational data.

### Foundational Rules

1. **Information Density over Blank Space:** Financial operators need to monitor high-volume transaction throughput, anomalies, and settlement queues without excessive scrolling.
2. **Subdued Neutrals with Functional Accent:** Color is reserved strictly for operational state signaling (success, anomaly, pending, critical failure) and subtle interactive focus. Decorative color splashes are forbidden.
3. **Typography as Structure:** Visual hierarchy is established through typographic scale, weight contrasts, and tabular spacing rather than heavy container boxes or visual flourishes.
4. **Permanent Theme Coherence:** Dark and Light modes are engineered with identical structural hierarchy and contrast ratios. No component may assume a permanently dark background.

---

## 2. Color System & Semantic Token Architecture

The color system is implemented via CSS custom properties in `packages/web/src/styles/globals.css` and mapped to Tailwind CSS v4 via `@theme`. Component classes reference semantic tokens (`bg-background`, `bg-surface`, `text-primary`, `border-border`) rather than hardcoded hex values.

### 2.1 Neutral Foundation (Surface Hierarchy)

The interface uses a 4-tier elevation hierarchy designed to provide depth while maintaining 1px border separation:

| Level | Token | Dark Theme (Hex / HSL) | Light Theme (Hex / HSL) | Usage |
| :--- | :--- | :--- | :--- | :--- |
| **Canvas** | `--lg-bg` | `#0B0E14` (Deep Obsidian) | `#F8F9FA` (Institutional Off-White) | App background, underlying layout canvas |
| **Surface** | `--lg-surface` | `#121722` (Graphite Slate) | `#FFFFFF` (Pure Crisp White) | Primary cards, table bodies, navigation sidebar |
| **Elevated** | `--lg-elevated` | `#181F2E` (Subtle Navy Slate) | `#F1F3F6` (Cool Grey) | Modals, dropdown popovers, tooltips, nested subcards |
| **Muted** | `--lg-muted` | `#222B3D` (Steel Slate) | `#E4E7EB` (Border Tint Grey) | Input backgrounds, active row selections, hover tracks |

### 2.2 Border & Divider Hierarchy

Borders provide structural containment without visual noise:

| Token | Dark Theme | Light Theme | Usage |
| :--- | :--- | :--- | :--- |
| `--lg-border` | `rgba(255, 255, 255, 0.08)` | `rgba(0, 0, 0, 0.08)` | Card borders, table cell dividers, section separators |
| `--lg-border-subtle`| `rgba(255, 255, 255, 0.04)` | `rgba(0, 0, 0, 0.04)` | Secondary splitters, internal subgrid lines, inactive tabs |
| `--lg-border-focus` | `#6366F1` (Indigo 500) | `#4F46E5` (Indigo 600) | Accessible keyboard focus rings, active input states |

### 2.3 Typography & Foreground Hierarchy

High-contrast readability across all lighting environments:

| Token | Dark Theme | Light Theme | Contrast Ratio | Usage |
| :--- | :--- | :--- | :--- | :--- |
| `--lg-text-primary` | `#F1F5F9` (Slate 100) | `#0F172A` (Slate 900) | > 14:1 (AAA) | Page headers, financial values, table headers, labels |
| `--lg-text-secondary`| `#94A3B8` (Slate 400) | `#475569` (Slate 600) | > 7:1 (AAA) | Subheadings, descriptions, metadata, column titles |
| `--lg-text-muted` | `#64748B` (Slate 500) | `#64748B` (Slate 500) | > 4.5:1 (AA) | Helper text, timestamps, inactive icons, breadcrumbs |

### 2.4 Brand & Interactive Accent

LedgerGuard adopts a restrained **Financial Indigo** accent instead of vibrant neon or consumer-grade purple:

| Token | Dark Theme | Light Theme | Semantic Role |
| :--- | :--- | :--- | :--- |
| `--lg-accent` | `#6366F1` (Indigo 500) | `#4F46E5` (Indigo 600) | Primary actions, key trendlines, active navigation item |
| `--lg-accent-hover`| `#4F46E5` (Indigo 600) | `#4338CA` (Indigo 700) | Button hover states, interactive link targets |
| `--lg-accent-subtle`| `rgba(99, 102, 241, 0.12)` | `rgba(79, 70, 229, 0.08)` | Selected badge backgrounds, active filter pills |

### 2.5 Operational State Tokens

Financial integrity requires clear, distinct color channels for operational states. Every state color is paired with a matching 12% opacity background container and subtle border:

| State | Foreground (Dark) | Foreground (Light) | Container Bg | Semantic Meaning |
| :--- | :--- | :--- | :--- | :--- |
| **Success** | `#10B981` (Emerald 500) | `#059669` (Emerald 600) | `rgba(16, 185, 129, 0.12)` | Settled transaction, balanced ledger, operational service |
| **Warning** | `#F59E0B` (Amber 500) | `#D97706` (Amber 600) | `rgba(245, 158, 11, 0.12)` | Invariant imbalance, pending reconciliation, degraded queue |
| **Danger** | `#EF4444` (Rose 500) | `#DC2626` (Rose 600) | `rgba(239, 68, 68, 0.12)` | Failed settlement, cryptographic breach attempt, critical failure |
| **Pending** | `#38BDF8` (Sky 400) | `#0284C7` (Sky 600) | `rgba(56, 189, 248, 0.12)` | Ingestion in progress, lock acquired, awaiting signature |
| **Info** | `#818CF8` (Indigo 400) | `#4F46E5` (Indigo 600) | `rgba(99, 102, 241, 0.12)` | Configuration update, key rotation, tenant partitioned |
| **Neutral** | `#94A3B8` (Slate 400) | `#64748B` (Slate 500) | `rgba(148, 163, 184, 0.12)` | Refunded ledger entry, archived state, system baseline |

---

## 3. Typography & Numerical Precision

Financial applications stand or fall on typography. Inconsistent alignment or fluctuating column widths undermine operator confidence.

### 3.1 Typeface & Hierarchy

- **Primary Typeface:** `Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif`
- **Monospace / Numerical Typeface:** `ui-monospace, "SF Mono", Menlo, Monaco, Consolas, monospace`

| Scale | Size | Line Height | Weight | Tracking | Usage |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Display / Metric** | 28px (`text-2xl` / `text-3xl`) | 32–36px | 600 (Semibold) | `-0.02em` | Primary financial KPIs, volume totals |
| **Page Title** | 22px (`text-xl`) | 28px | 600 (Semibold) | `-0.015em`| View titles, section headers |
| **Section Heading** | 16px (`text-base`) | 24px | 600 (Semibold) | `-0.01em` | Card titles, modal titles, panel headers |
| **Body / Standard** | 14px (`text-sm`) | 20px | 400 (Regular) | `0` | Primary table cells, form labels, body text |
| **Small / Metadata** | 12px (`text-xs`) | 16px | 500 (Medium) | `+0.01em` | Badges, table headers, chart axis ticks, status text |
| **Micro / Subtext** | 11px | 14px | 500 (Medium) | `+0.02em` | Helper timestamps, ID prefixes, fine print |

### 3.2 Strict Financial Number Rules

1. **Tabular Numerals Everywhere:** All currencies, percentages, counts, timestamps, and hash IDs must apply `font-mono tabular-nums`. This prevents layout shifts when figures tick up or change over time.
2. **Right Alignment for Values:** In tables, summaries, and financial lists, all currency amounts and numerical counts are right-aligned to allow vertical decimal scanning.
3. **Zero Arbitrary Decimal Truncation:** Financial values must format with explicit cents (e.g., `$1,240.50`, not `$1,240.5` or `$1.24k` where precision is required).
4. **Clear ISO Currency Notation:** Prefix or suffix standard currency symbols (`$`, `€`, `£`, `USDC`) consistently.

---

## 4. Spacing, Elevation & Layout Grid

### 4.1 4px Spacing Grid

All layout spacing, padding, margins, and component dimensions adhere to the 4px baseline:

- `4px` (`p-1`): Internal icon gaps, badge vertical padding.
- `8px` (`p-2`): Small control padding, button icon offsets.
- `12px` (`p-3`): Compact card padding, table cell vertical padding.
- `16px` (`p-4`): Standard card padding, container gutters.
- `20px` (`p-5`): Medium card padding, modal content padding.
- `24px` (`p-6`): Primary view headers, dashboard grid gaps.
- `32px` (`p-8`): Section separation, empty state spacing.

### 4.2 Corner Radii Specification

- `6px` (`rounded-md`): Small controls, filter badges, pill toggles, inline code.
- `8px` (`rounded-lg`): Standard buttons, input fields, dropdown menus.
- `10px`–`12px` (`rounded-xl`): KPI cards, analytical charts, data table containers.
- `14px` (`rounded-2xl`): Modal dialogs, floating command palette.

---

## 5. Component Standards & Usage Rules

### 5.1 StatusBadges

Status badges must convey state without dominating the row:

- **Style:** Compact pill (`px-2 py-0.5 text-xs font-medium rounded-full`).
- **Indicator:** 1.5px dot or micro-icon preceding the label text.
- **Opacity:** Low-saturation background (`10-12%`), high-contrast text (`80-90%`).
- **Forbidden:** Pulsing neon dots, animated glow effects, all-caps yelling.

### 5.2 Cards & Surface Containers

- Must include `min-w-0 overflow-hidden` to prevent horizontal blowouts on flex grids.
- 1px crisp border using `border-border`.
- Subtle elevation shadow in light mode (`shadow-xs`); flat with border highlight in dark mode.
- Header-to-body divider is 1px subtle border (`border-border-subtle`).

### 5.3 Buttons & Interactive Controls

- **Primary:** High-emphasis indigo (`bg-primary text-primary-foreground hover:bg-primary-hover`). Used only once per primary view section.
- **Secondary / Outline:** Bordered neutral (`border border-border bg-surface hover:bg-elevated text-primary`).
- **Ghost:** Minimal neutral (`hover:bg-elevated text-secondary hover:text-primary`).
- **Focus Indicator:** 2px high-contrast focus ring with 2px offset (`focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2`).

### 5.4 Segmented Control (Pill Switchers)

Used for time-range selectors (7D / 30D / 90D) and visualization mode toggles (Volume / Operations):

- Outer container: `bg-muted/60 p-1 rounded-lg border border-border flex items-center gap-1`.
- Inactive button: `text-xs font-medium text-secondary hover:text-primary px-2.5 py-1 rounded-md transition-colors`.
- Active button: `bg-surface text-primary shadow-xs font-semibold px-2.5 py-1 rounded-md border border-border/50`.

---

## 6. Table & Data Grid Standards

Tables are the operational centerpiece of financial software.

### 6.1 Rigid Layout Rules

1. **Fixed Column Widths (`table-fixed`):** Never allow columns to resize arbitrarily based on dynamic content. Use `<colgroup>` with explicit percentage or pixel widths.
2. **Column Alignment Discipline:**
   - **Identifiers / References:** Left-aligned, monospace font, with one-click copy button.
   - **Timestamps / Dates:** Left-aligned, monospace font, muted secondary text.
   - **Descriptions / Counterparties:** Left-aligned, truncated with ellipsis, full tooltip on hover.
   - **Status Badges:** Left-aligned or center-aligned, consistent gutter padding.
   - **Monetary Amounts:** Right-aligned, monospace tabular numerals, bold primary text.
   - **Actions:** Right-aligned, interactive icon buttons with `aria-label`.
3. **No Row Squishing:** Minimum row height of `48px` to ensure comfortable touch targets and visual separation.
4. **Header Styling:** Subdued uppercase micro-text (`text-[11px] font-semibold tracking-wider uppercase text-muted`), 1px bottom border.

### 6.2 Responsive Card Fallback

Data tables with more than 4 columns must not be forced into an unreadable squished view on mobile viewports (< 768px):

- On desktop (`md:block`), render the strict data table.
- On mobile (`md:hidden`), render a stacked list of structured inspection cards, preserving right-aligned monetary amounts, status badges, and expandable details.

---

## 7. Data Visualization Standards

Charts are tools for immediate operational comprehension, not decorative background art.

### 7.1 Visual Parameters

- **Chart Type:** Cartesian Area / Line charts with hair-thin stroke (`strokeWidth={1.5}`).
- **Gradients:** Very subtle opacity gradient (Start: `0.15` opacity; End: `0.00` opacity). Avoid opaque saturated color fills.
- **Grids:** Dashed neutral Cartesian grids (`stroke="var(--border-subtle)" strokeDasharray="3 3"`).
- **Axes:** Micro-typography (`fontSize={11}`), muted text (`fill="var(--text-muted)"`), minimal tick count (4–5 horizontal ticks, 3–4 vertical ticks).
- **Tooltips:** Theme-aware floating cards with tabular numbers, currency formatting, and period context. No browser-default tooltips.

---

## 8. Accessibility & Compliance (WCAG AA/AAA)

1. **Contrast Ratios:**
   - Primary text to background: ≥ 14:1 (surpasses AAA).
   - Secondary text to background: ≥ 7:1 (surpasses AAA).
   - Interactive borders and icons: ≥ 4.5:1 (meets AA).
2. **Keyboard Navigation:** Every clickable or interactive element has a visible focus state. Tab order follows logical visual hierarchy.
3. **Screen Readers:** All icon-only buttons (`aria-label`), status dots (`role="status"`), and data tables include proper ARIA semantics.
4. **Reduced Motion:** Interactive transitions respect `@media (prefers-reduced-motion: reduce)`.

---

## 9. Honest Operational State Representation (Zero Fake Telemetry)

Under `AGENTS.md` and Phase 1 scope:

- All mock or simulated financial data must carry a visible, permanent indicator (`DEMO ENVIRONMENT`).
- Simulated infrastructure metrics (e.g., ingestion pipeline, settlement invariant status) must clearly state their demonstration nature.
- When live backend connectivity does not exist, the UI must not fabricate green checkmarks claiming verified distributed locks or live RSA signatures.

---

*Authored by Principal Product Designer & UI Architect — LedgerGuard Project*
