// Pre-Mortem Service
// Deterministic risk scoring and failure prediction for requisitions

import { calendarDays } from '../../shared/calendarDays';
import { Requisition, Candidate, Event, RequisitionStatus, CanonicalStage } from '../types/entities';
import type { StageMappingConfig } from '../types/config';
import { DEFAULT_CONFIG } from '../types/config';
import { normalizeStage } from './stageNormalization';
import { groupStageEntries, stageStaysFromEntries } from './enrichment/stageEntry';
import { MIN_COHORT_HIRES } from './cohortConstants';
import { assessReqHealth } from './reqHealthService';
import { ReqHealthStatus } from '../types/dataHygieneTypes';
import { HMPendingAction } from '../types/hmTypes';
import { ActionType, ActionOwnerType, ActionPriority, ActionItem, generateActionId } from '../types/actionTypes';
import {
  PreMortemResult,
  PreMortemScoringContext,
  RiskDriver,
  RiskEvidence,
  RecommendedIntervention,
  ComparableHistory,
  ConfidenceAssessment,
  FailureMode,
  RiskScoringWeights,
  RiskThresholds,
  DEFAULT_RISK_WEIGHTS,
  DEFAULT_RISK_THRESHOLDS,
  scoreToRiskBand,
  generateInterventionId,
} from '../types/preMortemTypes';

// ===== MEASURED INPUTS =====

/**
 * What the scoring reads from the data rather than assumes (2026-11-01: the
 * model compared every role with a fixed 45-day time to fill and a fixed
 * 7-day stage, neither measured anywhere).
 */
export interface PreMortemOptions {
  /** How the data's stage names map to the funnel (the Offer stage check). */
  stageMapping?: StageMappingConfig;
  /** The time to fill a role is held to when it has no cohort benchmark: a measured median (riskTTFBenchmarks), or null. */
  fallbackTTF?: number | null;
  /**
   * The open roles' median completed stay at each stage (stages with at least
   * MIN_COHORT_HIRES stays): what a role's stays are compared with, stage by stage.
   */
  openRoleStageMedianDays?: Map<CanonicalStage, number>;
  /** This role's completed stays in days, by stage, when the batch measured them. */
  reqStageStayDays?: Map<CanonicalStage, number[]>;
}

const median = (values: number[]): number | null => {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
};

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Each completed stay on these events, in exact days, by stage (the
 * stage-entry rule). Exact, not whole days: rounded down, a same-day stay is 0
 * and a median of them says the stage took no time.
 */
function completedStayDays(events: Event[], mapping: StageMappingConfig): Map<CanonicalStage, number[]> {
  const days = new Map<CanonicalStage, number[]>();
  for (const [stage, stays] of stageStaysFromEntries(groupStageEntries(events, mapping))) {
    days.set(stage, stays.map(stay => stay.ms / DAY_MS));
  }
  return days;
}

/** The median stay at each stage across these roles, for stages with at least MIN_COHORT_HIRES stays. */
function stageMedianDays(staysByRole: Iterable<Map<CanonicalStage, number[]>>): Map<CanonicalStage, number> {
  const pooled = new Map<CanonicalStage, number[]>();
  for (const stays of staysByRole) {
    for (const [stage, days] of stays) {
      const list = pooled.get(stage) ?? [];
      for (const d of days) list.push(d);
      pooled.set(stage, list);
    }
  }
  const medians = new Map<CanonicalStage, number>();
  for (const [stage, days] of pooled) if (days.length >= MIN_COHORT_HIRES) medians.set(stage, median(days)!);
  return medians;
}

/**
 * A role's pace: its median completed stay against the median of what the
 * open roles took at the same stages, stay for stay. Like with like: a role
 * whose candidates have got further (longer stages) is not slower for it.
 * Unknown below MIN_COHORT_HIRES comparable stays, or when those stages took
 * no time at all.
 */
function stagePaceRatio(own: Map<CanonicalStage, number[]>, across: Map<CanonicalStage, number>): number | null {
  const ownDays: number[] = [];
  const expectedDays: number[] = [];
  for (const [stage, days] of own) {
    const typical = across.get(stage);
    if (typical === undefined) continue;
    for (const d of days) {
      ownDays.push(d);
      expectedDays.push(typical);
    }
  }
  if (ownDays.length < MIN_COHORT_HIRES) return null;
  const expected = median(expectedDays)!;
  return expected > 0 ? median(ownDays)! / expected : null;
}

// ===== CONTEXT BUILDING =====

/**
 * Build scoring context for a single requisition.
 */
