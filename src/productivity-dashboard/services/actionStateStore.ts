/**
 * actionStateStore — Mark done is saved to the account, not the browser.
 *
 * A member's action states live in public.user_action_states (migration
 * 134): their own rows, per organization. This browser keeps a copy
 * (actionStateCache) that the queue reads at once; this module fills it from
 * the account and sends what was written here.
 *
 *   - Load (on open and whenever the data changes): the account's rows win
 *     over the cache, except states written here that the account has not
 *     confirmed yet (`pending`), which win and are sent again. A write that
 *     failed is retried this way.
 *   - The one-time upload: when the account holds no rows for this member
 *     and organization, the marks this browser holds (DONE or DISMISSED, in
 *     the cache or any of the old per-dataset stores, newest per action) are
 *     sent once, so nothing marked before this release comes back. The old
 *     stores carry no organization, so a member of two organizations may send
 *     the other's ids too; they never match an action here.
 *   - Write (Mark done, Mark selected done, Undo, a dismissal): cached at
 *     once (actionStateCache.recordActionState), then upserted. Undo writes
 *     OPEN; nothing deletes a row.
 *   - No table yet (an older database, PGRST205 / 42P01 / 404), a refusal
 *     (42501) or no Supabase at all: quietly this browser only for that
 *     member and organization for the rest of the session (a super admin
 *     refused in an organization they do not belong to still saves in their
 *     own). Pending states go up on a later session that can.
 *   - A write the account confirms while a load is reading it wins over that
 *     read, which may have been taken before the write landed.
 */
import { supabase } from '../../lib/supabase';
import { boundedQuery } from './boundedQuery';
import type { ActionStatus, PersistedActionState } from '../types/actionTypes';
import {
  ActionStateScope,
  accountCacheKey,
  isActionStatus,
  notifyActionStatesChanged,
  onActionStateWritten,
  readAccountCache,
  writeAccountCache,
} from './actionStateCache';
import { loadAllDatasetActionStates } from './actionQueueService';

export interface ActionStateRow {
  action_id: string;
  status: ActionStatus;
  updated_at: string;
}

/**
 * `localOnly`: stop asking for the rest of the session, because the table is
 * not there yet or the account refuses this member (42501, e.g. a super admin
 * viewing an organization they do not belong to). Otherwise retry on the next load.
 */
export type BackendResult<T> = { ok: true; value: T } | { ok: false; localOnly: boolean };

/** How the store reaches the account; replaced in tests. */
export interface ActionStateBackend {
  fetch(scope: ActionStateScope): Promise<BackendResult<ActionStateRow[]>>;
  upsert(scope: ActionStateScope, rows: ActionStateRow[]): Promise<BackendResult<void>>;
}

const TABLE = 'user_action_states';
const PAGE = 1000;
const UPSERT_CHUNK = 500;
const TIMEOUT_MS = 15000;
const MISSING_OBJECT_CODES = new Set(['PGRST202', 'PGRST205', '42P01', '42883']);
const REFUSED_CODE = '42501';

function isLocalOnly(error: { code?: string } | null, status?: number): boolean {
  return status === 404 || (!!error?.code && (MISSING_OBJECT_CODES.has(error.code) || error.code === REFUSED_CODE));
}

const supabaseBackend: ActionStateBackend = {
  async fetch(scope) {
    if (!supabase) return { ok: false, localOnly: true };
    try {
      const rows: ActionStateRow[] = [];
      // Keyset pages by action id: no OFFSET, no exact count.
      let after: string | null = null;
      for (;;) {
        let query = supabase
          .from(TABLE)
          .select('action_id,status,updated_at')
          .eq('organization_id', scope.orgId)
          .eq('user_id', scope.userId)
          .order('action_id', { ascending: true })
          .limit(PAGE);
        if (after !== null) query = query.gt('action_id', after);
        const { data, error, status } = await boundedQuery(query, 'Action states', TIMEOUT_MS);
        if (error) return { ok: false, localOnly: isLocalOnly(error, status) };
        const page = (data ?? []) as ActionStateRow[];
        rows.push(...page);
        if (page.length < PAGE) break;
        after = page[page.length - 1].action_id;
      }
      return { ok: true, value: rows };
    } catch {
      return { ok: false, localOnly: false };
    }
  },
  async upsert(scope, rows) {
    if (!supabase) return { ok: false, localOnly: true };
    try {
      for (let i = 0; i < rows.length; i += UPSERT_CHUNK) {
        const chunk = rows.slice(i, i + UPSERT_CHUNK).map(row => ({
          organization_id: scope.orgId,
          user_id: scope.userId,
          action_id: row.action_id,
          status: row.status,
          updated_at: row.updated_at,
        }));
        const { error, status } = await boundedQuery(
          supabase.from(TABLE).upsert(chunk, { onConflict: 'organization_id,user_id,action_id' }),
          'Action states',
          TIMEOUT_MS
        );
        if (error) return { ok: false, localOnly: isLocalOnly(error, status) };
      }
      return { ok: true, value: undefined };
    } catch {
      return { ok: false, localOnly: false };
    }
  },
};

let backend: ActionStateBackend = supabaseBackend;
/** Scopes with no table, no Supabase, or refused: stop asking for them for the rest of the session. */
const localOnlyScopes = new Set<string>();
/** Every write the account confirmed this session, per scope: action id -> the order it was confirmed in and what was sent. */
const confirmed = new Map<string, Map<string, { seq: number; state: PersistedActionState }>>();
let confirmSeq = 0;
const loads = new Map<string, Promise<boolean>>();
const flushes = new Map<string, Promise<void>>();
const flushAgain = new Set<string>();

