/**
 * Juicebox connector: what PlatoVue asks Juicebox for, and how the answers
 * become weekly outreach totals. Shared by the juicebox-integration Edge
 * Function (Deno) and the Jest suite, so it imports nothing.
 *
 * Juicebox exposes its analytics through an MCP server at mcp.juicebox.ai
 * (OAuth 2.1: authorization code + PKCE, dynamic client registration,
 * public client). PlatoVue requests only `analytics:read` and only runs
 * aggregate queries: counts per recruiter, never a candidate's name or
 * profile, and never a tool that spends export credits or runs an agent.
 *
 * Weeks run Monday to Sunday in UTC. Outreach outcomes are for the people
 * put into outreach that week, as of the sync, so recent weeks settle while
 * sequences run; each sync re-reads the last few weeks, and any older week
 * of the last 13 that still has people in sequences (weeksToSync).
 */

export const JUICEBOX_MCP_URL = 'https://mcp.juicebox.ai/v1';
export const JUICEBOX_AUTH_METADATA_URL = 'https://mcp.juicebox.ai/.well-known/oauth-authorization-server';
export const JUICEBOX_SCOPE = 'analytics:read';
/** Juicebox asks for a fresh sign-in after this many days. */
export const JUICEBOX_REAUTH_DAYS = 30;
/** Weeks read on the first sync, and on every sync after it. */
export const FIRST_SYNC_WEEKS = 13;
export const ROUTINE_SYNC_WEEKS = 5;
/**
 * Older weeks a routine sync may also re-read: those of the last
 * FIRST_SYNC_WEEKS past the routine ones. At most 8 more weeks, 3 get_data
 * reads each (4 more for a week past the 100-row cap): the reads a gap
 * already costs, never more than a first sync.
 */
export const MAX_UNSETTLED_REREAD_WEEKS = FIRST_SYNC_WEEKS - ROUTINE_SYNC_WEEKS;

// ---- PKCE (RFC 7636) --------------------------------------------------------

