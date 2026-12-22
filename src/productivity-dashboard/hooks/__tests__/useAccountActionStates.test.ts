/**
 * The shell sets whose Mark done this browser writes (AppLayoutV2 →
 * useAccountActionStates), so a write reaches the member's account
 * (user_action_states) on every page: the phone home, where Command Center is
 * not mounted; a member whose access hides Command Center; a deep link to
 * another page. Only this hook is mounted here, never Command Center.
 * The store's rule holds: nothing is sent until the account was read once.
 */
import fs from 'fs';
import path from 'path';
import { act, renderHook, waitFor } from '@testing-library/react';
import { actionStatesDatasetId, useAccountActionStates } from '../useAccountActionStates';
import { loadActionStates, saveActionState, saveActionStateFor } from '../../services/actionQueueService';
import { createRebalanceActions, dismissRebalanceActions } from '../../services/rebalanceActionService';
import { getActionStateScope, readAccountCache, setActionStateScope } from '../../services/actionStateCache';
import { setActionStateBackend } from '../../services/actionStateStore';
import type { ActionStateBackend, ActionStateRow, BackendResult } from '../../services/actionStateStore';
import type { RebalanceRecommendation } from '../../types/capacityTypes';

let mockAuth: { currentOrg: { id: string } | null; user: { id: string } | null } = { currentOrg: null, user: null };
jest.mock('../../../contexts/AuthContext', () => ({ useAuth: () => mockAuth }));

const DATASET = 'sync-7|cfg|build';
const SIGNED_IN = { currentOrg: { id: 'org-1' }, user: { id: 'user-1' } };

/** The account in memory; `hold()` keeps the next read waiting until `release()`. */
function fakeAccount() {
  const rows = new Map<string, ActionStateRow>();
  const sent: ActionStateRow[][] = [];
  let fetches = 0;
  let gate: Promise<void> | null = null;
  let open: (() => void) | null = null;
  const backend: ActionStateBackend = {
    async fetch(): Promise<BackendResult<ActionStateRow[]>> {
      fetches += 1;
      if (gate) await gate;
      return { ok: true, value: Array.from(rows.values()) };
    },
    async upsert(_scope, batch): Promise<BackendResult<void>> {
      sent.push(batch.map(r => ({ ...r })));
      for (const r of batch) rows.set(r.action_id, { ...r });
      return { ok: true, value: undefined };
    },
  };
  return {
    backend,
    rows,
    sent,
    fetchCount: () => fetches,
    hold: () => { gate = new Promise<void>(resolve => { open = resolve; }); },
    release: () => { open?.(); gate = null; },
  };
}

const sentIds = (sent: ActionStateRow[][]) => sent.flat().map(r => `${r.action_id}:${r.status}`).sort();

beforeEach(() => localStorage.clear());
afterEach(() => {
  mockAuth = { currentOrg: null, user: null };
  setActionStateScope(null);
  setActionStateBackend(null);
});

