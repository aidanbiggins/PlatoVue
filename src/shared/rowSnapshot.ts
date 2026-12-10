/**
 * rowSnapshot — an organization's prepared rows, stored and read back
 * (docs/mcp-filters-plan-2026-10-09.md section 2, migration 113).
 *
 * The MCP pack builder serializes the output of prepareOrgRows (post boundary
 * rules, post enrichment, with the merged config) into one NDJSON stream per
 * table, gzipped and base64'd in chunks of at most about 1.5 MB, under a fresh
 * snapshot id. The MCP server reads the head, then the chunks of that id, as
 * the signed-in user, and gets the same typed rows back, Dates included.
 *
 * Dates travel as {"$date": iso} so any Date field survives, including ones
 * enrichment adds later; nothing here knows the entity shapes. Server only:
 * node's zlib and Buffer (see nodeShims.d.ts).
 */

import { gzipSync, gunzipSync } from 'zlib';
import type { PreparedOrgRows } from './prepareOrgRows';
import type { PayLine } from './payRows';

export const SNAPSHOT_TABLES = ['requisitions', 'candidates', 'events', 'users', 'config'] as const;
export type SnapshotTable = (typeof SNAPSHOT_TABLES)[number];
/**
 * The pay stream (migration 128): req pay bands and offer pay, in chunks of
 * their own whose Row-Level Security shows them only to someone who may see
 * pay. Not one of SNAPSHOT_TABLES: loadSnapshot never requires it, so a
 * member who may not see pay still loads every other table.
 */
export const PAY_TABLE = 'pay';

/** Base64 payload ceiling per chunk. PostgREST and the gateway are comfortable here; readers fetch chunks in parallel. */
export const MAX_CHUNK_PAYLOAD_BYTES = 1.5 * 1024 * 1024;
/** Raw NDJSON gathered before a chunk is compressed; gzip lands near 10× smaller on these rows. */
const RAW_TARGET_BYTES = 10 * 1024 * 1024;
const DATE_KEY = '$date';

export interface SnapshotHead {
  snapshot_id: string;
  as_of: string;
  built_at: string;
  builder_version: string;
  timezone: string;
  tables: Record<string, { chunks: number; rows: number; bytes: number }>;
}

export interface SnapshotChunk {
  table_name: string;
  chunk_no: number;
  payload: string;
  rows: number;
  bytes: number;
}

export interface SerializedSnapshot {
  head: SnapshotHead;
  chunks: SnapshotChunk[];
}

export interface SerializeOptions {
  asOf: Date;
  builderVersion: string;
  timezone: string;
  builtAt?: Date;
  snapshotId?: string;
  /** Pay lines lifted out of the raw rows by splitPay; written as the `pay` stream (empty array: a stream with no rows). Left out: no pay stream. */
  pay?: readonly PayLine[];
}

/** Dates become {"$date": iso}; everything else is copied as is. */
export function encodeDates(value: unknown): unknown {
  if (value instanceof Date) return { [DATE_KEY]: Number.isNaN(value.getTime()) ? null : value.toISOString() };
  if (Array.isArray(value)) return value.map(encodeDates);
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, inner] of Object.entries(value as Record<string, unknown>)) out[key] = encodeDates(inner);
    return out;
  }
  return value;
}

/** The inverse of encodeDates. */
export function reviveDates(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(reviveDates);
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    const keys = Object.keys(record);
    if (keys.length === 1 && keys[0] === DATE_KEY) {
      const iso = record[DATE_KEY];
      return typeof iso === 'string' ? new Date(iso) : new Date(NaN);
    }
    const out: Record<string, unknown> = {};
    for (const [key, inner] of Object.entries(record)) out[key] = reviveDates(inner);
    return out;
  }
  return value;
}

