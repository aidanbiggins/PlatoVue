'use client';

/**
 * The six team tiles, in funnel order: Outreach, Screens, HM screens, Full
 * loops, Offers, Hires, laid out after the FB team overview the page follows
 * (asked for on 2026-09-29): a goal ring, this week's number large against
 * the weekly goal, what is booked for the rest of the week, a pace bar and
 * next week in the footer; the range's count sits underneath. That layout is
 * this page's own, so these tiles are not KPICardV2, which stays the tile
 * everywhere else. Every number opens its rows; a goal figure is entered by
 * an admin, so it says so instead.
 */

import React from 'react';
import { format } from 'date-fns';
import { Minus, TrendingDown, TrendingUp } from 'lucide-react';
import type { KPICardLine, KPICardLinePart } from '../KPICardV2';
import { InfoTip } from '../../common/controls';
import { PanelTitle } from '../HeadingsV2';
import { NA } from '../format';
import { CHART_COLORS } from '../../../chartColors';
import { useEvidence } from '../evidence';
import type { EvidenceRequest } from '../../../types/evidence';
import type { OutreachEnrolledBy, OutreachSummary } from '../../../types/outreach';
import type { GoalFigure, GoalMeasure, GoalSpan, TeamGoalFigures } from '../../../types/teamGoalTypes';
import type { AtsMeasure, HeldMeasure, ProductivityCell, ProductivityMode, RecruiterProductivityReport } from '../../../types/recruiterProductivityTypes';
import { OUTREACH_LABELS, asOfLabel, weekLabel } from '../../../services/outreachService';
import {
  MEASURE_LABEL,
  cellEvidence,
  formatWeighted,
  itemsEvidence,
  outreachRowsEvidence,
  visitsEvidence,
  type ProductivityEvidenceContext,
} from './productivityEvidence';
import { outreachUnderGoal, teamCellUnderGoal, type OutreachFacts } from './productivityRows';
import { PRODUCTIVITY_COPY } from './productivityHelp';
import { Donut, GoalRing, PaceBar } from './productivityVisuals';

const ENROLLED_ORDER: OutreachEnrolledBy[] = ['recruiter', 'agent_approved', 'agent_auto'];
// The Sourcers page's own words for who put people into outreach.
const ENROLLED_SHORT: Record<OutreachEnrolledBy, string> = OUTREACH_LABELS.enrolledBy;
/** The Juicebox outreach chart's colours, so a kind reads the same everywhere. */
const ENROLLED_COLOR: Record<OutreachEnrolledBy, string> = {
  recruiter: CHART_COLORS[0],
  agent_approved: CHART_COLORS[1],
  agent_auto: CHART_COLORS[2],
};

/** A count in the current mode: whole numbers raw, one decimal weighted. */
export function formatCell(cell: ProductivityCell, mode: ProductivityMode): string {
  return mode === 'weighted' ? formatWeighted(cell.weighted) : cell.count.toLocaleString();
}

const valueOf = (cell: ProductivityCell, mode: ProductivityMode) => (mode === 'weighted' ? cell.weighted : cell.count);

export function formatGoal(value: number, weighted: boolean): string {
  if (weighted) return formatWeighted(value);
  // A goal prorated to part of a week is often under 1: "0.4", never "0".
  if (value < 10 && !Number.isInteger(value)) return (Math.round(value * 10) / 10).toLocaleString();
  return Math.round(value).toLocaleString();
}

/** Whether goal lines can be shown at all (loaded, not hidden by the Recruiters filter). */
export function goalsShown(goals: TeamGoalFigures): boolean {
  return goals.status === 'ready' && !goals.hiddenAll;
}

/**
 * The count a goal is compared with when the goal covers less than the
 * headline counts: a goal over part of the range ("Since Aug 3"), or offers
 * and hires dated after the clock, which no goal span reaches ("Through
 * Sep 29"). It counts only what is dated inside the goal's spans (outreach:
 * the counted weeks a goal covers) and opens those rows. Null when the
 * headline is the count to compare.
 */
export interface GoalUnder {
  /** "Since Aug 3", "Sep 14 – Sep 30", "Jul 6 – Sep 27, 4 weeks without a goal", "Through Sep 29" (goalLineLabel). */
  label: string;
  /** In the mode's units (outreach raw). */
  value: number;
  text: string;
  ariaLabel: string;
  open: () => EvidenceRequest;
}

export interface GoalUnderContext {
  report: RecruiterProductivityReport;
  outreach: OutreachFacts;
  summary: OutreachSummary;
  ctx: ProductivityEvidenceContext;
  mode: ProductivityMode;
  /** "the team". */
  subject: string;
}

/**
 * The words on a goal line that compares less than the count above it: the
 * partial span's name (partialGoalLabel: "Since Sep 14", or "Sep 14 – Sep 30"
 * when offers or hires run past the clock), else, for a goal over the whole
 * compared span with offers or hires dated after the clock, "Through Sep 30".
 * One rule for the Team goal row, the tiles and each person's cell, so their
 * lines and the drawers they open agree.
 */
export function goalLineLabel(goal: { partialLabel: string | null; spans: GoalSpan[] }): string | null {
  if (goal.partialLabel) return goal.partialLabel;
  const last = goal.spans[goal.spans.length - 1];
  return last ? `Through ${format(last.to, 'MMM d')}` : null;
}

