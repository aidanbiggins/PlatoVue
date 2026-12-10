/**
 * Probabilistic Forecasting Engine ("The Oracle")
 *
 * Runs Monte Carlo simulations to project hiring outcomes with confidence intervals.
 *
 * Core Features:
 * 1. Seeded RNG for determinism (reproducible forecasts)
 * 2. Bayesian Shrinkage for small sample sizes
 * 3. Empirical Duration Distributions (handling "fat tail" delays)
 */

import seedrandom from 'seedrandom';
import { CanonicalStage } from '../types';
import type { EvidenceRef } from '../types/evidence';
import {
    OracleCapacityProfile,
    OracleCapacityAwareForecastResult,
    OraclePipelineByStage,
    ConfidenceLevel
} from '../types/capacityTypes';
import { applyCapacityPenalty, createCapacityAdjustedParams } from './capacityPenaltyModel';
import { calendarDays } from '../../shared/calendarDays';

export interface ForecastInput {
    currentStage: CanonicalStage;
    startDate: Date;
    seed?: string;
    iterations?: number;
    includeIterationDays?: boolean;
}

export interface SimulationParameters {
    stageConversionRates: Record<string, number>;
    stageDurations: Record<string, DurationDistribution>;
    sampleSizes: Record<string, number>; // For confidence/shrinkage
    /**
     * Stages with no measured pass rate or stay anywhere in the data. A
     * simulation through them would rest on a made-up number, so the engine
     * returns no forecast instead (owner decision D4, 2026-10-21).
     */
    unmeasuredStages?: string[];
    /**
     * Evidence behind `sampleSizes["<stage>_rate"]`: the cohort candidates
     * observed entering the stage (the rate's denominator). Absent when the
     * benchmark carried no ids.
     */
    sampleCandidateIds?: Record<string, string[]>;
    /**
     * Evidence behind `sampleSizes["<stage>_duration"]`: one ref per measured
     * stay (candidate + when the stay began). Absent when the benchmark
     * carried no refs.
     */
    sampleRefs?: Record<string, EvidenceRef[]>;
}

export interface DurationDistribution {
    type: 'empirical' | 'lognormal' | 'constant';
    // For empirical: bucketed days and probabilities
    buckets?: { days: number; probability: number }[];
    // For lognormal:
    mu?: number;
    sigma?: number;
    // For constant (fallback):
    days?: number;
}

export interface ForecastResult {
    p10Date: Date;
    p50Date: Date;
    p90Date: Date;
    simulatedDays: number[]; // Full distribution for histograms
    iterationDays?: (number | null)[];
    confidenceLevel: 'HIGH' | 'MEDIUM' | 'LOW';
    debug: {
        iterations: number;
        seed: string;
    };
}

/**
 * Pass rate used only when a stage has NO measured rate at all.
 *
 * `??` not `||`: a measured 0% pass rate is a real observation and must stay 0.
 * Coercing it to 0.5 let a cohort that has never passed a single candidate out
 * of SCREEN still produce simulated hires — the forecast invented the outcome.
 */
const UNKNOWN_PASS_RATE_PRIOR = 0.5;

/** Duration used only when a stage has NO measured distribution at all. */
const UNKNOWN_STAGE_DURATION_DAYS = 7;

// Stage order for simulation
const STAGE_ORDER = [
    CanonicalStage.SCREEN,
    CanonicalStage.HM_SCREEN,
    CanonicalStage.ONSITE,
    CanonicalStage.OFFER,
    CanonicalStage.HIRED
];

// A candidate sitting AT Final walks FINAL -> OFFER -> HIRED. FINAL is not a
// link for candidates starting earlier: ONSITE's rate already measures
// ONSITE -> OFFER, and tenants that skip FINAL would otherwise stall there.
const FINAL_STAGE_ORDER = [
    CanonicalStage.FINAL,
    CanonicalStage.OFFER,
    CanonicalStage.HIRED
];

/**
 * Run Monte Carlo simulation for a single candidate journey
 */
