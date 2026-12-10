// Pure helper functions extracted from CommandCenterV2.tsx
// No React dependencies — just data transforms for the Command Center.

import type { EvidenceRef } from '../../types/evidence';
import { format } from 'date-fns';
import { calendarDays } from '../../../shared/calendarDays';
import {
  CanonicalStage,
  Candidate,
  Event,
  HiringManagerFriction,
  OverviewMetrics,
  ReqHealthStatus,
} from '../../types';
import { isEffectiveHire } from '../../services/enrichment/selectors';
import { groupStageEntries, stageDurationsFromEntries, stageEnteredBy, stagesReachedFromEntries } from '../../services/enrichment/stageEntry';
import { normalizeStage } from '../../services/stageNormalization';
import { offerOutcomeOf } from '../../services/offerAnalysisService';
import type { StageMappingConfig } from '../../types/config';
import type { Requisition } from '../../types/entities';
import type { KPIMetric, BottleneckItem, PipelineStage, TeamCapacity } from './types';
import type { RecruiterWorkloadSummary } from '../../types/workloadTypes';
import { NA, formatTarget } from './format';
import { DEFAULT_PIPELINE_BENCHMARKS, getPerformanceStatus, type PerformanceStatus } from '../../types/pipelineTypes';
// The one accept-rate target: the tile, the brief and the help all read it.
import { ACCEPT_RATE_TARGET } from '../../types/kpiTargets';
import { acceptRatePoints } from '../common/qualityHelpContent';
import { stalledRule, STALLED_SEVERITY_RULE, HM_BOTTLENECK_RULE, PRIORITY_SCALE, OUTLOOK_TITLE, QUALITY_TARGETS } from '../../help/pageHelp/shared';

// The help drawer's shared sentences live in help/pageHelp; re-exported so
// the Command Center files keep one import.
export { stalledRule, STALLED_SEVERITY_RULE, HM_BOTTLENECK_RULE, PRIORITY_SCALE, OUTLOOK_TITLE };


/**
 * The hiring-manager feedback lines createBottlenecks reads: a median wait over
 * LISTED days puts the manager on the list, over CRITICAL days makes the row
 * critical (HM_BOTTLENECK_RULE says the same in words).
 */
export const HM_FEEDBACK_LISTED_DAYS = 3;
export const HM_FEEDBACK_CRITICAL_DAYS = 5;

/**
 * One severity band for a stalled-req count, read by the Health tile, the
 * Bottlenecks row and (through the row) the alert strip's critical count.
 * The tile's band is kept — it is the one the KPI contract tests pin: more
 * than 5 is critical, more than 2 is a warning, 1–2 is normal churn. The
 * Bottlenecks row used to go red at 5 and amber at 1, so the same 5 stalled
 * reqs were a "critical bottleneck" in the strip and amber in the tile.
 */
export function stalledSeverity(count: number): KPIMetric['status'] {
  return count > 5 ? 'bad' : count > 2 ? 'warn' : 'good';
}





/**
 * The Starts panel folds to a one-line notice when no accepted offer in scope
 * carries a start date and nothing is still loading; the full panel returns
 * the moment a start date is recorded, and stays while hires are loading.
 */
export function isStartsUnrecorded(
  starts: { recordsStartDates: boolean },
  computing: boolean,
  historyStatus: string,
): boolean {
  const loading = computing || historyStatus === 'loading';
  return !starts.recordsStartDates && !loading;
}


/**
 * The funnel's folded one-liner on a phone: the first and last stage as the
 * card prints them, and the card's own overall conversion (last ÷ first, a
 * decimal only under 1%). Null for an empty cohort, so the caller can fall
 * back to the method caption.
 */
export function funnelSummaryLine(stages: PipelineStage[]): string | null {
  if (stages.length === 0) return null;
  const first = stages[0];
  const last = stages[stages.length - 1];
  const head = `${first.count.toLocaleString()} ${first.name.toLowerCase()}`;
  if (stages.length === 1 || first.count === 0) return head;
  const pct = (last.count / first.count) * 100;
  const pctText = `${pct > 0 && pct < 1 ? pct.toFixed(1) : Math.round(pct)}%`;
  return `${head} → ${last.count.toLocaleString()} ${last.name.toLowerCase()} · ${pctText}`;
}

/**
 * A Health tile: a KPIMetric plus the prior-period comparison the Overview's
 * identical tiles already show (vs N · prior period). `lowerIsBetter` tints a
 * rise bad for time to fill.
 */
export interface HealthKPIMetric extends KPIMetric {
  priorValue?: string | number;
  priorLabel?: string;
  lowerIsBetter?: boolean;
}

/** The direction a number moved against the prior period, as OverviewTabV2 computes it. */
function trendOf(current: number, prior: number): KPIMetric['trend'] {
  return current > prior ? 'up' : current < prior ? 'down' : 'flat';
}

/**
 * The time-to-fill card's one line of context.
 *
 * States what was measured and how much. It deliberately does not name a
 * cause: the requisition open date is known to move forward in the ATS, but
 * which hires that explains is not established per hire, and a KPI card is
 * no place to assert a mechanism.
 */