function base64Url(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function randomUrlToken(bytes = 32): string {
  return base64Url(crypto.getRandomValues(new Uint8Array(bytes)));
}

/** SHA-256 of a string, URL-safe base64: the PKCE challenge, and how a one-time secret is stored. */
export async function sha256Url(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return base64Url(new Uint8Array(digest));
}

export const pkceChallenge = (verifier: string): Promise<string> => sha256Url(verifier);

export function authorizeUrl(params: {
  authorizationEndpoint: string;
  clientId: string;
  redirectUri: string;
  state: string;
  codeChallenge: string;
}): string {
  const url = new URL(params.authorizationEndpoint);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('client_id', params.clientId);
  url.searchParams.set('redirect_uri', params.redirectUri);
  url.searchParams.set('scope', JUICEBOX_SCOPE);
  url.searchParams.set('state', params.state);
  url.searchParams.set('code_challenge', params.codeChallenge);
  url.searchParams.set('code_challenge_method', 'S256');
  url.searchParams.set('resource', JUICEBOX_MCP_URL);
  return url.toString();
}

// ---- MCP over HTTP ----------------------------------------------------------

export interface JsonRpcMessage {
  jsonrpc: '2.0';
  id?: number | string | null;
  result?: unknown;
  error?: { code: number; message: string; data?: unknown };
}

/**
 * The JSON-RPC reply with `id` from an MCP HTTP response, which arrives
 * either as plain JSON or as a server-sent event stream.
 */
export function parseMcpResponse(contentType: string | null, body: string, id: number): JsonRpcMessage | null {
  const messages: JsonRpcMessage[] = [];
  if ((contentType ?? '').includes('text/event-stream')) {
    for (const event of body.split(/\r?\n\r?\n/)) {
      const data = event.split(/\r?\n/).filter(line => line.startsWith('data:')).map(line => line.slice(5).trimStart()).join('\n');
      if (!data) continue;
      try { messages.push(JSON.parse(data)); } catch { /* keep-alive or partial event */ }
    }
  } else if (body.trim()) {
    const parsed = JSON.parse(body);
    if (Array.isArray(parsed)) messages.push(...parsed); else messages.push(parsed);
  }
  return messages.find(message => message && message.id === id) ?? null;
}

/** A tool call's JSON payload: structured content when the server sends it, else the text block. */
export function toolPayload(result: unknown): Record<string, unknown> {
  const r = (result ?? {}) as { isError?: boolean; structuredContent?: unknown; content?: Array<{ type?: string; text?: string }> };
  const text = r.content?.find(block => block.type === 'text' && typeof block.text === 'string')?.text;
  if (r.isError) throw new Error(`juicebox tool error: ${(text ?? 'unknown').slice(0, 200)}`);
  if (r.structuredContent && typeof r.structuredContent === 'object') return r.structuredContent as Record<string, unknown>;
  if (!text) return {};
  try { return JSON.parse(text) as Record<string, unknown>; } catch { return { text }; }
}

// ---- Weeks ------------------------------------------------------------------

export interface SyncWeek {
  /** YYYY-MM-DD, a Monday. */
  weekStart: string;
  /** ISO bounds for the query, inclusive. */
  from: string;
  to: string;
}

const DAY_MS = 86400000;

/**
 * The Monday (YYYY-MM-DD) of the UTC week holding `date`: the one week key
 * the sync, the week ledger and the app all use. A reader's local calendar
 * never moves it: Sunday 23:30 in UTC-7 is already Monday in UTC.
 */
export function utcWeekStart(date: Date): string {
  const day = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
  return new Date(day - ((new Date(day).getUTCDay() + 6) % 7) * DAY_MS).toISOString().slice(0, 10);
}

/** The last `count` weeks ending with the one holding `now`, oldest first (UTC, Monday start). */
export function syncWeeks(now: Date, count: number): SyncWeek[] {
  const monday = Date.parse(`${utcWeekStart(now)}T00:00:00Z`);
  const weeks: SyncWeek[] = [];
  for (let i = count - 1; i >= 0; i--) {
    const start = monday - i * 7 * DAY_MS;
    weeks.push({
      weekStart: new Date(start).toISOString().slice(0, 10),
      from: new Date(start).toISOString(),
      to: new Date(start + 7 * DAY_MS - 1).toISOString(),
    });
  }
  return weeks;
}

/**
 * How many weeks a sync reads. The week ledger (sourcing_activity_weeks)
 * holds one row per week read, quiet weeks included. When it lacks any of
 * the last FIRST_SYNC_WEEKS weeks that a routine read would not reach, the
 * sync reads all of them again: that covers a first sync that failed, a
 * sign-in that lapsed for weeks, and weeks read before the ledger existed.
 * Otherwise the routine ROUTINE_SYNC_WEEKS, which always include this week.
 */
export function weeksToRead(now: Date, ledgerWeekStarts: Iterable<string>): number {
  const held = new Set(ledgerWeekStarts);
  const routine = new Set(syncWeeks(now, ROUTINE_SYNC_WEEKS).map(week => week.weekStart));
  const gap = syncWeeks(now, FIRST_SYNC_WEEKS).some(week => !held.has(week.weekStart) && !routine.has(week.weekStart));
  return gap ? FIRST_SYNC_WEEKS : ROUTINE_SYNC_WEEKS;
}

/** The weeks of the last FIRST_SYNC_WEEKS that a routine sync does not reach, oldest first: the ones that may still be settling. */
export function olderSyncWeeks(now: Date): string[] {
  const routine = new Set(syncWeeks(now, ROUTINE_SYNC_WEEKS).map(week => week.weekStart));
  return syncWeeks(now, FIRST_SYNC_WEEKS).map(week => week.weekStart).filter(week => !routine.has(week));
}

/**
 * The weeks a sync reads, oldest first. `count` is weeksToRead's answer
 * (or FIRST_SYNC_WEEKS for a first sync). A routine read also takes every
 * older week of the last FIRST_SYNC_WEEKS whose stored rows still have
 * people in sequences: their replies and meetings are still coming in, and
 * a week not read again would keep the outcomes of its last read. That is
 * the freshness rule: outcomes are re-read while anyone is in a sequence,
 * for FIRST_SYNC_WEEKS weeks; after that a week stays as of its own last
 * read, and the app says when that was. Bounded by MAX_UNSETTLED_REREAD_WEEKS.
 */
export function weeksToSync(now: Date, count: number, unsettledWeekStarts: Iterable<string> = []): SyncWeek[] {
  if (count >= FIRST_SYNC_WEEKS) return syncWeeks(now, FIRST_SYNC_WEEKS);
  const unsettled = new Set(unsettledWeekStarts);
  const routine = new Set(syncWeeks(now, count).map(week => week.weekStart));
  return syncWeeks(now, FIRST_SYNC_WEEKS).filter(week => routine.has(week.weekStart) || unsettled.has(week.weekStart));
}

// ---- Queries (the get_data tool's arguments) --------------------------------

/** People put into outreach that week, by who enrolled them, who approved, the project's owner and the outcome so far. */
export function outreachQuery(week: SyncWeek, status?: string[]) {
  return {
    from: { table: 'sequence_runs' },
    joins: [{ table: 'projects', via: 'projectId' }, { table: 'users', via: 'ownerId', from: 'projects' }],
    select: ['sequence_runs.ownerId', 'sequence_runs.approvedBy', 'users.document_id', 'sequence_runs.status', 'sequence_runs.threadStatus', 'sequence_runs.sequenceRunCount'],
    filters: [
      { field: 'sequence_runs.createdAt', op: 'between', values: [week.from, week.to] },
      ...(status ? [{ field: 'sequence_runs.status', op: 'in', values: status }] : []),
    ],
    limit: 100,
  };
}

/** Profiles viewed and exported per recruiter that week (unique people). */
export function activityQuery(week: SyncWeek) {
  return {
    from: { table: 'profile_activities' },
    select: ['profile_activities.user_id', 'profile_activities.activity_type', 'profile_activities.uniqueContactCount'],
    filters: [
      { field: 'profile_activities.activity_type', op: 'in', values: ['view', 'export'] },
      { field: 'profile_activities.created_at', op: 'between', values: [week.from, week.to] },
    ],
    limit: 100,
  };
}

/** Searches run per recruiter that week. */
export function searchQuery(week: SyncWeek) {
  return {
    from: { table: 'transactions' },
    select: ['transactions.userId', 'transactions.searchCount'],
    filters: [{ field: 'transactions.date', op: 'between', values: [week.from, week.to] }],
    limit: 100,
  };
}

export const TEAM_QUERY = { from: { table: 'users' }, select: ['users.document_id', 'users.displayName', 'users.email'], limit: 100 };

/** Outreach statuses, split so a heavy week can be read in parts when one query would pass 100 rows. */
export const OUTREACH_STATUS_GROUPS: string[][] = [
  ['active'],
  ['finished_no_reply'],
  ['finished_reply', 'finished_meeting_booked'],
  ['bounced', 'cancelled', 'cancelled_by_user', 'cancelled_email_disconnected', 'failed'],
];

// ---- Rows -------------------------------------------------------------------

export type EnrolledBy = 'recruiter' | 'agent_approved' | 'agent_auto' | 'n/a';

export interface WeeklyRow {
  week_start: string;
  recruiter_key: string;
  recruiter_email: string | null;
  recruiter_name: string | null;
  enrolled_by: EnrolledBy;
  contacted: number;
  replied: number;
  interested: number;
  scheduling: number;
  meetings_booked: number;
  not_interested: number;
  no_reply: number;
  still_running: number;
  bounced: number;
  searches: number;
  profiles_viewed: number;
  exported: number;
}

type Row = Record<string, unknown>;
const text = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);
const count = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : Number(v) || 0);