export function runSimulation(
    input: ForecastInput,
    params: SimulationParameters
): ForecastResult | null {
    if (params.unmeasuredStages?.length) return null;
    const iterations = input.iterations || 1000;
    // Use seeded RNG if provided, or randomly generated seed if not
    // IMPORTANT: For UI stability, we should almost always provide a seed derived from the Req ID + Date
    const seed = input.seed || Math.random().toString(36).substring(7);
    const rng = seedrandom(seed);

    const simulatedDays: number[] = [];
    const iterationDays: (number | null)[] | undefined = input.includeIterationDays ? [] : undefined;

    // IMPORTANT: Use replenishment-aware simulation for realistic time-to-fill
    // When a candidate fails, we model the time to source and try another candidate.
    // This makes the forecast sensitive to pass rates - lower rates = more retries = longer time.
    for (let i = 0; i < iterations; i++) {
        const days = simulateTimeToFillWithReplenishment(input.currentStage, params, rng);
        iterationDays?.push(days);
        if (days !== null) {
            simulatedDays.push(days);
        }
    }

    // If we have very few successes (e.g. extremely low conversion rates), we might get empty array
    // In that case, we return a "failed" result
    if (simulatedDays.length === 0) {
        // No iteration reached a hire within the horizon. A date one year out
        // rendered as a real, confident fill date; there is no percentile to
        // report, so there is no forecast. Callers surface
        // NO_FORECAST_REASON.NO_SUCCESSFUL_ITERATION instead.
        return null;
    }

    simulatedDays.sort((a, b) => a - b);

    const p10Index = Math.floor(simulatedDays.length * 0.1);
    const p50Index = Math.floor(simulatedDays.length * 0.5);
    const p90Index = Math.floor(simulatedDays.length * 0.9);

    return {
        p10Date: addDaysToDate(input.startDate, simulatedDays[p10Index]),
        p50Date: addDaysToDate(input.startDate, simulatedDays[p50Index]),
        p90Date: addDaysToDate(input.startDate, simulatedDays[p90Index]),
        simulatedDays,
        ...(iterationDays ? { iterationDays } : {}),
        confidenceLevel: calculateConfidenceLevel(params.sampleSizes),
        debug: { iterations, seed }
    };
}

/**
 * Simulate one candidate walking through the funnel
 * Returns total days to hire, or NULL if candidate falls out
 */
function simulateCandidateJourney(
    startStage: CanonicalStage,
    params: SimulationParameters,
    rng: seedrandom.PRNG
): number | null {
    let daysElapsed = 0;
    const stageOrder = startStage === CanonicalStage.FINAL ? FINAL_STAGE_ORDER : STAGE_ORDER;
    let currentStageIndex = stageOrder.indexOf(startStage);

    // If stage not found (e.g. they are already Hired or Rejected), handle edge case
    if (currentStageIndex === -1) {
        if (startStage === CanonicalStage.HIRED) return 0;
        return null; // Already out
    }

    // Iterate through remaining stages
    for (let i = currentStageIndex; i < stageOrder.length - 1; i++) {
        const currentStageName = stageOrder[i];
        // nextStageName removed — unused

        // 1. Simulate Stage Duration
        const duration = sampleDuration(params.stageDurations[currentStageName], rng);
        daysElapsed += duration;

        // 2. Simulate Conversion (Pass/Fail)
        // We apply shrinkage to the rate before this function is called, so we just use the rate here
        const passRate = params.stageConversionRates[currentStageName] ?? UNKNOWN_PASS_RATE_PRIOR;

        // A measured 0% pass rate means nobody has ever advanced from here.
        // Rolling the dice would still pass a candidate whenever rng() lands on
        // exactly 0, so the observation is honoured directly.
        if (passRate <= 0) {
            return null;
        }

        // Roll the dice
        if (rng() > passRate) {
            return null; // Candidate rejected/withdrew
        }

        // Candidate advances to next stage
    }

    // If we got here, candidate is Hired
    return daysElapsed;
}

/**
 * Simulate time-to-fill WITH pipeline replenishment.
 *
 * When a candidate fails, we model sourcing a new candidate and trying again.
 * This gives a realistic "time to fill this req" rather than just
 * "time to hire IF this candidate succeeds."
 *
 * @param startStage - Stage to start from (typically SCREEN for new candidates)
 * @param params - Simulation parameters with conversion rates and durations
 * @param rng - Seeded random number generator
 * @param sourcingTimeDays - Time to source a new candidate after one fails (default 5 days)
 * @param maxAttempts - Maximum sourcing attempts before giving up (default 50)
 * @returns Total days to fill (including retries), or null if max attempts exceeded
 */
