/**
 * Phase 3 of the MCP filters plan (docs/mcp-filters-plan-2026-10-09.md §8b):
 * the pure pieces behind saved views, `create_leader_link` and the filters an
 * `ask` question carries in its own words. The server (server/mcpTools.mjs)
 * does the reads and writes; nothing here touches a client.
 */
import { buildLeaderView, type LeaderViewPack } from '../productivity-dashboard/services/leaderViewService';
import type { Requisition, User } from '../productivity-dashboard/types/entities';
import { UserRole } from '../productivity-dashboard/types/entities';
import type { MetricFilters } from '../productivity-dashboard/types/metrics';
import {
  buildLeaderViewSharePayload, generateShareToken, leaderViewShareTitle, liveShareAllowed,
  DEFAULT_SHARE_EXPIRY_DAYS, LEADER_VIEW_KIND, type LeaderShareScope, type LeaderViewSharePayload, type RandomSource,
} from './leaderSharePayload';
import { normalizedPersonName, normalizedText, zonedDateString, zonedDayBounds, type ScopeInput } from './mcpScope';
import { scopeRows, type QueryRows, type ScopeLike } from './mcpQueries';

// ---------------------------------------------------------------------------
// create_leader_link

export type LeaderShareExpiryDays = 7 | 30 | 90;

export interface LeaderShareInsertOptions {
  orgId: string;
  orgName: string;
  expiryDays?: LeaderShareExpiryDays;
  /** True unless the organization shows people names to AI connections. */
  namesMasked: boolean;
  now: Date;
  /** The signed-in caller; RLS requires `created_by = auth.uid()`. */
  userId: string;
  random?: RandomSource;
}

export interface LeaderShareInsertRow {
  organization_id: string;
  token: string;
  kind: typeof LEADER_VIEW_KIND;
  title: string;
  payload: LeaderViewSharePayload;
  created_by: string;
  expires_at: string;
}

export type LeaderShareInsertResult =
  | { ok: true; row: LeaderShareInsertRow; shareUrlPath: string; expiresAt: Date; title: string }
  | { ok: false; error: string; code: 'hiring_manager_required' | 'leader_link_failed'; param?: string };

const DAY_MS = 24 * 60 * 60 * 1000;

/** The scope filters a live share stores: only the dimensions the share function reloads. */
function shareFilters(filters: MetricFilters): LeaderShareScope['filters'] {
  const out: NonNullable<LeaderShareScope['filters']> = {};
  if (filters.functions?.length) out.functions = [...filters.functions];
  if (filters.costCenters?.length) out.costCenters = [...filters.costCenters];
  if (filters.recruiterIds?.length) out.recruiterIds = [...filters.recruiterIds];
  if (filters.businessUnits?.length) out.businessUnits = [...filters.businessUnits];
  if (filters.regions?.length) out.regions = [...filters.regions];
  return Object.keys(out).length ? out : null;
}

/**
 * The `report_shares` row for a live Leader View link over an MCP scope: the
 * Leader pack is computed from the snapshot with the app's own
 * `buildLeaderView` (hiring managers only, no chart root), stored through the
 * same payload builder the Leader View page uses, so candidate ids never
 * travel and names are pseudonymised when the organization keeps them off.
 */
