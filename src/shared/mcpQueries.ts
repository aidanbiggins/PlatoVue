/**
 * The MCP server's filtered computations (docs/mcp-filters-plan-2026-10-09.md
 * §3, §6): the scoped fact pack behind the existing tools, the weekly funnel
 * and the requisition table. Every number comes from the service the
 * dashboard uses for the same figure, over the rows of one organization's
 * snapshot, so a count here equals the count on screen for the same filters.
 *
 * Pure: no React, no network, no clock of its own (`now` is passed in). The
 * server wraps the synchronous calls in `withTimezone` so week and day
 * boundaries fall in the organization's timezone (§5).
 *
 * People are ids and anonymized labels here; the server overlays names when
 * the organization allows it. Candidate identifiers never leave: the rows
 * carry ids only, and nothing below copies them into a result.
 */

import { eachWeekOfInterval, endOfWeek, format, startOfWeek, subWeeks } from 'date-fns';
import { CanonicalStage, RequisitionStatus } from '../productivity-dashboard/types/entities';
import type { Candidate, Event, Requisition, User } from '../productivity-dashboard/types/entities';
import type { DashboardConfig } from '../productivity-dashboard/types/config';
import type { DateRange, MetricFilters } from '../productivity-dashboard/types/metrics';
import type { AskFactPack } from '../productivity-dashboard/types/askTypes';
import { ReqHealthStatus } from '../productivity-dashboard/types/dataHygieneTypes';
import { buildSimpleFactPack, checkFactPackForPII } from '../productivity-dashboard/services/askFactPackService';
import { calculateHMFrictionMetrics } from '../productivity-dashboard/services/complexityScoring';
import { calculateDataHealth } from '../productivity-dashboard/services/dataQuality';
import { calculateWeeklyTrends, candidateMatchesMetricFilters, reqMatchesMetricFilters } from '../productivity-dashboard/services/metricsEngine';
import { bookedKitsOf, interviewStagesRecorded } from '../productivity-dashboard/services/interviewCalendarService';
import { offerOutcomeOf } from '../productivity-dashboard/services/offerAnalysisService';
import { startDayOf } from '../productivity-dashboard/services/startDay';
import { openReqManagerIds } from '../productivity-dashboard/services/openReqStatusService';
import { buildOpenReqStatus } from '../productivity-dashboard/services/openReqBuild';
import { pipelineStageSignal } from '../productivity-dashboard/services/openReqPipelineEvidence';
import { pipelineNotAssessed } from '../productivity-dashboard/services/openReqPipelineHealth';
import { PIPELINE_STAGES, pipelineStage } from '../productivity-dashboard/services/openReqStageVisibility';
import { assessAllReqHealth } from '../productivity-dashboard/services/reqHealthService';
import type { PayLookup, ReqBand } from './payRows';
import { calendarDays } from './calendarDays';
import { isOutstandingOffer } from '../productivity-dashboard/services/outstandingOffersService';
import { getNormalizedSource, isEffectiveHire } from '../productivity-dashboard/services/enrichment/selectors';
import type { ActionItem } from '../productivity-dashboard/types/actionTypes';
import { actionQueueFromRows, actionsInScope } from './actionQueueFromRows';

/** What the resolver produces (src/shared/mcpScope.ts ResolvedScope satisfies this structurally). */
export interface ScopeLike {
  filters: MetricFilters;
  /** When req_ids was given: the rows are cut to these requisitions before anything else. */
  reqIds: Set<string> | null;
  hiringManagerIds: string[];
  recruiterIds: string[];
  showPeopleNames: boolean;
  timezone: string;
}

export interface QueryRows {
  requisitions: Requisition[];
  candidates: Candidate[];
  events: Event[];
  users: User[];
  config: DashboardConfig;
  /** prepareOrgRows' kits ever booked (review queues included); absent, the rows' own events are asked. */
  bookedKits?: ReadonlySet<string>;
}

export const NO_DEPARTMENT = 'No department recorded';

// ---------------------------------------------------------------------------
// Scope

/**
 * The requisition cut, exactly as pipelineReviewService.scopedRows does it:
 * reqs, candidates and events whose req is in the set. Dimension and date
 * filters are not applied here; every service below takes `scope.filters`.
 */
