/**
 * The one way the product counts days between two moments: how many calendar
 * dates apart they are. A role opened on Oct 30 is 2 days old on Nov 1,
 * whatever the hour, so every "days" number can be checked against the dates
 * shown beside it, and two counts from the same moment never disagree by a
 * partial day.
 *
 * Dates are read on the clock of whoever counts. The app counts on the
 * viewer's own dates. Server jobs (the Claude connector, its packs, the
 * nightly benchmarks) set the process clock to the organization's timezone
 * with `withTimezone` before counting, so for staff in that zone every
 * surface gives the same number.
 *
 * Thresholds compare these whole numbers: "stalled at 14 days" means 14
 * calendar dates since the last activity. Against the old 24-hour counts a
 * `>=` check can trip up to a day sooner and a `>` check on exact time up to
 * a day later. Hours (feedback latency, SLA
 * dwell) are not days and keep their own clock.
 */
const DAY_MS = 86400000;

function localDay(date: Date): number {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}

/**
 * `later` minus `earlier` in calendar days on the host's dates; negative when
 * `later` falls on an earlier date. Rounding absorbs the 23- and 25-hour days
 * when the clocks change.
 */
export function calendarDays(later: Date, earlier: Date): number {
  return Math.round((localDay(later) - localDay(earlier)) / DAY_MS);
}

/** Like `calendarDays`, but null when either date is missing or invalid. */
export function calendarDaysOrNull(later: Date | null | undefined, earlier: Date | null | undefined): number | null {
  if (!later || !earlier || Number.isNaN(later.getTime()) || Number.isNaN(earlier.getTime())) return null;
  return calendarDays(later, earlier);
}

/**
 * Runs `fn` with the process timezone set to `tz`, then restores it, so the
 * server counts days and weeks on the organization's dates. The computations
 * are synchronous, so concurrent requests cannot interleave inside the call.
 * Node re-reads TZ on assignment; a runtime without `process` runs in its own
 * zone.
 */
export function withTimezone<T>(tz: string | null | undefined, fn: () => T): T {
  if (!tz || typeof process === 'undefined' || !process.env) return fn();
  const previous = process.env.TZ;
  process.env.TZ = tz;
  try {
    return fn();
  } finally {
    if (previous === undefined) delete process.env.TZ; else process.env.TZ = previous;
  }
}

/** The organization's timezone from its stored settings, or UTC when none is set. */
export function orgTimezone(config: { timezone?: unknown } | null | undefined): string {
  return typeof config?.timezone === 'string' && config.timezone ? config.timezone : 'UTC';
}
