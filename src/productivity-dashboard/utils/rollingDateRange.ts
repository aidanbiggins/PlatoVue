/**
 * A date range that means "the last N days" (or year to date) keeps meaning
 * that while a tab stays open: when the calendar day moves on, the range
 * moves with it. A range the user fixed in the past stays where it is.
 *
 * Rolling ranges end at the end of today, so an event recorded later today
 * (a hire accepted at 4 pm) is inside the range, not after it.
 */

import { addDays, differenceInCalendarDays, endOfDay, isSameDay, startOfDay, startOfWeek, startOfYear } from 'date-fns';
import type { DateRange } from '../types/metrics';

/** True when the range ends on today's calendar day. */
export function endsToday(range: DateRange | undefined, now: Date = new Date()): boolean {
  return !!range?.endDate && isSameDay(range.endDate, now);
}

/**
 * True when the range already runs to the end of today. A range that ends
 * today but earlier in the day (read from an address as midnight, or set by
 * an older page) needs moving to the end of the day, or today's hires fall
 * outside it.
 */
export function coversToday(range: DateRange | undefined, now: Date = new Date()): boolean {
  return endsToday(range, now) && range!.endDate.getTime() >= endOfDay(now).getTime() - 999;
}

/**
 * The same window moved to end today. A year-to-date window starts on the
 * new year's first day, a week-to-date one on the new week's first day;
 * every other window keeps its length in days.
 */
export function rollDateRange(range: DateRange, now: Date = new Date()): DateRange {
  const shift = differenceInCalendarDays(now, range.endDate);
  const yearToDate = isSameDay(range.startDate, startOfYear(range.endDate));
  const weekToDate = isSameDay(range.startDate, startOfWeek(range.endDate));
  return {
    startDate: yearToDate ? startOfYear(now) : weekToDate ? startOfWeek(now) : startOfDay(addDays(range.startDate, shift)),
    endDate: endOfDay(now),
  };
}
