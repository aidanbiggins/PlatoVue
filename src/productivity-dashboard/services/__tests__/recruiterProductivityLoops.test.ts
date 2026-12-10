/**
 * One interview counts once (owner, 2026-10-01: "This is showing two
 * interviews for one candidate?"). A Greenhouse interview step held over two
 * days is one held full loop / HM screen / screen, dated by its first held
 * sitting (interviewCalendarService loopKeysOf). Different steps stay separate
 * loops; records with no step keep the per-day rule; a booking of a step
 * already held is not also booked ahead.
 */

import { measureRecruiterProductivity, type RecruiterProductivityInput } from '../recruiterProductivityService';
import { evidenceLookup } from '../evidenceRows';
import { groupLoops, loopKeysOf } from '../interviewCalendarService';
import { visitRows } from '../../components/v2/activity/productivityEvidence';
import { teamCellUnderGoal } from '../../components/v2/activity/productivityRows';
import { EventType, type Candidate, type Event } from '../../types/entities';
import type { MetricFilters } from '../../types/metrics';
import type { RecruiterProductivityReport } from '../../types/recruiterProductivityTypes';
import { ASOF, CONFIG, RANGE_NOW, USERS, aug, cand, interview, req, sep } from '../__fixtures__/productivityFixtures';

const REQS = [req({ req_id: 'r1', recruiter_id: 'rec-1', req_number: 'JR900007', req_title: 'Controls Technician' })];
const ALL_RECORDED = { SCREEN: true, HM_SCREEN: true, ONSITE: true };
/** Aug 3 – Sep 13: the owner's last eight weeks, around the clock (Wed Sep 9). */
const RANGE_AUG: MetricFilters = { ...RANGE_NOW, dateRange: { startDate: new Date(2026, 7, 3), endDate: RANGE_NOW.dateRange.endDate } };
const at = (day: number, hour: number, minute = 0) => new Date(2026, 7, day, hour, minute);

function measure(candidates: Candidate[], events: Event[], filters: MetricFilters = RANGE_AUG, extra: Partial<RecruiterProductivityInput> = {}): RecruiterProductivityReport {
  return measureRecruiterProductivity({
    requisitions: REQS,
    candidates,
    events,
    users: USERS,
    config: CONFIG,
    filters,
    complexityScores: new Map(),
    asOf: ASOF,
    interviewStages: ALL_RECORDED,
    ...extra,
  });
}

const weekCount = (report: RecruiterProductivityReport, weekStart: Date, m: 'screens' | 'hm_screens' | 'full_loops') =>
  report.weeks.find(w => w.start === weekStart.getTime())?.cells[m].count ?? null;
const half = (start: Date) => new Date(start.getTime() + 30 * 60_000);

// The owner's case: "Final Panel Interview" (one Greenhouse step) held Thu
// Aug 13 by four interviewers in 30-minute sittings, 9:30 to 11:30, and Fri
// Aug 14 by one, 10:30 to 11:00.
const STEP = 90000120004;
const panel = (id: string, start: Date, who: string, step: number | null = STEP, stage: 'ONSITE' | 'FINAL' | 'HM_SCREEN' = 'ONSITE') =>
  interview(id, 'c-ruben', 'r1', stage, start, { interviewers: [who], step, endedAt: half(start) });
const OWNER_CASE = [
  panel('p1', at(13, 9, 30), 'int-1'),
  panel('p2', at(13, 10, 0), 'int-2'),
  panel('p3', at(13, 10, 30), 'int-3'),
  panel('p4', at(13, 11, 0), 'int-4'),
  panel('p5', at(14, 10, 30), 'int-5'),
];
const CANDIDATES = [cand({ candidate_id: 'c-ruben', req_id: 'r1', applied_at: aug(1) })];

describe('one Greenhouse interview held over two days is one loop', () => {
  const report = measure(CANDIDATES, OWNER_CASE);

  it('counts one full loop, in the week of its first day', () => {
    expect(report.team.full_loops.count).toBe(1);
    expect(report.rows.find(r => r.key === 'rec-1')?.cells.full_loops.count).toBe(1);
    expect(weekCount(report, new Date(2026, 7, 10), 'full_loops')).toBe(1);
    const loop = report.visits[report.team.full_loops.ids[0]];
    expect(loop.startedAt).toBe(at(13, 9, 30).getTime());
    expect(loop.interviews.map(iv => iv.eventId)).toEqual(['p1', 'p2', 'p3', 'p4', 'p5']);
  });

  it('opens one drawer row listing both days and every interviewer', () => {
    const ctx = { report, candidateById: new Map(CANDIDATES.map(c => [c.candidate_id, c])), lookup: evidenceLookup(REQS, USERS), config: CONFIG, hmWeights: new Map<string, number>() };
    const rows = visitRows(ctx, report.team.full_loops.ids, 'raw');
    expect(rows).toHaveLength(1);
    expect(rows[0].at).toEqual(at(13, 9, 30));
    expect(rows[0].interview?.interviewers).toHaveLength(5);
    expect(rows[0].interview?.days).toEqual([
      { startedAt: at(13, 9, 30), endedAt: at(13, 11, 30) },
      { startedAt: at(14, 10, 30), endedAt: at(14, 11, 0) },
    ]);
  });

  it('puts a loop that crosses a week into the week of its first sitting only', () => {
    // Sunday Aug 16 and Monday Aug 17: weeks run Monday to Sunday.
    const crossing = measure(CANDIDATES, [panel('x1', at(16, 10), 'int-1'), panel('x2', at(17, 10), 'int-2')]);
    expect(weekCount(crossing, new Date(2026, 7, 10), 'full_loops')).toBe(1);
    expect(weekCount(crossing, new Date(2026, 7, 17), 'full_loops')).toBe(0);
    expect(crossing.team.full_loops.count).toBe(1);
  });

  it('team goal progress follows: a goal over the second day alone holds none of it', () => {
    const day = (d: number) => ({ from: new Date(2026, 7, d), to: new Date(2026, 7, d, 23, 59, 59, 999) });
    expect(teamCellUnderGoal(report, 'full_loops', [day(13)]).cell.count).toBe(1);
    expect(teamCellUnderGoal(report, 'full_loops', [day(14)]).cell.count).toBe(0);
  });
});

