// Pipeline Benchmark Service
// Calculates actual pipeline performance vs targets and generates insights

import { calendarDays } from '../../shared/calendarDays';
import {
  Requisition,
  Candidate,
  Event,
  User,
  CanonicalStage,
  HiringManagerFriction,
  MetricFilters,
  matchesDimensionFilter
} from '../types';
import { DashboardConfig } from '../types/config';
import {
  PipelineBenchmarkConfig,
  PipelineHealthSummary,
  StagePerformance,
  PipelineInsight,
  PerformanceStatus,
  HistoricalBenchmarkResult,
  DEFAULT_PIPELINE_BENCHMARKS,
  getPerformanceStatus,
  InsightSeverity
} from '../types/pipelineTypes';
import { collectStagesReached, groupStageEntries, stageDurationsFromEntries, stageStaysFromEntries, stagesReachedFromEntries } from './enrichment/stageEntry';
import { isEffectiveHire } from './enrichment/selectors';
import { summariseFillClock, type FillClockBreakdown } from './fillClock';
import { offerOutcomeOf } from './offerAnalysisService';
import { DEFAULT_SLA_POLICIES } from '../types/slaTypes';

/** The stage names people read, as the SLA settings name them. */
const STAGE_LABEL: Record<string, string> = Object.fromEntries(DEFAULT_SLA_POLICIES.map(p => [p.stage_key, p.display_name]));

/** The Offer response target in days: the org's SLA policy, else the default 72 hours. */
function offerSlaDays(config: DashboardConfig): number {
  const policy = (config.slaPolicies ?? DEFAULT_SLA_POLICIES).find(p => p.stage_key === 'OFFER' && p.enabled !== false)
    ?? DEFAULT_SLA_POLICIES.find(p => p.stage_key === 'OFFER');
  return Math.max(1, Math.round((policy?.sla_hours ?? 72) / 24));
}

// ===== UTILITY FUNCTIONS =====

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function percentile(values: number[], p: number): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.ceil((p / 100) * sorted.length) - 1;
  return sorted[Math.max(0, index)];
}

function getCanonicalStageName(stage: CanonicalStage): string {
  const names: Record<CanonicalStage, string> = {
    [CanonicalStage.LEAD]: 'Lead',
    [CanonicalStage.APPLIED]: 'Applied',
    [CanonicalStage.SCREEN]: 'Screen',
    [CanonicalStage.HM_SCREEN]: 'HM Screen',
    [CanonicalStage.ONSITE]: 'Onsite',
    [CanonicalStage.FINAL]: 'Final',
    [CanonicalStage.OFFER]: 'Offer',
    [CanonicalStage.HIRED]: 'Hired',
    [CanonicalStage.REJECTED]: 'Rejected',
    [CanonicalStage.WITHDREW]: 'Withdrawn'
  };
  return names[stage] || stage;
}

function isInDateRange(date: Date | null | undefined, filter: MetricFilters): boolean {
  if (!date) return false;
  return date >= filter.dateRange.startDate && date <= filter.dateRange.endDate;
}

// ===== MAIN CALCULATION FUNCTION =====

