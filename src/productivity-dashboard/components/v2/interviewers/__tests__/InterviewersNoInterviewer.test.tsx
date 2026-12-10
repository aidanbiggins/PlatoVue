/**
 * The Org view says "none took place" only when that is true. Interviews held
 * with no interviewer recorded are on the Interview Calendar; this page has
 * no load to show for them and says so, with the count, instead of
 * contradicting the calendar one tab over.
 */
import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { InterviewersTabV2 } from '../InterviewersTabV2';
import { computeInterviewerLoad, type InterviewerLoadReport } from '../../../../services/interviewerLoadService';
import { EventType, RequisitionStatus, type Event, type Requisition } from '../../../../types';

let mockReport: InterviewerLoadReport | null = null;
jest.mock('../../../../hooks/useInterviewerLoadReport', () => ({
  useInterviewerLoadReport: () => ({ report: mockReport, measuring: false, error: null, retry: () => {} }),
}));
jest.mock('../../../../hooks/useDashboardContext', () => ({
  useDashboard: () => ({ state: { dataStore: { requisitions: [], candidates: [], events: [], users: [], config: {} }, filters: {} } }),
}));
jest.mock('../../../../contexts/DataMaskingContext', () => {
  // Stable, as the real provider's useCallback is: name sorts depend on it.
  const masking = { mask: (value: string) => value, isMasked: false };
  return { useMask: () => masking };
});
jest.mock('../../../../hooks/useSoWhat', () => ({ useSoWhatRegister: () => undefined }));

const NOW = new Date('2026-09-30T15:00:00Z');
const REQ = { req_id: 'REQ-1', req_title: 'Engineer', function: 'Engineering', status: RequisitionStatus.Open, hiring_manager_id: 'hm-1', recruiter_id: 'rec-1', opened_at: new Date('2026-01-01') } as unknown as Requisition;
const held = (id: string, daysAgo: number, interviewers: string[]): Event => {
  const at = new Date(NOW.getTime() - daysAgo * 86400000);
  return {
    event_id: id, candidate_id: `C-${id}`, req_id: 'REQ-1', event_type: EventType.INTERVIEW_COMPLETED,
    from_stage: null, to_stage: 'ONSITE', actor_user_id: null, event_at: at,
    metadata_json: JSON.stringify({ interviewer_ids: interviewers, started_at: at.toISOString() }),
  } as Event;
};
const report = (events: Event[]) => computeInterviewerLoad({ requisitions: [REQ], candidates: [], events, users: [], now: NOW });
const renderTab = (view?: string) => render(<MemoryRouter initialEntries={[view ? `/diagnose/interviewers?view=${view}` : '/diagnose/interviewers']}><InterviewersTabV2 /></MemoryRouter>);

it('counts held interviews with no interviewer instead of saying none took place', () => {
  mockReport = report([held('a', 2, []), held('b', 20, []), held('c', 40, [])]);
  renderTab();
  expect(screen.getByText(/^No interviewer load to show for /)).toBeTruthy();
  expect(screen.getByText(/^3 interviews in the date range have no interviewer recorded in Greenhouse/)).toBeTruthy();
  expect(screen.queryByText(/None took place/)).toBeNull();
  expect(screen.getByRole('button', { name: 'Open the interview calendar' })).toBeTruthy();
});

it('opens the interviews it counted', () => {
  mockReport = report([held('a', 2, []), held('b', 20, []), held('c', 40, [])]);
  renderTab();
  fireEvent.click(screen.getByRole('button', { name: 'See the 3 interviews' }));
  const drawer = screen.getByRole('dialog');
  expect(within(drawer).getByRole('heading', { name: 'No interviewer recorded' })).toBeTruthy();
  expect(within(drawer).getAllByText('None recorded')).toHaveLength(3);
  expect(within(drawer).getAllByText('None owed')).toHaveLength(3);
});

it('says none took place when none did', () => {
  mockReport = report([]);
  renderTab();
  expect(screen.getByText(/^No interviews in /)).toBeTruthy();
  expect(screen.getByText(/^None took place in the date range/)).toBeTruthy();
});

// The guard is the page's, not the Org view's: with no interviewer named, the
// Recruiter view cannot say "Nothing to chase" and the Coordinator view cannot
// say every kit has three active interviewers. Each shows the same state and CTAs.
describe.each(['coordinator', 'recruiter', 'self'])('the %s view with interviews that name no interviewer', (view) => {
  it('shows the no-interviewer state instead of a reassurance', () => {
    mockReport = report([held('a', 2, []), held('b', 20, []), held('c', 40, [])]);
    renderTab(view);
    expect(screen.getByText(/^No interviewer load to show for /)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'See the 3 interviews' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Open the interview calendar' })).toBeTruthy();
    expect(screen.queryByText('Nothing to chase')).toBeNull();
    expect(screen.queryByText(/or more active interviewers/)).toBeNull();
    expect(screen.queryByText('Nobody is booked past their weekly budget this week.')).toBeNull();
    expect(screen.queryByText('Nothing on the calendar.')).toBeNull();
    expect(screen.queryByText(/Nothing matches the current filters/)).toBeNull();
  });
});

it('keeps the Reschedules view, which needs no interviewer', () => {
  mockReport = report([held('a', 2, []), held('b', 20, []), held('c', 40, [])]);
  renderTab('reschedules');
  expect(screen.queryByText(/^No interviewer load to show for /)).toBeNull();
});

it('shows the Recruiter view, with named interviewers, as before', () => {
  mockReport = report([held('a', 2, ['int-1']), held('b', 20, ['int-2'])]);
  renderTab('recruiter');
  expect(screen.queryByText(/^No interviewer load to show for /)).toBeNull();
  // Two sat interviews with no scorecard: the chase list, not the empty state.
  expect(screen.getByText(/^Scorecards to chase \(2/)).toBeTruthy();
});

// The page has something to show (here, a fragile req) but no named
// interviewer to list: the Every interviewer table says why it is empty.
describe('the Every interviewer table when no one is listed', () => {
  const withSomethingToShow = (r: InterviewerLoadReport): InterviewerLoadReport => ({ ...r, org: { ...r.org, fragileReqs: 1 } });

  it('names interviews with no interviewer as the cause', () => {
    mockReport = withSomethingToShow(report([held('a', 2, []), held('b', 20, []), held('c', 40, [])]));
    expect(mockReport.interviewers).toHaveLength(0);
    renderTab('coordinator');
    expect(screen.queryByText(/^No interviewer load to show for /)).toBeNull();
    expect(screen.getAllByText('No interviewer is named on any interview in the range').length).toBeGreaterThan(0);
    expect(screen.getAllByText('3 interviews name no interviewer in Greenhouse, so there is no one to list.').length).toBeGreaterThan(0);
    expect(screen.queryByText(/Nothing matches the current filters/)).toBeNull();
  });

  it('otherwise points at the date range, the filters and the scheduling', () => {
    mockReport = withSomethingToShow(report([]));
    renderTab('coordinator');
    expect(screen.getAllByText('No one sat or is booked for an interview in the range').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Widen the date range, clear a filter, or check that interviews are being scheduled in Greenhouse.').length).toBeGreaterThan(0);
  });
});
