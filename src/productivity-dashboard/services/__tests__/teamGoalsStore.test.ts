/**
 * The goals store: the workspace path (a select of every revision and every
 * person's targets, the save_person_goals function and its error codes), the
 * demo path (this browser
 * only, never seeded, guarded storage), and one entry per organization so a
 * switch never shows another organization's goals.
 */
import {
  TEAM_GOALS_MESSAGES, checkSaveInput, fetchTeamGoals, getTeamGoalsSnapshot, localGoalsKey, readLocalTeamGoals,
  refreshTeamGoals, resetTeamGoals, saveGoals, saveLocalTeamGoals, saveTeamGoals, subscribeTeamGoals,
} from '../teamGoalsStore';
import type { SaveTeamGoalsInput, TeamGoalsScope } from '../teamGoalsStore';
import { GOAL_MEASURES } from '../../types/teamGoalTypes';
import { act, renderHook, waitFor } from '@testing-library/react';
import { useTeamGoals } from '../../hooks/useTeamGoals';

type Result = { data: unknown; error: { code: string; message?: string } | null };

const mockFrom = jest.fn();
const mockRpc = jest.fn();
jest.mock('../../../lib/supabase', () => ({
  supabase: { from: (...args: unknown[]) => mockFrom(...args), rpc: (...args: unknown[]) => mockRpc(...args) },
}));

/** A PostgREST query builder that answers `result` whatever is chained. */
function builder(result: Result | Promise<Result>) {
  const chain: Record<string, unknown> = {};
  for (const method of ['select', 'eq', 'order']) chain[method] = jest.fn(() => chain);
  chain.then = (resolve: (value: Result) => unknown, reject: (reason: unknown) => unknown) => Promise.resolve(result).then(resolve, reject);
  return chain;
}

const row = (revision: number, measure: string, weekly: number | string | null, extra: Record<string, unknown> = {}) => ({
  organization_id: 'org-1', revision, measure, weekly_target: weekly, weekly_weighted_target: null,
  effective_from: '2026-09-28', effective_to: '2026-12-27', label: 'Q4 2026', updated_by: 'admin-1',
  updated_at: '2026-09-22T16:00:00Z', ...extra,
});
const sixRows = (revision: number) => GOAL_MEASURES.map(m => row(revision, m, null));
const personRow = (revision: number, user_id: string, measure: string, weekly: number | string | null, weighted: number | null = null) => ({
  organization_id: 'org-1', revision, user_id, measure, weekly_target: weekly, weekly_weighted_target: weighted,
});

type Pair = [Result | Promise<Result>, Result | Promise<Result>];
/** Answers the two reads (revisions, person targets) with the next pair queued, the last one repeating. */
function answers(...pairs: Pair[]) {
  const queue = [...pairs];
  let current: Pair = queue[0];
  let seen = 0;
  mockFrom.mockImplementation((table: string) => {
    // One pair per read of both tables.
    if (seen % 2 === 0 && queue.length) current = queue.shift() as Pair;
    seen++;
    return builder(table === 'team_goal_versions' ? current[0] : current[1]);
  });
}
const ok = (data: unknown): Result => ({ data, error: null });

const input = (over: Partial<SaveTeamGoalsInput> = {}): SaveTeamGoalsInput => ({
  expectedRevision: 0, effectiveFrom: '2026-09-28', effectiveTo: '2026-12-27', label: ' Q4 2026 ',
  goals: {
    ana: { outreach: { weekly_target: 550 }, screens: { weekly_target: 80, weekly_weighted_target: 92.5 } },
    ben: { hires: { weekly_target: 3 }, offers: { weekly_target: null } },
    cy: { screens: { weekly_target: null } },
  },
  ...over,
});

