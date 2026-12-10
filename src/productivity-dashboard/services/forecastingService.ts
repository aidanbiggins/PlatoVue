// Forecasting Service - Builds benchmarks, predicts time-to-fill, and runs probabilistic forecasts

import { addDays } from 'date-fns';
import { calendarDays } from '../../shared/calendarDays';
import { MIN_COHORT_HIRES } from './cohortConstants';
import { hiringRequisitions } from './requisitionPurpose';
import {
  Requisition,
  Candidate,
  Event,
  User,
  HiringManagerFriction,
  RoleProfile,
  RoleForecast,
  ForecastingBenchmarks,
  CohortBenchmark,
  TTFPrediction,
  PipelineRequirements,
  PipelineStageRequirement,
  SourceMixRecommendation,
  SourceRecommendation,
  RiskFactor,
  MilestoneTimeline,
  MilestoneEvent,
  StageDurationBenchmark,
  ActionRecommendation,
  RoleHealthMetrics,
  HealthStatus,
  CanonicalStage,
  CandidateDisposition,
  CohortTier,
  RequisitionStatus
} from '../types';
import { DashboardConfig } from '../types/config';
import { normalizeStage } from './stageNormalization';
import { collectStagesReached, groupStageEntries, stageStaysFromEntries } from './enrichment/stageEntry';
import type { EvidenceRef } from '../types/evidence';
import { getOpenReqs, getNormalizedSource, isEffectiveHire, isRecruitedHire, officeOf } from './enrichment/selectors';
import { MIN_SOURCE_RATE_SAMPLE } from './metricsEngine';
import { aggregateForecastConfidence } from './forecastConfidenceAggregation';
import { summariseFillClock } from './fillClock';
import { buildHireIndex } from './blueprint/hireIndex';
import { buildInterviewLoadIndex } from './blueprint/interviewLoadIndex';
// Worker instance lives in its own module so this file stays importable under
// Jest (a bare `import.meta.url` cannot be parsed in the CJS test environment).
import { runForecastWorker } from './forecastingWorkerClient';
import {
  ForecastInput,
  SimulationParameters,
  ForecastResult,
  DurationDistribution,
  shrinkRate,
  runSimulation,
} from './probabilisticEngine';

/**
 * A cohort benchmark plus the denominator behind each stage conversion rate.
 *
 * `stageConversionSampleSizes[stage]` counts the candidates observed ENTERING
 * that stage — the rate's own denominator. `sampleSize` counts closed reqs, a
 * different cohort entirely, so it must never be used as the n for a rate.
 */
export interface CohortBenchmarkWithStageSamples extends CohortBenchmark {
  stageConversionSampleSizes: Record<string, number>;
  /**
   * The candidates behind each `stageConversionSampleSizes[stage]` — the
   * cohort candidates observed entering that stage. Evidence for the rate.
   */
  stageConversionSampleIds: Record<string, string[]>;
}

/** Why a forecast produced no dates. Surfaced in the UI instead of a fake date. */
export const NO_FORECAST_REASON = {
  EMPTY_PIPELINE: 'No candidates in the pipeline; nothing to forecast',
  NO_SUCCESSFUL_ITERATION: 'No iteration reached hire within the horizon',
} as const;

/**
 * Pass rate used only when a stage has NO measured rate at all. A measured 0%
 * is an observation, not a missing value, and must never be coerced to this.
 */

// Helper functions
function severityOrder(severity: 'high' | 'medium' | 'low'): number {
  return severity === 'high' ? 3 : severity === 'medium' ? 2 : 1;
}

function getConfidenceLevel(sampleSize: number): 'high' | 'medium' | 'low' {
  if (sampleSize >= 20) return 'high';
  if (sampleSize >= 10) return 'medium';
  return 'low';
}

// ===== TIME-TO-FILL PREDICTION =====

/**
 * Thrown when not one hire in the organization has a measurable fill time,
 * so there is no time to fill to predict. The 45 / 30 / 60-day priors that
 * used to stand in are gone (owner decision D4, 2026-10-21); callers show
 * "no estimate" and say why.
 */
export class NoMeasuredHiresError extends Error {
  constructor() {
    super('No hire in your data has a measurable time to fill yet.');
    this.name = 'NoMeasuredHiresError';
  }
}

export function predictTimeToFill(
  roleProfile: RoleProfile,
  benchmarks: ForecastingBenchmarks,
  hmFriction: HiringManagerFriction[],
  config: DashboardConfig
): TTFPrediction {
  const { benchmark, cohortDescription } = getCohortBenchmark(roleProfile, benchmarks);
  if (benchmark.medianTTF === null || benchmark.p25TTF === null || benchmark.p75TTF === null) throw new NoMeasuredHiresError();

  // The measured quartiles of the cohort's hires, as they are (owner decision
  // D5, 2026-10-21). The config level / market / niche weights and the
  // hiring manager's weight used to multiply them: the weights are defaults,
  // not measurements, and the cohort ladder now matches on level itself. A
  // manager's own history is shown beside the estimate, never folded in.
  // Whole days, as before (the multiplier step rounded them).
  const medianDays = Math.round(benchmark.medianTTF);
  const p25Days = Math.round(benchmark.p25TTF);
  const p75Days = Math.round(benchmark.p75TTF);

  // The n behind a fill-time prediction is the hires the fill clock measured,
  // not the cohort's closed requisitions — those are a different population and
  // no longer feed medianTTF at all. `??` keeps benchmarks built before the
  // field existed (and test doubles) reporting what they always did.
  const ttfSample = benchmark.ttfSampleSize ?? benchmark.sampleSize;

  return {
    medianDays,
    p25Days,
    p75Days,
    confidenceLevel: getConfidenceLevel(ttfSample),
    sampleSize: ttfSample,
    cohortDescription: cohortDescription,
    isFallback: ttfSample < 5
  };
}


// ===== PROBABILISTIC FORECASTING =====

/**
 * Run a probabilistic forecast using Monte Carlo simulation.
 *
 * Returns `null` when there is nothing to forecast (empty pipeline, or no
 * simulated iteration reached a hire). A forecast with no basis has no dates —
 * see NO_FORECAST_REASON for the two reasons the UI renders.
 */
export async function generateProbabilisticForecast(
  roleProfile: RoleProfile,
  benchmarks: ForecastingBenchmarks,
  config: DashboardConfig,
  currentPipeline: Candidate[], // Candidates currently in funnel
  startDate: Date = new Date(),
  signal?: AbortSignal,
): Promise<ForecastResult | null> {
  // 1. Prepare Simulation Parameters
  const params = prepareSimulationParameters(roleProfile, benchmarks, config);

  // 2. Prepare Inputs (Candidates)
  // We simulate "Lead Inflow" as new candidates at SCREEN stage if needed, 
  // but for v1 we only simulate current pipeline.
  const inputs: ForecastInput[] = currentPipeline.map(c => ({
    includeIterationDays: true,
    currentStage: normalizeStage(c.current_stage, config.stageMapping) || CanonicalStage.SCREEN,
    startDate: startDate,
    seed: `${c.candidate_id}-${startDate.getTime()}` // Deterministic seed per candidate
  })).filter(i =>
    i.currentStage !== CanonicalStage.HIRED &&
    i.currentStage !== CanonicalStage.REJECTED &&
    i.currentStage !== CanonicalStage.WITHDREW
  );

  if (inputs.length === 0) {
    // Empty pipeline: there is nothing to simulate. Returning "today + 1 year"
    // rendered as a confident fill date for reqs with zero candidates.
    // NO_FORECAST_REASON.EMPTY_PIPELINE is what the UI shows instead.
    return null;
  }

  const workerResults = await runForecastWorker(inputs, params, signal);
  if (workerResults !== undefined) return aggregateCandidateForecasts(workerResults, startDate);

  const results = inputs.map(input => {
    try { return runSimulation(input, params); }
    catch { return null; }
  });
  return aggregateCandidateForecasts(results, startDate);
}

/**
 * Aggregate individual candidate simulations into a role forecast
 * Logic: One role fill = The FIRST candidate to get hired
 */
function aggregateCandidateForecasts(
  results: (ForecastResult | null)[],
  startDate: Date
): ForecastResult | null {
  // Collect all simulated "days to hire" across all iterations
  // This is tricky: we ran X iterations for EACH candidate.
  // We need to slice "Iteration 1" across all candidates and pick the winner.

  // Assuming worker ran same # of iterations for each
  const iterations = results[0]?.debug.iterations ?? 1000;
  const roleOutcomeDays: number[] = [];

  for (let i = 0; i < iterations; i++) {
    // For this iteration `i`, find the minimum days-to-hire across all candidates
    let minDays = Infinity;

    for (const res of results) {
      const days = res?.iterationDays ? res.iterationDays[i] : res?.simulatedDays[i];
      if (typeof days === 'number' && Number.isFinite(days) && days < minDays) minDays = days;
    }

    if (minDays !== Infinity) {
      roleOutcomeDays.push(minDays);
    }
  }

  // Calculate percentiles
  roleOutcomeDays.sort((a, b) => a - b);

  if (roleOutcomeDays.length === 0) {
    // Not one iteration reached a hire. "today + 365" rendered as a real fill
    // date; there is no percentile to report.
    // NO_FORECAST_REASON.NO_SUCCESSFUL_ITERATION is what the UI shows instead.
    return null;
  }

  const validResults = results.filter((r): r is ForecastResult => r !== null);
  const confidenceLevel = aggregateForecastConfidence(validResults, iterations, roleOutcomeDays.length);

  return {
    p10Date: addDays(startDate, roleOutcomeDays[Math.floor(roleOutcomeDays.length * 0.1)]),
    p50Date: addDays(startDate, roleOutcomeDays[Math.floor(roleOutcomeDays.length * 0.5)]),
    p90Date: addDays(startDate, roleOutcomeDays[Math.floor(roleOutcomeDays.length * 0.9)]),
    simulatedDays: roleOutcomeDays,
    confidenceLevel,
    debug: { iterations, seed: 'aggregated' }
  };
}


