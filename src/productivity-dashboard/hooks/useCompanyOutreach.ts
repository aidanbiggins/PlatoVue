/**
 * useCompanyOutreach — Juicebox outreach by company (migration 124) for a
 * window and the master filters.
 *
 * The rows are read only when a screen asks (the Sourcers outreach view,
 * Ask), once per organization and sync: every screen shares one read, and
 * it is read again when the outreach store sees a sync land or end (the
 * company pass finishes after the weekly totals). A failed read keeps the
 * last good rows and says why.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useAuth } from '../../contexts/AuthContext';
import { useDashboard } from './useDashboardContext';
import { useOutreachSource } from './useOutreach';
import { readCompanyOutreach, type CompanyOutreachLoaded } from '../services/outreachCompanyStore';
import { buildCompanyOutreach, type CompanyOutreachSummary } from '../services/outreachCompanyService';
import type { User } from '../types/entities';
import type { OutreachWindow } from '../types/outreach';

export type CompanyOutreachState = 'idle' | 'loading' | 'ready' | 'not_installed' | 'error';

const NO_USERS: User[] = [];

export interface CompanyOutreachResult {
  state: CompanyOutreachState;
  summary: CompanyOutreachSummary | null;
  error: string | null;
  reload: () => void;
}

export function useCompanyOutreach(window: OutreachWindow, options: { enabled?: boolean; recruiterIds?: readonly string[] | null } = {}): CompanyOutreachResult {
  const { currentOrg } = useAuth();
  const orgId = currentOrg?.id ?? null;
  const source = useOutreachSource();
  const { state, rawDataStore } = useDashboard();
  // Connected, or with outreach already stored: when the status check fails the
  // page shows the last numbers it has, and so does this.
  const stored = (source.weeks?.length ?? 0) > 0 || (source.rows?.length ?? 0) > 0;
  const enabled = options.enabled !== false && !!orgId && (!!source.connection?.connected || stored);
  // A sync landing, or ending (the company pass writes after the weekly totals), reads again.
  const syncKey = `${source.connection?.last_synced_at ?? ''}|${source.connection?.last_sync_started_at ? 'running' : 'idle'}`;
  const [tick, setTick] = useState(0);
  const [loaded, setLoaded] = useState<{ orgId: string; key: string; data: CompanyOutreachLoaded | null; error: string | null } | null>(null);

  useEffect(() => {
    if (!enabled || !orgId) return;
    let live = true;
    const entry = readCompanyOutreach(orgId, syncKey, tick > 0);
    if (entry.data !== undefined && !entry.error) {
      setLoaded({ orgId, key: syncKey, data: entry.data, error: null });
    }
    entry.promise.then(data => {
      if (live) setLoaded({ orgId, key: syncKey, data: data ?? entry.data ?? null, error: entry.error ?? null });
    });
    return () => { live = false; };
  }, [enabled, orgId, syncKey, tick]);

  const selectionKey = options.recruiterIds === undefined ? null : (options.recruiterIds ?? []).join(',');
  const filters = useMemo(
    () => (selectionKey === null ? state.filters : { ...state.filters, recruiterIds: options.recruiterIds?.length ? [...options.recruiterIds] : undefined }),
    // The selection is keyed by value.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [state.filters, selectionKey],
  );
  const users = rawDataStore?.users ?? NO_USERS;
  const windowKey = window.kind === 'recent'
    ? `recent:${window.count}`
    : `range:${window.dateRange.startDate?.getTime()}:${window.dateRange.endDate?.getTime()}`;
  const mine = loaded && loaded.orgId === orgId ? loaded : null;
  const summary = useMemo(
    () => (mine?.data ? buildCompanyOutreach({ rows: mine.data.rows, weeks: mine.data.weeks, window, filters, users, now: new Date() }) : null),
    // The window is keyed by value.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [mine, windowKey, filters, users],
  );
  const reload = useCallback(() => setTick(t => t + 1), []);

  let status: CompanyOutreachState = 'idle';
  if (enabled) {
    if (!mine) status = 'loading';
    else if (mine.data === null && mine.error) status = 'error';
    else if (mine.data === null) status = 'not_installed';
    else status = 'ready';
  }
  return { state: status, summary, error: mine?.error ?? null, reload };
}
