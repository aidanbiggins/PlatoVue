/**
 * The outreach store behind every screen: one load shared by every
 * subscriber, a late answer for one organization never landing in another,
 * the last good rows kept when a read fails, the rows read again only when
 * a sync landed, a page left open learning of a sync run elsewhere,
 * everything forgotten on sign-out, and nothing read when there is no
 * Supabase to read from.
 */
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { useOutreach, useOutreachSource } from '../useOutreach';
import { OUTREACH_STALE_MS, getOutreachSnapshot, refreshOutreach, resetOutreach } from '../../services/outreachStore';
import * as service from '../../services/juiceboxIntegrationService';
import { FIRST_SYNC_WEEKS, syncWeeks } from '../../../shared/juiceboxSync';
import type { JuiceboxConnection, SourcingActivityRow } from '../../services/juiceboxIntegrationService';

let mockOrgId: string | null = 'org-a';
let mockSupabase: object | null = {};
jest.mock('../../../contexts/AuthContext', () => ({ useAuth: () => ({ currentOrg: mockOrgId ? { id: mockOrgId } : null }) }));
jest.mock('../../../lib/supabase', () => ({ get supabase() { return mockSupabase; } }));
jest.mock('../useDashboardContext', () => ({
  useDashboard: () => ({
    state: { filters: { dateRange: { startDate: new Date('2026-08-01T00:00:00Z'), endDate: new Date('2026-09-27T23:59:59Z') }, useWeighted: false, normalizeByLoad: false } },
    rawDataStore: { users: [] },
  }),
}));
jest.mock('../../services/juiceboxIntegrationService', () => ({
  ...jest.requireActual('../../services/juiceboxIntegrationService'),
  getJuiceboxConnection: jest.fn(),
  loadSourcingActivity: jest.fn(),
  loadSourcingWeeks: jest.fn(),
}));

const mocked = service as jest.Mocked<typeof service>;

const row = (o: Partial<SourcingActivityRow> = {}): SourcingActivityRow => ({
  week_start: '2026-09-14', recruiter_key: 'jb-1', recruiter_email: 'juno@example.test', recruiter_name: 'Juno N', enrolled_by: 'recruiter',
  contacted: 10, replied: 2, interested: 1, scheduling: 0, meetings_booked: 0, not_interested: 0, no_reply: 8, still_running: 0, bounced: 0,
  searches: 0, profiles_viewed: 0, exported: 0, synced_at: '2026-09-28T13:00:00Z', ...o,
});
const connected = (lastSyncedAt: string): JuiceboxConnection => ({ connected: true, status: 'connected', last_synced_at: lastSyncedAt, last_sync_started_at: null });

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(r => { resolve = r; });
  return { promise, resolve };
}

beforeEach(() => {
  mockOrgId = 'org-a';
  mockSupabase = {};
  mocked.getJuiceboxConnection.mockResolvedValue(connected('2026-09-28T13:00:00Z'));
  mocked.loadSourcingActivity.mockResolvedValue([row()]);
  mocked.loadSourcingWeeks.mockResolvedValue([{ week_start: '2026-09-14', synced_at: '2026-09-28T13:00:00Z', truncated: false }]);
});

afterEach(() => {
  cleanup();
  resetOutreach();
});

it('two subscribers share one load', async () => {
  const first = renderHook(() => useOutreachSource());
  const second = renderHook(() => useOutreachSource());
  await waitFor(() => expect(first.result.current.rows).toHaveLength(1));
  expect(second.result.current).toBe(first.result.current);
  expect(mocked.getJuiceboxConnection).toHaveBeenCalledTimes(1);
  expect(mocked.loadSourcingActivity).toHaveBeenCalledTimes(1);
  // The ledger before the rows and once after, to see that no sync landed between.
  expect(mocked.loadSourcingWeeks).toHaveBeenCalledTimes(2);
});

