// report-share
//
// Public read side of a snapshot share link:
//
//   GET /functions/v1/report-share?token=<32 random bytes, base64url>
//
// The reader has no PlatoVue login, so this function runs with the service
// role and does the authorisation itself: the row must exist, must not be
// revoked, and must not have expired. Anything else is a 404 with the same
// generic message — an unknown token and a revoked token must be
// indistinguishable, or the endpoint becomes a token oracle.
//
// The response carries only what the shared page renders:
//   { title, kind, payload, org_name, created_at, expires_at }
// organization_id, created_by, view_count and the token itself never leave
// this function. The stored payload is untrusted — the insert policy accepts
// any JSON from any member — so every kind is served through its allow-list
// (src/shared/reportSharePolicy.ts, sanitizeSharePayload) with a title
// derived from the sanitized content, and a kind with no public page is a
// 404 like a bad token.
//
// Live Leader view links (payload.kind === 'leader-view', payload.mode ===
// 'live') are the exception to "the payload was scrubbed and stored": the
// page must show today's numbers, so this function loads the rows behind the
// leader's scope on every open — requisitions, applications and events for
// that reporting chain over the last 13 months, plus the org structure and
// the workspace's stage mapping — scrubs them here (no candidate names or
// emails, application and event ids replaced by positional keys, person
// names pseudonymised when the sender had privacy mode on) and hands them
// to the page, which runs the same calculation the app runs. A live link
// always needs a leader or a set of hiring managers; a whole workspace is
// too much to hand out behind a link, so it can only be shared as a snapshot.
//
// Deploy with --no-verify-jwt: the whole point is that the reader has no JWT.
//
// The table has no `anon` policy or grant, so this function is the only read
// path; see supabase/migrations/048_report_shares.sql.

import { serve } from 'https://deno.land/std@0.177.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { buildCorsHeaders } from '../_shared/cors.ts';
import { matchesSharedReqFilters, publicShareScope, sanitizeLiveLeaderData, sanitizeSharePayload } from '../../../src/shared/reportSharePolicy.ts';
import { normalizeSourceRows } from '../../../src/shared/sourceCategory.ts';

const ALLOW_HEADERS = 'authorization, x-client-info, apikey, content-type';

/** One message for every failure mode: missing, malformed, revoked, expired. */
const GONE_MESSAGE = 'This link is no longer available.';

/** base64url of 32 bytes is 43 chars; allow a little slack for other kinds. */
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{32,128}$/;

interface ShareRow {
  id: string;
  organization_id: string;
  kind: string;
  title: string;
  payload: unknown;
  created_at: string;
  expires_at: string;
  revoked_at: string | null;
  view_count: number;
  live_cache: unknown | null;
  live_cached_at: string | null;
}

/** A live link's rows are re-read once this old; the Greenhouse sync runs on the same cadence. */
const LIVE_CACHE_TTL_MS = 10 * 60 * 1000;

// ===== LIVE LEADER VIEW =====

type ScopeDepth = 'own' | 'direct' | 'all';
interface LiveScope {
  rootId: string | null;
  depth: ScopeDepth;
  hiringManagerIds?: string[] | null;
  filters?: Record<string, unknown> | null;
}
interface OrgNode { id: string; parentId: string | null }
interface OrgStructure { nodes: OrgNode[]; matches: Record<string, string | string[]> }

/**
 * How far back rows are read for requisitions that are no longer open. Open
 * and on-hold requisitions are read in full at any age, because their
 * "ever reached" counts and pass-through rates are what the page prints —
 * the same rule the app's own loader follows (services/dbService.ts
 * windowPredicates plus its open-requisition backfill).
 */
const LIVE_WINDOW_MONTHS = 13;
/**
 * Chunk sizes. Every PostgREST query runs under an 8 s statement timeout, so
 * a read is sized by how many rows it can return, not by how many
 * requisitions it names: a windowed read returns a handful per requisition,
 * a full-history read on a busy role returns hundreds.
 */
const ID_CHUNK = 60;
const ID_CHUNK_FULL = 4;
const CONCURRENCY = 3;
const PAGE = 1000;

