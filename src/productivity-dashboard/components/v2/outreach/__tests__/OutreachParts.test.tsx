/**
 * The shared outreach parts: the status notice says exactly what the copy
 * table says, per audience; tiles and weeks never show 0 for unknown; every
 * tile, bar and week button opens rows that add up to the number clicked;
 * week buttons are 44px targets.
 */
import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { OutreachStatusNotice } from '../OutreachStatusNotice';
import { OutreachTiles } from '../OutreachTiles';
import { OutreachWeeksChart } from '../OutreachWeeksChart';
import { EvidenceProvider } from '../../evidence';
import { DataMaskingProvider } from '../../../../contexts/DataMaskingContext';
import { NA } from '../../format';
import { buildOutreachSummary, outreachCopy } from '../../../../services/outreachService';
import type { MetricFilters } from '../../../../types/metrics';
import type { OutreachSnapshot, OutreachStatusKind, OutreachSummary } from '../../../../types/outreach';
import type { JuiceboxConnection, SourcingActivityRow } from '../../../../services/juiceboxIntegrationService';

jest.mock('../../../../hooks/useIsMobile', () => ({ useIsMobile: () => false }));
jest.mock('../../../../../contexts/AuthContext', () => ({ useAuth: () => ({ currentOrg: { id: 'org-1' }, canViewCandidateNames: false }) }));
// Recharts draws nothing in jsdom; this stand-in draws each bar as a button carrying its datum.
jest.mock('recharts', () => {
  const R = jest.requireActual('react');
  return {
    ResponsiveContainer: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
    BarChart: ({ data, children }: { data: unknown[]; children: React.ReactNode }) => (
      <div>{R.Children.map(children, (child: React.ReactElement) => (R.isValidElement(child) ? R.cloneElement(child, { __data: data }) : child))}</div>
    ),
    Bar: ({ dataKey, onClick, __data }: { dataKey: string; onClick: (d: unknown) => void; __data: Array<Record<string, unknown>> }) => (
      <div>{(__data ?? []).map(d => (d[dataKey] == null ? null : (
        <button key={String(d.weekStart)} type="button" data-bar={`${dataKey}:${d.weekStart}`} onClick={() => onClick({ payload: d })}>bar</button>
      )))}</div>
    ),
    Cell: () => null, CartesianGrid: () => null, XAxis: () => null, YAxis: () => null, Tooltip: () => null,
  };
});

const NOW = new Date('2026-09-30T15:00:00Z');
const SYNCED_AT = '2026-09-30T13:00:00Z';
const conn = (o: Partial<JuiceboxConnection> = {}): JuiceboxConnection => ({ connected: true, status: 'connected', last_synced_at: SYNCED_AT, last_sync_started_at: null, ...o });
const row = (o: Partial<SourcingActivityRow>): SourcingActivityRow => ({
  week_start: '2026-09-21', recruiter_key: 'jb-juno', recruiter_email: 'juno@example.test', recruiter_name: 'Juno N', enrolled_by: 'recruiter',
  contacted: 0, replied: 0, interested: 0, scheduling: 0, meetings_booked: 0, not_interested: 0, no_reply: 0, still_running: 0, bounced: 0,
  searches: 0, profiles_viewed: 0, exported: 0, synced_at: SYNCED_AT, ...o,
});
const ledger = (...weeks: string[]) => weeks.map(week_start => ({ week_start, synced_at: SYNCED_AT, truncated: week_start === '2026-09-14' }));
const snap = (o: Partial<OutreachSnapshot> = {}): OutreachSnapshot => ({
  orgId: 'org-1', available: true, connection: conn(), connectionError: null, rows: [], weeks: [],
  rowsError: null, checkedAt: 0, loadedAt: 0, rowsSyncedAt: SYNCED_AT, ...o,
});
const summarize = (snapshot: OutreachSnapshot, filters: MetricFilters | null = null) =>
  buildOutreachSummary({ snapshot, window: { kind: 'recent', count: 4 }, filters, users: [], now: NOW });