export function calculatePipelineHealth(
  requisitions: Requisition[],
  candidates: Candidate[],
  events: Event[],
  users: User[],
  hmFriction: HiringManagerFriction[],
  config: DashboardConfig,
  filter: MetricFilters
): PipelineHealthSummary {
  const benchmarks = config.pipelineBenchmarks || DEFAULT_PIPELINE_BENCHMARKS;

  // Filter data to match current filters
  const filteredReqs = requisitions.filter(r => matchesFilters(r, filter));
  const filteredReqIds = new Set(filteredReqs.map(r => r.req_id));
  const filteredCandidates = candidates.filter(c => filteredReqIds.has(c.req_id));
  const filteredEvents = events.filter(e => filteredReqIds.has(e.req_id));

  // Calculate stage-level performance
  const stagePerformance = calculateStagePerformance(
    filteredCandidates,
    filteredEvents,
    filteredReqs,
    users,
    hmFriction,
    benchmarks,
    config,
    filter
  );

  // Overall time to fill, from the one shared definition (services/fillClock.ts):
  // the clock starts at the opening the hire actually filled, not the job-level
  // open date, which ratchets forward in the ATS as the opening set changes.
  // This card used to run its own `hired_at - req.opened_at` and so read 40d
  // beside the Command Center's 49d on the same org and window.
  const fill = collectFillClock(filteredCandidates, filteredReqs, filter);

  // Nothing measurable stays null. `median(ttfValues) || 0` printed a literal
  // "0d" fill time and then graded that 0 against the target, which scores as
  // the best possible result — a verdict invented from no evidence.
  const actualMedianTTF = median(fill.days);
  const targetTTF = benchmarks.targetTotalTTF;
  const ttfVariance = actualMedianTTF === null ? null : actualMedianTTF - targetTTF;

  // Determine TTF status
  const ttfStatus: PerformanceStatus = actualMedianTTF === null
    ? 'no-data'
    : getPerformanceStatus(
      actualMedianTTF,
      targetTTF,
      targetTTF * 1.5, // Max is 150% of target
      false
    );

  // Calculate summary counts
  const stagesAhead = stagePerformance.filter(s => s.durationStatus === 'ahead' || s.passRateStatus === 'ahead').length;
  const stagesOnTrack = stagePerformance.filter(s => s.durationStatus === 'on-track' && s.passRateStatus === 'on-track').length;
  const stagesBehind = stagePerformance.filter(s => s.durationStatus === 'behind' || s.passRateStatus === 'behind').length;
  const stagesCritical = stagePerformance.filter(s => s.durationStatus === 'critical' || s.passRateStatus === 'critical').length;

  // Calculate overall health score (0-100). An ungraded signal costs no points,
  // so with nothing graded at all — no measurable hire and no stage observation
  // — the score would come out at 100 and the card would claim "AHEAD" from an
  // empty dataset. No graded signal means no score and no verdict.
  const hasGradedSignal = ttfStatus !== 'no-data' ||
    stagePerformance.some(s => s.durationStatus !== 'no-data' || s.passRateStatus !== 'no-data');
  const healthScore = hasGradedSignal
    ? calculateOverallHealthScore(stagePerformance, ttfStatus)
    : null;
  const scoreLoss = hasGradedSignal ? healthScoreLoss(stagePerformance, ttfStatus) : null;

  // Determine overall status
  const overallStatus: PerformanceStatus = healthScore === null ? 'no-data' :
    healthScore >= 80 ? 'ahead' :
    healthScore >= 60 ? 'on-track' :
    healthScore >= 40 ? 'behind' : 'critical';

  // Collect top insights across all stages
  const allInsights = stagePerformance.flatMap(s => s.insights);
  const topInsights = allInsights
    .sort((a, b) => severityOrder(b.severity) - severityOrder(a.severity))
    .slice(0, 5);

  return {
    overallStatus,
    healthScore,
    scoreLoss,
    targetTTF,
    actualMedianTTF,
    ttfVariance,
    ttfStatus,
    stagePerformance,
    stagesAhead,
    stagesOnTrack,
    stagesBehind,
    stagesCritical,
    topInsights,
    periodStart: filter.dateRange.startDate,
    periodEnd: filter.dateRange.endDate,
    // Hires whose clock could actually be measured — never the raw hire count.
    sampleSize: fill.measured,
    ttfMeasuredIds: fill.measuredIds,
    ttfNotMeasurableIds: fill.notMeasurableIds,
  };
}

function lowPassRateRecommendation(stage: CanonicalStage): string {
  switch (stage) {
    case CanonicalStage.SCREEN:
      return 'Tighten recruiter screening criteria — too many candidates entering the pipeline that aren\'t the right fit';
    case CanonicalStage.HM_SCREEN:
      return 'Align with hiring managers on submission quality — recruiters and HMs may be misaligned on the bar';
    case CanonicalStage.ONSITE:
      return 'Review interview rubrics and HM calibration — onsites should rarely drop most candidates';
    case CanonicalStage.FINAL:
      return 'Audit decision criteria with the hiring team — final-round drops often signal ambiguous requirements';
    case CanonicalStage.OFFER:
      return 'Investigate offer competitiveness (comp, role scope, start date) — accept rate matters most here';
    default:
      return 'Review rejection reasons and calibrate expectations with stakeholders';
  }
}

function severityOrder(severity: InsightSeverity): number {
  return { critical: 3, warning: 2, info: 1 }[severity];
}

// ===== STAGE PERFORMANCE CALCULATION =====

