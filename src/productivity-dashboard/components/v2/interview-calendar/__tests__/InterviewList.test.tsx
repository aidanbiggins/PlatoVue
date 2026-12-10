/**
 * The week as a table: an owed scorecard reads as overdue (warning) once it
 * passes the chase mark on a candidate still in play, and a booked interview
 * an interviewer declined says so.
 */
import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { InterviewList } from '../InterviewList';
import { DataMaskingProvider } from '../../../../contexts/DataMaskingContext';
import type { CalendarInterview, CalendarInterviewer } from '../../../../services/interviewCalendarService';

jest.mock('../../../../hooks/useIsMobile', () => ({ useIsMobile: () => false }));
jest.mock('../../../../../contexts/AuthContext', () => ({ useAuth: () => ({ currentOrg: { id: 'org' }, canViewCandidateNames: false }) }));

const NOW = new Date(2026, 8, 30, 15, 0);
const hoursAgo = (h: number) => new Date(NOW.getTime() - h * 3600000);

const person = (o: Partial<CalendarInterviewer> = {}): CalendarInterviewer => ({
  id: 'p1', name: 'Ada Lovelace', response: 'accepted', kitCount: 5, windowCount: 9, experienced: true, partial: false, scorecard: null, ...o,
} as CalendarInterviewer);

const interview = (o: Partial<CalendarInterview>): CalendarInterview => ({
  eventId: 'e1', status: 'completed', datedBy: 'slot', closedBefore: null, candidateClosed: false, stage: 'ONSITE', kit: 'Technical Interview',
  startedAt: hoursAgo(31), endedAt: hoursAgo(30), durationMin: 60, rescheduleCount: 0,
  candidateId: 'gh-app-1', atsCandidateId: null, reqId: 'gh-job-1', reqTitle: 'Engineer', reqNumber: 'JR1',
  recruiterId: null, recruiterName: null, hiringManagerId: null, hiringManagerName: null, scheduledByName: null, scheduledById: null,
  interviewers: [person()], ...o,
} as CalendarInterview);

function renderList(interviews: CalendarInterview[], chaseAfterHours?: number) {
  localStorage.setItem('dataMaskingEnabled', 'false');
  render(
    <DataMaskingProvider>
      <InterviewList interviews={interviews} now={NOW} onOpen={() => {}} config={chaseAfterHours === undefined ? undefined : { chaseAfterHours }} />
    </DataMaskingProvider>,
  );
}

it('marks an owed scorecard as overdue once it passes the chase mark', () => {
  renderList([interview({ endedAt: hoursAgo(30) })], 24);
  expect(screen.getByText('1 scorecard owed').className).toContain('text-warning');
});

it('keeps an owed scorecard muted before the chase mark', () => {
  renderList([interview({ endedAt: hoursAgo(30) })], 48);
  expect(screen.getByText('1 scorecard owed').className).toContain('text-muted-foreground');
});

it('does not chase a scorecard on a candidate since closed', () => {
  renderList([interview({ endedAt: hoursAgo(100), candidateClosed: true })], 24);
  expect(screen.getByText('1 not filed · candidate closed').className).toContain('text-muted-foreground');
});

it('says when an interviewer declined a booked interview', () => {
  const ahead = new Date(NOW.getTime() + 24 * 3600000);
  renderList([interview({ status: 'booked', startedAt: ahead, endedAt: new Date(ahead.getTime() + 3600000), interviewers: [person({ response: 'declined' })] })]);
  const declined = screen.getByText('· declined', { exact: false });
  expect(declined.className).toContain('text-destructive');
});

it('says nothing about declines on a booked interview everyone accepted', () => {
  const ahead = new Date(NOW.getTime() + 24 * 3600000);
  renderList([interview({ status: 'booked', startedAt: ahead, endedAt: new Date(ahead.getTime() + 3600000) })]);
  expect(screen.queryByText('· declined', { exact: false })).toBeNull();
});

