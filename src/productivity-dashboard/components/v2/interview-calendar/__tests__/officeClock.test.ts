import { CalendarStage, groupVisits } from '../../../../services/interviewCalendarService';
import { clockRange, zonedDay, zonedHour } from '../calendarFormat';
import { interviewDay, interviewZone, VIEWER_CLOCK, type CalendarClock } from '../calendarClock';

// 9:30 PM Pacific on Mon Oct 19 is 12:30 AM Eastern on Tue Oct 20.
const lateScreen = new Date('2026-10-20T04:30:00Z');
const officeClock: CalendarClock = { mode: 'office', zoneOf: reqId => (reqId === 'sf' ? 'America/Los_Angeles' : 'America/New_York') };

const ymd = (d: Date) => [d.getFullYear(), d.getMonth() + 1, d.getDate(), d.getHours()];

describe('office clock helpers', () => {
  it("places an interview on the office's day, as the reader's local midnight", () => {
    expect(ymd(zonedDay(lateScreen, 'America/Los_Angeles'))).toEqual([2026, 10, 19, 0]);
    expect(ymd(zonedDay(lateScreen, 'America/New_York'))).toEqual([2026, 10, 20, 0]);
  });

  it("reads the hour on the office's clock", () => {
    expect(zonedHour(lateScreen, 'America/Los_Angeles')).toBe(21.5);
    expect(zonedHour(lateScreen, 'America/New_York')).toBe(0.5);
  });

  it('names the zone after an office clock', () => {
    const end = new Date('2026-10-20T05:00:00Z');
    expect(clockRange(lateScreen, end, 'America/Los_Angeles')).toBe('9:30 PM – 10:00 PM PT');
    expect(clockRange(lateScreen, end, 'America/New_York')).toBe('12:30 AM – 1:00 AM ET');
  });

  it("keeps a recorded sitting's day: it is never moved to an office clock", () => {
    const placed = new Date(2026, 9, 19);
    expect(interviewZone(officeClock, { reqId: 'sf', status: 'recorded' })).toBeUndefined();
    expect(ymd(interviewDay(officeClock, { reqId: 'sf', status: 'recorded', startedAt: placed }))).toEqual([2026, 10, 19, 0]);
  });

  it("is the reader's clock in Your time", () => {
    expect(interviewZone(VIEWER_CLOCK, { reqId: 'sf', status: 'booked' })).toBeUndefined();
  });
});

describe('groupVisits on office time', () => {
  const iv = (startedAt: Date) => ({ candidateId: 'c1', stage: 'SCREEN' as CalendarStage, startedAt, endedAt: null, reqId: 'sf', status: 'booked' as const });

  it("groups by the office's day and dates the block by it", () => {
    // 4 PM and 9:30 PM Pacific on Oct 19: two Eastern days, one Pacific one.
    const members = [iv(new Date('2026-10-19T23:00:00Z')), iv(lateScreen)];
    const visits = groupVisits(members, m => interviewDay(officeClock, m));
    expect(visits).toHaveLength(1);
    expect(ymd(visits[0].day)).toEqual([2026, 10, 19, 0]);
  });
});