export function goalUnder(c: GoalUnderContext, measure: GoalMeasure, figure: GoalFigure | undefined): GoalUnder | null {
  if (!figure || figure.state !== 'set' || figure.target === null || figure.spans.length === 0) return null;
  const label = goalLineLabel(figure);
  if (!label) return null;
  if (measure === 'outreach') {
    const under = outreachUnderGoal(c.outreach, figure.spans);
    if (!figure.partial && under.whole) return null;
    return {
      label,
      value: under.contacted,
      text: under.contacted.toLocaleString(),
      ariaLabel: `${label}, ${under.contacted} put into outreach under the goal`,
      open: () => outreachRowsEvidence(c.summary, { rowIds: under.rowIds, measure: 'contacted', title: `Outreach · ${label}`, weeks: under.weeks }),
    };
  }
  const m: AtsMeasure = measure;
  const { cell, whole } = teamCellUnderGoal(c.report, m, figure.spans);
  if (!figure.partial && whole) return null;
  const text = formatCell(cell, c.mode);
  return {
    label,
    value: valueOf(cell, c.mode),
    text,
    ariaLabel: `${label}, ${text} ${MEASURE_LABEL[m].toLowerCase()} under the goal`,
    open: () => cellEvidence(c.ctx, { measure: m, cell, mode: c.mode, title: `${MEASURE_LABEL[m]} · ${label}`, subject: c.subject, spanLabel: `on the days the goal covers (${label})` }),
  };
}

/**
 * The span goal line for a tile, and whether the goal is met. With `under`,
 * the goal meets only what it covers: "Since Aug 3: 120 · goal 350 · 34%",
 * the count opening its rows.
 */
export function goalLineFor(
  goals: TeamGoalFigures,
  figure: GoalFigure | undefined,
  value: number | null,
  weighted: boolean,
  under: GoalUnder | null = null,
  openEvidence?: (request: EvidenceRequest) => void,
): { line: Omit<KPICardLine, 'key'>; met: boolean } | null {
  const single = (part: KPICardLinePart) => ({ parts: [part] });
  if (goals.status === 'loading') return { line: single({ text: 'Goal –', noEvidence: 'Goals are loading' }), met: false };
  if (!goalsShown(goals) || !figure || figure.hiddenReason) return null;
  // Only 'no_goal' means no goal is set; the counts not in yet, or nothing to compare, say so.
  if (figure.state === 'waiting') return { line: single({ text: 'Goal –', noEvidence: figure.stateReason ?? figure.noEvidence }), met: false };
  if (figure.state === 'nothing_to_compare') return { line: single({ text: 'Goal set, nothing to compare yet', noEvidence: figure.stateReason ?? figure.noEvidence }), met: false };
  if (figure.target === null) {
    return { line: single({ text: weighted ? 'No weighted goal set' : 'No goal set', noEvidence: figure.noEvidence }), met: false };
  }
  const compared = under ? under.value : value;
  if (compared === null) return null;
  const pct = figure.target > 0 ? Math.round((compared / figure.target) * 100) : null;
  const pctText = pct === null ? '' : ` · ${pct}%`;
  const met = figure.target > 0 && compared >= figure.target;
  if (under) {
    return {
      line: {
        label: `${under.label}:`,
        parts: [
          { text: under.text, ariaLabel: under.ariaLabel, onClick: () => openEvidence?.(under.open()) },
          { text: `goal ${formatGoal(figure.target, weighted)}${pctText}`, noEvidence: figure.noEvidence },
        ],
      },
      met,
    };
  }
  const shown = weighted ? formatWeighted(compared) : Math.round(compared).toLocaleString();
  return { line: single({ text: `${shown} of ${formatGoal(figure.target, weighted)} goal${pctText}`, noEvidence: figure.noEvidence }), met };
}

/** The weekly goal in force for the clock's week or the week after, when goal lines show. */
function weekGoal(goals: TeamGoalFigures, figure: GoalFigure | undefined, which: 'thisWeek' | 'nextWeek'): number | null {
  if (!goalsShown(goals) || !figure || figure.hiddenReason) return null;
  return figure[which];
}

/** A number that opens its rows, sized by the caller. */
const LINK = 'inline-flex min-h-[44px] items-center rounded-md -mx-1 px-1 text-left outline-none transition-colors hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring/50';

function Tile({ id, title, qualifier, help, ring, footer, className, children }: {
  id: string;
  title: string;
  /** A word after the title, outside its truncation ("raw"), so a narrow tile never cuts it to "Outreach (r…". */
  qualifier?: string;
  help?: string;
  ring?: React.ReactNode;
  footer?: React.ReactNode;
  className?: string;
  children: React.ReactNode;
}) {
  const headingId = `productivity-tile-${id}`;
  return (
    <section
      className={`glass-panel flex h-full min-w-0 flex-col overflow-hidden ${className ?? ''}`}
      aria-labelledby={headingId}
      data-testid={headingId}
    >
      <div className="flex flex-1 flex-col px-4 pb-3 pt-3">
        <div className="flex min-h-[44px] items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-0.5">
            {qualifier ? (
              // The title truncates; the qualifier beside it never does. Read
              // aloud as before: "Outreach (raw)".
              <PanelTitle id={headingId} className="flex min-w-0 items-baseline">
                <span className="truncate">{title}</span>
                <span className="sr-only">{` (${qualifier})`}</span>
                <span aria-hidden="true" className="ml-1 shrink-0 text-xs font-normal text-muted-foreground">{qualifier}</span>
              </PanelTitle>
            ) : (
              <PanelTitle id={headingId} className="truncate">{title}</PanelTitle>
            )}
            {help && <InfoTip content={<p className="text-xs">{help}</p>} label={`About ${title}`} />}
          </div>
          {ring}
        </div>
        <div className="flex flex-1 flex-col">{children}</div>
      </div>
      {footer && <div className="border-t border-border/60 px-4 py-1.5">{footer}</div>}
    </section>
  );
}

