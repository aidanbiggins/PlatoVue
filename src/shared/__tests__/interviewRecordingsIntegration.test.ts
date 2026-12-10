/**
 * @jest-environment node
 *
 * The interview-recordings-integration Edge Function, run whole (its file
 * and the real shared modules, transpiled into a sandbox the way
 * scripts/test-juicebox-integration.js runs juicebox-integration) against a
 * fake BrightHire, a fake Metaview and an in-memory database whose
 * replace_interview_recordings_window behaves as migration 132 says.
 *
 * What it holds (review 2026-12-09): every write a sync makes is bound to
 * the connection it started on; a disconnect or new sign-in mid-sync leaves
 * nothing behind; a token refresh never lands on another connection; a
 * failed lookup holds its window back (never cached, never turning matched
 * rows into no_req); a failed read writes what was read and marks the
 * connection 'error' with a fixed category; no tool text reaches the
 * database, an answer or a log; a new sign-in revokes the grant it replaces
 * and starts with no rows, a failed one marks the revoked connection for
 * sign-in, and an earlier grant left live stays reported; a disconnect
 * removes the rows before it waits on the tool, and says whether the tool
 * revoked; a refused token is refreshed and the sync carries on.
 */
import { webcrypto } from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import * as vm from 'vm';
import * as ts from 'typescript';

const realm = vm.runInThisContext('globalThis') as typeof globalThis;
const root = path.resolve(__dirname, '../../..');
const ORG = 'org-1';
const ADMIN_JWT = 'jwt-admin';
const CRON = 'cron-secret-value';
const APP = 'https://www.platovue.com';
const SUPABASE_URL = 'https://ref.supabase.co';
const DAY = 86400000;
/** Text a tool may echo; it must never be stored, answered or logged. */
const LEAK = 'Avery Candidate';

type Row = Record<string, any>;

// ---- In-memory database ---------------------------------------------------------

function makeDb() {
  const tables: Record<string, Row[]> = {
    organization_members: [{ user_id: 'u-admin', organization_id: ORG, role: 'admin' }],
    super_admins: [],
    interview_recording_oauth_clients: [],
    interview_recording_oauth_states: [],
    interview_recording_integrations: [],
    interview_recordings: [],
    users: [{ user_id: 'gh-hm-10', organization_id: ORG, name: 'Dana Reyes', email: null }],
    requisitions: [{ req_id: 'req-1', organization_id: ORG, req_number: 'JR900003' }],
    candidates: [{ candidate_id: 'gh-app-1', organization_id: ORG, req_id: 'req-1' }],
    events: [],
  };
  const hooks: { beforeRpc?: () => Promise<void> } = {};
  const get = (row: Row, field: string) => {
    const [col, key] = field.split('->>');
    return key === undefined ? row[col] : row[col]?.[key];
  };
  function from(table: string) {
    if (!tables[table]) throw new Error(`unexpected table ${table}`);
    const filters: Array<(row: Row) => boolean> = [];
    let op = 'select';
    let payload: any = null;
    const q: any = {
      select() { return q; },
      eq(field: string, value: unknown) { filters.push(row => get(row, field) === value); return q; },
      neq(field: string, value: unknown) { filters.push(row => get(row, field) !== value); return q; },
      lt(field: string, value: string) { filters.push(row => row[field] != null && row[field] < value); return q; },
      gt(field: string, value: string) { filters.push(row => row[field] != null && row[field] > value); return q; },
      gte(field: string, value: string) { filters.push(row => row[field] >= value); return q; },
      lte(field: string, value: string) { filters.push(row => row[field] <= value); return q; },
      in(field: string, values: unknown[]) { filters.push(row => values.includes(row[field])); return q; },
      not(field: string) { filters.push(row => row[field] != null); return q; },
      is(field: string, value: unknown) { filters.push(row => (value === null ? row[field] == null : row[field] === value)); return q; },
      // PostgREST's or=(a.op.v,b.op."v"), enough for the lease claim.
      or(expr: string) {
        const parts = expr.split(/,(?=[a-z_]+\.)/).map(p => { const m = p.match(/^([a-z_]+)\.([a-z]+)\.(.*)$/)!; return [m[1], m[2], m[3].replace(/^"|"$/g, '')]; });
        filters.push(row => parts.some(([f, o, v]) => (o === 'is' ? row[f] == null : o === 'lt' ? row[f] != null && row[f] < v : row[f] === v)));
        return q;
      },
      order() { return q; },
      limit() { return q; },
      insert(rows: Row | Row[]) { op = 'insert'; payload = Array.isArray(rows) ? rows : [rows]; return q; },
      upsert(rows: Row | Row[]) { op = 'upsert'; payload = Array.isArray(rows) ? rows : [rows]; return q; },
      update(values: Row) { op = 'update'; payload = values; return q; },
      delete() { op = 'delete'; return q; },
      maybeSingle() { return run().then(r => ({ data: Array.isArray(r.data) ? (r.data[0] ?? null) : r.data, error: r.error })); },
      then(resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) { return run().then(resolve, reject); },
    };
    const key: Record<string, string[]> = {
      interview_recording_oauth_clients: ['provider', 'redirect_uri'], interview_recording_integrations: ['organization_id'], interview_recording_oauth_states: ['state'],
    };
    async function run(): Promise<{ data: any; error: any }> {
      const rows = tables[table];
      const matches = (row: Row) => filters.every(f => f(row));
      if (op === 'select') return { data: rows.filter(matches).map(r => ({ ...r })), error: null };
      if (op === 'insert') { for (const r of payload) rows.push({ created_at: new Date().toISOString(), ...r }); return { data: null, error: null }; }
      if (op === 'upsert') {
        for (const p of payload) {
          const i = rows.findIndex(r => key[table].every(f => r[f] === p[f]));
          if (i >= 0) rows[i] = { ...rows[i], ...p }; else rows.push({ ...p });
        }
        return { data: null, error: null };
      }
      if (op === 'update') { const hit = rows.filter(matches); for (const r of hit) Object.assign(r, payload); return { data: hit.map(r => ({ ...r })), error: null }; }
      if (op === 'delete') { const hit = rows.filter(matches); tables[table] = rows.filter(r => !matches(r)); return { data: hit, error: null }; }
      throw new Error(op);
    }
    return q;
  }
  const rpcCalls: Row[] = [];
  // replace_interview_recordings_window (migration 132): the connection row is
  // locked and checked first; then the window (and anything past 180 days) is replaced.
  async function rpc(name: string, args: Row) {
    if (name !== 'replace_interview_recordings_window') throw new Error(`unexpected rpc ${name}`);
    rpcCalls.push(args);
    if (hooks.beforeRpc) { const hook = hooks.beforeRpc; delete hooks.beforeRpc; await hook(); }
    const live = tables.interview_recording_integrations.find(r => r.organization_id === args.p_organization_id && r.provider === args.p_provider && r.connected_at === args.p_connected_at);
    if (!live) return { data: null, error: { message: 'connection_changed' } };
    const from = Date.parse(args.p_from);
    const to = Date.parse(args.p_to);
    const cutoff = Date.now() - 180 * DAY;
    tables.interview_recordings = tables.interview_recordings.filter(r => r.organization_id !== args.p_organization_id
      || !((Date.parse(r.started_at) >= from && Date.parse(r.started_at) < to) || Date.parse(r.started_at) < cutoff));
    const rows = (args.p_rows as Row[]).filter(r => Date.parse(r.started_at) >= from && Date.parse(r.started_at) < to && Date.parse(r.started_at) >= cutoff);
    for (const r of rows) tables.interview_recordings.push({ ...r, organization_id: args.p_organization_id, provider: args.p_provider, synced_at: args.p_synced_at });
    return { data: rows.length, error: null };
  }
  const client = {
    from, rpc,
    auth: {
      getUser: async (jwt: string) => (jwt === ADMIN_JWT ? { data: { user: { id: 'u-admin', email: 'admin@example.test' } }, error: null } : { data: { user: null }, error: new Error('bad jwt') }),
      admin: { getUserById: async () => ({ data: { user: { email: 'admin@example.test' } } }) },
    },
  };
  return { tables, client, hooks, rpcCalls };
}