/**
 * Prepare simulation parameters with Bayesian shrinkage
 * Exported for What-If analysis in OracleConfidenceWidget
 */
export function prepareSimulationParameters(
  roleProfile: RoleProfile,
  benchmarks: ForecastingBenchmarks,
  config: DashboardConfig
): SimulationParameters {
  const { benchmark } = getCohortBenchmark(roleProfile, benchmarks);

  // Prior: Global Averages (most stable)
  const priorRates = benchmarks.global.stageConversionRates;
  const priorDurations = benchmarks.global.stageDurations;

  // Obsidian: Shrink rates
  // FINAL is simulated for candidates sitting AT Final. Its rate and duration
  // are derived like the others (observed in the cohort, shrunk toward the
  // global figure) but live in `finalStage`, and it enters only when the cohort
  // observed candidates at FINAL, so tenants that skip it keep their confidence.
  const cohortFinal = benchmark.finalStage;
  const stages = [
    CanonicalStage.SCREEN, CanonicalStage.HM_SCREEN, CanonicalStage.ONSITE, CanonicalStage.OFFER,
    ...(cohortFinal || benchmarks.global.finalStage ? [CanonicalStage.FINAL] : []),
  ];
  const shrunkRates: Record<string, number> = {};
  const shrunkDurations: Record<string, DurationDistribution> = {};
  const sampleSizes: Record<string, number> = {};

  // Denominators behind this cohort's conversion rates, when the benchmark was
  // built by buildForecastingBenchmarks (older/mocked benchmarks may lack them).
  const stageRateSamples = (benchmark as Partial<CohortBenchmarkWithStageSamples>)
    .stageConversionSampleSizes;
  const stageRateSampleIds = (benchmark as Partial<CohortBenchmarkWithStageSamples>)
    .stageConversionSampleIds;
  // Evidence beside each sample size, keyed like `sampleSizes`.
  const sampleCandidateIds: Record<string, string[]> = {};
  const sampleRefs: Record<string, EvidenceRef[]> = {};
  const unmeasuredStages: string[] = [];

  for (const stage of stages) {
    // 1. Rates
    const isFinal = stage === CanonicalStage.FINAL;
    const obsRate = isFinal ? cohortFinal?.passRate : benchmark.stageConversionRates[stage];
    // n is the rate's OWN denominator — candidates observed entering this stage.
    // It used to be benchmark.sampleSize (closed reqs), a different cohort, so
    // the shrinkage weight had nothing to do with the rate being shrunk.
    const rateN = isFinal ? (cohortFinal?.sampleSize ?? 0) : (stageRateSamples?.[stage] ?? 0);

    // `??` not `||`: a measured 0% conversion is a real observation. With no
    // rate measured in the cohort or across every role, the stage cannot be
    // simulated (no 0.5 prior, owner decision D4, 2026-10-21).
    const priorRate = isFinal ? benchmarks.global.finalStage?.passRate : priorRates[stage];
    if (obsRate === undefined && priorRate === undefined) unmeasuredStages.push(stage);
    else shrunkRates[stage] = priorRate === undefined ? obsRate! : shrinkRate(obsRate ?? priorRate, priorRate, rateN);
    if (!isFinal || rateN > 0) sampleSizes[`${stage}_rate`] = rateN;
    const rateIds = isFinal ? cohortFinal?.sampleIds : stageRateSampleIds?.[stage];
    if (rateIds && (!isFinal || rateN > 0)) sampleCandidateIds[`${stage}_rate`] = rateIds;

    // 2. Durations (Empirical -> Lognormal -> Global)
    const stageBench = isFinal ? cohortFinal?.duration : benchmark.stageDurations.find(s => s.stage === stage);
    const globalStageBench = isFinal ? benchmarks.global.finalStage?.duration : priorDurations.find(s => s.stage === stage);

    // Durations have their own denominator too: the number of observed stage
    // durations, not the rate's denominator and not the closed-req count.
    const durationN = stageBench?.sampleSize ?? 0;
    if (!isFinal || rateN > 0) sampleSizes[`${stage}_duration`] = durationN;
    if (stageBench?.sampleRefs) sampleRefs[`${stage}_duration`] = stageBench.sampleRefs;

    const globalMedian = globalStageBench?.medianDays ?? null;

    // Construct distribution
    // Ideally we'd pass full buckets, but benchmarks only have quartiles currently.
    // We will simulate a lognormal distribution fitting the quartiles.
    // NOTE: In v1.1 we will load raw snapshot diffs to get true empirical buckets.

    if (durationN > 5 && stageBench && stageBench.medianDays !== null && stageBench.p75Days !== null) {
      // Fit Log-Normal: estimated from median and p75
      // mu = ln(median)
      // p75 corresponds to z=0.674 roughly
      // ln(p75) = mu + sigma * 0.674 => sigma = (ln(p75) - mu) / 0.674
      const mu = Math.log(Math.max(1, stageBench.medianDays));
      const sigmaHat = (Math.log(Math.max(1, stageBench.p75Days)) - mu) / 0.674;

      shrunkDurations[stage] = {
        type: 'lognormal',
        mu: mu,
        sigma: Math.max(0.1, sigmaHat) // Clamp sigma
      };
    } else if (globalMedian !== null) {
      // Too few stays in the cohort: the measured median across every role.
      shrunkDurations[stage] = {
        type: 'constant',
        days: globalMedian
      };
    } else if (!unmeasuredStages.includes(stage)) {
      // No stay measured anywhere: no 7-day stand-in.
      unmeasuredStages.push(stage);
    }
  }

  return {
    stageConversionRates: shrunkRates,
    stageDurations: shrunkDurations,
    sampleSizes,
    sampleCandidateIds,
    sampleRefs,
    ...(unmeasuredStages.length > 0 ? { unmeasuredStages } : {}),
  };
}

// ... (keep rest of file)


function calculateRoleComplexity(roleProfile: RoleProfile, config: DashboardConfig): number {
  const levelWeight = config.levelWeights[roleProfile.level] || 1.0;

  // Get market weight for location type (Remote, Hybrid, Onsite)
  const locationType = roleProfile.locationType as 'Remote' | 'Hybrid' | 'Onsite';
  const marketWeight = (['Remote', 'Hybrid', 'Onsite'].includes(roleProfile.locationType)
    ? config.marketWeights[locationType]
    : 1.0) || 1.0;

  const nicheWeight = config.nicheWeights[roleProfile.jobFamily] || 1.0;

  return levelWeight * marketWeight * nicheWeight;
}

// ===== PIPELINE REQUIREMENTS =====

export function calculatePipelineRequirements(
  roleProfile: RoleProfile,
  benchmarks: ForecastingBenchmarks
): PipelineRequirements {
  const { benchmark, cohortDescription } = getCohortBenchmark(roleProfile, benchmarks);

  // Work backwards from 1 hire
  const stages = [
    { key: CanonicalStage.OFFER, name: 'Offer' },
    { key: CanonicalStage.ONSITE, name: 'Onsite' },
    { key: CanonicalStage.HM_SCREEN, name: 'HM Screen' },
    { key: CanonicalStage.SCREEN, name: 'Screen' }
  ];

  const requirements: PipelineStageRequirement[] = [];
  // null once a stage below is unachievable: the funnel above it has no target.
  let neededForNextStage: number | null = 1; // Start with 1 hire
  let sawUnachievableStage = false;
  const unmeasured: string[] = [];

  for (const stage of stages) {
    // A measured 0% pass rate is a real observation. A stage with no measured
    // rate anywhere has no target (the 0.5 prior is gone, owner decision D4).
    const observed = benchmark.stageConversionRates[stage.key];
    if (observed === undefined) unmeasured.push(stage.name);
    const conversionRate = observed ?? null;

    // No number of candidates clears a stage nobody has ever passed. Dividing
    // by 0 gave Infinity, which rendered as a real (absurd) target.
    const candidatesNeeded: number | null =
      neededForNextStage === null || conversionRate === null || conversionRate <= 0
        ? null
        : Math.ceil(neededForNextStage / conversionRate);

    if (candidatesNeeded === null && conversionRate !== null) sawUnachievableStage = true;

    requirements.unshift({
      stage: stage.name,
      candidatesNeeded,
      conversionRateUsed: conversionRate,
      confidenceLevel: getConfidenceLevel(benchmark.sampleSize)
    });

    neededForNextStage = candidatesNeeded;
  }

  const assumptions = [
    `Based on ${cohortDescription} historical conversion rates`,
    `Cohort: ${benchmark.sampleSize} closed requisitions; conversion rates count candidate journeys`
  ];
  if (sawUnachievableStage) {
    assumptions.push('One or more stages have a 0% observed pass rate; no candidate target can be met at that rate');
  }
  if (unmeasured.length > 0) {
    assumptions.push(`No pass rate is measured for ${unmeasured.join(', ')} in your data, so there is no target from that stage up`);
  }

  return {
    totalCandidatesNeeded: neededForNextStage,
    byStage: requirements,
    assumptions
  };
}

