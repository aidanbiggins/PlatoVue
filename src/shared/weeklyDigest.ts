/**
 * The Monday email's content for one member (item 3, slices 3 and 6): what
 * changed last week, the roles needing attention, their top actions and the
 * "weeks in a row" line, as the JSON the email renders. Pure: rows, access,
 * the member's own action states and their earlier digests in; content out.
 * No network, no clock of its own (`asOf` is passed in).
 *
 * Every section is cut to what the member sees in the app:
 *   WEEK          lastCompleteWeek in the organization's timezone (the whole
 *                 call runs under withTimezone(orgTimezone(config))).
 *   WHAT CHANGED  at most 3 lines, word for word from buildWeeklyHiringUpdate's
 *                 narrative over the member's locked filters; each names its
 *                 page and is dropped when that page is closed to them. The
 *                 pages are the ones Ask and the connector already map these
 *                 numbers to (askAccess INTENT_PAGES, mcpAccess TOOL_PAGES).
 *   ROLES         the Open Req attention roles (owner call 2: one "needs
 *                 attention" rule everywhere): the inventory cut to the locked
 *                 filters BEFORE the phone's brief is built, then its rule and
 *                 its cut (attentionRolesSection). Null when Open Req Status is
 *                 closed.
 *   ACTIONS       the open Command Center actions the member owns (matched by
 *                 email to ATS people, as MemberAccessEditor does), or the top
 *                 of their scope when no ATS person has their email; always
 *                 inside the locked filters, in the queue's own order
 *                 (sortActions), Mark done and dismissed ones left out. Null
 *                 when Command Center is closed.
 *   STREAK        weeks in a row the member cleared the actions an email sent
 *                 them (slice 6; see streakWeeks).
 *
 * Names: no candidate name or candidate/application id is ever copied in. Req
 * titles go through redactReqTitle, actions are rebuilt field by field (never
 * spread: application_id and candidate_ids ride on them), and the result goes
 * through checkWeeklyDigestForPII; the builder refuses to store content with
 * violations. Staff names do not appear: actions carry no owner.
 *
 * Locks: `access.lockedFilters` as stored. A hiring manager lock that follows
 * the org chart (hiringManagerScope 'team') needs the chart to widen to the
 * team; unresolved here, it narrows to the leader's own records, never wider
 * (memberAccessRules). A source lock is applied to the rows, as the app's data
 * boundary applies it (applySourceFilter).
 */

// Weeks run Monday to Sunday; this must load before any date-fns week helper
// (a test or a bundle may import this file first).
import '../weekStart';

import { endOfWeek, format, subWeeks } from 'date-fns';
import type { ActionItem, ActionStatus } from '../productivity-dashboard/types/actionTypes';
import type { MetricFilters } from '../productivity-dashboard/types/metrics';
import type { Requisition } from '../productivity-dashboard/types/entities';
import { canOpenPage, hasLockedFilters, LOCKABLE_FILTERS, type MemberAccess } from '../productivity-dashboard/services/memberAccessRules';
import { buildWeeklyHiringUpdate, lastCompleteWeek, type WeeklyHiringUpdatePack } from '../productivity-dashboard/services/weeklyHiringUpdateService';
import { calculateWeeklyTrends } from '../productivity-dashboard/services/metricsEngine';
import { openReqLeadSignal, openReqStageLabel } from '../productivity-dashboard/services/openReqScan';
import { buildOpenReqStatus, type OpenReqStatusBuild } from '../productivity-dashboard/services/openReqBuild';
import { matchesOpenReqDimensions } from '../productivity-dashboard/services/openReqPresentation';
import { attentionRoles, buildPhoneBrief } from '../productivity-dashboard/services/phoneBriefService';
import { attentionRolesSection } from '../productivity-dashboard/services/askAttentionRoles';
import { containsLikelyPersonName, redactReqTitle } from '../productivity-dashboard/services/askFactPackService';
import { interviewStagesRecorded, type InterviewStagesRecorded } from '../productivity-dashboard/services/interviewCalendarService';
import { applySourceFilter } from '../productivity-dashboard/services/sourceFilter';
import { dataWindowCutoff } from '../productivity-dashboard/services/dataWindowService';
import { paceBaseActionId } from '../productivity-dashboard/services/actionStateCache';
import { ownReqNumber } from '../productivity-dashboard/services/reqDisplay';
import { getPathFromTab } from '../productivity-dashboard/routes/routes';
import { rolePath } from '../productivity-dashboard/routes/entityPaths';
import { actionQueueFromRows, actionsInScope } from './actionQueueFromRows';
import { orgTimezone, withTimezone } from './calendarDays';
import type { PreparedOrgRows } from './prepareOrgRows';

