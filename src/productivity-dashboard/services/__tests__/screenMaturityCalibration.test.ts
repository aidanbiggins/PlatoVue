/**
 * The screen maturity window (twice the org's median screen → HM screen time)
 * is calibrated only from entries that happened by the report's clock, by the
 * rule screen yield judges with: a booking reached its stage only when the
 * Interview Calendar calls it held. The follow-up review's reproduction: three
 * screens on 1 September, one candidate really in HM screen on the 2nd, so the
 * window is 2 days and all three screens are judged. Two unheld bookings on the
 * 25th stretched it to 48 days and turned all three back to pending.
 *
 * Checked through both readers: the Productivity page (measureRecruiterProductivity)
 * and the Recruiter page (calculateRecruiterSummaries → screenYield).
 */
import { measureRecruiterProductivity } from '../recruiterProductivityService';
import { calculateRecruiterSummaries } from '../metricsEngine';
import { req, cand, interview, card, moved, CONFIG, USERS, ASOF, sep, RANGE_NOW } from '../__fixtures__/productivityFixtures';
import { CandidateDisposition, EventType, type Candidate, type Event } from '../../types/entities';

const openReq = req({ req_id: 'open', recruiter_id: 'rec-1' });
const screens = ['a', 'b', 'c'].map(id => interview(`s-${id}`, id, 'open', 'SCREEN', sep(1), { interviewers: ['rec-1'] }));
const realMove = moved('move-a', 'a', 'open', 'HM_SCREEN', sep(2));
const base: Event[] = [...screens, realMove];
const candidates = ['a', 'b', 'c'].map(id => cand({ candidate_id: id, req_id: 'open' }));
/** HM screen bookings for b and c, as the calendar would carry them. */
const bookings = (at: Date, opts: { interviewers?: string[] } = {}) =>
  ['b', 'c'].map(id => interview(`hm-${id}`, id, 'open', 'HM_SCREEN', at, { type: EventType.INTERVIEW_SCHEDULED, ...opts }));

const productivity = (events: Event[], cands: Candidate[] = candidates, asOf: Date = ASOF) => {
  const report = measureRecruiterProductivity({
    users: USERS, config: CONFIG, complexityScores: new Map(), asOf, filters: RANGE_NOW,
    requisitions: [openReq], candidates: cands, events,
  });
  const pt = report.rows.find(r => r.key === 'rec-1')!.screenPassThrough;
  return { maturityDays: report.maturityDays, matured: pt.matured, advanced: pt.advanced, missed: pt.missedIds.length, pending: pt.pending };
};

const recruiterPage = (events: Event[], cands: Candidate[] = candidates) => {
  const summaries = calculateRecruiterSummaries([openReq], cands, events, [], USERS, RANGE_NOW, CONFIG, new Map(), new Map());
  const y = summaries.find(s => s.recruiterId === 'rec-1')!.executionVolume.screenYield!;
  return { maturityDays: y.maturityDays, matured: y.matured, advanced: y.advanced, missed: y.missedScreens!.length, pending: y.pending };
};

const JUDGED = { maturityDays: 2, matured: 3, advanced: 1, missed: 2, pending: 0 };

describe('screen maturity calibration: the Productivity page', () => {
  it('judges the three screens against a 2-day window', () => {
    expect(productivity(base)).toEqual(JUDGED);
  });

  it('is not moved by future, lapsed or closed bookings', () => {
    expect(productivity([...base, ...bookings(sep(25))])).toEqual(JUDGED);
    // Past, never held: no scorecard, and the slot ended more than two days ago.
    expect(productivity([...base, ...bookings(sep(3), { interviewers: ['hm-1'] })])).toEqual(JUDGED);
    // The application closed before the slot (Greenhouse's cancellation trace).
    const closed = candidates.map(c => c.candidate_id === 'a' ? c : { ...c, disposition: CandidateDisposition.Rejected, rejected_at: sep(5) });
    expect(productivity([...base, ...bookings(sep(6), { interviewers: ['hm-1'] })], closed)).toEqual(productivity(base, closed));
    expect(productivity(base, closed)).toEqual(JUDGED);
  });

  it('is calibrated by a held booking and by a real stage move', () => {
    // b in HM screen on the 4th: times 1 and 3 days, median 2, window 4 days.
    const held = [...base, interview('hm-b', 'b', 'open', 'HM_SCREEN', sep(4), { type: EventType.INTERVIEW_SCHEDULED, interviewers: ['hm-1'] }), card('card-b', 'b', 'open', sep(4, 12), 'hm-1')];
    const CALIBRATED = { maturityDays: 4, matured: 3, advanced: 2, missed: 1, pending: 0 };
    expect(productivity(held)).toEqual(CALIBRATED);
    expect(productivity([...base, moved('move-b', 'b', 'open', 'HM_SCREEN', sep(4))])).toEqual(CALIBRATED);
  });

  it('ignores a transition dated after the clock', () => {
    expect(productivity([...base, moved('move-b', 'b', 'open', 'HM_SCREEN', sep(25))])).toEqual(JUDGED);
  });

  it('works the window out again for another clock on the same events', () => {
    const events = [...base, moved('move-b', 'b', 'open', 'HM_SCREEN', sep(12))];
    expect(productivity(events).maturityDays).toBe(2);
    // On the 15th b's move has happened: times 1 and 11 days, median 6, window 12 days.
    expect(productivity(events, candidates, sep(15)).maturityDays).toBe(12);
    // A clock set back reads only what had happened by then.
    expect(productivity(events).maturityDays).toBe(2);
  });

  it('stays uncalibrated (null), never a number, when nothing has happened', () => {
    const r = productivity([...screens, ...bookings(sep(25))]);
    expect(r.maturityDays).toBeNull();
    expect(r.pending).toBe(3);
  });
});

describe('screen maturity calibration: the Recruiter page', () => {
  beforeEach(() => {
    jest.useFakeTimers('modern');
    jest.setSystemTime(ASOF);
  });
  afterEach(() => jest.useRealTimers());

  it('judges the three screens against a 2-day window', () => {
    expect(recruiterPage(base)).toEqual(JUDGED);
  });

  it('is not moved by future, lapsed or closed bookings', () => {
    expect(recruiterPage([...base, ...bookings(sep(25))])).toEqual(JUDGED);
    expect(recruiterPage([...base, ...bookings(sep(3), { interviewers: ['hm-1'] })])).toEqual(JUDGED);
    const closed = candidates.map(c => c.candidate_id === 'a' ? c : { ...c, disposition: CandidateDisposition.Rejected, rejected_at: sep(5) });
    expect(recruiterPage([...base, ...bookings(sep(6), { interviewers: ['hm-1'] })], closed)).toEqual(recruiterPage(base, closed));
  });

  it('is calibrated by a held booking and by a real stage move', () => {
    const held = [...base, interview('hm-b', 'b', 'open', 'HM_SCREEN', sep(4), { type: EventType.INTERVIEW_SCHEDULED, interviewers: ['hm-1'] }), card('card-b', 'b', 'open', sep(4, 12), 'hm-1')];
    const CALIBRATED = { maturityDays: 4, matured: 3, advanced: 2, missed: 1, pending: 0 };
    expect(recruiterPage(held)).toEqual(CALIBRATED);
    expect(recruiterPage([...base, moved('move-b', 'b', 'open', 'HM_SCREEN', sep(4))])).toEqual(CALIBRATED);
  });

  it('ignores a transition dated after the clock', () => {
    expect(recruiterPage([...base, moved('move-b', 'b', 'open', 'HM_SCREEN', sep(25))])).toEqual(JUDGED);
  });
});