export function ttfSubtitle(
  medianTTF: number | null,
  sample: number | null,
  notMeasured: number,
  startedAfterApplied: number,
  ddr: OverviewMetrics['dataDateRange'] | undefined,
  targetDays: number = DEFAULT_PIPELINE_BENCHMARKS.targetTotalTTF
): string {
  const measured = sample ?? 0;
  const total = measured + notMeasured;
  if (medianTTF === null) {
    if (total > 0) return `0 of ${total} hires measured — no requisition opened on or before its hire`;
    return (ddr && outOfRangeHint(ddr.allTimeHires, ddr.latestHire, 'hires')) ?? formatTarget('≤', targetDays, 'd', { leading: true });
  }
  const parts = [
    notMeasured > 0
      ? `${measured} of ${total} hires measured`
      : `${measured} ${measured === 1 ? 'hire' : 'hires'}`,
    // At or under the target grades good (getPerformanceStatus), hence ≤.
    formatTarget('≤', targetDays, 'd'),
  ];
  if (startedAfterApplied > 0) parts.push(`${startedAfterApplied} opened after the candidate applied`);
  return parts.join(' · ');
}

/**
 * Time to fill counts only the reqs that got filled. This is the other half:
 * how long every req still open today has waited so far, measured from its
 * opening date. Reqs with no opening date are counted, never guessed.
 */
export interface OpenReqAge {
  medianDays: number | null;
  /** Open reqs with an opening date (the ones behind the median). */
  measured: number;
  /** Open reqs with no opening date. */
  noOpenDate: number;
  /** The reqs behind `measured` and `noOpenDate`, so the tile opens what it counted. */
  measuredReqIds: string[];
  noOpenDateReqIds: string[];
}

export function openReqAge(openReqs: Requisition[], referenceDate: Date = new Date()): OpenReqAge {
  const ages: number[] = [];
  const measuredReqIds: string[] = [];
  const noOpenDateReqIds: string[] = [];
  for (const req of openReqs) {
    if (!req.opened_at) { noOpenDateReqIds.push(req.req_id); continue; }
    ages.push(Math.max(0, calendarDays(referenceDate, req.opened_at)));
    measuredReqIds.push(req.req_id);
  }
  return { medianDays: median(ages), measured: ages.length, noOpenDate: noOpenDateReqIds.length, measuredReqIds, noOpenDateReqIds };
}

export function openReqAgeSubtitle(age: OpenReqAge): string {
  if (age.medianDays === null) {
    return age.noOpenDate > 0 ? `0 of ${age.noOpenDate} open reqs have an opening date` : 'No open reqs';
  }
  const parts = [`${age.measured} open ${age.measured === 1 ? 'req' : 'reqs'} still unfilled`];
  if (age.noOpenDate > 0) parts.push(`${age.noOpenDate} with no open date`);
  return parts.join(' · ');
}

export function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

export function reqHealthStatusToScore(status: ReqHealthStatus): number {
  // Deterministic, user-facing score derived from hygiene status (no randomness).
  switch (status) {
    case ReqHealthStatus.ACTIVE:
      return 85;
    case ReqHealthStatus.STALLED:
      return 55;
    case ReqHealthStatus.AT_RISK:
      return 45;
    case ReqHealthStatus.ZOMBIE:
      return 20;
    default:
      return 50;
  }
}

/** Build a short hint when filtered metric is 0 but all-time data exists */
function outOfRangeHint(allTimeCount: number, latestDate: Date | null, label: string): string | null {
  if (allTimeCount === 0 || !latestDate) return null;
  return `${allTimeCount} ${label} total (latest ${format(latestDate, 'MMM yyyy')})`;
}

/**
 * Pipeline health's time-to-fill verdict as a tile status. At or under target
 * is good; "On track" (over target, inside the band Pipeline health still
 * calls on track) claims no colour; behind is a warning; critical is bad.
 */
const TTF_VERDICT: Record<PerformanceStatus, KPIMetric['status']> = {
  ahead: 'good',
  'on-track': 'neutral',
  behind: 'warn',
  critical: 'bad',
  'no-data': 'neutral',
};

