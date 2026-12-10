/**
 * The role page on a phone: the title with its ? and ⋯ on one row, then the
 * facts in a 2-column grid, each a 44px cell with its label over its value
 * and the badges on their own first line (one wrapped line from 768px up);
 * two numbers in one strip; the sections in one row that swipes; the answer
 * before the chart; the purpose setting last; the history's weeks across,
 * newest on the right, its scope in its header.
 */
import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { addDays, format, startOfWeek, subWeeks } from 'date-fns';
import { calendarDays } from '../../../../shared/calendarDays';
import OpenReqRolePage from '../OpenReqRolePage';
import { DataMaskingProvider } from '../../../contexts/DataMaskingContext';
import { useDashboard } from '../../../hooks/useDashboardContext';
import { DEFAULT_CONFIG } from '../../../types/config';
import { interviewStagesRecorded } from '../../../services/interviewCalendarService';
import { CandidateDisposition, EventType, RequisitionStatus, type Candidate, type Event, type Requisition } from '../../../types/entities';

// The screen's width: a phone unless a test says otherwise; a width check with its own breakpoint answers for it.
let mockWidth = 390;
jest.mock('../../../hooks/useIsMobile', () => ({ useIsMobile: (breakpoint = 768) => mockWidth < breakpoint, default: (breakpoint = 768) => mockWidth < breakpoint }));
const mockOpenEvidence = jest.fn();
const mockUpdateConfig = jest.fn();
jest.mock('../evidence', () => ({ useEvidence: () => ({ openEvidence: mockOpenEvidence, closeEvidence: jest.fn() }) }));
jest.mock('../../../hooks/useDashboardContext', () => ({ useDashboard: jest.fn() }));
jest.mock('../../../hooks/dashboardContextObject', () => ({
  ...jest.requireActual('../../../hooks/dashboardContextObject'),
  useDashboard: (...args: unknown[]) => jest.requireMock('../../../hooks/useDashboardContext').useDashboard(...args),
}));
// The forecasting pass's Worker loader holds import.meta, which Jest cannot parse.
jest.mock('../../../workers/forecastingWorkerLoader', () => ({ getForecastingWorker: jest.fn(() => null) }));
jest.mock('../../../hooks/useOrgStructure', () => ({ useOrgStructure: () => ({ orgId: undefined, loading: false, error: null, version: null }) }));
jest.mock('../OpenReqActivityChart', () => ({ OpenReqActivityChart: () => <p>Activity chart</p> }));
jest.mock('../../../../contexts/AuthContext', () => ({ useAuth: () => ({ currentOrg: null, canViewCandidateNames: false }) }));
jest.mock('../../../services/candidateNamesService', () => ({
  peekCandidateNames: () => new Map(),
  prefetchCandidateNames: () => undefined,
  resolveCandidateNames: async () => ({ names: new Map(), status: 'denied' }),
  organizationHasCandidateNames: async () => false,
}));

const now = new Date();
const opened = subWeeks(startOfWeek(now), 3);
const req = (id: string, extra: Partial<Requisition> = {}) => ({
  req_id: id, req_number: 'JR100', req_title: 'Platform Software Engineer', status: RequisitionStatus.Open, opened_at: opened, closed_at: null,
  function: 'Engineering', recruiter_id: 'gh-recruiter-5', hiring_manager_id: 'gh-hm-8', raw_data: {}, ...extra,
} as unknown as Requisition);
const candidate = (id: string, reqId: string): Candidate => ({
  candidate_id: id, req_id: reqId, ats_candidate_id: id.replace('gh-app-', ''), disposition: CandidateDisposition.Active,
  current_stage: 'SCREEN', source: 'Referral', applied_at: addDays(opened, 1),
} as unknown as Candidate);

function interview(id: string, candidateId: string, reqId: string, start: Date): Event {
  const end = new Date(start.getTime() + 45 * 60000);
  return {
    event_id: id, candidate_id: candidateId, req_id: reqId, event_type: EventType.INTERVIEW_COMPLETED, from_stage: null, to_stage: 'ONSITE',
    actor_user_id: 'gh-recruiter-5', event_at: end,
    metadata_json: JSON.stringify({ interview_name: 'Technical Interview', gh_interview_id: 7, interviewer_ids: ['gh-hm-8'], responses: {}, reschedule_count: 0, started_at: start.toISOString(), ended_at: end.toISOString(), duration_min: 45 }),
  } as Event;
}
const tuesday = new Date(addDays(startOfWeek(now), 1).setHours(9, 0, 0, 0));

