/**
 * outreachStore — one copy of an organization's Juicebox outreach for every
 * screen, read through useSyncExternalStore (hooks/useOutreach.ts), the way
 * reconcileStatus feeds useAtsSyncStatus. It stays out of DashboardState, so
 * a sync every six hours never re-runs the metrics passes or disturbs a
 * snapshot.
 *
 * What it reads, and when:
 *   - The first subscriber for an organization starts one load: the
 *     connection status (the function), then the week ledger, then the
 *     stored rows (the tables), then the ledger again. In that order, the
 *     rows are never older than the sync time they are stamped with, and
 *     every week the ledger lists has its rows. More subscribers share the
 *     load.
 *   - The rows are read again only when the connection's last_synced_at
 *     moves (a sync landed), when its last_sync_error changes (a sync that
 *     failed part way may still have replaced some weeks), when the last
 *     read failed, or on a forced refresh.
 *   - The ledger and the rows are two reads, so a week a sync replaces
 *     between them would pair its old ledger row with its new rows. The
 *     ledger is read again after the rows; when it moved, or a week's rows
 *     carry another read time than its ledger row, both are read once more.
 *   - While a sync holds the connection, the status is checked every 15 s.
 *     Otherwise, while a page is subscribed and in view, it is checked
 *     every 10 minutes, so a sync run elsewhere (the scheduler, another
 *     tab) lands without a reload; a hidden tab is not checked, and one
 *     coming back checks it when the last check is over 10 minutes old.
 *     Every check publishes, so a page left open also re-reads the clock
 *     (useOutreach's hourly rebuild).
 *   - A failed read keeps the last good rows and says why; it never turns
 *     them into an empty list.
 *   - Each organization has its own entry and a generation number: a late
 *     answer for one organization never lands in another, and nothing lands
 *     after resetOutreach (sign-out).
 *
 * Pages never call the function or the tables themselves.
 */
import { supabase } from '../../lib/supabase';
import { getJuiceboxConnection, loadSourcingActivity, loadSourcingWeeks } from './juiceboxIntegrationService';
import type { SourcingActivityRow, SourcingWeekRow } from './juiceboxIntegrationService';
import { SYNC_LEASE_MS } from './outreachService';
import { FIRST_SYNC_WEEKS, syncWeeks } from '../../shared/juiceboxSync';
import type { OutreachSnapshot } from '../types/outreach';

/** While a sync holds the connection, the status is checked this often (Settings' cadence). */
export const OUTREACH_POLL_MS = 15_000;
/** A page in view re-checks the status this often, and a tab coming back when the last check is older than this. */
export const OUTREACH_STALE_MS = 10 * 60_000;

interface Entry {
  orgId: string;
  snapshot: OutreachSnapshot;
  generation: number;
  listeners: Set<() => void>;
  inFlight: Promise<void> | null;
  timer: ReturnType<typeof setTimeout> | null;
  /** The connection's last_sync_error when the rows were read: a change means read them again. */
  rowsSyncError: string | null;
}

const entries = new Map<string, Entry>();

function initialSnapshot(orgId: string | null): OutreachSnapshot {
  return {
    orgId, available: !!orgId && !!supabase, connection: null, connectionError: null, rows: null, weeks: null,
    rowsError: null, checkedAt: null, loadedAt: null, rowsSyncedAt: null,
  };
}

/** No organization in view: there is nothing to read. */
const NO_ORG = initialSnapshot(null);

function entryFor(orgId: string): Entry {
  let entry = entries.get(orgId);
  if (!entry) {
    entry = { orgId, snapshot: initialSnapshot(orgId), generation: 0, listeners: new Set(), inFlight: null, timer: null, rowsSyncError: null };
    entries.set(orgId, entry);
  }
  return entry;
}

/** An answer started at `generation` may still land: the entry is the live one and nothing reset it since. */
const current = (entry: Entry, generation: number) => entries.get(entry.orgId) === entry && entry.generation === generation;

function publish(entry: Entry, patch: Partial<OutreachSnapshot>): void {
  entry.snapshot = { ...entry.snapshot, ...patch };
  entry.listeners.forEach(listener => listener());
}

