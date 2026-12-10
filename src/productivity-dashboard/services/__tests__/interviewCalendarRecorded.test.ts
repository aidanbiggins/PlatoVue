/**
 * Interviews recorded by scorecard, not scheduled in Greenhouse
 * (docs/scorecard-only-interviews-2026-10-10.md): a scorecard no sitting of
 * its candidate could be answering stands as a sitting with status
 * 'recorded', dated by the day the card names, never by an invented time.
 */
import { EventType, type Event, type Candidate } from '../../types';
import {
  classifyInterviewSittings,
  interviewStagesRecorded,
  isHeldStatus,
  buildInterviewCalendar,
  groupVisits,
  visitEvidenceRow,
  RECORDED_SITTING_LABEL,
} from '../interviewCalendarService';

const NOW = new Date(2026, 9, 10, 12); // Sat Oct 10 2026, noon local
const at = (month: number, day: number, hour: number, minute = 0) => new Date(2026, month - 1, day, hour, minute);

let seq = 0;
function booking(opts: { candidate?: string; stage?: string; start: Date; interviewers?: string[] | null; step?: number | null; completed?: boolean; cancelled?: boolean }): Event {
  const end = new Date(opts.start.getTime() + 45 * 60000);
  return {
    event_id: `evt-${++seq}`,
    candidate_id: opts.candidate ?? 'cand-1',
    req_id: 'req-1',
    event_type: opts.completed ? EventType.INTERVIEW_COMPLETED : EventType.INTERVIEW_SCHEDULED,
    from_stage: null,
    to_stage: opts.stage ?? 'SCREEN',
    actor_user_id: 'gh-recruiter-9',
    event_at: opts.completed ? end : opts.start,
    metadata_json: JSON.stringify({
      interview_name: 'Recruiter Screen',
      gh_interview_id: opts.step === undefined ? 77 : opts.step,
      interviewer_ids: opts.interviewers === null ? undefined : opts.interviewers ?? ['gh-hm-1'],
      started_at: opts.start.toISOString(),
      ended_at: end.toISOString(),
      duration_min: 45,
      ...(opts.cancelled ? { cancelled_at: new Date(opts.start.getTime() - 3600000).toISOString() } : {}),
    }),
  } as Event;
}

function card(opts: { candidate?: string; interviewer?: string; step?: number | null; filed: Date; interviewed?: Date | null; stage?: string | null; name?: string }): Event {
  return {
    event_id: `card-${++seq}`,
    candidate_id: opts.candidate ?? 'cand-1',
    req_id: 'req-1',
    event_type: EventType.FEEDBACK_SUBMITTED,
    from_stage: null,
    to_stage: opts.stage === undefined ? 'SCREEN' : opts.stage,
    actor_user_id: opts.interviewer ?? 'gh-hm-1',
    event_at: opts.filed,
    metadata_json: JSON.stringify({
      scorecard_id: 1000 + seq,
      interviewer_id: opts.interviewer ?? 'gh-hm-1',
      gh_interview_id: opts.step === undefined ? 77 : opts.step,
      interview_name: opts.name ?? 'Recruiter Screen',
      overall_recommendation: 'yes',
      ...(opts.interviewed === undefined ? { interviewed_at: at(10, 8, 12).toISOString() } : opts.interviewed ? { interviewed_at: opts.interviewed.toISOString() } : {}),
    }),
  } as Event;
}

const candidates = [{ candidate_id: 'cand-1', req_id: 'req-1', disposition: 'Active' }, { candidate_id: 'cand-2', req_id: 'req-1', disposition: 'Active' }] as unknown as Candidate[];
const candidateOf = (id: string) => candidates.find(c => c.candidate_id === id);
// The kits these cards name were booked elsewhere in the loaded data: a kit
// never booked is a review step, not an interview (interviewNeverBookedKits.test.ts).
const BOOKED = new Set(['recruiter screen', 'hiring manager screen']);
const classify = (events: Event[], options?: { countScorecardOnly?: boolean }) => classifyInterviewSittings(events, candidateOf, NOW, undefined, { bookedKits: BOOKED, ...options });

