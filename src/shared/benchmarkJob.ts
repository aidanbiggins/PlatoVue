/**
 * The server entry for the app's own code: what the nightly benchmark job
 * (api/benchmark-snapshot.js on Vercel, supabase/functions/benchmark-snapshot
 * on Deno) and the MCP pack builder import.
 *
 *   loadOrgRows         one organization's rows, the way the app loads them (orgRowsLoader)
 *   prepareOrgRows      the dashboard's data boundary and enrichment (prepareOrgRows)
 *   measuresFromRawRows raw rows in, benchmark measures out, through those two
 *
 * `npm run benchmark:bundle` compiles this file and its closure into
 * supabase/functions/benchmark-snapshot/metrics.bundle.mjs, because Deno
 * resolves neither the services' extensionless imports nor `date-fns`.
 *
 * `weekStart` is imported first, before anything that buckets by week: the
 * app entry and the Jest setup do the same, and a bundle without it would
 * start weeks on Sunday while every screen starts them on Monday
 * (feedback memory: workers are their own bundle, 2026-10-01).
 */

import '../weekStart';
import { startOfWeek } from 'date-fns';
import type { DashboardConfig } from '../productivity-dashboard/types/config';
import { selectFor, serverColumns, serverSelectFor } from '../productivity-dashboard/services/tableColumns';
import { computeBenchmarkMeasures } from './benchmarkMetrics';
import { orgTimezone, withTimezone } from './calendarDays';
import type { BenchmarkMeasure } from './benchmarkTypes';
import { loadOrgRows, type LoadOrgRowsOptions, type LoadedOrgRows, type OrgRowsClient, type RawOrgRows } from './orgRowsLoader';
import { prepareOrgRows, type PreparedOrgRows } from './prepareOrgRows';

export { selectFor, serverColumns, serverSelectFor, loadOrgRows, prepareOrgRows, orgTimezone, withTimezone };
export type { LoadOrgRowsOptions, LoadedOrgRows, OrgRowsClient, RawOrgRows, PreparedOrgRows };

/** The week a date falls in, by this bundle's own date-fns defaults: a self-check that weeks start on Monday. */
export function weekStartOf(date: Date): Date {
  return startOfWeek(date);
}

/**
 * Prepared and measured on the organization's own dates (UTC when it has set
 * no timezone), the way its staff's browsers count them.
 */
export function measuresFromRawRows(raw: RawOrgRows, storedConfig: Partial<DashboardConfig> | null, now: Date): BenchmarkMeasure[] {
  return withTimezone(orgTimezone(storedConfig), () => {
    const prepared = prepareOrgRows(raw, storedConfig);
    return computeBenchmarkMeasures({ ...prepared, now });
  });
}
