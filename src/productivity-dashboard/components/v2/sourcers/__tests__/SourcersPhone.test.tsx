/**
 * Sourcers on a phone (below 768px): the header is the question, the help
 * and the menu, and it names the period only when the report stops at today
 * before the master range ends.
 */
import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { SourcersTabV2 } from '../SourcersTabV2';
import { EvidenceProvider } from '../../evidence';
import { DataMaskingProvider } from '../../../../contexts/DataMaskingContext';
import { DEFAULT_CONFIG } from '../../../../types/config';
import { rolePath } from '../../../../routes/entityPaths';
import { utcWeekStart } from '../../../../../shared/juiceboxSync';
import type { MetricFilters } from '../../../../types/metrics';
import type { OutreachSnapshot } from '../../../../types/outreach';
import type { SourcingActivityRow } from '../../../../services/juiceboxIntegrationService';
import {
  CandidateDisposition, CandidateSource, HeadcountType, LocationRegion, LocationType, RequisitionStatus, UserRole,
  type Candidate, type Requisition, type User,
} from '../../../../types/entities';

let mockRole = 'admin';
jest.mock('../../../../../contexts/AuthContext', () => ({ useAuth: () => ({ currentOrg: { id: 'org-1' }, userRole: mockRole, canViewCandidateNames: false }) }));
jest.mock('../../../../../lib/supabase', () => ({ supabase: {} }));
// Whether the org stores candidate names is not what these tests are about.
jest.mock('../../../../services/candidateNamesService', () => ({
  ...jest.requireActual('../../../../services/candidateNamesService'),
  organizationHasCandidateNames: () => new Promise(() => {}),
}));
jest.mock('../../../../hooks/useIsMobile', () => ({ useIsMobile: () => true, default: () => true }));
jest.mock('../../../../hooks/useSoWhat', () => ({ useSoWhatRegister: jest.fn() }));
jest.mock('../../../../hooks/useDashboardContext', () => ({ useDashboard: jest.fn() }));
// The outreach store, as it stands after a read: one snapshot, no fetching.
let mockSnapshot: OutreachSnapshot;
const mockRefreshOutreach = jest.fn();
jest.mock('../../../../services/outreachStore', () => ({
  getOutreachSnapshot: () => mockSnapshot,
  subscribeOutreach: () => () => {},
  refreshOutreach: (...args: unknown[]) => mockRefreshOutreach(...args),
}));
// Recharts draws nothing in jsdom; the week buttons under the chart are what the tests use.
jest.mock('recharts', () => {
  const stub = ({ children }: { children?: React.ReactNode }) => <div>{children}</div>;
  const none = () => null;
  return { ResponsiveContainer: stub, BarChart: stub, Bar: none, Cell: none, CartesianGrid: none, XAxis: none, YAxis: none, Tooltip: none };
});

const { useDashboard } = require('../../../../hooks/useDashboardContext');

const DAY = 86_400_000;
const thisWeek = utcWeekStart(new Date());
const weekBefore = (n: number) => new Date(Date.parse(`${thisWeek}T00:00:00Z`) - n * 7 * DAY).toISOString().slice(0, 10);
const noonOf = (week: string, days = 0) => new Date(Date.parse(`${week}T12:00:00Z`) + days * DAY);
const SYNCED_AT = new Date().toISOString();

const USERS: User[] = [
  { user_id: 'REC-1', name: 'Rae Recruiter', role: UserRole.Recruiter, team: null, manager_user_id: null, email: 'rae@example.test' },
  { user_id: 'SRC-1', name: 'Silas Sourcer', role: UserRole.Sourcer, team: null, manager_user_id: null, email: 'silas@example.test' },
  { user_id: 'SRC-2', name: 'Nic Sourcer', role: UserRole.Sourcer, team: null, manager_user_id: null, email: 'nic@example.test' },
  // One person, two records: a recruiter record and a hiring-manager record with the same email.
  { user_id: 'OWN-1', name: 'Olive Owner', role: UserRole.Recruiter, team: null, manager_user_id: null, email: 'olive@example.test' },
  { user_id: 'HM-OLIVE', name: 'Olive Owner', role: UserRole.HiringManager, team: null, manager_user_id: null, email: 'olive@example.test' },
];
const REQ = {
  req_id: 'REQ-1', req_title: 'Engineer', function: 'Engineering', job_family: 'Software', level: 'IC3',
  location_type: LocationType.Remote, location_region: LocationRegion.AMER, location_city: null,
  comp_band_min: null, comp_band_max: null, opened_at: noonOf(weekBefore(20)), closed_at: null,
  status: RequisitionStatus.Open, hiring_manager_id: 'HM-1', recruiter_id: 'REC-1', business_unit: null,
  headcount_type: HeadcountType.New, priority: null, target_start_date: null, candidate_slate_required: false, search_firm_used: false,
} as Requisition;
const cand = (id: string, o: Partial<Candidate>): Candidate => ({
  candidate_id: id, name: null, req_id: 'REQ-1', source: CandidateSource.Sourced, applied_at: noonOf(weekBefore(1), 1),
  first_contacted_at: null, current_stage: 'APPLIED', current_stage_entered_at: null, disposition: CandidateDisposition.Active,
  hired_at: null, offer_extended_at: null, offer_accepted_at: null, ...o,
} as Candidate);
const CANDIDATES = [
  cand('A1', { sourced_by_id: 'SRC-1' }),
  cand('A2', { sourced_by_id: 'SRC-1' }),
  cand('B1', { sourced_by_id: 'SRC-2' }),
  // Channel Sourced, no sourcer named: their own group.
  cand('U1', { sourced_by_id: null, current_stage: 'SCREEN' }),
  cand('U2', { sourced_by_id: null }),
  cand('I1', { sourced_by_id: null, source: CandidateSource.Inbound }),
];