// ===== SOURCE MIX RECOMMENDATION =====

export function recommendSourceMix(
  roleProfile: RoleProfile,
  benchmarks: ForecastingBenchmarks
): SourceMixRecommendation {
  const { benchmark } = getCohortBenchmark(roleProfile, benchmarks);

  // A channel with 2 candidates and 1 hire is not the best source; only
  // channels at or above the Source Mix sample floor are ranked.
  const sizes = benchmark.sourceSampleSizes;
  const sources = Object.keys(benchmark.sourceHireRates)
    .filter(source => (!sizes || (sizes[source] ?? 0) >= MIN_SOURCE_RATE_SAMPLE)
      && benchmark.sourceHireRates[source] > 0
      && Number.isFinite(benchmark.sourceTTF[source]) && benchmark.sourceTTF[source] >= 0);
  if (sources.length === 0) {
    return {
      recommendations: [],
      topRecommendation: '',
      insights: ['Not enough measured source history to recommend a mix.']
    };
  }

  // Score sources by (hire rate * speed factor)
  const scored = sources.map(source => {
    const hireRate = benchmark.sourceHireRates[source] || 0;
    // `??` not `||`: an observed 0-day TTF is a real measurement.
    const ttf = benchmark.sourceTTF[source];
    const speedFactor = 45 / Math.max(ttf, 20); // Normalize to ~45 day baseline
    const score = hireRate * speedFactor;
    return { source, hireRate, ttf, score };
  }).sort((a, b) => b.score - a.score);

  // Calculate optimal mix based on scores
  const totalScore = scored.reduce((sum, s) => sum + s.score, 0) || 1;
  const recommendations: SourceRecommendation[] = scored.map(s => ({
    source: s.source,
    targetPercentage: Math.round((s.score / totalScore) * 100),
    historicalHireRate: s.hireRate,
    historicalTTF: s.ttf,
    rationale: generateSourceRationale(s.source, s.hireRate, s.ttf)
  }));

  return {
    recommendations,
    topRecommendation: recommendations[0]?.source || 'Referral',
    insights: generateSourceInsights(recommendations)
  };
}

function generateSourceRationale(source: string, hireRate: number, ttf: number): string {
  const rateDesc = hireRate >= 0.1 ? 'High conversion' : hireRate >= 0.05 ? 'Moderate conversion' : 'Lower conversion';
  const speedDesc = ttf <= 35 ? 'Fast' : ttf <= 50 ? 'Average speed' : 'Slower';
  return `${rateDesc} (${(hireRate * 100).toFixed(0)}%), ${speedDesc} (${ttf}d median)`;
}

function generateSourceInsights(recommendations: SourceRecommendation[]): string[] {
  const insights: string[] = [];

  const referral = recommendations.find(r => r.source.toLowerCase().includes('referral'));
  if (referral && referral.historicalHireRate > 0.1 && recommendations.every(source => source.historicalHireRate <= referral.historicalHireRate)) {
    insights.push('Referrals have highest conversion - prioritize employee referral program');
  }

  const fastest = [...recommendations].sort((a, b) => a.historicalTTF - b.historicalTTF)[0];
  if (fastest && fastest.historicalTTF < 35) {
    insights.push(`${fastest.source} is fastest source (${fastest.historicalTTF}d median)`);
  }

  return insights;
}

// ===== RISK FACTORS =====

export function identifyRiskFactors(
  roleProfile: RoleProfile,
  benchmarks: ForecastingBenchmarks,
  hmFriction: HiringManagerFriction[],
  config: DashboardConfig
): RiskFactor[] {
  const risks: RiskFactor[] = [];

  // Check HM friction
  if (roleProfile.hiringManagerId) {
    const hm = hmFriction.find(h => h.hmId === roleProfile.hiringManagerId);
    if (hm) {
      // High feedback latency
      if (hm.feedbackLatencyMedian && hm.feedbackLatencyMedian > 48) {
        risks.push({
          factor: 'HM Feedback Latency',
          severity: hm.feedbackLatencyMedian > 72 ? 'high' : 'medium',
          impact: `+${Math.round((hm.feedbackLatencyMedian - 24) / 24)} days potential delay`,
          mitigation: 'Set SLA expectations upfront, schedule standing sync',
          dataPoint: `${Math.round(hm.feedbackLatencyMedian)}hr avg vs 24hr benchmark`
        });
      }

      // High decision latency
      if (hm.decisionLatencyMedian && hm.decisionLatencyMedian > 72) {
        risks.push({
          factor: 'HM Decision Latency',
          severity: hm.decisionLatencyMedian > 120 ? 'high' : 'medium',
          impact: `+${Math.round((hm.decisionLatencyMedian - 48) / 24)} days potential delay`,
          mitigation: 'Pre-align on decision criteria, schedule debrief immediately after final',
          dataPoint: `${Math.round(hm.decisionLatencyMedian)}hr avg vs 48hr benchmark`
        });
      }

      // Low offer acceptance
      if (hm.offerAcceptanceRate !== null && hm.offerAcceptanceRate < 0.7) {
        risks.push({
          factor: 'HM Offer Acceptance Rate',
          severity: hm.offerAcceptanceRate < 0.5 ? 'high' : 'medium',
          impact: 'May need more candidates in pipeline',
          mitigation: 'Review comp calibration, improve candidate experience',
          dataPoint: `${Math.round(hm.offerAcceptanceRate * 100)}% acceptance rate`
        });
      }
    }
  }

  // No complexity risk: the config weights no longer change the estimate (owner decision D5).

  // Check historical sample size
  const { benchmark } = getCohortBenchmark(roleProfile, benchmarks);
  const measuredHires = benchmark.ttfSampleSize ?? benchmark.sampleSize;
  if (measuredHires < 5) {
    risks.push({
      factor: 'Limited Historical Data',
      severity: measuredHires < 3 ? 'high' : 'medium',
      impact: 'Predictions may be less accurate',
      mitigation: 'Use broader cohort benchmarks, monitor closely',
      dataPoint: `Only ${measuredHires} measurable hires in this cohort`
    });
  }

  return risks.sort((a, b) => severityOrder(b.severity) - severityOrder(a.severity));
}

// ===== MILESTONE TIMELINE =====

/**
 * Generate milestone timeline using actual historical stage durations from benchmarks
 */
export function generateMilestoneTimeline(
  ttfPrediction: TTFPrediction,
  stageDurations: StageDurationBenchmark[]
): MilestoneTimeline {
  // Get actual stage durations from historical data. A stage with no measured
  // stay has no milestone dates: the 7 / 4 / 14-day stand-ins are gone (owner
  // decision D4, 2026-10-21), so only the hire itself is placed.
  const getDuration = (stageKey: CanonicalStage) => {
    const found = stageDurations.find(s => s.stage === stageKey);
    return found && found.medianDays !== null && found.p25Days !== null && found.p75Days !== null
      ? { medianDays: found.medianDays, p25Days: found.p25Days, p75Days: found.p75Days }
      : null;
  };

  const hire: MilestoneEvent = {
    milestone: 'Hire Complete',
    targetDay: ttfPrediction.medianDays,
    rangeMin: ttfPrediction.p25Days,
    rangeMax: ttfPrediction.p75Days,
    isCriticalPath: true
  };
  const measured = [CanonicalStage.SCREEN, CanonicalStage.HM_SCREEN, CanonicalStage.ONSITE, CanonicalStage.OFFER].map(getDuration);
  if (measured.some(d => d === null)) {
    return { milestones: [hire], totalDays: ttfPrediction.medianDays, criticalPathDays: ttfPrediction.medianDays };
  }
  const [screenDuration, hmScreenDuration, onsiteDuration, offerDuration] = measured as Array<{ medianDays: number; p25Days: number; p75Days: number }>;

  // Calculate cumulative timeline using actual historical durations
  // Start with pipeline building - estimate as 20% of first stage duration
  const pipelineDays = Math.max(3, Math.round(screenDuration.medianDays * 0.5));
  const pipelineP25 = Math.max(2, Math.round(screenDuration.p25Days * 0.5));
  const pipelineP75 = Math.max(5, Math.round(screenDuration.p75Days * 0.5));

  let cumulative = pipelineDays;
  let cumulativeP25 = pipelineP25;
  let cumulativeP75 = pipelineP75;

  const pipeline = { target: cumulative, min: cumulativeP25, max: cumulativeP75 };

  cumulative += screenDuration.medianDays;
  cumulativeP25 += screenDuration.p25Days;
  cumulativeP75 += screenDuration.p75Days;
  const screens = { target: cumulative, min: cumulativeP25, max: cumulativeP75 };

  cumulative += hmScreenDuration.medianDays;
  cumulativeP25 += hmScreenDuration.p25Days;
  cumulativeP75 += hmScreenDuration.p75Days;
  const hmInt = { target: cumulative, min: cumulativeP25, max: cumulativeP75 };

  cumulative += onsiteDuration.medianDays;
  cumulativeP25 += onsiteDuration.p25Days;
  cumulativeP75 += onsiteDuration.p75Days;
  const onsite = { target: cumulative, min: cumulativeP25, max: cumulativeP75 };

  cumulative += offerDuration.medianDays;
  cumulativeP25 += offerDuration.p25Days;
  cumulativeP75 += offerDuration.p75Days;
  const offer = { target: cumulative, min: cumulativeP25, max: cumulativeP75 };

  const milestones: MilestoneEvent[] = [
    {
      milestone: 'Pipeline Building',
      targetDay: pipeline.target,
      rangeMin: pipeline.min,
      rangeMax: pipeline.max,
      isCriticalPath: true
    },
    {
      milestone: 'Screens Complete',
      targetDay: screens.target,
      rangeMin: screens.min,
      rangeMax: screens.max,
      isCriticalPath: true
    },
    {
      milestone: 'HM Interviews',
      targetDay: hmInt.target,
      rangeMin: hmInt.min,
      rangeMax: hmInt.max,
      isCriticalPath: true
    },
    {
      milestone: 'Onsite Loop',
      targetDay: onsite.target,
      rangeMin: onsite.min,
      rangeMax: onsite.max,
      isCriticalPath: true
    },
    {
      milestone: 'Offer Extended',
      targetDay: offer.target,
      rangeMin: offer.min,
      rangeMax: offer.max,
      isCriticalPath: true
    },
    {
      milestone: 'Hire Complete',
      targetDay: ttfPrediction.medianDays,
      rangeMin: ttfPrediction.p25Days,
      rangeMax: ttfPrediction.p75Days,
      isCriticalPath: true
    }
  ];

  return {
    milestones,
    totalDays: ttfPrediction.medianDays,
    criticalPathDays: ttfPrediction.medianDays
  };
}

