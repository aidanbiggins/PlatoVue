/**
 * Goals arithmetic: pure functions over saved revisions.
 *
 * A revision holds each person's targets for the six measures over whole
 * weeks; the team's targets are the sum of its people's (`sumTargets`, and
 * `scopeRevisions` for a selection of people). A revision spans whole weeks: effective_from (a
 * Monday) through effective_to (a Sunday), or open-ended. The goal in force
 * on a day, for a measure, is the highest revision whose span covers that
 * day. A null target means "No goal set", never 0: a revision with a null
 * target is still in force (that is how "clear from this week" works).
 *
 * Days are calendar days, compared as local `YYYY-MM-DD` keys, so a range in
 * any time zone and across a DST change counts each day once. Outreach weeks
 * are the UTC Monday keys the Juicebox ledger uses, compared the same way.
 */

import { GOAL_MEASURES } from '../types/teamGoalTypes';
import type { GoalMeasure, PersonGoalTargetRow, TeamGoalRevisionRow } from '../types/teamGoalTypes';
import { calendarDays } from '../../shared/calendarDays';

export type GoalBasis = 'raw' | 'weighted';

export interface GoalTargets { raw: number | null; weighted: number | null }

/** One saved revision: all six measures, one span, one label. */
export interface TeamGoalRevision {
  revision: number;
  /** YYYY-MM-DD, a Monday. */
  effectiveFrom: string;
  /** YYYY-MM-DD, a Sunday; null = open-ended. */
  effectiveTo: string | null;
  label: string | null;
  updatedBy: string;
  updatedAt: string;
  /** The sum of the people's targets (everyone's, or a selection's after `scopeRevisions`); null where no one has one. */
  targets: Record<GoalMeasure, GoalTargets>;
  /** Each person's targets under this revision; a person not here has no goal. */
  people: Map<string, Record<GoalMeasure, GoalTargets>>;
  /** How many people the targets sum. */
  peopleCounted: number;
}

export interface GoalInForce { target: number | null; revision: number }

export interface GoalForSpan {
  /** Σ weekly target ÷ 7 over the covered days; null when no goal covers any day. */
  target: number | null;
  /** First and last covered day (the hull; gaps inside it are in `spans`). */
  coveredFrom: Date | null;
  coveredTo: Date | null;
  /** The covered runs of days, oldest first: a day with no goal ends a run. */
  spans: Array<{ from: Date; to: Date }>;
  /** Goals cover only part of the span. */
  partial: boolean;
  /** "2 weeks × 80 + 2 weeks × 90 = 340"; null when no goal covers any day. */
  breakdown: string | null;
  /** The revisions that contributed, highest first. */
  revisions: number[];
}

export interface GoalForOutreachWeeks {
  /** Σ weekly target over the counted weeks a goal covers; null when none. */
  target: number | null;
  /** How many counted weeks a goal covers. */
  weeks: number;
  /** The covered week keys (UTC Mondays). */
  coveredWeeks: string[];
  /** Runs of consecutive counted weeks a goal covers, Monday to Sunday: a counted week with no goal ends a run. */
  spans: Array<{ from: Date; to: Date }>;
  partial: boolean;
  breakdown: string | null;
  revisions: number[];
}

export interface GoalPeriod {
  /** "Q4 2026", "H1 2027". */
  label: string;
  /** YYYY-MM-DD Monday. */
  from: string;
  /** YYYY-MM-DD Sunday. */
  to: string;
  weeks: number;
}

export interface GoalPeriodPresets {
  thisQuarter: GoalPeriod;
  nextQuarter: GoalPeriod;
  thisHalf: GoalPeriod;
  nextHalf: GoalPeriod;
}

/** Most a weekly target may be (the migration's CHECK). */
export const GOAL_TARGET_MAX = 100000;
/** Longest label (the migration's CHECK). */
export const GOAL_LABEL_MAX = 40;

const DAY_KEY = /^(\d{4})-(\d{2})-(\d{2})$/;

// ---- Calendar days ---------------------------------------------------------

/** The local calendar day of a date, as YYYY-MM-DD. */
export function dayKey(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

/** A YYYY-MM-DD key as local midnight; null when it is not a real calendar day. */
export function parseDayKey(key: string): Date | null {
  const match = DAY_KEY.exec(key);
  if (!match) return null;
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return dayKey(date) === key ? date : null;
}

function addDays(date: Date, days: number): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days);
}

