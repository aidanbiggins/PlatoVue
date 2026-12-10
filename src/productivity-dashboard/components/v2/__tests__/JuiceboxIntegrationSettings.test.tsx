/**
 * Settings → Juicebox: admins connect with Juicebox's own sign-in; members
 * see the status; a connected account shows its last four complete UTC
 * weeks per person from the shared outreach layer, each row opening that
 * person's weekly rows; a lapsed sign-in says the numbers are paused, not
 * zero; every action refreshes the layer so other pages update too.
 */
import React from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { JuiceboxIntegrationSettings } from '../JuiceboxIntegrationSettings';
import { DataMaskingProvider } from '../../../contexts/DataMaskingContext';
import { EvidenceProvider } from '../evidence';
import * as service from '../../../services/juiceboxIntegrationService';
import * as store from '../../../services/outreachStore';
import { utcWeekStart } from '../../../../shared/juiceboxSync';

let mockRole = 'admin';
jest.mock('../../../../contexts/AuthContext', () => ({ useAuth: () => ({ currentOrg: { id: 'org-1' }, userRole: mockRole }) }));
jest.mock('../../../../lib/supabase', () => ({ supabase: {} }));
// Desktop unless a phone test says otherwise.
let mockPhone = false;
jest.mock('../../../hooks/useIsMobile', () => ({ useIsMobile: () => mockPhone }));
jest.mock('../../../hooks/useDashboardContext', () => ({
  // A Recruiters filter set elsewhere must not narrow Settings, which has no filter bar.
  useDashboard: () => ({ state: { filters: { dateRange: { startDate: new Date(0), endDate: new Date() }, recruiterIds: ['someone-else'] } }, rawDataStore: { users: [] } }),
}));
jest.mock('../../../services/juiceboxIntegrationService', () => ({
  ...jest.requireActual('../../../services/juiceboxIntegrationService'),
  getJuiceboxConnection: jest.fn(),
  loadSourcingActivity: jest.fn(),
  loadSourcingWeeks: jest.fn(),
  startJuiceboxConnect: jest.fn(),
  finishJuiceboxConnect: jest.fn(),
  syncJuiceboxNow: jest.fn(),
  disconnectJuicebox: jest.fn(),
}));
jest.mock('../../../services/outreachStore', () => {
  const actual = jest.requireActual('../../../services/outreachStore');
  return { ...actual, refreshOutreach: jest.fn() };
});
const actualRefresh = jest.requireActual('../../../services/outreachStore').refreshOutreach;

const DAY = 86400000;
const weekBefore = (week: string, n: number) => new Date(Date.parse(`${week}T00:00:00Z`) - n * 7 * DAY).toISOString().slice(0, 10);
const thisWeek = utcWeekStart(new Date());
const lastWeek = weekBefore(thisWeek, 1);
const fourWeeks = [4, 3, 2, 1].map(n => weekBefore(thisWeek, n));

const row = (o: Partial<service.SourcingActivityRow>): service.SourcingActivityRow => ({
  week_start: lastWeek, recruiter_key: 'jb-1', recruiter_email: 'juno@example.test', recruiter_name: 'Juno N', enrolled_by: 'recruiter',
  contacted: 0, replied: 0, interested: 0, scheduling: 0, meetings_booked: 0, not_interested: 0, no_reply: 0, still_running: 0, bounced: 0,
  searches: 0, profiles_viewed: 0, exported: 0, synced_at: '2026-09-28T13:00:00Z', ...o,
});
const ledgerOf = (weeks: string[]) => weeks.map(week_start => ({ week_start, synced_at: '2026-09-28T13:00:00Z', truncated: false }));

const mocked = service as jest.Mocked<typeof service>;
const refreshSpy = store.refreshOutreach as jest.MockedFunction<typeof store.refreshOutreach>;
const renderCard = (path = '/settings/integrations/juicebox') => render(
  <MemoryRouter initialEntries={[path]}><DataMaskingProvider><EvidenceProvider><JuiceboxIntegrationSettings /></EvidenceProvider></DataMaskingProvider></MemoryRouter>
);