// ---- Fake tools -------------------------------------------------------------------

interface ToolCall { host: string; bearer: string | null; name: string; args: Row }

function makeTools() {
  const seen: ToolCall[] = [];
  const revoked: Array<{ host: string; token: string }> = [];
  const issued: Record<string, number> = { brighthire: 0, metaview: 0 };
  const validRefresh = new Set<string>();
  const unauthorized = new Set<string>();
  const hooks: {
    onSearch?: (n: number) => Promise<unknown> | unknown;
    onLookup?: (query: string) => unknown;
    onRefresh?: () => Promise<void>;
    /** The authorization-code exchange answers with this status instead of tokens. */
    codeExchangeStatus?: number;
    /** Runs on each revoke request; a returned promise holds the answer (it rejects when the request is aborted). */
    onRevoke?: (signal: AbortSignal | undefined) => Promise<void> | void;
    /** The body every search answers with, as is (not JSON-RPC). */
    rawSearch?: string;
    /** Registration answers with this status and body instead of a client id. */
    register?: { status: number; body: unknown };
  } = {};
  let searches = 0;
  const calls: Array<{ call_id: string; at: number; position_id: string; position_title: string }> = [];
  const res = (status: number, body: unknown, headers: Record<string, string> = {}) =>
    new realm.Response(body === null ? null : JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });
  const tokens = (provider: string) => {
    const n = ++issued[provider];
    const refresh = `${provider}-refresh-${n}`;
    validRefresh.add(refresh);
    return { access_token: `${provider}-access-${n}`, refresh_token: refresh, expires_in: 3600 };
  };
  async function fetchFn(input: string, init: { method?: string; headers?: Record<string, string>; body?: unknown; signal?: AbortSignal } = {}) {
    const url = new URL(input);
    const form = typeof init.body === 'object' && init.body !== null ? new URLSearchParams(String(init.body)) : null;
    const provider = url.hostname.endsWith('brighthire.ai') ? 'brighthire' : url.hostname.endsWith('metaview.ai') ? 'metaview' : null;
    if (!provider) throw new Error(`unexpected host ${url.hostname}`);
    if (url.pathname.includes('.well-known')) return res(404, {});
    if (url.pathname.endsWith('/register')) return hooks.register ? res(hooks.register.status, hooks.register.body) : res(201, { client_id: `${provider}-client` });
    if (url.pathname.endsWith('/revoke')) {
      if (hooks.onRevoke) await hooks.onRevoke(init.signal);
      revoked.push({ host: url.hostname, token: form!.get('token')! });
      return res(200, {});
    }
    if (url.pathname.endsWith('/token')) {
      if (form!.get('grant_type') === 'authorization_code') return hooks.codeExchangeStatus ? res(hooks.codeExchangeStatus, { error: 'invalid_grant' }) : res(200, tokens(provider));
      const refresh = form!.get('refresh_token')!;
      if (hooks.onRefresh) { const hook = hooks.onRefresh; delete hooks.onRefresh; await hook(); }
      if (!refresh.startsWith(provider) || !validRefresh.has(refresh)) return res(400, { error: 'invalid_grant' });
      validRefresh.delete(refresh);
      return res(200, tokens(provider));
    }
    // MCP
    const bearer = (init.headers?.Authorization ?? '').replace(/^Bearer /, '') || null;
    const msg = JSON.parse(String(init.body ?? '{}'));
    if (msg.method === 'initialize') {
      if (bearer && unauthorized.has(bearer)) return res(401, {});
      return res(200, { jsonrpc: '2.0', id: msg.id, result: { protocolVersion: '2025-06-18' } }, { 'mcp-session-id': 'sess-1' });
    }
    if (msg.method !== 'tools/call') return new realm.Response(null, { status: 202 });
    const { name, arguments: args } = msg.params;
    seen.push({ host: url.hostname, bearer, name, args });
    if (bearer && unauthorized.has(bearer)) return res(401, {});
    const reply = (result: unknown) => res(200, { jsonrpc: '2.0', id: msg.id, result });
    const text = (value: unknown) => reply({ content: [{ type: 'text', text: JSON.stringify(value) }] });
    if (name === 'search') {
      const n = ++searches;
      if (hooks.rawSearch !== undefined) return new realm.Response(hooks.rawSearch, { status: 200, headers: { 'content-type': 'application/json' } });
      if (hooks.onSearch) { const out = await hooks.onSearch(n); if (out) return reply(out); }
      const from = Date.parse(args.min_date);
      const to = Date.parse(args.max_date);
      const hits = args.page === 0 ? calls.filter(c => c.at >= from && c.at < to) : [];
      return text({
        results: hits.map(c => ({
          call_id: c.call_id, position_id: c.position_id, position_title: c.position_title, call_timestamp_seconds: c.at / 1000,
          call_duration_seconds: 1800, stage: 'Recruiter Phone Screen', type: 'ZOOM', interviewer_names: ['Dana Reyes'], status: 'COMPLETED',
          candidate_name: LEAK,
        })),
      });
    }
    if (name === 'lookup') {
      const out = hooks.onLookup?.(args.query);
      // A number is an HTTP failure from the tool's server (the reply never arrives whole).
      if (typeof out === 'number') return res(out, {});
      if (out) return reply(out);
      return text({ positions: [{ id: 'pos-1', title: 'Software Engineer', requisition_id: 'JR900003' }], candidates: [{ name: LEAK }] });
    }
    if (name === 'get_user_context') return text({ user: { email: 'mv-admin@example.test', is_admin: true } });
    if (name === 'list_fields') return text({ fields: [] });
    if (name === 'search_conversations') return text({ conversations: [] });
    throw new Error(`unexpected tool ${name}`);
  }
  return { fetchFn, seen, revoked, calls, hooks, unauthorized, validRefresh, issued };
}

