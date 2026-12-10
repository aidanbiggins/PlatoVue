// On-Track Plan Service — pure computation kernel
// Reuses existing forecasting functions; adds verdict, constraint classification,
// recommendation ranking, and confidence rules.

import {
  PlanInputs,
  PlanOutputs,
  PlanOverrides,
  OnTrackStatus,
  ConfidenceLevel,
  ConstraintType,
  ConstraintAnalysis,
  Recommendation,
  BackwardPlanMilestone,
  ShowYourWork,
  StageFeasibility,
  CapacityFeasibility,
  ScenarioResult,
  ON_TRACK_PLAN_CONSTANTS,
  CONSTRAINT_PRECEDENCE,
  MIN_MEANINGFUL_ETA_DELTA_DAYS,
  COST_ORDINAL,
  TIME_TO_EFFECT_ORDINAL,
  CONFIDENCE_ORDINAL,
  STAGE_KEY_MAP,
  toPlanStage,
  STAGE_LABEL_MAP,
  INTERVENTION_MULTIPLIERS,
  toUTCDateOnly,
  addUTCDays,
  CostLevel,
  TimeToEffect,
  StageDurationOverride,
} from '../types/onTrackPlanTypes';
import type { FeasibilityImpact, SimConfig, SimStageConfig, CalibrationMetrics } from '../types/onTrackPlanTypes';
import type { ForecastingBenchmarks, RoleProfile, CohortBenchmark, StageDurationBenchmark, CohortTier, TTFPrediction } from '../types/forecastingTypes';
import type { HiringManagerFriction } from '../types/metrics';
import type { DashboardConfig } from '../types/config';
import type { Event, Candidate, Requisition, User } from '../types/entities';
import type { OracleCapacityProfile } from '../types/capacityTypes';
import { getCohortBenchmark, predictTimeToFill, calculatePipelineRequirements, generateMilestoneTimeline, recommendSourceMix, patchProfileCohorts } from './forecastingService';
import { inferCapacity } from './capacityInferenceService';
import { simulatePipeline, isBottleneck, computeObservedInflow } from './pipelineSimulator';
import { CanonicalStage, CandidateDisposition } from '../types/entities';
import { SAMPLE_SIZE_KEYS } from './onTrackPlanKeys';
import { calendarDays } from '../../shared/calendarDays';

export { SAMPLE_SIZE_KEYS };

/** What fixing each constraint means, for the intervention notes in Show your work. */
const INTERVENTION_NOTE_LABELS: Record<ConstraintType, string> = {
  'recruiter-capacity': 'Adding screen capacity (a recruiter)',
  'hm-responsiveness': 'Faster HM screen decisions (a response target)',
  'panel-debrief-capacity': 'More onsite panel and debrief slots',
  'pipeline-volume': 'More sourcing (pipeline volume)',
};

// ===== INPUT TYPE =====

export interface ComputeOnTrackPlanInput {
  plan: PlanInputs;
  benchmarks: ForecastingBenchmarks;
  hmFriction: HiringManagerFriction[];
  config: DashboardConfig;
  events: Event[];
  candidates: Candidate[];
  requisitions: Requisition[];
  users: User[];
  calibrationMetrics?: CalibrationMetrics;
  /** When set, anchors inflow computation to this date instead of Date.now(). Used by calibration backtest. */
  asOfDate?: Date;
}

// ===== INTERMEDIATES (shared by kernel + feasibility) =====

interface PlanIntermediates {
  roleProfile: RoleProfile;
  benchmark: CohortBenchmark;
  cohortDescription: string;
  cohortTier: CohortTier;
  ttfPrediction: ReturnType<typeof predictTimeToFill>;
  pipelineReqs: ReturnType<typeof calculatePipelineRequirements>;
  milestoneTimeline: ReturnType<typeof generateMilestoneTimeline>;
  capacityProfile: OracleCapacityProfile | null;
  baseDate: Date;
  /** UTC date-only "today" for this computation (asOfDate in a backtest). */
  asOfDate: Date;
  /** Furthest stage any active candidate has reached, null when the pipeline is empty. */
  currentStage: string | null;
  /** Benchmark days still to run for the stages not yet reached. */
  remainingDaysP50: number;
  remainingDaysP75: number;
  /** Days the req has been open, null when opened_at is unknown. */
  elapsedDays: number | null;
  /** True when the req has already been open longer than its P75 benchmark TTF. */
  pastBenchmark: boolean;
  etaP50: Date | null;
  etaP75: Date | null;
}

// ===== STAGE PROGRESS =====

/**
 * Pipeline order used to read stage progress. A candidate sitting at ONSITE has
 * reached every stage before it, so the work left is the stages after it.
 */
const PLAN_STAGE_SEQUENCE: string[] = [
  CanonicalStage.LEAD,
  CanonicalStage.APPLIED,
  CanonicalStage.SCREEN,
  CanonicalStage.HM_SCREEN,
  CanonicalStage.ONSITE,
  CanonicalStage.OFFER,
];

/**
 * The active pipeline of one requisition, by current stage: the counts the
 * plan runs on and, beside each count, the candidates it counted. One
 * predicate for both, so the rows a screen opens are the number's own rows.
 * A candidate with no recorded stage is counted at APPLIED.
 */
export function activePipelineByStage(
  candidates: Candidate[],
  reqId: string
): { counts: Record<string, number>; idsByStage: Record<string, string[]>; finalIdsInOnsite: string[] } {
  const counts: Record<string, number> = {};
  const idsByStage: Record<string, string[]> = {};
  // Candidates in Final are counted at Onsite (toPlanStage); their ids are
  // also kept apart so the page can say which Onsite rows are in Final.
  const finalIdsInOnsite: string[] = [];
  for (const c of candidates) {
    if (c.req_id !== reqId || c.disposition !== CandidateDisposition.Active) continue;
    const current = c.current_stage || CanonicalStage.APPLIED;
    if (current === CanonicalStage.FINAL) finalIdsInOnsite.push(c.candidate_id);
    const stage = toPlanStage(current);
    counts[stage] = (counts[stage] ?? 0) + 1;
    (idsByStage[stage] ??= []).push(c.candidate_id);
  }
  return { counts, idsByStage, finalIdsInOnsite };
}

/** Furthest stage reached by any active candidate, or null for an empty pipeline. */
export function furthestStageReached(currentPipelineByStage: Record<string, number>): string | null {
  let furthest: string | null = null;
  for (const stage of PLAN_STAGE_SEQUENCE) {
    if ((currentPipelineByStage[stage] ?? 0) > 0) furthest = stage;
  }
  return furthest;
}

/**
 * Fraction of the benchmark cycle still ahead, from the stages not yet reached.
 * 1 when the pipeline is empty or the benchmark carries no stage durations
 * (nothing has been worked through, so the whole cycle remains).
 */
export function remainingBenchmarkFraction(
  stageDurations: StageDurationBenchmark[],
  currentStage: string | null,
  key: 'medianDays' | 'p75Days',
): number {
  const reachedIdx = currentStage ? PLAN_STAGE_SEQUENCE.indexOf(currentStage) : -1;
  let total = 0;
  let remaining = 0;
  for (const sd of stageDurations) {
    const idx = PLAN_STAGE_SEQUENCE.indexOf(sd.stage);
    if (idx < 0) continue;
    const days = sd[key];
    if (days === null || !Number.isFinite(days) || days < 0) continue;
    total += days;
    if (idx > reachedIdx) remaining += days;
  }
  if (total <= 0) return 1;
  return remaining / total;
}