export interface TeamMember { email: string | null; name: string | null }

export function teamOf(rows: Row[]): Map<string, TeamMember> {
  const team = new Map<string, TeamMember>();
  for (const row of rows) {
    const id = text(row.document_id);
    if (id) team.set(id, { email: text(row.email)?.toLowerCase() ?? null, name: text(row.displayName) });
  }
  return team;
}

/**
 * Who a row of outreach is credited to: the person who enrolled the
 * candidate; an agent's lead to the person who approved it; an agent's
 * auto-approved lead to the owner of the project the agent works in.
 */
function attributionOf(r: Row): { recruiterKey: string; enrolledBy: EnrolledBy } {
  const owner = text(r.ownerId);
  const approver = text(r.approvedBy);
  const projectOwner = text(r.document_id);
  const enrolledBy: EnrolledBy = owner === 'agent' ? (approver ? 'agent_approved' : 'agent_auto') : 'recruiter';
  return { recruiterKey: (enrolledBy === 'recruiter' ? owner : enrolledBy === 'agent_approved' ? approver : projectOwner) ?? '', enrolledBy };
}

/**
 * One week's totals. Outreach is attributed to the person who enrolled the
 * candidate; an agent's lead to the person who approved it; an agent's
 * auto-approved lead to the owner of the project the agent works in, and
 * marked so, because no person chose that contact.
 */
