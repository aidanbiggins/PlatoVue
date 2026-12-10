# CLAUDE.md

Guidance for Claude Code (claude.ai/code) when working in this repo.

---

## Product Overview

**PlatoVue** is a recruiter productivity dashboard for talent acquisition teams. It helps TA leaders, recruiters, and hiring managers understand pipeline health, identify bottlenecks, and make data-driven hiring decisions.

The sidebar groups the pages: **Command Center** (home: the answer, hires, offers out, runway, actions, health), **Roles** (Open req status, Interview calendar, Leader View), **Results** (Overview, Offers, Source mix), **People** (Recruiter / Productivity / Character sheets, Hiring managers / HM friction, Interviewers, Sourcers), **Process** (Bottlenecks / Velocity / Quality), **Plan** (Hiring blueprint, Capacity, Forecasting, Scenarios, On-track plan), plus **Ask PlatoVue**, and Data health, Settings and Help at the foot of the sidebar (`AppSidebar.tsx` NAV_CATALOG; a slash marks views of one page: folds in `pageFolds.ts`, or a `?view=` view such as HM friction). Exec briefs come from Command Center's "Generate brief". Data comes from the Greenhouse sync or a CSV import. Users: TA leaders, recruiters, hiring managers and execs; below 768px `/` is the phone home (Today, Candidates, People, Roles) in place of Command Center; the other pages keep their own phone layouts.

### Key concepts (glossary)

| Term | Meaning |
|------|---------|
| **Requisition (req)** | An open job/role being hired for |
| **Pipeline** | All candidates progressing through stages for a req |
| **Time to Fill (TTF)** | Days from req opened to candidate hired |
| **Zombie req** | Open 30+ days with zero candidate activity |
| **Stalled req** | 14–30 days with no candidate activity |
| **At-risk req** | 120+ days open with fewer than 5 candidates |
| **Ghost candidate** | Stuck in a stage 10+ days (stagnant) or 30+ days (abandoned) |
| **BYOK** | Bring Your Own Key — users provide their own AI API keys |
| **Fact Pack** | Precomputed data snapshot used by Ask PlatoVue for deterministic answers |
| **Canonical stage** | Normalized hiring stage (LEAD → APPLIED → SCREEN → HM_SCREEN → ONSITE → FINAL → OFFER → HIRED) |
| **Disposition** | Terminal outcome — Hired, Rejected (by company), Withdrew (by candidate), Declined (offer declined) |

### Tech stack

- **Frontend:** React 18, TypeScript 5.9, Tailwind CSS
- **Backend:** Supabase (Postgres, Auth, Edge Functions, Row-Level Security)
- **Charts:** Recharts, Chart.js
- **CSV Parsing:** PapaParse
- **Testing:** Jest (about 11,800 tests), Playwright (browser perf), `tools/harness` (before/after page comparison)
- **Build:** Create React App

---

## Quick Commands

```bash
npm install                    # Install dependencies
npm start                      # Dev server
npm test                       # Jest tests (watch)
npm test -- --watchAll=false   # CI mode
npm run build                  # Production build
npm run typecheck              # TypeScript check (no emit)
npm run lint                   # ESLint
npm run ui:style-audit         # UI styling violations
npm run route:smoke            # Route smoke tests
npm run mobile:check           # Mobile CSS audit
npm run qa:all                 # Full QA suite (tests, typecheck, build, lint, audits)
npm run perf:all               # Generate fixture + metrics audit + build + Playwright perf
npm run hooks:install          # Once per clone: point git at .githooks/
npm run fallback:audit         # Fails on a new numeric fallback (`x ?? 72`) in services/hooks
npm run caption:audit          # Fails on a new caption (`subtitle=`, a grey sentence) in a V2 screen
npm run harness:compare -- --base <ref> --widths 1440,390   # Which pages changed, text and controls
```

### Guards

