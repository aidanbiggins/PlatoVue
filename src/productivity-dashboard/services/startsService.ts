/**
 * Starts — who starts, and when, by the start date on the accepted offer.
 *
 * The Hires panel dates a hire by when it was marked hired. This is the
 * other half the owner asked for: the start date on the accepted offer
 * (`planned_start_at`), week by week, with the starts still ahead.
 *
 * Greenhouse does not record whether someone actually showed up, so
 * "started" here means the start date on the accepted offer has passed
 * (today counts as started). A hire with no start date is listed as "no
 * start date recorded": never placed in a week, never counted as 0.
 *
 * The rows are the Hires panel's own (ledger-merged, master-filter-scoped),
 * so the two panels count the same people. What a hire is: `isEffectiveHire`.
 *
 * A start date is a calendar date, compared by calendar day, never by
 * instant. Greenhouse sends a bare date that Postgres stores as UTC
 * midnight; read as an instant west of UTC it would land on the day before.
 * `startDayOf` takes the UTC date for a value at exactly UTC midnight and the
 * local date for anything else (a local-noon or local-midnight read).
 *
 * Weeks run Monday to Sunday, from the shared date-fns default (src/weekStart.ts)
 * the Hires chart's weeks use. This runs on the main thread only.
 *
 * What it returns:
 * - pending: every start date after today, not limited to the date range
 *   (the same definition as "Pending starts" on Open Req Status);
 * - thisWeek: the Monday-to-Sunday week holding today, split into already
 *   started (start ≤ today) and still to start;
 * - weeks: one row per week that has starts: this week and every week after
 *   it in full, and earlier weeks for the starts inside the selected range;
 * - startedInRange: start dates inside the selected range, up to today;
 * - noStartDate: hires in the range (by hire date, as the Hires panel counts
 *   them) whose accepted offer carries no start date.
 */

import { addDays, endOfDay, format, startOfWeek } from 'date-fns';
import type { Candidate } from '../types/entities';
import type { DateRange } from '../types/metrics';
import { isEffectiveHire } from './enrichment/selectors';
import { isHireInRange } from './hiringOutcomesService';
import { formatPeriodRange } from './hiresTrendService';
import { startDayOf } from './startDay';

export { startDayOf };

export type StartWeekState = 'upcoming' | 'this-week' | 'past';

export interface StartWeek {
  /** "2026-10-05": the Monday, local. */
  key: string;
  /** Monday, local midnight. */
  weekStart: Date;
  /** Sunday, end of day. */
  weekEnd: Date;
  /** "Oct 5 – 11, 2026", as the Hires table labels a week. */
  label: string;
  state: StartWeekState;
  count: number;
  /** In start-date order. */
  ids: string[];
}

export interface StartsSummary {
  /** False when no row in scope carries a start date at all: the panel then says so instead of drawing zeros. */
  recordsStartDates: boolean;
  /** Start date after today, any date ahead. `lastDate` is the furthest one (local noon); null when none. */
  pending: { count: number; ids: string[]; lastDate: Date | null };
  thisWeek: {
    weekStart: Date;
    weekEnd: Date;
    label: string;
    count: number;
    ids: string[];
    /** Start date on or before today. */
    startedIds: string[];
    /** Start date after today. */
    toStartIds: string[];
  };
  /** Newest first is the panel's choice; here in week order, oldest first. */
  weeks: StartWeek[];
  /** Start date inside the selected range and on or before today. */
  startedInRange: { count: number; ids: string[] };
  /** Hires in the range whose accepted offer carries no start date. */
  noStartDate: { count: number; ids: string[] };
}


const dayKey = (d: Date) => format(d, 'yyyy-MM-dd');
const localNoon = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate(), 12);

export function buildStarts(params: {
  /** The Hires panel's rows: ledger-merged, scoped by the master filters. */
  candidates: Candidate[];
  dateRange: DateRange;
  today?: Date;
}): StartsSummary {
  const { candidates, dateRange } = params;
  const today = localNoon(params.today ?? new Date());
  const todayKey = dayKey(today);
  const thisWeekStart = startOfWeek(today);
  const thisWeekKey = dayKey(thisWeekStart);
  const rangeFromKey = dayKey(dateRange.startDate);
  const rangeToKey = dayKey(dateRange.endDate);

  let recordsStartDates = false;
  const dated: Array<{ id: string; day: Date; key: string }> = [];
  const noStartIds: string[] = [];
  for (const c of candidates) {
    const day = startDayOf(c.planned_start_at);
    if (day) recordsStartDates = true;
    if (!isEffectiveHire(c)) continue;
    if (day) dated.push({ id: c.candidate_id, day, key: dayKey(day) });
    else if (isHireInRange(c, dateRange)) noStartIds.push(c.candidate_id);
  }
  dated.sort((a, b) => a.day.getTime() - b.day.getTime() || a.id.localeCompare(b.id));

  const pendingIds: string[] = [];
  let lastDate: Date | null = null;
  const startedInRangeIds: string[] = [];
  const thisWeekIds: string[] = [];
  const startedThisWeek: string[] = [];
  const toStartThisWeek: string[] = [];
  const weeks = new Map<string, StartWeek>();

  for (const s of dated) {
    const started = s.key <= todayKey;
    const inRange = s.key >= rangeFromKey && s.key <= rangeToKey;
    if (!started) {
      pendingIds.push(s.id);
      lastDate = s.day;
    }
    if (started && inRange) startedInRangeIds.push(s.id);

    const weekStart = startOfWeek(s.day);
    const weekKey = dayKey(weekStart);
    const state: StartWeekState = weekKey === thisWeekKey ? 'this-week' : weekKey > thisWeekKey ? 'upcoming' : 'past';
    if (state === 'this-week') {
      thisWeekIds.push(s.id);
      (started ? startedThisWeek : toStartThisWeek).push(s.id);
    }
    // This week and later in full; an earlier week only for starts inside the range.
    if (state === 'past' && !inRange) continue;
    let week = weeks.get(weekKey);
    if (!week) {
      const weekEnd = endOfDay(addDays(weekStart, 6));
      week = { key: weekKey, weekStart, weekEnd, label: formatPeriodRange(weekStart, weekEnd, 'week'), state, count: 0, ids: [] };
      weeks.set(weekKey, week);
    }
    week.ids.push(s.id);
    week.count++;
  }

  const thisWeekEnd = endOfDay(addDays(thisWeekStart, 6));
  return {
    recordsStartDates,
    pending: { count: pendingIds.length, ids: pendingIds, lastDate },
    thisWeek: {
      weekStart: thisWeekStart,
      weekEnd: thisWeekEnd,
      label: formatPeriodRange(thisWeekStart, thisWeekEnd, 'week'),
      count: thisWeekIds.length,
      ids: thisWeekIds,
      startedIds: startedThisWeek,
      toStartIds: toStartThisWeek,
    },
    weeks: [...weeks.values()].sort((a, b) => a.weekStart.getTime() - b.weekStart.getTime()),
    startedInRange: { count: startedInRangeIds.length, ids: startedInRangeIds },
    noStartDate: { count: noStartIds.length, ids: noStartIds },
  };
}