export function buildLeaderShareInsert(rows: QueryRows, scope: ScopeLike, options: LeaderShareInsertOptions): LeaderShareInsertResult {
  const hiringManagerIds = [...new Set(scope.hiringManagerIds)];
  const shareScope: LeaderShareScope = { rootId: null, depth: 'all', hiringManagerIds, filters: shareFilters(scope.filters) };
  if (!liveShareAllowed(shareScope)) {
    return { ok: false, error: 'A leader link needs at least one hiring manager in scope (hiring_managers, with include_reports for a reporting line).', code: 'hiring_manager_required', param: 'hiring_managers' };
  }
  const days: LeaderShareExpiryDays = options.expiryDays ?? (DEFAULT_SHARE_EXPIRY_DAYS as LeaderShareExpiryDays);
  if (![7, 30, 90].includes(days)) return { ok: false, error: 'expiry_days must be 7, 30 or 90.', code: 'leader_link_failed', param: 'expiry_days' };

  const scoped = scopeRows(rows, scope);
  const filters: MetricFilters = { ...scope.filters, hiringManagerIds, useWeighted: false, normalizeByLoad: false };
  let pack: LeaderViewPack;
  try {
    pack = buildLeaderView({
      requisitions: scoped.requisitions,
      candidates: scoped.candidates,
      events: scoped.events,
      users: scoped.users,
      config: scoped.config,
      filters,
      structure: null,
      rootId: null,
      depth: 'all',
      asOf: options.now,
    });
  } catch (error) {
    return { ok: false, error: `Could not build the leader view: ${(error as Error).message}`, code: 'leader_link_failed' };
  }

  // Real names here: the payload sanitizer pseudonymises every person when
  // namesMasked is true, the same way the login-free page does.
  const people = Object.fromEntries(scoped.users.filter(u => typeof u.name === 'string' && u.name).map(u => [u.user_id, u.name]));
  let payload: LeaderViewSharePayload;
  try {
    payload = buildLeaderViewSharePayload({ pack, orgName: options.orgName, namesMasked: options.namesMasked, mode: 'live', scope: shareScope, people });
  } catch (error) {
    return { ok: false, error: (error as Error).message, code: 'leader_link_failed' };
  }
  const token = generateShareToken(undefined, options.random);
  const expiresAt = new Date(options.now.getTime() + days * DAY_MS);
  const title = leaderViewShareTitle(pack, options.orgName, 'live');
  return {
    ok: true,
    row: { organization_id: options.orgId, token, kind: LEADER_VIEW_KIND, title, payload, created_by: options.userId, expires_at: expiresAt.toISOString() },
    shareUrlPath: `/share/${token}`,
    expiresAt,
    title,
  };
}

// ---------------------------------------------------------------------------
// Saved views

export interface SavedView {
  name: string;
  filters: ScopeInput;
  saved_at: string;
}

const VIEW_NAME = /^[A-Za-z0-9][A-Za-z0-9 _-]{0,59}$/;
const SCOPE_KEYS: Array<keyof ScopeInput> = ['hiring_managers', 'include_reports', 'recruiters', 'departments', 'req_ids', 'start_date', 'end_date', 'period'];

export function validateViewName(name: unknown): { ok: true; name: string } | { ok: false; error: string } {
  const trimmed = typeof name === 'string' ? name.trim() : '';
  if (!trimmed || !VIEW_NAME.test(trimmed)) {
    return { ok: false, error: 'A view name is 1–60 characters: letters, digits, spaces, dashes or underscores.' };
  }
  return { ok: true, name: trimmed };
}

/** Only the scope keys, with empty lists and blanks dropped, so a view stores exactly what it filters by. */
export function cleanScopeInput(filters: unknown): ScopeInput {
  const source = (filters && typeof filters === 'object' ? filters : {}) as Record<string, unknown>;
  const out: ScopeInput = {};
  for (const key of SCOPE_KEYS) {
    const value = source[key];
    if (key === 'include_reports') {
      if (value === true) out.include_reports = true;
    } else if (key === 'start_date' || key === 'end_date' || key === 'period') {
      if (typeof value === 'string' && value.trim()) (out as Record<string, unknown>)[key] = value.trim();
    } else if (Array.isArray(value)) {
      const list = value.filter((v): v is string => typeof v === 'string' && v.trim().length > 0).map(v => v.trim());
      if (list.length) (out as Record<string, unknown>)[key] = list;
    }
  }
  return out;
}

type ViewsBlob = Record<string, Record<string, SavedView>>;

function viewsBlob(preferences: unknown): ViewsBlob {
  const prefs = (preferences && typeof preferences === 'object' ? preferences : {}) as Record<string, unknown>;
  const raw = prefs.mcp_views;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: ViewsBlob = {};
  for (const [orgId, views] of Object.entries(raw as Record<string, unknown>)) {
    if (!views || typeof views !== 'object' || Array.isArray(views)) continue;
    const byName: Record<string, SavedView> = {};
    for (const [name, view] of Object.entries(views as Record<string, unknown>)) {
      const v = (view && typeof view === 'object' ? view : {}) as Record<string, unknown>;
      byName[name] = { name, filters: cleanScopeInput(v.filters), saved_at: typeof v.saved_at === 'string' ? v.saved_at : '' };
    }
    out[orgId] = byName;
  }
  return out;
}

/** The caller's saved views for one organization, newest first. */
export function viewsFrom(preferences: unknown, orgId: string): SavedView[] {
  return Object.values(viewsBlob(preferences)[orgId] ?? {}).sort((a, b) => b.saved_at.localeCompare(a.saved_at) || a.name.localeCompare(b.name));
}

