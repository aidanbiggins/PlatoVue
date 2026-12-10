/**
 * The goal figures the Productivity page shows: the only goals API the page
 * calls.
 *
 * ATS measures compare over the master range capped at the clock, prorated by
 * day (Σ weekly target ÷ 7 over the days a goal covers). Outreach compares
 * over the complete, synced Juicebox weeks the page counted (weekly target ×
 * those weeks). "This week" and "next week" carry the weekly goal in force
 * for that week, not prorated.
 *
 * Goals are set per person; the team's goal is the sum of the people in
 * view: everyone's, or the Recruiters filter's selection. A filter that
 * narrows the ATS counts some other way (function, level…) hides the ATS
 * goal lines, naming it, and leaves outreach's: a person's goal is not split
 * by role.
 *
 * In Weighted mode the ATS figures use the weekly weighted target; outreach
 * has no role, so it stays raw.
 *
 * A figure says why it has a target or not (`state`): only 'no_goal' reads
 * "No goal set". While the counts are not in (the report, Juicebox outreach)
 * it is 'waiting'; when a goal is set but nothing is counted to put it
 * against, 'nothing_to_compare', with the reason.
 *
 * A partial span is named here ("Since Aug 4", "Through Sep 6", or the
 * covered dates and the gap with no goal; both ends when the count runs past
 * the clock, as offers and hires do), and every figure carries the goal
 * per local Monday week of the range, prorated by day on partial weeks, for
 * the By-week view.
 */
import { useMemo } from 'react';
import { GOAL_MEASURES } from '../types/teamGoalTypes';
import type {
  GoalFigure, GoalFigureState, GoalLookup, GoalMeasure, GoalSpan, GoalWeek, TeamGoalFigures, TeamGoalsStatus, UseTeamGoalFiguresInput,
} from '../types/teamGoalTypes';
import { dayKey, goalForOutreachWeeks, goalForSpan, goalInForce, parseDayKey, revisionInForce, scopeRevisions, snapToMonday } from '../services/teamGoals';
import type { GoalBasis, TeamGoalRevision } from '../services/teamGoals';
import { useTeamGoals } from './useTeamGoals';
import { calendarDays } from '../../shared/calendarDays';

/** "Goals are set per person, not per function; the Function filter narrows this count. Clear it to compare with the goal." */
export function narrowedGoalReason(filters: string[]): string {
  const names = filters.length <= 1
    ? filters.join('')
    : `${filters.slice(0, -1).join(', ')} and ${filters[filters.length - 1]}`;
  const many = filters.length > 1;
  return `Goals are set per person, not split by role; the ${names} ${many ? 'filters narrow' : 'filter narrows'} this count. Clear ${many ? 'them' : 'it'} to compare with the goal.`;
}

const shortDate = (iso: string) => new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
const shortDay = (date: Date) => date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });

export const GOAL_WAITING_REASON = 'The counts are not in yet; the goal shows once they are.';
export const GOAL_OUTREACH_LOADING_REASON = 'Reading Juicebox outreach; the goal shows once its weeks are in.';
export const GOAL_RANGE_NOT_STARTED_REASON = 'The range has not started, so nothing is counted to compare with the goal.';
/** A goal set later in the range than anything counted so far: "Goals start Oct 5; nothing counted under them yet". */
export const goalsStartLaterReason = (from: Date) => `Goals start ${shortDay(from)}; nothing counted under them yet`;
/** An outreach goal in the range that covers none of the counted Juicebox weeks (it ended before them, or covers only weeks left out). */
export const goalCoversNoCountedWeekReason = (from: Date, to: Date) =>
  `The goal covers ${shortDay(from)} – ${shortDay(to)}; none of those weeks is counted from Juicebox`;
/** Goals in the range in more than one run (a gap between them), none over a counted Juicebox week. */
export const goalRunsCoverNoCountedWeekReason = (runs: GoalSpan[]) =>
  `The goals cover ${runs.map(run => `${shortDay(run.from)} – ${shortDay(run.to)}`).join(' and ')}; none of the counted Juicebox weeks falls under them`;

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
/** Calendar days from one local midnight to another, inclusive (a DST day is still one day). */
const daysBetween = (from: Date, to: Date) => calendarDays(to, from) + 1;
const addDays = (date: Date, days: number) => new Date(date.getFullYear(), date.getMonth(), date.getDate() + days);
const startOfDay = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate());