export function scopeRows(rows: QueryRows, scope: Pick<ScopeLike, 'reqIds'>): QueryRows {
  if (!scope.reqIds) return rows;
  const ids = scope.reqIds;
  return {
    ...rows,
    requisitions: rows.requisitions.filter(req => ids.has(req.req_id)),
    candidates: rows.candidates.filter(candidate => ids.has(candidate.req_id)),
    events: rows.events.filter(event => ids.has(event.req_id)),
  };
}

// ---------------------------------------------------------------------------
// The scoped fact pack

export interface FilteredPackOptions {
  orgId: string;
  orgName: string;
  now: Date;
  /** The dashboard preset the date range came from, for deep links ('90', '365', or none for a custom range). */
  dateRangePreset?: string;
}

/**
 * The organization's queue per rows, clock and timezone (day counts follow
 * withTimezone's TZ): a warm snapshot answers many filtered calls with one build.
 */
const QUEUE_CACHE = new WeakMap<Event[], { requisitions: Requisition[]; config: DashboardConfig; asOfMs: number; tz: string; queue: ActionItem[] }>();
const activeTimezone = (): string => (typeof process !== 'undefined' && process.env ? process.env.TZ ?? '' : '');

/**
 * The Command Center's action queue for the organization (no done states:
 * those are each member's own), cut to the requisitions in scope the way the
 * Command Center cuts it. Built over every row, never the req_ids cut, so
 * pace keeps the organization's own hires as its yardstick. A failure leaves
 * the pack's actions section unavailable, never a wrong zero.
 */
function scopedActionQueue(rows: QueryRows, scopedRequisitions: Requisition[], filters: MetricFilters, now: Date): ActionItem[] | undefined {
  let queue: ActionItem[];
  const tz = activeTimezone();
  const kept = QUEUE_CACHE.get(rows.events);
  if (kept && kept.requisitions === rows.requisitions && kept.config === rows.config && kept.asOfMs === now.getTime() && kept.tz === tz) {
    queue = kept.queue;
  } else {
    try {
      queue = actionQueueFromRows(rows, now);
    } catch (err) {
      console.error('[mcpQueries] action queue failed:', err instanceof Error ? err.message : err);
      return undefined;
    }
    QUEUE_CACHE.set(rows.events, { requisitions: rows.requisitions, config: rows.config, asOfMs: now.getTime(), tz, queue });
  }
  return actionsInScope(queue, scopedRequisitions, filters);
}

/**
 * The Ask fact pack over the scoped rows with the resolved filters. The pack
 * applies recruiter, hiring manager (reqs via openReqManagerIds), function,
 * business unit, cost center and region filters itself through
 * reqMatchesMetricFilters / candidateMatchesMetricFilters; nothing is
 * pre-filtered here except the req_ids cut. The action queue is the
 * organization's, cut to the requisitions in scope (scopedActionQueue).
 */
export function filteredPack(rows: QueryRows, scope: ScopeLike, options: FilteredPackOptions): { pack: AskFactPack; violations: string[] } {
  const scoped = scopeRows(rows, scope);
  const { requisitions, candidates, events, users, config } = scoped;
  const filters: MetricFilters = { ...scope.filters, useWeighted: false, normalizeByLoad: false };
  const actionQueue = scopedActionQueue(rows, requisitions, filters, options.now);
  // Interviews held by the org's rule; the kits ever booked come from every
  // event, not the req cut (a kit booked on another req is still booked).
  const hmFriction = calculateHMFrictionMetrics(requisitions, events, users, filters, config, candidates, {
    bookedKits: rows.bookedKits ?? bookedKitsOf(rows.events),
    asOf: options.now,
  });
  const dataHealth = calculateDataHealth(requisitions, candidates, events, users, config);
  const pack = buildSimpleFactPack({
    requisitions,
    candidates,
    events,
    users,
    aiEnabled: false,
    dataHealthScore: dataHealth.overallHealthScore,
    orgId: options.orgId,
    orgName: options.orgName,
    hmFriction,
    stageMapping: config.stageMapping,
    slaPolicies: config.slaPolicies,
    actionQueue,
    filters: {
      dateRange: filters.dateRange,
      dateRangePreset: options.dateRangePreset,
      recruiterIds: filters.recruiterIds,
      hiringManagerIds: filters.hiringManagerIds,
      functions: filters.functions,
      businessUnits: filters.businessUnits,
      costCenters: filters.costCenters,
      regions: filters.regions,
    },
    now: options.now,
  });
  return { pack, violations: checkFactPackForPII(pack) };
}

// ---------------------------------------------------------------------------
// Weekly funnel