function calculateStagePerformance(
  candidates: Candidate[],
  events: Event[],
  requisitions: Requisition[],
  users: User[],
  hmFriction: HiringManagerFriction[],
  benchmarks: PipelineBenchmarkConfig,
  config: DashboardConfig,
  filter: MetricFilters
): StagePerformance[] {
  const results: StagePerformance[] = [];

  // Stage entries from any event type (ATS pulls record offers / hires as
  // their own event types, never as STAGE_CHANGE), sorted per candidate.
  const eventsByCandidate = groupStageEntries(events, config.stageMapping);

  // Stage stays (same rule and order as calculateStageDurations), so each
  // median carries the candidates and entry dates it was taken over.
  const stageStays = stageStaysFromEntries(eventsByCandidate, 180);

  // Calculate stage conversion rates
  const stageConversions = calculateStageConversions(candidates, events, config, filter, eventsByCandidate);

  // Build performance for each benchmark stage
  for (const benchmark of benchmarks.stages) {
    const stays = stageStays.get(benchmark.stage) || [];
    const durations = stays.map(s => s.days);
    const conversion = stageConversions.get(benchmark.stage);

    // Missing observations stay null. Substituting the target made an empty
    // stage read "actual = target" and graded it on-track/ahead, so a stage no
    // candidate ever entered looked like a stage hitting its benchmark.
    const actualMedianDays = median(durations);
    const actualP25Days = percentile(durations, 25);
    const actualP75Days = percentile(durations, 75);

    const durationVariance = actualMedianDays === null ? null : actualMedianDays - benchmark.targetDays;
    const durationStatus: PerformanceStatus = actualMedianDays === null
      ? 'no-data'
      : getPerformanceStatus(actualMedianDays, benchmark.targetDays, benchmark.maxDays, false);

    // A pass rate needs a denominator: nobody entered the stage → unknown.
    // For Offer the denominator is decided offers (accepted + declined); pending
    // and closed-without-decision ones wait outside it.
    const decidedCount = conversion ? conversion.decided : 0;
    const actualPassRate = conversion && decidedCount > 0 ? conversion.passRate : null;
    const passRateVariance = actualPassRate === null ? null : actualPassRate - benchmark.targetPassRate;
    const passRateStatus: PerformanceStatus = actualPassRate === null
      ? 'no-data'
      : getPerformanceStatus(actualPassRate, benchmark.targetPassRate, benchmark.minPassRate, true);

    // Generate insights for this stage
    const insights = generateStageInsights(
      benchmark.stage,
      actualMedianDays,
      benchmark.targetDays,
      benchmark.maxDays,
      actualPassRate,
      benchmark.targetPassRate,
      benchmark.minPassRate,
      durations.length,
      conversion?.entered || 0,
      conversion?.passed || 0,
      conversion?.rejected || 0,
      conversion?.withdrawn || 0,
      hmFriction,
      users,
      conversion?.pendingAgeDays ?? [],
      offerSlaDays(config),
      conversion?.pending ?? 0,
      conversion?.pendingOffersOut ?? 0,
      conversion?.declined ?? 0,
      conversion?.decided ?? 0
    );

    const primaryBlocker = insights.find(i => i.severity === 'critical')?.message ||
      insights.find(i => i.severity === 'warning')?.message || null;

    results.push({
      stage: benchmark.stage,
      stageName: getCanonicalStageName(benchmark.stage),
      targetDays: benchmark.targetDays,
      maxDays: benchmark.maxDays,
      actualMedianDays,
      actualP25Days,
      actualP75Days,
      durationVariance,
      durationStatus,
      durationSampleSize: durations.length,
      durationStays: stays,
      targetPassRate: benchmark.targetPassRate,
      minPassRate: benchmark.minPassRate,
      actualPassRate,
      passRateVariance,
      passRateStatus,
      passRateSampleSize: conversion?.entered || 0,
      candidatesEntered: conversion?.entered || 0,
      candidatesPassed: conversion?.passed || 0,
      candidatesRejected: conversion?.rejected || 0,
      candidatesWithdrawn: conversion?.withdrawn || 0,
      enteredIds: conversion?.enteredIds ?? [],
      passedIds: conversion?.passedIds ?? [],
      candidatesPending: conversion?.pending ?? 0,
      candidatesDecided: conversion?.decided ?? 0,
      candidatesDeclined: conversion?.declined ?? 0,
      candidatesClosed: conversion?.closed ?? 0,
      declinedOfferIds: conversion?.declinedIds ?? [],
      closedOfferIds: conversion?.closedIds ?? [],
      pendingOfferIds: conversion?.pendingIds ?? [],
      pendingOfferAgeDays: conversion?.pendingAgeDays ?? [],
      insights,
      primaryBlocker
    });
  }

  return results;
}