let mockOrgId: string | null = 'org-1';
let mockImportSource: string | null = 'api';
jest.mock('../../../contexts/AuthContext', () => ({ useAuth: () => ({ currentOrg: mockOrgId ? { id: mockOrgId } : null }) }));
jest.mock('../../hooks/useDashboardContext', () => ({ useDashboard: () => ({ state: { dataStore: { importSource: mockImportSource } } }) }));

const flush = () => new Promise(resolve => setTimeout(resolve, 0));

beforeEach(() => {
  mockOrgId = 'org-1';
  mockImportSource = 'api';
  resetTeamGoals();
  window.localStorage.clear();
});

describe('fetchTeamGoals', () => {
  it('reads every revision and every person\'s targets of the organization, and checks each row', async () => {
    const headers = builder(ok([row(2, 'screens', null), row(1, 'screens', null)]));
    const people = builder(ok([personRow(2, 'ana', 'screens', '12'), personRow(1, 'ana', 'screens', 10)]));
    mockFrom.mockImplementation((table: string) => (table === 'team_goal_versions' ? headers : people));
    const { rows, personRows } = await fetchTeamGoals('org-1');
    expect(mockFrom).toHaveBeenCalledWith('team_goal_versions');
    expect(mockFrom).toHaveBeenCalledWith('person_goal_targets');
    expect(headers.eq).toHaveBeenCalledWith('organization_id', 'org-1');
    expect(people.eq).toHaveBeenCalledWith('organization_id', 'org-1');
    expect(rows.map(r => r.revision)).toEqual([2, 1]);
    expect(personRows.map(r => [r.revision, r.user_id, r.weekly_target])).toEqual([[2, 'ana', 12], [1, 'ana', 10]]);
  });

  it('names database update 095 when a table is missing', async () => {
    for (const code of ['42P01', 'PGRST205']) {
      answers([ok([]), { data: null, error: { code } }]);
      await expect(fetchTeamGoals('org-1')).rejects.toThrow(TEAM_GOALS_MESSAGES.needsMigration);
    }
    expect(TEAM_GOALS_MESSAGES.needsMigration).toContain('095');
    answers([{ data: null, error: { code: '57014' } }, ok([])]);
    await expect(fetchTeamGoals('org-1')).rejects.toThrow(TEAM_GOALS_MESSAGES.loadFailed);
  });

  it('refuses a row the migrations could not have written', async () => {
    answers([ok([row(1, 'outreach', 5, { weekly_weighted_target: 3 })]), ok([])]);
    await expect(fetchTeamGoals('org-1')).rejects.toThrow(TEAM_GOALS_MESSAGES.unverified);
    answers([ok([row(1, 'screens', 5, { effective_from: '2026-09-29' })]), ok([])]);
    await expect(fetchTeamGoals('org-1')).rejects.toThrow(TEAM_GOALS_MESSAGES.unverified);
    answers([ok(sixRows(1)), ok([personRow(1, 'ana', 'outreach', 5, 2)])]);
    await expect(fetchTeamGoals('org-1')).rejects.toThrow(TEAM_GOALS_MESSAGES.unverified);
    answers([ok(sixRows(1)), ok([personRow(1, '', 'screens', 5)])]);
    await expect(fetchTeamGoals('org-1')).rejects.toThrow(TEAM_GOALS_MESSAGES.unverified);
  });
});