// Helper to map dashboard state to V2 KPI metrics (V0 Health KPI pattern)
export function mapOverviewToKPIs(
  overview: OverviewMetrics | null,
  openReqCount: number,
  hmFriction: HiringManagerFriction[],
  activeCandidateCount: number,
  filteredStalledReqCount: number,
  openAge?: OpenReqAge,
  /** The configured time-to-fill target (Pipeline health settings). */
  ttfTargetDays: number = DEFAULT_PIPELINE_BENCHMARKS.targetTotalTTF,
  /**
   * The open reqs (ATS status Open) the Stalled tile is graded against, and
   * the on-hold ones it leaves out. Without it the Stalled line falls back to
   * openReqCount, which is open-only on every call that predates this.
   */
  reqScope?: { open: number; onHold: number }
): HealthKPIMetric[] {
  if (!overview) return [];

  const totalOffers = overview.totalOffers ?? 0;
  const medianTTF = overview.medianTTF ?? null; // days
  const acceptRate = overview.totalOfferAcceptanceRate ?? null; // ratio (0-1)
  // Printed with acceptRatePoints (a rate just under a cut never rounds up
  // across it) and graded on the unrounded rate, so 79.6% shows 79% amber
  // here as it does on Quality and Offers, never 80% green.
  const acceptRatePct = acceptRate !== null ? acceptRatePoints(acceptRate) : null;
  const stalledReqCount = filteredStalledReqCount;
  const ddr = overview.dataDateRange;
  // The prior period, exactly as the Overview's tiles compare against it
  // (the same service computed it). Stalled reqs has no prior: a req's past
  // activity state is not kept. Unset in demo, so no pill shows there.
  const prior = overview.priorPeriod;
  const ttfPrior: Pick<HealthKPIMetric, 'priorValue' | 'priorLabel' | 'trend' | 'lowerIsBetter'> = prior && prior.medianTTF !== null && medianTTF !== null
    ? { priorValue: `${Math.round(prior.medianTTF)}d`, priorLabel: prior.label, trend: trendOf(medianTTF, prior.medianTTF), lowerIsBetter: true }
    : { lowerIsBetter: true };
  const offersPrior: Pick<HealthKPIMetric, 'priorValue' | 'priorLabel' | 'trend'> = prior
    ? { priorValue: prior.offers, priorLabel: prior.label, trend: trendOf(totalOffers, prior.offers) }
    : {};
  const acceptPrior: Pick<HealthKPIMetric, 'priorValue' | 'priorLabel' | 'trend'> = prior && prior.acceptRate !== null && acceptRate !== null
    // Shown as every accept rate is (acceptRatePoints): a rate under a line never reads as on it.
    ? { priorValue: `${acceptRatePoints(prior.acceptRate)}%`, priorLabel: prior.label, trend: trendOf(acceptRate, prior.acceptRate) }
    : {};

  // Try medianHMDecisionLatency first, fallback to hmFriction average
  let hmDecisionLatencyDays: number | null = null;
  // Which path produced the number, so the tile names what it is: a median of
  // decision waits, or (fallback) an average of each HM's own median.
  let hmLatencyBasis: 'decisions' | 'hmAverage' | null = null;
  let hmLatencyHMCount = 0;

  const hmDecisionLatencyHours = overview.medianHMDecisionLatency ?? null;
  if (hmDecisionLatencyHours !== null) {
    hmDecisionLatencyDays = hmDecisionLatencyHours / 24;
    hmLatencyBasis = 'decisions';
  } else {
    // Fallback: compute from hmFriction feedbackLatencyMedian (like legacy ControlTowerTab)
    const hmLatencyValues = hmFriction
      .map(hm => hm.feedbackLatencyMedian !== null ? hm.feedbackLatencyMedian / 24 : null)
      .filter((v): v is number => v !== null);
    if (hmLatencyValues.length > 0) {
      hmDecisionLatencyDays = hmLatencyValues.reduce((a, b) => a + b, 0) / hmLatencyValues.length;
      hmLatencyBasis = 'hmAverage';
      hmLatencyHMCount = hmLatencyValues.length;
    }
  }

  // If HM latency is still unavailable, use Pipeline Ratio as 5th KPI instead
  const hasHMLatencyData = hmDecisionLatencyDays !== null;
  const decisionCount = overview.hmDecisionWaits?.length;
  const hmLatencySubtitle = hmLatencyBasis === 'hmAverage'
    ? `Average of HM medians · ${hmLatencyHMCount} ${hmLatencyHMCount === 1 ? 'HM' : 'HMs'}`
    : decisionCount !== undefined
      ? `Median wait · ${decisionCount} ${decisionCount === 1 ? 'decision' : 'decisions'}`
      : 'Median wait for a decision';
  const hmLatencyHelpText = hmLatencyBasis === 'hmAverage'
    ? 'Average of each hiring manager\'s median feedback wait (days); no decision after a last interview was measured.'
    : 'Median decision latency after last interview (days)';
  // Active candidates per open req (the ATS marks it Open); on-hold reqs are not open.
  const ratioReqCount = reqScope?.open ?? openReqCount;
  const pipelineRatio = ratioReqCount > 0 ? activeCandidateCount / ratioReqCount : 0;

  return [
    {
      id: 'ttf',
      confidenceMetricId: 'ttf',
      label: 'Median time to fill (TTF)',
      value: medianTTF !== null ? `${Math.round(medianTTF)}d` : NA,
      subtitle: ttfSubtitle(
        medianTTF,
        overview.medianTTFSample ?? null,
        overview.medianTTFExcluded ?? 0,
        overview.medianTTFStartedAfterApplied ?? 0,
        ddr,
        ttfTargetDays
      ),
      // Graded as Pipeline health grades the same number, against the same
      // configured target, so one median gets one verdict on every page.
      status: medianTTF === null
        ? 'neutral'
        : TTF_VERDICT[getPerformanceStatus(medianTTF, ttfTargetDays, ttfTargetDays * 1.5, false)],
      helpText: 'Median days from the opening a hire filled to their hire date — the start Greenhouse\'s own Time to Fill report uses. Hires whose requisition reported no open date on or before the hire are counted as not measured, never guessed.',
      ...ttfPrior,
    },
    ...(openAge ? [{
      id: 'days-open',
      label: 'Median days open',
      value: openAge.medianDays !== null ? `${Math.round(openAge.medianDays)}d` : NA,
      subtitle: openReqAgeSubtitle(openAge),
      // Same 30 / 45-day bands as time to fill: a req still open past the
      // TTF target is already behind it.
      status: (openAge.medianDays === null ? 'neutral' : openAge.medianDays > 45 ? 'bad' : openAge.medianDays > 30 ? 'warn' : 'good') as KPIMetric['status'],
      helpText: 'Median days since the opening date of every requisition still open today. Time to fill counts only the reqs that got filled; this is the other half — how long the unfilled ones have waited so far. Reqs with no opening date are counted separately, never guessed.',
    }] : []),
    {
      id: 'offers',
      // offer_volume uses absolute-count scoring (not all-candidate
      // completeness), so Offers Made only flags LOW when we have <3
      // captured offers — not whenever the funnel has normal attrition.
      confidenceMetricId: 'offer_volume',
      label: 'Offers made',
      value: totalOffers,
      subtitle: totalOffers === 0 && ddr
        ? (outOfRangeHint(ddr.allTimeOffers, ddr.latestOffer, 'offers') ?? 'Extended in the range')
        : 'Extended in the range',
      // No target backs a count of offers, so it carries no verdict colour.
      status: 'neutral',
      helpText: 'Offers extended in the selected period (historical throughput — not outstanding)',
      ...offersPrior,
    },
    {
      id: 'accept-rate',
      confidenceMetricId: 'offer_acceptance_rate',
      label: 'Offer accept rate',
      value: acceptRatePct !== null ? `${acceptRatePct}%` : NA,
      subtitle: acceptRatePct === null && ddr
        ? (outOfRangeHint(ddr.allTimeOffers, ddr.latestOffer, 'offers') ?? formatTarget('≥', ACCEPT_RATE_TARGET, '%', { leading: true }))
        : formatTarget('≥', ACCEPT_RATE_TARGET, '%', { leading: true }),
      // The bands every accept rate is graded by (QUALITY_TARGETS: healthy 80%, critical under 60%).
      status: acceptRate === null ? 'neutral' : acceptRate >= QUALITY_TARGETS.acceptHealthy ? 'good' : acceptRate >= QUALITY_TARGETS.acceptCritical ? 'warn' : 'bad',
      helpText: 'Accepted divided by decided offers (accepted + declined) among offers extended in the selected period. Offers still open are not counted.',
      ...acceptPrior,
    },
    {
      id: 'stalled',
      // No confidence mapping — Stalled Reqs is a hygiene signal, not a
      // field-completeness metric.
      label: 'Stalled reqs',
      value: stalledReqCount,
      // Graded against open reqs only (ATS status Open), the same count as the
      // Forecast's Open reqs; on-hold reqs are named beside it, never counted.
      subtitle: `of ${reqScope?.open ?? openReqCount} open reqs${reqScope && reqScope.onHold > 0 ? ` · ${reqScope.onHold} on hold, not counted` : ''}`,
      status: stalledSeverity(stalledReqCount),
      helpText: `Open reqs with no candidate activity for ${stalledRule()}. Same rule as the Data Health tab. ${STALLED_SEVERITY_RULE}.`,
    },
    // 5th KPI: HM Latency if data exists, otherwise Pipeline Ratio
    hasHMLatencyData
      ? {
          id: 'hm-latency',
          confidenceMetricId: 'hm_feedback_latency',
          label: 'HM latency',
          value: `${Math.round(hmDecisionLatencyDays!)}d`,
          subtitle: hmLatencySubtitle,
          status: hmDecisionLatencyDays! > 5 ? 'bad' : hmDecisionLatencyDays! > 3 ? 'warn' : 'good',
          helpText: hmLatencyHelpText,
        }
      : {
          id: 'pipeline-ratio',
          confidenceMetricId: 'pipeline_velocity',
          label: 'Pipeline ratio',
          value: `${pipelineRatio.toFixed(1)}:1`,
          subtitle: `${activeCandidateCount} active / ${ratioReqCount} open reqs`,
          status: pipelineRatio >= 8 ? 'good' : pipelineRatio >= 4 ? 'warn' : 'bad',
          helpText: 'Active candidates per open requisition. Target: 8x or higher for healthy pipeline.',
        },
  ];
}