export type FunnelGroupBy = 'none' | 'hiring_manager' | 'department';

export interface FunnelWeekRow {
  /** Monday, as a calendar date in the computation's timezone. */
  week_start: string;
  /** Sunday, likewise. */
  week_end: string;
  /** True for the week that contains `now`. */
  partial: boolean;
  recruiter_screens: number;
  hm_screens: number;
  onsites: number;
  /** Interviews HELD that week by the Interview Calendar rule (calculateWeeklyTrends' held series); null when the data records no interview at the stage. */
  recruiter_screens_held: number | null;
  hm_screens_held: number | null;
  onsites_held: number | null;
  offers_extended: number;
  offers_accepted: number;
  starts: number;
}

export interface FunnelGroup {
  /** 'hiring_manager': the gh-hm id; 'department': the function value or NO_DEPARTMENT. */
  key: string;
  /** Same as key: the server overlays a name when the organization allows it. */
  label_id: string;
  rows: FunnelWeekRow[];
}

export interface FunnelWeeklyResult {
  weeks: FunnelWeekRow[];
  groups?: FunnelGroup[];
  definitions: typeof funnelDefinitions;
  window: { start: string; end: string; weeks: number };
}

export interface FunnelWeeklyOptions {
  weeks?: number;
  /**
   * The caller's dates (the zoned day bounds resolveScope made from start_date
   * and end_date). When given they choose the weeks and `weeks` is ignored.
   */
  range?: DateRange;
  groupBy?: FunnelGroupBy;
  now: Date;
}

const dateKey = (d: Date) => format(d, 'yyyy-MM-dd');

/**
 * The funnel's window. Without dates: the window pipelineReviewService.windowFilter
 * uses, the last `weeks` Monday-start weeks up to now. With dates: the Monday
 * weeks that cover the range, counted back from its end (the end's week runs
 * to Sunday, never past now). `weeks` is 0 when the range starts after now.
 */
export function funnelWindow(options: Pick<FunnelWeeklyOptions, 'weeks' | 'range' | 'now'>): { startDate: Date; endDate: Date; weeks: number } {
  const { now, range } = options;
  if (range) {
    const startDate = startOfWeek(range.startDate);
    const endDate = new Date(Math.min(endOfWeek(range.endDate).getTime(), now.getTime()));
    if (startDate.getTime() > endDate.getTime()) return { startDate, endDate, weeks: 0 };
    return { startDate, endDate, weeks: eachWeekOfInterval({ start: startDate, end: endDate }).length };
  }
  const weeks = Math.max(1, Math.min(104, Math.floor(options.weeks ?? 6)));
  return { startDate: startOfWeek(subWeeks(now, weeks - 1)), endDate: now, weeks };
}

function funnelFilters(scope: ScopeLike, window: { startDate: Date; endDate: Date }): MetricFilters {
  return {
    ...scope.filters,
    dateRange: { startDate: window.startDate, endDate: window.endDate },
    useWeighted: false,
    normalizeByLoad: false,
  };
}

function funnelRows(rows: QueryRows, filter: MetricFilters, allEvents: Event[], now: Date): FunnelWeekRow[] {
  // The held rule's switch (docs/scorecard-only-interviews-2026-10-10.md): a
  // stored config with the key unset means on, as every other reader takes it.
  const countScorecardOnly = rows.config.countScorecardOnlyInterviews ?? true;
  const timezone = rows.config.timezone;
  const interviewSteps = rows.config.interviewSteps;
  // Kits ever booked, asked of every event (the never-booked rule), not the scoped rows.
  const bookedKits = rows.bookedKits ?? bookedKitsOf(allEvents);
  const trends = calculateWeeklyTrends(rows.candidates, rows.events, rows.requisitions, filter, undefined, undefined, {
    interviewStages: interviewStagesRecorded(allEvents, { countScorecardOnly, timezone, interviewSteps, bookedKits }),
    now,
    countScorecardOnlyInterviews: countScorecardOnly,
    timezone,
    interviewSteps,
    bookedKits,
  });
  // offers_accepted and starts are not WeeklyTrend fields; bucket them over the
  // same candidate cohort calculateWeeklyTrends uses (candidateMatchesFilters
  // against the candidate's own req), by the same Monday week.
  const reqById = new Map(rows.requisitions.map(r => [r.req_id, r]));
  const accepted = new Map<number, number>();
  const starts = new Map<number, number>();
  const bump = (map: Map<number, number>, at: Date | null | undefined) => {
    if (!at || !Number.isFinite(at.getTime())) return;
    const wk = startOfWeek(at).getTime();
    map.set(wk, (map.get(wk) || 0) + 1);
  };
  for (const c of rows.candidates) {
    if (!candidateMatchesMetricFilters(c, reqById.get(c.req_id), filter)) continue;
    const fate = offerOutcomeOf(c);
    if (fate.outcome === 'accepted') bump(accepted, fate.resolvedAt);
    bump(starts, startDayOf(c.planned_start_at));
  }
  const currentWeek = startOfWeek(now).getTime();
  return trends.map(trend => {
    const wk = startOfWeek(trend.weekStart).getTime();
    return {
      week_start: dateKey(trend.weekStart),
      week_end: dateKey(endOfWeek(trend.weekStart)),
      partial: wk === currentWeek,
      recruiter_screens: trend.screensEntered,
      hm_screens: trend.submissionsEntered,
      onsites: trend.onsitesEntered,
      recruiter_screens_held: trend.screens,
      hm_screens_held: trend.submissions,
      onsites_held: trend.onsites,
      offers_extended: trend.offers,
      offers_accepted: accepted.get(wk) || 0,
      starts: starts.get(wk) || 0,
    };
  });
}

