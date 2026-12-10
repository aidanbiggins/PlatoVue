/**
 * The interview calendar's list: stages placed from the ATS record, booked
 * versus did-not-happen from the clock, experience counted from the year
 * before each interview, scorecards matched to the slot, and the block, flag
 * and filter arithmetic the page does over it.
 */
import { EventType, type Event, type Requisition, type User, type Candidate } from '../../types';
import {
  buildInterviewCalendar,
  groupVisits,
  interviewStatusLabel,
  interviewsInRange,
  slimInterviewCalendarInput,
  visitEvidenceRow,
  visitFlags,
  withLiveStatus,
  RECORDED_SITTING_LABEL,
  type CalendarInterview,
} from '../interviewCalendarService';
import { interviewSearchText, matchesCalendarFilters } from '../../components/v2/interview-calendar/calendarSearch';

const NOW = new Date(2026, 8, 28, 12); // Mon Sep 28 2026, noon local
const at = (month: number, day: number, hour: number, minute = 0) => new Date(2026, month - 1, day, hour, minute);

let seq = 0;
function interview(type: EventType, opts: { candidate?: string; req?: string; stage?: string | null; kit?: string; start: Date; minutes?: number | null; interviewers?: string[]; responses?: Record<string, string>; step?: number; reschedules?: number; actor?: string }): Event {
  const end = opts.minutes === null ? null : new Date(opts.start.getTime() + (opts.minutes ?? 45) * 60000);
  return {
    event_id: `evt-${++seq}`,
    candidate_id: opts.candidate ?? 'cand-1',
    req_id: opts.req ?? 'req-1',
    event_type: type,
    from_stage: null,
    to_stage: opts.stage === undefined ? 'ONSITE' : opts.stage,
    actor_user_id: opts.actor ?? 'gh-recruiter-9',
    event_at: end ?? opts.start,
    metadata_json: JSON.stringify({
      interview_name: opts.kit ?? 'Technical Interview',
      gh_interview_id: opts.step ?? 77,
      interviewer_ids: opts.interviewers ?? ['gh-hm-1'],
      responses: opts.responses ?? {},
      reschedule_count: opts.reschedules ?? 0,
      started_at: opts.start.toISOString(),
      ended_at: end ? end.toISOString() : null,
      duration_min: end ? opts.minutes ?? 45 : null,
    }),
  } as Event;
}

function scorecard(opts: { candidate?: string; interviewer: string; step?: number; at: Date; rec?: string; interviewed?: Date; kit?: string }): Event {
  return {
    event_id: `card-${++seq}`,
    candidate_id: opts.candidate ?? 'cand-1',
    req_id: 'req-1',
    event_type: EventType.FEEDBACK_SUBMITTED,
    from_stage: null,
    to_stage: 'ONSITE',
    actor_user_id: opts.interviewer,
    event_at: opts.at,
    metadata_json: JSON.stringify({
      interviewer_id: opts.interviewer,
      gh_interview_id: opts.step ?? 77,
      overall_recommendation: opts.rec ?? 'yes',
      ...(opts.interviewed ? { interviewed_at: opts.interviewed.toISOString() } : {}),
      ...(opts.kit ? { interview_name: opts.kit } : {}),
    }),
  } as Event;
}

const reqs = [
  { req_id: 'req-1', req_title: 'Platform Software Engineer', req_number: 'JR100', recruiter_id: 'gh-recruiter-5', hiring_manager_id: 'gh-hm-8' },
  { req_id: 'req-2', req_title: 'Field Technician', req_number: null, recruiter_id: 'gh-recruiter-6', hiring_manager_id: null },
] as unknown as Requisition[];
const users = [
  { user_id: 'gh-hm-1', name: 'Ada Lovelace' },
  { user_id: 'gh-hm-2', name: 'Grace Hopper' },
  { user_id: 'gh-recruiter-5', name: 'Rita Recruiter' },
  { user_id: 'gh-hm-8', name: 'Hank Manager' },
  { user_id: 'gh-recruiter-9', name: 'Cody Coordinator' },
] as unknown as User[];
const candidates = [{ candidate_id: 'cand-1', ats_candidate_id: '555', req_id: 'req-1', disposition: 'Active' }, { candidate_id: 'cand-2', ats_candidate_id: null, req_id: 'req-2', disposition: 'Active' }] as unknown as Candidate[];