/**
 * The patch for `merge_user_preferences`. The RPC merges top-level keys only
 * (`preferences || patch`), so the whole `mcp_views` object is re-sent with
 * the one view upserted; other organizations' views ride along unchanged.
 * Names match in any case, as every lookup does, so saving "Team-West"
 * replaces a view saved as "team-west" instead of keeping both.
 */
export function viewsPatch(existing: unknown, orgId: string, name: string, filters: ScopeInput, now: Date): { mcp_views: ViewsBlob } {
  const blob = viewsBlob(existing);
  const org = { ...(blob[orgId] ?? {}) };
  for (const key of Object.keys(org)) if (key.toLowerCase() === name.toLowerCase()) delete org[key];
  org[name] = { name, filters: cleanScopeInput(filters), saved_at: now.toISOString() };
  return { mcp_views: { ...blob, [orgId]: org } };
}

/**
 * The patch that removes one view. Names match in any case, as every lookup
 * does, so "Team-West" removes a view saved as "team-west". `removed` says
 * whether it existed and `name` is the name it was stored under (the asked
 * name when none matched). Views saved before names were case-insensitive can
 * hold two spellings; the one spelled exactly as asked goes first.
 */
export function viewDeletePatch(existing: unknown, orgId: string, name: string): { patch: { mcp_views: ViewsBlob }; removed: boolean; name: string } {
  const blob = viewsBlob(existing);
  const org = { ...(blob[orgId] ?? {}) };
  const stored = Object.prototype.hasOwnProperty.call(org, name) ? name : Object.keys(org).find(key => key.toLowerCase() === name.toLowerCase());
  if (stored !== undefined) delete org[stored];
  return { patch: { mcp_views: { ...blob, [orgId]: org } }, removed: stored !== undefined, name: stored ?? name };
}

/** A view's filters under the call's own: an explicit key always wins. */
export function mergeViewIntoInput(viewFilters: ScopeInput, explicit: ScopeInput): ScopeInput {
  const out: ScopeInput = { ...cleanScopeInput(viewFilters) };
  const given = cleanScopeInput(explicit);
  for (const key of SCOPE_KEYS) {
    if (key in given) (out as Record<string, unknown>)[key] = (given as Record<string, unknown>)[key];
  }
  // A call that names dates drops the view's period, and vice versa.
  if ((given.start_date || given.end_date) && !given.period) delete out.period;
  if (given.period && !given.start_date && !given.end_date) { delete out.start_date; delete out.end_date; }
  return out;
}

// ---------------------------------------------------------------------------
// Filters inside an ask question

export interface ParsedPerson {
  text: string;
  matched_id_kind: 'hiring_manager' | 'recruiter';
  ids: string[];
}

export interface ParsedAskScope {
  input: ScopeInput;
  parsed: {
    people: ParsedPerson[];
    include_reports: boolean;
    departments: string[];
    date_range?: { start: string; end: string; phrase: string };
  };
  remainder: string;
  /**
   * A time-like fragment the parser could not read ("Sep 21st to the 27th").
   * Set only when no range was parsed. The server refuses the question with
   * an error naming it, instead of answering over the default window.
   */
  unparsed_time?: string;
}

export interface ParseAskContext {
  users: User[];
  requisitions: Requisition[];
  now: Date;
  timezone: string;
}

const STOP_WORDS = new Set(['what', 'how', 'show', 'give', 'list', 'tell', 'the', 'for', 'and', 'our', 'my', 'me', 'is', 'are', 'was', 'were', 'in', 'on', 'of', 'to', 'last', 'past', 'this', 'next', 'week', 'weeks', 'month', 'months', 'quarter', 'year', 'days', 'day', 'org', 'team', 'reports', 'organization', 'funnel', 'offers', 'hires', 'pipeline', 'open', 'roles', 'reqs', 'requisitions', 'many', 'much', 'who', 'which', 'with', 'from', 'by', 'at', 'a', 'an', 'all', 'please', 'about']);

function isHiringManagerRecord(user: User): boolean {
  return /^gh-hm-/.test(user.user_id) || user.role === UserRole.HiringManager;
}
function isRecruiterRecord(user: User): boolean {
  return /^gh-recruiter-/.test(user.user_id) || user.role === UserRole.Recruiter || user.role === UserRole.Sourcer;
}

function editDistance(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  let previous = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const current = [i];
    for (let j = 1; j <= b.length; j++) {
      current[j] = Math.min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    previous = current;
  }
  return previous[b.length];
}

interface PersonEntry { key: string; name: string; email: string; records: User[] }

