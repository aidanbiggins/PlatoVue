/**
 * Interview reschedules: cancelled bookings are never held, a rebooking is one
 * interview with its cancelled booking, the rate's denominator is every
 * interview booked in the week, weeks before tracking began are unknown (not
 * 0), and the breakdowns name who scheduled, sat and owned each interview.
 */
import { addWeeks, startOfWeek } from 'date-fns';
import { EventType, type Event, type Requisition, type User } from '../../types';
import { RESCHEDULE_MOVES_TRACKED_SINCE, buildInterviewCalendar, classifyInterviewSittings, interviewStatusLabel, isCancelledBooking } from '../interviewCalendarService';
import { buildRescheduleReport } from '../rescheduleReportService';
import { computeInterviewerLoad } from '../interviewerLoadService';
import { rescheduleEvidenceRow } from '../evidenceRows';

const NOW = new Date(2026, 9, 7, 12); // Wed Oct 7 2026, noon local
const at = (month: number, day: number, hour: number) => new Date(2026, month - 1, day, hour);

let seq = 0;
interface Opts {
  id?: string; candidate?: string; req?: string; stage?: string; kit?: string; start: Date; interviewers?: string[];
  step?: number; reschedules?: number; actor?: string; cancelledAt?: string; rebookedFrom?: string; firstStartedAt?: string;
  movedAfterDecline?: boolean; inherited?: number; declineTracked?: number; rebookedAfterDecline?: boolean;
}
function booking(type: EventType, o: Opts): Event {
  const end = new Date(o.start.getTime() + 45 * 60000);
  return {
    event_id: o.id ?? `gh-evt-${++seq}-int-${seq}`,
    candidate_id: o.candidate ?? 'cand-1',
    req_id: o.req ?? 'req-1',
    event_type: type,
    from_stage: null,
    to_stage: o.stage ?? 'ONSITE',
    actor_user_id: o.actor ?? 'gh-recruiter-50',
    event_at: type === EventType.INTERVIEW_SCHEDULED ? o.start : end,
    metadata_json: JSON.stringify({
      interview_name: o.kit ?? 'Onsite Panel',
      gh_interview_id: o.step ?? 602,
      interviewer_ids: o.interviewers ?? ['gh-hm-1'],
      responses: {},
      reschedule_count: o.reschedules ?? 0,
      started_at: o.start.toISOString(),
      ended_at: end.toISOString(),
      duration_min: 45,
      ...(o.cancelledAt ? { cancelled_at: o.cancelledAt, gh_status: 'deleted' } : {}),
      ...(o.rebookedFrom ? { rebooked_from: o.rebookedFrom, inherited_reschedules: o.inherited ?? 1 } : {}),
      ...(o.firstStartedAt ? { first_started_at: o.firstStartedAt } : {}),
      ...(o.movedAfterDecline ? { moved_after_decline: true } : {}),
      ...(o.declineTracked != null ? { decline_tracked_moves: o.declineTracked } : {}),
      ...(o.rebookedAfterDecline ? { rebooked_after_decline: true } : {}),
    }),
  } as Event;
}
function scorecard(o: { candidate?: string; interviewer: string; step?: number; at: Date }): Event {
  return {
    event_id: `card-${++seq}`, candidate_id: o.candidate ?? 'cand-1', req_id: 'req-1', event_type: EventType.FEEDBACK_SUBMITTED,
    from_stage: null, to_stage: 'ONSITE', actor_user_id: o.interviewer, event_at: o.at,
    metadata_json: JSON.stringify({ interviewer_id: o.interviewer, gh_interview_id: o.step ?? 602, overall_recommendation: 'yes' }),
  } as Event;
}

const REQS = [
  { req_id: 'req-1', req_title: 'Platform Engineer', req_number: 'JR1', recruiter_id: 'gh-recruiter-7', hiring_manager_id: 'gh-hm-9', status: 'Open' },
  { req_id: 'req-2', req_title: 'Data Analyst', req_number: 'JR2', recruiter_id: 'gh-recruiter-8', hiring_manager_id: 'gh-hm-9', status: 'Open' },
] as unknown as Requisition[];
const USERS = [
  { user_id: 'gh-recruiter-50', name: 'Sigrid Coordinator' },
  { user_id: 'gh-recruiter-51', name: 'Ingrid Coordinator' },
  { user_id: 'gh-recruiter-7', name: 'Rita Recruiter' },
  { user_id: 'gh-hm-1', name: 'Ada Lovelace' },
  { user_id: 'gh-hm-2', name: 'Grace Hopper' },
] as unknown as User[];