/**
 * A req's ETA, by itself: the date part of the plan, without the capacity and
 * constraint work. The plan below computes its ETA through this, and so do the
 * screens that need every open req's date at once (Forecasting, through the
 * benchmarks Worker), so a req has one forecast date wherever it is shown.
 *
 * The ETA is forward-looking: as-of date + the benchmark days still to run for
 * the stages this req has not reached yet. Anchoring it to opened_at instead
 * (opened_at + full TTF) hands back a date in the past for any req that has
 * been open longer than its benchmark, and then grades that past date against
 * the target as 'on-track'.
 *
 * UTC date-only: milestone/ETA offsets are calendar-day arithmetic, never
 * wall-clock arithmetic (local day-adds are off by one across a DST boundary).
 */
export interface OnTrackEtaInput {
  roleProfile: RoleProfile;
  benchmarks: ForecastingBenchmarks;
  hmFriction: HiringManagerFriction[];
  config: DashboardConfig;
  currentPipelineByStage: Record<string, number>;
  openedAt: Date | null;
  /** "Today" for the plan: the data date. Defaults to now. */
  asOfDate?: Date;
}

export interface OnTrackEta {
  benchmark: CohortBenchmark;
  cohortDescription: string;
  cohortTier: CohortTier;
  ttfPrediction: TTFPrediction;
  asOfDate: Date;
  currentStage: string | null;
  remainingDaysP50: number;
  remainingDaysP75: number;
  etaP50: Date;
  etaP75: Date;
  elapsedDays: number | null;
  /** The req has already used its whole P75 time to fill. */
  pastBenchmark: boolean;
}

export function computeOnTrackEta(input: OnTrackEtaInput): OnTrackEta {
  const { roleProfile, benchmarks, hmFriction, config } = input;
  const { benchmark, cohortDescription, tier: cohortTier } = getCohortBenchmark(roleProfile, benchmarks);
  const ttfPrediction = predictTimeToFill(roleProfile, benchmarks, hmFriction, config);
  const asOf = input.asOfDate ?? new Date();
  const asOfDate = toUTCDateOnly(asOf);
  const currentStage = furthestStageReached(input.currentPipelineByStage);
  const remainingDaysP50 = Math.round(
    ttfPrediction.medianDays * remainingBenchmarkFraction(benchmark.stageDurations, currentStage, 'medianDays'),
  );
  const remainingDaysP75 = Math.round(
    ttfPrediction.p75Days * remainingBenchmarkFraction(benchmark.stageDurations, currentStage, 'p75Days'),
  );
  const elapsedDays = input.openedAt
    ? calendarDays(asOf, input.openedAt)
    : null;
  return {
    benchmark,
    cohortDescription,
    cohortTier,
    ttfPrediction,
    asOfDate,
    currentStage,
    remainingDaysP50,
    remainingDaysP75,
    etaP50: addUTCDays(asOfDate, remainingDaysP50),
    etaP75: addUTCDays(asOfDate, remainingDaysP75),
    elapsedDays,
    pastBenchmark: elapsedDays != null && elapsedDays > ttfPrediction.p75Days,
  };
}

/**
 * The one "on track" rule (owner decision, 2026-10-19): the 75% ETA on or
 * before the target date. A req that has already used its whole P75 time to
 * fill is at risk whatever the remaining-stage arithmetic says. No target, no
 * verdict.
 */
export function onTrackStatusFor(targetDate: Date | null, etaP75: Date | null, pastBenchmark: boolean): OnTrackStatus {
  const base = computeVerdict(targetDate, etaP75);
  return base === 'on-track' && pastBenchmark ? 'at-risk' : base;
}

function computeIntermediates(input: ComputeOnTrackPlanInput): PlanIntermediates {
  const { plan, benchmarks, hmFriction, config, events, candidates, requisitions, users } = input;

  const roleProfile: RoleProfile = {
    function: plan.roleProfile.function,
    level: plan.roleProfile.level,
    locationType: plan.roleProfile.locationType,
    jobFamily: plan.roleProfile.jobFamily,
    office: plan.roleProfile.office,
    hiringManagerId: plan.roleProfile.hiringManagerId,
  };

  // 1-2, 5. Cohort benchmark, predicted TTF and the ETA: one function, shared
  // with every screen that shows a req's forecast date.
  const eta = computeOnTrackEta({
    roleProfile, benchmarks, hmFriction, config,
    currentPipelineByStage: plan.currentPipelineByStage,
    openedAt: plan.openedAt ?? null,
    asOfDate: input.asOfDate,
  });
  const { benchmark, cohortDescription, cohortTier, ttfPrediction, asOfDate, currentStage,
    remainingDaysP50, remainingDaysP75, etaP50, etaP75, elapsedDays, pastBenchmark } = eta;

  // 3. Calculate pipeline requirements
  const pipelineReqs = calculatePipelineRequirements(roleProfile, benchmarks);

  // 4. Generate milestone timeline
  const milestoneTimeline = generateMilestoneTimeline(ttfPrediction, benchmark.stageDurations);

  const baseDate = toUTCDateOnly(plan.openedAt ?? new Date()); // milestone reference only

  // 6. Infer capacity
  // No opened date means no window to infer over: capacity stays null
  // ("not inferred") rather than being measured over an invented window.
  let capacityProfile: OracleCapacityProfile | null = null;
  try {
    if (!plan.openedAt) throw new Error('no opened date');
    // Capacity is measured up to the plan's own "today" (the data date), the
    // same day the ETA counts from.
    const dateRange = {
      start: plan.openedAt,
      end: input.asOfDate ?? new Date(),
    };
    capacityProfile = inferCapacity({
      reqId: plan.reqId,
      recruiterId: plan.recruiterId,
      hmId: plan.hmId,
      dateRange,
      events,
      candidates,
      requisitions,
      users,
    }, config.stageMapping);
  } catch {
    // Capacity inference failed — proceed with null
  }

  return {
    roleProfile,
    benchmark,
    cohortDescription,
    cohortTier,
    ttfPrediction,
    pipelineReqs,
    milestoneTimeline,
    capacityProfile,
    baseDate,
    asOfDate,
    currentStage,
    remainingDaysP50,
    remainingDaysP75,
    elapsedDays,
    pastBenchmark,
    etaP50,
    etaP75,
  };
}

// ===== PLAN FROM INTERMEDIATES =====

