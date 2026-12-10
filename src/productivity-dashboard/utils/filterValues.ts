/**
 * Master filters compared by what they hold, not by which object holds it.
 * Access, a lock, the data-window clamp and an empty update each hand out a
 * new filters object with the same values; a screen that keys on the object
 * took that for a new question and blanked until it had rebuilt.
 */

import { isSameDay } from 'date-fns';
import type { DateRange, MetricFilters } from '../types/metrics';

const valueOf = (value: unknown) => JSON.stringify(value ?? null);

function keysOf(a: MetricFilters, b: MetricFilters): (keyof MetricFilters)[] {
  return [...new Set([...Object.keys(a), ...Object.keys(b)])] as (keyof MetricFilters)[];
}

/** Every filter holds the same value (dates to the millisecond). */
export function sameFilterValues(a: MetricFilters, b: MetricFilters): boolean {
  return a === b || keysOf(a, b).every(key => valueOf(a[key]) === valueOf(b[key]));
}

const sameDays = (a: DateRange | undefined, b: DateRange | undefined) =>
  !!a && !!b && isSameDay(a.startDate, b.startDate) && isSameDay(a.endDate, b.endDate);

/**
 * Each range the day's roll made, and the range it was rolled from. Recorded
 * where the roll is dispatched (the reducer, for a SET_FILTERS marked
 * `rolled`), never guessed from the dates: a past window picked by hand and
 * the same window rolled forward look alike. Keyed on the range object, which
 * survives a page spreading the filters into its own scope.
 */
const rolledFrom = new WeakMap<DateRange, DateRange>();

/** Records that `next` is `prev` moved forward by the day's roll. */
export function markRolled(next: DateRange, prev: DateRange): void {
  if (next !== prev) rolledFrom.set(next, prev);
}

/** True when `next` came from a range covering `prev`'s days by one or more day rolls. */
export function rolledFromRange(prev: DateRange | undefined, next: DateRange | undefined): boolean {
  if (!prev || !next) return false;
  for (let range = rolledFrom.get(next); range; range = rolledFrom.get(range)) {
    if (range === prev || sameDays(range, prev)) return true;
  }
  return false;
}

/**
 * The same question: every filter but the dates holds the same value, and the
 * dates cover the same days or are the day's roll of them. A report counted
 * for `a` may stay on screen while `b`'s is built. A range picked by hand is
 * always a new question, however it lines up with the old one.
 */
export function sameSelection(a: MetricFilters, b: MetricFilters): boolean {
  if (a === b) return true;
  if (!keysOf(a, b).every(key => key === 'dateRange' || valueOf(a[key]) === valueOf(b[key]))) return false;
  if (!a.dateRange && !b.dateRange) return true;
  return sameDays(a.dateRange, b.dateRange) || rolledFromRange(a.dateRange, b.dateRange);
}