function simulateTimeToFillWithReplenishment(
    startStage: CanonicalStage,
    params: SimulationParameters,
    rng: seedrandom.PRNG,
    sourcingTimeDays: number = 5,
    maxAttempts: number = 50
): number | null {
    let totalDays = 0;

    for (let attempt = 0; attempt < maxAttempts; attempt++) {
        // Try to hire this candidate
        const journeyResult = simulateCandidateJourney(startStage, params, rng);

        if (journeyResult !== null) {
            // Success! Candidate was hired
            return totalDays + journeyResult;
        }

        // Candidate failed - need to source a new one
        // Add time spent on the failed candidate (partial journey) + sourcing time
        // For simplicity, we model this as just sourcing time since the failed journey
        // time is already "sunk" and we need fresh time to find someone new
        totalDays += sourcingTimeDays;
    }

    // Exceeded max attempts - unable to fill
    return null;
}

/**
 * Sample a duration from the distribution
 */
function sampleDuration(dist: DurationDistribution | undefined, rng: seedrandom.PRNG): number {
    if (!dist) return UNKNOWN_STAGE_DURATION_DAYS; // no measured distribution

    if (dist.type === 'constant') {
        // `??` not `||`: a measured same-day (0) stage is a real observation.
        return dist.days ?? UNKNOWN_STAGE_DURATION_DAYS;
    }

    if (dist.type === 'lognormal') {
        // Generate log-normal sample using Box-Muller transform
        // u, v are uniform(0,1)
        const u = 1.0 - rng(); // avoiding 0
        const v = 1.0 - rng();
        const z = Math.sqrt(-2.0 * Math.log(u)) * Math.cos(2.0 * Math.PI * v);

        // Result is e^(mu + sigma*z)
        return Math.exp((dist.mu || 0) + (dist.sigma || 1) * z);
    }

    if (dist.type === 'empirical' && dist.buckets && dist.buckets.length > 0) {
        // Inverse transform sampling on buckets
        // This assumes buckets are discrete PMF
        const r = rng();
        let cumulative = 0;
        for (const bucket of dist.buckets) {
            cumulative += bucket.probability;
            if (r <= cumulative) {
                return bucket.days;
            }
        }
        return dist.buckets[dist.buckets.length - 1].days;
    }

    return UNKNOWN_STAGE_DURATION_DAYS;
}

/**
 * Helper to add days to a date
 */
function addDaysToDate(date: Date, days: number): Date {
    const result = new Date(date);
    result.setDate(result.getDate() + Math.round(days));
    return result;
}

/**
 * Estimate global confidence based on data richness
 */
function calculateConfidenceLevel(sampleSizes: Record<string, number>): 'HIGH' | 'MEDIUM' | 'LOW' {
    // FINAL's own samples are reported in sampleSizes but do not set confidence:
    // only candidates sitting at Final use them, and a thin Final sample must not
    // lower the confidence of every other req in the cohort.
    const sizes = Object.entries(sampleSizes)
        .filter(([key]) => !key.startsWith(`${CanonicalStage.FINAL}_`))
        .map(([, n]) => n);
    if (sizes.length === 0) return 'LOW';

    // avgSize removed — unused
    const minSize = Math.min(...sizes);

    if (minSize >= 15) return 'HIGH';
    if (minSize >= 5) return 'MEDIUM';
    return 'LOW';
}

/**
 * Empirical Bayes Shrinkage
 * Pulls an observed rate towards a prior based on sample size
 */
export function shrinkRate(
    observedRate: number,
    priorRate: number,
    n: number,
    priorWeight: number = 5
): number {
    if (n === 0) return priorRate;
    // Weighted average: (n*obs + m*prior) / (n+m)
    return (n * observedRate + priorWeight * priorRate) / (n + priorWeight);
}

