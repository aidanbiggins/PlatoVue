/**
 * interviewRecordingsStore — one copy of an organization's interview
 * recordings for every screen, read through useSyncExternalStore
 * (hooks/useInterviewRecordings.ts), the way outreachStore serves Juicebox.
 * It stays out of DashboardState, so a sync never re-runs the metrics passes.
 *
 * What it reads, and when:
 *   - The first subscriber for an organization starts one load: the
 *     connection status (the function), then the stored rows (the table).
 *     The rows are read after the status, so the sync time they are kept
 *     against is never newer than they are. More subscribers share the load.
 *   - The rows are read again only when the connection's tool or
 *     last_synced_at changes (a sync landed), when a sync seen holding the
 *     connection lets go of it (it may have written windows without moving
 *     last_synced_at), when the last read failed, or on a forced refresh.
 *     A sync that starts and ends between two checks is seen only when it
 *     moves last_synced_at. A connection that is not connected holds no rows
 *     (disconnect removes them on the server), so none are kept.
 *   - While a sync holds the connection, the status is checked every 15 s.
 *     Otherwise, while a page is subscribed and in view, every 10 minutes;
 *     a hidden tab is not checked, and one coming back checks when the last
 *     check is over 10 minutes old.
 *   - A failed read keeps the last good rows and says why; it never turns
 *     them into an empty list. A missing table (migration 132 not applied)
 *     is said as such.
 *   - Each organization has its own entry and a generation number: a late
 *     answer for one organization never lands in another, and nothing lands
 *     after resetInterviewRecordings (sign-out).
 */
import { supabase } from '../../lib/supabase';
import { getInterviewRecordingsConnection, loadInterviewRecordings } from './interviewRecordingsService';
import type { InterviewRecording, InterviewRecordingConnection } from '../types/interviewRecordings';

/** While a sync holds the connection, the status is checked this often. */
export const RECORDINGS_POLL_MS = 15_000;
/** A page in view re-checks the status this often, and a tab coming back when the last check is older than this. */
export const RECORDINGS_STALE_MS = 10 * 60_000;
/** A sync's lease on the connection (migration 132: five minutes). */
export const RECORDINGS_SYNC_LEASE_MS = 5 * 60_000;

/** What the store holds for one organization. */
export interface InterviewRecordingsSource {
  orgId: string | null;
  /** An organization is in view and Supabase is configured. */
  available: boolean;
  connection: InterviewRecordingConnection | null;
  connectionError: string | null;
  /** Every synced row, any tool; null until read. */
  rows: InterviewRecording[] | null;
  /** The interview_recordings table is not there (migration 132 not applied). */
  tableMissing: boolean;
  rowsError: string | null;
  checkedAt: number | null;
  loadedAt: number | null;
}

interface Entry {
  orgId: string;
  snapshot: InterviewRecordingsSource;
  generation: number;
  listeners: Set<() => void>;
  inFlight: Promise<void> | null;
  timer: ReturnType<typeof setTimeout> | null;
  /** The connection's tool and last sync when the rows were read: a change means read them again. */
  rowsKey: string | null;
}

const entries = new Map<string, Entry>();

function initialSnapshot(orgId: string | null): InterviewRecordingsSource {
  return {
    orgId, available: !!orgId && !!supabase, connection: null, connectionError: null, rows: null,
    tableMissing: false, rowsError: null, checkedAt: null, loadedAt: null,
  };
}

/** No organization in view: there is nothing to read. */
const NO_ORG = initialSnapshot(null);

function entryFor(orgId: string): Entry {
  let entry = entries.get(orgId);
  if (!entry) {
    entry = { orgId, snapshot: initialSnapshot(orgId), generation: 0, listeners: new Set(), inFlight: null, timer: null, rowsKey: null };
    entries.set(orgId, entry);
  }
  return entry;
}

const current = (entry: Entry, generation: number) => entries.get(entry.orgId) === entry && entry.generation === generation;