function computePlanFromIntermediates(
  input: ComputeOnTrackPlanInput,
  im: PlanIntermediates
): PlanOutputs {
  const { plan, benchmarks } = input;

  // Verdict. A req that has already burned its whole benchmark time to fill is
  // at risk whatever the remaining-stage arithmetic says — it has overrun.
  const status: OnTrackStatus = onTrackStatusFor(plan.targetStartDate, im.etaP75, im.pastBenchmark);

  // Classify constraints.
  // Data truth: with no target start date there is no window, so the per-week
  // (time-bound) constraints are not computable. weeksRemaining stays null and
  // classifyConstraints omits them rather than assuming a window.
  const targetDate = plan.targetStartDate;
  const asOf = toUTCDateOnly(input.asOfDate ?? new Date());
  const weeksRemaining = targetDate
    ? Math.max(1, Math.ceil(calendarDays(targetDate, asOf) / 7))
    : null;
  const constraints = classifyConstraints(
    im.pipelineReqs,
    plan.currentPipelineByStage,
    im.capacityProfile,
    weeksRemaining
  );

  // Sort constraints: largest gap ratio first, then precedence tie-break
  constraints.sort((a, b) => {
    const gapDiff = b.gapRatio - a.gapRatio;
    if (Math.abs(gapDiff) > 0.001) return gapDiff;
    return CONSTRAINT_PRECEDENCE[a.constraintType] - CONSTRAINT_PRECEDENCE[b.constraintType];
  });

  const primaryConstraint = constraints.length > 0 ? constraints[0].constraintType : null;

  // Compute weekly inflow for simulation
  const weeklyInflow = computeWeeklyInflow(
    plan.reqId,
    input.candidates,
    input.events,
    im.benchmark,
    input.asOfDate
  );

  // Derive HM latency multiplier for simulation (clamped to same bounds as complexityScoring)
  const hmEntry = plan.hmId ? input.hmFriction.find(h => h.hmId === plan.hmId) : null;
  const hmLatencyMultiplier = hmEntry?.hmWeight
    ? Math.max(0.8, Math.min(1.3, hmEntry.hmWeight))
    : 1.0;

  // Generate recommendations via pipeline simulation
  const allRecs = generateRecommendations(
    constraints,
    im.benchmark,
    plan.currentPipelineByStage,
    im.capacityProfile,
    weeklyInflow,
    hmLatencyMultiplier,
    im.roleProfile,
    benchmarks,
  );

  // Keep only levers that move the projected date by at least a day. A
  // simulated delta of 0 is not a recommendation: the card printed "ETA: +0d",
  // an action with no stated effect, and ranking put it above nothing.
  const movingRecs = allRecs.filter(
    r => Math.abs(r.etaDeltaDaysP75) >= MIN_MEANINGFUL_ETA_DELTA_DAYS,
  );

  // Rank recommendations
  movingRecs.sort((a, b) => {
    const deltaDiff = Math.abs(b.etaDeltaDaysP75) - Math.abs(a.etaDeltaDaysP75);
    if (Math.abs(deltaDiff) > 0.001) return deltaDiff;
    const costDiff = COST_ORDINAL[a.cost] - COST_ORDINAL[b.cost];
    if (costDiff !== 0) return costDiff;
    const timeDiff = TIME_TO_EFFECT_ORDINAL[a.timeToEffect] - TIME_TO_EFFECT_ORDINAL[b.timeToEffect];
    if (timeDiff !== 0) return timeDiff;
    return CONFIDENCE_ORDINAL[a.confidence] - CONFIDENCE_ORDINAL[b.confidence];
  });

  // Compute confidence (gated by calibration if available)
  const confidence = computeConfidence(im.benchmark, benchmarks, input.calibrationMetrics);

  // Suppress intervention recommendations for on-track reqs — nothing to fix.
  // An overrun req always gets one: it is the case a user most needs an action
  // for, and returning null there hid the card on exactly the worst reqs.
  let primaryRecommendation = status !== 'on-track' && movingRecs.length > 0 ? movingRecs[0] : null;
  if (!primaryRecommendation && status !== 'on-track' && im.pastBenchmark) {
    primaryRecommendation = buildOverrunRecommendation(im, confidence, plan.targetStartDate !== null);
  }
  const alternativeRecommendations = status !== 'on-track' ? movingRecs.slice(1, 4) : [];

  // Build milestones for backward plan
  const milestones = buildBackwardPlanMilestones(
    im.pipelineReqs,
    im.milestoneTimeline,
    plan.currentPipelineByStage,
    im.baseDate,
    plan.currentCandidateIdsByStage
  );

  // Build show-your-work
  const showYourWork = buildShowYourWork(
    im.benchmark,
    im.cohortDescription,
    im.cohortTier,
    benchmarks,
    im.capacityProfile,
    plan,
    hmLatencyMultiplier,
    allRecs,
    input.calibrationMetrics
  );

  return {
    status,
    etaP50: im.etaP50,
    etaP75: im.etaP75,
    etaDaysP50: im.remainingDaysP50,
    etaDaysP75: im.remainingDaysP75,
    confidence,
    primaryConstraint,
    constraints,
    primaryRecommendation,
    alternativeRecommendations,
    milestones,
    showYourWork,
  };
}

// ===== MAIN KERNEL =====

export function computeOnTrackPlan(input: ComputeOnTrackPlanInput): PlanOutputs {
  const intermediates = computeIntermediates(input);
  return computePlanFromIntermediates(input, intermediates);
}

// ===== SCENARIO WRAPPER =====

/**
 * Scenario result. `feasibility` is null when the req has no target start date:
 * every feasibility figure is per-week, and there is no window to divide by.
 */
export interface OnTrackScenarioResult extends Omit<ScenarioResult, 'feasibility'> {
  feasibility: CapacityFeasibility | null;
}

/**
 * Applies overrides to the input, computes plan + feasibility from a single
 * set of intermediates (zero drift between verdict and feasibility).
 */
export function computeOnTrackPlanScenario(
  input: ComputeOnTrackPlanInput,
  overrides: PlanOverrides
): OnTrackScenarioResult {
  // 1. Apply overrides to plan inputs
  const modifiedInput = applyPlanOverrides(input, overrides);

  // 2. Compute shared intermediates once
  const intermediates = computeIntermediates(modifiedInput);

  // 3. Compute plan outputs from intermediates
  const plan = computePlanFromIntermediates(modifiedInput, intermediates);

  // 4. Compute feasibility from the SAME intermediates
  const targetDate = modifiedInput.plan.targetStartDate;
  // Weeks are measured from the plan's as-of date, not the wall clock, so a
  // plan (and its tests) evaluate the same way on any day.
  const asOf = toUTCDateOnly(modifiedInput.asOfDate ?? new Date());
  // No target date means no window: feasibility is per-week and therefore not
  // computable. It comes back null instead of being measured against an
  // invented window.
  const weeksRemaining = targetDate
    ? Math.max(1, Math.ceil(calendarDays(targetDate, asOf) / 7))
    : null;
  const feasibility = buildFeasibility(intermediates.pipelineReqs, intermediates.capacityProfile, weeksRemaining);

  return { plan, feasibility };
}

function applyPlanOverrides(
  input: ComputeOnTrackPlanInput,
  overrides: PlanOverrides
): ComputeOnTrackPlanInput {
  const hasPlanOverrides = overrides.targetStartDate !== undefined || overrides.recruiterId !== undefined;
  const hasBenchmarkOverrides = Boolean(
    (overrides.conversionRateOverrides && Object.keys(overrides.conversionRateOverrides).length > 0) ||
    (overrides.stageDurationOverrides && Object.keys(overrides.stageDurationOverrides).length > 0)
  );

  if (!hasPlanOverrides && !hasBenchmarkOverrides) {
    return input; // no overrides to apply
  }

  const modifiedPlan = hasPlanOverrides ? { ...input.plan } : input.plan;
  if (hasPlanOverrides && overrides.targetStartDate !== undefined) {
    modifiedPlan.targetStartDate = overrides.targetStartDate;
  }
  if (hasPlanOverrides && overrides.recruiterId !== undefined) {
    modifiedPlan.recruiterId = overrides.recruiterId;
  }

  const modifiedBenchmarks = hasBenchmarkOverrides
    ? applyBenchmarkOverrides(input.benchmarks, input.plan.roleProfile, overrides)
    : input.benchmarks;

  return { ...input, plan: modifiedPlan, benchmarks: modifiedBenchmarks };
}

function applyBenchmarkOverrides(
  benchmarks: ForecastingBenchmarks,
  roleProfile: RoleProfile,
  overrides: PlanOverrides
): ForecastingBenchmarks {
  const conversionOverrides = normalizeConversionOverrides(overrides.conversionRateOverrides);
  const durationOverrides = normalizeDurationOverrides(overrides.stageDurationOverrides);

  if (Object.keys(conversionOverrides).length === 0 && Object.keys(durationOverrides).length === 0) {
    return benchmarks;
  }

  // Every rung the plan could land on, not only the wide ones: an edit must reach the cohort actually used.
  return patchProfileCohorts(benchmarks, roleProfile, b => patchBenchmark(b, conversionOverrides, durationOverrides));
}