const row = (o: Partial<SourcingActivityRow>): SourcingActivityRow => ({
  week_start: weekBefore(1), recruiter_key: 'jb-silas', recruiter_email: 'silas@example.test', recruiter_name: 'Silas J', enrolled_by: 'recruiter',
  contacted: 0, replied: 0, interested: 0, scheduling: 0, meetings_booked: 0, not_interested: 0, no_reply: 0, still_running: 0, bounced: 0,
  searches: 0, profiles_viewed: 0, exported: 0, synced_at: SYNCED_AT, ...o,
});
const ROWS = [
  row({ contacted: 30, replied: 4, interested: 1, scheduling: 1, still_running: 10 }),
  row({ week_start: weekBefore(2), enrolled_by: 'agent_approved', contacted: 20, replied: 2 }),
  // The owner of an agent's project: every lead no one approved counts for her.
  row({ recruiter_key: 'jb-olive', recruiter_email: ' Olive@Example.test ', recruiter_name: 'Olive O', enrolled_by: 'agent_auto', contacted: 200, replied: 10, interested: 3, still_running: 150 }),
  row({ recruiter_key: 'jb-stranger-a1b2', recruiter_email: 'sam@elsewhere.test', recruiter_name: 'Sam Stranger', contacted: 7 }),
  // This week, so far: never in the totals.
  row({ week_start: thisWeek, contacted: 5 }),
];
const LEDGER = [5, 4, 3, 2, 1, 0].map(n => ({ week_start: weekBefore(n), synced_at: SYNCED_AT, truncated: false }));
const CONNECTED: OutreachSnapshot = {
  orgId: 'org-1', available: true,
  connection: { connected: true, status: 'connected', last_synced_at: SYNCED_AT, last_sync_started_at: null },
  connectionError: null, rows: ROWS, weeks: LEDGER, rowsError: null, checkedAt: 0, loadedAt: 0, rowsSyncedAt: SYNCED_AT,
};

const FILTERS: MetricFilters = { dateRange: { startDate: noonOf(weekBefore(3)), endDate: new Date() }, useWeighted: false, normalizeByLoad: false };


function Where() {
  const location = useLocation();
  return <output data-testid="where">{`${location.pathname}${location.search}`}</output>;
}

function renderTab(search = '', filters: MetricFilters = FILTERS, data: { requisitions: Requisition[]; candidates: Candidate[] } = { requisitions: [REQ], candidates: CANDIDATES }) {
  useDashboard.mockReturnValue({
    state: { dataStore: { requisitions: data.requisitions, candidates: data.candidates, events: [], users: USERS, config: DEFAULT_CONFIG }, filters },
    rawDataStore: { users: USERS },
  });
  return render(
    <MemoryRouter initialEntries={[`/diagnose/sourcers${search}`]}>
      <DataMaskingProvider><EvidenceProvider><SourcersTabV2 /></EvidenceProvider></DataMaskingProvider>
      <Where />
    </MemoryRouter>,
  );
}


beforeEach(() => {
  mockRole = 'admin';
  mockSnapshot = CONNECTED;
  localStorage.setItem('dataMaskingEnabled', 'false');
});