// ---- The function, loaded ------------------------------------------------------------

function load(db: ReturnType<typeof makeDb>, tools: ReturnType<typeof makeTools>, opts: { timerCapMs?: number } = {}) {
  let handler: (req: Request) => Promise<Response> = async () => { throw new Error('not served'); };
  const background: Promise<unknown>[] = [];
  const logs: string[] = [];
  const record = (...parts: unknown[]) => { logs.push(parts.map(p => (typeof p === 'string' ? p : JSON.stringify(p))).join(' ')); };
  const env: Record<string, string> = {
    SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY: 'service', GH_CRON_SECRET: CRON, ALLOWED_ORIGINS: APP,
    AI_VAULT_MASTER_KEY: Buffer.alloc(32, 7).toString('base64'),
  };
  const sandbox = {
    console: { log: record, warn: record, error: record, info: record },
    URL: realm.URL, URLSearchParams: realm.URLSearchParams, Request: realm.Request, Response: realm.Response, Headers: realm.Headers,
    TextEncoder: realm.TextEncoder, TextDecoder: realm.TextDecoder, crypto: webcrypto, atob: realm.atob, btoa: realm.btoa,
    AbortController: realm.AbortController,
    // A wait longer than the cap runs after the cap (the revoke's 10 s timeout, in a test).
    setTimeout: (fn: () => void, ms?: number) => setTimeout(fn, Math.min(ms ?? 0, opts.timerCapMs ?? Infinity)), clearTimeout, Date, JSON, Math, Promise,
    fetch: tools.fetchFn,
    Deno: { env: { get: (k: string) => env[k] } },
    EdgeRuntime: { waitUntil: (p: Promise<unknown>) => background.push(p) },
  };
  const modules = new Map<string, Row>();
  const loadFile = (filename: string): Row => {
    if (modules.has(filename)) return modules.get(filename)!;
    const exports: Row = {};
    modules.set(filename, exports);
    const compiled = ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
    vm.runInNewContext(compiled, {
      ...sandbox, exports,
      require: (specifier: string) => {
        if (specifier.includes('deno.land')) return { serve: (cb: typeof handler) => { handler = cb; } };
        if (specifier.includes('esm.sh')) return { createClient: () => db.client };
        if (specifier.endsWith('/cors.ts')) return { buildCorsHeaders: () => ({ allowed: true, headers: {} }) };
        return loadFile(path.resolve(path.dirname(filename), specifier));
      },
    }, { filename });
    return exports;
  };
  loadFile(path.join(root, 'supabase/functions/interview-recordings-integration/index.ts'));
  const post = async (body: Row, headers: Record<string, string> = { authorization: `Bearer ${ADMIN_JWT}` }) => {
    const response = await handler(new realm.Request(`${SUPABASE_URL}/functions/v1/interview-recordings-integration`, {
      method: 'POST', body: JSON.stringify({ organization_id: ORG, ...body }), headers: { 'content-type': 'application/json', origin: APP, ...headers },
    }));
    return { status: response.status, body: await response.json() as Row };
  };
  const settle = async () => { while (background.length) await background.shift(); };
  /** The whole sign-in as the admin: start, the tool approves, the callback, Settings finishes; the finish answer. */
  const connectFull = async (provider: 'brighthire' | 'metaview') => {
    const started = await post({ action: 'start', provider, return_origin: APP });
    const state = new URL(started.body.authorize_url).searchParams.get('state')!;
    const back = await handler(new realm.Request(`${SUPABASE_URL}/functions/v1/interview-recordings-integration/callback?code=code-1&state=${state}`, { method: 'GET' }));
    const finish = new URLSearchParams(new URL(back.headers.get('location')!).hash.slice(1)).get('irf')!;
    return (await post({ action: 'finish', finish })).body;
  };
  const connect = async (provider: 'brighthire' | 'metaview') => (await connectFull(provider)).outcome as string;
  return { post, settle, connect, connectFull, logs, background };
}

