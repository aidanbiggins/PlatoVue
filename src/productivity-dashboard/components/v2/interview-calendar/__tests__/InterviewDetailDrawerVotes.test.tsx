/**
 * In the interview drawer, an interviewer's vote is a badge beside the
 * experience badge once their scorecard is in: the vote is what the reader
 * came for, and whether they have run this interview before says if they
 * know what good looks like.
 */
import React from 'react';
import { render, screen, within } from '@testing-library/react';
import { InterviewDetailDrawer } from '../InterviewDetailDrawer';
import { DataMaskingProvider } from '../../../../contexts/DataMaskingContext';
import type { CalendarConfig, CalendarInterview, CalendarInterviewer, CalendarVisit } from '../../../../services/interviewCalendarService';

jest.mock('../../../../hooks/useIsMobile', () => ({ useIsMobile: () => false }));
jest.mock('../../../../../contexts/AuthContext', () => ({ useAuth: () => ({ currentOrg: { id: 'org' }, canViewCandidateNames: false }) }));

const NOW = new Date(2026, 9, 8, 15, 0);
const MONDAY = new Date(2026, 9, 5);
const at = (day: Date, hour: number) => { const d = new Date(day); d.setHours(hour, 0, 0, 0); return d; };
const config = { chaseAfterHours: 48, kitActiveMinInterviews: 3, kitWindowDays: 365, staleScheduledHours: 48 } as unknown as CalendarConfig;

const person = (o: Partial<CalendarInterviewer> = {}): CalendarInterviewer => ({
  id: 'p1', name: 'Ada Lovelace', response: 'accepted', kitCount: 5, windowCount: 9, experienced: true, partial: false, scorecard: null, ...o,
} as CalendarInterviewer);

const interview = (o: Partial<CalendarInterview> = {}): CalendarInterview => ({
  eventId: 'e1', status: 'completed', datedBy: 'slot', closedBefore: null, candidateClosed: false, stage: 'HM_SCREEN', kit: 'Hiring Manager Interview',
  startedAt: at(MONDAY, 12), endedAt: at(MONDAY, 12.5), durationMin: 30, rescheduleCount: 0,
  candidateId: 'gh-app-1', atsCandidateId: null, reqId: 'gh-job-1', reqTitle: 'Media Specialist', reqNumber: 'JR900008',
  recruiterId: null, recruiterName: null, hiringManagerId: null, hiringManagerName: null, scheduledByName: null, scheduledById: null,
  interviewers: [person()], ...o,
} as CalendarInterview);

// The slots below the scorecard summary: where each interviewer's own badges live.
const slots = () => within(screen.getByTestId('visit-interviews'));

const visit = (iv: CalendarInterview): CalendarVisit => ({ key: `v-${iv.eventId}`, day: MONDAY, stage: iv.stage, startedAt: iv.startedAt, endedAt: iv.endedAt, interviews: [iv], first: iv });

function renderDrawer(iv: CalendarInterview) {
  localStorage.setItem('dataMaskingEnabled', 'false');
  render(<DataMaskingProvider><InterviewDetailDrawer visit={visit(iv)} now={NOW} config={config} historyNote={null} onClose={() => {}} /></DataMaskingProvider>);
}

it('shows the vote as a badge beside the experience badge once the scorecard is in', () => {
  renderDrawer(interview({ interviewers: [
    person({ id: 'p1', name: 'Lior Halvorsen', scorecard: null }),
    person({ id: 'p2', name: 'Augustin Ruiz', scorecard: { submittedAt: at(NOW, 9), recommendation: 'no' } }),
  ] }));
  // Both are experienced, and both keep that badge; only Augustin has a vote badge too.
  expect(screen.getAllByText('Experienced')).toHaveLength(2);
  // Augustin voted No: the vote badge, and the scorecard line says it too.
  expect(slots().getAllByText('No')).toHaveLength(2);
  expect(screen.getByText(/Scorecard in/).textContent).toMatch(/Scorecard in · No · /);
});

it('labels a filed scorecard with no recommendation, and never calls it a vote', () => {
  renderDrawer(interview({ interviewers: [person({ scorecard: { submittedAt: at(NOW, 9), recommendation: null } })] }));
  expect(slots().getByText('No recommendation')).toBeTruthy();
  expect(screen.getByText('Experienced')).toBeTruthy();
  expect(screen.getByText(/Scorecard in/).textContent).toMatch(/no recommendation recorded/);
});

