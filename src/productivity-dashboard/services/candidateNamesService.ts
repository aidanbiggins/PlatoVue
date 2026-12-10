/**
 * Candidate names live only in the encrypted store behind the candidate-names
 * edge function (docs/candidate-names-design-2026-09-22.md, D6 and D7). This
 * module is the browser's only way to a name: it asks the function for the
 * ids on screen, keeps the answers in memory for at most NAME_TTL_MS, and
 * forgets them on sign-out, on an organization switch, when the account's
 * permission is withdrawn, or the moment the server says the account may no
 * longer see them. A clear also cancels requests in flight and makes any
 * answer still on its way obsolete, so nothing it returns lands in memory. Nothing here touches localStorage,
 * sessionStorage or IndexedDB, and nothing here logs a name.
 */
import { supabase } from '../../lib/supabase';

export type CandidateNamesStatus = 'ok' | 'denied' | 'unavailable';

export interface ResolvedNames {
  names: Map<string, string>;
  status: CandidateNamesStatus;
}

/** The function refuses more than this many ids per call. */
export const RESOLVE_BATCH_SIZE = 200;

/**
 * How long a resolved name is served from memory before the server is asked
 * again. The server re-checks the grant on every ask, so this is the longest
 * a revoked account keeps seeing names it already had (with the permission
 * re-read in AuthContext on the same period).
 */
export const NAME_TTL_MS = 5 * 60_000;

/** `known` holds when each id was last answered by the server. */
type OrgCache = { names: Map<string, string>; known: Map<string, number> };

const cache = new Map<string, OrgCache>();
const inFlight = new Map<string, Promise<CandidateNamesStatus>>();
const orgHasNames = new Map<string, boolean>();
const controllers = new Set<AbortController>();
/** Bumped by every clear; an answer from an older generation is dropped. */
let generation = 0;
let deniedListener: (() => void) | null = null;

function orgCache(orgId: string): OrgCache {
  let entry = cache.get(orgId);
  if (!entry) {
    entry = { names: new Map(), known: new Map() };
    cache.set(orgId, entry);
  }
  return entry;
}

function isFresh(entry: OrgCache, id: string, now = Date.now()): boolean {
  const at = entry.known.get(id);
  return at !== undefined && now - at < NAME_TTL_MS;
}

/** AuthContext registers this so a 403 re-reads the account's permissions. */
export function onCandidateNamesDenied(listener: (() => void) | null): void {
  deniedListener = listener;
}

/** Forget every resolved name (one organization, or all of them). */
export function clearCandidateNames(orgId?: string): void {
  generation += 1;
  for (const controller of controllers) controller.abort();
  controllers.clear();
  if (orgId) {
    cache.delete(orgId);
    orgHasNames.delete(orgId);
  } else {
    cache.clear();
    orgHasNames.clear();
  }
  inFlight.clear();
}

async function accessToken(): Promise<string | null> {
  if (!supabase) return null;
  try {
    const { data } = await supabase.auth.getSession();
    return data.session?.access_token ?? null;
  } catch {
    return null;
  }
}

function functionUrl(): string | null {
  const base = process.env.REACT_APP_SUPABASE_URL;
  return base ? `${base}/functions/v1/candidate-names` : null;
}

async function callFunction(body: Record<string, unknown>): Promise<{ status: number; json: Record<string, unknown> | null }> {
  const url = functionUrl();
  const token = await accessToken();
  if (!url || !token) return { status: 0, json: null };
  const controller = new AbortController();
  controllers.add(controller);
  const timer = setTimeout(() => controller.abort(), 15_000);
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        apikey: process.env.REACT_APP_SUPABASE_ANON_KEY || '',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    let json: Record<string, unknown> | null = null;
    try { json = await response.json(); } catch { json = null; }
    return { status: response.status, json };
  } catch {
    return { status: 0, json: null };
  } finally {
    clearTimeout(timer);
    controllers.delete(controller);
  }
}

async function resolveBatch(orgId: string, ids: string[]): Promise<CandidateNamesStatus> {
  const key = `${orgId}\u0001${ids.join('\u0001')}`;
  const pending = inFlight.get(key);
  if (pending) return pending;
  const startedIn = generation;
  const run = (async (): Promise<CandidateNamesStatus> => {
    const { status, json } = await callFunction({ action: 'resolve', organization_id: orgId, candidate_ids: ids });
    // Cleared while this was on its way (sign-out, org switch, a revoke):
    // the answer belongs to a session that no longer exists.
    if (startedIn !== generation) return 'unavailable';
    if (status === 200 && json && typeof json.names === 'object' && json.names) {
      const entry = orgCache(orgId);
      const answered = json.names as Record<string, unknown>;
      const now = Date.now();
      for (const id of ids) {
        const name = answered[id];
        if (typeof name === 'string' && name) {
          entry.names.set(id, name);
          entry.known.set(id, now);
        } else {
          // No name now (never ingested, or forgotten since): drop what
          // memory held, and ask again next time so an ingest shows up.
          entry.names.delete(id);
          entry.known.delete(id);
        }
      }
      return 'ok';
    }
    if (status === 403) {
      clearCandidateNames(orgId);
      deniedListener?.();
      return 'denied';
    }
    return 'unavailable';
  })();
  inFlight.set(key, run);
  try {
    return await run;
  } finally {
    inFlight.delete(key);
  }
}