const startOfDay = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate());

/** ISO weekday, Monday = 1 … Sunday = 7. */
const isoWeekday = (date: Date) => ((date.getDay() + 6) % 7) + 1;

/** The Monday on or before the day (local). */
export function snapToMonday(date: Date): Date {
  return addDays(startOfDay(date), 1 - isoWeekday(date));
}

/** The Sunday on or after the day (local). */
export function snapToSunday(date: Date): Date {
  return addDays(startOfDay(date), 7 - isoWeekday(date));
}

export const isMondayKey = (key: string) => { const d = parseDayKey(key); return !!d && isoWeekday(d) === 1; };
export const isSundayKey = (key: string) => { const d = parseDayKey(key); return !!d && isoWeekday(d) === 7; };

// ---- Revisions -------------------------------------------------------------

const emptyTargets = (): Record<GoalMeasure, GoalTargets> =>
  Object.fromEntries(GOAL_MEASURES.map(measure => [measure, { raw: null, weighted: null }])) as Record<GoalMeasure, GoalTargets>;

/** Σ of the given people's targets per measure; null where none of them has one. */
export function sumTargets(people: Iterable<Record<GoalMeasure, GoalTargets>>): Record<GoalMeasure, GoalTargets> {
  const out = emptyTargets();
  for (const targets of people) {
    for (const measure of GOAL_MEASURES) {
      const { raw, weighted } = targets[measure];
      if (raw !== null) out[measure].raw = (out[measure].raw ?? 0) + raw;
      if (weighted !== null && measure !== 'outreach') out[measure].weighted = (out[measure].weighted ?? 0) + weighted;
    }
  }
  return out;
}

/**
 * Group the stored rows into revisions, highest first: the header rows (one
 * per measure; their team targets are not read, the people's sum is) and
 * each person's targets under them.
 */
export function groupRevisions(rows: TeamGoalRevisionRow[], personRows: PersonGoalTargetRow[] = []): TeamGoalRevision[] {
  const byRevision = new Map<number, TeamGoalRevision>();
  for (const row of rows) {
    if (byRevision.has(row.revision)) continue;
    byRevision.set(row.revision, {
      revision: row.revision,
      effectiveFrom: row.effective_from,
      effectiveTo: row.effective_to,
      label: row.label,
      updatedBy: row.updated_by,
      updatedAt: row.updated_at,
      targets: emptyTargets(),
      people: new Map(),
      peopleCounted: 0,
    });
  }
  for (const row of personRows) {
    const revision = byRevision.get(row.revision);
    if (!revision) continue;
    let targets = revision.people.get(row.user_id);
    if (!targets) {
      targets = emptyTargets();
      revision.people.set(row.user_id, targets);
    }
    targets[row.measure] = {
      raw: row.weekly_target,
      weighted: row.measure === 'outreach' ? null : row.weekly_weighted_target,
    };
  }
  for (const revision of byRevision.values()) {
    revision.targets = sumTargets(revision.people.values());
    revision.peopleCounted = revision.people.size;
  }
  return [...byRevision.values()].sort((a, b) => b.revision - a.revision);
}

/**
 * The revisions with their targets summed over the given people only (the
 * Recruiters filter, or one person's row); null = everyone, unchanged. Spans
 * and revision numbers are kept, so a selection's goal is in force on the
 * same days as the team's.
 */
export function scopeRevisions(revisions: TeamGoalRevision[], people: readonly string[] | null | undefined): TeamGoalRevision[] {
  if (people == null) return revisions;
  const wanted = new Set(people);
  return revisions.map(revision => {
    const picked = [...revision.people].filter(([id]) => wanted.has(id));
    return { ...revision, targets: sumTargets(picked.map(([, t]) => t)), people: new Map(picked), peopleCounted: picked.length };
  });
}

const covers = (revision: TeamGoalRevision, key: string) =>
  revision.effectiveFrom <= key && (revision.effectiveTo === null || key <= revision.effectiveTo);

/** The highest revision whose span covers the day (a YYYY-MM-DD key), whatever its targets. */
export function revisionInForce(revisions: TeamGoalRevision[], key: string): TeamGoalRevision | null {
  let best: TeamGoalRevision | null = null;
  for (const revision of revisions) {
    if (covers(revision, key) && (!best || revision.revision > best.revision)) best = revision;
  }
  return best;
}