// ===== FULL ROLE FORECAST =====

export function generateRoleForecast(
  roleProfile: RoleProfile,
  requisitions: Requisition[],
  candidates: Candidate[],
  events: Event[],
  users: User[],
  hmFriction: HiringManagerFriction[],
  config: DashboardConfig,
  prebuiltBenchmarks?: ForecastingBenchmarks
): RoleForecast {
  const benchmarks = prebuiltBenchmarks ?? buildForecastingBenchmarks(
    requisitions, candidates, events, users, hmFriction, config
  );

  const { benchmark } = getCohortBenchmark(roleProfile, benchmarks);
  const ttfPrediction = predictTimeToFill(roleProfile, benchmarks, hmFriction, config);
  const pipelineRequirements = calculatePipelineRequirements(roleProfile, benchmarks);
  const sourceMix = recommendSourceMix(roleProfile, benchmarks);
  const riskFactors = identifyRiskFactors(roleProfile, benchmarks, hmFriction, config);
  const milestoneTimeline = generateMilestoneTimeline(ttfPrediction, benchmark.stageDurations);
  const complexityScore = calculateRoleComplexity(roleProfile, config);

  return {
    roleProfile,
    ttfPrediction,
    pipelineRequirements,
    sourceMix,
    riskFactors,
    milestoneTimeline,
    complexityScore,
    generatedAt: new Date()
  };
}

// ===== ACTIVE ROLE HEALTH =====

/** The profile Role Health plans an open role from. */
function roleHealthProfile(req: Requisition): RoleProfile {
  return {
    // Boundary coercion: null → 'Unspecified' at report boundary.
    function: req.function ?? 'Unspecified',
    level: req.level ?? 'Unspecified',
    locationType: req.location_type ?? 'Unspecified',
    jobFamily: req.job_family ?? 'Unspecified',
    hiringManagerId: req.hiring_manager_id
  };
}

/**
 * The time to fill the risk model (preMortemService) holds each open role to.
 * From the shared benchmarks, which read every row and no filter, so a role's
 * risk does not move with the date picker: its cohort's median (the rung Role
 * Health plans it from), and the global median for a role without one. Either
 * counts only from MIN_COHORT_HIRES measured hires; the ladder's bottom rung
 * is taken below that, so it is checked here. Fewer measure nothing, and the
 * role's age is not assessed.
 */
export function riskTTFBenchmarks(
  requisitions: Requisition[],
  benchmarks: ForecastingBenchmarks
): { byReq: Map<string, number>; fallbackTTF: number | null } {
  const measured = (b: CohortBenchmark) =>
    b.medianTTF !== null && b.medianTTF > 0 && cohortHires(b) >= MIN_COHORT_HIRES ? b.medianTTF : null;
  const byReq = new Map<string, number>();
  for (const req of requisitions) {
    if (req.status !== RequisitionStatus.Open) continue;
    const ttf = measured(getCohortBenchmark(roleHealthProfile(req), benchmarks).benchmark);
    if (ttf !== null) byReq.set(req.req_id, ttf);
  }
  return { byReq, fallbackTTF: measured(benchmarks.global) };
}

export function calculateActiveRoleHealth(
  requisitions: Requisition[],
  candidates: Candidate[],
  events: Event[],
  users: User[],
  hmFriction: HiringManagerFriction[],
  config: DashboardConfig,
  /** Benchmarks already built by the caller; rebuilt here only when absent. */
  prebuiltBenchmarks?: ForecastingBenchmarks,
  /** "Today": the data date (dataStore.lastImportAt). Defaults to now. */
  asOf: Date = new Date()
): RoleHealthMetrics[] {
  const benchmarks = prebuiltBenchmarks ?? buildForecastingBenchmarks(
    requisitions, candidates, events, users, hmFriction, config
  );

  // The app's one rule for "open" (enrichment-aware). On Hold and Canceled
  // reqs are not live and must not age into zombies here.
  const openReqs = getOpenReqs(hiringRequisitions(requisitions, config));

  // Index once; per-req filters over 200k candidates / events were the cost.
  const candidatesByReq = new Map<string, Candidate[]>();
  for (const c of candidates) { const l = candidatesByReq.get(c.req_id); if (l) l.push(c); else candidatesByReq.set(c.req_id, [c]); }
  const eventsByReq = new Map<string, Event[]>();
  for (const e of events) { const l = eventsByReq.get(e.req_id); if (l) l.push(e); else eventsByReq.set(e.req_id, [e]); }
  const userById = new Map(users.map(u => [u.user_id, u]));

  return openReqs.map(req => {
    const roleProfile = roleHealthProfile(req);

    const { benchmark } = getCohortBenchmark(roleProfile, benchmarks);
    // STRICT: null opened_at means insufficient data - don't fabricate with 0
    const daysOpen = req.opened_at ? calendarDays(asOf, req.opened_at) : null;
    const reqCandidates = candidatesByReq.get(req.req_id) ?? [];
    const activeCandidates = reqCandidates.filter(c => c.disposition === CandidateDisposition.Active);

    // Calculate velocity
    const reqEvents = eventsByReq.get(req.req_id) ?? [];
    // STRICT: Use actual last activity, or opened_at. If neither exists, lastActivity is null (insufficient data)
    const lastActivity = reqEvents.length > 0
      ? new Date(reqEvents.reduce((latest, event) => Math.max(latest, event.event_at.getTime()), -Infinity))
      : req.opened_at;  // null if no opened_at - indicates insufficient data
    const daysSinceActivity = lastActivity ? calendarDays(asOf, lastActivity) : null;

    // Group candidates by stage
    const candidatesByStage: Record<string, number> = {};
    for (const cand of activeCandidates) {
      const canonical = normalizeStage(cand.current_stage, config.stageMapping);
      const stage = canonical || cand.current_stage;
      candidatesByStage[stage] = (candidatesByStage[stage] || 0) + 1;
    }

    // Calculate health metrics
    // STRICT: If daysOpen is null (missing opened_at), set paceVsBenchmark to null (insufficient data)
    const paceVsBenchmark = daysOpen !== null && benchmark.medianTTF !== null && benchmark.medianTTF > 0 ? daysOpen / benchmark.medianTTF : null;
    const healthScore = calculateHealthScore(daysOpen, activeCandidates.length, daysSinceActivity, benchmark);
    const healthStatus = getHealthStatus(healthScore, paceVsBenchmark);

    // Predict fill date - STRICT: if daysOpen is null, cannot predict
    const remainingDays = daysOpen !== null && benchmark.medianTTF !== null ? Math.max(0, benchmark.medianTTF - daysOpen) : null;
    const predictedFillDate = remainingDays !== null && remainingDays > 0 ? addDays(asOf, remainingDays) : null;
    const predictedFillDateRange = remainingDays !== null && remainingDays > 0 && daysOpen !== null && benchmark.p25TTF !== null && benchmark.p75TTF !== null ? {
      min: addDays(asOf, Math.max(0, benchmark.p25TTF - daysOpen)),
      max: addDays(asOf, Math.max(0, benchmark.p75TTF - daysOpen))
    } : null;

    // Identify velocity trend
    const velocityTrend = calculateVelocityTrend(reqEvents, daysSinceActivity, asOf);

    // Identify primary issue
    const primaryIssue = identifyPrimaryIssue(activeCandidates, daysSinceActivity, paceVsBenchmark, benchmark);

    // Generate action recommendations
    const actionRecommendations = generateActionRecommendations(
      activeCandidates, daysSinceActivity, paceVsBenchmark, benchmark
    );

    const hm = userById.get(req.hiring_manager_id);
    const recruiter = userById.get(req.recruiter_id);

    return {
      reqId: req.req_id,
      reqTitle: req.req_title,
      // Boundary coercion: null → 'Unspecified' at report boundary.
      function: req.function ?? 'Unspecified',
      level: req.level ?? 'Unspecified',
      jobFamily: req.job_family ?? 'Unspecified',
      hiringManagerId: req.hiring_manager_id,
      hiringManagerName: hm?.name || 'Unknown',
      recruiterId: req.recruiter_id,
      recruiterName: recruiter?.name || 'Unknown',
      daysOpen,
      predictedFillDate,
      predictedFillDateRange,
      benchmarkTTF: benchmark.medianTTF,
      paceVsBenchmark,
      currentPipelineDepth: activeCandidates.length,
      pipelineCandidateIds: activeCandidates.map(c => c.candidate_id),
      benchmarkPipelineDepth: benchmark.medianPipelineDepth,
      pipelineGap: benchmark.medianPipelineDepth === null ? null : activeCandidates.length - benchmark.medianPipelineDepth,
      candidatesByStage,
      lastActivityDate: lastActivity,
      daysSinceActivity,
      velocityTrend,
      healthStatus,
      healthScore,
      primaryIssue,
      actionRecommendations
    };
  });
}