const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

type RowsRead = { ok: true; rows: SourcingActivityRow[]; weeks: SourcingWeekRow[] | null } | { ok: false; error: string };

const sameTime = (a: string, b: string) => Date.parse(a) === Date.parse(b);

/** The two ledger reads agree: no sync replaced a week between them. */
function sameLedger(a: SourcingWeekRow[] | null, b: SourcingWeekRow[] | null): boolean {
  if (a === null || b === null) return a === b;
  return a.length === b.length && a.every((week, i) => (
    week.week_start === b[i].week_start && week.truncated === b[i].truncated && sameTime(week.synced_at, b[i].synced_at)
  ));
}

/**
 * Each week's rows carry its ledger row's read time: one sync stamps both
 * with the same synced_at. Only the weeks a sync can still write are
 * checked: an older week the old three writes left mismatched after a failure
 * is never written again, and checking it would repeat every read for good.
 * A week the ledger does not list is left alone.
 */
function rowsMatchLedger(weeks: SourcingWeekRow[] | null, rows: SourcingActivityRow[], now: Date = new Date()): boolean {
  if (!weeks) return true;
  const writable = new Set(syncWeeks(now, FIRST_SYNC_WEEKS).map(week => week.weekStart));
  const readAt = new Map(weeks.map(week => [week.week_start, week.synced_at]));
  return rows.every(row => {
    const at = readAt.get(row.week_start);
    return at === undefined || !writable.has(row.week_start) || sameTime(row.synced_at, at);
  });
}

/**
 * The ledger, then the rows, then the ledger again. The sync writes a
 * week's rows with its ledger row in one transaction (before migration 093,
 * the rows first), so every week the first ledger read lists already has
 * its rows in place: a week never reads as synced with 0 because its rows
 * landed late. It is the first read that is kept, for that reason.
 */
async function readOnce(orgId: string): Promise<{ rows: SourcingActivityRow[]; weeks: SourcingWeekRow[] | null; paired: boolean }> {
  const weeks = await loadSourcingWeeks(orgId);
  const rows = await loadSourcingActivity(orgId);
  const after = await loadSourcingWeeks(orgId);
  return { rows, weeks, paired: sameLedger(weeks, after) && rowsMatchLedger(weeks, rows) };
}

/**
 * The ledger and rows as one sync left them. A sync that replaced a week
 * between the reads (the ledger moved, or a week's rows and ledger row
 * carry different read times) means one more read; a mismatch that stays,
 * as the old three writes can leave after a failure, is kept as read.
 */
async function readRows(orgId: string): Promise<RowsRead> {
  try {
    let read = await readOnce(orgId);
    if (!read.paired) read = await readOnce(orgId);
    return { ok: true, rows: read.rows, weeks: read.weeks };
  } catch (err) {
    return { ok: false, error: message(err) };
  }
}

function applyRows(entry: Entry, read: RowsRead, syncedAt: string | null, syncError: string | null): void {
  if (read.ok) {
    entry.rowsSyncError = syncError;
    publish(entry, { rows: read.rows, weeks: read.weeks, rowsError: null, loadedAt: Date.now(), rowsSyncedAt: syncedAt });
  }
  // The last good rows stay; the error says why they did not refresh.
  else publish(entry, { rowsError: read.error });
}

/** A sync holds the connection now. */
function leaseLive(snapshot: OutreachSnapshot): boolean {
  const started = snapshot.connection?.last_sync_started_at;
  return !!started && Date.now() - Date.parse(started) < SYNC_LEASE_MS;
}

const pageHidden = () => typeof document !== 'undefined' && document.visibilityState === 'hidden';

/**
 * The next check: 15 s while a sync holds the connection; otherwise, while
 * the page is in view, when the last check turns OUTREACH_STALE_MS old. A
 * hidden page waits for onVisible.
 */
