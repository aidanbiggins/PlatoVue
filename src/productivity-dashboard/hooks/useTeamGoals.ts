/**
 * useTeamGoals — the goals store for the current organization (per person; the team's are their sum).
 *
 *   const goals = useTeamGoals();   // { status, revisions, latest, local, save, clearFrom, reload }
 *
 * The first screen to ask starts the read (services/teamGoalsStore.ts);
 * every other screen shares it. With demo data, or with no Supabase, goals
 * live in this browser only (`local`). Pages read goal figures through
 * useTeamGoalFigures; only the editor calls this directly.
 */
import { useCallback, useMemo, useSyncExternalStore } from 'react';
import { useAuth } from '../../contexts/AuthContext';
import { supabase } from '../../lib/supabase';
import { useDashboard } from './useDashboardContext';
import { getTeamGoalsSnapshot, refreshTeamGoals, saveGoals, subscribeTeamGoals } from '../services/teamGoalsStore';
import type { SaveTeamGoalsInput, TeamGoalsScope } from '../services/teamGoalsStore';
import { groupRevisions } from '../services/teamGoals';
import type { TeamGoalRevision } from '../services/teamGoals';
import type { TeamGoalsStatus } from '../types/teamGoalTypes';

export interface UseTeamGoalsResult {
  status: TeamGoalsStatus;
  /** A load error or the reason goals are unavailable; null otherwise. */
  message: string | null;
  /** Every saved revision, highest first. */
  revisions: TeamGoalRevision[];
  latest: TeamGoalRevision | null;
  /** Demo goals, saved in this browser only. */
  local: boolean;
  /** Save a revision; resolves to the new revision number, rejects with a sentence. */
  save: (input: SaveTeamGoalsInput) => Promise<number>;
  /** Save a revision with every target null from a Monday on (open-ended). */
  clearFrom: (monday: string, expectedRevision: number) => Promise<number>;
  /** Read the goals again; resolves when the answer has landed. */
  reload: () => Promise<void>;
}

export function useTeamGoals(): UseTeamGoalsResult {
  const { currentOrg } = useAuth();
  const { state } = useDashboard();
  const orgId = currentOrg?.id ?? null;
  const local = state.dataStore?.importSource === 'demo' || !supabase;
  const scope = useMemo<TeamGoalsScope>(() => ({ orgId, local }), [orgId, local]);

  const subscribe = useCallback((listener: () => void) => subscribeTeamGoals(scope, listener), [scope]);
  const getSnapshot = useCallback(() => getTeamGoalsSnapshot(scope), [scope]);
  const snapshot = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);

  const revisions = useMemo(() => groupRevisions(snapshot.rows, snapshot.personRows), [snapshot.rows, snapshot.personRows]);
  const save = useCallback((input: SaveTeamGoalsInput) => saveGoals(scope, input), [scope]);
  const clearFrom = useCallback(
    (monday: string, expectedRevision: number) =>
      saveGoals(scope, { expectedRevision, effectiveFrom: monday, effectiveTo: null, label: null, goals: {} }),
    [scope],
  );
  const reload = useCallback(() => refreshTeamGoals(scope), [scope]);

  return useMemo(() => ({
    status: snapshot.status,
    message: snapshot.message,
    revisions,
    latest: revisions[0] ?? null,
    local: snapshot.local,
    save,
    clearFrom,
    reload,
  }), [snapshot, revisions, save, clearFrom, reload]);
}
