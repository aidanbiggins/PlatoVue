/**
 * @jest-environment node
 *
 * Which Greenhouse interview a recorded call is (interviewRecordingMatch):
 * requisition number -> requisition -> bookings whose slot holds the call's
 * start -> narrowed by interviewer -> exactly one application is a match.
 */
import {
  RECORDING_EARLY_JOIN_MINUTES,
  bookingOf,
  buildPeopleIndex,
  matchRecording,
  personKey,
  type InterviewBooking,
  type MatchContext,
  type RecordedCall,
} from '../interviewRecordingMatch';

const at = (iso: string) => new Date(iso);
const MIN = 60_000;

function call(over: Partial<RecordedCall> = {}): RecordedCall {
  return {
    recordingId: 'call-1',
    startedAt: at('2026-11-10T15:03:00Z'),
    durationSeconds: 2520,
    stageLabel: 'Recruiter Phone Screen',
    reqNumber: 'JR900003',
    callType: 'TEAMS_NOTETAKER',
    interviewerNames: ['Dana Reyes'],
    interviewerEmails: [],
    recordingUrl: 'https://app.brighthire.ai/interview/call-1',
    ...over,
  };
}

function booking(over: Partial<InterviewBooking> = {}): InterviewBooking {
  return {
    eventId: 'gh-evt-1-int-1',
    candidateId: 'gh-app-1',
    reqId: 'req-1',
    startedAt: at('2026-11-10T15:00:00Z'),
    endedAt: at('2026-11-10T15:45:00Z'),
    interviewerIds: ['gh-hm-10'],
    ...over,
  };
}

function context(bookings: InterviewBooking[], users: MatchContext['users'] = [{ user_id: 'gh-hm-10', name: 'Dana Reyes', email: 'dana@example.test' }]): MatchContext {
  const bookingsByReq = new Map<string, InterviewBooking[]>();
  for (const b of bookings) (bookingsByReq.get(b.reqId) ?? bookingsByReq.set(b.reqId, []).get(b.reqId)!).push(b);
  return { reqIdByNumber: new Map([['JR900003', ['req-1']]]), bookingsByReq, users };
}