describe('recorded sittings', () => {
  it('a scorecard with no sitting of its candidate becomes a recorded sitting dated by the day the card names', () => {
    const { sittings } = classify([card({ filed: at(10, 8, 15, 30) })]);
    expect(sittings).toHaveLength(1);
    const s = sittings[0];
    expect(s.status).toBe('recorded');
    expect(isHeldStatus(s.status)).toBe(true);
    expect(s.datedBy).toBe('interview_day');
    expect(s.startedAt).toEqual(at(10, 8, 12));
    expect(s.endedAt).toBeNull();
    expect(s.durationMin).toBeNull();
    expect(s.stage).toBe('SCREEN');
    expect(s.kit).toBe('Recruiter Screen');
    expect(s.stepId).toBe('77');
    expect(s.interviewerIds).toEqual(['gh-hm-1']);
    expect(s.completed).toBe(false);
    expect(s.scorecards?.get('gh-hm-1')?.eventId).toBe(s.event.event_id);
    expect(s.event.event_type).toBe(EventType.FEEDBACK_SUBMITTED);
  });

  it('a card with no interview day is dated by its submission and says so', () => {
    const { sittings } = classify([card({ filed: at(10, 8, 15, 30), interviewed: null })]);
    expect(sittings[0].datedBy).toBe('submission');
    expect(sittings[0].startedAt).toEqual(at(10, 8, 15, 30));
  });

  it('a card a completed sitting could be answering stays a card: one sitting, never two', () => {
    const { sittings } = classify([
      booking({ start: at(10, 8, 10), completed: true }),
      card({ filed: at(10, 8, 11) }),
    ]);
    expect(sittings).toHaveLength(1);
    expect(sittings[0].status).toBe('completed');
    expect(sittings[0].scorecards?.get('gh-hm-1')).not.toBeNull();
  });

  it('a card a booked slot could be answering makes that slot held, not a second sitting', () => {
    const { sittings } = classify([
      booking({ start: at(10, 8, 10) }),
      card({ filed: at(10, 8, 11) }),
    ]);
    expect(sittings.map(s => s.status)).toEqual(['held']);
  });

  it('a card for another step than every sitting of the candidate is its own interview', () => {
    const { sittings } = classify([
      booking({ start: at(10, 8, 10), step: 77, completed: true, interviewers: ['gh-hm-1'] }),
      card({ filed: at(10, 8, 11), step: 77 }),
      card({ filed: at(10, 9, 11), step: 88, stage: 'HM_SCREEN', name: 'Hiring Manager Screen', interviewed: at(10, 9, 12) }),
    ]);
    expect(sittings.map(s => [s.status, s.stage])).toEqual([['completed', 'SCREEN'], ['recorded', 'HM_SCREEN']]);
  });

  it('a sitting with no recorded panel has room for any card, so a share-shaped booking absorbs the card', () => {
    const { sittings } = classify([
      booking({ start: at(10, 8, 10), interviewers: null, step: null, completed: true }),
      card({ filed: at(10, 8, 11), step: null }),
    ]);
    expect(sittings.map(s => s.status)).toEqual(['completed']);
  });

  it('a sitting of another interviewer at the same step does not take the card, so the card stands as its own sitting', () => {
    const { sittings } = classify([
      booking({ start: at(10, 8, 10), interviewers: ['gh-hm-2'], completed: true }),
      card({ filed: at(10, 8, 11), interviewer: 'gh-hm-1' }),
    ]);
    expect(sittings.map(s => s.status).sort()).toEqual(['completed', 'recorded']);
  });

  it('a sitting more than a day after the card was filed could not be its, so the card stands on its own', () => {
    const { sittings } = classify([
      booking({ start: at(10, 12, 10) }),
      card({ filed: at(10, 8, 11), interviewed: at(10, 8, 12) }),
    ]);
    expect(sittings.map(s => s.status).sort()).toEqual(['booked', 'recorded']);
  });

  it('a cancelled booking the card could be answering keeps the existing rule (held), never a recorded twin', () => {
    const { sittings } = classify([
      booking({ start: at(10, 8, 10), cancelled: true }),
      card({ filed: at(10, 8, 11) }),
    ]);
    expect(sittings.map(s => s.status)).toEqual(['held']);
  });

  it('a card the calendar cannot place at a stage makes no sitting', () => {
    const { sittings } = classify([card({ filed: at(10, 8, 11), stage: null })]);
    expect(sittings).toHaveLength(0);
  });

  it('a card with no interviewer makes no sitting', () => {
    const e = card({ filed: at(10, 8, 11) });
    e.metadata_json = JSON.stringify({ ...JSON.parse(e.metadata_json as string), interviewer_id: null });
    expect(classify([e]).sittings).toHaveLength(0);
  });

  it('the switch off returns every number to the booking-only rule', () => {
    const events = [card({ filed: at(10, 8, 11) }), booking({ start: at(10, 1, 10), candidate: 'cand-2', completed: true })];
    expect(classify(events, { countScorecardOnly: false }).sittings.map(s => s.status)).toEqual(['completed']);
    expect(classify(events).sittings.map(s => s.status).sort()).toEqual(['completed', 'recorded']);
  });

  it('recorded sittings do not move with the clock: heldUntil is untouched', () => {
    const { heldUntil } = classify([card({ filed: at(10, 8, 11) })]);
    expect(heldUntil).toBe(Infinity);
  });

  it('a card naming a day still ahead of the clock records nothing held yet, and the answer changes at the start of that day', () => {
    const { sittings, heldUntil } = classify([card({ filed: at(10, 8, 11), interviewed: at(10, 14, 12) })]);
    expect(sittings).toHaveLength(0);
    expect(heldUntil).toBe(at(10, 14, 0).getTime());
  });

  it("a card for this morning's interview counts from midnight, not from Greenhouse's placeholder noon", () => {
    const morning = new Date(2026, 9, 10, 9);
    const { sittings } = classifyInterviewSittings([card({ filed: new Date(2026, 9, 10, 8, 30), interviewed: at(10, 10, 12) })], candidateOf, morning, undefined, { bookedKits: BOOKED });
    expect(sittings.map(s => s.status)).toEqual(['recorded']);
  });

  it('a card a stepless completed sitting took is never also a recorded sitting, whatever stage the card names', () => {
    const { sittings } = classify([
      booking({ start: at(10, 8, 10), step: null, stage: 'ONSITE', completed: true }),
      card({ filed: at(10, 8, 11, 30), step: 77, stage: 'HM_SCREEN' }),
    ]);
    expect(sittings).toHaveLength(1);
    expect(sittings[0].status).toBe('completed');
    expect(sittings[0].scorecards?.get('gh-hm-1')).not.toBeNull();
  });

  it('a cancelled booking starting after the card was filed does not swallow it: the card stands as its own sitting', () => {
    const { sittings } = classify([
      booking({ start: at(10, 9, 10), cancelled: true }),
      card({ filed: at(10, 8, 15), interviewed: at(10, 8, 12) }),
    ]);
    expect(sittings.map(s => s.status).sort()).toEqual(['cancelled', 'recorded']);
  });

  it('a booked slot the application closed before was not held and answers nothing: the card stands as its own sitting', () => {
    const closed = [{ candidate_id: 'cand-1', req_id: 'req-1', disposition: 'Rejected', rejected_at: at(10, 8, 9) }] as unknown as Candidate[];
    const { sittings } = classifyInterviewSittings([
      booking({ start: at(10, 8, 10) }),
      card({ filed: at(10, 8, 11), interviewed: at(10, 8, 12) }),
    ], id => closed.find(c => c.candidate_id === id), NOW, undefined, { bookedKits: BOOKED });
    expect(sittings.map(s => s.status).sort()).toEqual(['closed', 'recorded']);
  });

  it('a second interview by the same interviewer at the same step, weeks later and unbooked, is its own sitting', () => {
    const { sittings } = classify([
      booking({ start: at(9, 1, 10), completed: true }),
      card({ filed: at(9, 2, 9), interviewed: at(9, 1, 12) }),
      card({ filed: at(9, 21, 9), interviewed: at(9, 20, 12) }),
    ]);
    expect(sittings.map(s => [s.status, s.startedAt.getDate()])).toEqual([['completed', 1], ['recorded', 20]]);
  });

  it('a card naming no interviewer records no stage for the held series either', () => {
    const e = card({ filed: at(10, 8, 11), stage: 'HM_SCREEN' });
    e.metadata_json = JSON.stringify({ ...JSON.parse(e.metadata_json as string), interviewer_id: null });
    expect(interviewStagesRecorded([e])).toEqual({ SCREEN: false, HM_SCREEN: false, ONSITE: false });
  });

  it("the card's day is read in the organization's zone, so a viewer east of it sees the same date", () => {
    // 2026-10-10T19:00Z is Oct 10 noon in Los Angeles and already Oct 11 in Kolkata.
    const e = card({ filed: new Date('2026-10-10T19:30:00Z'), interviewed: new Date('2026-10-10T19:00:00Z') });
    const la = classifyInterviewSittings([e], candidateOf, new Date('2026-10-12T00:00:00Z'), undefined, { timezone: 'America/Los_Angeles', bookedKits: BOOKED }).sittings[0];
    const kolkata = classifyInterviewSittings([e], candidateOf, new Date('2026-10-12T00:00:00Z'), undefined, { timezone: 'Asia/Kolkata', bookedKits: BOOKED }).sittings[0];
    expect([la.startedAt.getMonth(), la.startedAt.getDate(), la.startedAt.getHours()]).toEqual([9, 10, 12]);
    expect([kolkata.startedAt.getMonth(), kolkata.startedAt.getDate(), kolkata.startedAt.getHours()]).toEqual([9, 11, 12]);
  });

  it('the calendar counts a recorded sitting toward the interviewer\'s experience', () => {
    const data = buildInterviewCalendar({
      requisitions: [{ req_id: 'req-1', req_title: 'Role', req_number: 'JR1', recruiter_id: 'gh-recruiter-5', hiring_manager_id: 'gh-hm-8' }] as never,
      candidates,
      users: [{ user_id: 'gh-hm-1', name: 'Ada Lovelace' }] as never,
      events: [
        card({ filed: at(9, 2, 9), interviewed: at(9, 1, 12) }),
        card({ candidate: 'cand-2', filed: at(10, 8, 15), interviewed: at(10, 8, 12) }),
      ],
      now: NOW,
      bookedKits: BOOKED,
    });
    const later = data.interviews.find(iv => iv.candidateId === 'cand-2')!;
    expect(later.interviewers[0].kitCount).toBe(1);
    expect(later.interviewers[0].windowCount).toBe(1);
  });

  it('the evidence row of a recorded visit is a day with no clock; a booked slot on the same day keeps its time', () => {
    const data = buildInterviewCalendar({
      requisitions: [{ req_id: 'req-1', req_title: 'Role', req_number: 'JR1', recruiter_id: 'gh-recruiter-5', hiring_manager_id: 'gh-hm-8' }] as never,
      candidates,
      users: [{ user_id: 'gh-hm-1', name: 'Ada Lovelace' }, { user_id: 'gh-hm-2', name: 'Grace Hopper' }] as never,
      events: [
        card({ filed: at(10, 8, 15, 30) }),
        card({ candidate: 'cand-2', filed: at(10, 8, 16), interviewer: 'gh-hm-1', step: 88 }),
        booking({ candidate: 'cand-2', start: at(10, 8, 9), interviewers: ['gh-hm-2'], step: 77, completed: true }),
      ],
      now: NOW,
      bookedKits: BOOKED,
    });
    const visits = groupVisits(data.interviews);
    const alone = visits.find(v => v.first.candidateId === 'cand-1')!;
    const mixed = visits.find(v => v.first.candidateId === 'cand-2')!;
    expect(visitEvidenceRow(alone, NOW).interview?.dateOnly).toBe(true);
    const row = visitEvidenceRow(mixed, NOW);
    expect(row.interview?.dateOnly).toBeUndefined();
    expect(row.interview?.days?.[0].startedAt).toEqual(at(10, 8, 9));
  });

  it('a scorecard placed at a stage records that stage for the held series, unless the switch is off', () => {
    const events = [card({ filed: at(10, 8, 11), stage: 'HM_SCREEN' })];
    expect(interviewStagesRecorded(events, { bookedKits: BOOKED })).toEqual({ SCREEN: false, HM_SCREEN: true, ONSITE: false });
    expect(interviewStagesRecorded(events, { countScorecardOnly: false })).toEqual({ SCREEN: false, HM_SCREEN: false, ONSITE: false });
  });

  it('the calendar lists a recorded sitting with its label facts and the card as the interviewer scorecard', () => {
    const data = buildInterviewCalendar({
      requisitions: [{ req_id: 'req-1', req_title: 'Role', req_number: 'JR1', recruiter_id: 'gh-recruiter-5', hiring_manager_id: 'gh-hm-8' }] as never,
      candidates,
      users: [{ user_id: 'gh-hm-1', name: 'Ada Lovelace' }] as never,
      events: [card({ filed: at(10, 8, 15, 30) })],
      now: NOW,
      bookedKits: BOOKED,
    });
    expect(data.interviews).toHaveLength(1);
    const iv = data.interviews[0];
    expect(iv.status).toBe('recorded');
    expect(iv.datedBy).toBe('interview_day');
    expect(iv.endedAt).toBeNull();
    expect(iv.interviewers[0].scorecard?.submittedAt).toEqual(at(10, 8, 15, 30));
    expect(RECORDED_SITTING_LABEL).toBe('Recorded by scorecard, not scheduled in Greenhouse');
  });
});

