/**
 * Recruiter Detail's outreach section: nothing on the All-recruiters board or
 * when Juicebox is not connected; one recruiter's own outreach, matched by
 * email with every PlatoVue record of that person together (a hiring-manager
 * record of the same person matches too); tiles that open only that person's
 * rows; a person no Juicebox user matches read as such, never as 0; and
 * the numbers kept, under the warning, when a check or refresh fails with
 * rows already read.
 */
import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { RecruiterOutreachSection, recruiterOutreachPack, useRecruiterOutreach } from '../RecruiterOutreachSection';
import { EvidenceProvider } from '../../evidence';
import { DataMaskingProvider } from '../../../../contexts/DataMaskingContext';
import { utcWeekStart } from '../../../../../shared/juiceboxSync';
import { UserRole, type User } from '../../../../types/entities';
import type { MetricFilters } from '../../../../types/metrics';
import type { OutreachSnapshot } from '../../../../types/outreach';
import type { JuiceboxConnection, SourcingActivityRow } from '../../../../services/juiceboxIntegrationService';

const mockSnapshot = jest.fn();
const mockDashboard = jest.fn();
jest.mock('../../../../hooks/useIsMobile', () => ({ useIsMobile: () => false }));
jest.mock('../../../../hooks/useOutreach', () => ({ useOutreachSource: () => mockSnapshot() }));
jest.mock('../../../../hooks/useDashboardContext', () => ({ useDashboard: () => mockDashboard() }));
jest.mock('../../../../../contexts/AuthContext', () => ({ useAuth: () => ({ currentOrg: { id: 'org-1' }, userRole: 'member', canViewCandidateNames: false }) }));

// Weeks relative to the real clock: the hook reads it, as the screen does.
const DAY = 86400000;
const THIS_WEEK = Date.parse(`${utcWeekStart(new Date())}T00:00:00Z`);
const weekAgo = (n: number) => new Date(THIS_WEEK - n * 7 * DAY).toISOString().slice(0, 10);
const [W4, W3, W2, W1] = [weekAgo(4), weekAgo(3), weekAgo(2), weekAgo(1)];
const SYNCED_AT = new Date(THIS_WEEK + DAY).toISOString();

const conn = (o: Partial<JuiceboxConnection> = {}): JuiceboxConnection => ({ connected: true, status: 'connected', last_synced_at: SYNCED_AT, last_sync_started_at: null, ...o });
const row = (o: Partial<SourcingActivityRow>): SourcingActivityRow => ({
  week_start: W1, recruiter_key: 'jb-juno', recruiter_email: 'Juno@Example.test', recruiter_name: 'Juno N', enrolled_by: 'recruiter',
  contacted: 0, replied: 0, interested: 0, scheduling: 0, meetings_booked: 0, not_interested: 0, no_reply: 0, still_running: 0, bounced: 0,
  searches: 0, profiles_viewed: 0, exported: 0, synced_at: SYNCED_AT, ...o,
});
// Juno: 150 by her, 200 by agents with no one approving (350), 40 replied, 12 positive. Silas: 70.
const ROWS = [
  row({ week_start: W2, contacted: 100, replied: 20, interested: 6 }),
  row({ contacted: 50, replied: 10, interested: 3 }),
  row({ enrolled_by: 'agent_auto', contacted: 200, replied: 10, interested: 3, still_running: 150 }),
  row({ recruiter_key: 'jb-silas', recruiter_email: 'silas@example.test', recruiter_name: 'Silas F', contacted: 70, replied: 7 }),
];
const snap = (o: Partial<OutreachSnapshot> = {}): OutreachSnapshot => ({
  orgId: 'org-1', available: true, connection: conn(), connectionError: null, rows: ROWS,
  weeks: [W4, W3, W2, W1].map(week_start => ({ week_start, synced_at: SYNCED_AT, truncated: false })),
  rowsError: null, checkedAt: 0, loadedAt: 0, rowsSyncedAt: SYNCED_AT, ...o,
});
const user = (o: Partial<User>): User => ({ user_id: 'u', name: 'Someone', role: UserRole.Recruiter, team: null, manager_user_id: null, email: null, ...o } as User);
const USERS = [
  user({ user_id: 'gh-recruiter-7', name: 'Juno Noreno', email: 'juno@example.test' }),
  user({ user_id: 'gh-hm-7', name: 'Juno Noreno', role: UserRole.HiringManager, email: 'juno@example.test ' }),
  user({ user_id: 'gh-recruiter-9', name: 'Silas Ford', email: 'silas@example.test' }),
  user({ user_id: 'gh-recruiter-5', name: 'Pat Quinn', email: 'pat@example.test' }),
];
// The master range: the four complete weeks, as local calendar days.
const RANGE = { startDate: new Date(`${W4}T12:00:00Z`), endDate: new Date(`${W1}T12:00:00Z`) };
RANGE.startDate = new Date(RANGE.startDate.getFullYear(), RANGE.startDate.getMonth(), RANGE.startDate.getDate());
RANGE.endDate = new Date(new Date(RANGE.endDate.getTime() + 6 * DAY).setHours(23, 59, 59, 999));
const filters = (o: Partial<MetricFilters> = {}): MetricFilters => ({ dateRange: RANGE, useWeighted: false, normalizeByLoad: false, ...o });

