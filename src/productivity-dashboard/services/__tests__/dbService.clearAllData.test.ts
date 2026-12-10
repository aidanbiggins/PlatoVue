/**
 * clearAllData — tests for the chunked Edge Function + batched REST fallback.
 *
 * Strategy 1: Chunked Edge Function (one batch per call, loop until done)
 * Strategy 2: Batched REST DELETE (fallback when Edge Function unavailable)
 */

import { clearAllData } from '../dbService';

const mockAuthGetSession = jest.fn();
const mockAuthRefreshSession = jest.fn();
const mockFrom = jest.fn();
const mockInvalidateCache = jest.fn();

jest.mock('../../../lib/supabase', () => {
  const mockClient = {
    auth: {
      getSession: (...args: any[]) => mockAuthGetSession(...args),
      refreshSession: (...args: any[]) => mockAuthRefreshSession(...args),
    },
    from: (...args: any[]) => mockFrom(...args),
  };

  return {
    __esModule: true,
    default: mockClient,
    supabase: mockClient,
    getSupabaseClient: () => mockClient,
  };
});

jest.mock('../dataCache', () => ({
  getCachedData: jest.fn(),
  setCachedData: jest.fn(),
  invalidateCache: (...args: any[]) => mockInvalidateCache(...args),
}));

// Helper: build a mock for from() that supports both batch-select and verify-count patterns
function buildFromMock(opts: {
  /** rows returned on first batch-select per table, empty on subsequent */
  batchRows?: Record<string, any[]>;
  /** count returned by verification query (0 = success) */
  verifyCount?: number;
  /** error returned by delete */
  deleteError?: any;
} = {}) {
  const { batchRows = {}, verifyCount = 0, deleteError = null } = opts;
  const selectCounts: Record<string, number> = {};

  return (table: string) => ({
    select: (col: string, selectOpts?: any) => {
      // Verification count query: select(pk, { count: 'exact', head: true })
      if (selectOpts?.count === 'exact') {
        return {
          eq: () => Promise.resolve({ count: verifyCount, error: null }),
        };
      }
      // Batch select: select(pk).eq().limit()
      return {
        eq: () => ({
          limit: async () => {
            selectCounts[table] = (selectCounts[table] || 0) + 1;
            const pk = { events: 'event_id', candidates: 'candidate_id', requisitions: 'req_id', users: 'user_id' }[table] || 'id';
            // First call returns batchRows, subsequent calls return empty
            if (selectCounts[table] === 1 && batchRows[table]) {
              return { data: batchRows[table].map(id => ({ [pk]: id })), error: null };
            }
            return { data: [], error: null };
          },
        }),
      };
    },
    delete: () => ({
      eq: () => ({ in: async () => ({ error: deleteError }) }),
      in: async () => ({ error: deleteError }),
    }),
  });
}