describe('saveTeamGoals', () => {
  it('calls save_person_goals with each person\'s set targets, blanks left out and the label trimmed', async () => {
    mockRpc.mockReturnValue(Promise.resolve({ data: 1, error: null }));
    await expect(saveTeamGoals('org-1', input())).resolves.toBe(1);
    expect(mockRpc).toHaveBeenCalledWith('save_person_goals', {
      p_org: 'org-1', p_expected_revision: 0, p_effective_from: '2026-09-28', p_effective_to: '2026-12-27', p_label: 'Q4 2026',
      p_goals: {
        ana: {
          outreach: { weekly_target: 550, weekly_weighted_target: null },
          screens: { weekly_target: 80, weekly_weighted_target: 92.5 },
        },
        ben: { hires: { weekly_target: 3, weekly_weighted_target: null } },
      },
    });
  });

  it('maps the server codes to plain sentences', async () => {
    const cases: Array<[string, string]> = [
      ['40001', TEAM_GOALS_MESSAGES.stale],
      ['42501', TEAM_GOALS_MESSAGES.notAdmin],
      ['PGRST202', TEAM_GOALS_MESSAGES.needsMigration],
      ['42P01', TEAM_GOALS_MESSAGES.needsMigration],
      ['XX000', TEAM_GOALS_MESSAGES.saveFailed],
    ];
    for (const [code, message] of cases) {
      mockRpc.mockReturnValue(Promise.resolve({ data: null, error: { code, message: 'raw server text' } }));
      await expect(saveTeamGoals('org-1', input())).rejects.toThrow(message);
    }
  });

  it('does not trust an answer that is not the next revision', async () => {
    mockRpc.mockReturnValue(Promise.resolve({ data: 7, error: null }));
    await expect(saveTeamGoals('org-1', input({ expectedRevision: 3 }))).rejects.toThrow(TEAM_GOALS_MESSAGES.saveFailed);
  });

  it('checks the input before calling the server', () => {
    expect(() => checkSaveInput(input({ effectiveFrom: '2026-09-29' }))).toThrow('Monday');
    expect(() => checkSaveInput(input({ effectiveTo: '2026-12-26' }))).toThrow('Sunday');
    expect(() => checkSaveInput(input({ label: 'x'.repeat(41) }))).toThrow('40 characters');
    expect(() => checkSaveInput(input({ goals: { ana: { outreach: { weekly_target: 5, weekly_weighted_target: 1 } } } }))).toThrow('Outreach has no weighted goal');
    expect(() => checkSaveInput(input({ goals: { ana: { hires: { weekly_target: 100001 } } } }))).toThrow('0 to 100,000');
    expect(() => checkSaveInput(input({ goals: { ana: { hires: { weekly_target: -1 } } } }))).toThrow('0 to 100,000');
    expect(() => checkSaveInput(input({ goals: { '': { hires: { weekly_target: 1 } } } }))).toThrow('Unknown person');
    expect(() => checkSaveInput(input({ goals: {} }))).not.toThrow();
    expect(mockRpc).not.toHaveBeenCalled();
  });
});

describe('the demo path (this browser only)', () => {
  it('is never seeded: no saved goals read as none', () => {
    expect(readLocalTeamGoals(null)).toEqual({ rows: [], personRows: [] });
    expect(window.localStorage.getItem(localGoalsKey(null))).toBeNull();
    expect(getTeamGoalsSnapshot({ orgId: null, local: true })).toMatchObject({ status: 'ready', rows: [], personRows: [], local: true });
  });

  it('saves the revision\'s six header rows and each person\'s targets, and refuses a stale save', () => {
    expect(saveLocalTeamGoals(null, input(), new Date('2026-09-29T12:00:00Z'))).toBe(1);
    const { rows, personRows } = readLocalTeamGoals(null);
    expect(rows).toHaveLength(6);
    expect(rows.every(r => r.weekly_target === null && r.label === 'Q4 2026' && r.organization_id === 'demo')).toBe(true);
    expect(personRows).toHaveLength(3);
    expect(personRows.find(r => r.user_id === 'ana' && r.measure === 'screens')).toMatchObject({ weekly_target: 80, weekly_weighted_target: 92.5 });
    expect(personRows.some(r => r.user_id === 'cy')).toBe(false);
    expect(() => saveLocalTeamGoals(null, input())).toThrow(TEAM_GOALS_MESSAGES.stale);
    expect(saveLocalTeamGoals(null, input({ expectedRevision: 1, goals: {} }))).toBe(2);
    expect(readLocalTeamGoals(null).rows).toHaveLength(12);
    expect(readLocalTeamGoals(null).personRows).toHaveLength(3);
    expect(mockRpc).not.toHaveBeenCalled();
  });

  it('keys goals by organization, or demo', () => {
    saveLocalTeamGoals('org-9', input());
    expect(readLocalTeamGoals('org-9').rows).toHaveLength(6);
    expect(readLocalTeamGoals(null).rows).toEqual([]);
    expect(localGoalsKey('org-9')).toBe('platovue.personGoals.org-9');
    expect(localGoalsKey(null)).toBe('platovue.personGoals.demo');
  });

  it('reads a blocked or damaged store as no goals, and says a blocked save saved nothing', () => {
    window.localStorage.setItem(localGoalsKey(null), '{not json');
    expect(readLocalTeamGoals(null)).toEqual({ rows: [], personRows: [] });
    const getItem = jest.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked'); });
    expect(readLocalTeamGoals(null)).toEqual({ rows: [], personRows: [] });
    getItem.mockRestore();
    const setItem = jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('quota'); });
    window.localStorage.removeItem(localGoalsKey(null));
    expect(() => saveLocalTeamGoals(null, input())).toThrow(TEAM_GOALS_MESSAGES.localSaveFailed);
    setItem.mockRestore();
  });
});

