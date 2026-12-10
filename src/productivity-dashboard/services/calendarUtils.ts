// Calendar Utilities — UTC-only business day arithmetic.
// No date-fns. Uses getUTCDay() for weekend detection (0=Sun, 6=Sat).

/**
 * Count business days between two UTC dates (exclusive of start, inclusive of end).
 * Returns 0 if start >= end.
 */
export function countBusinessDays(start: Date, end: Date): number {
  if (start >= end) return 0;
  let count = 0;
  const cursor = new Date(start.getTime());
  cursor.setUTCDate(cursor.getUTCDate() + 1); // start is exclusive
  while (cursor <= end) {
    const day = cursor.getUTCDay();
    if (day !== 0 && day !== 6) count++;
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return count;
}

/**
 * Subtract N business days from a UTC date.
 * Returns a new Date that is N business days before the input.
 * If businessDays is 0, returns same date. Walks backward day-by-day.
 */
export function subtractBusinessDays(date: Date, businessDays: number): Date {
  if (businessDays <= 0) return new Date(date.getTime());
  const cursor = new Date(date.getTime());
  let remaining = businessDays;
  while (remaining > 0) {
    cursor.setUTCDate(cursor.getUTCDate() - 1);
    const day = cursor.getUTCDay();
    if (day !== 0 && day !== 6) remaining--;
  }
  return cursor;
}

/**
 * Convert calendar days to approximate business days.
 * 7 calendar days → 5 business days.
 */
export function calendarToBusinessDays(calendarDays: number): number {
  return Math.round(calendarDays * 5 / 7);
}

/**
 * Convert business days to approximate calendar days.
 * 5 business days → 7 calendar days.
 */
export function businessDaysToCalendar(businessDays: number): number {
  return Math.round(businessDays * 7 / 5);
}