function publish(entry: Entry, patch: Partial<InterviewRecordingsSource>): void {
  entry.snapshot = { ...entry.snapshot, ...patch };
  entry.listeners.forEach(listener => listener());
}

const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

const rowsKeyOf = (connection: InterviewRecordingConnection) => `${connection.provider ?? ''}|${connection.lastSyncedAt ?? ''}`;

/** A sync holds the connection now. */
export function recordingsSyncLive(connection: InterviewRecordingConnection | null, now: number = Date.now()): boolean {
  const started = connection?.lastSyncStartedAt;
  return !!started && now - Date.parse(started) < RECORDINGS_SYNC_LEASE_MS;
}

/** The sync that held the connection at the last check has let go of it (its lease ended, or a newer sync took it). */
export function syncEnded(before: InterviewRecordingConnection | null, after: InterviewRecordingConnection): boolean {
  return !!before?.lastSyncStartedAt && before.lastSyncStartedAt !== after.lastSyncStartedAt;
}

const pageHidden = () => typeof document !== 'undefined' && document.visibilityState === 'hidden';

function schedulePoll(entry: Entry): void {
  if (entry.timer) clearTimeout(entry.timer);
  entry.timer = null;
  if (entry.listeners.size === 0) return;
  const syncing = recordingsSyncLive(entry.snapshot.connection);
  if (!syncing && pageHidden()) return;
  const delay = syncing ? RECORDINGS_POLL_MS : Math.max(0, (entry.snapshot.checkedAt ?? 0) + RECORDINGS_STALE_MS - Date.now());
  entry.timer = setTimeout(() => {
    entry.timer = null;
    if (!recordingsSyncLive(entry.snapshot.connection) && pageHidden()) return;
    void check(entry, { rows: false });
  }, delay);
}

async function readRows(entry: Entry, generation: number, key: string | null): Promise<void> {
  try {
    const rows = await loadInterviewRecordings(entry.orgId);
    if (!current(entry, generation)) return;
    entry.rowsKey = key;
    if (rows === null) publish(entry, { rows: null, tableMissing: true, rowsError: null, loadedAt: Date.now() });
    else publish(entry, { rows, tableMissing: false, rowsError: null, loadedAt: Date.now() });
  } catch (err) {
    if (!current(entry, generation)) return;
    // The last good rows stay; the error says why they did not refresh.
    publish(entry, { rowsError: message(err) });
  }
}

/**
 * Check the status and, when the rows need it, read them. `rows: true`
 * reads them whatever the status says (the first load, a forced refresh).
 */
function run(entry: Entry, opts: { rows: boolean }, generation: number): Promise<void> {
  return (async () => {
    if (!current(entry, generation)) return;
    const before = entry.snapshot.connection;
    let connection = before;
    let connectionError: string | null = null;
    try {
      connection = await getInterviewRecordingsConnection(entry.orgId);
    } catch (err) {
      connectionError = message(err);
    }
    if (!current(entry, generation)) return;
    publish(entry, { connection, connectionError, checkedAt: Date.now() });

    if (!connectionError && connection && !connection.connected) {
      // Not connected: disconnect removed the rows on the server, so none are kept.
      entry.rowsKey = rowsKeyOf(connection);
      if (entry.snapshot.rows === null || entry.snapshot.rows.length > 0 || entry.snapshot.rowsError) {
        publish(entry, { rows: [], rowsError: null, loadedAt: Date.now() });
      }
    } else if (opts.rows) {
      await readRows(entry, generation, connection ? rowsKeyOf(connection) : null);
    } else if (!connectionError && connection && (
      entry.snapshot.rowsError || (entry.snapshot.rows === null && !entry.snapshot.tableMissing) || rowsKeyOf(connection) !== entry.rowsKey
      || syncEnded(before, connection)
    )) {
      // A sync landed (or the tool changed) since the rows were read, the
      // last read failed, or a sync this store saw running has ended: one
      // that wrote windows without finishing the recent days changes the
      // rows but not last_synced_at.
      await readRows(entry, generation, rowsKeyOf(connection));
    }
    if (!current(entry, generation)) return;
    schedulePoll(entry);
  })();
}