describe('what stays separate', () => {
  it('counts two different steps on different days as two', () => {
    const report = measure(CANDIDATES, [panel('a', at(13, 10), 'int-1', 501), panel('b', at(14, 10), 'int-2', 502)]);
    expect(report.team.full_loops.count).toBe(2);
  });

  it('counts an onsite step then a final step as two, as before', () => {
    const report = measure(CANDIDATES, [panel('a', at(13, 10), 'int-1', 501, 'ONSITE'), panel('b', at(14, 10), 'int-2', 501, 'FINAL')]);
    expect(report.team.full_loops.count).toBe(2);
  });

  it('keeps the per-day rule for records with no step', () => {
    const report = measure(CANDIDATES, [
      panel('a', at(13, 10), 'int-1', null),
      panel('b', at(13, 14), 'int-2', null),
      panel('c', at(14, 10), 'int-3', null),
    ]);
    expect(report.team.full_loops.count).toBe(2);
  });
});

describe('a loop belongs to the period of its first sitting', () => {
  // A step first held Fri Aug 28, before the range (Aug 31 – Sep 13), and
  // again Tue Sep 1, inside it: it is the period of Aug 28's, so no week of
  // this range counts it, and the range does not either.
  const events = [panel('e1', at(28, 10), 'int-1', 777, 'HM_SCREEN'), panel('e2', sep(1), 'int-2', 777, 'HM_SCREEN')];

  it('counts it in no range-internal week', () => {
    const report = measure(CANDIDATES, events, RANGE_NOW);
    expect(report.team.hm_screens.count).toBe(0);
    expect(report.weeks.map(w => w.cells.hm_screens.count)).toEqual([0, 0]);
  });

  it('counts it once in a range holding its first sitting', () => {
    const report = measure(CANDIDATES, events, { ...RANGE_NOW, dateRange: { ...RANGE_NOW.dateRange, startDate: new Date(2026, 7, 24) } });
    expect(report.team.hm_screens.count).toBe(1);
    expect(weekCount(report, new Date(2026, 7, 24), 'hm_screens')).toBe(1);
    expect(weekCount(report, new Date(2026, 7, 31), 'hm_screens')).toBe(0);
  });
});

describe('booked ahead', () => {
  const booked = (id: string, start: Date, step: number) =>
    interview(id, 'c-ruben', 'r1', 'HM_SCREEN', start, { interviewers: ['int-1'], step, type: EventType.INTERVIEW_SCHEDULED });

  it('never counts a later slot of a step already held as booked', () => {
    const report = measure(CANDIDATES, [panel('h', sep(8), 'int-1', 610, 'HM_SCREEN'), booked('b', sep(15), 610)], RANGE_NOW);
    expect(report.cadence!.thisWeek.held.hm_screens.count).toBe(1);
    expect(report.cadence!.nextWeek.booked.hm_screens.count).toBe(0);
    expect(report.visits.filter(v => v.state === 'booked')).toHaveLength(0);
  });

  it('never merges two held loops because their next slots are booked on one day', () => {
    const events = [
      panel('hA', sep(1), 'int-1', 701, 'HM_SCREEN'),
      panel('hB', sep(4), 'int-2', 702, 'HM_SCREEN'),
      booked('bA', new Date(2026, 8, 15, 10), 701),
      booked('bB', new Date(2026, 8, 15, 11), 702),
    ];
    const report = measure(CANDIDATES, events, RANGE_NOW);
    expect(report.team.hm_screens.count).toBe(2);
    expect(report.visits.filter(v => v.state === 'booked')).toHaveLength(0);
  });

  it('counts a step not yet held once, dated by its first booked slot', () => {
    const report = measure(CANDIDATES, [booked('b1', sep(10), 620), booked('b2', sep(15), 620), booked('b3', sep(16), 621)], RANGE_NOW);
    expect(report.cadence!.thisWeek.bookedAhead.hm_screens.count).toBe(1);
    expect(report.cadence!.nextWeek.booked.hm_screens.count).toBe(1); // b3, another step
  });
});

describe('loopKeysOf', () => {
  const member = (candidateId: string, stage: 'SCREEN' | 'ONSITE', startedAt: Date, stepId: string | null) => ({ candidateId, stage, startedAt, endedAt: null, stepId });

  it('joins sittings that share a step or a day, and keeps a one-day loop on the visit key', () => {
    const members = [
      member('c1', 'ONSITE', at(13, 9), 'A'),
      member('c1', 'ONSITE', at(13, 11), 'B'), // same day as A: one onsite, as the calendar's day
      member('c1', 'ONSITE', at(20, 9), 'B'), // B again a week later: still the same loop
      member('c1', 'SCREEN', at(13, 9), 'A'), // another stage
      member('c2', 'ONSITE', at(13, 9), 'A'), // another candidate
      member('c1', 'ONSITE', at(25, 9), null), // no step, another day
    ];
    const loops = groupLoops(members, loopKeysOf(members));
    expect(loops.map(l => [l.key, l.interviews.length])).toEqual([
      ['c1|ONSITE|2026-7-13', 3],
      ['c1|SCREEN|2026-7-13', 1],
      ['c2|ONSITE|2026-7-13', 1],
      ['c1|ONSITE|2026-7-25', 1],
    ]);
  });
});