const build = (events: Event[]) => buildInterviewCalendar({ requisitions: reqs, candidates, events, users, now: NOW });

describe('buildInterviewCalendar', () => {
  it('places each interview on its stage, with the role, owners and organiser', () => {
    const data = build([
      interview(EventType.SCREEN_COMPLETED, { stage: 'SCREEN', kit: 'Recruiter Screen', start: at(9, 21, 9) }),
      interview(EventType.INTERVIEW_COMPLETED, { stage: 'HM_SCREEN', start: at(9, 22, 10) }),
      interview(EventType.INTERVIEW_SCHEDULED, { stage: 'FINAL', start: at(9, 30, 14) }),
    ]);
    expect(data.interviews.map(iv => iv.stage)).toEqual(['SCREEN', 'HM_SCREEN', 'FINAL']);
    const first = data.interviews[0];
    expect(first).toMatchObject({ reqTitle: 'Platform Software Engineer', reqNumber: 'JR100', recruiterName: 'Rita Recruiter', hiringManagerName: 'Hank Manager', scheduledByName: 'Cody Coordinator', scheduledById: 'gh-recruiter-9', atsCandidateId: '555' });
    expect(first.durationMin).toBe(45);
  });

  it('keeps no organiser id when the ATS recorded none', () => {
    const data = build([interview(EventType.SCREEN_COMPLETED, { stage: 'SCREEN', kit: 'Recruiter Screen', start: at(9, 21, 9), actor: '' })]);
    expect(data.interviews[0]).toMatchObject({ scheduledById: null, scheduledByName: null });
  });

  it('counts, and does not show, an interview with no stage it can place', () => {
    const data = build([interview(EventType.INTERVIEW_COMPLETED, { stage: null, start: at(9, 22, 10) })]);
    expect(data.interviews).toHaveLength(0);
    expect(data.unplaced).toBe(1);
  });

  it('keeps a booked interview booked until its end is 48 hours gone, then says it did not happen', () => {
    const data = build([
      interview(EventType.INTERVIEW_SCHEDULED, { start: at(9, 29, 10) }),
      interview(EventType.INTERVIEW_SCHEDULED, { start: at(9, 27, 10) }),
      interview(EventType.INTERVIEW_SCHEDULED, { start: at(9, 24, 10) }),
    ]);
    expect(data.interviews.map(iv => iv.status)).toEqual(['lapsed', 'booked', 'booked']);
  });

  it('never invents an end: no recorded end means no end and no length', () => {
    const [iv] = build([interview(EventType.INTERVIEW_SCHEDULED, { start: at(9, 30, 10), minutes: null })]).interviews;
    expect(iv.endedAt).toBeNull();
    expect(iv.durationMin).toBeNull();
  });

  it('counts experience from completed interviews of the same name in the year before, not after', () => {
    const history = [
      interview(EventType.INTERVIEW_COMPLETED, { candidate: 'c-a', kit: 'Technical Interview', start: at(3, 2, 10), interviewers: ['gh-hm-1'] }),
      interview(EventType.INTERVIEW_COMPLETED, { candidate: 'c-b', kit: 'technical interview ', start: at(6, 2, 10), interviewers: ['gh-hm-1'] }),
      interview(EventType.INTERVIEW_COMPLETED, { candidate: 'c-c', kit: 'Technical Interview', start: at(8, 2, 10), interviewers: ['gh-hm-1', 'gh-hm-2'] }),
      interview(EventType.INTERVIEW_COMPLETED, { candidate: 'c-d', kit: 'Culture Chat', start: at(8, 3, 10), interviewers: ['gh-hm-2'] }),
      // Booked, and after the interview below: neither counts.
      interview(EventType.INTERVIEW_SCHEDULED, { candidate: 'c-e', kit: 'Technical Interview', start: at(10, 1, 10), interviewers: ['gh-hm-2'] }),
      // The loaded history reaches back further than the year being counted.
      interview(EventType.INTERVIEW_COMPLETED, { candidate: 'c-z', kit: 'Other', start: new Date(2025, 0, 10, 10), interviewers: ['gh-hm-9'] }),
    ];
    const target = interview(EventType.INTERVIEW_SCHEDULED, { kit: 'Technical Interview', start: at(9, 30, 10), interviewers: ['gh-hm-1', 'gh-hm-2', 'gh-hm-3'] });
    const data = build([...history, target]);
    const iv = data.interviews.find(x => x.eventId === target.event_id)!;
    const [ada, grace, stranger] = iv.interviewers;
    expect(ada).toMatchObject({ name: 'Ada Lovelace', kitCount: 3, windowCount: 3, experienced: true });
    expect(grace).toMatchObject({ kitCount: 1, windowCount: 2, experienced: false });
    expect(stranger).toMatchObject({ name: null, kitCount: 0, windowCount: 0, experienced: false });
    expect(data.countsFrom).toEqual(new Date(2025, 0, 10, 10));
    expect([ada, grace, stranger].every(p => !p.partial)).toBe(true);
  });

  it('marks counts partial where the year reaches past the data window, and never calls that panel new', () => {
    // Loaded history reaches back to March, but the window's cutoff is June:
    // before June only candidates still in play were kept.
    const history = [interview(EventType.INTERVIEW_COMPLETED, { candidate: 'c-a', start: at(3, 1, 10), interviewers: ['gh-hm-1'] })];
    const target = interview(EventType.INTERVIEW_SCHEDULED, { start: at(9, 30, 10), interviewers: ['gh-hm-1'] });
    const data = buildInterviewCalendar({ requisitions: reqs, candidates, events: [...history, target], users, now: NOW, historyCutoff: new Date(2026, 5, 1) });
    const iv = data.interviews.find(x => x.eventId === target.event_id)!;
    expect(data.countsFrom).toEqual(new Date(2026, 5, 1));
    expect(iv.interviewers[0]).toMatchObject({ kitCount: 1, experienced: false, partial: true });
    expect(visitFlags({ interviews: [iv] }, NOW, data.config).inexperienced).toBe(0);
  });

  it('drops experience older than the window', () => {
    const old = interview(EventType.INTERVIEW_COMPLETED, { candidate: 'c-a', start: new Date(2025, 5, 1, 10) });
    const target = interview(EventType.INTERVIEW_SCHEDULED, { start: at(9, 30, 10) });
    const data = buildInterviewCalendar({ requisitions: reqs, candidates, events: [old, target], users, now: NOW, weeksBack: 80 });
    expect(data.interviews.find(x => x.eventId === target.event_id)!.interviewers[0].kitCount).toBe(0);
  });

  it('matches a scorecard to the interviewer and the interview step, the earliest after the slot', () => {
    const iv = interview(EventType.INTERVIEW_COMPLETED, { start: at(9, 22, 10), interviewers: ['gh-hm-1', 'gh-hm-2'], step: 77 });
    const data = build([
      iv,
      scorecard({ interviewer: 'gh-hm-1', step: 77, at: at(9, 22, 15), rec: 'strong_yes' }),
      scorecard({ interviewer: 'gh-hm-1', step: 77, at: at(9, 23, 9), rec: 'no' }),
      scorecard({ interviewer: 'gh-hm-2', step: 99, at: at(9, 22, 12) }),
    ]);
    const [ada, grace] = data.interviews[0].interviewers;
    expect(ada.scorecard).toEqual({ submittedAt: at(9, 22, 15), recommendation: 'strong_yes' });
    expect(grace.scorecard).toBeNull();
  });

  it('calls a booked slot with a scorecard filed against it held, not "did not happen"', () => {
    const slot = interview(EventType.INTERVIEW_SCHEDULED, { start: at(9, 24, 10), interviewers: ['gh-hm-1', 'gh-hm-2'], step: 77 });
    const data = build([slot, scorecard({ interviewer: 'gh-hm-1', step: 77, at: at(9, 25, 9) })]);
    const [iv] = data.interviews;
    expect(iv.status).toBe('held');
    expect(iv.interviewers.map(p => !!p.scorecard)).toEqual([true, false]);
    expect(visitFlags({ interviews: [iv] }, NOW, data.config)).toMatchObject({ lapsed: 0, overdueScorecards: 1 });
  });

  it('says so when the candidate closed before a booked slot, and raises no invite flags for it', () => {
    const closed = [{ candidate_id: 'cand-1', ats_candidate_id: '555', req_id: 'req-1', disposition: 'Withdrew', withdrawn_at: at(9, 25, 14) }] as unknown as Candidate[];
    const slot = interview(EventType.INTERVIEW_SCHEDULED, { start: at(9, 29, 10), responses: { 'gh-hm-1': 'declined' } });
    const data = buildInterviewCalendar({ requisitions: reqs, candidates: closed, events: [slot], users, now: NOW });
    const [iv] = data.interviews;
    expect(iv.status).toBe('closed');
    expect(iv.closedBefore).toEqual({ kind: 'withdrew', at: at(9, 25, 14) });
    expect(visitFlags({ interviews: [iv] }, NOW, data.config)).toMatchObject({ declined: 0, lapsed: 0 });
  });

  it('does not chase scorecards on candidates who have since closed', () => {
    const closed = [{ candidate_id: 'cand-1', ats_candidate_id: '555', req_id: 'req-1', disposition: 'Rejected', rejected_at: at(9, 23, 9) }] as unknown as Candidate[];
    const data = buildInterviewCalendar({ requisitions: reqs, candidates: closed, events: [interview(EventType.INTERVIEW_COMPLETED, { start: at(9, 21, 10) })], users, now: NOW });
    const [iv] = data.interviews;
    expect(iv.candidateClosed).toBe(true);
    expect(visitFlags({ interviews: [iv] }, NOW, data.config).overdueScorecards).toBe(0);
  });

  it('gives a scorecard to one sitting: a cancelled booking left behind does not borrow the re-booking\'s card', () => {
    const stale = interview(EventType.INTERVIEW_SCHEDULED, { start: at(9, 14, 10), step: 77 });
    const rebooked = interview(EventType.INTERVIEW_COMPLETED, { start: at(9, 17, 10), step: 77 });
    const data = build([stale, rebooked, scorecard({ interviewer: 'gh-hm-1', step: 77, at: at(9, 17, 15) })]);
    const byId = new Map(data.interviews.map(iv => [iv.eventId, iv]));
    expect(byId.get(stale.event_id)).toMatchObject({ status: 'lapsed' });
    expect(byId.get(stale.event_id)!.interviewers[0].scorecard).toBeNull();
    expect(byId.get(rebooked.event_id)!.interviewers[0].scorecard).toEqual({ submittedAt: at(9, 17, 15), recommendation: 'yes' });
  });

  describe('one scorecard per sitting', () => {
    const card = (interviewer: string, when: Date, step: number | null = 77) => {
      const e = scorecard({ interviewer, step: step ?? undefined, at: when });
      if (step === null) e.metadata_json = JSON.stringify({ interviewer_id: interviewer, gh_interview_id: null, overall_recommendation: 'yes' });
      return e;
    };
    const byId = (events: Event[], cands = candidates) => new Map(buildInterviewCalendar({ requisitions: reqs, candidates: cands, events, users, now: NOW }).interviews.map(iv => [iv.eventId, iv]));

    it('gives the card to the interview that happened when a cancelled booking starts later', () => {
      const done = interview(EventType.INTERVIEW_COMPLETED, { start: at(9, 22, 14), interviewers: ['gh-hm-1', 'gh-hm-2'] });
      const stale = interview(EventType.INTERVIEW_SCHEDULED, { start: at(9, 22, 15), interviewers: ['gh-hm-1', 'gh-hm-2'] });
      const rows = byId([done, stale, card('gh-hm-1', at(9, 22, 15, 30))]);
      expect(rows.get(done.event_id)!.interviewers[0].scorecard).not.toBeNull();
      expect(rows.get(stale.event_id)!.status).toBe('lapsed');
    });

    it('keeps a re-interview on the same step as two sittings with a card each', () => {
      const first = interview(EventType.INTERVIEW_COMPLETED, { start: at(9, 10, 10) });
      const second = interview(EventType.INTERVIEW_COMPLETED, { start: at(9, 11, 10) });
      const rows = byId([first, second, card('gh-hm-1', at(9, 11, 11)), card('gh-hm-1', at(9, 12, 9))]);
      expect(rows.get(first.event_id)!.interviewers[0].scorecard).not.toBeNull();
      expect(rows.get(second.event_id)!.interviewers[0].scorecard).not.toBeNull();
    });

    it('prefers the interview that happened a little after the card over an earlier cancelled booking', () => {
      const stale = interview(EventType.INTERVIEW_SCHEDULED, { start: at(9, 14, 10) });
      const done = interview(EventType.INTERVIEW_COMPLETED, { start: at(9, 17, 10) });
      const rows = byId([stale, done, card('gh-hm-1', at(9, 17, 9, 30))]);
      expect(rows.get(done.event_id)!.interviewers[0].scorecard).not.toBeNull();
      expect(rows.get(stale.event_id)!.status).toBe('lapsed');
    });

    it('never calls a slot booked after the candidate withdrew held', () => {
      const withdrew = [{ candidate_id: 'cand-1', ats_candidate_id: '555', req_id: 'req-1', disposition: 'Withdrew', withdrawn_at: at(9, 16, 12) }] as unknown as Candidate[];
      const held = interview(EventType.INTERVIEW_SCHEDULED, { start: at(9, 15, 10) });
      const after = interview(EventType.INTERVIEW_SCHEDULED, { start: at(9, 18, 10) });
      const rows = byId([held, after, card('gh-hm-1', at(9, 19, 9))], withdrew);
      expect(rows.get(held.event_id)!.status).toBe('held');
      expect(rows.get(after.event_id)!.status).toBe('closed');
    });

    it('lets the completed sitting win a same-time re-booking whichever comes first', () => {
      const stale = interview(EventType.INTERVIEW_SCHEDULED, { start: at(9, 22, 10) });
      const done = interview(EventType.INTERVIEW_COMPLETED, { start: at(9, 22, 10) });
      const rows = byId([stale, done, card('gh-hm-1', at(9, 22, 9, 30))]);
      expect(rows.get(done.event_id)!.interviewers[0].scorecard).not.toBeNull();
      expect(rows.get(stale.event_id)!.interviewers[0].scorecard).toBeNull();
    });
  });

  it('still matches a card filed shortly before its slot started', () => {
    const slot = interview(EventType.INTERVIEW_COMPLETED, { start: at(9, 22, 10), step: 77 });
    const [iv] = build([slot, scorecard({ interviewer: 'gh-hm-1', step: 77, at: at(9, 22, 9) })]).interviews;
    expect(iv.interviewers[0].scorecard).not.toBeNull();
  });

  it('lapses a booked interview on the page clock once its end is 48 hours gone', () => {
    const data = build([interview(EventType.INTERVIEW_SCHEDULED, { start: at(9, 28, 10) })]);
    const [iv] = data.interviews;
    expect(withLiveStatus(iv, at(9, 29, 12), data.config)).toBe(iv);
    expect(withLiveStatus(iv, at(9, 30, 11), data.config).status).toBe('lapsed');
  });

  it('reads invite responses only when Greenhouse recorded a known one', () => {
    const [iv] = build([interview(EventType.INTERVIEW_SCHEDULED, { start: at(9, 30, 10), interviewers: ['gh-hm-1', 'gh-hm-2'], responses: { 'gh-hm-1': 'declined', 'gh-hm-2': 'maybe' } })]).interviews;
    expect(iv.interviewers.map(p => p.response)).toEqual(['declined', null]);
  });

  it('keeps the last year of weeks and everything booked ahead', () => {
    const data = build([
      interview(EventType.INTERVIEW_COMPLETED, { start: new Date(2025, 6, 1, 10) }),
      interview(EventType.INTERVIEW_SCHEDULED, { start: new Date(2027, 0, 5, 10) }),
    ]);
    expect(data.interviews).toHaveLength(1);
    expect(data.from).toEqual(new Date(2025, 8, 29));
  });
});