function patchBenchmark(
  benchmark: CohortBenchmark,
  conversionOverrides: Record<string, number>,
  durationOverrides: Record<string, StageDurationOverride>
): CohortBenchmark {
  const patchedRates = Object.keys(conversionOverrides).length > 0
    ? { ...benchmark.stageConversionRates, ...conversionOverrides }
    : benchmark.stageConversionRates;

  const patchedDurations = Object.keys(durationOverrides).length > 0
    ? applyStageDurationOverrides(benchmark.stageDurations, durationOverrides)
    : benchmark.stageDurations;

  const shouldRecomputeTtf = Object.keys(durationOverrides).length > 0;
  if (!shouldRecomputeTtf) {
    return {
      ...benchmark,
      stageConversionRates: patchedRates,
      stageDurations: patchedDurations,
    };
  }

  const originalMedianTotal = sumStageDurations(benchmark.stageDurations, 'medianDays');
  const originalP75Total = sumStageDurations(benchmark.stageDurations, 'p75Days');
  const updatedMedianTotal = sumStageDurations(patchedDurations, 'medianDays');
  const updatedP75Total = sumStageDurations(patchedDurations, 'p75Days');

  const medianScale = originalMedianTotal > 0 ? updatedMedianTotal / originalMedianTotal : 1;
  const p75Scale = originalP75Total > 0 ? updatedP75Total / originalP75Total : medianScale;
  const p25Scale = medianScale;

  const scaled = (days: number | null, scale: number) => (days === null ? null : Math.max(1, Math.round(days * scale)));
  return {
    ...benchmark,
    stageConversionRates: patchedRates,
    stageDurations: patchedDurations,
    medianTTF: scaled(benchmark.medianTTF, medianScale),
    p25TTF: scaled(benchmark.p25TTF, p25Scale),
    p75TTF: scaled(benchmark.p75TTF, p75Scale),
  };
}

function normalizeConversionOverrides(
  overrides: PlanOverrides['conversionRateOverrides']
): Record<string, number> {
  if (!overrides) return {};
  const normalized: Record<string, number> = {};
  for (const [rawStage, rawRate] of Object.entries(overrides)) {
    if (!Number.isFinite(rawRate)) continue;
    const stage = toCanonicalStage(rawStage);
    if (!stage) continue;
    normalized[stage] = clampRate(rawRate);
  }
  return normalized;
}

function normalizeDurationOverrides(
  overrides: PlanOverrides['stageDurationOverrides']
): Record<string, StageDurationOverride> {
  if (!overrides) return {};
  const normalized: Record<string, StageDurationOverride> = {};
  for (const [rawStage, rawDurations] of Object.entries(overrides)) {
    if (!rawDurations) continue;
    const stage = toCanonicalStage(rawStage);
    if (!stage) continue;
    const medianDays = rawDurations.medianDays;
    const p75Days = rawDurations.p75Days;
    if (medianDays === undefined && p75Days === undefined) continue;
    normalized[stage] = {
      ...(medianDays !== undefined ? { medianDays: clampDays(medianDays) } : {}),
      ...(p75Days !== undefined ? { p75Days: clampDays(p75Days) } : {}),
    };
  }
  return normalized;
}

function applyStageDurationOverrides(
  stageDurations: StageDurationBenchmark[],
  overrides: Record<string, StageDurationOverride>
): StageDurationBenchmark[] {
  const byStage = new Map<string, StageDurationBenchmark>(
    stageDurations.map(sd => [sd.stage, { ...sd }])
  );

  for (const [stage, override] of Object.entries(overrides)) {
    // A stage with no measured stay takes only what the user typed: no
    // 7 / 4 / 14-day stand-ins (owner decision D4, 2026-10-21).
    const current: StageDurationBenchmark = byStage.get(stage) ?? { stage, medianDays: null, p25Days: null, p75Days: null, sampleSize: 0 };

    const medianDays = override.medianDays !== undefined ? clampDays(override.medianDays) : current.medianDays;
    const typedP75 = override.p75Days !== undefined ? clampDays(override.p75Days) : current.p75Days;
    const p75Days = medianDays === null ? typedP75 : Math.max(typedP75 ?? medianDays, medianDays);

    byStage.set(stage, {
      ...current,
      stage,
      medianDays,
      p75Days,
      p25Days: medianDays === null ? current.p25Days : Math.min(current.p25Days ?? Math.max(0, Math.round(medianDays * 0.7)), medianDays),
    });
  }

  return Array.from(byStage.values());
}

function sumStageDurations(
  stageDurations: StageDurationBenchmark[],
  field: 'medianDays' | 'p75Days'
): number {
  const targetStages = [CanonicalStage.SCREEN, CanonicalStage.HM_SCREEN, CanonicalStage.ONSITE, CanonicalStage.OFFER];
  let total = 0;
  for (const stage of targetStages) {
    const duration = stageDurations.find(sd => sd.stage === stage);
    total += duration?.[field] ?? 0;
  }
  return total;
}

function toCanonicalStage(rawStage: string): string | null {
  return STAGE_KEY_MAP[rawStage] ?? rawStage ?? null;
}

function clampRate(rate: number): number {
  return Math.min(1, Math.max(ON_TRACK_PLAN_CONSTANTS.MIN_CONVERSION_RATE, rate));
}

function clampDays(days: number): number {
  return Math.min(365, Math.max(0, Math.round(days)));
}

// ===== FEASIBILITY =====

function buildFeasibility(
  pipelineReqs: ReturnType<typeof calculatePipelineRequirements>,
  capacityProfile: OracleCapacityProfile | null,
  weeksRemaining: number | null
): CapacityFeasibility | null {
  // Every field here is per-week. With no window there is nothing to divide by,
  // so feasibility is reported as not computable rather than guessed.
  if (weeksRemaining === null) return null;

  const feasibilityStages: Array<{
    label: string;
    canonicalStage: string;
    getCapacity: () => number;
  }> = [
    {
      label: 'Screen',
      canonicalStage: CanonicalStage.SCREEN,
      getCapacity: () => capacityProfile?.recruiter?.screens_per_week?.throughput_per_week ?? 0,
    },
    {
      label: 'HM Screen',
      canonicalStage: CanonicalStage.HM_SCREEN,
      getCapacity: () => capacityProfile?.hm?.interviews_per_week?.throughput_per_week ?? 0,
    },
    {
      label: 'Onsite',
      canonicalStage: CanonicalStage.ONSITE,
      getCapacity: () => capacityProfile?.recruiter?.onsites_per_week?.throughput_per_week ?? 0,
    },
  ];

  const stages: StageFeasibility[] = feasibilityStages.map(({ label, canonicalStage, getCapacity }) => {
    const stageReq = pipelineReqs.byStage.find(s => STAGE_KEY_MAP[s.stage] === canonicalStage);
    // A stage with no achievable target (0% observed pass rate) has no weekly
    // requirement to compare capacity against — same as a stage we never sized.
    const stageNeeded = stageReq?.candidatesNeeded ?? null;
    const requiredPerWeek = stageNeeded === null ? 0 : Math.ceil(stageNeeded / weeksRemaining);
    const availablePerWeek = getCapacity();
    return {
      stage: canonicalStage,
      label,
      requiredPerWeek,
      availablePerWeek,
      feasible: requiredPerWeek === 0 || availablePerWeek >= requiredPerWeek,
    };
  });

  return {
    stages,
    overallFeasible: stages.every(s => s.feasible),
    weeksRemaining,
  };
}

// ===== VERDICT =====

export function computeVerdict(targetStartDate: Date | null, etaP75: Date | null): OnTrackStatus {
  if (targetStartDate === null) return 'no-target-date';
  if (etaP75 === null) return 'no-target-date'; // Cannot determine status without ETA
  const normalizedTarget = toUTCDateOnly(targetStartDate);
  const normalizedEta = toUTCDateOnly(etaP75);
  return normalizedEta.getTime() <= normalizedTarget.getTime() ? 'on-track' : 'at-risk';
}