// ===== STAGE DURATIONS =====

function calculateStageDurations(
  eventsByCandidate: ReturnType<typeof groupStageEntries>
): Map<CanonicalStage, number[]> {
  return stageDurationsFromEntries(eventsByCandidate, 180);
}

// ===== STAGE CONVERSIONS =====

interface StageConversionData {
  entered: number;
  passed: number;
  rejected: number;
  withdrawn: number;
  passRate: number;
  enteredIds: string[];
  passedIds: string[];
  /** Offer stage: offers out with no answer yet, kept out of the denominator. */
  pending: number;
  pendingIds: string[];
  pendingAgeDays: number[];
  /** Of the pending, how many have an offer actually out (the rest sit in the Offer stage — approvals — with nothing sent yet). */
  pendingOffersOut: number;
  /** Offer stage: offers the candidate answered, accepted + declined (offerOutcomeOf). The pass-rate denominator. Other stages: entered. */
  decided: number;
  /** Offer stage: the candidate declined (or withdrew after the offer went out). */
  declined: number;
  declinedIds: string[];
  /** Offer stage: closed with no candidate decision (company rejected, moved to another req, undated withdrawal). In neither half of the rate. */
  closed: number;
  closedIds: string[];
}

function calculateStageConversions(
  candidates: Candidate[],
  events: Event[],
  config: DashboardConfig,
  filter: MetricFilters,
  /** Entries already grouped by the caller; avoids a second pass over events. */
  groupedEntries?: ReturnType<typeof groupStageEntries>
): Map<CanonicalStage, StageConversionData> {
  const conversions = new Map<CanonicalStage, StageConversionData>();

  // Stages each candidate reached: any event with a destination stage,
  // current stage, offer / hire timestamps, terminal disposition.
  const candidateStages = groupedEntries
    ? stagesReachedFromEntries(groupedEntries, candidates, config.stageMapping)
    : collectStagesReached(candidates, events, config.stageMapping);

  // Define stage progression order
  const stageOrder = [
    CanonicalStage.SCREEN,
    CanonicalStage.HM_SCREEN,
    CanonicalStage.ONSITE,
    CanonicalStage.OFFER,
    CanonicalStage.HIRED
  ];

  const candidateById = new Map(candidates.map(c => [c.candidate_id, c]));
  const now = new Date();

  // Calculate conversions for each stage
  for (let i = 0; i < stageOrder.length - 1; i++) {
    const fromStage = stageOrder[i];
    const toStage = stageOrder[i + 1];

    let entered = 0;
    let passed = 0;
    let rejected = 0;
    let withdrawn = 0;
    const enteredIds: string[] = [];
    const passedIds: string[] = [];
    const pendingIds: string[] = [];
    const pendingAgeDays: number[] = [];
    let pendingOffersOut = 0;
    const declinedIds: string[] = [];
    const closedIds: string[] = [];

    for (const [id, stages] of candidateStages) {
      // The Offer stage is evidenced by an offer, not by a stage name: an
      // approval step mapped to Offer holds candidates with nothing sent yet,
      // and they belong to the stage before, not to the offer funnel.
      if (fromStage === CanonicalStage.OFFER) {
        const c = candidateById.get(id);
        if (!c?.offer_extended_at && !c?.offer_accepted_at) continue;
      }
      if (stages.has(fromStage)) {
        entered++;
        enteredIds.push(id);
        // The Offer step is read per offer with offerOutcomeOf, the rule the
        // accept rate uses: accepted (or hired) passes, declined is a loss,
        // pending waits, closed (company rejected / moved / undated
        // withdrawal) is no candidate decision. An accepted offer has passed
        // the Offer stage even before the start date lands as a hire.
        if (fromStage === CanonicalStage.OFFER) {
          const c = candidateById.get(id)!;
          const outcome = offerOutcomeOf(c).outcome;
          if (stages.has(toStage) || outcome === 'accepted') {
            passed++;
            passedIds.push(id);
          } else if (outcome === 'declined') {
            declinedIds.push(id);
            if (stages.has(CanonicalStage.WITHDREW)) withdrawn++;
          } else if (outcome === 'closed') {
            // No candidate decision: the company rejected, moved them, or an
            // undated withdrawal. Not a withdrawal-after-offer count.
            closedIds.push(id);
            if (stages.has(CanonicalStage.REJECTED)) rejected++;
          } else {
            pendingIds.push(id);
            pendingOffersOut++;
            // Calendar days, as Outstanding offers counts an offer's days out
            // (daysOut): an offer sent Oct 22 has waited 10 days on Nov 1.
            // Whole wall-clock days read 9 across the night the clocks go back.
            if (c.offer_extended_at) pendingAgeDays.push(Math.max(0, calendarDays(now, c.offer_extended_at)));
          }
        } else if (stages.has(toStage)) {
          passed++;
          passedIds.push(id);
        } else if (stages.has(CanonicalStage.REJECTED)) {
          rejected++;
        } else if (stages.has(CanonicalStage.WITHDREW)) {
          withdrawn++;
        }
      }
    }

    const pending = pendingIds.length;
    // Offer: accepted + declined. Every other stage: everyone who entered.
    const decided = fromStage === CanonicalStage.OFFER ? passed + declinedIds.length : entered;
    conversions.set(fromStage, {
      entered,
      passed,
      rejected,
      withdrawn,
      passRate: decided > 0 ? passed / decided : 0,
      enteredIds,
      passedIds,
      pending,
      pendingIds,
      pendingAgeDays,
      pendingOffersOut,
      decided,
      declined: declinedIds.length,
      declinedIds,
      closed: closedIds.length,
      closedIds,
    });
  }

  return conversions;
}

