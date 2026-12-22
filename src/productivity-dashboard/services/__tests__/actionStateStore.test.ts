// Mark done is saved to the account: the store fills this browser's cache
// from the account (the account wins, except states not yet confirmed and the
// one-time upload), Undo reopens the row, a failed write is kept and retried,
// and with no table the queue works from this browser alone, as before.

import type { ActionItem, ActionStateStore } from '../../types/actionTypes';
import { applyPersistedStates, loadActionStates, saveActionState, saveActionStateFor } from '../actionQueueService';
import { accountCacheKey, readAccountCache, setActionStateScope } from '../actionStateCache';
import type { ActionStateScope } from '../actionStateCache';
import {
  flushActionStates,
  isActionStateTableMissing,
  loadAccountActionStates,
  setActionStateBackend,
} from '../actionStateStore';
import type { ActionStateBackend, ActionStateRow, BackendResult } from '../actionStateStore';

const DATASET = 'sync-1|cfg|build';
const SCOPE: ActionStateScope = { orgId: 'org-1', userId: 'user-1' };

/** An account in memory: rows per scope, plus every upsert it was sent. */
function fakeAccount(initial: ActionStateRow[] = []) {
  const rows = new Map<string, ActionStateRow>(initial.map(r => [r.action_id, r]));
  const sent: ActionStateRow[][] = [];
  let failWrites = 0;
  let missing = false;
  const backend: ActionStateBackend = {
    async fetch(): Promise<BackendResult<ActionStateRow[]>> {
      if (missing) return { ok: false, localOnly: true };
      return { ok: true, value: Array.from(rows.values()) };
    },
    async upsert(_scope, batch): Promise<BackendResult<void>> {
      if (missing) return { ok: false, localOnly: true };
      sent.push(batch.map(r => ({ ...r })));
      if (failWrites > 0) { failWrites -= 1; return { ok: false, localOnly: false }; }
      for (const r of batch) rows.set(r.action_id, { ...r });
      return { ok: true, value: undefined };
    },
  };
  return {
    backend,
    rows,
    sent,
    failNextWrites: (n: number) => { failWrites = n; },
    dropTable: () => { missing = true; },
  };
}

const row = (action_id: string, status: ActionStateRow['status']): ActionStateRow => ({ action_id, status, updated_at: '2026-12-20T10:00:00.000Z' });

const action = (o: Partial<ActionItem> = {}): ActionItem => ({
  action_id: 'action_a',
  action_type: 'FEEDBACK_DUE',
  owner_type: 'HIRING_MANAGER',
  owner_id: 'hm-1',
  owner_name: 'HM One',
  req_id: 'REQ-1',
  req_title: 'Engineer',
  title: 'Interview feedback needed',
  priority: 'P0',
  due_in_days: 0,
  due_date: new Date('2026-12-20T00:00:00.000Z'),
  created_at: new Date('2026-12-01T00:00:00.000Z'),
  status: 'OPEN',
  evidence: { kpi_key: 'k', explain_provider_key: 'k', short_reason: 'Waiting' },
  recommended_steps: [],
  ...o,
} as ActionItem);

function legacyStore(actions: Record<string, ActionStateRow['status']>, dataset = DATASET, at = '2026-12-19T10:00:00.000Z'): void {
  const store: ActionStateStore = {
    dataset_id: dataset,
    actions: Object.fromEntries(Object.entries(actions).map(([id, status]) => [id, { action_id: id, status, updated_at: at }])),
    last_updated: at,
  };
  localStorage.setItem(`platovue_action_states_${dataset}`, JSON.stringify(store));
}

const statusOf = (id: string) => loadActionStates(DATASET)?.actions[id]?.status;

beforeEach(() => {
  localStorage.clear();
  setActionStateScope(SCOPE);
});
afterEach(() => {
  setActionStateScope(null);
  setActionStateBackend(null);
});