// ===== CONSTRAINT CLASSIFICATION =====

const CONSTRAINT_STAGE_MAP: Record<string, ConstraintType> = {
  [CanonicalStage.SCREEN]: 'recruiter-capacity',
  [CanonicalStage.HM_SCREEN]: 'hm-responsiveness',
  [CanonicalStage.ONSITE]: 'panel-debrief-capacity',
};

/**
 * Exported for tests — covers the capacity-gap branches below.
 *
 * `weeksRemaining` is null when the req has no target start date. The
 * count-based constraints (stage pipeline, pipeline volume) still hold, but the
 * per-week capacity constraints need a window, so they are omitted rather than
 * computed against an assumed one.
 */
export function classifyConstraints(
  pipelineReqs: ReturnType<typeof calculatePipelineRequirements>,
  currentPipeline: Record<string, number>,
  capacityProfile: OracleCapacityProfile | null,
  weeksRemaining: number | null
): ConstraintAnalysis[] {
  const results: ConstraintAnalysis[] = [];

  for (const stageReq of pipelineReqs.byStage) {
    const stageKey = STAGE_KEY_MAP[stageReq.stage] ?? null;
    if (!stageKey) continue;

    const constraintType = CONSTRAINT_STAGE_MAP[stageKey];
    if (!constraintType) continue;

    const required = stageReq.candidatesNeeded;
    // null = not achievable at the observed pass rate: there is no gap ratio to
    // compute, so no quantified constraint is emitted for this stage.
    if (required === null || required === 0) continue;

    const available = currentPipeline[stageKey] ?? 0;
    const gapRatio = available === 0 ? 1.0 : Math.max(0, (required - available) / required);

    results.push({
      constraintType,
      gapRatio,
      required,
      available,
      stage: stageKey,
    });
  }

  // Pipeline-volume constraint: compare top-of-funnel entrants needed vs pre-screen pipeline.
  // totalCandidatesNeeded = entrants needed at funnel top (backward from 1 hire).
  // Compare against APPLIED + LEAD only — mid/late-stage candidates don't add entrants.
  const totalRequired = pipelineReqs.totalCandidatesNeeded;
  if (totalRequired !== null && totalRequired > 0) {
    const topOfFunnel =
      (currentPipeline[CanonicalStage.APPLIED] ?? 0) +
      (currentPipeline[CanonicalStage.LEAD] ?? 0);
    const gapRatio = topOfFunnel === 0 ? 1.0 : Math.max(0, (totalRequired - topOfFunnel) / totalRequired);
    if (gapRatio > 0) {
      results.push({
        constraintType: 'pipeline-volume',
        gapRatio,
        required: totalRequired,
        available: topOfFunnel,
        stage: CanonicalStage.APPLIED,
      });
    }
  }

  // Add capacity-based constraints from inferred capacity.
  // These are per-week rates, so they need a window: skipped entirely when the
  // req has no target start date.
  if (capacityProfile && weeksRemaining !== null) {
    // Recruiter throughput constraint
    if (capacityProfile.recruiter?.screens_per_week) {
      const recruiterCapacity = capacityProfile.recruiter.screens_per_week.throughput_per_week;
      const screenReq = pipelineReqs.byStage.find(s => s.stage === 'Screen');
      if (screenReq && screenReq.candidatesNeeded !== null && recruiterCapacity > 0) {
        const weeklyRequired = Math.ceil(screenReq.candidatesNeeded / weeksRemaining);
        if (weeklyRequired > 0) {
          const gapRatio = Math.max(0, (weeklyRequired - recruiterCapacity) / weeklyRequired);
          const existing = results.find(r => r.constraintType === 'recruiter-capacity');
          if (!existing) {
            // No pipeline-derived recruiter constraint yet — the capacity gap is
            // the only signal, so it must still reach the UI.
            results.push({
              constraintType: 'recruiter-capacity',
              gapRatio,
              required: weeklyRequired,
              available: recruiterCapacity,
              stage: CanonicalStage.SCREEN,
            });
          } else if (gapRatio > existing.gapRatio) {
            existing.gapRatio = gapRatio;
            existing.required = weeklyRequired;
            existing.available = recruiterCapacity;
          }
        }
      }
    }

    // HM throughput constraint
    if (capacityProfile.hm?.interviews_per_week) {
      const hmCapacity = capacityProfile.hm.interviews_per_week.throughput_per_week;
      const hmReq = pipelineReqs.byStage.find(s => s.stage === 'HM Screen');
      if (hmReq && hmReq.candidatesNeeded !== null && hmCapacity > 0) {
        const weeklyRequired = Math.ceil(hmReq.candidatesNeeded / weeksRemaining);
        if (weeklyRequired > 0) {
          const gapRatio = Math.max(0, (weeklyRequired - hmCapacity) / weeklyRequired);
          const existing = results.find(r => r.constraintType === 'hm-responsiveness');
          if (!existing) {
            // No pipeline-derived HM constraint yet — the capacity gap is the
            // only signal, so it must still reach the UI.
            results.push({
              constraintType: 'hm-responsiveness',
              gapRatio,
              required: weeklyRequired,
              available: hmCapacity,
              stage: CanonicalStage.HM_SCREEN,
            });
          } else if (gapRatio > existing.gapRatio) {
            existing.gapRatio = gapRatio;
            existing.required = weeklyRequired;
            existing.available = hmCapacity;
          }
        }
      }
    }
  }

  return results;
}

// ===== PIPELINE SIMULATION CONFIG =====

const SIM_STAGES_ORDER = [CanonicalStage.SCREEN, CanonicalStage.HM_SCREEN, CanonicalStage.ONSITE, CanonicalStage.OFFER];

const CONSTRAINT_TO_SIM_STAGE: Record<string, string> = {
  'recruiter-capacity': CanonicalStage.SCREEN,
  'hm-responsiveness': CanonicalStage.HM_SCREEN,
  'panel-debrief-capacity': CanonicalStage.ONSITE,
};

function getCapacityForStage(stage: string, capacityProfile: OracleCapacityProfile | null): number {
  if (!capacityProfile) return Infinity;
  switch (stage) {
    case CanonicalStage.SCREEN:
      return capacityProfile.recruiter?.screens_per_week?.throughput_per_week ?? Infinity;
    case CanonicalStage.HM_SCREEN:
      return capacityProfile.hm?.interviews_per_week?.throughput_per_week ?? Infinity;
    case CanonicalStage.ONSITE:
      return capacityProfile.recruiter?.onsites_per_week?.throughput_per_week ?? Infinity;
    case CanonicalStage.OFFER:
      return capacityProfile.recruiter?.offers_per_week?.throughput_per_week ?? Infinity;
    default:
      return Infinity;
  }
}

function buildSimConfig(
  benchmark: CohortBenchmark,
  currentPipeline: Record<string, number>,
  capacityProfile: OracleCapacityProfile | null,
  weeklyInflow: number,
  useP75Latency: boolean,
  hmLatencyMultiplier: number = 1.0
): SimConfig {
  const stages: SimStageConfig[] = SIM_STAGES_ORDER.map(stage => {
    const sd = benchmark.stageDurations.find(d => d.stage === stage);
    let latencyDays = useP75Latency ? (sd?.p75Days ?? 7) : (sd?.medianDays ?? 5);
    // Apply HM friction to HM_SCREEN stage duration (clamped 0.8–1.3 by caller)
    if (stage === CanonicalStage.HM_SCREEN && hmLatencyMultiplier !== 1.0) {
      latencyDays = Math.round(latencyDays * hmLatencyMultiplier);
    }
    const latencyWeeks = Math.max(1, Math.ceil(latencyDays / 7));
    const conversionRate = Math.max(
      ON_TRACK_PLAN_CONSTANTS.MIN_CONVERSION_RATE,
      benchmark.stageConversionRates[stage] ?? 0.5
    );
    const capacity = getCapacityForStage(stage, capacityProfile);

    return {
      stage,
      latencyWeeks,
      capacityPerWeek: capacity,
      conversionRate,
      initialBacklog: currentPipeline[stage] ?? 0,
    };
  });

  return {
    stages,
    weeklyInflow,
    maxWeeks: 52,
    targetHires: ON_TRACK_PLAN_CONSTANTS.DEFAULT_TARGET_HIRES,
  };
}

