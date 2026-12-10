/**
 * orgRowsLoader — the one server-side read of an organization's rows.
 *
 * Used by the nightly benchmark job (api/benchmark-snapshot.js on Vercel and
 * supabase/functions/benchmark-snapshot on Deno, through metrics.bundle.mjs)
 * and by the MCP pack builder (docs/mcp-server-plan-2026-10-08.md, step 3).
 * Before 2026-10-08 each entry point carried its own copy of this loader,
 * and Codex's adversarial review found the same three defects in both.
 *
 * The row set is the app's. `dbService.fetchWindowedTables` decides what a
 * browser loads for an organization with a data window, and this loader
 * follows it rule for rule so a number computed here is computed over the
 * rows the user's screen holds:
 *
 *   1. every requisition and every staff row;
 *   2. candidates active inside the window: any stage or terminal timestamp
 *      at or after the cutoff (the app's `windowPredicates`), plus
 *   3. candidates on an open or on-hold requisition whose application
 *      predates the window (`fetchOldCandidatesOnOpenReqs`): a paused role's
 *      pipeline loads whatever its age;
 *   4. events at or after the cutoff, plus
 *   5. the pre-cutoff history of every kept candidate who applied before the
 *      cutoff (`fetchPreCutoffEvents`): a window is a set of candidates with
 *      their complete journeys, never a date on events.
 *
 * With no window (the organization loads "Everything", or a caller asks for
 * it) steps 2 and 4 read the whole tables and 3 and 5 are not needed.
 *
 * One deliberate difference: applications a Greenhouse presence sweep found
 * deleted in the ATS (`removed_in_ats_at`) are dropped here with every event
 * of theirs, including events of an application the window did not load.
 * The browser can only drop what it loaded; the server can see the mark for
 * every application, and a deleted application is no application at all.
 *
 * Paging is by key, never by offset, and never asks for an exact count:
 * events by (event_at, event_id) through readTimestampPages (the index the
 * app uses; paging the events table by id walks every pre-window row), the
 * other tables by their primary key. A statement timeout halves the page.
 *
 * Columns are the explicit server projections in tableColumns.ts
 * (`serverSelectFor`), never `*`. A column the database does not have is
 * dropped from the request and the read retried, with a note in the log, so
 * a stale list fails toward fewer columns rather than toward all of them.
 *
 * The clock is an input. candidate_names is never read.
 */

import type { DashboardConfig } from '../productivity-dashboard/types/config';
import { dataWindowCutoff } from '../productivity-dashboard/services/dataWindowService';
import { serverColumns, type ServerPurpose } from '../productivity-dashboard/services/tableColumns';
import { readTimestampPages, type EventCursor } from './readTimestampPages';

export type Row = Record<string, unknown>;

export interface RawOrgRows {
  requisitions: Row[];
  candidates: Row[];
  events: Row[];
  users: Row[];
}

/** The shape of a supabase-js client this loader needs; satisfied by the Node and the Deno client alike. */
export interface OrgRowsClient {
  from(table: string): any; // eslint-disable-line @typescript-eslint/no-explicit-any
  rpc(name: string, args: Record<string, unknown>): PromiseLike<{ data: unknown; error: { message: string; code?: string } | null }>;
}

export interface LoadOrgRowsOptions {
  organizationId: string;
  purpose: ServerPurpose;
  /**
   * Days of history to load. `null` loads everything. Left out, the
   * organization's own data window (`config.dataWindowDays`) applies, as it
   * does in the app; an organization without one loads everything.
   */
  windowDays?: number | null;
  /** The clock the window is measured from. */
  now?: Date;
  /** Give up with "timed out reading rows" once this much time has passed. */
  budgetMs?: number;
  signal?: AbortSignal;
  log?: (message: string) => void;
}

export interface LoadedOrgRows {
  raw: RawOrgRows;
  /** The organization's stored config (organization_settings.config), or null when it has none. */
  config: Partial<DashboardConfig> | null;
  window: { days: number | null; cutoff: Date | null };
  counts: { requisitions: number; candidates: number; olderOnOpenReqs: number; events: number; historyEvents: number; users: number; removed: number };
}

const PAGE = 1000;
const MIN_PAGE = 100;
/** Ids per `in()` query: these ride in the URL. */
const ID_CHUNK = 150;
/** Ids per `data_window_events` call: a POST body. */
const HISTORY_RPC_CHUNK = 2000;
const LANES = 4;
const MAX_PAGES = 100000;

const UNDEFINED_COLUMN = /42703|column .* does not exist|could not find the '([^']+)' column/i;
const STATEMENT_TIMEOUT = /57014|statement timeout|canceling statement/i;
const MISSING_FUNCTION = /42883|PGRST202|42501|permission denied for function|could not find the function|function .* does not exist/i;