export function buildWeekRows(week: SyncWeek, outreach: Row[], activity: Row[], searches: Row[], team: Map<string, TeamMember>): WeeklyRow[] {
  const rows = new Map<string, WeeklyRow>();
  const rowFor = (recruiterKey: string, enrolledBy: EnrolledBy): WeeklyRow => {
    const key = `${recruiterKey}|${enrolledBy}`;
    let row = rows.get(key);
    if (!row) {
      const member = team.get(recruiterKey);
      row = {
        week_start: week.weekStart, recruiter_key: recruiterKey, recruiter_email: member?.email ?? null, recruiter_name: member?.name ?? null,
        enrolled_by: enrolledBy, contacted: 0, replied: 0, interested: 0, scheduling: 0, meetings_booked: 0, not_interested: 0,
        no_reply: 0, still_running: 0, bounced: 0, searches: 0, profiles_viewed: 0, exported: 0,
      };
      rows.set(key, row);
    }
    return row;
  };

  for (const r of outreach) {
    const n = count(r.sequenceRunCount);
    if (!n) continue;
    const { recruiterKey, enrolledBy } = attributionOf(r);
    const row = rowFor(recruiterKey, enrolledBy);
    const status = text(r.status);
    const thread = text(r.threadStatus);
    row.contacted += n;
    if (status === 'finished_reply' || status === 'finished_meeting_booked') {
      row.replied += n;
      if (thread === 'positive_response') row.interested += n;
      else if (thread === 'scheduling') row.scheduling += n;
      else if (thread === 'negative_response') row.not_interested += n;
    }
    if (status === 'finished_meeting_booked') row.meetings_booked += n;
    else if (status === 'finished_no_reply') row.no_reply += n;
    else if (status === 'active') row.still_running += n;
    else if (status === 'bounced') row.bounced += n;
  }
  for (const r of activity) {
    const user = text(r.user_id);
    if (!user) continue;
    const row = rowFor(user, 'n/a');
    if (r.activity_type === 'view') row.profiles_viewed += count(r.uniqueContactCount);
    else if (r.activity_type === 'export') row.exported += count(r.uniqueContactCount);
  }
  for (const r of searches) {
    const user = text(r.userId);
    if (user) rowFor(user, 'n/a').searches += count(r.searchCount);
  }
  return [...rows.values()];
}

/** The rows a get_data result carries, and whether Juicebox cut them at its row cap. */
export function dataRows(payload: Record<string, unknown>): { rows: Row[]; truncated: boolean } {
  if (payload.success === false) throw new Error(`juicebox query failed: ${String(payload.error ?? payload.message ?? 'unknown').slice(0, 200)}`);
  return { rows: Array.isArray(payload.rows) ? (payload.rows as Row[]) : [], truncated: payload.truncated === true };
}

// ---- Outreach by company (124) ----------------------------------------------
//
// The company is the one on the person's shortlist profile, as Juicebox
// spells it. Juicebox's filter on that field returns nothing, and its
// answers stop at 100 rows, so a week is read in pieces small enough to
// come back whole: first how many people each project put into outreach
// that week (one read), then each project's companies, and a project with
// 100 or more that week day by day, and a day that still hits the cap in
// quarter days. A grouped answer has at most one row per enrollment, so a
// piece under 100 enrollments always comes back whole.

