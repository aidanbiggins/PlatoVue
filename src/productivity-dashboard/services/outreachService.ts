/**
 * outreachService — what the stored Juicebox weeks say, for one window and
 * the master filters. Pure; the data is small, so it runs on the main thread.
 *
 * One rule set for every screen that shows outreach:
 *   - Weeks are Monday to Sunday in UTC, keyed by the Monday
 *     (utcWeekStart, shared with the sync). This week is still running: it
 *     is kept apart and never added to totals.
 *   - A week is 'synced' when the week ledger (migration 092) says it was
 *     read, or it holds rows. Without the ledger, only the routine weeks
 *     ending with the last sync's week count as synced. A synced week with
 *     no rows is 0; a week not synced is unknown, never 0.
 *   - A count is compared only with whole counts (outreachWeekCompleteness):
 *     never against a week that is unknown, capped at Juicebox's 100-row
 *     limit (a floor) or read only while it ran.
 *   - Each week is as of its own read. A shown week the last sync did not
 *     read says when it was read (outreachCopy.footer).
 *   - A date range names local calendar days; its weeks are the UTC weeks
 *     holding those days.
 *   - A Juicebox user is a PlatoVue person when their email matches one,
 *     compared lower-case and trimmed; every PlatoVue record with that email
 *     is one person. No matching by name. Everyone else is kept apart as not
 *     matched, or no owner recorded, so every people list adds up.
 *   - An agent's lead counts for the person who approved it or, when no one
 *     did, for the owner of the agent's project (Juicebox's own rule), and
 *     is always marked 'By an agent, no one approving'.
 *   - Outreach has no role: only the date range and the Recruiters filter
 *     narrow it; every other active filter is named as not narrowing it.
 *   - 'n/a' rows carry searches, profiles viewed and exports only.
 */
import { ROUTINE_SYNC_WEEKS, syncWeeks, utcWeekStart } from '../../shared/juiceboxSync';
import { UserRole, type User } from '../types/entities';
import type { MetricFilters } from '../types/metrics';
import type {
  OutreachComparisonGap,
  OutreachCounts,
  OutreachEnrolledBy,
  OutreachIndexedRow,
  OutreachMeasure,
  OutreachPerson,
  OutreachScope,
  OutreachSnapshot,
  OutreachStatus,
  OutreachStatusKind,
  OutreachSummary,
  OutreachWeek,
  OutreachWeekCompleteness,
  OutreachWindow,
} from '../types/outreach';
import type { SourcingActivityRow } from './juiceboxIntegrationService';
import { isPlaceholderRecruiterId, makeActionableRecruiterFilter } from './enrichment/selectors';

/** How long the function holds a sync; one started longer ago than this has stopped. The function's own lease. */
export const SYNC_LEASE_MS = 5 * 60 * 1000;
/** Juicebox's next sign-in is flagged this long before it falls due. */
export const REAUTH_WARNING_MS = 5 * 86400000;

const WEEK_MS = 7 * 86400000;
const ENROLLED_BY: readonly OutreachEnrolledBy[] = ['recruiter', 'agent_approved', 'agent_auto'];

// ---- Words --------------------------------------------------------------------

/** The one vocabulary for outreach, on every screen. */
export const OUTREACH_LABELS = {
  contacted: 'Put into outreach',
  replied: 'Replied',
  interested: 'Positive replies',
  scheduling: 'Scheduling',
  agentAuto: 'By agents, no one approving',
  stillRunning: 'Still in sequences',
  enrolledBy: {
    recruiter: 'By a person',
    agent_approved: 'By an agent, approved',
    agent_auto: 'By an agent, no one approving',
  } as Record<OutreachEnrolledBy, string>,
  notMatched: 'Not matched to a PlatoVue person',
  noOwner: 'No owner recorded',
  why: {
    no_email: 'Juicebox sent no email for this user',
    not_in_platovue: 'No PlatoVue person has this email',
  },
  departed: 'No longer active in Greenhouse',
} as const;

/** The count a measure adds up, lower-case, as it reads inside a sentence ("1,204 replied so far"). */
export const OUTREACH_MEASURE_PHRASE: Record<OutreachMeasure, string> = {
  contacted: 'put into outreach',
  replied: 'replied so far',
  interested: 'positive replies so far',
  scheduling: 'scheduling so far',
  stillRunning: 'still in sequences',
};

export const OUTREACH_MEASURE_LABEL: Record<OutreachMeasure, string> = {
  contacted: OUTREACH_LABELS.contacted,
  replied: OUTREACH_LABELS.replied,
  interested: OUTREACH_LABELS.interested,
  scheduling: OUTREACH_LABELS.scheduling,
  stillRunning: OUTREACH_LABELS.stillRunning,
};