// Helper to create bottlenecks/risks from dashboard data
// NOTE: This should NOT include actions - those have their own dedicated panel
export function createBottlenecks(
  overview: OverviewMetrics | null,
  hmFriction: HiringManagerFriction[],
  stalledReqCount: number,
  zombieReqCount: number
): BottleneckItem[] {
  const bottlenecks: BottleneckItem[] = [];

  // CRITICAL: Zombie reqs are abandoned (worst - show first)
  if (zombieReqCount > 0) {
    bottlenecks.push({
      id: 'zombie-reqs',
      type: 'stage',
      name: 'Zombie reqs',
      severity: 'bad',
      metric: 'No candidate activity for 30+ days',
      value: zombieReqCount,
      unit: 'count',
      // The metric is the signal and the row's one line; what to do is in the
      // drawer the row opens. No line of general cost: the doctrine keeps
      // signal, explanation or decision.
      impact: '',
      recommendation: 'Close each in Greenhouse, or ask its hiring manager if the role is still open',
    });
  }

  // Stalled reqs are at risk of becoming zombies. The row appears when the
  // shared band (stalledSeverity, the Health tile's) is a warning or worse,
  // so the strip, the row and the tile agree at every count.
  const stalledBand = stalledSeverity(stalledReqCount);
  if (stalledReqCount > 0 && stalledBand !== 'good') {
    bottlenecks.push({
      id: 'stalled-reqs',
      type: 'stage',
      name: 'Stalled reqs',
      severity: stalledBand,
      metric: `No candidate activity for ${stalledRule()}`,
      value: stalledReqCount,
      unit: 'count',
      impact: '',
      recommendation: 'Restart sourcing on each, or close it before it becomes a zombie',
    });
  }

  // Check for slow TTF
  if (overview?.medianTTF !== null && overview?.medianTTF !== undefined && overview.medianTTF > 45) {
    bottlenecks.push({
      id: 'ttf-slow',
      type: 'stage',
      name: 'Time to fill',
      severity: 'bad',
      metric: 'Median from opening to hire',
      value: Math.round(overview.medianTTF),
      unit: 'days',
      impact: '',
      recommendation: 'Review interview scheduling and decision turnaround times',
    });
  }

  // Check for HM friction
  if (hmFriction && hmFriction.length > 0) {
    const slowHMs = hmFriction
      .filter(hm => hm.feedbackLatencyMedian !== null)
      .map(hm => ({ ...hm, feedbackDays: (hm.feedbackLatencyMedian || 0) / 24 }))
      .filter(hm => hm.feedbackDays > HM_FEEDBACK_LISTED_DAYS);

    slowHMs.slice(0, 2).forEach((hm, idx) => {
      const waitDays = Math.round(hm.feedbackDays);
      const overdue = hm.missingFeedback?.count ?? 0;
      bottlenecks.push({
        id: `hm-slow-${idx}`,
        hmId: hm.hmId,
        type: 'department',
        name: `Slow HM feedback · ${hm.hmName || 'Unknown HM'}`,
        severity: hm.feedbackDays > HM_FEEDBACK_CRITICAL_DAYS ? 'bad' : 'warn',
        // The signal, from this hiring manager's own numbers: the median wait,
        // how many scorecards it was taken over, and the line it is listed over.
        metric: `${waitDays}d median wait${typeof hm.feedbackSampleSize === 'number' ? ` on ${hm.feedbackSampleSize.toLocaleString()} ${hm.feedbackSampleSize === 1 ? 'scorecard' : 'scorecards'}` : ''}, ${formatTarget('≤', HM_FEEDBACK_LISTED_DAYS, 'd')}`,
        value: waitDays,
        unit: 'days',
        // Interviews already past the feedback deadline with no scorecard: not
        // in the median, so they are said beside it.
        impact: overdue > 0 ? `${overdue.toLocaleString()} ${overdue === 1 ? 'interview' : 'interviews'} overdue for feedback now` : '',
        recommendation: '',
      });
    });
  }

  // A low accept rate, by the bands the Offer accept rate tile beside it uses
  // (QUALITY_TARGETS), so the row and the tile never grade one rate twice.
  if (
    overview?.totalOfferAcceptanceRate !== null &&
    overview?.totalOfferAcceptanceRate !== undefined &&
    overview.totalOfferAcceptanceRate < QUALITY_TARGETS.acceptHealthy
  ) {
    const acceptRatePct = acceptRatePoints(overview.totalOfferAcceptanceRate);
    bottlenecks.push({
      id: 'accept-rate-low',
      type: 'stage',
      name: 'Offer stage',
      severity: overview.totalOfferAcceptanceRate < QUALITY_TARGETS.acceptCritical ? 'bad' : 'warn',
      metric: 'Offer accept rate',
      value: acceptRatePct,
      unit: 'percent',
      impact: '',
      recommendation: 'Review compensation benchmarking and candidate experience',
    });
  }

  return bottlenecks;
}