// ===== TTF CALCULATION =====

/**
 * The hires whose fill clock this window can measure, summarised by the shared
 * definition. Hires with no ATS-supplied start are counted as not measurable
 * rather than dropped silently or floored at zero.
 */
function collectFillClock(
  candidates: Candidate[],
  requisitions: Requisition[],
  filter: MetricFilters
): FillClockBreakdown {
  const reqMap = new Map(requisitions.map(r => [r.req_id, r]));

  return summariseFillClock(
    candidates
      .filter(c => isEffectiveHire(c) && c.hired_at && isInDateRange(c.hired_at, filter))
      .map(c => ({ candidate: c, req: reqMap.get(c.req_id) }))
  );
}

// ===== INSIGHT GENERATION =====

function generateStageInsights(
  stage: CanonicalStage,
  /** null = no observed durations; no duration insight can be drawn. */
  actualDays: number | null,
  targetDays: number,
  maxDays: number,
  /** null = nobody entered the stage; no pass-rate insight can be drawn. */
  actualPassRate: number | null,
  targetPassRate: number,
  minPassRate: number,
  durationSampleSize: number,
  candidatesEntered: number,
  candidatesPassed: number,
  candidatesRejected: number,
  candidatesWithdrawn: number,
  hmFriction: HiringManagerFriction[],
  users: User[],
  pendingAgeDays: number[] = [],
  slaDays: number = 3,
  pendingCount: number = pendingAgeDays.length,
  pendingOffersOut: number = pendingCount,
  /** Offer stage: offers the candidate declined, and decided offers (accepted + declined), the rate's own numbers. */
  offersDeclined: number = 0,
  offersDecided: number = candidatesEntered
): PipelineInsight[] {
  const insights: PipelineInsight[] = [];
  const stageName = getCanonicalStageName(stage);

  // Offers still out. Nothing says they will be declined, so this is a
  // count and an age, never a rate: the ones past the response target are
  // the ones to chase.
  if (stage === CanonicalStage.OFFER && pendingCount > 0) {
    const pending = pendingCount;
    const over = pendingAgeDays.filter(d => d > slaDays).length;
    const oldest = pendingAgeDays.length ? Math.max(...pendingAgeDays) : null;
    const composition = oldest !== null ? `${pending} ${pending === 1 ? 'offer' : 'offers'} out with no answer yet · oldest ${oldest}d` : `${pending} ${pending === 1 ? 'offer' : 'offers'} out with no answer yet`;
    if (over > 0) {
      insights.push({
        category: 'bottleneck',
        // Critical when the overdue are the rule, not the exception.
        severity: over >= 3 && over >= pending / 2 ? 'critical' : 'warning',
        message: `${over} of ${pending} pending ${pending === 1 ? 'offer has' : 'offers have'} waited longer than the ${slaDays}-day response target`,
        dataPoint: composition,
        recommendation: 'Chase the oldest first. A pending offer is not a decline; one that has gone quiet past the target usually is.',
      });
    } else {
      insights.push({
        category: 'positive',
        severity: 'info',
        message: `${pending} pending ${pending === 1 ? 'offer' : 'offers'}, all within the ${slaDays}-day response target`,
        dataPoint: composition,
        recommendation: 'Nothing to chase yet.',
      });
    }
  }

  // Duration insights — only where a duration was actually observed.
  if (actualDays !== null && actualDays > maxDays) {
    insights.push({
      category: 'bottleneck',
      severity: 'critical',
      message: `${stageName} taking ${actualDays.toFixed(0)}d vs ${targetDays}d target`,
      dataPoint: `${((actualDays - targetDays) / targetDays * 100).toFixed(0)}% over target`,
      recommendation: `Investigate ${stageName} bottlenecks - consider process changes or additional resources`
    });
  } else if (actualDays !== null && actualDays > targetDays) {
    insights.push({
      category: 'bottleneck',
      severity: 'warning',
      message: `${stageName} slightly behind at ${actualDays.toFixed(0)}d vs ${targetDays}d target`,
      dataPoint: `${(actualDays - targetDays).toFixed(1)} days over`,
      recommendation: `Monitor ${stageName} closely for further delays`
    });
  } else if (actualDays !== null && actualDays < targetDays * 0.7) {
    insights.push({
      category: 'positive',
      severity: 'info',
      message: `${stageName} running efficiently at ${actualDays.toFixed(0)}d`,
      dataPoint: `${((targetDays - actualDays) / targetDays * 100).toFixed(0)}% faster than target`,
      recommendation: 'Consider this stage for best practice documentation'
    });
  }

  // Pass rate insights. Recommendations are stage-aware so adjacent alerts
  // (e.g. Screen + HM Screen both firing) don't render word-for-word
  // identical follow-ups.
  if (actualPassRate !== null && actualPassRate < minPassRate) {
    insights.push({
      category: 'rejection-rate',
      severity: 'critical',
      message: `${stageName} pass rate critically low at ${(actualPassRate * 100).toFixed(0)}%`,
      // The Offer rate is accepted over decided offers, so its loss is the declines.
      dataPoint: stage === CanonicalStage.OFFER
        ? `${offersDeclined} of ${offersDecided} decided offers were declined`
        : `${candidatesRejected + candidatesWithdrawn} of ${candidatesEntered} candidates didn't advance`,
      recommendation: lowPassRateRecommendation(stage),
    });
  } else if (actualPassRate !== null && actualPassRate < targetPassRate) {
    insights.push({
      category: 'rejection-rate',
      severity: 'warning',
      message: `${stageName} pass rate below target at ${(actualPassRate * 100).toFixed(0)}%`,
      dataPoint: `Target: ${(targetPassRate * 100).toFixed(0)}%, Actual: ${(actualPassRate * 100).toFixed(0)}%`,
      recommendation: lowPassRateRecommendation(stage),
    });
  }

  // HM-specific insights for HM_SCREEN stage
  if (stage === CanonicalStage.HM_SCREEN && actualDays !== null && actualDays > targetDays) {
    const slowHMs = hmFriction
      .filter(h => h.feedbackLatencyMedian && h.feedbackLatencyMedian > 48)
      .sort((a, b) => (b.feedbackLatencyMedian || 0) - (a.feedbackLatencyMedian || 0))
      .slice(0, 3);

    if (slowHMs.length > 0) {
      insights.push({
        category: 'hm-latency',
        severity: actualDays > maxDays ? 'critical' : 'warning',
        message: `HM feedback delays impacting ${stageName} duration`,
        dataPoint: `${slowHMs.length} HMs averaging 48+ hr feedback time`,
        recommendation: 'Schedule standing feedback syncs with slow HMs',
        affectedEntities: slowHMs.map(h => ({
          id: h.hmId,
          name: h.hmName,
          value: h.feedbackLatencyMedian || 0
        }))
      });
    }
  }

  // Volume insights
  if (candidatesEntered < 10 && durationSampleSize < 5) {
    insights.push({
      category: 'volume',
      severity: 'info',
      message: `Low sample size for ${stageName} (${candidatesEntered} candidates)`,
      dataPoint: 'Metrics may not be statistically significant',
      recommendation: 'Expand date range or wait for more data'
    });
  }

  // Withdrawal insights
  // Offer: a candidate who withdrew after the offer went out is a decline, over decided offers.
  const withdrawalBase = stage === CanonicalStage.OFFER ? offersDecided : candidatesEntered;
  const withdrawalRate = withdrawalBase > 0 ? candidatesWithdrawn / withdrawalBase : 0;
  if (withdrawalRate > 0.15) {
    insights.push({
      category: 'rejection-rate',
      severity: withdrawalRate > 0.25 ? 'critical' : 'warning',
      message: `High withdrawal rate at ${stageName}: ${(withdrawalRate * 100).toFixed(0)}%`,
      dataPoint: stage === CanonicalStage.OFFER
        ? `${candidatesWithdrawn} of ${offersDecided} decided offers ended in a withdrawal`
        : `${candidatesWithdrawn} of ${candidatesEntered} candidates withdrew`,
      recommendation: 'Survey withdrawn candidates, review candidate experience'
    });
  }

  return insights;
}

