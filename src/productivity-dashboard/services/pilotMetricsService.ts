/**
 * Pilot metrics service — fetches 90-day aggregate usage metrics
 * from the get_pilot_metrics() Supabase RPC function.
 */

import { getSupabaseClient } from '../../lib/supabase';

export interface PilotMetrics {
  totalPlanningSessions: number;
  avgSessionMinutes: number | null;
  avgDecisionsPerSession: number | null;
  avgSpreadImprovementPct: number | null;
  totalDecisions: number;
  acceptedDecisions: number;
  uniquePlanningSessions: number;
  uniquePlanningUsers: number;
  followThroughUpdates: number;
}

export async function fetchPilotMetrics(orgId: string): Promise<PilotMetrics | null> {
  try {
    const client = getSupabaseClient();
    if (!client) return null;

    const { data, error } = await client.rpc('get_pilot_metrics', { p_org_id: orgId });

    if (error) {
      console.warn('[PilotMetrics] RPC error:', error.message);
      return null;
    }

    // RPC returns a single row (or empty array)
    const row = Array.isArray(data) ? data[0] : data;
    if (!row) return null;

    return {
      totalPlanningSessions: Number(row.total_planning_sessions) || 0,
      avgSessionMinutes: row.avg_session_minutes != null ? Number(row.avg_session_minutes) : null,
      avgDecisionsPerSession: row.avg_decisions_per_session != null ? Number(row.avg_decisions_per_session) : null,
      avgSpreadImprovementPct: row.avg_spread_improvement_pct != null ? Number(row.avg_spread_improvement_pct) : null,
      totalDecisions: Number(row.total_decisions) || 0,
      acceptedDecisions: Number(row.accepted_decisions) || 0,
      uniquePlanningSessions: Number(row.unique_planning_sessions) || 0,
      uniquePlanningUsers: Number(row.unique_planning_users) || 0,
      followThroughUpdates: Number(row.follow_through_updates) || 0,
    };
  } catch (err) {
    console.warn('[PilotMetrics] Failed to fetch:', err);
    return null;
  }
}

// ===== Usage reporting (migration 055) =====

export interface UsageByUser {
  userId: string;
  email: string | null;
  firstSeen: string;
  lastSeen: string;
  sessions: number;
  screenViews: number;
  events: number;
  topScreen: string | null;
}

export interface UsageByDay {
  day: string;
  activeUsers: number;
  sessions: number;
  screenViews: number;
}

export interface RecentActivity {
  at: string;
  /** Absent on rows from before migration 085. */
  userId?: string | null;
  email: string | null;
  eventType: string;
  detail: Record<string, unknown>;
}

async function rpcRows<T>(fn: string, args: Record<string, unknown>): Promise<T[] | null> {
  try {
    const client = getSupabaseClient();
    if (!client) return null;
    const { data, error } = await client.rpc(fn, args);
    if (error) {
      console.warn(`[PilotMetrics] ${fn} error:`, error.message);
      return null;
    }
    return (data ?? []) as T[];
  } catch (err) {
    console.warn(`[PilotMetrics] ${fn} failed:`, err);
    return null;
  }
}

/** Who used the app in the window, most recent first. Null on failure. */
export async function fetchUsageByUser(orgId: string, days = 30): Promise<UsageByUser[] | null> {
  const rows = await rpcRows<Record<string, unknown>>('get_usage_by_user', { p_org_id: orgId, p_days: days });
  if (!rows) return null;
  return rows.map((r) => ({
    userId: String(r.user_id),
    email: (r.email as string | null) ?? null,
    firstSeen: String(r.first_seen),
    lastSeen: String(r.last_seen),
    sessions: Number(r.sessions) || 0,
    screenViews: Number(r.screen_views) || 0,
    events: Number(r.events) || 0,
    topScreen: (r.top_screen as string | null) ?? null,
  }));
}

/** Active people and sessions per day, most recent first. Null on failure. */
export async function fetchUsageByDay(orgId: string, days = 14): Promise<UsageByDay[] | null> {
  const rows = await rpcRows<Record<string, unknown>>('get_usage_by_day', { p_org_id: orgId, p_days: days });
  if (!rows) return null;
  return rows.map((r) => ({
    day: String(r.day),
    activeUsers: Number(r.active_users) || 0,
    sessions: Number(r.sessions) || 0,
    screenViews: Number(r.screen_views) || 0,
  }));
}

/** Narrows the member activity log (migration 085). */
export interface RecentActivityFilter {
  userId?: string | null;
  /** Only these event types. */
  eventTypes?: string[] | null;
  /** Everything except these event types. */
  excludeTypes?: string[] | null;
  /** Only events before this instant: the cursor for "Show older". */
  before?: string | null;
}

/** The latest events, newest first. Null on failure. */
export async function fetchRecentActivity(orgId: string, limit = 50, filter: RecentActivityFilter = {}): Promise<RecentActivity[] | null> {
  const args: Record<string, unknown> = { p_org_id: orgId, p_limit: limit };
  if (filter.userId) args.p_user_id = filter.userId;
  if (filter.eventTypes?.length) args.p_event_types = filter.eventTypes;
  if (filter.excludeTypes?.length) args.p_exclude_types = filter.excludeTypes;
  if (filter.before) args.p_before = filter.before;
  const rows = await rpcRows<Record<string, unknown>>('get_recent_activity', args);
  if (!rows) return null;
  return rows.map((r) => ({
    at: String(r.at),
    userId: (r.user_id as string | null) ?? null,
    email: (r.email as string | null) ?? null,
    eventType: String(r.event_type),
    detail: ((r.detail as Record<string, unknown> | null) ?? {}),
  }));
}