/**
 * The chart's current id for a saved leader. Node ids are the chart export's
 * own "<row>_<Name>", so a re-published chart renumbers them; a leader still in
 * it is the ONE node with the same name part. Same rule as the app
 * (src/productivity-dashboard/services/orgNodeIdentity.ts).
 */
function resolveOrgNodeId(nodes: OrgNode[], id: string): string | null {
  if (nodes.some((node) => node.id === id)) return id;
  const key = id.replace(/^\d+_/, '');
  if (!key) return null;
  const matches = nodes.filter((node) => node.id.replace(/^\d+_/, '') === key);
  return matches.length === 1 ? matches[0].id : null;
}

function orgScopeNodeIds(nodes: OrgNode[], rootId: string, depth: ScopeDepth): Set<string> {
  const out = new Set<string>([rootId]);
  if (depth === 'own') return out;
  const children = new Map<string | null, string[]>();
  for (const node of nodes) {
    const list = children.get(node.parentId) ?? [];
    list.push(node.id);
    children.set(node.parentId, list);
  }
  const queue = [...(children.get(rootId) ?? [])];
  let guard = 0;
  while (queue.length && guard++ < 100_000) {
    const id = queue.shift()!;
    if (out.has(id)) continue;
    out.add(id);
    if (depth === 'all') queue.push(...(children.get(id) ?? []));
  }
  return out;
}

function matchIds(value: string | string[] | undefined): string[] {
  if (!value) return [];
  return Array.isArray(value) ? value.filter((v) => typeof v === 'string') : [value];
}

/**
 * Read one chunk, and if the database gives up on it, read its requisitions
 * one at a time. A single role that has reviewed thousands of people must not
 * cost the whole refresh.
 */
async function readChunk<T>(chunk: string[], read: (ids: string[]) => Promise<T[]>): Promise<T[]> {
  try {
    return await read(chunk);
  } catch (err) {
    if (chunk.length <= 1) throw err;
    console.warn(`[report-share] chunk of ${chunk.length} failed (${err instanceof Error ? err.message : String(err)}); retrying one requisition at a time`);
    const rows: T[] = [];
    for (const id of chunk) rows.push(...await read([id]));
    return rows;
  }
}

async function pageAll<T extends Record<string, unknown>>(key: string, query: (cursor: string | null) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>): Promise<T[]> {
  const rows: T[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < 100000; page++) {
    const { data, error } = await query(cursor);
    if (error) throw new Error(error.message);
    if (!data?.length) return rows;
    for (const row of data) {
      const next = row[key];
      // Equality, not JS string order: Postgres ordered and filtered these rows
      // under the column's collation, which need not agree with UTF-16 code
      // units. A repeated key is the only sign of a walk that stopped moving.
      if (typeof next !== 'string' || next === cursor) throw new Error('Share pagination did not advance');
      cursor = next;
      rows.push(row);
    }
  }
  throw new Error('Share pagination exceeded safety limit');
}

function chunks<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/** Run `work` over `items`, at most `limit` at a time, keeping order. */
async function mapLimited<T, R>(items: T[], limit: number, work: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await work(items[index]);
    }
  }));
  return results;
}

/**
 * Applications a Greenhouse presence sweep found deleted in Greenhouse. Few
 * rows, read through the partial index over marked rows. A database without
 * migration 097 has no such column and no removed applications.
 */
async function readRemovedApplicationIds(admin: ReturnType<typeof createClient>, organizationId: string): Promise<Set<string>> {
  try {
    const rows = await pageAll<Record<string, unknown>>('candidate_id', (cursor) => {
      const query = admin.from('candidates').select('candidate_id').eq('organization_id', organizationId).not('removed_in_ats_at', 'is', null);
      return (cursor === null ? query : query.gt('candidate_id', cursor)).order('candidate_id', { ascending: true }).limit(PAGE);
    });
    return new Set(rows.map((row) => String(row.candidate_id)));
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (/removed_in_ats_at/.test(message) && /does not exist|could not find/i.test(message)) return new Set();
    throw err;
  }
}