/**
 * Funnel stage order. The Command Center funnel and the Data Health stage
 * coverage table read the same list, so a stage is named in exactly one place.
 */
export const FUNNEL_STAGE_ORDER: ReadonlyArray<{ stage: CanonicalStage; label: string }> = [
  { stage: CanonicalStage.APPLIED, label: 'Applied' },
  { stage: CanonicalStage.SCREEN, label: 'Screen' },
  { stage: CanonicalStage.HM_SCREEN, label: 'HM Screen' },
  { stage: CanonicalStage.ONSITE, label: 'Onsite' },
  { stage: CanonicalStage.FINAL, label: 'Final' },
  { stage: CanonicalStage.OFFER, label: 'Offer' },
  { stage: CanonicalStage.HIRED, label: 'Hired' },
];

const FUNNEL_STAGE_INDEX = new Map<CanonicalStage, number>(
  FUNNEL_STAGE_ORDER.map((s, i) => [s.stage, i])
);
const FUNNEL_LABEL_BY_STAGE = new Map<CanonicalStage, string>(
  FUNNEL_STAGE_ORDER.map(s => [s.stage, s.label])
);

/**
 * Count for one funnel stage. createPipelineStages collapses stages nobody
 * reached, so the returned array is variable-length and positional indexing
 * silently reads the wrong stage — always look a stage up by name.
 * Returns 0 when the stage collapsed (nobody reached it), which is a real
 * count, not missing data; callers guard "no cohort" on the entry stage.
 */
