/**
 * Start dates are calendar dates. Greenhouse sends a bare date, stored as
 * timestamptz at UTC midnight, which west of UTC reads as the evening before.
 * Every start-date reader (the Starts panel, the Hires drawers, "accepted,
 * awaiting start") goes through this one rule.
 */

/**
 * The calendar day a start date names, as local noon (safe to format and to
 * compare by day). A value at exactly UTC midnight is a bare date stored as
 * timestamptz: its UTC date is the day. Anything else was read locally.
 * Null for a missing or invalid value.
 */
export function startDayOf(d: Date | null | undefined): Date | null {
  if (!d) return null;
  const t = d.getTime();
  if (!Number.isFinite(t)) return null;
  const utcMidnight = d.getUTCHours() === 0 && d.getUTCMinutes() === 0 && d.getUTCSeconds() === 0 && d.getUTCMilliseconds() === 0;
  return utcMidnight
    ? new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 12)
    : new Date(d.getFullYear(), d.getMonth(), d.getDate(), 12);
}

/** True while the start day is still ahead of today's calendar day. */
export function startsAfterToday(start: Date | null | undefined, today: Date): boolean {
  const day = startDayOf(start);
  if (!day) return false;
  return day > new Date(today.getFullYear(), today.getMonth(), today.getDate(), 12);
}

/** A start day as the calendar date it names ("2026-12-21"), from the local noon `startDayOf` gives. */
export function startDayKey(day: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${day.getFullYear()}-${pad(day.getMonth() + 1)}-${pad(day.getDate())}`;
}

/**
 * A start day carried in a shared report, back as local noon. A bare date
 * ("2026-12-21") is the day itself, in any viewer's timezone. A snapshot made
 * before start days travelled as dates carries the sender's local noon as an
 * instant: its UTC date is the day for any sender between UTC-12 and UTC+11.
 */
export function startDayFromShared(value: string): Date {
  const bare = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (bare) return new Date(Number(bare[1]), Number(bare[2]) - 1, Number(bare[3]), 12);
  const instant = new Date(value);
  return new Date(instant.getUTCFullYear(), instant.getUTCMonth(), instant.getUTCDate(), 12);
}