/**
 * The partial span, named: "Since Aug 4" when only the start has no goal,
 * "Through Sep 6" when only the end has none, "Aug 4 – Sep 6" for one run
 * inside, and "Jul 6 – Sep 27, 4 weeks without a goal" when a gap splits it.
 * `endCovered` means the goal reaches the end of what the count holds: a
 * count that runs past the compared span (offers and hires dated after the
 * clock) is not covered there, so its run reads "Sep 14 – Sep 30", never
 * "Since Sep 14", which would claim the October offers too.
 */
export function partialGoalLabel(spans: GoalSpan[], startCovered: boolean, endCovered: boolean, gap: string): string | null {
  if (spans.length === 0) return null;
  const from = shortDay(spans[0].from);
  const to = shortDay(spans[spans.length - 1].to);
  if (spans.length > 1) return `${from} – ${to}, ${gap} without a goal`;
  if (startCovered && endCovered) return null;
  if (endCovered) return `Since ${from}`;
  if (startCovered) return `Through ${to}`;
  return `${from} – ${to}`;
}

/**
 * Offers and hires count every date inside the range, after the clock too
 * (recruiterProductivityService, notes.afterCountedThrough), while the goal is
 * compared only through the clock. Every other measure counts nothing after it.
 */
const COUNTED_PAST_CLOCK: readonly GoalMeasure[] = ['offers', 'hires'];

/** "4 weeks" when the days make whole weeks, else "10 days". */
const daysText = (days: number) => (days % 7 === 0 ? plural(days / 7, 'week') : plural(days, 'day'));

/** The goal per local Monday week from the range start through the clock, prorated by day on partial weeks. */
function atsGoalWeeks(revisions: TeamGoalRevision[], measure: GoalMeasure, basis: GoalBasis, start: Date, end: Date): GoalWeek[] {
  const first = startOfDay(start);
  const last = startOfDay(end);
  const out: GoalWeek[] = [];
  for (let monday = snapToMonday(first); monday <= last && out.length < 600; monday = addDays(monday, 7)) {
    const from = monday < first ? first : monday;
    const sunday = addDays(monday, 6);
    const to = sunday > last ? last : sunday;
    const days = daysBetween(from, to);
    const goal = goalForSpan(revisions, measure, basis, from, to);
    out.push({
      weekStart: dayKey(monday),
      target: goal.target,
      weekly: goalInForce(revisions, measure, from, basis)?.target ?? null,
      days,
      breakdown: days < 7 && goal.target !== null ? goal.breakdown : null,
    });
  }
  return out;
}

/** Outreach per local Monday week: Juicebox weeks are whole, so the weekly goal in force on the Monday, not prorated. */
function outreachGoalWeeks(revisions: TeamGoalRevision[], start: Date, end: Date): GoalWeek[] {
  const last = startOfDay(end);
  const out: GoalWeek[] = [];
  for (let monday = snapToMonday(start); monday <= last && out.length < 600; monday = addDays(monday, 7)) {
    const weekly = goalInForce(revisions, 'outreach', monday, 'raw')?.target ?? null;
    out.push({ weekStart: dayKey(monday), target: weekly, weekly, days: 7, breakdown: null });
  }
  return out;
}

const revisionTag = (revision: TeamGoalRevision) => `revision ${revision.revision}, ${shortDate(revision.updatedAt)}`;

function noEvidenceText(revision: TeamGoalRevision | null, local: boolean): string {
  const who = local ? 'Entered in this browser' : 'Entered by an admin';
  return revision ? `${who} (${revisionTag(revision)}), not counted from records` : `${who}, not counted from records`;
}

const allTargetsNull = (revision: TeamGoalRevision) =>
  GOAL_MEASURES.every(measure => revision.targets[measure].raw === null && revision.targets[measure].weighted === null);

export interface TeamGoalsForFigures {
  status: TeamGoalsStatus;
  message: string | null;
  revisions: TeamGoalRevision[];
  local: boolean;
}

