/**
 * The Juicebox connector from the app's side: start Juicebox's sign-in,
 * read the connection's status, sync now, disconnect, and read the weekly
 * outreach totals the juicebox-integration function stores, with the ledger
 * of weeks it has read. Tokens never reach the browser; every call goes
 * through the function with the signed-in user's session, and the function
 * checks their role.
 *
 * Screens do not call these reads themselves: services/outreachStore.ts
 * holds one copy per organization and hooks/useOutreach.ts serves it.
 */
import type { CompanyOutreachRow, CompanyWeekRead } from './outreachCompanyService';
import { supabase } from '../../lib/supabase';
import type { WeeklyRow } from '../../shared/juiceboxSync';

export type { EnrolledBy } from '../../shared/juiceboxSync';

export type JuiceboxStatus = 'connected' | 'reauth_required' | 'no_analytics' | 'error';

export interface JuiceboxConnection {
  connected: boolean;
  status?: JuiceboxStatus;
  status_detail?: string | null;
  juicebox_email?: string | null;
  juicebox_plan?: string | null;
  analytics_enabled?: boolean | null;
  connected_at?: string | null;
  connected_by_email?: string | null;
  reauth_due_at?: string | null;
  sync_enabled?: boolean;
  last_sync_started_at?: string | null;
  last_synced_at?: string | null;
  last_sync_error?: string | null;
}

/** One person's Juicebox week, split by how people were put into outreach, as the last sync stored it. */
export type SourcingActivityRow = WeeklyRow & { synced_at: string };

/** A week the sync has read (migration 092), whether or not anyone did anything in it. */
export interface SourcingWeekRow {
  /** YYYY-MM-DD, a Monday (UTC). */
  week_start: string;
  synced_at: string;
  /** A read of this week hit Juicebox's 100-row cap, so it may be incomplete. */
  truncated: boolean;
}

const SOURCE = 'juicebox';
/**
 * Rows per page. One week holds at most about 400 rows (Juicebox's team
 * list stops at 100 people, times four ways of enrolling), so a full page
 * always ends in a later week than it starts.
 */
export const SOURCING_PAGE_ROWS = 1000;
const WEEKLY_COLUMNS = 'week_start, recruiter_key, recruiter_email, recruiter_name, enrolled_by, contacted, replied, interested, scheduling, meetings_booked, not_interested, no_reply, still_running, bounced, searches, profiles_viewed, exported, synced_at';
/** Postgres 42P01 / PostgREST PGRST205: the ledger table is not there (migration 092 not applied). */
const MISSING_TABLE = new Set(['42P01', 'PGRST205']);

function functionUrl(): string {
  const url = process.env.REACT_APP_SUPABASE_URL;
  if (!url) throw new Error('REACT_APP_SUPABASE_URL is not configured');
  return `${url}/functions/v1/juicebox-integration`;
}

