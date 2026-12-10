/**
 * Super-admin Organizations overview (migration 115).
 *
 * One row per organization with what it has connected. The read goes through
 * admin_organizations_overview(), which refuses anyone but a super admin and
 * writes an audit row per call. Aggregates only: no requisition title, no
 * candidate row, no person's name. Missing values stay null; a count the
 * server did not send is never shown as 0 here.
 */

import { supabase } from '../../lib/supabase';

export interface OrganizationOverviewRow {
  organization_id: string;
  name: string;
  created_at: string;
  deleted_at: string | null;
  members: number;
  admins: number;
  has_greenhouse: boolean;
  greenhouse_last_sync: string | null;
  requisitions: number;
  candidates: number;
  events: number;
  data_window_days: number | null;
  timezone: string | null;
  benchmarks_opt_in: boolean;
  mcp_show_people_names: boolean;
  mcp_calls_30d: number;
  mcp_last_call: string | null;
  mcp_snapshot_built_at: string | null;
  mcp_pack_built_at: string | null;
}

const int = (value: unknown): number => {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
};
const intOrNull = (value: unknown): number | null => {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
};
const textOrNull = (value: unknown): string | null => (typeof value === 'string' && value ? value : null);

/** Every organization, live and deleted. Raises for anyone but a super admin; each call is audited server-side. */
export async function fetchOrganizationsOverview(): Promise<OrganizationOverviewRow[]> {
  if (!supabase) throw new Error('Supabase not configured');
  const { data, error } = await supabase.rpc('admin_organizations_overview');
  if (error) throw error;
  return ((data ?? []) as any[]).map(row => ({
    organization_id: String(row.organization_id),
    name: typeof row.name === 'string' ? row.name : '',
    created_at: String(row.created_at),
    deleted_at: textOrNull(row.deleted_at),
    members: int(row.members),
    admins: int(row.admins),
    has_greenhouse: row.has_greenhouse === true,
    greenhouse_last_sync: textOrNull(row.greenhouse_last_sync),
    requisitions: int(row.requisitions),
    candidates: int(row.candidates),
    events: int(row.events),
    data_window_days: intOrNull(row.data_window_days),
    timezone: textOrNull(row.timezone),
    benchmarks_opt_in: row.benchmarks_opt_in === true,
    mcp_show_people_names: row.mcp_show_people_names === true,
    mcp_calls_30d: int(row.mcp_calls_30d),
    mcp_last_call: textOrNull(row.mcp_last_call),
    mcp_snapshot_built_at: textOrNull(row.mcp_snapshot_built_at),
    mcp_pack_built_at: textOrNull(row.mcp_pack_built_at),
  }));
}