it('ignores organization A\'s late answer once the screen shows organization B', async () => {
  const lateA = deferred<JuiceboxConnection>();
  mocked.getJuiceboxConnection.mockImplementation(org => (org === 'org-a' ? lateA.promise : Promise.resolve(connected('2026-09-28T15:00:00Z'))));
  mocked.loadSourcingActivity.mockImplementation(async org => [row({ recruiter_key: org === 'org-a' ? 'jb-a' : 'jb-b' })]);
  const hook = renderHook(() => useOutreachSource());
  mockOrgId = 'org-b';
  hook.rerender();
  await waitFor(() => expect(hook.result.current.rows?.[0].recruiter_key).toBe('jb-b'));
  await act(async () => { lateA.resolve(connected('2026-01-01T00:00:00Z')); await lateA.promise; });
  expect(hook.result.current.orgId).toBe('org-b');
  expect(hook.result.current.connection?.last_synced_at).toBe('2026-09-28T15:00:00Z');
  expect(hook.result.current.rows?.map(r => r.recruiter_key)).toEqual(['jb-b']);
  expect(getOutreachSnapshot('org-b').rows?.map(r => r.recruiter_key)).toEqual(['jb-b']);
});

it('reads the status, then the ledger, then the rows, then the ledger again, so rows are never older than their stamp and every listed week has its rows', async () => {
  const order: string[] = [];
  const status = deferred<JuiceboxConnection>();
  const weeks = deferred<Awaited<ReturnType<typeof service.loadSourcingWeeks>>>();
  mocked.getJuiceboxConnection.mockImplementation(() => { order.push('status'); return status.promise; });
  mocked.loadSourcingWeeks.mockImplementation(() => { order.push('ledger'); return weeks.promise; });
  mocked.loadSourcingActivity.mockImplementation(async () => { order.push('rows'); return [row()]; });
  const hook = renderHook(() => useOutreachSource());
  await act(async () => { await Promise.resolve(); });
  expect(order).toEqual(['status']);
  await act(async () => { status.resolve(connected('2026-09-28T13:00:00Z')); await status.promise; });
  expect(order).toEqual(['status', 'ledger']);
  await act(async () => { weeks.resolve([{ week_start: '2026-09-14', synced_at: '2026-09-28T13:00:00Z', truncated: false }]); await weeks.promise; });
  await waitFor(() => expect(hook.result.current.rows).toHaveLength(1));
  expect(order).toEqual(['status', 'ledger', 'rows', 'ledger']);
  expect(hook.result.current.rowsSyncedAt).toBe('2026-09-28T13:00:00Z');
});

