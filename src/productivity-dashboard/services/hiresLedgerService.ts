/**
 * hiresLedger — every hire the tenant has ever recorded, whatever the data
 * window says.
 *
 * The admin data window loads the candidates active inside it, plus anyone
 * on a requisition that is still open. A hire made three years ago on a req
 * closed since is neither, so it never reaches the browser. The Hires chart
 * counted from the loaded rows and drew its axis back to the earliest one,
 * which left out older hires while presenting the series as complete: a
 * month with dozens of hires showed zero.
 *
 * Hires are few (thousands, not hundreds of thousands), so the chart reads
 * its own complete series here instead of depending on which full candidate
 * records the window happened to keep. The rows come back through the same
 * transform and source normalisation as a normal load, and `enrichHiresLedger`
 * runs the same attribution and hire classification over them, so a hire
 * outside the window is credited and counted exactly as it would be inside
 * it. Without that, hundreds of older hires were credited to
 * recruiters who joined after the hire, which the app's own rule forbids.
 *
 * Paging follows the repo rule: keyset on the primary key, never OFFSET, and
 * only an empty page ends the walk, because PostgREST caps a response at its
 * own max_rows regardless of the limit asked for. The read is served by the
 * partial index idx_candidates_org_hired (migration 078), which holds only
 * hired rows; without it each page walks the primary key and filters
 * hired_at row by row, tens of thousands of rows for one page on a large org.
 */

import type { Candidate, Requisition, User } from '../types/entities';
import type { DashboardConfig } from '../types/config';
import type { supabase as SupabaseClient } from '../../lib/supabase';
import { boundedQuery } from './boundedQuery';
import { selectFor } from './tableColumns';
import { transformRawData } from './rowTransform';
import { normalizeSources } from './enrichment/sourceNormalizer';
import { attributeRecruiters } from './enrichment/recruiterAttribution';
import { classifyHires } from './enrichment/hireClassifier';
import { isRemovedInAts } from './removedInAts';
import { applySourceFilter } from './sourceFilter';
import { reviewQueueIds, withoutReviewQueues } from './requisitionPurpose';

type Client = NonNullable<typeof SupabaseClient>;

/** Where the ledger read stands. Part of the data: the chart says which. */
export type HiresLedgerStatus = 'idle' | 'loading' | 'ready' | 'error';

export const HIRES_LEDGER_PAGE = 1_000;
/** A hire is a fact that does not change minute to minute; ten minutes between reads is plenty. */
export const HIRES_LEDGER_TTL_MS = 10 * 60_000;
const PAGE_TIMEOUT_MS = 30_000;
/** Far above any real ledger: a backstop against a cursor that never advances. */
const MAX_PAGES = 10_000;

const cache = new Map<string, { at: number; promise: Promise<Candidate[]> }>();
/** The last read that landed, per organisation, past the TTL: a page opened later starts from it while the read is checked again. */
const settled = new Map<string, Candidate[]>();
/** The data version each organisation's cache was last dropped for, so many readers of one refresh read once. */
const invalidatedFor = new Map<string, string>();

/** For tests. */
export function resetHiresLedgerCache(): void {
  cache.clear();
  settled.clear();
  invalidatedFor.clear();
}

/** Forget one organisation's cached read, so the next fetch goes to the server (a retry, or a data refresh). */
export function invalidateHiresLedger(orgId: string): void {
  cache.delete(orgId);
}

/**
 * A data refresh: forget the cached read once per (organisation, data
 * version), however many pages hold the hire history (Command Center and
 * Overview each read it), so one refresh reads it once.
 */
export function invalidateHiresLedgerForVersion(orgId: string, version: string): void {
  if (invalidatedFor.get(orgId) === version) return;
  invalidatedFor.set(orgId, version);
  cache.delete(orgId);
}

/** The last read that landed for this organisation, or null before any. */
export function peekHiresLedger(orgId: string): Candidate[] | null {
  return settled.get(orgId) ?? null;
}

/** Postgres: the select named a column the schema does not have. */
const UNDEFINED_COLUMN = '42703';

/** One keyset page of hired candidates after `after`, with the given column list. */
function pageOfHires(client: Client, orgId: string, cols: string, after: string | null) {
  let query = client
    .from('candidates')
    .select(cols)
    .eq('organization_id', orgId)
    .not('hired_at', 'is', null);
  if (after !== null) query = query.gt('candidate_id', after);
  return boundedQuery(query.order('candidate_id', { ascending: true }).limit(HIRES_LEDGER_PAGE), 'hires ledger page', PAGE_TIMEOUT_MS);
}