export function buildScoringContext(
  req: Requisition,
  candidates: Candidate[],
  events: Event[],
  hmActions: HMPendingAction[],
  benchmarkTTF: number | null = null,
  options: PreMortemOptions = {}
): PreMortemScoringContext {
  const mapping = options.stageMapping ?? DEFAULT_CONFIG.stageMapping;
  const now = new Date();

  // Calculate days open
  // Data truth: no opened date means age is unknown, not zero.
  const daysOpen = req.opened_at ? calendarDays(now, req.opened_at) : null;

  // Filter candidates for this req
  const reqCandidates = candidates.filter(c => c.req_id === req.req_id);

  // Count active candidates (not rejected/withdrawn/hired)
  const activeCandidates = reqCandidates.filter(c =>
    c.disposition === 'Active' ||
    (!c.disposition && c.current_stage !== CanonicalStage.REJECTED && c.current_stage !== CanonicalStage.WITHDREW)
  );

  // Candidates in offer stage
  // The stage as the funnel names it: a raw ATS stage name never equals 'OFFER'.
  const candidatesInOffer = reqCandidates.filter(c =>
    normalizeStage(c.current_stage, mapping) === CanonicalStage.OFFER && c.disposition === 'Active'
  );

  // Max days in offer stage
  let daysInOfferMax: number | null = null;
  if (candidatesInOffer.length > 0) {
    const offerDays = candidatesInOffer
      .filter(c => c.current_stage_entered_at)
      .map(c => calendarDays(now, c.current_stage_entered_at!));
    if (offerDays.length > 0) {
      daysInOfferMax = offerDays.reduce((maximum, days) => Math.max(maximum, days), -Infinity);
    }
  }

  // HM pending actions for this req
  const reqHMActions = hmActions.filter(a => a.reqId === req.req_id);
  const hmPendingCount = reqHMActions.length;

  // Average HM latency (if we have data)
  let hmAvgLatency: number | null = null;
  if (reqHMActions.length > 0) {
    const latencies = reqHMActions.map(a => a.daysWaiting);
    hmAvgLatency = latencies.reduce((sum, d) => sum + d, 0) / latencies.length;
  }

  // Stage pace: this role's completed stays against the open roles' at the
  // same stages (both by the stage-entry rule: any event that records a
  // stage). Unknown, not assumed, without the open roles' stays to compare.
  let stageVelocityRatio: number | null = null;
  if (options.openRoleStageMedianDays) {
    const own = options.reqStageStayDays ?? completedStayDays(events.filter(e => e.req_id === req.req_id), mapping);
    stageVelocityRatio = stagePaceRatio(own, options.openRoleStageMedianDays);
  }

  // Get req health assessment
  const healthAssessment = assessReqHealth(req, candidates, events);
  const isStalled = healthAssessment.status === ReqHealthStatus.STALLED;
  const isZombie = healthAssessment.status === ReqHealthStatus.ZOMBIE;
  const isAtRisk = healthAssessment.status === ReqHealthStatus.AT_RISK;

  return {
    days_open: daysOpen,
    active_candidate_count: activeCandidates.length,
    candidates_in_offer: candidatesInOffer.length,
    days_in_offer_max: daysInOfferMax,
    hm_pending_actions: hmPendingCount,
    hm_avg_latency_days: hmAvgLatency,
    stage_velocity_ratio: stageVelocityRatio,
    is_stalled: isStalled,
    is_zombie: isZombie,
    is_at_risk: isAtRisk,
    // The role's cohort benchmark, else the workspace's own median; never an assumed number.
    benchmark_ttf: benchmarkTTF || options.fallbackTTF || null,
  };
}

// ===== RISK SCORING =====

interface RiskFactorScore {
  key: string;
  score: number;         // 0-100 severity for this factor
  weight: number;        // Weight from config
  weightedScore: number; // score * (weight/100)
  evidence: RiskEvidence;
  severity: 'critical' | 'high' | 'medium' | 'low';
}

/**
 * Calculate individual risk factor scores.
 */
export function calculateRiskFactors(
  context: PreMortemScoringContext,
  weights: RiskScoringWeights = DEFAULT_RISK_WEIGHTS,
  thresholds: RiskThresholds = DEFAULT_RISK_THRESHOLDS
): RiskFactorScore[] {
  const factors: RiskFactorScore[] = [];

  // 1. Pipeline Gap Score
  const pipelineScore = calculatePipelineScore(context, thresholds);
  factors.push({
    key: 'pipeline_gap',
    score: pipelineScore.score,
    weight: weights.pipeline_gap,
    weightedScore: pipelineScore.score * (weights.pipeline_gap / 100),
    evidence: pipelineScore.evidence,
    severity: pipelineScore.severity,
  });

  // 2. Days Open Score (Age vs Benchmark)
  const ageScore = calculateAgeScore(context, thresholds);
  factors.push({
    key: 'days_open',
    score: ageScore.score,
    weight: weights.days_open,
    weightedScore: ageScore.score * (weights.days_open / 100),
    evidence: ageScore.evidence,
    severity: ageScore.severity,
  });

  // 3. Stage Velocity Score
  const velocityScore = calculateVelocityScore(context);
  factors.push({
    key: 'stage_velocity',
    score: velocityScore.score,
    weight: weights.stage_velocity,
    weightedScore: velocityScore.score * (weights.stage_velocity / 100),
    evidence: velocityScore.evidence,
    severity: velocityScore.severity,
  });

  // 4. HM Latency Score
  const hmScore = calculateHMLatencyScore(context, thresholds);
  factors.push({
    key: 'hm_latency',
    score: hmScore.score,
    weight: weights.hm_latency,
    weightedScore: hmScore.score * (weights.hm_latency / 100),
    evidence: hmScore.evidence,
    severity: hmScore.severity,
  });

  // 5. Offer Decay Score
  const offerScore = calculateOfferDecayScore(context, thresholds);
  factors.push({
    key: 'offer_decay',
    score: offerScore.score,
    weight: weights.offer_decay,
    weightedScore: offerScore.score * (weights.offer_decay / 100),
    evidence: offerScore.evidence,
    severity: offerScore.severity,
  });

  // 6. Req Health Score (Zombie/Stalled)
  const healthScore = calculateReqHealthScore(context);
  factors.push({
    key: 'req_health',
    score: healthScore.score,
    weight: weights.req_health,
    weightedScore: healthScore.score * (weights.req_health / 100),
    evidence: healthScore.evidence,
    severity: healthScore.severity,
  });

  return factors;
}