function setup(opts: { timerCapMs?: number } = {}) {
  const db = makeDb();
  const tools = makeTools();
  const fn = load(db, tools, opts);
  const integration = () => db.tables.interview_recording_integrations.find(r => r.organization_id === ORG);
  const everything = () => JSON.stringify({ tables: db.tables, logs: fn.logs });
  return { db, tools, fn, integration, everything };
}

/** A call (and its Greenhouse booking) `daysAgo` days back, at 15:00 UTC. */
function seedCall(h: ReturnType<typeof setup>, id: string, daysAgo: number, position = { id: 'pos-1', title: 'Software Engineer' }) {
  const day = new Date(Date.now() - daysAgo * DAY);
  day.setUTCHours(15, 0, 0, 0);
  h.tools.calls.push({ call_id: id, at: day.getTime() + 60_000, position_id: position.id, position_title: position.title });
  h.db.tables.events.push({
    event_id: `gh-evt-${id}`, organization_id: ORG, candidate_id: 'gh-app-1', req_id: 'req-1', event_type: 'INTERVIEW_COMPLETED', event_at: new Date(day.getTime() + 45 * 60_000).toISOString(),
    metadata: { started_at: day.toISOString(), ended_at: new Date(day.getTime() + 45 * 60_000).toISOString(), interviewer_ids: ['gh-hm-10'] },
  });
}

const recordings = (h: ReturnType<typeof setup>) => h.db.tables.interview_recordings.filter(r => r.organization_id === ORG);

