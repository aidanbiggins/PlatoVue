import { format, isSameYear } from 'date-fns';

/** The single placeholder the V2 UI renders for an unknown/null value (em dash). */
export const NA = '—';

/**
 * A calendar date as the app writes it: "Sep 18, 2026". Null stays unknown.
 *
 * One style for subtitles, captions and table cells. The report pages each
 * printed the browser's own short date ("9/18/2026") beside a filter bar and
 * a calendar that spelled the month, so one screen read two ways.
 */
export function formatDate(date: Date | null | undefined): string {
  if (!date || Number.isNaN(date.getTime())) return NA;
  return format(date, 'MMM d, yyyy');
}

/** A moment as the app writes it: "Oct 3, 2026, 8:48 AM" (formatDate plus the time). Null stays unknown. */
export function formatDateTime(date: Date | null | undefined): string {
  if (!date || Number.isNaN(date.getTime())) return NA;
  return format(date, 'MMM d, yyyy, h:mm a');
}

/** A span of dates, the year said once: "Jul 1 – Sep 29, 2026"; "Dec 29, 2025 – Jan 4, 2026" across a year. */
export function formatDateRange(start: Date, end: Date): string {
  return `${format(start, isSameYear(start, end) ? 'MMM d' : 'MMM d, yyyy')} – ${format(end, 'MMM d, yyyy')}`;
}

/**
 * Hours rendered for a human: under a day in hours, otherwise in days.
 *
 * One precision for the whole app — the bottleneck panels each carried their
 * own copy and one had drifted to whole hours, so the same dwell read "18h"
 * on one card and "18.4h" on the next.
 */
export function formatHours(hours: number): string {
  if (hours < 24) return `${hours.toFixed(1)}h`;
  return `${(hours / 24).toFixed(1)}d`;
}

/**
 * A wait measured in hours (feedback, decision, lead-to-first-action), in
 * the unit a reader weighs it in: whole hours under two days, days from 48
 * hours up, to one decimal only below ten days ("36 hrs", "2.5 days",
 * "40 days"). Split so a stat can set the unit smaller than the number;
 * `formatLatency` is the compact joined form for cells, ticks and tooltips.
 */
export function latencyParts(hours: number): { value: string; unit: 'hrs' | 'days' } {
  // Decided on the rounded figures, so 47.6 hours never prints as "48 hrs"
  // beside a 48 that prints as "2.0 days", nor 9.96 days as "10.0".
  if (Math.round(hours) < 48) return { value: Math.round(hours).toLocaleString(), unit: 'hrs' };
  const tenths = Math.round((hours / 24) * 10) / 10;
  return { value: tenths < 10 ? tenths.toFixed(1) : Math.round(hours / 24).toLocaleString(), unit: 'days' };
}

/** `latencyParts` as one short string ("36h", "2.5d", "40d"); unknown is the em dash, never 0. */
export function formatLatency(hours: number | null | undefined): string {
  if (hours == null || !Number.isFinite(hours)) return NA;
  const { value, unit } = latencyParts(hours);
  return `${value}${unit === 'hrs' ? 'h' : 'd'}`;
}

/**
 * A wait in a days column: "<1d" under a day, one decimal under ten days
 * ("3.5d"), whole days from ten up ("12d"). Never hours: a column that mixes
 * "36h" and "2.5d" cannot be scanned or sorted by eye. Unknown is the em dash,
 * never 0. The rounded figure picks the form, so 9.96 days prints "10d", not
 * "10.0d". Use it for every days column; `formatLatency` stays the hours
 * form for cells that are measured in hours.
 */
export function formatWaitDays(days: number | null | undefined): string {
  if (days == null || !Number.isFinite(days)) return NA;
  if (days < 1) return '<1d';
  const tenths = Math.round(days * 10) / 10;
  return tenths < 10 ? `${tenths.toFixed(1)}d` : `${Math.round(days).toLocaleString()}d`;
}

/** `formatWaitDays` for a wait measured in hours. */
export function formatWaitHours(hours: number | null | undefined): string {
  return formatWaitDays(hours == null ? null : hours / 24);
}

/**
 * A target as a subtitle writes it: "target ≤45d", "target ≥80%". One grammar
 * for every tile — no colon, no "or less", the comparison glyph says which
 * side passes. Pick the glyph the grading uses (≤ when at-or-under passes,
 * ≥ when at-or-over passes). The value is printed as given, never rounded
 * here. `leading` capitalises it for a subtitle that is the target alone.
 */
export function formatTarget(
  op: '≤' | '≥',
  value: number | string,
  unit: 'd' | 'h' | '%' | '' = '',
  options?: { leading?: boolean }
): string {
  return `${options?.leading ? 'Target' : 'target'} ${op}${value}${unit}`;
}

/** A phrase made to open a subtitle: its first letter capitalised, nothing else touched. */
export function sentenceStart(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

const ONE_DECIMAL = { minimumFractionDigits: 1, maximumFractionDigits: 1 } as const;

export interface FormatPctOptions {
  /**
   * A change, not a level: always one decimal, and a leading `+` when positive
   * so the direction reads without the surrounding sentence. Source Mix uses
   * the default (a rate); Pilot Analytics uses `signed` (a delta).
   */
  signed?: boolean;
}

/**
 * A percentage already expressed in points (`72.4`, not `0.724`).
 *
 * Null stays null: an unknown rate renders `NA`, never `0%`. Levels print at
 * whole points once they are over 1, and to one decimal below that, so a
 * 0.4% source does not collapse to "0%".
 */
export function formatPct(value: number | null | undefined, options?: FormatPctOptions): string {
  if (value == null || Number.isNaN(value)) return NA;
  if (options?.signed) {
    const sign = value > 0 ? '+' : '';
    return `${sign}${value.toLocaleString(undefined, ONE_DECIMAL)}%`;
  }
  if (value === 0) return '0%';
  if (Math.abs(value) < 1) return `${value.toFixed(1)}%`;
  return `${Math.round(value)}%`;
}