/**
 * Pipeline-Aware Simulation for What-If Analysis
 *
 * This runs a Monte Carlo simulation that answers: "When will this req be filled
 * given the current pipeline of candidates?"
 *
 * Key difference from single-candidate simulation:
 * - Pass rates DIRECTLY affect time-to-fill because lower rates mean fewer
 *   candidates succeed, extending the expected time to get ANY hire
 * - We simulate all candidates in parallel and take the FIRST success
 *
 * This makes the What-If sliders defensible:
 * - Higher pass rates → More candidates likely to succeed → Faster fill
 * - Lower pass rates → Fewer candidates succeed → Longer wait
 *
 * @param pipelineCandidates Array of candidates with their current stages
 * @param params Simulation parameters (conversion rates, durations)
 * @param seed RNG seed for determinism
 * @param iterations Number of Monte Carlo iterations (default 1000)
 */
export interface PipelineCandidate {
    candidateId: string;
    currentStage: CanonicalStage;
}

export function runPipelineSimulation(
    pipelineCandidates: PipelineCandidate[],
    params: SimulationParameters,
    startDate: Date,
    seed: string,
    iterations: number = 1000
): ForecastResult | null {
    if (params.unmeasuredStages?.length) return null;
    const rng = seedrandom(seed);

    // Track outcomes: for each iteration, what's the time to FIRST hire?
    const firstHireDays: number[] = [];

    // Edge case: empty pipeline
    if (pipelineCandidates.length === 0) {
        // Nothing to forecast. Callers surface
        // NO_FORECAST_REASON.EMPTY_PIPELINE instead of a fabricated date.
        return null;
    }

    // Filter to only active candidates (not already hired/rejected)
    const activeCandidates = pipelineCandidates.filter(c =>
        c.currentStage !== CanonicalStage.HIRED &&
        c.currentStage !== CanonicalStage.REJECTED &&
        c.currentStage !== CanonicalStage.WITHDREW
    );

    if (activeCandidates.length === 0) {
        // Every candidate is already terminal; there is no pipeline to forecast.
        return null;
    }

    for (let i = 0; i < iterations; i++) {
        let minHireDays = Infinity;

        // Simulate each candidate in parallel
        for (const cand of activeCandidates) {
            const days = simulateCandidateJourney(cand.currentStage, params, rng);
            if (days !== null && days < minHireDays) {
                minHireDays = days;
            }
        }

        // If at least one candidate was hired, record the time
        if (minHireDays !== Infinity) {
            firstHireDays.push(minHireDays);
        }
        // If NO candidate was hired in this iteration, we DON'T add anything
        // This represents a "failed" fill - pipeline exhausted without a hire
    }

    // Calculate percentiles
    if (firstHireDays.length === 0) {
        // No iteration reached a hire within the horizon (e.g. a measured 0%
        // stage pass rate). There is no date to report.
        return null;
    }

    firstHireDays.sort((a, b) => a - b);

    const p10Index = Math.floor(firstHireDays.length * 0.1);
    const p50Index = Math.floor(firstHireDays.length * 0.5);
    const p90Index = Math.floor(firstHireDays.length * 0.9);

    // Calculate confidence based on success rate
    const successRate = firstHireDays.length / iterations;
    let confidenceLevel: 'HIGH' | 'MEDIUM' | 'LOW';
    if (successRate >= 0.8) {
        confidenceLevel = calculateConfidenceLevel(params.sampleSizes);
    } else if (successRate >= 0.5) {
        confidenceLevel = 'MEDIUM';
    } else {
        confidenceLevel = 'LOW';
    }

    return {
        p10Date: addDaysToDate(startDate, firstHireDays[p10Index]),
        p50Date: addDaysToDate(startDate, firstHireDays[p50Index]),
        p90Date: addDaysToDate(startDate, firstHireDays[p90Index]),
        simulatedDays: firstHireDays,
        confidenceLevel,
        debug: { iterations, seed }
    };
}

// ============================================
// CAPACITY-AWARE FORECAST
// ============================================

/**
 * Run capacity-aware forecast that shows both pipeline-only and capacity-aware results
 *
 * This is the main entry point for the Oracle's capacity-aware mode.
 * It runs two parallel simulations:
 * 1. Pipeline-only: Pure statistical model (pass rates + durations)
 * 2. Capacity-aware: Adds queue delays based on capacity constraints
 *
 * @param pipelineCandidates Candidates in the pipeline with their stages
 * @param pipelineByStage Count of candidates at each stage
 * @param params Base simulation parameters (rates, durations)
 * @param capacityProfile Inferred capacity profile
 * @param startDate Forecast start date
 * @param seed RNG seed for determinism
 * @param iterations Number of Monte Carlo iterations
 * @param targetDate Optional target date for probability calculation
 * @returns null when either simulation produced no hire — there is no date to
 *          compare, so there is no capacity delta either.
 */