describe('loading the account into the cache', () => {
  it('lets the account win over what the cache held', async () => {
    const account = fakeAccount([row('a1', 'OPEN'), row('a2', 'DONE')]);
    setActionStateBackend(account.backend);
    localStorage.setItem(accountCacheKey(SCOPE), JSON.stringify({
      states: { a1: { action_id: 'a1', status: 'DONE', updated_at: '2026-12-01T00:00:00.000Z' }, a9: { action_id: 'a9', status: 'DONE', updated_at: '2026-12-01T00:00:00.000Z' } },
      pending: {},
      synced: true,
      uploaded: true,
    }));
    expect(await loadAccountActionStates(SCOPE, DATASET)).toBe(true);
    expect(statusOf('a1')).toBe('OPEN');
    expect(statusOf('a2')).toBe('DONE');
    expect(statusOf('a9')).toBeUndefined();
    expect(account.sent).toHaveLength(0);
    // The same answer again changes nothing.
    expect(await loadAccountActionStates(SCOPE, DATASET)).toBe(false);
  });

  it('uploads this browser\'s marks once when the account holds none, and never again', async () => {
    const account = fakeAccount();
    setActionStateBackend(account.backend);
    legacyStore({ a1: 'DONE', a2: 'OPEN', a3: 'DISMISSED' });
    // Before the account answers, marks made before this release still show.
    expect(statusOf('a1')).toBe('DONE');
    await loadAccountActionStates(SCOPE, DATASET);
    expect(account.sent).toHaveLength(1);
    expect(account.sent[0].map(r => `${r.action_id}:${r.status}`).sort()).toEqual(['a1:DONE', 'a3:DISMISSED']);
    expect(statusOf('a1')).toBe('DONE');
    expect(statusOf('a3')).toBe('DISMISSED');
    expect(readAccountCache(SCOPE).pending).toEqual({});

    // Later, with the account holding them, nothing goes up again, and an old mark the account does not hold stays out.
    legacyStore({ a1: 'DONE', a4: 'DONE' });
    await loadAccountActionStates(SCOPE, DATASET);
    expect(account.sent).toHaveLength(1);
    expect(statusOf('a4')).toBeUndefined();
  });

  it('uploads marks made under an earlier sync or deploy, newest state per action', async () => {
    const account = fakeAccount();
    setActionStateBackend(account.backend);
    // Marked before the last sync and deploy; one was undone later, under the next data version.
    legacyStore({ a1: 'DONE', a2: 'DONE' }, 'old-sync|cfg|old-build', '2026-12-10T10:00:00.000Z');
    legacyStore({ a2: 'OPEN' }, 'mid-sync|cfg|old-build', '2026-12-11T10:00:00.000Z');
    expect(statusOf('a1')).toBe('DONE');
    await loadAccountActionStates(SCOPE, 'new-sync|cfg|new-build');
    expect(account.sent).toHaveLength(1);
    expect(account.sent[0].map(r => `${r.action_id}:${r.status}`)).toEqual(['a1:DONE']);
    expect(statusOf('a1')).toBe('DONE');
    expect(statusOf('a2')).toBeUndefined();
  });

  it('does not upload when the account already has rows: the account wins', async () => {
    const account = fakeAccount([row('a2', 'DONE')]);
    setActionStateBackend(account.backend);
    legacyStore({ a1: 'DONE' });
    await loadAccountActionStates(SCOPE, DATASET);
    expect(account.sent).toHaveLength(0);
    expect(statusOf('a1')).toBeUndefined();
    expect(statusOf('a2')).toBe('DONE');
  });
});