function report(events: Event[], period = { start: at(9, 1, 0), end: NOW }, rebooksTrackedSince: Date | null = null) {
  const { sittings } = classifyInterviewSittings(events, () => undefined, NOW);
  return buildRescheduleReport({ sittings, requisitions: REQS, users: USERS, atsCandidateIdOf: () => null, period, now: NOW, rebooksTrackedSince });
}

describe('cancelled bookings on the calendar', () => {
  it('a cancelled booking is cancelled, never held, when no scorecard says otherwise', () => {
    const cancelled = booking(EventType.INTERVIEW_SCHEDULED, { start: at(9, 21, 10), cancelledAt: '2026-09-22T00:00:00Z' });
    expect(isCancelledBooking(cancelled)).toBe(true);
    // Cards that are not this booking's: filed before it started, for another step, by someone off its panel.
    const notIts = [
      scorecard({ interviewer: 'gh-hm-1', at: at(9, 21, 9) }),
      scorecard({ interviewer: 'gh-hm-1', step: 601, at: at(9, 21, 15) }),
      scorecard({ interviewer: 'gh-hm-2', at: at(9, 21, 15) }),
    ];
    const cal = buildInterviewCalendar({ requisitions: REQS, candidates: [], events: [cancelled, ...notIts], users: USERS, now: NOW });
    const row = cal.interviews.find(iv => iv.eventId === cancelled.event_id)!;
    expect(row.status).toBe('cancelled');
    expect(interviewStatusLabel(row, NOW)).toBe('Cancelled in Greenhouse');
    // Those cards are the only record of their interviews: each stands as a recorded sitting of its own.
    expect(cal.interviews.filter(iv => iv.status === 'recorded')).toHaveLength(3);
  });

  it('a scorecard no other sitting can take says a cancelled booking was held: held, with the conflict in its label', () => {
    // The production shape: the only sitting of its step, and someone on its panel filed a card for that step after it.
    const cancelled = booking(EventType.INTERVIEW_SCHEDULED, { start: at(9, 24, 17), cancelledAt: '2026-09-25T00:00:00Z' });
    const card = scorecard({ interviewer: 'gh-hm-1', at: at(9, 25, 17) });
    const { sittings } = classifyInterviewSittings([cancelled, card], () => undefined, NOW);
    expect(sittings[0].status).toBe('held');
    expect(sittings[0].scorecards?.get('gh-hm-1')?.eventId).toBe(card.event_id);
    const cal = buildInterviewCalendar({ requisitions: REQS, candidates: [], events: [cancelled, card], users: USERS, now: NOW });
    expect(cal.interviews[0].status).toBe('held');
    expect(cal.interviews[0].cancelledAt).not.toBeNull();
    expect(interviewStatusLabel(cal.interviews[0], NOW)).toBe('Held · a scorecard was filed, though Greenhouse shows it cancelled');
    // Not when another sitting of the step takes the card: the cancelled booking stays cancelled.
    const held = booking(EventType.INTERVIEW_COMPLETED, { start: at(9, 25, 10) });
    const both = classifyInterviewSittings([cancelled, held, card], () => undefined, NOW).sittings;
    expect(both.find(x => x.event.event_id === cancelled.event_id)!.status).toBe('cancelled');
    expect(both.find(x => x.event.event_id === held.event_id)!.scorecards?.get('gh-hm-1')?.eventId).toBe(card.event_id);
  });

  it('the scorecard goes to the rebooking that was held, not the cancelled booking', () => {
    const cancelled = booking(EventType.INTERVIEW_SCHEDULED, { id: 'gh-evt-1-int-10', start: at(9, 21, 10), cancelledAt: '2026-09-20T00:00:00Z' });
    const rebooked = booking(EventType.INTERVIEW_SCHEDULED, { id: 'gh-evt-1-int-11', start: at(9, 23, 10), rebookedFrom: 'gh-evt-1-int-10', reschedules: 1 });
    const cal = buildInterviewCalendar({ requisitions: REQS, candidates: [], events: [cancelled, rebooked, scorecard({ interviewer: 'gh-hm-1', at: at(9, 23, 15) })], users: USERS, now: NOW });
    const byId = new Map(cal.interviews.map(i => [i.eventId, i]));
    expect(byId.get('gh-evt-1-int-10')!.status).toBe('cancelled');
    expect(byId.get('gh-evt-1-int-11')!.status).toBe('held');
    expect(byId.get('gh-evt-1-int-11')!.reschedule).toMatchObject({ count: 1, rebookedFrom: 'gh-evt-1-int-10' });
  });

  it('a cancelled future booking is not booked load on the Interviewers page', () => {
    const future = booking(EventType.INTERVIEW_SCHEDULED, { start: at(10, 9, 10), cancelledAt: '2026-10-06T00:00:00Z' });
    const live = booking(EventType.INTERVIEW_SCHEDULED, { start: at(10, 9, 14), candidate: 'cand-2' });
    const load = computeInterviewerLoad({ requisitions: REQS, candidates: [], events: [future, live], users: USERS, now: NOW });
    expect(load.ledger.filter(r => r.status === 'upcoming').map(r => r.eventId)).toEqual([live.event_id]);
  });
});