describe('a sync that replaces a week while the ledger and rows are read', () => {
  const OLD = '2026-09-28T13:00:00Z';
  const NEW = '2026-09-28T19:00:00Z';
  // A week a sync can still write, counted from today: the check skips older weeks,
  // so a fixed date here stops being checked once it ages out.
  const WEEK = syncWeeks(new Date(), FIRST_SYNC_WEEKS)[0].weekStart;
  const rowAt = (o: Partial<SourcingActivityRow> = {}) => row({ week_start: WEEK, ...o });
  const ledger = (syncedAt: string) => [{ week_start: WEEK, synced_at: syncedAt, truncated: false }];

  it('reads both once more when the week was replaced after the ledger read, and pairs the new ledger row with the new rows', async () => {
    // Ledger read at the old sync; the new sync commits; the rows come back new.
    mocked.loadSourcingWeeks.mockResolvedValueOnce(ledger(OLD)).mockResolvedValue(ledger(NEW));
    mocked.loadSourcingActivity.mockResolvedValue([rowAt({ contacted: 25, synced_at: NEW })]);
    const hook = renderHook(() => useOutreachSource());
    await waitFor(() => expect(hook.result.current.rows).toHaveLength(1));
    expect(mocked.loadSourcingActivity).toHaveBeenCalledTimes(2);
    expect(mocked.loadSourcingWeeks).toHaveBeenCalledTimes(4);
    expect(hook.result.current.weeks?.[0].synced_at).toBe(NEW);
    expect(hook.result.current.rows?.[0]).toMatchObject({ contacted: 25, synced_at: NEW });
  });

  it('reads both once more when the week was replaced after the rows read', async () => {
    // Rows read at the old sync; the new sync commits before the second ledger read.
    mocked.loadSourcingWeeks.mockResolvedValueOnce(ledger(OLD)).mockResolvedValue(ledger(NEW));
    mocked.loadSourcingActivity.mockResolvedValueOnce([rowAt({ synced_at: OLD })]).mockResolvedValue([rowAt({ contacted: 25, synced_at: NEW })]);
    const hook = renderHook(() => useOutreachSource());
    await waitFor(() => expect(hook.result.current.rows).toHaveLength(1));
    expect(mocked.loadSourcingActivity).toHaveBeenCalledTimes(2);
    expect(hook.result.current.weeks?.[0].synced_at).toBe(NEW);
    expect(hook.result.current.rows?.[0]).toMatchObject({ contacted: 25, synced_at: NEW });
  });

  it('reads a week that was quiet and now has rows once more, though no row disagrees with the ledger', async () => {
    // The week was read quiet (no rows); a sync commits rows for it after the rows read.
    mocked.loadSourcingWeeks.mockResolvedValueOnce(ledger(OLD)).mockResolvedValue(ledger(NEW));
    mocked.loadSourcingActivity.mockResolvedValueOnce([]).mockResolvedValue([rowAt({ contacted: 25, synced_at: NEW })]);
    const hook = renderHook(() => useOutreachSource());
    await waitFor(() => expect(hook.result.current.rows).toHaveLength(1));
    expect(mocked.loadSourcingActivity).toHaveBeenCalledTimes(2);
    expect(hook.result.current.rows?.[0].contacted).toBe(25);
  });

  it('reads once more at most, and keeps a mismatch that stays as it was read', async () => {
    // Old three writes, failed part way: the rows are new, the ledger row old, and stay so.
    mocked.loadSourcingWeeks.mockResolvedValue(ledger(OLD));
    mocked.loadSourcingActivity.mockResolvedValue([rowAt({ synced_at: NEW })]);
    const hook = renderHook(() => useOutreachSource());
    await waitFor(() => expect(hook.result.current.rows).toHaveLength(1));
    expect(mocked.loadSourcingActivity).toHaveBeenCalledTimes(2);
    expect(mocked.loadSourcingWeeks).toHaveBeenCalledTimes(4);
    expect(hook.result.current.rowsError).toBeNull();
  });

  it('does not read again for a mismatch in a week no sync writes any more, so an old failure never doubles every read', async () => {
    // A week well past the 13 a sync can rewrite, left mismatched by the old three writes.
    const OLD_WEEK = '2026-05-04';
    mocked.loadSourcingWeeks.mockResolvedValue([{ week_start: OLD_WEEK, synced_at: OLD, truncated: false }]);
    mocked.loadSourcingActivity.mockResolvedValue([row({ week_start: OLD_WEEK, synced_at: NEW })]);
    const hook = renderHook(() => useOutreachSource());
    await waitFor(() => expect(hook.result.current.rows).toHaveLength(1));
    expect(mocked.loadSourcingActivity).toHaveBeenCalledTimes(1);
    expect(mocked.loadSourcingWeeks).toHaveBeenCalledTimes(2);
  });

  it('reads the rows again when a sync ends with a new error, though last_synced_at did not move', async () => {
    const hook = renderHook(() => useOutreachSource());
    await waitFor(() => expect(hook.result.current.rows).toHaveLength(1));
    expect(mocked.loadSourcingActivity).toHaveBeenCalledTimes(1);
    // A sync replaced the week, then failed on a later one: the week is new, last_synced_at is not.
    mocked.getJuiceboxConnection.mockResolvedValue({ ...connected(OLD), last_sync_error: 'week write failed: timeout' });
    mocked.loadSourcingWeeks.mockResolvedValue(ledger(NEW));
    mocked.loadSourcingActivity.mockResolvedValue([rowAt({ contacted: 25, synced_at: NEW })]);
    await act(async () => { await refreshOutreach('org-a'); });
    expect(mocked.loadSourcingActivity).toHaveBeenCalledTimes(2);
    expect(hook.result.current.rows?.[0].contacted).toBe(25);
    // The same error again: nothing new to read.
    await act(async () => { await refreshOutreach('org-a'); });
    expect(mocked.loadSourcingActivity).toHaveBeenCalledTimes(2);
    // The error clears on the next sync: read again.
    mocked.getJuiceboxConnection.mockResolvedValue(connected(OLD));
    await act(async () => { await refreshOutreach('org-a'); });
    expect(mocked.loadSourcingActivity).toHaveBeenCalledTimes(3);
  });
});