export function funnelStageCount(stages: PipelineStage[], stage: CanonicalStage): number {
  const label = FUNNEL_LABEL_BY_STAGE.get(stage);
  if (!label) return 0;
  return stages.find(s => s.name === label)?.count ?? 0;
}

/**
 * Build the pipeline funnel using max-stage-reached per candidate, derived
 * from stage entry events.
 *
 * Logic: find each candidate's highest stage from events, then forward-fill
 * all prior stages. If a candidate reached HM_SCREEN, they implicitly passed
 * through Applied and Screen — even if those events weren't logged.
 *
 * This produces a monotonically non-increasing funnel that reflects true
 * attrition, without requiring every intermediate event to be recorded.
 *
 * Stages with zero entries are collapsed so the funnel only shows stages
 * present in the data.
 */
export function createPipelineStages(
  candidates: Candidate[],
  stageMapping: StageMappingConfig,
  events?: Event[],
): PipelineStage[] {
  const order = FUNNEL_STAGE_ORDER;
  const stageIndex = FUNNEL_STAGE_INDEX;

  // ── Step 1: Find max stage reached per candidate from events ──

  const candidateMaxIdx = new Map<string, number>();
  // Track explicit stage entries per stage (Set of candidate IDs)
  const stageExplicitSets: Set<string>[] = order.map(() => new Set<string>());

  if (events && events.length > 0) {
    for (const e of events) {
      // Stage entry comes from ANY event carrying a destination stage, not
      // STAGE_CHANGE alone: ATS pulls record screens, interviews, offers,
      // hires, rejections and withdrawals as their own event types and never
      // emit a STAGE_CHANGE for them.
      const stage = stageEnteredBy(e, stageMapping);
      if (!stage) continue;
      const idx = stageIndex.get(stage);
      if (idx === undefined) continue; // terminal stages (REJECTED, WITHDREW) aren't in the funnel
      stageExplicitSets[idx].add(e.candidate_id);
      const prev = candidateMaxIdx.get(e.candidate_id) ?? -1;
      if (idx > prev) candidateMaxIdx.set(e.candidate_id, idx);
    }
  }

  // Field-based derivation runs unconditionally and takes a MAX with whatever
  // events told us. CSV imports give us rich STAGE_CHANGE events that drive
  // the funnel; Greenhouse backfills only emit a single STAGE_CHANGE for the
  // "applied" event (HIRE / OFFER_EXTENDED use different event_types), so
  // without this floor every candidate's max collapses to APPLIED and the
  // funnel renders as 100% conversion with one bar. current_stage is the
  // canonical stage Greenhouse showed when the application was last touched
  // (for rejected candidates that's the stage they were in at rejection),
  // which makes it a reliable max signal for the non-events case.
  for (const c of candidates) {
    let maxIdx = candidateMaxIdx.get(c.candidate_id) ?? -1;
    if (c.applied_at) maxIdx = Math.max(maxIdx, stageIndex.get(CanonicalStage.APPLIED) ?? -1);
    if (c.current_stage) {
      // current_stage is the raw ATS label for CSV tenants — normalize it
      // rather than casting, or the floor silently never applies.
      const canonical = normalizeStage(c.current_stage, stageMapping);
      const csIdx = canonical ? stageIndex.get(canonical) : undefined;
      if (csIdx !== undefined) maxIdx = Math.max(maxIdx, csIdx);
    }
    if (c.stage_timestamps?.screen_at) maxIdx = Math.max(maxIdx, stageIndex.get(CanonicalStage.SCREEN) ?? -1);
    if (c.stage_timestamps?.hm_screen_at) maxIdx = Math.max(maxIdx, stageIndex.get(CanonicalStage.HM_SCREEN) ?? -1);
    if (c.stage_timestamps?.onsite_at) maxIdx = Math.max(maxIdx, stageIndex.get(CanonicalStage.ONSITE) ?? -1);
    if (c.offer_extended_at) maxIdx = Math.max(maxIdx, stageIndex.get(CanonicalStage.OFFER) ?? -1);
    if (isEffectiveHire(c) && c.hired_at) {
      maxIdx = Math.max(maxIdx, stageIndex.get(CanonicalStage.HIRED) ?? -1);
    }
    if (maxIdx >= 0) candidateMaxIdx.set(c.candidate_id, maxIdx);
  }

  // ── Step 2: Forward-fill — each candidate counts in all stages ≤ their max ──

  const reachedCounts = new Array(order.length).fill(0);
  const explicitCounts = new Array(order.length).fill(0);
  // The candidates behind each count, so a bar opens exactly the people it counted.
  const reachedIds: string[][] = order.map(() => []);

  for (const [candidateId, maxIdx] of candidateMaxIdx) {
    for (let i = 0; i <= maxIdx; i++) {
      reachedCounts[i]++;
      reachedIds[i].push(candidateId);
    }
  }

  // Compute explicit counts per stage
  for (let i = 0; i < order.length; i++) {
    explicitCounts[i] = stageExplicitSets[i].size;
  }
  // In fallback branch (no events), explicit = reached (no distinction possible)
  if (!events || events.length === 0) {
    for (let i = 0; i < order.length; i++) {
      explicitCounts[i] = reachedCounts[i];
    }
  }

  // ── Step 3: Collapse stages with zero entries ──

  const populated: Array<{ stage: CanonicalStage; label: string; idx: number }> = [];
  for (let i = 0; i < order.length; i++) {
    if (reachedCounts[i] > 0) {
      populated.push({ ...order[i], idx: i });
    }
  }

  // ── Step 4: Stage duration medians ──
  //
  // With events, the stays come from stage entries (stageEntry.ts), the rule
  // Pipeline health reads: a stay runs from entering the stage to entering a
  // different one, and a stay of 180 days or more is not measured. Without
  // events (a bare candidate file) the stage timestamps on the rows are all
  // there is, so those pair up as before. A stage with no measured stay has
  // no median: null, never 0.

  const durations: Record<string, number[]> = {};
  order.forEach(s => { durations[s.stage] = []; });

  if (events && events.length > 0) {
    const cohortIds = new Set(candidates.map(c => c.candidate_id));
    const cohortEntries = new Map(
      [...groupStageEntries(events, stageMapping)].filter(([candidateId]) => cohortIds.has(candidateId)),
    );
    const stays = stageDurationsFromEntries(cohortEntries);
    for (const s of order) durations[s.stage] = stays.get(s.stage) ?? [];
  } else {
    for (const c of candidates) {
      const appliedAt = c.applied_at;
      const screenAt = c.stage_timestamps?.screen_at;
      const hmScreenAt = c.stage_timestamps?.hm_screen_at;
      const onsiteAt = c.stage_timestamps?.onsite_at;
      const offerAt = c.stage_timestamps?.offer_at || c.offer_extended_at;
      const hiredAt = c.hired_at;

      if (appliedAt && screenAt) {
        const d = calendarDays(screenAt, appliedAt);
        if (d >= 0 && d <= 365) durations[CanonicalStage.APPLIED].push(d);
      }
      if (screenAt && hmScreenAt) {
        const d = calendarDays(hmScreenAt, screenAt);
        if (d >= 0 && d <= 365) durations[CanonicalStage.SCREEN].push(d);
      }
      if (hmScreenAt && onsiteAt) {
        const d = calendarDays(onsiteAt, hmScreenAt);
        if (d >= 0 && d <= 365) durations[CanonicalStage.HM_SCREEN].push(d);
      }
      if (onsiteAt && offerAt) {
        const d = calendarDays(offerAt, onsiteAt);
        if (d >= 0 && d <= 365) durations[CanonicalStage.ONSITE].push(d);
      }
      if (offerAt && hiredAt) {
        const d = calendarDays(hiredAt, offerAt);
        if (d >= 0 && d <= 365) durations[CanonicalStage.OFFER].push(d);
      }
    }
  }

  // The Offer step's rate is accepted / decided (accepted + declined), the
  // Offer accept rate rule (offerOutcomeOf). An offer still waiting and one
  // closed with no candidate decision (company rejected, moved to another req,
  // undated withdrawal) are in neither half; they are counted beside the rate.
  // Only candidates with an offer in the data count: a candidate parked at an
  // Offer approval step with nothing sent is not an offer.
  const offerPopulated = populated.find(p => p.stage === CanonicalStage.OFFER);
  let offerAccepted = 0;
  let offerDeclined = 0;
  let offerPending = 0;
  let offerClosed = 0;
  if (offerPopulated) {
    const byId = new Map(candidates.map(c => [c.candidate_id, c]));
    for (const id of reachedIds[offerPopulated.idx]) {
      const c = byId.get(id);
      if (!c || (!c.offer_extended_at && !c.offer_accepted_at && !isEffectiveHire(c))) continue;
      const outcome = offerOutcomeOf(c).outcome;
      if (outcome === 'accepted') offerAccepted++;
      else if (outcome === 'declined') offerDeclined++;
      else if (outcome === 'closed') offerClosed++;
      else offerPending++;
    }
  }
  const offerDecided = offerAccepted + offerDeclined;

  return populated.map((s, i) => {
    const count = reachedCounts[s.idx];
    const next = populated[i + 1];
    const nextCount = next ? reachedCounts[next.idx] : 0;
    const medianDays = s.stage === CanonicalStage.HIRED ? null : median(durations[s.stage]);

    return {
      name: s.label,
      count,
      candidateIds: reachedIds[s.idx],
      explicitCount: explicitCounts[s.idx],
      // The median stay in the stage, in whole days; null where none was measured.
      avgDays: medianDays === null ? null : Math.round(medianDays),
      conversionRate: s.stage === CanonicalStage.OFFER
        ? (offerDecided > 0 ? Math.round((offerAccepted / offerDecided) * 100) : 0)
        : next && count > 0 ? Math.round((nextCount / count) * 100) : 0,
      ...(s.stage === CanonicalStage.OFFER
        ? { pendingCount: offerPending, acceptedCount: offerAccepted, declinedCount: offerDeclined, decidedCount: offerDecided, closedCount: offerClosed }
        : {}),
    };
  });
}