// ===== OVERALL HEALTH SCORE =====

function calculateOverallHealthScore(
  stagePerformance: StagePerformance[],
  ttfStatus: PerformanceStatus
): number {
  const loss = healthScoreLoss(stagePerformance, ttfStatus);
  const score = 100 - loss.ttf - loss.durations - loss.passRates;
  return Math.max(0, Math.min(100, Math.round(score)));
}

/**
 * Where the health score's points went, by signal: time to fill against its
 * target, stage durations, and stage pass rates. The score is 100 less these.
 */
export function healthScoreLoss(
  stagePerformance: StagePerformance[],
  ttfStatus: PerformanceStatus
): { ttf: number; durations: number; passRates: number } {
  // TTF impact (30% weight)
  const ttfPenalty = {
    ahead: 0,
    'on-track': 5,
    behind: 15,
    critical: 30,
    // Unknown is not a failure: an ungraded stage costs no points rather than
    // inventing one. Sample sizes tell the user what is actually measured.
    'no-data': 0
  }[ttfStatus];

  // Stage performance impact (70% weight, split evenly)
  const stageWeight = 70 / stagePerformance.length;
  const stagePenaltyShare: Record<PerformanceStatus, number> = {
    ahead: 0,
    'on-track': 0.1,
    behind: 0.4,
    critical: 0.7,
    'no-data': 0
  };

  let durations = 0;
  let passRates = 0;
  for (const stage of stagePerformance) {
    // A stage's penalty is the mean of its duration and pass-rate penalties.
    durations += (stagePenaltyShare[stage.durationStatus] / 2) * stageWeight;
    passRates += (stagePenaltyShare[stage.passRateStatus] / 2) * stageWeight;
  }

  return { ttf: ttfPenalty, durations, passRates };
}