function calculateHealthScore(
  daysOpen: number | null,
  pipelineDepth: number,
  daysSinceActivity: number | null,
  benchmark: CohortBenchmark
): number {
  // STRICT: If we don't have daysOpen, we can't calculate pace properly - use neutral score
  let paceScore = 50; // Neutral default for insufficient data
  if (daysOpen !== null && benchmark.medianTTF !== null && benchmark.medianTTF > 0) {
    // Pace score (40%): How far along vs expected
    const expectedProgress = daysOpen / benchmark.medianTTF;
    paceScore = expectedProgress <= 1
      ? 100 - (expectedProgress * 30) // Gradually decrease as we approach benchmark
      : Math.max(0, 100 - ((expectedProgress - 1) * 100)); // Sharply decrease if over
  }

  // Pipeline score (35%): Pipeline depth vs benchmark
  // No measured depth: neutral, like the other two parts without data.
  const pipelineScore = benchmark.medianPipelineDepth === null
    ? 50
    : Math.min(100, (pipelineDepth / Math.max(benchmark.medianPipelineDepth, 1)) * 100);

  // STRICT: If we don't have daysSinceActivity, use neutral score
  let activityScore = 50; // Neutral default for insufficient data
  if (daysSinceActivity !== null) {
    // Activity score (25%): Recency of activity
    activityScore = daysSinceActivity <= 3 ? 100
      : daysSinceActivity <= 7 ? 80
        : daysSinceActivity <= 14 ? 50
          : Math.max(0, 100 - daysSinceActivity * 5);
  }

  return Math.round(paceScore * 0.4 + pipelineScore * 0.35 + activityScore * 0.25);
}

/**
 * The one rule for a req's forecast status badge. Score bands are 70 / 40, with
 * one override: a req that has reached its median time to fill (pace of 1 or
 * more, the same line as the "Past median" chip, where no days remain) is never
 * "On track"; it shows "At risk" even when the score is 70 or more.
 * A null pace (no opened date) carries no override.
 */
export function getHealthStatus(score: number, paceVsBenchmark: number | null = null): HealthStatus {
  if (score >= 70) return paceVsBenchmark !== null && paceVsBenchmark >= 1 ? 'at-risk' : 'on-track';
  if (score >= 40) return 'at-risk';
  return 'off-track';
}

function calculateVelocityTrend(
  events: Event[],
  daysSinceActivity: number | null,
  asOf: Date
): 'improving' | 'stable' | 'declining' | 'stalled' {
  // STRICT: If we don't have activity data, we can't determine trend
  if (daysSinceActivity === null) return 'stable'; // Return neutral when insufficient data
  if (daysSinceActivity > 14) return 'stalled';
  if (daysSinceActivity > 7) return 'declining';

  // Look at event frequency in last 2 weeks vs prior 2 weeks
  const now = asOf;
  const twoWeeksAgo = addDays(now, -14);
  const fourWeeksAgo = addDays(now, -28);

  const recentEvents = events.filter(e => e.event_at > twoWeeksAgo).length;
  const priorEvents = events.filter(e => e.event_at > fourWeeksAgo && e.event_at <= twoWeeksAgo).length;

  if (recentEvents > priorEvents * 1.2) return 'improving';
  if (recentEvents < priorEvents * 0.8) return 'declining';
  return 'stable';
}

function identifyPrimaryIssue(
  activeCandidates: Candidate[],
  daysSinceActivity: number | null,
  paceVsBenchmark: number | null,
  benchmark: CohortBenchmark
): string | null {
  // STRICT: Only check daysSinceActivity if we have valid data
  if (daysSinceActivity !== null && daysSinceActivity > 14) {
    return `Stalled: no activity in ${daysSinceActivity}d`;
  }

  if (benchmark.medianPipelineDepth !== null && activeCandidates.length < benchmark.medianPipelineDepth * 0.5) {
    return `Pipeline too thin (${activeCandidates.length} vs ${benchmark.medianPipelineDepth} needed)`;
  }

  // STRICT: Only check paceVsBenchmark if we have valid data
  if (paceVsBenchmark !== null && paceVsBenchmark > 1.3) {
    return 'Behind pace: taking longer than similar roles';
  }

  return null;
}

function generateActionRecommendations(
  activeCandidates: Candidate[],
  daysSinceActivity: number | null,
  paceVsBenchmark: number | null,
  benchmark: CohortBenchmark
): ActionRecommendation[] {
  const actions: ActionRecommendation[] = [];

  // Pipeline actions
  if (benchmark.medianPipelineDepth !== null && activeCandidates.length < benchmark.medianPipelineDepth * 0.5) {
    const needed = Math.ceil(benchmark.medianPipelineDepth - activeCandidates.length);
    actions.push({
      action: `Source ${needed} more candidates`,
      priority: 'urgent',
      expectedImpact: 'Restore pipeline to healthy level',
      owner: 'recruiter'
    });
  }

  // Activity actions - STRICT: only if we have valid daysSinceActivity
  if (daysSinceActivity !== null && daysSinceActivity > 7) {
    actions.push({
      action: 'Follow up on pending candidates',
      priority: daysSinceActivity > 14 ? 'urgent' : 'important',
      expectedImpact: 'Restart pipeline momentum',
      owner: 'recruiter'
    });
  }

  // HM alignment actions - STRICT: only if we have valid paceVsBenchmark
  if (paceVsBenchmark !== null && paceVsBenchmark > 1.2) {
    actions.push({
      action: 'Schedule HM calibration call',
      priority: 'important',
      expectedImpact: 'Align on requirements, remove blockers',
      owner: 'recruiter'
    });
  }

  return actions;
}

// ===== HELPER FUNCTIONS (Restored) =====

