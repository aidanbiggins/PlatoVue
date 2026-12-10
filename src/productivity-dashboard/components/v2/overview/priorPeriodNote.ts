/**
 * Why the Overview tiles show no prior-period pill.
 *
 * `priorPeriodWindow` (services/priorPeriod.ts) returns null with no reason
 * when there is nothing to compare with. This asks it the same question with
 * each bound in turn, so the line under the tiles names the bound that
 * blocked it (the service's own rule, never a second one written here) and
 * the reader does not conclude the comparison is broken.
 */

import { priorPeriodWindow } from '../../../services/priorPeriod';
import { calendarDays } from '../../../../shared/calendarDays';

const day = (ms: number) => new Date(ms).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });

export function priorPeriodUnavailableNote(
  current: { startDate: Date; endDate: Date },
  dataWindowStart: Date | null,
  dataEarliestMs: number | null,
): string | null {
  // The window itself: within one date, or over a year, has no prior.
  if (priorPeriodWindow(current, null, null) === null) {
    const days = calendarDays(current.endDate, current.startDate);
    return days > 365
      ? 'No prior period to compare: the date range is longer than a year.'
      : 'No prior period to compare: the date range is shorter than a day.';
  }
  // The admin data window: nothing before it was loaded.
  if (dataWindowStart !== null && priorPeriodWindow(current, dataWindowStart.getTime(), null) === null) {
    return `No prior period to compare: the prior period falls before the data window, which starts ${day(dataWindowStart.getTime())}.`;
  }
  // The data's own first hire or offer.
  if (dataWindowStart === null && dataEarliestMs !== null && priorPeriodWindow(current, null, dataEarliestMs) === null) {
    return `No prior period to compare: the first offer or hire on record is ${day(dataEarliestMs)}.`;
  }
  return null;
}