// ===== FILTER MATCHING =====

// Exported for regression testing — this is the filter boundary that decides
// which reqs enter a cohort, so it deserves direct test coverage.
export function matchesFilters(req: Requisition, filter: MetricFilters): boolean {
  if (filter.recruiterIds?.length && !filter.recruiterIds.includes(req.recruiter_id)) {
    return false;
  }
  if (!matchesDimensionFilter(req.function as string | null, filter.functions)) {
    return false;
  }
  if (!matchesDimensionFilter(req.business_unit, filter.businessUnits)) {
    return false;
  }
  if (!matchesDimensionFilter(req.cost_center ?? null, filter.costCenters)) {
    return false;
  }
  if (!matchesDimensionFilter(req.level, filter.levels)) {
    return false;
  }
  if (!matchesDimensionFilter(req.job_family, filter.jobFamilies)) {
    return false;
  }
  if (!matchesDimensionFilter(req.location_region, filter.regions)) {
    return false;
  }
  if (filter.locationTypes?.length && !filter.locationTypes.includes(req.location_type ?? '')) {
    return false;
  }
  if (filter.hiringManagerIds?.length && !filter.hiringManagerIds.includes(req.hiring_manager_id)) {
    return false;
  }
  return true;
}

// ===== GENERATE HISTORICAL BENCHMARKS =====