function calculateStageConversionRates(
  candidates: Candidate[],
  events: Event[],
  config: DashboardConfig
): {
  rates: Record<string, number>;
  sampleSizes: Record<string, number>;
  sampleIds: Record<string, string[]>;
  /** FINAL → OFFER, observed only; undefined when no one reached FINAL. */
  final?: { passRate: number; sampleSize: number; sampleIds: string[] };
  /** APPLIED → SCREEN or later, observed only; undefined when no one applied. */
  applied?: { passRate: number; sampleSize: number; sampleIds: string[] };
} {
  // Stages each candidate reached, from any event type plus candidate
  // fields (ATS pulls never write STAGE_CHANGE for OFFER / HIRED).
  const stageReached = collectStagesReached(candidates, events, config.stageMapping);

  // Calculate conversion rates. The ids beside each count are the count's own
  // rows: every candidate who reached the stage, in the order they were seen.
  const stageCounts: Record<string, number> = {};
  const stageIds: Record<string, string[]> = {};
  for (const [candidateId, stages] of stageReached) {
    for (const stage of stages) {
      stageCounts[stage] = (stageCounts[stage] || 0) + 1;
      (stageIds[stage] ??= []).push(candidateId);
    }
  }

  // Observed rates only. A stage with no candidates in it has NO observation
  // (null), not a 100% conversion — dividing by a floor of 1 used to turn
  // "nobody reached ONSITE but 3 reached OFFER" into a 100% pass rate.
  const rates = new Map<CanonicalStage, number>();

  // Calculate pass rates from stage to next
  const stageOrder = [
    CanonicalStage.SCREEN,
    CanonicalStage.HM_SCREEN,
    CanonicalStage.ONSITE,
    CanonicalStage.OFFER,
    CanonicalStage.HIRED
  ];

  for (let i = 0; i < stageOrder.length - 1; i++) {
    const from = stageOrder[i];
    const to = stageOrder[i + 1];
    const fromCount = stageCounts[from] || 0;
    if (fromCount === 0) continue; // no denominator → unknown, leave unset
    const toCount = stageCounts[to] || 0;
    rates.set(from, Math.min(1, toCount / fromCount));
  }

  // FINAL → OFFER: of the candidates who reached FINAL, the share who went on
  // to reach OFFER. Conditional on the candidate (not a ratio of stage totals)
  // so offers from candidates who skipped FINAL do not inflate it. Observed
  // only; no prior is invented here.
  const finalIds: string[] = [];
  let finalToOffer = 0;
  for (const [candidateId, stages] of stageReached) {
    if (!stages.has(CanonicalStage.FINAL)) continue;
    finalIds.push(candidateId);
    if (stages.has(CanonicalStage.OFFER) || stages.has(CanonicalStage.HIRED)) finalToOffer++;
  }
  const final = finalIds.length > 0
    ? { passRate: finalToOffer / finalIds.length, sampleSize: finalIds.length, sampleIds: finalIds }
    : undefined;

  // APPLIED → SCREEN (owner decision D11, 2026-10-21): of the candidates who
  // applied or were added, the share who reached a recruiter screen or any
  // later step. Conditional on the candidate, like FINAL, and kept out of the
  // funnel chain the simulation reads.
  const appliedIds: string[] = [];
  let appliedOn = 0;
  const PAST_APPLIED = [CanonicalStage.SCREEN, CanonicalStage.HM_SCREEN, CanonicalStage.ONSITE, CanonicalStage.FINAL, CanonicalStage.OFFER, CanonicalStage.HIRED];
  for (const [candidateId, stages] of stageReached) {
    if (!stages.has(CanonicalStage.APPLIED)) continue;
    appliedIds.push(candidateId);
    if (PAST_APPLIED.some(stage => stages.has(stage))) appliedOn++;
  }
  const applied = appliedIds.length > 0
    ? { passRate: appliedOn / appliedIds.length, sampleSize: appliedIds.length, sampleIds: appliedIds }
    : undefined;

  // Observed rates only (owner decision D4, 2026-10-21): a stage nobody
  // entered has no key. The 0.4 / 0.5 / 0.4 / 0.8 priors are gone; readers
  // borrow a missing rate from a wider cohort (getCohortBenchmark) or say
  // there is none. An observed 0 is a real measurement and is kept.
  return {
    final,
    applied,
    rates: Object.fromEntries(rates),
    // Each rate's own denominator: candidates observed entering that stage.
    // 0 means the rate above is the prior, not an observation.
    sampleSizes: {
      [CanonicalStage.SCREEN]: stageCounts[CanonicalStage.SCREEN] ?? 0,
      [CanonicalStage.HM_SCREEN]: stageCounts[CanonicalStage.HM_SCREEN] ?? 0,
      [CanonicalStage.ONSITE]: stageCounts[CanonicalStage.ONSITE] ?? 0,
      [CanonicalStage.OFFER]: stageCounts[CanonicalStage.OFFER] ?? 0
    },
    sampleIds: {
      [CanonicalStage.SCREEN]: stageIds[CanonicalStage.SCREEN] ?? [],
      [CanonicalStage.HM_SCREEN]: stageIds[CanonicalStage.HM_SCREEN] ?? [],
      [CanonicalStage.ONSITE]: stageIds[CanonicalStage.ONSITE] ?? [],
      [CanonicalStage.OFFER]: stageIds[CanonicalStage.OFFER] ?? []
    }
  };
}

function calculateSourceStats(candidates: Candidate[]): {
  hireRates: Record<string, number>;
  ttfs: Record<string, number>;
  sampleSizes: Record<string, number>;
} {
  const bySource: Record<string, { total: number; hires: number; ttfs: number[] }> = {};

  for (const cand of candidates) {
    // Normalized channel, same as the Source Mix tab.
    const source = getNormalizedSource(cand);
    if (!bySource[source]) {
      bySource[source] = { total: 0, hires: 0, ttfs: [] };
    }
    bySource[source].total++;
    // Enrichment-aware hire test. `disposition === Hired` misses hires the ATS
    // records only as a hire date / HIRED stage, and counts hires the
    // enrichment has flagged as erroneous.
    if (isRecruitedHire(cand)) {
      bySource[source].hires++;
      // TTF is a separate observation: a hire missing either timestamp still
      // counts as a hire, it just contributes no time-to-fill.
      if (cand.hired_at && cand.applied_at) {
        const ttf = calendarDays(cand.hired_at, cand.applied_at);
        if (ttf >= 0) bySource[source].ttfs.push(ttf);
      }
    }
  }

  const hireRates: Record<string, number> = {};
  const ttfs: Record<string, number> = {};
  const sampleSizes: Record<string, number> = {};

  for (const [source, stats] of Object.entries(bySource)) {
    hireRates[source] = stats.total > 0 ? stats.hires / stats.total : 0;
    const observedTTF = median(stats.ttfs);
    if (observedTTF != null) ttfs[source] = observedTTF;
    sampleSizes[source] = stats.total;
  }

  return { hireRates, ttfs, sampleSizes };
}

/**
 * Calculate actual time candidates spend in each stage from STAGE_CHANGE events
 */
function calculateStageDurations(
  events: Event[],
  candidates: Candidate[],
  config: DashboardConfig,
  reqIds?: Set<string>,  // Optional filter to specific reqs
  stages: CanonicalStage[] = [
    CanonicalStage.SCREEN,
    CanonicalStage.HM_SCREEN,
    CanonicalStage.ONSITE,
    CanonicalStage.OFFER
  ]
): StageDurationBenchmark[] {
  // Stage entries from any event type, per candidate, sorted by time. A
  // stage closes on the next entry into a different stage, terminal stages
  // included, so ONSITE closes at the offer and OFFER at the hire.
  const eventsByCandidate = groupStageEntries(events, config.stageMapping, { reqIds });
  const stageDurations: Record<string, number[]> = {};
  // Evidence beside each duration: the stay it was measured from.
  const stageRefs: Record<string, EvidenceRef[]> = {};
  for (const [stage, stays] of stageStaysFromEntries(eventsByCandidate, 180)) {
    stageDurations[stage] = stays.map(s => s.days);
    stageRefs[stage] = stays.map(s => ({ candidateId: s.candidateId, at: s.enteredAt }));
  }

  // Build benchmarks for each stage
  const benchmarks: StageDurationBenchmark[] = [];

  for (const stage of stages) {
    const durations = stageDurations[stage] || [];

    // Build Histogram (Buckets of 1 day)
    // We limit to 0-120 days for histogram to avoid outliers blowing up the view
    const histogramMap = new Map<number, number>();
    for (const d of durations) {
      if (d >= 0 && d <= 120) {
        const bucket = Math.round(d);
        histogramMap.set(bucket, (histogramMap.get(bucket) || 0) + 1);
      }
    }
    const histogram: { days: number; count: number }[] = [];
    histogramMap.forEach((count, days) => histogram.push({ days, count }));
    histogram.sort((a, b) => a.days - b.days);

    benchmarks.push({
      stage,
      // Null when this stage has no observed stay (owner decision D4,
      // 2026-10-21: the 7 / 4 / 14-day priors are gone). `??` keeps an
      // observed 0-day stage.
      medianDays: median(durations) ?? null,
      p25Days: percentile(durations, 25) ?? null,
      p75Days: percentile(durations, 75) ?? null,
      sampleSize: durations.length,
      histogram,
      sampleRefs: stageRefs[stage] ?? []
    });
  }

  return benchmarks;
}

export function median(values: number[]): number | undefined {
  if (values.length === 0) return undefined;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 0) {
    return (sorted[mid - 1] + sorted[mid]) / 2;
  }
  return sorted[mid];
}

export function percentile(values: number[], p: number): number | undefined {
  if (values.length === 0) return undefined;
  const sorted = [...values].sort((a, b) => a - b);
  const index = (p / 100) * (sorted.length - 1);
  const lower = Math.floor(index);
  const upper = Math.ceil(index);
  const weight = index - lower;
  if (lower === upper) return sorted[index];
  return (1 - weight) * sorted[lower] + weight * sorted[upper];
}

export { MIN_COHORT_HIRES };

/** The key of a function × level cohort in `benchmarks.byCohort` (and of the job-family cohorts, with more parts). */
export function cohortKeyOf(fn: string, level: string, family?: string): string {
  return family === undefined ? `${fn}|${level}` : `${fn}|${level}|${family}`;
}

/** Hires measured in a cohort: the n behind its time to fill, not its closed reqs. */
export function cohortHires(benchmark: CohortBenchmark | undefined): number {
  if (!benchmark) return 0;
  return benchmark.ttfSampleSize ?? benchmark.sampleSize;
}

/** A cohort rung: the profile fields it needs, the map it reads, how it names itself. */
/** The benchmark maps a rung reads, by key. */
type CohortMap = 'byCohortFamilyOffice' | 'byCohortFamily' | 'byCohortOffice' | 'byCohort' | 'byFunctionFamily' | 'byFunctionOffice' | 'byFunction' | 'byJobFamily' | 'byLocationType' | 'byLevel';

interface RungSpec {
  needs: Array<'function' | 'level' | 'jobFamily' | 'office' | 'locationType'>;
  /** Where the rung's benchmark lives and under which key; global has none. */
  map: CohortMap | null;
  key: (p: RoleProfile) => string;
  describe: (p: RoleProfile) => string;
}