function calculatePipelineScore(
  context: PreMortemScoringContext,
  thresholds: RiskThresholds
): { score: number; evidence: RiskEvidence; severity: 'critical' | 'high' | 'medium' | 'low' } {
  const count = context.active_candidate_count;

  let score: number;
  let severity: 'critical' | 'high' | 'medium' | 'low';
  let description: string;

  if (count === 0) {
    score = 100;
    severity = 'critical';
    description = 'No active candidates in pipeline';
  } else if (count <= thresholds.thin_pipeline_threshold) {
    score = 70 - (count * 10); // 60, 50, 40 for 1, 2, 3 candidates
    severity = count === 1 ? 'high' : 'medium';
    description = `Only ${count} active candidate${count > 1 ? 's' : ''} in pipeline`;
  } else {
    score = Math.max(0, 30 - (count * 3)); // Decreases as pipeline grows
    severity = 'low';
    description = `${count} active candidates in pipeline`;
  }

  return {
    score,
    severity,
    evidence: {
      metric_key: 'pipeline_health',
      actual_value: count,
      benchmark_value: 5, // Target: at least 5 active candidates
      variance: count === 0 ? -100 : ((count - 5) / 5) * 100,
      unit: 'candidates',
      description,
    },
  };
}

function calculateAgeScore(
  context: PreMortemScoringContext,
  thresholds: RiskThresholds
): { score: number; evidence: RiskEvidence; severity: 'critical' | 'high' | 'medium' | 'low' } {
  const daysOpen = context.days_open;
  const benchmark = context.benchmark_ttf;

  if (benchmark === null) {
    // No time to fill to hold the role to: age is not assessed (the role's
    // health factor still sees a stalled or long-open role).
    return {
      score: 0,
      severity: 'low',
      evidence: {
        metric_key: 'time_to_fill',
        actual_value: daysOpen ?? 0,
        unit: 'days',
        description: 'No time-to-fill benchmark measured; age not assessed',
      },
    };
  }

  if (daysOpen === null) {
    // No opened date: age contributes no risk and no evidence.
    return {
      score: 0,
      severity: 'low',
      evidence: {
        metric_key: 'time_to_fill',
        actual_value: 0,
        benchmark_value: benchmark,
        unit: 'days',
        description: 'Opened date missing; age not assessed',
      },
    };
  }

  const ratio = daysOpen / benchmark;

  let score: number;
  let severity: 'critical' | 'high' | 'medium' | 'low';
  let description: string;

  if (ratio >= thresholds.age_critical_multiplier) {
    score = 100;
    severity = 'critical';
    description = `Open ${daysOpen}d, ${ratio.toFixed(1)}x expected TTF`;
  } else if (ratio >= thresholds.age_warning_multiplier) {
    score = 50 + (ratio - 1.5) * 100; // 50-100 range
    severity = 'high';
    description = `Open ${daysOpen}d, ${ratio.toFixed(1)}x expected TTF`;
  } else if (ratio >= 1.0) {
    score = 30 + (ratio - 1.0) * 40; // 30-50 range
    severity = 'medium';
    description = `Open ${daysOpen}d, at expected TTF`;
  } else {
    score = ratio * 30; // 0-30 range
    severity = 'low';
    description = `Open ${daysOpen}d, within expected TTF`;
  }

  return {
    score: Math.min(100, Math.max(0, score)),
    severity,
    evidence: {
      metric_key: 'time_to_fill',
      actual_value: daysOpen,
      benchmark_value: benchmark,
      variance: ((daysOpen - benchmark) / benchmark) * 100,
      unit: 'days',
      description,
    },
  };
}

function calculateVelocityScore(
  context: PreMortemScoringContext
): { score: number; evidence: RiskEvidence; severity: 'critical' | 'high' | 'medium' | 'low' } {
  const ratio = context.stage_velocity_ratio;

  if (ratio === null) {
    // Pace not measured is not slow pace: it adds no risk and no "slower than
    // benchmark" action (the confidence says the pace is missing).
    return {
      score: 0,
      severity: 'low',
      evidence: {
        metric_key: 'stage_velocity',
        actual_value: 0,
        unit: 'ratio',
        description: 'Stage pace not measured',
      },
    };
  }

  let score: number;
  let severity: 'critical' | 'high' | 'medium' | 'low';
  let description: string;

  if (ratio >= 2.5) {
    score = 100;
    severity = 'critical';
    description = `Stage velocity ${ratio.toFixed(1)}x slower than benchmark`;
  } else if (ratio >= 1.5) {
    score = 50 + (ratio - 1.5) * 50;
    severity = 'high';
    description = `Stage velocity ${ratio.toFixed(1)}x slower than benchmark`;
  } else if (ratio >= 1.0) {
    score = 20 + (ratio - 1.0) * 60;
    severity = 'medium';
    description = `Stage velocity ${ratio.toFixed(1)}x benchmark`;
  } else {
    score = ratio * 20;
    severity = 'low';
    description = `Stage velocity ${ratio.toFixed(1)}x benchmark (faster)`;
  }

  return {
    score: Math.min(100, Math.max(0, score)),
    severity,
    evidence: {
      metric_key: 'stage_velocity',
      actual_value: ratio,
      benchmark_value: 1.0,
      variance: (ratio - 1.0) * 100,
      unit: 'ratio',
      description,
    },
  };
}