// Three synced weeks (Sep 7 never read), this week so far, a capped week.
const ROWS = [
  row({ contacted: 120, replied: 14, interested: 5, scheduling: 2, still_running: 60 }),
  row({ enrolled_by: 'agent_auto', contacted: 300, replied: 11, interested: 3, still_running: 200 }),
  row({ week_start: '2026-09-14', enrolled_by: 'agent_approved', contacted: 45, replied: 6, interested: 2 }),
  row({ week_start: '2026-08-31', recruiter_key: 'jb-silas', recruiter_email: 'silas@example.test', contacted: 30, replied: 3 }),
  row({ week_start: '2026-09-28', contacted: 80, still_running: 80 }),
];
const READY = summarize(snap({ rows: ROWS, weeks: ledger('2026-08-31', '2026-09-14', '2026-09-21', '2026-09-28') }));

const wrap = (node: React.ReactNode) => render(
  <MemoryRouter><DataMaskingProvider><EvidenceProvider>{node}</EvidenceProvider></DataMaskingProvider></MemoryRouter>,
);

beforeEach(() => localStorage.setItem('dataMaskingEnabled', 'false'));

describe('OutreachStatusNotice', () => {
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

  it.each(STATES)('%s: renders the copy table\'s sentence, per audience', (kind, snapshot) => {
    const summary = summarize(snapshot);
    expect(summary.status.kind).toBe(kind);
    for (const isAdmin of [true, false]) {
      const { container, unmount } = wrap(<OutreachStatusNotice summary={summary} isAdmin={isAdmin} />);
      const expected = outreachCopy.status(summary, { isAdmin });
      if (kind === 'not_connected' && !isAdmin) {
        expect(container.textContent).toBe('');
      } else {
        expect(screen.getByText(expected!.text)).toBeTruthy();
      }
      unmount();
    }
    if (kind !== 'first_sync' && kind !== 'status_unreadable' && kind !== 'rows_unreadable') {
      expect(outreachCopy.status(summary, { isAdmin: true })?.text).not.toBe(outreachCopy.status(summary, { isAdmin: false })?.text);
    }
  });

  it('offers admins a way to Settings for what Settings fixes, and members none', () => {
    const summary = summarize(snap({ connection: conn({ status: 'reauth_required' }) }));
    const { unmount } = wrap(<OutreachStatusNotice summary={summary} isAdmin />);
    expect(screen.getByRole('button', { name: 'Juicebox settings' }).className).toEqual(expect.stringContaining('min-h-[44px]'));
    expect(screen.getByRole('button', { name: 'Juicebox settings' }).className).not.toContain('md:min-h-[36px]');
    unmount();
    wrap(<OutreachStatusNotice summary={summary} isAdmin={false} />);
    expect(screen.queryByRole('button', { name: 'Juicebox settings' })).toBeNull();
  });

  it('when healthy, is one muted as-of footer plus the coverage and scope it must say', () => {
    const scoped = summarize(snap({ rows: ROWS, weeks: ledger('2026-08-31', '2026-09-14', '2026-09-21', '2026-09-28') }),
      { dateRange: { startDate: NOW, endDate: NOW }, functions: ['Engineering'], useWeighted: false, normalizeByLoad: false });
    const { container } = wrap(<OutreachStatusNotice summary={scoped} isAdmin={false} />);
    expect(container.textContent).toContain(outreachCopy.footer(scoped)!);
    expect(container.textContent).toContain('1 week in this range is not synced, not zero.');
    expect(container.textContent).toContain('1 of these weeks passed Juicebox\'s 100-row limit and may be incomplete.');
    expect(container.textContent).toContain('Juicebox outreach has no role, so Function does not narrow it.');
  });

  it('says nothing when outreach is unavailable, and pulses while loading', () => {
    const { container, unmount } = wrap(<OutreachStatusNotice summary={summarize(snap({ available: false }))} isAdmin />);
    expect(container.textContent).toBe('');
    unmount();
    wrap(<OutreachStatusNotice summary={summarize(snap({ connection: null, rows: null }))} isAdmin />);
    expect(screen.getByRole('status').getAttribute('aria-busy')).toBe('true');
  });
});