class LoaderDeadline {
  private readonly until: number | null;
  constructor(budgetMs: number | undefined, private readonly signal: AbortSignal | undefined, private readonly started = Date.now()) {
    this.until = budgetMs ? started + budgetMs : null;
  }
  check(): void {
    if (this.signal?.aborted || (this.until !== null && Date.now() > this.until)) throw new Error('timed out reading rows');
  }
}

function errorText(error: unknown): string {
  if (error && typeof error === 'object') {
    const e = error as { message?: unknown; code?: unknown; details?: unknown };
    return [e.code, e.message, e.details].filter(v => typeof v === 'string').join(' ');
  }
  return String(error);
}

/** The column a PostgREST "undefined column" error names, if it names one. */
function undefinedColumnIn(text: string, candidates: readonly string[]): string | null {
  if (!UNDEFINED_COLUMN.test(text)) return null;
  const quoted = text.match(/could not find the '([^']+)' column/i)?.[1] ?? text.match(/column (?:\w+\.)?(\w+) does not exist/i)?.[1];
  if (quoted && candidates.includes(quoted)) return quoted;
  return candidates.find(c => new RegExp(`\\b${c}\\b`).test(text)) ?? null;
}

function chunks<T>(items: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

async function mapLimited<T, R>(items: readonly T[], limit: number, work: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await work(items[index]);
    }
  }));
  return results;
}

/**
 * Keys of event metadata that could carry a person or free text; dropped for
 * the benchmark purpose. `interview_name` (the kit, "Coding") and `responses`
 * (invite answers keyed by interviewer id) are structure, not people, and stay.
 */
const METADATA_FREE_TEXT = /^(notes?|comments?|body|text|candidate_name|interviewer_names?|name|emails?|submitted_by_name)$/i;

function scrubMetadata(event: Row): Row {
  const metadata = event.metadata;
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) return event;
  let changed = false;
  const kept: Row = {};
  for (const [key, value] of Object.entries(metadata as Row)) {
    if (METADATA_FREE_TEXT.test(key)) { changed = true; continue; }
    kept[key] = value;
  }
  return changed ? { ...event, metadata: kept } : event;
}

/** A table reader that selects the purpose's columns, narrows on an unknown column, and shrinks its page on a statement timeout. */
class TableReader {
  private columns: string[];
  private pageSize = PAGE;
  constructor(
    private readonly client: OrgRowsClient,
    private readonly table: string,
    purpose: ServerPurpose,
    private readonly organizationId: string,
    private readonly deadline: LoaderDeadline,
    private readonly log: (message: string) => void,
  ) {
    this.columns = [...serverColumns(table, purpose)];
  }

  get select(): string { return this.columns.join(','); }
  get limit(): number { return this.pageSize; }

  /** Run one page query, built from the current select and page size, with the two retries this loader allows itself. */
  async page(build: (select: string, limit: number) => PromiseLike<{ data: Row[] | null; error: unknown }>): Promise<Row[]> {
    for (let attempt = 0; attempt < 8; attempt++) {
      this.deadline.check();
      const { data, error } = await build(this.select, this.pageSize);
      if (!error) return data ?? [];
      const text = errorText(error);
      const missing = undefinedColumnIn(text, this.columns);
      if (missing) {
        this.columns = this.columns.filter(c => c !== missing);
        this.log(`${this.table}: column ${missing} is not in this database; reading without it`);
        continue;
      }
      if (STATEMENT_TIMEOUT.test(text) && this.pageSize > MIN_PAGE) {
        this.pageSize = Math.max(MIN_PAGE, Math.floor(this.pageSize / 2));
        this.log(`${this.table}: statement timeout; page size now ${this.pageSize}`);
        continue;
      }
      throw new Error(`${this.table} read failed: ${text}`);
    }
    throw new Error(`${this.table} read failed after retries`);
  }

  /** Every row matching `where`, paged by the table's primary key. */
  async byKey(key: string, where?: (query: any) => any): Promise<Row[]> { // eslint-disable-line @typescript-eslint/no-explicit-any
    const rows: Row[] = [];
    let cursor: string | null = null;
    for (let page = 0; page < MAX_PAGES; page++) {
      const from = cursor;
      const batch = await this.page((select, limit) => {
        let query = this.client.from(this.table).select(select).eq('organization_id', this.organizationId);
        if (where) query = where(query);
        if (from !== null) query = query.gt(key, from);
        return query.order(key, { ascending: true }).limit(limit);
      });
      if (batch.length === 0) return rows;
      for (const row of batch) {
        const next = row[key];
        if (typeof next !== 'string' || next === cursor) throw new Error(`${this.table} pagination did not advance ${key}`);
        cursor = next;
        rows.push(row);
      }
    }
    throw new Error(`${this.table} exceeded the pagination safety limit`);
  }