function calculateHMLatencyScore(
  context: PreMortemScoringContext,
  thresholds: RiskThresholds
): { score: number; evidence: RiskEvidence; severity: 'critical' | 'high' | 'medium' | 'low' } {
  const pendingCount = context.hm_pending_actions;
  const avgLatency = context.hm_avg_latency_days;

  if (pendingCount === 0) {
    return {
      score: 0,
      severity: 'low',
      evidence: {
        metric_key: 'hm_latency',
        actual_value: 0,
        unit: 'actions',
        description: 'No pending HM actions',
      },
    };
  }

  // A pending action with no measured HM wait is not a 0-day wait, and not a
  // delay either: nothing is known, so the factor scores nothing.
  if (avgLatency == null) {
    return {
      score: 0,
      severity: 'low',
      evidence: {
        metric_key: 'hm_latency',
        actual_value: pendingCount,
        unit: 'actions',
        description: `${pendingCount} HM ${pendingCount === 1 ? 'action' : 'actions'} pending; HM wait not measured`,
      },
    };
  }

  const latency = avgLatency;
  let score: number;
  let severity: 'critical' | 'high' | 'medium' | 'low';
  let description: string;

  if (latency >= thresholds.hm_latency_critical_days) {
    score = 80 + (pendingCount * 5); // 85-100 based on count
    severity = 'critical';
    description = `${pendingCount} HM ${pendingCount === 1 ? 'action' : 'actions'} pending, avg ${latency.toFixed(0)}d wait`;
  } else if (latency >= thresholds.hm_latency_warning_days) {
    score = 50 + (latency * 5) + (pendingCount * 3);
    severity = 'high';
    description = `${pendingCount} HM ${pendingCount === 1 ? 'action' : 'actions'} pending, avg ${latency.toFixed(0)}d wait`;
  } else {
    score = 20 + (pendingCount * 5);
    severity = 'medium';
    description = `${pendingCount} HM ${pendingCount === 1 ? 'action' : 'actions'} pending, avg ${latency.toFixed(0)}d wait`;
  }

  return {
    score: Math.min(100, Math.max(0, score)),
    severity,
    evidence: {
      metric_key: 'hm_latency',
      actual_value: latency,
      benchmark_value: 2, // Target: 2 days response time
      variance: latency > 0 ? ((latency - 2) / 2) * 100 : 0,
      unit: 'days',
      description,
    },
  };
}

function calculateOfferDecayScore(
  context: PreMortemScoringContext,
  thresholds: RiskThresholds
): { score: number; evidence: RiskEvidence; severity: 'critical' | 'high' | 'medium' | 'low' } {
  const candidatesInOffer = context.candidates_in_offer;
  const daysInOffer = context.days_in_offer_max;

  if (candidatesInOffer === 0) {
    return {
      score: 0,
      severity: 'low',
      evidence: {
        metric_key: 'offer_decay',
        actual_value: 0,
        unit: 'days',
        description: 'No candidates in offer stage',
      },
    };
  }

  const days = daysInOffer || 0;
  let score: number;
  let severity: 'critical' | 'high' | 'medium' | 'low';
  let description: string;

  if (days >= thresholds.offer_decay_critical_days) {
    score = 90 + Math.min(10, days - thresholds.offer_decay_critical_days);
    severity = 'critical';
    description = `Offer pending ${days}d - high decline risk`;
  } else if (days >= thresholds.offer_decay_warning_days) {
    score = 50 + (days - thresholds.offer_decay_warning_days) * 8;
    severity = 'high';
    description = `Offer pending ${days}d - follow up needed`;
  } else {
    score = days * 10;
    severity = days >= 3 ? 'medium' : 'low';
    description = `Offer pending ${days}d`;
  }

  return {
    score: Math.min(100, Math.max(0, score)),
    severity,
    evidence: {
      metric_key: 'offer_decay',
      actual_value: days,
      benchmark_value: 3, // Target: accept within 3 days
      variance: days > 0 ? ((days - 3) / 3) * 100 : 0,
      unit: 'days',
      description,
    },
  };
}