function schedulePoll(entry: Entry): void {
  if (entry.timer) clearTimeout(entry.timer);
  entry.timer = null;
  if (entry.listeners.size === 0) return;
  const syncing = leaseLive(entry.snapshot);
  if (!syncing && pageHidden()) return;
  const delay = syncing ? OUTREACH_POLL_MS : Math.max(0, (entry.snapshot.checkedAt ?? 0) + OUTREACH_STALE_MS - Date.now());
  entry.timer = setTimeout(() => {
    entry.timer = null;
    if (!leaseLive(entry.snapshot) && pageHidden()) return;
    void check(entry, { rows: false });
  }, delay);
}

/**
 * Check the status and, when the rows need it, read them. `rows: true`
 * reads them whatever the status says (the first load, a forced refresh).
 * The rows are always read after the status, so the sync time they are
 * stamped with is never newer than they are; a sync landing in between
 * only makes the next check read them again. `generation` is the entry's
 * when the check was asked for: a check asked for before a reset never
 * runs, and never lands.
 */
function run(entry: Entry, opts: { rows: boolean }, generation: number): Promise<void> {
  const orgId = entry.orgId;
  return (async () => {
    if (!current(entry, generation)) return;
    let connection = entry.snapshot.connection;
    let connectionError: string | null = null;
    try {
      connection = await getJuiceboxConnection(orgId);
    } catch (err) {
      connectionError = message(err);
    }
    if (!current(entry, generation)) return;
    publish(entry, { connection, connectionError, checkedAt: Date.now() });

    const syncedAt = connectionError ? entry.snapshot.rowsSyncedAt : (connection?.last_synced_at ?? null);
    const syncError = connectionError ? entry.rowsSyncError : (connection?.last_sync_error ?? null);
    if (opts.rows) {
      const read = await readRows(orgId);
      if (!current(entry, generation)) return;
      applyRows(entry, read, syncedAt, syncError);
    } else if (!connectionError && (
      entry.snapshot.rowsError || entry.snapshot.rows === null
      || (syncedAt && syncedAt !== entry.snapshot.rowsSyncedAt)
      || syncError !== entry.rowsSyncError
    )) {
      // A sync landed, or one ended with a new error, since the rows were
      // read (or the last read failed): read them once more.
      const read = await readRows(orgId);
      if (!current(entry, generation)) return;
      applyRows(entry, read, syncedAt, syncError);
    }
    schedulePoll(entry);
  })();
}

/**
 * One check at a time per organization. `queue` waits for one in flight and
 * then runs, so an action's refresh never takes an answer from before it;
 * otherwise a check already in flight is shared.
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
    if (checkedAt === null || Date.now() - checkedAt > OUTREACH_STALE_MS) void check(entry, { rows: false });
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
export function getOutreachSnapshot(orgId: string | null | undefined): OutreachSnapshot {
  return orgId ? entryFor(orgId).snapshot : NO_ORG;
}

/** Listen for changes; the first listener for an organization starts its load. */
export function subscribeOutreach(orgId: string | null | undefined, listener: () => void): () => void {
  if (!orgId) return () => undefined;
  const entry = entryFor(orgId);
  entry.listeners.add(listener);
  if (entry.listeners.size === 1) {
    syncVisibilityListener();
    const { checkedAt, rows, rowsError } = entry.snapshot;
    if (rows === null && !rowsError) void check(entry, { rows: true });
    else if (checkedAt === null || Date.now() - checkedAt > OUTREACH_STALE_MS) void check(entry, { rows: false });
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
export function refreshOutreach(orgId: string | null | undefined, opts: { force?: boolean } = {}): Promise<void> {
  if (!orgId) return Promise.resolve();
  return check(entryFor(orgId), { rows: !!opts.force, queue: true });
}

/** Forget every organization's outreach (sign-out). Answers still in flight are dropped. */
export function resetOutreach(): void {
  for (const [orgId, entry] of [...entries]) {
    entry.generation++;
    if (entry.timer) clearTimeout(entry.timer);
    entry.timer = null;
    entry.inFlight = null;
    entry.rowsSyncError = null;
    if (entry.listeners.size === 0) {
      entries.delete(orgId);
      continue;
    }
    publish(entry, initialSnapshot(orgId));
  }
  syncVisibilityListener();
}