  /** Every event matching `where`, paged by (event_at, event_id) the way the app pages the events table. */
  async byTimestamp(where?: (query: any) => any): Promise<Row[]> { // eslint-disable-line @typescript-eslint/no-explicit-any
    return readTimestampPages<Row & { event_at: string; event_id: string }>(async (cursor: EventCursor | null) => {
      const batch = await this.page((select, limit) => {
        let query = this.client.from(this.table).select(select).eq('organization_id', this.organizationId);
        if (where) query = where(query);
        if (cursor?.tie) query = query.eq('event_at', cursor.at).gt('event_id', cursor.id);
        else if (cursor) query = query.gt('event_at', cursor.at);
        return query.order('event_at', { ascending: true }).order('event_id', { ascending: true }).limit(limit);
      });
      return batch as Array<Row & { event_at: string; event_id: string }>;
    });
  }
}

const ISO = (d: Date) => d.toISOString();

/** The app's window rule for a candidate row (dbService.windowPredicates): any stage or terminal timestamp at or after the cutoff. */
export function candidateWindowFilter(cutoffIso: string): string {
  return ['applied_at', 'hired_at', 'current_stage_entered_at', 'rejected_at', 'withdrawn_at', 'transferred_at'].map(c => `${c}.gte.${cutoffIso}`).join(',');
}

/** Raw requisition rows whose pipeline the app still renders, on hold included (dbService.openReqIdsOf). */
export function liveRequisitionIds(requisitions: readonly Row[]): string[] {
  return requisitions.filter(r => r.status === 'Open' || r.status === 'OnHold').map(r => String(r.req_id));
}

/** A kept candidate whose application predates the cutoff, or is undated: some of their events do too (dbService.straddlesCutoff). */
export function straddlesCutoff(candidate: Row, cutoffMs: number): boolean {
  const applied = candidate.applied_at;
  return typeof applied !== 'string' || !(Date.parse(applied) >= cutoffMs);
}

/** Applications a Greenhouse presence sweep found deleted. A database without migration 097 has none. */
async function readRemovedApplicationIds(client: OrgRowsClient, organizationId: string, deadline: LoaderDeadline): Promise<Set<string>> {
  const ids = new Set<string>();
  let cursor: string | null = null;
  for (let page = 0; page < MAX_PAGES; page++) {
    deadline.check();
    let query = client.from('candidates').select('candidate_id').eq('organization_id', organizationId).not('removed_in_ats_at', 'is', null);
    if (cursor !== null) query = query.gt('candidate_id', cursor);
    const { data, error } = await query.order('candidate_id', { ascending: true }).limit(PAGE);
    if (error) {
      const text = errorText(error);
      if (/removed_in_ats_at/.test(text) && UNDEFINED_COLUMN.test(text)) return ids;
      throw new Error(`candidates read failed: ${text}`);
    }
    if (!data || data.length === 0) return ids;
    for (const row of data as Row[]) {
      const next = row.candidate_id;
      if (typeof next !== 'string' || next === cursor) throw new Error('candidates pagination did not advance candidate_id');
      cursor = next;
      ids.add(next);
    }
  }
  throw new Error('candidates exceeded the pagination safety limit');
}

/**
 * The events before the cutoff for the candidates who straddle it: the
 * `data_window_events` function (migration 060) when this client may call
 * it, else the table in URL-sized chunks, as the app does.
 */
async function readPreCutoffEvents(client: OrgRowsClient, organizationId: string, events: TableReader, cutoffIso: string, candidateIds: string[], log: (m: string) => void): Promise<Row[]> {
  if (candidateIds.length === 0) return [];
  let useRpc = true;
  const viaRpc = async (chunk: string[]): Promise<Row[] | null> => {
    const { data, error } = await client.rpc('data_window_events', { p_org: organizationId, p_candidate_ids: chunk, p_before: cutoffIso });
    if (error) {
      if (MISSING_FUNCTION.test(errorText(error))) return null;
      throw new Error(`data_window_events failed: ${errorText(error)}`);
    }
    return (data as Row[] | null) ?? [];
  };
  const viaTable = async (chunk: string[]): Promise<Row[]> => {
    const rows: Row[] = [];
    for (const ids of chunks(chunk, ID_CHUNK)) rows.push(...await events.byTimestamp(q => q.in('candidate_id', ids).lt('event_at', cutoffIso)));
    return rows;
  };
  const out: Row[] = [];
  const groups = chunks(candidateIds, HISTORY_RPC_CHUNK);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(LANES, groups.length) }, async () => {
    while (next < groups.length) {
      const chunk = groups[next++];
      let rows = useRpc ? await viaRpc(chunk) : null;
      if (rows === null) {
        if (useRpc) log('data_window_events is not callable here; reading history by candidate id instead');
        useRpc = false;
        rows = await viaTable(chunk);
      }
      out.push(...rows);
    }
  }));
  return out;
}