async function readHiredRows(orgId: string, client: Client): Promise<Record<string, unknown>[]> {
  const rows: Record<string, unknown>[] = [];
  let cursor: string | null = null;
  // The column list is the app's, and the app can be ahead of a migration.
  // The main loader survives that by widening to `*`; so does this, once,
  // for the rest of the walk. Failing the whole ledger over one optional
  // column drew the partial series as if it were the whole one.
  let columns = selectFor('candidates');
  for (let page = 0; page < MAX_PAGES; page++) {
    let { data, error } = await pageOfHires(client, orgId, columns, cursor);
    if (error && error.code === UNDEFINED_COLUMN && columns !== '*') {
      console.warn(`[HiresLedger] candidate column list is stale (${error.message}) - retrying with select=*`);
      columns = '*';
      ({ data, error } = await pageOfHires(client, orgId, columns, cursor));
    }
    if (error) throw new Error(error.message);
    // selectFor() hands supabase-js a column string it cannot type statically.
    const batch = (data ?? []) as unknown as Record<string, unknown>[];
    // A short page is not the end; the server caps rows on its own terms.
    if (batch.length === 0) return rows;
    const last = batch[batch.length - 1];
    const next = typeof last.candidate_id === 'string' ? last.candidate_id : null;
    if (next === null || next === cursor) {
      throw new Error('hires ledger: pagination did not advance candidate_id; loading stopped to avoid incomplete data.');
    }
    rows.push(...batch);
    cursor = next;
  }
  throw new Error('hires ledger: pagination limit exceeded');
}

/**
 * Every candidate with a recorded hire date, as typed rows with the same
 * source normalisation a normal load applies. Cached per organisation for
 * HIRES_LEDGER_TTL_MS; a failed read is not cached, so the next caller
 * tries again.
 *
 * An application deleted in the ATS (`removed_in_ats_at`, migration 097) is
 * no hire: the ledger drops it exactly as the data boundary drops it from the
 * loaded store. Filtered here rather than in the query so a database without
 * the column (and the `*` fallback above) still reads.
 */
export function fetchHiresLedger(orgId: string, client: Client, now: number = Date.now()): Promise<Candidate[]> {
  const hit = cache.get(orgId);
  if (hit && now - hit.at < HIRES_LEDGER_TTL_MS) return hit.promise;
  const promise = readHiredRows(orgId, client)
    .then(rows => {
      const out = normalizeSources(transformRawData([], rows, [], []).candidates.filter(c => !isRemovedInAts(c))).candidates;
      settled.set(orgId, out);
      return out;
    })
    .catch(err => {
      if (cache.get(orgId)?.promise === promise) cache.delete(orgId);
      throw err;
    });
  cache.set(orgId, { at: now, promise });
  return promise;
}

/**
 * The enrichment the app runs over loaded rows, run over ledger rows:
 * recruiter attribution (credit, else the req owner unless they joined the
 * ATS after the hire) and status-driven hire classification. The ledger
 * carries no events, so the classifier's event evidence is absent; the chart
 * reads `isEffectiveHire`, which does not depend on it.
 */
export function enrichHiresLedger(rows: Candidate[], requisitions: Requisition[], users: User[]): Candidate[] {
  if (rows.length === 0) return rows;
  const attributed = attributeRecruiters(rows, requisitions, users).candidates;
  return classifyHires(attributed, []).candidates;
}

/**
 * The loaded candidates plus every ledger row the window did not load. A
 * candidate present in both is taken from the loaded set, which carries the
 * full enriched record; the ledger only fills the gaps.
 */
export function mergeHiresLedger(loaded: Candidate[], ledger: Candidate[]): Candidate[] {
  if (ledger.length === 0) return loaded;
  const have = new Set(loaded.map(c => c.candidate_id));
  const extra = ledger.filter(c => !have.has(c.candidate_id));
  return extra.length === 0 ? loaded : [...loaded, ...extra];
}

/**
 * The loaded rows with every hire on record, before any page's scope: the
 * ledger rows leave out review queues (they are read past the data
 * boundary), get the attribution and hire classification the loaded rows
 * had and the same channel filter, then fill the gaps in the loaded rows.
 * Null when the ledger holds nothing. The Command Center's Hires and the
 * Recruiter page's Hires both read this, so the two counts cannot drift.
 */
export function withHireHistory(params: {
  ledgerRows: Candidate[];
  candidates: Candidate[];
  requisitions: Requisition[];
  users: User[];
  config: DashboardConfig;
  sources: string[] | null | undefined;
}): Candidate[] | null {
  const { ledgerRows, candidates, requisitions, users, config, sources } = params;
  if (ledgerRows.length === 0) return null;
  const hiring = withoutReviewQueues({ requisitions: [], candidates: ledgerRows, events: [] }, reviewQueueIds(config)).candidates;
  const enriched = enrichHiresLedger(hiring, requisitions, users);
  const inChannel = applySourceFilter({ candidates: enriched, events: [] }, sources ?? undefined).candidates;
  return mergeHiresLedger(candidates, inChannel);
}
