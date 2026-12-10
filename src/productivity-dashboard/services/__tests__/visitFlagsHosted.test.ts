/**
 * A hosted sitting (a lunch, a meet and greet, a walk-out) never makes a
 * visit "need a look": not for a declined invite, an unanswered one, a lapse,
 * a missing panel or an owed card. An interview on the same visit is flagged
 * exactly as before.
 */
import { visitFlags, type CalendarConfig, type CalendarInterview, type CalendarInterviewer } from '../interviewCalendarService';
import { DEFAULT_INTERVIEWER_LOAD_CONFIG } from '../interviewerLoadConfig';

const NOW = new Date(2026, 9, 8, 9);
const config = { ...DEFAULT_INTERVIEWER_LOAD_CONFIG } as CalendarConfig;
const later = (hour: number) => new Date(2026, 9, 8, hour);

const person = (o: Partial<CalendarInterviewer>): CalendarInterviewer => ({
  id: 'p', name: 'P', response: 'accepted', kitCount: 5, windowCount: 9, experienced: true, partial: false, scorecard: null, ...o,
} as CalendarInterviewer);

const sitting = (o: Partial<CalendarInterview>): CalendarInterview => ({
  eventId: 'e', status: 'booked', datedBy: 'slot', closedBefore: null, candidateClosed: false, stage: 'ONSITE', kit: 'Onsite Panel',
  startedAt: later(13), endedAt: later(14), durationMin: 60, rescheduleCount: 0, cancelledAt: null, candidateId: 'c1', atsCandidateId: null,
  reqId: 'r1', reqTitle: 'Engineer', reqNumber: null, recruiterId: null, recruiterName: null, hiringManagerId: null, hiringManagerName: null,
  scheduledByName: null, scheduledById: null, interviewers: [person({})], ...o,
} as CalendarInterview);

const NONE = { inexperienced: 0, declined: 0, awaitingReply: 0, overdueScorecards: 0, lapsed: 0, rescheduled: 0, noInterviewers: 0 };

describe('visitFlags on a hosted sitting', () => {
  const lunch = sitting({
    eventId: 'lunch', kit: 'Candidate Lunch', hosted: true,
    interviewers: [person({ id: 'h1', response: 'declined' }), person({ id: 'h2', response: 'needs_action' })],
  });

  it('raises nothing for a booked lunch a host declined or has not answered', () => {
    expect(visitFlags({ interviews: [lunch] }, NOW, config)).toEqual(NONE);
  });

  it('raises nothing for a lunch that lapsed, was rescheduled, or has nobody on it', () => {
    expect(visitFlags({ interviews: [sitting({ eventId: 'l2', hosted: true, status: 'lapsed' })] }, NOW, config)).toEqual(NONE);
    expect(visitFlags({ interviews: [sitting({ eventId: 'l3', hosted: true, rescheduleCount: 2, interviewers: [] })] }, NOW, config)).toEqual(NONE);
  });

  it('flags the onsite on the same visit as before, and only it', () => {
    const onsite = sitting({ eventId: 'onsite', interviewers: [person({ id: 'i1', response: 'declined' })] });
    expect(visitFlags({ interviews: [onsite, lunch] }, NOW, config)).toEqual({ ...NONE, declined: 1 });
    expect(visitFlags({ interviews: [onsite, lunch] }, NOW, config)).toEqual(visitFlags({ interviews: [onsite] }, NOW, config));
  });

  it('flags the same lunch as an interview when the step is not hosted', () => {
    const counted = { ...lunch, hosted: undefined };
    expect(visitFlags({ interviews: [counted] }, NOW, config)).toMatchObject({ declined: 1, awaitingReply: 1 });
  });
});
