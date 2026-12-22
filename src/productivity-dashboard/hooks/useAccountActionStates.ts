// useAccountActionStates — whose Mark done this browser writes, set by the shell.
//
// Mark done, Undo and Capacity's Reject/Defer save to the signed-in member's
// account (actionStateStore, migration 134) only while a member and workspace
// are set (actionStateCache.setActionStateScope); with none set they fall back
// to the old per-dataset localStorage store that sign-out wipes. AppLayoutV2
// calls this on every render, above its early returns, so the member is set
// on the phone home, for a member whose access hides Command Center, and on a
// deep link to any page, not only once Command Center has mounted.
//
// The store's own rule still holds: nothing is sent to the account until it
// has been read once in this browser (flushActionStates waits for `synced`);
// a write made before that read is kept here and sent by the read.

import { useEffect, useMemo } from 'react';
import { useAuth } from '../../contexts/AuthContext';
import type { DashboardState } from '../types';
import { setActionStateScope } from '../services/actionStateCache';
import type { ActionStateScope } from '../services/actionStateCache';
import { loadAccountActionStates } from '../services/actionStateStore';

/**
 * The dataset key action states and manual actions are kept under: stable
 * while the org's rows are (dataVersion), else the import time (CSV, demo).
 */
export function actionStatesDatasetId(dataStore: Pick<DashboardState['dataStore'], 'dataVersion' | 'lastImportAt'>): string {
  if (dataStore.dataVersion) return dataStore.dataVersion;
  if (dataStore.lastImportAt) return `dataset_${dataStore.lastImportAt.getTime()}`;
  return 'dataset_default';
}

/** The signed-in member and workspace, or null (demo, signed out); no side effects. */
export function useActionStateMember(): ActionStateScope | null {
  const { currentOrg, user } = useAuth();
  const orgId = currentOrg?.id ?? null;
  const userId = user?.id ?? null;
  return useMemo<ActionStateScope | null>(() => (orgId && userId ? { orgId, userId } : null), [orgId, userId]);
}

/**
 * Sets the member every action-state write goes to (during render, so pages
 * rendered below see it at once) and reads their account into this browser
 * whenever the member or the data changes.
 */
export function useAccountActionStates(datasetId: string): ActionStateScope | null {
  const scope = useActionStateMember();
  setActionStateScope(scope);
  useEffect(() => {
    if (scope) void loadAccountActionStates(scope, datasetId);
  }, [scope, datasetId]);
  return scope;
}