function renderPage(requisition = req('gh-job-100'), events: Event[] = [], config = DEFAULT_CONFIG) {
  const dataStore = {
    requisitions: [requisition], candidates: [candidate('gh-app-1', requisition.req_id), candidate('gh-app-2', requisition.req_id)], events,
    users: [{ user_id: 'gh-recruiter-5', name: 'Rita Recruiter' }, { user_id: 'gh-hm-8', name: 'Hank Manager' }], config, lastImportAt: now,
  };
  (useDashboard as jest.Mock).mockReturnValue({
    state: { dataStore, filters: { dateRange: { startDate: new Date(0), endDate: now } }, isLoading: false, workerCCDone: true },
    storeWithReviewQueues: dataStore, hiringDataStore: dataStore, rawDataStore: dataStore, interviewStages: interviewStagesRecorded(dataStore.events),
    updateConfig: mockUpdateConfig,
  });
  localStorage.setItem('dataMaskingEnabled', 'false');
  return render(
    <MemoryRouter initialEntries={[`/open-req-status/${requisition.req_id}`]}>
      <DataMaskingProvider><OpenReqRolePage reqId={requisition.req_id} /></DataMaskingProvider>
    </MemoryRouter>
  );
}

const originalResizeObserver = global.ResizeObserver;
beforeAll(() => { global.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver; });
afterAll(() => { global.ResizeObserver = originalResizeObserver; });
beforeEach(() => { mockWidth = 390; mockOpenEvidence.mockReset(); });