/**
 * Names for the ids on screen. Ids already resolved come from memory; ids
 * without a name are asked again, so a name ingested a minute ago shows on
 * the next open. A denial empties the organization's memory so nothing
 * lingers after a revoke.
 */
export async function resolveCandidateNames(orgId: string, candidateIds: string[], signal?: AbortSignal): Promise<ResolvedNames> {
  const startedIn = generation;
  const entry = orgCache(orgId);
  const unique = [...new Set(candidateIds.filter(Boolean))];
  const now = Date.now();
  const unknown = unique.filter((id) => !isFresh(entry, id, now));
  let status: CandidateNamesStatus = 'ok';
  for (let i = 0; i < unknown.length; i += RESOLVE_BATCH_SIZE) {
    // The asker has gone (the drawer closed, the page changed): ask no more
    // batches. A batch already in flight finishes, since another caller may
    // share it.
    if (signal?.aborted) return { names: new Map(), status: 'ok' };
    const result = await resolveBatch(orgId, unknown.slice(i, i + RESOLVE_BATCH_SIZE));
    if (result === 'denied') return { names: new Map(), status: 'denied' };
    if (result === 'unavailable') status = 'unavailable';
  }
  if (signal?.aborted) return { names: new Map(), status: 'ok' };
  if (startedIn !== generation) return { names: new Map(), status: 'unavailable' };
  const current = orgCache(orgId);
  const names = new Map<string, string>();
  const answeredBy = Date.now();
  for (const id of unique) {
    const name = current.names.get(id);
    if (name && isFresh(current, id, answeredBy)) names.set(id, name);
  }
  return { names, status };
}

/**
 * Names already in memory, without a request: lets a table that opens on
 * people seen before paint their names on the first frame.
 */
export function peekCandidateNames(orgId: string, candidateIds: readonly string[]): Map<string, string> {
  const entry = cache.get(orgId);
  const names = new Map<string, string>();
  if (!entry) return names;
  const now = Date.now();
  for (const id of candidateIds) {
    const name = entry.names.get(id);
    if (name && isFresh(entry, id, now)) names.set(id, name);
  }
  return names;
}

/** Warm memory for ids the viewer is about to see (the next page). Errors are ignored. */
export function prefetchCandidateNames(orgId: string, candidateIds: readonly string[]): void {
  const entry = orgCache(orgId);
  const now = Date.now();
  const unknown = [...new Set(candidateIds.filter((id) => id && !isFresh(entry, id, now)))];
  if (unknown.length) void resolveCandidateNames(orgId, unknown).catch(() => undefined);
}

/** Whether the organization holds any names at all (so "hidden" can be told apart from "none"). */
export async function organizationHasCandidateNames(orgId: string): Promise<boolean> {
  const cached = orgHasNames.get(orgId);
  if (cached !== undefined) return cached;
  if (!supabase) return false;
  try {
    const { data, error } = await supabase.rpc('org_has_candidate_names', { p_org: orgId });
    const value = !error && data === true;
    orgHasNames.set(orgId, value);
    return value;
  } catch {
    return false;
  }
}

export interface IngestOutcome {
  stored: number;
  skipped: number;
  /** Set when a chunk could not be stored at all; the names in it were not kept. */
  failed: number;
}

/** CSV import: send the names beside the rows to the store. Admins only; chunks of 2,000. */
export async function ingestCandidateNames(orgId: string, entries: Array<{ candidate_id: string; name: string }>): Promise<IngestOutcome> {
  const outcome: IngestOutcome = { stored: 0, skipped: 0, failed: 0 };
  for (let i = 0; i < entries.length; i += 2000) {
    const chunk = entries.slice(i, i + 2000);
    const { status, json } = await callFunction({ action: 'ingest', organization_id: orgId, entries: chunk });
    if (status === 200 && json) {
      outcome.stored += Number(json.stored ?? 0);
      const skipped = (json.skipped ?? {}) as Record<string, number>;
      outcome.skipped += Object.values(skipped).reduce((n, v) => n + Number(v || 0), 0);
    } else {
      outcome.failed += chunk.length;
    }
  }
  orgHasNames.delete(orgId);
  return outcome;
}
