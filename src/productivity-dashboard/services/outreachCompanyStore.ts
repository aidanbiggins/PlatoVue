/**
 * The one read of an organization's outreach-by-company rows (migration
 * 124) that every screen shares (hooks/useCompanyOutreach.ts). Keyed by a
 * sync key: a new key (a sync landed or ended) reads again. A failed read
 * keeps the last good rows and says why.
 */
import { loadCompanyOutreach } from './juiceboxIntegrationService';
import type { CompanyOutreachRow, CompanyWeekRead } from './outreachCompanyService';

export interface CompanyOutreachLoaded { weeks: CompanyWeekRead[]; rows: CompanyOutreachRow[] }
export interface CompanyOutreachRead { key: string; promise: Promise<CompanyOutreachLoaded | null>; data?: CompanyOutreachLoaded | null; error?: string }

const cache = new Map<string, CompanyOutreachRead>();

export function readCompanyOutreach(orgId: string, key: string, force = false): CompanyOutreachRead {
  const hit = cache.get(orgId);
  if (hit && hit.key === key && !force && !hit.error) return hit;
  const entry: CompanyOutreachRead = { key, promise: Promise.resolve(null) };
  entry.promise = loadCompanyOutreach(orgId).then(
    data => { entry.data = data; return data; },
    err => {
      entry.error = err instanceof Error ? err.message : String(err);
      if (hit?.data !== undefined) entry.data = hit.data;
      return entry.data ?? null;
    },
  );
  cache.set(orgId, entry);
  return entry;
}

/** Forget every organization's rows (sign-out). */
export function resetCompanyOutreach(): void {
  cache.clear();
}
