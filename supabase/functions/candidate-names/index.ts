// candidate-names: the one function that touches a candidate name in plaintext.
// Design: docs/candidate-names-design-2026-09-22.md (D6, section 4).
//
// Every action verifies the caller's JWT, their membership of a live
// organization, and then the rule for the action: `resolve` needs the
// candidate_names.view grant; everything else needs the org admin role.
// The audit row is written before any decrypt, and nothing is returned if
// it cannot be. Responses carry codes, never database error text, and
// console output is counts and codes.
//
// Deploy from the repo root: supabase functions deploy candidate-names

import { serve } from 'https://deno.land/std@0.177.0/http/server.ts';
import { createClient, SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { buildCorsHeaders } from '../_shared/cors.ts';
import {
  CandidateNamesError,
  decryptCandidateName,
  initialsOf,
  isCanonicalUuid,
  loadKeys,
  normalizeName,
} from '../_shared/candidateNames.ts';
import {
  StoreError,
  chunk,
  finishNameAccess,
  loadStoreRows,
  recordNameAccess,
  storeCandidateNames,
  tombstoneCandidateNames,
  type StoreRow,
} from '../_shared/candidateNamesStore.ts';
import { isDelegatedToken } from '../_shared/delegatedToken.ts';

const RESOLVE_MAX_IDS = 200;
const INGEST_MAX_ENTRIES = 2000;
const CHUNK_ROWS = 1000;
const MAX_ID_LENGTH = 500;
const VIEW_PERMISSION = 'candidate_names.view';

type Json = Record<string, unknown>;

interface Caller {
  userId: string;
  organizationId: string;   // canonical text from the membership row
  role: string;
}

class Refusal extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string) {
    super(code);
    this.status = status;
    this.code = code;
  }
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((v) => typeof v === 'string');
}

async function audit(
  admin: SupabaseClient,
  organizationId: string,
  userId: string | null,
  action: string,
  extra: { personKeys?: string[]; requested?: number; reason?: string; target?: string } = {},
): Promise<number | null> {
  try {
    return await recordNameAccess(admin, organizationId, userId, action, extra);
  } catch {
    console.error('[candidate-names] audit_unavailable', action);
    throw new Refusal(503, 'audit_unavailable');
  }
}

async function personKeysFor(admin: SupabaseClient, organizationId: string, candidateIds: string[]): Promise<Map<string, string>> {
  const keys = new Map<string, string>();
  for (const ids of chunk(candidateIds, INGEST_MAX_ENTRIES)) {
    const { data, error } = await admin.rpc('candidate_person_keys', { p_org: organizationId, p_candidate_ids: ids });
    if (error) throw new Refusal(503, 'lookup_unavailable');
    for (const row of (data ?? []) as Array<{ candidate_id: string; person_key: string }>) {
      if (row.person_key) keys.set(row.candidate_id, row.person_key);
    }
  }
  return keys;
}

// ---------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------

/** Work that must finish but need not hold the response (the audit's returned count). */
function afterResponse(work: Promise<unknown>): Promise<unknown> {
  const runtime = (globalThis as { EdgeRuntime?: { waitUntil?: (p: Promise<unknown>) => void } }).EdgeRuntime;
  const guarded = work.catch(() => console.error('[candidate-names] finish_failed'));
  if (runtime?.waitUntil) {
    runtime.waitUntil(guarded);
    return Promise.resolve();
  }
  return guarded;
}

interface ReadRow {
  candidate_id: string;
  person_key: string;
  ciphertext: string | null;
  iv: string | null;
  key_version: number | null;
  anonymized_at: string | null;
}