describe('writing', () => {
  it('saves Mark done to the account, and Undo reopens the row (it is not deleted)', async () => {
    const account = fakeAccount([row('other', 'DONE')]);
    setActionStateBackend(account.backend);
    await loadAccountActionStates(SCOPE, DATASET);
    const a = action({ action_id: 'action_a' });

    saveActionStateFor(DATASET, a, 'DONE');
    expect(applyPersistedStates([a], DATASET)[0].status).toBe('DONE');
    await flushActionStates(SCOPE);
    expect(account.rows.get('action_a')?.status).toBe('DONE');

    saveActionStateFor(DATASET, a, 'OPEN');
    expect(applyPersistedStates([a], DATASET)[0].status).toBe('OPEN');
    await flushActionStates(SCOPE);
    expect(account.rows.get('action_a')?.status).toBe('OPEN');
    expect(readAccountCache(SCOPE).pending).toEqual({});
    // Nothing was written to the old per-dataset store.
    expect(localStorage.getItem(`platovue_action_states_${DATASET}`)).toBeNull();
  });

  it('stores a pace action under its base key too, and matches the queue on the exact id only', async () => {
    const account = fakeAccount([row('other', 'DONE')]);
    setActionStateBackend(account.backend);
    await loadAccountActionStates(SCOPE, DATASET);
    const pace = action({ action_id: 'action_p:SCREEN:h1', action_type: 'PACE_BEHIND' });
    saveActionStateFor(DATASET, pace, 'DONE');
    await flushActionStates(SCOPE);
    expect(account.rows.get('action_p:SCREEN:h1')?.status).toBe('DONE');
    expect(account.rows.get('action_p:SCREEN')?.status).toBe('DONE');
    // A new person waiting makes a new id: it shows as open.
    const later = action({ action_id: 'action_p:SCREEN:h2', action_type: 'PACE_BEHIND' });
    expect(applyPersistedStates([later], DATASET)[0].status).toBe('OPEN');
    saveActionStateFor(DATASET, pace, 'OPEN');
    await flushActionStates(SCOPE);
    expect(account.rows.get('action_p:SCREEN')?.status).toBe('OPEN');
  });

  it('keeps the local state when a write fails, and sends it again on the next load', async () => {
    const account = fakeAccount([row('other', 'DONE')]);
    setActionStateBackend(account.backend);
    await loadAccountActionStates(SCOPE, DATASET);
    account.failNextWrites(1);
    const a = action({ action_id: 'action_a' });
    saveActionStateFor(DATASET, a, 'DONE');
    await flushActionStates(SCOPE);
    expect(account.rows.has('action_a')).toBe(false);
    expect(readAccountCache(SCOPE).pending).toHaveProperty('action_a');
    expect(applyPersistedStates([a], DATASET)[0].status).toBe('DONE');

    // The next load: the account does not hold it yet, the pending state wins and goes up.
    await loadAccountActionStates(SCOPE, DATASET);
    expect(applyPersistedStates([a], DATASET)[0].status).toBe('DONE');
    expect(account.rows.get('action_a')?.status).toBe('DONE');
    expect(readAccountCache(SCOPE).pending).toEqual({});
  });

  it('keeps a mark the account confirmed while a load was reading it', async () => {
    const account = fakeAccount([row('other', 'DONE')]);
    setActionStateBackend(account.backend);
    await loadAccountActionStates(SCOPE, DATASET);
    let release: () => void = () => undefined;
    const gate = new Promise<void>(resolve => { release = resolve; });
    setActionStateBackend({
      // The read is taken before the mark lands, and answers after the mark is confirmed.
      fetch: async scope => { const read = await account.backend.fetch(scope); await gate; return read; },
      upsert: account.backend.upsert,
    });
    const a = action({ action_id: 'action_a' });
    const load = loadAccountActionStates(SCOPE, DATASET);
    await Promise.resolve();
    await Promise.resolve();
    saveActionStateFor(DATASET, a, 'DONE');
    await flushActionStates(SCOPE);
    expect(account.rows.get('action_a')?.status).toBe('DONE');
    release();
    await load;
    expect(applyPersistedStates([a], DATASET)[0].status).toBe('DONE');
    // The next read holds it, and still says done.
    setActionStateBackend(account.backend);
    await loadAccountActionStates(SCOPE, DATASET);
    expect(applyPersistedStates([a], DATASET)[0].status).toBe('DONE');
  });

  it('sends nothing before the account is read once, so older marks still go up', async () => {
    const account = fakeAccount();
    let reachable = false;
    setActionStateBackend({
      fetch: async scope => (reachable ? account.backend.fetch(scope) : { ok: false, localOnly: false }),
      upsert: account.backend.upsert,
    });
    legacyStore({ a1: 'DONE' });
    // The first read fails (offline); a mark made now waits here.
    await loadAccountActionStates(SCOPE, DATASET);
    saveActionState(DATASET, 'action_new', 'DONE');
    await flushActionStates(SCOPE);
    expect(account.sent).toHaveLength(0);
    expect(statusOf('action_new')).toBe('DONE');
    // The next read finds the account empty: the older mark and the new one go up together.
    reachable = true;
    await loadAccountActionStates(SCOPE, DATASET);
    expect(account.rows.get('a1')?.status).toBe('DONE');
    expect(account.rows.get('action_new')?.status).toBe('DONE');
    expect(statusOf('a1')).toBe('DONE');
    expect(readAccountCache(SCOPE).pending).toEqual({});
  });

  it('keeps one member\'s marks from another on the same browser', async () => {
    const account = fakeAccount([row('other', 'DONE')]);
    setActionStateBackend(account.backend);
    saveActionState(DATASET, 'action_a', 'DONE');
    expect(statusOf('action_a')).toBe('DONE');
    setActionStateScope({ orgId: 'org-1', userId: 'user-2' });
    expect(statusOf('action_a')).toBeUndefined();
  });
});

