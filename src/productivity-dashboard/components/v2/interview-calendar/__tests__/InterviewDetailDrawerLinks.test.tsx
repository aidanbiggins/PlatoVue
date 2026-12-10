/**
 * The visit drawer's names lead somewhere. The role keeps its Greenhouse
 * link and gains "Open role"; the hiring manager, the recruiter and each
 * interviewer open their pages; Scheduled by links only to a recruiter page
 * that exists; the filter beside an interviewer narrows this calendar.
 * Every link closes the drawer first.
 */
import React from 'react';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { addDays, startOfWeek } from 'date-fns';
import { InterviewCalendarV2 } from '../InterviewCalendarV2';
import { EvidenceProvider } from '../../evidence/EvidenceProvider';
import { DataMaskingProvider } from '../../../../contexts/DataMaskingContext';
import { useDashboard } from '../../../../hooks/useDashboardContext';
import { useIsMobile } from '../../../../hooks/useIsMobile';
import { EventType, type Event } from '../../../../types';

jest.mock('../../../../hooks/useDashboardContext', () => ({ useDashboard: jest.fn() }));
jest.mock('../../../../hooks/useIsMobile', () => ({ useIsMobile: jest.fn() }));
jest.mock('../../../../../contexts/AuthContext', () => ({ useAuth: () => ({ currentOrg: { id: 'org' }, canViewCandidateNames: false }) }));
jest.mock('../../../../services/candidateNamesService', () => ({
  peekCandidateNames: () => new Map(),
  prefetchCandidateNames: () => undefined,
  resolveCandidateNames: async () => ({ names: new Map(), status: 'denied' }),
  organizationHasCandidateNames: async () => false,
}));

const tuesday = addDays(startOfWeek(new Date()), 1);
const slot = (hour: number) => { const d = new Date(tuesday); d.setHours(hour, 0, 0, 0); return d; };
function iv(candidate: string, start: Date, interviewers: string[], actor: string): Event {
  const end = new Date(start.getTime() + 45 * 60000);
  return {
    event_id: `evt-${candidate}-${start.getTime()}`, candidate_id: candidate, req_id: 'gh-job-100', event_type: EventType.INTERVIEW_COMPLETED, from_stage: null, to_stage: 'ONSITE',
    actor_user_id: actor, event_at: end,
    metadata_json: JSON.stringify({ interview_name: 'Technical Interview', gh_interview_id: 7, interviewer_ids: interviewers, responses: {}, reschedule_count: 0, started_at: start.toISOString(), ended_at: end.toISOString(), duration_min: 45 }),
  } as Event;
}
const dataStore = {
  requisitions: [{ req_id: 'gh-job-100', req_title: 'Platform Software Engineer', req_number: 'JR100', recruiter_id: 'gh-recruiter-5', hiring_manager_id: 'gh-hm-8' }],
  candidates: [{ candidate_id: 'gh-app-1', req_id: 'gh-job-100', ats_candidate_id: '101', disposition: 'Active' }],
  events: [iv('gh-app-1', slot(9), ['gh-hm-1', 'gh-hm-unknown'], 'gh-recruiter-9')],
  users: [
    { user_id: 'gh-hm-1', name: 'Ada Lovelace' }, { user_id: 'gh-hm-unknown', name: 'Unknown HM' },
    { user_id: 'gh-recruiter-5', name: 'Rita Recruiter' }, { user_id: 'gh-hm-8', name: 'Hank Manager' }, { user_id: 'gh-recruiter-9', name: 'Cody Coordinator' },
  ],
  config: {},
};

let location = '';
let locationState: unknown = null;
function LocationProbe() { const here = useLocation(); location = `${here.pathname}${here.search}`; locationState = here.state; return null; }

const originalResizeObserver = global.ResizeObserver;
beforeAll(() => { global.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver; });
afterAll(() => { global.ResizeObserver = originalResizeObserver; });

function setup(recruiterSummaries: Array<{ recruiterId: string }> = [], store = dataStore) {
  (useIsMobile as jest.Mock).mockReturnValue(false);
  (useDashboard as jest.Mock).mockReturnValue({ state: { dataStore: store, filters: { dateRange: { startDate: new Date(0), endDate: new Date() } }, overview: { recruiterSummaries } }, rawDataStore: store });
  localStorage.setItem('dataMaskingEnabled', 'false');
  render(
    <MemoryRouter initialEntries={['/diagnose/interview-calendar?view=list']}>
      <DataMaskingProvider><EvidenceProvider><InterviewCalendarV2 /><LocationProbe /></EvidenceProvider></DataMaskingProvider>
    </MemoryRouter>
  );
}

async function openVisit() {
  const table = await screen.findByRole('table', { name: 'Interviews this week' });
  fireEvent.click(within(table).getAllByRole('row')[1]);
  return screen.findByRole('dialog');
}