it('shows a sitting recorded only by its scorecard with its day, no clock, and the words', () => {
  // The card named Monday Sep 28; Greenhouse keeps that day at a placeholder noon.
  renderList([interview({ status: 'recorded', datedBy: 'interview_day', startedAt: new Date(2026, 8, 28, 12), endedAt: null, durationMin: null, interviewers: [person({ scorecard: { submittedAt: new Date(2026, 8, 28, 16), recommendation: 'yes' } })] })], 24);
  expect(screen.getByText('Mon Sep 28')).toBeTruthy();
  expect(screen.getByText('time not recorded')).toBeTruthy();
  expect(screen.queryByText(/12:00 PM/)).toBeNull();
  expect(screen.getByText('Recorded by scorecard, not scheduled in Greenhouse')).toBeTruthy();
  expect(screen.getByText(/^Recorded by scorecard ·/).textContent).toBe('Recorded by scorecard · Yes');
  expect(screen.queryByText(/All scorecards in|owed|Scheduled by/)).toBeNull();
  expect(screen.getByRole('row', { name: /Mon Sep 28 time not recorded, Technical Interview/ })).toBeTruthy();
});

describe('rows that need a look', () => {
  const ahead = new Date(NOW.getTime() + 24 * 3600000);
  const nobody = interview({ eventId: 'none-1', status: 'booked', startedAt: ahead, endedAt: new Date(ahead.getTime() + 3600000), interviewers: [] });
  const fine = interview({ eventId: 'ok-1', status: 'booked', startedAt: new Date(ahead.getTime() + 7200000), endedAt: new Date(ahead.getTime() + 10800000) });

  it('carry the board\'s amber line under the status, and "None recorded" reads amber where the calendar counts it', () => {
    renderList([fine, nobody], 24);
    const rows = screen.getAllByRole('row').slice(1);
    const flagged = rows.find(r => r.textContent?.includes('None recorded')) as HTMLElement;
    expect(within(flagged).getByText('No interviewer').closest('.text-warning')).toBeTruthy();
    expect(within(flagged).getByText('None recorded').className).toContain('text-warning');
    expect(rows.find(r => r.textContent?.includes('Ada Lovelace'))?.textContent).not.toContain('No interviewer');
  });

  it('do not mark an interview that did not happen as missing its panel; "None recorded" is then a plain fact', () => {
    renderList([interview({ eventId: 'lapsed-1', status: 'lapsed', startedAt: hoursAgo(80), endedAt: hoursAgo(79), interviewers: [] })], 24);
    expect(screen.getByText('None recorded').className).toContain('text-muted-foreground');
    // The status says it in full, in amber, and once: no flag line repeats it.
    expect(screen.getByText('Did not happen (cancelled or never marked)').className).toContain('text-warning');
    expect(screen.queryByText('Did not happen')).toBeNull();
    expect(screen.getAllByRole('row')[1].textContent?.match(/Did not happen/g)).toHaveLength(1);
  });

  it('sort first on Status', () => {
    renderList([fine, nobody], 24);
    fireEvent.click(screen.getByRole('columnheader', { name: 'Status, sortable' }));
    const rows = screen.getAllByRole('row').slice(1);
    expect(rows[0].textContent).toContain('None recorded');
    expect(rows[1].textContent).toContain('Ada Lovelace');
  });
});

it('prints the stage once when the interview has no recorded name', () => {
  renderList([interview({ kit: null, stage: 'HM_SCREEN' })], 24);
  const row = screen.getAllByRole('row')[1];
  expect(row.textContent?.match(/HM screen/g)).toHaveLength(1);
});

it('offers a jump to the page with the first interview still to come on a week under way', () => {
  // 30 completed rows before now, then one booked ahead: the booked row is on page two.
  const rows = Array.from({ length: 30 }, (_, i) => interview({ eventId: `past-${i}`, startedAt: hoursAgo(60 - i), endedAt: hoursAgo(59 - i) }));
  const ahead = new Date(NOW.getTime() + 3600000);
  // One under way: started half an hour ago, ends in half an hour. It has started but is not over.
  const underWay = interview({ eventId: 'now', status: 'booked', startedAt: new Date(NOW.getTime() - 1800000), endedAt: new Date(NOW.getTime() + 1800000) });
  renderList([...rows, underWay, interview({ eventId: 'next', status: 'booked', startedAt: ahead, endedAt: new Date(ahead.getTime() + 3600000) })], 24);
  expect(screen.getByText('31 of 32 have started.')).toBeTruthy();
  expect(screen.queryByText(/are over/)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Jump to now' }));
  expect(screen.getAllByRole('row').slice(1)).toHaveLength(7);
  expect(screen.getAllByRole('row').slice(1).map(r => r.textContent).join(' ')).toContain('Booked');
  // On the page with what is next, the link has nothing to do.
  expect(screen.queryByRole('button', { name: 'Jump to now' })).toBeNull();
});