/**
 * One row per Monday–Sunday week: candidates entering SCREEN, HM_SCREEN and
 * ONSITE that week (calculateWeeklyTrends' entered series), the interviews
 * held at those stages (its held series, the Interview Calendar rule), offers
 * extended, offers accepted (offerOutcomeOf, by its resolved date) and
 * planned starts.
 * `group_by` runs the same computation per hiring manager (a role with two
 * managers appears under both) or per department (`function`).
 */
export function funnelWeekly(rows: QueryRows, scope: ScopeLike, options: FunnelWeeklyOptions): FunnelWeeklyResult {
  const window = funnelWindow(options);
  const weeks = window.weeks;
  const groupBy = options.groupBy ?? 'none';
  const scoped = scopeRows(rows, scope);
  const filter = funnelFilters(scope, window);
  const result: FunnelWeeklyResult = {
    weeks: weeks > 0 ? funnelRows(scoped, filter, rows.events, options.now) : [],
    definitions: funnelDefinitions,
    window: { start: dateKey(filter.dateRange.startDate), end: dateKey(filter.dateRange.endDate), weeks },
  };
  if (groupBy === 'none' || weeks === 0) return result;

  const inScope = scoped.requisitions.filter(req => reqMatchesMetricFilters(req, filter));
  const groups = new Map<string, Set<string>>();
  for (const req of inScope) {
    const keys = groupBy === 'hiring_manager'
      ? openReqManagerIds(req).ids.filter(id => scope.hiringManagerIds.length === 0 || scope.hiringManagerIds.includes(id))
      : [req.function ? String(req.function) : NO_DEPARTMENT];
    for (const key of keys) {
      const set = groups.get(key) || new Set<string>();
      set.add(req.req_id);
      groups.set(key, set);
    }
  }
  result.groups = [...groups.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, reqIds]) => ({
      key,
      label_id: key,
      // Each group is its own requisition cut over the already-scoped rows; the
      // held-interview option still reads the whole organization's events.
      rows: funnelRows(scopeRows(scoped, { reqIds }), filter, rows.events, options.now),
    }));
  return result;
}

// ---------------------------------------------------------------------------
// Requisition table

export type ReqStatusFilter = 'open' | 'closed' | 'all';
export type ReqSort = 'days_open' | 'last_activity';
export type ReqRisk = 'stalled' | 'zombie' | 'at_risk' | 'pipeline_gap';

export interface ReqRow {
  req_id: string;
  /** The Greenhouse job id when the row came from Greenhouse; null otherwise. */
  gh_job_id: string | null;
  /** The company-facing number (JR…) when the tenant maps one. */
  req_number: string | null;
  title: string;
  status: RequisitionStatus;
  /** The Open Req Status page's read of the row: Paused, Needs attention, No detected issues, Unable to assess; null for closed roles. */
  condition: string | null;
  hiring_manager_ids: string[];
  recruiter_id: string;
  department: string | null;
  cost_center: string | null;
  business_unit: string | null;
  location: { city: string | null; region: string | null; type: string | null };
  opened_at: string | null;
  closed_at: string | null;
  days_open: number | null;
  last_activity_at: string | null;
  /** Active applications by the Open Req Status page's stage columns, label → count. */
  candidates_by_stage: Record<string, number>;
  candidates_active: number;
  offers_out: number;
  hires: number;
  /** Counts by normalized source category. */
  source_mix: Record<string, number>;
  /** When the category is Agency: counts by the agency's own name (raw source). */
  agencies: Record<string, number>;
  risk: ReqRisk[];
  openings_remaining: number | null;
  /** The req's pay band, present only when the caller may see pay and pay was asked for; null = no band recorded. */
  pay_band?: ReqBand | null;
}