describe('reading a card\'s day in the org zone', () => {
  it('builds one date formatter per zone, not one per card (a whole-store classification on the main thread)', () => {
    const Real = Intl.DateTimeFormat;
    const zones: Array<string | undefined> = [];
    const spy = jest.spyOn(Intl, 'DateTimeFormat').mockImplementation(((locale?: string | string[], options?: Intl.DateTimeFormatOptions) => {
      zones.push(options?.timeZone);
      return new Real(locale, options);
    }) as unknown as typeof Intl.DateTimeFormat);
    try {
      const cards = Array.from({ length: 40 }, (_, i) => card({ candidate: i % 2 ? 'cand-1' : 'cand-2', step: 500 + i, filed: at(10, 8, 15, i), interviewed: at(10, 1 + (i % 7), 12) }));
      const { sittings } = classifyInterviewSittings(cards, candidateOf, NOW, undefined, { bookedKits: BOOKED, timezone: 'America/Denver' });
      expect(sittings.length).toBeGreaterThan(0);
      classifyInterviewSittings(cards, candidateOf, NOW, undefined, { bookedKits: BOOKED, timezone: 'America/Denver' });
      expect(zones.filter(z => z === 'America/Denver').length).toBeLessThanOrEqual(1);
    } finally {
      spy.mockRestore();
    }
  });
});