describe('the store', () => {
  const org1: TeamGoalsScope = { orgId: 'org-1', local: false };
  const org2: TeamGoalsScope = { orgId: 'org-2', local: false };

  it('has nothing to read without a workspace', () => {
    expect(getTeamGoalsSnapshot({ orgId: null, local: false })).toMatchObject({ status: 'unavailable', message: TEAM_GOALS_MESSAGES.noWorkspace });
  });

  it('loads on the first subscriber and publishes the rows', async () => {
    answers([ok(sixRows(1)), ok([personRow(1, 'ana', 'screens', 10)])]);
    expect(getTeamGoalsSnapshot(org1).status).toBe('loading');
    const listener = jest.fn();
    const stop = subscribeTeamGoals(org1, listener);
    await flush();
    expect(getTeamGoalsSnapshot(org1)).toMatchObject({ status: 'ready', message: null });
    expect(getTeamGoalsSnapshot(org1).rows).toHaveLength(6);
    expect(getTeamGoalsSnapshot(org1).personRows).toHaveLength(1);
    expect(listener).toHaveBeenCalled();
    stop();
  });

  it('keeps each organization apart, so a switch never shows the other one\'s goals', async () => {
    let answerOrg1: (value: Result) => void = () => undefined;
    answers([new Promise<Result>(resolve => { answerOrg1 = resolve; }), ok([])], [ok([]), ok([])]);
    const stop1 = subscribeTeamGoals(org1, jest.fn());
    const stop2 = subscribeTeamGoals(org2, jest.fn());
    await flush();
    expect(getTeamGoalsSnapshot(org2)).toMatchObject({ status: 'ready', rows: [] });
    answerOrg1(ok(sixRows(3)));
    await flush();
    expect(getTeamGoalsSnapshot(org2).rows).toEqual([]);
    expect(getTeamGoalsSnapshot(org1).rows).toHaveLength(6);
    stop1();
    stop2();
  });

  it('drops an answer that lands after a reset', async () => {
    let answer: (value: Result) => void = () => undefined;
    answers([new Promise<Result>(resolve => { answer = resolve; }), ok([])], [ok([]), ok([])]);
    const stop = subscribeTeamGoals(org1, jest.fn());
    resetTeamGoals();
    answer(ok(sixRows(5)));
    await flush();
    expect(getTeamGoalsSnapshot(org1).rows).toEqual([]);
    stop();
  });

  it('keeps the last rows and says why when a read fails', async () => {
    answers([ok(sixRows(1)), ok([])], [{ data: null, error: { code: '57014' } }, ok([])]);
    const stop = subscribeTeamGoals(org1, jest.fn());
    await flush();
    await refreshTeamGoals(org1);
    expect(getTeamGoalsSnapshot(org1)).toMatchObject({ status: 'error', message: TEAM_GOALS_MESSAGES.loadFailed });
    expect(getTeamGoalsSnapshot(org1).rows).toHaveLength(6);
    stop();
  });

  it('reads again after a save, and after a stale save', async () => {
    answers([ok(sixRows(1)), ok([])], [ok([...sixRows(2), ...sixRows(1)]), ok([])]);
    const stop = subscribeTeamGoals(org1, jest.fn());
    await flush();
    mockRpc.mockReturnValue(Promise.resolve({ data: 2, error: null }));
    await expect(saveGoals(org1, input({ expectedRevision: 1 }))).resolves.toBe(2);
    expect(getTeamGoalsSnapshot(org1).rows).toHaveLength(12);

    answers([ok([...sixRows(3), ...sixRows(2), ...sixRows(1)]), ok([])]);
    mockRpc.mockReturnValue(Promise.resolve({ data: null, error: { code: '40001' } }));
    await expect(saveGoals(org1, input({ expectedRevision: 2 }))).rejects.toThrow(TEAM_GOALS_MESSAGES.stale);
    expect(getTeamGoalsSnapshot(org1).rows).toHaveLength(18);
    stop();
  });

  it('saves demo goals in this browser and never calls the server', async () => {
    const scope: TeamGoalsScope = { orgId: null, local: true };
    const listener = jest.fn();
    const stop = subscribeTeamGoals(scope, listener);
    await expect(saveGoals(scope, input())).resolves.toBe(1);
    expect(getTeamGoalsSnapshot(scope)).toMatchObject({ status: 'ready', local: true });
    expect(getTeamGoalsSnapshot(scope).rows).toHaveLength(6);
    expect(listener).toHaveBeenCalled();
    expect(mockRpc).not.toHaveBeenCalled();
    expect(mockFrom).not.toHaveBeenCalled();
    stop();
  });
});

