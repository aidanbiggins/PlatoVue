/**
 * The browser's only path to a candidate name: memory-only, batched by the
 * function's bound, emptied the moment the server says no.
 */
import {
  clearCandidateNames,
  ingestCandidateNames,
  onCandidateNamesDenied,
  organizationHasCandidateNames,
  peekCandidateNames,
  prefetchCandidateNames,
  resolveCandidateNames,
  NAME_TTL_MS,
  RESOLVE_BATCH_SIZE,
} from '../candidateNamesService';
const mockGetSession = jest.fn();
const mockRpc = jest.fn();

jest.mock('../../../lib/supabase', () => ({
  supabase: { auth: { getSession: (...a: unknown[]) => mockGetSession(...a) }, rpc: (...a: unknown[]) => mockRpc(...a) },
}));


const ORG = '10000000-0000-0000-0000-000000000001';
const CANARY = 'Zelda Fixture-Private';
const fetchMock = jest.fn();

function respond(status: number, body: unknown) {
  return Promise.resolve({ status, json: () => Promise.resolve(body) });
}

let setItemSpy: jest.SpyInstance;
let sessionSetItemSpy: jest.SpyInstance;

beforeEach(() => {
  clearCandidateNames();
  onCandidateNamesDenied(null);
  process.env.REACT_APP_SUPABASE_URL = 'https://example.supabase.co';
  process.env.REACT_APP_SUPABASE_ANON_KEY = 'anon';
  mockGetSession.mockResolvedValue({ data: { session: { access_token: 'jwt' } } });
  mockRpc.mockResolvedValue({ data: true, error: null });
  fetchMock.mockReset();
  (global as any).fetch = fetchMock;
  setItemSpy = jest.spyOn(Storage.prototype, 'setItem');
  sessionSetItemSpy = jest.spyOn(window.sessionStorage.__proto__, 'setItem');
});

afterEach(() => {
  setItemSpy.mockRestore();
  sessionSetItemSpy.mockRestore();
});