/** Weeks of company history a connection reads once (quiet weeks cost one read). */
export const COMPANY_HISTORY_WEEKS = 26;
/** A company week already read is read again (while people are still in sequences) once its read is this old. */
export const COMPANY_REREAD_MS = 24 * 60 * 60 * 1000;
/** This week and last week are read again once their read is this old (every scheduled run, six hours apart). */
export const COMPANY_RECENT_REREAD_MS = 60 * 60 * 1000;
/** Juicebox's row cap: a piece with this many enrollments may not come back whole. */
export const JUICEBOX_ROW_CAP = 100;

/** A time window inside a week, ISO bounds inclusive. */
export interface ReadWindow { from: string; to: string }

/** People put into outreach in the window, per Juicebox project. */
export function companyProjectsQuery(window: ReadWindow) {
  return {
    from: { table: 'sequence_runs' },
    select: ['sequence_runs.projectId', 'sequence_runs.sequenceRunCount'],
    filters: [{ field: 'sequence_runs.createdAt', op: 'between', values: [window.from, window.to] }],
    limit: 100,
  };
}

/** One project's outreach in the window by the person's company, attribution and outcome. */
export function companyQuery(window: ReadWindow, projectId: string) {
  return {
    from: { table: 'sequence_runs' },
    joins: [
      { table: 'shortlisted', via: 'contactId' },
      { table: 'projects', via: 'projectId' },
      { table: 'users', via: 'ownerId', from: 'projects' },
    ],
    select: ['shortlisted.candidateCompany', 'sequence_runs.ownerId', 'sequence_runs.approvedBy', 'users.document_id',
      'sequence_runs.status', 'sequence_runs.threadStatus', 'sequence_runs.sequenceRunCount'],
    filters: [
      { field: 'sequence_runs.createdAt', op: 'between', values: [window.from, window.to] },
      { field: 'sequence_runs.projectId', op: 'eq', values: [projectId] },
      // contactId joins: both tables on the same project (Juicebox's rule).
      { field: 'shortlisted.projectId', op: 'eq', values: [projectId] },
    ],
    limit: 100,
  };
}

/**
 * One project's outreach in the window by attribution and outcome, with no
 * profile join: the people the company read leaves out (no shortlist
 * profile on that project) are found by difference.
 */
export function companyRemainderQuery(window: ReadWindow, projectId: string) {
  return {
    from: { table: 'sequence_runs' },
    joins: [{ table: 'projects', via: 'projectId' }, { table: 'users', via: 'ownerId', from: 'projects' }],
    select: ['sequence_runs.ownerId', 'sequence_runs.approvedBy', 'users.document_id', 'sequence_runs.status', 'sequence_runs.threadStatus', 'sequence_runs.sequenceRunCount'],
    filters: [
      { field: 'sequence_runs.createdAt', op: 'between', values: [window.from, window.to] },
      { field: 'sequence_runs.projectId', op: 'eq', values: [projectId] },
    ],
    limit: 100,
  };
}

const outcomeKey = (r: Row) => [text(r.ownerId), text(r.approvedBy), text(r.document_id), text(r.status), text(r.threadStatus)].join('\u0000');

/** The enrollments in `all` that `joined` does not hold, by attribution and outcome, as rows with no company. */
export function remainderRows(all: Row[], joined: Row[]): Row[] {
  const held = new Map<string, number>();
  for (const r of joined) held.set(outcomeKey(r), (held.get(outcomeKey(r)) ?? 0) + count(r.sequenceRunCount));
  const out: Row[] = [];
  for (const r of all) {
    const key = outcomeKey(r);
    const have = held.get(key) ?? 0;
    const missing = count(r.sequenceRunCount) - have;
    held.set(key, Math.max(0, have - count(r.sequenceRunCount)));
    if (missing > 0) out.push({ ...r, candidateCompany: null, sequenceRunCount: missing });
  }
  return out;
}

/** A window cut into `parts` equal pieces, oldest first. */
export function splitWindow(window: ReadWindow, parts: number): ReadWindow[] {
  const from = Date.parse(window.from);
  const end = Date.parse(window.to) + 1;
  const step = Math.ceil((end - from) / parts);
  const out: ReadWindow[] = [];
  for (let start = from; start < end; start += step) {
    out.push({ from: new Date(start).toISOString(), to: new Date(Math.min(start + step, end) - 1).toISOString() });
  }
  return out;
}

