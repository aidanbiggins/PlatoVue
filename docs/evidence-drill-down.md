# Evidence: every number opens its rows

A number on a PlatoVue screen is a claim about specific people and
requisitions. The reader must be able to see them. This is the one way that
happens, on every screen.

## The rule

1. **Every KPI tile, table row, heatmap cell, chart bar and list line opens
   the rows it was counted from.** No exceptions for "obvious" numbers.
2. **All drill-downs open the shared drawer** (`EvidenceDrawer`, mounted once
   by `EvidenceProvider` in `AppLayoutV2`). Screens never mount their own.
3. **The rows are the count's own rows.** They come from the same predicate
   that produced the number, never re-derived, never estimated in. A
   section's row count equals the number on the screen. For an aggregate
   source, a connected tool's totals (Juicebox outreach), the rows are the
   tool's stored weekly rows (one per person per week) and the section's
   measure column adds up to the number on the screen.
4. **When there genuinely are no rows** (a configuration count, a table that
   *is* the evidence), the element carries `noEvidence="<why>"`, in words a
   reader could be shown. A connected tool's totals are not such a case:
   they open their weekly rows (below). A week the tool was never read for
   opens nothing and says its count is unknown, not zero.
5. **Consistent UX.** Tiles are buttons (`KPICardV2 onClick`). Table rows are
   clickable (`DataTableV2 onRowClick`). Cells and list lines are `<button
   type="button">` with an `aria-label` that names the number. The drawer's
   title is the number's name as it reads on the screen; its description says
   what the rows are and the window they were counted in.

`npm run ui:evidence-audit` fails the build on a tile or table that breaks
rules 1, 2 or 4.

## How to add one

```tsx
import { useEvidence } from '../evidence';
import { evidenceLookup, evidenceRowsForIds, evidenceSection } from '../../../services/evidenceRows';

const { openEvidence } = useEvidence();
const lookup = useMemo(() => evidenceLookup(requisitions, users), [requisitions, users]);
const candidateById = useMemo(() => new Map(candidates.map(c => [c.candidate_id, c])), [candidates]);

<KPICardV2
  label="Hires"
  value={hires.length}
  onClick={() => openEvidence({
    title: 'Hires',
    description: `Recruited hires with a hire date in ${rangeLabel}.`,
    sections: [evidenceSection('hires', 'Hires', evidenceRowsForIds(hireIds, candidateById, lookup, c => c.hired_at), 'Hired on')],
  })}
/>
```

- `evidenceRowOf(candidate, lookup, { at, stage, reason })` builds one row.
  `at` is the timestamp that put the person in the count. `stage` and
  `reason` override the candidate's current values when the count is about a
  specific stage or reason. Every row also carries the candidate's normalised
  source channel, which the `source` shape shows.
- Every candidate section gets a picture of its own rows above its table,
  with nothing to add (`RowsAtGlance`, `evidenceGlance.ts`): the rows counted
  one way at a time ("Count by" Stage, When, Recruiter, Source, Reason…, in an
  order set per shape), a bar per group, largest first, or a column per day,
  week, month or quarter for When. Only groupings that split the rows are
  offered; blanks are a group ("Not recorded", "Not dated"), and past eight
  groups the smallest fold into one "N others" bar, so the bars always add up
  to the section's count. A bar narrows the table to its rows ("Showing X of
  Y · group", Show all); the heading keeps the screen's number. Names are the
  masked display names; a candidate is never a grouping. A bar carries the
  colour the app already fixes for its group (`chartColors.ts` sources and
  canonical stages; outcomes by the drawer's rule: green hired or accepted,
  amber the candidate's no, red the company's); blanks and "N others" are
  grey; people, requisitions and dates stay plain. A `reqSummary` section
  counts its candidate rows the same way (a bar narrows the per-requisition
  counts); one that lists `requisitions` of its own, and outreach sections,
  get none. On a phone it folds behind "Count these rows", and while it is
  open the filter line holds its place, so picking a bar never moves the
  rows.
- `summary` (optional) puts a picture above the sections: a source-mix chart, a cohort switch. A bar in it may jump to its section via `[data-evidence-section="<key>"]`. The rows stay in the sections.
- Section shapes: `people` (recruiter, hiring manager), `reason` (stage, ATS
  reason), `source` (stage, source channel), `offer` (offer outcome),
  `reqSummary` (counts per requisition), `outreach` (a connected tool's
  weekly rows). Pick `reason` for losses, `source` when the count is about
  where people came from, `people` for everything else, `reqSummary` for
  large stage counts, `outreach` for any Juicebox number.
- `scorecardEvidenceRow(source)` builds a `scorecard` row (one filed
  scorecard: the interview it answers, who filed it, their recommendation).
  Its date is the filing (`submittedAt`); pass `at` to list the row under
  another date the count used, such as the day a scorecard-only interview
  names, and name it in the section's `dateHeader`. Pass `dateOnly: true`
  when that start is a day, not a time (a recorded sitting's placeholder
  noon), so the drawer prints "time not recorded" instead of a clock.
