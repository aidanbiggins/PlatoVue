// Small fetch helpers shared by the Harvest v3 activity adapters
// (applications, offers, interviews, scorecards). GET-only: every call goes
// through paginateV3 / harvestV3Fetch in ../greenhouseV3.ts, which hardcodes
// the method and pins the host to harvest.greenhouse.io/v3.
//
// Wired into greenhouse-backfill through activityPages.ts (step 3).

import { paginateV3, type HarvestV3FetchOptions, type HarvestV3Page, type V3Session } from '../greenhouseV3.ts';
import { V3_PER_PAGE } from './common.ts';

/** v3 maximum page size (one constant for both adapter batches: common.ts). */
export { V3_PER_PAGE };
/** v3 caps `ids` (and parent id arrays) at 50 per request. */
export const V3_IDS_PER_REQUEST = 50;

/**
 * A v3 date filter value: `gte|<iso>`. The OpenAPI spec declares every v3
 * date filter `style: pipeDelimited`, and this is the exact form the live
 * stage-history pass already sends (`updated_at=gte|<cursor>`). Some endpoint
 * prose shows `field[gte]=...` instead; if Greenhouse rejects the pipe form
 * for a filter, this is the one place to change.
 */
export function v3Gte(iso: string): string {
  return `gte|${iso}`;
}

export interface V3PassStart {
  /** Stored Link rel="next" URL from the previous chunk. Followed verbatim (v3 cursors take no other params). */
  nextUrl?: string | null;
  /** Delta cursor (gh_sync_state.last_activity_after). Null/undefined = full pass. */
  since?: string | null;
  perPage?: number;
}

/** The first request of a pass: the stored cursor URL as-is, or the path with per_page + delta filter. */
export function v3ListRequest(
  path: string,
  sinceParam: string,
  start: V3PassStart,
  extra: Record<string, string | number | boolean> = {},
): HarvestV3FetchOptions {
  if (start.nextUrl) return { pathOrUrl: start.nextUrl };
  const query: Record<string, string | number | boolean> = { per_page: start.perPage ?? V3_PER_PAGE, ...extra };
  if (start.since) query[sinceParam] = v3Gte(start.since);
  return { pathOrUrl: path, query };
}

/** Pages of a list, resumable from a stored cursor. */
export function paginateV3List<T>(
  session: V3Session,
  path: string,
  sinceParam: string,
  start: V3PassStart,
  extra: Record<string, string | number | boolean> = {},
): AsyncGenerator<HarvestV3Page<T>> {
  return paginateV3<T>(session, v3ListRequest(path, sinceParam, start, extra));
}

/** Every row of a (small) list, walked to exhaustion. */
export async function fetchV3All<T>(
  session: V3Session,
  path: string,
  query: Record<string, string | number | boolean> = {},
): Promise<T[]> {
  const out: T[] = [];
  for await (const page of paginateV3<T>(session, { pathOrUrl: path, query: { per_page: V3_PER_PAGE, ...query } })) {
    out.push(...page.rows);
  }
  return out;
}

/** Rows for the given ids (or parent ids), V3_IDS_PER_REQUEST ids per request. */
export async function fetchV3ByIds<T>(
  session: V3Session,
  path: string,
  idsParam: string,
  ids: Iterable<number>,
  query: Record<string, string | number | boolean> = {},
): Promise<T[]> {
  const unique = [...new Set([...ids].filter((id) => Number.isSafeInteger(id) && id > 0))];
  const out: T[] = [];
  for (let i = 0; i < unique.length; i += V3_IDS_PER_REQUEST) {
    const slice = unique.slice(i, i + V3_IDS_PER_REQUEST);
    out.push(...(await fetchV3All<T>(session, path, { ...query, [idsParam]: slice.join(',') })));
  }
  return out;
}

/** id → row. */
export function byId<T extends { id: number }>(rows: Iterable<T>): Map<number, T> {
  const out = new Map<number, T>();
  for (const row of rows) if (row && Number.isSafeInteger(row.id)) out.set(row.id, row);
  return out;
}

/** Ids from `rows[key]` not already in `known`. */
export function missingIds<R>(rows: Iterable<R>, pick: (row: R) => number | null | undefined, known: Map<number, unknown>): number[] {
  const out = new Set<number>();
  for (const row of rows) {
    const id = pick(row);
    if (id != null && Number.isSafeInteger(id) && !known.has(id)) out.add(id);
  }
  return [...out];
}

/** A difference counter: `bump(report, 'key')`. Counts only, never ids or values. */
export function bump<K extends string>(counts: Partial<Record<K, number>>, key: K, by = 1): void {
  counts[key] = (counts[key] ?? 0) + by;
}

/** YYYY-MM-DD from a v3 `_on` value (documented as a date; the reference example shows a midnight timestamp). */
export function dateOnly(value: string | null | undefined): { date: string | null; hadTime: boolean } {
  if (value == null || value === '') return { date: null, hadTime: false };
  const m = /^(\d{4}-\d{2}-\d{2})(.*)$/.exec(String(value).trim());
  if (!m) return { date: null, hadTime: false };
  const rest = m[2];
  // A time part that is exactly midnight UTC adds nothing to the date.
  const hadTime = rest !== '' && !/^T00:00(:00(\.0+)?)?(Z|[+-]00:?00)?$/.test(rest);
  return { date: m[1], hadTime };
}
