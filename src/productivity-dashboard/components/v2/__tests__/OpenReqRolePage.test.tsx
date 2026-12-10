/**
 * The role page: a header with the page's help drawer and the role's facts
 * (days open among them), the notices under it, the Open Req Status detail
 * for an open role, its interviews (a row opens the calendar's visit drawer)
 * and its weekly history (every count opens its people), in that order. A
 * closed role says so and still shows its history and interviews; a role
 * outside the filters says that; an unknown id offers the way back.
 */
import React from 'react';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { addDays, format, startOfWeek, subWeeks } from 'date-fns';
import OpenReqRolePage, { roleBackTarget } from '../OpenReqRolePage';
import { DataMaskingProvider } from '../../../contexts/DataMaskingContext';
import { useDashboard } from '../../../hooks/useDashboardContext';
import { DEFAULT_CONFIG } from '../../../types/config';
import { calendarDays } from '../../../../shared/calendarDays';
import { interviewStagesRecorded } from '../../../services/interviewCalendarService';
import { CandidateDisposition, EventType, RequisitionStatus, type Candidate, type Event, type Requisition } from '../../../types/entities';

const mockOpenEvidence = jest.fn();
jest.mock('../evidence', () => ({ useEvidence: () => ({ openEvidence: mockOpenEvidence, closeEvidence: jest.fn() }) }));
jest.mock('../../../hooks/useDashboardContext', () => ({ useDashboard: jest.fn() }));
// useDashboard lives beside the context object; these screens import it from there.
// What an admin fixed for this member; null is full access.
let mockMemberAccess: unknown = null;
jest.mock('../../../hooks/dashboardContextObject', () => ({
  ...jest.requireActual('../../../hooks/dashboardContextObject'),
  useDashboard: (...args: unknown[]) => jest.requireMock('../../../hooks/useDashboardContext').useDashboard(...args),
  useMemberAccess: () => mockMemberAccess,
}));
// The forecasting pass's Worker loader holds import.meta, which Jest cannot parse.
jest.mock('../../../workers/forecastingWorkerLoader', () => ({ getForecastingWorker: jest.fn(() => null) }));
// The shared forecasting pass, as the role's on-track line reads it.
let mockForecasting: Record<string, unknown> = { status: 'idle', reqForecastStatus: 'idle', reqForecasts: {} };
jest.mock('../../../hooks/useForecastingBenchmarks', () => ({ useForecastingBenchmarks: () => mockForecasting }));
jest.mock('../../../hooks/useOrgStructure', () => ({ useOrgStructure: () => ({ orgId: undefined, loading: false, error: null, version: null }) }));
jest.mock('../../../hooks/useIsMobile', () => ({ useIsMobile: () => false }));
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
const tuesday = addDays(startOfWeek(now), 1);
const req = (id: string, status: RequisitionStatus, extra: Partial<Requisition> = {}) => ({
  req_id: id, req_number: id === 'gh-job-100' ? 'JR100' : 'JR200', req_title: id === 'gh-job-100' ? 'Platform Software Engineer' : 'Field Technician',
  status, opened_at: opened, closed_at: status === RequisitionStatus.Closed ? addDays(opened, 10) : null,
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
    actor_user_id: 'gh-recruiter-9', event_at: end,
    metadata_json: JSON.stringify({ interview_name: 'Technical Interview', gh_interview_id: 7, interviewer_ids: ['gh-hm-1'], responses: {}, reschedule_count: 0, started_at: start.toISOString(), ended_at: end.toISOString(), duration_min: 45 }),
  } as Event;
}
const slot = (day: Date, hour: number) => { const d = new Date(day); d.setHours(hour, 0, 0, 0); return d; };

function store(status: RequisitionStatus, extraEvents: Event[] = [], extraCandidates: Candidate[] = []) {
  const requisitions = [req('gh-job-100', status), req('gh-job-200', RequisitionStatus.Open, { function: 'Field' })];
  const candidates = [candidate('gh-app-1', 'gh-job-100'), candidate('gh-app-2', 'gh-job-100'), candidate('gh-app-3', 'gh-job-200'), ...extraCandidates];
  const events = [interview('iv-1', 'gh-app-1', 'gh-job-100', slot(tuesday, 9)), interview('iv-2', 'gh-app-3', 'gh-job-200', slot(tuesday, 11)), ...extraEvents];
  const users = [{ user_id: 'gh-hm-1', name: 'Ada Lovelace' }, { user_id: 'gh-recruiter-5', name: 'Rita Recruiter' }, { user_id: 'gh-hm-8', name: 'Hank Manager' }, { user_id: 'gh-recruiter-9', name: 'Cody Coordinator' }];
  return { requisitions, candidates, events, users, config: DEFAULT_CONFIG, lastImportAt: now };
}

let location = '';
function LocationProbe() { const here = useLocation(); location = `${here.pathname}${here.search}`; return null; }

const originalResizeObserver = global.ResizeObserver;
beforeAll(() => { global.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver; });
afterAll(() => { global.ResizeObserver = originalResizeObserver; });

// What the loaded data can measure; undefined reads as everything, as in the app before it is measured.
let capabilities: { interviews: boolean; stageHistory: boolean } | undefined;
// Where the page is opened, when a test names it: an address with ?tab= and the opener's router state.
let entry: { pathname: string; search: string; state: unknown } | null = null;
function renderPage(reqId: string, status = RequisitionStatus.Open, filters: Record<string, unknown> = {}, extraEvents: Event[] = [], extraCandidates: Candidate[] = [], edit?: (dataStore: ReturnType<typeof store>) => void) {
  const dataStore = store(status, extraEvents, extraCandidates);
  edit?.(dataStore);
  (useDashboard as jest.Mock).mockReturnValue({
    state: { dataStore, filters: { dateRange: { startDate: new Date(0), endDate: now }, ...filters }, isLoading: false, workerCCDone: true },
    storeWithReviewQueues: dataStore, hiringDataStore: dataStore, rawDataStore: dataStore, interviewStages: interviewStagesRecorded(dataStore.events), dataCapabilities: capabilities,
  });
  localStorage.setItem('dataMaskingEnabled', 'false');
  return render(
    <MemoryRouter initialEntries={[entry ?? `/open-req-status/${reqId}`]}>
      <DataMaskingProvider><OpenReqRolePage reqId={reqId} /><LocationProbe /></DataMaskingProvider>
    </MemoryRouter>
  );
}