it('keeps the last good rows when a read fails, and says why', async () => {
  const hook = renderHook(() => useOutreachSource());
  await waitFor(() => expect(hook.result.current.rows).toHaveLength(1));
  mocked.loadSourcingActivity.mockRejectedValue(new Error('statement timeout'));
  await act(async () => { await refreshOutreach('org-a', { force: true }); });
  expect(hook.result.current.rows).toHaveLength(1);
  expect(hook.result.current.rowsError).toBe('statement timeout');
});

it('reads the rows again exactly once when a new sync lands', async () => {
  const hook = renderHook(() => useOutreachSource());
  await waitFor(() => expect(hook.result.current.rows).toHaveLength(1));
  expect(mocked.loadSourcingActivity).toHaveBeenCalledTimes(1);
  // Same sync: the status is checked, the rows are not read again.
  await act(async () => { await refreshOutreach('org-a'); });
  expect(mocked.loadSourcingActivity).toHaveBeenCalledTimes(1);
  // A new sync landed: one more read, then none while it stays the same.
  mocked.getJuiceboxConnection.mockResolvedValue(connected('2026-09-28T19:00:00Z'));
  await act(async () => { await refreshOutreach('org-a'); });
  expect(mocked.loadSourcingActivity).toHaveBeenCalledTimes(2);
  await act(async () => { await refreshOutreach('org-a'); });
  expect(mocked.loadSourcingActivity).toHaveBeenCalledTimes(2);
  expect(hook.result.current.rowsSyncedAt).toBe('2026-09-28T19:00:00Z');
});

describe('a page left open', () => {
  let visibility: DocumentVisibilityState = 'visible';
  beforeEach(() => {
    jest.useFakeTimers();
    visibility = 'visible';
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility });
  });
  afterEach(() => {
    cleanup();
    resetOutreach();
    jest.useRealTimers();
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
  });

  /** The scheduler syncs in the background: nothing on the page asks for it. */
  const backgroundSync = () => {
    mocked.getJuiceboxConnection.mockResolvedValue(connected('2026-09-28T19:00:00Z'));
    mocked.loadSourcingActivity.mockResolvedValue([row({ contacted: 25 })]);
  };

  it('checks the status every 10 minutes while in view, so a sync run elsewhere lands without a reload', async () => {
    const hook = renderHook(() => useOutreachSource());
    await waitFor(() => expect(hook.result.current.rows).toHaveLength(1));
    expect(mocked.getJuiceboxConnection).toHaveBeenCalledTimes(1);
    backgroundSync();
    await act(async () => { jest.advanceTimersByTime(OUTREACH_STALE_MS - 1_000); });
    expect(mocked.getJuiceboxConnection).toHaveBeenCalledTimes(1);
    await act(async () => { jest.advanceTimersByTime(1_000); });
    await waitFor(() => expect(hook.result.current.rows?.[0].contacted).toBe(25));
    expect(mocked.getJuiceboxConnection).toHaveBeenCalledTimes(2);
    expect(mocked.loadSourcingActivity).toHaveBeenCalledTimes(2);
    expect(hook.result.current.rowsSyncedAt).toBe('2026-09-28T19:00:00Z');
    // And again 10 minutes after that check: the page keeps up.
    await act(async () => { jest.advanceTimersByTime(OUTREACH_STALE_MS); });
    await waitFor(() => expect(mocked.getJuiceboxConnection).toHaveBeenCalledTimes(3));
  });

  it('does not check while hidden, and checks once the tab comes back', async () => {
    const hook = renderHook(() => useOutreachSource());
    await waitFor(() => expect(hook.result.current.rows).toHaveLength(1));
    visibility = 'hidden';
    backgroundSync();
    await act(async () => { jest.advanceTimersByTime(3 * OUTREACH_STALE_MS); });
    expect(mocked.getJuiceboxConnection).toHaveBeenCalledTimes(1);
    visibility = 'visible';
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    await waitFor(() => expect(hook.result.current.rows?.[0].contacted).toBe(25));
    expect(mocked.getJuiceboxConnection).toHaveBeenCalledTimes(2);
  });

  it('stops checking once no page is subscribed', async () => {
    const hook = renderHook(() => useOutreachSource());
    await waitFor(() => expect(hook.result.current.rows).toHaveLength(1));
    hook.unmount();
    await act(async () => { jest.advanceTimersByTime(3 * OUTREACH_STALE_MS); });
    expect(mocked.getJuiceboxConnection).toHaveBeenCalledTimes(1);
  });
});

