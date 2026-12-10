// Command Center Service
// Assembles the CommandCenterFactPack from existing services.
// No new metric computations — all data from existing engines.

import { QUALITY_TARGETS, acceptRatePoints } from '../components/common/qualityHelpContent';
import type { FailureMode } from '../types/preMortemTypes';
import {
  CommandCenterFactPack,
  AttentionSection,
  AttentionItem,
  OnTrackSection,
  KPIRow,
  KPIStatus,
  Verdict,
  RiskSection,
  RiskItem,
  ChangesSection,
  DeltaItem,
  DeltaDirection,
  WhatIfSection,
  ScenarioPreview,
  ScenarioDelta,
  BottleneckSection,
  BottleneckDiagnosis,
  SectionId,
  SectionGateResult,
  ScopeMeta,
  STALE_ACTION_DAYS,
  isScoredKPI,
} from '../types/commandCenterTypes';
import { ActionItem } from '../types/actionTypes';
import { CapabilityStatus, ConfidenceLevel } from '../types/capabilityTypes';
import { Requisition, Candidate, Event, User, CandidateDisposition } from '../types/entities';
import { OverviewMetrics, MetricFilters, HiringManagerFriction } from '../types/metrics';
import { DashboardConfig } from '../types/config';
import { ACCEPT_RATE_TARGET } from '../types/kpiTargets';
import { CoverageMetrics } from '../types/resilientImportTypes';
import { PreMortemResult } from '../types/preMortemTypes';
import { makeActionableRecruiterFilter, isEffectiveHire, isOpenReq } from './enrichment/selectors';
import { DEFAULT_PIPELINE_BENCHMARKS } from '../types/pipelineTypes';
import { calendarDays } from '../../shared/calendarDays';
import { groupStageEntries, stageDurationsFromEntries } from './enrichment/stageEntry';
import { reqMatchesMetricFilters, candidateMatchesMetricFilters } from './metricsEngine';
import { hasActiveDimensionalFilters, getScopeDescription } from './filterUtils';

// ============================================
// SECTION GATING
// ============================================

export function evaluateSectionGates(coverage: CoverageMetrics | null | undefined): SectionGateResult[] {
  if (!coverage) {
    // No data at all — everything blocked
    return ALL_SECTIONS.map(id => ({
      sectionId: id,
      status: 'BLOCKED' as CapabilityStatus,
      confidence: 'LOW' as ConfidenceLevel,
      blockedReason: 'No data imported',
      repairCTA: { label: 'Import Data', action: 'import' as const },
    }));
  }

  return [
    gateAttention(coverage),
    gateOnTrack(coverage),
    gateRisk(coverage),
    gateChanges(coverage),
    gateWhatIf(coverage),
    gateBottleneck(coverage),
  ];
}

const ALL_SECTIONS: SectionId[] = ['cc_attention', 'cc_on_track', 'cc_risk', 'cc_changes', 'cc_whatif', 'cc_bottleneck'];

function gateAttention(c: CoverageMetrics): SectionGateResult {
  if (c.counts.requisitions === 0 && c.counts.candidates === 0) {
    return { sectionId: 'cc_attention', status: 'BLOCKED', confidence: 'LOW', blockedReason: 'No data imported', repairCTA: { label: 'Import Data', action: 'import' } };
  }
  const limited = !c.flags.hasStageEvents;
  return {
    sectionId: 'cc_attention',
    status: limited ? 'LIMITED' : 'ENABLED',
    confidence: limited ? 'MED' : 'HIGH',
    limitedReason: limited ? 'No stage event data — SLA-based actions unavailable' : undefined,
  };
}

function gateOnTrack(c: CoverageMetrics): SectionGateResult {
  if (c.counts.requisitions === 0 || !c.flags.hasTimestamps) {
    return { sectionId: 'cc_on_track', status: 'BLOCKED', confidence: 'LOW', blockedReason: 'Needs application timestamps', repairCTA: { label: 'Map Columns', action: 'map_columns' } };
  }
  const limited = c.sampleSizes.hires < 5;
  return {
    sectionId: 'cc_on_track',
    status: limited ? 'LIMITED' : 'ENABLED',
    confidence: limited ? 'MED' : 'HIGH',
    limitedReason: limited ? 'Limited hire data — verdict may be imprecise' : undefined,
  };
}

function gateRisk(c: CoverageMetrics): SectionGateResult {
  if (c.counts.requisitions === 0) {
    return { sectionId: 'cc_risk', status: 'BLOCKED', confidence: 'LOW', blockedReason: 'No requisitions', repairCTA: { label: 'Import Data', action: 'import' } };
  }
  const limited = !c.flags.hasStageEvents;
  return {
    sectionId: 'cc_risk',
    status: limited ? 'LIMITED' : 'ENABLED',
    confidence: limited ? 'MED' : 'HIGH',
    limitedReason: limited ? 'No stage events — pipeline gap detection limited' : undefined,
  };
}

/**
 * "What changed" needs a prior period to compare against. Snapshots are one
 * way to get one; timestamps are the other, and the one every ATS-synced org
 * actually has — hires, offers, new reqs and stage moves all carry a date, so
 * this week can be compared against last week without a second import.
 *
 * Blocking an ATS tenant on "Import a second data file" was wrong twice over:
 * the comparison was computable from the data already loaded, and the repair
 * step named an import the org will never do.
 */
function gateChanges(c: CoverageMetrics): SectionGateResult {
  const hasTimestampHistory =
    c.flags.hasTimestamps || c.flags.hasTerminalTimestamps || c.flags.hasStageEvents;
  if (!c.flags.hasMultipleSnapshots && !hasTimestampHistory) {
    return {
      sectionId: 'cc_changes',
      status: 'BLOCKED',
      confidence: 'LOW',
      blockedReason: 'Needs activity dates or a second snapshot',
      repairCTA: { label: 'Map Columns', action: 'map_columns' },
    };
  }
  // Timestamps alone give week-over-week movement but no stock comparison
  // (open reqs then vs now), which is what a second snapshot adds.
  const limited = !c.flags.hasMultipleSnapshots || c.counts.snapshots === 2;
  return {
    sectionId: 'cc_changes',
    status: limited ? 'LIMITED' : 'ENABLED',
    confidence: limited ? 'MED' : 'HIGH',
    limitedReason: limited
      ? (c.flags.hasMultipleSnapshots
          ? 'Only 2 snapshots — limited comparison window'
          : 'Week-over-week from activity dates; no prior snapshot to compare stock counts against')
      : undefined,
  };
}

function gateWhatIf(c: CoverageMetrics): SectionGateResult {
  if (!c.flags.hasRecruiterAssignment) {
    return { sectionId: 'cc_whatif', status: 'BLOCKED', confidence: 'LOW', blockedReason: 'Needs recruiter assignment data', repairCTA: { label: 'Map Columns', action: 'map_columns' } };
  }
  const limited = !c.flags.hasCapacityHistory;
  return {
    sectionId: 'cc_whatif',
    status: limited ? 'LIMITED' : 'ENABLED',
    confidence: limited ? 'MED' : 'HIGH',
    limitedReason: limited ? 'No capacity history — impact estimates approximate' : undefined,
  };
}