export interface ReqTableOptions {
  status?: ReqStatusFilter;
  sort?: ReqSort;
  now: Date;
  /** Pay, for a caller who may see it (server/mcpAccess.mjs maySeePay). Left out, rows carry no pay field at all. */
  pay?: PayLookup;
}

const iso = (d: Date | null | undefined) => (d && Number.isFinite(d.getTime()) ? d.toISOString() : null);
const dateOnly = (d: Date | null | undefined) => (d && Number.isFinite(d.getTime()) ? format(d, 'yyyy-MM-dd') : null);

function statusMatches(req: Requisition, status: ReqStatusFilter): boolean {
  if (status === 'all') return true;
  // "Open" is what the Open Req Status page lists: open roles and paused ones.
  const open = req.status === RequisitionStatus.Open || req.status === RequisitionStatus.OnHold;
  return status === 'open' ? open : !open;
}

/**
 * One row per requisition in scope. Open and paused roles read their stage
 * counts, condition, remaining openings and pipeline gap from the Open Req
 * Status build (buildOpenReqStatus); closed roles are not in that build, so
 * their stage counts come from the applications' current stages and they
 * carry no condition or gap. Health (days open, last activity, stalled /
 * zombie / at risk) is assessAllReqHealth; offers out is isOutstandingOffer;
 * hires is isEffectiveHire; the source mix is getNormalizedSource with the
 * agency's own name kept when the category is Agency.
 */
