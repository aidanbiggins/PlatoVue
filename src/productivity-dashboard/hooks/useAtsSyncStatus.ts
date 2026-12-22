import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { getReconcileStatus, subscribeReconcileStatus, type ReconcileStatus } from '../services/reconcileStatus';
import { supabase } from '../../lib/supabase';

/**
 * Live view of the Greenhouse sync for the current org, read from
 * gh_sync_state (members can select it). Polled while the tab is visible so
 * the sidebar can show "syncing…" and "new data available" without the
 * user knowing anything about edge functions.
 */

const DATA_RESOURCES = ['users', 'jobs', 'job_posts', 'applications', 'application_stages', 'application_stage_history', 'scheduled_interviews', 'scorecards', 'offers'] as const;
type DataResource = (typeof DATA_RESOURCES)[number];

export const RESOURCE_LABEL: Record<string, string> = {
  users: 'people',
  jobs: 'reqs',
  job_posts: 'job posts',
  applications: 'candidates',
  application_stages: 'stage entry dates',
  application_stage_history: 'historical stage visits',
  scheduled_interviews: 'interviews',
  scorecards: 'feedback',
  offers: 'offers',
};

/**
 * Fired on window when this tab creates or replaces the org's Greenhouse
 * connection, so the app shell re-reads whether one exists without waiting
 * for a reload (a new org would otherwise fall back into the CSV uploader).
 */
export const ATS_INTEGRATION_CHANGED_EVENT = 'platovue:ats-integration-changed';

const POLL_ACTIVE_MS = 15_000;
const POLL_IDLE_MS = 60_000;

export interface AtsSyncResource {
  resource: DataResource;
  label: string;
  status: string;
  rowsPersisted: number;
  pagesFetched: number;
  completedAt: Date | null;
  /** When the resource's current pass started (a delta pass restarts it). */
  startedAt?: Date | null;
  /** 'delta' when the last pass only pulled changes; rowsPersisted is then "rows updated", not a total. */
  mode: 'full' | 'delta';
}

export interface AtsSyncStatus {
  /** gh_sync_state rows exist for this org. */
  connected: boolean;
  /** A data-bearing resource is running or paused (i.e. mid-pull). */
  inProgress: boolean;
  /** The resource currently being pulled, when in progress. */
  active: AtsSyncResource | null;
  /** Most recent completion across data-bearing resources. */
  lastCompletedAt: Date | null;
  /** Some resource completed after the dashboard's data was loaded. */
  newDataSince: (loadedAt: Date | null) => boolean;
  resources: AtsSyncResource[];
  lastError: string | null;
  reconciliation?: ReconcileStatus;
}

const EMPTY: AtsSyncStatus = {
  connected: false,
  inProgress: false,
  active: null,
  lastCompletedAt: null,
  newDataSince: () => false,
  resources: [],
  lastError: null,
};