export const WEEKLY_DIGEST_VERSION = 'weekly-digest/3';
/** "Their top 3 actions": the email's own cut (the owner's brief for item 3). */
export const DIGEST_TOP_ACTIONS = 3;
/** Weeks of hires the email draws, last week the last bar (the hiring update's weekly series, cut). */
export const DIGEST_HIRES_WEEKS = 8;
/** The streak line shows from this many weeks (owner call 3). */
export const STREAK_LINE_FROM = 2;
/** Every link out of the email carries these, so a visit from it can be counted (slice 7). */
export const DIGEST_LINK_SOURCE = 'weekly_email';

/**
 * Command Center by its own address: '/' is the phone's home below 768px
 * (the email is often read on a phone), '/command-center' is Command Center
 * at every width.
 */
const COMMAND_CENTER_PATH = '/command-center';

const PAGE = {
  commandCenter: 'group:command-center',
  overview: 'diagnose:overview',
  offers: 'diagnose:offers',
  openReqStatus: 'tab:open-req-status',
} as const;

/** The member the email is for: their account id and sign-in email. */
export interface DigestMember {
  user_id: string;
  email: string | null;
}

/** A row of the weekly_digests ledger, as the streak reads it. */
export interface PriorDigest {
  week_start: string;
  status: string;
  sent_action_ids: string[];
  content: unknown;
}

/** The hires bars: complete weeks, oldest first, last week last. */
export interface DigestHiresChart { weeks: Array<{ label: string; hires: number }> }
/** Offers out now beside the highest week-end book in the window; `high` null when there is none to compare. */
export interface DigestOffersChart { live: number; high: number | null; weeks: number }
/** Interviews held by stage, last week and the week before; null = the data records no interview there (never 0). */
export interface DigestActivityChart {
  stages: Array<{ name: string; last: number | null; prior: number | null }>;
  /** Applications received ("applied": the sender refuses any field named for an application). */
  applied: { last: number | null; prior: number | null };
}

interface DigestLineBase {
  /** The page the line comes from, by its name in the app. */
  page: string;
  text: string;
  href: string;
}
export type DigestLine = DigestLineBase & (
  | { key: 'hires'; chart: DigestHiresChart }
  | { key: 'offers'; chart: DigestOffersChart }
  | { key: 'activity'; chart: DigestActivityChart }
);

export interface DigestRole {
  /** The req's own number; null when the ATS or CSV gave none (never its internal id). */
  req_number: string | null;
  req_title: string;
  /** The finding Open Req Status leads with for this role; null when it has none to name. */
  signal: string | null;
  /**
   * The wait behind a stage-aging finding: the median days the people there
   * now have waited, beside the usual days at that stage (Open Req Status's
   * own two numbers). Null for any other finding.
   */
  wait: { stage: string; days: number; usual_days: number } | null;
  /** Weekdays with no recorded stage move, only when that is the finding. */
  idle_days: number | null;
  href: string;
}

export interface DigestAction {
  title: string;
  /** The req's own number; null when it has none or the action has no req. */
  req_number: string | null;
  req_title: string | null;
  /** Their other open actions on the same role: the email lists a role once. */
  more: number;
  /** Why it is waiting: the action's own evidence line (counts and days, no names). */
  reason: string;
  href: string;
}

