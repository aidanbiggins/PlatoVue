import { startDayOf, startsAfterToday } from '../startDay';

// Greenhouse sends a bare start date; it is stored as timestamptz at UTC midnight.
const ghStart = (y: number, m: number, d: number) => new Date(Date.UTC(y, m - 1, d));

describe('startDayOf', () => {
  it('reads a bare Greenhouse date as that calendar day in any time zone', () => {
    const day = startDayOf(ghStart(2026, 10, 19))!;
    expect([day.getFullYear(), day.getMonth() + 1, day.getDate()]).toEqual([2026, 10, 19]);
  });

  it('is null for no date', () => {
    expect(startDayOf(null)).toBeNull();
    expect(startDayOf(new Date(NaN))).toBeNull();
  });
});

describe('startsAfterToday', () => {
  const monday = ghStart(2026, 10, 19);

  it('the evening before a Monday start, the start is still ahead', () => {
    expect(startsAfterToday(monday, new Date(2026, 9, 18, 21, 0))).toBe(true);
  });

  it('on the start day itself, the person has started', () => {
    expect(startsAfterToday(monday, new Date(2026, 9, 19, 0, 5))).toBe(false);
    expect(startsAfterToday(monday, new Date(2026, 9, 19, 23, 55))).toBe(false);
  });

  it('no start date is never awaiting', () => {
    expect(startsAfterToday(null, new Date(2026, 9, 18))).toBe(false);
  });
});
