'use client';

/**
 * The competitive table: one row per recruiter or sourcer (By person), or one
 * row per week of the range (By week). Every cell is a button that opens
 * that person × that measure (or that week × that measure); a row opens
 * everything counted on its line. Unknown is "—" with the reason on hover;
 * goal cells are entered, not counted, and say so; a goal over less than the
 * total above it counts (part of the range) sits beside the count under it
 * ("1 / 2, Since Sep 23"), which opens its rows. By week, a cell reads
 * "24 / 88" when a goal is in force that week (prorated on a partial week):
 * the count opens its rows, the goal part opens nothing and says why.
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { format } from 'date-fns';
import { ArrowDownWideNarrow, ArrowUpWideNarrow } from 'lucide-react';
import { Badge, Disclosure, IconButton, InfoTip, Segmented, Select } from '../../common/controls';
import { DataTableV2, type DataTableColumn } from '../table';
import { EmptyStateV2 } from '../EmptyStateV2';
import { SectionHeaderV2 } from '../SectionHeaderV2';
import { ViewButton, ViewSheet, ViewSheetSection, ViewStateLine } from '../common/ViewSheet';
import { NA } from '../format';
import { EntityLink } from '../common/EntityLink';
import { useEvidence } from '../evidence';
import { useIsMobile } from '../../../hooks/useIsMobile';
import type { EvidenceRequest } from '../../../types/evidence';
import type { OutreachSummary } from '../../../types/outreach';
import type { GoalFigure, GoalMeasure, GoalWeek, PersonGoal, TeamGoalFigures } from '../../../types/teamGoalTypes';
import { ATS_MEASURES, RECENT_WEEKS, UNATTRIBUTED_ROW_KEY, type AtsMeasure, type ProductivityCell, type ProductivityMode, type RecruiterProductivityReport } from '../../../types/recruiterProductivityTypes';
import { outreachEvidenceSection } from '../../../services/evidenceRows';
import { EvidenceStat } from './activityEvidence';
import {
  MEASURE_LABEL,
  WEIGHTED_NOTE,
  cellEvidence,
  formatWeighted,
  inSentence,
  measureSection,
  noteRefsEvidence,
  openReqsEvidence,
  outreachRowsEvidence,
  passThroughEvidence,
  personEvidence,
  unscoredRolesEvidence,
  visitsEvidence,
  type OpenReqsWork,
  type ProductivityEvidenceContext,
} from './productivityEvidence';
import {
  LEFT_OUT_REASON,
  localDayKey,
  measureKnown,
  measureUnknownReason,
  passThroughRate,
  positiveRate,
  type MergedRows,
  type OutreachFacts,
  type ProductivityColumn,
  type ProductivityTableRow,
  type ProductivityWeekRow,
  cellUnderGoal,
  personOutreachUnderGoal,
} from './productivityRows';
import { formatCell, formatGoal, goalLineLabel, goalUnder, goalsShown } from './ProductivityTiles';
import { PRODUCTIVITY_COPY } from './productivityHelp';
import { LoadBar, WeekBars, WeekStrip, heatClass } from './productivityVisuals';
import { calendarDays } from '../../../../shared/calendarDays';
import { PERSON_LINE_ATTR, personLineProps, useReportingLinesOn } from '../common/personLine';

type TableView = 'weekly' | 'person' | 'week';
const TABLE_VIEWS: readonly TableView[] = ['weekly', 'person', 'week'];
const VIEW_OPTIONS: { value: TableView; label: string }[] = [
  { value: 'weekly', label: 'Week to week' },
  { value: 'person', label: 'By person' },
  { value: 'week', label: 'By week' },
];

/** A person (or the residual, or the total) with one cell per recent week, newest first; null where the row has no weekly count. */
interface WeeklyRow {
  row: ProductivityTableRow;
  cells: Array<ProductivityCell | null>;
  /** Why the row has no weekly counts. */
  unknownReason?: string;
}

// Only the exceptions carry a badge: a recruiter is the table's default row,
// so "Recruiter" under every name said nothing and doubled each row's height.
const KIND_BADGE: Partial<Record<ProductivityTableRow['kind'], string>> = {
  sourcer: 'Sourcer',
  juicebox: 'Juicebox only',
};

/**
 * A count inside a table cell keeps its 44px hit area but gives the row back
 * the extra height, so a row is one line of text, not a touch target's worth.
 * The box is at least 44px wide too, with the digit at its right edge: on a
 * phone a one-digit week cell was a 17px target, so a thumb aimed at "4"
 * opened nothing or the neighbour.
 */
const CELL_STAT = '-my-2 min-w-[44px] justify-end';

/**
 * A Week to week count as a tile: the same 44px-tall target, one width
 * whatever it holds (so Weighted's decimals never shift a column), padding
 * so a tint reads as a tile around the digits, and the margin pulled back so
 * the digits stay under the header's right edge.
 */
const WEEK_TILE = `${CELL_STAT} w-[52px] !-mx-2 !px-2`;
/**
 * The week columns sit a little tighter than the table's other cells, so the
 * tiles keep an even gap across and down and eight weeks fit at 1280px.
 */
const WEEK_CELL = '!px-3';
/** A tile answers a pointer with a ring: a hover fill would hide its tint. */
const WEEK_TILE_HOVER = 'hover:ring-1 hover:ring-inset hover:ring-foreground/30';
/** The weeks' sum, one width in Raw and Weighted alike. A phone card keeps CELL_STAT for both: no columns to hold steady there. */
const SUM_STAT = `${CELL_STAT} w-16`;

/** The residual and the total sit outside the people's scales: their sizes would flatten everyone else's. */
const outsideScale = (row: ProductivityTableRow) => row.kind === 'total' || row.kind === 'unattributed';

/** The largest open-req count among the people rows given (every page), for the load bars. */
const loadMaxOf = (rows: ProductivityTableRow[]) => rows.reduce((n, r) => (outsideScale(r) ? n : Math.max(n, r.openReqsOwned ?? 0)), 0);

/**
 * The count inside a goal line's caption ("Since Sep 7: 1 / 3") sits in a
 * sentence, beside its label: no minimum width, or a 44px box would push the
 * digit away from its label with blank space.
 */
const CAPTION_STAT = '-my-2';

/**
 * A goal line under a count: block, zero intrinsic width (w-0) yet as wide as
 * its cell (min-w-full), so it wraps inside the column rather than setting it.
 */
const GOAL_LINE = 'block w-0 min-w-full text-xs text-muted-foreground';
/** "Sep 14 – Sep 30" breaks between dates, never inside one ("Sep" / "14"). */
const keepDatesWhole = (label: string) => label.replace(/([A-Z][a-z]{2}) (\d{1,2})\b/g, '$1\u00a0$2');

/** Where the table view and the Week to week measure are kept for the session. */
export const TABLE_VIEW_KEY = 'platovue.productivity.tableView';
export const WEEKLY_MEASURE_KEY = 'platovue.productivity.weeklyMeasure';

/**
 * A choice remembered for this browser session, as Raw / Weighted is
 * (useWeightedPreference): best-effort, so a private window or blocked site
 * data falls back to the default. A stored value that is not one of the
 * allowed ones reads as the default.
 */
export function useSessionChoice<T extends string>(key: string, allowed: readonly T[], fallback: T): [T, (next: T) => void] {
  const [value, setValue] = useState<T>(() => {
    try {
      const stored = window.sessionStorage.getItem(key);
      return stored !== null && (allowed as readonly string[]).includes(stored) ? (stored as T) : fallback;
    } catch {
      return fallback;
    }
  });
  const choose = useCallback((next: T) => {
    setValue(next);
    try {
      window.sessionStorage.setItem(key, next);
    } catch {
      /* best-effort */
    }
  }, [key]);
  return [value, choose];
}

/** Rows per page, both views: the table is one page scroll, never a 60-row wall. */
const PAGE_SIZE = 25;

/** The rows of one page, clamped so a list that shrank never strands the reader past its end. */
function pageOf<T>(rows: T[], page: number): { rows: T[]; page: number } {
  const last = Math.max(0, Math.ceil(rows.length / PAGE_SIZE) - 1);
  const at = Math.min(page, last);
  return { rows: rows.slice(at * PAGE_SIZE, (at + 1) * PAGE_SIZE), page: at };
}

/** A table row, or the Team goal footer row. */
type DisplayRow = ProductivityTableRow & { goalRow?: boolean };

const pct = (n: number) => `${Math.round(n * 100)}%`;
const unknown = (title: string | null | undefined) => <span className="text-muted-foreground" title={title ?? undefined}>{NA}</span>;