function gateBottleneck(c: CoverageMetrics): SectionGateResult {
  if (!c.flags.hasRecruiterAssignment) {
    return { sectionId: 'cc_bottleneck', status: 'BLOCKED', confidence: 'LOW', blockedReason: 'Needs recruiter assignment data', repairCTA: { label: 'Map Columns', action: 'map_columns' } };
  }
  const limited = !c.flags.hasCapacityHistory && !c.flags.hasStageEvents;
  return {
    sectionId: 'cc_bottleneck',
    status: limited ? 'LIMITED' : 'ENABLED',
    confidence: limited ? 'MED' : 'HIGH',
    limitedReason: limited ? 'Missing capacity history or stage events' : undefined,
  };
}

// ============================================
// SECTION BUILDERS
// ============================================

export interface CommandCenterContext {
  requisitions: Requisition[];
  candidates: Candidate[];
  events: Event[];
  users: User[];
  overview: OverviewMetrics | null;
  hmFriction: HiringManagerFriction[];
  actions: ActionItem[];
  preMortems: PreMortemResult[];
  filters: MetricFilters;
  config: DashboardConfig;
  coverage: CoverageMetrics | null | undefined;
  snapshots?: Array<{ date: Date; reqCount: number; candidateCount: number; hireCount: number; offerCount: number }>;
}

/**
 * The one cohort every section of the pack is computed over.
 *
 * Before this, some sections filtered and others read ctx.requisitions /
 * ctx.candidates straight through, so a brief generated with a hiring-manager
 * filter active listed hires, at-risk reqs and pending actions from the whole
 * company next to that manager's KPIs. Reqs use the same rule as the Command
 * Center's own filteredRequisitions (reqMatchesMetricFilters); candidates use
 * the credited-recruiter rule (candidateMatchesMetricFilters); events follow
 * the candidates; actions and pre-mortems follow the reqs.
 *
 * The date range is deliberately NOT applied here: it bounds the KPI window
 * (ctx.overview is already computed over it), while req health, pending
 * actions and risk are properties of the req as it stands today — exactly the
 * split the Command Center screen makes.
 */
function scopeToFilters(ctx: CommandCenterContext): CommandCenterContext {
  // hasActiveDimensionalFilters leaves out cost centers, which the page's own
  // req set (useCommandCenterData) and reqMatchesMetricFilters both apply, so
  // a cost-center-only filter used to give the brief every req while the
  // tiles beside it counted the cost center's.
  if (!hasActiveDimensionalFilters(ctx.filters) && !ctx.filters.costCenters?.length) return ctx;

  const reqById = new Map(ctx.requisitions.map(r => [r.req_id, r]));
  const requisitions = ctx.requisitions.filter(r => reqMatchesMetricFilters(r, ctx.filters));
  const reqIds = new Set(requisitions.map(r => r.req_id));

  const candidates = ctx.candidates.filter(c =>
    candidateMatchesMetricFilters(c, reqById.get(c.req_id), ctx.filters)
  );
  const candidateIds = new Set(candidates.map(c => c.candidate_id));

  // Candidate-level events follow the candidate cohort; req-level events
  // (no candidate) follow the req cohort.
  const events = ctx.events.filter(e =>
    e.candidate_id ? candidateIds.has(e.candidate_id) : reqIds.has(e.req_id)
  );

  // An action belongs to the scope when its req does. Actions with no req
  // ('general' housekeeping items) are org-wide, so they drop out of a
  // filtered view rather than being attributed to the selected cohort.
  const actions = ctx.actions.filter(a => reqIds.has(a.req_id));
  const preMortems = ctx.preMortems.filter(pm => reqIds.has(pm.req_id));

  return { ...ctx, requisitions, candidates, events, actions, preMortems };
}

/** Cohort size + a human description of the filters that produced it. */
function buildScopeMeta(scoped: CommandCenterContext, ctx: CommandCenterContext): ScopeMeta {
  const { label, personNames, filtered } = getScopeDescription(ctx.filters, ctx.users);
  return {
    filtered,
    label,
    person_names: personNames,
    req_count: scoped.requisitions.length,
    candidate_count: scoped.candidates.length,
    hire_count: scoped.candidates.filter(isEffectiveHire).length,
    offer_count: scoped.candidates.filter(c => c.offer_extended_at != null).length,
  };
}

export function buildCommandCenterFactPack(ctx: CommandCenterContext): CommandCenterFactPack {
  const gates = evaluateSectionGates(ctx.coverage);
  const blockedSections = gates.filter(g => g.status === 'BLOCKED').map(g => g.sectionId);

  const gateMap = new Map(gates.map(g => [g.sectionId, g]));

  // Build the cohort once, then every section reads from it.
  const scoped = scopeToFilters(ctx);

  const attention = gateMap.get('cc_attention')?.status !== 'BLOCKED'
    ? buildAttention(scoped)
    : { p0_count: 0, p1_count: 0, stale_count: 0, items: [] };

  const on_track = gateMap.get('cc_on_track')?.status !== 'BLOCKED'
    ? buildOnTrack(scoped)
    : { kpis: [], verdict: null, verdict_reason: '' };

  const risk = gateMap.get('cc_risk')?.status !== 'BLOCKED'
    ? buildRisk(scoped)
    : { total_at_risk: 0, by_failure_mode: {}, items: [] };

  const changes = gateMap.get('cc_changes')?.status !== 'BLOCKED'
    ? buildChanges(scoped)
    : { available: false, deltas: [] };

  const whatif = gateMap.get('cc_whatif')?.status !== 'BLOCKED'
    ? buildWhatIf(scoped)
    : { available: false, scenario_previews: [] };

  const bottleneck = gateMap.get('cc_bottleneck')?.status !== 'BLOCKED'
    ? buildBottleneck(scoped)
    : { diagnosis: 'HEALTHY' as BottleneckDiagnosis, evidence: [], recommendation: '', primary_action: { label: '', navigation_target: '' } };

  // A blocking action open on the cohort is a fact the verdict cannot ignore:
  // "On track" next to "N P0 actions pending" is a contradiction, and the
  // scoreboard alone cannot see the action queue.
  const reconciled = reconcileVerdict(on_track, attention.p0_count);

  // Overall confidence is the floor of all non-blocked sections
  const nonBlockedGates = gates.filter(g => g.status !== 'BLOCKED');
  const confidence: ConfidenceLevel = nonBlockedGates.length === 0 ? 'LOW'
    : nonBlockedGates.some(g => g.confidence === 'LOW') ? 'LOW'
    : nonBlockedGates.some(g => g.confidence === 'MED') ? 'MED'
    : 'HIGH';

  return {
    attention,
    on_track: reconciled,
    risk,
    changes,
    whatif,
    bottleneck,
    meta: {
      computed_at: new Date(),
      confidence,
      blocked_sections: blockedSections,
      scope: buildScopeMeta(scoped, ctx),
    },
  };
}