function computeWeeklyInflow(
  reqId: string,
  candidates: Candidate[],
  events: Event[],
  benchmark: CohortBenchmark,
  asOfDate?: Date
): number {
  const observed = computeObservedInflow(reqId, candidates, events, 8, asOfDate);
  if (observed > 0) return observed;

  // Fallback: expected weekly rate from benchmark
  if (benchmark.medianTTF === null) return 0.5;
  const medianTTFWeeks = Math.max(1, benchmark.medianTTF / 7);
  const fallback = benchmark.sampleSize / medianTTFWeeks;
  return Math.max(0.5, fallback);
}

interface SimulatedDeltaResult {
  deltaP50: number;
  deltaP75: number;
  feasibilityImpact: FeasibilityImpact | null;
}

function computeSimulatedDelta(
  constraint: ConstraintAnalysis,
  baselineP50: ReturnType<typeof simulatePipeline>,
  baselineP75: ReturnType<typeof simulatePipeline>,
  simConfigP50: SimConfig,
  simConfigP75: SimConfig,
  capacityProfile: OracleCapacityProfile | null
): SimulatedDeltaResult {
  const multiplier = INTERVENTION_MULTIPLIERS[constraint.constraintType];

  // Build counterfactual configs
  const cfConfigP50 = cloneSimConfig(simConfigP50);
  const cfConfigP75 = cloneSimConfig(simConfigP75);

  if (constraint.constraintType === 'pipeline-volume') {
    cfConfigP50.weeklyInflow *= multiplier;
    cfConfigP75.weeklyInflow *= multiplier;
  } else {
    const simStage = CONSTRAINT_TO_SIM_STAGE[constraint.constraintType];
    if (simStage) {
      boostStageCapacity(cfConfigP50, simStage, multiplier);
      boostStageCapacity(cfConfigP75, simStage, multiplier);
    }
  }

  const cfP50 = simulatePipeline(cfConfigP50);
  const cfP75 = simulatePipeline(cfConfigP75);

  const deltaP50 = cfP50.etaDays - baselineP50.etaDays;
  const deltaP75 = cfP75.etaDays - baselineP75.etaDays;

  // Derive feasibility impact from simulation
  let feasibilityImpact: FeasibilityImpact | null = null;
  if (constraint.constraintType !== 'pipeline-volume' && capacityProfile !== null) {
    const constraintStage = CONSTRAINT_TO_SIM_STAGE[constraint.constraintType];
    if (constraintStage) {
      const beforeBottleneck = isBottleneck(baselineP75, constraintStage);
      const afterBottleneck = isBottleneck(cfP75, constraintStage);
      feasibilityImpact = {
        constraintStage,
        constraintLabel: STAGE_LABEL_MAP[constraintStage] ?? constraintStage,
        beforeBottleneck,
        afterBottleneck,
        fixed: beforeBottleneck && !afterBottleneck,
      };
    }
  }

  return { deltaP50, deltaP75, feasibilityImpact };
}

function cloneSimConfig(config: SimConfig): SimConfig {
  return {
    ...config,
    stages: config.stages.map(s => ({ ...s })),
  };
}

function boostStageCapacity(config: SimConfig, stage: string, multiplier: number): void {
  const s = config.stages.find(st => st.stage === stage);
  if (s && Number.isFinite(s.capacityPerWeek)) {
    s.capacityPerWeek *= multiplier;
  }
}

// ===== RECOMMENDATIONS =====

interface InterventionContext {
  benchmark: CohortBenchmark;
  roleProfile: RoleProfile;
  benchmarks: ForecastingBenchmarks;
}

/** True when the benchmark has real observed source data (not just defaults) */
function hasSourceEvidence(benchmark: CohortBenchmark): boolean {
  const rates = Object.values(benchmark.sourceHireRates);
  return rates.length > 0 && rates.some(r => r > 0);
}

interface ConstraintIntervention {
  constraintType: ConstraintType;
  action: (c: ConstraintAnalysis, ctx: InterventionContext) => string;
  why: string;
  cost: CostLevel;
  timeToEffect: TimeToEffect;
}

const INTERVENTIONS: ConstraintIntervention[] = [
  {
    constraintType: 'recruiter-capacity',
    action: (c, _ctx) => {
      const gap = Math.max(1, c.required - c.available);
      return `Add ${gap} more screen${gap > 1 ? 's' : ''}/week or increase sourcing capacity`;
    },
    why: 'Screen throughput is the bottleneck; additional capacity unblocks the pipeline',
    cost: 'medium',
    timeToEffect: '1-2 weeks',
  },
  {
    constraintType: 'hm-responsiveness',
    action: (c, _ctx) => {
      const gap = Math.max(1, c.required - c.available);
      return `Add ${gap} HM screen slot${gap > 1 ? 's' : ''}/week and enforce 48hr feedback SLA`;
    },
    why: 'HM screen availability is limiting candidate progression',
    cost: 'low',
    timeToEffect: 'immediate',
  },
  {
    constraintType: 'panel-debrief-capacity',
    action: (c, _ctx) => {
      const gap = Math.max(1, c.required - c.available);
      return `Add ${gap} onsite slot${gap > 1 ? 's' : ''}/week and shorten debrief SLA by 2 days`;
    },
    why: 'Interview panel availability is creating a backlog at the onsite stage',
    cost: 'medium',
    timeToEffect: '1-2 weeks',
  },
  {
    constraintType: 'pipeline-volume',
    action: (c, ctx) => {
      const gap = Math.max(1, c.required - c.available);
      if (!hasSourceEvidence(ctx.benchmark)) {
        return `Add ${gap} qualified entrant${gap > 1 ? 's' : ''}/week via sourcing boost`;
      }
      const sourceMix = recommendSourceMix(ctx.roleProfile, ctx.benchmarks);
      const topRec = sourceMix.recommendations[0];
      const sourceHint = ` \u2014 prioritize ${topRec.source} (${(topRec.historicalHireRate * 100).toFixed(0)}% hire rate, ${topRec.historicalTTF}d avg)`;
      return `Add ${gap} qualified entrant${gap > 1 ? 's' : ''}/week${sourceHint}`;
    },
    why: 'Insufficient top-of-funnel volume to sustain conversion through later stages',
    cost: 'low',
    timeToEffect: '2-4 weeks',
  },
];