export function useAtsSyncStatus(orgId: string | null | undefined, enabled: boolean): AtsSyncStatus {
  const reconciliation = useSyncExternalStore(subscribeReconcileStatus, () => enabled ? getReconcileStatus(orgId) : null);
  const [status, setStatus] = useState<AtsSyncStatus>(EMPTY);
  const lastFingerprintRef = useRef<string>('');

  useEffect(() => {
    if (!enabled || !orgId || !supabase) {
      lastFingerprintRef.current = '';
      setStatus(EMPTY);
      return;
    }
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const poll = async () => {
      if (cancelled) return;
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
        timer = setTimeout(poll, POLL_IDLE_MS);
        return;
      }
      const { data, error } = await supabase!
        .from('gh_sync_state')
        .select('resource, status, rows_persisted, pages_fetched, started_at, completed_at, last_error, updated_at, sync_mode')
        .eq('organization_id', orgId)
        .in('resource', DATA_RESOURCES as unknown as string[]);
      if (cancelled) return;
      if (error || !data) {
        if (error) console.warn('[useAtsSyncStatus] gh_sync_state query failed:', error.message);
        lastFingerprintRef.current = '';
        setStatus(previous => ({ ...previous, lastError: 'Could not verify Greenhouse sync status' }));
        timer = setTimeout(poll, POLL_IDLE_MS);
        return;
      }
      const rows = (data as Array<{ resource: DataResource; status: string; rows_persisted: number; pages_fetched: number; started_at?: string | null; completed_at: string | null; last_error: string | null; updated_at: string; sync_mode?: string | null }>);
      const resources: AtsSyncResource[] = rows.map((r) => ({
        resource: r.resource,
        label: RESOURCE_LABEL[r.resource] ?? r.resource,
        status: r.status,
        rowsPersisted: r.rows_persisted ?? 0,
        pagesFetched: r.pages_fetched ?? 0,
        completedAt: r.completed_at ? new Date(r.completed_at) : null,
        startedAt: r.started_at ? new Date(r.started_at) : null,
        mode: r.sync_mode === 'delta' ? 'delta' : 'full',
      }));
      const activeRow = rows
        .filter((r) => r.status === 'running' || r.status === 'paused')
        .sort((a, b) => (b.updated_at ?? '').localeCompare(a.updated_at ?? ''))[0];
      const active = activeRow ? resources.find((r) => r.resource === activeRow.resource) ?? null : null;
      // A chunk runs for ~25s, so a 'running' row older than 2 minutes is a
      // crashed or abandoned chunk, not a live one; a paused pass counts as
      // in progress for 10 minutes (the scheduled sync's cadence).
      const ageMs = activeRow ? Date.now() - new Date(activeRow.updated_at).getTime() : Infinity;
      const inProgress = !!activeRow && (activeRow.status === 'running' ? ageMs < 2 * 60_000 : ageMs < 10 * 60_000);
      // Delta passes complete every cycle even when nothing changed; only a
      // completion that wrote rows is "new data". That holds for any mode: a
      // row with no sync_mode (read as 'full') that completed having written
      // nothing has nothing to pull either, and counting it would send every
      // page on a delta fetch for no change.
      const lastCompletedAt = resources.reduce<Date | null>((acc, r) => {
        if (!r.completedAt || r.rowsPersisted === 0) return acc;
        // Users churn a few rows every cycle and never count as "new data";
        // jobs count only when the server saw a visible requisition change
        // (its rows_persisted is that count). Matches dbService's cache rule.
        if (r.mode === 'delta' && r.resource === 'users') return acc;
        return !acc || r.completedAt > acc ? r.completedAt : acc;
      }, null);
      const failed = rows.find((r) => r.status === 'failed');
      // Only publish when something changed: a fresh object every poll
      // re-rendered the whole layout every 15-60s for nothing.
      // inProgress depends on the clock, not just the rows: a chunk that died
      // mid-run keeps identical row values, so the stale flip (2 min / 10 min)
      // must be part of the fingerprint or it would never be published.
      const fingerprint = rows.map((r) => `${r.resource}:${r.status}:${r.updated_at}:${r.completed_at}:${r.rows_persisted}`).sort().join('|') + `|inProgress=${inProgress}`;
      if (fingerprint === lastFingerprintRef.current) {
        timer = setTimeout(poll, inProgress ? POLL_ACTIVE_MS : POLL_IDLE_MS);
        return;
      }
      lastFingerprintRef.current = fingerprint;
      setStatus({
        connected: rows.length > 0,
        inProgress,
        active,
        lastCompletedAt,
        newDataSince: (loadedAt) => !!lastCompletedAt && !!loadedAt && lastCompletedAt > loadedAt,
        resources,
        lastError: failed ? failed.last_error || 'A Greenhouse resource failed to sync' : null,
      });
      timer = setTimeout(poll, inProgress ? POLL_ACTIVE_MS : POLL_IDLE_MS);
    };

    void poll();
    const onVisible = () => { if (document.visibilityState === 'visible') { if (timer) clearTimeout(timer); void poll(); } };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [orgId, enabled]);

  return useMemo(() => ({ ...status, reconciliation }), [status, reconciliation]);
}
