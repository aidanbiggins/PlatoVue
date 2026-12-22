// Whether an organization holds example data.
//
// The server's flag (organizations.example_data_at, migration 133) is the
// record every browser and the server jobs read. The app sets it BEFORE it
// saves the example rows, so a load that fails halfway is still known to be
// example data and a retry may replace it; Clear data, a Replace import and a
// Greenhouse connect clear it.
//
// localStorage importSource_<org> is the older record, kept by the browser
// that loaded the data. It is used only when the server cannot answer: the
// first paint from a saved copy, and while the migration is not applied (the
// read then answers null and the write 'unavailable', and the app behaves as
// it did before). Once the server answers, its answer wins: a browser that
// still remembers example data another browser has since cleared must not
// label real rows as example data, or delete them as such. Organizations that
// loaded example data before 133 have no server flag until an operator sets
// it.

import { supabase } from '../../lib/supabase';
import { boundedQuery } from './boundedQuery';

type StoredSource = 'demo' | 'csv';

const storageKey = (orgId: string) => `importSource_${orgId}`;

/** This browser's record of what it last loaded into the organization. */
export function getStoredImportSource(orgId: string): StoredSource | null {
  try {
    const stored = localStorage.getItem(storageKey(orgId));
    return stored === 'demo' || stored === 'csv' ? stored : null;
  } catch {
    return null;
  }
}

export function setStoredImportSource(orgId: string, source: StoredSource): void {
  try {
    localStorage.setItem(storageKey(orgId), source);
  } catch {
    // Storage can be full or blocked; the server flag still holds.
  }
}

export function clearStoredImportSource(orgId: string): void {
  try {
    localStorage.removeItem(storageKey(orgId));
  } catch {
    // As above.
  }
}

/**
 * The server's flag: true when the organization holds example data, false
 * when it does not, null when the server cannot say (no client, the column
 * not there yet, a failed or slow read).
 */
export async function readExampleDataFlag(orgId: string): Promise<boolean | null> {
  if (!supabase || !orgId) return null;
  try {
    const { data, error } = await boundedQuery(
      supabase.from('organizations').select('example_data_at').eq('id', orgId).maybeSingle(),
      'Example data check',
      10000,
    );
    if (error || !data) return null;
    const value = (data as { example_data_at?: string | null }).example_data_at;
    return value === undefined ? null : value !== null;
  } catch {
    return null;
  }
}

/**
 * Whether the organization holds example data: the server's answer, or this
 * browser's record when the server cannot answer.
 */
export function isExampleData(orgId: string, serverFlag: boolean | null): boolean {
  return serverFlag !== null ? serverFlag : getStoredImportSource(orgId) === 'demo';
}

/**
 * Forget this browser's "example data" record once the server says the
 * organization holds none, so a later failed read cannot bring it back.
 */
export function forgetStaleExampleRecord(orgId: string, serverFlag: boolean | null): void {
  if (serverFlag === false && getStoredImportSource(orgId) === 'demo') clearStoredImportSource(orgId);
}

const MISSING_FUNCTION_CODES = new Set(['PGRST202', '42883']);

/**
 * Set or clear the server's flag. 'unavailable' when the database has no
 * set_example_data yet (or there is no client); 'failed' for anything else,
 * logged by code only.
 */
export async function writeExampleDataFlag(orgId: string, on: boolean): Promise<'saved' | 'unavailable' | 'failed'> {
  if (!supabase || !orgId) return 'unavailable';
  try {
    const { error } = await boundedQuery(supabase.rpc('set_example_data', { p_org: orgId, p_on: on }), 'Example data mark', 10000);
    if (!error) return 'saved';
    if (MISSING_FUNCTION_CODES.has(String(error.code ?? ''))) return 'unavailable';
    console.warn(`[ExampleData] set_example_data failed (${error.code ?? 'no code'})`);
    return 'failed';
  } catch (error) {
    console.warn(`[ExampleData] set_example_data did not answer (${error instanceof Error ? error.name : 'error'})`);
    return 'failed';
  }
}
