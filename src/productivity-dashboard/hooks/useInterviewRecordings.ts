/**
 * useInterviewRecordings — the one way a screen reads interview recordings
 * (BrightHire or Metaview, migration 132).
 *
 *   const recordings = useInterviewRecordingsSnapshot();
 *   recordings.rows     // verified tools only: what pages count
 *   recordings.allRows  // every synced row: the settings page
 *
 * The first screen to ask starts the load (services/interviewRecordingsStore.ts);
 * every other screen shares it. The store holds the whole organization's
 * recordings, unnarrowed, and recordings cannot be narrowed to a member's
 * fixed filters on every screen (Data Health and Settings count them all),
 * so a member with any filter fixed reads none: an 'unavailable' snapshot
 * everywhere (recordingsBlind). The landing's example screens read none
 * either (`enabled` false): they never call the function.
 */
import { useCallback, useMemo, useSyncExternalStore } from 'react';
import { useAuth } from '../../contexts/AuthContext';
import { useMemberAccess } from './dashboardContextObject';
import { hasLockedFilters, type LockedFilters } from '../services/memberAccessRules';
import {
  getInterviewRecordingsSource,
  refreshInterviewRecordings,
  subscribeInterviewRecordings,
  type InterviewRecordingsSource,
} from '../services/interviewRecordingsStore';
import {
  VERIFIED_RECORDING_PROVIDERS,
  type InterviewRecording,
  type InterviewRecordingsSnapshot,
  type InterviewRecordingsStatusKind,
} from '../types/interviewRecordings';

const NO_ROWS: InterviewRecording[] = [];

/** A member with any filter fixed sees no recordings anywhere: they cover the whole organization. */
export const recordingsBlind = (lock: LockedFilters | null | undefined): boolean => hasLockedFilters(lock);

/** The organization whose recordings this person may read; null for a member with fixed filters, outside an organization, or when not enabled. */
function useRecordingsOrgId(enabled: boolean): string | null {
  const { currentOrg } = useAuth();
  const blind = recordingsBlind(useMemberAccess()?.lockedFilters);
  return enabled && !blind ? currentOrg?.id ?? null : null;
}

/** What the store holds for the current organization (null org for a member with fixed filters, or when not enabled); subscribing starts its load. */
export function useInterviewRecordingsSource(enabled = true): InterviewRecordingsSource {
  const orgId = useRecordingsOrgId(enabled);
  const subscribe = useCallback((listener: () => void) => subscribeInterviewRecordings(orgId, listener), [orgId]);
  const getSnapshot = useCallback(() => getInterviewRecordingsSource(orgId), [orgId]);
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

/** Where the store's copy stands, as one word. */
export function recordingsStatusOf(source: InterviewRecordingsSource): InterviewRecordingsStatusKind {
  if (!source.available || source.tableMissing) return 'unavailable';
  const conn = source.connection;
  // The status call failed and none answered before: whether anything is
  // connected is not known, which is not a failed sync.
  if (!conn) return source.connectionError ? 'check_failed' : 'loading';
  if (!conn.connected) return 'not_connected';
  // Rows never read come before what the connection says: until they are
  // read there is nothing to show, and a failed read is the error to show.
  if (source.rows === null) return source.rowsError ? 'error' : 'loading';
  // No sync has finished: whatever rows a cut-short or failed first sync
  // wrote, and whatever the connection's status, nothing is known yet. Pages
  // show the state (and the connection's problem beside it), never counts.
  if (!conn.lastSyncedAt) return 'first_sync';
  if (conn.status === 'reauth_required') return 'reauth_required';
  if (conn.status === 'error') return 'error';
  return 'ready';
}

/** The snapshot pages read: `rows` keeps verified tools only, `allRows` every synced row. */
export function recordingsSnapshotOf(source: InterviewRecordingsSource): InterviewRecordingsSnapshot {
  const allRows = source.rows ?? NO_ROWS;
  return {
    status: recordingsStatusOf(source),
    connection: source.connection,
    rows: allRows.filter(row => VERIFIED_RECORDING_PROVIDERS.has(row.provider)),
    allRows,
    loadedAt: source.loadedAt,
    rowsError: source.rowsError,
  };
}

/** The current organization's interview recordings; `enabled` false reads nothing (the landing's example screens). */
export function useInterviewRecordingsSnapshot(enabled = true): InterviewRecordingsSnapshot {
  const source = useInterviewRecordingsSource(enabled);
  return useMemo(() => recordingsSnapshotOf(source), [source]);
}

/** Read the recordings again (status and rows) for the current organization; does nothing for a member who reads none. */
export function useInterviewRecordingsReload(): () => Promise<void> {
  const orgId = useRecordingsOrgId(true);
  return useCallback(() => refreshInterviewRecordings(orgId, { force: true }), [orgId]);
}