function calculateReqHealthScore(
  context: PreMortemScoringContext
): { score: number; evidence: RiskEvidence; severity: 'critical' | 'high' | 'medium' | 'low' } {
  let score: number;
  let severity: 'critical' | 'high' | 'medium' | 'low';
  let description: string;

  if (context.is_zombie) {
    score = 100;
    severity = 'critical';
    description = 'Zombie req - no activity 30+ days';
  } else if (context.is_stalled) {
    score = 70;
    severity = 'high';
    description = 'Stalled req - no activity 14-30 days';
  } else if (context.is_at_risk) {
    score = 50;
    severity = 'medium';
    description = 'At-risk - open 120+ days with thin pipeline';
  } else {
    score = 0;
    severity = 'low';
    description = 'Req health is active';
  }

  return {
    score,
    severity,
    evidence: {
      metric_key: 'req_health',
      actual_value: score,
      unit: 'status',
      description,
    },
  };
}

// ===== FAILURE MODE DETECTION =====

/**
 * Determine the primary failure mode based on risk factors.
 */
export function determineFailureMode(factors: RiskFactorScore[]): FailureMode {
  // Sort by weighted score (highest first)
  const sorted = [...factors].sort((a, b) => b.weightedScore - a.weightedScore);

  // The highest scoring factor that is a concern: a low-severity one ("6
  // active candidates", "within expected TTF") names no failure, whatever its
  // weight, so a role with nothing of concern reads unknown, not "Empty pipeline".
  const topFactor = sorted.find(f => f.severity !== 'low');
  if (!topFactor) return 'UNKNOWN';

  // Map factor key to failure mode
  const modeMapping: Record<string, FailureMode> = {
    pipeline_gap: 'EMPTY_PIPELINE',
    hm_latency: 'HM_DELAY',
    offer_decay: 'OFFER_RISK',
    days_open: 'AGING_DECAY',
    stage_velocity: 'STALLED_PIPELINE',
    req_health: topFactor.evidence.description.includes('Zombie') ? 'AGING_DECAY' : 'STALLED_PIPELINE',
  };

  // Check for complexity mismatch (high age + low pipeline = complexity issue)
  const pipelineFactor = factors.find(f => f.key === 'pipeline_gap');
  const ageFactor = factors.find(f => f.key === 'days_open');
  if (
    pipelineFactor &&
    ageFactor &&
    pipelineFactor.score >= 70 &&
    ageFactor.score >= 50 &&
    topFactor.key === 'pipeline_gap'
  ) {
    return 'COMPLEXITY_MISMATCH';
  }

  return modeMapping[topFactor.key] || 'UNKNOWN';
}

// ===== INTERVENTION GENERATION =====

/**
 * Generate recommended interventions based on risk factors.
 */
export function generateInterventions(
  reqId: string,
  factors: RiskFactorScore[],
  failureMode: FailureMode
): RecommendedIntervention[] {
  const interventions: RecommendedIntervention[] = [];

  // Sort factors by weighted score
  const topFactors = [...factors]
    .filter(f => f.score >= 30) // Only consider significant factors
    .sort((a, b) => b.weightedScore - a.weightedScore)
    .slice(0, 3);

  for (const factor of topFactors) {
    const intervention = createInterventionForFactor(reqId, factor, failureMode);
    if (intervention) {
      interventions.push(intervention);
    }
  }

  return interventions;
}