/**
 * Downgrades an ON_TRACK scoreboard verdict when blocking actions are open.
 * Every KPI can sit inside its benchmark while work is stuck: that is
 * "at risk", not "on track". OFF_TRACK and AT_RISK already say enough.
 */
function reconcileVerdict(section: OnTrackSection, p0Count: number): OnTrackSection {
  if (section.verdict !== 'ON_TRACK' || p0Count <= 0) return section;
  return {
    ...section,
    verdict: 'AT_RISK',
    verdict_reason: `${p0Count} blocking action${p0Count === 1 ? '' : 's'} open; KPIs are within PlatoVue default benchmarks`,
  };
}

// ============================================
// ATTENTION BUILDER
// ============================================

const PRIORITY_RANK: Record<'P0' | 'P1' | 'P2', number> = { P0: 0, P1: 1, P2: 2 };

/**
 * An action is stale when the candidate behind it has been waiting at least
 * STALE_ACTION_DAYS. Only `due_in_days` survives into the queue, and it is the
 * SLA overdue count (waiting = overdue + the action's SLA), so overdue by
 * 30+ days always means idle for 30+ days.
 */
export function isStaleAction(a: ActionItem): boolean {
  return a.due_in_days <= -STALE_ACTION_DAYS;
}

/** Urgent means live: a P0 not yet a month overdue (owner decision 2026-10-22). The answer, the Actions header and each person's count all read this. */
export function isUrgentAction(a: ActionItem): boolean {
  return a.priority === 'P0' && !isStaleAction(a);
}

/**
 * Groups open actions into one row per (action_type, req_id, owner_id).
 *
 * Before this, five candidates awaiting feedback on five different reqs
 * rendered as five identical "Interview feedback needed / Overdue by 368d / HM"
 * rows with nothing to tie them to a job. Each row now names the req and the
 * owner and counts the candidates behind it, and year-old rows sort last
 * instead of leading the brief.
 */
function buildAttention(ctx: CommandCenterContext): AttentionSection {
  const openActions = ctx.actions.filter(a => a.status === 'OPEN');
  // Urgent means live: a P0 a month overdue is cleanup, counted in stale_count (owner decision 2026-10-22).
  const p0Actions = openActions.filter(a => a.priority === 'P0' && !isStaleAction(a));
  const p1Actions = openActions.filter(a => a.priority === 'P1' && !isStaleAction(a));

  const reqById = new Map(ctx.requisitions.map(r => [r.req_id, r]));

  // Group by (action_type, req_id, owner_id)
  const groups = new Map<string, ActionItem[]>();
  for (const a of openActions) {
    const key = `${a.action_type}|${a.req_id}|${a.owner_id}`;
    const bucket = groups.get(key);
    if (bucket) bucket.push(a);
    else groups.set(key, [a]);
  }

  let staleCount = 0;
  const grouped: AttentionItem[] = [];

  groups.forEach(actions => {
    const head = actions[0];
    // Most overdue member of the group drives the due text.
    const dueInDays = actions.reduce((earliest, action) => Math.min(earliest, action.due_in_days), Infinity);
    // Highest priority in the group drives the badge.
    const priority = actions
      .map(a => a.priority)
      .reduce((best, p) => (PRIORITY_RANK[p] < PRIORITY_RANK[best] ? p : best), 'P2' as ActionItem['priority']);

    // Distinct candidates behind the row; actions with no application fall
    // back to counting themselves.
    const candidateKeys = new Set(actions.map(a => a.application_id || a.action_id));
    const stale = actions.every(isStaleAction);
    if (stale) staleCount += actions.length;

    const req = reqById.get(head.req_id);
    const recommended = actions.map(a => a.recommended_steps[0]).find(s => !!s) || '';

    grouped.push({
      action_id: head.action_id,
      priority,
      title: head.title,
      action_type: head.action_type,
      owner_name: head.owner_name,
      owner_type: head.owner_type,
      due_in_days: dueInDays,
      recommended_action: recommended,
      confidence: dueInDays <= 0 ? 'HIGH' : dueInDays <= 3 ? 'MED' : 'LOW',
      req_id: head.req_id !== 'general' ? head.req_id : undefined,
      req_number: req?.req_number ?? null,
      req_title: head.req_title ?? req?.req_title ?? null,
      candidate_count: candidateKeys.size,
      stale,
      explain_kpi: head.evidence?.explain_provider_key,
    });
  });

  // Actionable rows first (priority, then most overdue); rows sitting on
  // candidates nobody has touched in a month sort to the bottom.
  const items = grouped
    .sort((a, b) => {
      if (a.stale !== b.stale) return a.stale ? 1 : -1;
      if (PRIORITY_RANK[a.priority] !== PRIORITY_RANK[b.priority]) {
        return PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority];
      }
      return a.due_in_days - b.due_in_days;
    })
    .slice(0, 5);

  return {
    p0_count: p0Actions.length,
    p1_count: p1Actions.length,
    stale_count: staleCount,
    items,
  };
}

// ============================================
// ON TRACK BUILDER
// ============================================