/** Tests: swap the account for a fake, and forget what the session learned. */
export function setActionStateBackend(next: ActionStateBackend | null): void {
  backend = next ?? supabaseBackend;
  localOnlyScopes.clear();
  confirmed.clear();
  loads.clear();
  flushes.clear();
  flushAgain.clear();
}

/** This scope (or, with none given, any scope) works from this browser only for the rest of the session. */
export function isActionStateTableMissing(scope?: ActionStateScope): boolean {
  return scope ? localOnlyScopes.has(accountCacheKey(scope)) : localOnlyScopes.size > 0;
}

function sameStates(a: Record<string, PersistedActionState>, b: Record<string, PersistedActionState>): boolean {
  const keys = Object.keys(a);
  if (keys.length !== Object.keys(b).length) return false;
  return keys.every(id => b[id]?.status === a[id].status);
}

/**
 * Read the account into this browser's cache, then send what is pending.
 * Resolves true when the states the queue applies changed.
 */
export function loadAccountActionStates(scope: ActionStateScope, datasetId: string): Promise<boolean> {
  const key = `${accountCacheKey(scope)}|${datasetId}`;
  const running = loads.get(key);
  if (running) return running;
  const run = (async () => {
    // Registered before any work, so a finished run never stays in the map.
    await Promise.resolve();
    try {
      const scopeKey = accountCacheKey(scope);
      if (localOnlyScopes.has(scopeKey)) return false;
      const readFrom = confirmSeq;
      const result = await backend.fetch(scope);
      if (!result.ok) {
        if (result.localOnly) localOnlyScopes.add(scopeKey);
        return false;
      }
      const before = readAccountCache(scope);
      const states: Record<string, PersistedActionState> = {};
      for (const row of result.value) {
        if (isActionStatus(row.status)) states[row.action_id] = { action_id: row.action_id, status: row.status, updated_at: row.updated_at };
      }
      // Confirmed while this read was in flight: the read may predate it.
      for (const [id, write] of Array.from(confirmed.get(scopeKey) ?? [])) {
        if (write.seq > readFrom) states[id] = write.state;
      }
      const pending: Record<string, string> = {};
      for (const [id, at] of Object.entries(before.pending)) {
        if (!before.states[id]) continue;
        states[id] = before.states[id];
        pending[id] = at;
      }
      const uploaded = before.uploaded || result.value.length > 0;
      if (!uploaded) {
        // The one-time upload: this browser's marks, the cache over the dataset's old store.
        const legacy = loadAllDatasetActionStates();
        for (const source of [before.states, legacy]) {
          for (const [id, state] of Object.entries(source)) {
            if (pending[id] || (source === legacy && before.states[id])) continue;
            if (!state || (state.status !== 'DONE' && state.status !== 'DISMISSED')) continue;
            const at = typeof state.updated_at === 'string' ? state.updated_at : new Date().toISOString();
            states[id] = { action_id: id, status: state.status, updated_at: at };
            pending[id] = at;
          }
        }
      }
      writeAccountCache(scope, { states, pending, synced: true, uploaded });
      const changed = !before.synced || !sameStates(before.states, states);
      if (changed) notifyActionStatesChanged();
      await flushActionStates(scope);
      return changed;
    } finally {
      loads.delete(key);
    }
  })();
  loads.set(key, run);
  return run;
}

/**
 * Send every pending state; what the account confirms stops being pending.
 * A failure keeps them for the next load, and so does a scope whose account
 * has not been read in this browser yet (that load sends them).
 */
export function flushActionStates(scope: ActionStateScope): Promise<void> {
  const key = accountCacheKey(scope);
  const running = flushes.get(key);
  if (running) {
    flushAgain.add(key);
    return running;
  }
  const run = (async () => {
    await Promise.resolve();
    try {
      do {
        flushAgain.delete(key);
        if (localOnlyScopes.has(key)) return;
        const cache = readAccountCache(scope);
        // Not before the account has been read here: a write landing first would
        // make it look used, and the one-time upload of older marks would never run.
        if (!cache.synced) return;
        const sent = { ...cache.pending };
        const rows: ActionStateRow[] = Object.keys(sent).map(id => ({
          action_id: id,
          status: cache.states[id].status,
          updated_at: cache.states[id].updated_at,
        }));
        if (rows.length === 0) return;
        const result = await backend.upsert(scope, rows);
        if (!result.ok) {
          if (result.localOnly) localOnlyScopes.add(key);
          return;
        }
        let done = confirmed.get(key);
        if (!done) confirmed.set(key, (done = new Map()));
        for (const row of rows) {
          confirmSeq += 1;
          done.set(row.action_id, { seq: confirmSeq, state: { action_id: row.action_id, status: row.status, updated_at: row.updated_at } });
        }
        // A state written again while this was in flight stays pending.
        const after = readAccountCache(scope);
        for (const id of Object.keys(sent)) {
          if (after.pending[id] === sent[id]) delete after.pending[id];
        }
        after.uploaded = true;
        writeAccountCache(scope, after);
      } while (flushAgain.has(key));
    } finally {
      flushes.delete(key);
    }
  })();
  flushes.set(key, run);
  return run;
}

onActionStateWritten(scope => { void flushActionStates(scope); });