describe('clearAllData', () => {
  const originalSupabaseUrl = process.env.REACT_APP_SUPABASE_URL;
  const mockFetch = jest.fn();

  beforeAll(() => {
    (global as any).fetch = mockFetch;
  });

  afterAll(() => {
    process.env.REACT_APP_SUPABASE_URL = originalSupabaseUrl;
  });

  beforeEach(() => {
    jest.clearAllMocks();
    process.env.REACT_APP_SUPABASE_URL = 'https://YOUR_PROJECT_REF.supabase.co';
    mockInvalidateCache.mockResolvedValue(undefined);
    mockAuthRefreshSession.mockResolvedValue({
      data: { session: { access_token: 'test-token' } },
    });
    mockAuthGetSession.mockResolvedValue({
      data: { session: { access_token: 'test-token' } },
    });
  });

  // ---- Strategy 1: Chunked Edge Function ----

  it('clears all tables via chunked Edge Function calls', async () => {
    const callsByTable: Record<string, number> = {};
    mockFetch.mockImplementation(async (_url: string, init: any) => {
      const body = JSON.parse(init.body);
      const table = body.table;

      if (body.batch_size === 0) {
        return { ok: true, json: async () => ({ table: 'users', deleted: 0, remaining: 0 }) };
      }

      callsByTable[table] = (callsByTable[table] || 0) + 1;
      const callNum = callsByTable[table];

      if (callNum <= 2) {
        return { ok: true, json: async () => ({ table, deleted: 5000, remaining: (2 - callNum) * 5000 }) };
      }
      return { ok: true, json: async () => ({ table, deleted: 0, remaining: 0 }) };
    });

    // The edge-function path needs a session token (resetMocks clears the
    // auth mocks) and still verifies each table with a head-count select.
    // The edge-function path also needs the project URL and key, which Jest
    // does not load from .env.local.
    process.env.REACT_APP_SUPABASE_URL = 'https://test.supabase.co';
    process.env.REACT_APP_SUPABASE_ANON_KEY = 'test-anon-key';
    mockFrom.mockImplementation(buildFromMock({ verifyCount: 0 }));

    const onProgress = jest.fn();
    await clearAllData('org-1', onProgress);

    expect(mockFetch).toHaveBeenCalled();
    const completeCalls = onProgress.mock.calls.filter(
      ([p]: [any]) => p.status === 'complete'
    );
    expect(completeCalls).toHaveLength(4);
    expect(completeCalls[3][0]).toEqual(
      expect.objectContaining({ step: 4, table: 'users', status: 'complete' })
    );
  });

  // ---- Strategy 2: Batched REST fallback ----

  it('falls back to batched REST delete when Edge Function is unreachable', async () => {
    mockFetch.mockRejectedValue(new Error('Edge Function unavailable'));
    mockFrom.mockImplementation(buildFromMock({
      batchRows: { events: ['e1'], candidates: ['c1'], requisitions: ['r1'], users: ['u1'] },
      verifyCount: 0, // Verification passes — 0 remaining
    }));

    const onProgress = jest.fn();
    await clearAllData('org-1', onProgress);

    expect(mockFrom).toHaveBeenCalledWith('events');
    expect(mockFrom).toHaveBeenCalledWith('candidates');
    expect(mockFrom).toHaveBeenCalledWith('requisitions');
    expect(mockFrom).toHaveBeenCalledWith('users');

    const completeCalls = onProgress.mock.calls.filter(
      ([p]: [any]) => p.status === 'complete'
    );
    expect(completeCalls).toHaveLength(4);
  });

  // ---- Verification: false success detection ----

  it('throws when rows remain after delete (RLS blocking writes)', async () => {
    mockFetch.mockRejectedValue(new Error('Edge Function unavailable'));
    mockFrom.mockImplementation(buildFromMock({
      batchRows: { events: ['e1', 'e2'] },
      verifyCount: 200000, // Rows still there after "delete"
    }));

    await expect(clearAllData('org-1')).rejects.toThrow(
      /200000 rows remain in events after delete/
    );
  });

  it('invalidates cache before any delete', async () => {
    mockFetch.mockRejectedValue(new Error('Edge Function unavailable'));
    mockFrom.mockImplementation(buildFromMock());

    await clearAllData('org-1');
    expect(mockInvalidateCache).toHaveBeenCalledWith('org-1');
  });

  it('rejects without orgId', async () => {
    await expect(clearAllData(null)).rejects.toThrow('orgId is required');
  });

  it('reports per-table progress with rowsDeleted during batched fallback', async () => {
    mockFetch.mockRejectedValue(new Error('Edge Function unavailable'));
    mockFrom.mockImplementation(buildFromMock({
      batchRows: { events: ['e1', 'e2'] },
      verifyCount: 0,
    }));

    const onProgress = jest.fn();
    await clearAllData('org-1', onProgress);

    const eventsProgress = onProgress.mock.calls.filter(
      ([p]: [any]) => p.table === 'events' && p.status === 'deleting' && p.rowsDeleted > 0
    );
    expect(eventsProgress.length).toBeGreaterThan(0);
  });
});
