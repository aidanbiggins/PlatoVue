/**
 * The Productivity page keeps a date range of its own (asked for on
 * 2026-09-30): it opens on this week so far, remembers what is picked on it
 * for the session, and gives the rest of the app its range back on leaving,
 * so the Overview stays on its 90 days. The range is still the master
 * filter bar's while the page is open; this only swaps it on the way in and
 * out. A link that carries dates wins, as it does everywhere, on entry too.
 *
 * Storage is best-effort: a private window or blocked site data opens on
 * this week every time.
 */

import { useEffect, useRef } from 'react';
import { endOfDay, startOfWeek } from 'date-fns';
import type { DateRange, MetricFilters } from '../../../types/metrics';
import { endsToday, rollDateRange } from '../../../utils/rollingDateRange';

export const PRODUCTIVITY_RANGE_KEY = 'platovue.productivity.dateRange';

export function thisWeekSoFar(now: Date = new Date()): DateRange {
  return { startDate: startOfWeek(now), endDate: endOfDay(now) };
}

/** The range picked on the page this session; a range that ran to its day's end moves on with the clock. */
export function readProductivityRange(now: Date = new Date()): DateRange | null {
  try {
    const raw = window.sessionStorage.getItem(PRODUCTIVITY_RANGE_KEY);
    if (!raw) return null;
    const stored = JSON.parse(raw) as { start: string; end: string; rolls: boolean };
    const range = { startDate: new Date(stored.start), endDate: new Date(stored.end) };
    if (isNaN(range.startDate.getTime()) || isNaN(range.endDate.getTime())) return null;
    return stored.rolls ? rollDateRange(range, now) : range;
  } catch {
    return null;
  }
}

function writeProductivityRange(range: DateRange, now: Date = new Date()): void {
  try {
    window.sessionStorage.setItem(PRODUCTIVITY_RANGE_KEY, JSON.stringify({
      start: range.startDate.toISOString(),
      end: range.endDate.toISOString(),
      rolls: endsToday(range, now),
    }));
  } catch {
    /* best-effort */
  }
}

// A cold load whose URL carried dates (marked once by AppLayoutV2) keeps
// them on entry. One-shot and pinned to the landing path: in-app navigation
// and Back also carry ?start/end, so the URL itself is never read here.
let entryLinkRange: { range: DateRange; pathname: string } | null = null;

export function markEntryLinkRange(range: DateRange, pathname: string): void {
  entryLinkRange = { range, pathname };
}

export function consumeEntryLinkRange(pathname: string = window.location.pathname): DateRange | null {
  const m = entryLinkRange;
  entryLinkRange = null;
  return m && m.pathname === pathname ? m.range : null;
}

const sameRange = (a: DateRange, b: DateRange) =>
  a.startDate.getTime() === b.startDate.getTime() && a.endDate.getTime() === b.endDate.getTime();

export function useProductivityDateRange(range: DateRange, updateFilters: ((f: Partial<MetricFilters>) => void) | undefined): void {
  // The app's range as the page found it, and the range object the page set on entering.
  const outside = useRef<DateRange | null>(null);
  const entered = useRef<DateRange | null>(null);
  const settled = useRef(false);

  useEffect(() => {
    outside.current = range;
    const linked = consumeEntryLinkRange();
    if (linked) {
      settled.current = true;
      writeProductivityRange(range);
    } else {
      const mine = readProductivityRange() ?? thisWeekSoFar();
      if (sameRange(mine, range)) {
        settled.current = true;
      } else {
        settled.current = false;
        entered.current = range;
        updateFilters?.({ dateRange: mine });
      }
    }
    return () => {
      if (outside.current && updateFilters) updateFilters({ dateRange: outside.current });
    };
    // Entering and leaving only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Remember each range the page shows once it has taken its own (or a
  // link's, which lands on top of it); never the app's range it replaced.
  useEffect(() => {
    if (!settled.current) {
      if (range === entered.current) return;
      settled.current = true;
    }
    writeProductivityRange(range);
  }, [range]);
}