export function reqTable(rows: QueryRows, scope: ScopeLike, options: ReqTableOptions): ReqRow[] {
  const status = options.status ?? 'open';
  const sort = options.sort ?? 'days_open';
  const scoped = scopeRows(rows, scope);
  const filter: MetricFilters = { ...scope.filters, useWeighted: false, normalizeByLoad: false };
  const config = scoped.config;
  const chosen = scoped.requisitions.filter(req => reqMatchesMetricFilters(req, filter) && statusMatches(req, status));
  if (chosen.length === 0) return [];

  const build = buildOpenReqStatus(scoped, config, options.now);
  const inventoryByReq = new Map(build.inventory.map(row => [row.req.req_id, row]));
  const health = new Map(assessAllReqHealth(scoped.requisitions, scoped.candidates, scoped.events, undefined, options.now).map(h => [h.reqId, h]));
  const candidatesByReq = new Map<string, Candidate[]>();
  for (const c of scoped.candidates) {
    const list = candidatesByReq.get(c.req_id);
    if (list) list.push(c); else candidatesByReq.set(c.req_id, [c]);
  }
  const stageLabel = new Map<string, string>(PIPELINE_STAGES.map(stage => [stage.key, stage.label]));

  const out: ReqRow[] = chosen.map(req => {
    const inventory = inventoryByReq.get(req.req_id);
    const h = health.get(req.req_id);
    const applications = candidatesByReq.get(req.req_id) || [];
    const active = applications.filter(c => c.disposition === 'Active');

    const byStage: Record<string, number> = {};
    if (inventory) {
      // The inventory keeps the ATS's own stage names beside their canonical
      // stage; the page shows the canonical column labels, so the counts roll
      // up to those (several raw names can share one column).
      for (const stage of inventory.stages) {
        if (stage.count <= 0) continue;
        const label = stageLabel.get(stage.canonical) ?? (stage.canonical === 'Other' ? 'Unmapped' : stage.name);
        byStage[label] = (byStage[label] || 0) + stage.count;
      }
    } else {
      for (const c of active) {
        const stage = pipelineStage(c.current_stage, config);
        const label = stage === 'Other' ? 'Unmapped' : stageLabel.get(stage) || stage;
        byStage[label] = (byStage[label] || 0) + 1;
      }
    }

    const sourceMix: Record<string, number> = {};
    const agencies: Record<string, number> = {};
    for (const c of applications) {
      const category = getNormalizedSource(c);
      sourceMix[category] = (sourceMix[category] || 0) + 1;
      if (category === 'Agency') {
        const name = (c.raw_source || (typeof c.source === 'string' ? c.source : '') || 'Agency (unnamed)').trim() || 'Agency (unnamed)';
        agencies[name] = (agencies[name] || 0) + 1;
      }
    }

    const risk: ReqRisk[] = [];
    if (h?.status === ReqHealthStatus.STALLED) risk.push('stalled');
    if (h?.status === ReqHealthStatus.ZOMBIE) risk.push('zombie');
    if (h?.status === ReqHealthStatus.AT_RISK) risk.push('at_risk');
    if (inventory) {
      // The Open Req Status page's own mark: an empty stage with fewer than
      // one person expected from the stage before it (pipelineStageSignal),
      // judged only for roles the coverage rule assesses.
      const evidence = build.pipelineEvidence(inventory);
      const assessGaps = !pipelineNotAssessed(inventory.remaining, inventory.condition === 'Paused');
      if (evidence.stages.some((_, index) => pipelineStageSignal(evidence.stages, index, assessGaps).gap)) risk.push('pipeline_gap');
    }

    const ghMatch = /^gh-job-(\d+)$/.exec(req.req_id);
    const rawGh = req.raw_data && typeof req.raw_data.gh_job_id !== 'undefined' && req.raw_data.gh_job_id !== null ? String(req.raw_data.gh_job_id) : null;
    const lastActivity = h?.lastActivityDate ?? inventory?.lastActivity?.at ?? null;

    return {
      req_id: req.req_id,
      gh_job_id: rawGh ?? (ghMatch ? ghMatch[1] : null),
      req_number: req.req_number ?? null,
      title: req.req_title,
      status: req.status,
      condition: inventory?.condition ?? null,
      hiring_manager_ids: openReqManagerIds(req).ids,
      recruiter_id: req.recruiter_id,
      department: req.function ? String(req.function) : null,
      cost_center: req.cost_center ?? null,
      business_unit: req.business_unit ?? null,
      location: { city: req.location_city ?? null, region: req.location_region ? String(req.location_region) : null, type: req.location_type ? String(req.location_type) : null },
      opened_at: dateOnly(req.opened_at),
      closed_at: dateOnly(req.closed_at),
      days_open: h?.daysOpen ?? (req.opened_at ? calendarDays(req.closed_at ?? options.now, req.opened_at) : null),
      last_activity_at: iso(lastActivity),
      candidates_by_stage: byStage,
      candidates_active: active.length,
      offers_out: applications.filter(isOutstandingOffer).length,
      hires: applications.filter(isEffectiveHire).length,
      source_mix: sourceMix,
      agencies,
      risk,
      openings_remaining: inventory?.remaining ?? null,
      ...(options.pay ? { pay_band: options.pay.bands.get(req.req_id) ?? null } : {}),
    };
  });

  const nullsLast = (a: number | null, b: number | null, desc: boolean) => {
    if (a === null && b === null) return 0;
    if (a === null) return 1;
    if (b === null) return -1;
    return desc ? b - a : a - b;
  };
  out.sort((a, b) => sort === 'last_activity'
    ? nullsLast(a.last_activity_at ? Date.parse(a.last_activity_at) : null, b.last_activity_at ? Date.parse(b.last_activity_at) : null, true) || a.req_id.localeCompare(b.req_id)
    : nullsLast(a.days_open, b.days_open, true) || a.req_id.localeCompare(b.req_id));
  return out;
}

// ---------------------------------------------------------------------------
// Definitions for the glossary tool

const STAGE_NAME_HINTS: Record<string, string[]> = {
  [CanonicalStage.SCREEN]: ['recruiter screen', 'phone screen', 'screen', 'initial screen', 'TA screen'],
  [CanonicalStage.HM_SCREEN]: ['hiring manager screen', 'HM screen', 'manager review', 'submitted to HM', 'tech screen'],
  [CanonicalStage.ONSITE]: ['onsite', 'panel interview', 'virtual onsite', 'interview loop', 'full loop', 'team interview', '1st/2nd/3rd round interview'],
  [CanonicalStage.FINAL]: ['final', 'final round', 'exec interview', 'leadership interview', 'debrief', 'final interview', 'decision pending'],
  [CanonicalStage.OFFER]: ['offer', 'offer extended', 'offer pending', 'offer approval / wizard / details', 'background check'],
  [CanonicalStage.HIRED]: ['hired', 'offer accepted', 'accepted', 'start date', 'onboarding'],
};

