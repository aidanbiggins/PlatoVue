/**
 * The Greenhouse waiting screen (plan item 2, slice 5): how long the first
 * pull has been running (elapsed only), the once-per-workspace events, the
 * first-value source tag when the dashboard opens, and the first pull it
 * starts when Connect Greenhouse hands it over.
 */
import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { GreenhouseOnboardingScreen } from '../GreenhouseOnboardingScreen';
import type { AtsSyncResource, AtsSyncStatus } from '../../../hooks/useAtsSyncStatus';
import { trackEvent } from '../../../services/analyticsService';
import { readFirstValueSource } from '../../../services/firstValueSource';

// The connection time the screen reads (gh_integrations.created_at), on
// globalThis so CRA's resetMocks cannot clear it.
function mockConnection(): { createdAt: string | null } {
  const g = globalThis as unknown as { __ghConnection?: { createdAt: string | null } };
  if (!g.__ghConnection) g.__ghConnection = { createdAt: null };
  return g.__ghConnection;
}
jest.mock('../../../../lib/supabase', () => {
  const builder = (table: string) => {
    const api: Record<string, unknown> = {
      select: () => api,
      eq: () => api,
      maybeSingle: () => Promise.resolve({ data: table === 'gh_integrations' && mockConnection().createdAt ? { created_at: mockConnection().createdAt } : null, error: null }),
      then: (ok: (v: unknown) => unknown) => Promise.resolve({ count: 0, error: null }).then(ok),
    };
    return api;
  };
  return { supabase: { from: (table: string) => builder(table) } };
});
const mockRunBackfill = jest.fn();
jest.mock('../../../services/greenhouseBackfillClient', () => ({ runBackfillLoop: (...a: unknown[]) => mockRunBackfill(...a) }));
jest.mock('../../../services/dataCache', () => ({ invalidateCache: () => Promise.resolve() }));
jest.mock('../../../services/analyticsService', () => ({ trackEvent: jest.fn() }));

const at = (iso: string) => new Date(iso);
const resource = (over: Partial<AtsSyncResource> & Pick<AtsSyncResource, 'resource'>): AtsSyncResource => ({
  label: over.resource, status: 'running', rowsPersisted: 0, pagesFetched: 0, completedAt: null, startedAt: null, mode: 'full', ...over,
});
const status = (resources: AtsSyncResource[], over: Partial<AtsSyncStatus> = {}): AtsSyncStatus => ({
  connected: resources.length > 0, inProgress: false, active: null, lastCompletedAt: null, newDataSince: () => false, resources, lastError: null, ...over,
});
const SYNCING = [
  resource({ resource: 'users', status: 'completed', startedAt: at('2026-12-21T10:00:00Z'), completedAt: at('2026-12-21T10:01:00Z'), rowsPersisted: 12 }),
  resource({ resource: 'jobs', status: 'paused', startedAt: at('2026-12-21T10:01:00Z'), rowsPersisted: 40 }),
];
const READY = [
  resource({ resource: 'users', status: 'completed', startedAt: at('2026-12-21T10:00:00Z'), completedAt: at('2026-12-21T10:01:00Z') }),
  resource({ resource: 'jobs', status: 'completed', startedAt: at('2026-12-21T10:01:00Z'), completedAt: at('2026-12-21T10:05:00Z') }),
  resource({ resource: 'applications', status: 'completed', startedAt: at('2026-12-21T10:05:00Z'), completedAt: at('2026-12-21T10:42:00Z') }),
];

function renderScreen(props: Partial<React.ComponentProps<typeof GreenhouseOnboardingScreen>> = {}) {
  const onLoadData = jest.fn();
  const utils = render(
    <GreenhouseOnboardingScreen
      sync={status(SYNCING)}
      orgId="org-1"
      onLoadData={onLoadData}
      loading={false}
      onOpenSettings={jest.fn()}
      {...props}
    />,
  );
  return { ...utils, onLoadData };
}
const calls = (name: string) => (trackEvent as jest.Mock).mock.calls.filter(([event]) => event === name);

beforeEach(() => {
  localStorage.clear();
  mockConnection().createdAt = '2026-12-21T09:58:00Z';
  mockRunBackfill.mockResolvedValue({ ok: true, passes: 1, lastReport: {} });
});
afterEach(() => {
  jest.useRealTimers();
});