beforeEach(() => {
  mockOpenEvidence.mockReset();
  mockForecasting = { status: 'idle', reqForecastStatus: 'idle', reqForecasts: {} };
  capabilities = undefined;
  mockMemberAccess = null;
  entry = null;
});

const header = () => document.querySelector('header') as HTMLElement;

it('holds everything under the header in one skeleton until the owed scorecards are in, then never brings it back', () => {
  // The mocked context as renderPage sets it: the metrics pass has answered.
  renderPage('gh-job-100').unmount();
  const settled = (useDashboard as jest.Mock).mock.results[0].value;
  const page = () => (
    <MemoryRouter initialEntries={['/open-req-status/gh-job-100']}>
      <DataMaskingProvider><OpenReqRolePage reqId="gh-job-100" /></DataMaskingProvider>
    </MemoryRouter>
  );
  // Not answered yet: Needs a move could still grow, so neither it nor the tabs are drawn.
  (useDashboard as jest.Mock).mockReturnValue({ ...settled, state: { ...settled.state, workerCCDone: false } });
  const { rerender } = render(page());
  expect(screen.getByRole('region', { name: 'Loading the role' })).toBeTruthy();
  expect(screen.queryByRole('region', { name: 'Needs a move' })).toBeNull();
  expect(screen.queryByRole('tablist', { name: 'Requisition detail sections' })).toBeNull();
  // Answered: the panels and the tabs, at once.
  (useDashboard as jest.Mock).mockReturnValue(settled);
  rerender(page());
  expect(screen.queryByRole('region', { name: 'Loading the role' })).toBeNull();
  expect(screen.getByRole('region', { name: 'Needs a move' })).toBeTruthy();
  expect(screen.getByRole('tablist', { name: 'Requisition detail sections' })).toBeTruthy();
  // A recompute later (a sync refresh, a filter change) keeps them on screen.
  (useDashboard as jest.Mock).mockReturnValue({ ...settled, state: { ...settled.state, isLoading: true, workerCCDone: false } });
  rerender(page());
  expect(screen.queryByRole('region', { name: 'Loading the role' })).toBeNull();
  expect(screen.getByRole('tablist', { name: 'Requisition detail sections' })).toBeTruthy();
  // A new dataset (IMPORT_DATA: a new epoch, the metrics pass reset) waits again rather than shrinking under the reader.
  (useDashboard as jest.Mock).mockReturnValue({ ...settled, state: { ...settled.state, datasetEpoch: 1, isLoading: true, workerCCDone: false } });
  rerender(page());
  expect(screen.getByRole('region', { name: 'Loading the role' })).toBeTruthy();
  expect(screen.queryByRole('tablist', { name: 'Requisition detail sections' })).toBeNull();
  (useDashboard as jest.Mock).mockReturnValue({ ...settled, state: { ...settled.state, datasetEpoch: 1 } });
  rerender(page());
  expect(screen.getByRole('tablist', { name: 'Requisition detail sections' })).toBeTruthy();
  // A sync (REPLACE_DATA: new rows, the same epoch) keeps them on screen.
  (useDashboard as jest.Mock).mockReturnValue({ ...settled, state: { ...settled.state, datasetEpoch: 1, dataStore: { ...settled.state.dataStore }, refreshing: true } });
  rerender(page());
  expect(screen.queryByRole('region', { name: 'Loading the role' })).toBeNull();
  expect(screen.getByRole('tablist', { name: 'Requisition detail sections' })).toBeTruthy();
});

it('waits no longer than the metrics pass\'s own 30-second safety net', () => {
  jest.useFakeTimers();
  try {
    renderPage('gh-job-100').unmount();
    const settled = (useDashboard as jest.Mock).mock.results[0].value;
    (useDashboard as jest.Mock).mockReturnValue({ ...settled, state: { ...settled.state, workerCCDone: false } });
    render(
      <MemoryRouter initialEntries={['/open-req-status/gh-job-100']}>
        <DataMaskingProvider><OpenReqRolePage reqId="gh-job-100" /></DataMaskingProvider>
      </MemoryRouter>,
    );
    act(() => { jest.advanceTimersByTime(29_000); });
    expect(screen.getByRole('region', { name: 'Loading the role' })).toBeTruthy();
    act(() => { jest.advanceTimersByTime(1_000); });
    expect(screen.queryByRole('region', { name: 'Loading the role' })).toBeNull();
    expect(screen.getByRole('tablist', { name: 'Requisition detail sections' })).toBeTruthy();
  } finally {
    jest.useRealTimers();
  }
});