const CONNECTED: service.JuiceboxConnection = {
  connected: true, status: 'connected', juicebox_email: 'jb-admin@example.test', juicebox_plan: 'enterprise_plan',
  connected_at: '2026-09-28T12:00:00Z', connected_by_email: 'admin@example.test', reauth_due_at: '2099-10-28T12:00:00Z', last_synced_at: '2026-09-28T13:00:00Z',
};

// One test stands in for window.location to catch the redirect; the rest use the real one.
const realLocation = window.location;
afterEach(() => {
  Object.defineProperty(window, 'location', { value: realLocation, writable: true });
  store.resetOutreach();
});

beforeEach(() => {
  mockRole = 'admin';
  localStorage.setItem('dataMaskingEnabled', 'false');
  refreshSpy.mockImplementation(actualRefresh);
  mocked.loadSourcingActivity.mockResolvedValue([]);
  mocked.loadSourcingWeeks.mockResolvedValue(ledgerOf(fourWeeks));
});

it('offers an admin Connect Juicebox, and says what PlatoVue reads and does not', async () => {
  mocked.getJuiceboxConnection.mockResolvedValue({ connected: false });
  mocked.startJuiceboxConnect.mockResolvedValue('https://mcp.juicebox.ai/api/oauth/authorize?x=1');
  renderCard();
  const button = await screen.findByRole('button', { name: 'Connect Juicebox' });
  expect(document.body.textContent).toContain('never sees candidate names or profiles');
  const assign = jest.fn();
  Object.defineProperty(window, 'location', { value: { ...window.location, assign, origin: 'https://www.platovue.com' }, writable: true });
  fireEvent.click(button);
  await waitFor(() => expect(assign).toHaveBeenCalledWith('https://mcp.juicebox.ai/api/oauth/authorize?x=1'));
  expect(mocked.startJuiceboxConnect).toHaveBeenCalledWith('org-1');
});

