// Time on interviews reads only what the metrics worker sent: the capacity
// model's observed screen load, and Productivity's recent weeks for the
// person's recruiter row. A figure the data cannot give says why.

import type { RecruiterProductivityReport, ProductivityCell } from '../../../../types/recruiterProductivityTypes';
import { interviewWeeks, productivityKeyOf, screenLoadOf, teamScreenLoadOf } from '../interviewTime';
import { weekLabel } from '../InterviewTimePanel';

const cell = (count: number, ids: number[] = []): ProductivityCell => ({ count, weighted: count, ids });
const cells = (screens: number, hm: number, loops: number) => ({
  sourced: cell(0), screens: cell(screens), hm_screens: cell(hm), full_loops: cell(loops), offers: cell(0), hires: cell(0),
});

const observed = {
  source: 'observed', screensPerWeek: 6, weeklyCounts: [5, 6, 7], windowWeeks: 3, screenMinutes: 30, screenMinutesSource: 'observed',
  overheadMinutes: 15, hoursPerWeek: 4.5, assumedHoursReplaced: 2, headroomScreens: null, steps: [], estimatedHoursPerWeek: 0.5, screens: [],
};

describe('screenLoadOf', () => {
  it('reads the observed load from the worker’s workload analysis', () => {
    const read = screenLoadOf({ blocked: false, recruiterSummaries: [{ recruiterId: 'r1', screenLoad: observed }] }, 'r1');
    expect(read.reason).toBeNull();
    expect(read.load).toMatchObject({ screensPerWeek: 6, hoursPerWeek: 4.5, windowWeeks: 3 });
  });

  it('says why when there is nothing to show, never a zero', () => {
    expect(screenLoadOf(undefined, 'r1').reason).toMatch(/metrics run/);
    expect(screenLoadOf({ blocked: true, blockReason: 'No open reqs', recruiterSummaries: [] }, 'r1').reason).toBe('No open reqs');
    expect(screenLoadOf({ blocked: false, recruiterSummaries: [] }, 'r1').reason).toMatch(/no row for this recruiter/);
    const assumed = { ...observed, source: 'assumed', screensPerWeek: null };
    const read = screenLoadOf({ blocked: false, recruiterSummaries: [{ recruiterId: 'r1', screenLoad: assumed }] }, 'r1');
    expect(read.load).toBeNull();
    expect(read.reason).toMatch(/No screens held by anyone in the last 3 full weeks/);
  });
});

const WEEK = 7 * 86400000;
const start = Date.UTC(2026, 8, 7);
function report(over: Partial<RecruiterProductivityReport> = {}): RecruiterProductivityReport {
  const weeks = [0, 1, 2].map(i => ({
    start: start + i * WEEK,
    end: start + (i + 1) * WEEK,
    daysCounted: i === 0 ? 4 : i === 2 ? 3 : 7,
    cells: cells(9, 9, 9),
    toDate: cells(9, 9, 9),
    rows: i === 1 ? {} : { primary: cells(i + 1, i + 2, i + 3) },
  }));
  return {
    asOf: start + 2 * WEEK + 86400000,
    rows: [{ key: 'primary', kind: 'recruiter', openReqsOwned: 1, cells: cells(0, 0, 0), screenPassThrough: {} as never, userIds: ['primary', 'second-record'] }],
    recentWeeks: weeks,
    recorded: { screens: true, hm_screens: true, full_loops: false },
    unknownNote: 'Full loops are not recorded.',
    notes: {} as never,
    ...over,
  } as unknown as RecruiterProductivityReport;
}

describe('teamScreenLoadOf', () => {
  const load = (screensPerWeek: number | null, hoursPerWeek: number, source = 'observed') => ({ ...observed, source, screensPerWeek, hoursPerWeek });
  it('is the median person, one figure per recruiter measured', () => {
    const team = teamScreenLoadOf({ blocked: false, recruiterSummaries: [
      { recruiterId: 'r1', screenLoad: load(2, 1.5) },
      { recruiterId: 'r2', screenLoad: load(9, 7) },
      { recruiterId: 'r3', screenLoad: load(12, 9) },
      // Not measured: no figure of their own to count.
      { recruiterId: 'r4', screenLoad: load(null, 0, 'assumed') },
    ] });
    expect(team).toEqual({ screensPerWeek: 9, hoursPerWeek: 7, people: 3 });
  });
  it('has no one to compare with under two people measured, or with no run', () => {
    expect(teamScreenLoadOf({ blocked: false, recruiterSummaries: [{ recruiterId: 'r1', screenLoad: load(6, 4.5) }] })).toBeNull();
    expect(teamScreenLoadOf(undefined)).toBeNull();
    expect(teamScreenLoadOf({ blocked: true, recruiterSummaries: [] })).toBeNull();
  });
});

describe('Productivity weeks for one recruiter', () => {
  it('finds the person’s row by any of their records', () => {
    expect(productivityKeyOf(report(), 'second-record')).toBe('primary');
    expect(productivityKeyOf(report(), 'someone-else')).toBeNull();
  });

  it('lists the recent weeks newest first, a week without them as zero, an unrecorded stage as unknown', () => {
    const weeks = interviewWeeks(report(), 'primary')!;
    expect(weeks.map(w => w.start)).toEqual([start + 2 * WEEK, start + WEEK, start]);
    expect(weeks[0].current).toBe(true);
    expect(weeks[0].cells.screens?.count).toBe(3);
    expect(weeks[0].cells.hm_screens?.count).toBe(4);
    // Nothing counted for them that week: zero, from the week they have a row in.
    expect(weeks[1].cells.screens?.count).toBe(0);
    // The data records no onsites or finals: unknown, not zero.
    expect(weeks[0].cells.full_loops).toBeNull();
    expect(interviewWeeks(report(), null)).toBeNull();
    expect(interviewWeeks(report({ recentWeeks: undefined }), 'primary')).toBeNull();
  });

  it('names this week, and a week the data window cut short by its days', () => {
    const [current, full, cut] = interviewWeeks(report(), 'primary')!;
    expect(weekLabel(current)).toBe('This week');
    expect(weekLabel(full)).toMatch(/^Week of Sep \d+$/);
    expect(weekLabel(cut)).toMatch(/^Week of Sep \d+ · 4d$/);
  });
});