function randomUuid(): string {
  const bytes = new Uint8Array(16);
  const c = (globalThis as unknown as { crypto?: { getRandomValues(a: Uint8Array): Uint8Array } }).crypto;
  if (c?.getRandomValues) c.getRandomValues(bytes);
  else for (let i = 0; i < 16; i += 1) bytes[i] = Math.floor(Math.random() * 256);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function compress(lines: string[]): string {
  return Buffer.from(gzipSync(lines.join('\n'), { level: 6 })).toString('base64');
}

/** Groups NDJSON lines into chunks whose compressed payload stays under the ceiling, bisecting a group that does not. */
function chunkLines(lines: string[]): Array<{ payload: string; rows: number }> {
  if (lines.length === 0) return [];
  const groups: string[][] = [];
  let current: string[] = [];
  let currentBytes = 0;
  for (const line of lines) {
    const size = Buffer.byteLength(line, 'utf8') + 1;
    if (current.length > 0 && currentBytes + size > RAW_TARGET_BYTES) {
      groups.push(current);
      current = [];
      currentBytes = 0;
    }
    current.push(line);
    currentBytes += size;
  }
  if (current.length > 0) groups.push(current);

  const out: Array<{ payload: string; rows: number }> = [];
  const emit = (group: string[]) => {
    const payload = compress(group);
    if (payload.length <= MAX_CHUNK_PAYLOAD_BYTES || group.length === 1) {
      out.push({ payload, rows: group.length });
      return;
    }
    const half = Math.ceil(group.length / 2);
    emit(group.slice(0, half));
    emit(group.slice(half));
  };
  for (const group of groups) emit(group);
  return out;
}

export function serializeSnapshot(prepared: PreparedOrgRows, options: SerializeOptions): SerializedSnapshot {
  const snapshotId = options.snapshotId ?? randomUuid();
  const builtAt = options.builtAt ?? new Date();
  const tables: SnapshotHead['tables'] = {};
  const chunks: SnapshotChunk[] = [];
  const sources: Record<SnapshotTable, unknown[]> = {
    requisitions: prepared.requisitions,
    candidates: prepared.candidates,
    events: prepared.events,
    users: prepared.users,
    config: [prepared.config],
  };
  for (const table of SNAPSHOT_TABLES) {
    const lines = sources[table].map(row => JSON.stringify(encodeDates(row)));
    const parts = chunkLines(lines);
    let bytes = 0;
    parts.forEach((part, index) => {
      bytes += part.payload.length;
      chunks.push({ table_name: table, chunk_no: index, payload: part.payload, rows: part.rows, bytes: part.payload.length });
    });
    tables[table] = { chunks: parts.length, rows: lines.length, bytes };
  }
  if (options.pay) {
    const lines = options.pay.map(line => JSON.stringify(line));
    const parts = chunkLines(lines);
    let bytes = 0;
    parts.forEach((part, index) => {
      bytes += part.payload.length;
      chunks.push({ table_name: PAY_TABLE, chunk_no: index, payload: part.payload, rows: part.rows, bytes: part.payload.length });
    });
    tables[PAY_TABLE] = { chunks: parts.length, rows: lines.length, bytes };
  }
  return {
    head: {
      snapshot_id: snapshotId,
      as_of: options.asOf.toISOString(),
      built_at: builtAt.toISOString(),
      builder_version: options.builderVersion,
      timezone: options.timezone,
      tables,
    },
    chunks,
  };
}

function decompress(payload: string): string[] {
  const text = Buffer.from(gunzipSync(Buffer.from(payload, 'base64'))).toString('utf8');
  return text.length === 0 ? [] : text.split('\n');
}

export function deserializeSnapshot(head: SnapshotHead, chunks: SnapshotChunk[]): PreparedOrgRows {
  const byTable = new Map<string, SnapshotChunk[]>();
  for (const chunk of chunks) {
    const list = byTable.get(chunk.table_name) ?? [];
    list.push(chunk);
    byTable.set(chunk.table_name, list);
  }
  const rowsOf = (table: SnapshotTable): unknown[] => {
    const expected = head.tables[table]?.chunks ?? 0;
    const list = (byTable.get(table) ?? []).sort((a, b) => a.chunk_no - b.chunk_no);
    if (list.length !== expected) throw new Error(`snapshot ${head.snapshot_id}: ${table} has ${list.length} of ${expected} chunks`);
    const rows: unknown[] = [];
    for (const chunk of list) for (const line of decompress(chunk.payload)) rows.push(reviveDates(JSON.parse(line)));
    return rows;
  };
  const config = rowsOf('config');
  if (config.length !== 1) throw new Error(`snapshot ${head.snapshot_id}: config has ${config.length} rows`);
  return {
    requisitions: rowsOf('requisitions') as PreparedOrgRows['requisitions'],
    candidates: rowsOf('candidates') as PreparedOrgRows['candidates'],
    events: rowsOf('events') as PreparedOrgRows['events'],
    users: rowsOf('users') as PreparedOrgRows['users'],
    config: config[0] as PreparedOrgRows['config'],
  };
}

// ---- a supabase-js-shaped client, read and write ----------------------------

interface QueryResult<T> { data: T | null; error: { message: string } | null }
interface Filterable<T> {
  eq(column: string, value: unknown): Filterable<T>;
  neq(column: string, value: unknown): Filterable<T>;
  not(column: string, operator: string, value: unknown): Filterable<T>;
  maybeSingle(): PromiseLike<QueryResult<T>>;
  then<R>(onfulfilled: (value: QueryResult<T[]>) => R): PromiseLike<R>;
}
export interface SnapshotClient {
  from(table: string): {
    select(columns: string): Filterable<Record<string, unknown>>;
    insert(rows: Record<string, unknown>[]): PromiseLike<QueryResult<unknown>>;
    upsert(rows: Record<string, unknown>[], options: { onConflict: string }): PromiseLike<QueryResult<unknown>>;
    delete(): Filterable<unknown>;
  };
}

const READ_CONCURRENCY = 6;

async function mapLimited<T, R>(items: T[], limit: number, work: (item: T) => Promise<R>): Promise<R[]> {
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

export interface LoadedSnapshot {
  head: SnapshotHead & { organization_id: string };
  rows: PreparedOrgRows;
}

/** Reads the head, then every chunk of its snapshot id (six at a time). Null when the organization has no snapshot. */
export async function loadSnapshot(client: SnapshotClient, organizationId: string): Promise<LoadedSnapshot | null> {
  // A reader can race the builder: it reads the head, the builder replaces the
  // snapshot, and a chunk of the old id is gone. The writer keeps the previous
  // generation for exactly this reason, and the reader re-reads the head once
  // and starts over if a chunk is still missing.
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const headResult = await client.from('mcp_row_snapshot_heads').select('*').eq('organization_id', organizationId).maybeSingle();
    if (headResult.error) throw new Error(`snapshot head: ${headResult.error.message}`);
    const head = headResult.data as (SnapshotHead & { organization_id: string }) | null;
    if (!head) return null;
    const wanted: Array<{ table: string; chunk_no: number }> = [];
    for (const [table, info] of Object.entries(head.tables)) {
      if (table === PAY_TABLE) continue;
      for (let i = 0; i < info.chunks; i += 1) wanted.push({ table, chunk_no: i });
    }
    try {
      const chunks = await mapLimited(wanted, READ_CONCURRENCY, async ({ table, chunk_no }) => {
        const result = await client.from('mcp_row_snapshot_chunks')
          .select('table_name, chunk_no, payload, rows, bytes')
          .eq('organization_id', organizationId)
          .eq('snapshot_id', head.snapshot_id)
          .eq('table_name', table)
          .eq('chunk_no', chunk_no)
          .maybeSingle();
        if (result.error) throw new Error(`snapshot chunk ${table}/${chunk_no}: ${result.error.message}`);
        if (!result.data) throw new SnapshotChunkMissing(`snapshot chunk ${table}/${chunk_no}: missing`);
        return result.data as unknown as SnapshotChunk;
      });
      return { head, rows: deserializeSnapshot(head, chunks) };
    } catch (error) {
      if (error instanceof SnapshotChunkMissing && attempt === 0) continue;
      throw error;
    }
  }
  throw new Error('snapshot: unreachable');
}

class SnapshotChunkMissing extends Error {}

export type SnapshotPay =
  | { status: 'ok'; lines: PayLine[] }
  /** The snapshot was built before pay joined it. */
  | { status: 'absent' }
  /** The caller's token cannot read the pay chunks (Row-Level Security hides them from a member who may not see pay). */
  | { status: 'hidden' };

/**
 * Reads the pay stream of the snapshot `head` names, as the caller. Tolerant
 * on purpose: a missing chunk means the caller may not see pay, not that the
 * snapshot is broken. Call it only for a caller the app lets see pay.
 */
export async function loadSnapshotPay(client: SnapshotClient, organizationId: string, head: SnapshotHead): Promise<SnapshotPay> {
  const info = head.tables?.[PAY_TABLE];
  if (!info) return { status: 'absent' };
  const chunks = await mapLimited(Array.from({ length: info.chunks }, (_, i) => i), READ_CONCURRENCY, async (chunkNo) => {
    const result = await client.from('mcp_row_snapshot_chunks')
      .select('table_name, chunk_no, payload, rows, bytes')
      .eq('organization_id', organizationId)
      .eq('snapshot_id', head.snapshot_id)
      .eq('table_name', PAY_TABLE)
      .eq('chunk_no', chunkNo)
      .maybeSingle();
    if (result.error) throw new Error(`snapshot chunk ${PAY_TABLE}/${chunkNo}: ${result.error.message}`);
    return (result.data as unknown as SnapshotChunk | null) ?? null;
  });
  if (chunks.some(chunk => chunk === null)) return { status: 'hidden' };
  const lines: PayLine[] = [];
  for (const chunk of (chunks as SnapshotChunk[]).sort((a, b) => a.chunk_no - b.chunk_no)) {
    for (const line of decompress(chunk.payload)) lines.push(JSON.parse(line) as PayLine);
  }
  return { status: 'ok', lines };
}

/** Writes the chunks under the new id, points the head at it, then drops the chunks of every older id. */
export async function writeSnapshot(client: SnapshotClient, organizationId: string, serialized: SerializedSnapshot): Promise<void> {
  const { head, chunks } = serialized;
  for (const chunk of chunks) {
    const result = await client.from('mcp_row_snapshot_chunks').insert([{ organization_id: organizationId, snapshot_id: head.snapshot_id, ...chunk }]);
    if (result.error) throw new Error(`snapshot write ${chunk.table_name}/${chunk.chunk_no}: ${result.error.message}`);
  }
  // Remember which generation was live before this one, so readers that
  // already hold the old head still find its chunks; only older ones go.
  const previousResult = await client.from('mcp_row_snapshot_heads').select('snapshot_id').eq('organization_id', organizationId).maybeSingle();
  const previousId = (previousResult.data as { snapshot_id?: string } | null)?.snapshot_id ?? null;
  const headResult = await client.from('mcp_row_snapshot_heads').upsert([{ organization_id: organizationId, ...head }], { onConflict: 'organization_id' });
  if (headResult.error) throw new Error(`snapshot head write: ${headResult.error.message}`);
  const keep = [head.snapshot_id, ...(previousId && previousId !== head.snapshot_id ? [previousId] : [])];
  const cleanup = await client.from('mcp_row_snapshot_chunks').delete().eq('organization_id', organizationId).not('snapshot_id', 'in', `(${keep.join(',')})`);
  if (cleanup.error) throw new Error(`snapshot cleanup: ${cleanup.error.message}`);
}