export interface WeeklyDigestContent {
  version: typeof WEEKLY_DIGEST_VERSION;
  week: { start: string; end: string; label: string };
  timezone: string;
  what_changed: DigestLine[];
  /** Null: Open Req Status is closed to the member. An empty list: no role needs attention. */
  roles: {
    /** `owned`: open roles they are the recruiter or hiring manager of. `scope`: they own none, so every role they can see. */
    basis: 'owned' | 'scope';
    count: number;
    /** The open roles `count` is part of. */
    open: number;
    items: DigestRole[];
    /** Where the rest are listed: Open Req Status, filtered to them when one filter covers their flagged roles. */
    more_href: string;
    /** The same two counts over every role they can see, when that is more than their own. */
    everyone: { count: number; open: number } | null;
  } | null;
  /**
   * Null: Command Center is closed to the member. `owned`: the actions on
   * their own ATS records (possibly none); `scope`: no ATS person has their
   * email, so the top of what they can see.
   */
  actions: { basis: 'owned' | 'scope'; items: DigestAction[] } | null;
  /** `weeks` is stored for next week's count; `line` is null below STREAK_LINE_FROM or with no actions section. */
  streak: { weeks: number; line: string | null };
}

export interface WeeklyDigestResult {
  /** The ledger's week_start: the Monday of the week the email reports on. */
  week_start: string;
  content: WeeklyDigestContent;
  /** The actions this email sends (their ids), for next week's streak. */
  sent_action_ids: string[];
  /** The PII gate's findings; the builder refuses to store content with any. */
  violations: string[];
}

export interface WeeklyDigestOptions {
  /** The app's origin every link is absolute to, e.g. https://app.example.com. */
  baseUrl: string;
  /**
   * The organization the email is for: every link names it (?workspace=), so
   * a member of two workspaces lands in this one, not the one they used last.
   */
  workspace?: string;
  /**
   * Which earlier ledger rows count as an email the member was sent. Default
   * ['sent']; a dry-run backfill passes ['sent', 'draft'] to chain drafts.
   */
  priorStatuses?: readonly string[];
  /** Full names the gate also refuses (e.g. candidate names the caller holds); never required. */
  names?: readonly string[];
}

// ---------------------------------------------------------------------------
// Weeks and links

/** The Monday (yyyy-MM-dd) of the last complete week before `asOf`, on the timezone's dates. */
export function digestWeekStart(asOf: Date, timezone: string | null | undefined): string {
  return withTimezone(timezone || 'UTC', () => format(lastCompleteWeek(asOf).start, 'yyyy-MM-dd'));
}

function digestLink(baseUrl: string, path: string, weekStart: string, workspace?: string): string {
  const url = new URL(path, baseUrl);
  url.searchParams.set('src', DIGEST_LINK_SOURCE);
  url.searchParams.set('wk', weekStart);
  if (workspace) url.searchParams.set('workspace', workspace);
  return url.toString();
}

// ---------------------------------------------------------------------------
// Locks

const ALL_TIME: MetricFilters = { dateRange: { startDate: new Date(0), endDate: new Date(8.64e15) }, useWeighted: false, normalizeByLoad: false };

/**
 * The locked filters forced onto an all-time filter set: memberAccessService's
 * applyFilterLock, copied because that module reads the browser's Supabase
 * client and cannot go into the server bundle.
 */
export function lockedFilters(access: MemberAccess | null | undefined): MetricFilters {
  const lock = access?.lockedFilters;
  if (!hasLockedFilters(lock)) return ALL_TIME;
  const next: MetricFilters = { ...ALL_TIME };
  for (const k of LOCKABLE_FILTERS) {
    const values = lock[k];
    if (values && values.length > 0) next[k] = [...values];
  }
  return next;
}

const listKey = (xs: readonly string[] | undefined) => [...(xs ?? [])].sort().join('\u0001');

function filtersKey(filters: MetricFilters): string {
  return LOCKABLE_FILTERS.map(k => `${k}=${listKey(filters[k] as string[] | undefined)}`).join('|');
}

// ---------------------------------------------------------------------------
// The organization's builds, once per rows, clock, timezone and source lock

interface OrgBuild {
  rows: PreparedOrgRows;
  /** The whole queue, no states applied: what is still open by next Monday is judged against it. */
  queue: ActionItem[];
  openReq: OpenReqStatusBuild;
  reqById: Map<string, Requisition>;
  /** Which stages the data records interviews at, asked before the source filter (as the app asks). */
  stages: InterviewStagesRecorded;
  /** The hiring update per locked filter set. */
  updates: Map<string, WeeklyHiringUpdatePack>;
  /** The week before last week's row per locked filter set. */
  weeksBefore: Map<string, WeekRow | null>;
}