/** "Sep 14": a week by its Monday, read in UTC so no reader's clock moves it. */
export function weekLabel(weekStart: string): string {
  return new Date(`${weekStart}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
}

/** "Sep 28, 2:17 PM", in the reader's time. */
export function asOfLabel(date: Date): string {
  return date.toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

/** "weeks of Aug 31 – Sep 21 (UTC)", or "week of Sep 21 (UTC)"; null for no weeks. */
export function weeksSpanLabel(weekStarts: string[]): string | null {
  if (weekStarts.length === 0) return null;
  const first = weekStarts[0];
  const last = weekStarts[weekStarts.length - 1];
  return first === last ? `week of ${weekLabel(first)} (UTC)` : `weeks of ${weekLabel(first)} – ${weekLabel(last)} (UTC)`;
}

/** "Function", "Function and Level", "Function, Level and Region". */
function listOf(items: string[]): string {
  return items.length <= 1 ? (items[0] ?? '') : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);

// ---- Rows ---------------------------------------------------------------------

/** A stored row's key: one person's week, by how people were put into outreach. */
export function outreachRowId(row: Pick<SourcingActivityRow, 'week_start' | 'recruiter_key' | 'enrolled_by'>): string {
  return `${row.week_start}|${row.recruiter_key}|${row.enrolled_by}`;
}

const isEnrolled = (by: string): by is OutreachEnrolledBy => (ENROLLED_BY as readonly string[]).includes(by);

/** The count a measure reads from a row; 'n/a' rows put no one into outreach. */
export function outreachMeasureOf(row: SourcingActivityRow, measure: OutreachMeasure): number {
  if (!isEnrolled(row.enrolled_by)) return 0;
  switch (measure) {
    case 'contacted': return row.contacted;
    case 'replied': return row.replied;
    case 'interested': return row.interested;
    case 'scheduling': return row.scheduling;
    case 'stillRunning': return row.still_running;
  }
}

export function emptyOutreachCounts(): OutreachCounts {
  return {
    contacted: 0, replied: 0, interested: 0, scheduling: 0, meetingsBooked: 0, stillRunning: 0,
    byEnrolledBy: { recruiter: 0, agent_approved: 0, agent_auto: 0 },
    searches: 0, profilesViewed: 0, exported: 0, rowIds: [],
  };
}

function addRow(counts: OutreachCounts, row: SourcingActivityRow, id: string): void {
  counts.searches += row.searches;
  counts.profilesViewed += row.profiles_viewed;
  counts.exported += row.exported;
  if (isEnrolled(row.enrolled_by)) {
    counts.contacted += row.contacted;
    counts.replied += row.replied;
    counts.interested += row.interested;
    counts.scheduling += row.scheduling;
    counts.meetingsBooked += row.meetings_booked;
    counts.stillRunning += row.still_running;
    counts.byEnrolledBy[row.enrolled_by] += row.contacted;
  }
  counts.rowIds.push(id);
}

function addCounts(into: OutreachCounts, from: OutreachCounts): void {
  into.contacted += from.contacted;
  into.replied += from.replied;
  into.interested += from.interested;
  into.scheduling += from.scheduling;
  into.meetingsBooked += from.meetingsBooked;
  into.stillRunning += from.stillRunning;
  for (const by of ENROLLED_BY) into.byEnrolledBy[by] += from.byEnrolledBy[by];
  into.searches += from.searches;
  into.profilesViewed += from.profilesViewed;
  into.exported += from.exported;
  into.rowIds.push(...from.rowIds);
}

// ---- (a) Status -----------------------------------------------------------------

function statusKind(snapshot: OutreachSnapshot, syncing: boolean): OutreachStatusKind {
  if (!snapshot.available) return 'unavailable';
  const conn = snapshot.connection;
  if ((!conn && !snapshot.connectionError) || (snapshot.rows === null && !snapshot.rowsError)) return 'loading';
  const hasData = (snapshot.rows?.length ?? 0) > 0 || (snapshot.weeks?.length ?? 0) > 0;
  // The last check failed: whatever the connection said before may be out of date.
  if (snapshot.connectionError || !conn) return snapshot.rowsError && snapshot.rows === null ? 'rows_unreadable' : 'status_unreadable';
  if (!conn.connected) return hasData ? 'disconnected' : 'not_connected';
  if (conn.status === 'reauth_required') return 'reauth_required';
  if (conn.status === 'no_analytics') return 'no_analytics';
  if (snapshot.rowsError) return 'rows_unreadable';
  if (!conn.last_synced_at && !hasData) return syncing ? 'first_sync' : 'first_sync_failed';
  return 'ready';
}

/** Where the connection stands, from what the store holds. */
export function outreachStatus(snapshot: OutreachSnapshot, now: Date): OutreachStatus {
  const conn = snapshot.connection;
  const started = conn?.last_sync_started_at ? Date.parse(conn.last_sync_started_at) : null;
  const syncing = started !== null && now.getTime() - started < SYNC_LEASE_MS;
  const reauthDueAt = conn?.connected && conn.reauth_due_at ? new Date(conn.reauth_due_at) : null;
  return {
    kind: statusKind(snapshot, syncing),
    lastSyncedAt: conn?.last_synced_at ? new Date(conn.last_synced_at) : null,
    reauthDueAt,
    reauthSoon: reauthDueAt ? reauthDueAt.getTime() - now.getTime() < REAUTH_WARNING_MS : false,
    syncing,
    stalled: started !== null && !syncing,
    error: snapshot.connectionError ?? snapshot.rowsError ?? conn?.last_sync_error ?? null,
  };
}

// ---- (b) Weeks ------------------------------------------------------------------

interface WeekLedger {
  synced: Set<string>;
  truncated: Set<string>;
  ledger: boolean;
  firstWeek: string | null;
  syncedThrough: string | null;
}

const weekMs = (weekStart: string) => Date.parse(`${weekStart}T00:00:00Z`);
const weekKey = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** When the stored weeks were read: the week ledger, and the connection's last sync as of the rows' read. */
export type OutreachReadTimes = Pick<OutreachSnapshot, 'weeks' | 'connection' | 'rowsSyncedAt'>;

/**
 * A week's counts are final only when it was read after it ended: its
 * ledger row's synced_at or, with no ledger row, the connection's last sync
 * (as of the rows' read) is at or after the Monday that follows it. Read
 * before then, a week is only as far as it had got. No read times, never final.
 */
export function isOutreachWeekFinal(read: OutreachReadTimes | null | undefined, weekStart: string): boolean {
  if (!read) return false;
  const ledgerRow = read.weeks?.find(week => week.week_start === weekStart);
  const readAt = ledgerRow ? ledgerRow.synced_at : (read.rowsSyncedAt ?? read.connection?.last_synced_at ?? null);
  const readMs = readAt ? Date.parse(readAt) : NaN;
  return Number.isFinite(readMs) && readMs >= weekMs(weekStart) + WEEK_MS;
}

/**
 * Whether a week's counts are whole: the one rule every outreach comparison
 * uses (the tiles, the Command Center strip, the weekly reports, the Ask
 * pack). Not synced and capped come before finality: a week never read, or
 * one that passed the 100-row limit, is that however late it was read.
 */
export function outreachWeekCompleteness(
  week: Pick<OutreachWeek, 'weekStart' | 'state' | 'truncated'>,
  read: OutreachReadTimes | null | undefined,
): OutreachWeekCompleteness {
  if (week.state !== 'synced') return 'not_synced';
  if (week.truncated) return 'truncated';
  return isOutreachWeekFinal(read, week.weekStart) ? 'complete' : 'not_final';
}

/**
 * A read the last sync did not make: more than a sync's lease before asOf.
 * One sync stamps the weeks it reads within its lease of its end, so a
 * read older than that is an earlier sync's.
 */
export function readBeforeLastSync(asOf: Date | null, readAt: Date | null): boolean {
  return !!asOf && !!readAt && asOf.getTime() - readAt.getTime() > SYNC_LEASE_MS;
}

/** Which weeks have been read. A week holding rows was read, ledger or not. */
function readWeekLedger(snapshot: OutreachSnapshot): WeekLedger {
  const rows = snapshot.rows ?? [];
  const synced = new Set(rows.map(row => row.week_start));
  const truncated = new Set<string>();
  if (snapshot.weeks) {
    for (const week of snapshot.weeks) {
      synced.add(week.week_start);
      if (week.truncated) truncated.add(week.week_start);
    }
  } else if (snapshot.rows && snapshot.connection?.last_synced_at) {
    // No ledger (092 not applied): only the weeks the last sync is sure to
    // have read, the routine weeks ending with its own, quiet ones included.
    for (const week of syncWeeks(new Date(snapshot.connection.last_synced_at), ROUTINE_SYNC_WEEKS)) synced.add(week.weekStart);
  }
  const ordered = [...synced].sort();
  return { synced, truncated, ledger: snapshot.weeks !== null, firstWeek: ordered[0] ?? null, syncedThrough: ordered[ordered.length - 1] ?? null };
}

/**
 * The window's weeks: the complete UTC weeks it covers, oldest first, and
 * this week apart. A date range counts every week that overlaps it; 'recent'
 * counts the last `count` complete weeks.
 */
export function outreachWindowWeeks(window: OutreachWindow, now: Date): { complete: string[]; current: string | null } {
  const current = utcWeekStart(now);
  const currentMs = weekMs(current);
  if (window.kind === 'recent') {
    const complete: string[] = [];
    for (let i = Math.max(0, Math.floor(window.count)); i >= 1; i--) complete.push(weekKey(currentMs - i * WEEK_MS));
    return { complete, current };
  }
  const { startDate, endDate } = window.dateRange;
  if (!(startDate instanceof Date) || !(endDate instanceof Date) || Number.isNaN(startDate.getTime()) || Number.isNaN(endDate.getTime()) || endDate < startDate) {
    return { complete: [], current: null };
  }
  // The range names local calendar days; its weeks are the ones holding those days.
  const calendarWeek = (d: Date) => weekMs(utcWeekStart(new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()))));
  const firstMs = calendarWeek(startDate);
  const lastMs = calendarWeek(endDate);
  const complete: string[] = [];
  for (let ms = firstMs; ms <= lastMs && ms < currentMs; ms += WEEK_MS) complete.push(weekKey(ms));
  return { complete, current: firstMs <= currentMs && lastMs >= currentMs ? current : null };
}

/** The window's weeks with their state: synced or not, capped or not. Counts come with buildOutreachSummary. */
export function outreachWeeks(window: OutreachWindow, now: Date, snapshot: OutreachSnapshot): { weeks: OutreachWeek[]; currentWeek: OutreachWeek | null } {
  const ledger = readWeekLedger(snapshot);
  const { complete, current } = outreachWindowWeeks(window, now);
  const shape = (weekStart: string, isCurrent: boolean): OutreachWeek => ({
    weekStart,
    state: ledger.synced.has(weekStart) ? 'synced' : 'not_synced',
    current: isCurrent,
    truncated: ledger.truncated.has(weekStart),
    counts: null,
  });
  return { weeks: complete.map(week => shape(week, false)), currentWeek: current ? shape(current, true) : null };
}

// ---- (c) People -----------------------------------------------------------------

type PersonBase = Omit<OutreachPerson, 'totals' | 'lastActiveWeek'>;

export interface OutreachPeopleMatch {
  /** The person a row belongs to. */
  personOf: (row: Pick<SourcingActivityRow, 'recruiter_key'>) => string;
  people: Map<string, PersonBase>;
}

const normEmail = (email: string | null | undefined) => (email ?? '').trim().toLowerCase() || null;

/** PlatoVue records by email (lower-case, trimmed); placeholder records and records with no email are in none. */
function usersByEmailOf(users: User[]): Map<string, User[]> {
  const usersByEmail = new Map<string, User[]>();
  for (const user of users) {
    if (isPlaceholderRecruiterId(user.user_id) || user.recruiter_status === 'placeholder') continue;
    const email = normEmail(user.email);
    if (!email) continue;
    const list = usersByEmail.get(email) ?? [];
    list.push(user);
    usersByEmail.set(email, list);
  }
  return usersByEmail;
}

/**
 * The record a person is known by: an active record before a departed one
 * (the old record of someone re-added in Greenhouse must not name them, key
 * their Productivity row, or carry their selection, since req ownership and
 * team goals sit on the record in use), then their recruiter record, then the
 * lowest id.
 */
function primaryUserIdOf(records: User[], actionable: (id: string) => boolean): string {
  const rank = (u: User) => (actionable(u.user_id) ? 0 : 2) + (u.role === UserRole.Recruiter ? 0 : 1);
  return [...records].sort((a, b) => rank(a) - rank(b) || a.user_id.localeCompare(b.user_id))[0].user_id;
}

export interface SamePersonIds {
  /** The person's id (their primary record) for any of their records; an id with no alias is its own person. */
  personOf(userId: string): string;
  /** Every record of the person a primary id names, the primary included. */
  idsOf(personId: string): readonly string[];
}

/**
 * PlatoVue records that are one person: the rule matchOutreachPeople uses
 * (every record with the same email, placeholders never), with the same
 * primary record, so a row keyed by the person's id is the row their
 * Juicebox outreach lands on. A departed record still belongs to its person.
 */
export function samePersonIdsOf(users: User[]): SamePersonIds {
  const actionable = makeActionableRecruiterFilter(users);
  const primary = new Map<string, string>();
  const records = new Map<string, string[]>();
  for (const matches of usersByEmailOf(users).values()) {
    if (matches.length < 2) continue;
    const personId = primaryUserIdOf(matches, actionable);
    const ids = [...new Set(matches.map(u => u.user_id))].sort();
    for (const id of ids) primary.set(id, personId);
    records.set(personId, ids);
  }
  return {
    personOf: id => primary.get(id) ?? id,
    idsOf: id => records.get(id) ?? [id],
  };
}

/**
 * Juicebox users to PlatoVue people, by email only. Every PlatoVue record
 * with the email is one person (a recruiter record and a hiring-manager
 * record together); placeholder records never match; a person whose every
 * record is departed still matches, flagged. A Juicebox user is read with
 * the email and name of their newest week, so a week the team list missed
 * does not split them.
 */
export function matchOutreachPeople(rows: SourcingActivityRow[], users: User[]): OutreachPeopleMatch {
  const actionable = makeActionableRecruiterFilter(users);
  const usersByEmail = usersByEmailOf(users);

  // Each Juicebox user's newest email and newest name, each from the newest week that sent one.
  const latest = new Map<string, { email: string | null; emailWeek: string; name: string | null; nameWeek: string }>();
  for (const row of rows) {
    if (!row.recruiter_key) continue;
    const seen = latest.get(row.recruiter_key) ?? { email: null, emailWeek: '', name: null, nameWeek: '' };
    const email = normEmail(row.recruiter_email);
    if (email && row.week_start >= seen.emailWeek) { seen.email = email; seen.emailWeek = row.week_start; }
    if (row.recruiter_name && row.week_start >= seen.nameWeek) { seen.name = row.recruiter_name; seen.nameWeek = row.week_start; }
    latest.set(row.recruiter_key, seen);
  }

  const people = new Map<string, PersonBase>();
  const personByKey = new Map<string, string>();
  for (const [recruiterKey, seen] of latest) {
    const matches = seen.email ? usersByEmail.get(seen.email) : undefined;
    if (matches?.length) {
      const key = `person:${seen.email}`;
      personByKey.set(recruiterKey, key);
      if (people.has(key)) continue;
      const ids = matches.map(u => u.user_id).sort();
      const primaryUserId = primaryUserIdOf(matches, actionable);
      const primary = matches.find(u => u.user_id === primaryUserId)!;
      people.set(key, {
        key, kind: 'matched', name: primary.name || null, fallbackLabel: `Juicebox user …${recruiterKey.slice(-4)}`,
        userIds: ids, primaryUserId, departed: !ids.some(id => actionable(id)), why: null, email: seen.email,
      });
    } else {
      const key = `jb:${recruiterKey}`;
      personByKey.set(recruiterKey, key);
      people.set(key, {
        key, kind: 'not_matched', name: seen.name, fallbackLabel: `Juicebox user …${recruiterKey.slice(-4)}`,
        userIds: [], primaryUserId: null, departed: false, why: seen.email ? 'not_in_platovue' : 'no_email', email: seen.email,
      });
    }
  }
  if (rows.some(row => !row.recruiter_key)) {
    people.set('none', {
      key: 'none', kind: 'no_owner', name: null, fallbackLabel: OUTREACH_LABELS.noOwner,
      userIds: [], primaryUserId: null, departed: false, why: null, email: null,
    });
  }
  return { personOf: row => (row.recruiter_key ? personByKey.get(row.recruiter_key) ?? `jb:${row.recruiter_key}` : 'none'), people };
}

// ---- (d) Filter scope -----------------------------------------------------------

/** The master filters Juicebox outreach cannot be narrowed by, with the label each is named by. */
export const OUTREACH_NOT_NARROWED_FILTERS: Array<[keyof MetricFilters, string]> = [
  ['hiringManagerIds', 'Hiring manager'],
  ['functions', 'Function'],
  ['businessUnits', 'Business unit'],
  ['costCenters', 'Cost center'],
  ['jobFamilies', 'Job family'],
  ['levels', 'Level'],
  ['regions', 'Region'],
  ['locationTypes', 'Location type'],
  ['sources', 'Source'],
];

/** Which master filters narrow outreach, and which active ones cannot. `leftOut` is filled by buildOutreachSummary. */
export function outreachFilterScope(filters: MetricFilters | null, window: OutreachWindow): Omit<OutreachScope, 'leftOut'> {
  const narrowedBy: string[] = [];
  if (window.kind === 'range') narrowedBy.push('Date range');
  if (filters?.recruiterIds?.length) narrowedBy.push('Recruiters');
  const notNarrowedBy = filters
    ? OUTREACH_NOT_NARROWED_FILTERS.filter(([key]) => ((filters[key] as unknown[] | undefined)?.length ?? 0) > 0).map(([, label]) => label)
    : [];
  return { narrowedBy, notNarrowedBy };
}

// ---- (e) Summary ----------------------------------------------------------------

export interface OutreachSummaryInput {
  snapshot: OutreachSnapshot;
  window: OutreachWindow;
  /** The master filters, or null for a screen that shows the whole team (Settings). */
  filters: MetricFilters | null;
  /** Every PlatoVue user, departed ones included, so their outreach still matches. */
  users: User[];
  now: Date;
}

const PERSON_ORDER: Record<OutreachPerson['kind'], number> = { matched: 0, not_matched: 1, no_owner: 2 };

export function buildOutreachSummary({ snapshot, window, filters, users, now }: OutreachSummaryInput): OutreachSummary {
  const status = outreachStatus(snapshot, now);
  const ledger = readWeekLedger(snapshot);
  const rows = snapshot.rows ?? [];
  const match = matchOutreachPeople(rows, users);
  const selected = filters?.recruiterIds?.length ? new Set(filters.recruiterIds) : null;
  const inScope = (personKey: string) => {
    if (!selected) return true;
    const person = match.people.get(personKey);
    return person?.kind === 'matched' && person.userIds.some(id => selected.has(id));
  };

  const rowsByWeek = new Map<string, SourcingActivityRow[]>();
  for (const row of rows) {
    const list = rowsByWeek.get(row.week_start) ?? [];
    list.push(row);
    rowsByWeek.set(row.week_start, list);
  }

  // Each week is as of its own read: the ledger's synced_at or, without a
  // ledger row, its rows'.
  const ledgerReadAt = new Map((snapshot.weeks ?? []).map(week => [week.week_start, Date.parse(week.synced_at)]));
  const rowReadAt = (row: SourcingActivityRow): Date | null => {
    const ms = ledgerReadAt.get(row.week_start) ?? Date.parse(row.synced_at);
    return Number.isFinite(ms) ? new Date(ms) : null;
  };

  const { complete, current } = outreachWindowWeeks(window, now);
  const rowIndex = new Map<string, OutreachIndexedRow>();
  const personTotals = new Map<string, { totals: OutreachCounts; lastActiveWeek: string | null }>();
  const leftOut = emptyOutreachCounts();

  const countWeek = (weekStart: string, isCurrent: boolean, index: boolean): OutreachWeek => {
    const truncated = ledger.truncated.has(weekStart);
    if (!ledger.synced.has(weekStart)) return { weekStart, state: 'not_synced', current: isCurrent, truncated, counts: null };
    const counts = emptyOutreachCounts();
    for (const row of rowsByWeek.get(weekStart) ?? []) {
      const id = outreachRowId(row);
      const personKey = match.personOf(row);
      if (!inScope(personKey)) {
        if (index && !isCurrent && match.people.get(personKey)?.kind !== 'matched') addRow(leftOut, row, id);
        continue;
      }
      addRow(counts, row, id);
      if (!index) continue;
      const { kind, name, fallbackLabel, why, departed } = match.people.get(personKey)!;
      rowIndex.set(id, { id, row, personKey, person: { kind, name, fallbackLabel, why, departed }, current: isCurrent, truncated, readAt: rowReadAt(row) });
      if (isCurrent) continue;
      const person = personTotals.get(personKey) ?? { totals: emptyOutreachCounts(), lastActiveWeek: null };
      addRow(person.totals, row, id);
      if (isEnrolled(row.enrolled_by) && row.contacted > 0 && (!person.lastActiveWeek || weekStart > person.lastActiveWeek)) person.lastActiveWeek = weekStart;
      personTotals.set(personKey, person);
    }
    return { weekStart, state: 'synced', current: isCurrent, truncated, counts };
  };

  const weeks = complete.map(week => countWeek(week, false, true));
  const currentWeek = current ? countWeek(current, true, true) : null;

  const synced = weeks.filter(week => week.counts);
  let totals: OutreachCounts | null = null;
  if (synced.length) {
    totals = emptyOutreachCounts();
    for (const week of synced) addCounts(totals, week.counts!);
  }

  // The same number of complete weeks just before, compared only when every
  // week on both sides is complete: a gap would read as a change, and a
  // capped week or one read while it ran is only a floor, so the change
  // could be any size. The window's own weeks are checked first.
  let prior: OutreachCounts | null = null;
  let comparisonGap: OutreachComparisonGap | null = null;
  if (complete.length) {
    const firstMs = weekMs(complete[0]);
    const priorWeeks = complete.map((_, i) => countWeek(weekKey(firstMs - (complete.length - i) * WEEK_MS), false, false));
    const gapOf = (side: OutreachComparisonGap['side'], list: OutreachWeek[]): OutreachComparisonGap | null => {
      for (const week of list) {
        const completeness = outreachWeekCompleteness(week, snapshot);
        if (completeness !== 'complete') return { side, weekStart: week.weekStart, reason: completeness };
      }
      return null;
    };
    comparisonGap = gapOf('window', weeks) ?? gapOf('prior', priorWeeks);
    if (!comparisonGap) {
      prior = emptyOutreachCounts();
      for (const week of priorWeeks) addCounts(prior, week.counts!);
    }
  }

  const people: OutreachPerson[] = [...personTotals.entries()]
    .filter(([, p]) => p.totals.contacted + p.totals.searches + p.totals.profilesViewed + p.totals.exported > 0)
    .map(([key, p]) => ({ ...match.people.get(key)!, totals: p.totals, lastActiveWeek: p.lastActiveWeek }))
    .sort((a, b) => PERSON_ORDER[a.kind] - PERSON_ORDER[b.kind]
      || b.totals.contacted - a.totals.contacted
      || (a.name ?? a.fallbackLabel).localeCompare(b.name ?? b.fallbackLabel));

  const notSynced = weeks.filter(week => week.state === 'not_synced');
  const syncedAts = [
    ...(snapshot.weeks ?? []).map(week => week.synced_at),
    ...rows.map(row => row.synced_at),
  ].filter(Boolean).sort();
  const asOf = status.lastSyncedAt ?? (syncedAts.length ? new Date(syncedAts[syncedAts.length - 1]) : null);

  // A week the last sync did not re-read keeps the replies it had then, so
  // the oldest such shown week is named.
  let oldestRead: OutreachSummary['oldestRead'] = null;
  const weekReadAt = new Map<string, Date>();
  if (asOf) {
    for (const week of currentWeek ? [...weeks, currentWeek] : weeks) {
      if (!week.counts) continue;
      const stamps = ledgerReadAt.has(week.weekStart)
        ? [ledgerReadAt.get(week.weekStart)!]
        : (rowsByWeek.get(week.weekStart) ?? []).map(row => Date.parse(row.synced_at));
      const at = Math.min(...stamps.filter(Number.isFinite));
      if (Number.isFinite(at)) weekReadAt.set(week.weekStart, new Date(at));
      if (!Number.isFinite(at) || !readBeforeLastSync(asOf, new Date(at))) continue;
      if (!oldestRead || at < oldestRead.at.getTime()) oldestRead = { weekStart: week.weekStart, at: new Date(at) };
    }
  }

  return {
    status,
    window,
    weeks,
    currentWeek,
    totals,
    prior,
    comparisonGap,
    people,
    coverage: {
      firstWeek: ledger.firstWeek,
      syncedThrough: ledger.syncedThrough,
      notSyncedWeeks: notSynced.length,
      notSyncedBeforeHistory: notSynced.filter(week => !ledger.firstWeek || week.weekStart < ledger.firstWeek).length,
      truncatedWeeks: weeks.filter(week => week.truncated).length,
      ledger: ledger.ledger,
    },
    scope: { ...outreachFilterScope(filters, window), leftOut: selected ? leftOut : null },
    rowIndex,
    asOf,
    oldestRead,
    weekReadAt,
  };
}

// ---- (f) Sentences --------------------------------------------------------------

export type OutreachTone = 'neutral' | 'warning' | 'danger';
export interface OutreachLine { tone: OutreachTone; text: string }

/** A synced week in the window, so numbers are on screen and coverage matters. */
export function outreachShowsNumbers(summary: OutreachSummary): boolean {
  return summary.weeks.some(week => week.counts) || !!summary.currentWeek?.counts;
}

/**
 * The single table of outreach sentences: where the connection stands (by
 * audience), which weeks are missing or capped, which filters cannot narrow
 * outreach, and the as-of footer. Screens render these; none writes its own.
 */
export const outreachCopy = {
  status(summary: OutreachSummary, audience: { isAdmin: boolean }): OutreachLine | null {
    const { status, coverage, asOf } = summary;
    // The last week read; without the ledger and with no rows, the week of the last sync.
    const stopWeek = coverage.syncedThrough ?? (status.lastSyncedAt ? utcWeekStart(status.lastSyncedAt) : null);
    const stop = stopWeek ? `Outreach stops at the week of ${weekLabel(stopWeek)}.` : 'Nothing has synced yet.';
    const asOfText = asOf ? asOfLabel(asOf) : null;
    switch (status.kind) {
      case 'unavailable':
        return { tone: 'neutral', text: 'Juicebox outreach is not available here.' };
      case 'loading':
        return { tone: 'neutral', text: 'Reading Juicebox outreach…' };
      case 'not_connected':
        return { tone: 'neutral', text: audience.isAdmin ? 'Juicebox is not connected, so there is no outreach to show. Connect it in Settings.' : 'Juicebox is not connected. An organization admin can connect it.' };
      case 'disconnected':
        return { tone: 'warning', text: `Juicebox is disconnected. ${stop}${audience.isAdmin ? ' Connect it again in Settings.' : ''}` };
      case 'first_sync':
        return { tone: 'neutral', text: 'The first Juicebox sync is running. Outreach shows here when it finishes.' };
      case 'first_sync_failed':
        return { tone: 'warning', text: `The first Juicebox sync did not finish, so there is no outreach yet. ${audience.isAdmin ? 'Sync again in Settings.' : 'An organization admin can sync again.'}` };
      case 'reauth_required':
        return { tone: 'warning', text: `Juicebox needs a fresh sign-in. ${stop}${audience.isAdmin ? '' : ' An organization admin can sign in again.'}` };
      case 'no_analytics':
        return { tone: 'warning', text: `The connected Juicebox account cannot read analytics, so outreach is not syncing. ${audience.isAdmin ? 'Sign in with a Juicebox admin, or a teammate with Analytics access.' : 'An organization admin can connect another account.'}` };
      case 'status_unreadable':
        return { tone: 'warning', text: asOfText && outreachShowsNumbers(summary) ? `Could not check the Juicebox connection. Outreach here is as of ${asOfText}.` : 'Could not check the Juicebox connection.' };
      case 'rows_unreadable':
        return summary.rowIndex.size > 0 || outreachShowsNumbers(summary)
          ? { tone: 'warning', text: `Could not refresh the Juicebox weekly numbers. These are as of ${asOfText ?? 'the last read'}.` }
          : { tone: 'danger', text: 'Could not read the Juicebox weekly numbers.' };
      case 'ready':
        return status.stalled
          ? { tone: 'warning', text: `The last Juicebox sync stopped before it finished. Outreach is as of ${asOfText ?? 'the last sync'}.` }
          : null;
    }
  },

  coverage(summary: OutreachSummary): string[] {
    const { notSyncedWeeks: n, notSyncedBeforeHistory: before, firstWeek, truncatedWeeks: capped } = summary.coverage;
    const lines: string[] = [];
    if (n > 0) {
      lines.push(firstWeek && before === n
        ? `Juicebox history starts the week of ${weekLabel(firstWeek)}; ${n} earlier ${plural(n, 'week in this range is', 'weeks in this range are')} not synced, not zero.`
        : `${n} ${plural(n, 'week in this range is', 'weeks in this range are')} not synced, not zero.`);
    }
    if (capped > 0) lines.push(`${capped} of these weeks passed Juicebox's 100-row limit and may be incomplete.`);
    return lines;
  },

  scope(summary: OutreachSummary): string[] {
    const lines: string[] = [];
    const not = summary.scope.notNarrowedBy;
    if (not.length) lines.push(`Juicebox outreach has no role, so ${listOf(not)} ${plural(not.length, 'does', 'do')} not narrow it.`);
    const left = summary.scope.leftOut;
    if (left && left.contacted > 0) {
      lines.push(`${left.contacted.toLocaleString()} put into outreach by Juicebox users PlatoVue cannot match, or with no owner recorded, are left out by the Recruiters filter.`);
    }
    return lines;
  },

  /**
   * "Juicebox · as of Sep 28, 2:17 PM" for a healthy connection. When a shown
   * week was last read before that, its replies are as of that read, and
   * the footer names it: replies are never current as of a newer sync.
   */
  footer(summary: OutreachSummary): string | null {
    if (!summary.asOf) return null;
    const older = summary.oldestRead;
    const replies = older ? ` · ${outreachCopy.olderRead(older)}` : '';
    return `Juicebox · as of ${asOfLabel(summary.asOf)}${replies}${summary.status.syncing ? ' · syncing now' : ''}`;
  },

  /** "replies for the week of Sep 14 as of Sep 21, 9:00 AM": a shown week the last sync did not read, as of its own read. */
  olderRead(read: { weekStart: string; at: Date }): string {
    return `replies for the week of ${weekLabel(read.weekStart)} as of ${asOfLabel(read.at)}`;
  },

  /** Why the window's total is not compared with the weeks before; null when it is, or there is no total. */
  comparison(summary: OutreachSummary): string | null {
    const gap = summary.comparisonGap;
    if (!gap || !summary.totals) return null;
    const n = summary.weeks.length;
    const week = `the week of ${weekLabel(gap.weekStart)}`;
    const why = gap.reason === 'truncated'
      ? `${week} passed Juicebox's 100-row limit, so its count is only a floor`
      : gap.reason === 'not_final' ? `${week} was read only while it ran` : `${week} is not synced`;
    return `Not compared with the ${n} ${plural(n, 'week', 'weeks')} before: ${why}.`;
  },

  /** "weeks of Aug 31 – Sep 21 (UTC)" for the window's complete weeks. */
  period(summary: OutreachSummary): string | null {
    return weeksSpanLabel(summary.weeks.map(week => week.weekStart));
  },
};
