/**
 * roleInterviewsService with hosted sittings (a lunch, a meet and greet, a
 * walk-out: the step expects no scorecard). The sitting stays in the
 * candidate's interviews as the record of who covered it, and counts toward
 * nothing: no owed or overdue card, no filed card or vote, nothing booked
 * ahead, no stage of its own while an interview names one. Its host reads
 * 'hosted' once. Without a hosted sitting every result is as before.
 */
import type { CalendarInterview, CalendarInterviewer } from '../interviewCalendarService';
import { groupInterviewsByCandidate, interviewerResults } from '../roleInterviewsService';

const now = new Date(2026, 9, 5, 12);
const config = { chaseAfterHours: 48 };
const panelist = (id: string, scorecard: string | null | false): CalendarInterviewer => ({
  id, name: id, response: 'accepted', kitCount: 1, windowCount: 1, experienced: true, partial: false,
  scorecard: scorecard === false ? null : { submittedAt: now, recommendation: scorecard },
});
function iv(eventId: string, start: Date, interviewers: CalendarInterviewer[], o: Partial<CalendarInterview> = {}): CalendarInterview {
  return {
    eventId, status: 'completed', datedBy: 'slot', closedBefore: null, candidateClosed: false, stage: 'ONSITE', kit: 'Loop', startedAt: start, endedAt: null,
    durationMin: 60, rescheduleCount: 0, candidateId: 'gh-app-1', atsCandidateId: '1', reqId: 'gh-job-1', reqTitle: 'Role', reqNumber: 'JR1',
    recruiterId: null, recruiterName: null, hiringManagerId: null, hiringManagerName: null, scheduledByName: null, scheduledById: null, interviewers, ...o,
  } as CalendarInterview;
}
const lunch = (eventId: string, start: Date, interviewers: CalendarInterviewer[], o: Partial<CalendarInterview> = {}) =>
  iv(eventId, start, interviewers, { kit: 'Candidate Lunch', hosted: true, ...o });

const onsite = iv('e1', new Date(2026, 8, 8, 10), [panelist('a', 'yes'), panelist('b', false)]);

describe('groupInterviewsByCandidate with a hosted sitting', () => {
  it('owes nothing on it, tallies no card filed on it, and keeps it in the list', () => {
    const [group] = groupInterviewsByCandidate([
      onsite,
      // Held lunch, the host filed no card: not owed.
      lunch('e2', new Date(2026, 8, 8, 12), [panelist('h', false)]),
      // A card someone filed on a lunch anyway: not a vote.
      lunch('e3', new Date(2026, 8, 9, 12), [panelist('k', 'strong_yes')]),
    ], new Map(), now, config);
    expect(group.scorecards).toEqual({ filed: 1, owed: 1, overdue: 1 });
    expect(group.filedScorecards.map(card => card.iv.eventId)).toEqual(['e1']);
    expect(group.votes).toEqual({ yes: 1, no: 0, noDecision: 0, unrecorded: 0 });
    expect(group.interviews.map(item => item.eventId)).toEqual(['e3', 'e2', 'e1']);
    // The host is among the people: the record of who covered it.
    expect(group.interviewers.map(p => p.id)).toEqual(['a', 'b', 'h', 'k']);
  });

  it('counts no hosted booking ahead', () => {
    const [group] = groupInterviewsByCandidate([
      onsite,
      lunch('e2', new Date(2026, 9, 9, 12), [panelist('h', false)], { status: 'booked' }),
      iv('e3', new Date(2026, 9, 9, 14), [panelist('a', false)], { status: 'booked' }),
    ], new Map(), now, config);
    expect(group.upcoming).toBe(1);
  });

  it('names no stage from a lunch while an interview names one; with only lunches, theirs', () => {
    const [mixed] = groupInterviewsByCandidate([
      iv('e1', new Date(2026, 8, 8, 10), [panelist('a', 'yes')], { stage: 'HM_SCREEN' }),
      lunch('e2', new Date(2026, 8, 9, 12), [panelist('h', false)], { stage: 'FINAL' }),
    ], new Map(), now, config);
    expect(mixed.stages).toEqual(['HM_SCREEN']);
    expect(mixed.furthestStage).toBe('HM_SCREEN');
    const [only] = groupInterviewsByCandidate([lunch('e2', new Date(2026, 8, 9, 12), [panelist('h', false)], { stage: 'FINAL' })], new Map(), now, config);
    expect(only.stages).toEqual(['FINAL']);
    expect(only.scorecards).toEqual({ filed: 0, owed: 0, overdue: 0 });
  });

  it('is unchanged without a hosted sitting', () => {
    const rows = [onsite, iv('e2', new Date(2026, 8, 9, 12), [panelist('c', 'no')], { stage: 'FINAL' }), iv('e3', new Date(2026, 9, 9), [panelist('a', false)], { status: 'booked' })];
    const [group] = groupInterviewsByCandidate(rows, new Map(), now, config);
    expect(group).toMatchObject({ upcoming: 1, stages: ['ONSITE', 'FINAL'], scorecards: { filed: 2, owed: 1, overdue: 1 } });
  });
});

describe('interviewerResults with a hosted sitting', () => {
  it('gives a host who only hosted one quiet hosted mark, never owed, a vote or booked', () => {
    const [group] = groupInterviewsByCandidate([
      onsite,
      lunch('e2', new Date(2026, 8, 8, 12), [panelist('h', 'yes'), panelist('a', false)]),
      lunch('e3', new Date(2026, 9, 9, 12), [panelist('h', false), panelist('n', false)], { status: 'booked' }),
    ], new Map(), now, config);
    const results = interviewerResults(group, now, config);
    const marks = Object.fromEntries(results.map(r => [r.id, r.marks.map(m => m.kind)]));
    // a interviewed (a vote) and also hosted: the vote alone.
    expect(marks.a).toEqual(['vote']);
    expect(marks.b).toEqual(['owed']);
    expect(marks.h).toEqual(['hosted']);
    // Booked only on a lunch ahead: hosted, not "booked".
    expect(marks.n).toEqual(['hosted']);
  });
});