function buildOnTrack(ctx: CommandCenterContext): OnTrackSection {
  const kpis: KPIRow[] = [];

  if (ctx.overview) {
    // Median TTF. A median with no hires behind it is null — never 0 — and a
    // null value carries no status: the row prints "—" with n so the reader
    // can see how thin the sample is. A 0-day median off one hire used to
    // print as a green check with no sample size next to it.
    const ttfValue = ctx.overview.medianTTF ?? null;
    // Graded against the org's configured target — the same one the Health
    // tile beside the brief uses — never a hard-coded 45.
    const ttfTarget = ttfTargetDays(ctx.config);
    kpis.push({
      id: 'median_ttf',
      label: 'Median TTF',
      value: ttfValue,
      target: ttfTarget,
      status: ttfValue === null ? 'neutral' : getKPIStatus(ttfValue, ttfTarget, 'lower_better'),
      unit: 'days',
      explain_provider: 'median_ttf',
      n: ctx.overview.totalHires ?? 0,
    });

    // Accept Rate: accepted ÷ decided offers (accepted + declined), the rule
    // metricsEngine computes it by. The fraction and the sample come from the
    // decided-offer ids the tile reconciles against — never from
    // round(rate × total offers), which printed "96/96" for 69 decisions
    // because pending and closed offers are not in the rate. A rate needs a
    // floor (MIN_RATE_SAMPLE decided offers) before it can drive a verdict;
    // below it the row shows with no value, so it carries no status either.
    if (ctx.overview.totalOfferAcceptanceRate !== undefined && ctx.overview.totalOfferAcceptanceRate !== null) {
      const ids = ctx.overview.outcomeIds;
      const accepted = ids ? ids.acceptedOfferIds.length : null;
      const decided = ids ? ids.acceptedOfferIds.length + ids.declinedOfferIds.length : null;
      // Without the ids the decided count is unknown: no fraction is printed
      // and the floor falls back to offers extended, the only sample known.
      const sample = decided ?? ctx.overview.totalOffers ?? 0;
      const enough = sample >= MIN_RATE_SAMPLE;
      kpis.push({
        id: 'accept_rate',
        label: 'Accept Rate',
        // Rounded and graded as every accept rate is (acceptRatePoints, QUALITY_TARGETS), so the brief agrees with the tile.
        value: enough ? acceptRatePoints(ctx.overview.totalOfferAcceptanceRate) : null,
        target: ACCEPT_RATE_TARGET,
        status: !enough ? 'neutral'
          : ctx.overview.totalOfferAcceptanceRate >= QUALITY_TARGETS.acceptHealthy ? 'green'
            : ctx.overview.totalOfferAcceptanceRate >= QUALITY_TARGETS.acceptCritical ? 'amber' : 'red',
        unit: '%',
        explain_provider: 'accept_rate',
        n: sample,
        ...(accepted !== null && decided !== null ? { numerator: accepted, denominator: decided } : {}),
      });
    }

    // Total Offers — a tracking row. There is no benchmark for it, so it
    // cannot be passing or failing.
    if (ctx.overview.totalOffers !== undefined) {
      kpis.push({
        id: 'offers',
        label: 'Offers',
        value: ctx.overview.totalOffers,
        target: 0, // No target — just tracking
        status: 'neutral',
        unit: '',
      });
    }
  }

  // Open reqs — also a tracking row. Nothing says how many open reqs this org
  // should have, so a count of them cannot be a red cross. Counted by the
  // page's own rule (isOpenReq over the filtered reqs), so the brief never
  // says 42 under a Forecast tile that says 14: `!closed_at` counted on-hold
  // and draft reqs as open.
  const openReqs = ctx.requisitions.filter(isOpenReq);
  if (openReqs.length > 0) {
    kpis.push({
      id: 'pipeline_gap',
      label: 'Open reqs',
      value: openReqs.length,
      target: 0,
      status: 'neutral',
      unit: 'reqs',
    });
  }

  // Compute verdict
  let verdict: Verdict | null = null;
  let verdict_reason = '';

  // Only KPIs with a value and a target can be on or off target; tracking
  // rows (Offers, Open Reqs) never drive the verdict.
  const computableKPIs = kpis.filter(k => k.value !== null && k.target > 0);
  if (computableKPIs.length >= 1) {
    const redCount = computableKPIs.filter(k => k.status === 'red').length;
    const amberCount = computableKPIs.filter(k => k.status === 'amber').length;

    // Time to fill is graded against this org's configured target; only the
    // accept-rate target is a PlatoVue default, and the reason says so.
    if (redCount >= 2) {
      verdict = 'OFF_TRACK';
      verdict_reason = `${redCount} KPIs are off target (${scoredKpiNames(computableKPIs)})`;
    } else if (redCount >= 1 || amberCount >= 2) {
      verdict = 'AT_RISK';
      const issues = computableKPIs.filter(k => k.status !== 'green').map(k => k.label);
      verdict_reason = `Watch: ${issues.join(', ')} (${scoredKpiNames(computableKPIs)})`;
    } else {
      verdict = 'ON_TRACK';
      verdict_reason = `All scored KPIs on target (${scoredKpiNames(computableKPIs)})`;
    }
  }

  return { kpis, verdict, verdict_reason };
}

/** Offers needed before an accept rate can carry a status (matches the app's decision floor). */
const MIN_RATE_SAMPLE = 5;

/** The accept-rate target lives in types/kpiTargets.ts (the help drawers read it without this service). */
export { ACCEPT_RATE_TARGET };

/** The org's time-to-fill target, as the Health tile reads it. */
export function ttfTargetDays(config: Pick<DashboardConfig, 'pipelineBenchmarks'> | null | undefined): number {
  return config?.pipelineBenchmarks?.targetTotalTTF ?? DEFAULT_PIPELINE_BENCHMARKS.targetTotalTTF;
}

/** "Median TTF vs 45-day target, Accept Rate vs 80% default": what each scored KPI was graded against. */
function scoredKpiNames(kpis: KPIRow[]): string {
  return kpis
    .map(k => k.id === 'accept_rate'
      ? `${k.label} vs ${k.target}% default`
      : `${k.label} vs ${k.target}-day target`)
    .join(', ');
}

/** Consequence, not restatement: what the failure mode means for the hire. */
export function soWhatForFailureMode(mode: string, activeCandidates: number, daysOpen: number | null): string {
  const cands = `${activeCandidates} active candidate${activeCandidates === 1 ? '' : 's'}`;
  switch (mode as FailureMode) {
    case 'EMPTY_PIPELINE':
      return `${cands}: no hire possible until the pipeline is rebuilt`;
    case 'HM_DELAY':
      return 'Hiring manager delays are pushing the fill date out week by week';
    case 'OFFER_RISK':
      return 'Offers at risk of being declined; a loss here restarts the search';
    case 'AGING_DECAY':
      return daysOpen === null
        ? 'Past the point where the role usually fills (opened date missing)'
        : `${daysOpen} days open: past the point where the role usually fills`;
    case 'STALLED_PIPELINE':
      return `${cands} but none moving: the fill date slips a week for every week nothing advances`;
    case 'COMPLEXITY_MISMATCH':
      return 'Harder role than the plan assumed: expect a longer search unless the profile or level changes';
    default:
      return 'Root cause not yet verified';
  }
}

function getKPIStatus(value: number, target: number, direction: 'higher_better' | 'lower_better'): KPIStatus {
  if (direction === 'lower_better') {
    if (value <= target) return 'green';
    if (value <= target * 1.3) return 'amber';
    return 'red';
  }
  // higher_better
  if (value >= target) return 'green';
  if (value >= target * 0.7) return 'amber';
  return 'red';
}

// ============================================
// RISK BUILDER
// ============================================

function buildRisk(ctx: CommandCenterContext): RiskSection {
  const items: RiskItem[] = ctx.preMortems
    .filter(pm => pm.risk_band === 'HIGH' || pm.risk_band === 'MED')
    .sort((a, b) => b.risk_score - a.risk_score)
    .slice(0, 5)
    .map(pm => ({
      req_id: pm.req_id,
      req_title: pm.req_title || `Req ${pm.req_id}`,
      days_open: pm.days_open,
      failure_mode: pm.failure_mode,
      failure_mode_label: formatFailureMode(pm.failure_mode),
      severity: pm.risk_score >= 80 ? 'critical' as const : pm.risk_score >= 60 ? 'high' as const : 'medium' as const,
      why: pm.top_drivers[0]?.description || 'Multiple risk factors',
      so_what: soWhatForFailureMode(pm.failure_mode, pm.active_candidate_count, pm.days_open),
      next_move: pm.recommended_interventions[0]?.steps[0] || '',
      action_type: mapFailureModeToAction(pm.failure_mode),
    }));

  // Count by failure mode
  const by_failure_mode: Record<string, number> = {};
  for (const pm of ctx.preMortems.filter(p => p.risk_band === 'HIGH' || p.risk_band === 'MED')) {
    by_failure_mode[pm.failure_mode] = (by_failure_mode[pm.failure_mode] || 0) + 1;
  }

  return {
    total_at_risk: ctx.preMortems.filter(p => p.risk_band === 'HIGH' || p.risk_band === 'MED').length,
    by_failure_mode,
    items,
  };
}