it('shows an open role: header, the Open Req Status detail, its history and its interviews', async () => {
  renderPage('gh-job-100');
  // The role first, then one line of facts: the req number is the Greenhouse link.
  expect(screen.getByRole('heading', { level: 1, name: 'Platform Software Engineer' })).toBeTruthy();
  // The status badge: Open reads neutral, not as good news.
  const badge = within(header()).getByText('Open', { ignore: 'dt' });
  expect(badge.className).not.toContain('text-success');
  // Days open, in calendar days, beside the open date.
  expect(within(header()).getByText((_, el) => el?.tagName === 'DD' && el.textContent === `${calendarDays(now, opened)} days open · since ${format(opened, 'MMM d')}`)).toBeTruthy();
  expect(within(header()).getByRole('link', { name: 'Open JR100 in Greenhouse' }).textContent).toBe('JR100');
  expect(within(header()).queryByText('Open in Greenhouse')).toBeNull();
  // The drawer's own body, full width.
  const detail = await screen.findByRole('region', { name: 'Role detail' });
  expect(within(detail).getByRole('tablist', { name: 'Requisition detail sections' })).toBeTruthy();
  expect(within(detail).getByRole('button', { name: 'Active applications: 2. View the applications' })).toBeTruthy();
  expect(within(detail).getByText('Activity chart')).toBeTruthy();
  // History since the role opened: four weeks, its scope in the header.
  const history = screen.getByRole('region', { name: 'Role history' });
  expect(within(history).getByText(`Since ${format(opened, 'MMM d, yyyy')} · 4 weeks`)).toBeTruthy();
  const grid = within(history).getByRole('group', { name: 'Role history by week' });
  // Steps down the side, weeks across: entered over held under each interview step.
  expect(within(grid).getByText('Recruiter screen')).toBeTruthy();
  expect(within(grid).getAllByText('Entered')).toHaveLength(3);
  expect(within(grid).getAllByText('Held')).toHaveLength(3);
  // This week so far is the grid's own mark, said in the help: no line for it.
  expect(within(history).queryByText(/this week so far/)).toBeNull();
  // Only this role's interviews.
  const interviews = screen.getByRole('region', { name: 'Interviews for this role' });
  const table = await within(interviews).findByRole('table', { name: 'Interviews for this role' });
  expect(within(table).getAllByRole('row')).toHaveLength(2);
  expect(screen.queryByText(/outside your current filters/)).toBeNull();
});

it('opens the role page help drawer from the header ?, with every panel under Panel by panel, and lists the related pages under ⋯', async () => {
  renderPage('gh-job-100');
  fireEvent.click(within(header()).getByRole('button', { name: 'Show help' }));
  const drawer = await screen.findByRole('dialog');
  expect(within(drawer).getByText('Panel by panel')).toBeTruthy();
  expect(within(drawer).getByText('Is this role on track, and what needs to move?')).toBeTruthy();
  // The history's switch and the current week's * are explained here, not on the page.
  expect(within(drawer).getByText(/^Records dated before the open date are left out\./)).toBeTruthy();
  expect(within(drawer).getByText(/a \* after the date, is this week so far/)).toBeTruthy();
  expect(within(header()).getByRole('button', { name: 'More for this page' })).toBeTruthy();
});

it('leaves days open out when the open date is not recorded, never 0', () => {
  renderPage('gh-job-100', RequisitionStatus.Open, {}, [], [], dataStore => { dataStore.requisitions[0] = { ...dataStore.requisitions[0], opened_at: null } as unknown as Requisition; });
  expect(within(header()).queryByText(/days? open/)).toBeNull();
  expect(within(header()).queryByText('Open', { selector: 'dt' })).toBeNull();
  // The history says its scope instead.
  expect(within(screen.getByRole('region', { name: 'Role history' })).getByText(/^Open date not recorded · last \d+ weeks$/)).toBeTruthy();
});