function createInterventionForFactor(
  reqId: string,
  factor: RiskFactorScore,
  failureMode: FailureMode
): RecommendedIntervention | null {
  const interventionTemplates: Record<string, {
    action_type: ActionType;
    owner_type: ActionOwnerType;
    title: string;
    description: string;
    priority: ActionPriority;
    impact: string;
    steps: string[];
  }> = {
    pipeline_gap: {
      action_type: 'SOURCE_CANDIDATES',
      owner_type: 'RECRUITER',
      title: 'Emergency pipeline sourcing',
      description: 'Pipeline is critically thin or empty. Immediate sourcing needed.',
      priority: factor.severity === 'critical' ? 'P0' : 'P1',
      impact: 'Could add 3-5 candidates within 1 week',
      steps: [
        'Review job posting and refresh if stale',
        'Activate sourcing channels (LinkedIn, referrals)',
        'Consider expanding search criteria',
        'Request recruiter support if needed',
      ],
    },
    hm_latency: {
      action_type: 'FEEDBACK_DUE',
      owner_type: 'HIRING_MANAGER',
      title: 'HM response needed',
      description: 'Hiring manager actions are overdue. Escalate for resolution.',
      priority: factor.severity === 'critical' ? 'P0' : 'P1',
      impact: 'Could reduce TTF by 3-5 days',
      steps: [
        'Send reminder to hiring manager',
        'Schedule sync meeting if no response',
        'Escalate to HM manager if critical',
        'Document delays in tracking system',
      ],
    },
    offer_decay: {
      action_type: 'FOLLOW_UP_OFFERS',
      owner_type: 'RECRUITER',
      title: 'Offer follow-up required',
      description: 'Offer is pending too long. Risk of candidate declining.',
      priority: 'P0', // Offers always urgent
      impact: 'Could save offer acceptance',
      steps: [
        'Call candidate to understand concerns',
        'Address any compensation questions',
        'Set firm decision deadline',
        'Prepare backup candidate if available',
      ],
    },
    days_open: {
      action_type: 'REVIEW_STALLED_REQS',
      owner_type: 'TA_OPS',
      title: 'Review aging requisition',
      description: 'Req has been open longer than expected. Review viability.',
      priority: factor.severity === 'critical' ? 'P0' : 'P1',
      impact: 'Could identify root cause and correct course',
      steps: [
        'Review req requirements for feasibility',
        'Check if salary band is competitive',
        'Consider role level adjustment',
        'Discuss with HM about expectations',
      ],
    },
    stage_velocity: {
      action_type: 'STREAMLINE_PROCESS',
      owner_type: 'TA_OPS',
      title: 'Streamline interview process',
      description: 'Stage progression is slower than benchmark. Review bottlenecks.',
      priority: 'P1',
      impact: 'Could reduce stage duration by 2-3 days',
      steps: [
        'Identify slowest stages in funnel',
        'Check interviewer availability',
        'Consider consolidating interview rounds',
        'Set SLAs for feedback turnaround',
      ],
    },
    req_health: {
      action_type: 'REVIEW_ZOMBIE_REQS',
      owner_type: 'RECRUITER',
      title: 'Revive or close zombie req',
      description: 'Req has no recent activity. Decide to revive or close.',
      priority: factor.severity === 'critical' ? 'P0' : 'P1',
      impact: 'Could free up recruiter capacity or restart momentum',
      steps: [
        'Contact hiring manager for status',
        'Determine if role still needed',
        'If needed, create action plan to restart',
        'If not, close req and update tracking',
      ],
    },
  };

  const template = interventionTemplates[factor.key];
  if (!template) return null;

  // Lead with the req's own fact, not the template's generic verb: the brief
  // prints the first step as the "next move", and "Review req requirements
  // for feasibility" on every aging req tells the reader nothing.
  const steps = [...template.steps];
  const fact = factor.evidence?.description?.trim();
  if (fact) {
    const decision: Record<string, string> = {
      days_open: 'decide keep, re-scope, or close',
      pipeline_gap: 'source now or pause the req',
      hm_latency: 'chase the hiring manager for a decision',
      offer_stall: 'follow up on the offer today',
      stage_velocity: 'unblock the slowest stage',
    };
    const verb = decision[factor.key];
    if (verb) steps[0] = `${fact.replace(/\.$/, '')}: ${verb}`;
  }

  return {
    intervention_id: generateInterventionId(reqId, template.action_type, template.owner_type),
    action_type: template.action_type,
    owner_type: template.owner_type,
    title: template.title,
    description: template.description,
    priority: template.priority,
    estimated_impact: template.impact,
    steps,
  };
}

// ===== COMPARABLE HISTORY =====

/**
 * Find comparable historical requisitions for context.
 */
interface HistoryTotals {
  count: number;
  positiveDays: number;
  positiveCount: number;
}

function createHistoryLookup(allReqs: Requisition[]): (req: Requisition) => ComparableHistory[] {
  const exact = new Map<string, HistoryTotals>();
  const functions = new Map<Requisition['function'], HistoryTotals>();
  const global: HistoryTotals = { count: 0, positiveDays: 0, positiveCount: 0 };
  const cohortKey = (req: Requisition) => JSON.stringify(
    [req.function, req.level, req.location_type].map(value => [typeof value, value])
  );
  const add = (totals: HistoryTotals, days: number) => {
    totals.count += 1;
    if (days > 0) {
      totals.positiveDays += days;
      totals.positiveCount += 1;
    }
  };
  for (const req of allReqs) {
    if (req.status !== RequisitionStatus.Closed || !req.closed_at || !req.opened_at) continue;
    const days = calendarDays(req.closed_at, req.opened_at);
    const key = cohortKey(req);
    if (!exact.has(key)) exact.set(key, { count: 0, positiveDays: 0, positiveCount: 0 });
    if (!functions.has(req.function)) functions.set(req.function, { count: 0, positiveDays: 0, positiveCount: 0 });
    add(exact.get(key)!, days);
    add(functions.get(req.function)!, days);
    add(global, days);
  }
  const average = (totals: HistoryTotals) => totals.positiveCount ? Math.round(totals.positiveDays / totals.positiveCount) : 0;
  return req => {
    const match = exact.get(cohortKey(req));
    if (match && match.count >= 3) {
      return [{
        cohort_key: [req.function, req.level, req.location_type].filter(Boolean).join(' - ') || 'Similar roles',
        count: match.count,
        outcome_summary: `Avg ${average(match)}d TTF, ${match.count} historical hires`,
      }];
    }
    const functionMatch = req.function ? functions.get(req.function) : undefined;
    if (req.function && functionMatch && functionMatch.count >= 3) {
      return [{
        cohort_key: req.function,
        count: functionMatch.count,
        outcome_summary: `Avg ${average(functionMatch)}d TTF across ${functionMatch.count} ${req.function} roles`,
      }];
    }
    return global.count >= 3 ? [{
      cohort_key: 'All roles',
      count: global.count,
      outcome_summary: `Org avg ${average(global)}d TTF across ${global.count} hires`,
    }] : [];
  };
}

export function findComparableHistory(req: Requisition, allReqs: Requisition[]): ComparableHistory[] {
  return createHistoryLookup(allReqs)(req);
}

// ===== CONFIDENCE ASSESSMENT =====

/**
 * Assess confidence in the pre-mortem result.
 */