it('tells a member that an admin connects it, with no button', async () => {
  mockRole = 'member';
  mocked.getJuiceboxConnection.mockResolvedValue({ connected: false });
  renderCard();
  expect(await screen.findByText('An organization admin can connect Juicebox.')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Connect Juicebox' })).toBeNull();
});

it('shows the last four complete UTC weeks per person, totals as before, this week and older weeks left out', async () => {
  mocked.getJuiceboxConnection.mockResolvedValue(CONNECTED);
  mocked.loadSourcingActivity.mockResolvedValue([
    row({ enrolled_by: 'agent_auto', contacted: 100, replied: 10, interested: 4 }),
    row({ enrolled_by: 'recruiter', contacted: 20, replied: 5, interested: 1 }),
    row({ enrolled_by: 'n/a', searches: 7, profiles_viewed: 30, exported: 12 }),
    row({ week_start: thisWeek, enrolled_by: 'recruiter', contacted: 999 }),
    row({ week_start: weekBefore(thisWeek, 5), enrolled_by: 'recruiter', contacted: 555 }),
  ]);
  mocked.loadSourcingWeeks.mockResolvedValue(ledgerOf([weekBefore(thisWeek, 5), ...fourWeeks, thisWeek]));
  renderCard();
  const table = await screen.findByRole('table', { name: /Juicebox outreach per recruiter/ });
  const cells = within(within(table).getAllByRole('row')[1]).getAllByRole('cell').map(c => c.textContent);
  expect(cells).toEqual(['Juno N', '120', '15 , reply rate 13%', '5', '0', '100', '7', '30', '12']);
  expect(within(table).getByRole('columnheader', { name: /By agents, no one approving/ })).toBeTruthy();
  expect(document.body.textContent).toContain('jb-admin@example.test');
  expect(document.body.textContent).toContain('120 put into outreach, 15 replied so far (13%)');
  expect(document.body.textContent).toContain('100 were put into outreach by agents with no one approving');
  expect(screen.getByRole('button', { name: 'Sync now' })).toBeTruthy();
});

it('reads the four weeks by UTC Mondays even where the local week has not turned', async () => {
  // Sunday 23:30 in UTC-7 is already Monday in UTC: the week that just ended counts.
  // Jest 27 (CRA) ignores the object form of useFakeTimers; pin the clock the way it supports.
  jest.useFakeTimers('modern');
  jest.setSystemTime(new Date('2026-09-28T06:30:00Z'));
  try {
    mocked.getJuiceboxConnection.mockResolvedValue(CONNECTED);
    mocked.loadSourcingActivity.mockResolvedValue([
      row({ week_start: '2026-09-21', contacted: 40 }),
      row({ week_start: '2026-09-28', contacted: 999 }),
      row({ week_start: '2026-08-24', contacted: 555 }),
    ]);
    mocked.loadSourcingWeeks.mockResolvedValue(ledgerOf(['2026-08-24', '2026-08-31', '2026-09-07', '2026-09-14', '2026-09-21', '2026-09-28']));
    renderCard();
    expect(await screen.findByText(/weeks of Aug 31 – Sep 21 \(UTC\)/)).toBeTruthy();
    expect(document.body.textContent).toContain('40 put into outreach');
  } finally {
    jest.useRealTimers();
  }
});

it('opens a person\'s weekly rows from their row, adding up to their total', async () => {
  mocked.getJuiceboxConnection.mockResolvedValue(CONNECTED);
  mocked.loadSourcingActivity.mockResolvedValue([
    row({ enrolled_by: 'agent_auto', contacted: 100 }),
    row({ week_start: weekBefore(thisWeek, 2), enrolled_by: 'recruiter', contacted: 20 }),
    row({ recruiter_key: 'jb-2', recruiter_email: 'silas@example.test', recruiter_name: 'Silas', contacted: 7 }),
  ]);
  renderCard();
  const table = await screen.findByRole('table', { name: /Juicebox outreach per recruiter/ });
  fireEvent.click(within(table).getByText('Juno N'));
  const drawer = await screen.findByRole('dialog');
  expect(within(drawer).getByText('Put into outreach (120)')).toBeTruthy();
  expect(drawer.textContent).toContain('Juicebox weekly rows that add up to 120 put into outreach');
  expect(drawer.textContent).not.toContain('Silas');
  expect(drawer.textContent).not.toContain('juno@example.test');
});

describe('the totals sentence', () => {
  // Two people over two weeks, one row an agent enrolled with no one approving.
  const rows = () => [
    row({ enrolled_by: 'agent_auto', contacted: 100, replied: 10, interested: 4, scheduling: 2 }),
    row({ week_start: weekBefore(thisWeek, 2), enrolled_by: 'recruiter', contacted: 20, replied: 5, interested: 1, scheduling: 1 }),
    row({ recruiter_key: 'jb-2', recruiter_email: 'silas@example.test', recruiter_name: 'Silas', enrolled_by: 'recruiter', contacted: 7, replied: 3 }),
    // Outside the four weeks: in neither the sentence nor its rows.
    row({ week_start: thisWeek, enrolled_by: 'recruiter', contacted: 999, replied: 99, interested: 9, scheduling: 9 }),
  ];

  it.each([
    [/^127 put into outreach$/, 'Put into outreach (127)', '127 put into outreach'],
    [/^18 replied so far \(14%\)$/, 'Replied (18)', '18 replied so far'],
    [/^5 positive$/, 'Positive replies (5)', '5 positive replies so far'],
    [/^3 scheduling$/, 'Scheduling (3)', '3 scheduling so far'],
    [/^100 were put into outreach by agents with no one approving$/, 'By agents, no one approving (100)', '100 put into outreach by agents with no one approving'],
  ])('%s opens the weekly rows that add up to it', async (name, heading, adds) => {
    mocked.getJuiceboxConnection.mockResolvedValue(CONNECTED);
    mocked.loadSourcingActivity.mockResolvedValue(rows());
    renderCard();
    const weeks = (await screen.findByRole('heading', { name: 'Last 4 weeks' })).closest('section') as HTMLElement;
    fireEvent.click(await within(weeks).findByRole('button', { name }));
    const drawer = await screen.findByRole('dialog');
    // The drawer's total is the number on the screen.
    expect(within(drawer).getByRole('heading', { name: heading })).toBeTruthy();
    expect(drawer.textContent).toContain(`Juicebox weekly rows that add up to ${adds}`);
    expect(drawer.textContent).not.toContain('@example.test');
  });

  it('still reads as one sentence', async () => {
    mocked.getJuiceboxConnection.mockResolvedValue(CONNECTED);
    mocked.loadSourcingActivity.mockResolvedValue(rows());
    renderCard();
    const total = await screen.findByRole('button', { name: /^127 put into outreach$/ });
    expect(total.parentElement?.textContent).toMatch(/: 127 put into outreach, 18 replied so far \(14%\), 5 positive, 3 scheduling\. 100 were put into outreach by agents with no one approving\.$/);
    // A desktop line keeps its height: no 44px boxes inside the sentence.
    expect(total.className).not.toContain('min-h-[44px]');
  });

  it('has nothing to open when none of the weeks is synced: the counts are unknown, not zero', async () => {
    mocked.getJuiceboxConnection.mockResolvedValue(CONNECTED);
    mocked.loadSourcingWeeks.mockResolvedValue(ledgerOf([]));
    renderCard();
    expect(await screen.findByText(/none of these weeks is synced from Juicebox, so their counts are unknown\./)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /put into outreach/ })).toBeNull();
  });
});