describe('OutreachTiles', () => {
  it('shows the dash, never 0, when no week is synced', () => {
    wrap(<OutreachTiles summary={summarize(snap())} />);
    const tiles = screen.getAllByText(NA);
    expect(tiles).toHaveLength(4);
    expect(screen.queryByText('0')).toBeNull();
    // Only the help marks: no tile opens rows when there are none.
    expect(screen.queryAllByRole('button').filter(b => !(b.getAttribute('aria-label') ?? '').startsWith('More info about'))).toHaveLength(0);
  });

  it('opens rows that add up to each tile', () => {
    wrap(<OutreachTiles summary={READY} />);
    const cases: Array<[string, number]> = [
      ['Put into outreach', 495], ['Replied', 34], ['Positive replies', 10], ['By agents, no one approving', 300],
    ];
    for (const [label, value] of cases) {
      fireEvent.click(screen.getByRole('button', { name: `${label}: ${value}` }));
      const drawer = screen.getByRole('dialog');
      expect(within(drawer).getByRole('heading', { name: `${label} (${value.toLocaleString()})` })).toBeTruthy();
      fireEvent.click(within(drawer).getByRole('button', { name: /close/i }));
    }
    expect(screen.getByText('7% so far · 260 still in sequences')).toBeTruthy();
    expect(screen.getByText('2% of put into outreach · plus 2 scheduling')).toBeTruthy();
    expect(screen.getByText('61% of outreach')).toBeTruthy();
  });
});

describe('OutreachWeeksChart', () => {
  const renderChart = (summary: OutreachSummary = READY) => wrap(<OutreachWeeksChart summary={summary} />);

  it('draws no bar for a week never synced and labels it, outlines this week, and marks a capped week', () => {
    renderChart();
    expect(document.querySelector('[data-bar$=":2026-09-07"]')).toBeNull();
    expect(screen.getByRole('button', { name: 'Week of Sep 7: not synced from Juicebox.' }).textContent).toContain('Not synced');
    expect(screen.getByRole('button', { name: /^Week of Sep 28, so far: 80 put into outreach/ }).textContent).toContain('so far');
    expect(screen.getByRole('button', { name: /^Week of Sep 14: 45 put into outreach, may be incomplete/ })).toBeTruthy();
  });

  it('opens a week\'s rows from its bar and from its button, adding up to the week', () => {
    renderChart();
    fireEvent.click(document.querySelector('[data-bar="agent_auto:2026-09-21"]')!);
    expect(within(screen.getByRole('dialog')).getByRole('heading', { name: 'Put into outreach (420)' })).toBeTruthy();
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: /close/i }));
    fireEvent.click(screen.getByRole('button', { name: /^Week of Sep 28, so far/ }));
    expect(within(screen.getByRole('dialog')).getByRole('heading', { name: 'Put into outreach (80)' })).toBeTruthy();
  });

  it('keeps every week button a 44px target', () => {
    renderChart();
    const buttons = screen.getAllByRole('button', { name: /^Week of / });
    expect(buttons).toHaveLength(5);
    for (const button of buttons) expect(button.className).toEqual(expect.stringContaining('min-h-[44px]'));
    for (const button of buttons) expect(button.className).toEqual(expect.stringContaining('min-w-[44px]'));
  });

  it('shows a sortable table whose unsynced week reads the dash, never 0, and whose rows open the week', () => {
    renderChart();
    fireEvent.click(screen.getByRole('button', { name: 'Show table' }));
    const table = screen.getByRole('table');
    const unsynced = within(table).getAllByRole('row').find(r => r.textContent?.startsWith('Sep 7'))!;
    const cells = within(unsynced).getAllByRole('cell').slice(1).map(c => c.textContent);
    expect(cells).toEqual([NA, NA, NA, NA, NA, NA]);
    const synced = within(table).getAllByRole('row').find(r => r.textContent?.startsWith('Sep 21'))!;
    fireEvent.click(synced);
    expect(within(screen.getByRole('dialog')).getByRole('heading', { name: 'Put into outreach (420)' })).toBeTruthy();
  });
});