const targetOf = (revision: TeamGoalRevision, measure: GoalMeasure, basis: GoalBasis): number | null => {
  const targets = revision.targets[measure];
  if (!targets) return null;
  // Outreach has no role, so no weight: its goal is raw in both modes.
  return basis === 'weighted' && measure !== 'outreach' ? targets.weighted : targets.raw;
};

/**
 * The weekly goal in force for a measure on a day: the highest revision whose
 * span covers it. `target` is null when that revision sets none (cleared, or
 * no weighted goal); the whole answer is null when no revision covers the day.
 */
export function goalInForce(
  revisions: TeamGoalRevision[], measure: GoalMeasure, day: Date | string, basis: GoalBasis,
): GoalInForce | null {
  const revision = revisionInForce(revisions, typeof day === 'string' ? day : dayKey(day));
  return revision ? { target: targetOf(revision, measure, basis), revision: revision.revision } : null;
}

// ---- Formatting -------------------------------------------------------------

/** 340, 1,144, 88.6: whole numbers plain, others to one decimal. */
export function formatGoalNumber(value: number): string {
  const rounded = Math.round(value * 10) / 10;
  return rounded.toLocaleString('en-US', { maximumFractionDigits: 1 });
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

interface Segment { days: number; target: number }

function describeSegments(segments: Segment[], total: number): string {
  const parts = segments.map(({ days, target }) => {
    const weeks = Math.floor(days / 7);
    const rest = days % 7;
    const pieces: string[] = [];
    if (weeks > 0) pieces.push(`${plural(weeks, 'week')} × ${formatGoalNumber(target)}`);
    if (rest > 0) pieces.push(`${plural(rest, 'day')} × ${formatGoalNumber(target)}/7`);
    return pieces.join(' + ');
  });
  return `${parts.join(' + ')} = ${formatGoalNumber(total)}`;
}

// ---- Spans ------------------------------------------------------------------

/**
 * The goal for a span of days (inclusive, local calendar days), prorated by
 * day: Σ (weekly target in force ÷ 7) over the days a goal covers. Days no
 * goal covers are left out and make the span partial; they end a covered run
 * and a breakdown segment, so a gap shows ("4 weeks × 70 + 4 weeks × 70").
 */
export function goalForSpan(
  revisions: TeamGoalRevision[], measure: GoalMeasure, basis: GoalBasis, from: Date, to: Date,
): GoalForSpan {
  const none: GoalForSpan = { target: null, coveredFrom: null, coveredTo: null, spans: [], partial: false, breakdown: null, revisions: [] };
  const first = startOfDay(from);
  const last = startOfDay(to);
  if (last < first) return none;

  let total = 0;
  let coveredDays = 0;
  let allDays = 0;
  let coveredFrom: Date | null = null;
  let coveredTo: Date | null = null;
  const used = new Set<number>();
  const segments: Segment[] = [];
  const spans: Array<{ from: Date; to: Date }> = [];
  // The day before was covered: the current run and segment continue.
  let inRun = false;
  for (let day = first; day <= last; day = addDays(day, 1)) {
    allDays++;
    const inForce = goalInForce(revisions, measure, day, basis);
    if (!inForce || inForce.target === null) { inRun = false; continue; }
    coveredDays++;
    total += inForce.target / 7;
    if (!coveredFrom) coveredFrom = day;
    coveredTo = day;
    used.add(inForce.revision);
    if (inRun) spans[spans.length - 1].to = day;
    else spans.push({ from: day, to: day });
    const previous = segments[segments.length - 1];
    if (inRun && previous && previous.target === inForce.target) previous.days++;
    else segments.push({ days: 1, target: inForce.target });
    inRun = true;
  }
  if (coveredDays === 0) return { ...none, partial: allDays > 0 };
  return {
    target: total,
    coveredFrom,
    coveredTo,
    spans,
    partial: coveredDays < allDays,
    breakdown: describeSegments(segments, total),
    revisions: [...used].sort((a, b) => b - a),
  };
}

/**
 * The outreach goal over the counted weeks (UTC Monday keys of the complete,
 * synced weeks): the weekly target in force on each week's Monday, summed.
 * Weeks not synced are not passed in, so they carry no goal either. A counted
 * week with no goal ends a covered run and a breakdown segment.
 */
export function goalForOutreachWeeks(revisions: TeamGoalRevision[], weekStarts: string[]): GoalForOutreachWeeks {
  const weeks = [...new Set(weekStarts)].sort();
  let total = 0;
  const coveredWeeks: string[] = [];
  const used = new Set<number>();
  const segments: Array<{ weeks: number; target: number }> = [];
  const spans: Array<{ from: Date; to: Date }> = [];
  let inRun = false;
  for (const week of weeks) {
    const inForce = goalInForce(revisions, 'outreach', week, 'raw');
    const monday = parseDayKey(week);
    if (!inForce || inForce.target === null || !monday) { inRun = false; continue; }
    total += inForce.target;
    coveredWeeks.push(week);
    used.add(inForce.revision);
    if (inRun) spans[spans.length - 1].to = addDays(monday, 6);
    else spans.push({ from: monday, to: addDays(monday, 6) });
    const previous = segments[segments.length - 1];
    if (inRun && previous && previous.target === inForce.target) previous.weeks++;
    else segments.push({ weeks: 1, target: inForce.target });
    inRun = true;
  }
  if (coveredWeeks.length === 0) {
    return { target: null, weeks: 0, coveredWeeks, spans, partial: weeks.length > 0, breakdown: null, revisions: [] };
  }
  const breakdown = `${segments.map(s => `${plural(s.weeks, 'week')} × ${formatGoalNumber(s.target)}`).join(' + ')} = ${formatGoalNumber(total)}`;
  return {
    target: total,
    weeks: coveredWeeks.length,
    coveredWeeks,
    spans,
    partial: coveredWeeks.length < weeks.length,
    breakdown,
    revisions: [...used].sort((a, b) => b - a),
  };
}

// ---- Period presets ---------------------------------------------------------

/** The weeks whose Monday falls between two calendar days (inclusive). */
function weeksWithMondayIn(start: Date, end: Date, label: string): GoalPeriod {
  const firstMonday = isoWeekday(start) === 1 ? startOfDay(start) : addDays(snapToMonday(start), 7);
  const lastMonday = snapToMonday(end);
  const weeks = Math.round(calendarDays(lastMonday, firstMonday) / 7) + 1;
  return { label, from: dayKey(firstMonday), to: dayKey(addDays(lastMonday, 6)), weeks };
}

function quarter(year: number, index: number): GoalPeriod {
  const y = year + Math.floor(index / 4);
  const q = ((index % 4) + 4) % 4;
  return weeksWithMondayIn(new Date(y, q * 3, 1), new Date(y, q * 3 + 3, 0), `Q${q + 1} ${y}`);
}

function half(year: number, index: number): GoalPeriod {
  const y = year + Math.floor(index / 2);
  const h = ((index % 2) + 2) % 2;
  return weeksWithMondayIn(new Date(y, h * 6, 1), new Date(y, h * 6 + 6, 0), `H${h + 1} ${y}`);
}

/**
 * This and next calendar quarter and half, as the weeks whose Monday falls in
 * them (no fiscal year in v1; use Custom). A quarter's first days before its
 * first Monday belong to the previous quarter's last week.
 */
export function periodPresets(today: Date): GoalPeriodPresets {
  const year = today.getFullYear();
  const q = Math.floor(today.getMonth() / 3);
  const h = Math.floor(today.getMonth() / 6);
  return {
    thisQuarter: quarter(year, q),
    nextQuarter: quarter(year, q + 1),
    thisHalf: half(year, h),
    nextHalf: half(year, h + 1),
  };
}

/** The Mondays from one Monday key through a Sunday key (inclusive). */
export function mondaysBetween(from: string, to: string): string[] {
  const start = parseDayKey(from);
  const end = parseDayKey(to);
  if (!start || !end) return [];
  const out: string[] = [];
  for (let day = snapToMonday(start); day <= end && out.length < 600; day = addDays(day, 7)) {
    if (day >= start) out.push(dayKey(day));
  }
  return out;
}

/** Whole weeks in a Monday–Sunday span; null when open-ended or invalid. */
export function weeksInSpan(from: string, to: string | null): number | null {
  if (to === null) return null;
  const start = parseDayKey(from);
  const end = parseDayKey(to);
  if (!start || !end || end < start) return null;
  return (calendarDays(end, start) + 1) / 7;
}