- **`.githooks/pre-commit`** blocks `.env*` (not `.env.example`), `supabase/.temp/`, `build/`, `node_modules/`, `untitledui-nextjs-starter-kit/`, `.harness/` and added lines that look like keys (service-role JWTs, `sk-ant-`, `sbp_`, `ghp_`, private keys).
- **`.githooks/pre-push`** runs only for a push to `main`: clean tree, lint, typecheck, server bundle check, evidence audit, fallback audit, caption audit, import-cycle check, related tests, `CI=true` build.
- A known fallback goes in `scripts/fallback-audit.baseline.json` only through `--update-baseline`; a deliberate new one carries `// fallback-ok: <why>` on its line.
- Captions work the same way: `scripts/caption-audit.baseline.json`, and a kept line (a figure, scope, state or empty state) carries `// caption-ok: <why>`.

### Environment setup

Copy `.env.example` to `.env.local` and configure:

```
REACT_APP_SUPABASE_URL=https://your-project.supabase.co
REACT_APP_SUPABASE_ANON_KEY=your-anon-key
```

---

## Non-negotiables

### Recruiting terminology

Use correct recruiting terms everywhere — UI, code, comments, AI prompts, reports.

| Actor | Action | Correct term |
|-------|--------|--------------|
| Candidate | Says no to an offer | **Decline** |
| Candidate | Exits process before offer | **Withdraw** |
| Company / recruiter / hiring manager | Says no to candidate | **Reject** |

**Never say:**
- "Decline a candidate" — use "reject"
- "Company declined" — use "company rejected"
- "Candidate rejected the offer" — use "candidate declined the offer"

**Disposition mapping:**
- `CandidateDisposition.Rejected` = Company rejected candidate (any stage)
- `CandidateDisposition.Withdrew` = Candidate withdrew (pre-offer)
- `EventType.OFFER_DECLINED` = Candidate declined offer
- `CanonicalStage.REJECTED` = Terminal after company rejection
- `CanonicalStage.WITHDREW` = Terminal after candidate withdrawal

### Data truth policy (timestamps)

**Data cannot lie. Never fabricate timestamps.**

Rules:
- **No fallback dates.** Missing in CSV means `null`.
- **Propagate nulls.** If an input date is null, derived metrics become null.
- **UI shows "N/A" or "–"** for null dates. Do not show 0 as a substitute.
- **Exclude and flag** invalid sequences (e.g., offer date before applied date).
- **Do not invent terminal timestamps.**

Terminal timestamps are only set from explicit source columns:
- `hired_at` — only from "Hire/Rehire Date" column
- `rejected_at` — only from "Rejection Date" / "Date Rejected" columns
- `withdrawn_at` — only from "Withdrawn Date" / "Withdrawal Date" columns

If terminal disposition exists but no terminal timestamp column exists:
- Keep timestamp `null`
- Log `MISSING_TERMINAL_TIMESTAMP`
- Downgrade confidence

### No new business logic disguised as UI work

Do not invent:
- thresholds
- mappings
- design tokens
- routes

If you need a threshold or mapping:
- Find the existing one in the repo
- If none exists and it changes metric meaning, ask before adding it

### No PII leaks

- No candidate PII in AI payloads, logs, or UI debug output.
- Use existing masking and anonymization providers.

---

## Executive Reporting Doctrine

All executive-facing output — whether AI-narrated or deterministic — must follow these rules.

### Writing style
- Clear, concise, impactful. 5th grade reading level. McKinsey senior partner logic.
- Explain technical concepts in general business terms.
- No exaggeration, no invented numbers, no filler.

### Sentence classification
Every sentence must be one of:
- **Signal** — a data point with context (direction, magnitude, comparison)
- **Explanation** — why something happened (causal driver)
- **Decision** — what to do and why now

If a sentence cannot be classified as one of these three, delete it.

### Context rules
- **TREND** — Every metric: direction + magnitude + time window (e.g., "Accept rate 72%, down 6 pts in 3 weeks")
- **CAUSAL** — State the primary driver, not possibilities. If unknown: "Root cause not yet verified."
- **TIME** — Every risk gets a timeframe: Immediate (<7d) / Near (<30d) / Strategic (>30d)
- **COMPARATIVE** — Compare against target, prior period, capacity, or benchmark. Suppress if no comparison.
- **PRIORITY** — P0 = blocks execution / P1 = slows execution / P2 = informational
- **COMPRESSION** — Context ≤1 line per metric