/** People grouped by email alias (two Greenhouse records, one person), placeholders out. */
function peopleIndex(users: User[]): PersonEntry[] {
  const real = users.filter(u => !/-unknown$/.test(u.user_id) && u.recruiter_status !== 'placeholder' && typeof u.name === 'string' && u.name.trim());
  const byKey = new Map<string, PersonEntry>();
  for (const user of real) {
    const email = normalizedText(user.email);
    const key = email || `id:${user.user_id}`;
    const entry = byKey.get(key) ?? { key, name: normalizedPersonName(user.name), email, records: [] };
    entry.records.push(user);
    byKey.set(key, entry);
  }
  return [...byKey.values()];
}

/** The people whose name is `candidate`, exactly or within one edit on the surname after the same first token. */
function matchPeople(candidate: string, people: PersonEntry[]): PersonEntry[] {
  const target = normalizedPersonName(candidate);
  if (!target) return [];
  const exact = people.filter(p => p.name === target);
  if (exact.length) return exact;
  const [first, ...rest] = target.split(' ');
  if (!rest.length) {
    // A first name alone ("Bastian's org") only when exactly one person carries it.
    const byFirst = people.filter(p => p.name.split(' ')[0] === first);
    return byFirst.length === 1 ? byFirst : [];
  }
  const restTarget = rest.join(' ');
  return people.filter(p => {
    const [pFirst, ...pRest] = p.name.split(' ');
    return pFirst === first && pRest.length > 0 && editDistance(pRest.join(' '), restTarget) <= 1;
  });
}

function kindOf(entry: PersonEntry): 'hiring_manager' | 'recruiter' | null {
  if (entry.records.some(isHiringManagerRecord)) return 'hiring_manager';
  if (entry.records.some(isRecruiterRecord)) return 'recruiter';
  return null;
}

function shiftDays(dateStr: string, days: number): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const shifted = new Date(Date.UTC(y, m - 1, d + days, 12));
  return `${shifted.getUTCFullYear()}-${String(shifted.getUTCMonth() + 1).padStart(2, '0')}-${String(shifted.getUTCDate()).padStart(2, '0')}`;
}

/** Monday of the week that holds `dateStr` (weeks run Monday to Sunday). */
function mondayOf(dateStr: string): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const probe = new Date(Date.UTC(y, m - 1, d, 12));
  const dow = (probe.getUTCDay() + 6) % 7; // Monday = 0
  return shiftDays(dateStr, -dow);
}

const MONTH_NAMES = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];

function monthBounds(year: number, monthIndex: number): { start: string; end: string } {
  const start = `${year}-${String(monthIndex + 1).padStart(2, '0')}-01`;
  const lastDay = new Date(Date.UTC(year, monthIndex + 1, 0, 12)).getUTCDate();
  return { start, end: `${year}-${String(monthIndex + 1).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}` };
}

interface TimeParse { start: string; end: string; phrase: string; pattern: RegExp }

/** The rules, in plain words, for the glossary and the connect guide. */
export const TIME_PHRASE_RULES: readonly string[] = [
  'Days are calendar days in the organization timezone; weeks run Monday to Sunday.',
  '"last N weeks" / "past N weeks" = the current partial week plus the N-1 full weeks before it, ending today.',
  '"last N days" = the N days before today plus today. "last N months" = from the first day of the month N months back to today.',
  '"this week" = Monday to today. "last week" = the most recent full Monday-Sunday week. "N weeks ago" and "the week before last" = that single full week.',
  '"week of <date>" / "week starting <date>" = the Monday-Sunday week containing that date, ending today when it is the current week.',
  '"N days ago", "yesterday", "today" = that single day.',
  'Explicit ranges: "Sep 21 to Sep 27", "September 21-27", "9/21 to 9/27", "2026-09-21 to 2026-09-27", "between Sep 21 and Sep 27", "from Sep 21 through Sep 27". A date with no year is the most recent past occurrence.',
  '"this month", "last month", "this quarter", "last quarter", "Q3 2026", "year to date", "last year", and a month name ("in March", "September 2026") are also read.',
  'A time phrase that cannot be read is an error, never the default window.',
];

const MONTH_LOOKUP: Record<string, number> = {
  jan: 0, january: 0, feb: 1, february: 1, mar: 2, march: 2, apr: 3, april: 3, may: 4, jun: 5, june: 5,
  jul: 6, july: 6, aug: 7, august: 7, sep: 8, sept: 8, september: 8, oct: 9, october: 9, nov: 10, november: 10, dec: 11, december: 11,
};
const MONTH_WORD = '(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
const NUMBER_WORDS: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, a: 1, an: 1 };