describe('useTeamGoals', () => {
  it('follows the current organization: a switch starts from that organization\'s own goals, summed over its people', async () => {
    mockFrom.mockImplementation((table: string) => builder(ok(mockOrgId !== 'org-1' ? [] : table === 'team_goal_versions'
      ? sixRows(2)
      : [personRow(2, 'ana', 'screens', 50), personRow(2, 'ben', 'screens', 30)])));
    const { result, rerender } = renderHook(() => useTeamGoals());
    expect(result.current.status).toBe('loading');
    await waitFor(() => expect(result.current.status).toBe('ready'));
    expect(result.current.latest?.revision).toBe(2);
    expect(result.current.latest?.targets.screens.raw).toBe(80);
    expect(result.current.latest?.people.get('ana')?.screens.raw).toBe(50);

    mockOrgId = 'org-2';
    rerender();
    expect(result.current.revisions).toEqual([]);
    await waitFor(() => expect(result.current.status).toBe('ready'));
    expect(result.current.latest).toBeNull();
  });

  it('keeps demo goals in this browser, and clears from a Monday with every target null', async () => {
    mockImportSource = 'demo';
    const { result } = renderHook(() => useTeamGoals());
    expect(result.current).toMatchObject({ status: 'ready', local: true, latest: null });
    await act(async () => { await result.current.save(input()); });
    expect(result.current.latest?.revision).toBe(1);
    expect(result.current.latest?.targets.screens.raw).toBe(80);
    await act(async () => { await result.current.clearFrom('2026-10-05', 1); });
    expect(result.current.latest).toMatchObject({ revision: 2, effectiveFrom: '2026-10-05', effectiveTo: null, label: null, peopleCounted: 0 });
    expect(GOAL_MEASURES.every(m => result.current.latest?.targets[m].raw === null)).toBe(true);
    expect(window.localStorage.getItem(localGoalsKey('org-1'))).not.toBeNull();
    expect(mockRpc).not.toHaveBeenCalled();
  });
});