describe('interview-recordings-integration (whole function)', () => {
  it('connects, syncs, and keeps every tool\'s text out of the rows and logs', async () => {
    const h = setup();
    seedCall(h, 'c-recent', 3);
    seedCall(h, 'c-old', 100);
    expect(await h.fn.connect('brighthire')).toBe('connected');
    await h.fn.settle();
    expect(recordings(h).map(r => [r.recording_id, r.match_status]).sort()).toEqual([['c-old', 'matched'], ['c-recent', 'matched']]);
    expect(h.integration()).toMatchObject({ status: 'connected', status_detail: null, last_sync_error: null, last_sync_started_at: null });
    // Every RPC carried the connection it was started on.
    expect(h.db.rpcCalls.every(c => c.p_connected_at === h.integration()!.connected_at)).toBe(true);
    expect(h.everything()).not.toContain(LEAK);
    const status = await h.fn.post({ action: 'status' });
    expect(status.body).toMatchObject({ connected: true, provider: 'brighthire', revocation_available: true });
  });

  it('a tool that has not allowlisted the callback URL says who must approve it and which address, never the tool\'s text', async () => {
    const { tools, fn, db, everything } = setup();
    tools.hooks.register = { status: 400, body: { error: 'invalid_redirect_uri', error_description: 'TOOL-TEXT-SECRET contact support' } };
    const started = await fn.post({ action: 'start', provider: 'brighthire', return_origin: APP });
    expect(started.status).toBe(409);
    expect(started.body.detail).toBe('redirect_not_allowed');
    expect(String(started.body.error)).toContain('support@brighthire.ai');
    expect(String(started.body.error)).toContain('/functions/v1/interview-recordings-integration/callback');
    expect(JSON.stringify(started.body)).not.toContain('TOOL-TEXT-SECRET');
    expect(everything()).not.toContain('TOOL-TEXT-SECRET');
    expect(db.tables.interview_recording_oauth_states ?? []).toHaveLength(0);
    // Any other refusal stays a fixed category.
    tools.hooks.register = { status: 400, body: { error: 'invalid_client_metadata' } };
    const other = await fn.post({ action: 'start', provider: 'brighthire', return_origin: APP });
    expect(other.status).toBe(502);
    expect(other.body.detail).toBe('http_400');
  });

  it('a failed lookup holds its window back: matched rows stay, the sync says lookup_failed, and the next sync tries again (review N1)', async () => {
    const h = setup();
    seedCall(h, 'c-good', 3);
    seedCall(h, 'c-bad', 20, { id: 'pos-9', title: 'Broken Role' });
    h.tools.hooks.onLookup = query => (query === 'Broken Role' ? { structuredContent: { positions: [{ id: 'pos-9', title: 'Broken Role', requisition_id: 'JR900003' }] } } : null);
    expect(await h.fn.connect('brighthire')).toBe('connected');
    await h.fn.settle();
    expect(recordings(h).map(r => [r.recording_id, r.match_status]).sort()).toEqual([['c-bad', 'matched'], ['c-good', 'matched']]);
    const synced = h.integration()!.last_synced_at;
    // One lookup's reply never arrives (a 502): the window holding c-bad is not written, so its matched row is not turned into no_req.
    h.tools.hooks.onLookup = query => (query === 'Broken Role' ? 502 : null);
    const failed = await h.fn.post({ action: 'sync' });
    expect(failed.body).toMatchObject({ ok: false, status: 'error', error: 'lookup_failed', lookup_failed_windows: 1, recent_complete: false, lookups_failed: 1 });
    expect(recordings(h).map(r => [r.recording_id, r.match_status]).sort()).toEqual([['c-bad', 'matched'], ['c-good', 'matched']]);
    expect(h.integration()).toMatchObject({ status: 'error', status_detail: 'lookup_failed', last_sync_error: 'lookup_failed', last_synced_at: synced });
    // The lookup answers again: nothing was cached, so the next sync resolves it and clears the error.
    h.tools.hooks.onLookup = query => (query === 'Broken Role' ? { structuredContent: { positions: [{ id: 'pos-9', title: 'Broken Role', requisition_id: 'JR900003' }] } } : null);
    expect((await h.fn.post({ action: 'sync' })).body).toMatchObject({ ok: true, lookup_failed_windows: 0 });
    expect(h.integration()).toMatchObject({ status: 'connected', last_sync_error: null });
    expect(recordings(h).map(r => [r.recording_id, r.match_status]).sort()).toEqual([['c-bad', 'matched'], ['c-good', 'matched']]);
    // The tool refuses the position outright (an error reply, every time): a miss, never a stall.
    // The sync finishes, c-bad reads "no requisition", and the error reply's text goes nowhere.
    h.tools.hooks.onLookup = query => (query === 'Broken Role' ? { isError: true, content: [{ type: 'text', text: `lookup failed for ${LEAK}` }] } : null);
    expect((await h.fn.post({ action: 'sync' })).body).toMatchObject({ ok: true, lookup_failed_windows: 0 });
    expect(h.integration()).toMatchObject({ status: 'connected', last_sync_error: null });
    expect(recordings(h).map(r => [r.recording_id, r.match_status]).sort()).toEqual([['c-bad', 'no_req'], ['c-good', 'matched']]);
    expect(h.everything()).not.toContain(LEAK);
  });

  it('a search that fails on window N writes the windows read before it and marks the connection error with a category only (Data #1, #2, Security #3)', async () => {
    const h = setup();
    seedCall(h, 'c-recent', 3);
    seedCall(h, 'c-old', 100);
    h.tools.hooks.onSearch = n => (n === 5 ? { isError: true, content: [{ type: 'text', text: `internal error reading ${LEAK}` }] } : null);
    expect(await h.fn.connect('brighthire')).toBe('connected');
    await h.fn.settle();
    // The three recent windows and the first history window were written; the 100-day call was not reached.
    expect(recordings(h).map(r => r.recording_id)).toEqual(['c-recent']);
    expect(h.db.rpcCalls).toHaveLength(4);
    expect(h.integration()).toMatchObject({ status: 'error', status_detail: 'tool_error', last_sync_error: 'tool_error', last_synced_at: expect.any(String), last_sync_started_at: null });
    // The scheduler keeps syncing an 'error' connection, and a complete sync clears it.
    h.tools.hooks.onSearch = undefined;
    const again = await h.fn.post({ action: 'sync', scheduled: true }, { 'x-gh-cron-secret': CRON });
    expect(again.body).toMatchObject({ ok: true });
    expect(h.integration()).toMatchObject({ status: 'connected', status_detail: null, last_sync_error: null });
    expect(recordings(h).map(r => r.recording_id).sort()).toEqual(['c-old', 'c-recent']);
    expect(h.everything()).not.toContain(LEAK);
  });

  it('a reply that is not JSON comes back as unreadable_reply, never quoted (Security #3)', async () => {
    const h = setup();
    seedCall(h, 'c-recent', 3);
    expect(await h.fn.connect('brighthire')).toBe('connected');
    await h.fn.settle();
    h.tools.hooks.rawSearch = `<html><body>Results for ${LEAK}</body></html>`;
    const failed = await h.fn.post({ action: 'sync' });
    expect(failed.body).toMatchObject({ ok: false, status: 'error', status_detail: 'unreadable_reply', error: 'unreadable_reply' });
    expect(h.integration()).toMatchObject({ status: 'error', status_detail: 'unreadable_reply', last_sync_error: 'unreadable_reply' });
    // Nothing read, nothing replaced: the row synced before stays.
    expect(recordings(h).map(r => r.recording_id)).toEqual(['c-recent']);
    expect(JSON.stringify(failed.body)).not.toContain(LEAK);
    expect(h.everything()).not.toContain(LEAK);
  });

  it('a disconnect while a sync reads leaves no recordings behind (Security #2)', async () => {
    const h = setup();
    seedCall(h, 'c-recent', 3);
    expect(await h.fn.connect('brighthire')).toBe('connected');
    await h.fn.settle();
    expect(recordings(h)).toHaveLength(1);
    // The next sync's first write: the admin disconnects just before it lands.
    h.db.hooks.beforeRpc = async () => { expect((await h.fn.post({ action: 'disconnect' })).body).toMatchObject({ ok: true, revoked: true }); };
    const sync = await h.fn.post({ action: 'sync' });
    expect(sync.body).toMatchObject({ ok: false, skipped: 'connection_changed' });
    expect(h.integration()).toBeUndefined();
    expect(recordings(h)).toEqual([]);
    // The grant was revoked at BrightHire: the refresh token first.
    expect(h.tools.revoked.map(r => r.token)).toEqual(['brighthire-refresh-1', 'brighthire-access-1']);
  });

  it('a switch to Metaview mid-sync: the old sync never sends a token to the other tool, writes nothing and stamps nothing (Security #1)', async () => {
    const h = setup();
    seedCall(h, 'c-recent', 3);
    expect(await h.fn.connect('brighthire')).toBe('connected');
    await h.fn.settle();
    let switched = false;
    h.tools.hooks.onSearch = async n => {
      if (switched) return null;
      switched = true;
      void n;
      expect(await h.fn.connect('metaview')).toBe('connected');
      await h.fn.settle();
      // The old BrightHire access token is now refused: the old sync must not reach for the new row's tokens.
      h.tools.unauthorized.add('brighthire-access-1');
      return { isError: false, content: [{ type: 'text', text: '{"results":[]}' }] };
    };
    const sync = await h.fn.post({ action: 'sync' });
    expect(sync.body).toMatchObject({ ok: false, skipped: 'connection_changed' });
    const row = h.integration()!;
    expect(row.provider).toBe('metaview');
    // No token crossed hosts.
    for (const call of h.tools.seen) expect(call.bearer?.startsWith(call.host.endsWith('brighthire.ai') ? 'brighthire-' : 'metaview-')).toBe(true);
    // The new connection's rows and fields are its own: no BrightHire rows came back, no stamp from the old sync.
    expect(recordings(h).filter(r => r.provider === 'brighthire')).toEqual([]);
    expect(row).toMatchObject({ status: 'connected', synced_from: expect.any(String) });
    const metaviewSync = row.last_synced_at;
    expect(metaviewSync).toEqual(expect.any(String));
    // The BrightHire grant was revoked before the Metaview code was redeemed; Metaview offers no revocation.
    expect(h.tools.revoked.map(r => r.host)).toEqual(['app.brighthire.ai', 'app.brighthire.ai']);
    expect((await h.fn.post({ action: 'status' })).body).toMatchObject({ provider: 'metaview', revocation_available: false });
  });

  it('a token refresh whose pair was replaced meanwhile saves nothing and stops (Security #1)', async () => {
    const h = setup();
    seedCall(h, 'c-recent', 3);
    expect(await h.fn.connect('brighthire')).toBe('connected');
    await h.fn.settle();
    h.tools.unauthorized.add('brighthire-access-1');
    let otherBlob: Row | null = null;
    h.tools.hooks.onRefresh = async () => {
      // Another writer stores a new pair on this connection while the refresh is out.
      otherBlob = { ...h.integration()!.encrypted_tokens, iv: 'another-iv' };
      h.integration()!.encrypted_tokens = otherBlob;
    };
    const sync = await h.fn.post({ action: 'sync' });
    expect(sync.body).toMatchObject({ ok: false, skipped: 'connection_changed' });
    expect(h.integration()!.encrypted_tokens).toBe(otherBlob);
  });

  it('a disconnect removes the connection and the rows before it asks the tool to revoke (review N3)', async () => {
    const h = setup();
    seedCall(h, 'c-recent', 3);
    expect(await h.fn.connect('brighthire')).toBe('connected');
    await h.fn.settle();
    expect(recordings(h)).toHaveLength(1);
    const seenAtRevoke: Array<{ connection: boolean; rows: number }> = [];
    h.tools.hooks.onRevoke = () => { seenAtRevoke.push({ connection: !!h.integration(), rows: recordings(h).length }); };
    expect((await h.fn.post({ action: 'disconnect' })).body).toEqual({ ok: true, revoked: true, revocation_available: true });
    expect(seenAtRevoke).toEqual([{ connection: false, rows: 0 }, { connection: false, rows: 0 }]);
  });

  it('a revocation that hangs is given up after the timeout and reported honestly as not revoked (review N3)', async () => {
    // Timers capped at 50 ms: the 10 s revoke timeout fires at once.
    const h = setup({ timerCapMs: 50 });
    seedCall(h, 'c-recent', 3);
    expect(await h.fn.connect('brighthire')).toBe('connected');
    await h.fn.settle();
    let aborted = false;
    h.tools.hooks.onRevoke = signal => new Promise<void>((_resolve, reject) => {
      signal?.addEventListener('abort', () => { aborted = true; reject(new Error('aborted')); });
    });
    const out = await h.fn.post({ action: 'disconnect' });
    expect(aborted).toBe(true);
    expect(out.body).toEqual({ ok: true, revoked: false, revocation_available: true });
    expect(h.integration()).toBeUndefined();
    expect(recordings(h)).toEqual([]);
    // A tool that refuses is not revoked either.
    const h2 = setup();
    expect(await h2.fn.connect('brighthire')).toBe('connected');
    await h2.fn.settle();
    h2.tools.hooks.onRevoke = () => { throw new Error('refused'); };
    expect((await h2.fn.post({ action: 'disconnect' })).body).toMatchObject({ revoked: false });
  });

  it('a reconnect whose code exchange fails after the old grant was revoked marks the old connection for sign-in (review N2)', async () => {
    const h = setup();
    seedCall(h, 'c-recent', 3);
    expect(await h.fn.connect('brighthire')).toBe('connected');
    await h.fn.settle();
    const before = { ...h.integration()! };
    h.tools.hooks.codeExchangeStatus = 400;
    expect(await h.fn.connect('brighthire')).toBe('failed');
    // The old grant was revoked before the code was redeemed...
    expect(h.tools.revoked.map(r => r.token)).toEqual(['brighthire-refresh-1', 'brighthire-access-1']);
    // ...so the old row no longer reads as connected.
    expect(h.integration()).toMatchObject({ connected_at: before.connected_at, provider: 'brighthire', status: 'reauth_required', last_sync_started_at: null });
    expect((await h.fn.post({ action: 'status' })).body).toMatchObject({ status: 'reauth_required' });
    // A sign-in that fails with nothing revoked (no earlier connection) leaves nothing behind.
    const fresh = setup();
    fresh.tools.hooks.codeExchangeStatus = 400;
    expect(await fresh.fn.connect('brighthire')).toBe('failed');
    expect(fresh.integration()).toBeUndefined();
  });

  it('an earlier grant that could not be revoked stays reported after the first sync, until a disconnect (review #4)', async () => {
    const h = setup();
    seedCall(h, 'c-recent', 3);
    // Metaview names no revocation endpoint: switching away leaves its grant live.
    expect(await h.fn.connect('metaview')).toBe('connected');
    await h.fn.settle();
    expect((await h.fn.post({ action: 'status' })).body).toMatchObject({ previous_grant_unrevoked: false });
    const finish = await h.fn.connectFull('brighthire');
    expect(finish).toEqual({ outcome: 'connected', previous_grant_unrevoked: true });
    await h.fn.settle();
    // The first sync wrote its own status fields and left the flag alone.
    expect(h.integration()).toMatchObject({ status: 'connected', last_synced_at: expect.any(String), previous_grant_unrevoked_at: expect.any(String) });
    expect(h.integration()!.status_detail).not.toBe('revocation_unavailable');
    expect((await h.fn.post({ action: 'status' })).body).toMatchObject({ provider: 'brighthire', previous_grant_unrevoked: true, revocation_available: true });
    // A later sign-in that does revoke its predecessor still carries the older live grant.
    expect(await h.fn.connectFull('brighthire')).toEqual({ outcome: 'connected', previous_grant_unrevoked: true });
    await h.fn.settle();
    // Disconnect: the row and the flag go together.
    await h.fn.post({ action: 'disconnect' });
    expect((await h.fn.post({ action: 'status' })).body).toEqual({ connected: false });
    // A first sign-in, or one that revoked a revocable predecessor, reports none.
    const clean = setup();
    expect(await clean.fn.connectFull('brighthire')).toEqual({ outcome: 'connected', previous_grant_unrevoked: false });
    await clean.fn.settle();
    expect(await clean.fn.connectFull('brighthire')).toEqual({ outcome: 'connected', previous_grant_unrevoked: false });
  });

  it('a refused access token is refreshed, saved onto this connection, and the sync carries on (refresh success path)', async () => {
    const h = setup();
    seedCall(h, 'c-recent', 3);
    expect(await h.fn.connect('brighthire')).toBe('connected');
    await h.fn.settle();
    const ivBefore = h.integration()!.encrypted_tokens.iv;
    const toolCallsBefore = h.tools.seen.length;
    seedCall(h, 'c-new', 1);
    h.tools.unauthorized.add('brighthire-access-1');
    const sync = await h.fn.post({ action: 'sync' });
    expect(sync.body).toMatchObject({ ok: true, recent_complete: true });
    // The refresh token was redeemed once and the new pair stored (compare-and-swap moved the iv).
    expect(h.tools.validRefresh.has('brighthire-refresh-1')).toBe(false);
    expect(h.tools.validRefresh.has('brighthire-refresh-2')).toBe(true);
    expect(h.integration()!.encrypted_tokens.iv).not.toBe(ivBefore);
    expect(h.integration()).toMatchObject({ status: 'connected', last_sync_started_at: null });
    // Every tool call after the refusal carried the new token.
    const after = h.tools.seen.slice(toolCallsBefore);
    expect(after.length).toBeGreaterThan(0);
    expect(after.every(c => c.bearer === 'brighthire-access-2')).toBe(true);
    expect(recordings(h).map(r => r.recording_id).sort()).toEqual(['c-new', 'c-recent']);
  });

  it('a new sign-in revokes the grant it replaces and starts with no rows (Security #4, #5)', async () => {
    const h = setup();
    seedCall(h, 'c-recent', 3);
    expect(await h.fn.connect('brighthire')).toBe('connected');
    await h.fn.settle();
    // A row the new account may not see, from the same tool: it goes too.
    h.db.tables.interview_recordings.push({ organization_id: ORG, provider: 'brighthire', recording_id: 'old-account-call', started_at: new Date(Date.now() - 3 * DAY).toISOString() });
    h.integration()!.history_cursor = new Date(Date.now() - 60 * DAY).toISOString();
    h.tools.calls.length = 0;
    expect(await h.fn.connect('brighthire')).toBe('connected');
    expect(h.tools.revoked.map(r => r.token)).toEqual(['brighthire-refresh-1', 'brighthire-access-1']);
    await h.fn.settle();
    expect(recordings(h)).toEqual([]);
    expect(h.integration()).toMatchObject({ history_cursor: null });
  });

});