describe('useAccountActionStates (the shell sets the member, not Command Center)', () => {
  it('phone home: Mark done reaches user_action_states with Command Center not mounted', async () => {
    const account = fakeAccount();
    setActionStateBackend(account.backend);
    mockAuth = SIGNED_IN;
    renderHook(() => useAccountActionStates(DATASET));
    expect(getActionStateScope()).toEqual({ orgId: 'org-1', userId: 'user-1' });
    await waitFor(() => expect(readAccountCache({ orgId: 'org-1', userId: 'user-1' }).synced).toBe(true));

    // A pace action carries its base key too (saveActionStateFor).
    act(() => saveActionStateFor(DATASET, { action_id: 'act_9:SCREEN:h1', action_type: 'PACE_BEHIND' }, 'DONE'));
    await waitFor(() => expect(sentIds(account.sent)).toEqual(['act_9:SCREEN:DONE', 'act_9:SCREEN:h1:DONE']));
    // Nothing went to the per-dataset store that sign-out wipes.
    expect(localStorage.getItem(`platovue_action_states_${DATASET}`)).toBeNull();
  });

  it('a member whose access hides Command Center: Undo and Capacity Reject still write to the account', async () => {
    const account = fakeAccount();
    setActionStateBackend(account.backend);
    mockAuth = SIGNED_IN;
    renderHook(() => useAccountActionStates(DATASET));
    await waitFor(() => expect(account.fetchCount()).toBe(1));
    await waitFor(() => expect(readAccountCache({ orgId: 'org-1', userId: 'user-1' }).synced).toBe(true));

    act(() => saveActionState(DATASET, 'act_1', 'DONE'));
    act(() => saveActionState(DATASET, 'act_1', 'OPEN'));
    // Capacity: Accept then Reject the same move dismisses its items on the account.
    const rec: RebalanceRecommendation = {
      reqId: 'req-1', reqTitle: 'Backend Engineer', fromRecruiterId: 'rec-a', fromRecruiterName: 'Recruiter A',
      fromUtilization: 1.3, toRecruiterId: 'rec-b', toRecruiterName: 'Recruiter B', toUtilization: 0.6,
      rationale: 'Over capacity', fitScoreImprovement: null, demandImpact: 6, rank: 1,
    };
    const created = createRebalanceActions(DATASET, rec, null);
    act(() => dismissRebalanceActions(DATASET, rec, null));
    await waitFor(() => expect(account.rows.get(created[0].action_id)?.status).toBe('DISMISSED'));
    expect(account.rows.get('act_1')?.status).toBe('OPEN');
    expect(loadActionStates(DATASET)?.actions[created[0].action_id]?.status).toBe('DISMISSED');
    expect(localStorage.getItem(`platovue_action_states_${DATASET}`)).toBeNull();
  });

  it('reads the account before it sends anything: a write made first waits for that read', async () => {
    const account = fakeAccount();
    account.hold();
    setActionStateBackend(account.backend);
    mockAuth = SIGNED_IN;
    renderHook(() => useAccountActionStates(DATASET));
    await waitFor(() => expect(account.fetchCount()).toBe(1));

    act(() => saveActionState(DATASET, 'act_early', 'DONE'));
    // Shown done at once, held here, and not sent while the read is out.
    expect(loadActionStates(DATASET)?.actions.act_early?.status).toBe('DONE');
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    expect(account.sent).toHaveLength(0);

    account.release();
    await waitFor(() => expect(sentIds(account.sent)).toEqual(['act_early:DONE']));
    expect(readAccountCache({ orgId: 'org-1', userId: 'user-1' }).pending).toEqual({});
  });

  it('signed out (demo): no member, the per-dataset store as before, nothing sent', async () => {
    const account = fakeAccount();
    setActionStateBackend(account.backend);
    renderHook(() => useAccountActionStates(DATASET));
    expect(getActionStateScope()).toBeNull();
    act(() => saveActionState(DATASET, 'act_demo', 'DONE'));
    expect(JSON.parse(localStorage.getItem(`platovue_action_states_${DATASET}`) ?? '{}').actions.act_demo.status).toBe('DONE');
    expect(account.fetchCount()).toBe(0);
    expect(account.sent).toHaveLength(0);
  });

  it('keys the dataset the way the queue does', () => {
    expect(actionStatesDatasetId({ dataVersion: 'v1', lastImportAt: new Date(5) })).toBe('v1');
    expect(actionStatesDatasetId({ dataVersion: null, lastImportAt: new Date(5) })).toBe('dataset_5');
    expect(actionStatesDatasetId({ dataVersion: null, lastImportAt: null })).toBe('dataset_default');
  });
});

describe('the shell owns it, on every page', () => {
  const layout = fs.readFileSync(path.join(__dirname, '..', '..', 'components', 'v2', 'AppLayoutV2.tsx'), 'utf8');
  const commandCenter = fs.readFileSync(path.join(__dirname, '..', 'useCommandCenterData.ts'), 'utf8');

  it('AppLayoutV2 calls it once, above every early return and outside the Command Center and phone branches', () => {
    const call = 'useAccountActionStates(actionStatesDatasetId(state.dataStore));';
    expect(layout.split(call).length - 1).toBe(1);
    const at = layout.indexOf(call);
    expect(at).toBeGreaterThan(layout.indexOf('export function AppLayoutV2('));
    const firstEarlyReturn = layout.indexOf("if (firstRun === 'greenhouse-sync'");
    expect(firstEarlyReturn).toBeGreaterThan(-1);
    expect(at).toBeLessThan(firstEarlyReturn);
    expect(at).toBeLessThan(layout.indexOf('const commandCenter = ('));
    expect(at).toBeLessThan(layout.indexOf('<PhoneHome'));
  });

  it('Command Center reads the member but neither sets it nor reads the account', () => {
    expect(commandCenter).toContain('useActionStateMember()');
    expect(commandCenter).not.toContain('setActionStateScope(');
    expect(commandCenter).not.toContain('loadAccountActionStates(');
  });
});