function formatFailureMode(mode: string): string {
  const labels: Record<string, string> = {
    EMPTY_PIPELINE: 'Pipeline gap',
    HM_DELAY: 'HM slow',
    OFFER_RISK: 'Offer at risk',
    AGING_DECAY: 'Aging',
    STALLED_PIPELINE: 'Stalled',
    COMPLEXITY_MISMATCH: 'Complexity',
  };
  return labels[mode] || mode;
}

function mapFailureModeToAction(mode: string): ActionItem['action_type'] {
  const mapping: Record<string, ActionItem['action_type']> = {
    EMPTY_PIPELINE: 'SOURCE_CANDIDATES',
    HM_DELAY: 'FEEDBACK_DUE',
    OFFER_RISK: 'FOLLOW_UP_OFFERS',
    AGING_DECAY: 'REVIEW_STALLED_REQS',
    STALLED_PIPELINE: 'REVIEW_STALLED_REQS',
    COMPLEXITY_MISMATCH: 'PIPELINE_HEALTH_CHECK',
  };
  return mapping[mode] || 'PIPELINE_HEALTH_CHECK';
}

// ============================================
// CHANGES BUILDER
// ============================================

/**
 * The most recent snapshot taken at or before the start of the window — the
 * only prior-period value this context can carry. Null when the caller
 * supplied no snapshots, which is the signal that nothing can be compared.
 */
function findPriorSnapshot(
  snapshots: CommandCenterContext['snapshots'],
  windowStart: Date
): NonNullable<CommandCenterContext['snapshots']>[number] | null {
  if (!snapshots || snapshots.length === 0) return null;
  const before = snapshots
    .filter(s => s.date && s.date.getTime() <= windowStart.getTime())
    .sort((a, b) => b.date.getTime() - a.date.getTime());
  return before[0] ?? null;
}

/** A stock count moved up, down, or not at all. */
function deltaDirection(change: number): DeltaDirection {
  return change > 0 ? 'up' : change < 0 ? 'down' : 'flat';
}

/** This week's count against last week's — the comparison a brief needs. */
interface WeekOverWeek {
  current: number;
  prior: number;
}

function wowDirection(w: WeekOverWeek): DeltaDirection {
  return deltaDirection(w.current - w.prior);
}

/** "3 this week vs 1 last week" — direction, magnitude and window in one cell. */
function wowMagnitude(w: WeekOverWeek): string {
  return `${w.current} this week vs ${w.prior} last week`;
}

/** Counts dates falling in [weekAgo, now) and in [twoWeeksAgo, weekAgo). */
function countWeeks(dates: Array<Date | null | undefined>, weekAgo: Date, twoWeeksAgo: Date): WeekOverWeek {
  let current = 0;
  let prior = 0;
  for (const d of dates) {
    if (!d) continue;
    const t = d.getTime();
    if (t >= weekAgo.getTime()) current++;
    else if (t >= twoWeeksAgo.getTime()) prior++;
  }
  return { current, prior };
}

function buildChanges(ctx: CommandCenterContext): ChangesSection {
  const deltas: DeltaItem[] = [];
  const now = new Date();
  const weekAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
  const twoWeeksAgo = new Date(now.getTime() - 14 * 24 * 60 * 60 * 1000);

  // Every row below compares this week against last week, from the timestamps
  // in the data itself. A snapshot import is not required to see movement —
  // hires, offers, declines, new reqs and stage moves all carry a date.

  // Hires. A hire is what the enrichment says is a hire — a hire_date column
  // alone can carry rescinded and erroneous rows, and every other engine
  // counts hires through isEffectiveHire.
  const hires = countWeeks(
    ctx.candidates.filter(isEffectiveHire).map(c => c.hired_at),
    weekAgo,
    twoWeeksAgo
  );
  if (hires.current > 0 || hires.prior > 0) {
    deltas.push({
      direction: wowDirection(hires),
      label: hires.current > 0
        ? `${hires.current} new hire${hires.current > 1 ? 's' : ''} closed`
        : 'No new hires closed',
      magnitude: wowMagnitude(hires),
      material: true,
    });
  }

  // Offers extended
  const offers = countWeeks(ctx.candidates.map(c => c.offer_extended_at), weekAgo, twoWeeksAgo);
  if (offers.current > 0 || offers.prior > 0) {
    deltas.push({
      direction: wowDirection(offers),
      label: offers.current > 0
        ? `${offers.current} new offer${offers.current > 1 ? 's' : ''} extended`
        : 'No new offers extended',
      magnitude: wowMagnitude(offers),
      material: true,
    });
  }

  // Candidates who declined an offer (withdrawals are a different signal and
  // are not called declines).
  const declines = countWeeks(
    ctx.events.filter(e => e.event_type === 'OFFER_DECLINED').map(e => e.event_at),
    weekAgo,
    twoWeeksAgo
  );
  if (declines.current > 0) {
    deltas.push({
      direction: wowDirection(declines),
      label: `${declines.current} offer decline${declines.current > 1 ? 's' : ''}`,
      magnitude: wowMagnitude(declines),
      material: true,
      action_type: 'REVIEW_DECLINED_OFFERS',
    });
  }

  // New reqs opened
  const openedReqs = countWeeks(ctx.requisitions.map(r => r.opened_at), weekAgo, twoWeeksAgo);
  if (openedReqs.current > 0 || openedReqs.prior > 0) {
    deltas.push({
      direction: wowDirection(openedReqs),
      label: openedReqs.current > 0
        ? `${openedReqs.current} new req${openedReqs.current > 1 ? 's' : ''} opened`
        : 'No new reqs opened',
      magnitude: wowMagnitude(openedReqs),
      material: false,
    });
  }

  // Stage moves — how much the pipeline actually advanced. A stage entry is
  // ANY event carrying a destination stage, never STAGE_CHANGE alone.
  const stageMoves = countWeeks(
    ctx.events.filter(e => e.to_stage).map(e => e.event_at),
    weekAgo,
    twoWeeksAgo
  );
  if (stageMoves.current > 0 || stageMoves.prior > 0) {
    deltas.push({
      direction: wowDirection(stageMoves),
      label: `${stageMoves.current} candidate stage move${stageMoves.current === 1 ? '' : 's'}`,
      magnitude: wowMagnitude(stageMoves),
      material: false,
    });
  }

  // Zombie reqs (no activity 30+ days). This is a stock, not a movement:
  // it is how many are open right now, not how many appeared this week. With
  // no prior count to compare it against there is no direction to report, so
  // it renders with no arrow rather than a hardcoded "down".
  //
  // Last activity comes from one pass over the events; scanning the whole
  // event table once per req is O(reqs × events) and hangs the brief on an
  // ATS-sized dataset.
  const lastEventByReq = new Map<string, number>();
  for (const e of ctx.events) {
    const t = e.event_at?.getTime();
    if (t === undefined || Number.isNaN(t)) continue;
    const prev = lastEventByReq.get(e.req_id);
    if (prev === undefined || t > prev) lastEventByReq.set(e.req_id, t);
  }
  const stalledReqs = ctx.requisitions.filter(r => {
    if (r.closed_at) return false;
    const last = lastEventByReq.get(r.req_id);
    if (last === undefined) return true;
    return calendarDays(now, new Date(last)) > 30;
  });
  if (stalledReqs.length > 0) {
    deltas.push({
      direction: 'flat',
      label: `${stalledReqs.length} zombie req${stalledReqs.length > 1 ? 's' : ''} (30+ days inactive)`,
      magnitude: `${stalledReqs.length} open now`,
      material: stalledReqs.length >= 3,
      action_type: 'REVIEW_ZOMBIE_REQS',
    });
  }

  // Period-over-period movement, only where a prior period value actually
  // exists. Snapshots are the one prior-period source this context carries;
  // without one these rows are suppressed instead of guessed at.
  const prior = findPriorSnapshot(ctx.snapshots, weekAgo);
  if (prior) {
    const openReqsNow = ctx.requisitions.filter(r => !r.closed_at).length;
    const reqChange = openReqsNow - prior.reqCount;
    if (reqChange !== 0) {
      deltas.push({
        direction: deltaDirection(reqChange),
        label: `Open reqs ${reqChange > 0 ? 'up' : 'down'} ${Math.abs(reqChange)} vs prior period`,
        magnitude: `${prior.reqCount} → ${openReqsNow}`,
        material: Math.abs(reqChange) >= 3,
      });
    }

    const hiresNow = ctx.candidates.filter(isEffectiveHire).length;
    const hireChange = hiresNow - prior.hireCount;
    if (hireChange !== 0) {
      deltas.push({
        direction: deltaDirection(hireChange),
        label: `${Math.abs(hireChange)} hire${Math.abs(hireChange) === 1 ? '' : 's'} ${hireChange > 0 ? 'added' : 'removed'} vs prior period`,
        magnitude: `${prior.hireCount} → ${hiresNow}`,
        material: true,
      });
    }
  }

  // Sort: material first, then by direction (down first for urgency)
  deltas.sort((a, b) => {
    if (a.material !== b.material) return a.material ? -1 : 1;
    if (a.direction === 'down' && b.direction !== 'down') return -1;
    if (b.direction === 'down' && a.direction !== 'down') return 1;
    return 0;
  });

  return { available: true, deltas: deltas.slice(0, 5) };
}