export function assessConfidence(
  context: PreMortemScoringContext,
  comparableHistory: ComparableHistory[]
): ConfidenceAssessment {
  let confidence: 'HIGH' | 'MED' | 'LOW';
  let reasons: string[] = [];

  // Check data completeness
  const hasVelocityData = context.stage_velocity_ratio !== null;
  const hasBenchmark = context.benchmark_ttf !== null;
  const hasHistory = comparableHistory.length > 0 && comparableHistory[0].count >= 5;

  // Calculate confidence score
  let confidenceScore = 0;

  if (hasVelocityData) confidenceScore += 30;
  if (hasBenchmark) confidenceScore += 30;
  if (hasHistory) confidenceScore += 40;

  if (confidenceScore >= 70) {
    confidence = 'HIGH';
    reasons.push('Strong historical data available');
    if (hasVelocityData) reasons.push('Stage velocity data available');
  } else if (confidenceScore >= 40) {
    confidence = 'MED';
    if (!hasVelocityData) reasons.push('Limited stage progression data');
    if (!hasHistory) reasons.push('Few comparable historical reqs');
  } else {
    confidence = 'LOW';
    reasons.push('Limited data for comparison');
    if (!hasVelocityData) reasons.push('No stage velocity data');
    if (!hasHistory) reasons.push('No comparable history');
  }
  // Whatever the level: age was skipped, and nothing else on the result says so.
  if (!hasBenchmark) reasons.push('No time-to-fill benchmark measured; age not assessed');

  return {
    level: confidence,
    reason: reasons.join('; '),
  };
}

// ===== MAIN PRE-MORTEM FUNCTION =====

/**
 * Run pre-mortem analysis for a single requisition.
 */
export function runPreMortem(
  req: Requisition,
  candidates: Candidate[],
  events: Event[],
  allReqs: Requisition[],
  hmActions: HMPendingAction[],
  benchmarkTTF: number | null = null,
  weights: RiskScoringWeights = DEFAULT_RISK_WEIGHTS,
  thresholds: RiskThresholds = DEFAULT_RISK_THRESHOLDS,
  historyOverride?: ComparableHistory[],
  options: PreMortemOptions = {}
): PreMortemResult {
  // Build scoring context
  const context = buildScoringContext(req, candidates, events, hmActions, benchmarkTTF, options);

  // Calculate risk factors
  const factors = calculateRiskFactors(context, weights, thresholds);

  // Calculate base risk score (sum of weighted scores)
  let riskScore = Math.round(
    factors.reduce((sum, f) => sum + f.weightedScore, 0)
  );

  // Apply critical condition multipliers
  // When a req has empty/thin pipeline AND is aging, factors like offer_decay
  // score 0 (no candidates to be at risk), which artificially lowers the score.
  // We need to recognize these as critical situations.
  const pipelineFactor = factors.find(f => f.key === 'pipeline_gap');
  const ageFactor = factors.find(f => f.key === 'days_open');

  // Critical combo: Empty pipeline + significantly aging
  if (pipelineFactor && ageFactor) {
    const hasEmptyPipeline = context.active_candidate_count === 0;
    const hasThinPipeline = context.active_candidate_count <= thresholds.thin_pipeline_threshold;
    const isAging = ageFactor.score >= 50; // At or past expected TTF
    const isCriticallyAging = ageFactor.score >= 80;

    if (hasEmptyPipeline && isCriticallyAging) {
      // Empty pipeline + way over TTF = definitely HIGH risk
      riskScore = Math.max(riskScore, 85);
    } else if (hasEmptyPipeline && isAging) {
      // Empty pipeline + past TTF = HIGH risk
      riskScore = Math.max(riskScore, 75);
    } else if (hasEmptyPipeline) {
      // Empty pipeline alone = at least MED risk
      riskScore = Math.max(riskScore, 50);
    } else if (hasThinPipeline && isCriticallyAging) {
      // Thin pipeline + way over TTF = HIGH risk
      riskScore = Math.max(riskScore, 70);
    } else if (hasThinPipeline && isAging) {
      // Thin pipeline + past TTF = MED-HIGH risk
      riskScore = Math.max(riskScore, 55);
    }
  }

  // Determine risk band
  const riskBand = scoreToRiskBand(riskScore, thresholds);

  // Determine failure mode
  const failureMode = determineFailureMode(factors);

  // Convert factors to risk drivers
  const topDrivers: RiskDriver[] = factors
    .filter(f => f.score >= 20) // Only include significant factors
    .sort((a, b) => b.weightedScore - a.weightedScore)
    .slice(0, 4)
    .map(f => ({
      driver_key: f.key,
      description: f.evidence.description,
      severity: f.severity,
      weight: f.weight,
      evidence: f.evidence,
    }));

  // Generate interventions
  const interventions = generateInterventions(req.req_id, factors, failureMode);

  // Find comparable history
  const comparableHistory = historyOverride ?? findComparableHistory(req, allReqs);

  // Assess confidence
  const confidence = assessConfidence(context, comparableHistory);

  return {
    req_id: req.req_id,
    req_title: req.req_title || req.req_id,
    risk_score: Math.min(100, Math.max(0, riskScore)),
    risk_band: riskBand,
    failure_mode: failureMode,
    top_drivers: topDrivers,
    recommended_interventions: interventions,
    comparable_history: comparableHistory,
    confidence,
    assessed_at: new Date(),
    days_open: context.days_open,
    active_candidate_count: context.active_candidate_count,
  };
}