it('says a lapsed sign-in pauses the numbers and offers to sign in again', async () => {
  mocked.getJuiceboxConnection.mockResolvedValue({ connected: true, status: 'reauth_required', last_synced_at: '2026-09-20T13:00:00Z' });
  mocked.loadSourcingWeeks.mockResolvedValue(null);
  renderCard();
  expect(await screen.findByText('Juicebox needs a fresh sign-in. Outreach stops at the week of Sep 14.')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Sign in again' })).toBeTruthy();
});

it('reports how the sign-in went when Juicebox sends the browser back', async () => {
  mocked.getJuiceboxConnection.mockResolvedValue({ connected: false });
  renderCard('/settings/integrations/juicebox?juicebox=denied');
  expect(await screen.findByText('Juicebox sign-in was cancelled. Nothing was connected.')).toBeTruthy();
});

it('finishes the sign-in with the secret from the fragment and this admin\'s session, then says how it went', async () => {
  mocked.getJuiceboxConnection.mockResolvedValue({ connected: false });
  mocked.finishJuiceboxConnect.mockResolvedValue('wrong_user');
  window.history.replaceState(null, '', '/settings/integrations/juicebox?juicebox=finish#jbf=secret-123');
  renderCard('/settings/integrations/juicebox?juicebox=finish');
  expect(await screen.findByText(/started by someone else in PlatoVue, so nothing was connected/)).toBeTruthy();
  expect(mocked.finishJuiceboxConnect).toHaveBeenCalledTimes(1);
  expect(mocked.finishJuiceboxConnect).toHaveBeenCalledWith('org-1', 'secret-123');
  expect(window.location.hash).toBe('');
  await waitFor(() => expect(refreshSpy).toHaveBeenCalledWith('org-1', { force: true }));
});

it('says a first sync that stopped did not finish, instead of running forever', async () => {
  mocked.getJuiceboxConnection.mockResolvedValue({
    connected: true, status: 'connected', last_synced_at: null, last_sync_started_at: null, last_sync_error: 'juicebox query failed: bad field',
  });
  renderCard();
  expect(await screen.findByText('The first sync did not finish: juicebox query failed: bad field')).toBeTruthy();
  expect(screen.queryByText('First sync running…')).toBeNull();
});

it('does not show zeros when the weekly numbers cannot be read', async () => {
  mocked.getJuiceboxConnection.mockResolvedValue({ connected: true, status: 'connected', last_synced_at: '2026-09-28T13:00:00Z' });
  mocked.loadSourcingActivity.mockRejectedValue(new Error('permission denied'));
  renderCard();
  expect(await screen.findByText('Could not read the weekly numbers: permission denied')).toBeTruthy();
  expect(screen.queryByRole('table')).toBeNull();
  expect(document.body.textContent).not.toContain('Could not read the Juicebox connection');
});

it('refreshes the shared layer after Sync now, so every page picks up the new weeks', async () => {
  mocked.getJuiceboxConnection.mockResolvedValue(CONNECTED);
  mocked.syncJuiceboxNow.mockResolvedValue({ ok: true });
  renderCard();
  const button = await screen.findByRole('button', { name: 'Sync now' });
  await waitFor(() => expect(mocked.loadSourcingActivity).toHaveBeenCalledTimes(1));
  mocked.getJuiceboxConnection.mockResolvedValue({ ...CONNECTED, last_synced_at: '2026-09-28T19:00:00Z' });
  await act(async () => { fireEvent.click(button); });
  expect(await screen.findByText('Synced.')).toBeTruthy();
  expect(refreshSpy).toHaveBeenCalledWith('org-1');
  // The sync moved last_synced_at, so the rows were read again.
  await waitFor(() => expect(mocked.loadSourcingActivity).toHaveBeenCalledTimes(2));
});

it('says weeks may be incomplete only when a week was capped; a capped team list only costs names', async () => {
  mocked.getJuiceboxConnection.mockResolvedValue(CONNECTED);
  mocked.syncJuiceboxNow.mockResolvedValue({ ok: true, partial: true, truncated_weeks: 0 });
  renderCard();
  const button = await screen.findByRole('button', { name: 'Sync now' });
  await act(async () => { fireEvent.click(button); });
  expect(await screen.findByText('Synced. Juicebox\'s team list passed its 100-row limit, so some names may be missing.')).toBeTruthy();
  mocked.syncJuiceboxNow.mockResolvedValue({ ok: true, partial: true, truncated_weeks: 2 });
  await act(async () => { fireEvent.click(await screen.findByRole('button', { name: 'Sync now' })); });
  expect(await screen.findByText('Synced. Some weeks passed Juicebox\'s 100-row limit and may be incomplete.')).toBeTruthy();
});

it('is a Connection section of labelled rows with the actions and a status badge, then a Last 4 weeks section linking to Sourcers', async () => {
  mocked.getJuiceboxConnection.mockResolvedValue(CONNECTED);
  mocked.loadSourcingActivity.mockResolvedValue([row({ enrolled_by: 'recruiter', contacted: 20, replied: 5, interested: 1 })]);
  renderCard();
  const connection = (await screen.findByRole('heading', { name: 'Connection' })).closest('section') as HTMLElement;
  expect(within(connection).getByText('Connected', { selector: 'span' })).toBeTruthy();
  for (const label of ['Account', 'Connected', 'Next sign-in due', 'Last synced']) {
    expect(within(connection).getAllByText(label).length).toBeGreaterThan(0);
  }
  for (const name of ['Sync now', 'Reconnect', 'Disconnect']) {
    expect(within(connection).getByRole('button', { name })).toBeTruthy();
  }
  const weeks = (await screen.findByRole('heading', { name: 'Last 4 weeks' })).closest('section') as HTMLElement;
  expect(within(weeks).getByText('Sourcers › Outreach')).toBeTruthy();
});

it('names the session-expired button for what it does', async () => {
  mocked.getJuiceboxConnection.mockRejectedValue(new Error('Your session expired. Sign in again.'));
  renderCard();
  expect(await screen.findByRole('button', { name: 'Sign out and sign in again' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Sign in to PlatoVue' })).toBeNull();
});

describe('on a phone', () => {
  beforeEach(() => { mockPhone = true; });
  afterEach(() => { mockPhone = false; });

  it('keeps the status and Sync now in the Connection card; Reconnect and Disconnect wait in its ⋯, and Disconnect still asks', async () => {
    mocked.getJuiceboxConnection.mockResolvedValue(CONNECTED);
    renderCard();
    // The card's ⋯ arrives with the connection.
    await screen.findByRole('button', { name: 'More for Connection' });
    const connection = screen.getByRole('heading', { name: 'Connection' }).closest('section') as HTMLElement;
    expect(within(connection).getByText('Connected', { selector: 'span' })).toBeTruthy();
    expect(within(connection).getByRole('button', { name: 'Sync now' })).toBeTruthy();
    expect(within(connection).queryByRole('button', { name: 'Reconnect' })).toBeNull();
    expect(within(connection).queryByRole('button', { name: 'Disconnect' })).toBeNull();
    fireEvent.keyDown(within(connection).getByRole('button', { name: 'More for Connection' }), { key: 'ArrowDown' });
    const menu = screen.getByRole('menu');
    expect(within(menu).getAllByRole('menuitem').map(item => item.textContent)).toEqual(['Reconnect…', 'Disconnect…']);
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Disconnect…' }));
    expect(await screen.findByRole('dialog', { name: 'Disconnect Juicebox?' })).toBeTruthy();
    expect(mocked.disconnectJuicebox).not.toHaveBeenCalled();
  });

  it('shows the four weeks as one card per person, each still opening that person\'s rows', async () => {
    mocked.getJuiceboxConnection.mockResolvedValue(CONNECTED);
    mocked.loadSourcingActivity.mockResolvedValue([
      row({ enrolled_by: 'recruiter', contacted: 20, replied: 5, interested: 1 }),
      row({ recruiter_key: 'jb-2', recruiter_email: 'silas@example.test', recruiter_name: 'Silas', contacted: 7 }),
    ]);
    renderCard();
    const weeks = (await screen.findByRole('heading', { name: 'Last 4 weeks' })).closest('section') as HTMLElement;
    await waitFor(() => expect(within(weeks).getByText('Juno N')).toBeTruthy());
    expect(within(weeks).queryByRole('table')).toBeNull();
    // The link to the full views ends its sentence on a line of its own.
    expect(within(weeks).getByRole('button', { name: 'Sourcers › Outreach' }).parentElement?.className).toContain('block');
    fireEvent.click(within(weeks).getByRole('button', { name: /^Juno N/ }));
    const drawer = await screen.findByRole('dialog');
    expect(within(drawer).getByText('Put into outreach (20)')).toBeTruthy();
  });

  it('gives each total in the sentence a 44px line box, and each still opens its weekly rows', async () => {
    mocked.getJuiceboxConnection.mockResolvedValue(CONNECTED);
    mocked.loadSourcingActivity.mockResolvedValue([row({ enrolled_by: 'recruiter', contacted: 20, replied: 5, interested: 1 })]);
    renderCard();
    const weeks = (await screen.findByRole('heading', { name: 'Last 4 weeks' })).closest('section') as HTMLElement;
    const totals = ['20 put into outreach', /^5 replied so far/, '1 positive', '0 scheduling', '0 were put into outreach by agents with no one approving']
      .map(name => within(weeks).getByRole('button', { name }));
    totals.forEach(button => expect(button.className).toContain('inline-flex min-h-[44px] items-center'));
    fireEvent.click(totals[1]);
    const drawer = await screen.findByRole('dialog');
    // A phone puts a lone section's count in the drawer's title: the number on the screen.
    expect(within(drawer).getByRole('heading', { name: 'Replied · 5' })).toBeTruthy();
  });

  it('says a plain Synced. in a flash; a sync with a caveat keeps its note on the page', async () => {
    mocked.getJuiceboxConnection.mockResolvedValue(CONNECTED);
    mocked.syncJuiceboxNow.mockResolvedValueOnce({ ok: true }).mockResolvedValueOnce({ ok: true, truncated_weeks: 1 });
    renderCard();
    const button = await screen.findByRole('button', { name: 'Sync now' });
    await act(async () => { fireEvent.click(button); });
    await waitFor(() => expect(screen.getByTestId('flash-status').textContent).toBe('Synced.'));
    expect(screen.getAllByText('Synced.')).toHaveLength(1);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Sync now' })); });
    expect(await screen.findByText(/Some weeks passed Juicebox's 100-row limit/)).toBeTruthy();
  });

  it('gives a member no ⋯: there is nothing for them to change', async () => {
    mockRole = 'member';
    mocked.getJuiceboxConnection.mockResolvedValue(CONNECTED);
    renderCard();
    await screen.findByRole('heading', { name: 'Connection' });
    expect(screen.queryByRole('button', { name: /^More for/ })).toBeNull();
  });
});
