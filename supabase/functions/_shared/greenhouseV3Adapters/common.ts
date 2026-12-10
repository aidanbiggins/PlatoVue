// Shared pieces for the Harvest v3 → v1-shape adapters: page type, delta
// filter syntax, lookup loaders, parent-id chunking, and the custom-field
// flattener. See index.ts for the mapping table.
//
// Deno runtime, no Deno-only imports: Jest runs these files
// (src/lib/__tests__/greenhouseV3Adapters.test.ts).

import type { HarvestPageResult } from '../greenhouse.ts';
import { paginateV3, type HarvestV3Page, type V3Session } from '../greenhouseV3.ts';

/** Largest page Harvest v3 serves. */
export const V3_PER_PAGE = 500;

/**
 * Parent-id filters (job_ids, job_interview_stage_ids, ...) are sent in
 * chunks this size. The docs cap `ids` at 50 on /v3/applications and give no
 * cap elsewhere, so 50 is used everywhere.
 */
export const V3_ID_CHUNK = 50;

/**
 * Where a resource walk starts. `nextUrl` (a stored rel="next" cursor URL)
 * wins: v3 rejects a cursor sent with any other parameter, so filters only
 * go on the first request. `updatedSince` is the delta cursor
 * (gh_sync_state.last_activity_after); null/undefined = full pass.
 */
export interface V3WalkStart {
  nextUrl?: string | null;
  updatedSince?: string | null;
}

/**
 * A page in the shape the backfill's process/persist functions already take
 * (HarvestPageResult): v1-shaped rows plus the cursor and request id they
 * checkpoint. responseHeaders is empty: nothing downstream reads it.
 */
export type V1ShapedPage<T> = HarvestPageResult<T>;

/**
 * v3 delta filter. List endpoints take `updated_at` as a pipe-delimited
 * operator object: `updated_at=gte|2026-10-01T00:00:00Z` (docs/list-endpoints;
 * the same syntax the stage-history pass already sends).
 */
export function updatedSinceQuery(updatedSince: string | null | undefined): Record<string, string> {
  return updatedSince ? { updated_at: `gte|${updatedSince}` } : {};
}

/** Wraps a v3 page as the v1-era page type, with rows already mapped. */
export function asV1Page<T>(page: HarvestV3Page<unknown>, rows: T[]): V1ShapedPage<T> {
  return {
    rows,
    nextUrl: page.nextUrl,
    rateLimit: page.rateLimit,
    status: page.status,
    requestId: page.requestId,
    responseHeaders: {},
  };
}

/**
 * Walks one v3 list endpoint, resuming from a stored cursor URL when given.
 * Filters go on the first request only.
 */
export function walkV3<T>(
  session: V3Session,
  path: string,
  start: V3WalkStart,
  query: Record<string, string | number | boolean>,
): AsyncGenerator<HarvestV3Page<T>> {
  if (start.nextUrl) return paginateV3<T>(session, { pathOrUrl: start.nextUrl });
  return paginateV3<T>(session, {
    pathOrUrl: path,
    query: { per_page: V3_PER_PAGE, ...query, ...updatedSinceQuery(start.updatedSince) },
  });
}