const ORG_BUILDS = new WeakMap<PreparedOrgRows, Map<string, OrgBuild>>();

function orgBuild(orgRows: PreparedOrgRows, asOf: Date, tz: string, sources: string[] | undefined): OrgBuild {
  const key = `${asOf.getTime()}|${tz}|${listKey(sources)}`;
  let builds = ORG_BUILDS.get(orgRows);
  if (!builds) { builds = new Map(); ORG_BUILDS.set(orgRows, builds); }
  const kept = builds.get(key);
  if (kept) return kept;
  const rows = applySourceFilter(orgRows, sources);
  const { config } = orgRows;
  const built: OrgBuild = {
    rows,
    queue: actionQueueFromRows(rows, asOf),
    openReq: buildOpenReqStatus(rows, rows.config, asOf),
    reqById: new Map(rows.requisitions.map(r => [r.req_id, r])),
    stages: interviewStagesRecorded(orgRows.events, {
      countScorecardOnly: config.countScorecardOnlyInterviews ?? true,
      timezone: config.timezone,
      interviewSteps: config.interviewSteps,
      bookedKits: orgRows.bookedKits,
    }),
    updates: new Map(),
    weeksBefore: new Map(),
  };
  builds.set(key, built);
  return built;
}

// ---------------------------------------------------------------------------
// Sections

type WeekRow = ReturnType<typeof calculateWeeklyTrends>[number];

/**
 * The week before last week, as the hiring update counts last week (the same
 * calculateWeeklyTrends row the Overview chart draws). Null when that week
 * starts before the loaded data does: it would undercount.
 */
function weekBefore(build: OrgBuild, key: string, filters: MetricFilters, lastWeekStart: Date, asOf: Date): WeekRow | null {
  const kept = build.weeksBefore.get(key);
  if (kept !== undefined) return kept;
  const { rows } = build;
  const start = subWeeks(lastWeekStart, 1);
  const cutoff = dataWindowCutoff(rows.config.dataWindowDays, asOf);
  const row = cutoff && start < cutoff ? null : calculateWeeklyTrends(rows.candidates, rows.events, rows.requisitions, {
    ...filters, dateRange: { startDate: start, endDate: endOfWeek(start) },
  }, undefined, undefined, {
    now: asOf,
    interviewStages: build.stages,
    countScorecardOnlyInterviews: rows.config.countScorecardOnlyInterviews ?? true,
    timezone: rows.config.timezone,
    bookedKits: rows.bookedKits,
    interviewSteps: rows.config.interviewSteps,
  }).find(t => t.weekStart.getTime() === start.getTime()) ?? null;
  build.weeksBefore.set(key, row);
  return row;
}

/** "15 hires last week, 3 fewer than the week before." No comparison when the week before is not fully loaded. */
function hiresText(weeks: DigestHiresChart['weeks'], last: number): string {
  const count = `${last.toLocaleString('en-US')} ${last === 1 ? 'hire' : 'hires'} last week`;
  if (weeks.length < 2) return `${count}.`;
  const diff = last - weeks[weeks.length - 2].hires;
  if (diff === 0) return `${count}, the same as the week before.`;
  return `${count}, ${Math.abs(diff).toLocaleString('en-US')} ${diff > 0 ? 'more' : 'fewer'} than the week before.`;
}