describe('time since the first pull started', () => {
  it('shows the elapsed time from the earliest start, and keeps counting', async () => {
    jest.useFakeTimers();
    jest.setSystemTime(at('2026-12-21T10:12:30Z'));
    renderScreen();
    expect(screen.getByTestId('gh-first-sync-elapsed').textContent).toBe('Started 12 min ago');
    act(() => { jest.advanceTimersByTime(60_000); });
    expect(screen.getByTestId('gh-first-sync-elapsed').textContent).toBe('Started 13 min ago');
  });

  it('says hours past the hour, and under a minute at the start', () => {
    jest.useFakeTimers();
    jest.setSystemTime(at('2026-12-21T11:07:00Z'));
    const { unmount } = renderScreen();
    expect(screen.getByTestId('gh-first-sync-elapsed').textContent).toBe('Started 1 h 7 min ago');
    unmount();
    jest.setSystemTime(at('2026-12-21T10:00:20Z'));
    renderScreen();
    expect(screen.getByTestId('gh-first-sync-elapsed').textContent).toBe('Started under a minute ago');
  });

  it('shows nothing before a resource has started, once everything is in, or from a delta pass', () => {
    const { rerender } = renderScreen({ sync: status([]) });
    expect(screen.queryByTestId('gh-first-sync-elapsed')).toBeNull();
    const delta = [resource({ resource: 'jobs', status: 'running', mode: 'delta', startedAt: at('2026-12-21T10:00:00Z') })];
    rerender(<GreenhouseOnboardingScreen sync={status(delta)} orgId="org-1" onLoadData={jest.fn()} loading onOpenSettings={jest.fn()} />);
    expect(screen.queryByTestId('gh-first-sync-elapsed')).toBeNull();
    const allIn = ['users', 'jobs', 'applications', 'scheduled_interviews', 'scorecards', 'offers'].map((r) =>
      resource({ resource: r as AtsSyncResource['resource'], status: 'completed', startedAt: at('2026-12-21T10:00:00Z'), completedAt: at('2026-12-21T10:30:00Z') }));
    rerender(<GreenhouseOnboardingScreen sync={status(allIn)} orgId="org-1" onLoadData={jest.fn()} loading onOpenSettings={jest.fn()} />);
    expect(screen.queryByTestId('gh-first-sync-elapsed')).toBeNull();
  });
});

describe('events', () => {
  it('records gh_first_sync_shown once per workspace', () => {
    const first = renderScreen();
    first.unmount();
    renderScreen();
    expect(calls('gh_first_sync_shown')).toEqual([['gh_first_sync_shown']]);
    renderScreen({ orgId: 'org-2' });
    expect(calls('gh_first_sync_shown')).toHaveLength(2);
  });

  it('records gh_first_sync_ready once, with the minutes from the connection to jobs and applications being in', async () => {
    const { unmount } = renderScreen({ sync: status(READY), loading: true });
    await waitFor(() => expect(calls('gh_first_sync_ready')).toEqual([['gh_first_sync_ready', { minutes_since_connect: 44 }]]));
    unmount();
    renderScreen({ sync: status(READY), loading: true });
    await act(async () => { await Promise.resolve(); });
    expect(calls('gh_first_sync_ready')).toHaveLength(1);
  });

  it('does not record ready while applications are still paging', async () => {
    renderScreen({ sync: status(SYNCING) });
    await act(async () => { await Promise.resolve(); });
    expect(calls('gh_first_sync_ready')).toEqual([]);
  });

  it('records ready with no minutes when the first completion is not known', async () => {
    const delta = READY.map((r) => (r.resource === 'applications' ? { ...r, mode: 'delta' as const } : r));
    renderScreen({ sync: status(delta), loading: true });
    await waitFor(() => expect(calls('gh_first_sync_ready')).toEqual([['gh_first_sync_ready', { minutes_since_connect: null }]]));
  });

  it('records ready with no minutes when the connection time cannot be read', async () => {
    mockConnection().createdAt = null;
    renderScreen({ sync: status(READY), loading: true });
    await waitFor(() => expect(calls('gh_first_sync_ready')).toEqual([['gh_first_sync_ready', { minutes_since_connect: null }]]));
  });

  it('never puts a name, an address or an error message into the events', async () => {
    renderScreen({ sync: status(READY, { lastError: 'Harvest said no for jane@example.com' }), loading: true, connectWarning: 'Connected, but Greenhouse returned no offers.' });
    await waitFor(() => expect(calls('gh_first_sync_ready')).toHaveLength(1));
    expect(JSON.stringify((trackEvent as jest.Mock).mock.calls)).not.toMatch(/example\.com|Harvest|offers/);
  });
});

describe('opening the dashboard', () => {
  it('tags the first value as Greenhouse when it opens on its own', async () => {
    const { onLoadData } = renderScreen({ sync: status(READY) });
    await waitFor(() => expect(onLoadData).toHaveBeenCalledTimes(1));
    expect(readFirstValueSource('org-1')).toBe('gh');
  });

  it('tags it when Open dashboard is pressed', () => {
    const { onLoadData } = renderScreen({ sync: status(READY), loading: false, loadError: 'The load failed' });
    expect(onLoadData).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Open dashboard' }));
    expect(onLoadData).toHaveBeenCalledTimes(1);
    expect(readFirstValueSource('org-1')).toBe('gh');
  });

  it('leaves the source untagged while it waits', () => {
    renderScreen();
    expect(readFirstValueSource('org-1')).toBeNull();
  });
});

describe('the hand-off from Connect Greenhouse', () => {
  it('starts the first pull once when handed over, and shows the connect warning', async () => {
    const { rerender } = renderScreen({ sync: status([]), autoStart: true, connectWarning: 'Connected, but Greenhouse returned no offers.' });
    await waitFor(() => expect(mockRunBackfill).toHaveBeenCalledTimes(1));
    expect(mockRunBackfill.mock.calls[0][0]).toBe('org-1');
    expect(screen.getByText('Connected, but Greenhouse returned no offers.')).toBeTruthy();
    rerender(<GreenhouseOnboardingScreen sync={status(SYNCING)} orgId="org-1" onLoadData={jest.fn()} loading={false} onOpenSettings={jest.fn()} autoStart />);
    await act(async () => { await Promise.resolve(); });
    expect(mockRunBackfill).toHaveBeenCalledTimes(1);
  });

  it('does not start a pull on its own otherwise', async () => {
    renderScreen({ sync: status([]) });
    await act(async () => { await Promise.resolve(); });
    expect(mockRunBackfill).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Start sync' })).toBeTruthy();
  });
});