/** One funnel stage's split between recorded and inferred stage entries. */
export interface StageCoverageRow {
  stage: CanonicalStage;
  name: string;
  /** Candidates with an entry event into this stage (any event type carrying it). */
  explicit: number;
  /** Candidates who reached this stage but have no entry event for it. */
  inferred: number;
  /** explicit + inferred — every candidate in the cohort who reached this stage. */
  reached: number;
  /** explicit / reached, as a whole percent. reached > 0 for every returned row. */
  coveragePct: number;
  /** The candidates counted as recorded (with their entry time) and as inferred. */
  explicitRefs: EvidenceRef[];
  inferredIds: string[];
}

/**
 * How much of each stage's history is actually recorded, for one cohort.
 *
 * `reached` forward-fills from the highest funnel stage a candidate got to
 * (entry events of any type, current stage, offer / hire timestamps,
 * disposition). `explicit` counts only candidates with a real entry event for
 * that stage. The remainder is inferred: we know they passed through, but no
 * event carries a timestamp for it, so it contributes nothing to stage
 * durations.
 *
 * Both sides read the same cohort and the same events, so explicit ⊆ reached
 * by construction.
 */
export function computeStageCoverage(
  candidates: Candidate[],
  events: Event[],
  stageMapping: StageMappingConfig,
): StageCoverageRow[] {
  const entriesByCandidate = groupStageEntries(events, stageMapping);
  const reachedByCandidate = stagesReachedFromEntries(entriesByCandidate, candidates, stageMapping);

  const explicitCounts = new Array<number>(FUNNEL_STAGE_ORDER.length).fill(0);
  const reachedCounts = new Array<number>(FUNNEL_STAGE_ORDER.length).fill(0);
  const explicitRefs: EvidenceRef[][] = FUNNEL_STAGE_ORDER.map(() => []);
  const inferredIds: string[][] = FUNNEL_STAGE_ORDER.map(() => []);

  for (const c of candidates) {
    const reached = reachedByCandidate.get(c.candidate_id);
    if (!reached) continue;

    let maxIdx = -1;
    for (const stage of reached) {
      const idx = FUNNEL_STAGE_INDEX.get(stage);
      if (idx !== undefined && idx > maxIdx) maxIdx = idx;
    }
    if (maxIdx < 0) continue;

    const explicit = new Map<CanonicalStage, Date>();
    const entries = entriesByCandidate.get(c.candidate_id);
    if (entries) for (const e of entries) if (!explicit.has(e.stage)) explicit.set(e.stage, e.at);

    for (let i = 0; i <= maxIdx; i++) {
      reachedCounts[i]++;
      const at = explicit.get(FUNNEL_STAGE_ORDER[i].stage);
      if (at) { explicitCounts[i]++; explicitRefs[i].push({ candidateId: c.candidate_id, at }); }
      else inferredIds[i].push(c.candidate_id);
    }
  }

  const rows: StageCoverageRow[] = [];
  FUNNEL_STAGE_ORDER.forEach((s, i) => {
    const reached = reachedCounts[i];
    if (reached === 0) return;
    rows.push({
      stage: s.stage,
      name: s.label,
      explicit: explicitCounts[i],
      inferred: reached - explicitCounts[i],
      reached,
      coveragePct: Math.round((explicitCounts[i] / reached) * 100),
      explicitRefs: explicitRefs[i],
      inferredIds: inferredIds[i],
    });
  });
  return rows;
}