describe('matchRecording', () => {
  it('matches the one booking whose slot holds the call and whose panel has the interviewer', () => {
    const row = matchRecording(call(), context([booking()]));
    expect(row).toMatchObject({
      recording_id: 'call-1', match_status: 'matched', req_id: 'req-1', req_number: 'JR900003',
      matched_event_id: 'gh-evt-1-int-1', matched_candidate_id: 'gh-app-1',
      booked_started_at: '2026-11-10T15:00:00.000Z', booked_ended_at: '2026-11-10T15:45:00.000Z',
      interviewer_user_ids: ['gh-hm-10'], interviewer_count: 1, duration_seconds: 2520, started_at: '2026-11-10T15:03:00.000Z',
    });
  });

  it('is no_req when the call has no requisition number or one PlatoVue does not hold', () => {
    expect(matchRecording(call({ reqNumber: null }), context([booking()])).match_status).toBe('no_req');
    const unknown = matchRecording(call({ reqNumber: 'JR999' }), context([booking()]));
    expect(unknown).toMatchObject({ match_status: 'no_req', req_id: null, req_number: 'JR999', matched_event_id: null });
  });

  it('trims the call\'s requisition number', () => {
    expect(matchRecording(call({ reqNumber: '  JR900003 ' }), context([booking()])).match_status).toBe('matched');
  });

  it('is no_booking when nothing on the requisition was booked at that time', () => {
    const row = matchRecording(call({ startedAt: at('2026-11-10T18:00:00Z') }), context([booking()]));
    expect(row).toMatchObject({ match_status: 'no_booking', req_id: 'req-1', matched_event_id: null, matched_candidate_id: null });
  });

  it('lets a notetaker join up to the early-join margin before the booked start, not a minute more', () => {
    expect(RECORDING_EARLY_JOIN_MINUTES).toBe(2);
    const start = at('2026-11-10T15:00:00Z').getTime();
    const early = (minutes: number, seconds = 0) => matchRecording(call({ startedAt: new Date(start - minutes * MIN - seconds * 1000) }), context([booking()])).match_status;
    expect(early(2)).toBe('matched');
    expect(early(2, 1)).toBe('no_booking');
    expect(early(3)).toBe('no_booking');
  });

  it('holds the call up to, not including, the booked end; with no end, from the early margin through the booked start', () => {
    expect(matchRecording(call({ startedAt: at('2026-11-10T15:44:59Z') }), context([booking()])).match_status).toBe('matched');
    expect(matchRecording(call({ startedAt: at('2026-11-10T15:45:00Z') }), context([booking()])).match_status).toBe('no_booking');
    const open = booking({ endedAt: null });
    expect(matchRecording(call({ startedAt: at('2026-11-10T14:59:00Z') }), context([open])).match_status).toBe('matched');
    expect(matchRecording(call({ startedAt: at('2026-11-10T15:00:00Z') }), context([open])).match_status).toBe('matched');
    expect(matchRecording(call({ startedAt: at('2026-11-10T15:01:00Z') }), context([open])).match_status).toBe('no_booking');
  });

  it('gives a back-to-back call to the slot it starts, not the one ending then (review 2026-12-09, Data #3)', () => {
    // Same interviewer, same role: A 10:00-11:00, B 11:00-12:00.
    const a = booking({ eventId: 'gh-evt-a', candidateId: 'gh-app-a', startedAt: at('2026-11-10T10:00:00Z'), endedAt: at('2026-11-10T11:00:00Z') });
    const b = booking({ eventId: 'gh-evt-b', candidateId: 'gh-app-b', startedAt: at('2026-11-10T11:00:00Z'), endedAt: at('2026-11-10T12:00:00Z') });
    for (const when of ['2026-11-10T10:59:00Z', '2026-11-10T11:00:00Z']) {
      expect(matchRecording(call({ startedAt: at(when) }), context([a, b]))).toMatchObject({ match_status: 'matched', matched_event_id: 'gh-evt-b', matched_candidate_id: 'gh-app-b' });
      expect(matchRecording(call({ startedAt: at(when) }), context([b, a]))).toMatchObject({ match_status: 'matched', matched_event_id: 'gh-evt-b' });
    }
    expect(matchRecording(call({ startedAt: at('2026-11-10T10:30:00Z') }), context([a, b]))).toMatchObject({ match_status: 'matched', matched_event_id: 'gh-evt-a' });
  });

  it('is ambiguous only when the two nearest applications were booked within a minute of each other', () => {
    const a = booking({ eventId: 'gh-evt-a', candidateId: 'gh-app-a', startedAt: at('2026-11-10T15:00:00Z') });
    const near = booking({ eventId: 'gh-evt-b', candidateId: 'gh-app-b', startedAt: at('2026-11-10T15:01:00Z') });
    expect(matchRecording(call({ startedAt: at('2026-11-10T15:00:30Z') }), context([a, near])).match_status).toBe('ambiguous');
    const later = booking({ eventId: 'gh-evt-c', candidateId: 'gh-app-c', startedAt: at('2026-11-10T15:01:01Z') });
    expect(matchRecording(call({ startedAt: at('2026-11-10T15:00:10Z') }), context([later, a]))).toMatchObject({ match_status: 'matched', matched_event_id: 'gh-evt-a' });
  });

  it('narrows overlapping bookings to the one with the call\'s interviewer on the panel', () => {
    const mine = booking({ eventId: 'gh-evt-1-int-1', candidateId: 'gh-app-1', interviewerIds: ['gh-hm-10'] });
    const theirs = booking({ eventId: 'gh-evt-2-int-2', candidateId: 'gh-app-2', interviewerIds: ['gh-hm-20'] });
    const row = matchRecording(call(), context([theirs, mine]));
    expect(row).toMatchObject({ match_status: 'matched', matched_event_id: 'gh-evt-1-int-1', matched_candidate_id: 'gh-app-1' });
  });

  it('is ambiguous when two applications fit the slot and the panel', () => {
    const a = booking({ eventId: 'gh-evt-1-int-1', candidateId: 'gh-app-1' });
    const b = booking({ eventId: 'gh-evt-2-int-2', candidateId: 'gh-app-2' });
    const row = matchRecording(call(), context([a, b]));
    expect(row).toMatchObject({ match_status: 'ambiguous', req_id: 'req-1', matched_event_id: null, matched_candidate_id: null });
  });

  it('is no_booking when the call\'s interviewers are known but on none of the panels in the slot', () => {
    const row = matchRecording(call(), context([booking({ interviewerIds: ['gh-hm-20'] })]));
    expect(row.match_status).toBe('no_booking');
  });

  it('takes the nearest application only when the call\'s interviewers narrowed the slot; unresolved, two applications are ambiguous (review N5)', () => {
    const a = booking({ eventId: 'gh-evt-a', candidateId: 'gh-app-a', startedAt: at('2026-11-10T10:00:00Z'), endedAt: at('2026-11-10T11:00:00Z') });
    const b = booking({ eventId: 'gh-evt-b', candidateId: 'gh-app-b', startedAt: at('2026-11-10T10:30:00Z'), endedAt: at('2026-11-10T11:30:00Z') });
    const late = call({ startedAt: at('2026-11-10T10:40:00Z') });
    // Dana resolves and sits on both panels: the nearest booked start wins.
    expect(matchRecording(late, context([a, b]))).toMatchObject({ match_status: 'matched', matched_event_id: 'gh-evt-b' });
    // Nobody resolves: two parallel interviews on one role, so no guess.
    const unknown = matchRecording({ ...late, interviewerNames: ['Someone Unknown'] }, context([a, b]));
    expect(unknown).toMatchObject({ match_status: 'ambiguous', matched_event_id: null, matched_candidate_id: null, interviewer_user_ids: [] });
    // One application with two bookings in the slot is still one application: nearest booking.
    const rebooked = booking({ eventId: 'gh-evt-a2', candidateId: 'gh-app-a', startedAt: at('2026-11-10T10:35:00Z'), endedAt: at('2026-11-10T11:35:00Z') });
    expect(matchRecording({ ...late, interviewerNames: ['Someone Unknown'] }, context([a, rebooked]))).toMatchObject({ match_status: 'matched', matched_event_id: 'gh-evt-a2' });
  });

  it('uses the whole slot when no interviewer resolves to a PlatoVue person', () => {
    const row = matchRecording(call({ interviewerNames: ['Someone Unknown'] }), context([booking({ interviewerIds: ['gh-hm-20'] })]));
    expect(row).toMatchObject({ match_status: 'matched', interviewer_user_ids: [], interviewer_count: 1 });
  });

  it('never resolves a name two people share', () => {
    const users = [
      { user_id: 'gh-hm-10', name: 'Dana Reyes', email: null },
      { user_id: 'gh-hm-11', name: 'Dana Reyes', email: null },
    ];
    expect(buildPeopleIndex(users).byName.has('dana reyes')).toBe(false);
    // Unresolved, so the slot alone decides: two applications there stay ambiguous.
    const a = booking({ candidateId: 'gh-app-1', interviewerIds: ['gh-hm-10'] });
    const b = booking({ eventId: 'gh-evt-2-int-2', candidateId: 'gh-app-2', interviewerIds: ['gh-hm-11'] });
    expect(matchRecording(call(), context([a, b], users))).toMatchObject({ match_status: 'ambiguous', interviewer_user_ids: [] });
  });

  it('resolves by email and by name despite case, spacing and "(C)" tags; a gh-recruiter id matches a gh-hm panel', () => {
    expect(personKey('  Dana   REYES (C) ')).toBe('dana reyes');
    const users = [{ user_id: 'gh-recruiter-10', name: 'Dana Reyes (C)', email: 'Dana@Example.test' }];
    const people = buildPeopleIndex(users);
    expect(people.byEmail.get('dana@example.test')).toBe('gh-hm-10');
    const byName = matchRecording(call({ interviewerNames: ['dana reyes'] }), context([booking()], users));
    expect(byName).toMatchObject({ match_status: 'matched', interviewer_user_ids: ['gh-hm-10'] });
    const byEmail = matchRecording(call({ interviewerNames: [], interviewerEmails: ['DANA@example.test'] }), context([booking()], users));
    expect(byEmail).toMatchObject({ match_status: 'matched', interviewer_user_ids: ['gh-hm-10'] });
  });

  it('pools bookings across every requisition sharing the number, and stores the matched booking\'s requisition (Data #4)', () => {
    const clone = booking({ eventId: 'gh-evt-9-int-1', candidateId: 'gh-app-9', reqId: 'req-2' });
    const ctx = context([clone]);
    ctx.reqIdByNumber.set('JR900003', ['req-1', 'req-2']);
    expect(matchRecording(call(), ctx)).toMatchObject({ match_status: 'matched', req_id: 'req-2', matched_event_id: 'gh-evt-9-int-1' });
    // Unmatched on a number two requisitions share: no requisition is guessed.
    expect(matchRecording(call({ startedAt: at('2026-11-10T18:00:00Z') }), ctx)).toMatchObject({ match_status: 'no_booking', req_id: null });
    // One requisition: kept even when unmatched.
    expect(matchRecording(call({ startedAt: at('2026-11-10T18:00:00Z') }), context([booking()]))).toMatchObject({ match_status: 'no_booking', req_id: 'req-1' });
  });

  it('takes the nearest booking when one application has two in the slot (a rebooked interview)', () => {
    const first = booking({ eventId: 'gh-evt-1-int-1', startedAt: at('2026-11-10T14:30:00Z'), endedAt: at('2026-11-10T15:30:00Z') });
    const second = booking({ eventId: 'gh-evt-1-int-9', startedAt: at('2026-11-10T15:00:00Z'), endedAt: at('2026-11-10T15:45:00Z') });
    const row = matchRecording(call(), context([first, second]));
    expect(row).toMatchObject({ match_status: 'matched', matched_event_id: 'gh-evt-1-int-9', matched_candidate_id: 'gh-app-1' });
  });

  it('carries no candidate name', () => {
    const row = matchRecording(call(), context([booking()]));
    expect(Object.keys(row).some(key => /candidate_name|name/i.test(key))).toBe(false);
  });
});

