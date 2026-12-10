import { endOfDay } from 'date-fns';
import { markRolled, rolledFromRange, sameFilterValues, sameSelection } from '../filterValues';
import { rollDateRange } from '../rollingDateRange';
import type { MetricFilters } from '../../types/metrics';

const now = new Date(2026, 10, 16, 9, 0); // Mon Nov 16, 09:00 local
const yesterdaysWindow = { startDate: new Date(2026, 7, 17), endDate: endOfDay(new Date(2026, 10, 15)) };
const todaysWindow = { startDate: new Date(2026, 7, 18), endDate: endOfDay(now) };
const filters = (overrides: Partial<MetricFilters> = {}): MetricFilters => ({
  dateRange: yesterdaysWindow, hiringManagerIds: ['hm-1', 'hm-2'], useWeighted: false, normalizeByLoad: false, ...overrides,
});

describe('rolledFromRange', () => {
  it('follows the recorded rolls back, a day or several', () => {
    const tuesday = { startDate: new Date(2026, 7, 19), endDate: endOfDay(new Date(2026, 10, 17)) };
    const todays = { ...todaysWindow };
    markRolled(todays, yesterdaysWindow);
    markRolled(tuesday, todays);
    expect(rolledFromRange(yesterdaysWindow, todays)).toBe(true);
    expect(rolledFromRange(yesterdaysWindow, tuesday)).toBe(true);
    expect(rolledFromRange({ ...yesterdaysWindow }, tuesday)).toBe(true);
  });

  it('is never a range nobody rolled, however its dates line up', () => {
    expect(rolledFromRange(yesterdaysWindow, rollDateRange(yesterdaysWindow, now))).toBe(false);
  });
});

describe('sameFilterValues', () => {
  it('holds for a new object with the same values, and not for a changed value', () => {
    expect(sameFilterValues(filters(), filters())).toBe(true);
    expect(sameFilterValues(filters(), filters({ hiringManagerIds: ['hm-1'] }))).toBe(false);
    expect(sameFilterValues(filters(), filters({ dateRange: todaysWindow }))).toBe(false);
  });

  it('reads a missing filter and an unset one as the same', () => {
    expect(sameFilterValues(filters({ sources: undefined }), filters())).toBe(true);
  });
});

describe('sameSelection', () => {
  it('keeps the question when the day\'s roll moved the dates', () => {
    const rolled = rollDateRange(yesterdaysWindow, now);
    markRolled(rolled, yesterdaysWindow);
    expect(sameSelection(filters(), filters({ dateRange: rolled }))).toBe(true);
    expect(sameSelection(filters(), filters({ dateRange: { ...yesterdaysWindow } }))).toBe(true);
  });

  it('is a new question when a range is picked by hand or another filter changes', () => {
    expect(sameSelection(filters(), filters({ dateRange: todaysWindow }))).toBe(false);
    expect(sameSelection(filters(), filters({ dateRange: { startDate: new Date(2026, 9, 1), endDate: endOfDay(now) } }))).toBe(false);
    const rolled = rollDateRange(yesterdaysWindow, now);
    markRolled(rolled, yesterdaysWindow);
    expect(sameSelection(filters(), filters({ dateRange: rolled, hiringManagerIds: ['hm-1'] }))).toBe(false);
    expect(sameSelection(filters(), filters({ sources: ['Referral'] }))).toBe(false);
  });

  it('is a new question for a past window picked by hand, then the same length ending today', () => {
    // Sep 1-30 then Last 30 days; Q1 2025 then Year to date 2026: each lines up
    // with a roll by its dates, and each is a pick.
    const september = { startDate: new Date(2026, 8, 1), endDate: endOfDay(new Date(2026, 8, 30)) };
    expect(sameSelection(filters({ dateRange: september }), filters({ dateRange: rollDateRange(september, now) }))).toBe(false);
    const q1 = { startDate: new Date(2025, 0, 1), endDate: endOfDay(new Date(2025, 2, 31)) };
    expect(sameSelection(filters({ dateRange: q1 }), filters({ dateRange: { startDate: new Date(2026, 0, 1), endDate: endOfDay(now) } }))).toBe(false);
  });
});