describe('migration 132 (as written; it runs only when applied)', () => {
  const sql = fs.readFileSync(path.join(root, 'supabase/migrations/132_interview_recordings.sql'), 'utf8');
  const fnBody = sql.slice(sql.indexOf('CREATE OR REPLACE FUNCTION public.replace_interview_recordings_window'), sql.indexOf('-- Scheduled pull'));

  it('binds the window write to the connection under a row lock, with no other-tool delete (Security #1, #2)', () => {
    expect(fnBody).toMatch(/p_connected_at TIMESTAMPTZ/);
    expect(fnBody).toMatch(/FROM interview_recording_integrations\s+WHERE organization_id = p_organization_id AND provider = p_provider AND connected_at = p_connected_at\s+FOR UPDATE;\s+IF NOT FOUND THEN\s+RAISE EXCEPTION 'connection_changed';/);
    expect(fnBody).not.toMatch(/provider <> p_provider/);
    // The lock comes before any delete or insert.
    expect(fnBody.indexOf('FOR UPDATE')).toBeLessThan(fnBody.indexOf('DELETE FROM interview_recordings'));
  });

  it('grants and revokes the function by the signature it is created with', () => {
    const params = [...fnBody.slice(0, fnBody.indexOf('RETURNS')).matchAll(/p_[a-z_]+ ([A-Z]+)/g)].map(m => m[1]).join(', ');
    expect(params).toBe('UUID, TEXT, TIMESTAMPTZ, TIMESTAMPTZ, TIMESTAMPTZ, TIMESTAMPTZ, JSONB');
    expect(sql).toContain(`REVOKE ALL ON FUNCTION public.replace_interview_recordings_window(${params}) FROM PUBLIC, anon, authenticated;`);
    expect(sql).toContain(`GRANT EXECUTE ON FUNCTION public.replace_interview_recordings_window(${params}) TO service_role;`);
  });

  it('keeps the unrevoked-grant flag in its own column, on a fresh table and a hand-applied draft (review #4)', () => {
    const table = sql.slice(sql.indexOf('CREATE TABLE IF NOT EXISTS interview_recording_integrations'), sql.indexOf('CREATE TABLE IF NOT EXISTS interview_recordings ('));
    expect(table).toMatch(/\n\s+previous_grant_unrevoked_at TIMESTAMPTZ,/);
    expect(sql).toContain('ALTER TABLE interview_recording_integrations ADD COLUMN IF NOT EXISTS previous_grant_unrevoked_at TIMESTAMPTZ;');
    expect(sql).not.toMatch(/revocation_unavailable/);
  });

  it('keeps 180 days only, and the scheduler retries a connection in error (Security #5, Data #2)', () => {
    expect(fnBody).toMatch(/DELETE FROM interview_recordings[\s\S]*OR started_at < NOW\(\) - INTERVAL '180 days'/);
    expect(fnBody).toMatch(/WHERE r\.started_at >= p_from AND r\.started_at < p_to AND r\.started_at >= NOW\(\) - INTERVAL '180 days'/);
    expect(sql).toMatch(/history_cursor TIMESTAMPTZ,/);
    expect(sql).toMatch(/WHERE i\.sync_enabled AND i\.status IN \('connected', 'error'\)/);
  });
});