describe('bookingOf', () => {
  const event = (over: Record<string, unknown> = {}, meta: Record<string, unknown> | null = {}) => ({
    event_id: 'gh-evt-1-int-1', candidate_id: 'gh-app-1', event_type: 'INTERVIEW_SCHEDULED',
    metadata: meta === null ? null : { started_at: '2026-11-10T15:00:00Z', ended_at: '2026-11-10T15:45:00Z', interviewer_ids: ['gh-hm-10', 7], ...meta },
    ...over,
  });

  it('reads a booking from its metadata, for the three booking event types', () => {
    for (const type of ['INTERVIEW_SCHEDULED', 'INTERVIEW_COMPLETED', 'SCREEN_COMPLETED']) {
      expect(bookingOf(event({ event_type: type }), 'req-1')).toEqual({
        eventId: 'gh-evt-1-int-1', candidateId: 'gh-app-1', reqId: 'req-1',
        startedAt: at('2026-11-10T15:00:00Z'), endedAt: at('2026-11-10T15:45:00Z'), interviewerIds: ['gh-hm-10'],
      });
    }
  });

  it('flags a cancelled booking, and ignores other event types and rows with no start', () => {
    expect(bookingOf(event({}, { cancelled_at: '2026-11-09T12:00:00Z' }), 'req-1')).toMatchObject({ eventId: 'gh-evt-1-int-1', cancelled: true });
    expect(bookingOf(event(), 'req-1')).not.toHaveProperty('cancelled');
    expect(bookingOf(event({ event_type: 'STAGE_CHANGE' }), 'req-1')).toBeNull();
    expect(bookingOf(event({}, { started_at: null }), 'req-1')).toBeNull();
    expect(bookingOf(event({}, { started_at: 'not a date' }), 'req-1')).toBeNull();
    expect(bookingOf(event({}, null), 'req-1')).toBeNull();
  });

  it('keeps an unreadable end as null', () => {
    expect(bookingOf(event({}, { ended_at: 'later' }), 'req-1')?.endedAt).toBeNull();
  });

  it('matches a cancelled booking only when no live booking fits (held despite the cancel, Data #8)', () => {
    const cancelled = bookingOf(event({}, { cancelled_at: '2026-11-09T12:00:00Z' }), 'req-1')!;
    expect(matchRecording(call(), context([cancelled]))).toMatchObject({ match_status: 'matched', matched_event_id: 'gh-evt-1-int-1' });
    // A live booking in the same slot for another application wins, without making the call ambiguous.
    const live = booking({ eventId: 'gh-evt-2-int-2', candidateId: 'gh-app-2' });
    expect(matchRecording(call(), context([cancelled, live]))).toMatchObject({ match_status: 'matched', matched_event_id: 'gh-evt-2-int-2', matched_candidate_id: 'gh-app-2' });
  });
});