it('keeps the role on its Greenhouse link and adds Open role beside it', async () => {
  setup();
  const drawer = await openVisit();
  expect(within(drawer).getByRole('link', { name: 'Open JR100 in Greenhouse' })).toBeTruthy();
  fireEvent.click(within(drawer).getByRole('button', { name: 'Open role JR100' }));
  expect(location).toBe('/open-req-status/gh-job-100');
  // The role page's Back returns to the calendar as it was.
  expect(locationState).toEqual({ from: '/diagnose/interview-calendar?view=list', fromLabel: 'Interview calendar' });
});

it('opens the hiring manager\'s own page', async () => {
  setup();
  const drawer = await openVisit();
  fireEvent.click(within(drawer).getByRole('button', { name: 'Hank Manager' }));
  expect(location).toBe('/diagnose/hiring-managers/gh-hm-8');
});

it('opens the recruiter page from the recruiter name', async () => {
  setup();
  const drawer = await openVisit();
  fireEvent.click(within(drawer).getByRole('button', { name: 'Rita Recruiter' }));
  expect(location).toBe('/diagnose/recruiter/gh-recruiter-5');
});

it('links Scheduled by only when that person has a recruiter page', async () => {
  setup();
  const drawer = await openVisit();
  expect(within(drawer).getByText('Cody Coordinator').closest('button')).toBeNull();
});

it('links Scheduled by to the recruiter page when there is one', async () => {
  setup([{ recruiterId: 'gh-recruiter-9' }]);
  const drawer = await openVisit();
  fireEvent.click(within(drawer).getByRole('button', { name: 'Cody Coordinator' }));
  expect(location).toBe('/diagnose/recruiter/gh-recruiter-9');
});

it('opens an interviewer on Interviewers, and leaves a placeholder interviewer as text', async () => {
  setup();
  const drawer = await openVisit();
  expect(within(within(drawer).getByTestId('visit-interviews')).getByText('Unknown HM').closest('button')).toBeNull();
  expect(within(drawer).queryByRole('button', { name: "Show only Unknown HM's interviews" })).toBeNull();
  fireEvent.click(within(within(drawer).getByTestId('visit-interviews')).getByRole('button', { name: 'Ada Lovelace' }));
  expect(location).toBe('/diagnose/interviewers?view=self&person=gh-hm-1');
});

it('narrows the calendar to one interviewer from the filter beside their name, and closes the drawer', async () => {
  setup();
  const drawer = await openVisit();
  const filter = within(drawer).getByRole('button', { name: "Show only Ada Lovelace's interviews" });
  // The themed tip says what it does; on a phone the button says it in words.
  expect(within(filter).getByText('Only theirs')).toBeTruthy();
  await act(async () => { fireEvent.click(filter); });
  expect(location).toBe('/diagnose/interview-calendar?view=list&interviewer=gh-hm-1');
  // The drawer slides out (it keeps its content while it closes).
  expect(screen.getByRole('dialog').className).toContain('translate-x-full');
});

describe('read from Thursday, after the card was filed', () => {
  // On a Monday a card filed this Tuesday is still in the future and rightly not shown.
  beforeEach(() => { jest.useFakeTimers({ advanceTimers: true }); jest.setSystemTime(addDays(slot(12), 2)); });
  afterEach(() => { jest.useRealTimers(); });
it('keeps the role links on a sitting recorded only by its scorecard, and says nobody scheduled it', async () => {
  // Ada filed a card for an interview never booked in Greenhouse; the card names its day.
  const card = {
    event_id: 'card-1', candidate_id: 'gh-app-1', req_id: 'gh-job-100', event_type: EventType.FEEDBACK_SUBMITTED, from_stage: null, to_stage: 'ONSITE',
    actor_user_id: 'gh-hm-1', event_at: slot(17),
    metadata_json: JSON.stringify({ interviewer_id: 'gh-hm-1', gh_interview_id: 7, interview_name: 'Technical Interview', overall_recommendation: 'yes', interviewed_at: slot(12).toISOString() }),
  } as Event;
  // The kit was booked on a role not loaded here (placed at no stage,
  // cancelled): a card for a kit never booked anywhere is a review step.
  const kitBooked = {
    event_id: 'kit-booked', candidate_id: 'cand-elsewhere', req_id: 'gh-job-elsewhere', event_type: EventType.INTERVIEW_SCHEDULED, from_stage: null, to_stage: null,
    actor_user_id: 'u-coordinator', event_at: new Date('2026-01-05T17:00:00Z'),
    metadata_json: JSON.stringify({ interview_name: 'Technical Interview', cancelled_at: '2026-01-04T17:00:00Z' }),
  } as Event;
  setup([], { ...dataStore, events: [card, kitBooked] });
  const drawer = await openVisit();
  expect(within(drawer).getByText('Recorded by scorecard, not scheduled in Greenhouse')).toBeTruthy();
  expect(within(drawer).getByText('Not scheduled in Greenhouse, recorded by scorecard')).toBeTruthy();
  expect(within(drawer).queryByText('Cody Coordinator')).toBeNull();
  expect(within(drawer).getByRole('link', { name: 'Open JR100 in Greenhouse' })).toBeTruthy();
  fireEvent.click(within(drawer).getByRole('button', { name: 'Open role JR100' }));
  expect(location).toBe('/open-req-status/gh-job-100');
});
});