describe('resolveCandidateNames', () => {
  it('remembers resolved names in memory, asks again for ids without one, and writes nothing to storage', async () => {
    fetchMock.mockImplementation(() => respond(200, { names: { 'gh-app-1': CANARY }, missing: ['gh-app-2'] }));
    const first = await resolveCandidateNames(ORG, ['gh-app-1', 'gh-app-2', 'gh-app-1']);
    expect(first.status).toBe('ok');
    expect(first.names.get('gh-app-1')).toBe(CANARY);
    expect(first.names.has('gh-app-2')).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body).toEqual({ action: 'resolve', organization_id: ORG, candidate_ids: ['gh-app-1', 'gh-app-2'] });
    expect(fetchMock.mock.calls[0][1].headers.Authorization).toBe('Bearer jwt');

    // The resolved id comes from memory; the id without a name is asked again
    // (names arrive as ingestion runs), and this time the store has it.
    fetchMock.mockImplementationOnce(() => respond(200, { names: { 'gh-app-2': 'Newly Stored' }, missing: [] }));
    const second = await resolveCandidateNames(ORG, ['gh-app-1', 'gh-app-2']);
    expect(second.names.get('gh-app-1')).toBe(CANARY);
    expect(second.names.get('gh-app-2')).toBe('Newly Stored');
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(JSON.parse(fetchMock.mock.calls[1][1].body).candidate_ids).toEqual(['gh-app-2']);

    expect(setItemSpy).not.toHaveBeenCalled();
    expect(sessionSetItemSpy).not.toHaveBeenCalled();
    expect(JSON.stringify(localStorage)).not.toContain(CANARY);
  });

  it('splits requests at the function bound and de-duplicates ids', async () => {
    fetchMock.mockImplementation((_url: string, init: { body: string }) => {
      const ids: string[] = JSON.parse(init.body).candidate_ids;
      return respond(200, { names: Object.fromEntries(ids.map((id) => [id, `Name ${id}`])), missing: [] });
    });
    const ids = Array.from({ length: RESOLVE_BATCH_SIZE + 5 }, (_, i) => `id-${i}`);
    const result = await resolveCandidateNames(ORG, [...ids, ...ids]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).candidate_ids).toHaveLength(RESOLVE_BATCH_SIZE);
    expect(result.names.size).toBe(RESOLVE_BATCH_SIZE + 5);
  });

  it('asks nothing when the asker has already gone', async () => {
    const controller = new AbortController();
    controller.abort();
    const result = await resolveCandidateNames(ORG, ['gh-app-1'], controller.signal);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(result.names.size).toBe(0);
  });

  it('stops before the next batch once the asker goes', async () => {
    const controller = new AbortController();
    fetchMock.mockImplementation((_url: string, init: { body: string }) => {
      const ids: string[] = JSON.parse(init.body).candidate_ids;
      // The drawer closes while the first batch is answering.
      controller.abort();
      return respond(200, { names: Object.fromEntries(ids.map((id) => [id, `Name ${id}`])), missing: [] });
    });
    const ids = Array.from({ length: RESOLVE_BATCH_SIZE * 2 + 1 }, (_, i) => `id-${i}`);
    const result = await resolveCandidateNames(ORG, ids, controller.signal);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(result.names.size).toBe(0);
  });

  it('forgets every name on a 403 and tells the listener so permissions are re-read', async () => {
    fetchMock.mockImplementationOnce(() => respond(200, { names: { 'gh-app-1': CANARY }, missing: [] }));
    await resolveCandidateNames(ORG, ['gh-app-1']);
    const denied = jest.fn();
    onCandidateNamesDenied(denied);
    fetchMock.mockImplementationOnce(() => respond(403, { error: 'no_permission' }));
    const result = await resolveCandidateNames(ORG, ['gh-app-9']);
    expect(result.status).toBe('denied');
    expect(result.names.size).toBe(0);
    expect(denied).toHaveBeenCalledTimes(1);
    fetchMock.mockImplementationOnce(() => respond(200, { names: {}, missing: ['gh-app-1'] }));
    const after = await resolveCandidateNames(ORG, ['gh-app-1']);
    expect(after.names.has('gh-app-1')).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('reports unavailable when the call fails and keeps what it already knew', async () => {
    fetchMock.mockImplementationOnce(() => respond(200, { names: { 'gh-app-1': CANARY }, missing: [] }));
    await resolveCandidateNames(ORG, ['gh-app-1']);
    fetchMock.mockImplementationOnce(() => Promise.reject(new Error('network')));
    const result = await resolveCandidateNames(ORG, ['gh-app-1', 'gh-app-2']);
    expect(result.status).toBe('unavailable');
    expect(result.names.get('gh-app-1')).toBe(CANARY);
  });

  it('never calls the server without a session', async () => {
    mockGetSession.mockResolvedValue({ data: { session: null } });
    const result = await resolveCandidateNames(ORG, ['gh-app-1']);
    expect(result.status).toBe('unavailable');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('clearCandidateNames empties memory for the organization', async () => {
    fetchMock.mockImplementation(() => respond(200, { names: { 'gh-app-1': CANARY }, missing: [] }));
    await resolveCandidateNames(ORG, ['gh-app-1']);
    clearCandidateNames(ORG);
    await resolveCandidateNames(ORG, ['gh-app-1']);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

describe('peek and prefetch', () => {
  it('peek returns only names already resolved, without a request', async () => {
    expect(peekCandidateNames(ORG, ['gh-app-1']).size).toBe(0);
    fetchMock.mockImplementation(() => respond(200, { names: { 'gh-app-1': CANARY }, missing: ['gh-app-2'] }));
    await resolveCandidateNames(ORG, ['gh-app-1', 'gh-app-2']);
    const peeked = peekCandidateNames(ORG, ['gh-app-1', 'gh-app-2']);
    expect([...peeked]).toEqual([['gh-app-1', CANARY]]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('prefetch warms memory for ids not yet resolved and skips the rest', async () => {
    fetchMock.mockImplementation((_url: string, init: { body: string }) => {
      const ids: string[] = JSON.parse(init.body).candidate_ids;
      return respond(200, { names: Object.fromEntries(ids.map((id) => [id, `Name ${id}`])), missing: [] });
    });
    await resolveCandidateNames(ORG, ['gh-app-1']);
    prefetchCandidateNames(ORG, ['gh-app-1', 'gh-app-2', 'gh-app-2']);
    await new Promise((r) => setTimeout(r, 0));
    await new Promise((r) => setTimeout(r, 0));
    expect(JSON.parse(fetchMock.mock.calls[1][1].body).candidate_ids).toEqual(['gh-app-2']);
    expect(peekCandidateNames(ORG, ['gh-app-2']).get('gh-app-2')).toBe('Name gh-app-2');
  });
});

describe('organizationHasCandidateNames', () => {
  it('asks the membership-scoped RPC once and remembers the answer', async () => {
    expect(await organizationHasCandidateNames(ORG)).toBe(true);
    expect(await organizationHasCandidateNames(ORG)).toBe(true);
    expect(mockRpc).toHaveBeenCalledTimes(1);
    expect(mockRpc).toHaveBeenCalledWith('org_has_candidate_names', { p_org: ORG });
  });
});

describe('ingestCandidateNames', () => {
  it('posts in chunks of 2,000 and sums the counts', async () => {
    fetchMock.mockImplementation((_url: string, init: { body: string }) => {
      const entries = JSON.parse(init.body).entries;
      return respond(200, { stored: entries.length - 1, skipped: { unchanged: 1 } });
    });
    const entries = Array.from({ length: 2001 }, (_, i) => ({ candidate_id: `c${i}`, name: `Person ${i}` }));
    const outcome = await ingestCandidateNames(ORG, entries);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(outcome).toEqual({ stored: 1999, skipped: 2, failed: 0 });
    expect(setItemSpy).not.toHaveBeenCalled();
  });

  it('counts a refused chunk as failed rather than lost silently', async () => {
    fetchMock.mockImplementation(() => respond(403, { error: 'not_admin' }));
    const outcome = await ingestCandidateNames(ORG, [{ candidate_id: 'c1', name: 'A B' }]);
    expect(outcome).toEqual({ stored: 0, skipped: 0, failed: 1 });
  });
});

describe('revocation (adversarial review 2026-09-23, CN4)', () => {
  it('an answer that arrives after a clear never lands in memory', async () => {
    let release: (value: unknown) => void = () => undefined;
    fetchMock.mockImplementationOnce(() => new Promise((resolve) => { release = resolve; }));
    const pending = resolveCandidateNames(ORG, ['gh-app-1']);
    await new Promise((resolve) => setTimeout(resolve, 0));
    clearCandidateNames();
    mockGetSession.mockResolvedValue({ data: { session: null } });
    release({ status: 200, json: () => Promise.resolve({ names: { 'gh-app-1': CANARY } }) });
    const late = await pending;
    expect(late.names.size).toBe(0);
    expect(peekCandidateNames(ORG, ['gh-app-1']).size).toBe(0);
  });

  it('a clear aborts the request in flight', async () => {
    let signal: AbortSignal | undefined;
    fetchMock.mockImplementationOnce((_url: string, init: { signal: AbortSignal }) => {
      signal = init.signal;
      return new Promise(() => undefined);
    });
    void resolveCandidateNames(ORG, ['gh-app-1']);
    await new Promise((resolve) => setTimeout(resolve, 0));
    clearCandidateNames();
    expect(signal?.aborted).toBe(true);
  });

  it('memory serves a name for NAME_TTL_MS at most; after that the server is asked, and a denial empties it', async () => {
    const now = jest.spyOn(Date, 'now').mockReturnValue(1_000_000);
    try {
      fetchMock.mockImplementationOnce(() => respond(200, { names: { 'gh-app-1': CANARY } }));
      await resolveCandidateNames(ORG, ['gh-app-1']);
      now.mockReturnValue(1_000_000 + NAME_TTL_MS - 1);
      expect((await resolveCandidateNames(ORG, ['gh-app-1'])).names.get('gh-app-1')).toBe(CANARY);
      expect(fetchMock).toHaveBeenCalledTimes(1);

      now.mockReturnValue(1_000_000 + NAME_TTL_MS);
      expect(peekCandidateNames(ORG, ['gh-app-1']).size).toBe(0);
      fetchMock.mockImplementationOnce(() => respond(403, { error: 'forbidden' }));
      const denied = await resolveCandidateNames(ORG, ['gh-app-1']);
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(denied.status).toBe('denied');
      expect(denied.names.size).toBe(0);
    } finally {
      now.mockRestore();
    }
  });

  it('a person the server no longer names is dropped from memory', async () => {
    const now = jest.spyOn(Date, 'now').mockReturnValue(2_000_000);
    try {
      fetchMock.mockImplementationOnce(() => respond(200, { names: { 'gh-app-1': CANARY } }));
      await resolveCandidateNames(ORG, ['gh-app-1']);
      now.mockReturnValue(2_000_000 + NAME_TTL_MS);
      fetchMock.mockImplementationOnce(() => respond(200, { names: {}, missing: ['gh-app-1'] }));
      const again = await resolveCandidateNames(ORG, ['gh-app-1']);
      expect(again.names.size).toBe(0);
      now.mockReturnValue(2_000_000 + NAME_TTL_MS + 1);
      expect(peekCandidateNames(ORG, ['gh-app-1']).size).toBe(0);
    } finally {
      now.mockRestore();
    }
  });
});