export const funnelDefinitions = {
  week: 'Monday to Sunday in the organization\'s timezone. The row for the current week is partial.',
  entered: 'A candidate enters a stage when any event carries that stage as its destination (a stage change, a screen completed, an interview completed). Several events in one stay count once; a candidate who moves on and later returns to the stage counts again, in the week they return.',
  recruiter_screens: 'Candidates entering the recruiter screen stage (SCREEN) that week.',
  hm_screens: 'Candidates entering the hiring manager screen stage (HM_SCREEN) that week.',
  onsites: 'Candidates entering the onsite stage (ONSITE) that week. ONSITE only: FINAL is a separate stage and is not counted here. The weekly count matches canonical stage names and its own stage-name patterns; it does not apply the organization\'s stage mapping, so a raw stage the mapping sends elsewhere still lands by its name.',
  held: 'An interview is held by the Interview Calendar rule: the ATS marked it completed, a scorecard was filed against the booked slot, or (while the organization counts scorecard-only interviews, the default) a scorecard records an interview that was never scheduled in Greenhouse, dated by the interview day the scorecard names. One interview counts once, in the week it began, even when it is split over several sittings. A lapsed booking (slot passed, nothing completed, no scorecard) is not held. Null means the data records no interview at that stage, which is unknown, not 0.',
  recruiter_screens_held: 'Recruiter screens (SCREEN) held that week.',
  hm_screens_held: 'Hiring manager screens (HM_SCREEN) held that week.',
  onsites_held: 'Onsites (ONSITE) held that week; FINAL is not counted.',
  offers_extended: 'Offers with an extended date in that week.',
  offers_accepted: 'Offers whose outcome is accepted (an acceptance date, or the hire itself), in the week of that date.',
  starts: 'Planned start dates falling in that week, read as calendar dates.',
  stage_names: Object.fromEntries(Object.entries(STAGE_NAME_HINTS).map(([stage, hints]) => [stage, `Greenhouse interview-plan stage names read as ${stage}: ${hints.join(', ')}.`])),
  not_counted: 'FINAL-stage entries and candidates who skipped a stage are not in these columns. The entered columns do not count held interviews and the held columns do not count stage entries: a candidate moved into a stage with no interview held there is entered, not held, and a screen done without a Greenhouse interview record or scorecard is neither.',
} as const;

export const reqDefinitions = {
  open: 'Open and paused roles, as the Open Req Status page lists them. Closed and canceled roles appear with status closed.',
  days_open: 'Calendar days from the role\'s opened date to today (or to its close), null when the opened date is missing.',
  last_activity_at: 'The latest of any application\'s stage entry and any event on the role.',
  candidates_by_stage: 'Active applications by the Open Req Status page\'s stage columns: Review, Recruiter screen, HM screen, Onsite, Final, Offer, and Unmapped for stages the organization has not mapped.',
  offers_out: 'Offers extended with no decision yet (the Command Center\'s pending offers rule).',
  hires: 'Applications marked hired.',
  source_mix: 'Applications by normalized source category: Sourced, Applied (Job Board), Applied (Career Site), Referral, Internal, Agency, University, Unknown.',
  agencies: 'When the category is Agency, the count under the agency\'s own name as the ATS recorded it.',
  risk: {
    stalled: '14 to 30 days with no candidate activity.',
    zombie: '30 or more days with no candidate activity.',
    at_risk: '120 or more days open with fewer than 5 candidates.',
    pipeline_gap: 'The Open Req Status page\'s own gap mark: an empty stage where fewer than one person is expected to arrive from the stage before it, judged only for roles with openings left to fill. Not a separate threshold.',
  },
  hiring_manager_ids: 'The role\'s verified hiring managers from Greenhouse when recorded, else the single assigned manager. A role can have several.',
  pay_band: 'The pay band published on the role: min, mid (as published, never worked out from min and max), max and currency. A null band, or a null part of it, means none is recorded. Present only when you may see pay in PlatoVue; when an admin hid pay for you the field is left out and `pay` says so.',
} as const;

// ---------------------------------------------------------------------------
// Timezone

// `withTimezone` lives with the day count it serves (shared/calendarDays).
export { withTimezone } from './calendarDays';