describe('The role page on a phone', () => {
  const days = `${calendarDays(now, opened)} days open · since ${format(opened, 'MMM d')}`;

  it('gives the history start switch short labels, so both options fit the track', () => {
    const early = addDays(subWeeks(opened, 2), 2);
    const preOpen = {
      event_id: 'pre-1', candidate_id: 'gh-app-1', req_id: 'gh-job-100', event_type: EventType.STAGE_CHANGE, from_stage: 'APPLIED', to_stage: 'SCREEN',
      actor_user_id: 'gh-recruiter-5', event_at: early, metadata_json: null,
    } as Event;
    renderPage(req('gh-job-100'), [preOpen]);
    const toggle = within(screen.getByRole('region', { name: 'Role history' })).getByRole('group', { name: 'History start' });
    expect(within(toggle).getAllByRole('button').map(b => b.textContent)).toEqual([
      `Open · ${format(opened, 'MMM d')}`,
      `First · ${format(early, 'MMM d')} (+1)`,
    ]);
  });

  it('lays the facts out in two columns, label over value, each a 44px cell, the badges on their own first line', () => {
    renderPage();
    const header = document.querySelector('header') as HTMLElement;
    // The req number is the Greenhouse link; no separate "Open in Greenhouse".
    expect(within(header).getByRole('link', { name: 'Open JR100 in Greenhouse' }).textContent).toBe('JR100');
    expect(within(header).queryByText('Open in Greenhouse')).toBeNull();
    const facts = within(header).getByRole('link', { name: 'Open JR100 in Greenhouse' }).closest('dl') as HTMLElement;
    expect(facts.className).toContain('grid grid-cols-2 gap-x-4 gap-y-1');
    const cells = Array.from(facts.children) as HTMLElement[];
    // The badges span both columns; every other fact is a cell, its label over its value.
    expect(cells[0].className).toContain('col-span-2');
    expect(cells[0].textContent).toBe('StatusOpen');
    expect(cells.slice(1).map(cell => [cell.querySelector('dt')?.textContent, cell.querySelector('dd')?.textContent])).toEqual([
      ['Req', 'JR100'], ['Open', days], ['Recruiter', 'Rita Recruiter'], ['Hiring manager', 'Hank Manager'], ['On-track plan', 'Checking'],
    ]);
    cells.slice(1).forEach(cell => {
      expect(cell.className).toContain('min-h-11 min-w-0 flex-col');
      expect(cell.querySelector('dt')?.className).toContain('text-xs text-muted-foreground');
    });
    expect(within(facts).getByRole('button', { name: 'Hank Manager' })).toBeTruthy();
    expect(within(facts).getByRole('button', { name: 'Rita Recruiter' })).toBeTruthy();
    // The plan's rule is a tap away, at 44px.
    expect(within(facts).getByRole('button', { name: 'How the on-track status is decided' }).className).toContain('min-h-[44px]');
    // The title stays on screen with the page's ? and ⋯ beside it, as on the candidate and hiring manager pages.
    expect(within(header).getByRole('heading', { level: 1, name: 'Platform Software Engineer' }).className).not.toContain('sr-only');
    expect(within(header).getByRole('button', { name: 'Show help' })).toBeTruthy();
    expect(within(header).getByRole('button', { name: 'More for this page' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Back to Open req status' })).toBeTruthy();
  });

  it('keeps the same facts on one wrapped line from 768px up', () => {
    mockWidth = 1024;
    renderPage();
    const header = document.querySelector('header') as HTMLElement;
    const facts = within(header).getByRole('link', { name: 'Open JR100 in Greenhouse' }).closest('dl') as HTMLElement;
    expect(facts.className).toContain('md:flex md:flex-wrap md:items-center md:gap-x-5');
    expect(facts.textContent).toBe(`StatusOpenReqJR100Open${days}RecruiterRita RecruiterHiring managerHank ManagerOn-track planChecking`);
    expect(within(header).queryByText('Open in Greenhouse')).toBeNull();
    // No bare req number on a line of its own.
    expect(header.querySelectorAll('p')).toHaveLength(0);
  });
});

const following = (first: Node, second: Node) => !!(first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING);

describe('The role page on a phone: the detail and the history', () => {
  it('shows the two numbers in one strip: openings open their section, as on a desktop, and applications open their rows', async () => {
    renderPage();
    const detail = await screen.findByRole('region', { name: 'Role detail' });
    fireEvent.click(within(detail).getByRole('button', { name: /^Openings to fill: .*\. See the openings$/ }));
    // Openings are requisition records: the number opens the seats, never a "no rows" drawer.
    expect(mockOpenEvidence).not.toHaveBeenCalled();
    expect(within(detail).getByRole('tab', { name: 'Openings & postings', selected: true })).toBeTruthy();
    expect(within(detail).getByRole('heading', { name: 'Openings' })).toBeTruthy();
    fireEvent.click(within(detail).getByRole('button', { name: 'Active applications: 2. View the applications' }));
    expect(mockOpenEvidence.mock.calls[0][0].title).toBe('Active applications · Platform Software Engineer');
  });

  it('leads the overview with the answer, keeps the sections in one swiping row and the purpose setting last', async () => {
    renderPage();
    const detail = await screen.findByRole('region', { name: 'Role detail' });
    const sections = within(detail).getByRole('tablist', { name: 'Requisition detail sections' });
    expect(sections.parentElement?.className).toContain('overflow-x-auto');
    const answer = within(detail).getByRole('heading', { name: 'Next step' });
    const glance = within(detail).getByText('Pipeline at a glance');
    const chart = within(detail).getByText('Activity chart');
    const timing = within(detail).getByText('Timing & activity');
    const purpose = within(detail).getByText(/^Requisition purpose · /);
    expect(following(answer, glance) && following(glance, chart) && following(chart, timing) && following(timing, purpose)).toBe(true);
  });

  it('says a review queue up top, keeping its setting last', async () => {
    renderPage(req('gh-job-100'), [], { ...DEFAULT_CONFIG, requisitionPurposes: { 'gh-job-100': 'review_queue' } });
    const detail = await screen.findByRole('region', { name: 'Role detail' });
    const note = within(detail).getByText('Talent pool / review queue: never counted in hiring columns, forecasts or benchmarks');
    expect(following(note, within(detail).getByRole('heading', { name: 'Next step' }))).toBe(true);
  });

  it('lays every week across, newest on the right, with the totals counting every week; its scope heads the panel', () => {
    renderPage(req('gh-job-100', { opened_at: subWeeks(startOfWeek(now), 20) }));
    const history = screen.getByRole('region', { name: 'Role history' });
    const grid = within(history).getByRole('group', { name: 'Role history by week' });
    // 21 weeks across, the running one last and marked.
    const weekHeads = [...grid.querySelectorAll('[title^="Week of"]')];
    expect(weekHeads).toHaveLength(21);
    expect(weekHeads[20].getAttribute('title')).toContain('(so far)');
    expect(within(grid).getByText('Total')).toBeTruthy();
    // Its scope is in the header, above the weeks.
    expect(following(within(history).getByText(`Since ${format(subWeeks(startOfWeek(now), 20), 'MMM d, yyyy')} · 21 weeks`), grid)).toBe(true);
  });

  it('keeps the interviews count in the header as a figure, with no how-to line', async () => {
    renderPage(req('gh-job-100'), [interview('iv-1', 'gh-app-1', 'gh-job-100', tuesday)]);
    const interviews = screen.getByRole('region', { name: 'Interviews for this role' });
    expect(await within(interviews).findByText('1 interview · 1 candidate')).toBeTruthy();
    expect(within(interviews).queryByText(/latest first|on the Greenhouse calendar/)).toBeNull();
    expect(within(interviews).queryByText(/A candidate opens to their interviews/)).toBeNull();
    // Each candidate's Greenhouse link is a full 44px target.
    within(interviews).getAllByRole('link', { name: /in Greenhouse$/ }).forEach(link => expect(link.className).toContain('min-h-11'));
  });

  it('says a saved purpose in a flash over the tab bar, not a notice above the detail', async () => {
    mockUpdateConfig.mockResolvedValue({ saved: true });
    renderPage();
    const detail = await screen.findByRole('region', { name: 'Role detail' });
    fireEvent.click(within(detail).getByText(/^Requisition purpose · /));
    fireEvent.click(within(detail).getByRole('combobox', { name: 'Purpose' }));
    fireEvent.click(screen.getByRole('option', { name: /Talent pool/ }));
    fireEvent.click(within(detail).getByRole('button', { name: 'Save requisition purpose' }));
    await waitFor(() => expect(screen.getByTestId('flash-status').textContent).toBe('Saved as a review queue'));
    expect(screen.queryByText(/saved for your workspace/)).toBeNull();
  });
});