/**
 * Run pre-mortem analysis for all open requisitions.
 */
export function runPreMortemBatch(
  requisitions: Requisition[],
  candidates: Candidate[],
  events: Event[],
  hmActions: HMPendingAction[],
  benchmarkTTFMap: Map<string, number> = new Map(),
  weights: RiskScoringWeights = DEFAULT_RISK_WEIGHTS,
  thresholds: RiskThresholds = DEFAULT_RISK_THRESHOLDS,
  options: Pick<PreMortemOptions, 'stageMapping' | 'fallbackTTF'> = {}
): PreMortemResult[] {
  // Filter to open reqs only
  const openReqs = requisitions.filter(r => r.status === RequisitionStatus.Open);

  // Index once: runPreMortem filters candidates and events to its req, which
  // would otherwise cost O(open reqs x all candidates) on large tenants.
  const candidatesByReq = new Map<string, Candidate[]>();
  for (const c of candidates) {
    const list = candidatesByReq.get(c.req_id);
    if (list) list.push(c); else candidatesByReq.set(c.req_id, [c]);
  }
  const eventsByReq = new Map<string, Event[]>();
  for (const e of events) {
    const list = eventsByReq.get(e.req_id);
    if (list) list.push(e); else eventsByReq.set(e.req_id, [e]);
  }

  const historyFor = createHistoryLookup(requisitions);
  const actionsByReq = new Map<string, HMPendingAction[]>();
  for (const action of hmActions) {
    const list = actionsByReq.get(action.reqId);
    if (list) list.push(action); else actionsByReq.set(action.reqId, [action]);
  }

  // Each open role's completed stays by stage, and the median across all of
  // them at each stage: one role's pace is read against the open roles' at
  // the same stages, measured here, not assumed.
  const mapping = options.stageMapping ?? DEFAULT_CONFIG.stageMapping;
  const staysByReq = new Map(openReqs.map(req => [req.req_id, completedStayDays(eventsByReq.get(req.req_id) ?? [], mapping)]));
  const openRoleStageMedianDays = stageMedianDays(staysByReq.values());

  return openReqs.map(req => {
    const benchmarkTTF = benchmarkTTFMap.get(req.req_id) || null;
    return runPreMortem(
      req,
      candidatesByReq.get(req.req_id) ?? [],
      eventsByReq.get(req.req_id) ?? [],
      requisitions,
      actionsByReq.get(req.req_id) ?? [],
      benchmarkTTF,
      weights,
      thresholds,
      historyFor(req),
      { ...options, openRoleStageMedianDays, reqStageStayDays: staysByReq.get(req.req_id) }
    );
  });
}

/**
 * Get only HIGH risk pre-mortem results.
 */
export function getHighRiskPreMortems(results: PreMortemResult[]): PreMortemResult[] {
  return results
    .filter(r => r.risk_band === 'HIGH')
    .sort((a, b) => b.risk_score - a.risk_score);
}

// ===== ACTION QUEUE INTEGRATION =====

/**
 * Convert pre-mortem interventions to ActionItems for the action queue.
 */
export function convertToActionItems(
  preMortems: PreMortemResult[],
  onlyHighRisk: boolean = true
): ActionItem[] {
  const results = onlyHighRisk ? getHighRiskPreMortems(preMortems) : preMortems;
  const now = new Date();

  const actions: ActionItem[] = [];

  for (const pm of results) {
    for (const intervention of pm.recommended_interventions) {
      // Calculate due date based on priority
      const dueDays = intervention.priority === 'P0' ? 1 : intervention.priority === 'P1' ? 3 : 7;
      const dueDate = new Date(now.getTime() + dueDays * 24 * 60 * 60 * 1000);

      actions.push({
        action_id: generateActionId(
          intervention.owner_type,
          intervention.owner_type === 'RECRUITER' ? 'all_recruiters' :
            intervention.owner_type === 'HIRING_MANAGER' ? 'all_hms' : 'ta_ops_team',
          pm.req_id,
          intervention.action_type
        ),
        owner_type: intervention.owner_type,
        owner_id: intervention.owner_type === 'RECRUITER' ? 'all_recruiters' :
          intervention.owner_type === 'HIRING_MANAGER' ? 'all_hms' : 'ta_ops_team',
        owner_name: intervention.owner_type === 'RECRUITER' ? 'Recruiting Team' :
          intervention.owner_type === 'HIRING_MANAGER' ? 'Hiring Manager' : 'TA Ops',
        req_id: pm.req_id,
        req_title: pm.req_title,
        action_type: intervention.action_type,
        title: intervention.title,
        priority: intervention.priority,
        due_in_days: dueDays,
        due_date: dueDate,
        evidence: {
          kpi_key: 'pre_mortem',
          explain_provider_key: 'pre_mortem',
          short_reason: `Risk Score: ${pm.risk_score}/100 - ${pm.failure_mode}`,
        },
        recommended_steps: intervention.steps,
        created_at: now,
        status: 'OPEN',
      });
    }
  }

  return actions;
}
