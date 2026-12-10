/**
 * Data Health's Juicebox panel: each state says what the copy table says,
 * per audience; the weeks held count what was read and what never was; the
 * users no one matches add up to the summary's residual rows and open them;
 * the email the match failed on is shown to admins only.
 */
import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { JuiceboxDataHealthPanel } from '../JuiceboxDataHealthPanel';
import { EvidenceProvider } from '../../evidence';
import { DataMaskingProvider } from '../../../../contexts/DataMaskingContext';
import { buildOutreachSummary, outreachCopy } from '../../../../services/outreachService';
import { juiceboxHealthFacts, juiceboxHealthPack, juiceboxHeldWindow } from '../../../../services/juiceboxDataHealth';
import { UserRole, type User } from '../../../../types/entities';
import type { MetricFilters } from '../../../../types/metrics';
import type { OutreachSnapshot, OutreachStatusKind } from '../../../../types/outreach';
import type { JuiceboxConnection, SourcingActivityRow } from '../../../../services/juiceboxIntegrationService';

jest.mock('../../../../hooks/useIsMobile', () => ({ useIsMobile: () => false }));
jest.mock('../../../../../contexts/AuthContext', () => ({ useAuth: () => ({ currentOrg: { id: 'org-1' }, canViewCandidateNames: false }) }));

const NOW = new Date('2026-09-30T15:00:00Z');
const SYNCED_AT = '2026-09-30T13:00:00Z';
const conn = (o: Partial<JuiceboxConnection> = {}): JuiceboxConnection => ({
  connected: true, status: 'connected', last_synced_at: SYNCED_AT, last_sync_started_at: null, reauth_due_at: '2026-10-20T12:00:00Z', ...o,
});
const row = (o: Partial<SourcingActivityRow>): SourcingActivityRow => ({
  week_start: '2026-09-21', recruiter_key: 'jb-juno', recruiter_email: 'juno@example.test', recruiter_name: 'Juno N', enrolled_by: 'recruiter',
  contacted: 0, replied: 0, interested: 0, scheduling: 0, meetings_booked: 0, not_interested: 0, no_reply: 0, still_running: 0, bounced: 0,
  searches: 0, profiles_viewed: 0, exported: 0, synced_at: SYNCED_AT, ...o,
});
const ledger = (...weeks: string[]) => weeks.map(week_start => ({ week_start, synced_at: SYNCED_AT, truncated: false }));
const snap = (o: Partial<OutreachSnapshot> = {}): OutreachSnapshot => ({
  orgId: 'org-1', available: true, connection: conn(), connectionError: null, rows: [], weeks: [],
  rowsError: null, checkedAt: 0, loadedAt: 0, rowsSyncedAt: SYNCED_AT, ...o,
});
const FILTERS: MetricFilters = {
  dateRange: { startDate: new Date('2026-09-01T00:00:00Z'), endDate: new Date('2026-09-30T23:59:59Z') },
  useWeighted: false,
  normalizeByLoad: false,
};
const USERS: User[] = [
  { user_id: 'u-juno', name: 'Juno Nathers', role: UserRole.Recruiter, team: null, manager_user_id: null, email: 'juno@example.test' },
];

// Sep 7 is the first week read; Sep 14 never was; Sep 21 and this week were.
const ROWS = [
  row({ week_start: '2026-09-07', contacted: 20 }),
  row({ contacted: 120, replied: 14 }),
  row({ recruiter_key: 'jb-outside', recruiter_email: 'someone@agency.test', recruiter_name: 'Casey Outside', contacted: 40 }),
  row({ week_start: '2026-09-07', recruiter_key: 'jb-outside', recruiter_email: 'someone@agency.test', recruiter_name: 'Casey Outside', enrolled_by: 'agent_auto', contacted: 15 }),
  row({ recruiter_key: 'jb-nomail0042', recruiter_email: null, recruiter_name: null, enrolled_by: 'agent_auto', contacted: 9 }),
  row({ recruiter_key: '', recruiter_email: null, recruiter_name: null, enrolled_by: 'agent_auto', contacted: 6 }),
  // Searches only: not outreach, so not listed.
  row({ recruiter_key: 'jb-searcher', recruiter_email: 'searcher@agency.test', recruiter_name: 'Sam Search', enrolled_by: 'n/a', searches: 12 }),
  row({ week_start: '2026-09-28', contacted: 30, still_running: 30 }),
];
const READY = snap({ rows: ROWS, weeks: ledger('2026-09-07', '2026-09-21', '2026-09-28') });