// ============================================
// WHAT-IF BUILDER
// ============================================

// Who is still in play. Disposition is the only field that says so —
// current_stage is the raw ATS label and an exited candidate keeps the stage
// they were in when they left. A blank disposition column means the import
// never said the candidate exited, so they still count, matching every other
// engine in the repo (lifecycleWorkloadService, capacityRebalancerService).
function isActiveCandidate(c: Candidate): boolean {
  return c.disposition === CandidateDisposition.Active || !c.disposition;
}

interface RecruiterLoad {
  recruiters: User[];
  openReqs: Requisition[];
  ownedOpenReqs: Requisition[];
  avgLoad: number;
  overloaded: User[];
}

// One cohort for every "reqs/recruiter" figure on this screen. Dividing ALL
// open reqs (departed and placeholder owners included) by the actionable
// recruiters only inflates the load — and if two sections do it differently,
// the same screen prints two different reqs/person.
function computeRecruiterLoad(ctx: CommandCenterContext): RecruiterLoad {
  // The page's open-req rule, so the load is over the same reqs the Forecast
  // tile counts (on-hold and draft reqs are not open work).
  const openReqs = ctx.requisitions.filter(isOpenReq);
  const isRecruiter = makeActionableRecruiterFilter(ctx.users);
  const recruiters = ctx.users.filter(
    u => isRecruiter(u.user_id) && openReqs.some(r => r.recruiter_id === u.user_id)
  );

  const recruiterIds = new Set(recruiters.map(u => u.user_id));
  const ownedOpenReqs = openReqs.filter(r => recruiterIds.has(r.recruiter_id));
  const avgLoad = recruiters.length > 0 ? ownedOpenReqs.length / recruiters.length : 0;

  const overloaded = recruiters.filter(
    u => ownedOpenReqs.filter(r => r.recruiter_id === u.user_id).length > avgLoad * 1.3
  );

  return { recruiters, openReqs, ownedOpenReqs, avgLoad, overloaded };
}