describe('a sitting recorded only by its scorecard', () => {
  // Greenhouse keeps the card's interview day at a placeholder noon.
  const dayCard = scorecard({ interviewer: 'gh-hm-1', at: at(9, 22, 15, 30), interviewed: at(9, 22, 12), kit: 'Technical Interview' });
  // The kit was booked elsewhere in the data (placed at no stage, cancelled):
  // a card for a kit never booked is a review step, not an interview.
  const kitBooked = interview(EventType.INTERVIEW_SCHEDULED, { candidate: 'cand-elsewhere', req: 'req-elsewhere', stage: null, start: at(1, 5, 9), kit: 'Technical Interview' });
  const filedCard = scorecard({ candidate: 'cand-2', interviewer: 'gh-hm-2', at: at(9, 23, 17, 5), rec: 'no' });

  it('lists it with the card as the one interviewer\'s scorecard, no slot facts, and nobody scheduling it', () => {
    const [iv] = build([dayCard, kitBooked]).interviews;
    expect(iv).toMatchObject({ status: 'recorded', datedBy: 'interview_day', stage: 'ONSITE', kit: 'Technical Interview', endedAt: null, durationMin: null, reqNumber: 'JR100', recruiterName: 'Rita Recruiter' });
    expect(iv.startedAt).toEqual(at(9, 22, 12));
    // The card's actor is the interviewer who filed it, not an organiser.
    expect(iv.scheduledByName).toBeNull();
    expect(iv.scheduledById).toBeNull();
    expect(iv.interviewers).toHaveLength(1);
    expect(iv.interviewers[0]).toMatchObject({ id: 'gh-hm-1', name: 'Ada Lovelace', scorecard: { submittedAt: at(9, 22, 15, 30), recommendation: 'yes' } });
  });

  it('names itself the same way everywhere, and says when the card\'s submission dates it', () => {
    const [byDay] = build([dayCard, kitBooked]).interviews;
    const [bySubmission] = build([filedCard]).interviews;
    expect(interviewStatusLabel(byDay, NOW)).toBe('Recorded by scorecard, not scheduled in Greenhouse');
    expect(interviewStatusLabel(bySubmission, NOW)).toBe(`${RECORDED_SITTING_LABEL}, dated by scorecard submission`);
    expect(bySubmission).toMatchObject({ datedBy: 'submission', startedAt: at(9, 23, 17, 5) });
    expect(visitEvidenceRow(groupVisits([byDay])[0], NOW).interview!.status).toBe(RECORDED_SITTING_LABEL);
  });

  it('needs no look: the panel is the one who ran it and its card is in', () => {
    const data = build([dayCard]);
    expect(visitFlags({ interviews: data.interviews }, at(10, 2, 12), data.config)).toEqual({ inexperienced: 0, declined: 0, awaitingReply: 0, overdueScorecards: 0, lapsed: 0, rescheduled: 0, noInterviewers: 0 });
  });

  it('is found by the word "recorded"', () => {
    const [iv] = build([dayCard, kitBooked]).interviews;
    expect(matchesCalendarFilters(iv, { stages: [], interviewerId: null, query: 'recorded' }, () => interviewSearchText(iv, null))).toBe(true);
  });

  it('is left out when the org turns scorecard-only interviews off', () => {
    const data = buildInterviewCalendar({ requisitions: reqs, candidates, events: [dayCard], users, now: NOW, config: { countScorecardOnlyInterviews: false } });
    expect(data.interviews).toHaveLength(0);
    expect(data.config.countScorecardOnlyInterviews).toBe(false);
    expect(build([dayCard]).config.countScorecardOnlyInterviews).toBe(true);
  });
});