function whatChanged(build: OrgBuild, filters: MetricFilters, asOf: Date, access: MemberAccess | null, link: (path: string) => string): DigestLine[] {
  const key = filtersKey(filters);
  let update = build.updates.get(key);
  if (!update) {
    const { rows } = build;
    update = buildWeeklyHiringUpdate({
      requisitions: rows.requisitions,
      candidates: rows.candidates,
      events: rows.events,
      users: rows.users,
      config: rows.config,
      filters,
      asOf,
      interviewStages: build.stages,
      bookedKits: rows.bookedKits,
      // No hires ledger on the server: the series start where the loaded
      // window does, as the Command Center's update does until its ledger reads.
      hireHistory: null,
      hiresCompleteFrom: dataWindowCutoff(rows.config.dataWindowDays, asOf),
    });
    build.updates.set(key, update);
  }
  const weeks = update.hires.weekly.slice(-DIGEST_HIRES_WEEKS).map(w => ({ label: w.label, hires: w.hires }));
  const a = update.activity;
  const before = weekBefore(build, key, filters, update.window.lastWeekStart, asOf);
  const lines: Array<DigestLine & { pageId: string }> = [
    { key: 'hires', page: 'Command Center', pageId: PAGE.commandCenter, text: hiresText(weeks, update.hires.lastWeek), href: link(COMMAND_CENTER_PATH), chart: { weeks } },
    { key: 'offers', page: 'Offers', pageId: PAGE.offers, text: update.narrative.offers, href: link(getPathFromTab('offers')), chart: { live: update.offers.liveNow, high: update.offers.maxPriorWeeks, weeks: update.offers.weeksCompared } },
    {
      key: 'activity', page: 'Overview', pageId: PAGE.overview, text: update.narrative.activity, href: link(getPathFromTab('overview')),
      chart: {
        stages: [
          { name: 'Recruiter screens', last: a.recruiterScreens, prior: before?.screens ?? null },
          { name: 'HM screens', last: a.teamScreens, prior: before?.submissions ?? null },
          { name: 'Onsites', last: a.interviews, prior: before?.onsites ?? null },
        ],
        applied: { last: a.applicationsReceived, prior: before?.applicants ?? null },
      },
    },
  ];
  return lines.filter(l => canOpenPage(access, l.pageId)).map(({ pageId: _pageId, ...line }) => line);
}

function rolesSection(build: OrgBuild, filters: MetricFilters, ownIds: ReadonlySet<string>, link: (path: string) => string): NonNullable<WeeklyDigestContent['roles']> {
  const { rows, openReq } = build;
  // The member's roles first, then the phone's brief over them (useEntityBrief's
  // scopeEntityRows), so the rule and the cut apply to what they can see.
  const visible = openReq.inventory.filter(row => matchesOpenReqDimensions(row, filters));
  const briefOf = (list: typeof visible) => buildPhoneBrief({ rows: list, evidenceFor: openReq.pipelineEvidence, config: rows.config, requisitions: rows.requisitions, users: rows.users, owedScorecards: null });
  const recruits = (req: Requisition) => !!req.recruiter_id && ownIds.has(req.recruiter_id);
  const manages = (req: Requisition) => !!req.hiring_manager_id && ownIds.has(req.hiring_manager_id);
  const whole = attentionRolesSection(briefOf(visible));
  const mine = visible.filter(row => recruits(row.req) || manages(row.req));
  const mineBrief = briefOf(mine);
  const mineSection = attentionRolesSection(mineBrief);
  // Owned only when one of theirs is an open role the rule reads (a paused one is not).
  const owned = mineSection.open_roles > 0;
  const inventory = owned ? mine : visible;
  const section = owned ? mineSection : whole;
  // One filter names all their flagged roles when they hold the same seat on each.
  const flagged = owned ? attentionRoles(mineBrief.roles).map(role => role.row.req) : [];
  const seat = flagged.length === 0 ? null
    : flagged.every(recruits) ? { param: 'recruiters', ids: flagged.map(r => r.recruiter_id as string) }
    : flagged.every(manages) ? { param: 'hms', ids: flagged.map(r => r.hiring_manager_id as string) } : null;
  const query = seat ? `?${[...new Set(seat.ids)].map(id => `${seat.param}=${encodeURIComponent(id)}`).join('&')}` : '';
  const rowById = new Map(inventory.map(row => [row.req.req_id, row]));
  return {
    basis: owned ? 'owned' : 'scope',
    count: section.count,
    open: section.open_roles,
    more_href: link(`${getPathFromTab('open-req-status')}${query}`),
    everyone: owned && whole.open_roles > section.open_roles ? { count: whole.count, open: whole.open_roles } : null,
    items: section.top.map(role => {
      const req = build.reqById.get(role.req_id);
      const row = rowById.get(role.req_id);
      const lead = row && openReqLeadSignal(row);
      const aging = lead?.stageAging;
      return {
        req_number: req ? ownReqNumber(req) : null,
        req_title: role.req_title,
        signal: role.signals[0]?.title ?? null,
        wait: aging ? { stage: openReqStageLabel(aging.stage), days: Math.round(aging.medianAge), usual_days: Math.round(aging.usualDays) } : null,
        idle_days: lead?.id === 'no-movement' ? row?.movementBusinessDays ?? null : null,
        href: link(rolePath(role.req_id)),
      };
    }),
  };
}

