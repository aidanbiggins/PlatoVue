/**
 * The Command Center's top-of-funnel strip: nothing when Juicebox is not
 * connected; three lines where every number is a 44px target opening rows
 * that add up to it; the comparison only when all eight weeks were synced
 * and read after they ended; the lines kept, under a warning, when a check
 * or refresh fails with rows already read; one sentence per other state
 * (the reauth one names the week outreach stops at); the scope sentence
 * under a role filter; and a way to outreach by week.
 */
import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { OutreachStripV2, OUTREACH_STRIP_WINDOW, topOfFunnelPack } from '../OutreachStripV2';
import { EvidenceProvider } from '../../evidence';
import { DataMaskingProvider } from '../../../../contexts/DataMaskingContext';
import { buildOutreachSummary } from '../../../../services/outreachService';
import type { MetricFilters } from '../../../../types/metrics';
import type { OutreachSnapshot } from '../../../../types/outreach';
import type { JuiceboxConnection, SourcingActivityRow } from '../../../../services/juiceboxIntegrationService';

jest.mock('../../../../hooks/useIsMobile', () => ({ useIsMobile: () => false }));
jest.mock('../../../../../contexts/AuthContext', () => ({ useAuth: () => ({ currentOrg: { id: 'org-1' }, canViewCandidateNames: false }) }));

// A Wednesday: the strip's weeks are Aug 31 – Sep 21, the four before Aug 3 – Aug 24.
const NOW = new Date('2026-09-30T15:00:00Z');
const SYNCED_AT = '2026-09-30T13:00:00Z';
const STRIP = ['2026-08-31', '2026-09-07', '2026-09-14', '2026-09-21'];
const BEFORE = ['2026-08-03', '2026-08-10', '2026-08-17', '2026-08-24'];

const conn = (o: Partial<JuiceboxConnection> = {}): JuiceboxConnection => ({ connected: true, status: 'connected', last_synced_at: SYNCED_AT, last_sync_started_at: null, ...o });
const row = (o: Partial<SourcingActivityRow>): SourcingActivityRow => ({
  week_start: '2026-09-21', recruiter_key: 'jb-juno', recruiter_email: 'juno@example.test', recruiter_name: 'Juno Noreno', enrolled_by: 'recruiter',
  contacted: 0, replied: 0, interested: 0, scheduling: 0, meetings_booked: 0, not_interested: 0, no_reply: 0, still_running: 0, bounced: 0,
  searches: 0, profiles_viewed: 0, exported: 0, synced_at: SYNCED_AT, ...o,
});
const ledger = (weeks: string[]) => weeks.map(week_start => ({ week_start, synced_at: SYNCED_AT, truncated: false }));
const snap = (o: Partial<OutreachSnapshot> = {}): OutreachSnapshot => ({
  orgId: 'org-1', available: true, connection: conn(), connectionError: null, rows: ROWS, weeks: ledger([...BEFORE, ...STRIP, '2026-09-28']),
  rowsError: null, checkedAt: 0, loadedAt: 0, rowsSyncedAt: SYNCED_AT, ...o,
});
const filters = (o: Partial<MetricFilters> = {}): MetricFilters => ({ dateRange: { startDate: new Date(2026, 5, 1), endDate: new Date(2026, 8, 30) }, useWeighted: false, normalizeByLoad: false, ...o });
const summarize = (snapshot: OutreachSnapshot = snap(), f: MetricFilters | null = filters()) =>
  buildOutreachSummary({ snapshot, window: OUTREACH_STRIP_WINDOW, filters: f, users: [], now: NOW });
/** The strip for a snapshot: its summary and the snapshot's read times. */
const Strip = ({ snapshot = snap(), f = filters(), isAdmin = false }: { snapshot?: OutreachSnapshot; f?: MetricFilters | null; isAdmin?: boolean }) =>
  <OutreachStripV2 summary={summarize(snapshot, f)} read={snapshot} isAdmin={isAdmin} />;

// The strip's four weeks: 1,000 put into outreach, 600 by agents with no one
// approving, 130 replied, 40 positive, 12 scheduling. The four before: 925.
const ROWS = [
  row({ week_start: '2026-08-31', contacted: 250, replied: 50, interested: 15, scheduling: 4 }),
  row({ week_start: '2026-09-07', contacted: 150, replied: 30, interested: 10, scheduling: 3 }),
  row({ week_start: '2026-09-14', enrolled_by: 'agent_auto', contacted: 300, replied: 25, interested: 8, scheduling: 3 }),
  row({ week_start: '2026-09-21', enrolled_by: 'agent_auto', contacted: 300, replied: 25, interested: 7, scheduling: 2, still_running: 200 }),
  row({ week_start: '2026-09-28', contacted: 80 }),
  ...BEFORE.map(week_start => row({ week_start, contacted: week_start === '2026-08-03' ? 250 : 225 })),
];