function health(snapshot: OutreachSnapshot) {
  const summary = buildOutreachSummary({ snapshot, window: juiceboxHeldWindow(snapshot, NOW), filters: null, users: USERS, now: NOW });
  return { summary, facts: juiceboxHealthFacts(summary) };
}

const wrap = (snapshot: OutreachSnapshot, isAdmin: boolean) => {
  const { summary, facts } = health(snapshot);
  return render(
    <MemoryRouter><DataMaskingProvider><EvidenceProvider>
      <JuiceboxDataHealthPanel summary={summary} facts={facts} isAdmin={isAdmin} />
    </EvidenceProvider></DataMaskingProvider></MemoryRouter>,
  );
};

beforeEach(() => localStorage.setItem('dataMaskingEnabled', 'false'));

describe('juiceboxHeldWindow / juiceboxHealthFacts', () => {
  it('covers every week from the first one read through this week', () => {
    expect(juiceboxHeldWindow(READY, NOW)).toEqual({ kind: 'recent', count: 3 });
    expect(juiceboxHeldWindow(snap(), NOW)).toEqual({ kind: 'recent', count: 0 });
  });

  it('counts the weeks read and the weeks never read between the first and the last', () => {
    const { facts } = health(READY);
    expect(facts).toMatchObject({ firstWeek: '2026-09-07', lastWeek: '2026-09-28', lastIsThisWeek: true, weeksHeld: 3, neverSynced: 1 });
  });

  it('lists only Juicebox users with outreach that no PlatoVue person owns, adding up to the residual rows', () => {
    const { summary, facts } = health(READY);
    expect(facts.unmatched.map(p => p.kind)).toEqual(['not_matched', 'not_matched', 'no_owner']);
    const residual = summary.people.filter(p => p.kind !== 'matched').reduce((n, p) => n + p.totals.contacted, 0);
    expect(facts.unmatchedContacted).toBe(residual);
    expect(facts.unmatchedContacted).toBe(40 + 15 + 9 + 6);
  });

  it('gives the fact pack counts only: no name, no email, no Juicebox id', () => {
    const { summary, facts } = health(READY);
    const pack = juiceboxHealthPack(summary, facts, FILTERS)!;
    expect(pack).toMatchObject({ status: 'ok', weeks_held: 3, weeks_never_synced: 1, unmatched_users: 2, unmatched_put_into_outreach: 64, no_owner_put_into_outreach: 6 });
    const json = JSON.stringify(pack);
    expect(json).not.toContain('@');
    for (const leak of ['Casey', 'Juno', 'jb-']) expect(json).not.toContain(leak);
    const unavailable = health(snap({ available: false }));
    expect(juiceboxHealthPack(unavailable.summary, unavailable.facts, FILTERS)).toBeNull();
  });

  // Nothing read from Juicebox is unknown: the block is the status and why, no count at all.
  it.each<[OutreachStatusKind, OutreachSnapshot]>([
    ['loading', snap({ connection: null, rows: null, weeks: null, rowsSyncedAt: null })],
    ['not_connected', snap({ connection: { connected: false } })],
    ['first_sync', snap({ connection: conn({ last_synced_at: null, last_sync_started_at: '2026-09-30T14:58:00Z' }) })],
    ['first_sync_failed', snap({ connection: conn({ last_synced_at: null }) })],
    ['rows_unreadable', snap({ rows: null, weeks: null, rowsError: 'permission denied' })],
  ])('%s: the fact pack says the status and why, with no counts', (kind, snapshot) => {
    const { summary, facts } = health(snapshot);
    expect(summary.status.kind).toBe(kind);
    expect(juiceboxHealthPack(summary, facts, FILTERS)).toEqual({
      status: kind,
      reason: outreachCopy.status(summary, { isAdmin: false })!.text,
    });
  });

  it('keeps the counts a failed refresh still holds from the last read', () => {
    const { summary, facts } = health({ ...READY, rowsError: 'permission denied' });
    expect(summary.status.kind).toBe('rows_unreadable');
    expect(juiceboxHealthPack(summary, facts, FILTERS)).toMatchObject({ status: 'rows_unreadable', weeks_held: 3, unmatched_users: 2 });
  });

  it('says it covers every week held, and names the date range and each active master filter as not narrowing it', () => {
    const { summary, facts } = health(READY);
    expect(juiceboxHealthPack(summary, facts, FILTERS)).toMatchObject({
      window: 'every week PlatoVue holds',
      filters_not_applied: ['Date range'],
    });
    const pack = juiceboxHealthPack(summary, facts, { ...FILTERS, recruiterIds: ['u-juno'], functions: ['Sales'], regions: ['EMEA'] })!;
    expect(pack.filters_not_applied).toEqual(['Date range', 'Recruiters', 'Function', 'Region']);
    expect(pack.note).toContain('Covers every week PlatoVue holds for the whole team; the date range and master filters do not narrow it.');
  });
});