it('keeps the experience badge on a booked interview', () => {
  renderDrawer(interview({ status: 'booked', startedAt: at(NOW, 17), endedAt: at(NOW, 18), interviewers: [person({ experienced: false, kitCount: 1 })] }));
  expect(screen.getByText('New to this interview')).toBeTruthy();
});

describe('a sitting recorded only by its scorecard', () => {
  // Greenhouse keeps the card's day at a placeholder noon: a date, never a time.
  const recorded = (o: Partial<CalendarInterview> = {}) => interview({
    status: 'recorded', datedBy: 'interview_day', startedAt: at(MONDAY, 12), endedAt: null, durationMin: null,
    interviewers: [person({ id: 'p2', name: 'Augustin Ruiz', scorecard: { submittedAt: at(MONDAY, 19), recommendation: 'yes' } })],
    ...o,
  });

  it('carries the words on its badge, prints the day with no clock, and says nobody scheduled it', () => {
    renderDrawer(recorded());
    expect(screen.getByText('Recorded by scorecard, not scheduled in Greenhouse')).toBeTruthy();
    expect(screen.getAllByText(/Mon, Oct 5 · time not recorded/).length).toBeGreaterThan(0);
    expect(screen.queryByText(/12:00 PM/)).toBeNull();
    expect(screen.queryByText(/no end recorded/)).toBeNull();
    expect(screen.getByText('Scheduled by').nextElementSibling?.textContent).toBe('Not scheduled in Greenhouse, recorded by scorecard');
    // The vote badge and the scorecard line say Yes, with no "7h after": there was no slot to measure from.
    expect(slots().getAllByText('Yes')).toHaveLength(2);
    expect(screen.getByText(/Scorecard in/).textContent).toBe('Scorecard in · Yes');
    expect(screen.getByText('Experienced')).toBeTruthy();
  });

  it('says when the card\'s submission dates it, and still says nothing about latency', () => {
    renderDrawer(recorded({ datedBy: 'submission', startedAt: at(MONDAY, 19) }));
    expect(screen.getByText('Recorded by scorecard, not scheduled in Greenhouse, dated by scorecard submission')).toBeTruthy();
    expect(screen.getAllByText(/Mon, Oct 5 · time not recorded · dated by scorecard submission/).length).toBeGreaterThan(0);
    expect(screen.getByText(/Scorecard in/).textContent).toBe('Scorecard in · Yes');
    expect(screen.queryByText(/within the hour|h after|d after/)).toBeNull();
  });
});

it('explains Experienced only when some slot has an interviewer and an interview name to judge them on', () => {
  renderDrawer(interview({ interviewers: [] }));
  expect(screen.getByText('No interviewer recorded in Greenhouse.')).toBeTruthy();
  expect(screen.queryByText(/Experienced means/)).toBeNull();
});

it('keeps the Experienced footnote under a panel it describes', () => {
  renderDrawer(interview());
  expect(screen.getByText(/Experienced means 3 or more completed interviews/)).toBeTruthy();
});

it('titles the drawer with the candidate and puts the stage, day and time under it (interview-calendar-12)', () => {
  renderDrawer(interview());
  expect(screen.queryByRole('heading', { name: 'HM screen' })).toBeNull();
  expect(screen.getByText(/^HM screen · Mon, Oct 5 · /)).toBeTruthy();
  // No Greenhouse link for this candidate, so no second candidate line: the section is the role.
  expect(screen.getByText('Role')).toBeTruthy();
  expect(screen.queryByText('Candidate and role')).toBeNull();
});

it('names a Greenhouse-synced candidate once, in the title, with a link to their record in the section (interview-calendar-12)', () => {
  renderDrawer(interview({ candidateId: 'gh-app-1', atsCandidateId: '42' }));
  const title = screen.getByRole('heading', { level: 2 }).textContent ?? '';
  expect(title).toBeTruthy();
  expect(screen.getAllByText(title)).toHaveLength(1);
  expect(screen.getByText('Role')).toBeTruthy();
  expect(screen.queryByText('Candidate and role')).toBeNull();
  const link = screen.getByRole('link', { name: 'Open candidate in Greenhouse' });
  expect(link.getAttribute('href')).toContain('/people/42?application_id=1');
});