const isOpen = (action: ActionItem, states: Readonly<Record<string, ActionStatus>>) => {
  const state = states[action.action_id];
  return state !== 'DONE' && state !== 'DISMISSED';
};

/** The member's ATS records: the people with their email (MemberAccessEditor's match). */
export function ownRecordIds(member: DigestMember, users: ReadonlyArray<{ user_id: string; email: string | null }>): Set<string> {
  const email = member.email?.trim().toLowerCase();
  if (!email) return new Set();
  return new Set(users.filter(u => u.email?.trim().toLowerCase() === email).map(u => u.user_id));
}

/**
 * The actions an email sends: the open ones inside the member's filters (the
 * Command Center's cut), theirs when they have ATS records, else the whole
 * scope; the first DIGEST_TOP_ACTIONS in the queue's order, one per role, so
 * one stuck role does not fill the list. `more` counts the others on it.
 */
export function digestActions(
  queue: ActionItem[],
  requisitions: Requisition[],
  filters: MetricFilters,
  ownIds: ReadonlySet<string>,
  states: Readonly<Record<string, ActionStatus>>
): { basis: 'owned' | 'scope'; actions: ActionItem[]; more: Map<string, number> } {
  const open = actionsInScope(queue, requisitions, filters).filter(a => isOpen(a, states));
  const owned = ownIds.size > 0;
  const first = new Map<string, ActionItem>();
  const more = new Map<string, number>();
  for (const a of owned ? open.filter(x => ownIds.has(x.owner_id)) : open) {
    // A team action has no role: it stands alone.
    const key = a.req_id || a.action_id;
    const top = first.get(key);
    if (top) more.set(top.action_id, (more.get(top.action_id) ?? 0) + 1); else first.set(key, a);
  }
  return { basis: owned ? 'owned' : 'scope', actions: [...first.values()].slice(0, DIGEST_TOP_ACTIONS), more };
}

/** An action as the email shows it: whitelisted fields only, so no candidate id rides along. */
function digestAction(action: ActionItem, reqById: Map<string, Requisition>, roleLinks: boolean, more: number, link: (path: string) => string): DigestAction {
  const req = action.req_id ? reqById.get(action.req_id) : undefined;
  const title = req?.req_title ?? action.req_title ?? null;
  return {
    title: action.title,
    req_number: req ? ownReqNumber(req) : null,
    req_title: title ? redactReqTitle(title) : null,
    more,
    reason: action.evidence.short_reason,
    // The role page; Command Center for a team action, or when Open Req Status is closed to them.
    href: link(action.req_id && roleLinks ? rolePath(action.req_id) : COMMAND_CENTER_PATH),
  };
}

// ---------------------------------------------------------------------------
// Streak (slice 6)

/** The key an action is matched on a week later: a pace action's base key (`<id>:<stage>`), else its id. */
function matchKey(actionId: string): string {
  return paceBaseActionId({ action_id: actionId, action_type: actionId.includes(':') ? 'PACE_BEHIND' : 'FEEDBACK_DUE' }) ?? actionId;
}

/**
 * Whether every action an email sent was cleared by the next Monday: marked
 * done, or no longer in the open queue. The queue is the organization's
 * whole queue (no owner, scope or top cut: an action that slid down the list
 * is still open). A pace action is still open while any action on the same
 * req and step is (its id changes with the people waiting; the base key does
 * not), unless the one sent was itself marked done. Dismissed is not done.
 */
export function weekCleared(sentIds: readonly string[], queue: ActionItem[], states: Readonly<Record<string, ActionStatus>>): boolean {
  const stillOpen = new Set(queue.filter(a => states[a.action_id] !== 'DONE').map(a => matchKey(a.action_id)));
  return sentIds.every(id => states[id] === 'DONE' || !stillOpen.has(matchKey(id)));
}

