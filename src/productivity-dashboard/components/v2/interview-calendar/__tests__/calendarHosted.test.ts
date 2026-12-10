/**
 * A hosted sitting (a lunch, a meet and greet, a walk-out) on a visit: it is
 * labelled as needing no scorecard, and its host is neither owed a card nor
 * counted as a vote, even when a card was filed on it.
 */
import { detailLinesOf, hostedNote, panelScorecards, visitDetailParts, visitHostedNote, visitVotes } from '../calendarFormat';
import { HOSTED_SITTING_LABEL, type CalendarInterview, type CalendarInterviewer, type CalendarVisit, type VisitFlags } from '../../../../services/interviewCalendarService';

const NOW = new Date(2026, 9, 8, 15, 0);
const at = (hour: number) => new Date(2026, 9, 5, hour);
const NO_FLAGS: VisitFlags = { inexperienced: 0, declined: 0, awaitingReply: 0, overdueScorecards: 0, lapsed: 0, rescheduled: 0, noInterviewers: 0 };

const person = (o: Partial<CalendarInterviewer> = {}): CalendarInterviewer => ({
  id: 'p1', name: 'Ada Lovelace', response: 'accepted', kitCount: 5, windowCount: 9, experienced: true, partial: false, scorecard: null, ...o,
} as CalendarInterviewer);

const interview = (o: Partial<CalendarInterview> = {}): CalendarInterview => ({
  eventId: 'e1', status: 'completed', datedBy: 'slot', closedBefore: null, candidateClosed: false, stage: 'ONSITE', kit: 'Onsite Panel',
  startedAt: at(10), endedAt: at(11), durationMin: 60, rescheduleCount: 0, cancelledAt: null, candidateId: 'c1', atsCandidateId: null,
  reqId: 'r1', reqTitle: 'Engineer', reqNumber: null, recruiterId: null, recruiterName: null, hiringManagerId: null, hiringManagerName: null,
  scheduledByName: null, scheduledById: null, interviewers: [person()], ...o,
} as CalendarInterview);

const visitOf = (interviews: CalendarInterview[]): CalendarVisit => ({
  key: 'k', day: at(0), stage: 'ONSITE', startedAt: interviews[0].startedAt, endedAt: interviews[interviews.length - 1].endedAt, interviews, first: interviews[0],
});

const onsite = interview({ interviewers: [person({ id: 'pat', name: 'Pat', scorecard: { submittedAt: at(14), recommendation: 'yes' } })] });
const lunch = interview({
  eventId: 'e2', kit: 'Candidate Lunch', startedAt: at(12), endedAt: at(13), hosted: true,
  interviewers: [person({ id: 'host', name: 'Host', scorecard: null })],
});
const lunchWithCard = interview({
  ...lunch, eventId: 'e3', interviewers: [person({ id: 'host', name: 'Host', scorecard: { submittedAt: at(15), recommendation: 'no' } })],
});

describe('hosted sittings on a visit', () => {
  it('labels a hosted sitting and nothing else', () => {
    expect(hostedNote(lunch)).toBe(HOSTED_SITTING_LABEL);
    expect(hostedNote(onsite)).toBeNull();
    expect(visitHostedNote([lunch])).toBe('No scorecard expected');
    expect(visitHostedNote([onsite, lunch])).toBe('No scorecard expected for Candidate Lunch');
    expect(visitHostedNote([onsite])).toBeNull();
  });

  it('owes no card from a host, however long ago it was', () => {
    const summary = panelScorecards(visitOf([onsite, lunch]), NOW);
    expect(summary.people.map(p => p.id)).toEqual(['pat']);
    expect(summary).toMatchObject({ due: 1, filed: 1, owed: 0, yes: 1 });
    expect(panelScorecards(visitOf([lunch]), NOW)).toMatchObject({ due: 0, owed: 0, people: [] });
  });

  it('counts no vote from a card filed on a hosted sitting', () => {
    expect(visitVotes([onsite, lunchWithCard]).map(v => v.id)).toEqual(['pat']);
    expect(panelScorecards(visitOf([lunchWithCard]), NOW).people).toEqual([]);
  });

  it('says so in the hover details, and only there', () => {
    const parts = visitDetailParts(visitOf([onsite, lunch]), NO_FLAGS, n => n);
    expect(parts.hostedNote).toBe('No scorecard expected for Candidate Lunch');
    expect(detailLinesOf(parts)).toContain('No scorecard expected for Candidate Lunch');
    const plain = visitDetailParts(visitOf([onsite]), NO_FLAGS, n => n);
    expect(plain.hostedNote).toBeNull();
    expect(detailLinesOf(plain).some(line => line.includes('scorecard expected'))).toBe(false);
  });
});
