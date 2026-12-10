// UTC date-only helpers for the On-Track Plan feature.
// These must be timezone-proof: the suite is run both in the machine's local
// zone and with TZ=America/New_York, which crosses DST on 2026-03-08.

import { addUTCDays, formatUTCDate, toUTCDateOnly } from '../onTrackPlanTypes';

describe('addUTCDays', () => {
  test('adds whole UTC calendar days across the US spring-forward boundary', () => {
    // 2026-03-08 is the US DST switch. A local wall-clock day-add (date-fns
    // addDays) loses an hour here and lands a UTC-midnight date on the previous
    // day once the offsets are applied.
    const start = new Date(Date.UTC(2026, 2, 1)); // Mar 1 2026 UTC

    expect(addUTCDays(start, 7).toISOString()).toBe('2026-03-08T00:00:00.000Z');
    expect(addUTCDays(start, 8).toISOString()).toBe('2026-03-09T00:00:00.000Z');
    expect(addUTCDays(start, 30).toISOString()).toBe('2026-03-31T00:00:00.000Z');
    expect(addUTCDays(start, 60).toISOString()).toBe('2026-04-30T00:00:00.000Z');
  });

  test('adds whole UTC calendar days across the US fall-back boundary', () => {
    // 2026-11-01 is the US DST switch back.
    const start = new Date(Date.UTC(2026, 9, 25)); // Oct 25 2026 UTC

    expect(addUTCDays(start, 7).toISOString()).toBe('2026-11-01T00:00:00.000Z');
    expect(addUTCDays(start, 8).toISOString()).toBe('2026-11-02T00:00:00.000Z');
    expect(addUTCDays(start, 45).toISOString()).toBe('2026-12-09T00:00:00.000Z');
  });

  test('handles leap days, month and year rollover, and negative offsets', () => {
    expect(addUTCDays(new Date(Date.UTC(2028, 1, 28)), 1).toISOString()).toBe('2028-02-29T00:00:00.000Z');
    expect(addUTCDays(new Date(Date.UTC(2026, 11, 31)), 1).toISOString()).toBe('2027-01-01T00:00:00.000Z');
    expect(addUTCDays(new Date(Date.UTC(2026, 2, 9)), -8).toISOString()).toBe('2026-03-01T00:00:00.000Z');
    expect(addUTCDays(new Date(Date.UTC(2026, 2, 1)), 0).toISOString()).toBe('2026-03-01T00:00:00.000Z');
  });

  test('result stays UTC date-only and formats to the same day it names', () => {
    const d = addUTCDays(new Date(Date.UTC(2026, 2, 1)), 7);
    expect(d.getTime()).toBe(toUTCDateOnly(d).getTime());
    expect(formatUTCDate(d)).toBe('Mar 8, 2026');
  });
});