function pad2(n: number): string { return String(n).padStart(2, '0'); }
function ymd(y: number, m0: number, d: number): string | null {
  if (m0 < 0 || m0 > 11 || d < 1) return null;
  const last = new Date(Date.UTC(y, m0 + 1, 0, 12)).getUTCDate();
  if (d > last) return null;
  return `${y}-${pad2(m0 + 1)}-${pad2(d)}`;
}

/**
 * One calendar date out of a fragment: "Sep 21", "September 21st, 2026",
 * "9/21", "9/21/2026", "2026-09-21". Returns the month and day too, so a range
 * whose second half omits the month ("September 21-27") can inherit it.
 */
function parseDateToken(fragment: string, defaultMonth0: number | null): { y: number | null; m0: number; d: number } | null {
  const text = fragment.trim().toLowerCase().replace(/(\d)(st|nd|rd|th)\b/g, '$1').replace(/,/g, ' ').replace(/\s+/g, ' ');
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(text);
  if (m) return { y: Number(m[1]), m0: Number(m[2]) - 1, d: Number(m[3]) };
  m = /^(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?$/.exec(text);
  if (m) {
    const y = m[3] ? (m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3])) : null;
    return { y, m0: Number(m[1]) - 1, d: Number(m[2]) };
  }
  m = new RegExp(`^(${MONTH_WORD})\\.? (\\d{1,2})(?: (\\d{4}))?$`).exec(text);
  if (m) return { y: m[3] ? Number(m[3]) : null, m0: MONTH_LOOKUP[m[1]] ?? -1, d: Number(m[2]) };
  m = new RegExp(`^(\\d{1,2}) (${MONTH_WORD})\\.?(?: (\\d{4}))?$`).exec(text);
  if (m) return { y: m[3] ? Number(m[3]) : null, m0: MONTH_LOOKUP[m[2]] ?? -1, d: Number(m[1]) };
  m = /^(\d{1,2})$/.exec(text);
  if (m && defaultMonth0 !== null) return { y: null, m0: defaultMonth0, d: Number(m[1]) };
  return null;
}

/** A date with no year is the most recent past occurrence (today counts as past). */
function resolveYear(token: { y: number | null; m0: number; d: number }, today: string): string | null {
  const [ty, tm, td] = today.split('-').map(Number);
  if (token.y !== null) return ymd(token.y, token.m0, token.d);
  const thisYear = ymd(ty, token.m0, token.d);
  if (!thisYear) return null;
  const isFuture = token.m0 + 1 > tm || (token.m0 + 1 === tm && token.d > td);
  return isFuture ? ymd(ty - 1, token.m0, token.d) : thisYear;
}

const DATE_TOKEN = `(?:\\d{4}-\\d{1,2}-\\d{1,2}|\\d{1,2}\\/\\d{1,2}(?:\\/\\d{2,4})?|${MONTH_WORD}\\.?\\s+\\d{1,2}(?:st|nd|rd|th)?(?:,?\\s+\\d{4})?|\\d{1,2}(?:st|nd|rd|th)?\\s+${MONTH_WORD}\\.?(?:,?\\s+\\d{4})?)`;
const RANGE_JOIN = '(?:\\s*(?:-|–|—|to|through|thru|until|till|and)\\s*)';