export async function loadOrgRows(client: OrgRowsClient, options: LoadOrgRowsOptions): Promise<LoadedOrgRows> {
  const { organizationId, purpose } = options;
  const now = options.now ?? new Date();
  const log = options.log ?? (() => {});
  const deadline = new LoaderDeadline(options.budgetMs, options.signal);

  // A missing config would swap in a different stage mapping and print different numbers.
  deadline.check();
  const { data: settings, error: settingsError } = await client.from('organization_settings').select('config').eq('organization_id', organizationId).maybeSingle();
  if (settingsError) throw new Error(`workspace settings unavailable: ${errorText(settingsError)}`);
  const config = ((settings as { config?: Partial<DashboardConfig> } | null)?.config ?? null);

  const days = options.windowDays === undefined ? (config?.dataWindowDays ?? null) : options.windowDays;
  const cutoff = dataWindowCutoff(days, now);
  const cutoffIso = cutoff ? ISO(cutoff) : null;

  const readers = {
    requisitions: new TableReader(client, 'requisitions', purpose, organizationId, deadline, log),
    candidates: new TableReader(client, 'candidates', purpose, organizationId, deadline, log),
    events: new TableReader(client, 'events', purpose, organizationId, deadline, log),
    users: new TableReader(client, 'users', purpose, organizationId, deadline, log),
  };

  // Requisitions first: the candidate set depends on which are open.
  const requisitions = await readers.requisitions.byKey('req_id');

  const [candidates, events, users, removed] = await Promise.all([
    readers.candidates.byKey('candidate_id', cutoffIso ? q => q.or(candidateWindowFilter(cutoffIso)) : undefined),
    readers.events.byTimestamp(cutoffIso ? q => q.gte('event_at', cutoffIso) : undefined),
    readers.users.byKey('user_id'),
    readRemovedApplicationIds(client, organizationId, deadline),
  ]);

  let olderOnOpenReqs = 0;
  let historyEvents = 0;
  if (cutoff && cutoffIso) {
    const have = new Set<string>(candidates.map(c => String(c.candidate_id)));
    const older = (await mapLimited(chunks(liveRequisitionIds(requisitions), ID_CHUNK), LANES, ids =>
      readers.candidates.byKey('candidate_id', q => q.in('req_id', ids).or(`applied_at.lt.${cutoffIso},applied_at.is.null`)))).flat();
    for (const row of older) {
      const id = String(row.candidate_id);
      if (have.has(id)) continue;
      have.add(id);
      candidates.push(row);
      olderOnOpenReqs++;
    }
    const cutoffMs = cutoff.getTime();
    const straddling = candidates.filter(c => straddlesCutoff(c, cutoffMs)).map(c => String(c.candidate_id));
    const history = await readPreCutoffEvents(client, organizationId, readers.events, cutoffIso, straddling, log);
    if (history.length > 0) {
      const haveEvents = new Set<string>(events.map(e => String(e.event_id)));
      for (const event of history) {
        const id = String(event.event_id);
        if (haveEvents.has(id)) continue;
        haveEvents.add(id);
        events.push(event);
        historyEvents++;
      }
    }
  }

  // Deleted in the ATS: gone with every event, whether or not the window loaded the application.
  const keptCandidates = removed.size > 0 ? candidates.filter(c => !removed.has(String(c.candidate_id))) : candidates;
  const keptEvents = removed.size > 0 ? events.filter(e => !removed.has(String(e.candidate_id))) : events;
  const finalEvents = purpose === 'benchmark' ? keptEvents.map(scrubMetadata) : keptEvents;

  log(`org=${organizationId} window=${days ?? 'all'} reqs=${requisitions.length} candidates=${keptCandidates.length} (+${olderOnOpenReqs} older on open reqs) events=${finalEvents.length} (+${historyEvents} history) users=${users.length} removed=${removed.size}`);

  return {
    raw: { requisitions, candidates: keptCandidates, events: finalEvents, users },
    config,
    window: { days, cutoff },
    counts: { requisitions: requisitions.length, candidates: keptCandidates.length, olderOnOpenReqs, events: finalEvents.length, historyEvents, users: users.length, removed: removed.size },
  };
}
