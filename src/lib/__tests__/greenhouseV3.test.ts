// Harvest v3 client (supabase/functions/_shared/greenhouseV3.ts), run under
// Jest because Deno is not installed in CI. Every network call goes through
// an injected fake fetch; nothing reaches Greenhouse.
import {
  HarvestV3CursorRejected,
  HarvestV3UrlViolation,
  MAX_WAIT_MS,
  TOKEN_EXPIRY_SKEW_MS,
  createV3Session,
  getV3Token,
  harvestV3Fetch,
  loadV3Credentials,
  normalizeSubUserId,
  paginateV3,
  v3CredentialProblem,
  type V3Credentials,
} from '../../../supabase/functions/_shared/greenhouseV3';

const SECRET = 'top-secret-value';
const CREDS: V3Credentials = { clientId: 'client-123', clientSecret: SECRET, subUserId: null };

interface Call { url: string; method: string; headers: Record<string, string>; body?: string; redirect?: string }
type Reply = { status?: number; body?: unknown; headers?: Record<string, string> };

function fakeResponse(reply: Reply) {
  const status = reply.status ?? 200;
  const headers = new Map(Object.entries(reply.headers ?? {}).map(([k, v]) => [k.toLowerCase(), v]));
  return {
    status,
    ok: status >= 200 && status < 300,
    headers: { forEach: (fn: (value: string, key: string) => void) => headers.forEach((value, key) => fn(value, key)) },
    body: null,
    json: async () => {
      if (typeof reply.body === 'string') throw new Error('not json');
      return reply.body;
    },
  } as unknown as Response;
}

/** A fake Greenhouse: token replies and GET replies are queued separately. */
function harness(opts: { tokens?: Reply[]; gets?: Reply[]; start?: number } = {}) {
  const calls: Call[] = [];
  const sleeps: number[] = [];
  let clock = opts.start ?? 1_000_000;
  const tokens = [...(opts.tokens ?? [])];
  const gets = [...(opts.gets ?? [])];
  let minted = 0;
  const session = createV3Session(CREDS, {
    now: () => clock,
    sleep: async (ms) => { sleeps.push(ms); clock += ms; },
    fetchImpl: async (url, init) => {
      calls.push({
        url,
        method: String(init.method),
        headers: init.headers as Record<string, string>,
        body: init.body as string | undefined,
        redirect: init.redirect as string | undefined,
      });
      if (url === 'https://auth.greenhouse.io/token') {
        minted++;
        return fakeResponse(tokens.shift() ?? { body: { token_type: 'Bearer', access_token: `tok-${minted}`, expires_in: 3600 } });
      }
      return fakeResponse(gets.shift() ?? { body: [] });
    },
  });
  return { session, calls, sleeps, advance: (ms: number) => { clock += ms; }, now: () => clock };
}

describe('getV3Token', () => {
  it('mints with client credentials at auth.greenhouse.io and caches until 60 s before expiry', async () => {
    const h = harness();
    expect(await getV3Token(h.session)).toBe('tok-1');
    const [call] = h.calls;
    expect(call.url).toBe('https://auth.greenhouse.io/token');
    expect(call.method).toBe('POST');
    expect(call.redirect).toBe('error');
    expect(call.headers.Authorization).toBe(`Basic ${btoa(`client-123:${SECRET}`)}`);
    expect(call.headers['Content-Type']).toBe('application/x-www-form-urlencoded');
    expect(new URLSearchParams(call.body).get('grant_type')).toBe('client_credentials');
    expect(new URLSearchParams(call.body).has('sub')).toBe(false);

    expect(await getV3Token(h.session)).toBe('tok-1');
    h.advance(3600_000 - TOKEN_EXPIRY_SKEW_MS - 1);
    expect(await getV3Token(h.session)).toBe('tok-1');
    h.advance(1);
    expect(await getV3Token(h.session)).toBe('tok-2');
    expect(h.calls.filter((c) => c.method === 'POST')).toHaveLength(2);
  });

  it('sends sub when the credential acts as one Greenhouse user', async () => {
    const h = harness();
    const session = createV3Session({ ...CREDS, subUserId: '4567' }, { fetchImpl: h.session.fetchImpl, now: h.session.now, sleep: h.session.sleep });
    await getV3Token(session);
    expect(new URLSearchParams(h.calls[0].body).get('sub')).toBe('4567');
  });

  it('reports a rejected credential in plain words, without the response body or the secret', async () => {
    const h = harness({ tokens: [{ status: 401, body: `invalid_client ${SECRET}` }] });
    const error = await getV3Token(h.session).catch((e) => e);
    expect(error.status).toBe(401);
    expect(error.message).toBe('Greenhouse did not accept the client ID and secret.');
    expect(JSON.stringify({ m: error.message, h: error.responseHeaders })).not.toContain(SECRET);
  });

  it('refuses a reply with no access token or a non-bearer token', async () => {
    await expect(getV3Token(harness({ tokens: [{ body: { token_type: 'Bearer' } }] }).session)).rejects.toThrow(/did not return an access token/);
    await expect(getV3Token(harness({ tokens: [{ body: { token_type: 'mac', access_token: 'x' } }] }).session)).rejects.toThrow(/not a bearer token/);
  });

  it('waits out a token-endpoint 429', async () => {
    const h = harness({ tokens: [{ status: 429, headers: { 'Retry-After': '3' } }] });
    expect(await getV3Token(h.session)).toBe('tok-2');
    expect(h.sleeps).toEqual([3000]);
  });
});