function parseTimePhrase(question: string, now: Date, timezone: string): TimeParse | null {
  const today = zonedDateString(now, timezone);
  const [year, month] = today.split('-').map(Number);
  const lower = question.toLowerCase();
  const found = (pattern: RegExp, start: string, end: string): TimeParse | null => {
    const m = pattern.exec(lower);
    return m ? { start, end, phrase: m[0], pattern } : null;
  };
  const thisMonday = mondayOf(today);
  const weekOf = (dateStr: string, phrase: string): TimeParse => {
    const monday = mondayOf(dateStr);
    const sunday = shiftDays(monday, 6);
    return { start: monday, end: sunday > today ? today : sunday, phrase, pattern: /./ };
  };

  // 1. Explicit ranges: "Sep 21 to Sep 27", "September 21-27", "9/21 to 9/27", "2026-09-21 to 2026-09-27".
  let m = new RegExp(`\\b(?:(?:between|from)\\s+)?(${DATE_TOKEN})${RANGE_JOIN}(${DATE_TOKEN}|\\d{1,2}(?:st|nd|rd|th)?(?:,?\\s+\\d{4})?)\\b`, 'i').exec(lower);
  if (m) {
    const first = parseDateToken(m[1], null);
    if (first && first.m0 >= 0) {
      const secondRaw = m[2].replace(/(\d)(st|nd|rd|th)\b/g, '$1');
      let second = parseDateToken(secondRaw, first.m0);
      if (!second) {
        const dayYear = /^(\d{1,2}),?\s+(\d{4})$/.exec(secondRaw.trim());
        if (dayYear) second = { y: Number(dayYear[2]), m0: first.m0, d: Number(dayYear[1]) };
      }
      if (second && second.m0 >= 0) {
        if (first.y === null && second.y !== null) first.y = second.y;
        if (second.y === null && first.y !== null) second.y = first.y;
        const end = resolveYear(second, today);
        let start = first.y !== null ? ymd(first.y, first.m0, first.d) : null;
        if (start === null && end) {
          const [ey] = end.split('-').map(Number);
          start = ymd(ey, first.m0, first.d);
          if (start && start > end) start = ymd(ey - 1, first.m0, first.d);
        }
        if (start && end && start <= end) return { start, end, phrase: m[0], pattern: /./ };
      }
    }
  }

  // 2. "week of Sep 21", "the week of September 21", "week starting 9/21".
  m = new RegExp(`\\b(?:the\\s+)?week\\s+(?:of|starting|beginning|commencing)\\s+(${DATE_TOKEN})`, 'i').exec(lower);
  if (m) {
    const token = parseDateToken(m[1], null);
    const date = token && token.m0 >= 0 ? resolveYear(token, today) : null;
    if (date) return weekOf(date, m[0]);
  }

  // 3. "2 weeks ago", "two weeks ago", "the week before last", "3 days ago", "yesterday", "today".
  m = /\b(\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|a|an)\s+(week|weeks|day|days)\s+ago\b/.exec(lower);
  if (m) {
    const n = /^\d/.test(m[1]) ? Number(m[1]) : NUMBER_WORDS[m[1]];
    if (m[2].startsWith('week')) {
      const monday = shiftDays(thisMonday, -7 * n);
      return { start: monday, end: shiftDays(monday, 6), phrase: m[0], pattern: /./ };
    }
    const day = shiftDays(today, -n);
    return { start: day, end: day, phrase: m[0], pattern: /./ };
  }
  let r = found(/\bthe week before last\b/, shiftDays(thisMonday, -14), shiftDays(thisMonday, -8)); if (r) return r;
  r = found(/\byesterday\b/, shiftDays(today, -1), shiftDays(today, -1)); if (r) return r;
  r = found(/\btoday\b/, today, today); if (r) return r;

  // 4. "last N weeks|days|months".
  m = /\b(?:last|past|previous|trailing)\s+(\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\s+(week|weeks|day|days|month|months)\b/.exec(lower);
  if (m) {
    const n = /^\d/.test(m[1]) ? Number(m[1]) : NUMBER_WORDS[m[1]];
    const unit = m[2];
    if (unit.startsWith('week')) {
      // The current week plus the n-1 before it, as the funnel tool counts weeks.
      return { start: shiftDays(thisMonday, -7 * (n - 1)), end: today, phrase: m[0], pattern: /./ };
    }
    if (unit.startsWith('day')) return { start: shiftDays(today, -n), end: today, phrase: m[0], pattern: /./ };
    const startMonth = month - 1 - n; // zero-based month index, may be negative
    const startDate = new Date(Date.UTC(year, startMonth, 1, 12));
    return { start: `${startDate.getUTCFullYear()}-${pad2(startDate.getUTCMonth() + 1)}-01`, end: today, phrase: m[0], pattern: /./ };
  }

  // 5. Relative weeks, months, quarters, years.
  r = found(/\bthis week\b/, thisMonday, today); if (r) return r;
  r = found(/\blast week\b|\bprevious week\b/, shiftDays(thisMonday, -7), shiftDays(thisMonday, -1)); if (r) return r;
  const thisMonth = monthBounds(year, month - 1);
  r = found(/\bthis month\b|\bmonth to date\b|\bmtd\b/, thisMonth.start, today); if (r) return r;
  const lastMonth = monthBounds(month === 1 ? year - 1 : year, month === 1 ? 11 : month - 2);
  r = found(/\blast month\b|\bprevious month\b/, lastMonth.start, lastMonth.end); if (r) return r;
  const quarterIndex = Math.floor((month - 1) / 3);
  const thisQuarterStart = `${year}-${pad2(quarterIndex * 3 + 1)}-01`;
  r = found(/\bthis quarter\b|\bquarter to date\b|\bqtd\b/, thisQuarterStart, today); if (r) return r;
  const lastQ = quarterIndex === 0 ? { y: year - 1, q: 3 } : { y: year, q: quarterIndex - 1 };
  const lastQEnd = monthBounds(lastQ.y, lastQ.q * 3 + 2).end;
  r = found(/\blast quarter\b|\bprevious quarter\b/, `${lastQ.y}-${pad2(lastQ.q * 3 + 1)}-01`, lastQEnd); if (r) return r;
  m = /\bq([1-4])\s*(\d{4})\b|\b(\d{4})\s*q([1-4])\b/.exec(lower);
  if (m) {
    const q = Number(m[1] ?? m[4]) - 1;
    const y = Number(m[2] ?? m[3]);
    const qEnd = monthBounds(y, q * 3 + 2).end;
    return { start: `${y}-${pad2(q * 3 + 1)}-01`, end: qEnd > today ? today : qEnd, phrase: m[0], pattern: /./ };
  }
  r = found(/\byear to date\b|\bytd\b|\bthis year\b/, `${year}-01-01`, today); if (r) return r;
  r = found(/\blast year\b|\bprevious year\b/, `${year - 1}-01-01`, `${year - 1}-12-31`); if (r) return r;

  // 6. A month name, with an optional year ("in March", "September 2026").
  m = /\b(january|february|march|april|may|june|july|august|september|october|november|december)\b(?:\s+(\d{4}))?/.exec(lower);
  if (m) {
    const idx = MONTH_NAMES.indexOf(m[1]);
    let y = m[2] ? Number(m[2]) : year;
    if (!m[2] && idx >= month - 1) y = year - 1; // the most recent past occurrence
    const b = monthBounds(y, idx);
    return { start: b.start, end: b.end > today ? today : b.end, phrase: m[0], pattern: /./ };
  }
  return null;
}

/**
 * Does the question mention time at all? Used only when no range was parsed,
 * to refuse rather than fall back to the default window.
 */
function timeLikeFragment(question: string): string | undefined {
  const lower = question.toLowerCase();
  const patterns: RegExp[] = [
    /\b\d{4}-\d{1,2}-\d{1,2}\b/,
    /\b\d{1,2}\/\d{1,2}(?:\/\d{2,4})?\b/,
    new RegExp(`\\b${MONTH_WORD}\\b\\.?(?:\\s+\\d{1,2}(?:st|nd|rd|th)?)?(?:,?\\s+\\d{4})?`),
    /\bbetween\b[^.?!]*\band\b/,
    /\b(?:\d+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\s+(?:weeks?|days?|months?|quarters?|years?)\s+ago\b/,
    /\bweeks?\s+(?:of|starting|beginning|ago|before)\b/,
    /\b(?:last|past|previous|this|next)\s+(?:\w+\s+)?(?:week|month|quarter|year|days?|weeks?|months?)\b/,
    /\byesterday\b|\bytd\b|\bqtd\b|\bmtd\b|\bq[1-4]\b/,
  ];
  for (const pattern of patterns) {
    const m = pattern.exec(lower);
    if (m) return m[0].trim();
  }
  return undefined;
}

/**
 * Lifts filters out of a question in plain words: a known person's name, a
 * reporting-line phrase, a known department or cost center value, and a time
 * phrase. Conservative on purpose: an ambiguous or unknown name is left in the
 * question for the intent matcher and never listed back.
 */
export function parseAskScope(question: string, ctx: ParseAskContext): ParsedAskScope {
  const parsed: ParsedAskScope['parsed'] = { people: [], include_reports: false, departments: [] };
  const input: ScopeInput = {};
  let remainder = question.replace(/\s+/g, ' ').trim();
  let unparsedTime: string | undefined;
  try {
    // Time phrases first, so "last 4 weeks" is never read as a name.
    const time = parseTimePhrase(remainder, ctx.now, ctx.timezone);
    if (time) {
      try {
        zonedDayBounds(time.start, ctx.timezone);
        zonedDayBounds(time.end, ctx.timezone);
        input.start_date = time.start;
        input.end_date = time.end;
        parsed.date_range = { start: time.start, end: time.end, phrase: time.phrase };
        remainder = remainder.replace(new RegExp(time.phrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'), ' ').replace(/\s+/g, ' ').trim();
      } catch { unparsedTime = time.phrase; }
    } else {
      unparsedTime = timeLikeFragment(remainder);
    }

    // Departments and cost centers: a known value appearing verbatim.
    const values = new Map<string, string>();
    for (const req of ctx.requisitions) {
      if (req.function) values.set(normalizedText(String(req.function)), String(req.function));
      if (req.cost_center) values.set(normalizedText(req.cost_center), req.cost_center);
    }
    const departments: string[] = [];
    for (const [key, value] of [...values.entries()].sort((a, b) => b[0].length - a[0].length)) {
      if (key.length < 3) continue;
      const pattern = new RegExp(`(?<![a-z0-9])${key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![a-z0-9])`, 'i');
      if (pattern.test(remainder)) {
        departments.push(value);
        remainder = remainder.replace(pattern, ' ').replace(/\s+/g, ' ').trim();
      }
    }
    if (departments.length) {
      // Only one kind at a time, as the resolver requires: functions win.
      const functions = new Set(ctx.requisitions.map(r => normalizedText(String(r.function ?? ''))));
      const asFunctions = departments.filter(d => functions.has(normalizedText(d)));
      const chosen = asFunctions.length ? asFunctions : departments;
      input.departments = [...new Set(chosen)];
      parsed.departments = input.departments;
    }

    // People: spans of 1–3 capitalised tokens, possessive allowed ("Bastian's").
    const people = peopleIndex(ctx.users);
    const spanPattern = /\b([A-Z][\p{L}'’.-]*(?:\s+[A-Z][\p{L}'’.-]*){0,2})\b/gu;
    const hits: Array<{ text: string; entry: PersonEntry; possessive: boolean; index: number }> = [];
    for (const m of remainder.matchAll(spanPattern)) {
      const raw = m[1];
      const words = raw.split(/\s+/);
      // Try the longest span first, then shorter prefixes, so "Bastian Ferraro" beats "Bastian".
      for (let len = words.length; len >= 1; len--) {
        const span = words.slice(0, len).join(' ');
        const possessive = /['’]s$/i.test(span);
        const clean = span.replace(/['’]s$/i, '').replace(/[.,;:!?]+$/, '');
        if (!clean || STOP_WORDS.has(clean.toLowerCase())) continue;
        const matched = matchPeople(clean, people);
        if (matched.length === 1) {
          hits.push({ text: span, entry: matched[0], possessive, index: m.index ?? 0 });
          break;
        }
        if (matched.length > 1) break; // ambiguous: leave it in the question
      }
    }
    const hmIds: string[] = [];
    const recIds: string[] = [];
    for (const hit of hits) {
      const kind = kindOf(hit.entry);
      if (!kind) continue;
      const ids = hit.entry.records.filter(kind === 'hiring_manager' ? isHiringManagerRecord : isRecruiterRecord).map(u => u.user_id);
      if (parsed.people.some(p => p.ids.some(id => ids.includes(id)))) continue;
      parsed.people.push({ text: hit.text, matched_id_kind: kind, ids });
      (kind === 'hiring_manager' ? hmIds : recIds).push(...ids);
      const after = remainder.slice(remainder.indexOf(hit.text) + hit.text.length);
      const reportsPhrase = /^\s*(?:'s|’s)?\s*(?:org(?:anization)?|team|reports|group)\b/i.exec(after);
      if (kind === 'hiring_manager' && (hit.possessive || /^\s*(?:'s|’s)/.test(after)) && reportsPhrase) parsed.include_reports = true;
      if (kind === 'hiring_manager' && !hit.possessive && /^\s+(?:org|team|reports)\b/i.test(after)) parsed.include_reports = true;
      const escaped = hit.text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      remainder = remainder.replace(new RegExp(`${escaped}(?:\\s*(?:'s|’s)?\\s*(?:org(?:anization)?|team|reports|group))?`, 'i'), ' ').replace(/\s+/g, ' ').trim();
    }
    if (hmIds.length) input.hiring_managers = [...new Set(hmIds)];
    if (recIds.length) input.recruiters = [...new Set(recIds)];
    if (parsed.include_reports && input.hiring_managers) input.include_reports = true;
    else parsed.include_reports = false;
    remainder = remainder.replace(/\b(?:for|of|in|by)\s*$/i, '').replace(/\s+/g, ' ').trim();
  } catch {
    return { input: {}, parsed: { people: [], include_reports: false, departments: [] }, remainder: question };
  }
  return unparsedTime ? { input, parsed, remainder, unparsed_time: unparsedTime } : { input, parsed, remainder };
}