const RUNGS: Record<CohortTier, RungSpec> = {
  functionLevelFamilyOffice: { needs: ['function', 'level', 'jobFamily', 'office'], map: 'byCohortFamilyOffice', key: p => `${p.function}|${p.level}|${p.jobFamily}|${p.office}`, describe: p => `similar ${p.function} ${p.level} ${p.jobFamily} roles in ${p.office}` },
  functionLevelFamily: { needs: ['function', 'level', 'jobFamily'], map: 'byCohortFamily', key: p => cohortKeyOf(p.function, p.level, p.jobFamily), describe: p => `similar ${p.function} ${p.level} ${p.jobFamily} roles` },
  functionLevelOffice: { needs: ['function', 'level', 'office'], map: 'byCohortOffice', key: p => `${p.function}|${p.level}|${p.office}`, describe: p => `similar ${p.function} ${p.level} roles in ${p.office}` },
  functionLevel: { needs: ['function', 'level'], map: 'byCohort', key: p => cohortKeyOf(p.function, p.level), describe: p => `similar ${p.function} ${p.level} roles` },
  functionFamily: { needs: ['function', 'jobFamily'], map: 'byFunctionFamily', key: p => cohortKeyOf(p.function, '', p.jobFamily), describe: p => `similar ${p.function} ${p.jobFamily} roles` },
  functionOffice: { needs: ['function', 'office'], map: 'byFunctionOffice', key: p => `${p.function}|${p.office}`, describe: p => `similar ${p.function} roles in ${p.office}` },
  function: { needs: ['function'], map: 'byFunction', key: p => p.function, describe: p => `similar ${p.function} roles` },
  jobFamily: { needs: ['jobFamily'], map: 'byJobFamily', key: p => p.jobFamily, describe: p => `${p.jobFamily} roles` },
  location: { needs: ['locationType'], map: 'byLocationType', key: p => p.locationType, describe: p => `${p.locationType} roles` },
  level: { needs: ['level'], map: 'byLevel', key: p => p.level, describe: p => `${p.level} level roles` },
  global: { needs: [], map: null, key: () => '', describe: () => 'all roles (global average)' },
};

function pickRung(tier: CohortTier, p: RoleProfile, b: ForecastingBenchmarks): CohortBenchmark | undefined {
  const { map, key } = RUNGS[tier];
  return map ? b[map]?.[key(p)] : b.global;
}

/**
 * A copy of the benchmarks with every cohort this profile could be planned
 * from passed through `patch` (what-if edits), so an edit applies whichever
 * rung the plan lands on. The shared benchmarks object is never changed.
 */
export function patchProfileCohorts(benchmarks: ForecastingBenchmarks, profile: RoleProfile, patch: (b: CohortBenchmark) => CohortBenchmark): ForecastingBenchmarks {
  const out: ForecastingBenchmarks = { ...benchmarks, global: patch(benchmarks.global) };
  for (const tier of Object.keys(RUNGS) as CohortTier[]) {
    const { map, key } = RUNGS[tier];
    if (!map || (tier !== 'global' && !rungApplies(tier, profile))) continue;
    const table = benchmarks[map];
    const k = key(profile);
    if (table?.[k]) out[map] = { ...(out[map] ?? table), [k]: patch(table[k]) } as never;
  }
  return out;
}

/**
 * The ladder, narrowest first (owner decisions D1/D2 2026-10-21; job family
 * and office narrow within a function, 2026-10-22). Office narrows only within
 * function × level, never in place of level (owner chose order "B",
 * 2026-10-22): in a replay over past reqs it cut the On-track replay's typical
 * miss by a few days and no open req lost its level match; putting office
 * ahead of level measured about the same but planned two different levels
 * from one number.
 */
export const DEFAULT_COHORT_LADDER: CohortTier[] = [
  'functionLevelFamilyOffice', 'functionLevelOffice', 'functionLevelFamily', 'functionLevel', 'functionOffice', 'functionFamily', 'function',
  'jobFamily', 'location', 'level', 'global',
];
let cohortLadder: CohortTier[] = DEFAULT_COHORT_LADDER;

/** The ladder in use, narrowest first: the Blueprint walks the same rungs for gaps and team hours. */
export function currentCohortLadder(): CohortTier[] {
  return cohortLadder;
}

/** Measurement only (replaying past reqs under another order); the app never calls it. */
export function setCohortLadderForMeasurement(order: CohortTier[] | null): void {
  cohortLadder = order ?? DEFAULT_COHORT_LADDER;
}

/** Whether a rung applies to this profile (every field it needs is set). */
export function rungApplies(tier: CohortTier, profile: RoleProfile): boolean {
  return RUNGS[tier].needs.every(field => !!profile[field]);
}

/** The fields a hire or req is matched on, by rung. */
export interface CohortFields { function: string | null; level: string | null; jobFamily: string | null; office: string | null; locationType: string | null }

/** Whether a hire or req with these fields belongs to this rung for this profile: every field the rung needs, equal. */
export function inCohortRung(tier: CohortTier, profile: RoleProfile, fields: CohortFields): boolean {
  return RUNGS[tier].needs.every(field => fields[field] === profile[field]);
}

/** How a rung names itself for this profile ("similar GAMMA roles in Lakeside, OR"). */
export function describeRung(tier: CohortTier, profile: RoleProfile): string {
  return RUNGS[tier].describe(profile);
}

/**
 * The cohort a role is planned from: the narrowest rung with at least
 * MIN_COHORT_HIRES measured hires, widening down the ladder; every role at
 * the bottom. The gate counts hires, never closed reqs.
 */
export function getCohortBenchmark(
  roleProfile: RoleProfile,
  benchmarks: ForecastingBenchmarks
): { benchmark: CohortBenchmark; cohortDescription: string; tier: CohortTier } {
  const ladder = cohortLadder
    .filter(tier => tier === 'global' || rungApplies(tier, roleProfile))
    .map(tier => ({ tier, benchmark: pickRung(tier, roleProfile, benchmarks), cohortDescription: RUNGS[tier].describe(roleProfile) }));
  const chosenIndex = ladder.findIndex((rung, i) => i === ladder.length - 1 || (rung.benchmark && cohortHires(rung.benchmark) >= MIN_COHORT_HIRES));
  const chosen = ladder[chosenIndex];
  const wider = ladder.slice(chosenIndex + 1).filter((rung): rung is typeof rung & { benchmark: CohortBenchmark } => !!rung.benchmark);
  return { benchmark: withWiderStages(chosen.benchmark!, wider), cohortDescription: chosen.cohortDescription, tier: chosen.tier };
}

const FUNNEL_STAGES = [CanonicalStage.SCREEN, CanonicalStage.HM_SCREEN, CanonicalStage.ONSITE, CanonicalStage.OFFER];

/**
 * A stage the chosen cohort never measured takes the next wider cohort's
 * measured rate or stay, named in `borrowedFrom` (owner decision D4,
 * 2026-10-21: a missing value comes from the next rung, labelled, never a
 * made-up prior). Returns the cohort itself when nothing is missing, and a
 * copy otherwise: the shared benchmarks object is never changed.
 */
function withWiderStages(chosen: CohortBenchmark, wider: Array<{ benchmark: CohortBenchmark; cohortDescription: string }>): CohortBenchmark {
  if (wider.length === 0) return chosen;
  const asSampled = (b: CohortBenchmark) => b as Partial<CohortBenchmarkWithStageSamples>;
  const missingRates = FUNNEL_STAGES.filter(stage => chosen.stageConversionRates[stage] === undefined);
  const missingStays = FUNNEL_STAGES.filter(stage => {
    const stay = chosen.stageDurations.find(d => d.stage === stage);
    return !stay || stay.sampleSize === 0 || stay.medianDays === null;
  });
  if (missingRates.length === 0 && missingStays.length === 0) return chosen;

  const rates = { ...chosen.stageConversionRates };
  const sizes = { ...(asSampled(chosen).stageConversionSampleSizes ?? {}) };
  const ids = { ...(asSampled(chosen).stageConversionSampleIds ?? {}) };
  const stays = [...chosen.stageDurations];
  const borrowedFrom: Record<string, string> = { ...(chosen.borrowedFrom ?? {}) };
  for (const stage of missingRates) {
    const from = wider.find(rung => rung.benchmark.stageConversionRates[stage] !== undefined);
    if (!from) continue;
    rates[stage] = from.benchmark.stageConversionRates[stage];
    const fromSampled = asSampled(from.benchmark);
    if (fromSampled.stageConversionSampleSizes) sizes[stage] = fromSampled.stageConversionSampleSizes[stage] ?? 0;
    if (fromSampled.stageConversionSampleIds) ids[stage] = fromSampled.stageConversionSampleIds[stage] ?? [];
    borrowedFrom[`${stage}_rate`] = from.cohortDescription;
  }
  for (const stage of missingStays) {
    const from = wider.find(rung => rung.benchmark.stageDurations.some(d => d.stage === stage && d.sampleSize > 0 && d.medianDays !== null));
    if (!from) continue;
    const stay = from.benchmark.stageDurations.find(d => d.stage === stage)!;
    const at = stays.findIndex(d => d.stage === stage);
    if (at >= 0) stays[at] = stay; else stays.push(stay);
    borrowedFrom[`${stage}_duration`] = from.cohortDescription;
  }
  if (Object.keys(borrowedFrom).length === Object.keys(chosen.borrowedFrom ?? {}).length) return chosen;
  return {
    ...chosen,
    stageConversionRates: rates,
    stageDurations: stays,
    ...(asSampled(chosen).stageConversionSampleSizes ? { stageConversionSampleSizes: sizes, stageConversionSampleIds: ids } : {}),
    borrowedFrom,
  } as CohortBenchmark;
}