it('forgets everything on sign-out, and an answer still in flight does not bring it back', async () => {
  const late = deferred<SourcingActivityRow[]>();
  const hook = renderHook(() => useOutreachSource());
  await waitFor(() => expect(hook.result.current.rows).toHaveLength(1));
  mocked.loadSourcingActivity.mockReturnValue(late.promise);
  let pending!: Promise<void>;
  act(() => { pending = refreshOutreach('org-a', { force: true }); });
  act(() => { resetOutreach(); });
  expect(hook.result.current.rows).toBeNull();
  expect(hook.result.current.connection).toBeNull();
  await act(async () => { late.resolve([row({ recruiter_key: 'jb-late' })]); await pending; });
  expect(hook.result.current.rows).toBeNull();
});

it('reads nothing and says unavailable when there is no Supabase', async () => {
  mockSupabase = null;
  const hook = renderHook(() => useOutreach({ kind: 'recent', count: 4 }));
  await act(async () => { await Promise.resolve(); });
  expect(hook.result.current.status.kind).toBe('unavailable');
  expect(hook.result.current.totals).toBeNull();
  expect(mocked.getJuiceboxConnection).not.toHaveBeenCalled();
  expect(mocked.loadSourcingActivity).not.toHaveBeenCalled();
});

it('builds the summary for the master date range from the shared rows', async () => {
  const hook = renderHook(() => useOutreach({ kind: 'range', dateRange: { startDate: new Date('2026-09-14T12:00:00Z'), endDate: new Date('2026-09-20T12:00:00Z') } }));
  await waitFor(() => expect(hook.result.current.status.kind).toBe('ready'));
  expect(hook.result.current.weeks.map(w => w.weekStart)).toEqual(['2026-09-14']);
  expect(hook.result.current.totals?.contacted).toBe(10);
  expect(hook.result.current.scope.narrowedBy).toEqual(['Date range']);
});

it('narrows by a Recruiters selection passed in place of the master filter’s (a report built for an earlier selection)', async () => {
  const window = { kind: 'range' as const, dateRange: { startDate: new Date('2026-09-14T12:00:00Z'), endDate: new Date('2026-09-20T12:00:00Z') } };
  const hook = renderHook(() => useOutreach(window, { recruiterIds: ['someone-else'] }));
  await waitFor(() => expect(hook.result.current.status.kind).toBe('ready'));
  expect(hook.result.current.scope.narrowedBy).toEqual(['Date range', 'Recruiters']);
  // The row belongs to no one selected.
  expect(hook.result.current.totals?.contacted).toBe(0);
  // null = no selection: the master filters' (none here) are not read instead.
  const none = renderHook(() => useOutreach(window, { recruiterIds: null }));
  await waitFor(() => expect(none.result.current.status.kind).toBe('ready'));
  expect(none.result.current.scope.narrowedBy).toEqual(['Date range']);
  expect(none.result.current.totals?.contacted).toBe(10);
});