describe('harvestV3Fetch', () => {
  it('GETs harvest.greenhouse.io/v3 with the bearer token and the first-page query', async () => {
    const h = harness({ gets: [{ body: [{ id: 1 }], headers: { 'X-RateLimit-Limit': '75', 'X-RateLimit-Remaining': '74' } }] });
    const page = await harvestV3Fetch(h.session, { pathOrUrl: '/v3/users', query: { per_page: 1, skip: undefined } });
    expect(page.rows).toEqual([{ id: 1 }]);
    expect(page.rateLimit).toEqual({ limit: 75, remaining: 74, reset: null });
    const get = h.calls[1];
    expect(get.method).toBe('GET');
    expect(get.redirect).toBe('error');
    expect(get.url).toBe('https://harvest.greenhouse.io/v3/users?per_page=1');
    expect(get.headers.Authorization).toBe('Bearer tok-1');
  });

  it('re-mints once on 401 and retries; a second 401 fails', async () => {
    const h = harness({ gets: [{ status: 401 }, { body: [{ id: 2 }] }] });
    const page = await harvestV3Fetch(h.session, { pathOrUrl: '/v3/users' });
    expect(page.rows).toEqual([{ id: 2 }]);
    expect(h.calls.map((c) => c.method)).toEqual(['POST', 'GET', 'POST', 'GET']);
    expect(h.calls[3].headers.Authorization).toBe('Bearer tok-2');

    const twice = harness({ gets: [{ status: 401 }, { status: 401 }] });
    const error = await harvestV3Fetch(twice.session, { pathOrUrl: '/v3/users' }).catch((e) => e);
    expect(error.status).toBe(401);
    expect(twice.calls.filter((c) => c.method === 'POST')).toHaveLength(2);
  });

  it('honours 429 Retry-After and retries 5xx with backoff', async () => {
    const h = harness({ gets: [{ status: 429, headers: { 'Retry-After': '7' } }, { status: 503 }, { body: [] }] });
    await harvestV3Fetch(h.session, { pathOrUrl: '/v3/users' });
    expect(h.sleeps[0]).toBe(7000);
    expect(h.sleeps[1]).toBeGreaterThanOrEqual(2000);
    expect(h.sleeps[1]).toBeLessThan(2000 + 250);
    expect(h.calls.filter((c) => c.method === 'GET')).toHaveLength(3);
  });

  it('gives up instead of waiting longer than the chunk can afford', async () => {
    const h = harness({ gets: [{ status: 429, headers: { 'Retry-After': String(MAX_WAIT_MS / 1000 + 1) } }] });
    const error = await harvestV3Fetch(h.session, { pathOrUrl: '/v3/users' }).catch((e) => e);
    expect(error.status).toBe(429);
    expect(h.sleeps).toEqual([]);
  });

  it('pauses the next request until X-RateLimit-Reset when the window is used up', async () => {
    // Clock at epoch second 1,000,000; the window resets 5 s later.
    const h = harness({ start: 1_000_000_000, gets: [{ body: [], headers: { 'X-RateLimit-Remaining': '0', 'X-RateLimit-Reset': '1000005' } }, { body: [] }] });
    await harvestV3Fetch(h.session, { pathOrUrl: '/v3/users' });
    expect(h.sleeps).toEqual([]);
    await harvestV3Fetch(h.session, { pathOrUrl: '/v3/users' });
    expect(h.sleeps).toEqual([5000]);
  });

  it('refuses any URL off harvest.greenhouse.io/v3 before sending anything', async () => {
    const h = harness();
    for (const bad of [
      'https://evil.example/v3/users',
      'https://auth.greenhouse.io/v3/users',
      'http://harvest.greenhouse.io/v3/users',
      'https://harvest.greenhouse.io:444/v3/users',
      'https://user:pw@harvest.greenhouse.io/v3/users',
      '/v1/users',
      '/v3/../v1/users',
    ]) {
      await expect(harvestV3Fetch(h.session, { pathOrUrl: bad })).rejects.toBeInstanceOf(HarvestV3UrlViolation);
    }
    expect(h.calls).toHaveLength(0);
  });

  it('rejects a poisoned Link header', async () => {
    for (const link of ['<https://evil.example/v3/users?cursor=x>; rel="next"', '<https://harvest.greenhouse.io/v3/offers?cursor=x>; rel="next"']) {
      const h = harness({ gets: [{ body: [], headers: { Link: link } }] });
      await expect(harvestV3Fetch(h.session, { pathOrUrl: '/v3/users' })).rejects.toBeInstanceOf(HarvestV3UrlViolation);
    }
  });

  it('flags a stored cursor Greenhouse no longer accepts', async () => {
    const h = harness({ gets: [{ status: 422, body: 'bad cursor' }] });
    const error = await harvestV3Fetch(h.session, { pathOrUrl: 'https://harvest.greenhouse.io/v3/users?cursor=old' }).catch((e) => e);
    expect(error).toBeInstanceOf(HarvestV3CursorRejected);
    expect(error.status).toBe(422);
  });

  it('keeps response bodies out of error messages', async () => {
    const h = harness({ gets: [{ status: 403, body: 'private server body' }] });
    const error = await harvestV3Fetch(h.session, { pathOrUrl: '/v3/offers' }).catch((e) => e);
    expect(error.status).toBe(403);
    expect(error.message).not.toContain('private');
    expect(error.message).toContain('/v3/offers');
  });
});

