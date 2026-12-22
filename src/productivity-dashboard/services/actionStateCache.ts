/**
 * actionStateCache — this browser's copy of a member's action states
 * (Mark done, Undo, dismissals), one per organization and user.
 *
 * The account is the source (public.user_action_states, migration 134);
 * actionStateStore.ts reads it and writes to it. This module is the fast
 * cache the action queue reads synchronously, and it holds no network code,
 * so anything that builds a queue can import it.
 *
 * Where states live:
 *   - Signed in to a workspace (a scope is set): localStorage under
 *     `platovue_action_marks:<orgId>:<userId>`. The key is per user, so a
 *     shared browser never shows one member's marks to another, and it is
 *     not a legacy key, so sign-out keeps it (legacyStoragePurge). It holds
 *     action ids and statuses only, never a name.
 *   - No workspace (demo, signed out, tests): the old per-dataset store,
 *     `platovue_action_states_<datasetId>` (actionQueueService), unchanged.
 *
 * Until the account has been read once in this browser (`synced`), the old
 * per-dataset stores (every one this browser holds, newest state per action)
 * show under the cache, so marks made before this release stay done on the
 * first paint and with no table (an older database).
 */
import type { ActionItem, ActionStateStore, ActionStatus, PersistedActionState } from '../types/actionTypes';

export interface ActionStateScope {
  orgId: string;
  userId: string;
}

export interface AccountActionCache {
  states: Record<string, PersistedActionState>;
  /** Written in this browser and not yet confirmed by the account: action id -> a token for that write. */
  pending: Record<string, string>;
  /** The account has been read at least once in this browser. */
  synced: boolean;
  /** This browser's marks have reached the account (the one-time upload is done). */
  uploaded: boolean;
}

const CACHE_PREFIX = 'platovue_action_marks';

export function accountCacheKey(scope: ActionStateScope): string {
  return `${CACHE_PREFIX}:${scope.orgId}:${scope.userId}`;
}

const STATUSES: ReadonlySet<string> = new Set<ActionStatus>(['OPEN', 'DONE', 'DISMISSED']);

export function isActionStatus(value: unknown): value is ActionStatus {
  return typeof value === 'string' && STATUSES.has(value);
}

function emptyCache(): AccountActionCache {
  return { states: {}, pending: {}, synced: false, uploaded: false };
}

/** The cache for a scope; an empty one when storage is blocked or holds something else. */
export function readAccountCache(scope: ActionStateScope): AccountActionCache {
  try {
    const raw = localStorage.getItem(accountCacheKey(scope));
    if (!raw) return emptyCache();
    const parsed = JSON.parse(raw) as Partial<AccountActionCache> | null;
    const cache = emptyCache();
    if (!parsed || typeof parsed !== 'object') return cache;
    for (const [id, state] of Object.entries(parsed.states ?? {})) {
      if (state && isActionStatus(state.status) && typeof state.updated_at === 'string') {
        cache.states[id] = { action_id: id, status: state.status, updated_at: state.updated_at };
      }
    }
    for (const [id, at] of Object.entries(parsed.pending ?? {})) {
      if (typeof at === 'string' && cache.states[id]) cache.pending[id] = at;
    }
    cache.synced = parsed.synced === true;
    cache.uploaded = parsed.uploaded === true;
    return cache;
  } catch {
    return emptyCache();
  }
}

export function writeAccountCache(scope: ActionStateScope, cache: AccountActionCache): void {
  try {
    localStorage.setItem(accountCacheKey(scope), JSON.stringify(cache));
  } catch {
    // Storage full or blocked: the account still has what was confirmed.
  }
}

// ---- Scope and change notices ------------------------------------------------

let activeScope: ActionStateScope | null = null;
let version = 0;
const listeners = new Set<() => void>();
let writer: ((scope: ActionStateScope) => void) | null = null;
let writes = 0;

/**
 * The workspace and member the queue reads and writes for; null for the old
 * per-dataset store. Set while rendering by the shell (AppLayoutV2 →
 * useAccountActionStates), on every page, so it never notifies; a queue keys
 * its memos on the scope itself (useActionStateMember).
 */
export function setActionStateScope(scope: ActionStateScope | null): void {
  if (scope?.orgId === activeScope?.orgId && scope?.userId === activeScope?.userId) return;
  activeScope = scope ? { orgId: scope.orgId, userId: scope.userId } : null;
}

export function getActionStateScope(): ActionStateScope | null {
  return activeScope;
}

/** For useSyncExternalStore: bumped whenever a scope's states change. */
export function subscribeActionStates(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function getActionStatesVersion(): number {
  return version;
}

export function notifyActionStatesChanged(): void {
  version += 1;
  for (const listener of Array.from(listeners)) listener();
}

/** actionStateStore registers how a local write reaches the account. */
export function onActionStateWritten(send: ((scope: ActionStateScope) => void) | null): void {
  writer = send;
}

// ---- Reads and writes the queue makes -----------------------------------------

/**
 * The states the queue applies for a scope: the cache, over the old
 * per-dataset store until the account has been read once.
 */
export function scopedActionStateStore(
  scope: ActionStateScope,
  datasetId: string,
  legacy: () => Record<string, PersistedActionState>
): ActionStateStore {
  const cache = readAccountCache(scope);
  const actions = cache.synced ? { ...cache.states } : { ...legacy(), ...cache.states };
  return { dataset_id: datasetId, actions, last_updated: new Date().toISOString() };
}

/** One state written in this browser: cached at once, then sent to the account. */
export function recordActionState(scope: ActionStateScope, actionId: string, status: ActionStatus): void {
  const cache = readAccountCache(scope);
  const at = new Date().toISOString();
  cache.states[actionId] = { action_id: actionId, status, updated_at: at };
  // Each write's own token: a second write in the same millisecond still reads as newer.
  writes += 1;
  cache.pending[actionId] = `${at}#${writes}`;
  writeAccountCache(scope, cache);
  notifyActionStatesChanged();
  writer?.(scope);
}

/**
 * A pace action's id ends in a hash of the people waiting
 * (`<id>:<stage>:<hash>`, paceService.paceActions), so it changes when they
 * do. Its base key (`<id>:<stage>`) stays, so a later week can tell the same
 * step on the same req. Null for every other action.
 */
export function paceBaseActionId(action: Pick<ActionItem, 'action_id' | 'action_type'>): string | null {
  if (action.action_type !== 'PACE_BEHIND') return null;
  const cut = action.action_id.lastIndexOf(':');
  if (cut <= 0) return null;
  const base = action.action_id.slice(0, cut);
  return base.includes(':') ? base : null;
}