export function generateHistoricalBenchmarks(
  requisitions: Requisition[],
  candidates: Candidate[],
  events: Event[],
  config: DashboardConfig
): HistoricalBenchmarkResult {
  const notes: string[] = [];

  // Get closed reqs for TTF (must have both dates)
  const closedReqs = requisitions.filter(r => r.closed_at && r.opened_at);
  const ttfValues = closedReqs
    .map(r => calendarDays(r.closed_at!, r.opened_at!)) // Both guaranteed by filter above
    .filter(t => t > 0 && t < 365);

  // Where the history has nothing to say, the target already set stays (and
  // the notes say so): a suggestion is never an assumed number.
  const current = config.pipelineBenchmarks ?? DEFAULT_PIPELINE_BENCHMARKS;
  const measuredTTF = median(ttfValues);
  const medianTTF = measuredTTF ?? current.targetTotalTTF;
  notes.push(`Based on ${ttfValues.length} closed requisitions`);
  if (measuredTTF === null) notes.push('No closed requisition to measure time to fill: your current target is kept');

  // Calculate stage durations
  const eventsByCandidate = groupStageEntries(events, config.stageMapping);
  const stageDurations = calculateStageDurations(eventsByCandidate);
  const reachedByCandidate = stagesReachedFromEntries(eventsByCandidate, candidates, config.stageMapping);

  // Build stage benchmarks
  const stages = [
    CanonicalStage.SCREEN,
    CanonicalStage.HM_SCREEN,
    CanonicalStage.ONSITE,
    CanonicalStage.OFFER
  ];

  const stageBenchmarks = stages.map(stage => {
    const durations = stageDurations.get(stage) || [];
    const medianDays = median(durations);
    const p75Days = percentile(durations, 75);

    // Calculate pass rate
    const candidateStages = reachedByCandidate;

    const stageIndex = stages.indexOf(stage);
    const nextStage = stageIndex < stages.length - 1 ? stages[stageIndex + 1] : CanonicalStage.HIRED;

    let entered = 0;
    let passed = 0;
    for (const [, candStages] of candidateStages) {
      if (candStages.has(stage)) {
        entered++;
        if (candStages.has(nextStage)) passed++;
      }
    }

    const kept = current.stages.find(s => s.stage === stage) ?? DEFAULT_PIPELINE_BENCHMARKS.stages.find(s => s.stage === stage)!;
    const name = STAGE_LABEL[stage] ?? stage;
    if (medianDays === null) notes.push(`No completed ${name} stay: its current day targets are kept`);
    if (entered === 0) notes.push(`Nobody entered ${name}: its current pass-rate targets are kept`);
    const passRate = entered > 0 ? passed / entered : kept.targetPassRate;

    return {
      stage,
      targetDays: medianDays ?? kept.targetDays,
      maxDays: p75Days ?? (medianDays !== null ? medianDays * 1.5 : kept.maxDays),
      targetPassRate: passRate,
      minPassRate: entered > 0 ? Math.max(0.1, passRate - 0.15) : kept.minPassRate
    };
  });

  // Determine confidence
  const sampleSize = ttfValues.length;
  const confidence = sampleSize >= 50 ? 'high' : sampleSize >= 20 ? 'medium' : 'low';

  if (confidence === 'low') {
    notes.push('Limited data - consider using defaults until more data is available');
  }

  // Get date range (closedReqs already guaranteed to have opened_at and closed_at)
  const allDates: Date[] = [
    ...closedReqs.map(r => r.opened_at!),
    ...closedReqs.map(r => r.closed_at!)
  ];

  const dataRange = {
    start: allDates.length > 0 ? new Date(allDates.reduce((earliest, date) => Math.min(earliest, date.getTime()), Infinity)) : new Date(),
    end: allDates.length > 0 ? new Date(allDates.reduce((latest, date) => Math.max(latest, date.getTime()), -Infinity)) : new Date()
  };

  return {
    benchmarks: {
      stages: stageBenchmarks,
      targetTotalTTF: medianTTF,
      lastUpdated: new Date(),
      source: 'historical'
    },
    confidence,
    sampleSize,
    dataRange,
    notes
  };
}