/** Every row of a small list endpoint (lookups: departments, offices, close reasons, sources). */
export async function fetchAllV3<T>(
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

/** Every row of a child endpoint for a set of parent ids, chunked V3_ID_CHUNK at a time. */
export async function fetchByParentIds<T>(
  session: V3Session,
  path: string,
  param: string,
  ids: readonly number[],
  query: Record<string, string | number | boolean> = {},
): Promise<T[]> {
  const unique = [...new Set(ids.filter(isPositiveInt))];
  const out: T[] = [];
  for (let i = 0; i < unique.length; i += V3_ID_CHUNK) {
    const chunk = unique.slice(i, i + V3_ID_CHUNK);
    for await (const page of paginateV3<T>(session, {
      pathOrUrl: path,
      query: { per_page: V3_PER_PAGE, ...query, [param]: chunk.join(',') },
    })) {
      out.push(...page.rows);
    }
  }
  return out;
}

/** id → row map; rows without a usable id are skipped. */
export function byId<T extends { id?: number | null }>(rows: readonly T[]): Map<number, T> {
  const out = new Map<number, T>();
  for (const row of rows) if (row && isPositiveInt(row.id)) out.set(row.id, row);
  return out;
}

/** parent id → rows, each list sorted by row id ascending (oldest assignment first). */
export function groupBy<T extends { id?: number | null }>(rows: readonly T[], key: (row: T) => number | null | undefined): Map<number, T[]> {
  const out = new Map<number, T[]>();
  for (const row of rows) {
    if (!row) continue;
    const k = key(row);
    if (!isPositiveInt(k)) continue;
    const list = out.get(k) ?? [];
    list.push(row);
    out.set(k, list);
  }
  for (const list of out.values()) list.sort((a, b) => (a.id ?? 0) - (b.id ?? 0));
  return out;
}

export function isPositiveInt(v: unknown): v is number {
  return typeof v === 'number' && Number.isSafeInteger(v) && v > 0;
}

// ----- Custom fields ---------------------------------------------------------

/** One v3 custom-field entry: `custom_fields.<name_key> = { name, type, value }`. */
export interface V3CustomFieldEntry {
  name?: string | null;
  type?: string | null;
  value?: unknown;
}

/**
 * The key v1 used for a custom field inside `custom_fields`: a slug of the
 * field's DISPLAY name ("Level" → "level"), not its name_key. Every space and
 * hyphen becomes its own underscore, runs are NOT collapsed, and other
 * punctuation stays: "Cost - Center" → "cost___center", "End Date -
 * Contract" → "end_date___contract", "Start? Date" → "start?_date".
 * GreenhouseIntegrationSettings.tsx
 * slugFieldName collapses runs, which is harmless there: the backfill matches
 * a configured `custom:<key>` loosely (normKey), but the stored raw keys and
 * the exact-key readers (business_unit, cost_center, OFFER_EXPIRY_KEYS) need
 * v1's own spelling.
 */
export function v1CustomFieldKey(displayName: string): string {
  return displayName.trim().toLowerCase().replace(/[\s-]/g, '_');
}

/**
 * v3 `custom_fields` ({ <name_key>: { name, type, value } }) → the flat v1
 * map ({ <slug of display name>: value }) the backfill's field-rule helpers
 * read (customFieldValue, customFieldMoney, business_unit / cost_center,
 * resolveReqNumber, offerExpiry, offer_custom_field_keys).
 *
 * Value shapes, v3 → v1:
 *   - text, long_text, url, date, number, yes_no: scalar, unchanged.
 *   - single_select: the option label string, unchanged (v3 examples show
 *     the label). An { id, name } object, if one ever appears, becomes name.
 *   - multi_select: array of labels ({ name } objects become names).
 *   - currency: { value, unit }. v3 may send { amount, unit } (webhook
 *     docs); amount is copied to value so text and money readers agree.
 *   - currency_range, number_range, user, anything else: unchanged.
 * Never `entry.name` as the value: that is the field LABEL, and reading it
 * would set every req's business unit to "Business Unit".
 *
 * A key collision (two fields whose display names slug alike, e.g. an
 * archived duplicate) keeps the first non-null value.
 */
export function customFieldsToV1(cf: unknown): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (!cf || typeof cf !== 'object' || Array.isArray(cf)) return out;
  for (const [nameKey, raw] of Object.entries(cf as Record<string, unknown>)) {
    let key = nameKey;
    let value: unknown = raw;
    if (raw && typeof raw === 'object' && !Array.isArray(raw) && ('value' in raw || 'type' in raw)) {
      const entry = raw as V3CustomFieldEntry;
      if (typeof entry.name === 'string' && entry.name.trim()) key = v1CustomFieldKey(entry.name);
      value = customFieldValueToV1(entry.type ?? null, entry.value);
    }
    if (key in out && out[key] != null) continue;
    out[key] = value;
  }
  return out;
}

function customFieldValueToV1(type: string | null, value: unknown): unknown {
  if (value == null) return null;
  const t = (type ?? '').toLowerCase();
  if (t === 'single_select' && typeof value === 'object' && !Array.isArray(value)) {
    const name = (value as { name?: unknown }).name;
    return typeof name === 'string' ? name : value;
  }
  if (t === 'multi_select' && Array.isArray(value)) {
    return value.map((v) => (v && typeof v === 'object' && typeof (v as { name?: unknown }).name === 'string' ? (v as { name: string }).name : v));
  }
  if (t === 'currency' && typeof value === 'object' && !Array.isArray(value)) {
    const o = value as { value?: unknown; amount?: unknown; unit?: unknown };
    return { value: o.value ?? o.amount ?? null, unit: o.unit ?? null };
  }
  return value;
}

// ----- Parity ----------------------------------------------------------------

/**
 * Id-set comparison for the shadow run: v3 ids must equal the v1 ids already
 * stored (gh_stage_mapping.gh_stage_id, users.user_id, candidate person keys),
 * or existing rows are orphaned.
 */
export function idParity(v1Ids: Iterable<number | string>, v3Ids: Iterable<number | string>): { missingInV3: string[]; extraInV3: string[]; matched: number } {
  const a = new Set([...v1Ids].map(String));
  const b = new Set([...v3Ids].map(String));
  const missingInV3 = [...a].filter((id) => !b.has(id)).sort();
  const extraInV3 = [...b].filter((id) => !a.has(id)).sort();
  return { missingInV3, extraInV3, matched: a.size - missingInV3.length };
}
