/**
 * Sourcers with Juicebox: the Outreach view (only when Juicebox is
 * connected, opened by ?view=outreach), its person table adding up to the
 * tile with Greenhouse credits beside each matched person and the dash for
 * everyone else, the filters it follows and the ones it names, the Sourcer
 * view band for people with outreach and no credits (and the reverse),
 * whatever the Recruiters filter says, and 'Sourced, no sourcer credit' on
 * the Org view, whose rows (and screened rows) add up to it.
 */
import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { SourcersTabV2 } from '../SourcersTabV2';
import { EvidenceProvider } from '../../evidence';
import { DataMaskingProvider } from '../../../../contexts/DataMaskingContext';
import { NA } from '../../format';
import { DEFAULT_CONFIG } from '../../../../types/config';
import { utcWeekStart } from '../../../../../shared/juiceboxSync';
import { weekLabel } from '../../../../services/outreachService';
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
jest.mock('../../../../hooks/useIsMobile', () => ({ useIsMobile: () => false }));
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
const { useSoWhatRegister } = require('../../../../hooks/useSoWhat');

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
const NOT_CONNECTED: OutreachSnapshot = { ...CONNECTED, connection: { connected: false }, rows: [], weeks: [] };

const FILTERS: MetricFilters = { dateRange: { startDate: noonOf(weekBefore(3)), endDate: new Date() }, useWeighted: false, normalizeByLoad: false };

/** The address the tab leaves behind, for the ?view= tests. */
let lastSearch = '';
function LocationProbe() {
  lastSearch = useLocation().search;
  return null;
}

function renderTab(search = '', filters: MetricFilters = FILTERS, data: { requisitions: Requisition[]; candidates: Candidate[] } = { requisitions: [REQ], candidates: CANDIDATES }) {
  useDashboard.mockReturnValue({
    state: { dataStore: { requisitions: data.requisitions, candidates: data.candidates, events: [], users: USERS, config: DEFAULT_CONFIG }, filters },
    rawDataStore: { users: USERS },
  });
  return render(
    <MemoryRouter initialEntries={[`/diagnose/sourcers${search}`]}>
      <DataMaskingProvider><EvidenceProvider><SourcersTabV2 /></EvidenceProvider></DataMaskingProvider>
      <LocationProbe />
    </MemoryRouter>,
  );
}

const viewButtons = () => within(screen.getByRole('group', { name: 'Sourcer view' })).getAllByRole('button').map(b => b.textContent);
const drawer = () => screen.getByRole('dialog');
const closeDrawer = () => fireEvent.click(within(drawer()).getAllByRole('button', { name: /close/i })[0]);
const personRows = () => screen.getAllByRole('row').filter(r => /: [\d,]+ put into outreach$/.test(r.getAttribute('aria-label') ?? ''));

beforeEach(() => {
  mockRole = 'admin';
  mockSnapshot = CONNECTED;
  localStorage.setItem('dataMaskingEnabled', 'false');
});