function generateRecommendations(
  constraints: ConstraintAnalysis[],
  benchmark: CohortBenchmark,
  currentPipeline: Record<string, number>,
  capacityProfile: OracleCapacityProfile | null,
  weeklyInflow: number,
  hmLatencyMultiplier: number = 1.0,
  roleProfile?: RoleProfile,
  benchmarks?: ForecastingBenchmarks,
): Recommendation[] {
  const recs: Recommendation[] = [];

  // Build baseline sim configs (reused across all constraints)
  const simConfigP50 = buildSimConfig(benchmark, currentPipeline, capacityProfile, weeklyInflow, false, hmLatencyMultiplier);
  const simConfigP75 = buildSimConfig(benchmark, currentPipeline, capacityProfile, weeklyInflow, true, hmLatencyMultiplier);
  const baselineP50 = simulatePipeline(simConfigP50);
  const baselineP75 = simulatePipeline(simConfigP75);

  // Context for intervention action text
  const interventionCtx: InterventionContext = {
    benchmark,
    roleProfile: roleProfile ?? { function: '', level: '', locationType: '', jobFamily: '' },
    benchmarks: benchmarks ?? { byFunction: {}, byLevel: {}, byLocationType: {}, byJobFamily: {}, byCohort: {}, byHM: {}, global: benchmark },
  };

  for (const constraint of constraints) {
    if (constraint.gapRatio <= 0) continue;

    const intervention = INTERVENTIONS.find(i => i.constraintType === constraint.constraintType);
    if (!intervention) continue;

    const { deltaP50, deltaP75, feasibilityImpact } = computeSimulatedDelta(
      constraint,
      baselineP50,
      baselineP75,
      simConfigP50,
      simConfigP75,
      capacityProfile
    );

    const recConfidence = computeRecommendationConfidence(constraint, capacityProfile);

    recs.push({
      constraintType: constraint.constraintType,
      action: intervention.action(constraint, interventionCtx),
      why: intervention.why,
      etaDeltaDaysP50: deltaP50,
      etaDeltaDaysP75: deltaP75,
      cost: intervention.cost,
      timeToEffect: intervention.timeToEffect,
      confidence: recConfidence,
      feasibilityImpact,
    });
  }

  return recs;
}

/**
 * Fallback action for a req that has overrun its benchmark time to fill while
 * no stage constraint is measurable. Without it the recommendation card
 * disappeared on exactly the reqs that most need one.
 */
function buildOverrunRecommendation(
  im: PlanIntermediates,
  confidence: ConfidenceLevel,
  hasTarget: boolean,
): Recommendation {
  const elapsed = im.elapsedDays ?? 0;
  const overrunDays = Math.max(0, elapsed - im.ttfPrediction.p75Days);
  return {
    constraintType: null,
    // A req with no target cannot have its target reset; the honest action is the escalation.
    action: hasTarget
      ? `Reset the target start date or escalate this req — it has overrun its benchmark time to fill by ${overrunDays} days`
      : `Escalate this req — it has overrun its benchmark time to fill by ${overrunDays} days`,
    why: `Open ${elapsed} days against a ${im.ttfPrediction.p75Days}-day P75 benchmark for ${im.cohortDescription}. No stage capacity or pipeline gap is measurable, so the overrun is not explained by the pipeline data. Root cause not yet verified.`,
    etaDeltaDaysP50: 0,
    etaDeltaDaysP75: 0,
    cost: 'none',
    timeToEffect: 'immediate',
    confidence,
    feasibilityImpact: null,
  };
}

function computeRecommendationConfidence(
  constraint: ConstraintAnalysis,
  capacityProfile: OracleCapacityProfile | null
): ConfidenceLevel {
  if (!capacityProfile) return 'low';
  if (capacityProfile.overall_confidence === 'HIGH') return 'high';
  if (capacityProfile.overall_confidence === 'MED') return 'medium';
  return 'low';
}

// ===== BACKWARD PLAN MILESTONES =====

function buildBackwardPlanMilestones(
  pipelineReqs: ReturnType<typeof calculatePipelineRequirements>,
  milestoneTimeline: ReturnType<typeof generateMilestoneTimeline>,
  currentPipeline: Record<string, number>,
  baseDate: Date,
  currentIdsByStage?: Record<string, string[]>
): BackwardPlanMilestone[] {
  const milestones: BackwardPlanMilestone[] = [];

  // Evidence for `current`: the ids the caller counted, attached only when
  // they agree with the count — a row set that does not match its number is
  // worse than none.
  const idsFor = (count: number, ...stages: string[]): string[] | undefined => {
    if (!currentIdsByStage) return undefined;
    const ids = stages.flatMap(stage => currentIdsByStage[stage] ?? []);
    return ids.length === count ? ids : undefined;
  };

  // Map pipeline stage labels to milestone timeline names
  const STAGE_TO_MILESTONE: Record<string, string> = {
    'Screen': 'Screens Complete',
    'HM Screen': 'HM Interviews',
    'Onsite': 'Onsite Loop',
    'Offer': 'Offer Extended',
  };

  // Add Applicants row (top-of-funnel: APPLIED + LEAD)
  const pipelineBuildMs = milestoneTimeline.milestones.find(m => m.milestone === 'Pipeline Building');
  const applicantsCurrent = (currentPipeline[CanonicalStage.APPLIED] ?? 0) + (currentPipeline[CanonicalStage.LEAD] ?? 0);
  const applicantsRequired = pipelineReqs.totalCandidatesNeeded;
  milestones.push({
    stage: 'Applicants',
    requiredP50: applicantsRequired,
    requiredP75: applicantsRequired === null ? null : Math.ceil(applicantsRequired * 1.2),
    milestoneDateP50: pipelineBuildMs ? addUTCDays(baseDate, pipelineBuildMs.targetDay) : null,
    milestoneDateP75: pipelineBuildMs ? addUTCDays(baseDate, pipelineBuildMs.rangeMax) : null,
    current: applicantsCurrent,
    gap: applicantsRequired === null ? null : applicantsCurrent - applicantsRequired,
    currentCandidateIds: idsFor(applicantsCurrent, CanonicalStage.APPLIED, CanonicalStage.LEAD),
  });

  for (const stageReq of pipelineReqs.byStage) {
    const stageKey = STAGE_KEY_MAP[stageReq.stage] ?? null;
    if (!stageKey) continue;

    const milestoneName = STAGE_TO_MILESTONE[stageReq.stage];
    const milestone = milestoneName
      ? milestoneTimeline.milestones.find(m => m.milestone === milestoneName)
      : undefined;

    const current = currentPipeline[stageKey] ?? 0;
    const requiredP50 = stageReq.candidatesNeeded;
    // 20% buffer for P75 — no target, no buffer.
    const requiredP75 = requiredP50 === null ? null : Math.ceil(requiredP50 * 1.2);

    milestones.push({
      stage: stageReq.stage,
      requiredP50,
      requiredP75,
      milestoneDateP50: milestone ? addUTCDays(baseDate, milestone.targetDay) : null,
      milestoneDateP75: milestone ? addUTCDays(baseDate, milestone.rangeMax) : null,
      current,
      // positive = surplus (current > required), negative = deficit
      gap: requiredP50 === null ? null : current - requiredP50,
      currentCandidateIds: idsFor(current, stageKey),
    });
  }

  return milestones;
}


// ===== CONFIDENCE =====

function computeConfidence(
  benchmark: CohortBenchmark,
  benchmarks: ForecastingBenchmarks,
  calibrationMetrics?: CalibrationMetrics
): ConfidenceLevel {
  const { MIN_SAMPLE_HIGH_CONFIDENCE, MIN_SAMPLE_MEDIUM_CONFIDENCE, CV_THRESHOLD_HIGH, CV_THRESHOLD_MEDIUM, PRIOR_CONTRIBUTION_LOW_THRESHOLD } = ON_TRACK_PLAN_CONSTANTS;

  // Compute CV of stage conversion rates
  const rates = Object.values(benchmark.stageConversionRates).filter(r => r > 0);
  const cv = rates.length > 1 ? computeCV(rates) : 0;

  // Compute prior contribution
  const priorContribution = computePriorContribution(benchmark, benchmarks);

  let statisticalConfidence: ConfidenceLevel;

  // High: all sample sizes >= 50, CV < 0.5, prior < 50%
  if (
    benchmark.sampleSize >= MIN_SAMPLE_HIGH_CONFIDENCE &&
    cv < CV_THRESHOLD_HIGH &&
    priorContribution < PRIOR_CONTRIBUTION_LOW_THRESHOLD
  ) {
    statisticalConfidence = 'high';
  } else if (
    // Medium: sample >= 20, CV < 1.0
    benchmark.sampleSize >= MIN_SAMPLE_MEDIUM_CONFIDENCE &&
    cv < CV_THRESHOLD_MEDIUM
  ) {
    statisticalConfidence = 'medium';
  } else {
    // Low: everything else
    statisticalConfidence = 'low';
  }

  // Apply calibration gating: final = min(statistical, calibration)
  if (!calibrationMetrics) return statisticalConfidence;
  return minConfidence(statisticalConfidence, calibrationMetrics.calibrationConfidence);
}