function storedWeeks(content: unknown): number {
  const weeks = (content as { streak?: { weeks?: unknown } } | null)?.streak?.weeks;
  return typeof weeks === 'number' && Number.isInteger(weeks) && weeks > 0 ? weeks : 0;
}

/**
 * Weeks in a row the member cleared their actions, counted at this Monday's
 * build from last week's email alone (a past Monday's queue cannot be rebuilt):
 *   no row for the week before      0 (a missing week resets)
 *   a skipped week (no email)       its carried count and actions (see carryStreak)
 *   that email sent no actions      its count, unchanged (an empty week holds)
 *   every action it sent cleared    its count + 1
 *   otherwise                       0
 */
export function streakWeeks(
  weekStart: string,
  priorDigests: readonly PriorDigest[],
  queue: ActionItem[],
  states: Readonly<Record<string, ActionStatus>>,
  priorStatuses: readonly string[] = ['sent']
): number {
  const previous = format(subWeeks(new Date(`${weekStart}T12:00:00`), 1), 'yyyy-MM-dd');
  const prior = priorDigests.find(d => d.week_start === previous && (priorStatuses.includes(d.status) || d.status === 'skipped'));
  if (!prior) return 0;
  const weeks = storedWeeks(prior.content);
  if (!prior.sent_action_ids?.length) return weeks;
  return weekCleared(prior.sent_action_ids, queue, states) ? weeks + 1 : 0;
}

/**
 * What a skipped week (no email: nothing changed, the PII gate, an unreadable
 * read, opted out) stores so the streak neither grows nor breaks (owner rule:
 * a week with no actions neither adds nor breaks). It carries the week
 * before's count and the actions that email sent, so next Monday checks those
 * same actions. A week before with no usable row carries nothing.
 */
export function carryStreak(
  prior: PriorDigest | undefined,
  priorStatuses: readonly string[] = ['sent']
): { content: { streak: { weeks: number; line: null } }; sent_action_ids: string[] } {
  const usable = prior && (priorStatuses.includes(prior.status) || prior.status === 'skipped');
  return {
    content: { streak: { weeks: usable ? storedWeeks(prior.content) : 0, line: null } },
    sent_action_ids: usable ? [...(prior.sent_action_ids ?? [])] : [],
  };
}

export function streakLine(weeks: number): string | null {
  return weeks >= STREAK_LINE_FROM ? `${weeks} weeks in a row you cleared your actions` : null;
}

// ---------------------------------------------------------------------------
// PII gate

const EMAIL = /[\w.-]+@[\w.-]+\.\w+/g;
// Formatted numbers only (checkFactPackForPII's rule): bare digit runs are counts and ids.
const PHONE = /(?<![\d.])(?:\+?1[-.\s]?)?(?:\(\d{3}\)|\d{3})[-.\s]\d{3}[-.\s]\d{4}(?!\d)/g;
const ID_KEYS = /"(candidate_id|candidate_ids|application_id|ats_candidate_id|candidate_name)"\s*:/g;
const TOKEN_SPLIT = /[^A-Za-z0-9_:.-]+/;

/** Every token of the text, as written and without trailing sentence punctuation. */
function tokensOf(text: string): Set<string> {
  const out = new Set<string>();
  for (const raw of text.split(TOKEN_SPLIT)) {
    if (!raw) continue;
    out.add(raw);
    const trimmed = raw.replace(/[.:]+$/, '');
    if (trimmed) out.add(trimmed);
  }
  return out;
}

const normalWords = (text: string) => ` ${text.toLowerCase().replace(/[^\p{L}\p{N}']+/gu, ' ').trim()} `;

/**
 * The digest's PII gate (checkFactPackForPII's patterns, for this shape):
 * email addresses, phone numbers, candidate id fields, any candidate,
 * application or ATS person id from the rows as a whole token (so `c-1`
 * never matches `c-101`), a person named in a req title or text line, and any
 * full name (two words or more) the caller passes. Empty when clean; each
 * finding is its kind and a count, never the value caught.
 */