describe('the Outreach view', () => {
  it('is not offered while Juicebox is not connected; a ?view=outreach link opens Org, and admins get one line to connect', () => {
    mockSnapshot = NOT_CONNECTED;
    const { unmount } = renderTab('?view=outreach');
    expect(viewButtons()).toEqual(['Org', 'Sourcer']);
    expect(screen.getByRole('button', { name: 'Org' }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByText('Juicebox is not connected, so Sourcers shows no outreach.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Connect in Settings' }).className).toContain('min-h-[44px]');
    unmount();
    mockRole = 'member';
    renderTab();
    expect(screen.queryByText('Juicebox is not connected, so Sourcers shows no outreach.')).toBeNull();
  });

  it('waits for the first read before offering the segment, unless a link asked for it', () => {
    mockSnapshot = { ...CONNECTED, connection: null, rows: null, weeks: null };
    const { unmount } = renderTab();
    expect(viewButtons()).toEqual(['Org', 'Sourcer']);
    unmount();
    renderTab('?view=outreach');
    expect(viewButtons()).toEqual(['Org', 'Outreach', 'Sourcer']);
    expect(screen.getByText('Reading Juicebox outreach…')).toBeTruthy();
  });

  it('opens from ?view=outreach, and its person table adds up to the tile', () => {
    renderTab('?view=outreach');
    expect(viewButtons()).toEqual(['Org', 'Outreach', 'Sourcer']);
    expect(screen.getByRole('button', { name: 'Outreach' }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('button', { name: 'Put into outreach: 257' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'By agents, no one approving: 200' })).toBeTruthy();
    // Who an agent's lead counts for is behind the person table's "?".
    expect(screen.getByRole('button', { name: 'About Outreach by person' })).toBeTruthy();
    const counts = personRows().map(r => Number(r.getAttribute('aria-label')!.match(/: ([\d,]+) put into outreach$/)![1].replace(/,/g, '')));
    expect(counts.reduce((a, b) => a + b, 0)).toBe(257);
    expect(personRows().map(r => r.getAttribute('aria-label'))).toEqual([
      'Olive Owner: 200 put into outreach',
      'Silas Sourcer: 50 put into outreach',
      'Sam Stranger: 7 put into outreach',
    ]);
  });

  it('sets each matched person beside their Greenhouse credits, and shows the dash, never 0, for a Juicebox user PlatoVue cannot match', () => {
    renderTab('?view=outreach');
    const lastCell = (name: string) => {
      const cells = within(personRows().find(r => r.getAttribute('aria-label')!.startsWith(name))!).getAllByRole('cell');
      return cells[cells.length - 1];
    };
    expect(lastCell('Silas Sourcer').textContent).toBe('2');
    expect(lastCell('Olive Owner').textContent).toBe('0');
    expect(lastCell('Sam Stranger').textContent).toBe(NA);
    expect(within(lastCell('Sam Stranger')).getByTitle('No PlatoVue person has this email')).toBeTruthy();
    expect(screen.getByText('No PlatoVue person has this email', { selector: 'span.block' })).toBeTruthy();
  });

  it('opens a person\'s weekly rows, with a way to their Sourcer view', () => {
    renderTab('?view=outreach');
    fireEvent.click(personRows().find(r => r.getAttribute('aria-label')!.startsWith('Silas Sourcer'))!);
    expect(within(drawer()).getByRole('heading', { name: 'Put into outreach (50)' })).toBeTruthy();
    fireEvent.click(within(drawer()).getByRole('button', { name: 'Open sourcer view' }));
    expect(screen.getByRole('button', { name: 'Sourcer' }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByText(/of everything sourced$/)).toBeTruthy();
    // Silas's own outreach under his name.
    expect(screen.getByRole('button', { name: 'Put into outreach: 50' })).toBeTruthy();
  });

  it('names the filters outreach cannot follow', () => {
    renderTab('?view=outreach', { ...FILTERS, functions: ['Engineering'] });
    expect(screen.getByText('Juicebox outreach has no role, so Function does not narrow it.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Put into outreach: 257' })).toBeTruthy();
  });

  it('follows the Recruiters filter by email: a person\'s hiring-manager record picks up their outreach too', () => {
    renderTab('?view=outreach', { ...FILTERS, recruiterIds: ['HM-OLIVE'] });
    expect(screen.getByRole('button', { name: 'Put into outreach: 200' })).toBeTruthy();
    expect(personRows().map(r => r.getAttribute('aria-label'))).toEqual(['Olive Owner: 200 put into outreach']);
    expect(screen.getByText(/^7 put into outreach by Juicebox users PlatoVue cannot match/)).toBeTruthy();
  });

  it('opens the rows behind each tile, adding up to the tile', () => {
    renderTab('?view=outreach');
    fireEvent.click(screen.getByRole('button', { name: 'By agents, no one approving: 200' }));
    expect(within(drawer()).getByRole('heading', { name: 'By agents, no one approving (200)' })).toBeTruthy();
  });

  it('gives the copilot outreach only on a view that shows it, with no email', () => {
    const { unmount } = renderTab('?view=outreach');
    const outreachPack = useSoWhatRegister.mock.calls.at(-1)?.[0];
    expect(outreachPack.data.view).toBe('outreach');
    expect(outreachPack.data.outreach.totals.put_into_outreach).toBe(257);
    expect(JSON.stringify(outreachPack)).not.toContain('@');
    unmount();
    renderTab();
    expect(useSoWhatRegister.mock.calls.at(-1)?.[0].data.outreach).toBeUndefined();
  });
});

describe('the Sourcer view', () => {
  const choose = (name: string) => {
    fireEvent.click(screen.getByRole('button', { name: 'Sourcer' }));
    fireEvent.click(screen.getByRole('combobox'));
    fireEvent.click(screen.getByRole('option', { name: new RegExp(name) }));
  };

  it('offers a person with outreach and no credited adds, and says Greenhouse credits them nothing', () => {
    renderTab();
    choose('Olive Owner');
    expect(screen.getByText(/^No sourced applications credited to Olive Owner in Greenhouse in /)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Put into outreach: 200' })).toBeTruthy();
    // Who an agent's lead counts for is in the page's help, not under the band.
    expect(screen.queryByText('An agent\'s lead counts for the person who approved it or, when no one did, for the owner of the agent\'s project.')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Show help' }));
    expect(screen.getByText(/An agent's lead counts for the person who approved it or, when no one did, for the owner of the agent's project\./)).toBeTruthy();
    expect(screen.getByText(/Put into outreach counts enrollments/)).toBeTruthy();
    expect(useSoWhatRegister.mock.calls.at(-1)?.[0].data.outreach.totals.put_into_outreach).toBe(200);
  });

  it('says a credited sourcer has no Juicebox outreach under their email, never 0', () => {
    renderTab();
    choose('Nic Sourcer');
    expect(screen.getByText('No Juicebox outreach under Nic Sourcer\'s email in these weeks.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Put into outreach:/ })).toBeNull();
    expect(screen.getByRole('button', { name: 'Added: 1' })).toBeTruthy();
  });

  it('shows the picked person\'s own outreach when the Recruiters filter only hides it from the team', () => {
    // Silas is credited on REC-1's req, so the report keeps him; the team's outreach, narrowed to REC-1 by email, does not.
    renderTab('', { ...FILTERS, recruiterIds: ['REC-1'] });
    choose('Silas Sourcer');
    expect(screen.getByRole('button', { name: 'Added: 2' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Put into outreach: 50' })).toBeTruthy();
    expect(screen.queryByText(/^No Juicebox outreach under Silas Sourcer/)).toBeNull();
    expect(useSoWhatRegister.mock.calls.at(-1)?.[0].data.outreach.totals.put_into_outreach).toBe(50);
    // The team view still follows the filter: nobody under REC-1's email has outreach.
    fireEvent.click(screen.getByRole('button', { name: 'Outreach' }));
    expect(screen.queryByRole('button', { name: 'Put into outreach: 50' })).toBeNull();
  });
});

describe('the view switch and the Sourcer view\'s first state', () => {
  it('writes the chosen view to ?view=, keeping the other params', () => {
    renderTab('?keep=1');
    fireEvent.click(screen.getByRole('button', { name: 'Sourcer' }));
    expect(new URLSearchParams(lastSearch).get('view')).toBe('sourcer');
    expect(new URLSearchParams(lastSearch).get('keep')).toBe('1');
    fireEvent.click(screen.getByRole('button', { name: 'Outreach' }));
    expect(new URLSearchParams(lastSearch).get('view')).toBe('outreach');
    expect(screen.getByRole('button', { name: 'Outreach' }).getAttribute('aria-pressed')).toBe('true');
  });

  it('shows an empty state, not bare text, until a sourcer is chosen', () => {
    renderTab('?view=sourcer');
    expect(screen.getByText('No sourcer chosen')).toBeTruthy();
    expect(screen.getByText('Choose a sourcer to see where their time went.')).toBeTruthy();
  });
});

describe('a weekly-numbers read that failed with nothing to show', () => {
  it('offers Try again beside the danger notice, which reads the outreach again', async () => {
    mockRefreshOutreach.mockImplementation(() => Promise.resolve());
    mockSnapshot = { ...CONNECTED, rows: null, weeks: null, rowsError: 'network down' };
    renderTab('?view=outreach');
    expect(screen.getByText('Could not read the Juicebox weekly numbers.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(mockRefreshOutreach).toHaveBeenCalledWith('org-1', { force: true });
    // Pressed, it says it is trying until the read settles.
    expect(screen.getByRole('button', { name: 'Trying again…' })).toBeTruthy();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy());
  });

  it('has no Try again when older numbers are still on screen (the warning)', () => {
    mockSnapshot = { ...CONNECTED, rowsError: 'network down' };
    renderTab('?view=outreach');
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
  });
});

describe('Sourced, no sourcer credit on the Org view', () => {
  it('names the group apart from inbound, says what Juicebox agents did, and opens rows that add up to it', () => {
    renderTab();
    expect(screen.getByText('2 applications on a sourcing channel have no sourcer credit')).toBeTruthy();
    // How the group counts is in the page's help and the drawer's note; the notice keeps the screened count.
    expect(screen.queryByText(/They count as neither/)).toBeNull();
    expect(screen.getByRole('button', { name: '1 reached a recruiter screen' })).toBeTruthy();
    // The agents' number names the synced weeks it adds up from, never 'these weeks'.
    expect(screen.getByText(`Juicebox agents put 200 people into outreach with no one approving in the weeks of ${weekLabel(weekBefore(3))} – ${weekLabel(weekBefore(1))} (UTC); leads like these reach Greenhouse without a sourcer credit.`)).toBeTruthy();
    expect(screen.queryByText(/in these weeks/)).toBeNull();
    // No filter it cannot follow, and every week synced: nothing more to say under it.
    expect(screen.queryByText(/does not narrow it/)).toBeNull();
    expect(screen.queryByText(/not synced, not zero/)).toBeNull();
    expect(screen.queryByText(/count as inbound today/)).toBeNull();

    const see = screen.getByRole('button', { name: 'View applications' });
    expect(see.className).toContain('min-h-[44px]');
    fireEvent.click(see);
    expect(within(drawer()).getByRole('heading', { name: 'Sourced, no sourcer credit (2)' })).toBeTruthy();
    closeDrawer();

    fireEvent.click(screen.getByRole('button', { name: 'See the agents\' outreach' }));
    expect(within(drawer()).getByRole('heading', { name: 'By agents, no one approving (200)' })).toBeTruthy();
    closeDrawer();

    // Its own row in the funnel, between sourced and inbound; the three add up to the reqs' applications.
    fireEvent.click(screen.getByRole('button', { name: 'Sourced, no sourcer credit: see the 2 applications' }));
    expect(within(drawer()).getByRole('heading', { name: 'Sourced, no sourcer credit (2)' })).toBeTruthy();
    const funnel = screen.getByRole('table', { name: 'Sourced vs inbound, same reqs, same range' });
    const added = within(funnel).getAllByRole('row').slice(1).map(r => Number(within(r).getAllByRole('cell')[1].textContent));
    expect(added).toEqual([3, 2, 1]);
    expect(added.reduce((a, b) => a + b, 0)).toBe(CANDIDATES.length);
  });

  it('opens exactly the screened rows from the screened count', () => {
    renderTab();
    const button = screen.getByRole('button', { name: /^\d+ reached a recruiter screen$/ });
    // A link inside the sentence: the line keeps its height, and the padding
    // (cancelled by a negative margin) keeps a 44px target.
    expect(button.className).toContain('py-3');
    expect(button.className).toContain('-my-3');
    expect(button.className).not.toContain('min-h-[44px]');
    const shown = Number(button.textContent!.match(/^(\d+)/)![1]);
    fireEvent.click(button);
    const heading = within(drawer()).getByRole('heading', { name: /^Reached a recruiter screen at some point \(\d+\)$/ });
    expect(Number(heading.textContent!.match(/\((\d+)\)/)![1])).toBe(shown);
    expect(shown).toBe(1);
    expect(within(drawer()).getByText('1 reached a recruiter screen')).toBeTruthy();
    expect(within(drawer()).getByText(/reached a recruiter screen or further at some point/)).toBeTruthy();
  });

  it('says under the agents\' number which filters it does not follow and which weeks are not synced', () => {
    mockSnapshot = { ...CONNECTED, weeks: LEDGER.filter(w => w.week_start !== weekBefore(3)) };
    renderTab('', { ...FILTERS, functions: ['Engineering'] });
    expect(screen.getByText(`Juicebox agents put 200 people into outreach with no one approving in the weeks of ${weekLabel(weekBefore(2))} – ${weekLabel(weekBefore(1))} (UTC); leads like these reach Greenhouse without a sourcer credit.`)).toBeTruthy();
    expect(screen.getByText('Juicebox outreach has no role, so Function does not narrow it.')).toBeTruthy();
    expect(screen.getByText('1 week in this range is not synced, not zero.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'See the agents\' outreach' }));
    expect(within(drawer()).getByRole('heading', { name: 'By agents, no one approving (200)' })).toBeTruthy();
  });

  it('calls a req uncovered when no application credited to a sourcer was added, even with sourced applications naming no sourcer', () => {
    const req2 = { ...REQ, req_id: 'REQ-2', req_title: 'Analyst' } as Requisition;
    renderTab('', FILTERS, { requisitions: [REQ, req2], candidates: [...CANDIDATES, cand('U3', { req_id: 'REQ-2', sourced_by_id: null })] });
    expect(screen.getByText('of 2 open')).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Open reqs with no sourced add in range' }).parentElement!.textContent).toBe('Open reqs with no sourced add in range1');
    expect(document.body.textContent).not.toMatch(/nothing sourced|inbound applicants alone|got nothing/);
    fireEvent.click(screen.getAllByRole('row').find(r => r.getAttribute('aria-label') === 'Analyst')!);
    expect(within(drawer()).getByText(/^No sourced application \(credited to someone, on a sourcing channel\) was added to this req in /)).toBeTruthy();
    expect(within(drawer()).getByRole('heading', { name: 'Sourced, no sourcer credit (1)' })).toBeTruthy();
    // The req holds a sourced application, so the drawer never says nobody sourced for it.
    expect(drawer().textContent).not.toMatch(/Nobody has ever sourced/);
    expect(within(drawer()).getByText('This req has never had a sourced add.')).toBeTruthy();
  });

  it('with nothing credited to a sourcer, leads with one empty state that opens the uncredited rows, and keeps the uncovered reqs', () => {
    mockSnapshot = NOT_CONNECTED;
    renderTab('', FILTERS, { requisitions: [REQ], candidates: CANDIDATES.filter(c => !c.sourced_by_id) });
    expect(screen.getByRole('heading', { name: /^No credited sourced applications in / })).toBeTruthy();
    expect(screen.getByText(/^2 applications on a sourcing channel name no sourcer/).textContent).toBe('2 applications on a sourcing channel name no sourcer; credit them in Greenhouse to see them here. 1 of them reached a recruiter screen.');
    // No wall of zeros: no tiles, no funnel, no empty sourcer table.
    expect(screen.queryByRole('button', { name: /^Sourced: 0/ })).toBeNull();
    expect(screen.queryByRole('table', { name: 'Sourced vs inbound, same reqs, same range' })).toBeNull();
    expect(screen.queryByText('No sourced applications in the range')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'View applications' }));
    expect(within(drawer()).getByRole('heading', { name: 'Sourced, no sourcer credit (2)' })).toBeTruthy();
    closeDrawer();
    expect(screen.getByRole('heading', { name: 'Open reqs with no sourced add in range' }).parentElement!.textContent).toBe('Open reqs with no sourced add in range1');
  });

  it('leaves the Juicebox sentence out when Juicebox is not connected', () => {
    mockSnapshot = NOT_CONNECTED;
    renderTab();
    expect(screen.getByText('2 applications on a sourcing channel have no sourcer credit')).toBeTruthy();
    expect(screen.queryByText(/Juicebox agents put/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'See the agents\' outreach' })).toBeNull();
  });
});

describe('the open reqs with no sourced add', () => {
  it('names applications that credit no one by the page\'s rule, not "Sourced"', () => {
    // Only uncredited and inbound adds: the req has no sourced add, so it is listed.
    renderTab('', FILTERS, { requisitions: [REQ], candidates: CANDIDATES.filter(c => !c.sourced_by_id) });
    const header = screen.getAllByRole('columnheader').find(h => /Sourcing channel, no credit/.test(h.textContent ?? ''));
    expect(header).toBeTruthy();
    expect(screen.queryByText('Sourced, no credit')).toBeNull();
  });
});
