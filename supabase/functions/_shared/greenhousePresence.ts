// Applications deleted in Greenhouse: the daily presence sweep.
//
// Harvest has no deletion feed. Delta passes (updated_after /
// last_activity_after) never see a row that no longer exists, and a full pass
// only upserts, so an application deleted in Greenhouse used to live on here
// with its offer, interviews, scorecards and stage events.
//
// Once a day greenhouse-backfill runs a sweep (gh_sync_state resource
// 'application_presence'), after the normal resources, in the same 25-second
// invocations and with the same resume semantics:
//
//   1. WALK. Page GET /v1/applications (no filter, per_page=500,
//      skip_count=true) and record every id on the page in gh_presence_seen.
//      With harvest_api_version.application_presence = 'v3' both Greenhouse
//      calls read v3 instead (greenhouseV3Adapters/presence.ts).
//      Ids only: nothing else from the payload is kept. The cursor is the
//      state row's next_url, exactly like every other resource.
//   2. CHECK. After the walk is COMPLETE, ask the database which Greenhouse
//      applications the walk did not see (gh_presence_pending; rules in
//      presenceMayMark below). Harvest pages by page number, so an
//      application deleted while the walk is under way shifts every later
//      row back one place and the walk can miss a row that still exists. A
//      missing id is therefore never taken on trust: each one is asked for
//      with GET /v1/applications/{id}, and only a 404 marks it.
//   3. FINISH. Clear the mark on every marked application the sweep saw
//      (it is back in Greenhouse), delete the sweep's seen ids, record the
//      sweep complete. The next one starts 24 hours after this one finished.
//
// The mark is candidates.removed_in_ats_at: soft and reversible, nothing is
// deleted. Writing it changes the row, so the synced_at trigger (049) bumps
// the row and every browser's delta cache picks the change up; the app drops
// marked applications and their events at its data boundary.
//
// Safety stop: when a sweep would mark more than 2% of the org's
// applications, or more than 500, it marks nothing and records a warning in
// gh_sync_state.last_error. That is an operational safety valve against a
// truncated walk or a Harvest outage that answers 404 (it would otherwise hide
// real hiring data); it is not a metric threshold and changes no number's
// meaning.

/** gh_sync_state.resource of the sweep. Not a Harvest resource. */
export const PRESENCE_RESOURCE = 'application_presence';

/** A sweep starts at most once per this long after the last one finished. */
export const PRESENCE_INTERVAL_MS = 24 * 60 * 60 * 1000;

/** next_url once the walk is complete and the per-application check is under way. */
export const PRESENCE_CHECK_CURSOR = 'presence:check';

/** Safety stop (operational, not a metric threshold): never mark more than this many in one sweep... */
export const PRESENCE_MAX_MARKS = 500;
/** ...nor more than this share of the org's Greenhouse applications. */
export const PRESENCE_MAX_MARK_SHARE = 0.02;

/** Unseen applications asked about per database round trip. */
export const PRESENCE_CHECK_BATCH = 50;

/** The most a sweep may mark for an org with `totalApplications` Greenhouse applications. */
export function presenceMarkLimit(totalApplications: number): number {
  const total = Number.isFinite(totalApplications) && totalApplications > 0 ? totalApplications : 0;
  return Math.min(PRESENCE_MAX_MARKS, Math.floor(total * PRESENCE_MAX_MARK_SHARE));
}

/**
 * Greenhouse application id of a PlatoVue candidate row, or null for any row
 * that is not 'gh-app-<digits>'. At most 15 digits, so the id is always a
 * safe integer; the SQL in migration 097 uses the same pattern.
 */
export function ghApplicationIdOf(candidateId: string): number | null {
  const match = /^gh-app-([0-9]{1,15})$/.exec(candidateId);
  return match ? Number(match[1]) : null;
}

/** The candidate columns the mark rule reads. */
export interface PresenceRow {
  candidate_id: string;
  removed_in_ats_at: string | null;
  synced_at: string;
  applied_at: string | null;
}