async function call<T>(action: string, organizationId: string, extra: Record<string, unknown> = {}): Promise<T> {
  if (!supabase) throw new Error('Supabase is not configured');
  const { data: { session } } = await supabase.auth.getSession();
  if (!session?.access_token) throw new Error('Sign in again to manage Juicebox.');
  const res = await fetch(functionUrl(), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
    body: JSON.stringify({ action, organization_id: organizationId, ...extra }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((body as { error?: string }).error ?? `Juicebox request failed (HTTP ${res.status})`);
  return body as T;
}

export function getJuiceboxConnection(organizationId: string): Promise<JuiceboxConnection> {
  return call<JuiceboxConnection>('status', organizationId);
}

/** Juicebox's sign-in page for this organization; the browser goes there next. */
export async function startJuiceboxConnect(organizationId: string): Promise<string> {
  const { authorize_url } = await call<{ authorize_url: string }>('start', organizationId, { return_origin: window.location.origin });
  return authorize_url;
}

/**
 * The last step of the sign-in: Settings hands back the one-time secret the
 * browser brought from Juicebox, with the admin's own session. Returns the
 * outcome, a key of JUICEBOX_RETURN_MESSAGE.
 */
export async function finishJuiceboxConnect(organizationId: string, finish: string): Promise<string> {
  const { outcome } = await call<{ outcome: string }>('finish', organizationId, { finish });
  return outcome;
}

export function syncJuiceboxNow(organizationId: string): Promise<{ ok: boolean; skipped?: string; status?: string; error?: string; partial?: boolean; truncated_weeks?: number }> {
  return call('sync', organizationId);
}

export function disconnectJuicebox(organizationId: string): Promise<{ ok: boolean }> {
  return call('disconnect', organizationId);
}

/**
 * Every stored week of Juicebox totals, oldest first. Paged by key, never by
 * OFFSET: each page starts at a week, and a full page drops its last week
 * (it may be split across pages) and the next page starts there. A failed
 * read throws; it never answers with an empty list, because empty would
 * read as no outreach.
 */
export async function loadSourcingActivity(organizationId: string): Promise<SourcingActivityRow[]> {
  if (!supabase) throw new Error('Supabase is not configured');
  const rows: SourcingActivityRow[] = [];
  let fromWeek: string | null = null;
  for (;;) {
    let query = supabase.from('sourcing_activity_weekly').select(WEEKLY_COLUMNS)
      .eq('organization_id', organizationId).eq('source', SOURCE);
    if (fromWeek) query = query.gte('week_start', fromWeek);
    const { data, error } = await query
      .order('week_start', { ascending: true })
      .order('recruiter_key', { ascending: true })
      .order('enrolled_by', { ascending: true })
      .limit(SOURCING_PAGE_ROWS);
    if (error) throw new Error(error.message);
    const page = (data ?? []) as unknown as SourcingActivityRow[];
    if (page.length < SOURCING_PAGE_ROWS) return rows.concat(page);
    const lastWeek = page[page.length - 1].week_start;
    const whole = page.filter(row => row.week_start !== lastWeek);
    // A page that is all one week cannot move on; say so rather than loop.
    if (!whole.length) throw new Error(`Juicebox week of ${lastWeek} holds more rows than one read returns`);
    rows.push(...whole);
    fromWeek = lastWeek;
  }
}

/**
 * The weeks the sync has read, oldest first; null while migration 092 is
 * not applied, so the outreach layer falls back to what the rows imply.
 * Any other failure throws.
 */
export async function loadSourcingWeeks(organizationId: string): Promise<SourcingWeekRow[] | null> {
  if (!supabase) throw new Error('Supabase is not configured');
  const weeks: SourcingWeekRow[] = [];
  let afterWeek: string | null = null;
  for (;;) {
    let query = supabase.from('sourcing_activity_weeks').select('week_start, synced_at, truncated')
      .eq('organization_id', organizationId).eq('source', SOURCE);
    if (afterWeek) query = query.gt('week_start', afterWeek);
    const { data, error } = await query.order('week_start', { ascending: true }).limit(SOURCING_PAGE_ROWS);
    if (error) {
      if (error.code && MISSING_TABLE.has(error.code)) return null;
      throw new Error(error.message);
    }
    const page = (data ?? []) as SourcingWeekRow[];
    weeks.push(...page);
    if (page.length < SOURCING_PAGE_ROWS) return weeks;
    afterWeek = page[page.length - 1].week_start;
  }
}

const COMPANY_COLUMNS = 'week_start, company, recruiter_key, recruiter_email, recruiter_name, enrolled_by, contacted, replied, interested, scheduling, question, not_interested, meetings_booked, no_reply, still_running, bounced, cancelled, synced_at';
/** Rows per read of one company week (a week holds about one row per company and person). */
const COMPANY_PAGE_ROWS = 1000;

/**
 * Outreach by company (migration 124): the company ledger, then each read
 * week's rows. Null when 124 is not applied. A week's rows are read in
 * pages by position within that one week (a few thousand rows at most),
 * and a week whose rows carry another read time than its ledger row (a
 * sync replaced it between the two reads) is read once more.
 */
export async function loadCompanyOutreach(organizationId: string): Promise<{ weeks: CompanyWeekRead[]; rows: CompanyOutreachRow[] } | null> {
  if (!supabase) throw new Error('Supabase is not configured');
  const client = supabase;
  const { data: ledger, error } = await client.from('sourcing_outreach_company_weeks').select('week_start, synced_at, truncated')
    .eq('organization_id', organizationId).eq('source', SOURCE).order('week_start', { ascending: true });
  if (error) {
    if (error.code && MISSING_TABLE.has(error.code)) return null;
    throw new Error(error.message);
  }
  const weeks = (ledger ?? []) as CompanyWeekRead[];
  const readWeek = async (weekStart: string): Promise<CompanyOutreachRow[]> => {
    const out: CompanyOutreachRow[] = [];
    for (let from = 0; ; from += COMPANY_PAGE_ROWS) {
      const { data, error: rowsErr } = await client.from('sourcing_outreach_company_weekly').select(COMPANY_COLUMNS)
        .eq('organization_id', organizationId).eq('source', SOURCE).eq('week_start', weekStart)
        .order('company', { ascending: true }).order('recruiter_key', { ascending: true }).order('enrolled_by', { ascending: true })
        .range(from, from + COMPANY_PAGE_ROWS - 1);
      if (rowsErr) throw new Error(rowsErr.message);
      const page = (data ?? []) as unknown as CompanyOutreachRow[];
      out.push(...page);
      if (page.length < COMPANY_PAGE_ROWS) return out;
    }
  };
  const rows: CompanyOutreachRow[] = [];
  for (const week of weeks) {
    let weekRows = await readWeek(week.week_start);
    if (weekRows.some(r => Date.parse(r.synced_at) !== Date.parse(week.synced_at))) {
      const { data: again } = await client.from('sourcing_outreach_company_weeks').select('week_start, synced_at, truncated')
        .eq('organization_id', organizationId).eq('source', SOURCE).eq('week_start', week.week_start).maybeSingle();
      if (again) Object.assign(week, again);
      weekRows = await readWeek(week.week_start);
    }
    rows.push(...weekRows);
  }
  return { weeks, rows };
}

/** What the redirect back from Juicebox's sign-in says, in words. */
export const JUICEBOX_RETURN_MESSAGE: Record<string, { tone: 'success' | 'warning' | 'danger'; text: string }> = {
  connected: { tone: 'success', text: 'Juicebox is connected. The first sync of the last 13 weeks is running now.' },
  no_analytics: { tone: 'warning', text: 'Connected, but this Juicebox account cannot read analytics. Sign in with a Juicebox admin, or a teammate with Analytics access.' },
  denied: { tone: 'warning', text: 'Juicebox sign-in was cancelled. Nothing was connected.' },
  expired: { tone: 'warning', text: 'That sign-in link expired. Start again from Connect Juicebox.' },
  failed: { tone: 'danger', text: 'Juicebox did not complete the sign-in. Nothing was connected. Try again, or check the account has Analytics access.' },
  wrong_user: { tone: 'danger', text: 'This Juicebox sign-in was started by someone else in PlatoVue, so nothing was connected. If you did not expect a Juicebox sign-in, tell your PlatoVue admin.' },
};