/**
 * One check at a time per organization. `queue` waits for one in flight and
 * then runs, so an action's refresh never takes an answer from before it.
 */
function check(entry: Entry, opts: { rows: boolean; queue?: boolean }): Promise<void> {
  if (!entry.snapshot.available) return Promise.resolve();
  if (entry.inFlight && !opts.queue) return entry.inFlight;
  const generation = entry.generation;
  const before = entry.inFlight ?? Promise.resolve();
  const next: Promise<void> = before.then(() => run(entry, opts, generation)).finally(() => {
    if (entry.inFlight === next) entry.inFlight = null;
  });
  entry.inFlight = next;
  return next;
}

// ---- Visibility: a tab that comes back re-checks a stale status ----------------

let visibilityAttached = false;

function onVisible(): void {
  if (typeof document === 'undefined' || document.visibilityState !== 'visible') return;
  for (const entry of entries.values()) {
    if (entry.listeners.size === 0) continue;
    const checkedAt = entry.snapshot.checkedAt;
    if (checkedAt === null || Date.now() - checkedAt > RECORDINGS_STALE_MS) void check(entry, { rows: false });
    else schedulePoll(entry);
  }
}

function syncVisibilityListener(): void {
  if (typeof document === 'undefined') return;
  const wanted = [...entries.values()].some(entry => entry.listeners.size > 0);
  if (wanted && !visibilityAttached) document.addEventListener('visibilitychange', onVisible);
  if (!wanted && visibilityAttached) document.removeEventListener('visibilitychange', onVisible);
  visibilityAttached = wanted;
}

// ---- Public API ----------------------------------------------------------------

/** The organization's snapshot; the same object until something changes. */
export function getInterviewRecordingsSource(orgId: string | null | undefined): InterviewRecordingsSource {
  return orgId ? entryFor(orgId).snapshot : NO_ORG;
}

/** Listen for changes; the first listener for an organization starts its load. */
export function subscribeInterviewRecordings(orgId: string | null | undefined, listener: () => void): () => void {
  if (!orgId) return () => undefined;
  const entry = entryFor(orgId);
  entry.listeners.add(listener);
  if (entry.listeners.size === 1) {
    syncVisibilityListener();
    const { checkedAt, rows, rowsError, tableMissing } = entry.snapshot;
    if (rows === null && !rowsError && !tableMissing) void check(entry, { rows: true });
    else if (checkedAt === null || Date.now() - checkedAt > RECORDINGS_STALE_MS) void check(entry, { rows: false });
    else schedulePoll(entry);
  }
  return () => {
    entry.listeners.delete(listener);
    if (entry.listeners.size === 0 && entry.timer) {
      clearTimeout(entry.timer);
      entry.timer = null;
    }
    syncVisibilityListener();
  };
}

/**
 * Check again after an action (connect, Sync now, disconnect), so every page
 * updates at once. The rows are read again when a sync landed, the last read
 * failed, or `force` asks for it.
 */
export function refreshInterviewRecordings(orgId: string | null | undefined, opts: { force?: boolean } = {}): Promise<void> {
  if (!orgId) return Promise.resolve();
  return check(entryFor(orgId), { rows: !!opts.force, queue: true });
}

/** Forget every organization's recordings (sign-out). Answers still in flight are dropped. */
export function resetInterviewRecordings(): void {
  for (const [orgId, entry] of [...entries]) {
    entry.generation++;
    if (entry.timer) clearTimeout(entry.timer);
    entry.timer = null;
    entry.inFlight = null;
    entry.rowsKey = null;
    if (entry.listeners.size === 0) {
      entries.delete(orgId);
      continue;
    }
    publish(entry, initialSnapshot(orgId));
  }
  syncVisibilityListener();
}
