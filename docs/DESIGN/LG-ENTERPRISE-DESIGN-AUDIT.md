# LedgerGuard — Enterprise Design System & UX Audit

**Directive ID:** LG-UX-REDESIGN-2026-01  
**Project:** LedgerGuard — Dynamic Multi-Tenant Zero-Knowledge Billing Engine  
**Workstream:** Product Design, Design System & Frontend Experience  
**Audit Author:** Principal Product Designer & UI/UX Architect  
**Benchmark:** Stripe × Linear × Ramp  
**Design Standard:** Minimal Enterprise Financial Infrastructure  
**Date:** November 2026  

---

## 1. Executive Summary

This design audit evaluates the current frontend implementation of LedgerGuard (`packages/web`) against the standards of premier enterprise financial infrastructure software (Stripe, Linear, Ramp). While the Phase 1 implementation established functional foundations, strict TypeScript compliance, and honest operational labeling, the interface currently exhibits visual inconsistencies, an over-reliance on monochromatic purple accents, visual card-monotony, and unrefined financial typography.

This document details the visual, architectural, and usability weaknesses of the current application and defines the recommended redesign path for the **Financial Operations reference implementation**.

---

## 2. Current Design Weaknesses

### 2.1 Over-Reliance on Generic Purple / AI-SaaS Aesthetic
- **The Problem:** The design currently uses `--lg-accent: #8275F5` (bright violet) for nearly every interactive element: primary action buttons, active navigation indicators, hover rings, icon container fills, and chart area gradients.
- **Impact:** It makes LedgerGuard look like a generic AI wrapper or SaaS template rather than a mission-critical billing and financial ledger platform.
- **The Benchmark:** 
  - *Stripe* uses deep slate-navy neutrals with surgical, high-intent indigo (`#635BFF` or `#4F46E5`), balanced with emerald green for settled funds and charcoal for typography.
  - *Linear* uses razor-sharp monochromatic neutrals (zinc/slate) where color is strictly reserved for state and priority.
  - *Ramp* uses deep forest green and obsidian slate with high-contrast tabular typography.
- **Remediation:** Transition brand accent to a refined **Financial Indigo / Precision Cobalt** (`#4F46E5` / `#3B82F6`), reserve chromatic saturation strictly for operational state (success, failure, warning), and build the interface on deeply grounded slate surfaces.

### 2.2 Lack of an Operational Status & System Pulse Strip
- **The Problem:** When an operator lands on Financial Operations (`/`), the header immediately jumps to aggregated volume KPI cards without communicating the operational state of the financial infrastructure itself.
- **Impact:** Financial operations teams cannot immediately determine whether the pipeline is actively processing batches, whether tenant partitions are synchronized, or if there is an active settlement anomaly.
- **Remediation:** Introduce a persistent, restrained **Operational Status Strip** directly below the page header. This strip communicates:
  1. *Processing Engine State* (Online / Ingestion Active).
  2. *Settlement Invariant Verification* (Balanced / Invariant Checked).
  3. *Tenant Partition Fleet* (All Partitions Isolated & Healthy).
  4. *Latency & Queue Depth* (Operational Pulse).

### 2.3 Repetitive Card-Within-Card Layouts & Visual Monotony
- **The Problem:** Almost every piece of information is isolated inside an identical `<Card>` with `rounded-xl border border-[var(--lg-border)]`.
- **Impact:** Creates visual clutter, unnecessary borders, and cognitive fatigue. High-density financial software requires seamless structural panels, subtle hairline dividers, and tabular lists rather than endless floating boxes.
- **Remediation:** Adopt a structured layout architecture:
  - Metric summary strips with clean vertical dividers.
  - Full-width seamless data grids with clear header bands.
  - Grouped telemetry sections with clear information hierarchy.

### 2.4 Chart Styling & Analytical Depth
- **The Problem:** The volume chart in `OverviewPage.tsx` is an AreaChart with a heavy purple gradient fill and hardcoded 7-day range.
- **Impact:** Lacks time-range filtering (24h, 7D, 30D), dual-metric exploration (Volume vs Operations Count), and high-precision tabular tooltips.
- **Remediation:** Redesign with:
  - Clean hairline area fill with minimal opacity (Stripe style).
  - Time-range segment selector (7D / 30D / 90D).
  - Clean financial tooltips displaying exact settlement values, transaction counts, and timestamp precision.
  - Accessible contrast for dark and light modes.

### 2.5 Table Architecture & Financial Data Presentation
- **The Problem:** Recent transactions in `OverviewPage.tsx` are rendered inside an ad-hoc HTML table without dedicated column sorting, clear header alignments, or right-aligned monetary values.
- **Impact:** Compromises readability and financial credibility. Financial numbers must be right-aligned with monospace tabular figures (`font-variant-numeric: tabular-nums`).
- **Remediation:** Implement standardized table architecture:
  - Strict column width allocations (`<colgroup>` or grid).
  - Right-aligned monetary figures with aligned currency symbols and decimals.
  - Status badges with uniform dot indicators and restrained tone-on-tone badges.
  - Truncated hash IDs with one-tap copy and inspection trigger.
  - Dedicated mobile card view (`md:hidden`) with tap-to-inspect drawers.

---

## 3. Component Inconsistencies