describe('Sourcers body on a phone', () => {
  const follows = (later: Node, earlier: Node) => !!(earlier.compareDocumentPosition(later) & Node.DOCUMENT_POSITION_FOLLOWING);

  it('fills the view switch across the row', () => {
    renderTab();
    const group = screen.getByRole('group', { name: 'Sourcer view' });
    expect(within(group).getAllByRole('button').map(b => b.textContent)).toEqual(['Org', 'Outreach', 'Sourcer']);
  });

  it('keeps one line about uncredited applications near the tiles, and the rest under the comparison', () => {
    renderTab();
    const line = screen.getByText('2 applications on a sourcing channel have no sourcer credit');
    // How they count (neither sourced nor inbound) is in the page's help and the drawer's note.
    expect(screen.queryByText(/so they count as neither/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'View' }));
    expect(within(screen.getByRole('dialog')).getByRole('heading', { name: 'Sourced, no sourcer credit (2)' })).toBeTruthy();
    // On a phone the comparison is cards under its title.
    const funnel = screen.getAllByText('Sourced vs inbound, same reqs, same range')[0];
    expect(follows(funnel, line)).toBe(true);
    // Both evidence links and the agents' sentence sit under the comparison.
    const screened = screen.getByRole('button', { name: '1 of them reached a recruiter screen' });
    expect(follows(screened, funnel)).toBe(true);
    expect(follows(screen.getByText(/^Juicebox agents put 200 people into outreach/), funnel)).toBe(true);
    expect(follows(screen.getByRole('button', { name: 'See the agents\' outreach' }), funnel)).toBe(true);
  });

  it('makes the sourcer picker the Sourcer view\'s title, so the name is not printed twice', () => {
    renderTab('?view=sourcer');
    // Before a pick: the picker leads, then the empty state.
    const picker = screen.getByRole('combobox');
    expect(follows(screen.getByText('No sourcer chosen'), picker)).toBe(true);
    fireEvent.click(picker);
    fireEvent.click(screen.getByRole('option', { name: /Silas Sourcer/ }));
    expect(screen.getAllByText('Silas Sourcer')).toHaveLength(1);
    // The share, without the range the filter chip already names.
    expect(screen.getByText(/% of everything sourced$/)).toBeTruthy();
    // The grid keeps its legend; how to use it is not spelled out under it.
    expect(screen.getByText('Darker is more added that week.')).toBeTruthy();
    expect(screen.queryByText(/a cell or a req for the people/)).toBeNull();
  });

  it('a req in the Sourcer view\'s grid: its title opens the role page, the cell still opens its adds', () => {
    renderTab('?view=sourcer');
    fireEvent.click(screen.getByRole('combobox'));
    fireEvent.click(screen.getByRole('option', { name: /Silas Sourcer/ }));
    const grid = screen.getByRole('region', { name: 'Candidates added per week per requisition' });
    expect(grid.querySelector('button button')).toBeNull();
    fireEvent.click(within(grid).getByRole('button', { name: 'Engineer: adds on this req' }));
    expect(screen.getByRole('dialog')).toBeTruthy();
    expect(screen.getByTestId('where').textContent).toBe('/diagnose/sourcers?view=sourcer');
    fireEvent.click(within(grid).getByRole('button', { name: 'Engineer' }));
    expect(screen.getByTestId('where').textContent).toBe(rolePath('REQ-1'));
  });

  it('only the role title\'s link takes clicks over the cell, so the blank beside a short title still opens the adds', () => {
    renderTab('?view=sourcer');
    fireEvent.click(screen.getByRole('combobox'));
    fireEvent.click(screen.getByRole('option', { name: /Silas Sourcer/ }));
    const grid = screen.getByRole('region', { name: 'Candidates added per week per requisition' });
    const title = within(grid).getByRole('button', { name: 'Engineer' });
    // jsdom does not hit-test: no box between the link and the cell's overlay catches clicks of its own.
    const overlay = within(grid).getByRole('button', { name: 'Engineer: adds on this req' }).nextElementSibling as HTMLElement;
    for (let el = title.parentElement; el && el !== overlay; el = el.parentElement) {
      expect(el.className).not.toMatch(/(^|\s)pointer-events-auto(\s|$)/);
    }
    expect(title.closest('[class*="[&_button]:pointer-events-auto"]')).toBeTruthy();
  });
});

describe('Sourcers header on a phone', () => {
  it('leaves out the period line when it is the master range, including one that ends at midnight today', () => {
    const endOfToday = new Date();
    endOfToday.setHours(23, 59, 59, 999);
    renderTab('', { ...FILTERS, dateRange: { startDate: FILTERS.dateRange.startDate, endDate: endOfToday } });
    expect(screen.queryByText(/^Period: /)).toBeNull();
    expect(screen.queryByText(/^Period ends today/)).toBeNull();
  });

  it('says the period ends today when the range runs past today', () => {
    const later = new Date(Date.now() + 30 * DAY);
    renderTab('', { ...FILTERS, dateRange: { startDate: FILTERS.dateRange.startDate, endDate: later } });
    expect(screen.getByText(/^Period ends today, /)).toBeTruthy();
  });
});
