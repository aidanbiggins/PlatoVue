/**
 * useOutreach — the one way a screen reads Juicebox outreach.
 *
 *   const source = useOutreachSource();          // what the store holds, for currentOrg
 *   const summary = useOutreach({ kind: 'range', dateRange: state.filters.dateRange });
 *
 * The first screen to ask starts the load (services/outreachStore.ts);
 * every other screen shares it. The summary follows the master filters (the
 * date range and Recruiters narrow it; the rest are named as not narrowing
 * it) and matches people against every PlatoVue user, departed ones
 * included. Pages never call the Juicebox function or the tables themselves.
 */
import { useCallback, useMemo, useSyncExternalStore } from 'react';
import { useAuth } from '../../contexts/AuthContext';
import { useDashboard } from './useDashboardContext';
import { useMemberAccess } from './dashboardContextObject';
import { outreachBlind } from '../services/memberAccessRules';
import { getOutreachSnapshot, refreshOutreach, subscribeOutreach } from '../services/outreachStore';
import { buildOutreachSummary } from '../services/outreachService';
import type { User } from '../types/entities';
import type { OutreachSnapshot, OutreachSummary, OutreachWindow } from '../types/outreach';

const HOUR_MS = 3_600_000;
const NO_USERS: User[] = [];

/** What the outreach store holds for the current organization; subscribing starts its load. */
export function useOutreachSource(): OutreachSnapshot {
  const { currentOrg } = useAuth();
  // A member with fixed filters outreach cannot apply reads none: every
  // screen then shows outreach as unavailable here (memberAccessRules).
  const blind = outreachBlind(useMemberAccess()?.lockedFilters);
  const orgId = blind ? null : currentOrg?.id ?? null;
  const subscribe = useCallback((listener: () => void) => subscribeOutreach(orgId, listener), [orgId]);
  const getSnapshot = useCallback(() => getOutreachSnapshot(orgId), [orgId]);
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

/**
 * Read the outreach again for the current organization (status and rows),
 * e.g. a "Try again" after the weekly numbers could not be read. Every
 * screen sharing the store updates with the answer.
 */
export function useOutreachReload(): () => Promise<void> {
  const { currentOrg } = useAuth();
  const orgId = currentOrg?.id ?? null;
  return useCallback(() => refreshOutreach(orgId, { force: true }), [orgId]);
}

export interface UseOutreachOptions {
  /**
   * Follow the master filters (default). Settings, which has no filter bar,
   * passes false and shows the whole team.
   */
  followFilters?: boolean;
  /**
   * Narrow by this Recruiters selection instead of the master filter's (null
   * = no selection). A page showing a report built for an earlier selection
   * passes the report's, so its outreach describes the same run.
   */
  recruiterIds?: readonly string[] | null;
}

/** The outreach summary for a window, built from the store, the master filters and every PlatoVue user. */
export function useOutreach(window: OutreachWindow, options: UseOutreachOptions = {}): OutreachSummary {
  const snapshot = useOutreachSource();
  const { state, rawDataStore } = useDashboard();
  const followFilters = options.followFilters !== false;
  const selection = options.recruiterIds;
  const selectionKey = selection === undefined ? null : (selection ?? []).join(',');
  const filters = useMemo(
    () => {
      if (!followFilters) return null;
      if (selectionKey === null) return state.filters;
      return { ...state.filters, recruiterIds: selection?.length ? [...selection] : undefined };
    },
    // The selection is keyed by value.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [followFilters, state.filters, selectionKey],
  );
  const users = rawDataStore?.users ?? NO_USERS;
  // Weeks turn over on the hour at most, so the summary is rebuilt hourly;
  // every store change rebuilds it too, and each rebuild reads the real
  // clock (a sync's five-minute lease is judged to the second).
  const hour = Math.floor(Date.now() / HOUR_MS);
  const windowKey = window.kind === 'recent'
    ? `recent:${window.count}`
    : `range:${window.dateRange.startDate?.getTime()}:${window.dateRange.endDate?.getTime()}`;
  return useMemo(
    () => buildOutreachSummary({ snapshot, window, filters, users, now: new Date() }),
    // The window is keyed by value, so a literal passed each render does not rebuild it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [snapshot, windowKey, filters, users, hour],
  );
}