async function resolve(admin: SupabaseClient, caller: Caller, body: Json): Promise<Json> {
  const ids = body.candidate_ids;
  if (!isStringArray(ids) || ids.length === 0 || ids.length > RESOLVE_MAX_IDS || ids.some((id) => !id || id.length > MAX_ID_LENGTH)) {
    throw new Refusal(400, 'too_many_ids');
  }
  const unique = [...new Set(ids)];

  // One transaction: the grant check, the person-key lookup, the audit row
  // (with its rate rule) and the store read. Ciphertext comes back only when
  // the audit row was written.
  const [{ data, error }] = await Promise.all([
    admin.rpc('read_candidate_names', { p_org: caller.organizationId, p_user: caller.userId, p_candidate_ids: unique }),
    loadKeys().catch(() => null),
  ]);
  if (error || !data) {
    console.error('[candidate-names] audit_unavailable', 'read');
    throw new Refusal(503, 'audit_unavailable');
  }
  const result = data as { status: string; level?: string; audit_id?: number; rows?: ReadRow[] };
  if (result.status === 'no_permission') throw new Refusal(403, 'no_permission');
  if (result.status === 'rate_limited') throw new Refusal(429, 'rate_limited');
  // 'ok_initials' (migration 110): the reader may see initials only. A full
  // name is reduced here and never leaves the function.
  const level: 'full' | 'initials' | null = result.status === 'ok' ? 'full' : result.status === 'ok_initials' ? 'initials' : null;
  if (!level) throw new Refusal(503, 'audit_unavailable');

  try {
    await loadKeys();
  } catch {
    throw new Refusal(503, 'key_unavailable');
  }

  const nameByCandidate = new Map<string, string>();
  const nameByKey = new Map<string, string>();
  let integrity = 0;
  for (const row of result.rows ?? []) {
    if (row.anonymized_at || !row.ciphertext || !row.iv || row.key_version == null) continue;
    let name = nameByKey.get(row.person_key);
    if (name === undefined) {
      try {
        name = await decryptCandidateName(caller.organizationId, row.person_key, { ciphertext: row.ciphertext, iv: row.iv, key_version: row.key_version });
        nameByKey.set(row.person_key, name);
      } catch (err) {
        if (err instanceof CandidateNamesError && err.code === 'key_unavailable') throw new Refusal(503, 'key_unavailable');
        integrity += 1;
        nameByKey.set(row.person_key, '');
        continue;
      }
    }
    if (name) nameByCandidate.set(row.candidate_id, level === 'initials' ? initialsOf(name) : name);
  }

  const names: Record<string, string> = {};
  const missing: string[] = [];
  for (const id of unique) {
    const name = nameByCandidate.get(id);
    if (name) names[id] = name;
    else missing.push(id);
  }

  const auditId = result.audit_id ?? null;
  const returned = Object.keys(names).length;
  await afterResponse((async () => {
    if (integrity > 0) {
      console.error('[candidate-names] integrity', integrity);
      await audit(admin, caller.organizationId, caller.userId, 'read', { requested: integrity, reason: 'integrity' });
    }
    await finishNameAccess(admin, auditId, returned);
  })());
  return { names, missing, level };
}

function requireAdmin(caller: Caller): void {
  if (caller.role !== 'admin') throw new Refusal(403, 'not_admin');
}

async function ingest(admin: SupabaseClient, caller: Caller, body: Json): Promise<Json> {
  requireAdmin(caller);
  const entries = body.entries;
  if (!Array.isArray(entries) || entries.length === 0 || entries.length > INGEST_MAX_ENTRIES) throw new Refusal(400, 'too_many_entries');
  const skipped: Record<string, number> = {};
  const skip = (reason: string) => { skipped[reason] = (skipped[reason] ?? 0) + 1; };
  const accepted: Array<{ personKey: string; name: string }> = [];
  for (const raw of entries as unknown[]) {
    const entry = raw as { candidate_id?: unknown; name?: unknown } | null;
    const id = typeof entry?.candidate_id === 'string' ? entry.candidate_id.trim() : '';
    if (!id) { skip('bad_entry'); continue; }
    if (id.length > MAX_ID_LENGTH) { skip('long_id'); continue; }
    if (id.startsWith('gh-app-')) { skip('greenhouse_id'); continue; }
    const name = normalizeName(entry?.name);
    if (!name) { skip(typeof entry?.name === 'string' && entry.name.trim() ? 'long_name' : 'empty_name'); continue; }
    accepted.push({ personKey: `csv:${id}`, name });
  }
  let stored = 0;
  if (accepted.length) {
    try {
      const result = await storeCandidateNames(admin, caller.organizationId, accepted);
      stored = result.stored;
      for (const [reason, n] of Object.entries(result.skipped)) skipped[reason] = (skipped[reason] ?? 0) + n;
    } catch (err) {
      if (err instanceof CandidateNamesError) throw new Refusal(503, err.code);
      throw err;
    }
  }
  const auditId = await audit(admin, caller.organizationId, caller.userId, 'ingest', { requested: entries.length });
  await finishNameAccess(admin, auditId, stored);
  return { stored, skipped };
}