/** The projects that put people into outreach in the window, with how many. */
export function projectsOf(rows: Row[]): Array<{ projectId: string; enrolled: number }> {
  return rows
    .map(r => ({ projectId: text(r.projectId) ?? '', enrolled: count(r.sequenceRunCount) }))
    .filter(p => p.projectId && p.enrolled > 0);
}

export interface CompanyWeekRow {
  week_start: string;
  company: string;
  recruiter_key: string;
  recruiter_email: string | null;
  recruiter_name: string | null;
  enrolled_by: EnrolledBy;
  contacted: number;
  replied: number;
  interested: number;
  scheduling: number;
  question: number;
  not_interested: number;
  meetings_booked: number;
  no_reply: number;
  still_running: number;
  bounced: number;
  cancelled: number;
}

const CANCELLED = new Set(['cancelled', 'cancelled_by_user', 'cancelled_email_disconnected', 'failed']);

/**
 * One week's outreach by company, attributed and bucketed exactly as
 * buildWeekRows does (plus questions and cancelled runs), so a week's
 * company rows add up to its outreach rows. The company is trimmed and
 * otherwise kept as Juicebox spells it; '' when there is no profile.
 */
export function buildCompanyWeekRows(week: SyncWeek, outreach: Row[], team: Map<string, TeamMember>): CompanyWeekRow[] {
  const rows = new Map<string, CompanyWeekRow>();
  for (const r of outreach) {
    const n = count(r.sequenceRunCount);
    if (!n) continue;
    const company = (text(r.candidateCompany) ?? '').trim();
    const { recruiterKey, enrolledBy } = attributionOf(r);
    const key = `${company}\u0000${recruiterKey}\u0000${enrolledBy}`;
    let row = rows.get(key);
    if (!row) {
      const member = team.get(recruiterKey);
      row = {
        week_start: week.weekStart, company, recruiter_key: recruiterKey, recruiter_email: member?.email ?? null, recruiter_name: member?.name ?? null,
        enrolled_by: enrolledBy, contacted: 0, replied: 0, interested: 0, scheduling: 0, question: 0, not_interested: 0,
        meetings_booked: 0, no_reply: 0, still_running: 0, bounced: 0, cancelled: 0,
      };
      rows.set(key, row);
    }
    const status = text(r.status);
    const thread = text(r.threadStatus);
    row.contacted += n;
    if (status === 'finished_reply' || status === 'finished_meeting_booked') {
      row.replied += n;
      if (thread === 'positive_response') row.interested += n;
      else if (thread === 'scheduling') row.scheduling += n;
      else if (thread === 'question_or_clarification') row.question += n;
      else if (thread === 'negative_response') row.not_interested += n;
    }
    if (status === 'finished_meeting_booked') row.meetings_booked += n;
    else if (status === 'finished_no_reply') row.no_reply += n;
    else if (status === 'active') row.still_running += n;
    else if (status === 'bounced') row.bounced += n;
    else if (status && CANCELLED.has(status)) row.cancelled += n;
  }
  return [...rows.values()];
}

type Query = (args: Record<string, unknown>) => Promise<{ rows: Row[]; truncated: boolean }>;

/**
 * Read one company week in pieces that come back whole. `run` lets the
 * caller bound how many reads run at once. Returns the raw rows and
 * whether any piece still hit the cap after the smallest split.
 */