// Helper to create team capacity from lifecycle workload analysis
// Uses hours-based metrics (totalHours, capacityHours) from the lifecycle model
export function createTeamCapacityFromWorkload(
  recruiterSummaries: RecruiterWorkloadSummary[],
  teamLookup: Map<string, string> // recruiterId -> team name
): TeamCapacity[] {
  if (!recruiterSummaries.length) return [];

  const teamMap = new Map<string, TeamCapacity>();

  for (const recruiter of recruiterSummaries) {
    const team = teamLookup.get(recruiter.recruiterId) || 'Talent Acquisition';
    const existing = teamMap.get(team);

    if (existing) {
      existing.totalCapacity += recruiter.capacityHours;
      existing.usedCapacity += recruiter.totalHours;
      existing.headcount += 1;
      existing.openReqs += recruiter.reqCount;
      existing.utilization = existing.totalCapacity > 0
        ? Math.round((existing.usedCapacity / existing.totalCapacity) * 100)
        : 0;
    } else {
      teamMap.set(team, {
        team,
        totalCapacity: recruiter.capacityHours,
        usedCapacity: recruiter.totalHours,
        utilization: Math.round(recruiter.utilization * 100),
        headcount: 1,
        openReqs: recruiter.reqCount,
      });
    }
  }

  return Array.from(teamMap.values());
}