async function migrateLegacy(admin: SupabaseClient, caller: Caller): Promise<Json> {
  requireAdmin(caller);
  const { data, error } = await admin
    .from('candidates')
    .select('candidate_id, name')
    .eq('organization_id', caller.organizationId)
    .not('name', 'is', null)
    .limit(CHUNK_ROWS);
  if (error) {
    // 42703: the column is already gone (migration 081 applied). Nothing left to move.
    if ((error as { code?: string }).code === '42703') return { migrated: 0, remaining: 0, column_dropped: true };
    throw new Refusal(503, 'store_unavailable');
  }
  const rows = (data ?? []) as Array<{ candidate_id: string; name: string | null }>;
  const ids = rows.map((r) => r.candidate_id);
  const keyByCandidate = ids.length ? await personKeysFor(admin, caller.organizationId, ids) : new Map<string, string>();
  const entries: Array<{ personKey: string; name: string }> = [];
  let unusable = 0;
  for (const row of rows) {
    const key = keyByCandidate.get(row.candidate_id);
    const name = normalizeName(row.name);
    if (key && name) entries.push({ personKey: key, name });
    else unusable += 1;
  }
  let stored = 0;
  if (entries.length) {
    try {
      stored = (await storeCandidateNames(admin, caller.organizationId, entries)).stored;
    } catch (err) {
      if (err instanceof CandidateNamesError) throw new Refusal(503, err.code);
      throw err;
    }
  }
  if (ids.length) {
    const { error: nullError } = await admin.rpc('null_candidate_names', { p_org: caller.organizationId, p_ids: ids });
    if (nullError) throw new Refusal(503, 'store_unavailable');
  }
  const { count, error: countError } = await admin
    .from('candidates')
    .select('candidate_id', { count: 'exact', head: true })
    .eq('organization_id', caller.organizationId)
    .not('name', 'is', null);
  if (countError) throw new Refusal(503, 'store_unavailable');
  const auditId = await audit(admin, caller.organizationId, caller.userId, 'migrate', { requested: rows.length });
  await finishNameAccess(admin, auditId, stored);
  return { migrated: stored, unusable, remaining: count ?? 0 };
}

async function anonymize(admin: SupabaseClient, caller: Caller, body: Json): Promise<Json> {
  requireAdmin(caller);
  const keys = new Set<string>();
  if (isStringArray(body.person_keys)) {
    for (const key of body.person_keys) {
      if (/^(gh|csv):.+/.test(key) && key.length <= 512) keys.add(key);
      else throw new Refusal(400, 'bad_person_key');
    }
  }
  if (isStringArray(body.candidate_ids)) {
    if (body.candidate_ids.length > INGEST_MAX_ENTRIES) throw new Refusal(400, 'too_many_ids');
    for (const key of (await personKeysFor(admin, caller.organizationId, body.candidate_ids)).values()) keys.add(key);
  }
  if (keys.size === 0) throw new Refusal(400, 'nothing_to_anonymize');
  const personKeys = [...keys];
  const tombstoned = await tombstoneCandidateNames(admin, caller.organizationId, personKeys);
  await audit(admin, caller.organizationId, caller.userId, 'anonymize', { personKeys, requested: tombstoned });
  return { anonymized: tombstoned };
}

async function rotate(admin: SupabaseClient, caller: Caller): Promise<Json> {
  requireAdmin(caller);
  let current: number;
  try {
    current = (await loadKeys(true)).current;
  } catch {
    throw new Refusal(503, 'key_unavailable');
  }
  const { data, error } = await admin
    .from('candidate_names')
    .select('person_key, ciphertext, iv, key_version, name_hmac, anonymized_at')
    .eq('organization_id', caller.organizationId)
    .is('anonymized_at', null)
    .lt('key_version', current)
    .limit(CHUNK_ROWS);
  if (error) throw new Refusal(503, 'store_unavailable');
  const rows = (data ?? []) as StoreRow[];
  const entries: Array<{ personKey: string; name: string }> = [];
  let integrity = 0;
  for (const row of rows) {
    try {
      entries.push({
        personKey: row.person_key,
        name: await decryptCandidateName(caller.organizationId, row.person_key, { ciphertext: row.ciphertext!, iv: row.iv!, key_version: row.key_version! }),
      });
    } catch (err) {
      if (err instanceof CandidateNamesError && err.code === 'key_unavailable') throw new Refusal(503, 'key_unavailable');
      integrity += 1;
    }
  }
  const rotated = entries.length ? (await storeCandidateNames(admin, caller.organizationId, entries)).stored : 0;
  const { count, error: countError } = await admin
    .from('candidate_names')
    .select('person_key', { count: 'exact', head: true })
    .eq('organization_id', caller.organizationId)
    .is('anonymized_at', null)
    .lt('key_version', current);
  if (countError) throw new Refusal(503, 'store_unavailable');
  const auditId = await audit(admin, caller.organizationId, caller.userId, 'rotate', { requested: rows.length, reason: integrity ? 'integrity' : undefined });
  await finishNameAccess(admin, auditId, rotated);
  return { rotated, remaining: count ?? 0, integrity };
}

