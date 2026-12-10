/**
 * The Recruiter page judges screens at one clock: the held bookings, the
 * maturity window and each screen's age all read the same instant. Screen
 * yield used to take a fresh `new Date()` of its own, so a screen whose
 * window ended between the clock the held set and window were worked out at
 * and the later instant the yield ran was judged against a window from one
 * moment and an age from another.
 *
 * Three screens on 1 September at 10:00. a moves to HM screen on the 2nd
 * (24 h), so the window is 48 h and every screen's boundary is 3 September at
 * 10:00. By then b's move (11:00 on the 3rd) has not happened. Read at a later
 * clock it counts, and the window moves.
 */
import {
  calculateExecutionVolumeMetrics,
  calculateRecruiterSummaries,
  calculateRecruiterSummary,
  buildEventIndex,
  heldBookingsOf,
  screenYieldClockFor,
} from '../metricsEngine';
import { req, cand, interview, moved, CONFIG, USERS, ASOF, sep, RANGE_NOW } from '../__fixtures__/productivityFixtures';
import { EventType, type Event } from '../../types/entities';

const openReq = req({ req_id: 'open', recruiter_id: 'rec-1' });
const screens = ['a', 'b', 'c'].map(id => interview(`s-${id}`, id, 'open', 'SCREEN', sep(1), { interviewers: ['rec-1'] }));
const events: Event[] = [
  ...screens,
  moved('move-a', 'a', 'open', 'HM_SCREEN', sep(2)),
  moved('move-b', 'b', 'open', 'HM_SCREEN', sep(3, 11)),
];
const candidates = ['a', 'b', 'c'].map(id => cand({ candidate_id: id, req_id: 'open' }));
const BOUNDARY = sep(3, 10);
const JUST_BEFORE = sep(3, 9);

const tally = (y: { maturityDays: number | null; matured: number; advanced: number; pending: number; missedScreens?: unknown[] }) =>
  ({ maturityDays: y.maturityDays, matured: y.matured, advanced: y.advanced, missed: y.missedScreens!.length, pending: y.pending });

const recruiterPage = (asOf?: Date) => {
  const clock = asOf ? screenYieldClockFor(events, candidates, CONFIG, asOf) : undefined;
  const rows = calculateRecruiterSummaries([openReq], candidates, events, [], USERS, RANGE_NOW, CONFIG, new Map(), new Map(), undefined, undefined, clock);
  return tally(rows.find(s => s.recruiterId === 'rec-1')!.executionVolume.screenYield!);
};

describe('screen yield reads one clock', () => {
  // The machine's clock is later than every clock under test, as it is when
  // a report is read after it was worked out.
  beforeEach(() => {
    jest.useFakeTimers('modern');
    jest.setSystemTime(ASOF);
  });
  afterEach(() => jest.useRealTimers());

  it('works the window out at the clock it is given', () => {
    const atBoundary = screenYieldClockFor(events, candidates, CONFIG, BOUNDARY);
    expect(atBoundary.asOf).toBe(BOUNDARY);
    expect(atBoundary.screenMaturityHours).toBe(48);
    // On the 9th b has moved too (49 h): median 36.5 h, window 73 h.
    expect(screenYieldClockFor(events, candidates, CONFIG, ASOF).screenMaturityHours).toBe(73);
  });

  it('judges a screen whose window ends exactly at the clock, with only what had happened by then', () => {
    // a advanced; b's move had not happened at the clock, so b and c missed.
    expect(recruiterPage(BOUNDARY)).toEqual({ maturityDays: 2, matured: 3, advanced: 1, missed: 2, pending: 0 });
  });

  it('keeps the same screens pending an hour before, rather than ageing them at the machine clock', () => {
    expect(recruiterPage(JUST_BEFORE)).toEqual({ maturityDays: 2, matured: 0, advanced: 0, missed: 0, pending: 3 });
  });

  it('gives the same answer with no clock passed when now is that instant', () => {
    jest.setSystemTime(BOUNDARY);
    expect(recruiterPage()).toEqual(recruiterPage(BOUNDARY));
    jest.setSystemTime(JUST_BEFORE);
    expect(recruiterPage()).toEqual(recruiterPage(JUST_BEFORE));
  });

  it('keeps held bookings a set of bookings: a scorecard with no booking joins neither the set nor the window', () => {
    // d's booked screen took a card (held). e was never booked; the card is
    // the only record of e's screen (a recorded sitting on every held
    // surface) and it is a scorecard event, not a booking.
    const booked = interview('b-d', 'd', 'open', 'SCREEN', sep(1), { type: EventType.INTERVIEW_SCHEDULED, interviewers: ['rec-1'], step: 9 });
    const dCard: Event = {
      event_id: 'card-d', candidate_id: 'd', req_id: 'open', event_type: EventType.FEEDBACK_SUBMITTED, from_stage: null, to_stage: 'SCREEN',
      actor_user_id: 'rec-1', event_at: sep(1, 11), metadata_json: JSON.stringify({ interviewer_id: 'rec-1', gh_interview_id: 9 }),
    };
    const eCard: Event = {
      event_id: 'card-e', candidate_id: 'e', req_id: 'open', event_type: EventType.FEEDBACK_SUBMITTED, from_stage: null, to_stage: 'SCREEN',
      actor_user_id: 'rec-1', event_at: sep(2, 15),
      metadata_json: JSON.stringify({ interviewer_id: 'rec-1', gh_interview_id: 9, interview_name: 'Recruiter Screen', interviewed_at: sep(2, 12).toISOString() }),
    };
    const all = [...events, booked, dCard, eCard];
    const people = [...candidates, cand({ candidate_id: 'd', req_id: 'open' }), cand({ candidate_id: 'e', req_id: 'open' })];
    const held = heldBookingsOf(all, people, BOUNDARY);
    expect([...held].map(e => e.event_id)).toEqual(['b-d']);
    expect(held.has(eCard)).toBe(false);
    // The window is what the bookings alone give: 48 h at the boundary.
    expect(screenYieldClockFor(all, people, CONFIG, BOUNDARY).screenMaturityHours).toBe(screenYieldClockFor(events, candidates, CONFIG, BOUNDARY).screenMaturityHours);
    expect(screenYieldClockFor(all, people, CONFIG, BOUNDARY).screenMaturityHours).toBe(48);
  });

  it('threads the clock through one recruiter and execution volume', () => {
    const idx = buildEventIndex(events);
    const clock = screenYieldClockFor(events, candidates, CONFIG, BOUNDARY);
    const one = calculateRecruiterSummary(
      'rec-1', [openReq], candidates, events, [], USERS, RANGE_NOW, CONFIG, new Map(), new Map(), idx,
      undefined, undefined, clock.screenMaturityHours, undefined, undefined, undefined, BOUNDARY
    );
    // No held set given: it is worked out at the clock passed.
    expect(tally(one.executionVolume.screenYield!)).toEqual(recruiterPage(BOUNDARY));

    const volume = (asOf?: Date) => tally(calculateExecutionVolumeMetrics(
      events, [openReq], 'rec-1', RANGE_NOW, CONFIG, idx, undefined, undefined,
      clock.screenMaturityHours, undefined, clock.heldBookings, asOf
    ).screenYield!);
    expect(volume(BOUNDARY)).toEqual({ maturityDays: 2, matured: 3, advanced: 1, missed: 2, pending: 0 });
    expect(volume(JUST_BEFORE).pending).toBe(3);
    // Omitted, the clock is now (the 9th): b's later move then counts.
    expect(volume().advanced).toBe(2);
  });
});