function buildWhatIf(ctx: CommandCenterContext): WhatIfSection {
  const previews: ScenarioPreview[] = [];

  const { recruiters, openReqs, ownedOpenReqs, avgLoad, overloaded: overloadedRecruiters } =
    computeRecruiterLoad(ctx);

  // Deltas below come only from counts in the data; no assumed rates.
  // The sentence this feeds says these candidates "would wait with no
  // decision", so it must be candidates still in play on the open reqs —
  // same cohort as openReqs.
  const openReqIdsForWhatIf = new Set(openReqs.map(r => r.req_id));

  // Reqs still needing a hire. Both sides are the same cohort: the currently
  // open reqs and the hires made on those reqs. Subtracting every hire the
  // org has ever made from today's open reqs mixes two windows and can drive
  // the gap negative on a healthy team.
  const hiresOnOpenReqs = ctx.candidates.filter(
    c => isEffectiveHire(c) && openReqIdsForWhatIf.has(c.req_id)
  ).length;
  const pipelineGap = Math.max(0, openReqs.length - hiresOnOpenReqs);
  const activeCandidates = ctx.candidates.filter(
    c => isActiveCandidate(c) && openReqIdsForWhatIf.has(c.req_id)
  ).length;

  // Always show "Recruiter Leaves" if overloaded recruiters exist
  if (overloadedRecruiters.length > 0 || recruiters.length >= 2) {
    const strandedReqs = Math.round(avgLoad);
    const newLoadPerRecruiter = recruiters.length > 1 ? Math.round(ownedOpenReqs.length / (recruiters.length - 1)) : ownedOpenReqs.length;
    const deltas: ScenarioDelta[] = [];
    if (strandedReqs > 0) {
      deltas.push({ label: `+${strandedReqs} reqs redistributed`, direction: 'up', sentiment: 'bad' });
    }
    if (newLoadPerRecruiter > avgLoad) {
      deltas.push({ label: `${newLoadPerRecruiter} reqs/person`, direction: 'up', sentiment: 'bad' });
    }

    previews.push({
      scenario_id: 'recruiter_leaves',
      title: 'A recruiter leaves?',
      impact_summary: overloadedRecruiters.length > 0
        ? `${overloadedRecruiters.length} recruiter${overloadedRecruiters.length > 1 ? 's' : ''} already overloaded — departure would strand ${strandedReqs} reqs`
        : `Team of ${recruiters.length} — losing one affects ${strandedReqs} reqs avg`,
      relevance_reason: overloadedRecruiters.length > 0 ? 'Overloaded recruiters increase departure risk' : 'Proactive capacity planning',
      decision_ask: 'Should we pre-plan redistribution?',
      deltas: deltas.slice(0, 3),
    });
  }

  // Show "Hiring Freeze" if there's a pipeline gap or significant open reqs
  if (pipelineGap > 0 || openReqs.length > 5) {
    const deltas: ScenarioDelta[] = [];
    if (openReqs.length > 0) {
      deltas.push({ label: `${openReqs.length} reqs stalled`, direction: 'up', sentiment: 'bad' });
    }
    if (pipelineGap > 0) {
      deltas.push({ label: `${pipelineGap} gap widens`, direction: 'up', sentiment: 'bad' });
    }

    previews.push({
      scenario_id: 'hiring_freeze',
      title: 'We freeze hiring for 4 weeks?',
      impact_summary: `${openReqs.length} open reqs would stall and ${activeCandidates} active candidate${activeCandidates === 1 ? '' : 's'} would wait with no decision`,
      relevance_reason: pipelineGap > 0 ? 'Already behind on hiring goals' : 'Active pipeline at risk',
      decision_ask: 'What would we lose vs save?',
      deltas: deltas.slice(0, 3),
    });
  }

  // Show "Spin Up Team" if more reqs than capacity
  if (previews.length < 2 && openReqs.length > recruiters.length * 8) {
    const newLoad = recruiters.length > 0 ? Math.round(ownedOpenReqs.length / (recruiters.length + 1)) : ownedOpenReqs.length;
    const loadReduction = Math.round(avgLoad - newLoad);
    const deltas: ScenarioDelta[] = [];
    if (loadReduction > 0) {
      deltas.push({ label: `-${loadReduction} reqs/person`, direction: 'down', sentiment: 'good' });
    }
    deltas.push({ label: `+1 recruiter`, direction: 'up', sentiment: 'neutral' });

    previews.push({
      scenario_id: 'spin_up_team',
      title: 'We add a recruiter?',
      impact_summary: `Current load: ${avgLoad.toFixed(1)} reqs/recruiter — new hire takes ~${Math.round(avgLoad)} reqs`,
      relevance_reason: 'Above sustainable req load per recruiter',
      decision_ask: 'Is it time to grow the team?',
      deltas: deltas.slice(0, 3),
    });
  }

  return { available: previews.length > 0, scenario_previews: previews.slice(0, 2) };
}

// ============================================
// BOTTLENECK BUILDER
// ============================================

function buildBottleneck(ctx: CommandCenterContext): BottleneckSection {
  const evidence: string[] = [];

  // Capacity metrics: recruiters who exist (no placeholders, no departed),
  // over the reqs they actually own — the same cohort buildWhatIf uses, so
  // the two sections cannot print different reqs/person.
  const { recruiters, openReqs, avgLoad, overloaded } = computeRecruiterLoad(ctx);
  const overloadedCount = overloaded.length;

  // Pipeline metrics. current_stage is the raw ATS stage name and a rejected
  // or withdrawn candidate keeps the stage they were in when they exited, so
  // it can never identify who is still in play. Numerator and denominator are
  // the same cohort: candidates still active on open reqs, over those reqs.
  const openReqIds = new Set(openReqs.map(r => r.req_id));
  const activeCandidates = ctx.candidates.filter(
    c => isActiveCandidate(c) && openReqIds.has(c.req_id)
  );
  const candsPerReq = openReqs.length > 0 ? activeCandidates.length / openReqs.length : 0;
  const pipelineHealthy = candsPerReq >= 3;

  // Determine diagnosis
  let diagnosis: BottleneckDiagnosis;
  let recommendation: string;
  let primary_action: { label: string; navigation_target: string };

  if (overloadedCount > 0 && !pipelineHealthy) {
    diagnosis = 'BOTH';
    evidence.push(`${overloadedCount} of ${recruiters.length} recruiters overloaded (>${Math.round(avgLoad * 1.3)} reqs)`);
    evidence.push(`Pipeline thin: ${candsPerReq.toFixed(1)} candidates/req avg (need 3+)`);
    recommendation = 'Rebalance overloaded recruiters AND source more candidates for thin pipelines.';
    primary_action = { label: 'View capacity plan', navigation_target: 'capacity' };
  } else if (overloadedCount > 0 && pipelineHealthy) {
    diagnosis = 'CAPACITY_BOUND';
    evidence.push(`${overloadedCount} of ${recruiters.length} recruiters overloaded`);
    evidence.push(`Pipeline is healthy: ${candsPerReq.toFixed(1)} candidates/req avg`);
    recommendation = `Rebalance ${Math.min(overloadedCount * 2, openReqs.length)} reqs from overloaded recruiters before sourcing more candidates.`;
    primary_action = { label: 'Rebalance reqs', navigation_target: 'capacity' };
  } else if (!pipelineHealthy && openReqs.length > 0) {
    diagnosis = 'PIPELINE_BOUND';
    evidence.push(`Pipeline thin: ${candsPerReq.toFixed(1)} candidates/req avg (need 3+)`);
    evidence.push(`Capacity balanced: avg ${avgLoad.toFixed(1)} reqs/recruiter`);
    recommendation = 'Source more candidates — capacity is available but pipeline is insufficient.';
    primary_action = { label: 'View pipeline health', navigation_target: 'overview' };
  } else {
    diagnosis = 'HEALTHY';
    evidence.push(`Capacity balanced: avg ${avgLoad.toFixed(1)} reqs/recruiter`);
    evidence.push(`Pipeline adequate: ${candsPerReq.toFixed(1)} candidates/req avg`);
    recommendation = 'No immediate bottleneck. Continue monitoring velocity.';
    primary_action = { label: 'View pipeline velocity', navigation_target: 'velocity' };
  }

  // Add bottleneck stage if available
  if (ctx.events.length > 0) {
    const stageDurations = computeStageDurations(ctx.events, ctx.config);
    const slowestStage = Object.entries(stageDurations)
      .filter(([_, days]) => days > 0)
      .sort((a, b) => b[1] - a[1])[0];
    if (slowestStage) {
      evidence.push(`Slowest stage: ${formatStageName(slowestStage[0])} (avg ${Math.round(slowestStage[1])} days)`);
    }
  }

  return { diagnosis, evidence, recommendation, primary_action };
}