/**
 * Whether a sweep that began at `sweepStartedAt` and did not see this row may
 * check it (and mark it on a 404). The SQL in gh_presence_pending (migration
 * 097) is this same rule:
 *   - only Greenhouse applications ('gh-app-<digits>'); CSV and demo rows never;
 *   - not already marked;
 *   - written before the sweep began: an application created during the
 *     sweep may sit on a page the walk had already passed, so it is never
 *     marked. synced_at is set to now() on insert (049), so it is never
 *     earlier than the row's creation; applied_at is checked as well.
 */
export function presenceMayMark(row: PresenceRow, sweepStartedAt: string, seen: ReadonlySet<number>): boolean {
  const id = ghApplicationIdOf(row.candidate_id);
  if (id === null || seen.has(id)) return false;
  if (row.removed_in_ats_at != null) return false;
  const start = Date.parse(sweepStartedAt);
  if (!(Date.parse(row.synced_at) < start)) return false;
  return row.applied_at == null || Date.parse(row.applied_at) < start;
}

/** The gh_sync_state columns the sweep reads and writes. */
export interface PresenceState {
  status?: string | null;
  started_at?: string | null;
  completed_at?: string | null;
  next_url?: string | null;
  pages_fetched?: number | null;
  rows_seen?: number | null;
  rows_persisted?: number | null;
  last_error?: string | null;
}

/** A sweep is due when none has run, one is unfinished, or the last finished 24 hours ago or more. */
export function presenceSweepDue(state: PresenceState | null, nowMs: number): boolean {
  if (!state || !state.started_at) return true;
  if (state.status !== 'completed') return true;
  if (!state.completed_at) return true;
  const finished = Date.parse(state.completed_at);
  return !Number.isFinite(finished) || nowMs - finished >= PRESENCE_INTERVAL_MS;
}

export interface PresencePending {
  /** Greenhouse applications of the org not marked removed (the 2% base). */
  total: number;
  /** Applications the sweep has not seen and may mark (presenceMayMark). */
  pending: number;
  /** Applications this sweep has marked so far. */
  marked: number;
  /** The first unseen candidate_ids, in id order. */
  ids: string[];
}

/** What the sweep needs from Greenhouse and the database; greenhouse-backfill supplies the real one. */
export interface PresenceIO {
  /** One page of /v1/applications ids: `url` null for the first page. */
  listPage(url: string | null): Promise<{ ids: number[]; nextUrl: string | null }>;
  /** GET /v1/applications/{id}: false only when Greenhouse answers 404. Any other failure throws. */
  applicationExists(id: number): Promise<boolean>;
  /** Forget every seen id of the org (a new sweep starts clean). */
  clearSeen(): Promise<void>;
  /** Record ids as present for this sweep, under a chunk key (rewriting a chunk is harmless). */
  recordSeen(sweepStartedAt: string, chunk: string, ids: number[]): Promise<void>;
  pending(sweepStartedAt: string, limit: number): Promise<PresencePending>;
  /** Mark these applications removed at `at`; only unmarked 'gh-app-<digits>' rows. Returns rows changed. */
  mark(candidateIds: string[], at: string): Promise<number>;
  /** Clear the mark on every marked application the sweep saw, delete the sweep's seen ids. Returns marks cleared. */
  finish(sweepStartedAt: string): Promise<number>;
  /** Persist a patch of the sweep's state row. */
  save(patch: PresenceState): Promise<void>;
}

export interface PresenceStepResult {
  /** not_due: nothing to do. paused: out of time, resumes next invocation. stopped: safety stop. */
  status: 'not_due' | 'paused' | 'completed' | 'stopped';
  /** Marks set by this sweep (whole sweep when it ends, else so far). */
  marked: number;
  /** Marks cleared by this sweep. */
  unmarked: number;
  warning?: string;
}

export interface PresenceClock {
  now(): number;
  /** True once the invocation's time budget is spent. */
  outOfTime(): boolean;
}