/** The rows behind a leader's scope, scrubbed for a login-free page. */
async function loadLiveLeaderData(admin: ReturnType<typeof createClient>, organizationId: string, scope: LiveScope, maskNames: boolean) {
  const checkedScope = publicShareScope(scope);
  const asOf = new Date();
  const cutoff = new Date(asOf);
  cutoff.setUTCMonth(cutoff.getUTCMonth() - LIVE_WINDOW_MONTHS);
  const cutoffIso = cutoff.toISOString();

  const { data: structureRow } = await admin
    .from('org_structure_versions')
    .select('payload')
    .eq('organization_id', organizationId)
    .order('revision', { ascending: false })
    .limit(1)
    .maybeSingle();
  const structure = (structureRow as { payload?: OrgStructure } | null)?.payload ?? null;

  // Who the numbers belong to: the leader's reporting chain, else the chosen managers.
  const managers = new Set<string>();
  const rootId = scope.rootId && structure ? resolveOrgNodeId(structure.nodes ?? [], scope.rootId) : null;
  if (scope.rootId && structure) {
    const ids = rootId ? orgScopeNodeIds(structure.nodes ?? [], rootId, scope.depth) : new Set<string>();
    for (const [nodeId, value] of Object.entries(structure.matches ?? {})) {
      if (ids.has(nodeId)) for (const id of matchIds(value)) managers.add(id);
    }
  } else {
    for (const id of scope.hiringManagerIds ?? []) managers.add(id);
  }
  if (managers.size === 0) throw new Error('scope-empty');

  // A missing config would silently swap in a different stage mapping and
  // print different numbers, so a failed read fails the live build and the
  // page falls back to the stored snapshot with a notice.
  const { data: settings, error: settingsError } = await admin
    .from('organization_settings')
    .select('config')
    .eq('organization_id', organizationId)
    .maybeSingle();
  if (settingsError) throw new Error(`workspace settings unavailable: ${settingsError.message}`);
  const config = (settings as { config?: unknown } | null)?.config ?? null;

  const allReqs = await pageAll<Record<string, unknown>>('req_id', cursor => {
    const query = admin
    .from('requisitions')
    .select('req_id, req_number, req_title, recruiter_id, hiring_manager_id, status, inferred_status, level, function, job_family, business_unit, cost_center, location_region, location_type, opened_at, closed_at, first_opening_opened_at, openings_count, comp_currency, posted_external_at, posted_internal_at, posting_checked_at, raw_data')
    .eq('organization_id', organizationId)
    .order('req_id', { ascending: true });
    return (cursor === null ? query : query.gt('req_id', cursor)).limit(PAGE);
  });
  const requisitions = allReqs.filter((req) => {
    const own = typeof req.hiring_manager_id === 'string' && managers.has(req.hiring_manager_id);
    const assigned = (req.raw_data as { hiring_manager_ids?: unknown } | null)?.hiring_manager_ids;
    const listed = Array.isArray(assigned) && assigned.some((id) => typeof id === 'string' && managers.has(id));
    return (own || listed) && matchesSharedReqFilters(req, checkedScope);
  });
  const reqIds = requisitions.map((req) => String(req.req_id));
  // The roles the page prints. Their history is read in full; everything else
  // is read over the window, exactly as the app loads it.
  const liveReqIds = requisitions.filter((req) => req.status === 'Open' || req.status === 'OnHold').map((req) => String(req.req_id));
  const closedReqIds = reqIds.filter((id) => !liveReqIds.includes(id));

  // Applications, the app's rule: every application on a role that is still
  // open or on hold whatever its age (an application rejected two years ago
  // is still one of the candidates that role ever reviewed, and the table
  // prints that count), and on every other requisition the ones with
  // activity inside the window. Reading only the active ones made a role
  // that had reviewed 207 people read as 23.
  const CANDIDATE_COLUMNS = 'candidate_id, req_id, source, raw_source, source_type, is_prospect, current_stage, current_stage_entered_at, applied_at, hired_at, rejected_at, withdrawn_at, transferred_at, offer_extended_at, offer_accepted_at, offer_rejected_at, planned_start_at, disposition, credited_to_id, sourced_by_id';
  const windowedCandidates = `disposition.eq.Active,applied_at.gte.${cutoffIso},hired_at.gte.${cutoffIso},current_stage_entered_at.gte.${cutoffIso},rejected_at.gte.${cutoffIso},withdrawn_at.gte.${cutoffIso},transferred_at.gte.${cutoffIso}`;
  const candidateRows = new Map<string, Record<string, unknown>>();
  const candidateReads = [
    ...chunks(liveReqIds, ID_CHUNK_FULL).map((chunk) => ({ chunk, all: true })),
    ...chunks(closedReqIds, ID_CHUNK).map((chunk) => ({ chunk, all: false })),
  ];
  const candidatePages = await mapLimited(candidateReads, CONCURRENCY, ({ chunk, all }) => readChunk(chunk, (ids) => pageAll<Record<string, unknown>>('candidate_id', cursor => {
    const base = admin.from('candidates').select(CANDIDATE_COLUMNS).eq('organization_id', organizationId).in('req_id', ids);
    const query = all ? base : base.or(windowedCandidates);
    return (cursor === null ? query : query.gt('candidate_id', cursor)).order('candidate_id', { ascending: true }).limit(PAGE);
  })));
  for (const rows of candidatePages) for (const row of rows) candidateRows.set(String(row.candidate_id), row);

  // Events, the same split. Every type: the evidence builder reads stage
  // changes, screen and interview completions, feedback, offers, rejections
  // and withdrawals — the last three set stage entries and the waiting-time
  // baselines behind "stale".
  const eventReads = [
    ...chunks(liveReqIds, ID_CHUNK_FULL).map((chunk) => ({ chunk, all: true })),
    ...chunks(closedReqIds, ID_CHUNK).map((chunk) => ({ chunk, all: false })),
  ];
  const eventPages = await mapLimited(eventReads, CONCURRENCY, ({ chunk, all }) => readChunk(chunk, (ids) => pageAll<Record<string, unknown>>('event_id', cursor => {
    const base = admin.from('events').select('event_id, candidate_id, req_id, event_type, from_stage, to_stage, event_at, metadata')
      .eq('organization_id', organizationId).in('req_id', ids);
    const query = all ? base : base.gte('event_at', cutoffIso);
    return (cursor === null ? query : query.gt('event_id', cursor)).order('event_id', { ascending: true }).limit(PAGE);
  })));
  // Applications deleted in Greenhouse (candidates.removed_in_ats_at,
  // migration 097) leave the page with every event of theirs, including
  // stage history of an application the window did not load: the app drops
  // them at its data boundary, so the shared page must too.
  const removed = await readRemovedApplicationIds(admin, organizationId);
  for (const id of removed) candidateRows.delete(id);
  const eventRows: Record<string, unknown>[] = eventPages.flat().filter((event) => !removed.has(String(event.candidate_id)));

  // People the page names: recruiters and hiring managers on the scoped reqs.
  const personIds = new Set<string>();
  for (const req of requisitions) {
    if (typeof req.recruiter_id === 'string') personIds.add(req.recruiter_id);
    if (typeof req.hiring_manager_id === 'string') personIds.add(req.hiring_manager_id);
    for (const id of matchIds((req.raw_data as { hiring_manager_ids?: string[] } | null)?.hiring_manager_ids)) personIds.add(id);
  }
  for (const row of candidateRows.values()) {
    if (typeof row.credited_to_id === 'string') personIds.add(row.credited_to_id);
  }
  const userRows: Record<string, unknown>[] = [];
  for (const chunk of chunks([...personIds], ID_CHUNK)) {
    userRows.push(...await pageAll<Record<string, unknown>>('user_id', cursor => {
      const query = admin.from('users').select('user_id, name, role, recruiter_status, ats_created_at').eq('organization_id', organizationId).in('user_id', chunk).order('user_id', { ascending: true });
      return (cursor === null ? query : query.gt('user_id', cursor)).limit(PAGE);
    }));
  }
  return sanitizeLiveLeaderData({
    asOf: asOf.toISOString(), windowMonths: LIVE_WINDOW_MONTHS, requisitions,
    candidates: [...candidateRows.values()], events: eventRows, users: userRows, structure, config,
  }, checkedScope, maskNames, normalizeSourceRows, false);
}