1. **Button Heights and Paddings:** Buttons currently mix arbitrary heights (`h-8`, `h-7`, `h-9`). Standard heights must be: Small (28px / `h-7`), Standard (32px / `h-8`), Large (38px / `h-[38px]`).
2. **Badge Sizing:** Status badges on tables vs cards use inconsistent font sizing and padding. Standardize on `sm` (10px font, 1.5px dot) and `md` (11px font, 2px dot).
3. **Card Border Radii:** Radii currently fluctuate between `rounded-lg` and `rounded-xl`. Standardize on 8px for controls, 10px for cards/containers, and 12px for dialogs/drawers.
4. **Icons:** Inconsistent Lucide stroke widths (mixing `strokeWidth={1.5}`, `1.75`, `2`, `2.2`). Standardize on **1.75** for navigation and **1.5** for tabular/inline data.

---

## 4. Typography Scale Problems

| Role | Current Implementation | Proposed Enterprise Standard |
| :--- | :--- | :--- |
| **Page Title** | `text-xl sm:text-2xl font-semibold` | `text-xl font-semibold tracking-tight text-[var(--lg-text-primary)]` |
| **Section Title** | `text-sm font-semibold` | `text-xs font-semibold uppercase tracking-wider text-[var(--lg-text-secondary)]` |
| **KPI Figures** | `text-2xl font-semibold font-mono` | `text-2xl font-bold font-mono tracking-tight tabular-nums` |
| **Financial Table Values** | `text-xs font-mono font-medium` | `text-xs font-mono font-medium tabular-nums text-right` |
| **Supporting / Timestamps**| `text-[10px]` or `text-[11px]` | `text-[11px] font-mono text-[var(--lg-text-muted)]` |
| **Table Headers** | `text-[11px] uppercase` | `text-[11px] font-medium text-[var(--lg-text-muted)] uppercase tracking-wider` |

---

## 5. Colour & Theme Palette Problems

### 5.1 Dark Theme
- **Surface Elevation Contrast:** The current step from `--lg-bg-app` (`#090B0F`) to `--lg-bg-surface` (`#131720`) is dark blue-tinted, which causes visual fatigue when reading small numbers.
- **Border Intensity:** Current `--lg-border` (`#252C38`) has high contrast against dark surfaces.
- **Proposed Refinement:**
  - Background: `#0B0E14` (Deep obsidian slate).
  - Sidebar: `#0E121A` (Clean neutral grounding).
  - Primary Surface: `#121722` (Subtle lifted slate).
  - Elevated / Popovers: `#181F2E`.
  - Border: `#1F2736` (Hairline contrast).
  - Border Subtle: `#161C28`.

### 5.2 Light Theme
- **Contrast & Legibility:** Current light theme uses `#FFFFFF` on `#F5F6F8` with `#E6E9EF` borders, creating a washed-out feeling.
- **Proposed Refinement:**
  - Background: `#F8F9FA` (Clean institutional paper).
  - Sidebar: `#FFFFFF` with hairline right border.
  - Primary Surface: `#FFFFFF`.
  - Elevated: `#F1F3F6`.
  - Border: `#E2E5EC` (Crisp delineation).
  - Primary Text: `#0F172A` (Slate 900, zero washed-out grey).
  - Secondary Text: `#475569` (Slate 600).
  - Muted Text: `#64748B` (Slate 500).

### 5.3 Operational Semantics
- **Success:** Emerald `#10B981` (Dark) / `#059669` (Light).
- **Error / Anomaly:** Crimson `#F43F5E` (Dark) / `#E11D48` (Light).
- **Warning:** Amber `#F59E0B` (Dark) / `#D97706` (Light).
- **Pending / Neutral:** Slate `#94A3B8` (Dark) / `#64748B` (Light).
- **Security / Verified:** Cyan-Teal `#14B8A6` (Dark) / `#0D9488` (Light).

---

## 6. Accessibility & Interaction Concerns

1. **Focus Rings:** Current focus rings use semi-transparent purple. Replace with crisp `2px solid var(--lg-focus-ring)` with `outline-offset: 2px`.
2. **Keyboard Traversal:** Ensure all table rows, metric tooltips, and time-range toggles are fully keyboard accessible with visible focus states.
3. **Contrast Ratios:** All body text and financial numerals must maintain at least a **4.5:1** contrast ratio against their respective surface tokens in both themes.
4. **Reduced Motion:** Charts and hover transitions must disable animated easing when `prefers-reduced-motion: reduce` is active.

---

## 7. Recommended Implementation Sequence

1. **Tokens & Theme (`globals.css`):** Deploy refined semantic tokens for dark and light modes, typography scales, and operational status colors.
2. **Component Standardization (`packages/web/src/components/ui/`):**
   - Update `Card.tsx`, `Button.tsx`, `StatusBadge.tsx`, `Badge.tsx`.
   - Implement `DataTable.tsx` and segmented control primitives.
3. **Reference Redesign (`OverviewPage.tsx`):**
   - Implement Page Header with date filter.
   - Implement Operational Status Strip.
   - Implement 6 Financial KPIs with comparative context.
   - Implement Transaction Volume Analytics with 7D/30D toggle and hairline styling.
   - Implement Settlement & Financial Integrity panel.
   - Implement High-Density Recent Transactions financial data table.
4. **Design Documentation:** Produce `LG-ENTERPRISE-DESIGN-SYSTEM.md` and `LG-FINANCIAL-OPERATIONS-REDESIGN.md`.
5. **Validation:** Execute test suite, linting, build, and capture verified screenshot evidence.