export function runCapacityAwareForecast(
    pipelineCandidates: PipelineCandidate[],
    pipelineByStage: OraclePipelineByStage,
    params: SimulationParameters,
    capacityProfile: OracleCapacityProfile,
    startDate: Date,
    seed: string,
    iterations: number = 1000,
    targetDate?: Date
): OracleCapacityAwareForecastResult | null {
    // 1. Run pipeline-only forecast
    const pipelineOnlyResult = runPipelineSimulation(
        pipelineCandidates,
        params,
        startDate,
        `${seed}-pipeline`,
        iterations
    );

    // A pipeline with no simulated hire has no p50, so the capacity delta is
    // undefined. Report no forecast rather than a fabricated one.
    if (!pipelineOnlyResult) {
        return null;
    }

    // 2. Apply capacity penalties
    const penaltyResult = applyCapacityPenalty(
        params.stageDurations,
        pipelineByStage,
        capacityProfile
    );

    // 3. Create adjusted params with queue delays
    const capacityAdjustedParams = createCapacityAdjustedParams(params, penaltyResult);

    // 4. Run capacity-aware forecast
    const capacityAwareResult = runPipelineSimulation(
        pipelineCandidates,
        capacityAdjustedParams,
        startDate,
        `${seed}-capacity`,
        iterations
    );

    if (!capacityAwareResult) {
        return null;
    }

    // 5. Calculate delta
    const p50DeltaDays = calendarDays(capacityAwareResult.p50Date, pipelineOnlyResult.p50Date);

    // 6. Calculate probability by target date if provided
    let pipelineProbByTarget: number | undefined;
    let capacityProbByTarget: number | undefined;

    if (targetDate) {
        const targetDays = calendarDays(targetDate, startDate);

        if (pipelineOnlyResult.simulatedDays.length > 0) {
            const successesByTarget = pipelineOnlyResult.simulatedDays.filter(d => d <= targetDays).length;
            pipelineProbByTarget = successesByTarget / pipelineOnlyResult.simulatedDays.length;
        }

        if (capacityAwareResult.simulatedDays.length > 0) {
            const successesByTarget = capacityAwareResult.simulatedDays.filter(d => d <= targetDays).length;
            capacityProbByTarget = successesByTarget / capacityAwareResult.simulatedDays.length;
        }
    }

    // 7. Determine if capacity constraints significantly affect the forecast
    const capacityConstrained = p50DeltaDays >= 3 || penaltyResult.total_queue_delay_days >= 5;

    // 8. Map confidence level
    const mapConfidence = (c: ConfidenceLevel): ConfidenceLevel => {
        if (c === 'INSUFFICIENT') return 'LOW';
        return c;
    };

    return {
        pipeline_only: {
            p10_date: pipelineOnlyResult.p10Date,
            p50_date: pipelineOnlyResult.p50Date,
            p90_date: pipelineOnlyResult.p90Date,
            probability_by_target: pipelineProbByTarget,
            simulated_days: pipelineOnlyResult.simulatedDays
        },
        capacity_aware: {
            p10_date: capacityAwareResult.p10Date,
            p50_date: capacityAwareResult.p50Date,
            p90_date: capacityAwareResult.p90Date,
            probability_by_target: capacityProbByTarget,
            simulated_days: capacityAwareResult.simulatedDays
        },
        p50_delta_days: p50DeltaDays,
        capacity_bottlenecks: penaltyResult.top_bottlenecks,
        capacity_confidence: mapConfidence(penaltyResult.confidence),
        capacity_reasons: capacityProfile.confidence_reasons,
        capacity_constrained: capacityConstrained,
        capacity_profile: capacityProfile,
        debug: {
            iterations,
            seed,
            queue_model_version: 'v1.0'
        }
    };
}

// Export helper for external use
export { addDaysToDate, calculateConfidenceLevel, simulateCandidateJourney, simulateTimeToFillWithReplenishment, sampleDuration };