// Average days spent in each canonical stage.
//
// Stage entry comes from ANY event carrying a to_stage, never from
// STAGE_CHANGE + from_stage. ATS pulls record interviews, offers, hires,
// rejections and withdrawals as their own event types and leave from_stage
// null, so the old STAGE_CHANGE/from_stage filter matched zero events on an
// ATS tenant and the "Slowest stage" evidence never rendered.
function computeStageDurations(events: Event[], config: DashboardConfig): Record<string, number> {
  const entries = groupStageEntries(events, config.stageMapping);
  const durations = stageDurationsFromEntries(entries);

  const result: Record<string, number> = {};
  for (const [stage, samples] of durations) {
    // Keep the existing minimum sample size — one slow candidate is not a stage.
    if (samples.length >= 3) {
      result[stage] = samples.reduce((s, d) => s + d, 0) / samples.length;
    }
  }
  return result;
}

function formatStageName(stage: string): string {
  const names: Record<string, string> = {
    SCREEN: 'Screen',
    HM_SCREEN: 'HM Screen',
    ONSITE: 'Onsite',
    OFFER: 'Offer',
    FINAL: 'Final',
    APPLIED: 'Applied',
  };
  return names[stage] || stage;
}

// ============================================
// WEEKLY BRIEF EXPORT
// ============================================

/**
 * One KPI cell. A missing value is '—' with no unit glued to it (never
 * "—%" and never 0 as a stand-in), and a word unit gets a space so the
 * cell reads "45 days", not "45days".
 */
function formatKpiCell(value: number | null | undefined, unit: string): string {
  if (value === null || value === undefined) return '—';
  if (!unit) return `${value}`;
  return unit.startsWith('%') ? `${value}${unit}` : `${value} ${unit}`;
}

export function generateWeeklyBrief(pack: CommandCenterFactPack, orgName: string = 'Your Organization'): string {
  const lines: string[] = [];
  const dateStr = pack.meta.computed_at.toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' });

  lines.push(`# Weekly TA Brief — ${orgName}`);
  lines.push(`## Generated: ${dateStr}`);
  // The filters the brief was generated under. Without it a filtered brief
  // reads as if it covered the whole organisation.
  if (pack.meta.scope?.label) {
    lines.push(`**Scope:** ${pack.meta.scope.label}`);
  }
  lines.push('');

  // Section 1: Attention
  lines.push('### 1. What needs attention');
  if (pack.meta.blocked_sections.includes('cc_attention')) {
    lines.push('_Not available — import requisition and candidate data to enable._');
  } else if (pack.attention.items.length === 0) {
    lines.push('No blocking actions this week.');
  } else {
    lines.push(`**${pack.attention.p0_count} blocking** | **${pack.attention.p1_count} at-risk**`);
    lines.push('');
    for (const item of pack.attention.items) {
      lines.push(`- **[${item.priority}]** ${item.title} (${item.owner_name}) — ${item.recommended_action}`);
    }
  }
  lines.push('');

  // Section 2: On Track
  lines.push('### 2. Are we on track?');
  if (pack.meta.blocked_sections.includes('cc_on_track')) {
    lines.push('_Not available — needs application timestamps and hire outcomes._');
  } else {
    lines.push('| KPI | Value | Target | Status |');
    lines.push('|-----|-------|--------|--------|');
    for (const kpi of pack.on_track.kpis) {
      // No value or no benchmark → no status. A tracking row is not a MISS.
      const statusEmoji = !isScoredKPI(kpi) ? '—'
        : kpi.status === 'green' ? 'OK'
        : kpi.status === 'amber' ? 'WATCH'
        : 'MISS';
      lines.push(`| ${kpi.label} | ${formatKpiCell(kpi.value, kpi.unit)} | ${kpi.target > 0 ? formatKpiCell(kpi.target, kpi.unit) : '—'} | ${statusEmoji} |`);
    }
    if (pack.on_track.verdict) {
      lines.push('');
      lines.push(`**Verdict: ${pack.on_track.verdict.replace('_', ' ')}**${pack.on_track.verdict_reason ? ` — ${pack.on_track.verdict_reason}` : ''}`);
    }
  }
  lines.push('');

  // Section 3: Risk
  lines.push("### 3. What's at risk");
  if (pack.meta.blocked_sections.includes('cc_risk')) {
    lines.push('_Not available — import requisition data to enable._');
  } else if (pack.risk.items.length === 0) {
    lines.push('No high-risk requisitions identified.');
  } else {
    lines.push(`**${pack.risk.total_at_risk} reqs at risk**`);
    lines.push('');
    for (const item of pack.risk.items) {
      lines.push(`- **${item.req_title}** (${item.days_open === null ? 'age unknown' : `${item.days_open}d`}) — ${item.failure_mode_label}: ${item.why}`);
      lines.push(`  - Next: ${item.next_move}`);
    }
  }
  lines.push('');

  // Section 4: Changes
  lines.push('### 4. What changed this week');
  if (pack.meta.blocked_sections.includes('cc_changes')) {
    lines.push('_Not available — needs hire, offer or stage-change dates to compare weeks._');
  } else if (pack.changes.deltas.length === 0) {
    lines.push('No material changes this week.');
  } else {
    for (const delta of pack.changes.deltas) {
      const arrow = delta.direction === 'up' ? '▲' : delta.direction === 'down' ? '▼' : '—';
      lines.push(`- ${arrow} ${delta.label}`);
    }
  }
  lines.push('');

  // Section 5: What-If
  lines.push('### 5. What-if scenarios');
  if (pack.meta.blocked_sections.includes('cc_whatif')) {
    lines.push('_Not available — needs recruiter assignment data._');
  } else if (pack.whatif.scenario_previews.length === 0) {
    lines.push('No relevant scenarios identified.');
  } else {
    for (const s of pack.whatif.scenario_previews) {
      lines.push(`- **${s.title}** — ${s.impact_summary}`);
      lines.push(`  - Decision: ${s.decision_ask}`);
    }
  }
  lines.push('');

  // Section 6: Bottleneck
  lines.push('### 6. Binding constraint');
  if (pack.meta.blocked_sections.includes('cc_bottleneck')) {
    lines.push('_Not available — needs recruiter assignment data._');
  } else {
    lines.push(`**Diagnosis: ${pack.bottleneck.diagnosis.replace('_', '-')}**`);
    lines.push('');
    for (const e of pack.bottleneck.evidence) {
      lines.push(`- ${e}`);
    }
    lines.push('');
    lines.push(`**Recommendation:** ${pack.bottleneck.recommendation}`);
  }
  lines.push('');

  lines.push('---');
  lines.push(`_Generated by PlatoVue. Data as of ${dateStr}. Confidence: ${pack.meta.confidence}._`);

  return lines.join('\n');
}