// Compared in constant time; refused when the secret is unset.
function isScheduledCall(req: Request): boolean {
  const expected = Deno.env.get('GH_CRON_SECRET') ?? '';
  const given = req.headers.get('x-gh-cron-secret') ?? '';
  if (!expected || !given || expected.length !== given.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ given.charCodeAt(i);
  return diff === 0;
}

/**
 * Emergency stop for live-link rebuilds. A rebuild reads a leader's whole
 * history; when that is costing the database more than it is worth, set
 * LIVE_REFRESH_DISABLED=1 on the function and every rebuild — scheduled or
 * background — becomes a no-op. Readers still get the cached rows.
 */
function refreshDisabled(): boolean {
  return (Deno.env.get('LIVE_REFRESH_DISABLED') ?? '') === '1';
}

/** Links nobody has opened for this long stop being refreshed; the next open rebuilds them. */
const LIVE_IDLE_DAYS = 14;
const REFRESH_BUDGET_MS = 220_000;

/**
 * Links being rebuilt right now, in this instance. A rebuild reads a
 * leader's whole history; two of them for one link is pure waste, and a
 * scheduled run overlapping a background one is how the database ran out of
 * connections.
 */
const rebuilding = new Set<string>();

async function refreshOne(admin: ReturnType<typeof createClient>, row: { id: string; organization_id: string; payload: unknown }, budgetMs = 180_000): Promise<boolean> {
  const payload = row.payload as { scope?: LiveScope; namesMasked?: boolean };
  if (!payload.scope || refreshDisabled() || budgetMs <= 0) return false;
  if (rebuilding.has(row.id)) return false;
  rebuilding.add(row.id);
  const owner = crypto.randomUUID();
  let claimed = false;
  const controller = new AbortController();
  const deadline = setTimeout(() => controller.abort(), Math.min(budgetMs, 180_000));
  try {
    const lease = await admin.rpc('claim_live_share_refresh', { p_org: row.organization_id, p_owner: owner }).abortSignal(controller.signal);
    if (lease.error) throw new Error('Live refresh coordination unavailable');
    if (lease.data !== true) return false;
    claimed = true;
    const boundedAdmin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
      auth: { autoRefreshToken: false, persistSession: false },
      global: { fetch: (input: RequestInfo | URL, init?: RequestInit) => fetch(input, { ...init, signal: controller.signal }) },
    });
    const live = await loadLiveLeaderData(boundedAdmin, row.organization_id, payload.scope, payload.namesMasked === true);
    if (controller.signal.aborted) throw new Error('Live refresh timed out');
    const result = await admin.rpc('finish_live_share_refresh', { p_org: row.organization_id, p_owner: owner, p_share: row.id, p_payload: row.payload, p_cache: live }).abortSignal(controller.signal);
    if (result.error) throw new Error('Live refresh could not be saved');
    return result.data === true;
  } finally {
    clearTimeout(deadline);
    controller.abort();
    rebuilding.delete(row.id);
    if (claimed) {
      const releaseController = new AbortController();
      const releaseTimer = setTimeout(() => releaseController.abort(), 5000);
      try { await admin.rpc('release_live_share_refresh', { p_org: row.organization_id, p_owner: owner }).abortSignal(releaseController.signal); }
      catch (error) { console.error('[report-share] lease release failed', error instanceof Error ? error.message : String(error)); }
      finally { clearTimeout(releaseTimer); }
    }
  }
}