/**
 * The benchmarks the Plan pages read, plus the hire index the Hiring
 * Blueprint takes its milestones and ranges from. One pass per dataset, in
 * the benchmarks Worker (or its main-thread fallback).
 */
export function buildPlanBenchmarks(
  requisitions: Requisition[],
  candidates: Candidate[],
  events: Event[],
  users: User[],
  hmFriction: HiringManagerFriction[],
  config: DashboardConfig,
  asOf: Date = new Date()
): ForecastingBenchmarks {
  return {
    ...buildForecastingBenchmarks(requisitions, candidates, events, users, hmFriction, config),
    hires: buildHireIndex(requisitions, candidates, events, config),
    interviewLoad: buildInterviewLoadIndex(events, candidates, users, config, asOf),
  };
}

export function buildForecastingBenchmarks(
  requisitions: Requisition[],
  candidates: Candidate[],
  events: Event[],
  users: User[],
  hmFriction: HiringManagerFriction[],
  config: DashboardConfig
): ForecastingBenchmarks {
  requisitions = hiringRequisitions(requisitions, config);
  const hiringIds = new Set(requisitions.map(req => req.req_id));
  candidates = candidates.filter(candidate => hiringIds.has(candidate.req_id));
  events = events.filter(event => hiringIds.has(event.req_id));

  // Helper to build a single benchmark from a set of reqs/candidates
  const buildBenchmark = (
    subsetReqs: Requisition[],
    subsetCandidates: Candidate[],
    subsetEvents: Event[],
    cohortKey: string = 'global'
  ): CohortBenchmarkWithStageSamples => {
    const closedReqs = subsetReqs.filter(r => r.status === 'Closed' && r.closed_at);

    // Time to fill, measured on HIRES with the shared fill clock — the opening
    // the hire actually filled. See services/fillClock.ts.
    //
    // This used to be `closed_at - opened_at` over closed requisitions, which
    // is time to CLOSE, not time to fill: a requisition closes with no hire at
    // all (headcount pulled, role cancelled, filled internally) and still fed a
    // "fill time" into the forecast, and the job-level open date ratchets
    // forward as the opening set changes. Reqs missing either date fell back to
    // `: 0`, a fabricated instant fill.
    //
    // Hires the ATS gives no start for are EXCLUDED (fill.notMeasurable), never
    // counted as zero days.
    const reqById = new Map(subsetReqs.map(r => [r.req_id, r]));
    const fill = summariseFillClock(
      subsetCandidates
        .filter(c => isEffectiveHire(c) && c.hired_at)
        .map(c => ({ candidate: c, req: reqById.get(c.req_id) })),
      // Planning counts a hire whose opening came after their application from that application.
      'planning'
    );
    const ttfs = [...fill.days].sort((a, b) => a - b);

    // Pipeline Depth (hired + rejected per closed req), counted in one pass
    const depthByReq = new Map<string, number>();
    for (const c of subsetCandidates) {
      if (isEffectiveHire(c) || c.disposition === CandidateDisposition.Rejected) depthByReq.set(c.req_id, (depthByReq.get(c.req_id) ?? 0) + 1);
    }
    const depths = closedReqs.map(r => depthByReq.get(r.req_id) ?? 0).sort((a, b) => a - b);

    // Source hire rate = hires / everyone who came through that source. Passing
    // only hires made every denominator equal its numerator (~100% per source).
    const sourceStats = calculateSourceStats(subsetCandidates);
    const stageRates = calculateStageConversionRates(subsetCandidates, subsetEvents, config);
    const stageDurations = calculateStageDurations(subsetEvents, subsetCandidates, config);
    // FINAL stays are measured apart from the four funnel stages so the On-Track
    // plan's stage sums and rate spread are unchanged.
    const finalDuration = stageRates.final
      ? calculateStageDurations(subsetEvents, subsetCandidates, config, undefined, [CanonicalStage.FINAL])[0]
      : undefined;

    return {
      cohortKey,
      sampleSize: closedReqs.length,
      // Priors (45 / 30 / 60 days, depth 20) apply only when the cohort has no
      // observation at all. `??` (not `||`) so an observed 0 — a same-day fill,
      // or closed reqs with no candidates — is reported as the 0 it is.
      medianTTF: median(ttfs) ?? null,
      p25TTF: percentile(ttfs, 25) ?? null,
      p75TTF: percentile(ttfs, 75) ?? null,
      // The n behind the three numbers above: hires the fill clock could
      // measure, and hires it could not. `sampleSize` counts closed reqs — a
      // different cohort, and never the denominator for a fill time.
      ttfSampleSize: fill.measured,
      ttfNotMeasurable: fill.notMeasurable,
      medianPipelineDepth: median(depths) ?? null,
      stageConversionRates: stageRates.rates,
      stageConversionSampleSizes: stageRates.sampleSizes,
      stageConversionSampleIds: stageRates.sampleIds,
      sourceHireRates: sourceStats.hireRates,
      sourceTTF: sourceStats.ttfs,
      sourceSampleSizes: sourceStats.sampleSizes,
      stageDurations: stageDurations,
      ...(stageRates.final
        ? { finalStage: { ...stageRates.final, ...(finalDuration && finalDuration.sampleSize > 0 ? { duration: finalDuration } : {}) } }
        : {}),
      ...(stageRates.applied ? { appliedToScreen: stageRates.applied } : {})
    };
  };

  // 1. Global Benchmark
  const globalBenchmark = buildBenchmark(requisitions, candidates, events);

  // Every cohort below is a set of reqs. Candidates and events are indexed by
  // req once, so a cohort's rows are gathered from its reqs instead of
  // filtering every row once per cohort (the function × level rung alone has
  // a cohort per pair). Rows keep their original order.
  const candIdxByReq = new Map<string, number[]>();
  candidates.forEach((c, i) => { const list = candIdxByReq.get(c.req_id); if (list) list.push(i); else candIdxByReq.set(c.req_id, [i]); });
  const evtIdxByReq = new Map<string, number[]>();
  events.forEach((e, i) => { const list = evtIdxByReq.get(e.req_id); if (list) list.push(i); else evtIdxByReq.set(e.req_id, [i]); });
  const rowsOf = <T,>(rows: T[], index: Map<string, number[]>, reqs: Requisition[]): T[] => {
    const at: number[] = [];
    for (const r of reqs) { const list = index.get(r.req_id); if (list) for (const i of list) at.push(i); }
    at.sort((a, b) => a - b);
    return at.map(i => rows[i]);
  };
  const cohortsBy = (keyOf: (r: Requisition) => string | null | undefined, prefix: string): Record<string, CohortBenchmark> => {
    const groups = new Map<string, Requisition[]>();
    for (const r of requisitions) {
      const key = keyOf(r);
      if (!key) continue;
      const list = groups.get(key);
      if (list) list.push(r); else groups.set(key, [r]);
    }
    const out: Record<string, CohortBenchmark> = {};
    groups.forEach((reqs, key) => {
      out[key] = buildBenchmark(reqs, rowsOf(candidates, candIdxByReq, reqs), rowsOf(events, evtIdxByReq, reqs), `${prefix}:${key}`);
    });
    return out;
  };

  // 2–5. By function, level, job family and location type (null keys excluded:
  // a benchmark needs a defined cohort key).
  const byFunction = cohortsBy(r => r.function, 'function');
  const byLevel = cohortsBy(r => r.level, 'level');
  const byJobFamily = cohortsBy(r => r.job_family, 'family');
  const byLocationType = cohortsBy(r => r.location_type, 'location');
  // 6. Function × level, the first rung of the cohort ladder (getCohortBenchmark).
  const byCohort = cohortsBy(r => (r.function && r.level ? cohortKeyOf(r.function, r.level) : null), 'cohort');
  // 7. Job family within a function, with and without level (the rungs above them).
  const byFunctionFamily = cohortsBy(r => (r.function && r.job_family ? cohortKeyOf(r.function, '', r.job_family) : null), 'function-family');
  const byCohortFamily = cohortsBy(r => (r.function && r.level && r.job_family ? cohortKeyOf(r.function, r.level, r.job_family) : null), 'cohort-family');
  // 8. Office within a function (owner, 2026-10-22): the job's one office, never the region placeholder.
  const byFunctionOffice = cohortsBy(r => { const o = officeOf(r); return r.function && o ? `${r.function}|${o}` : null; }, 'function-office');
  const byCohortOffice = cohortsBy(r => { const o = officeOf(r); return r.function && r.level && o ? `${r.function}|${r.level}|${o}` : null; }, 'cohort-office');
  const byCohortFamilyOffice = cohortsBy(r => { const o = officeOf(r); return r.function && r.level && r.job_family && o ? `${r.function}|${r.level}|${r.job_family}|${o}` : null; }, 'cohort-family-office');

  return {
    global: globalBenchmark,
    byFunction,
    byLevel,
    byJobFamily,
    byLocationType,
    byCohort,
    byFunctionFamily,
    byCohortFamily,
    byFunctionOffice,
    byCohortOffice,
    byCohortFamilyOffice,
    byHM: {}      // TODO: HM-specific benchmarks
  };
}