/** Returns the lower of two confidence levels. */
function minConfidence(a: ConfidenceLevel, b: ConfidenceLevel): ConfidenceLevel {
  const rank: Record<ConfidenceLevel, number> = { high: 2, medium: 1, low: 0 };
  const minRank = Math.min(rank[a], rank[b]);
  if (minRank === 2) return 'high';
  if (minRank === 1) return 'medium';
  return 'low';
}

function computeCV(values: number[]): number {
  if (values.length < 2) return 0;
  const mean = values.reduce((s, v) => s + v, 0) / values.length;
  if (mean === 0) return Infinity;
  const variance = values.reduce((s, v) => s + (v - mean) ** 2, 0) / values.length;
  return Math.sqrt(variance) / mean;
}

function computePriorContribution(
  benchmark: CohortBenchmark,
  benchmarks: ForecastingBenchmarks
): number {
  // Prior contribution = how much of the benchmark comes from the global prior
  // If using global directly, contribution = 1.0
  if (benchmark.cohortKey === benchmarks.global.cohortKey) return 1.0;

  // Approximate: smaller sample size → more prior contribution
  // Using Bayesian shrinkage formula: prior_weight / (n + prior_weight)
  const priorWeight = 5; // matches shrinkRate default
  return priorWeight / (benchmark.sampleSize + priorWeight);
}

// ===== SHOW YOUR WORK =====

function buildShowYourWork(
  benchmark: CohortBenchmark,
  cohortDescription: string,
  cohortTier: CohortTier,
  benchmarks: ForecastingBenchmarks,
  capacityProfile: OracleCapacityProfile | null,
  plan: PlanInputs,
  hmLatencyMultiplier: number = 1.0,
  recommendations: Recommendation[] = [],
  calibrationMetrics?: CalibrationMetrics
): ShowYourWork {
  const notes: string[] = [];
  const priorsUsed: string[] = [];

  if (cohortTier === 'global') {
    priorsUsed.push('Global prior (no specific cohort match)');
  } else if (cohortTier === 'location') {
    notes.push(`Cohort tier: location (${plan.roleProfile.locationType})`);
  }

  if (hmLatencyMultiplier !== 1.0) {
    notes.push(`HM friction: HM_SCREEN latency \u00d7${hmLatencyMultiplier.toFixed(2)} (HM decision speed relative to cohort)`);
  }

  if (!plan.openedAt) {
    notes.push('Missing open date — elapsed-time overrun check unavailable; milestone dates use today as reference');
  }
  if (!plan.hmId) {
    notes.push('Missing HM — skipped HM-specific constraints');
  }
  if (!plan.recruiterId) {
    notes.push('Missing recruiter — used global capacity priors');
  }
  if (capacityProfile?.used_cohort_fallback) {
    priorsUsed.push('Cohort capacity defaults (insufficient individual data)');
  }

  // Two populations, named apart: the cohort's closed requisitions
  // (`sampleSize`, which never fed the fill-time numbers) and the hires the
  // fill clock could measure (`ttfSampleSize`, the n the Hiring blueprint
  // prints for the same segment). The one key 'Cohort hires' carried the
  // first and so read as eight hires where the Blueprint said sixty-nine.
  const sampleSizes: Record<string, number> = {
    [SAMPLE_SIZE_KEYS.closedReqs]: benchmark.sampleSize,
    [SAMPLE_SIZE_KEYS.measuredHires]: benchmark.ttfSampleSize ?? benchmark.sampleSize,
  };
  for (const sd of benchmark.stageDurations) {
    // The reader's stage name ("HM Screen"), not the enum ("HM_SCREEN").
    sampleSizes[`${STAGE_LABEL_MAP[sd.stage] ?? sd.stage} duration`] = sd.sampleSize;
  }

  const conversionRates: Record<string, number> = {};
  for (const [stage, rate] of Object.entries(benchmark.stageConversionRates)) {
    conversionRates[stage] = Math.max(rate, ON_TRACK_PLAN_CONSTANTS.MIN_CONVERSION_RATE);
  }

  const stageDurations: Record<string, { p50: number; p75: number }> = {};
  for (const sd of benchmark.stageDurations) {
    if (sd.medianDays === null || sd.p75Days === null) continue;
    stageDurations[sd.stage] = { p50: sd.medianDays, p75: sd.p75Days };
  }

  const priorContribution = computePriorContribution(benchmark, benchmarks);

  const formulas: string[] = [
    'TTF = sum of stage durations (P50 or P75) from cohort benchmark',
    'Remaining fraction = benchmark days for stages after the furthest stage reached ÷ benchmark days for all stages',
    'ETA = today + (TTF days × remaining fraction)',
    'Verdict: On Track if P75 ETA ≤ target start date; At Risk if the req is already open longer than its P75 TTF',
    'Pipeline required = 1 / (conversion₁ × conversion₂ × ... × conversionₙ)',
    'Required/wk = ceil(candidates needed / weeks remaining to target)',
    'Delta = pipeline simulation (weekly flow: capacity caps × conversion rates × stage latencies)',
    'Prior contribution = prior_weight / (sample_size + prior_weight), prior_weight = 5',
  ];

  notes.push('ETA scenario proxies: deterministic simulation with P50/P75 stage latencies (not Monte Carlo percentiles)');

  // Document intervention multipliers used, in the reader's words: which
  // constraint, what fixing it means, and the throughput factor the model
  // assumes for it (never the internal key, "recruiter-capacity ×2").
  for (const [type, mult] of Object.entries(INTERVENTION_MULTIPLIERS) as [ConstraintType, number][]) {
    notes.push(`Intervention: ${INTERVENTION_NOTE_LABELS[type]} is modelled as ×${mult} throughput at that stage`);
  }

  // Source guidance note — derived from the actual recommendation, not recomputed
  const pipelineRec = recommendations.find(r => r.constraintType === 'pipeline-volume');
  if (pipelineRec && pipelineRec.action.includes('prioritize')) {
    const sourceDetail = pipelineRec.action.split('\u2014')[1]?.trim();
    if (sourceDetail) {
      notes.push(`Source guidance: ${sourceDetail}`);
    }
  }

  // Calibration data (only when backtest has been run)
  const calibration = calibrationMetrics
    ? {
        p75Coverage: calibrationMetrics.p75Coverage,
        etaMAE: calibrationMetrics.etaMAE,
        sampleSize: calibrationMetrics.sampleSize,
        lookbackDays: calibrationMetrics.lookbackDays,
        calibrationConfidence: calibrationMetrics.calibrationConfidence,
      }
    : undefined;

  if (calibrationMetrics) {
    notes.push(
      `Calibration: P75 coverage ${(calibrationMetrics.p75Coverage * 100).toFixed(0)}%, ` +
      `MAE ${calibrationMetrics.etaMAE.toFixed(0)}d, ` +
      `n=${calibrationMetrics.sampleSize}, ` +
      `last ${calibrationMetrics.lookbackDays}d`
    );
  }

  return {
    segment: cohortDescription,
    sampleSizes,
    priorsUsed,
    priorContribution,
    conversionRates,
    stageDurations,
    formulas,
    notes,
    calibration,
  };
}