/** The week's number, large, beside its unit and the weekly goal: "41 held / 88". */
function Hero({ text, unit, goal, goalNote, ariaLabel, onClick, noEvidence }: {
  text: string;
  unit?: string;
  goal?: string | null;
  /** Where the goal comes from (entered by an admin): it opens no rows. */
  goalNote?: string;
  ariaLabel: string;
  onClick?: () => void;
  noEvidence?: string;
}) {
  const body = (
    <span className="flex flex-wrap items-baseline gap-x-1.5">
      <span className="text-4xl font-semibold leading-none tracking-tight tabular-nums text-foreground">{text}</span>
      {(unit || goal) && (
        <span className="text-sm text-muted-foreground">
          {unit}
          {goal ? <span className="tabular-nums" title={goalNote} data-no-evidence={goalNote}>{unit ? ' ' : ''}/ {goal}</span> : null}
        </span>
      )}
    </span>
  );
  if (!onClick) {
    return <div className="flex min-h-[44px] items-center" title={noEvidence} data-no-evidence={noEvidence}>{body}</div>;
  }
  return (
    <button type="button" onClick={onClick} aria-label={withGoal(ariaLabel, goal)} className={`${LINK} min-h-[44px] self-start py-1`}>
      {body}
    </button>
  );
}

/** An accessible name with the goal beside the number, as the eye reads it. */
const withGoal = (ariaLabel: string, goal: string | null | undefined) => (goal ? `${ariaLabel}, against a goal of ${goal}` : ariaLabel);

/** One muted line of parts; a part with rows is a button, one without says why on hover. */
function Line({ line, className }: { line: Omit<KPICardLine, 'key'>; className?: string }) {
  return (
    <div className={`flex flex-wrap items-center gap-x-1 text-xs text-muted-foreground ${className ?? ''}`}>
      {line.label && <span>{line.label}</span>}
      {line.parts.map((part, i) => (
        <React.Fragment key={i}>
          {i > 0 && <span aria-hidden="true">·</span>}
          {part.onClick ? (
            <button type="button" onClick={part.onClick} aria-label={part.ariaLabel} className={`${LINK} text-foreground tabular-nums`}>
              {part.text}
            </button>
          ) : (
            <span className="inline-flex min-h-[20px] items-center tabular-nums" title={part.noEvidence} data-no-evidence={part.noEvidence}>{part.text}</span>
          )}
        </React.Fragment>
      ))}
    </div>
  );
}

/** A footer figure: a small label over the number, the whole of it opening its rows. */
function FooterFigure({ label, text, goal, goalNote, ariaLabel, onClick, noEvidence }: {
  label: string;
  text: string;
  goal?: string | null;
  goalNote?: string;
  ariaLabel: string;
  onClick?: () => void;
  noEvidence?: string;
}) {
  const body = (
    <>
      <span className="text-xs text-muted-foreground">{label}</span>
      <span className="text-lg font-semibold leading-tight tabular-nums text-foreground">
        {text}
        {goal ? <span className="text-sm font-normal text-muted-foreground" title={goalNote} data-no-evidence={goalNote}> / {goal}</span> : null}
      </span>
    </>
  );
  if (!onClick) {
    return <div className="flex min-h-[44px] w-full flex-col items-start justify-center py-1" title={noEvidence} data-no-evidence={noEvidence}>{body}</div>;
  }
  return (
    <button type="button" onClick={onClick} aria-label={withGoal(ariaLabel, goal)} className={`${LINK.replace('items-center', 'items-start')} mx-0 min-h-[44px] w-full flex-col justify-center py-1`}>
      {body}
    </button>
  );
}

/** A labelled row with its number on the right, as in a list card. */
function ListRow({ label, text, unit, goal, goalNote, ariaLabel, onClick }: { label: string; text: string; /** A muted unit after the number ("offers"). */ unit?: string; goal?: string | null; goalNote?: string; ariaLabel: string; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} aria-label={withGoal(ariaLabel, goal)} className={`${LINK} mx-0 w-full justify-between gap-2 px-1 text-sm`}>
      <span className="min-w-0 text-xs leading-snug text-foreground">{label}</span>
      <span className="shrink-0 tabular-nums">
        <span className="font-semibold text-foreground">{text}</span>
        {unit ? <span className="text-muted-foreground"> {unit}</span> : null}
        {goal ? <span className="text-muted-foreground" title={goalNote} data-no-evidence={goalNote}> / {goal}</span> : null}
      </span>
    </button>
  );
}

/**
 * This week against last week up to the same weekday and time: a trend pill
 * with the change, and last week's number opening its rows. A week under way
 * is never compared with a whole one.
 */