describe('slimInterviewCalendarInput', () => {
  it('passes only interview and scorecard events and the candidates they mention', () => {
    const stage = { ...interview(EventType.STAGE_CHANGE, { start: at(9, 1, 10), candidate: 'cand-2' }) };
    const slim = slimInterviewCalendarInput({ requisitions: reqs, users, candidates, events: [stage, interview(EventType.SCREEN_COMPLETED, { stage: 'SCREEN', start: at(9, 2, 10) })] });
    expect(slim.events.map(e => e.event_type)).toEqual([EventType.SCREEN_COMPLETED]);
    expect(slim.candidates.map(c => c.candidate_id)).toEqual(['cand-1']);
  });
});

describe('page arithmetic', () => {
  const data = build([
    // Loaded history reaches back more than a year, so the counts are whole.
    interview(EventType.INTERVIEW_COMPLETED, { candidate: 'c-z', kit: 'Other', start: new Date(2025, 0, 10, 10), interviewers: ['gh-hm-9'] }),
    interview(EventType.INTERVIEW_COMPLETED, { stage: 'ONSITE', kit: 'Technical Interview', start: at(9, 29, 9), interviewers: ['gh-hm-1'] }),
    interview(EventType.INTERVIEW_COMPLETED, { stage: 'ONSITE', kit: 'Culture Chat', start: at(9, 29, 10), interviewers: ['gh-hm-2'] }),
    interview(EventType.INTERVIEW_SCHEDULED, { candidate: 'cand-2', req: 'req-2', stage: 'SCREEN', kit: 'Phone Screen', start: at(9, 29, 11), interviewers: ['gh-hm-2'], responses: { 'gh-hm-2': 'declined' } }),
    interview(EventType.INTERVIEW_COMPLETED, { stage: 'HM_SCREEN', start: at(9, 30, 9), interviewers: [] }),
  ]);
  const week = interviewsInRange(data.interviews, new Date(2026, 8, 28), new Date(2026, 9, 5));

  it('slices a week from the sorted list, start inclusive, end exclusive', () => {
    expect(week).toHaveLength(4);
    expect(interviewsInRange(data.interviews, at(9, 29, 10), at(9, 29, 11))).toHaveLength(1);
  });

  it('draws one block per candidate, stage and day', () => {
    const visits = groupVisits(week);
    expect(visits.map(v => [v.stage, v.interviews.length])).toEqual([['ONSITE', 2], ['SCREEN', 1], ['HM_SCREEN', 1]]);
    expect(visits[0].startedAt).toEqual(at(9, 29, 9));
    expect(visits[0].endedAt).toEqual(at(9, 29, 10, 45));
  });

  it('flags a panel with no one experienced, a declined invite, overdue scorecards and a missing panel', () => {
    const [onsite, screen, hm] = groupVisits(week);
    const later = at(10, 2, 12);
    expect(visitFlags(onsite, later, data.config)).toMatchObject({ inexperienced: 2, overdueScorecards: 2 });
    expect(visitFlags(screen, NOW, data.config)).toMatchObject({ declined: 1, inexperienced: 1 });
    expect(visitFlags(hm, later, data.config)).toMatchObject({ noInterviewers: 1, inexperienced: 0 });
  });

  it('filters by stage, interviewer and every search word', () => {
    const text = (iv: CalendarInterview) => () => interviewSearchText(iv, iv.candidateId === 'cand-1' ? 'Jane Doe' : null);
    const count = (filters: Parameters<typeof matchesCalendarFilters>[1]) => week.filter(iv => matchesCalendarFilters(iv, filters, text(iv))).length;
    expect(count({ stages: ['ONSITE'], interviewerId: null, query: '' })).toBe(2);
    expect(count({ stages: [], interviewerId: 'gh-hm-2', query: '' })).toBe(2);
    expect(count({ stages: [], interviewerId: null, query: 'jane culture' })).toBe(1);
    expect(count({ stages: [], interviewerId: null, query: 'technician grace' })).toBe(1);
    expect(count({ stages: [], interviewerId: null, query: 'nobody' })).toBe(0);
  });

  it('finds an unnamed candidate by the label the page prints', () => {
    const data = build([interview(EventType.SCREEN_COMPLETED, { candidate: 'gh-app-10000001', stage: 'SCREEN', start: at(9, 29, 9) })]);
    const [iv] = data.interviews;
    const found = (query: string) => matchesCalendarFilters(iv, { stages: [], interviewerId: null, query }, () => interviewSearchText(iv, null));
    expect(found('10000001')).toBe(true);
    expect(found('Application 10000001')).toBe(true);
  });

  it('turns a block into a drawer row with the interview facts', () => {
    const row = visitEvidenceRow(groupVisits(week)[0], NOW);
    expect(row).toMatchObject({ candidateId: 'cand-1', reqNumber: 'JR100', currentStage: 'Onsite', at: at(9, 29, 9), recruiterName: 'Rita Recruiter', hiringManagerName: 'Hank Manager' });
    expect(row.interview).toMatchObject({ stage: 'Onsite', kits: ['Technical Interview', 'Culture Chat'], interviewers: ['Ada Lovelace', 'Grace Hopper'], status: 'Completed' });
  });

  it('keeps an interviewer the ATS did not name as one unknown entry per person', () => {
    const data = build([interview(EventType.INTERVIEW_COMPLETED, { start: at(9, 29, 9), interviewers: ['gh-hm-404', 'gh-hm-405', 'gh-hm-1'] })]);
    expect(visitEvidenceRow(groupVisits(data.interviews)[0], NOW).interview!.interviewers).toEqual([null, null, 'Ada Lovelace']);
  });
});