function Harness({ recruiterId, name = 'Juno Noreno' }: { recruiterId: string | null; name?: string }) {
  const outreach = useRecruiterOutreach(recruiterId);
  return outreach ? <RecruiterOutreachSection outreach={outreach} recruiterName={name} /> : <p data-testid="nothing" />;
}

const wrap = (node: React.ReactNode) => render(
  <MemoryRouter><DataMaskingProvider><EvidenceProvider>{node}</EvidenceProvider></DataMaskingProvider></MemoryRouter>,
);

beforeEach(() => {
  localStorage.setItem('dataMaskingEnabled', 'false');
  mockSnapshot.mockReturnValue(snap());
  mockDashboard.mockReturnValue({ state: { filters: filters(), dataStore: { importSource: 'csv' } }, rawDataStore: { users: USERS } });
});

describe('RecruiterOutreachSection', () => {
  it('shows nothing on the All-recruiters board', () => {
    wrap(<Harness recruiterId={null} />);
    expect(screen.getByTestId('nothing')).toBeTruthy();
    expect(screen.queryByTestId('recruiter-outreach')).toBeNull();
  });

  it('shows nothing when Juicebox is not connected, cannot be read here, or the data is a demo', () => {
    for (const setup of [
      () => mockSnapshot.mockReturnValue(snap({ connection: { connected: false }, rows: [], weeks: [] })),
      () => mockSnapshot.mockReturnValue(snap({ available: false })),
      () => mockDashboard.mockReturnValue({ state: { filters: filters(), dataStore: { importSource: 'demo' } }, rawDataStore: { users: USERS } }),
    ]) {
      setup();
      const { unmount } = wrap(<Harness recruiterId="gh-recruiter-7" />);
      expect(screen.queryByTestId('recruiter-outreach')).toBeNull();
      unmount();
      mockSnapshot.mockReturnValue(snap());
      mockDashboard.mockReturnValue({ state: { filters: filters(), dataStore: { importSource: 'csv' } }, rawDataStore: { users: USERS } });
    }
  });

  it('shows one recruiter\'s own outreach in one sentence and four tiles', () => {
    wrap(<Harness recruiterId="gh-recruiter-7" />);
    const section = screen.getByTestId('recruiter-outreach');
    expect(within(section).getByRole('button', { name: /^350 put into outreach in the weeks of .* \(UTC\); 40 replied so far \(11%\), 12 positive\. 200 were put in by agents with no one approving\.$/ })).toBeTruthy();
    expect(within(section).getByRole('button', { name: 'Put into outreach: 350' })).toBeTruthy();
    expect(within(section).getByRole('button', { name: 'By agents, no one approving: 200' })).toBeTruthy();
    expect(within(section).getByRole('button', { name: /Outreach by week on Sourcers/ })).toBeTruthy();
  });

  it('matches the same person\'s hiring-manager record too', () => {
    wrap(<Harness recruiterId="gh-hm-7" />);
    expect(screen.getByRole('button', { name: 'Put into outreach: 350' })).toBeTruthy();
  });

  it('opens only that person\'s rows from the tiles and the sentence', () => {
    wrap(<Harness recruiterId="gh-recruiter-7" />);
    fireEvent.click(screen.getByRole('button', { name: 'Put into outreach: 350' }));
    let drawer = screen.getByRole('dialog');
    expect(within(drawer).getByRole('heading', { name: 'Put into outreach (350)' })).toBeTruthy();
    expect(drawer.textContent).not.toContain('Silas');
    fireEvent.click(within(drawer).getByRole('button', { name: /close/i }));
    fireEvent.click(screen.getByRole('button', { name: /^350 put into outreach in the weeks of/ }));
    drawer = screen.getByRole('dialog');
    expect(within(drawer).getByRole('heading', { name: 'Put into outreach (350)' })).toBeTruthy();
  });

  it('says a person no Juicebox user matches has none recorded under their email, never 0', () => {
    wrap(<Harness recruiterId="gh-recruiter-5" name="Pat Quinn" />);
    const section = screen.getByTestId('recruiter-outreach');
    expect(section.textContent).toContain(`No Juicebox outreach recorded under Pat Quinn's email since the week of`);
    expect(within(section).queryByText('0')).toBeNull();
    expect(within(section).queryByRole('button', { name: /put into outreach/i })).toBeNull();
  });

  it('shows the connection\'s sentence in any other state', () => {
    mockSnapshot.mockReturnValue(snap({ connection: conn({ status: 'reauth_required' }) }));
    wrap(<Harness recruiterId="gh-recruiter-7" />);
    expect(screen.getByText(/^Juicebox needs a fresh sign-in\. Outreach stops at the week of .*\. An organization admin can sign in again\.$/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Put into outreach:/ })).toBeNull();
  });

  it('keeps the sentence and tiles from the rows already read, under the warning, when the status check fails', () => {
    mockSnapshot.mockReturnValue(snap({ connectionError: 'Failed to fetch' }));
    wrap(<Harness recruiterId="gh-recruiter-7" />);
    const section = screen.getByTestId('recruiter-outreach');
    expect(within(section).getByText(/^Could not check the Juicebox connection\. Outreach here is as of .+\.$/)).toBeTruthy();
    expect(within(section).getByRole('button', { name: /^350 put into outreach in the weeks of/ })).toBeTruthy();
    expect(within(section).getByRole('button', { name: 'Put into outreach: 350' })).toBeTruthy();
    expect(within(section).getByRole('button', { name: 'By agents, no one approving: 200' })).toBeTruthy();
  });

  it('keeps them when the row refresh fails with rows already read, and shows none when nothing was ever read', () => {
    mockSnapshot.mockReturnValue(snap({ rowsError: 'statement timeout' }));
    const { unmount } = wrap(<Harness recruiterId="gh-recruiter-7" />);
    expect(screen.getByText(/^Could not refresh the Juicebox weekly numbers\. These are as of .+\.$/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Put into outreach: 350' })).toBeTruthy();
    unmount();

    mockSnapshot.mockReturnValue(snap({ rowsError: 'statement timeout', rows: null, weeks: null }));
    wrap(<Harness recruiterId="gh-recruiter-7" />);
    expect(screen.getByText('Could not read the Juicebox weekly numbers.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Put into outreach/ })).toBeNull();
  });

  it('names the role filters outreach cannot follow, and not the unmatched outreach a single person does not own', () => {
    mockDashboard.mockReturnValue({ state: { filters: filters({ functions: ['Engineering'] }), dataStore: { importSource: 'csv' } }, rawDataStore: { users: USERS } });
    wrap(<Harness recruiterId="gh-recruiter-7" />);
    const section = screen.getByTestId('recruiter-outreach');
    expect(section.textContent).toContain('Juicebox outreach has no role, so Function does not narrow it.');
    expect(section.textContent).not.toContain('left out by the Recruiters filter');
  });
});

describe('recruiterOutreachPack', () => {
  const Probe = ({ recruiterId, onPack }: { recruiterId: string; onPack: (pack: unknown) => void }) => {
    onPack(recruiterOutreachPack(useRecruiterOutreach(recruiterId)));
    return null;
  };

  it('carries that person\'s numbers and nothing that names them', () => {
    let pack: Record<string, unknown> | null = null;
    render(<Probe recruiterId="gh-recruiter-7" onPack={p => { pack = p as Record<string, unknown>; }} />);
    expect(pack).toMatchObject({ put_into_outreach: 350, replied_so_far: 40, positive_so_far: 12, by_agents_no_one_approving: 200 });
    const text = JSON.stringify(pack);
    for (const secret of ['@', 'Juno', 'jb-']) expect(text).not.toContain(secret);
  });

  it('carries the numbers already read when a status check fails, saying so, as the section shows them', () => {
    let pack: Record<string, unknown> | null = null;
    mockSnapshot.mockReturnValue(snap({ connectionError: 'Failed to fetch' }));
    render(<Probe recruiterId="gh-recruiter-7" onPack={p => { pack = p as Record<string, unknown>; }} />);
    expect(pack).toMatchObject({ put_into_outreach: 350 });
    expect(pack!.stale_note).toMatch(/could not be checked or refreshed/);
  });

  it('names the active filters outreach ignores, and only those', () => {
    let pack: Record<string, unknown> | null = null;
    const { unmount } = render(<Probe recruiterId="gh-recruiter-7" onPack={p => { pack = p as Record<string, unknown>; }} />);
    expect(pack).toMatchObject({ filters_not_applied: [] });
    expect(pack!.note).toMatch(/Not linked to their Greenhouse candidates\.$/);
    unmount();

    mockDashboard.mockReturnValue({ state: { filters: filters({ functions: ['Engineering'], regions: ['AMER'] }), dataStore: { importSource: 'csv' } }, rawDataStore: { users: USERS } });
    render(<Probe recruiterId="gh-recruiter-7" onPack={p => { pack = p as Record<string, unknown>; }} />);
    expect(pack).toMatchObject({ put_into_outreach: 350, filters_not_applied: ['Function', 'Region'] });
    expect(pack!.note).toMatch(/Not linked to their Greenhouse candidates\. Function and Region filters do not narrow these counts\.$/);
  });

  it('is null for a person no Juicebox user matches', () => {
    let pack: unknown = 'unset';
    render(<Probe recruiterId="gh-recruiter-5" onPack={p => { pack = p; }} />);
    expect(pack).toBeNull();
  });
});
