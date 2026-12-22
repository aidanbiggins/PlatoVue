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
import type { UsageEventSource } from './evidenceRows';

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

// ---- First visit (migration 135) ---------------------------------------------------

/** The product events the first-visit readout counts (session_started only as a later-day return). */
export const FIRST_VISIT_EVENT_TYPES = [
  'first_run_shown', 'sample_data_loaded', 'sample_data_failed', 'gh_connect_succeeded', 'gh_first_sync_ready',
  'csv_import_succeeded', 'first_value_shown', 'first_value_opened', 'session_started',
] as const;
export type FirstVisitEventType = typeof FIRST_VISIT_EVENT_TYPES[number];

export interface FirstVisitRow {
  organization_id: string;
  name: string;
  created_at: string;
  deleted_at: string | null;
  /** The zone the return days were read in ('UTC' when the organization set none or an unknown one). */
  timezone: string;
  has_greenhouse: boolean;
  /** Null when the organization has no recorded creator. */
  creator_email_confirmed: boolean | null;
  /** Null for an organization with Greenhouse: its first-run screen can flash before the connection check answers. */
  first_run_shown: number | null;
  sample_data_loaded: number;
  sample_data_failed: number;
  /** The fixed classes the failures carried ('other' for anything else). */
  sample_data_failed_classes: string[];
  gh_connect_succeeded: number;
  gh_first_sync_ready: number;
  /** Whole minutes from the first connect to the first sync ready; null when either is missing. */
  gh_first_sync_minutes: number | null;
  csv_import_succeeded: number;
  first_value_shown: number;
  first_value_opened: number;
  /** Later calendar days within 7 days of creation with a session, in the organization's timezone. */
  return_days: number;
  /** Exactly the events the counts were made from, fixed codes only. */
  events: UsageEventSource[];
}

const KNOWN_TYPES = new Set<string>(FIRST_VISIT_EVENT_TYPES);

const codesOf = (value: unknown): UsageEventSource['codes'] => {
  const codes: UsageEventSource['codes'] = {};
  if (!value || typeof value !== 'object' || Array.isArray(value)) return codes;
  for (const [key, code] of Object.entries(value as Record<string, unknown>)) {
    if (typeof code === 'string' || typeof code === 'boolean' || (typeof code === 'number' && Number.isFinite(code))) codes[key] = code;
  }
  return codes;
};

const eventsOf = (value: unknown): UsageEventSource[] => (Array.isArray(value) ? value : []).flatMap((event: any) => {
  const at = event && typeof event.at === 'string' ? new Date(event.at) : null;
  if (!at || Number.isNaN(at.getTime()) || !KNOWN_TYPES.has(event.type)) return [];
  return [{ id: String(event.id), type: String(event.type), at, codes: codesOf(event.codes) }];
});

/** Organizations created in the last 90 days and their first visits. Raises for anyone but a super admin; each call is audited server-side. */
export async function fetchFirstVisitFunnel(): Promise<FirstVisitRow[]> {
  if (!supabase) throw new Error('Supabase not configured');
  const { data, error } = await supabase.rpc('admin_first_visit_funnel');
  if (error) throw error;
  return ((data ?? []) as any[]).map(row => ({
    organization_id: String(row.organization_id),
    name: typeof row.name === 'string' ? row.name : '',
    created_at: String(row.created_at),
    deleted_at: textOrNull(row.deleted_at),
    timezone: textOrNull(row.timezone) ?? 'UTC', // fallback-ok: the server reads an unset zone as UTC and always sends one
    has_greenhouse: row.has_greenhouse === true,
    creator_email_confirmed: typeof row.creator_email_confirmed === 'boolean' ? row.creator_email_confirmed : null,
    first_run_shown: intOrNull(row.first_run_shown),
    sample_data_loaded: int(row.sample_data_loaded),
    sample_data_failed: int(row.sample_data_failed),
    sample_data_failed_classes: Array.isArray(row.sample_data_failed_classes) ? row.sample_data_failed_classes.filter((c: unknown): c is string => typeof c === 'string') : [],
    gh_connect_succeeded: int(row.gh_connect_succeeded),
    gh_first_sync_ready: int(row.gh_first_sync_ready),
    gh_first_sync_minutes: intOrNull(row.gh_first_sync_minutes),
    csv_import_succeeded: int(row.csv_import_succeeded),
    first_value_shown: int(row.first_value_shown),
    first_value_opened: int(row.first_value_opened),
    return_days: int(row.return_days),
    events: eventsOf(row.events),
  }));
}