describe('no table yet', () => {
  it('falls back to this browser quietly, and stops asking for the session', async () => {
    const account = fakeAccount();
    account.dropTable();
    setActionStateBackend(account.backend);
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    const error = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    legacyStore({ a1: 'DONE' });

    expect(await loadAccountActionStates(SCOPE, DATASET)).toBe(false);
    expect(isActionStateTableMissing()).toBe(true);
    // Today's behaviour: the dataset's own marks apply, and new marks hold in this browser.
    expect(statusOf('a1')).toBe('DONE');
    const a = action({ action_id: 'action_a' });
    saveActionStateFor(DATASET, a, 'DONE');
    await flushActionStates(SCOPE);
    expect(applyPersistedStates([a], DATASET)[0].status).toBe('DONE');
    expect(account.sent).toHaveLength(0);
    expect(warn).not.toHaveBeenCalled();
    expect(error).not.toHaveBeenCalled();
    warn.mockRestore();
    error.mockRestore();
  });

  it('stops asking when the account refuses this member (42501), keeping the marks here', async () => {
    const calls: string[] = [];
    setActionStateBackend({
      fetch: async () => { calls.push('fetch'); return { ok: true, value: [] }; },
      upsert: async () => { calls.push('upsert'); return { ok: false, localOnly: true }; },
    });
    const a = action({ action_id: 'action_a' });
    await loadAccountActionStates(SCOPE, DATASET);
    saveActionStateFor(DATASET, a, 'DONE');
    await flushActionStates(SCOPE);
    expect(calls).toEqual(['fetch', 'upsert']);
    expect(applyPersistedStates([a], DATASET)[0].status).toBe('DONE');
    saveActionStateFor(DATASET, a, 'OPEN');
    await flushActionStates(SCOPE);
    await loadAccountActionStates(SCOPE, DATASET);
    expect(calls).toEqual(['fetch', 'upsert']);
  });

  it('a refusal in one organization does not stop saving in another', async () => {
    const OTHER: ActionStateScope = { orgId: 'org-2', userId: 'user-1' };
    const account = fakeAccount([row('other', 'DONE')]);
    setActionStateBackend({
      fetch: async scope => (scope.orgId === OTHER.orgId ? { ok: true, value: [] } : account.backend.fetch(scope)),
      upsert: async (scope, batch) => (scope.orgId === OTHER.orgId ? { ok: false, localOnly: true } : account.backend.upsert(scope, batch)),
    });
    // A super admin viewing an organization they do not belong to: reads nothing, a write is refused.
    setActionStateScope(OTHER);
    await loadAccountActionStates(OTHER, DATASET);
    saveActionState(DATASET, 'action_there', 'DONE');
    await flushActionStates(OTHER);
    expect(isActionStateTableMissing(OTHER)).toBe(true);
    // Back in their own organization, marks still reach the account.
    setActionStateScope(SCOPE);
    await loadAccountActionStates(SCOPE, DATASET);
    saveActionState(DATASET, 'action_here', 'DONE');
    await flushActionStates(SCOPE);
    expect(isActionStateTableMissing(SCOPE)).toBe(false);
    expect(account.rows.get('action_here')?.status).toBe('DONE');
    expect(account.rows.has('action_there')).toBe(false);
  });

  it('with no workspace, keeps the old per-dataset store exactly', () => {
    setActionStateScope(null);
    saveActionState(DATASET, 'action_a', 'DONE');
    const stored = JSON.parse(localStorage.getItem(`platovue_action_states_${DATASET}`) ?? '{}');
    expect(stored.actions.action_a.status).toBe('DONE');
    expect(localStorage.getItem(accountCacheKey(SCOPE))).toBeNull();
  });
});
