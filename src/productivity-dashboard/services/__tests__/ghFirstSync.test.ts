import { elapsedLabel, firstSyncStartedAt, firstTimeForOrg, GH_FIRST_SYNC_EVENT, handOffFirstSync, minutesFromConnectToReady } from '../ghFirstSync';
import { readFirstValueSource, recordFirstValueSource } from '../firstValueSource';
import type { AtsSyncResource } from '../../hooks/useAtsSyncStatus';

const row = (over: Partial<AtsSyncResource> & Pick<AtsSyncResource, 'resource'>): AtsSyncResource => ({
  label: over.resource, status: 'completed', rowsPersisted: 0, pagesFetched: 0, completedAt: null, startedAt: null, mode: 'full', ...over,
});
const at = (iso: string) => new Date(iso);

beforeEach(() => localStorage.clear());

describe('handOffFirstSync', () => {
  it('is taken only when a listener cancels it', () => {
    expect(handOffFirstSync({ orgId: 'o1', warning: null })).toBe(false);
    const seen: unknown[] = [];
    const take = (e: Event) => { seen.push((e as CustomEvent).detail); e.preventDefault(); };
    window.addEventListener(GH_FIRST_SYNC_EVENT, take);
    expect(handOffFirstSync({ orgId: 'o1', warning: 'w' })).toBe(true);
    window.removeEventListener(GH_FIRST_SYNC_EVENT, take);
    expect(seen).toEqual([{ orgId: 'o1', warning: 'w' }]);
  });
});

describe('firstSyncStartedAt', () => {
  it('is the earliest start among first-pass resources', () => {
    expect(firstSyncStartedAt([])).toBeNull();
    expect(firstSyncStartedAt([
      row({ resource: 'jobs', startedAt: at('2026-12-21T10:05:00Z') }),
      row({ resource: 'users', startedAt: at('2026-12-21T10:00:00Z') }),
      row({ resource: 'applications', startedAt: at('2026-12-21T09:00:00Z'), mode: 'delta' }),
      row({ resource: 'offers', startedAt: null }),
    ])).toEqual(at('2026-12-21T10:00:00Z'));
  });
});

describe('elapsedLabel', () => {
  const start = at('2026-12-21T10:00:00Z');
  it.each([
    [0, 'Started under a minute ago'],
    [59_999, 'Started under a minute ago'],
    [60_000, 'Started 1 min ago'],
    [59 * 60_000, 'Started 59 min ago'],
    [60 * 60_000, 'Started 1 h ago'],
    [125 * 60_000, 'Started 2 h 5 min ago'],
  ])('%i ms → %s', (ms, label) => {
    expect(elapsedLabel(start, start.getTime() + ms)).toBe(label);
  });
});

describe('minutesFromConnectToReady', () => {
  const connected = at('2026-12-21T10:00:00Z');
  const ready = [
    row({ resource: 'jobs', completedAt: at('2026-12-21T10:10:00Z') }),
    row({ resource: 'applications', completedAt: at('2026-12-21T10:30:29Z') }),
  ];
  it('is the minutes to the later of jobs and applications finishing', () => {
    expect(minutesFromConnectToReady(ready, connected)).toBe(30);
  });
  it('is unknown without the connection time, before both finish, after a delta pass, or before the connection', () => {
    expect(minutesFromConnectToReady(ready, null)).toBeNull();
    expect(minutesFromConnectToReady([ready[0]], connected)).toBeNull();
    expect(minutesFromConnectToReady([ready[0], { ...ready[1], status: 'paused' }], connected)).toBeNull();
    expect(minutesFromConnectToReady([ready[0], { ...ready[1], mode: 'delta' }], connected)).toBeNull();
    expect(minutesFromConnectToReady(ready, at('2026-12-21T11:00:00Z'))).toBeNull();
  });
});

describe('firstTimeForOrg', () => {
  it('answers true once per key and workspace', () => {
    expect(firstTimeForOrg('k', 'o1')).toBe(true);
    expect(firstTimeForOrg('k', 'o1')).toBe(false);
    expect(firstTimeForOrg('k', 'o2')).toBe(true);
    expect(firstTimeForOrg('other', 'o1')).toBe(true);
  });
  it('answers true when the browser keeps nothing', () => {
    const spy = jest.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked'); });
    expect(firstTimeForOrg('k', 'o1')).toBe(true);
    expect(firstTimeForOrg('k', 'o1')).toBe(true);
    spy.mockRestore();
  });
});

describe('first value source', () => {
  it('keeps the first tag a workspace gets', () => {
    expect(readFirstValueSource('o1')).toBeNull();
    recordFirstValueSource('o1', 'gh');
    recordFirstValueSource('o1', 'csv');
    expect(readFirstValueSource('o1')).toBe('gh');
    expect(readFirstValueSource('o2')).toBeNull();
  });
  it('reads nothing it did not write', () => {
    localStorage.setItem('platovue_first_value_source:o1', 'something');
    expect(readFirstValueSource('o1')).toBeNull();
  });
});
