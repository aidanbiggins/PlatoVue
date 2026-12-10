/**
 * configService.saveOrgConfig — RLS-shaped regression tests.
 *
 * The upsert had no .select(). Postgres refuses a write under RLS by matching
 * zero rows rather than raising, so a blocked save came back `error: null`:
 * saveOrgConfig returned true, the UI said "Settings saved", and the rejected
 * config was written to the localStorage cache — where the next reload picked
 * it up and served it as if the server had accepted it.
 */

import { deleteOrgConfig, loadOrgConfig, saveOrgConfig } from '../configService';
import { DEFAULT_CONFIG } from '../../types/config';

const mockFrom = jest.fn();

jest.mock('../../../lib/supabase', () => {
  const stub = {
    from: (...args: any[]) => (global as any).__mockConfigFrom(...args),
  };
  return {
    __esModule: true,
    default: stub,
    supabase: stub,
    getSupabaseClient: () => stub,
    isLocalhost: false,
    ALLOW_SERVICE_ROLE: false,
  };
});

/** Minimal PostgREST builder double: chainable, awaits to `result`. */
function builder(result: any) {
  const b: any = {
    upsert: jest.fn(() => b),
    delete: jest.fn(() => b),
    select: jest.fn(() => b),
    eq: jest.fn(() => b),
    maybeSingle: jest.fn(() => Promise.resolve(result)),
    then: (resolve: any, reject: any) => Promise.resolve(result).then(resolve, reject),
  };
  return b;
}

const CACHE_KEY = 'productivity_dashboard_config_cache_org-1';

beforeEach(() => {
  (global as any).__mockConfigFrom = mockFrom;
  mockFrom.mockReset();
  localStorage.clear();
});

describe('saveOrgConfig surfaces RLS refusals', () => {
  it('bounds a stalled save and does not cache a late response', async () => {
    jest.useFakeTimers();
    try {
      let resolveRequest!: (value: unknown) => void;
      const pending = new Promise(resolve => { resolveRequest = resolve; });
      mockFrom.mockReturnValue(builder(pending));
      const saving = saveOrgConfig('org-1', DEFAULT_CONFIG);
      jest.advanceTimersByTime(30000);
      expect(await saving).toBe(false);
      resolveRequest({ data: [{ organization_id: 'org-1' }], error: null });
      await Promise.resolve();
      expect(localStorage.getItem(CACHE_KEY)).toBeNull();
      expect(jest.getTimerCount()).toBe(0);
    } finally { jest.useRealTimers(); }
  });

  it('uses the existing cache when loading settings times out', async () => {
    jest.useFakeTimers();
    try {
      localStorage.setItem(CACHE_KEY, JSON.stringify(DEFAULT_CONFIG));
      mockFrom.mockReturnValue(builder(new Promise(() => {})));
      const loading = loadOrgConfig('org-1');
      jest.advanceTimersByTime(30000);
      expect(await loading).toEqual(expect.objectContaining({ version: DEFAULT_CONFIG.version }));
      expect(jest.getTimerCount()).toBe(0);
    } finally { jest.useRealTimers(); }
  });

  it('retains the accepted cached settings after a failed reset', async () => {
    localStorage.setItem(CACHE_KEY, 'accepted-settings');
    mockFrom.mockReturnValue(builder({ error: { message: 'offline' } }));
    expect(await deleteOrgConfig('org-1')).toBe(false);
    expect(localStorage.getItem(CACHE_KEY)).toBe('accepted-settings');
  });

  it('clears the cache after a confirmed reset', async () => {
    localStorage.setItem(CACHE_KEY, 'accepted-settings');
    mockFrom.mockReturnValue(builder({ error: null }));
    expect(await deleteOrgConfig('org-1')).toBe(true);
    expect(localStorage.getItem(CACHE_KEY)).toBeNull();
  });

  it('returns false and writes no cache when the write matches zero rows', async () => {
    const b = builder({ data: [], error: null });
    mockFrom.mockReturnValue(b);

    const ok = await saveOrgConfig('org-1', DEFAULT_CONFIG, 'user-1');

    expect(ok).toBe(false);
    // The refusal is only detectable because the write asks for rows back.
    expect(b.select).toHaveBeenCalledWith('organization_id');
    expect(localStorage.getItem(CACHE_KEY)).toBeNull();
  });

  it('returns false and writes no cache when the write errors', async () => {
    mockFrom.mockReturnValue(builder({ data: null, error: { code: '42501', message: 'permission denied' } }));

    const ok = await saveOrgConfig('org-1', DEFAULT_CONFIG, 'user-1');

    expect(ok).toBe(false);
    expect(localStorage.getItem(CACHE_KEY)).toBeNull();
  });

  it('returns true and caches only after the server returns the affected row', async () => {
    mockFrom.mockReturnValue(builder({ data: [{ organization_id: 'org-1' }], error: null }));

    const ok = await saveOrgConfig('org-1', DEFAULT_CONFIG, 'user-1');

    expect(ok).toBe(true);
    expect(localStorage.getItem(CACHE_KEY)).not.toBeNull();
  });
});