- **Requisitions link to their Greenhouse job** (`greenhouseJobUrl`, rendered by
  `GreenhouseReqLink`) exactly as candidates link to their application — in the
  drawer's Requisition column, in the drill-down record lists and on the Open Req
  screens; a req that did not come from Greenhouse prints its number alone.
- `actions` (at most two) puts buttons in the drawer footer — "Open the req",
  "See the pipeline". The drawer closes first, then the action runs, so an
  action may open another overlay.
- A metric computed in a service must **carry the ids it counted** (for
  example `candidateIds` beside `count`) so the screen can open them without
  recomputing. Add the ids to the metric type; do not re-filter in the
  component.
- For rows that are not candidates (requisitions, interviewers), open a
  section whose rows are the candidates *on* those items, and say so in the
  description. If a number truly has no candidate rows behind it, it is a
  `noEvidence` case, unless it is a connected tool's total (next).

## A connected tool's totals (outreach)

Juicebox sends PlatoVue weekly counts per person, never the people
contacted. Its numbers open the stored weekly rows instead, in the same
drawer:

```tsx
import { outreachEvidence } from '../../../services/evidenceRows';

const summary = useOutreach({ kind: 'range', dateRange: state.filters.dateRange });

<KPICardV2
  label="Put into outreach"
  value={summary.totals?.contacted ?? NA}
  onClick={summary.totals ? () => openEvidence(outreachEvidence(summary, { measure: 'contacted', title: 'Put into outreach' })) : undefined}
  noEvidence="No week in this range is synced from Juicebox yet"
/>
```

- `outreachEvidence(summary, { measure, weekStart?, personKey?, enrolledBy?, title })`
  reads the rows from `summary.rowIndex` with the predicate that produced the
  number: the window's complete weeks (or one week, this week included),
  narrowed to a person or a way of enrolling. The section (shape
  `outreach`, `dateHeader` "Week of") carries `outreach.total`, the sum of
  the measure column, which the header shows and which equals the number.
- Columns: Week of, Person, How enrolled, the measure, and two counts to
  read it against (Replied carries the people still in sequences on a
  second line). Names are masked; emails are never shown.
- The description says what the rows add up to, the UTC weeks, and when
  Juicebox counted them; the note says the people stay in Juicebox.

## Numbers in Ask PlatoVue answers

An answer's metric tile, table row and chart point name a fact-pack key path;
the number opens its rows in the same shared drawer (`AnswerBlocks` takes
`evidence`, from `useAssistant().evidenceFor(turn)`). The mapping is
`services/assistantEvidence.ts`; nothing in it computes a metric.

- The workspace pack (`/ask`, and the drawer when no page is in scope): the
  ids come from `buildAskEvidenceLedger`, collected by the same predicates and
  loops that produced the pack's counts and kept in the app. They are never in
  the pack, so they never reach the model or an export. Rows are built with the
  Health tiles' own builders (`outcomeEvidence`, `requisitionEvidence`).
- A page registers its resolver beside its pack: `useSoWhatRegister(pack,
  isActive, evidence)`. Command Center does (its scoreboard rows). A page that
  registers none shows its numbers as plain text with the reason.
- Opening checks the rows against the number the answer printed. When the data
  moved, it refuses and says so. A stale turn says so up front.
- Add a path by adding a case to `valueBuilder` / `rowBuilder` with the ids the
  ledger carries (add them to `AskEvidenceLedger` in the same loop that makes
  the count). A figure with no rows gets a reason in `reasonFor`.

## Layout inside a drawer

A drawer is about 700px wide. A table inside it:

- has at most seven columns, on percentage widths that sum to 100, with
  `tableLayout: fixed` (the DataTableV2 default);
- wraps every cell (`cellClass: 'align-top [overflow-wrap:anywhere]'`) and
  every header (`headerClass: '!whitespace-normal [&>span]:flex-wrap'`);
- puts secondary facts on a second line of an existing column (the kit
  under the role, the recruiter under the role, the hire date under the
  outcome) instead of adding a column;
- sits in an `overflow-x-auto` wrapper with `minWidth` no wider than 640px.

Never hand a drawer a page-width table: fixed pixel columns overflow the
panel and the text of one column runs into the next.

## Wording

- Title: the number's name as it reads on the screen ("Referral · Screen",
  "Silas Kowalski · week of Aug 3").
- Description: one sentence, what and when. "Candidates from Referral who
  reached a recruiter screen, added Aug 12 – Sep 11."
- Note (optional): what the rows cannot show.
- Candidates withdraw and decline; the company rejects. Never "declined a
  candidate".
