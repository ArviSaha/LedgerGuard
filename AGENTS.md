# LedgerGuard — Engineering Rules (AGENTS.md)

This file governs every agent, engineer and AI assistant working in this repository.
Read it in full before writing or modifying any code.

---

## Project identity

LedgerGuard is a dynamic multi-tenant billing and financial operations platform.
Design standard: Premium Enterprise Financial Infrastructure Software.
Product positioning: **Financial Infrastructure, Made Observable.**

---

## Absolute rules — no exceptions

1. **TypeScript strict mode.** `strict: true` in all tsconfig files. Zero `any`. Zero `@ts-ignore` without an accompanying explanation comment. Unexplained type assertions are forbidden.

2. **No hardcoded secrets.** No API keys, passwords, private keys, connection strings, or tokens in source code or committed files. All secrets come from environment variables. Environment variables are validated at startup using Zod.

3. **No fabricated data presented as real.** Mock and demonstration data must be labelled explicitly in the UI with a visible indicator. Never combine demo values with production values in the same view without an unambiguous distinction.

4. **No silent error suppression.** Every `catch` block must either re-throw, log meaningfully, or return a typed error result. Empty catch blocks are forbidden.

5. **No fake authentication.** Do not present a hardcoded credential check as secure authentication. Frontend permission checks are for UX only. Backend authorization is authoritative.

6. **No client-controlled tenant identity.** The tenant database connection is always constructed server-side from a verified tenantId. Clients never supply connection strings.

7. **No cross-tenant data access.** Tenant isolation is enforced at every layer. No query may access another tenant's data.

8. **No fabricated test results.** A test passes only when it has been executed and its result observed. Never mark a test as passing without running it.

9. **No unverified performance claims.** Do not state that a system is fast, scalable or efficient without a measurement to support it.

10. **No overwriting existing work without authorization.** Inspect before modifying. Preserve uncommitted changes. Explain destructive changes before making them.

---

## Architecture rules

### Frontend (`packages/web`)

- Use semantic design tokens. Never hardcode colour values in components.
- All design tokens live in `tailwind.config.ts` and `src/styles/globals.css`.
- One icon library: Lucide React. Consistent stroke width and sizing throughout.
- No emoji as interface icons.
- Every icon-only interactive element must have an accessible label (`aria-label` or `title`).
- CSS custom properties drive theme switching. No duplicate component trees for themes.
- Theme selection must persist across reloads. Apply before React mounts.
- No component may assume a permanently dark background.
- Lazy-load all routes. Keep the initial JS bundle small.
- Paginate all potentially large datasets. Never render unbounded lists.
- Support keyboard navigation throughout. Visible focus states are required.
- Use Radix UI primitives for accessible dialogs, dropdowns and tooltips.
- No `useEffect` for data fetching in Phase 1. Data comes from typed mock services.
- Separate mock services from production services. Replacing a mock must not require rewriting pages.
- Keep page components small. Data access, presentation and business logic must be separate concerns.
- No circular imports.

### Backend (`packages/api`)

- Zod validates all environment variables at startup.
- All database connections are managed by `tenant-registry.ts`. No other module opens Mongoose connections.
- JWT RS256 only. RSA keys are generated locally by `scripts/generate-rsa-keys.ts` and git-ignored.
- bcrypt cost factor 12 minimum.
- Rate limiting active on all authentication routes.
- Structured JSON error responses only. No stack traces in production responses.

### Shared (`packages/shared`)

- Single source of truth for domain types and Zod schemas.
- Both `api` and `web` consume types from `@ledgerguard/shared`.
- No runtime dependencies beyond `zod`.

---

## Design system rules

- **Spacing:** 4px grid. Values: 4, 8, 12, 16, 20, 24, 32, 40, 48px. Document deviations.
- **Radius:** small controls 6px, standard 8px, cards 10–12px, dialogs 12–14px.
- **Typography:** Inter. Page title 24–28px, section heading 16–18px, body 14px, supporting 12–13px, tables 13–14px, financial metrics 26–32px.
- **Financial figures:** tabular numerals, consistent alignment, no arbitrary decimal truncation.
- **Charts:** must have title, units, time range, readable axes, theme-aware tooltips, empty state, loading state, error state.
- **Avoid:** glowing borders, neon effects, glassmorphism on every component, decorative gradients, oversized headings, meaningless charts, gambling-style animations.

---

## Component quality standard

- Build reusable components only where they provide genuine consistency or reuse.
- Each component must support: variants, sizes, disabled state, focus state, hover state, keyboard interaction, accessibility attributes, theme token usage.
- Loading states, empty states and error states are first-class product features, not afterthoughts.
- Do not add decorative content to fill space.

---

## Git rules

- Inspect `git status` before making changes.
- Do not reset the repository.
- Do not create commits unless explicitly instructed.
- Commit messages follow Conventional Commits: `type(scope): description`.
- Branch strategy: `main` for stable; feature branches for all development.

---

## Testing rules

- Tests run; results are observed; outputs are reported honestly.
- No skipped (`it.skip`) or todo (`it.todo`) tests in milestone submissions.
- Coverage target: ≥ 80% for `packages/api/src/modules/`.
- Integration tests use `mongodb-memory-server`. They do not require a running Docker cluster.

---

## Week 1 scope boundary

**In scope:**
- Application shell (sidebar, header, navigation, theme, responsive layout).
- Design system primitives.
- Route foundation with lazy loading.
- Overview placeholder page (no fabricated metrics).
- TypeScript, ESLint, Prettier, Vitest configuration.

**Out of scope in Week 1:**
- Backend implementation (Week 1 days 4–7, separate workstream).
- Full feature pages (Transactions, Invoices, Tenants, Analytics, Settings).
- Real authentication.
- Real data.
- Redis, MongoDB, Docker configuration (covered by infrastructure workstream).

---

## Approval gates

No implementation phase proceeds without founder approval.
Phase completion requires: build passes, TypeScript passes, lint passes, screenshots reviewed.

---

*Last updated: 2026-11-16*

