import { renderHook } from '@testing-library/react';
import { endOfDay, startOfWeek } from 'date-fns';
import type { DateRange } from '../../../../types/metrics';
import { PRODUCTIVITY_RANGE_KEY, consumeEntryLinkRange, markEntryLinkRange, readProductivityRange, useProductivityDateRange } from '../useProductivityDateRange';

const LINK: DateRange = { startDate: new Date(2026, 7, 3), endDate: new Date(2026, 8, 27, 23, 59, 59, 999) };
const NINETY: DateRange = { startDate: new Date(2026, 6, 2), endDate: new Date(2026, 8, 30, 23, 59, 59, 999) };

describe('useProductivityDateRange', () => {
  beforeEach(() => {
    window.sessionStorage.clear();
    consumeEntryLinkRange();
  });

  it('opens on this week so far and gives the app its range back on leaving', () => {
    const update = jest.fn();
    const { unmount } = renderHook(({ range }) => useProductivityDateRange(range, update), { initialProps: { range: NINETY } });
    expect(update).toHaveBeenCalledTimes(1);
    const set = update.mock.calls[0][0].dateRange as DateRange;
    expect(set.startDate).toEqual(startOfWeek(new Date()));
    expect(set.endDate).toEqual(endOfDay(new Date()));
    // The app's range it replaced is not remembered as the page's pick.
    expect(window.sessionStorage.getItem(PRODUCTIVITY_RANGE_KEY)).toBeNull();
    unmount();
    expect(update).toHaveBeenLastCalledWith({ dateRange: NINETY });
  });

  it('remembers a range picked on the page and opens on it next time', () => {
    const update = jest.fn();
    const { rerender, unmount } = renderHook(({ range }) => useProductivityDateRange(range, update), { initialProps: { range: NINETY } });
    const thisWeek = update.mock.calls[0][0].dateRange as DateRange;
    rerender({ range: { ...thisWeek } });
    const picked: DateRange = { startDate: new Date(2026, 7, 1), endDate: new Date(2026, 7, 31, 23, 59, 59, 999) };
    rerender({ range: picked });
    unmount();
    expect(readProductivityRange()).toEqual(picked);

    const again = jest.fn();
    renderHook(() => useProductivityDateRange(NINETY, again));
    expect(again).toHaveBeenCalledWith({ dateRange: picked });
  });

  it('dispatches nothing when the app is already on the page\'s range', () => {
    const update = jest.fn();
    const thisWeek = { startDate: startOfWeek(new Date()), endDate: endOfDay(new Date()) };
    renderHook(() => useProductivityDateRange(thisWeek, update));
    expect(update).not.toHaveBeenCalled();
  });

  it('keeps the dates a link landed with instead of swapping to this week', () => {
    markEntryLinkRange(LINK, window.location.pathname);
    const update = jest.fn();
    const { unmount } = renderHook(({ range }) => useProductivityDateRange(range, update), { initialProps: { range: LINK } });
    expect(update).not.toHaveBeenCalled();
    expect(readProductivityRange()).toEqual(LINK);
    unmount();
    if (update.mock.calls.length > 0) expect(update).toHaveBeenLastCalledWith({ dateRange: LINK });
  });

  it('ignores a link that landed on another page', () => {
    markEntryLinkRange(LINK, '/diagnose/overview-not-this-page');
    const update = jest.fn();
    renderHook(() => useProductivityDateRange(LINK, update));
    expect(update).toHaveBeenCalledTimes(1);
    expect((update.mock.calls[0][0].dateRange as DateRange).startDate).toEqual(startOfWeek(new Date()));
  });

  it('honours a link once; the next entry swaps as usual', () => {
    markEntryLinkRange(LINK, window.location.pathname);
    const first = jest.fn();
    const { unmount } = renderHook(() => useProductivityDateRange(LINK, first));
    expect(first).not.toHaveBeenCalled();
    unmount();
    window.sessionStorage.clear();

    const second = jest.fn();
    renderHook(() => useProductivityDateRange(NINETY, second));
    expect(second).toHaveBeenCalledTimes(1);
    expect((second.mock.calls[0][0].dateRange as DateRange).startDate).toEqual(startOfWeek(new Date()));
  });
});