export function checkWeeklyDigestForPII(
  content: WeeklyDigestContent,
  rows: { candidates: ReadonlyArray<{ candidate_id: string; ats_candidate_id?: string | null }> },
  names: readonly string[] = []
): string[] {
  const violations: string[] = [];
  const json = JSON.stringify(content);
  // Kinds and counts only: the builder logs and stores these, so they never repeat what they caught.
  const found = (kind: string, n: number) => { if (n > 0) violations.push(`${kind} (${n})`); };
  found('email address', json.match(EMAIL)?.length ?? 0);
  found('phone number', json.match(PHONE)?.length ?? 0);
  found('candidate field', json.match(ID_KEYS)?.length ?? 0);

  const tokens = tokensOf(json);
  const ids = new Set<string>();
  for (const c of rows.candidates) {
    if (c.candidate_id && tokens.has(c.candidate_id)) ids.add(c.candidate_id);
    if (c.ats_candidate_id && tokens.has(c.ats_candidate_id)) ids.add(c.ats_candidate_id);
  }
  found('candidate or application id', ids.size);

  const texts = [
    ...content.what_changed.map(l => l.text),
    ...(content.roles?.items ?? []).flatMap(r => [r.req_title, r.signal ?? '']),
    ...(content.actions?.items ?? []).flatMap(a => [a.title, a.req_title ?? '', a.reason]),
  ];
  found('person name in a title or line', texts.filter(t => containsLikelyPersonName(t)).length);

  const words = normalWords(texts.join(' \u0000 '));
  found('listed name', names.map(n => normalWords(n)).filter(n => n.trim().split(' ').length >= 2 && words.includes(n)).length);
  return violations;
}

// ---------------------------------------------------------------------------
// The digest

/**
 * One member's digest at `asOf`, in the organization's timezone. `orgRows`
 * are prepareOrgRows' output (pay already split off); `access` is the
 * member's access row (null: full access); `states` are the member's own
 * action states (user_action_states); `priorDigests` their earlier ledger
 * rows. The organization's builds are kept per rows object, so the builder
 * pays for the queue and the Open Req build once, not once per member.
 */
export function weeklyDigestFor(
  member: DigestMember,
  orgRows: PreparedOrgRows,
  access: MemberAccess | null,
  states: Readonly<Record<string, ActionStatus>>,
  priorDigests: readonly PriorDigest[],
  asOf: Date,
  options: WeeklyDigestOptions
): WeeklyDigestResult {
  const tz = orgTimezone(orgRows.config);
  return withTimezone(tz, () => {
    const week = lastCompleteWeek(asOf);
    const weekStart = format(week.start, 'yyyy-MM-dd');
    const link = (path: string) => digestLink(options.baseUrl, path, weekStart, options.workspace);
    const filters = lockedFilters(access);
    const build = orgBuild(orgRows, asOf, tz, filters.sources);

    const ccOpen = canOpenPage(access, PAGE.commandCenter);
    const rolesOpen = canOpenPage(access, PAGE.openReqStatus);

    const ownIds = ownRecordIds(member, build.rows.users);
    const picked = ccOpen ? digestActions(build.queue, build.rows.requisitions, filters, ownIds, states) : null;
    const weeks = streakWeeks(weekStart, priorDigests, build.queue, states, options.priorStatuses);

    const content: WeeklyDigestContent = {
      version: WEEKLY_DIGEST_VERSION,
      week: { start: weekStart, end: format(week.end, 'yyyy-MM-dd'), label: `${format(week.start, 'MMM d')} – ${format(week.end, 'MMM d')}` },
      timezone: tz,
      what_changed: whatChanged(build, filters, asOf, access, link),
      roles: rolesOpen ? rolesSection(build, filters, ownIds, link) : null,
      actions: picked ? { basis: picked.basis, items: picked.actions.map(a => digestAction(a, build.reqById, rolesOpen, picked.more.get(a.action_id) ?? 0, link)) } : null,
      streak: { weeks, line: picked ? streakLine(weeks) : null },
    };
    return {
      week_start: weekStart,
      content,
      sent_action_ids: picked ? picked.actions.map(a => a.action_id) : [],
      violations: checkWeeklyDigestForPII(content, orgRows, options.names),
    };
  });
}