// ---------------------------------------------------------------------------
// Handler
// ---------------------------------------------------------------------------

async function authenticate(admin: SupabaseClient, req: Request, organizationId: string, action: string): Promise<Caller> {
  const jwt = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '').trim();
  if (!jwt) throw new Refusal(401, 'unauthenticated');
  const { data, error } = await admin.auth.getUser(jwt);
  const user = data?.user;
  if (error || !user) throw new Refusal(401, 'unauthenticated');
  // A connected app (OAuth token) never reads candidate names.
  if (isDelegatedToken(jwt)) throw new Refusal(403, 'connected_app');

  const [{ data: membership, error: memberError }, { data: org, error: orgError }] = await Promise.all([
    admin.from('organization_members').select('organization_id, role').eq('organization_id', organizationId).eq('user_id', user.id).maybeSingle(),
    admin.from('organizations').select('id, deleted_at').eq('id', organizationId).maybeSingle(),
  ]);
  if (memberError || orgError) throw new Refusal(503, 'lookup_unavailable');
  if (!membership) {
    if (action === 'resolve') await audit(admin, organizationId, user.id, 'read_denied', { reason: 'not_member' }).catch(() => null);
    throw new Refusal(403, 'not_member');
  }
  if (!org || org.deleted_at) throw new Refusal(403, 'not_member');

  return { userId: user.id, organizationId: String(membership.organization_id).toLowerCase(), role: String(membership.role) };
}

serve(async (req: Request) => {
  // The browser preflights every call (JSON body, Authorization header); the
  // allowed request headers must be named or the preflight fails.
  const cors = buildCorsHeaders(req, { 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type' });
  const headers = { ...cors.headers, 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'Pragma': 'no-cache' };
  const json = (status: number, body: Json) => new Response(JSON.stringify(body), { status, headers });

  if (req.method === 'OPTIONS') return new Response(null, { status: cors.allowed ? 204 : 403, headers: cors.headers });
  if (!cors.allowed) return json(403, { error: 'origin_not_allowed' });
  if (req.method !== 'POST') return json(405, { error: 'method_not_allowed' });

  let body: Json;
  try {
    body = (await req.json()) as Json;
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error('shape');
  } catch {
    return json(400, { error: 'bad_request' });
  }

  const organizationId = typeof body.organization_id === 'string' ? body.organization_id.trim().toLowerCase() : '';
  if (!isCanonicalUuid(organizationId)) return json(400, { error: 'bad_request' });
  const action = typeof body.action === 'string' ? body.action : '';

  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!supabaseUrl || !serviceRoleKey) return json(503, { error: 'not_configured' });
  const admin = createClient(supabaseUrl, serviceRoleKey, { auth: { autoRefreshToken: false, persistSession: false } });

  try {
    const caller = await authenticate(admin, req, organizationId, action);
    switch (action) {
      case 'resolve': return json(200, await resolve(admin, caller, body));
      case 'ingest': return json(200, await ingest(admin, caller, body));
      case 'migrate_legacy': return json(200, await migrateLegacy(admin, caller));
      case 'anonymize': return json(200, await anonymize(admin, caller, body));
      case 'rotate': return json(200, await rotate(admin, caller));
      default: return json(400, { error: 'unknown_action' });
    }
  } catch (err) {
    if (err instanceof Refusal) {
      if (err.status >= 500) console.error('[candidate-names]', err.code);
      return json(err.status, { error: err.code });
    }
    if (err instanceof StoreError) {
      console.error('[candidate-names]', err.code);
      return json(503, { error: err.code });
    }
    if (err instanceof CandidateNamesError) {
      console.error('[candidate-names]', err.code);
      return json(503, { error: err.code });
    }
    console.error('[candidate-names] failed', action);
    return json(500, { error: 'failed' });
  }
});