describe('paginateV3', () => {
  it('sends filters on the first request only and follows the cursor exactly', async () => {
    const next = 'https://harvest.greenhouse.io/v3/applications?cursor=abc%3D%3D';
    const h = harness({ gets: [{ body: [{ id: 3 }], headers: { Link: `<${next}>; rel="next"` } }, { body: [{ id: 2 }] }] });
    const rows: unknown[] = [];
    for await (const page of paginateV3(h.session, { pathOrUrl: '/v3/applications', query: { per_page: 500, 'updated_at': 'gte|2026-10-01T00:00:00Z' } })) rows.push(...page.rows);
    expect(rows).toEqual([{ id: 3 }, { id: 2 }]);
    const gets = h.calls.filter((c) => c.method === 'GET').map((c) => c.url);
    expect(gets[0]).toBe('https://harvest.greenhouse.io/v3/applications?per_page=500&updated_at=gte%7C2026-10-01T00%3A00%3A00Z');
    expect(gets[1]).toBe(next);
    expect(h.calls.filter((c) => c.method === 'POST')).toHaveLength(1);
  });
});

describe('credentials', () => {
  function admin(result: { data: unknown; error: unknown }) {
    const seen: Array<[string, unknown]> = [];
    const query = {
      select: () => query,
      eq: (column: string, value: unknown) => { seen.push([column, value]); return query; },
      maybeSingle: async () => result,
    };
    return { client: { from: (table: string) => { expect(table).toBe('gh_integrations'); return query; } }, seen };
  }
  const blob = { ciphertext: 'c', iv: 'i', version: 1 };

  it('decrypts the stored secret for the org', async () => {
    const a = admin({ data: { v3_client_id: 'client-123', encrypted_v3_client_secret: blob, v3_sub_user_id: '42' }, error: null });
    const decrypt = jest.fn(async () => SECRET);
    await expect(loadV3Credentials(a.client, 'org-1', decrypt)).resolves.toEqual({ clientId: 'client-123', clientSecret: SECRET, subUserId: '42' });
    expect(decrypt).toHaveBeenCalledWith(blob);
    expect(a.seen).toEqual([['organization_id', 'org-1']]);
  });

  it('returns null when no v3 credential is stored or the columns do not exist yet', async () => {
    const decrypt = jest.fn(async () => SECRET);
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    await expect(loadV3Credentials(admin({ data: null, error: null }).client, 'org-1', decrypt)).resolves.toBeNull();
    await expect(loadV3Credentials(admin({ data: { v3_client_id: 'x', encrypted_v3_client_secret: null }, error: null }).client, 'org-1', decrypt)).resolves.toBeNull();
    await expect(loadV3Credentials(admin({ data: null, error: { code: '42703', message: 'column does not exist' } }).client, 'org-1', decrypt)).resolves.toBeNull();
    expect(decrypt).not.toHaveBeenCalled();
    warn.mockRestore();
  });

  it('checks entered credentials in plain words', () => {
    expect(v3CredentialProblem({ clientId: 'abc', clientSecret: 'def' })).toBeNull();
    expect(v3CredentialProblem({ clientId: 'abc', clientSecret: 'def', subUserId: '123' })).toBeNull();
    expect(v3CredentialProblem({ clientId: '', clientSecret: 'def' })).toMatch(/Client ID is required/);
    expect(v3CredentialProblem({ clientId: 'a:b', clientSecret: 'def' })).toMatch(/Client ID/);
    expect(v3CredentialProblem({ clientId: 'abc', clientSecret: ' ' })).toMatch(/secret is required/);
    expect(v3CredentialProblem({ clientId: 'abc', clientSecret: 'def', subUserId: 'jane' })).toMatch(/must be a number/);
    expect(normalizeSubUserId(' 42 ')).toBe('42');
    expect(normalizeSubUserId('')).toBeNull();
    expect(normalizeSubUserId(undefined)).toBeNull();
  });
});
