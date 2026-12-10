import { coversToday, endsToday, rollDateRange } from '../rollingDateRange';

describe('rolling date ranges', () => {
  const now = new Date(2026, 8, 28, 7, 30); // Mon Sep 28, 07:30 local

  it('knows whether a range ends today', () => {
    expect(endsToday({ startDate: new Date(2026, 5, 27), endDate: new Date(2026, 8, 28, 1) }, now)).toBe(true);
    expect(endsToday({ startDate: new Date(2026, 5, 27), endDate: new Date(2026, 8, 25, 9) }, now)).toBe(false);
  });

  it('moves a 90-day window that ended three days ago to end at the end of today', () => {
    const rolled = rollDateRange({ startDate: new Date(2026, 5, 27, 9), endDate: new Date(2026, 8, 25, 9) }, now);
    expect(rolled.startDate).toEqual(new Date(2026, 5, 30));
    expect(rolled.endDate.getFullYear()).toBe(2026);
    expect(rolled.endDate.getMonth()).toBe(8);
    expect(rolled.endDate.getDate()).toBe(28);
    expect(rolled.endDate.getHours()).toBe(23);
  });

  it('keeps a year-to-date window starting on January 1', () => {
    const rolled = rollDateRange({ startDate: new Date(2026, 0, 1), endDate: new Date(2026, 8, 25, 9) }, now);
    expect(rolled.startDate).toEqual(new Date(2026, 0, 1));
    const nextYear = rollDateRange({ startDate: new Date(2026, 0, 1), endDate: new Date(2026, 11, 31, 9) }, new Date(2027, 0, 2, 8));
    expect(nextYear.startDate).toEqual(new Date(2027, 0, 1));
  });

  it('pulls a range that ends today but earlier in the day out to the end of today', () => {
    // Read from an address, Sep 28 means midnight at the start of Sep 28: today's hires fell outside it.
    const fromAddress = { startDate: new Date(2026, 0, 1), endDate: new Date(2026, 8, 28) };
    expect(endsToday(fromAddress, now)).toBe(true);
    expect(coversToday(fromAddress, now)).toBe(false);
    const rolled = rollDateRange(fromAddress, now);
    expect(rolled.endDate).toEqual(new Date(2026, 8, 28, 23, 59, 59, 999));
    expect(rolled.startDate).toEqual(new Date(2026, 0, 1));
    expect(coversToday(rolled, now)).toBe(true);
  });

  it('keeps a week-to-date window starting on the new week\'s first day', () => {
    // This week as of Thu Sep 24 (Monday Sep 21), opened again on Mon Sep 28: now Sep 28 alone.
    const rolled = rollDateRange({ startDate: new Date(2026, 8, 21), endDate: new Date(2026, 8, 24, 23, 59, 59, 999) }, now);
    expect(rolled.startDate).toEqual(new Date(2026, 8, 28));
    expect(rolled.endDate).toEqual(new Date(2026, 8, 28, 23, 59, 59, 999));
  });
});
