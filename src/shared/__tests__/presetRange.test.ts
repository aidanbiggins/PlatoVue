import { endOfDay, subDays } from 'date-fns';
import { lastDaysRange } from '../presetRange';
import { calendarDays, calendarDaysOrNull } from '../calendarDays';

describe('lastDaysRange: the "last N days" preset, shared by the filter bar and the server jobs', () => {
  const noon = new Date('2026-10-08T12:00:00Z');

  it('ends at the end of today and starts N days before that end', () => {
    const range = lastDaysRange(90, noon);
    expect(range.endDate).toEqual(endOfDay(noon));
    expect(range.startDate).toEqual(subDays(endOfDay(noon), 90));
  });

  it('is already end-of-day stable: passing an end-of-day instant changes nothing', () => {
    expect(lastDaysRange(30, endOfDay(noon))).toEqual(lastDaysRange(30, noon));
  });

  it('a decision later today is inside the window; the job and the screen agree', () => {
    const laterToday = new Date(endOfDay(noon).getTime() - 60000);
    const range = lastDaysRange(90, noon);
    expect(laterToday >= range.startDate && laterToday <= range.endDate).toBe(true);
  });
});

describe('calendarDays: how many calendar dates apart, on the host\'s dates', () => {
  it('counts dates, not 24-hour blocks: 23:00 to 01:00 the next day is one day', () => {
    expect(calendarDays(new Date(2026, 8, 2, 1), new Date(2026, 8, 1, 23))).toBe(1);
  });

  it('same date is zero; reversed order is negative; a month boundary counts', () => {
    expect(calendarDays(new Date(2026, 8, 1, 23, 59), new Date(2026, 8, 1, 0, 0))).toBe(0);
    expect(calendarDays(new Date(2026, 8, 1), new Date(2026, 8, 3))).toBe(-2);
    expect(calendarDays(new Date(2026, 9, 1, 0, 30), new Date(2026, 8, 30, 23))).toBe(1);
  });

  it('a day with a clock change still counts as one day', () => {
    expect(calendarDays(new Date(2026, 10, 2, 0, 30), new Date(2026, 10, 1, 0, 30))).toBe(1);
    expect(calendarDays(new Date(2026, 2, 9, 0, 30), new Date(2026, 2, 8, 0, 30))).toBe(1);
  });

  it('null in, null out', () => {
    expect(calendarDaysOrNull(null, new Date())).toBeNull();
    expect(calendarDaysOrNull(new Date(2026, 8, 3), new Date(2026, 8, 1))).toBe(2);
  });
});