### Validation check (before output)
- Does each metric answer "why?"
- Does each risk answer "so what?"
- Does each action answer "why now?"

Applied in: `execBriefNarrationService.ts`, `meetingPackNarrationService.ts` (AI), `execReportService.ts`, `rebalanceDecisionService.ts` (deterministic).

---

## Screens say less (owner decision 2026-11-02)

A screen shows titles, numbers and actions. If it needs a sentence to make sense, fix the layout; the explanation lives in one place, the help.

- **Page header** (`SubViewHeader`): title, ? help, ⋯ menu, actions. The page's question (`pageMeta.ts`) opens the help drawer; neighbouring pages are under "Related pages" in the ⋯ menu. No tagline, no Related line.
- **Panel**: its title and controls, no caption. How it counts goes behind its ? (`SectionHeaderV2` / `CommandCenterSectionHeader` `help`), as a constant exported from `help/pageHelp` that the page's help drawer also uses, so the sentence lives in one place and the Help article keeps it; what to do about a number goes in the drawer that number opens.
- **Tile**: label, number, and at most one short line that is itself a figure (comparison, target, coverage) or a scope that changes how the number reads ("Any offer date"). Sentences that explain move to help.
- **Keep**: chart legends and layers, the date beside a day count, "–" with its reason, scope and state notices (filters don't apply, loading), a one-sentence empty state, screen-reader text.
- `npm run caption:audit` fails a new `subtitle=` (drawer and sheet labels excepted), a `subtitle: '…'` key in a `.ts` helper, or a grey sentence in `components/v2`; a line that falls under Keep says so with `// caption-ok: <why>` (inside a tag or in code) or, after JSX text, `{/* caption-ok: <why> */}`, since a `//` there would render as text.

## Data Visualization Principles

Follow Cole Knaflic's *Storytelling with Data* approach:

- Every visual element must earn its place — if a bold number works, don't use a gauge chart
- Eliminate clutter: no decorative chrome, no redundant labels (e.g., "/100" on a score)
- Use color to encode meaning (status), not decoration
- Ask "what's the ONE thing the user needs to know?" and optimize for that
- Prefer text over charts for single data points
- Reserve charts for relationships, trends, and comparisons where shape matters

---

## Repo Map

### UI

V2 is the only UI: `/` routes to `AppLayoutV2` and the V2 tabs in `src/productivity-dashboard/components/v2/`. The old V1 dashboard is gone, and `/v1` redirects to `/`.

### High-level flow

**V2 flow:**
```
src/index.* → App.* → AuthProvider → Router → AppLayoutV2
    → DashboardProvider + DataMaskingProvider
    → CommandCenterV2 / DiagnoseTabV2 / PlanTabV2 / SettingsTabV2
```

**DashboardProvider** (`hooks/useDashboardContext.tsx`) holds the reducer, context type and `useDashboard()`, and composes `useAiConfig` (BYOK keys), `useLoadingOperations`, `useMetricsCalculation` (debounced metrics pipeline, prior period), `useDataLifecycle` (org load, CSV import, refetch, clear) and `useEventGeneration`. Hooks receive `dispatch` (and state/deps) as parameters — no new React contexts.

### Imports

`tsconfig.json` sets `baseUrl: "src"`.
Use absolute imports from src when the codebase does.

---

## Core Data Flow

```
Greenhouse sync (edge function greenhouse-backfill, pg_cron) or CSV import (csvParser.ts)
  → Supabase (RLS by organization_id) → useDataLifecycle → enrichment → metrics Worker → components
```

Key services (`src/productivity-dashboard/services/`): `metricsEngine.ts` (recruiter metrics), `hmMetricsEngine.ts`, `stageNormalization.ts` (raw stage → CanonicalStage), `dbService.ts`, `reqHealthService.ts` (zombies, ghosts, true TTF), `evidenceRows.ts` (the rows every number opens). Key types (`types/`): `entities.ts`, `hmTypes.ts`, `dataHygieneTypes.ts`, `metrics.ts`.

**Canonical stages:** `LEAD`, `APPLIED`, `SCREEN`, `HM_SCREEN`, `ONSITE`, `FINAL`, `OFFER`, `HIRED`, `REJECTED`, `WITHDREW`

---

### Metrics rules added 2026-09-07

- **Stage entry comes from any event with a `to_stage`**, never from `STAGE_CHANGE` alone. ATS pulls record interviews, offers, hires, rejections and withdrawals as their own event types. Use `collectStagesReached` / `groupStageEntries` / `stageDurationsFromEntries` from `services/enrichment/stageEntry.ts`.
- **Outcomes are credited to `getCandidateRecruiterId(c, req)`**, never `req.recruiter_id` directly. Enrichment sets `attributed_recruiter_id`: the application's credited recruiter, else the req owner unless they joined the ATS after the outcome (`users.ats_created_at`), else null.
- **People lists use `makeActionableRecruiterFilter(users)` / `makeActionableHMFilter(users)`** (departed and placeholder users out; quiet ones stay). Capacity uses `getActiveRecruiters`.
- **Invented timestamps are demo-only.** `generateEventsFromCandidates` synthesizes stage, interview, feedback and offer times only with `allowSynthesis` (importSource `demo`).
- **The withdrawal stage is `WITHDREW`** everywhere (edge functions included); `normalizeStage` aliases legacy `WITHDRAWN`.
- **Every number opens its rows.** A KPI tile (`KPICardV2 onClick`), a table row (`DataTableV2 onRowClick`), a heatmap cell, a chart bar or a list line opens the rows it was counted from in the shared drawer: `useEvidence().openEvidence(...)` with rows from `services/evidenceRows.ts`. Never mount another drawer. A metric service carries the ids it counted beside the count. When a number genuinely has no rows, the element says why with `noEvidence="…"`. `npm run ui:evidence-audit` enforces it; the convention is `docs/evidence-drill-down.md`.
- **Days are calendar days** (owner decision 2026-11-01): any count of days between two moments goes through `calendarDays` / `calendarDaysOrNull` from `src/shared/calendarDays.ts`, never `differenceInDays` or milliseconds divided by a day. A role opened Oct 30 is 2 days old on Nov 1 at any hour. Server jobs count on the organization's dates by running under `withTimezone(orgTimezone(config), …)`. Hours measures (feedback latency, SLA dwell) stay in hours; window cutoffs and date arithmetic are not day counts.
- **Every V2 table is sortable**: `DataTableV2` or `SortableHeaderV2` with controlled sort. No hand-rolled `<table>`.
- **Loading large tables from the client:** `fetchAllRows` pages by key (keyset lanes), never by OFFSET, and never asks for `count: 'exact'` on candidates/events. Under real RLS an exact count or a deep OFFSET takes 6-8s and hits the authenticated role's 8s statement timeout.
- **Before pushing `main`:** run `CI=true npm run build` (Vercel treats ESLint warnings as errors) and, for anything touching data loading or policies, reload production as a member and check the row totals in the sidebar.
- **Greenhouse syncs on a schedule** (pg_cron, every 10 min, migration 041). Scheduled calls carry `x-gh-cron-secret`; an org mid-chunk is skipped (`skipped: in_progress`), and clients treat that as "wait and retry".

---

## Data Hygiene Rules

**Req health** (from `reqHealthService.ts`):
- `ACTIVE` — normal
- `STALLED` — 14–30 days no candidate activity
- `ZOMBIE` — 30+ days no candidate activity
- `AT_RISK` — 120+ days open and <5 candidates

**Ghost candidates:**
- `STAGNANT` — 10+ days stuck
- `ABANDONED` — 30+ days stuck

**True TTF:**
- Excludes zombie reqs by default
- Uses strict timestamp policy above

---

## V2 Styling

Use Tailwind tokens from `src/index.css`:

**Backgrounds:**
- `bg-card` — card/modal backgrounds
- `bg-muted` — input backgrounds, secondary surfaces
- `bg-background` — page background

**Text:**
- `text-foreground` — primary text
- `text-muted-foreground` — secondary text

**Borders:**
- `border-border` — all borders

**Status colors:**
- `text-destructive`, `bg-destructive/10` — errors, bad
- `text-success`, `bg-success/10` — success, good
- `text-warning`, `bg-warning/10` — warnings

**DO NOT USE** (these don't exist):
- `bg-bg-surface`
- `border-glass-border`
- `text-bg-base`
- `bg-accent-hover`
- `shadow-glass-elevated`

**No emojis in UI** unless user explicitly requests them.

---

## Mobile Requirements

**Touch targets:**
- All interactive elements: `min-h-[44px]` (44×44px minimum)

**Responsive patterns:**
- Forms stack on mobile: `flex-col md:flex-row`
- Buttons full-width on mobile: `w-full md:w-auto`
- Grids collapse: `grid-cols-1 md:grid-cols-2`

**Tables:**
- Wrap in `overflow-x-auto` container
- Use `min-w-[...]` on table for proper scroll behavior

**Constraints:**
- No fixed widths > 430px without responsive fallback
- No horizontal scroll on `<body>` at 360px viewport

---

## Development Conventions

### Keep changes minimal
- Implement only what was asked. No speculative features.
- Touch only the files needed. Do not refactor nearby code.
- Remove unused imports created by your changes.
- No abstractions for single-use code.

### When to ask vs. decide
- If a choice is reversible and low-risk, pick a reasonable default and state it.
- Ask when blocked, or when a choice changes the meaning of metrics.

---

## Verification Checklist

Before calling work done:

- [ ] Tests pass: `npm test -- --watchAll=false`
- [ ] Build passes: `npm run build`
- [ ] UI audit passes: `npm run ui:style-audit`
- [ ] Route smoke passes: `npm run route:smoke`
- [ ] For UI work: `npm run harness:compare -- --base origin/main --widths 1440,390` shows only the pages you meant to change

---

## Supabase Notes

- Migrations live in `supabase/migrations/`.
- Migrations are not auto-applied.
- Apply via Supabase CLI or manually in dashboard SQL editor.
- All tables use Row-Level Security. Data is scoped by `organization_id`.
- Key tables: `organizations`, `requisitions`, `candidates`, `events`, `users`, `user_ai_vault`, `user_preferences`.

**Common RLS errors:**
- "permission denied" — often means GRANTs are missing
- Queries hang on super admin logic — check for circular dependencies in RLS helpers

---

## AI Features (BYOK)

AI Copilot routes requests through a Supabase Edge Function (LLM proxy).

BYOK key storage supports:
- **memory-only mode** — keys cleared on page close
- **encrypted vault mode** — zero-knowledge, cross-device sync

**Vault rules:**
- Client encrypts keys (PBKDF2 + AES-GCM).
- Server never sees plaintext keys.
- Passphrase is not stored. No recovery.

**PII rules:**
- Redact before sending to providers.
- Keep decrypted keys in memory only.

---

## Ask PlatoVue (the assistant)

One assistant, two surfaces, two lanes:

- **Surfaces:** the floating "Ask PlatoVue" button opens a drawer scoped to the page you are on (Quick take / What to do next / Deep dive / a typed question); `/ask` is the full-width canvas over the whole workspace and carries the page thread with it.
- **Lanes:** `quick` (one call, cheap model, `reasoning_effort: low`) and `deep` (plan → answer → one repair, the org's trusted model). `modelForLane` in `assistantService.ts` is the single rule; Settings and the hook mirror it.
- **The model points, the app plots.** Answers are blocks (`types/assistantTypes.ts`): metrics, table, chart, callout, actions, links, markdown. Metric/table/chart blocks carry key paths only; `assistantBlocks.ts#resolveAnswer` reads the values out of the fact pack and drops anything it cannot back. Prose numbers need a `[N]` citation that the validator checks against the pack.
- **AI off or the model fails:** the deterministic answer (So-what insights on a page, Ask intent handlers on the workspace) comes back as the same blocks, with a notice saying why.
- **Never** compute a metric in the model, invent a key path, or mount another answer renderer.

---

## Feature Flags

Feature flags are defined in `src/productivity-dashboard/types/config.ts`:
- `onTrackPlanV1` — On-Track Plan tab (currently enabled)