export async function readCompanyWeek(week: SyncWeek, query: Query, run: <T>(tasks: Array<() => Promise<T>>) => Promise<T[]> = sequential): Promise<{ rows: Row[]; truncated: boolean; reads: number }> {
  let reads = 1;
  const projects = await query(companyProjectsQuery(week));
  // More than 100 projects in a week: read the projects day by day.
  let projectList = projectsOf(projects.rows).map(p => ({ ...p, window: { from: week.from, to: week.to } as ReadWindow }));
  if (projects.truncated) {
    const days = await run(splitWindow(week, 7).map(day => async () => ({ day, res: await query(companyProjectsQuery(day)) })));
    reads += days.length;
    projectList = days.flatMap(({ day, res }) => projectsOf(res.rows).map(p => ({ ...p, window: day })));
    if (days.some(d => d.res.truncated)) return { rows: [], truncated: true, reads };
  }
  let truncated = false;
  type Build = (window: ReadWindow, projectId: string) => Record<string, unknown>;
  const readPiece = async (build: Build, window: ReadWindow, projectId: string, depth: number): Promise<Row[]> => {
    reads++;
    const res = await query(build(window, projectId));
    if (!res.truncated) return res.rows;
    if (depth >= 2) { truncated = true; return res.rows; }
    // A day, then a quarter of a day.
    const parts = splitWindow(window, depth === 0 ? 7 : 4);
    const nested = await run(parts.map(part => () => readPiece(build, part, projectId, depth + 1)));
    return nested.flat();
  };
  const readProject = (build: Build, p: { projectId: string; enrolled: number; window: ReadWindow }) => (
    p.enrolled >= JUICEBOX_ROW_CAP && p.window.from === week.from
      ? run(splitWindow(p.window, 7).map(day => () => readPiece(build, day, p.projectId, 1))).then(parts => parts.flat())
      : readPiece(build, p.window, p.projectId, p.window.from === week.from ? 0 : 1)
  );
  const pieces = await run(projectList.map(p => async () => {
    const rows = await readProject(companyQuery, p);
    // People with no shortlist profile on the project drop out of the
    // company read; read the project once more without the profile and keep
    // them, with no company, so a week's company rows add up to its outreach.
    const joined = rows.reduce((n, r) => n + count(r.sequenceRunCount), 0);
    if (joined >= p.enrolled) return rows;
    return [...rows, ...remainderRows(await readProject(companyRemainderQuery, p), rows)];
  }));
  return { rows: pieces.flat(), truncated, reads };
}

async function sequential<T>(tasks: Array<() => Promise<T>>): Promise<T[]> {
  const out: T[] = [];
  for (const task of tasks) out.push(await task());
  return out;
}

/** Run tasks at most `limit` at a time, results in task order. */
export function limited(limit: number) {
  return async function run<T>(tasks: Array<() => Promise<T>>): Promise<T[]> {
    const out = new Array<T>(tasks.length);
    let next = 0;
    const worker = async () => {
      while (next < tasks.length) {
        const i = next++;
        out[i] = await tasks[i]();
      }
    };
    await Promise.all(Array.from({ length: Math.min(limit, tasks.length) }, worker));
    return out;
  };
}

/**
 * The company weeks a run reads, in order, until its time runs out:
 *   1. this week and last week, when not read in the last hour (every
 *      scheduled run; they change the most);
 *   2. weeks of the last COMPANY_HISTORY_WEEKS never read, newest first;
 *   3. older weeks read more than COMPANY_REREAD_MS ago that still had
 *      people in sequences, the longest ago first.
 */
export function companyWeeksToRead(
  now: Date,
  ledger: Array<{ week_start: string; synced_at: string }>,
  stillRunningWeekStarts: Iterable<string>,
): SyncWeek[] {
  const all = syncWeeks(now, COMPANY_HISTORY_WEEKS);
  const read = new Map(ledger.map(w => [w.week_start, Date.parse(w.synced_at)]));
  const running = new Set(stillRunningWeekStarts);
  const recentKeys = new Set(all.slice(-2).map(w => w.weekStart));
  const recent = all.slice(-2).reverse().filter(w => !read.has(w.weekStart) || now.getTime() - (read.get(w.weekStart) ?? 0) > COMPANY_RECENT_REREAD_MS);
  const missing = all.filter(w => !recentKeys.has(w.weekStart) && !read.has(w.weekStart)).reverse();
  const stale = all
    .filter(w => !recentKeys.has(w.weekStart) && read.has(w.weekStart) && running.has(w.weekStart) && now.getTime() - (read.get(w.weekStart) ?? 0) > COMPANY_REREAD_MS)
    .sort((a, b) => (read.get(a.weekStart) ?? 0) - (read.get(b.weekStart) ?? 0));
  return [...recent, ...missing, ...stale];
}
