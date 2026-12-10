/**
 * The calendar's list: each name opens its page (the role, its hiring
 * manager, the recruiter, each interviewer) while the rest of the row still
 * opens the visit. The Greenhouse mark beside the title stays. A scheduler
 * links only when they have a recruiter page, as the visit drawer decides.
 */
import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { InterviewList } from '../InterviewList';
import { CalendarPersonLinksProvider } from '../calendarPersonLinks';
import { DataMaskingProvider } from '../../../../contexts/DataMaskingContext';
import { hiringManagerPath, interviewerPath, recruiterPath, rolePath } from '../../../../routes/entityPaths';
import type { CalendarInterview, CalendarInterviewer } from '../../../../services/interviewCalendarService';

jest.mock('../../../../hooks/useIsMobile', () => ({ useIsMobile: () => false }));
jest.mock('../../../../../contexts/AuthContext', () => ({ useAuth: () => ({ currentOrg: { id: 'org' }, canViewCandidateNames: false }) }));

const NOW = new Date(2026, 8, 30, 15, 0);
const hoursAgo = (h: number) => new Date(NOW.getTime() - h * 3600000);
const person = (o: Partial<CalendarInterviewer> = {}): CalendarInterviewer => ({
  id: 'p1', name: 'Ada Lovelace', response: 'accepted', kitCount: 5, windowCount: 9, experienced: true, partial: false, scorecard: null, ...o,
} as CalendarInterviewer);
const interview = (o: Partial<CalendarInterview> = {}): CalendarInterview => ({
  eventId: 'e1', status: 'completed', datedBy: 'slot', closedBefore: null, candidateClosed: false, stage: 'ONSITE', kit: 'Technical Interview',
  startedAt: hoursAgo(31), endedAt: hoursAgo(30), durationMin: 60, rescheduleCount: 0,
  candidateId: 'gh-app-1', atsCandidateId: null, reqId: 'gh-job-1', reqTitle: 'Engineer', reqNumber: 'JR1',
  recruiterId: 'rec-7', recruiterName: 'Rita Recruiter', hiringManagerId: 'hm-9', hiringManagerName: 'Hal Manager',
  scheduledByName: 'Sigrid Coordinator', scheduledById: 'coord-1',
  interviewers: [person()], ...o,
} as CalendarInterview);

function Where() {
  const location = useLocation();
  return <output data-testid="where">{`${location.pathname}${location.search}`}</output>;
}
const where = () => screen.getByTestId('where').textContent;

function renderList(onOpen: (iv: CalendarInterview) => void, recruiterPages: string[] = []) {
  localStorage.setItem('dataMaskingEnabled', 'false');
  render(
    <DataMaskingProvider>
      <MemoryRouter initialEntries={['/interview-calendar']}>
        <CalendarPersonLinksProvider value={{ openPerson: () => {}, hasRecruiterPage: id => recruiterPages.includes(id) }}>
          <InterviewList interviews={[interview()]} now={NOW} onOpen={onOpen} />
        </CalendarPersonLinksProvider>
        <Where />
      </MemoryRouter>
    </DataMaskingProvider>,
  );
}

const row = () => within(screen.getByRole('table')).getAllByRole('row').find(r => r.parentElement?.tagName === 'TBODY')!;

it('every name opens its page and never the visit; the row still opens the visit', () => {
  const onOpen = jest.fn();
  renderList(onOpen);
  fireEvent.click(within(row()).getAllByRole('cell')[0]);
  expect(onOpen).toHaveBeenCalledTimes(1);

  fireEvent.click(within(row()).getByRole('button', { name: 'Engineer' }));
  expect(where()).toBe(rolePath('gh-job-1'));
  fireEvent.click(within(row()).getByRole('button', { name: 'Hal Manager' }));
  expect(where()).toBe(hiringManagerPath('hm-9'));
  fireEvent.click(within(row()).getByRole('button', { name: 'Rita Recruiter' }));
  expect(where()).toBe(recruiterPath('rec-7'));
  fireEvent.click(within(row()).getByRole('button', { name: 'Ada Lovelace' }));
  expect(where()).toBe(interviewerPath('p1'));
  expect(onOpen).toHaveBeenCalledTimes(1);
  // The job's Greenhouse link stays beside the title.
  expect(within(row()).getByRole('link', { name: 'Open JR1 in Greenhouse' })).toBeTruthy();
});

it('a scheduler without a recruiter page stays text; with one, it links', () => {
  renderList(() => {});
  expect(within(row()).queryByRole('button', { name: 'Sigrid Coordinator' })).toBeNull();
  expect(within(row()).getByText(/Scheduled by Sigrid Coordinator/)).toBeTruthy();
});

it('a scheduler with a recruiter page opens it', () => {
  renderList(() => {}, ['coord-1']);
  fireEvent.click(within(row()).getByRole('button', { name: 'Sigrid Coordinator' }));
  expect(where()).toBe(recruiterPath('coord-1'));
});