/** Every live link still in use, oldest cache first, within one invocation's budget. */
async function refreshLiveShares(admin: ReturnType<typeof createClient>): Promise<{ refreshed: number; skipped: number; failed: string[]; disabled?: boolean }> {
  if (refreshDisabled()) return { refreshed: 0, skipped: 0, failed: [], disabled: true };
  const started = Date.now();
  const idleCutoff = new Date(Date.now() - LIVE_IDLE_DAYS * 86400000).toISOString();
  const { data, error } = await admin
    .from('report_shares')
    .select('id, organization_id, payload, live_cached_at, last_viewed_at, created_at')
    .eq('kind', 'leader-view')
    .eq('payload->>mode', 'live')
    .is('revoked_at', null)
    .gt('expires_at', new Date().toISOString())
    .order('live_cached_at', { ascending: true, nullsFirst: true });
  if (error) throw new Error(error.message);
  const rows = ((data ?? []) as Array<{ id: string; organization_id: string; payload: unknown; live_cached_at: string | null; last_viewed_at: string | null; created_at: string }>)
    .filter((row) => (row.last_viewed_at ?? row.created_at) >= idleCutoff);
  let refreshed = 0; let skipped = 0; const failed: string[] = [];
  for (const row of rows) {
    if (Date.now() - started > REFRESH_BUDGET_MS) { skipped++; continue; }
    try {
      if (await refreshOne(admin, row, REFRESH_BUDGET_MS - (Date.now() - started))) refreshed++; else skipped++;
    } catch (err) { failed.push(`${row.id}: ${err instanceof Error ? err.message : String(err)}`.slice(0, 200)); }
  }
  return { refreshed, skipped, failed };
}