function VsLastWeek({ now, last, mode, ariaWhat, onOpenLast }: {
  now: ProductivityCell;
  last: ProductivityCell;
  mode: ProductivityMode;
  /** "screens held", "offers extended". */
  ariaWhat: string;
  onOpenLast: () => void;
}) {
  const diff = valueOf(now, mode) - valueOf(last, mode);
  const shown = mode === 'weighted' ? formatWeighted(Math.abs(diff)) : Math.abs(diff).toLocaleString();
  const flat = mode === 'weighted' ? shown === formatWeighted(0) : diff === 0;
  const trend = flat ? 'flat' : diff > 0 ? 'up' : 'down';
  const Icon = trend === 'up' ? TrendingUp : trend === 'down' ? TrendingDown : Minus;
  const pill = trend === 'up'
    ? 'bg-success/10 text-success ring-success/25'
    : trend === 'down'
      ? 'bg-destructive/10 text-destructive ring-destructive/25'
      : 'bg-muted/60 text-muted-foreground ring-border';
  const change = flat ? 'Same' : `${diff > 0 ? '+' : '−'}${shown}`;
  const lastText = formatCell(last, mode);
  return (
    <div className="flex flex-wrap items-center gap-x-1.5 text-xs" data-testid="vs-last-week">
      {/* The pill sits inside the button, so the whole comparison is one target. */}
      <button
        type="button"
        onClick={onOpenLast}
        aria-label={`${change === 'Same' ? 'Same as' : `${change} against`} the same time last week: ${lastText} ${ariaWhat}`}
        className={`${LINK} flex-wrap gap-x-1.5 text-muted-foreground`}
      >
        <span className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full px-1.5 py-0.5 font-medium tabular-nums ring-1 ring-inset ${pill}`}>
          <Icon className="h-3 w-3 shrink-0" aria-hidden="true" />
          {change}
        </span>
        {/* 44px tall on its own, so a wrapped tile keeps the pill line above a full-height link line, as before. */}
        <span className="inline-flex min-h-[44px] items-center whitespace-nowrap">
          vs <span className="mx-1 tabular-nums text-foreground">{lastText}</span> same time last week
        </span>
      </button>
    </div>
  );
}

export interface ProductivityTilesProps {
  report: RecruiterProductivityReport;
  outreach: OutreachFacts;
  summary: OutreachSummary;
  mode: ProductivityMode;
  goals: TeamGoalFigures;
  ctx: ProductivityEvidenceContext;
  /** "Sep 1 – Sep 28, 2026". */
  spanLabel: string;
  /** "the team", or "the selected recruiters". */
  subject: string;
  /** "dated by offer acceptance" on Greenhouse. */
  hiresCaption: string | null;
  onOpenCalendar: () => void;
}

/**
 * The team overview, laid out as the FB team overview it follows: this
 * week's number large against the weekly goal (a ring for progress), what is
 * booked for the rest of the week, a pace bar, the range's count underneath
 * and next week in the footer. When the range does not include today there
 * is no "this week", so each tile shows the range's count instead.
 */
export function ProductivityTiles({ report, outreach, summary, mode, goals, ctx, spanLabel, subject, hiresCaption, onOpenCalendar }: ProductivityTilesProps) {
  const { openEvidence } = useEvidence();
  const weighted = mode === 'weighted';
  const open = (build: () => EvidenceRequest) => () => openEvidence(build());
  const cadence = report.cadence;
  // Last week to the same weekday and time, when the data reaches back over the whole of it.
  const recent = report.recentWeeks;
  const lastWeek = cadence && recent && recent.length >= 2 && recent[recent.length - 2].daysCounted === 7 ? recent[recent.length - 2] : null;
  const vsLastWeek = (m: AtsMeasure, now: ProductivityCell, what: string) => (lastWeek ? (
    <VsLastWeek
      now={now}
      last={lastWeek.toDate[m]}
      mode={mode}
      ariaWhat={what}
      onOpenLast={open(() => cellEvidence(ctx, {
        measure: m,
        cell: lastWeek.toDate[m],
        mode,
        title: `${MEASURE_LABEL[m]} last week, by this time`,
        subject,
        // Last week up to the same weekday and time as now: the cutoff the report counted toDate to.
        spanLabel: `last week, ${format(lastWeek.start, 'MMM d')} – ${format(lastWeek.start + (report.asOf - cadence!.thisWeek.start), 'EEE MMM d, h:mm a')}`,
      }))}
    />
  ) : null);
  const calendarAction = [{ label: 'Open the interview calendar', onSelect: onOpenCalendar }];
  const figure = (m: GoalMeasure) => goals.figures[m];
  const underContext: GoalUnderContext = { report, outreach, summary, ctx, mode, subject };
  const goalText = (value: number | null, weightedGoal = weighted) => (value === null ? null : formatGoal(value, weightedGoal));
  // The range without its year where the heading already gives it: "Jul 1 – Sep 29".
  const rangeStart = new Date(report.range.start);
  const rangeEnd = new Date(report.range.end);
  // On "This week" the range is the week the big numbers already show: its count and a goal prorated to the days so far would say it twice.
  const rangeIsThisWeek = !!cadence && report.range.start === cadence.thisWeek.start;
  const spanShort = rangeStart.getFullYear() === rangeEnd.getFullYear() ? `${format(rangeStart, 'MMM d')} – ${format(rangeEnd, 'MMM d')}` : spanLabel;

  /**
   * The range's goal beside the range's count: a "/ 1,200 · 88%" suffix when
   * the goal covers the whole range; otherwise a line of its own (a goal over
   * part of the range meets only what it covers; loading, waiting and nothing
   * to compare say so, even when the count is unknown). "No goal set" only
   * when other goals are in force: with none at all the header says so once,
   * not on every tile.
   */
  const rangeGoal = (m: GoalMeasure, value: number | null, weightedGoal: boolean): { suffix: KPICardLinePart | null; line: Omit<KPICardLine, 'key'> | null; target: number | null } => {
    const none = { suffix: null, line: null, target: null };
    const f = figure(m);
    if (goals.status === 'loading') return { suffix: null, line: { parts: [{ text: 'Goal –', noEvidence: 'Goals are loading' }] }, target: null };
    if (!goalsShown(goals) || !f || f.hiddenReason) return none;
    if (f.state === 'waiting' || f.state === 'nothing_to_compare') {
      return { suffix: null, line: goalLineFor(goals, f, value, weightedGoal, null, openEvidence)?.line ?? null, target: null };
    }
    if (f.state === 'no_goal' || f.target === null) {
      return goals.goalsInForce ? { suffix: null, line: goalLineFor(goals, f, value, weightedGoal)?.line ?? null, target: null } : none;
    }
    if (value === null) return none;
    const under = goalUnder(underContext, m, f);
    if (f.state === 'set' && f.target !== null && !under) {
      const pct = f.target > 0 ? ` · ${Math.round((value / f.target) * 100)}%` : '';
      return { suffix: { text: `/ ${formatGoal(f.target, weightedGoal)}${pct}`, noEvidence: f.noEvidence }, line: null, target: f.target };
    }
    const g = goalLineFor(goals, f, value, weightedGoal, under, openEvidence);
    return { suffix: null, line: g?.line ?? null, target: null };
  };

  /** "Jul 1 – Sep 29 · 1,050", the count opening the range's rows, and the range's goal under it. At the foot of the tile, level across a row. */
  const rangeLine = (count: { text: string; what: string; onClick: () => void }, goal: ReturnType<typeof rangeGoal>) => (
    <div className="mt-auto pt-2">
      <button type="button" onClick={count.onClick} aria-label={`${spanShort}: ${count.text} ${count.what}`} className={`${LINK} mx-0 w-full justify-between gap-2 text-xs`}>
        <span className="text-muted-foreground">{spanShort}</span>
        <span className="tabular-nums text-foreground">{count.text}</span>
      </button>
      {goal.suffix && <Line line={{ label: 'Goal', parts: [goal.suffix] }} />}
      {goal.line && <Line line={goal.line} />}
    </div>
  );

  // ── Outreach ─────────────────────────────────────────────
  const team = outreach.team;
  const weeks = outreach.countedWeeks;
  const weeksCaption = team && weeks.length
    ? `${weeks.length} complete ${weeks.length === 1 ? 'week' : 'weeks'}, ${weekLabel(weeks[0])}${weeks.length > 1 ? ` – ${weekLabel(weeks[weeks.length - 1])}` : ''}`
    : outreach.unknownReason ?? 'No complete Juicebox week in this range';
  // This week only when the range includes today, as on every other tile.
  const soFar = cadence ? outreach.current : null;
  const outreachWeekGoal = soFar ? weekGoal(goals, figure('outreach'), 'thisWeek') : null;
  // This week so far when the week is synced; else the counted weeks.
  const donutSource = soFar ?? team;
  const donutWeeks = soFar ? [soFar.weekStart] : weeks;
  const outreachRange = rangeGoal('outreach', team ? team.contacted : null, false);
  // The goal the donut's number is measured against: this week's, or the range's without a running week.
  const donutGoal = soFar ? outreachWeekGoal : outreachRange.target;
  const outreachHelp = [
    soFar
      ? 'People put into Juicebox sequences. The big number is this week so far, as of the last sync; the footer counts complete, synced weeks only.'
      : 'People put into Juicebox sequences, over complete, synced weeks only.',
    weighted ? 'Outreach has no role, so it stays raw.' : null,
    figure('outreach')?.breakdown ? `Goal: ${figure('outreach')!.breakdown}` : null,
  ].filter(Boolean).join(' ');
  const outreachTile = (
    <Tile
      id="outreach"
      title={OUTREACH_LABELS.contacted}
      qualifier={weighted ? 'raw' : undefined}
      help={outreachHelp}
      ring={donutSource && donutGoal !== null ? <GoalRing value={donutSource.contacted} goal={donutGoal} /> : undefined}
      // Two columns for the donut and its split; with no complete week there
      // is one line to say, and it takes one column like the rest.
      className={donutSource ? 'sm:col-span-2' : undefined}
      footer={soFar && team ? (
        <FooterFigure
          label={weeksCaption}
          text={team.contacted.toLocaleString()}
          goal={outreachRange.suffix?.text.replace(/^\/ /, '') ?? null}
          goalNote={figure('outreach')?.noEvidence}
          ariaLabel={`${weeksCaption}: ${team.contacted.toLocaleString()}, put into outreach`}
          onClick={open(() => outreachRowsEvidence(summary, { rowIds: team.rowIds, measure: 'contacted', title: 'Outreach', weeks }))}
        />
      ) : undefined}
    >
      {!donutSource ? (
        <>
          <Hero text={NA} ariaLabel={`Outreach: ${NA}`} noEvidence={weeksCaption} />
          <p className="text-xs text-muted-foreground">{weeksCaption}</p>
          {outreachRange.line && <Line line={outreachRange.line} />}
        </>
      ) : (
        <div className="flex flex-1 flex-col gap-3 sm:flex-row sm:items-center">
          <Donut parts={ENROLLED_ORDER.map(k => ({ key: k, value: donutSource.byEnrolledBy[k].contacted, color: ENROLLED_COLOR[k] }))}>
            <button
              type="button"
              onClick={open(() => outreachRowsEvidence(summary, soFar
                ? { rowIds: soFar.rowIds, measure: 'contacted', title: 'Outreach this week so far', weeks: [soFar.weekStart], soFar: true }
                : { rowIds: team!.rowIds, measure: 'contacted', title: 'Outreach', weeks }))}
              aria-label={withGoal(`${donutSource.contacted.toLocaleString()}, put into outreach ${soFar ? 'this week so far' : `over ${weeksCaption}`}`, donutGoal !== null ? formatGoal(donutGoal, false) : null)}
              className={`${LINK} mx-0 flex-col justify-center rounded-full px-2`}
            >
              <span className="text-3xl font-semibold leading-none tracking-tight tabular-nums text-foreground">{donutSource.contacted.toLocaleString()}</span>
              {donutGoal !== null && <span className="mt-1 text-xs tabular-nums text-muted-foreground" title={figure('outreach')?.noEvidence} data-no-evidence={figure('outreach')?.noEvidence}>/ {formatGoal(donutGoal, false)}</span>}
            </button>
          </Donut>
          <div className="min-w-0 flex-1">
            <p className="text-xs text-muted-foreground">
              {soFar ? `So far this week${summary.asOf ? `, as of ${asOfLabel(summary.asOf)}` : ''}` : weeksCaption}
            </p>
            {donutSource.contacted === 0 ? (
              // No one put in yet: a share of nobody is not 0%, so there is no split to show.
              <p className="mt-1 text-xs text-muted-foreground">No one put into outreach yet.</p>
            ) : (
            <ul className="mt-1">
              {ENROLLED_ORDER.map(k => {
                const part = donutSource.byEnrolledBy[k];
                const pct = Math.round((part.contacted / donutSource.contacted) * 100);
                return (
                  <li key={k}>
                    <button
                      type="button"
                      onClick={open(() => outreachRowsEvidence(summary, { rowIds: part.rowIds, measure: 'contacted', title: `Outreach · ${OUTREACH_LABELS.enrolledBy[k]}${soFar ? ' this week so far' : ''}`, weeks: donutWeeks, soFar: !!soFar }))}
                      aria-label={`${ENROLLED_SHORT[k]}: ${pct}%, ${part.contacted.toLocaleString()} of ${donutSource.contacted.toLocaleString()} put into outreach${soFar ? ' this week so far' : ''}`}
                      className={`${LINK} mx-0 w-full justify-between gap-2 text-xs`}
                    >
                      <span className="flex min-w-0 items-center gap-1.5 text-foreground">
                        <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: ENROLLED_COLOR[k] }} aria-hidden="true" />
                        <span className="truncate">{ENROLLED_SHORT[k]}</span>
                      </span>
                      <span className="shrink-0 tabular-nums text-foreground">{pct}%</span>
                    </button>
                  </li>
                );
              })}
            </ul>
            )}
            {outreachRange.line && <Line line={outreachRange.line} />}
          </div>
        </div>
      )}
    </Tile>
  );

  // ── Held tiles ───────────────────────────────────────────
  const heldHelp = (m: HeldMeasure) => [
    m === 'screens' ? PRODUCTIVITY_COPY.screensTip : null,
    m === 'full_loops' ? 'Onsites and finals together.' : null,
    // Screens already say the held rule (screensTip); the generic clause would say it twice.
    cadence
      ? `The big number is held this week; upcoming is booked for later this week.${m === 'screens' ? '' : ' Held counts a sitting once it is marked done or a scorecard is filed.'}`
      : m === 'screens' ? null : 'Held counts a sitting once it is marked done or a scorecard is filed.',
    figure(m)?.breakdown ? `Goal: ${figure(m)!.breakdown}` : null,
  ].filter(Boolean).join(' ');

  const heldTile = (m: HeldMeasure) => {
    const label = MEASURE_LABEL[m];
    const lower = label.toLowerCase();
    // Screens the data never recorded: the page notice says so, and a tile that
    // can only show a dash is left out so the row is not padded with an empty cell.
    if (m === 'screens' && !report.recorded.screens) return null;
    if (!report.recorded[m]) {
      // The page's notice already carries this sentence (report.unknownNote
      // lists every unrecorded stage), so the tile says it in two words and
      // keeps the sentence behind its help icon and the dash's hover.
      const why = report.unknownNote ?? `The data records no interviews at this stage, so ${lower} held cannot be counted.`;
      return (
        <Tile key={m} id={m} title={label} help={`${heldHelp(m)} ${why}`}>
          <Hero text={NA} unit="not recorded" ariaLabel={`${label}: ${NA}, not recorded`} noEvidence={why} />
        </Tile>
      );
    }
    const cell = report.team[m];
    const openRange = open(() => cellEvidence(ctx, { measure: m, cell, mode, title: label, subject, spanLabel }));
    const range = rangeGoal(m, valueOf(cell, mode), weighted);

    if (!cadence) {
      return (
        <Tile key={m} id={m} title={label} help={heldHelp(m)} ring={range.target !== null ? <GoalRing value={valueOf(cell, mode)} goal={range.target} /> : undefined}>
          <Hero text={formatCell(cell, mode)} unit="held" goalNote={figure(m)?.noEvidence} goal={goalText(range.target)} ariaLabel={`${formatCell(cell, mode)} held, ${lower}, ${spanShort}`} onClick={openRange} />
          {range.target !== null && <PaceBar done={valueOf(cell, mode)} goal={range.target} />}
          <p className="mt-2 text-xs text-muted-foreground">{spanLabel}</p>
          {range.line && <Line line={range.line} />}
        </Tile>
      );
    }

    const held = cadence.thisWeek.held[m];
    const booked = cadence.thisWeek.bookedAhead[m];
    const next = cadence.nextWeek.booked[m];
    const thisGoal = weekGoal(goals, figure(m), 'thisWeek');
    const nextGoal = weekGoal(goals, figure(m), 'nextWeek');
    return (
      <Tile
        key={m}
        id={m}
        title={label}
        help={heldHelp(m)}
        ring={thisGoal !== null ? <GoalRing value={valueOf(held, mode)} goal={thisGoal} /> : undefined}
        footer={(
          <FooterFigure
            label="Booked next week"
            text={formatCell(next, mode)}
            goal={goalText(nextGoal)}
            goalNote={figure(m)?.noEvidence}
            ariaLabel={`Booked next week: ${formatCell(next, mode)} ${lower}`}
            onClick={open(() => visitsEvidence(ctx, { ids: next.ids, mode, title: `${label} booked next week`, description: `${label} booked for next week.`, actions: calendarAction }))}
          />
        )}
      >
        <Hero
          text={formatCell(held, mode)}
          unit="held"
          goal={goalText(thisGoal)}
          goalNote={figure(m)?.noEvidence}
          ariaLabel={`${formatCell(held, mode)} held, ${lower} this week`}
          onClick={open(() => visitsEvidence(ctx, { ids: held.ids, mode, title: `${label} held this week`, description: `${label} held this week, through today.`, dateHeader: 'Held on' }))}
        />
        {vsLastWeek(m, held, `${lower} held`)}
        <button
          type="button"
          onClick={open(() => visitsEvidence(ctx, { ids: booked.ids, mode, title: `${label} booked this week`, description: `${label} booked for later this week. They count once held.`, actions: calendarAction }))}
          aria-label={`${formatCell(booked, mode)} upcoming, ${lower} booked for later this week`}
          className={`${LINK} self-start text-sm text-foreground underline-offset-2 hover:underline`}
        >
          {formatCell(booked, mode)} upcoming
        </button>
        {thisGoal !== null && (
          <div className="mt-1 mb-1">
            <PaceBar done={valueOf(held, mode)} ahead={valueOf(booked, mode)} goal={thisGoal} />
          </div>
        )}
        {!rangeIsThisWeek && rangeLine({ text: formatCell(cell, mode), what: `${lower} held`, onClick: openRange }, range)}
      </Tile>
    );
  };

  // ── Offers ───────────────────────────────────────────────
  const offers = report.team.offers;
  const offersRange = rangeGoal('offers', valueOf(offers, mode), weighted);
  const offersThisGoal = cadence ? weekGoal(goals, figure('offers'), 'thisWeek') : null;
  const waiting = report.offersNow.waiting;
  const notSent = report.offersNow.notSent;
  const openOffersRange = open(() => cellEvidence(ctx, { measure: 'offers', cell: offers, mode, title: 'Offers', subject, spanLabel }));
  const offersTile = (
    <Tile
      id="offers"
      title="Offers"
      help={[PRODUCTIVITY_COPY.offersTip, figure('offers')?.breakdown ? `Goal: ${figure('offers')!.breakdown}` : null].filter(Boolean).join(' ')}
      ring={cadence
        ? (offersThisGoal !== null ? <GoalRing value={valueOf(cadence.thisWeek.offers, mode)} goal={offersThisGoal} /> : undefined)
        : (offersRange.target !== null ? <GoalRing value={valueOf(offers, mode)} goal={offersRange.target} /> : undefined)}
    >
      <div className="-mx-1 mt-1 flex flex-col">
        {cadence ? (
          <ListRow
            label="Extended this week"
            text={formatCell(cadence.thisWeek.offers, mode)}
            goal={goalText(offersThisGoal)}
            goalNote={figure('offers')?.noEvidence}
            ariaLabel={`Extended this week: ${formatCell(cadence.thisWeek.offers, mode)} offers`}
            onClick={open(() => cellEvidence(ctx, { measure: 'offers', cell: cadence.thisWeek.offers, mode, title: 'Offers this week', subject, spanLabel: 'this week' }))}
          />
        ) : null}
        {cadence && lastWeek ? <div className="px-1 pb-1">{vsLastWeek('offers', cadence.thisWeek.offers, 'offers extended')}</div> : null}
        {cadence ? null : (
          <ListRow
            label={`Extended, ${spanLabel}`}
            text={formatCell(offers, mode)}
            goal={goalText(offersRange.target)}
            goalNote={figure('offers')?.noEvidence}
            ariaLabel={`Extended, ${spanLabel}: ${formatCell(offers, mode)} offers`}
            onClick={openOffersRange}
          />
        )}
        <ListRow
          label="Waiting on candidate"
          // As of today, a count of offers in both modes: the aria-label says so.
          text={waiting.count.toLocaleString()}
          // Weighted mode mixes these raw counts in with weighted ones, so they name their unit.
          unit={weighted ? (waiting.count === 1 ? 'offer' : 'offers') : undefined}
          ariaLabel={`Waiting on candidate: ${waiting.count} offers, as of today`}
          onClick={open(() => itemsEvidence(ctx, { list: 'waiting', ids: waiting.ids, mode, title: 'Offers waiting on the candidate', description: 'Offers extended and not yet accepted or declined, as of today.', dateHeader: 'Extended on' }))}
        />
        <ListRow
          label="Offer stage, nothing sent"
          text={notSent.count.toLocaleString()}
          unit={weighted ? (notSent.count === 1 ? 'person' : 'people') : undefined}
          ariaLabel={`Offer stage, nothing sent: ${notSent.count} candidates, as of today`}
          onClick={open(() => itemsEvidence(ctx, { list: 'notSent', ids: notSent.ids, mode, title: 'In the Offer stage, nothing sent', description: 'Active candidates in the Offer stage with no offer extended or accepted, as of today.', dateHeader: 'Entered on', note: PRODUCTIVITY_COPY.offersTip }))}
        />
      </div>
      {cadence
        ? (!rangeIsThisWeek && rangeLine({ text: formatCell(offers, mode), what: 'offers extended', onClick: openOffersRange }, offersRange))
        : (offersRange.line && !rangeIsThisWeek && <Line line={offersRange.line} className="mt-1" />)}
    </Tile>
  );

  // ── Hires ────────────────────────────────────────────────
  const hires = report.team.hires;
  const hiresRange = rangeGoal('hires', valueOf(hires, mode), weighted);
  const hiresThisGoal = cadence ? weekGoal(goals, figure('hires'), 'thisWeek') : null;
  const openHiresRange = open(() => cellEvidence(ctx, { measure: 'hires', cell: hires, mode, title: 'Hires', subject, spanLabel }));
  const hiresHelp = [
    hiresCaption ? `Hires are ${hiresCaption}.` : 'Hires count on their hire date.',
    cadence ? 'The big number is this week; the line at the foot is the whole range.' : null,
    figure('hires')?.breakdown ? `Goal: ${figure('hires')!.breakdown}` : null,
  ].filter(Boolean).join(' ');
  // With a wide Outreach tile the six tiles are seven cells, and Hires fills
  // out the last row; with a narrow one they are six, one cell each.
  const outreachWide = !!donutSource;
  // Without the Screens tile (screens not recorded) the wide Outreach tile and
  // four more make six cells: one row at the six-column width (data-wide
  // false), and Hires needs no extra span anywhere.
  const screensDropped = !report.recorded.screens;
  // Grid cells the tiles fill (index.css reads it): the wide Outreach tile is
  // two, the Screens tile is absent when screens are not recorded.
  const tileCells = (outreachWide ? 2 : 1) + (screensDropped ? 0 : 1) + 4;
  const hiresSpan = outreachWide && !screensDropped ? 'sm:col-span-2 lg:col-span-3 xl:col-span-2' : undefined;
  const hiresTile = cadence ? (
    <Tile
      id="hires"
      title="Hires"
      help={hiresHelp}
      ring={hiresThisGoal !== null ? <GoalRing value={valueOf(cadence.thisWeek.hires, mode)} goal={hiresThisGoal} /> : undefined}
      className={hiresSpan}
    >
      <Hero
        text={formatCell(cadence.thisWeek.hires, mode)}
        unit="hired"
        goal={goalText(hiresThisGoal)}
        goalNote={figure('hires')?.noEvidence}
        ariaLabel={`${formatCell(cadence.thisWeek.hires, mode)} hired this week`}
        onClick={open(() => cellEvidence(ctx, { measure: 'hires', cell: cadence.thisWeek.hires, mode, title: 'Hires this week', subject, spanLabel: 'this week' }))}
      />
      {vsLastWeek('hires', cadence.thisWeek.hires, 'hires')}
      {/* The big number is this week, as on every tile; how a hire is dated is in the tile's help. */}
      {hiresThisGoal !== null && (
        <div className="mt-1 mb-1">
          <PaceBar done={valueOf(cadence.thisWeek.hires, mode)} goal={hiresThisGoal} />
        </div>
      )}
      {!rangeIsThisWeek && rangeLine({ text: formatCell(hires, mode), what: 'hires', onClick: openHiresRange }, hiresRange)}
    </Tile>
  ) : (
    <Tile
      id="hires"
      title="Hires"
      help={hiresHelp}
      ring={hiresRange.target !== null ? <GoalRing value={valueOf(hires, mode)} goal={hiresRange.target} /> : undefined}
      className={hiresSpan}
    >
      <Hero text={formatCell(hires, mode)} unit="hired" goalNote={figure('hires')?.noEvidence} goal={goalText(hiresRange.target)} ariaLabel={`${formatCell(hires, mode)} hired, ${spanShort}`} onClick={openHiresRange} />
      <p className="mb-2 text-xs text-muted-foreground">{spanLabel}</p>
      {hiresRange.target !== null && <PaceBar done={valueOf(hires, mode)} goal={hiresRange.target} />}
      {hiresRange.line && <Line line={hiresRange.line} className="mt-1" />}
    </Tile>
  );

  // One row as soon as the tiles have the room for it: a container query on
  // the space the page actually gives them (.productivity-tiles in
  // index.css), so a folded sidebar or a wide window both get the row, where
  // a viewport breakpoint waited for 1840px and wrapped a laptop into two.
  return (
    <div className="productivity-tiles-wrap">
    <div
      className={`productivity-tiles grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 ${outreachWide && !screensDropped ? 'xl:grid-cols-4' : ''}`}
      data-wide={outreachWide && !screensDropped ? 'true' : 'false'}
      data-tiles={tileCells}
      data-testid="productivity-tiles"
    >
      {outreachTile}
      {heldTile('screens')}
      {heldTile('hm_screens')}
      {heldTile('full_loops')}
      {offersTile}
      {hiresTile}
    </div>
    </div>
  );
}
