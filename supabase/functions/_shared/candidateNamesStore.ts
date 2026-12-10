// The encrypted candidate-name store, shared by the three functions that may
// touch a name in plaintext (candidate-names, greenhouse-backfill,
// greenhouse-webhook). Design: docs/candidate-names-design-2026-09-22.md.
//
// Every write goes through storeCandidateNames (skips tombstones and
// unchanged names) or tombstoneCandidateNames (forgets a person). Every
// audit row goes through recordNameAccess. Errors are fixed codes.

import { CandidateNamesError, encryptCandidateName, loadKeys, nameHmac } from './candidateNames.ts';

export type StoreErrorCode = 'store_unavailable' | 'audit_unavailable' | 'lookup_unavailable';

export class StoreError extends Error {
  code: StoreErrorCode;
  constructor(code: StoreErrorCode) {
    super(code);
    this.code = code;
    this.name = 'StoreError';
  }
}

/** The subset of a supabase-js client these helpers use (structural, so the shared module imports no SDK). */
// deno-lint-ignore no-explicit-any
export type StoreClient = { from: (table: string) => any; rpc: (name: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }> };

export interface StoreRow {
  person_key: string;
  ciphertext: string | null;
  iv: string | null;
  key_version: number | null;
  name_hmac: string | null;
  anonymized_at: string | null;
}

export interface NameEntry {
  personKey: string;
  name: string;
}

export const CHUNK_ROWS = 1000;
export const IN_FILTER_CHUNK = 200;

export function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

export async function loadStoreRows(admin: StoreClient, organizationId: string, personKeys: string[]): Promise<Map<string, StoreRow>> {
  const rows = new Map<string, StoreRow>();
  for (const keys of chunk(personKeys, IN_FILTER_CHUNK)) {
    const { data, error } = await admin
      .from('candidate_names')
      .select('person_key, ciphertext, iv, key_version, name_hmac, anonymized_at')
      .eq('organization_id', organizationId)
      .in('person_key', keys);
    if (error) throw new StoreError('store_unavailable');
    for (const row of (data ?? []) as StoreRow[]) rows.set(row.person_key, row);
  }
  return rows;
}

/**
 * Upsert store rows; returns how many the database actually wrote. A row
 * whose person was tombstoned first is skipped by the table's trigger
 * (migration 086), so the count can be lower than rows.length.
 */
export async function upsertStoreRows(admin: StoreClient, rows: Record<string, unknown>[]): Promise<number> {
  let written = 0;
  for (const part of chunk(rows, 500)) {
    const { data, error } = await admin
      .from('candidate_names')
      .upsert(part, { onConflict: 'organization_id,person_key' })
      .select('person_key');
    if (error) throw new StoreError('store_unavailable');
    written += Array.isArray(data) ? data.length : 0;
  }
  return written;
}

/**
 * Encrypt and store names by person key. A tombstoned person is never
 * resurrected: the pre-read below skips known tombstones cheaply, and the
 * table's trigger refuses one that lands between that read and the write
 * (migration 086). An unchanged name (same keyed hash under the current key) is
 * not rewritten. Returns counts only. Throws CandidateNamesError
 * (key_unavailable, bad_input) or StoreError.
 */
export async function storeCandidateNames(
  admin: StoreClient,
  organizationId: string,
  entries: NameEntry[],
): Promise<{ stored: number; skipped: Record<string, number> }> {
  const skipped: Record<string, number> = {};
  const skip = (reason: string) => { skipped[reason] = (skipped[reason] ?? 0) + 1; };
  if (entries.length === 0) return { stored: 0, skipped };
  const { current } = await loadKeys();
  const existing = await loadStoreRows(admin, organizationId, entries.map((e) => e.personKey));
  const rows: Record<string, unknown>[] = [];
  const seen = new Set<string>();
  for (const entry of entries) {
    if (seen.has(entry.personKey)) { skip('duplicate'); continue; }
    seen.add(entry.personKey);
    const row = existing.get(entry.personKey);
    if (row?.anonymized_at) { skip('anonymized'); continue; }
    if (row && row.key_version === current && row.name_hmac === await nameHmac(current, organizationId, entry.personKey, entry.name)) {
      skip('unchanged');
      continue;
    }
    const enc = await encryptCandidateName(organizationId, entry.personKey, entry.name);
    rows.push({
      organization_id: organizationId,
      person_key: entry.personKey,
      ciphertext: enc.ciphertext,
      iv: enc.iv,
      key_version: enc.key_version,
      name_hmac: enc.name_hmac,
      anonymized_at: null,
      updated_at: new Date().toISOString(),
    });
  }
  const written = await upsertStoreRows(admin, rows);
  if (written < rows.length) skipped.anonymized = (skipped.anonymized ?? 0) + (rows.length - written);
  return { stored: written, skipped };
}

/** Forget people: the row stays as a tombstone so no later ingest can bring the name back. */
export async function tombstoneCandidateNames(admin: StoreClient, organizationId: string, personKeys: string[]): Promise<number> {
  const now = new Date().toISOString();
  const rows = [...new Set(personKeys)].map((person_key) => ({
    organization_id: organizationId,
    person_key,
    ciphertext: null,
    iv: null,
    key_version: null,
    name_hmac: null,
    anonymized_at: now,
    updated_at: now,
  }));
  await upsertStoreRows(admin, rows);
  return rows.length;
}

/** One audit row. Returns the row id, or null when the rate rule refused a read. */
export async function recordNameAccess(
  admin: StoreClient,
  organizationId: string,
  userId: string | null,
  action: string,
  extra: { personKeys?: string[]; requested?: number; reason?: string; target?: string } = {},
): Promise<number | null> {
  const { data, error } = await admin.rpc('record_candidate_name_access', {
    p_org: organizationId,
    p_user: userId,
    p_action: action,
    p_person_keys: extra.personKeys ?? null,
    p_requested: extra.requested ?? null,
    p_reason: extra.reason ?? null,
    p_target: extra.target ?? null,
  });
  if (error) throw new StoreError('audit_unavailable');
  return data == null ? null : Number(data);
}

export async function finishNameAccess(admin: StoreClient, id: number | null, returned: number): Promise<void> {
  if (id == null) return;
  await admin.rpc('finish_candidate_name_access', { p_id: id, p_returned: returned });
}

/** The people (Greenhouse person ids) this organization holds application rows for. */
export async function knownAtsCandidateIds(admin: StoreClient, organizationId: string, atsIds: string[]): Promise<Set<string>> {
  const known = new Set<string>();
  for (const ids of chunk([...new Set(atsIds)], IN_FILTER_CHUNK)) {
    const { data, error } = await admin
      .from('candidates')
      .select('ats_candidate_id')
      .eq('organization_id', organizationId)
      .in('ats_candidate_id', ids);
    if (error) throw new StoreError('lookup_unavailable');
    for (const row of (data ?? []) as Array<{ ats_candidate_id: string | null }>) if (row.ats_candidate_id) known.add(row.ats_candidate_id);
  }
  return known;
}

export { CandidateNamesError };