/**
 * Rebuild a link's rows without the reader waiting. Never awaited: this read
 * takes minutes on a large scope, and a reader who waits on it holds a
 * connection open and stacks load on the next open. Where the runtime cannot
 * keep work alive past the response the rebuild may be cut short — the
 * scheduled refresher (migration 073) is what guarantees it happens.
 */
function startBackgroundRefresh(admin: ReturnType<typeof createClient>, row: { id: string; organization_id: string; payload: unknown }): void {
  if (refreshDisabled()) return;
  const work = refreshOne(admin, row).catch((err) => console.error('[report-share] background refresh failed', err instanceof Error ? err.message : String(err)));
  const runtime = (globalThis as { EdgeRuntime?: { waitUntil?: (p: Promise<unknown>) => void } }).EdgeRuntime;
  if (runtime?.waitUntil) runtime.waitUntil(work);
}

async function gzipJson(body: unknown, headers: Record<string, string>, acceptsGzip: boolean, status = 200): Promise<Response> {
  const json = JSON.stringify(body);
  if (!acceptsGzip || typeof CompressionStream === 'undefined') {
    return new Response(json, { status, headers: { 'Content-Type': 'application/json', ...headers } });
  }
  const stream = new Blob([json]).stream().pipeThrough(new CompressionStream('gzip'));
  return new Response(stream, { status, headers: { 'Content-Type': 'application/json', 'Content-Encoding': 'gzip', ...headers } });
}