describe('JuiceboxDataHealthPanel', () => {
  const STATES: Array<[OutreachStatusKind, OutreachSnapshot]> = [
    ['not_connected', snap({ connection: { connected: false } })],
    ['disconnected', snap({ connection: { connected: false }, rows: [row({ contacted: 3 })], weeks: ledger('2026-09-21') })],
    ['first_sync', snap({ connection: conn({ last_synced_at: null, last_sync_started_at: '2026-09-30T14:58:00Z' }) })],
    ['first_sync_failed', snap({ connection: conn({ last_synced_at: null }) })],
    ['reauth_required', snap({ connection: conn({ status: 'reauth_required' }), rows: [row({ week_start: '2026-09-14', contacted: 1 })], weeks: ledger('2026-09-14') })],
    ['no_analytics', snap({ connection: conn({ status: 'no_analytics' }) })],
    ['status_unreadable', snap({ connection: null, connectionError: 'Juicebox request failed', rows: ROWS, weeks: ledger('2026-09-21') })],
    ['rows_unreadable', snap({ rows: null, weeks: null, rowsError: 'permission denied' })],
  ];

  it.each(STATES)('%s: says what the copy table says, per audience', (kind, snapshot) => {
    const { summary } = health(snapshot);
    expect(summary.status.kind).toBe(kind);
    for (const isAdmin of [true, false]) {
      const { container, unmount } = wrap(snapshot, isAdmin);
      if (kind === 'not_connected' && !isAdmin) {
        expect(container.textContent).toBe('');
      } else {
        expect(screen.getByText('Juicebox outreach data')).toBeTruthy();
        expect(screen.getByText(outreachCopy.status(summary, { isAdmin })!.text)).toBeTruthy();
      }
      unmount();
    }
  });

  it('shows nothing where Juicebox is not available', () => {
    const { container } = wrap(snap({ available: false }), true);
    expect(container.textContent).toBe('');
  });

  it('says when it last synced, when sign-in is due, and the weeks it holds', () => {
    wrap(READY, false);
    expect(screen.getByText('Connected')).toBeTruthy();
    expect(screen.getByText('3 weeks · week of Sep 7 to this week · 1 never synced')).toBeTruthy();
    expect(screen.getByText('Oct 20, 2026')).toBeTruthy();
  });

  it('marks a sign-in inside the warning window', () => {
    wrap(snap({ ...READY, connection: conn({ reauth_due_at: '2026-10-02T12:00:00Z' }) }), true);
    expect(screen.getByText('Sign-in due soon')).toBeTruthy();
    expect(screen.getByText('Oct 2, 2026').className).toContain('text-warning');
  });

  it('lists the users no one matches, adding up to the residual rows, each opening its rows', () => {
    const { facts } = health(READY);
    wrap(READY, false);
    const table = screen.getByRole('table');
    const rows = within(table).getAllByRole('row').slice(1);
    expect(rows).toHaveLength(3);
    expect(rows[0].textContent).toContain('Casey Outside');
    expect(rows[0].textContent).toContain('No PlatoVue person has this email');
    expect(rows[1].textContent).toContain('Juicebox user …0042');
    expect(rows[1].textContent).toContain('Juicebox sent no email for this user');
    expect(rows[2].textContent).toContain('No owner recorded');
    const header = within(table).getAllByRole('columnheader').map(h => h.textContent);
    const col = header.findIndex(h => h?.startsWith('Put into outreach'));
    const sum = rows.reduce((n, r) => n + Number(within(r).getAllByRole('cell')[col].textContent!.replace(/,/g, '')), 0);
    expect(sum).toBe(facts.unmatchedContacted);

    fireEvent.click(rows[0]);
    expect(within(screen.getByRole('dialog')).getByRole('heading', { name: 'Put into outreach (55)' })).toBeTruthy();
  });

  it('shows the email the match failed on to admins only', () => {
    const { unmount } = wrap(READY, true);
    expect(screen.getByRole('columnheader', { name: /Email/ })).toBeTruthy();
    expect(screen.getByText('someone@agency.test')).toBeTruthy();
    unmount();
    const { container } = wrap(READY, false);
    expect(screen.queryByRole('columnheader', { name: /Email/ })).toBeNull();
    expect(container.textContent).not.toContain('@');
  });

  it('says every user matches when every one does, in the complete weeks held', () => {
    wrap(snap({ rows: [row({ contacted: 12 })], weeks: ledger('2026-09-21') }), false);
    expect(screen.getByText('Every Juicebox user matches a PlatoVue person')).toBeTruthy();
    expect(screen.getByText(/in the complete weeks PlatoVue holds/)).toBeTruthy();
  });

  // Nothing read: the weeks held are unknown, not none, and no list claims everyone matches.
  it.each<[OutreachStatusKind, OutreachSnapshot]>([
    ['rows_unreadable', snap({ rows: null, weeks: null, rowsError: 'permission denied' })],
    ['first_sync_failed', snap({ connection: conn({ last_synced_at: null }) })],
  ])('%s with nothing read: no weeks-held claim at all, and no table', (kind, snapshot) => {
    const { summary } = health(snapshot);
    expect(summary.status.kind).toBe(kind);
    const { container } = wrap(snapshot, true);
    // The weeks held are unknown: no fact list claims a count or "None yet";
    // the title, the badge and the notice carry the state.
    expect(container.querySelector('dl')).toBeNull();
    expect(screen.queryByText('Weeks held')).toBeNull();
    expect(screen.queryByText('None yet')).toBeNull();
    expect(screen.getByText('Juicebox outreach data')).toBeTruthy();
    expect(screen.queryByRole('table')).toBeNull();
    expect(screen.queryByText('Every Juicebox user matches a PlatoVue person')).toBeNull();
    // The notice says why.
    expect(screen.getByText(outreachCopy.status(summary, { isAdmin: true })!.text)).toBeTruthy();
  });

  it('a first sync still running holds none yet', () => {
    wrap(snap({ connection: conn({ last_synced_at: null, last_sync_started_at: '2026-09-30T14:58:00Z' }) }), true);
    expect(screen.getByText('None yet')).toBeTruthy();
    expect(screen.queryByText('Could not read', { selector: 'dd' })).toBeNull();
  });
});

describe('a weekly-numbers read that failed with nothing held', () => {
  it('offers Try again beside the danger notice when the page gives a way to read again', () => {
    const onRetry = jest.fn(() => new Promise<void>(() => {}));
    const { summary, facts } = health(snap({ rows: null, weeks: null, rowsError: 'permission denied' }));
    render(
      <MemoryRouter><DataMaskingProvider><EvidenceProvider>
        <JuiceboxDataHealthPanel summary={summary} facts={facts} isAdmin={false} onRetry={onRetry} />
      </EvidenceProvider></DataMaskingProvider></MemoryRouter>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(onRetry).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: 'Trying again…' })).toHaveProperty('disabled', true);
  });

  it('offers no Try again on a healthy panel', () => {
    const { summary, facts } = health(READY);
    render(
      <MemoryRouter><DataMaskingProvider><EvidenceProvider>
        <JuiceboxDataHealthPanel summary={summary} facts={facts} isAdmin={false} onRetry={jest.fn(() => Promise.resolve())} />
      </EvidenceProvider></DataMaskingProvider></MemoryRouter>,
    );
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
  });
});