function Where() {
  const location = useLocation();
  return <p data-testid="where">{location.pathname + location.search}</p>;
}

const wrap = (node: React.ReactNode) => render(
  <MemoryRouter initialEntries={['/']}>
    <DataMaskingProvider><EvidenceProvider>{node}<Where /></EvidenceProvider></DataMaskingProvider>
  </MemoryRouter>,
);

beforeEach(() => localStorage.setItem('dataMaskingEnabled', 'false'));

describe('OutreachStripV2', () => {
  it('renders nothing when Juicebox is not connected, or cannot be read here', () => {
    for (const snapshot of [snap({ connection: { connected: false }, rows: [], weeks: [] }), snap({ available: false })]) {
      const { container, unmount } = wrap(<Strip snapshot={snapshot} isAdmin />);
      expect(container.querySelector('[data-testid="outreach-strip"]')).toBeNull();
      unmount();
    }
  });

  it('says in three lines how many were reached, the replies so far, and how many agents put in alone', () => {
    wrap(<Strip />);
    const strip = screen.getByTestId('outreach-strip');
    expect(within(strip).getByRole('heading', { name: 'Top of funnel' })).toBeTruthy();
    expect(strip.textContent).toContain('Juicebox · last 4 complete weeks · as of');
    expect(strip.textContent).toContain('130 replied so far (13%)·40 positive·12 scheduling');
    const targets = within(strip).getAllByRole('button').filter(b => b.className.includes('min-h-[44px]') && !/Outreach by week/.test(b.textContent ?? ''));
    expect(targets.map(target => target.textContent)).toEqual([
      '1,000 put into outreach · up 8% on the 4 weeks before',
      '130 replied so far (13%)',
      '40 positive',
      '12 scheduling',
      '600 (60%) put into outreach by agents with no one approving',
    ]);
    expect(strip.textContent).toContain('Not part of the runway above: Juicebox counts are not linked to Greenhouse candidates.');
  });

  it('opens rows that add up to each number, every number its own', () => {
    wrap(<Strip />);
    const cases: Array<[RegExp, string]> = [
      [/^1,000 put into outreach/, 'Put into outreach (1,000)'],
      [/^130 replied so far/, 'Replied (130)'],
      [/^40 positive$/, 'Positive replies (40)'],
      [/^12 scheduling$/, 'Scheduling (12)'],
      [/^600 \(60%\)/, 'By agents, no one approving (600)'],
    ];
    for (const [name, heading] of cases) {
      fireEvent.click(screen.getByRole('button', { name }));
      const drawer = screen.getByRole('dialog');
      expect(within(drawer).getByRole('heading', { name: heading })).toBeTruthy();
      fireEvent.click(within(drawer).getByRole('button', { name: /close/i }));
    }
  });

  it('leaves the comparison out when any week before was not synced', () => {
    wrap(<Strip snapshot={snap({ weeks: ledger([...BEFORE.slice(1), ...STRIP]), rows: ROWS.filter(r => r.week_start !== '2026-08-03') })} />);
    expect(screen.getByRole('button', { name: /^1,000 put into outreach/ }).textContent).toBe('1,000 put into outreach');
  });

  it('leaves the comparison out while any week on either side was read only while it ran', () => {
    // Monday 00:30 UTC, before the first run of the week: Sep 21 was last read Sunday night.
    for (const [week, readAt] of [['2026-09-21', '2026-09-27T23:00:00Z'], ['2026-08-10', '2026-08-16T12:00:00Z']]) {
      const weeks = ledger([...BEFORE, ...STRIP, '2026-09-28']).map(row => (row.week_start === week ? { ...row, synced_at: readAt } : row));
      const { unmount } = wrap(<Strip snapshot={snap({ weeks })} />);
      expect(screen.getByRole('button', { name: /^1,000 put into outreach/ }).textContent).toBe('1,000 put into outreach');
      unmount();
    }
    // Without read times no week is final.
    wrap(<OutreachStripV2 summary={summarize()} read={null} isAdmin={false} />);
    expect(screen.getByRole('button', { name: /^1,000 put into outreach/ }).textContent).toBe('1,000 put into outreach');
  });

  it('keeps the lines from the rows already read, under the warning, when the status check fails', () => {
    wrap(<Strip snapshot={snap({ connectionError: 'Failed to fetch' })} />);
    expect(screen.getByText(/^Could not check the Juicebox connection\. Outreach here is as of .+\.$/)).toBeTruthy();
    expect(screen.getByRole('button', { name: /^1,000 put into outreach/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /^40 positive$/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /^600 \(60%\)/ })).toBeTruthy();
  });

  it('keeps the lines when the row refresh fails with rows already read, and has none when nothing was ever read', () => {
    const { unmount } = wrap(<Strip snapshot={snap({ rowsError: 'statement timeout' })} />);
    expect(screen.getByText(/^Could not refresh the Juicebox weekly numbers\. These are as of .+\.$/)).toBeTruthy();
    expect(screen.getByRole('button', { name: /^130 replied so far/ })).toBeTruthy();
    unmount();

    wrap(<Strip snapshot={snap({ rowsError: 'statement timeout', rows: null, weeks: null })} />);
    expect(screen.getByText('Could not read the Juicebox weekly numbers.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /put into outreach/ })).toBeNull();
  });

  it('gives each other state its one sentence; the reauth one names the week outreach stops at', () => {
    const reauth = summarize(snap({ connection: conn({ status: 'reauth_required' }), weeks: ledger([...BEFORE, ...STRIP]), rows: ROWS.filter(r => r.week_start !== '2026-09-28') }));
    const { unmount } = wrap(<OutreachStripV2 summary={reauth} read={snap()} isAdmin={false} />);
    expect(screen.getByText('Juicebox needs a fresh sign-in. Outreach stops at the week of Sep 21. An organization admin can sign in again.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /put into outreach/ })).toBeNull();
    unmount();

    wrap(<Strip snapshot={snap({ connection: null, rows: null })} isAdmin />);
    expect(screen.getByRole('status').getAttribute('aria-busy')).toBe('true');
  });

  it('says which role filters outreach cannot follow', () => {
    wrap(<Strip f={filters({ functions: ['Engineering'] })} />);
    expect(screen.getByText('Juicebox outreach has no role, so Function does not narrow it.')).toBeTruthy();
  });

  it('keeps every line and the link a 44px target, and the link goes to outreach by week', () => {
    wrap(<Strip />);
    for (const button of within(screen.getByTestId('outreach-strip')).getAllByRole('button')) {
      expect(button.className).toContain('min-h-[44px]');
    }
    fireEvent.click(screen.getByRole('button', { name: /Outreach by week/ }));
    expect(screen.getByTestId('where').textContent).toBe('/diagnose/sourcers?view=outreach');
  });
});

describe('topOfFunnelPack', () => {
  it('carries the three lines\' numbers and the window, and nothing about a person', () => {
    const pack = topOfFunnelPack(summarize(), snap())!;
    expect(pack).toMatchObject({
      window: 'weeks of Aug 31 – Sep 21 (UTC)', put_into_outreach: 1000, prior_weeks_put_into_outreach: 925, change_direction: 'up', change_pct: 8,
      replied_so_far: 130, replied_so_far_pct: 13, positive_so_far: 40, scheduling_so_far: 12, by_agents_no_one_approving: 600, by_agents_no_one_approving_pct: 60,
      filters_not_applied: [],
    });
    expect(pack.note).toMatch(/may yet reply\.$/);
    const text = JSON.stringify(pack);
    for (const secret of ['@', 'juno', 'Juno', 'jb-']) expect(text).not.toContain(secret);
  });

  it('names the active filters outreach ignores, and only those', () => {
    const one = topOfFunnelPack(summarize(snap(), filters({ functions: ['Engineering'] })), snap())!;
    expect(one.filters_not_applied).toEqual(['Function']);
    expect(one.note).toMatch(/may yet reply\. Function filter does not narrow these counts\.$/);
    const two = topOfFunnelPack(summarize(snap(), filters({ levels: ['L5'], sources: ['Referral'], recruiterIds: ['gh-recruiter-1'] })), snap())!;
    expect(two.filters_not_applied).toEqual(['Level', 'Source']);
    expect(two.note).toMatch(/Level and Source filters do not narrow these counts\.$/);
  });

  it('carries no comparison unless every week on both sides is final', () => {
    const weeks = ledger([...BEFORE, ...STRIP, '2026-09-28']).map(row => (row.week_start === '2026-09-21' ? { ...row, synced_at: '2026-09-27T23:00:00Z' } : row));
    const snapshot = snap({ weeks });
    expect(topOfFunnelPack(summarize(snapshot), snapshot)).toMatchObject({ put_into_outreach: 1000, prior_weeks_put_into_outreach: null, change_direction: null, change_pct: null });
  });

  it('carries the numbers already read when a status check or refresh fails, saying so, as the strip and Recruiter Detail show them', () => {
    const cached = snap({ connectionError: 'Failed to fetch' });
    const pack = topOfFunnelPack(summarize(cached), cached)!;
    expect(pack).toMatchObject({ put_into_outreach: 1000, as_of: SYNCED_AT.replace('Z', '.000Z') });
    expect(pack.stale_note).toMatch(/could not be checked or refreshed/);
    expect(topOfFunnelPack(summarize(), snap())!.stale_note).toBeUndefined();
  });

  it('is null unless the strip shows its lines', () => {
    expect(topOfFunnelPack(summarize(snap({ connection: { connected: false }, rows: [], weeks: [] })), snap())).toBeNull();
    expect(topOfFunnelPack(summarize(snap({ connection: conn({ status: 'reauth_required' }) })), snap())).toBeNull();
  });
});