/** The figures, as a pure function of the goals, the page's input and today. */
export function buildTeamGoalFigures(goals: TeamGoalsForFigures, input: UseTeamGoalFiguresInput, today: Date): TeamGoalFigures {
  const base: TeamGoalFigures = {
    status: goals.status,
    message: goals.status === 'ready' ? null : goals.message,
    periodLabel: null,
    revisionLine: null,
    hiddenAll: null,
    figures: {},
    local: goals.local,
  };
  // Loading shows "–"; an error or no workspace shows a Notice and no goal lines.
  if (goals.status !== 'ready') return base;

  // The team's goal is the sum of the people in view.
  const revisions = scopeRevisions(goals.revisions, input.selectedPeople);
  const byNumber = new Map(revisions.map(revision => [revision.revision, revision]));
  const reference = input.countedThrough ?? today;
  const spanStart = input.range?.start ?? null;
  const spanEnd = input.countedThrough;

  // The revision the header names: the one in force at the end of the compared span,
  // else the highest one in force on any day of it, else of the range (a goal
  // that starts later in the range, or a range not started yet).
  const highestCovering = (from: Date, to: Date) => {
    const fromKey = dayKey(from);
    const toKey = dayKey(to);
    return revisions.find(revision => revision.effectiveFrom <= toKey && (revision.effectiveTo === null || revision.effectiveTo >= fromKey)) ?? null;
  };
  let named = revisionInForce(revisions, dayKey(reference));
  if (!named && spanStart && spanEnd && spanEnd >= spanStart) named = highestCovering(spanStart, spanEnd);
  if (!named && input.range && input.range.end >= input.range.start) named = highestCovering(input.range.start, input.range.end);

  let revisionLine: string;
  const whose = input.selectedPeople ? ' for the selected people' : '';
  if (revisions.length === 0) revisionLine = 'No goals set';
  else if (!named) revisionLine = 'No goals cover this period';
  // A revision with no goal for anyone is a clear: say when, not "no goals in force".
  // For the selected people an empty slice of it may be someone else's goals, so it keeps the general line.
  else if (allTargetsNull(named)) revisionLine = whose ? `No goals in force${whose} (${revisionTag(named)})` : `Goals cleared ${shortDate(named.updatedAt)} (revision ${named.revision})`;
  else revisionLine = named.label ? `Goals: ${named.label} (${revisionTag(named)})` : `Goals: ${revisionTag(named)}`;
  // Goals saved to start after the shown range and still ahead (a Friday save for next week) are named, with their first day.
  const latest = revisions.reduce<TeamGoalRevision | null>((best, revision) => (!best || revision.revision > best.revision ? revision : best), null);
  if (latest && latest !== named && input.range && latest.effectiveFrom > dayKey(input.range.end) && latest.effectiveFrom > dayKey(today) && !allTargetsNull(latest)) {
    const starts = parseDayKey(latest.effectiveFrom);
    if (starts) revisionLine += ` · ${latest.label ?? 'New'} goals start ${shortDay(starts)}`;
  }

  const hiddenAll = null;
  const atsHidden = input.atsNarrowedBy.length > 0 ? narrowedGoalReason(input.atsNarrowedBy) : null;

  // A goal set on any day of the range, for telling "nothing to compare" from "no goal set".
  const goalInRange = (measure: GoalMeasure, basis: GoalBasis) =>
    (input.range ? goalForSpan(revisions, measure, basis, input.range.start, input.range.end) : null);
  const anyGoalInRange = (measure: GoalMeasure, basis: GoalBasis) => (goalInRange(measure, basis)?.target ?? null) !== null;
  /** A goal covers a later part of the range than was compared: when it starts, else null. */
  const laterGoalStart = (measure: GoalMeasure, basis: GoalBasis): Date | null => {
    const later = goalInRange(measure, basis);
    return later && later.target !== null ? later.coveredFrom : null;
  };
  /** The days an outreach goal covers in the range, when it covers any. */
  /** The runs an outreach goal covers in the range: its spans, never their hull (a gap between runs is no goal). */
  const outreachGoalRuns = (): GoalSpan[] => {
    const goal = goalInRange('outreach', 'raw');
    return goal && goal.target !== null ? goal.spans : [];
  };
  const rangeStarted = !!spanStart && !!spanEnd && dayKey(spanEnd) >= dayKey(spanStart);
  /** The clock ends the compared span before the range ends, and this measure's count runs on past it. */
  const countRunsPastSpan = (measure: GoalMeasure) =>
    COUNTED_PAST_CLOCK.includes(measure) && !!spanEnd && !!input.range && dayKey(spanEnd) < dayKey(input.range.end);

  const figures: Partial<Record<GoalMeasure, GoalFigure>> = {};
  for (const measure of GOAL_MEASURES) {
    const basis: GoalBasis = input.mode === 'weighted' && measure !== 'outreach' ? 'weighted' : 'raw';
    let target: number | null = null;
    let state: GoalFigureState = 'no_goal';
    let stateReason: string | null = null;
    let span: GoalSpan | null = null;
    let spans: GoalSpan[] = [];
    let partial = false;
    let partialLabel: string | null = null;
    let breakdown: string | null = null;
    let used: number[] = [];
    let weeks: GoalWeek[] = [];
    if (measure === 'outreach') {
      if (!input.range) {
        state = 'waiting';
        stateReason = GOAL_WAITING_REASON;
      } else if (input.outreachLoading) {
        state = 'waiting';
        stateReason = GOAL_OUTREACH_LOADING_REASON;
      } else {
        const goal = goalForOutreachWeeks(revisions, input.outreachWeeks);
        target = goal.target;
        partial = goal.partial;
        breakdown = goal.breakdown;
        used = goal.revisions;
        spans = goal.spans;
        if (goal.target !== null) {
          state = 'set';
          const counted = [...new Set(input.outreachWeeks)].sort();
          const firstCovered = goal.coveredWeeks[0];
          const lastCovered = goal.coveredWeeks[goal.coveredWeeks.length - 1];
          const gapWeeks = counted.filter(week => week > firstCovered && week < lastCovered && !goal.coveredWeeks.includes(week)).length;
          if (goal.partial) partialLabel = partialGoalLabel(spans, counted[0] === firstCovered, counted[counted.length - 1] === lastCovered, plural(gapWeeks, 'week'));
        } else if (input.outreachWeeks.length === 0 && anyGoalInRange('outreach', 'raw')) {
          state = 'nothing_to_compare';
          stateReason = `${input.outreachUnknownReason || 'No complete, synced Juicebox week in this range'}, so there is nothing to compare with the goal.`;
        } else {
          // Counted weeks, none under a goal, and a goal elsewhere in the range:
          // it starts after the last counted week (weekly goals attach by the
          // goal in force on a week's Monday), or covers only weeks not counted.
          const runs = outreachGoalRuns();
          if (runs.length === 1) {
            const [run] = runs;
            const lastCounted = [...input.outreachWeeks].sort()[input.outreachWeeks.length - 1];
            state = 'nothing_to_compare';
            stateReason = dayKey(run.from) > lastCounted ? goalsStartLaterReason(run.from) : goalCoversNoCountedWeekReason(run.from, run.to);
          } else if (runs.length > 1) {
            state = 'nothing_to_compare';
            stateReason = goalRunsCoverNoCountedWeekReason(runs);
          }
        }
        weeks = outreachGoalWeeks(revisions, input.range.start, spanEnd ?? input.range.end);
      }
    } else if (!spanStart || !spanEnd) {
      state = 'waiting';
      stateReason = GOAL_WAITING_REASON;
    } else if (!rangeStarted) {
      if (anyGoalInRange(measure, basis)) {
        state = 'nothing_to_compare';
        stateReason = GOAL_RANGE_NOT_STARTED_REASON;
      }
    } else {
      const goal = goalForSpan(revisions, measure, basis, spanStart, spanEnd);
      target = goal.target;
      partial = goal.partial;
      breakdown = goal.breakdown;
      used = goal.revisions;
      spans = goal.spans;
      if (goal.target === null) {
        // Nothing compared is under a goal, but one starts later in the range.
        const from = laterGoalStart(measure, basis);
        if (from) {
          state = 'nothing_to_compare';
          stateReason = goalsStartLaterReason(from);
        }
      } else {
        state = 'set';
        const covered = spans.reduce((n, run) => n + daysBetween(run.from, run.to), 0);
        const hull = daysBetween(spans[0].from, spans[spans.length - 1].to);
        if (goal.partial) {
          partialLabel = partialGoalLabel(
            spans,
            dayKey(spans[0].from) === dayKey(spanStart),
            dayKey(spans[spans.length - 1].to) === dayKey(spanEnd) && !countRunsPastSpan(measure),
            daysText(hull - covered),
          );
        }
      }
      weeks = atsGoalWeeks(revisions, measure, basis, spanStart, spanEnd);
    }
    if (spans.length) span = { from: spans[0].from, to: spans[spans.length - 1].to };
    const weekly = (start: Date | null) => (start ? goalInForce(revisions, measure, start, basis)?.target ?? null : null);
    // Whose goals the team's sums, under the revision in force at the end of the span.
    const endRevision = revisionInForce(revisions, dayKey(reference));
    const withGoal = endRevision
      ? [...endRevision.people.values()].filter(t => (basis === 'weighted' ? t[measure].weighted : t[measure].raw) !== null).length
      : 0;
    figures[measure] = {
      target,
      state,
      stateReason,
      span,
      spans,
      partial,
      partialLabel,
      breakdown,
      people: withGoal > 0 ? `Sum of ${withGoal} ${withGoal === 1 ? 'person’s goal' : 'people’s goals'}` : null,
      weeks,
      hiddenReason: hiddenAll ?? (measure !== 'outreach' ? atsHidden : null),
      thisWeek: weekly(input.thisWeekStart),
      nextWeek: weekly(input.nextWeekStart),
      noEvidence: [
        withGoal > 0 ? `Sum of ${withGoal} ${withGoal === 1 ? 'person’s goal' : 'people’s goals'}` : null,
        noEvidenceText((used.length ? byNumber.get(used[0]) : null) ?? named, goals.local),
      ].filter(Boolean).join('. '),
    };
  }

  // One person's goals (or the view's, with null), for the table cells. A
  // person with several records (one email) is the sum of every record's
  // goal, as the Team goal sums them under a selection of that person.
  const perPerson = new Map<string, TeamGoalRevision[]>();
  const scopedTo = (who: string | readonly string[] | null) => {
    if (who === null) return revisions;
    const ids = typeof who === 'string' ? [who] : [...who].sort();
    const key = ids.join('\u0000');
    let found = perPerson.get(key);
    if (!found) { found = scopeRevisions(goals.revisions, ids); perPerson.set(key, found); }
    return found;
  };
  const basisFor = (measure: GoalMeasure): GoalBasis => (input.mode === 'weighted' && measure !== 'outreach' ? 'weighted' : 'raw');
  const shown = (measure: GoalMeasure) => !figures[measure]?.hiddenReason;
  const goalFor: GoalLookup = {
    range: (userId, measure) => {
      if (!shown(measure)) return null;
      if (measure === 'outreach') {
        if (!input.range) return null;
        const goal = goalForOutreachWeeks(scopedTo(userId), input.outreachWeeks);
        if (goal.target === null) return null;
        const counted = [...new Set(input.outreachWeeks)].sort();
        const first = goal.coveredWeeks[0];
        const last = goal.coveredWeeks[goal.coveredWeeks.length - 1];
        const gap = counted.filter(week => week > first && week < last && !goal.coveredWeeks.includes(week)).length;
        return {
          target: goal.target,
          spans: goal.spans,
          partial: goal.partial,
          partialLabel: goal.partial ? partialGoalLabel(goal.spans, counted[0] === first, counted[counted.length - 1] === last, plural(gap, 'week')) : null,
        };
      }
      if (!spanStart || !spanEnd || !rangeStarted) return null;
      const goal = goalForSpan(scopedTo(userId), measure, basisFor(measure), spanStart, spanEnd);
      if (goal.target === null) return null;
      const covered = goal.spans.reduce((n, run) => n + daysBetween(run.from, run.to), 0);
      const hull = goal.spans.length ? daysBetween(goal.spans[0].from, goal.spans[goal.spans.length - 1].to) : 0;
      return {
        target: goal.target,
        spans: goal.spans,
        partial: goal.partial,
        partialLabel: goal.partial
          ? partialGoalLabel(
            goal.spans,
            dayKey(goal.spans[0].from) === dayKey(spanStart),
            dayKey(goal.spans[goal.spans.length - 1].to) === dayKey(spanEnd) && !countRunsPastSpan(measure),
            daysText(hull - covered),
          )
          : null,
      };
    },
    week: (userId, measure, from, to, whole) => {
      if (!shown(measure)) return null;
      const scoped = scopedTo(userId);
      return whole
        ? goalInForce(scoped, measure, from, basisFor(measure))?.target ?? null
        : goalForSpan(scoped, measure, basisFor(measure), from, to).target;
    },
  };

  return {
    ...base,
    goalFor,
    periodLabel: named?.label ?? null,
    revisionLine,
    goalsInForce: !!named && !allTargetsNull(named),
    hiddenAll,
    figures,
  };
}

const timeOf = (date: Date | null | undefined) => (date ? date.getTime() : null);

export function useTeamGoalFigures(input: UseTeamGoalFiguresInput): TeamGoalFigures {
  const goals = useTeamGoals();
  const { status, message, revisions, local } = goals;
  // Inputs are keyed by value, so dates and arrays rebuilt each render do not recompute.
  const key = [
    timeOf(input.range?.start), timeOf(input.range?.end), timeOf(input.countedThrough), input.mode,
    (input.selectedPeople ?? ['*all*']).join('|'), input.atsNarrowedBy.join('|'), input.outreachWeeks.join('|'),
    timeOf(input.thisWeekStart), timeOf(input.nextWeekStart), !!input.outreachLoading, input.outreachUnknownReason ?? '',
  ].join('~');
  // The day, so a page left open past midnight names the right revision.
  const today = dayKey(new Date());
  return useMemo(
    () => buildTeamGoalFigures({ status, message, revisions, local }, input, new Date()),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [status, message, revisions, local, key, today],
  );
}
