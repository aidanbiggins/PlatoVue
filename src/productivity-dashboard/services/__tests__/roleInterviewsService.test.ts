/**
 * roleInterviewsService: the scorecard votes. Greenhouse records an overall
 * recommendation on each scorecard (strong_yes, yes, no, definitely_not,
 * no_decision, or none); the tally folds strong yes with yes and definitely
 * not with no, counts no decision on its own, and never turns a missing
 * recommendation into a vote. The group carries the filed scorecards behind
 * its count so the screen can open them without recomputing.
 */
import type { CalendarInterview, CalendarInterviewer } from '../interviewCalendarService';
import { groupInterviewsByCandidate, tallyVotes, voteOf, type FiledScorecard } from '../roleInterviewsService';

const now = new Date(2026, 9, 5, 12);
const panelist = (id: string, scorecard: string | null | false): CalendarInterviewer => ({
  id, name: id, response: 'accepted', kitCount: 1, windowCount: 1, experienced: true, partial: false,
  scorecard: scorecard === false ? null : { submittedAt: now, recommendation: scorecard },
});
function iv(eventId: string, start: Date, interviewers: CalendarInterviewer[], status: CalendarInterview['status'] = 'completed'): CalendarInterview {
  return {
    eventId, status, datedBy: status === 'recorded' ? 'interview_day' : 'slot', closedBefore: null, candidateClosed: false, stage: 'ONSITE', kit: 'Loop', startedAt: start, endedAt: null,
    durationMin: 60, rescheduleCount: 0, candidateId: 'gh-app-1', atsCandidateId: '1', reqId: 'gh-job-1', reqTitle: 'Role', reqNumber: 'JR1',
    recruiterId: null, recruiterName: null, hiringManagerId: null, hiringManagerName: null, scheduledByName: null, scheduledById: null, interviewers,
  } as CalendarInterview;
}
const card = (recommendation: string | null): FiledScorecard => ({ iv: iv('e', now, []), interviewer: { ...panelist('u', recommendation), scorecard: { submittedAt: now, recommendation } } });

describe('voteOf', () => {
  it.each([
    ['strong_yes', 'yes'], ['yes', 'yes'], ['no', 'no'], ['definitely_not', 'no'], ['no_decision', 'noDecision'],
  ])('folds %s to %s', (recommendation, vote) => {
    expect(voteOf(recommendation)).toBe(vote);
  });
  it('is null when none was recorded or the value is not one Greenhouse defines', () => {
    expect(voteOf(null)).toBeNull();
    expect(voteOf(undefined)).toBeNull();
    expect(voteOf('')).toBeNull();
    expect(voteOf('mixed')).toBeNull();
  });
});

describe('tallyVotes', () => {
  it('counts each side, no decision apart, and a missing recommendation as unrecorded', () => {
    expect(tallyVotes([card('strong_yes'), card('yes'), card('definitely_not'), card('no_decision'), card(null), card('no')])).toEqual({ yes: 2, no: 2, noDecision: 1, unrecorded: 1 });
  });
  it('counts a value Greenhouse does not define on no side', () => {
    expect(tallyVotes([card('mixed')])).toEqual({ yes: 0, no: 0, noDecision: 0, unrecorded: 0 });
  });
});

describe('groupInterviewsByCandidate scorecards', () => {
  it('carries the filed scorecards behind the count, latest interview first, and tallies their votes', () => {
    const [group] = groupInterviewsByCandidate([
      iv('e1', new Date(2026, 8, 1), [panelist('a', null)]),
      iv('e2', new Date(2026, 8, 8), [panelist('a', 'yes'), panelist('b', false), panelist('c', 'definitely_not')]),
      // Booked, not held: no scorecard is counted either way.
      iv('e3', new Date(2026, 9, 9), [panelist('a', false)], 'booked'),
    ], new Map(), now, { chaseAfterHours: 48 });
    expect(group.scorecards).toEqual({ filed: 3, owed: 1, overdue: 1 });
    expect(group.filedScorecards).toHaveLength(group.scorecards.filed);
    expect(group.filedScorecards.map(({ iv: item, interviewer }) => `${item.eventId}:${interviewer.id}:${interviewer.scorecard.recommendation}`)).toEqual(['e2:a:yes', 'e2:c:definitely_not', 'e1:a:null']);
    expect(group.votes).toEqual({ yes: 1, no: 1, noDecision: 0, unrecorded: 1 });
  });

  it('counts a sitting recorded only by its scorecard as held: its card is filed, nothing is owed', () => {
    const [group] = groupInterviewsByCandidate([
      iv('e1', new Date(2026, 8, 8), [panelist('a', 'yes'), panelist('b', false)]),
      iv('e2', new Date(2026, 8, 9), [panelist('c', 'strong_yes')], 'recorded'),
    ], new Map(), now, { chaseAfterHours: 48 });
    expect(group.scorecards).toEqual({ filed: 2, owed: 1, overdue: 1 });
    expect(group.filedScorecards.map(({ iv: item, interviewer }) => `${item.eventId}:${interviewer.id}`)).toEqual(['e2:c', 'e1:a']);
    expect(group.votes).toEqual({ yes: 2, no: 0, noDecision: 0, unrecorded: 0 });
    expect(group.interviewers.map(p => p.id)).toEqual(['a', 'b', 'c']);
  });
});