serve(async (req: Request) => {
  const cors = buildCorsHeaders(req, {
    'Access-Control-Allow-Headers': ALLOW_HEADERS,
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  });

  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: cors.headers });
  }
  // The scheduler (migration 073) refreshes every live link still in use.
  if (req.method === 'POST') {
    if (!isScheduledCall(req)) return jsonResponse(403, { error: 'forbidden' }, cors.headers);
    const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { autoRefreshToken: false, persistSession: false } });
    return jsonResponse(200, await refreshLiveShares(admin), cors.headers);
  }
  if (!cors.allowed) return jsonResponse(403, { error: 'origin not allowed' }, cors.headers);
  if (req.method !== 'GET') return jsonResponse(405, { error: 'GET required' }, cors.headers);

  const token = new URL(req.url).searchParams.get('token') ?? '';
  if (!TOKEN_PATTERN.test(token)) {
    return jsonResponse(404, { error: GONE_MESSAGE }, cors.headers);
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
  const admin = createClient(supabaseUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  const { data, error } = await admin
    .from('report_shares')
    .select('id, organization_id, kind, title, payload, created_at, expires_at, revoked_at, view_count, live_cache, live_cached_at')
    .eq('token', token)
    .maybeSingle();

  if (error) {
    console.error('[report-share] lookup failed', error.message);
    // The database's words, no secrets; a token that is unknown is a 404 below, never this branch.
    return jsonResponse(500, { error: 'lookup failed', detail: String(error.message ?? '').slice(0, 300) }, cors.headers);
  }

  const row = data as ShareRow | null;
  if (!row) return jsonResponse(404, { error: GONE_MESSAGE }, cors.headers);
  if (row.revoked_at) return jsonResponse(404, { error: GONE_MESSAGE }, cors.headers);
  if (Date.parse(row.expires_at) <= Date.now()) {
    return jsonResponse(404, { error: GONE_MESSAGE }, cors.headers);
  }

  // Every kind through its allow-list; an unknown kind, or a payload that
  // does not fit its kind, is indistinguishable from a bad token.
  let served: { title: string; payload: unknown };
  try {
    served = sanitizeSharePayload(row.kind, row.payload);
  } catch {
    return jsonResponse(404, { error: GONE_MESSAGE }, cors.headers);
  }

  // Read receipt. Best effort: a failed counter must not cost the reader
  // their report. Read-modify-write is good enough for a view counter — two
  // simultaneous opens can cost one increment, and nothing depends on the
  // number being exact.
  const { error: touchErr } = await admin
    .from('report_shares')
    .update({ view_count: row.view_count + 1, last_viewed_at: new Date().toISOString() })
    .eq('id', row.id);
  if (touchErr) console.error('[report-share] view counter update failed', touchErr.message);

  const { data: org, error: orgErr } = await admin
    .from('organizations')
    .select('name')
    .eq('id', row.organization_id)
    .maybeSingle();
  if (orgErr) console.error('[report-share] org name lookup failed', orgErr.message);

  const body: Record<string, unknown> = {
    title: served.title,
    kind: row.kind,
    payload: served.payload,
    org_name: (org as { name: string } | null)?.name ?? null,
    created_at: row.created_at,
    expires_at: row.expires_at,
  };

  const payload = row.payload as { kind?: string; mode?: string; scope?: LiveScope; namesMasked?: boolean } | null;
  if (row.kind === 'leader-view' && payload?.mode === 'live' && payload.scope) {
    body.live_paused = refreshDisabled();
    try {
      const cachedAt = row.live_cached_at ? Date.parse(row.live_cached_at) : 0;
      const stale = Date.now() - cachedAt >= LIVE_CACHE_TTL_MS;
      if (row.live_cache) {
        // Always answer from the cache; a stale one is refreshed behind the
        // response (the scheduler keeps links in use warm anyway).
        body.live = sanitizeLiveLeaderData(row.live_cache, payload.scope, payload.namesMasked === true, normalizeSourceRows);
        body.live_stale = stale;
        if (stale && refreshDisabled()) body.live_paused = true;
        else if (stale) startBackgroundRefresh(admin, row);
      } else {
        // First open before the scheduler got to it: the reader gets the
        // snapshot now and the rows are built behind the response, so a
        // closed tab cannot lose the work and nobody waits on a cold load.
        if (refreshDisabled()) throw new Error('live-refresh-paused');
        body.live_building = true;
        startBackgroundRefresh(admin, row);
      }
    } catch (err) {
      // The stored snapshot still renders; the page says the live refresh failed.
      const detail = err instanceof Error ? err.message : String(err);
      console.error('[report-share] live load failed', detail);
      body.live_error = detail === 'scope-empty'
        ? 'This link has no leader or hiring managers in scope any more; showing the numbers from when this link was created.'
        : detail === 'live-refresh-paused'
          ? 'Live refresh is paused for this workspace; showing the numbers from when this link was created.'
          : 'Live numbers could not be loaded; showing the numbers from when this link was created.';
    }
  }

  // A snapshot never changes, but it can be revoked, so the browser must
  // come back and ask. A live body is different on every open anyway.
  return gzipJson(body, { ...cors.headers, 'Cache-Control': 'no-store' }, /\bgzip\b/.test(req.headers.get('accept-encoding') ?? ''));
});

function jsonResponse(
  status: number,
  body: unknown,
  corsHeaders: Record<string, string>,
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...corsHeaders },
  });
}