/**
 * Advance the sweep as far as the time budget allows. Resumable: everything
 * it needs to continue is in the state row (started_at, next_url,
 * pages_fetched) and in gh_presence_seen.
 */
export async function runPresenceStep(io: PresenceIO, initial: PresenceState | null, clock: PresenceClock): Promise<PresenceStepResult> {
  let state: PresenceState = { ...(initial ?? {}) };
  if (state.status === 'completed' || !state.started_at) {
    if (!presenceSweepDue(initial, clock.now())) return { status: 'not_due', marked: 0, unmarked: 0 };
    const startedAt = new Date(clock.now()).toISOString();
    // Leftovers of an abandoned sweep (a reset sync state) would count as seen.
    await io.clearSeen();
    state = { status: 'running', started_at: startedAt, completed_at: null, next_url: null, pages_fetched: 0, rows_seen: 0, rows_persisted: 0, last_error: null };
    await io.save(state);
  }
  const sweepStartedAt = state.started_at as string;

  // 1. Walk every page.
  while (state.next_url !== PRESENCE_CHECK_CURSOR) {
    if (clock.outOfTime()) return { status: 'paused', marked: 0, unmarked: 0 };
    const page = await io.listPage(state.next_url ?? null);
    const pageNo = (state.pages_fetched ?? 0) + 1;
    const ids = page.ids.filter(id => Number.isSafeInteger(id) && id > 0);
    if (ids.length) await io.recordSeen(sweepStartedAt, `page-${pageNo}`, ids);
    state = {
      ...state,
      pages_fetched: pageNo,
      rows_seen: (state.rows_seen ?? 0) + ids.length,
      // The walk is complete only when Harvest says there is no next page.
      next_url: page.nextUrl ?? PRESENCE_CHECK_CURSOR,
    };
    await io.save({ next_url: state.next_url, pages_fetched: state.pages_fetched, rows_seen: state.rows_seen });
  }

  // 2. Check every application the walk did not list.
  for (;;) {
    if (clock.outOfTime()) return { status: 'paused', marked: 0, unmarked: 0 };
    const pending = await io.pending(sweepStartedAt, PRESENCE_CHECK_BATCH);
    const limit = presenceMarkLimit(pending.total + pending.marked);
    if (pending.pending + pending.marked > limit) {
      // Safety stop: mark nothing (more), clear what the sweep proved present.
      const warning = `Safety stop: ${pending.pending + pending.marked} of ${pending.total + pending.marked} Greenhouse applications were not listed by Greenhouse; the limit is ${limit} (2% or 500). Nothing was marked removed. Check the Harvest key's access and the sweep, then delete this row to sweep again.`;
      const unmarked = await io.finish(sweepStartedAt);
      await io.save({ status: 'completed', completed_at: new Date(clock.now()).toISOString(), next_url: null, rows_persisted: unmarked, last_error: warning });
      return { status: 'stopped', marked: pending.marked, unmarked, warning };
    }
    if (pending.ids.length === 0) {
      // 3. Finish.
      const unmarked = await io.finish(sweepStartedAt);
      await io.save({ status: 'completed', completed_at: new Date(clock.now()).toISOString(), next_url: null, rows_persisted: pending.marked + unmarked, last_error: null });
      return { status: 'completed', marked: pending.marked, unmarked };
    }
    const present: number[] = [];
    const gone: string[] = [];
    for (const candidateId of pending.ids) {
      const id = ghApplicationIdOf(candidateId);
      if (id === null) continue;
      if (clock.outOfTime()) break;
      if (await io.applicationExists(id)) present.push(id);
      else gone.push(candidateId);
    }
    if (present.length) await io.recordSeen(sweepStartedAt, `verified-${present[0]}`, present);
    if (gone.length) await io.mark(gone, new Date(clock.now()).toISOString());
    if (present.length === 0 && gone.length === 0) return { status: 'paused', marked: pending.marked, unmarked: 0 };
  }
}