describe('reschedule report', () => {
  it('rate = moved or rebooked ÷ booked, with a rebooking and its cancelled booking counted once', () => {
    const wk = startOfWeek(at(9, 23, 0));
    const events = [
      booking(EventType.INTERVIEW_COMPLETED, { start: at(9, 22, 10), candidate: 'a', reschedules: 2, firstStartedAt: at(9, 18, 10).toISOString() }),
      booking(EventType.INTERVIEW_COMPLETED, { start: at(9, 22, 14), candidate: 'b' }),
      booking(EventType.INTERVIEW_SCHEDULED, { id: 'gh-evt-3-int-10', start: at(9, 21, 9), candidate: 'c', cancelledAt: '2026-09-20T00:00:00Z' }),
      booking(EventType.INTERVIEW_COMPLETED, { id: 'gh-evt-3-int-11', start: at(9, 24, 9), candidate: 'c', reschedules: 1, rebookedFrom: 'gh-evt-3-int-10', actor: 'gh-recruiter-51' }),
      booking(EventType.INTERVIEW_SCHEDULED, { start: at(9, 24, 15), candidate: 'd', cancelledAt: '2026-09-23T00:00:00Z' }),
    ];
    const r = report(events, { start: at(9, 1, 0), end: NOW }, new Date('2026-09-20T00:00:00Z'));
    // a (moved twice), b, c (rebooked; its cancelled booking folded in), d (cancelled outright)
    expect(r.totals).toMatchObject({ booked: 4, rescheduled: 2, moves: 3, rebooked: 1 });
    expect(r.totals.rate).toBeCloseTo(0.5);
    const week = r.weeks.find(w => w.weekStart.getTime() === wk.getTime())!;
    expect(week).toMatchObject({ tracked: true, booked: 4, rescheduled: 2, rate: 0.5, moves: 3, rebooked: 1 });
    const c = r.items.find(i => i.candidateId === 'c')!;
    expect(c).toMatchObject({ rebooked: true, moves: 1, scheduledByName: 'Ingrid Coordinator' });
    expect(c.originalStartedAt).toEqual(at(9, 21, 9));
    expect(r.items.find(i => i.candidateId === 'a')!.originalStartedAt).toEqual(at(9, 18, 10));
  });

  it('two held sittings of one step are two interviews, neither rescheduled', () => {
    const r = report([
      booking(EventType.INTERVIEW_COMPLETED, { start: at(9, 22, 10) }),
      booking(EventType.INTERVIEW_COMPLETED, { start: at(9, 23, 10) }),
    ]);
    expect(r.totals).toMatchObject({ booked: 2, rescheduled: 0, rate: 0 });
  });

  it('weeks before moves were tracked are unknown, never 0, and stay out of every breakdown', () => {
    const early = booking(EventType.INTERVIEW_COMPLETED, { start: at(9, 2, 10), candidate: 'x' });
    const late = booking(EventType.INTERVIEW_COMPLETED, { start: at(9, 29, 10), candidate: 'y', reschedules: 1 });
    const r = report([early, late]);
    expect(r.movesTrackedSince).toEqual(RESCHEDULE_MOVES_TRACKED_SINCE);
    const sinceWeek = startOfWeek(RESCHEDULE_MOVES_TRACKED_SINCE);
    expect(r.firstTrackedWeek).toEqual(sinceWeek.getTime() === RESCHEDULE_MOVES_TRACKED_SINCE.getTime() ? sinceWeek : addWeeks(sinceWeek, 1));
    const untracked = r.weeks.filter(w => !w.tracked);
    expect(untracked.length).toBeGreaterThan(0);
    for (const w of untracked) expect([w.rescheduled, w.rate, w.moves, w.rebooked]).toEqual([null, null, null, null]);
    expect(r.untracked).toBe(1);
    expect(r.totals).toMatchObject({ booked: 1, rescheduled: 1 });
    expect(r.by.scheduler.reduce((s, b) => s + b.booked, 0)).toBe(1);
  });

  it('rebookings are not tracked until a cancellation has been seen', () => {
    expect(report([booking(EventType.INTERVIEW_COMPLETED, { start: at(9, 22, 10) })]).rebooksTrackedSince).toBeNull();
  });

  it('breaks down by scheduled by, interviewer, recruiter, interview and role, carrying the ids it counted', () => {
    const events = [
      booking(EventType.INTERVIEW_COMPLETED, { start: at(9, 22, 10), candidate: 'a', reschedules: 1, interviewers: ['gh-hm-1', 'gh-hm-2'], movedAfterDecline: true }),
      booking(EventType.INTERVIEW_COMPLETED, { start: at(9, 22, 14), candidate: 'b', actor: 'gh-recruiter-51', req: 'req-2', kit: 'Case Study', step: 603 }),
      booking(EventType.INTERVIEW_COMPLETED, { start: at(9, 22, 16), candidate: 'c', actor: 'gh-recruiter-unknown' }),
    ];
    const r = report(events);
    expect(r.by.scheduler.map(b => [b.label, b.booked, b.rescheduled])).toEqual([
      ['Sigrid Coordinator', 1, 1], ['Ingrid Coordinator', 1, 0], ['Not recorded', 1, 0],
    ]);
    expect(r.by.interviewer.find(b => b.key === 'gh-hm-2')).toMatchObject({ booked: 1, rescheduled: 1, afterDecline: 1 });
    expect(r.by.recruiter.map(b => b.label).sort()).toEqual(['Name not recorded', 'Rita Recruiter']);
    expect(r.by.step.map(b => b.label).sort()).toEqual(['Case Study', 'Onsite Panel']);
    expect(r.by.role.find(b => b.key === 'req-2')).toMatchObject({ label: 'Data Analyst', booked: 1 });
    for (const b of r.by.scheduler) expect(b.eventIds).toHaveLength(b.booked);
  });

  it('feeds the Interviewers table column with the same count', () => {
    const events = [
      booking(EventType.INTERVIEW_COMPLETED, { start: at(9, 22, 10), candidate: 'a', reschedules: 1 }),
      booking(EventType.INTERVIEW_COMPLETED, { start: at(9, 23, 10), candidate: 'b' }),
    ];
    const load = computeInterviewerLoad({ requisitions: REQS, candidates: [], events, users: USERS, now: NOW, filters: { dateRange: { startDate: at(9, 1, 0), endDate: NOW } } as never });
    expect(load.reschedules.totals).toMatchObject({ booked: 2, rescheduled: 1 });
    expect(load.interviewers.find(r => r.interviewerId === 'gh-hm-1')!.reliability.rescheduled).toBe(1);
  });

  it('after a decline is unknown (null, never 0) while a moved interview has a move counted before declines were recorded', () => {
    const untrackedMove = booking(EventType.INTERVIEW_COMPLETED, { start: at(9, 22, 10), candidate: 'a', reschedules: 1 });
    const trackedMove = booking(EventType.INTERVIEW_COMPLETED, { start: at(9, 22, 14), candidate: 'b', reschedules: 1, declineTracked: 1 });
    const notMoved = booking(EventType.INTERVIEW_COMPLETED, { start: at(9, 22, 16), candidate: 'c' });
    const mixed = report([untrackedMove, trackedMove, notMoved]);
    expect(mixed.items.map(i => [i.candidateId, i.afterDecline])).toEqual([['a', null], ['b', false], ['c', false]]);
    expect(mixed.totals).toMatchObject({ rescheduled: 2, afterDecline: null, afterDeclineUnknown: 1 });
    // A recorded decline is a fact even beside unknown moves, but the count stays unknown.
    const declined = booking(EventType.INTERVIEW_COMPLETED, { start: at(9, 23, 10), candidate: 'd', reschedules: 2, declineTracked: 1, movedAfterDecline: true });
    expect(report([untrackedMove, declined]).items.find(i => i.candidateId === 'd')!.afterDecline).toBe(true);
    expect(report([untrackedMove, declined]).totals.afterDecline).toBeNull();
    // Every move recorded: a number.
    expect(report([trackedMove, declined, notMoved]).totals).toMatchObject({ afterDecline: 1, afterDeclineUnknown: 0 });
  });

  it('a rebooking\'s inherited moves take the replaced booking\'s decline answer', () => {
    const prev = (tracked?: number) => booking(EventType.INTERVIEW_SCHEDULED, { id: 'gh-evt-7-int-1', candidate: 'e', start: at(9, 21, 9), reschedules: 1, cancelledAt: '2026-09-20T00:00:00Z', declineTracked: tracked });
    const next = booking(EventType.INTERVIEW_COMPLETED, { id: 'gh-evt-7-int-2', candidate: 'e', start: at(9, 24, 9), reschedules: 2, rebookedFrom: 'gh-evt-7-int-1', inherited: 2 });
    expect(report([prev(), next]).items.map(i => i.afterDecline)).toEqual([null]);
    expect(report([prev(1), next]).items.map(i => i.afterDecline)).toEqual([false]);
    const declinedRebook = booking(EventType.INTERVIEW_COMPLETED, { id: 'gh-evt-7-int-2', candidate: 'e', start: at(9, 24, 9), reschedules: 2, rebookedFrom: 'gh-evt-7-int-1', inherited: 2, rebookedAfterDecline: true });
    expect(report([prev(), declinedRebook]).items.map(i => i.afterDecline)).toEqual([true]);
  });

  it('a cancelled booking a scorecard says was held is its own interview, never folded into a rebooking', () => {
    const cancelled = booking(EventType.INTERVIEW_SCHEDULED, { id: 'gh-evt-8-int-1', candidate: 'f', start: at(9, 22, 10), cancelledAt: '2026-09-23T00:00:00Z' });
    const rebook = booking(EventType.INTERVIEW_SCHEDULED, { id: 'gh-evt-8-int-2', candidate: 'f', start: at(10, 9, 10), rebookedFrom: 'gh-evt-8-int-1', reschedules: 1 });
    const card = scorecard({ candidate: 'f', interviewer: 'gh-hm-1', at: at(9, 23, 10) });
    const r = report([cancelled, rebook, card], { start: at(9, 1, 0), end: at(10, 30, 0) });
    expect(r.items.find(i => i.eventId === 'gh-evt-8-int-1')).toMatchObject({ status: 'held' });
    // Without the card it is folded in.
    expect(report([cancelled, rebook], { start: at(9, 1, 0), end: at(10, 30, 0) }).items.map(i => i.eventId)).not.toContain('gh-evt-8-int-1');
  });

  it('evidence rows carry the step, the times, the moves and who scheduled it', () => {
    const r = report([booking(EventType.INTERVIEW_COMPLETED, { start: at(9, 22, 10), reschedules: 2, firstStartedAt: at(9, 18, 10).toISOString(), movedAfterDecline: true })]);
    const i = r.items[0];
    const row = rescheduleEvidenceRow({ ...i, stageLabel: 'Onsite', statusLabel: 'Completed' });
    expect(row.at).toEqual(at(9, 22, 10));
    expect(row.interview).toMatchObject({ kits: ['Onsite Panel'], scheduledBy: 'Sigrid Coordinator', interviewers: ['Ada Lovelace'], reschedule: { moves: 2, rebooked: false, afterDecline: true } });
    expect(row.interview!.reschedule!.originalStartedAt).toEqual(at(9, 18, 10));
  });
});