export interface ProductivityTableProps {
  report: RecruiterProductivityReport;
  merged: MergedRows;
  /** People rows in the current sort. */
  sortedPeople: ProductivityTableRow[];
  sortColumn: ProductivityColumn;
  sortDirection: 'asc' | 'desc';
  onSort: (column: ProductivityColumn, direction: 'asc' | 'desc') => void;
  weekRows: ProductivityWeekRow[];
  mode: ProductivityMode;
  goals: TeamGoalFigures;
  ctx: ProductivityEvidenceContext;
  summary: OutreachSummary;
  outreach: OutreachFacts;
  spanLabel: string;
  /** The name as shown (masked for people). */
  nameOf: (row: ProductivityTableRow) => string;
  onOpenRecruiter: (userId: string) => void;
  onOpenSourcers: () => void;
}

export function ProductivityTable(props: ProductivityTableProps) {
  const { report, merged, sortedPeople, sortColumn, sortDirection, onSort, weekRows, mode, goals, ctx, summary, outreach, spanLabel, nameOf, onOpenRecruiter, onOpenSourcers } = props;
  const { openEvidence } = useEvidence();
  // Week to week first: the last weeks side by side, whatever the range.
  const recent = report.recentWeeks;
  const [view, setView] = useSessionChoice<TableView>(TABLE_VIEW_KEY, TABLE_VIEWS, recent ? 'weekly' : 'person');
  const shownView: TableView = view === 'weekly' && !recent ? 'person' : view;
  const [weeklyMeasure, setWeeklyMeasure] = useSessionChoice<AtsMeasure>(WEEKLY_MEASURE_KEY, ATS_MEASURES, 'screens');
  // The weeks shown together, most first: this week alone is all zeros on a Monday.
  const [weeklySort, setWeeklySort] = useState<{ column: string; direction: 'asc' | 'desc' }>({ column: 'sum', direction: 'desc' });
  const [weeklyPage, setWeeklyPage] = useState(0);
  const [quietPage, setQuietPage] = useState(0);
  const phone = useIsMobile();
  const linesOn = useReportingLinesOn();
  const [weekSort, setWeekSort] = useState<{ column: string; direction: 'asc' | 'desc' }>({ column: 'week', direction: 'desc' });
  const [personPage, setPersonPage] = useState(0);
  const [weekPage, setWeekPage] = useState(0);
  // A phone's table options (Show, Measure, Sort by) sit in one View sheet.
  const [sheetOpen, setSheetOpen] = useState(false);
  useEffect(() => { if (!phone) setSheetOpen(false); }, [phone]);
  const weighted = mode === 'weighted';
  const open = (build: () => EvidenceRequest) => () => openEvidence(build());

  // Open reqs owned today, beside the work: the Overview's count (reqs in the
  // filters, owned by the person), so how many reqs and what was done on them
  // read on one line.
  // A bar beside each person's count, scaled to the most anyone in view
  // owns, reads the load before the digits; the drawer sets the work in view
  // beside each req.
  const openReqsColumn = <T,>(
    rowOf: (t: T) => ProductivityTableRow & { goalRow?: boolean },
    scale: { max: number; workOf: (t: T) => OpenReqsWork | null },
  ): DataTableColumn<T> => ({
    key: 'openReqs',
    header: 'Open reqs',
    align: 'right',
    sortable: true,
    title: 'Open reqs each person owns today, in your filters',
    render: (t) => {
      const r = rowOf(t);
      if (r.goalRow) return null;
      if (r.openReqsOwned === null) {
        return unknown(r.kind === 'juicebox' ? 'No PlatoVue person: Juicebox only'
          : r.kind === 'no_owner' ? 'Outreach with no owner'
          : 'Refresh the data to count the open reqs they own');
      }
      const count = r.openReqsOwned.toLocaleString();
      const bar = !outsideScale(r) && scale.max > 0 ? <LoadBar value={r.openReqsOwned} max={scale.max} /> : null;
      const reqIds = r.openReqIds;
      if (!reqIds) {
        return (
          <span className="inline-flex items-center justify-end gap-2">
            {bar}
            <span className="inline-block min-w-[2ch] text-right tabular-nums" title="Refresh the data to list these reqs" data-no-evidence="Counted before the reqs were kept: refresh the data to list them">{count}</span>
          </span>
        );
      }
      const who = r.kind === 'total' ? (report.selection ? 'the selected people' : 'the team') : r.kind === 'unattributed' ? 'people without a row here' : nameOf(r);
      // Whose work sits beside the reqs. Unattributed's reqs and its work
      // belong to different people (or none), so it lists the reqs alone.
      const work = r.kind === 'unattributed' ? null : scale.workOf(t);
      const by = r.kind === 'total' ? (report.selection ? 'by the selected people' : null) : 'by owner';
      return (
        <EvidenceStat
          className={`${CELL_STAT} gap-2`}
          label={`open reqs for ${who}`}
          onClick={open(() => openReqsEvidence(ctx, { reqIds, title: `Open reqs · ${r.kind === 'total' ? r.name : who}`, owner: who, work, by, mode }))}
        >
          {bar}
          {/* One width for one and two digits, so every bar starts at the same edge. */}
          <span className={`inline-block min-w-[2ch] text-right tabular-nums ${r.openReqsOwned === 0 ? 'text-muted-foreground' : ''}`}>{count}</span>
        </EvidenceStat>
      );
    },
  });

  // A Team goal row only when some goal is set (or set and waiting on its
  // counts): with none at all it was a row of "No goal" six times over, and
  // the header already says no team goals are set.
  const showGoalRow = goalsShown(goals) && GOAL_COLUMNS.some(m => {
    const f = goals.figures[m];
    return !!f && !f.hiddenReason && f.state !== 'no_goal';
  });
  const goalCell = (m: GoalMeasure) => {
    const figure: GoalFigure | undefined = goals.figures[m];
    if (!figure) return unknown('No goal for this measure');
    if (figure.hiddenReason) return unknown(figure.hiddenReason);
    // A measure the data does not record has nothing to put against its goal: "—" and why, never "0 / goal".
    if (m !== 'outreach' && !measureKnown(report, m)) return unknown(measureUnknownReason(report, m));
    if (figure.state === 'waiting' || figure.state === 'nothing_to_compare') return unknown(figure.stateReason);
    if (figure.target === null) return <span className="whitespace-nowrap text-muted-foreground" title={figure.noEvidence}>{weighted && m !== 'outreach' ? 'No weighted goal' : 'No goal'}</span>;
    const target = formatGoal(figure.target, weighted && m !== 'outreach');
    const title = [figure.noEvidence, figure.partialLabel, figure.breakdown].filter(Boolean).join(' · ');
    // A goal over less than the total above it counts: the count under it, beside it, opening its rows.
    const under = goalUnder({ report, outreach, summary, ctx, mode, subject: 'the team' }, m, figure);
    if (!under) return <span className="tabular-nums" title={title}>{target}</span>;
    return (
      <span className="block">
        <span className="inline-flex items-center justify-end gap-1">
          <EvidenceStat className={CELL_STAT} label={`${under.label}, ${m === 'outreach' ? 'outreach' : MEASURE_LABEL[m].toLowerCase()} under the team goal`} onClick={open(under.open)}>
            <span className="tabular-nums">{under.text}</span>
          </EvidenceStat>
          <span className="whitespace-nowrap tabular-nums" title={title} data-no-evidence={figure.noEvidence}>/ {target}</span>
        </span>
        {/* The count's 44px target hangs 8px below its line; the caption
            clears it so the focus ring and hit area stay off the text. It
            takes no width of its own, as a person's goal line does. */}
        <span className={`mt-2 ${GOAL_LINE}`}>{keepDatesWhole(under.label)}</span>
      </span>
    );
  };

  /**
   * Whose goal a row carries: a person's own (every record of a person with
   * several, summed), the view's for the total, none for Unattributed or
   * Juicebox-only rows.
   */
  const recordsOf = new Map(report.rows.map(row => [row.key, row.userIds] as const));
  const goalOwner = (r: ProductivityTableRow): readonly string[] | null | undefined =>
    r.kind === 'total' ? null : (r.kind === 'recruiter' || r.kind === 'sourcer') && r.userId ? (recordsOf.get(r.key) ?? [r.userId]) : undefined;
  /** "/ 10" beside a count: entered, not counted, so it opens nothing and says why. */
  const goalSuffix = (value: number | null | undefined, m: GoalMeasure) => {
    if (value === null || value === undefined) return null;
    const note = goals.figures[m]?.noEvidence ?? 'Entered by an admin, not counted from records';
    return (
      <span className="whitespace-nowrap tabular-nums text-muted-foreground" title={note} data-no-evidence={note}>
        / {formatGoal(value, weighted && m !== 'outreach')}
      </span>
    );
  };
  const withGoalOf = (stat: React.ReactNode, goal: React.ReactNode, gap = 'gap-1') =>
    (goal ? <span className={`inline-flex items-center justify-end ${gap}`}>{stat}{goal}</span> : stat);
  /**
   * A person's count beside their goal over the same days. When the goal
   * covers only part of what the count holds, the range's count stays as it
   * is and the goal sits on its own line against only what is dated under it
   * ("Since Sep 7: 0 / 3"), that count opening those rows. That includes
   * offers and hires dated after the clock: the goal is prorated only up to
   * the clock, so those are left out and the line names both ends ("Sep 14 –
   * Sep 30", or "Through Sep 9" for a goal over the whole range), as the Team
   * goal row does (goalLineLabel).
   *
   * The count is a block, so the cell places it as it places every count
   * (right in the table, left on a phone card); the goal line sits under it
   * and takes no width of its own, wrapping to the column the header and the
   * counts set, so it never widens a column and pushes the last ones under
   * the table's right-edge fade.
   */
  const personGoalCell = (
    stat: React.ReactNode,
    goal: PersonGoal | null,
    m: GoalMeasure,
    under: (label: string) => { text: string; label: string; whole: boolean; open: () => EvidenceRequest },
  ) => {
    if (!goal) return stat;
    const label = goalLineLabel(goal);
    if (!label) return withGoalOf(stat, goalSuffix(goal.target, m));
    const u = under(label);
    if (!goal.partial && u.whole) return withGoalOf(stat, goalSuffix(goal.target, m));
    return (
      <span className="block">
        <span className="block">{stat}</span>
        <span className={`mt-2 ${GOAL_LINE}`}>
          <span>{keepDatesWhole(label)}:</span>{' '}
          <span className="whitespace-nowrap">
            <EvidenceStat className={CAPTION_STAT} label={u.label} onClick={open(u.open)}>
              <span className="tabular-nums text-foreground">{u.text}</span>
            </EvidenceStat>{' '}
            {goalSuffix(goal.target, m)}
          </span>
        </span>
      </span>
    );
  };

  // ── By person ────────────────────────────────────────────
  const personLoadMax = useMemo(() => loadMaxOf(sortedPeople), [sortedPeople]);
  /** By person, the drawer sets each req's held screens in the range beside it: a recruiter's work on the reqs they own. */
  const personWork = (r: DisplayRow): OpenReqsWork | null => (r.cells && measureKnown(report, 'screens')
    ? { measure: 'screens', ids: r.cells.screens.ids, windowLabel: `in the date range (${spanLabel})`, windowShort: 'in range' }
    : null);
  const personColumns = useMemo<DataTableColumn<DisplayRow>[]>(() => {
    const measureColumn = (m: AtsMeasure): DataTableColumn<DisplayRow> => ({
      key: m,
      header: MEASURE_LABEL[m],
      align: 'right',
      sortable: true,
      title: m === 'full_loops' ? 'Onsites and finals held' : m === 'screens' ? 'Held recruiter screens, credited to whoever sat them' : undefined,
      render: (r) => {
        if (r.goalRow) return m === 'sourced' ? unknown('No goal for sourced adds') : goalCell(m as GoalMeasure);
        if (!measureKnown(report, m)) return unknown(measureUnknownReason(report, m));
        if (!r.cells) return unknown('No PlatoVue person: Juicebox only');
        const cell = r.cells[m];
        const name = nameOf(r);
        const owner = goalOwner(r);
        // The total row's goal is the Team goal row under it.
        const goal = owner === undefined || owner === null || m === 'sourced' ? null : goals.goalFor?.range(owner, m as GoalMeasure) ?? null;
        return personGoalCell(
          <EvidenceStat
            className={CELL_STAT}
            label={`${MEASURE_LABEL[m]} for ${name}`}
            onClick={open(() => cellEvidence(ctx, {
              measure: m,
              cell,
              mode,
              title: `${MEASURE_LABEL[m]} · ${name}`,
              subject: r.kind === 'total' ? 'the team' : name,
              spanLabel,
              note: r.kind === 'sourcer' && m !== 'sourced' && m !== 'screens' ? PRODUCTIVITY_COPY.sourcedBothTip : undefined,
            }))}
          >
            <span className="tabular-nums">{formatCell(cell, mode)}</span>
          </EvidenceStat>,
          goal,
          m as GoalMeasure,
          (label) => {
            const { cell: narrowed, whole } = cellUnderGoal(report, m, cell, goal!.spans);
            return {
              whole,
              text: formatCell(narrowed, mode),
              label: `${MEASURE_LABEL[m]} for ${name}, ${label}, under their goal`,
              open: () => cellEvidence(ctx, { measure: m, cell: narrowed, mode, title: `${MEASURE_LABEL[m]} · ${name} · ${label}`, subject: name, spanLabel: `on the days their goal covers (${label})` }),
            };
          },
        );
      },
    });
    return [
      {
        key: 'name',
        header: 'Person',
        sortable: true,
        width: '220px',
        render: (r) => {
          if (r.goalRow) return <span className="text-foreground">Team goal</span>;
          const badge = KIND_BADGE[r.kind];
          return (
            <span className="flex min-w-0 items-start gap-1">
              <span className="min-w-0 max-w-[220px]">
                <span className="block truncate text-foreground">{personName(r)}</span>
                {(badge || r.departed) ? (
                  <span className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                    {badge && <Badge tone="neutral">{badge}</Badge>}
                    {r.departed && <span className="text-xs text-muted-foreground" title={r.hint ?? undefined}>No longer active</span>}
                  </span>
                ) : r.kind !== 'recruiter' && r.hint ? (
                  <span className="block truncate text-xs text-muted-foreground">{r.hint}</span>
                ) : null}
              </span>
              {r.kind === 'unattributed' && <InfoTip content={<p className="text-xs">{PRODUCTIVITY_COPY.unattributedTip}</p>} label="What Unattributed holds" />}
            </span>
          );
        },
      },
      openReqsColumn<DisplayRow>(r => r, { max: personLoadMax, workOf: personWork }),
      {
        key: 'outreach',
        header: weighted ? 'Outreach (raw)' : 'Outreach',
        align: 'right',
        sortable: true,
        title: 'People put into Juicebox sequences, complete weeks only',
        render: (r) => {
          if (r.goalRow) return goalCell('outreach');
          if (r.outreach.count === null) return unknown(r.outreach.unknownReason);
          const name = nameOf(r);
          const owner = goalOwner(r);
          const goal = owner ? goals.goalFor?.range(owner, 'outreach') ?? null : null;
          return personGoalCell(
            <EvidenceStat
              className={CELL_STAT}
              label={`outreach for ${name}`}
              onClick={open(() => outreachRowsEvidence(summary, { rowIds: r.outreach.rowIds, measure: 'contacted', title: `Outreach · ${name}`, weeks: outreach.countedWeeks, personKey: r.outreach.personKey }))}
            >
              <span className="tabular-nums">{r.outreach.count.toLocaleString()}</span>
            </EvidenceStat>,
            goal,
            'outreach',
            (label) => {
              const narrowed = personOutreachUnderGoal(summary, r.outreach.rowIds, goal!.spans);
              return {
                whole: narrowed.rowIds.length === r.outreach.rowIds.length,
                text: narrowed.contacted.toLocaleString(),
                label: `outreach for ${name}, ${label}, under their goal`,
                open: () => outreachRowsEvidence(summary, { rowIds: narrowed.rowIds, measure: 'contacted', title: `Outreach · ${name} · ${label}`, weeks: outreach.countedWeeks, personKey: r.outreach.personKey }),
              };
            },
          );
        },
      },
      ...ATS_MEASURES.map(measureColumn),
      {
        key: 'positive',
        header: 'Positive replies',
        align: 'right',
        sortable: true,
        headerClass: '!whitespace-normal',
        title: 'Positive replies so far ÷ people put into outreach, complete weeks only',
        render: (r) => {
          if (r.goalRow) return null;
          const rate = positiveRate(r);
          if (rate === null) return unknown(r.outreach.unknownReason ?? 'No one put into outreach in the counted weeks');
          const name = nameOf(r);
          return (
            <EvidenceStat
              className={CELL_STAT}
              label={`positive replies for ${name}`}
              onClick={open(() => outreachRowsEvidence(summary, { rowIds: r.outreach.rowIds, measure: 'interested', title: `Positive replies · ${name}`, weeks: outreach.countedWeeks, personKey: r.outreach.personKey }))}
            >
              <span className="tabular-nums">{pct(rate)} <span className="text-muted-foreground">({r.outreach.interested!.toLocaleString()} of {r.outreach.count!.toLocaleString()})</span></span>
            </EvidenceStat>
          );
        },
      },
      {
        key: 'passThrough',
        header: 'Screen pass-through',
        align: 'right',
        sortable: true,
        headerClass: '!whitespace-normal',
        title: 'Held screens old enough to judge that reached the HM screen or later',
        render: (r) => {
          if (r.goalRow) return null;
          if (!report.recorded.screens) return unknown(report.unknownNote);
          const pt = r.passThrough;
          const rate = report.maturityDays === null ? null : passThroughRate(pt);
          if (!pt || rate === null) return unknown(pt && pt.pending > 0 ? `${pt.pending} screens too recent to judge` : 'No held screen old enough to judge');
          const name = nameOf(r);
          return (
            <EvidenceStat
              className={CELL_STAT}
              label={`screen pass-through for ${name}`}
              title={pt.pending > 0 ? `${pt.pending} pending` : undefined}
              onClick={open(() => passThroughEvidence(ctx, pt, { title: `Screen pass-through · ${name}`, subject: r.kind === 'total' ? 'the team' : name, spanLabel }))}
            >
              <span className="tabular-nums">{pct(rate)} <span className="text-muted-foreground">({pt.advanced.toLocaleString()} of {pt.matured.toLocaleString()})</span></span>
            </EvidenceStat>
          );
        },
      },
    ];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [report, mode, goals, ctx, summary, outreach, spanLabel, nameOf, weighted, personLoadMax, phone, linesOn]);

  // A recruiter's name opens their page on a desktop table (the row still
  // opens their week in the drawer); a phone card's title is the row's own
  // control, so there the drawer's "Open recruiter detail" stays the way in.
  function personName(r: ProductivityTableRow) {
    if (!phone && r.kind === 'recruiter' && r.userId) return <EntityLink kind="recruiter" id={r.userId} from="Productivity">{nameOf(r)}</EntityLink>;
    // Plain, the name still carries the person's reporting line.
    const line = personLineProps(r.userId, linesOn);
    return line[PERSON_LINE_ATTR] ? <span {...line}>{nameOf(r)}</span> : nameOf(r);
  }
  const openPerson = (r: ProductivityTableRow) => {
    const name = nameOf(r);
    const actions = r.kind === 'recruiter' && r.userId
      ? [{ label: 'Open recruiter detail', onSelect: () => onOpenRecruiter(r.userId!) }]
      : r.kind === 'sourcer'
        ? [{ label: 'See on Sourcers', onSelect: onOpenSourcers }]
        : undefined;
    openEvidence(personEvidence(ctx, {
      mode,
      subject: name,
      spanLabel,
      cells: r.cells ?? report.team,
      measures: r.cells ? ATS_MEASURES.filter(m => measureKnown(report, m)) : [],
      outreach: r.outreach.count !== null ? { summary, rowIds: r.outreach.rowIds, weeks: outreach.countedWeeks, personKey: r.outreach.personKey } : null,
      note: r.kind === 'sourcer' ? `${PRODUCTIVITY_COPY.sourcedBothTip} HM screens, full loops, offers and hires on a sourcer’s line are counted by source credit.` : undefined,
      actions,
    }));
  };

  const footerRows: DisplayRow[] = [
    ...merged.residual,
    merged.total,
    ...(showGoalRow ? [{ ...merged.total, key: 'team-goal', name: 'Team goal', goalRow: true } as DisplayRow] : []),
  ];

  // ── By week ──────────────────────────────────────────────
  /**
   * The week the clock is in, counted from its first day to today: "so far",
   * as Week to week says. A week the range cuts at its start stays "partial".
   */
  const thisWeek = report.cadence?.thisWeek ?? null;
  const runningWeek = (w: ProductivityWeekRow) =>
    !!thisWeek && w.start === thisWeek.start
    && w.daysInRange === calendarDays(new Date(report.range.countedThrough), new Date(thisWeek.start)) + 1;
  const weekColumns = useMemo<DataTableColumn<ProductivityWeekRow>[]>(() => {
    const weekName = (w: ProductivityWeekRow) => `week of ${format(new Date(w.start), 'MMM d')}`;
    // The goal in force each week ("24 / 88"), prorated by day on a partial
    // week (the breakdown is on hover). Entered, not counted: it opens nothing.
    const weekGoals = new Map<GoalMeasure, { figure: GoalFigure; byWeek: Map<string, GoalWeek> }>();
    if (goalsShown(goals)) {
      for (const m of GOAL_COLUMNS) {
        const figure = goals.figures[m];
        if (figure && !figure.hiddenReason) weekGoals.set(m, { figure, byWeek: new Map(figure.weeks.map(g => [g.weekStart, g])) });
      }
    }
    const goalPart = (m: GoalMeasure, w: ProductivityWeekRow) => {
      const entry = weekGoals.get(m);
      const week = entry?.byWeek.get(localDayKey(w.start));
      if (!entry || !week || week.target === null) return null;
      const noEvidence = entry.figure.noEvidence;
      return (
        <span className="whitespace-nowrap tabular-nums text-muted-foreground" title={[noEvidence, week.breakdown].filter(Boolean).join(' · ')} data-no-evidence={noEvidence}>
          / {formatGoal(week.target, weighted && m !== 'outreach')}
        </span>
      );
    };
    const withGoal = (m: AtsMeasure | 'outreach', w: ProductivityWeekRow, stat: React.ReactNode) => {
      // The weekly goal is a week's; the range total carries none.
      const goal = m === 'sourced' || w.key === RANGE_TOTAL_KEY ? null : goalPart(m, w);
      return goal ? <span className="inline-flex items-center justify-end gap-1">{stat}{goal}</span> : stat;
    };
    return [
      {
        key: 'week',
        header: 'Week',
        sortable: true,
        width: '150px',
        render: (w) => w.key === RANGE_TOTAL_KEY ? <span className="text-foreground">Range total</span> : (
          <span className="block">
            <span className="block text-foreground">{format(new Date(w.start), 'MMM d')}</span>
            {w.daysInRange < 7 && <span className="block text-xs text-muted-foreground">{runningWeek(w) ? 'so far' : `partial, ${w.daysInRange} of 7 days`}</span>}
          </span>
        ),
      },
      {
        key: 'outreach',
        header: weighted ? 'Outreach (raw)' : 'Outreach',
        align: 'right',
        sortable: true,
        render: (w) => {
          if (w.key === RANGE_TOTAL_KEY) {
            // As the Everyone view's Team total: complete weeks only.
            const t = merged.total.outreach;
            if (t.count === null) return unknown(t.unknownReason);
            return (
              <EvidenceStat
                className={CELL_STAT}
                label="outreach, range total"
                title="Complete weeks only"
                onClick={open(() => outreachRowsEvidence(summary, { rowIds: t.rowIds, measure: 'contacted', title: 'Outreach · range total', weeks: outreach.countedWeeks }))}
              >
                <span className="tabular-nums">{t.count.toLocaleString()}</span>
              </EvidenceStat>
            );
          }
          const o = w.outreach;
          if (!o) return unknown('No Juicebox week with this Monday in the range');
          if (outreach.selectionNotInJuicebox) return unknown(outreach.unknownReason);
          if (o.contacted === null) return unknown('Not synced from Juicebox');
          if (!o.current && o.completeness !== 'complete') return unknown(`Left out: ${LEFT_OUT_REASON[o.completeness as keyof typeof LEFT_OUT_REASON]}`);
          return withGoal('outreach', w, (
            <EvidenceStat
              className={CELL_STAT}
              label={`outreach, ${weekName(w)}`}
              onClick={open(() => outreachRowsEvidence(summary, { rowIds: o.rowIds, measure: 'contacted', title: `Outreach · ${weekName(w)}`, weeks: [o.weekStart], soFar: o.current }))}
            >
              <span className="tabular-nums">{o.contacted.toLocaleString()}{o.current ? ' so far' : ''}</span>
            </EvidenceStat>
          ));
        },
      },
      ...ATS_MEASURES.map<DataTableColumn<ProductivityWeekRow>>((m) => ({
        key: m,
        header: MEASURE_LABEL[m],
        align: 'right',
        sortable: true,
        render: (w) => {
          if (!measureKnown(report, m)) return unknown(measureUnknownReason(report, m));
          const cell = w.cells[m];
          if (w.key === RANGE_TOTAL_KEY) {
            // Each item once, as the Everyone view's Team total counts it.
            return (
              <EvidenceStat
                className={CELL_STAT}
                label={`${MEASURE_LABEL[m]}, range total`}
                onClick={open(() => cellEvidence(ctx, { measure: m, cell, mode, title: `${MEASURE_LABEL[m]} · range total`, subject: 'the team', spanLabel }))}
              >
                <span className="tabular-nums">{formatCell(cell, mode)}</span>
              </EvidenceStat>
            );
          }
          return withGoal(m, w, (
            <EvidenceStat
              className={CELL_STAT}
              label={`${MEASURE_LABEL[m]}, ${weekName(w)}`}
              onClick={open(() => cellEvidence(ctx, { measure: m, cell, mode, title: `${MEASURE_LABEL[m]} · ${weekName(w)}`, subject: 'the team', spanLabel: `the ${weekName(w)}${w.daysInRange < 7 ? ` (${w.daysInRange} of 7 days in the range)` : ''}` }))}
            >
              <span className="tabular-nums">{formatCell(cell, mode)}</span>
            </EvidenceStat>
          ));
        },
      })),
    ];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [report, mode, ctx, summary, outreach, weighted, goals, merged, spanLabel, thisWeek]);

  // Pinned under By week: the range's total, each item counted once (report.team).
  const rangeTotal = useMemo<ProductivityWeekRow | null>(() => {
    if (weekRows.length === 0) return null;
    return {
      key: RANGE_TOTAL_KEY,
      start: Math.min(...weekRows.map(w => w.start)),
      end: Math.max(...weekRows.map(w => w.end)),
      daysInRange: 7,
      cells: report.team,
      passThrough: weekRows[0].passThrough,
      outreach: null,
    };
  }, [weekRows, report.team]);

  const sortedWeeks = useMemo(() => {
    const dir = weekSort.direction === 'asc' ? 1 : -1;
    const value = (w: ProductivityWeekRow): number | null => {
      if (weekSort.column === 'week') return w.start;
      if (weekSort.column === 'outreach') return w.outreach?.contacted ?? null;
      const m = weekSort.column as AtsMeasure;
      if (!measureKnown(report, m)) return null;
      return weighted ? w.cells[m].weighted : w.cells[m].count;
    };
    return [...weekRows].sort((a, b) => {
      const av = value(a);
      const bv = value(b);
      if (av === null && bv !== null) return 1;
      if (bv === null && av !== null) return -1;
      if (av === null || bv === null || av === bv) return b.start - a.start;
      return dir * (av - bv);
    });
  }, [weekRows, weekSort, report, weighted]);
  const people = pageOf(sortedPeople, personPage);
  const weeks = pageOf(sortedWeeks, weekPage);

  const openWeek = (w: ProductivityWeekRow) => {
    const title = `Week of ${format(new Date(w.start), 'MMM d')}`;
    const sections = ATS_MEASURES.filter(m => measureKnown(report, m)).map(m => measureSection(ctx, m, w.cells[m], mode));
    if (w.outreach && w.outreach.rowIds.length > 0 && (w.outreach.current || w.outreach.completeness === 'complete')) {
      sections.unshift(outreachEvidenceSection('outreach', 'Outreach', w.outreach.rowIds, summary, 'contacted'));
    }
    openEvidence({
      title,
      subtitle: 'Productivity',
      description: `Everything the team did in the ${title.toLowerCase()}${w.daysInRange < 7 ? `, ${w.daysInRange} of its 7 days inside the range` : ''}.`,
      sections,
    });
  };

  // ── Week to week ─────────────────────────────────────────
  // One measure at a time: people down the side, the last weeks across,
  // this week first. The weeks come from the clock, not the range.
  const recentNewestFirst = useMemo(() => (recent ? [...recent].reverse() : []), [recent]);
  const weeklyMeasures = ATS_MEASURES.filter(m => measureKnown(report, m));
  const measureShown: AtsMeasure = weeklyMeasures.includes(weeklyMeasure) ? weeklyMeasure : (weeklyMeasures[0] ?? 'sourced');
  const weeklyOf = (row: ProductivityTableRow): WeeklyRow => {
    if (row.kind === 'total') return { row, cells: recentNewestFirst.map(w => w.cells[measureShown]) };
    if (!row.cells) return { row, cells: recentNewestFirst.map(() => null), unknownReason: 'No PlatoVue person: Juicebox only' };
    const key = row.kind === 'unattributed' ? UNATTRIBUTED_ROW_KEY : row.key;
    // A person with outreach and no report row is counted on Unattributed week by week.
    if (row.kind !== 'unattributed' && !report.rows.some(r => r.key === key) && !(report.recentRowKinds && key in report.recentRowKinds)) {
      return { row, cells: recentNewestFirst.map(() => null), unknownReason: 'Counted on Unattributed week by week: no recruiter or sourcer row' };
    }
    return { row, cells: recentNewestFirst.map(w => w.rows[key]?.[measureShown] ?? { count: 0, weighted: 0, ids: [] }) };
  };
  const weeklyPeople = useMemo(() => [...sortedPeople, ...(merged.recentOnly ?? [])].filter(r => r.cells).map(weeklyOf),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [sortedPeople, merged, recentNewestFirst, measureShown, report]);
  const weeklySorted = useMemo(() => {
    const dir = weeklySort.direction === 'asc' ? 1 : -1;
    if (weeklySort.column === 'name') return [...weeklyPeople].sort((a, b) => dir * nameOf(a.row).localeCompare(nameOf(b.row), undefined, { numeric: true }));
    const i = Number(weeklySort.column.slice(1));
    const value = weeklySort.column === 'openReqs'
      ? (r: WeeklyRow) => r.row.openReqsOwned
      : weeklySort.column === 'sum'
      ? (r: WeeklyRow) => weeklySum(r, weighted)
      : (r: WeeklyRow) => { const c = r.cells[i]; return c ? (weighted ? c.weighted : c.count) : null; };
    return [...weeklyPeople].sort((a, b) => {
      const av = value(a);
      const bv = value(b);
      if (av === null && bv !== null) return 1;
      if (bv === null && av !== null) return -1;
      if (av === null || bv === null || av === bv) return nameOf(a.row).localeCompare(nameOf(b.row), undefined, { numeric: true });
      return dir * (av - bv);
    });
  }, [weeklyPeople, weeklySort, weighted, nameOf]);
  const weeklyFooter = [...merged.residual.filter(r => r.kind === 'unattributed'), merged.total].map(weeklyOf);
  // On a phone, people with nothing in any of the recent weeks (no ATS
  // measure, no outreach) fold under a disclosure, so the cards lead with
  // the people who did something.
  const quietKeys = useMemo(() => {
    if (!phone || !recent) return new Set<string>();
    return new Set(weeklyPeople
      .filter(({ row }) => (row.kind === 'recruiter' || row.kind === 'sourcer')
        && !row.outreach.count
        && recent.every(w => ATS_MEASURES.every(m => !(w.rows[row.key]?.[m]?.count))))
      .map(({ row }) => row.key));
  }, [phone, recent, weeklyPeople]);
  // Only a fold of some: with everyone quiet, the list stays as it is.
  const fold = quietKeys.size > 0 && quietKeys.size < weeklySorted.length;
  const weeklyActive = fold ? weeklySorted.filter(r => !quietKeys.has(r.row.key)) : weeklySorted;
  const weeklyQuiet = fold ? weeklySorted.filter(r => quietKeys.has(r.row.key)) : [];
  const weeklyPageRows = pageOf(weeklyActive, weeklyPage);
  const quietPageRows = pageOf(weeklyQuiet, quietPage);
  // The tint's scale: the most any person counted in one whole week shown,
  // across every page and the quiet fold, so paging never recolours a cell.
  // This week and weeks the data cuts short are not whole, so they take no
  // part (and no tint): a running week is not a slow one.
  const weekMax = useMemo(() => recentNewestFirst.reduce((max, w, i) => (i === 0 || w.daysCounted < 7 ? max
    : weeklyPeople.reduce((m, r) => {
      const c = r.cells[i];
      return c && !outsideScale(r.row) ? Math.max(m, weighted ? c.weighted : c.count) : m;
    }, max)), 0), [recentNewestFirst, weeklyPeople, weighted]);
  const weeklyLoadMax = useMemo(() => loadMaxOf(weeklyPeople.map(r => r.row)), [weeklyPeople]);
  /** Week to week, the drawer sets each req's count of the measure in view, over the weeks shown, beside it. */
  const weeklyWork = (r: WeeklyRow): OpenReqsWork | null => (r.cells.some(c => c !== null)
    ? { measure: measureShown, ids: r.cells.flatMap(c => c?.ids ?? []), windowLabel: `in the last ${recentNewestFirst.length} weeks`, windowShort: `last ${recentNewestFirst.length} wks` }
    : null);
  const weeklyColumns = useMemo<DataTableColumn<WeeklyRow>[]>(() => {
    const label = MEASURE_LABEL[measureShown];
    return [
      {
        key: 'name',
        header: 'Person',
        sortable: true,
        width: '220px',
        render: (r) => (
          <span className="flex min-w-0 items-start gap-1">
            <span className="min-w-0 max-w-[220px]">
              <span className="block truncate text-foreground">{personName(r.row)}</span>
              {KIND_BADGE[r.row.kind] && <span className="mt-0.5 flex"><Badge tone="neutral">{KIND_BADGE[r.row.kind]}</Badge></span>}
            </span>
            {r.row.kind === 'unattributed' && <InfoTip content={<p className="text-xs">{PRODUCTIVITY_COPY.unattributedTip}</p>} label="What Unattributed holds" />}
          </span>
        ),
      },
      openReqsColumn<WeeklyRow>(r => r.row, { max: weeklyLoadMax, workOf: weeklyWork }),
      ...recentNewestFirst.map<DataTableColumn<WeeklyRow>>((w, i) => {
        const current = i === 0;
        const partial = !current && w.daysCounted < 7;
        const weekName = `week of ${format(new Date(w.start), 'MMM d')}`;
        return {
          key: `w${i}`,
          header: current ? `${format(new Date(w.start), 'MMM d')} (so far)` : format(new Date(w.start), 'MMM d'),
          align: 'right',
          sortable: true,
          cellClass: WEEK_CELL,
          headerClass: WEEK_CELL,
          title: current
            ? `This week, through today`
            : partial ? `Week of ${format(new Date(w.start), 'MMM d')}: ${w.daysCounted} of 7 days inside the loaded data` : `Week of ${format(new Date(w.start), 'MMM d')}`,
          render: (r) => {
            const cell = r.cells[i];
            if (!cell) return unknown(r.unknownReason);
            // This week and whole weeks against the weekly goal (as the tiles); a week the data cuts short, prorated.
            const owner = goalOwner(r.row);
            const whole = current || w.daysCounted === 7;
            const goal = owner === undefined || measureShown === 'sourced' ? null
              : goals.goalFor?.week(owner, measureShown as GoalMeasure, new Date(whole ? w.start : w.end - w.daysCounted * 86_400_000 + 1), new Date(w.end), whole) ?? null;
            const who = r.row.kind === 'total' ? (report.selection ? 'the selected people' : 'the team') : nameOf(r.row);
            // A phone card draws the weeks as bars instead (the trend strip).
            const tint = phone || current || partial || outsideScale(r.row) ? '' : heatClass(weighted ? cell.weighted : cell.count, weekMax);
            // A tile reaches past its cell's edge, so a goal beside it stands further off.
            return withGoalOf((
              <EvidenceStat
                className={`${phone ? CELL_STAT : WEEK_TILE} ${tint}`}
                hoverClass={phone ? undefined : WEEK_TILE_HOVER}
                label={`${label} for ${who}, ${current ? 'this week so far' : weekName}`}
                onClick={open(() => cellEvidence(ctx, {
                  measure: measureShown,
                  cell,
                  mode,
                  title: `${label} · ${r.row.kind === 'total' ? r.row.name : who} · ${current ? 'this week' : weekName}`,
                  subject: who,
                  spanLabel: current ? 'this week, through today' : `the ${weekName}${partial ? ` (${w.daysCounted} of 7 days inside the loaded data)` : ''}`,
                  note: r.row.kind === 'sourcer' && measureShown !== 'sourced' && measureShown !== 'screens' ? PRODUCTIVITY_COPY.sourcedBothTip : undefined,
                }))}
              >
                <span className={`tabular-nums ${cell.count === 0 ? 'text-muted-foreground' : ''}`}>{formatCell(cell, mode)}</span>
              </EvidenceStat>
            ), goalSuffix(goal, measureShown as GoalMeasure), phone ? undefined : 'gap-3');
          },
        };
      }),
      {
        key: 'sum',
        header: `${recentNewestFirst.length} wks`,
        align: 'right',
        sortable: true,
        cellClass: WEEK_CELL,
        headerClass: WEEK_CELL,
        title: `Sum of the ${recentNewestFirst.length} weeks shown, this week so far included`,
        render: (r) => {
          const total = weeklySum(r, weighted);
          if (total === null) return unknown(r.unknownReason);
          const request = weeklyRowRequest(r);
          const who = r.row.kind === 'total' ? (report.selection ? 'the selected people' : 'the team') : nameOf(r.row);
          const text = weighted ? formatWeighted(total) : total.toLocaleString();
          return (
            <EvidenceStat className={phone ? CELL_STAT : SUM_STAT} label={`${label} for ${who}, last ${recentNewestFirst.length} weeks`} onClick={() => { if (request) openEvidence(request); }}>
              <span className={`tabular-nums ${total === 0 ? 'text-muted-foreground' : ''}`}>{text}</span>
            </EvidenceStat>
          );
        },
      },
      // A phone card cannot hold eight week columns: the weeks as bars, a
      // picture beside the counts, which stay the buttons.
      {
        key: 'trend',
        header: `${label} by week`,
        hidden: !phone,
        render: (r) => {
          if (r.cells.every(c => c === null)) return unknown(r.unknownReason);
          // Oldest first. A week with no counted days has no bar; one not whole (this week, a week the data cuts) is an outline.
          const bars = recentNewestFirst.map((w, i) => {
            const c = r.cells[i];
            return { value: c && w.daysCounted > 0 ? (weighted ? c.weighted : c.count) : null, partial: i === 0 || w.daysCounted < 7 };
          }).reverse();
          // The residual and the total draw against their own most, apart from the people's scale.
          const max = outsideScale(r.row) ? bars.reduce((m, b) => Math.max(m, b.value ?? 0), 0) : weekMax;
          const oldest = recentNewestFirst[recentNewestFirst.length - 1];
          const now = `${format(new Date(recentNewestFirst[0].start), 'MMM d')} so far`;
          const said = bars.map((b, i) => `${i === bars.length - 1 ? now : format(new Date(recentNewestFirst[bars.length - 1 - i].start), 'MMM d')} ${b.value === null ? 'not counted' : weighted ? formatWeighted(b.value) : b.value.toLocaleString()}`);
          return <WeekStrip bars={bars} max={max} startLabel={format(new Date(oldest.start), 'MMM d')} endLabel={now} label={`${label} by week, oldest first: ${said.join(', ')}`} />;
        },
      },
    ];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recentNewestFirst, measureShown, mode, ctx, nameOf, report, goals, weekMax, weeklyLoadMax, phone, linesOn]);
  /** A row's weeks, this week first: the drawer behind the row and its sum. */
  function weeklyRowRequest(r: WeeklyRow): EvidenceRequest | null {
    if (r.cells.every(c => c === null)) return null;
    const who = r.row.kind === 'total' ? (report.selection ? 'the selected people' : 'the team') : nameOf(r.row);
    const label = MEASURE_LABEL[measureShown];
    // One section per week with rows, each its own key, so a bar opens its own week.
    const sectionKey = (i: number) => `week-${i}`;
    const total = r.cells.reduce((n, c) => n + (c?.count ?? 0), 0);
    return {
      title: `${label} · ${r.row.kind === 'total' ? r.row.name : who} · last ${recentNewestFirst.length} weeks`,
      subtitle: 'Productivity',
      description: `${label} credited to ${who}, week by week, this week first.`,
      // The weeks as a chart, not a tile each: the shape reads first, and a bar opens its week.
      summary: (
        <WeekBars
          measureLabel={inSentence(label)}
          bars={recentNewestFirst.map((w, i) => {
            const cell = r.cells[i];
            return { label: format(new Date(w.start), 'MMM d'), value: cell ? cell.count : null, running: i === 0, sectionKey: cell && cell.count > 0 ? sectionKey(i) : null };
          }).reverse()}
        />
      ),
      sections: recentNewestFirst.flatMap((w, i) => {
        const cell = r.cells[i];
        if (!cell || cell.count === 0) return [];
        return [measureSection(ctx, measureShown, cell, mode, i === 0 ? 'This week so far' : `Week of ${format(new Date(w.start), 'MMM d')}`, sectionKey(i))];
      }),
      sectionsNote: `Each bar opens its week below. The weeks add up to the ${total.toLocaleString()} counted on the row.`,
      note: weighted ? WEIGHTED_NOTE : undefined,
    };
  }
  const openWeeklyRow = (r: WeeklyRow) => {
    const request = weeklyRowRequest(r);
    if (request) openEvidence(request);
  };

  // ── Footnotes ────────────────────────────────────────────
  // A footnote with a count opens the rows behind it (notes.refs); a report
  // stored before notes carried them shows the sentence alone.
  const notes: Array<{ text: string; open?: () => EvidenceRequest }> = [];
  const noteRefs = report.notes.refs;
  if (report.notes.screensMultiCredited > 0) {
    const n = report.notes.screensMultiCredited;
    notes.push({
      text: `The team total counts each screen once; ${n.toLocaleString()} ${n === 1 ? 'was' : 'were'} sat by two or more recruiters and ${n === 1 ? 'is' : 'are'} on each of their rows.`,
      open: noteRefs ? () => visitsEvidence(ctx, { ids: noteRefs.screensMultiCredited, mode, title: 'Screens sat by two or more', description: `Held screens two or more recruiters sat, ${spanLabel}. Each is on every sitter's row and in the team total once.`, dateHeader: 'Held on' }) : undefined,
    });
  }
  const downstreamOnSourcers = Object.values(report.notes.downstreamOnSourcerRows).reduce((n, v) => n + v, 0);
  if (downstreamOnSourcers > 0) notes.push({ text: PRODUCTIVITY_COPY.sourcedBothTip });
  if (report.notes.sourcedWithoutAddDate > 0) {
    notes.push({
      text: `${report.notes.sourcedWithoutAddDate.toLocaleString()} sourced applications have no added date and are not counted.`,
      open: noteRefs ? () => noteRefsEvidence(ctx, { refs: noteRefs.sourcedWithoutAddDate, title: 'Sourced, no added date', description: 'Sourced applications (a source credit on a sourcing channel) with no applied date. They are in no period, so no Sourced count holds them.', dateHeader: 'Added on', shape: 'source' }) : undefined,
    });
  }
  if (report.notes.offersWithoutDate > 0) {
    notes.push({
      text: `${report.notes.offersWithoutDate.toLocaleString()} offers the ATS lists have no extended date and are not counted.`,
      open: noteRefs ? () => noteRefsEvidence(ctx, { refs: noteRefs.offersWithoutDate, title: 'Offers with no extended date', description: `Offers accepted or declined ${spanLabel} with no extended date. They are in no period, so no Offers count holds them.`, dateHeader: 'Decided on' }) : undefined,
    });
  }
  if (report.notes.unplacedInterviews > 0) {
    const n = report.notes.unplacedInterviews;
    notes.push({
      text: `${n.toLocaleString()} interview ${n === 1 ? 'record' : 'records'} in the range cannot be placed at a stage and ${n === 1 ? 'is' : 'are'} not counted.`,
      open: noteRefs ? () => noteRefsEvidence(ctx, { refs: noteRefs.unplacedInterviews, title: 'Interviews not placed at a stage', description: `Interview records dated ${spanLabel} that the calendar cannot place at a screen, HM screen, onsite or final. No held count holds them.`, dateHeader: 'Interview on' }) : undefined,
    });
  }
  if (report.notes.screensWithoutRowCredit > 0) {
    const n = report.notes.screensWithoutRowCredit;
    notes.push({
      text: `${n.toLocaleString()} held ${n === 1 ? 'screen names' : 'screens name'} no one with a row, so ${n === 1 ? 'it is' : 'they are'} on Unattributed.`,
      open: noteRefs ? () => visitsEvidence(ctx, { ids: noteRefs.screensWithoutRowCredit, mode, title: 'Screens with no row credit', description: `Held screens dated ${spanLabel} credited to no one with a row here (their interviewers, else the organizer). They are in the team total and on Unattributed.`, dateHeader: 'Held on' }) : undefined,
    });
  }
  if (report.notes.sourcedUncreditedChannelSourced > 0) {
    const n = report.notes.sourcedUncreditedChannelSourced;
    notes.push({
      text: `${n.toLocaleString()} ${n === 1 ? 'application' : 'applications'} on a sourcing channel ${n === 1 ? 'names' : 'name'} no sourcer and ${n === 1 ? 'is' : 'are'} not counted in Sourced.`,
      open: noteRefs ? () => noteRefsEvidence(ctx, { refs: noteRefs.sourcedUncreditedChannelSourced, title: 'Sourced channel, no source credit', description: `Applications added ${spanLabel} on a sourcing channel with no source credit. Sourced counts only applications that name who sourced them and sit on a sourcing channel.`, dateHeader: 'Added on', shape: 'source' }) : undefined,
    });
  }
  // Offers and hires count through the range end; the weeks run through the counted-through day.
  const after = report.notes.afterCountedThrough;
  if (after && after.offers.count + after.hires.count > 0) {
    const clock = format(new Date(report.range.countedThrough), 'MMM d');
    const counted = (['offers', 'hires'] as const).filter(m => after[m].count > 0);
    const phrase = counted.map(m => `${after[m].count.toLocaleString()} ${after[m].count === 1 ? m.slice(0, -1) : m}`).join(' and ');
    const one = after.offers.count + after.hires.count === 1;
    notes.push({
      text: `${phrase} dated after ${clock} ${one ? 'is' : 'are'} in the totals, not in a week row.`,
      open: () => ({
        title: `Offers and hires after ${clock}`,
        subtitle: 'Productivity',
        description: `Offers extended and hires dated after ${clock}, inside ${spanLabel}. They count in the team and row totals; the weeks run through ${clock}.`,
        sections: counted.map(m => measureSection(ctx, m, after[m], mode)),
        note: weighted ? WEIGHTED_NOTE : undefined,
      }),
    });
  }
  if (weighted && report.unscoredReqsInScope > 0) {
    const n = report.unscoredReqsInScope;
    notes.push({
      text: `${n.toLocaleString()} ${n === 1 ? 'role' : 'roles'} in scope ${n === 1 ? 'has' : 'have'} no complexity score and ${n === 1 ? 'counts' : 'count'} as 1.0.`,
      open: noteRefs ? () => unscoredRolesEvidence(ctx, noteRefs.unscoredReqIds, mode) : undefined,
    });
  }
  if (outreach.leftOutWeeks.length > 0) {
    // One phrase per reason with its first and last week, not a run-on list
    // of every week: "13 not synced (Jun 29 – Sep 21)".
    const day = (weekStart: string) => format(new Date(`${weekStart}T00:00:00`), 'MMM d');
    const byReason = new Map<keyof typeof LEFT_OUT_REASON, string[]>();
    for (const w of outreach.leftOutWeeks) byReason.set(w.reason, [...(byReason.get(w.reason) ?? []), w.weekStart]);
    const phrases = [...byReason].map(([reason, starts]) => {
      const sorted = [...starts].sort();
      const span = sorted.length === 1 ? day(sorted[0]) : `${day(sorted[0])} – ${day(sorted[sorted.length - 1])}`;
      return { count: sorted.length, text: `${LEFT_OUT_REASON[reason]} (${span})` };
    });
    const n = outreach.leftOutWeeks.length;
    notes.push({
      text: phrases.length === 1
        ? `Outreach leaves out ${n} ${n === 1 ? 'week' : 'weeks'} ${phrases[0].text}.`
        : `Outreach leaves out ${n} weeks: ${phrases.map(ph => `${ph.count} ${ph.text}`).join('; ')}.`,
    });
  }

  // ── A phone's View sheet ──────────────────────────────────
  // Each view keeps its own sort; the sheet reads and writes the same state
  // the headers do (with the same page resets), so a resize keeps the order.
  const viewOptions = recent ? VIEW_OPTIONS : VIEW_OPTIONS.filter(o => o.value !== 'weekly');
  const sortWeekly = (column: string, direction: 'asc' | 'desc') => { setWeeklyPage(0); setQuietPage(0); setWeeklySort({ column, direction }); };
  const sortPeople = (column: string, direction: 'asc' | 'desc') => { setPersonPage(0); onSort(column as ProductivityColumn, direction); };
  const sortWeeks = (column: string, direction: 'asc' | 'desc') => { setWeekPage(0); setWeekSort({ column, direction }); };
  const shownSort = shownView === 'weekly'
    ? { ...weeklySort, columns: weeklyColumns as Array<{ key: string; header: string; sortable?: boolean }>, apply: sortWeekly }
    : shownView === 'person'
    ? { column: sortColumn as string, direction: sortDirection, columns: personColumns as Array<{ key: string; header: string; sortable?: boolean }>, apply: sortPeople }
    : { ...weekSort, columns: weekColumns as Array<{ key: string; header: string; sortable?: boolean }>, apply: sortWeeks };
  const sortOptions = shownSort.columns.filter(c => c.sortable).map(c => ({ value: c.key, label: c.header }));
  // Picking a column starts it in its natural order: names A to Z, weeks
  // newest first, counts highest first. Picking the column already chosen
  // changes nothing; only the direction button flips the order.
  const pickSort = (column: string) => {
    if (column === shownSort.column) return;
    shownSort.apply(column, column === 'name' ? 'asc' : 'desc');
  };
  const sortLabel = sortOptions.find(o => o.value === shownSort.column)?.label ?? shownSort.column;
  // Joined into the line, a header's first word is lowercased ("sorted by
  // open reqs"), but not an acronym (HM screens) or a date (Oct 27).
  const sortHeader = /^[A-Z][a-z]+\b(?! \d)/.test(sortLabel) ? sortLabel[0].toLowerCase() + sortLabel.slice(1) : sortLabel;
  // The order in words, named only when it is not the column's usual one.
  const sortWords = shownSort.column === 'name'
    ? (shownSort.direction === 'desc' ? ', Z to A' : '')
    : shownSort.column === 'week'
    ? (shownSort.direction === 'desc' ? ', newest first' : ', oldest first')
    : (shownSort.direction === 'asc' ? ', lowest first' : '');
  const tableState = [
    viewOptions.find(o => o.value === shownView)?.label ?? shownView,
    // Short enough that the longest state (a dated column, lowest first) fits two lines at 360px.
    shownView === 'weekly' ? `${MEASURE_LABEL[measureShown]} · last ${recentNewestFirst.length} weeks, any date range` : '',
    `sorted by ${sortHeader}${sortWords}`,
  ].filter(Boolean).join(' · ');

  return (
    <section className="glass-panel p-4 md:p-5" aria-labelledby="productivity-table-title" data-testid="productivity-table">
      <SectionHeaderV2
        titleId="productivity-table-title"
        title={shownView === 'week' ? 'By week' : report.selection ? 'Selected people' : 'Everyone'}
        // On a phone the view, the measure and the sort are in one View sheet.
        actions={phone
          ? <ViewButton state={tableState} onClick={() => setSheetOpen(true)} />
          : <Segmented ariaLabel="Table view" options={viewOptions} value={shownView} onChange={setView} fill className="w-full md:w-auto" />}
      />
      {phone && <ViewStateLine className="mb-2">{tableState}</ViewStateLine>}

      {shownView === 'weekly' ? (
        <>
          {!phone && <div className="mb-3 flex flex-col gap-1 md:flex-row md:items-center md:gap-3">
            <label id="productivity-weekly-measure-label" htmlFor="productivity-weekly-measure" className="text-xs text-muted-foreground">Measure</label>
            <div className="w-full md:w-56">
              <Select
                id="productivity-weekly-measure"
                labelledBy="productivity-weekly-measure-label"
                value={measureShown}
                onChange={(value) => { setWeeklyPage(0); setQuietPage(0); setWeeklyMeasure(value as AtsMeasure); }}
                options={weeklyMeasures.map(m => ({ value: m, label: MEASURE_LABEL[m] }))}
              />
            </div>
            {/* A scope: these weeks ignore the date range. */}
            <p className="text-xs text-muted-foreground">Last {recentNewestFirst.length} weeks, any date range</p>
            {/* What the tint says, once: deeper is more, over whole weeks. */}
            {weekMax > 0 && (
              <p className="hidden items-center gap-1.5 text-xs text-muted-foreground md:ml-auto md:flex" data-heat-legend>
                Fewer
                <span className="flex gap-0.5" aria-hidden="true">
                  {[0.25, 0.5, 0.75, 1].map(share => <span key={share} className={`h-3 w-3 rounded-sm ${heatClass(share, 1)}`} />)}
                </span>
                More in a whole week
              </p>
            )}
          </div>}
          <DataTableV2<WeeklyRow>
            columns={weeklyColumns}
            data={weeklyPageRows.rows}
            keyExtractor={(r) => r.row.key}
            rowLabel={(r) => nameOf(r.row)}
            sortColumn={weeklySort.column}
            sortDirection={weeklySort.direction}
            onSort={sortWeekly}
            onRowClick={openWeeklyRow}
            footerRows={weeklyFooter}
            minWidth="900px"
            fixedLayout={false}
            mobileCards={{ titleKey: 'name', primaryKeys: ['openReqs', 'sum', 'trend', 'w1', 'w0'], wideKeys: ['trend'], disclosureLabel: 'Earlier weeks', titleOpensRow: true, sortControl: 'none' }}
            emptyState={
              <EmptyStateV2
                size="sm"
                title="No one to show"
                description="No recruiter or sourcer is in scope. Clear a filter to see the team week by week."
              />
            }
            pagination={{ page: weeklyPageRows.page, pageSize: PAGE_SIZE, totalItems: weeklyActive.length, onPageChange: setWeeklyPage }}
          />
          {weeklyQuiet.length > 0 && (
            <Disclosure summary={`No activity in the last ${RECENT_WEEKS} weeks (${weeklyQuiet.length})`} className="mt-3">
              <DataTableV2<WeeklyRow>
                columns={weeklyColumns}
                data={quietPageRows.rows}
                keyExtractor={(r) => r.row.key}
                rowLabel={(r) => nameOf(r.row)}
                sortColumn={weeklySort.column}
                sortDirection={weeklySort.direction}
                onSort={sortWeekly}
                onRowClick={openWeeklyRow}
                minWidth="900px"
                fixedLayout={false}
                mobileCards={{ titleKey: 'name', primaryKeys: ['openReqs', 'sum', 'trend', 'w1', 'w0'], wideKeys: ['trend'], disclosureLabel: 'Earlier weeks', titleOpensRow: true, sortControl: 'none' }}
                pagination={{ page: quietPageRows.page, pageSize: PAGE_SIZE, totalItems: weeklyQuiet.length, onPageChange: setQuietPage }}
              />
            </Disclosure>
          )}
        </>
      ) : shownView === 'person' ? (
        <DataTableV2<DisplayRow>
          columns={personColumns}
          data={people.rows}
          keyExtractor={(r) => r.key}
          rowLabel={(r) => nameOf(r)}
          sortColumn={sortColumn}
          sortDirection={sortDirection}
          onSort={sortPeople}
          onRowClick={openPerson}
          footerRows={footerRows}
          columnGroups={[
            { key: 'who', label: '', span: 1 },
            { key: 'activity', label: 'Activity', span: 7 },
            { key: 'quality', label: 'Quality', span: 2 },
          ]}
          minWidth="920px"
          fixedLayout={false}
          mobileCards={{ titleKey: 'name', primaryKeys: ['openReqs', 'screens', 'hm_screens', 'full_loops', 'offers', 'hires'], disclosureLabel: 'All measures', titleOpensRow: true, sortControl: 'none' }}
          emptyState={
            <EmptyStateV2
              size="sm"
              title="No one to rank"
              description="No recruiter or sourcer has activity or an open role in this range. Widen the date range or clear a filter."
            />
          }
          pagination={{ page: people.page, pageSize: PAGE_SIZE, totalItems: sortedPeople.length, onPageChange: setPersonPage }}
        />
      ) : (
        <DataTableV2<ProductivityWeekRow>
          columns={weekColumns}
          data={weeks.rows}
          keyExtractor={(w) => w.key}
          rowLabel={(w) => `Week of ${format(new Date(w.start), 'MMM d')}`}
          sortColumn={weekSort.column}
          sortDirection={weekSort.direction}
          onSort={sortWeeks}
          onRowClick={openWeek}
          footerRows={rangeTotal ? [rangeTotal] : undefined}
          minWidth="900px"
          fixedLayout={false}
          mobileCards={{ titleKey: 'week', primaryKeys: ['screens', 'hm_screens', 'offers', 'hires'], disclosureLabel: 'All measures', titleOpensRow: true, sortControl: 'none' }}
          emptyState={<EmptyStateV2 size="sm" title="No weeks" description="The date range holds no week to show." />}
          pagination={{ page: weeks.page, pageSize: PAGE_SIZE, totalItems: sortedWeeks.length, onPageChange: setWeekPage }}
        />
      )}

      {/* The caveats behind the numbers, one fold: each with a count opens
          the rows it names; all sit on one rhythm, clickable or not. */}
      {notes.length > 0 && (
        <Disclosure summary={`Data notes (${notes.length})`} variant="inline" size="sm" className="mt-3">
          <ul className="text-xs text-muted-foreground" data-testid="productivity-table-notes">
            {notes.map((n) => (
              <li key={n.text} className="flex min-h-[44px] items-center">
                {n.open ? <EvidenceStat label={n.text} onClick={open(n.open)}>{n.text}</EvidenceStat> : <span>{n.text}</span>}
              </li>
            ))}
          </ul>
        </Disclosure>
      )}

      {/* A phone's table options. Each choice applies as it is made; the line
          under the title says how the table is set. */}
      {phone && (
        <ViewSheet open={sheetOpen} onClose={() => setSheetOpen(false)} subtitle="Productivity">
          <ViewSheetSection label="Show" labelId="productivity-sheet-show">
            <Select id="productivity-sheet-show-select" labelledBy="productivity-sheet-show" value={shownView} onChange={value => setView(value as TableView)} options={viewOptions} />
          </ViewSheetSection>
          {shownView === 'weekly' && (
            <ViewSheetSection label="Measure" labelId="productivity-sheet-measure">
              <Select
                id="productivity-sheet-measure-select"
                labelledBy="productivity-sheet-measure"
                value={measureShown}
                onChange={(value) => { setWeeklyPage(0); setQuietPage(0); setWeeklyMeasure(value as AtsMeasure); }}
                options={weeklyMeasures.map(m => ({ value: m, label: MEASURE_LABEL[m] }))}
              />
            </ViewSheetSection>
          )}
          <ViewSheetSection label="Sort by" labelId="productivity-sheet-sort">
            <div className="flex items-center gap-2">
              <Select id="productivity-sheet-sort-select" labelledBy="productivity-sheet-sort" value={shownSort.column} onChange={pickSort} options={sortOptions} className="min-w-0 flex-1" />
              <IconButton
                aria-label={shownSort.direction === 'desc' ? 'Sort ascending' : 'Sort descending'}
                onClick={() => shownSort.apply(shownSort.column, shownSort.direction === 'desc' ? 'asc' : 'desc')}
              >
                {shownSort.direction === 'desc' ? <ArrowDownWideNarrow className="h-4 w-4" aria-hidden="true" /> : <ArrowUpWideNarrow className="h-4 w-4" aria-hidden="true" />}
              </IconButton>
            </div>
          </ViewSheetSection>
        </ViewSheet>
      )}
    </section>
  );
}

const GOAL_COLUMNS: GoalMeasure[] = ['outreach', 'screens', 'hm_screens', 'full_loops', 'offers', 'hires'];

/** The By week footer row's key: no week starts at this. */
const RANGE_TOTAL_KEY = 'range-total';

/** A Week to week row's sum over the weeks shown; null when the row has no weekly counts. */
function weeklySum(r: WeeklyRow, weighted: boolean): number | null {
  const known = r.cells.filter((c): c is ProductivityCell => c !== null);
  if (known.length === 0) return null;
  return known.reduce((n, c) => n + (weighted ? c.weighted : c.count), 0);
}