it('puts the notices under the header, before the outcome and Needs a move', async () => {
  const atOffer = { ...candidate('gh-app-7', 'gh-job-100'), current_stage: 'OFFER', current_stage_entered_at: addDays(now, -3) } as Candidate;
  renderPage('gh-job-100', RequisitionStatus.Open, { functions: ['Field'] }, [], [atOffer]);
  const outside = screen.getByText('This role is outside your current filters.');
  const needs = await screen.findByRole('region', { name: 'Needs a move' });
  expect(header().compareDocumentPosition(outside) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(outside.compareDocumentPosition(needs) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});

it('reads top to bottom: the detail, the interviews, the history, then where the pipeline came from', async () => {
  renderPage('gh-job-100');
  await screen.findByRole('region', { name: 'Role detail' });
  const order = ['Role detail', 'Interviews for this role', 'Role history', 'Where the pipeline came from', 'Compared with similar roles'];
  const labels = [...document.querySelectorAll('section[aria-label]')].map(section => section.getAttribute('aria-label')).filter((label): label is string => order.includes(label ?? ''));
  // The peers panel shows only with peers to compare; whatever shows keeps this order.
  expect(labels).toEqual(order.filter(label => labels.includes(label)));
  expect(labels.slice(0, 4)).toEqual(order.slice(0, 4));
});

it('shows the condition in the header and not again in the detail\'s Next step', async () => {
  renderPage('gh-job-100', RequisitionStatus.OnHold);
  const detail = await screen.findByRole('region', { name: 'Role detail' });
  expect(within(header()).getByText('Paused')).toBeTruthy();
  expect(within(header()).getByText('On hold', { ignore: 'dt' })).toBeTruthy();
  expect(within(detail).queryByText('Paused')).toBeNull();
});

it('says from which day the calendar counts when it starts after the role opened', async () => {
  renderPage('gh-job-100', RequisitionStatus.Open, {}, [], [], dataStore => { dataStore.requisitions[0] = { ...dataStore.requisitions[0], opened_at: subWeeks(now, 500) } as Requisition; });
  const interviews = screen.getByRole('region', { name: 'Interviews for this role' });
  await within(interviews).findByRole('table', { name: 'Interviews for this role' });
  expect(within(interviews).getByText(/^1 interview · 1 candidate · since \w{3} \d{1,2}, \d{4}$/)).toBeTruthy();
});

it('opens Openings to fill on a tablet or desktop to the role\'s Openings & postings section, as a role card\'s "N to fill" does', async () => {
  renderPage('gh-job-100');
  const detail = await screen.findByRole('region', { name: 'Role detail' });
  expect(within(detail).queryByRole('heading', { name: 'Openings' })).toBeNull();
  fireEvent.click(within(detail).getByRole('button', { name: /^Openings to fill: .*\. See the openings$/ }));
  expect(mockOpenEvidence).not.toHaveBeenCalled();
  expect(within(detail).getByRole('heading', { name: 'Openings' })).toBeTruthy();
  expect(within(detail).getByRole('tab', { name: 'Openings & postings', selected: true })).toBeTruthy();
  // The section is in the address, Overview leaving it out.
  expect(location).toBe('/open-req-status/gh-job-100?tab=openings');
  fireEvent.click(within(detail).getByRole('tab', { name: 'Overview' }));
  expect(location).toBe('/open-req-status/gh-job-100');
});

it('opens the section the address names, an unknown one as Overview, and keeps the opener that names Back across a switch', async () => {
  entry = { pathname: '/open-req-status/gh-job-100', search: '?tab=openings', state: { from: '/leader', fromLabel: 'Leader view' } };
  const { unmount } = renderPage('gh-job-100');
  const detail = await screen.findByRole('region', { name: 'Role detail' });
  expect(within(detail).getByRole('tab', { name: 'Openings & postings', selected: true })).toBeTruthy();
  expect(within(detail).getByRole('heading', { name: 'Postings' })).toBeTruthy();
  fireEvent.click(within(detail).getByRole('tab', { name: 'Pipeline' }));
  expect(location).toBe('/open-req-status/gh-job-100?tab=pipeline');
  // The switch replaced the entry and kept its state: Back still names the page that opened this one.
  expect(screen.getByRole('button', { name: 'Back to Leader view' })).toBeTruthy();
  unmount();
  entry = { pathname: '/open-req-status/gh-job-100', search: '?tab=data', state: null };
  renderPage('gh-job-100');
  expect(within(await screen.findByRole('region', { name: 'Role detail' })).getByRole('tab', { name: 'Overview', selected: true })).toBeTruthy();
});

it('opens a history count in the shared evidence drawer', async () => {
  renderPage('gh-job-100');
  const history = screen.getByRole('region', { name: 'Role history' });
  fireEvent.click(within(history).getAllByRole('button', { name: /^Applications: \d+ in the week of / })[0]);
  expect(mockOpenEvidence).toHaveBeenCalledTimes(1);
  const request = mockOpenEvidence.mock.calls[0][0];
  expect(request.title).toBe('Platform Software Engineer · Applications');
  expect(request.sections[0].rows.map((row: { candidateId: string }) => row.candidateId).sort()).toEqual(['gh-app-1', 'gh-app-2']);
});

it('opens a candidate to their interviews, and an interview in the calendar visit drawer, with links but no Open role to itself', async () => {
  renderPage('gh-job-100');
  const interviews = screen.getByRole('region', { name: 'Interviews for this role' });
  const table = await within(interviews).findByRole('table', { name: 'Interviews for this role' });
  fireEvent.click(within(table).getAllByRole('row')[1]);
  expect(within(table).getAllByRole('row')).toHaveLength(3);
  fireEvent.click(within(table).getAllByRole('row')[2]);
  const drawer = await screen.findByRole('dialog');
  // The candidate titles the drawer; the stage leads the line under it (interview-calendar-12).
  expect(within(drawer).getByText(/^Onsite · /)).toBeTruthy();
  expect(within(drawer).queryByRole('button', { name: /^Open role / })).toBeNull();
  fireEvent.click(within(drawer).getByRole('button', { name: "Show only Ada Lovelace's interviews" }));
  expect(location).toBe(`/diagnose/interview-calendar?week=${format(startOfWeek(tuesday), 'yyyy-MM-dd')}&interviewer=gh-hm-1`);
});

it('links the hiring manager and recruiter in the header', () => {
  renderPage('gh-job-100');
  fireEvent.click(screen.getByRole('button', { name: 'Hank Manager' }));
  expect(location).toBe('/diagnose/hiring-managers/gh-hm-8');
  fireEvent.click(screen.getByRole('button', { name: 'Rita Recruiter' }));
  expect(location).toBe('/diagnose/recruiter/gh-recruiter-5');
});

it('says a closed role is closed, and still shows its history, interviews and Greenhouse link', async () => {
  renderPage('gh-job-100', RequisitionStatus.Closed);
  expect(within(header()).getByText('Closed', { ignore: 'dt' })).toBeTruthy();
  expect(screen.getByText(/^This role is closed\./)).toBeTruthy();
  // Days open run to the close date once the role is closed, with both dates so it never reads as still open.
  // ("Open" is the fact's label on a phone, so the value leaves it out there.)
  expect(within(header()).getByText('10 days', { exact: false, selector: 'dd' }).textContent).toBe(`Open 10 days · ${format(opened, 'MMM d')} – ${format(addDays(opened, 10), 'MMM d')}`);
  expect(within(header()).queryByText(/since/)).toBeNull();
  expect(screen.getByText(new RegExp(`Closed ${format(addDays(opened, 10), 'MMM d, yyyy')}\\.$`))).toBeTruthy();
  expect(screen.queryByRole('region', { name: 'Role detail' })).toBeNull();
  expect(screen.getByRole('region', { name: 'Role history' })).toBeTruthy();
  expect(await within(screen.getByRole('region', { name: 'Interviews for this role' })).findByRole('table', { name: 'Interviews for this role' })).toBeTruthy();
  expect(within(header()).getByRole('link', { name: 'Open JR100 in Greenhouse' })).toBeTruthy();
});

it('says when a role is outside the current filters', async () => {
  renderPage('gh-job-200', RequisitionStatus.Open, { functions: ['Engineering'] });
  expect(screen.getByText('This role is outside your current filters.')).toBeTruthy();
  expect(await screen.findByRole('region', { name: 'Role detail' })).toBeTruthy();
});

it('offers the way back for an id it does not know, as the other pages of one thing do', () => {
  renderPage('gh-job-999');
  expect(screen.getByText('Role not found')).toBeTruthy();
  // The shared not-found state: its icon, inside a panel, under the shared Back.
  expect(screen.getByText('Role not found').closest('section')?.className).toContain('glass-panel');
  expect(document.querySelector('svg.lucide-search-x')).not.toBeNull();
  expect(screen.getByRole('button', { name: 'Back to Open req status' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Go to Open req status' }));
  expect(location).toBe('/open-req-status');
});

it('says a member outside the role\'s locked filters has no access, with the lock icon, and shows nothing of the role', () => {
  mockMemberAccess = { pages: null, lockedFilters: { functions: ['Field'] }, hideOfferPay: false };
  renderPage('gh-job-100', RequisitionStatus.Open, { functions: ['Field'] });
  expect(screen.getByText("You don't have access to this role")).toBeTruthy();
  expect(document.querySelector('svg.lucide-lock')).not.toBeNull();
  expect(screen.getByRole('button', { name: 'Back to Open req status' })).toBeTruthy();
  expect(screen.queryByRole('heading', { level: 1, name: 'Platform Software Engineer' })).toBeNull();
  expect(screen.queryByRole('region', { name: 'Role history' })).toBeNull();
});

it('does not repeat its own title under Roles included, and never says no roles were open', () => {
  renderPage('gh-job-100', RequisitionStatus.OnHold);
  const history = screen.getByRole('region', { name: 'Role history' });
  expect(within(history).queryByText(/Roles included/)).toBeNull();
  expect(within(history).queryByText('No roles open or closed in this window.')).toBeNull();
});

it('says how many records fall before the open date and can start the history at the first one', () => {
  const early = addDays(subWeeks(opened, 2), 2);
  const preOpen = {
    event_id: 'pre-1', candidate_id: 'gh-app-1', req_id: 'gh-job-100', event_type: EventType.STAGE_CHANGE, from_stage: 'APPLIED', to_stage: 'SCREEN',
    actor_user_id: 'gh-recruiter-5', event_at: early, metadata_json: null,
  } as Event;
  renderPage('gh-job-100', RequisitionStatus.Open, {}, [preOpen]);
  const history = screen.getByRole('region', { name: 'Role history' });
  // The switch sits in the history's header, beside its scope.
  const sectionHeader = within(history).getByRole('heading', { name: 'Role history' }).closest('.border-b') as HTMLElement;
  const toggle = within(sectionHeader).getByRole('group', { name: 'History start' });
  const fromOpen = within(toggle).getByRole('button', { name: `From open · ${format(opened, 'MMM d')}` });
  const fromFirst = within(toggle).getByRole('button', { name: `From first activity · ${format(early, 'MMM d')} (+1)` });
  expect(fromOpen.getAttribute('aria-pressed')).toBe('true');
  expect(within(sectionHeader).getByText(`Since ${format(opened, 'MMM d, yyyy')} · 4 weeks`)).toBeTruthy();
  const pageHeader = header();
  fireEvent.click(fromFirst);
  expect(fromFirst.getAttribute('aria-pressed')).toBe('true');
  expect(within(sectionHeader).getByText(`Since first activity ${format(early, 'MMM d, yyyy')} · 6 weeks`)).toBeTruthy();
  // Flipping it moves nothing above it: the same page header and section
  // header, the switch in the same slot with the same two options.
  expect(header()).toBe(pageHeader);
  expect(within(history).getByRole('heading', { name: 'Role history' }).closest('.border-b')).toBe(sectionHeader);
  expect(within(sectionHeader).getByRole('group', { name: 'History start' })).toBe(toggle);
  expect(within(toggle).getAllByRole('button')).toEqual([fromOpen, fromFirst]);
  fireEvent.click(fromOpen);
  expect(within(sectionHeader).getByText(`Since ${format(opened, 'MMM d, yyyy')} · 4 weeks`)).toBeTruthy();
});

it('shows no pre-open line when nothing predates the open date', () => {
  renderPage('gh-job-100');
  expect(screen.queryByRole('group', { name: 'History start' })).toBeNull();
});

it('steps Back in the history named after the page that opened the role; on a fresh tab to that page, else Open Req Status', () => {
  expect(roleBackTarget({ from: '/diagnose/recruiter/r-1?tab=reqs', fromLabel: 'Recruiter' }, 'abc')).toEqual({ label: 'Back to Recruiter', to: -1 });
  expect(roleBackTarget({ from: '/diagnose/recruiter/r-1?tab=reqs', fromLabel: 'Recruiter' }, 'default')).toEqual({ label: 'Back to Recruiter', to: '/diagnose/recruiter/r-1?tab=reqs' });
  expect(roleBackTarget(null, 'abc')).toEqual({ label: 'Back', to: -1 });
  expect(roleBackTarget({ from: '/x' }, 'abc')).toEqual({ label: 'Back', to: -1 });
  expect(roleBackTarget(undefined, 'default')).toEqual({ label: 'Back to Open req status', to: '/open-req-status' });
});

it('shows a candidate with several interviews once, with the count', async () => {
  renderPage('gh-job-100', RequisitionStatus.Open, {}, [interview('iv-3', 'gh-app-1', 'gh-job-100', slot(tuesday, 14)), interview('iv-4', 'gh-app-1', 'gh-job-100', slot(addDays(tuesday, 1), 10))]);
  const interviews = screen.getByRole('region', { name: 'Interviews for this role' });
  const table = await within(interviews).findByRole('table', { name: 'Interviews for this role' });
  const rows = within(table).getAllByRole('row');
  expect(rows).toHaveLength(2);
  expect(within(rows[1]).getAllByText('Application 1')).toHaveLength(1);
  expect(rows[1].textContent).toContain('3 interviews');
  // A figure in the section's header, never a sentence: the calendar covers the whole role, so no "since".
  expect(within(interviews).getByText('3 interviews · 1 candidate')).toBeTruthy();
});

it('counts no hosted sitting (a lunch) and no lunch-only candidate in the interviews line, and lists both', async () => {
  const lunch = (id: string, candidateId: string, start: Date): Event => {
    const e = interview(id, candidateId, 'gh-job-100', start);
    return { ...e, metadata_json: (e.metadata_json as string).replace('"Technical Interview","gh_interview_id":7', '"Candidate Lunch","gh_interview_id":90') };
  };
  const lunches = [lunch('l-1', 'gh-app-1', slot(tuesday, 12)), lunch('l-2', 'gh-app-2', slot(tuesday, 13))];
  const hosted = { 'candidate lunch': { milestone: 'ONSITE' as const, scorecard: false, label: 'Candidate Lunch', decidedAt: '2026-10-11T00:00:00.000Z' } };
  const { unmount } = renderPage('gh-job-100', RequisitionStatus.Open, {}, lunches, [], dataStore => { dataStore.config = { ...DEFAULT_CONFIG, interviewSteps: hosted }; });
  let interviews = screen.getByRole('region', { name: 'Interviews for this role' });
  const table = await within(interviews).findByRole('table', { name: 'Interviews for this role' });
  // Both candidates are listed; only the interview counts.
  expect(within(table).getAllByRole('row')).toHaveLength(3);
  expect(within(interviews).getByText('1 interview · 1 candidate')).toBeTruthy();
  unmount();
  // The same lunches with no step hosted count as before.
  renderPage('gh-job-100', RequisitionStatus.Open, {}, lunches);
  interviews = screen.getByRole('region', { name: 'Interviews for this role' });
  await within(interviews).findByRole('table', { name: 'Interviews for this role' });
  expect(within(interviews).getByText('3 interviews · 2 candidates')).toBeTruthy();
});

it('marks a Held count with its panel: one mark per interview, waiting while the card is owed, and none for a hosted lunch', () => {
  const lunch = interview('l-1', 'gh-app-2', 'gh-job-100', slot(tuesday, 12));
  lunch.metadata_json = (lunch.metadata_json as string).replace('"Technical Interview","gh_interview_id":7', '"Candidate Lunch","gh_interview_id":90');
  const hosted = { 'candidate lunch': { milestone: 'ONSITE' as const, scorecard: false, label: 'Candidate Lunch', decidedAt: '2026-10-11T00:00:00.000Z' } };
  renderPage('gh-job-100', RequisitionStatus.Open, {}, [lunch], [], dataStore => { dataStore.config = { ...DEFAULT_CONFIG, interviewSteps: hosted }; });
  const history = screen.getByRole('region', { name: 'Role history' });
  const cell = within(history).getByRole('button', { name: /^Onsite, held: 1 in the week of .+\. Panel 1 owed\. Open the rows$/ });
  const marks = [...cell.querySelectorAll<HTMLElement>('[data-verdict]')];
  expect(marks.map(mark => [mark.dataset.verdict, mark.dataset.complete])).toEqual([['waiting', 'false']]);
  expect(within(history).getByRole('list', { name: 'Held interview marks' }).textContent).toBe('Waiting on scorecards');
});

it('calls out an accepted offer under the header, on the right start day, and nothing when there is none', async () => {
  const hired = {
    ...candidate('gh-app-9', 'gh-job-100'), disposition: CandidateDisposition.Hired, current_stage: 'HIRED',
    hired_at: addDays(opened, 14), offer_extended_at: addDays(opened, 12), offer_accepted_at: addDays(opened, 14), planned_start_at: new Date(Date.UTC(2026, 9, 19)),
  } as Candidate;
  const { unmount } = renderPage('gh-job-100', RequisitionStatus.Open, {}, [], [hired]);
  const callout = screen.getByRole('region', { name: 'Role outcome' });
  const lead = within(callout).getByRole('button', { name: /^Offer accepted/ });
  const line = lead.closest('li') as HTMLElement;
  expect(line.textContent).toContain('Application 9');
  expect(line.textContent).toContain('Mon Oct 19, 2026');
  expect(line.textContent).toContain(`marked hired ${format(addDays(opened, 14), addDays(opened, 14).getFullYear() === now.getFullYear() ? 'MMM d' : 'MMM d, yyyy')}`);
  // Opening records are not in this fixture: the line says so rather than counting.
  expect(within(callout).getByText('Openings not settled in the ATS data for this role')).toBeTruthy();
  fireEvent.click(lead);
  expect(mockOpenEvidence.mock.calls[0][0].sections[0].rows.map((row: { candidateId: string }) => row.candidateId)).toEqual(['gh-app-9']);
  // The application opens the candidate's page in one click, and only that.
  fireEvent.click(within(line).getByRole('button', { name: 'Application 9' }));
  expect(location).toBe('/candidates/gh-app-9');
  expect(mockOpenEvidence).toHaveBeenCalledTimes(1);
  unmount();
  renderPage('gh-job-100');
  expect(screen.queryByRole('region', { name: 'Role outcome' })).toBeNull();
});

describe('what to do first', () => {
  const atOffer = { ...candidate('gh-app-7', 'gh-job-100'), current_stage: 'OFFER', current_stage_entered_at: addDays(now, -3) } as Candidate;
  const asReviewQueue = (dataStore: ReturnType<typeof store>) => { dataStore.config = { ...DEFAULT_CONFIG, requisitionPurposes: { 'gh-job-100': 'review_queue' } }; };
  const follows = (first: Element, second: Element) => Boolean(first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING);

  const hired = {
    ...candidate('gh-app-9', 'gh-job-100'), disposition: CandidateDisposition.Hired, current_stage: 'HIRED',
    hired_at: addDays(opened, 14), offer_extended_at: addDays(opened, 12), offer_accepted_at: addDays(opened, 14),
  } as Candidate;

  it('leads with Needs a move and Close to offer under the outcome, before the role detail', async () => {
    renderPage('gh-job-100', RequisitionStatus.Open, {}, [], [atOffer, hired]);
    const needs = await screen.findByRole('region', { name: 'Needs a move' });
    const close = screen.getByRole('region', { name: 'Close to offer' });
    const callout = screen.getByRole('region', { name: 'Role outcome' });
    const detail = await screen.findByRole('region', { name: 'Role detail' });
    expect(follows(callout, needs) && follows(needs, close) && follows(close, detail)).toBe(true);
    // The candidate at Offer with nothing sent is the first move, from this page's own build.
    expect(await within(needs).findByText('Offer not sent')).toBeTruthy();
    // Needs a move lists them, so the callout does not say it again.
    expect(within(callout).queryByRole('button', { name: /At Offer, nothing sent/ })).toBeNull();
    expect(within(callout).getByRole('button', { name: /^Offer accepted/ })).toBeTruthy();
    // Every row is this role: neither table spends a column on it.
    [needs, close].forEach(panel => {
      within(panel).queryAllByRole('columnheader').forEach(column => expect(column.textContent).not.toMatch(/^Role/));
    });
    expect(within(needs).getAllByRole('columnheader').map(column => column.textContent)).toContain('Candidate');
    // The next useful conversation is still there.
    expect(within(detail).getByRole('heading', { name: 'Next step' })).toBeTruthy();
  });

  it('does not show the outcome callout when an offer not yet sent was its only news and Needs a move lists it', async () => {
    renderPage('gh-job-100', RequisitionStatus.Open, {}, [], [atOffer]);
    expect(await within(await screen.findByRole('region', { name: 'Needs a move' })).findByText('Offer not sent')).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'Role outcome' })).toBeNull();
  });

  it('keeps in the callout an offer not sent that Needs a move leaves out: parked at Offer, 30 days or more with nothing booked', async () => {
    const parked = { ...candidate('gh-app-6', 'gh-job-100'), current_stage: 'OFFER', current_stage_entered_at: addDays(now, -40) } as Candidate;
    // A Greenhouse application's time in stage comes from its recorded move into the stage.
    const intoOffer = {
      event_id: 'sc-6', candidate_id: 'gh-app-6', req_id: 'gh-job-100', event_type: EventType.STAGE_CHANGE, from_stage: 'FINAL', to_stage: 'OFFER',
      actor_user_id: 'gh-recruiter-5', event_at: addDays(now, -40), metadata_json: null,
    } as Event;
    renderPage('gh-job-100', RequisitionStatus.Open, {}, [intoOffer], [parked, atOffer]);
    const needs = await screen.findByRole('region', { name: 'Needs a move' });
    // The 3-day one is Needs a move's first row, and only there.
    await within(needs).findByText('Offer not sent');
    expect(within(needs).getAllByText('Offer not sent')).toHaveLength(1);
    expect(within(needs).queryByText('Application 6')).toBeNull();
    // The parked one is nowhere else on the page, so the callout says it.
    const callout = screen.getByRole('region', { name: 'Role outcome' });
    const lines = within(callout).getAllByRole('button', { name: /^At Offer, nothing sent/ });
    expect(lines).toHaveLength(1);
    expect((lines[0].closest('li') as HTMLElement).textContent).toContain('Application 6');
    expect(callout.textContent).not.toContain('Application 7');
  });

  it('leaves the panels off a closed role, a paused role and a review queue, where they could only say "nothing", and the callout lists the offer not sent instead', async () => {
    const notSentLine = () => within(screen.getByRole('region', { name: 'Role outcome' })).getByRole('button', { name: /^At Offer, nothing sent/ });
    const { unmount } = renderPage('gh-job-100', RequisitionStatus.Closed, {}, [], [atOffer]);
    expect(screen.queryByRole('region', { name: 'Needs a move' })).toBeNull();
    expect(notSentLine()).toBeTruthy();
    unmount();
    const paused = renderPage('gh-job-100', RequisitionStatus.OnHold, {}, [], [atOffer]);
    await screen.findByRole('region', { name: 'Role detail' });
    expect(screen.queryByRole('region', { name: 'Needs a move' })).toBeNull();
    expect(screen.queryByRole('region', { name: 'Close to offer' })).toBeNull();
    expect(notSentLine()).toBeTruthy();
    paused.unmount();
    renderPage('gh-job-100', RequisitionStatus.Open, {}, [], [atOffer], asReviewQueue);
    await screen.findByRole('region', { name: 'Role detail' });
    expect(screen.queryByRole('region', { name: 'Needs a move' })).toBeNull();
    fireEvent.click(notSentLine());
    expect(mockOpenEvidence.mock.calls[0][0].sections[0].rows.map((row: { candidateId: string }) => row.candidateId)).toEqual(['gh-app-7']);
  });

  describe('on-track status', () => {
    const forecastFor = (etaP75: Date, extra: Record<string, unknown> = {}) => ({
      status: 'ready', reqForecastStatus: 'ready',
      reqForecasts: { 'gh-job-100': { reqId: 'gh-job-100', etaP50Ms: etaP75.getTime(), etaP75Ms: etaP75.getTime(), pastBenchmark: false, monteCarlo: null, pipelineSize: 2, simulated: true } },
      ...extra,
    });
    // The UTC calendar day the kernel's dates are.
    const utcDay = (d: Date) => new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));

    // The header's fact: labeled "On-track plan", so it never reads as the health badge.
    const planFact = () => within(header()).getByText('On-track plan').parentElement as HTMLElement;

    it('shows the On-track plan\'s status for the role in the header, labeled and in the plan\'s colours, linking to this role in that plan, with no odds and no fill date', async () => {
      // The target here is the time-to-fill goal from the open date; a 75% date the day after opening is well inside it.
      mockForecasting = forecastFor(utcDay(addDays(opened, 1)));
      renderPage('gh-job-100');
      const detail = await screen.findByRole('region', { name: 'Role detail' });
      const link = within(planFact()).getByRole('button', { name: 'On-track plan: On track. Open this role in the On-track plan' });
      expect(link.textContent).toBe('On track');
      expect(within(link).getByText('On track').className).toContain('text-success');
      // The rule behind the status, reachable on a phone too.
      expect(within(planFact()).getByRole('button', { name: 'How the on-track status is decided' })).toBeTruthy();
      // Said once: the detail's Timing & activity no longer carries it.
      expect(within(detail).queryByText('Not yet assessed')).toBeNull();
      expect(within(detail).queryByText(/on-track status/i)).toBeNull();
      expect(within(detail).getByText('Latest activity')).toBeTruthy();
      fireEvent.click(link);
      expect(location).toBe('/plan/on-track?req=gh-job-100');
    });

    it('says at risk in the plan\'s amber when the 75% date lands after the target', async () => {
      mockForecasting = forecastFor(utcDay(addDays(now, 365)));
      renderPage('gh-job-100');
      await screen.findByRole('region', { name: 'Role detail' });
      const link = within(planFact()).getByRole('button', { name: /^On-track plan: At risk\./ });
      expect(within(link).getByText('At risk').className).toContain('text-warning');
    });

    it('says Checking in the header while the forecast is still coming, and says nothing of it in the detail for a role the forecast does not cover', async () => {
      mockForecasting = { status: 'ready', reqForecastStatus: 'computing', reqForecasts: {} };
      const { unmount } = renderPage('gh-job-100');
      const detail = await screen.findByRole('region', { name: 'Role detail' });
      expect(within(planFact()).getByText('Checking')).toBeTruthy();
      expect(within(detail).queryByText('Not yet assessed')).toBeNull();
      unmount();
      mockForecasting = { status: 'ready', reqForecastStatus: 'ready', reqForecasts: {} };
      renderPage('gh-job-100');
      // One fill verdict per page: the detail never says "Not yet assessed".
      expect(within(await screen.findByRole('region', { name: 'Role detail' })).queryByText('Not yet assessed')).toBeNull();
      expect(within(header()).queryByText('On-track plan')).toBeNull();
    });

    it('shows the status without a link when the On-track plan is off, and none at all for a review queue', async () => {
      mockForecasting = forecastFor(utcDay(addDays(opened, 1)));
      const { unmount } = renderPage('gh-job-100', RequisitionStatus.Open, {}, [], [], dataStore => { dataStore.config = { ...DEFAULT_CONFIG, featureFlags: { ...DEFAULT_CONFIG.featureFlags, onTrackPlanV1: false } }; });
      await screen.findByRole('region', { name: 'Role detail' });
      expect(within(planFact()).getByText('On track')).toBeTruthy();
      expect(screen.queryByRole('button', { name: /Open this role in the On-track plan/ })).toBeNull();
      unmount();
      // Data with no stage history: the sidebar hides the plan, so the fact does not link to it.
      capabilities = { interviews: true, stageHistory: false };
      const gapped = renderPage('gh-job-100');
      await screen.findByRole('region', { name: 'Role detail' });
      expect(within(planFact()).getByText('On track')).toBeTruthy();
      expect(screen.queryByRole('button', { name: /Open this role in the On-track plan/ })).toBeNull();
      gapped.unmount();
      capabilities = undefined;
      renderPage('gh-job-100', RequisitionStatus.Open, {}, [], [], asReviewQueue);
      expect(within(await screen.findByRole('region', { name: 'Role detail' })).queryByText('Not yet assessed')).toBeNull();
      expect(within(header()).queryByText('On-track plan')).toBeNull();
    });

    it('keeps the plan\'s status apart from the health badge when both say "At risk"', async () => {
      mockForecasting = forecastFor(utcDay(addDays(now, 365)));
      renderPage('gh-job-100', RequisitionStatus.Open, {}, [], [], dataStore => { dataStore.requisitions[0] = { ...dataStore.requisitions[0], opened_at: addDays(now, -130) } as Requisition; });
      await screen.findByRole('region', { name: 'Role detail' });
      const health = within(header()).getByRole('button', { name: 'Health: At risk. See why' });
      const plan = within(planFact()).getByRole('button', { name: /^On-track plan: / });
      expect(health).not.toBe(plan);
      expect(planFact().contains(health)).toBe(false);
    });
  });

  it('badges a role at risk in the header and opens its rows; a healthy or review-queue role gets no badge', async () => {
    const longOpen = (dataStore: ReturnType<typeof store>) => { dataStore.requisitions[0] = { ...dataStore.requisitions[0], opened_at: addDays(now, -130) } as Requisition; };
    const { unmount } = renderPage('gh-job-100', RequisitionStatus.Open, {}, [], [], longOpen);
    fireEvent.click(within(header()).getByRole('button', { name: 'Health: At risk. See why' }));
    const request = mockOpenEvidence.mock.calls[0][0];
    expect(request.title).toBe('Platform Software Engineer · At risk');
    expect(request.sections.map((section: { key: string; rows: unknown[] }) => [section.key, section.rows.length])).toEqual([['active', 2], ['ever', 2]]);
    unmount();
    const healthy = renderPage('gh-job-100');
    expect(within(header()).queryByRole('button', { name: /^Health:/ })).toBeNull();
    healthy.unmount();
    renderPage('gh-job-100', RequisitionStatus.Open, {}, [], [], dataStore => { longOpen(dataStore); asReviewQueue(dataStore); });
    expect(within(header()).queryByRole('button', { name: /^Health:/ })).toBeNull();
  });

  it('links each interviewer to their page, without opening the row', async () => {
    renderPage('gh-job-100');
    const table = await within(screen.getByRole('region', { name: 'Interviews for this role' })).findByRole('table', { name: 'Interviews for this role' });
    fireEvent.click(within(table).getByRole('button', { name: 'Ada Lovelace' }));
    expect(location).toBe('/diagnose/interviewers?view=self&person=gh-hm-1');
  });
});
