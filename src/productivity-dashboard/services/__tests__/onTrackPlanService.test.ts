// On-Track Plan Service — pure computation kernel tests
// 19 test cases covering verdict, constraints, recommendations, milestones,
// confidence, edge cases, and performance.

import { DEFAULT_CONFIG } from '../../types/config';
import { CanonicalStage } from '../../types/entities';
import {
  COST_ORDINAL,
  TIME_TO_EFFECT_ORDINAL,
  CONFIDENCE_ORDINAL,
  ON_TRACK_PLAN_CONSTANTS,
} from '../../types/onTrackPlanTypes';

// ========== MOCKS ==========

jest.mock('../forecastingService', () => ({
  getCohortBenchmark: jest.fn(),
  predictTimeToFill: jest.fn(),
  calculatePipelineRequirements: jest.fn(),
  generateMilestoneTimeline: jest.fn(),
  recommendSourceMix: jest.fn(),
  patchProfileCohorts: jest.fn(),
}));

// patchProfileCohorts runs for real; the worker loader it would pull in cannot load under Jest.
jest.mock('../../workers/forecastingWorkerLoader', () => ({ getForecastingWorker: jest.fn(() => null) }));

jest.mock('../capacityInferenceService', () => ({
  inferCapacity: jest.fn(),
}));

// ========== SHARED FIXTURES ==========

const mockBenchmark = {
  cohortKey: 'test',
  medianTTF: 45,
  p25TTF: 30,
  p75TTF: 60,
  sampleSize: 50,
  medianPipelineDepth: 10,
  stageConversionRates: { SCREEN: 0.5, HM_SCREEN: 0.4, ONSITE: 0.3, OFFER: 0.8 },
  sourceHireRates: {},
  sourceTTF: {},
  stageDurations: [
    { stage: 'SCREEN', medianDays: 7, p25Days: 4, p75Days: 14, sampleSize: 40 },
    { stage: 'HM_SCREEN', medianDays: 7, p25Days: 4, p75Days: 14, sampleSize: 35 },
    { stage: 'ONSITE', medianDays: 10, p25Days: 6, p75Days: 18, sampleSize: 30 },
    { stage: 'OFFER', medianDays: 5, p25Days: 3, p75Days: 10, sampleSize: 25 },
  ],
};

function defaultBenchmarks() {
  return {
    byFunction: {},
    byLevel: {},
    byLocationType: {},
    byJobFamily: {},
    byCohort: {},
    byHM: {},
    global: mockBenchmark,
  };
}

function createBasicInput(overrides = {}) {
  return {
    plan: {
      reqId: 'req1',
      targetStartDate: new Date(Date.UTC(2026, 5, 1)), // June 1 2026
      roleProfile: {
        function: 'Engineering',
        level: 'IC3',
        locationType: 'Remote',
        jobFamily: 'Backend',
        hiringManagerId: 'hm1',
      },
      currentPipelineByStage: { APPLIED: 25, SCREEN: 3, HM_SCREEN: 2, ONSITE: 1 },
      openedAt: new Date(Date.UTC(2026, 2, 1)), // March 1 2026
      recruiterId: 'rec1',
      hmId: 'hm1',
    },
    // Evaluate "as of" March 1 2026 so weeks-remaining math never depends on the wall clock.
    asOfDate: new Date(Date.UTC(2026, 2, 1)),
    benchmarks: defaultBenchmarks(),
    hmFriction: [],
    config: DEFAULT_CONFIG,
    events: [],
    candidates: [],
    requisitions: [],
    users: [],
    ...overrides,
  };
}

function defaultCohortReturn() {
  return { benchmark: mockBenchmark, cohortDescription: 'test cohort', tier: 'function' as const };
}

function defaultTTFReturn() {
  return {
    medianDays: 45,
    p25Days: 30,
    p75Days: 60,
    confidenceLevel: 'high',
    sampleSize: 50,
    cohortDescription: 'test cohort',
    isFallback: false,
  };
}

function defaultPipelineReturn() {
  return {
    totalCandidatesNeeded: 20,
    byStage: [
      { stage: 'Screen', candidatesNeeded: 10, conversionRateUsed: 0.5, confidenceLevel: 'high' },
      { stage: 'HM Screen', candidatesNeeded: 5, conversionRateUsed: 0.4, confidenceLevel: 'high' },
      { stage: 'Onsite', candidatesNeeded: 3, conversionRateUsed: 0.3, confidenceLevel: 'high' },
      { stage: 'Offer', candidatesNeeded: 1, conversionRateUsed: 0.8, confidenceLevel: 'high' },
    ],
    assumptions: [],
  };
}

function defaultMilestoneReturn() {
  return {
    milestones: [
      { milestone: 'Pipeline Building', targetDay: 4, rangeMin: 2, rangeMax: 7, isCriticalPath: true },
      { milestone: 'Screens Complete', targetDay: 7, rangeMin: 4, rangeMax: 14, isCriticalPath: true },
      { milestone: 'HM Interviews', targetDay: 14, rangeMin: 8, rangeMax: 21, isCriticalPath: true },
      { milestone: 'Onsite Loop', targetDay: 28, rangeMin: 16, rangeMax: 42, isCriticalPath: true },
      { milestone: 'Offer Extended', targetDay: 40, rangeMin: 28, rangeMax: 56, isCriticalPath: true },
      { milestone: 'Hire Complete', targetDay: 45, rangeMin: 30, rangeMax: 60, isCriticalPath: true },
    ],
    totalDays: 45,
    criticalPathDays: 40,
  };
}

function defaultCapacityReturn() {
  const now = new Date();
  return {
    recruiter: {
      recruiter_id: 'rec1',
      screens_per_week: {
        stage: CanonicalStage.SCREEN,
        throughput_per_week: 5,
        n_weeks: 8,
        n_transitions: 40,
        confidence: 'HIGH',
      },
      overall_confidence: 'HIGH',
      confidence_reasons: [],
      date_range: { start: now, end: now, weeks_analyzed: 8 },
    },
    hm: {
      hm_id: 'hm1',
      interviews_per_week: {
        stage: CanonicalStage.HM_SCREEN,
        throughput_per_week: 3,
        n_weeks: 8,
        n_transitions: 24,
        confidence: 'HIGH',
      },
      overall_confidence: 'HIGH',
      confidence_reasons: [],
      date_range: { start: now, end: now, weeks_analyzed: 8 },
    },
    cohort_defaults: {
      screens_per_week: 5,
      hm_screens_per_week: 3,
      onsites_per_week: 2,
      offers_per_week: 1,
      hm_feedback_hours: 24,
      sample_sizes: { recruiters: 10, hms: 5, weeks: 12 },
    },
    overall_confidence: 'HIGH',
    confidence_reasons: [],
    used_cohort_fallback: false,
  };
}

// ========== SETUP ==========

// Re-establish mock implementations before each test (CRA resetMocks: true)
function defaultSourceMixReturn() {
  return {
    recommendations: [
      { source: 'Referral', targetPercentage: 35, historicalHireRate: 0.12, historicalTTF: 32, rationale: 'Highest quality' },
      { source: 'Sourced', targetPercentage: 40, historicalHireRate: 0.08, historicalTTF: 45, rationale: 'Best for volume' },
    ],
    topRecommendation: 'Referral',
    insights: ['Test insight'],
  };
}

beforeEach(() => {
  const { getCohortBenchmark, predictTimeToFill, calculatePipelineRequirements, generateMilestoneTimeline, recommendSourceMix, patchProfileCohorts } =
    require('../forecastingService');
  patchProfileCohorts.mockImplementation(jest.requireActual('../forecastingService').patchProfileCohorts);
  const { inferCapacity } = require('../capacityInferenceService');

  getCohortBenchmark.mockReturnValue(defaultCohortReturn());
  predictTimeToFill.mockReturnValue(defaultTTFReturn());
  calculatePipelineRequirements.mockReturnValue(defaultPipelineReturn());
  generateMilestoneTimeline.mockReturnValue(defaultMilestoneReturn());
  recommendSourceMix.mockReturnValue(defaultSourceMixReturn());
  inferCapacity.mockReturnValue(defaultCapacityReturn());
});

// ========== TESTS ==========

describe('onTrackPlanService', () => {
  // Lazy import after mocks are wired
  function getService() {
    return require('../onTrackPlanService');
  }

  // ── 1. On-track (P75 <= target) ──
  test('#1 On-track when P75 ETA is before target date', () => {
    // Default: openedAt=Mar 1, p75Days=60, so etaP75 ~ Apr 30. Target is June 1.
    const result = getService().computeOnTrackPlan(createBasicInput());
    expect(result.status).toBe('on-track');
    expect(result.etaP75).not.toBeNull();
    expect(result.etaP75.getTime()).toBeLessThanOrEqual(
      new Date(Date.UTC(2026, 5, 1)).getTime()
    );
  });

  // ── 2. At-risk (P75 > target) ──
  test('#2 At-risk when P75 ETA exceeds target date', () => {
    const { predictTimeToFill } = require('../forecastingService');
    predictTimeToFill.mockReturnValue({
      ...defaultTTFReturn(),
      medianDays: 120,
      p75Days: 150,
    });

    // Empty pipeline: no stage reached yet, so the whole benchmark cycle still
    // runs from today — ETA P75 = Mar 1 + 150 days = Jul 29, past the June 1 target.
    const input = createBasicInput({
      plan: {
        ...createBasicInput().plan,
        currentPipelineByStage: {},
        targetStartDate: new Date(Date.UTC(2026, 5, 1)), // June 1
      },
    });
    const result = getService().computeOnTrackPlan(input);
    expect(result.status).toBe('at-risk');
    expect(result.etaP75.getTime()).toBeGreaterThan(
      new Date(Date.UTC(2026, 5, 1)).getTime()
    );
  });

  // ── 3. No target date ──
  test('#3 No target date still computes ETA and recommendations', () => {
    const input = createBasicInput({
      plan: {
        ...createBasicInput().plan,
        targetStartDate: null,
      },
    });
    const result = getService().computeOnTrackPlan(input);
    expect(result.status).toBe('no-target-date');
    expect(result.etaP50).not.toBeNull();
    expect(result.etaP75).not.toBeNull();
    // ETA days are the benchmark days LEFT, not the full cycle: the pipeline has
    // reached ONSITE, so only OFFER remains (5/29 of P50, 10/56 of P75).
    expect(result.etaDaysP50).toBe(8);
    expect(result.etaDaysP75).toBe(11);
    expect(result.etaP50!.getTime()).toBe(new Date(Date.UTC(2026, 2, 9)).getTime());
    expect(result.etaP75!.getTime()).toBe(new Date(Date.UTC(2026, 2, 12)).getTime());
    // Recommendations are still generated
    expect(result.showYourWork).toBeDefined();
  });

  // ── 4. Sparse data (n < 20) → low confidence, prior contribution > 50% ──
  test('#4 Sparse data yields low confidence with high prior contribution', () => {
    const sparseBenchmark = {
      ...mockBenchmark,
      sampleSize: 8,
    };
    const { getCohortBenchmark } = require('../forecastingService');
    getCohortBenchmark.mockReturnValue({
      benchmark: sparseBenchmark,
      cohortDescription: 'sparse cohort',
    });

    const input = createBasicInput({
      benchmarks: {
        ...defaultBenchmarks(),
        global: sparseBenchmark,
      },
    });
    const result = getService().computeOnTrackPlan(input);
    expect(result.confidence).toBe('low');
    // When cohortKey matches global, prior contribution = 1.0 > 0.5
    expect(result.showYourWork.priorContribution).toBeGreaterThan(0.5);
  });

  // ── 5. HM bottleneck → primaryConstraint = 'hm-responsiveness' ──
  test('#5 HM bottleneck surfaces as primary constraint', () => {
    const { calculatePipelineRequirements } = require('../forecastingService');
    // Make HM Screen have a large gap: needed=20, current=1
    calculatePipelineRequirements.mockReturnValue({
      totalCandidatesNeeded: 40,
      byStage: [
        { stage: 'Screen', candidatesNeeded: 3, conversionRateUsed: 0.5, confidenceLevel: 'high' },
        { stage: 'HM Screen', candidatesNeeded: 20, conversionRateUsed: 0.4, confidenceLevel: 'high' },
        { stage: 'Onsite', candidatesNeeded: 2, conversionRateUsed: 0.3, confidenceLevel: 'high' },
        { stage: 'Offer', candidatesNeeded: 1, conversionRateUsed: 0.8, confidenceLevel: 'high' },
      ],
      assumptions: [],
    });

    // HM has low capacity (1/week) vs required (5/week = ceil(20/4))
    const cap = defaultCapacityReturn();
    cap.hm.interviews_per_week.throughput_per_week = 1;
    const { inferCapacity } = require('../capacityInferenceService');
    inferCapacity.mockReturnValue(cap);

    const input = createBasicInput({
      plan: {
        ...createBasicInput().plan,
        currentPipelineByStage: { APPLIED: 50, SCREEN: 10, HM_SCREEN: 1, ONSITE: 2 },
      },
    });
    const result = getService().computeOnTrackPlan(input);
    expect(result.primaryConstraint).toBe('hm-responsiveness');
  });

  // ── 6. Missing recruiter → falls back to global capacity ──
  test('#6 Missing recruiter falls back to global capacity and notes it', () => {
    const input = createBasicInput({
      plan: {
        ...createBasicInput().plan,
        recruiterId: '',
      },
    });
    const result = getService().computeOnTrackPlan(input);
    expect(result.showYourWork.notes).toEqual(
      expect.arrayContaining([expect.stringContaining('Missing recruiter')])
    );
    // Should still produce a valid output
    expect(result.status).toBeDefined();
    expect(result.etaP75).not.toBeNull();
  });

  // ── 7. Missing HM → skips HM constraints ──
  test('#7 Missing HM skips HM-specific constraints and notes it', () => {
    const input = createBasicInput({
      plan: {
        ...createBasicInput().plan,
        hmId: '',
      },
    });
    const result = getService().computeOnTrackPlan(input);
    expect(result.showYourWork.notes).toEqual(
      expect.arrayContaining([expect.stringContaining('Missing HM')])
    );
    // Valid output
    expect(result.status).toBeDefined();
  });

  // ── 8. No events → all LOW confidence, global priors ──
  test('#8 No events yields low confidence with global priors', () => {
    // Use a sparse global benchmark with same cohortKey so it falls through to global
    const globalOnly = {
      ...mockBenchmark,
      cohortKey: 'global',
      sampleSize: 5,
    };
    const { getCohortBenchmark } = require('../forecastingService');
    getCohortBenchmark.mockReturnValue({
      benchmark: globalOnly,
      cohortDescription: 'global fallback',
    });
    const { inferCapacity } = require('../capacityInferenceService');
    inferCapacity.mockReturnValue({
      ...defaultCapacityReturn(),
      overall_confidence: 'LOW',
      used_cohort_fallback: true,
    });

    const input = createBasicInput({
      benchmarks: {
        ...defaultBenchmarks(),
        global: globalOnly,
      },
      events: [],
      candidates: [],
    });
    const result = getService().computeOnTrackPlan(input);
    expect(result.confidence).toBe('low');
    expect(result.showYourWork.priorsUsed.length).toBeGreaterThan(0);
  });

  // ── 9. Near-zero conversions → no divide-by-zero, valid output, low confidence ──
  test('#9 Near-zero conversion rates produce valid output without NaN', () => {
    const nearZeroBenchmark = {
      ...mockBenchmark,
      stageConversionRates: { SCREEN: 0.001, HM_SCREEN: 0.001, ONSITE: 0.001, OFFER: 0.001 },
      sampleSize: 5,
    };
    const { getCohortBenchmark } = require('../forecastingService');
    getCohortBenchmark.mockReturnValue({
      benchmark: nearZeroBenchmark,
      cohortDescription: 'near-zero cohort',
    });

    const input = createBasicInput({
      benchmarks: { ...defaultBenchmarks(), global: nearZeroBenchmark },
    });
    const result = getService().computeOnTrackPlan(input);

    // No NaN or Infinity in output
    expect(Number.isFinite(result.etaDaysP50)).toBe(true);
    expect(Number.isFinite(result.etaDaysP75)).toBe(true);
    for (const c of result.constraints) {
      expect(Number.isFinite(c.gapRatio)).toBe(true);
      expect(Number.isFinite(c.required)).toBe(true);
      expect(Number.isFinite(c.available)).toBe(true);
    }
    for (const m of result.milestones) {
      expect(Number.isFinite(m.gap)).toBe(true);
      expect(Number.isFinite(m.requiredP50)).toBe(true);
    }
  });

  // ── 10. Primary recommendation has largest |etaDeltaDaysP75| ──
  test('#10 Primary recommendation has the largest absolute ETA delta', () => {
    // Make multiple constraints with gaps so multiple recommendations are generated
    const { calculatePipelineRequirements } = require('../forecastingService');
    calculatePipelineRequirements.mockReturnValue({
      totalCandidatesNeeded: 30,
      byStage: [
        { stage: 'Screen', candidatesNeeded: 15, conversionRateUsed: 0.5, confidenceLevel: 'high' },
        { stage: 'HM Screen', candidatesNeeded: 10, conversionRateUsed: 0.4, confidenceLevel: 'high' },
        { stage: 'Onsite', candidatesNeeded: 6, conversionRateUsed: 0.3, confidenceLevel: 'high' },
        { stage: 'Offer', candidatesNeeded: 1, conversionRateUsed: 0.8, confidenceLevel: 'high' },
      ],
      assumptions: [],
    });

    const input = createBasicInput({
      plan: {
        ...createBasicInput().plan,
        currentPipelineByStage: { APPLIED: 40, SCREEN: 1, HM_SCREEN: 1, ONSITE: 0 },
      },
    });
    const result = getService().computeOnTrackPlan(input);

    if (result.primaryRecommendation && result.alternativeRecommendations.length > 0) {
      const primaryDelta = Math.abs(result.primaryRecommendation.etaDeltaDaysP75);
      for (const alt of result.alternativeRecommendations) {
        expect(primaryDelta).toBeGreaterThanOrEqual(Math.abs(alt.etaDeltaDaysP75));
      }
    }
  });

  // ── 11. Recommendation tie-breaking: cost < timeToEffect < confidence ──
  test('#11 Recommendation tie-breaking follows cost, timeToEffect, confidence ordering', () => {
    // With the same gap ratio for multiple constraints, recommendations should sort by
    // |etaDeltaDaysP75| first, then cost, then timeToEffect, then confidence.
    const { calculatePipelineRequirements } = require('../forecastingService');
    calculatePipelineRequirements.mockReturnValue({
      totalCandidatesNeeded: 20,
      byStage: [
        { stage: 'Screen', candidatesNeeded: 10, conversionRateUsed: 0.5, confidenceLevel: 'high' },
        { stage: 'HM Screen', candidatesNeeded: 8, conversionRateUsed: 0.4, confidenceLevel: 'high' },
        { stage: 'Onsite', candidatesNeeded: 6, conversionRateUsed: 0.3, confidenceLevel: 'high' },
        { stage: 'Offer', candidatesNeeded: 1, conversionRateUsed: 0.8, confidenceLevel: 'high' },
      ],
      assumptions: [],
    });

    const input = createBasicInput({
      plan: {
        ...createBasicInput().plan,
        currentPipelineByStage: { APPLIED: 0, SCREEN: 0, HM_SCREEN: 0, ONSITE: 0 },
      },
    });
    const result = getService().computeOnTrackPlan(input);

    // All recommendations (primary + alternatives)
    const allRecs = result.primaryRecommendation
      ? [result.primaryRecommendation, ...result.alternativeRecommendations]
      : result.alternativeRecommendations;

    // Verify sort is non-increasing by |etaDeltaDaysP75| first
    for (let i = 1; i < allRecs.length; i++) {
      const prevDelta = Math.abs(allRecs[i - 1].etaDeltaDaysP75);
      const currDelta = Math.abs(allRecs[i].etaDeltaDaysP75);
      if (prevDelta === currDelta) {
        // Tie-break: cost (ascending ordinal)
        const costCmp = COST_ORDINAL[allRecs[i - 1].cost] - COST_ORDINAL[allRecs[i].cost];
        if (costCmp === 0) {
          const timeCmp = TIME_TO_EFFECT_ORDINAL[allRecs[i - 1].timeToEffect] -
            TIME_TO_EFFECT_ORDINAL[allRecs[i].timeToEffect];
          if (timeCmp === 0) {
            expect(CONFIDENCE_ORDINAL[allRecs[i - 1].confidence])
              .toBeLessThanOrEqual(CONFIDENCE_ORDINAL[allRecs[i].confidence]);
          } else {
            expect(timeCmp).toBeLessThanOrEqual(0);
          }
        } else {
          expect(costCmp).toBeLessThanOrEqual(0);
        }
      } else {
        expect(prevDelta).toBeGreaterThanOrEqual(currDelta);
      }
    }
  });

  // ── 12. Constraint tie-breaking: recruiter > HM > panel > pipeline ──
  test('#12 Constraint tie-breaking follows recruiter > HM > panel > pipeline precedence', () => {
    // Create equal gap ratios so precedence is the tie-breaker
    const { calculatePipelineRequirements } = require('../forecastingService');
    calculatePipelineRequirements.mockReturnValue({
      totalCandidatesNeeded: 20,
      byStage: [
        { stage: 'Screen', candidatesNeeded: 10, conversionRateUsed: 0.5, confidenceLevel: 'high' },
        { stage: 'HM Screen', candidatesNeeded: 10, conversionRateUsed: 0.4, confidenceLevel: 'high' },
        { stage: 'Onsite', candidatesNeeded: 10, conversionRateUsed: 0.3, confidenceLevel: 'high' },
      ],
      assumptions: [],
    });

    const input = createBasicInput({
      plan: {
        ...createBasicInput().plan,
        // All stages + APPLIED have gap ratio = 1.0, so ordering is by precedence
        currentPipelineByStage: { APPLIED: 0, SCREEN: 0, HM_SCREEN: 0, ONSITE: 0 },
      },
    });
    const result = getService().computeOnTrackPlan(input);

    // All constraints should have gap ratio = 1.0, so ordering is by precedence
    const types = result.constraints.map(function (c) { return c.constraintType; });
    const recruiterIdx = types.indexOf('recruiter-capacity');
    const hmIdx = types.indexOf('hm-responsiveness');
    const panelIdx = types.indexOf('panel-debrief-capacity');
    const pipelineIdx = types.indexOf('pipeline-volume');

    if (recruiterIdx >= 0 && hmIdx >= 0) {
      expect(recruiterIdx).toBeLessThan(hmIdx);
    }
    if (hmIdx >= 0 && panelIdx >= 0) {
      expect(hmIdx).toBeLessThan(panelIdx);
    }
    if (panelIdx >= 0 && pipelineIdx >= 0) {
      expect(panelIdx).toBeLessThan(pipelineIdx);
    }
  });

  // ── 12b. Pipeline-volume can become primary constraint ──
  test('#12b Pipeline-volume becomes primary constraint when top-of-funnel is empty', () => {
    const { inferCapacity } = require('../capacityInferenceService');
    // No capacity-based constraints
    inferCapacity.mockReturnValue(null);

    const { calculatePipelineRequirements } = require('../forecastingService');
    // Need 20 entrants at top-of-funnel; individual stage needs are easily met
    calculatePipelineRequirements.mockReturnValue({
      totalCandidatesNeeded: 20,
      byStage: [
        { stage: 'Screen', candidatesNeeded: 10, conversionRateUsed: 0.5, confidenceLevel: 'high' },
        { stage: 'HM Screen', candidatesNeeded: 5, conversionRateUsed: 0.4, confidenceLevel: 'high' },
        { stage: 'Onsite', candidatesNeeded: 3, conversionRateUsed: 0.3, confidenceLevel: 'high' },
        { stage: 'Offer', candidatesNeeded: 1, conversionRateUsed: 0.8, confidenceLevel: 'high' },
      ],
      assumptions: [],
    });

    const input = createBasicInput({
      plan: {
        ...createBasicInput().plan,
        // Mid-funnel stages are fully stocked (no gap), but APPLIED is empty.
        // Screen: 10/10 = 0 gap. HM_SCREEN: 5/5 = 0 gap. Onsite: 3/3 = 0 gap.
        // APPLIED: 0 vs totalCandidatesNeeded=20 → pipeline gap = 1.0
        currentPipelineByStage: { APPLIED: 0, SCREEN: 10, HM_SCREEN: 5, ONSITE: 3, OFFER: 1 },
      },
    });
    const result = getService().computeOnTrackPlan(input);

    // Pipeline-volume should be the PRIMARY constraint (gap=1.0, all others gap=0)
    expect(result.primaryConstraint).toBe('pipeline-volume');

    const pipelineConstraint = result.constraints.find(
      (c: any) => c.constraintType === 'pipeline-volume'
    );
    expect(pipelineConstraint).toBeDefined();
    expect(pipelineConstraint.gapRatio).toBe(1.0);
    expect(pipelineConstraint.required).toBe(20);
    expect(pipelineConstraint.available).toBe(0);
  });

  // ── 13. Milestone gap sign: gap = current - requiredP50; positive = surplus ──
  test('#13 Milestone gap is positive when current exceeds required (surplus)', () => {
    // Pipeline has plenty at Screen (current=15, required=10)
    const input = createBasicInput({
      plan: {
        ...createBasicInput().plan,
        currentPipelineByStage: { APPLIED: 25, SCREEN: 15, HM_SCREEN: 2, ONSITE: 1 },
      },
    });
    const result = getService().computeOnTrackPlan(input);

    const screenMilestone = result.milestones.find(function (m) { return m.stage === 'Screen'; });
    expect(screenMilestone).toBeDefined();
    // current (15) - requiredP50 (10) = 5 (positive = surplus)
    expect(screenMilestone.gap).toBeGreaterThan(0);
    expect(screenMilestone.gap).toBe(screenMilestone.current - screenMilestone.requiredP50);

    // HM Screen: current=2, required=5 → gap=-3 (deficit)
    const hmMilestone = result.milestones.find(function (m) { return m.stage === 'HM Screen'; });
    expect(hmMilestone).toBeDefined();
    expect(hmMilestone.gap).toBeLessThan(0);
  });

  // ── 14. Show Your Work completeness — all fields non-empty ──
  test('#14 ShowYourWork has all required fields populated', () => {
    const result = getService().computeOnTrackPlan(createBasicInput());
    const syw = result.showYourWork;

    expect(syw.segment).toBeTruthy();
    expect(Object.keys(syw.sampleSizes).length).toBeGreaterThan(0);
    expect(typeof syw.priorContribution).toBe('number');
    expect(Number.isFinite(syw.priorContribution)).toBe(true);
    expect(Object.keys(syw.conversionRates).length).toBeGreaterThan(0);
    expect(Object.keys(syw.stageDurations).length).toBeGreaterThan(0);
    // Notes and priorsUsed are arrays (may be empty for good data)
    expect(Array.isArray(syw.notes)).toBe(true);
    expect(Array.isArray(syw.priorsUsed)).toBe(true);
  });

  // ── 15. UTC date normalization — no off-by-one across timezone boundaries ──
  test('#15 UTC date normalization prevents off-by-one errors', () => {
    const { predictTimeToFill } = require('../forecastingService');
    predictTimeToFill.mockReturnValue({
      ...defaultTTFReturn(),
      medianDays: 30,
      p75Days: 45,
    });

    const input = createBasicInput({
      plan: {
        ...createBasicInput().plan,
        currentPipelineByStage: {},          // nothing reached → full cycle remains
        openedAt: new Date(Date.UTC(2026, 0, 1)), // Jan 1 UTC
        targetStartDate: new Date(Date.UTC(2026, 2, 1)), // Mar 1 UTC
      },
    });
    const result = getService().computeOnTrackPlan(input);

    // etaP75 is anchored to the as-of date: Mar 1 + 45 days = Apr 15 UTC
    const expectedP75 = new Date(Date.UTC(2026, 3, 15));
    expect(result.etaP75.getUTCFullYear()).toBe(expectedP75.getUTCFullYear());
    expect(result.etaP75.getUTCMonth()).toBe(expectedP75.getUTCMonth());
    expect(result.etaP75.getUTCDate()).toBe(expectedP75.getUTCDate());
    // Time component should be midnight UTC
    expect(result.etaP75.getUTCHours()).toBe(0);
    expect(result.etaP75.getUTCMinutes()).toBe(0);
    expect(result.etaP75.getUTCSeconds()).toBe(0);
  });

  // ── 16. Perf: per-req kernel < 150ms ──
  test('#16 Per-req kernel completes in < 150ms', () => {
    const input = createBasicInput();
    const start = performance.now();
    getService().computeOnTrackPlan(input);
    const elapsed = performance.now() - start;
    expect(elapsed).toBeLessThan(ON_TRACK_PLAN_CONSTANTS.PERF_BUDGET_KERNEL_MS);
  });

  // ── 17. Perf: benchmark precompute — SKIP (needs real data, covered by perf runner) ──
  test.skip('#17 Benchmark precompute budget (covered by perf runner)', () => {
    // This test requires a large real dataset and is covered by e2e/perf-runner.spec.ts
  });

  // ── 18. Zero-denominator constraint: required=0 skipped, available=0 → gapRatio=1.0 ──
  test('#18 Zero-denominator constraints handled: required=0 skipped, available=0 yields gapRatio=1.0', () => {
    const { calculatePipelineRequirements } = require('../forecastingService');
    calculatePipelineRequirements.mockReturnValue({
      totalCandidatesNeeded: 10,
      byStage: [
        // required=0 → should be skipped
        { stage: 'Screen', candidatesNeeded: 0, conversionRateUsed: 0.5, confidenceLevel: 'high' },
        // available=0, required>0 → gapRatio = 1.0
        { stage: 'HM Screen', candidatesNeeded: 5, conversionRateUsed: 0.4, confidenceLevel: 'high' },
        { stage: 'Onsite', candidatesNeeded: 3, conversionRateUsed: 0.3, confidenceLevel: 'high' },
      ],
      assumptions: [],
    });

    const input = createBasicInput({
      plan: {
        ...createBasicInput().plan,
        currentPipelineByStage: {}, // all zeros
      },
    });
    const result = getService().computeOnTrackPlan(input);

    // Screen should be skipped (required=0)
    const screenConstraint = result.constraints.find(function (c) { return c.stage === CanonicalStage.SCREEN; });
    expect(screenConstraint).toBeUndefined();

    // HM Screen should have gapRatio=1.0 (available=0)
    const hmConstraint = result.constraints.find(function (c) { return c.stage === CanonicalStage.HM_SCREEN; });
    expect(hmConstraint).toBeDefined();
    expect(hmConstraint.gapRatio).toBe(1.0);

    // No NaN or Infinity anywhere
    for (const c of result.constraints) {
      expect(Number.isFinite(c.gapRatio)).toBe(true);
    }
  });

  // ── 19. Ranking ordinal consistency — service and tests consume same maps ──
  test('#19 Ranking ordinal maps are shared between service and types', () => {
    // Import ordinal maps from the types module (single source of truth)
    const typeMaps = require('../../types/onTrackPlanTypes');

    // Verify the maps imported in the test match what the service uses
    expect(COST_ORDINAL).toBe(typeMaps.COST_ORDINAL);
    expect(TIME_TO_EFFECT_ORDINAL).toBe(typeMaps.TIME_TO_EFFECT_ORDINAL);
    expect(CONFIDENCE_ORDINAL).toBe(typeMaps.CONFIDENCE_ORDINAL);

    // Verify all expected keys are present
    expect(Object.keys(COST_ORDINAL)).toEqual(expect.arrayContaining(['none', 'low', 'medium', 'high']));
    expect(Object.keys(TIME_TO_EFFECT_ORDINAL)).toEqual(
      expect.arrayContaining(['immediate', '1-2 weeks', '2-4 weeks', '4+ weeks'])
    );
    expect(Object.keys(CONFIDENCE_ORDINAL)).toEqual(expect.arrayContaining(['high', 'medium', 'low']));

    // Verify ordinal ordering is strictly increasing
    expect(COST_ORDINAL['none']).toBeLessThan(COST_ORDINAL['low']);
    expect(COST_ORDINAL['low']).toBeLessThan(COST_ORDINAL['medium']);
    expect(COST_ORDINAL['medium']).toBeLessThan(COST_ORDINAL['high']);

    expect(TIME_TO_EFFECT_ORDINAL['immediate']).toBeLessThan(TIME_TO_EFFECT_ORDINAL['1-2 weeks']);
    expect(TIME_TO_EFFECT_ORDINAL['1-2 weeks']).toBeLessThan(TIME_TO_EFFECT_ORDINAL['2-4 weeks']);
    expect(TIME_TO_EFFECT_ORDINAL['2-4 weeks']).toBeLessThan(TIME_TO_EFFECT_ORDINAL['4+ weeks']);

    expect(CONFIDENCE_ORDINAL['high']).toBeLessThan(CONFIDENCE_ORDINAL['medium']);
    expect(CONFIDENCE_ORDINAL['medium']).toBeLessThan(CONFIDENCE_ORDINAL['low']);
  });
});

// ── computeVerdict standalone tests ──

describe('computeVerdict', () => {
  function getVerdict() {
    return require('../onTrackPlanService').computeVerdict;
  }

  test('returns on-track when ETA <= target', () => {
    const verdict = getVerdict();
    const result = verdict(
      new Date(Date.UTC(2026, 5, 1)),
      new Date(Date.UTC(2026, 4, 15))
    );
    expect(result).toBe('on-track');
  });

  test('returns on-track when ETA equals target (same day)', () => {
    const verdict = getVerdict();
    const result = verdict(
      new Date(Date.UTC(2026, 5, 1)),
      new Date(Date.UTC(2026, 5, 1))
    );
    expect(result).toBe('on-track');
  });

  test('returns at-risk when ETA > target', () => {
    const verdict = getVerdict();
    const result = verdict(
      new Date(Date.UTC(2026, 5, 1)),
      new Date(Date.UTC(2026, 6, 1))
    );
    expect(result).toBe('at-risk');
  });

  test('returns no-target-date when target is null', () => {
    const verdict = getVerdict();
    const result = verdict(null, new Date(Date.UTC(2026, 5, 1)));
    expect(result).toBe('no-target-date');
  });
});

// ── computeOnTrackPlanScenario tests ──

describe('computeOnTrackPlanScenario', () => {
  function getService() {
    return require('../onTrackPlanService');
  }

  // ── 20. Target date override ──
  test('#20 Scenario applies target date override', () => {
    const { computeOnTrackPlanScenario } = getService();
    const input = createBasicInput();
    const newDate = new Date(Date.UTC(2027, 0, 1)); // Jan 1 2027

    const result = computeOnTrackPlanScenario(input, { targetStartDate: newDate });

    // With a far-out target date, should be on-track (ETA ~Apr 30 2026, target Jan 1 2027)
    expect(result.plan.status).toBe('on-track');
    // Original input should not be mutated
    expect(input.plan.targetStartDate.getTime()).toBe(new Date(Date.UTC(2026, 5, 1)).getTime());
  });

  // ── 21. Recruiter override ──
  test('#21 Scenario applies recruiter override', () => {
    const { computeOnTrackPlanScenario } = getService();
    const input = createBasicInput();

    const result = computeOnTrackPlanScenario(input, { recruiterId: 'rec2' });

    // Should still produce valid output
    expect(result.plan.status).toBeDefined();
    expect(result.plan.etaP75).not.toBeNull();
    // Original input not mutated
    expect(input.plan.recruiterId).toBe('rec1');
  });

  // ── 22. Immutability ──
  test('#22 Scenario does not mutate original input', () => {
    const { computeOnTrackPlanScenario } = getService();
    const input = createBasicInput();
    const originalTarget = input.plan.targetStartDate;
    const originalRecruiter = input.plan.recruiterId;

    computeOnTrackPlanScenario(input, {
      targetStartDate: new Date(Date.UTC(2027, 6, 1)),
      recruiterId: 'rec99',
    });

    expect(input.plan.targetStartDate).toBe(originalTarget);
    expect(input.plan.recruiterId).toBe(originalRecruiter);
  });

  // ── 23. Verdict flips on-track → at-risk ──
  test('#23 Target date override earlier flips verdict from on-track to at-risk', () => {
    const { computeOnTrackPlanScenario } = getService();
    const input = createBasicInput(); // default: target June 1, ETA ~Apr 30 → on-track

    // Baseline should be on-track
    const baseline = computeOnTrackPlanScenario(input, {});
    expect(baseline.plan.status).toBe('on-track');

    // Override target to March 5 (before ETA P75 = Mar 12) → should flip to at-risk
    const result = computeOnTrackPlanScenario(input, {
      targetStartDate: new Date(Date.UTC(2026, 2, 5)),
    });
    expect(result.plan.status).toBe('at-risk');
  });

  // ── 24. Verdict flips at-risk → on-track ──
  test('#24 Target date override later flips verdict from at-risk to on-track', () => {
    const { computeOnTrackPlanScenario } = getService();
    const { predictTimeToFill } = require('../forecastingService');
    predictTimeToFill.mockReturnValue({
      ...defaultTTFReturn(),
      medianDays: 120,
      p75Days: 150,
    });

    // Empty pipeline → full cycle remains: ETA P75 = Mar 1 + 150 days = Jul 29 → at-risk
    const input = createBasicInput({
      plan: { ...createBasicInput().plan, currentPipelineByStage: {} },
    });

    const baseline = computeOnTrackPlanScenario(input, {});
    expect(baseline.plan.status).toBe('at-risk');

    // Override target to Sept 1 (after ETA Jul 29) → should flip to on-track
    const result = computeOnTrackPlanScenario(input, {
      targetStartDate: new Date(Date.UTC(2026, 8, 1)),
    });
    expect(result.plan.status).toBe('on-track');
  });

  // ── 25. Feasibility: all feasible ──
  test('#25 Feasibility shows all feasible when capacity exceeds requirements', () => {
    const { computeOnTrackPlanScenario } = getService();

    // Default: Screen needs ceil(10/4)=3/wk, recruiter has 5/wk → feasible
    // HM Screen needs ceil(5/4)=2/wk, HM has 3/wk → feasible
    const input = createBasicInput();
    const result = computeOnTrackPlanScenario(input, {});

    expect(result.feasibility).toBeDefined();
    expect(result.feasibility.stages.length).toBeGreaterThan(0);

    const screenStage = result.feasibility.stages.find((s: any) => s.stage === CanonicalStage.SCREEN);
    expect(screenStage).toBeDefined();
    expect(screenStage.feasible).toBe(true);
    expect(screenStage.availablePerWeek).toBeGreaterThanOrEqual(screenStage.requiredPerWeek);
  });

  // ── 26. Feasibility: one infeasible ──
  test('#26 Feasibility shows infeasible when one stage capacity is insufficient', () => {
    const { computeOnTrackPlanScenario } = getService();
    const { calculatePipelineRequirements } = require('../forecastingService');

    // Make HM Screen need a lot
    calculatePipelineRequirements.mockReturnValue({
      totalCandidatesNeeded: 40,
      byStage: [
        { stage: 'Screen', candidatesNeeded: 5, conversionRateUsed: 0.5, confidenceLevel: 'high' },
        { stage: 'HM Screen', candidatesNeeded: 20, conversionRateUsed: 0.4, confidenceLevel: 'high' },
        { stage: 'Onsite', candidatesNeeded: 3, conversionRateUsed: 0.3, confidenceLevel: 'high' },
        { stage: 'Offer', candidatesNeeded: 1, conversionRateUsed: 0.8, confidenceLevel: 'high' },
      ],
      assumptions: [],
    });

    // HM capacity = 3/wk (default), need ceil(20/2) = 10/wk → infeasible
    // Set target 2 weeks after the as-of date (Mar 1) so weeksRemaining is small
    const input = createBasicInput();
    input.plan.targetStartDate = new Date(Date.UTC(2026, 2, 15)); // 2 weeks after as-of
    const result = computeOnTrackPlanScenario(input, {});

    const hmStage = result.feasibility.stages.find((s: any) => s.stage === CanonicalStage.HM_SCREEN);
    expect(hmStage).toBeDefined();
    expect(hmStage.feasible).toBe(false);
    expect(result.feasibility.overallFeasible).toBe(false);
  });

  // ── 27. Feasibility: no capacity data → all infeasible ──
  test('#27 Feasibility shows all infeasible when capacity profile is null', () => {
    const { computeOnTrackPlanScenario } = getService();
    const { inferCapacity } = require('../capacityInferenceService');
    inferCapacity.mockReturnValue(null);

    const input = createBasicInput();
    const result = computeOnTrackPlanScenario(input, {});

    // All stages should have availablePerWeek=0 → infeasible (except where required=0)
    const stagesWithRequirements = result.feasibility.stages.filter(
      (s: any) => s.requiredPerWeek > 0
    );
    for (const s of stagesWithRequirements) {
      expect(s.feasible).toBe(false);
      expect(s.availablePerWeek).toBe(0);
    }
    if (stagesWithRequirements.length > 0) {
      expect(result.feasibility.overallFeasible).toBe(false);
    }
  });

  // ── 28. Feasibility consistent with plan ──
  test('#28 Feasibility is computed from the same data path as plan outputs', () => {
    const { computeOnTrackPlanScenario } = getService();
    const input = createBasicInput();
    const result = computeOnTrackPlanScenario(input, {});

    // Feasibility stages should cover the same stages as constraints
    const feasibilityStages = new Set(result.feasibility.stages.map((s: any) => s.stage));
    // At minimum, Screen and HM Screen should be present
    expect(feasibilityStages.has(CanonicalStage.SCREEN)).toBe(true);
    expect(feasibilityStages.has(CanonicalStage.HM_SCREEN)).toBe(true);
    expect(feasibilityStages.has(CanonicalStage.ONSITE)).toBe(true);
  });

  // ── 29. STAGE_KEY_MAP covers all constraint stages ──
  test('#29 STAGE_KEY_MAP covers all constraint stages used by the service', () => {
    const { STAGE_KEY_MAP } = require('../../types/onTrackPlanTypes');

    // The service uses these stage labels from forecastingService
    const expectedLabels = ['Screen', 'HM Screen', 'Onsite', 'Offer'];
    for (const label of expectedLabels) {
      expect(STAGE_KEY_MAP[label]).toBeDefined();
    }

    // Verify reverse mapping exists
    const { STAGE_LABEL_MAP } = require('../../types/onTrackPlanTypes');
    expect(STAGE_LABEL_MAP[CanonicalStage.SCREEN]).toBe('Screen');
    expect(STAGE_LABEL_MAP[CanonicalStage.HM_SCREEN]).toBe('HM Screen');
    expect(STAGE_LABEL_MAP[CanonicalStage.ONSITE]).toBe('Onsite');
    expect(STAGE_LABEL_MAP[CanonicalStage.OFFER]).toBe('Offer');
  });

  // ── 30. Unassigned recruiter override ──
  test('#30 Scenario applies empty-string recruiter override (unassigned)', () => {
    const { computeOnTrackPlanScenario } = getService();
    const input = createBasicInput();
    expect(input.plan.recruiterId).toBe('rec1'); // starts assigned

    const result = computeOnTrackPlanScenario(input, { recruiterId: '' });

    // Should produce valid output — override must not be skipped
    expect(result.plan.status).toBeDefined();
    expect(result.plan.etaP75).not.toBeNull();
    // Original input unchanged
    expect(input.plan.recruiterId).toBe('rec1');
  });

  // ── 31. Conversion overrides affect stage requirements ──
  test('#31 Conversion overrides recalculate stage requirements', () => {
    const { computeOnTrackPlanScenario } = getService();
    const { getCohortBenchmark, calculatePipelineRequirements } = require('../forecastingService');

    getCohortBenchmark.mockImplementation((_roleProfile: any, benchmarks: any) => ({
      benchmark: benchmarks.global,
      cohortDescription: 'global benchmark',
    }));
    calculatePipelineRequirements.mockImplementation((_roleProfile: any, benchmarks: any) => {
      const rates = benchmarks.global.stageConversionRates;
      const offer = Math.ceil(1 / (rates.OFFER || 0.5));
      const onsite = Math.ceil(offer / (rates.ONSITE || 0.5));
      const hmScreen = Math.ceil(onsite / (rates.HM_SCREEN || 0.5));
      const screen = Math.ceil(hmScreen / (rates.SCREEN || 0.5));
      return {
        totalCandidatesNeeded: screen,
        byStage: [
          { stage: 'Screen', candidatesNeeded: screen, conversionRateUsed: rates.SCREEN, confidenceLevel: 'high' },
          { stage: 'HM Screen', candidatesNeeded: hmScreen, conversionRateUsed: rates.HM_SCREEN, confidenceLevel: 'high' },
          { stage: 'Onsite', candidatesNeeded: onsite, conversionRateUsed: rates.ONSITE, confidenceLevel: 'high' },
          { stage: 'Offer', candidatesNeeded: offer, conversionRateUsed: rates.OFFER, confidenceLevel: 'high' },
        ],
        assumptions: [],
      };
    });

    const input = createBasicInput();
    const baseline = computeOnTrackPlanScenario(input, {});
    const overridden = computeOnTrackPlanScenario(input, {
      conversionRateOverrides: { [CanonicalStage.SCREEN]: 0.25 },
    });

    const baselineScreen = baseline.plan.milestones.find((m: any) => m.stage === 'Screen');
    const overriddenScreen = overridden.plan.milestones.find((m: any) => m.stage === 'Screen');
    expect(overriddenScreen.requiredP50).toBeGreaterThan(baselineScreen.requiredP50);
    expect(overridden.plan.showYourWork.conversionRates[CanonicalStage.SCREEN]).toBeCloseTo(0.25, 3);
  });

  // ── 32. Duration overrides affect ETA ──
  test('#32 Duration overrides shift ETA and stage durations', () => {
    const { computeOnTrackPlanScenario } = getService();
    const { getCohortBenchmark, predictTimeToFill } = require('../forecastingService');

    getCohortBenchmark.mockImplementation((_roleProfile: any, benchmarks: any) => ({
      benchmark: benchmarks.global,
      cohortDescription: 'global benchmark',
    }));
    predictTimeToFill.mockImplementation((_roleProfile: any, benchmarks: any) => ({
      ...defaultTTFReturn(),
      medianDays: benchmarks.global.medianTTF,
      p25Days: benchmarks.global.p25TTF,
      p75Days: benchmarks.global.p75TTF,
    }));

    // Empty pipeline: SCREEN has not been reached, so lengthening it still lies
    // ahead of the req and must push the ETA out.
    const input = createBasicInput({
      plan: { ...createBasicInput().plan, currentPipelineByStage: {} },
    });
    const baseline = computeOnTrackPlanScenario(input, {});
    const overridden = computeOnTrackPlanScenario(input, {
      stageDurationOverrides: {
        [CanonicalStage.SCREEN]: { medianDays: 21, p75Days: 35 },
      },
    });

    expect(overridden.plan.etaDaysP50).toBeGreaterThan(baseline.plan.etaDaysP50);
    expect(overridden.plan.etaDaysP75).toBeGreaterThan(baseline.plan.etaDaysP75);
    expect(overridden.plan.showYourWork.stageDurations[CanonicalStage.SCREEN].p50).toBe(21);
    expect(overridden.plan.showYourWork.stageDurations[CanonicalStage.SCREEN].p75).toBe(35);
  });

  // ── 33. Label-form overrides are normalized + clamped ──
  test('#33 Label-based overrides normalize to canonical stage keys and clamp values', () => {
    const { computeOnTrackPlanScenario } = getService();
    const { getCohortBenchmark } = require('../forecastingService');
    getCohortBenchmark.mockImplementation((_roleProfile: any, benchmarks: any) => ({
      benchmark: benchmarks.global,
      cohortDescription: 'global benchmark',
    }));
    const input = createBasicInput();

    const overridden = computeOnTrackPlanScenario(input, {
      conversionRateOverrides: { 'Screen': 0 },
      stageDurationOverrides: { 'HM Screen': { medianDays: -4, p75Days: 400 } },
    });

    expect(overridden.plan.showYourWork.conversionRates[CanonicalStage.SCREEN])
      .toBe(ON_TRACK_PLAN_CONSTANTS.MIN_CONVERSION_RATE);
    expect(overridden.plan.showYourWork.stageDurations[CanonicalStage.HM_SCREEN].p50).toBe(0);
    expect(overridden.plan.showYourWork.stageDurations[CanonicalStage.HM_SCREEN].p75).toBe(365);
  });

  // ── 34. Benchmark immutability ──
  test('#34 Scenario benchmark overrides do not mutate original benchmark input', () => {
    const { computeOnTrackPlanScenario } = getService();
    const input = createBasicInput();
    const originalRate = input.benchmarks.global.stageConversionRates[CanonicalStage.SCREEN];
    const originalDuration = input.benchmarks.global.stageDurations.find(
      (s: any) => s.stage === CanonicalStage.SCREEN
    );
    const originalMedian = originalDuration?.medianDays;

    computeOnTrackPlanScenario(input, {
      conversionRateOverrides: { [CanonicalStage.SCREEN]: 0.2 },
      stageDurationOverrides: { [CanonicalStage.SCREEN]: { medianDays: 20 } },
    });

    expect(input.benchmarks.global.stageConversionRates[CanonicalStage.SCREEN]).toBe(originalRate);
    const afterDuration = input.benchmarks.global.stageDurations.find(
      (s: any) => s.stage === CanonicalStage.SCREEN
    );
    expect(afterDuration?.medianDays).toBe(originalMedian);
  });

  // ── 34b. On-track reqs suppress recommendations ──
  test('#34b On-track req suppresses recommendations (no action needed)', () => {
    const { computeOnTrackPlan } = getService();
    // Use a very far target date so verdict is on-track
    const input = createBasicInput();
    input.plan.targetStartDate = new Date(Date.UTC(2027, 11, 31)); // Dec 31 2027
    const result = computeOnTrackPlan(input);
    expect(result.status).toBe('on-track');
    expect(result.primaryRecommendation).toBeNull();
    expect(result.alternativeRecommendations).toEqual([]);
  });

  // ── 34c. Backward plan includes Applicants row ──
  test('#34c Backward plan includes Applicants row with correct counts', () => {
    const { computeOnTrackPlan } = getService();
    const input = createBasicInput();
    const result = computeOnTrackPlan(input);

    const applicantsRow = result.milestones.find(m => m.stage === 'Applicants');
    expect(applicantsRow).toBeDefined();
    expect(applicantsRow!.requiredP50).toBe(20); // totalCandidatesNeeded from mock
    expect(applicantsRow!.current).toBe(25); // APPLIED count from fixture
    expect(applicantsRow!.gap).toBe(5); // 25 - 20 = surplus
  });

  // ── 34d. ShowYourWork includes formulas ──
  test('#34d ShowYourWork includes formulas array', () => {
    const { computeOnTrackPlan } = getService();
    const input = createBasicInput();
    const result = computeOnTrackPlan(input);

    expect(result.showYourWork.formulas).toBeDefined();
    expect(result.showYourWork.formulas.length).toBeGreaterThan(0);
    expect(result.showYourWork.formulas.some(f => f.includes('Verdict'))).toBe(true);
    expect(result.showYourWork.formulas.some(f => f.includes('Pipeline'))).toBe(true);
  });

  // ── 37. Simulation-based ETA delta: recruiter-capacity intervention saves time ──
  test('#37 Recruiter-capacity intervention produces negative ETA delta via simulation', () => {
    const { computeOnTrackPlan } = getService();

    // Set low SCREEN capacity (2/wk) to create a real bottleneck
    const cap = defaultCapacityReturn();
    cap.recruiter.screens_per_week.throughput_per_week = 2;
    const { inferCapacity } = require('../capacityInferenceService');
    inferCapacity.mockReturnValue(cap);

    // Pipeline only has early-stage candidates — must flow through SCREEN bottleneck
    const input = createBasicInput({
      plan: {
        ...createBasicInput().plan,
        currentPipelineByStage: { APPLIED: 30, SCREEN: 5, HM_SCREEN: 0, ONSITE: 0 },
        targetStartDate: new Date(Date.UTC(2026, 2, 15)), // at-risk to generate recs
      },
    });
    const result = computeOnTrackPlan(input);

    const screenRec = [result.primaryRecommendation, ...result.alternativeRecommendations]
      .filter(Boolean)
      .find(r => r!.constraintType === 'recruiter-capacity');

    expect(screenRec).toBeDefined();
    // Doubling SCREEN capacity (2→4) should reduce ETA
    expect(screenRec!.etaDeltaDaysP75).toBeLessThan(0);
    expect(screenRec!.etaDeltaDaysP50).toBeLessThanOrEqual(0);
  });

  // ── 38. HM-responsiveness intervention produces negative delta without affecting other stages ──
  test('#38 HM-responsiveness intervention produces negative ETA delta via simulation', () => {
    const { computeOnTrackPlan } = getService();

    // Set low HM capacity (1/wk) to create HM bottleneck
    const cap = defaultCapacityReturn();
    cap.hm.interviews_per_week.throughput_per_week = 1;
    const { inferCapacity } = require('../capacityInferenceService');
    inferCapacity.mockReturnValue(cap);

    // Pipeline concentrated at early stages — must flow through HM bottleneck
    const input = createBasicInput({
      plan: {
        ...createBasicInput().plan,
        currentPipelineByStage: { APPLIED: 30, SCREEN: 8, HM_SCREEN: 0, ONSITE: 0 },
        targetStartDate: new Date(Date.UTC(2026, 2, 15)), // at-risk
      },
    });
    const result = computeOnTrackPlan(input);

    const hmRec = [result.primaryRecommendation, ...result.alternativeRecommendations]
      .filter(Boolean)
      .find(r => r!.constraintType === 'hm-responsiveness');

    expect(hmRec).toBeDefined();
    // Boosting HM capacity (1→1.5) should reduce ETA
    expect(hmRec!.etaDeltaDaysP75).toBeLessThan(0);
  });

  // ── 39. Pipeline-volume intervention doubles inflow → negative delta ──
  test('#39 Pipeline-volume intervention produces negative ETA delta via simulation', () => {
    const { computeOnTrackPlan } = getService();

    // No capacity data → Infinity capacity at all stages.
    // This makes inflow the binding constraint, not stage capacity.
    const { inferCapacity } = require('../capacityInferenceService');
    inferCapacity.mockReturnValue(null);

    // Empty pipeline — entirely dependent on new inflow
    const input = createBasicInput({
      plan: {
        ...createBasicInput().plan,
        currentPipelineByStage: { APPLIED: 0, SCREEN: 0, HM_SCREEN: 0, ONSITE: 0 },
        targetStartDate: new Date(Date.UTC(2026, 2, 15)), // at-risk
      },
    });
    const result = computeOnTrackPlan(input);

    const pipelineRec = [result.primaryRecommendation, ...result.alternativeRecommendations]
      .filter(Boolean)
      .find(r => r!.constraintType === 'pipeline-volume');

    expect(pipelineRec).toBeDefined();
    // With Infinity capacity, inflow is the bottleneck. Doubling it reduces ETA.
    expect(pipelineRec!.etaDeltaDaysP75).toBeLessThan(0);
  });

  // ── 40. Zero stage durations → no NaN/Infinity in deltas ──
  test('#40 Zero total stage durations returns finite ETA deltas (no divide-by-zero)', () => {
    const { computeOnTrackPlan } = getService();
    const { getCohortBenchmark } = require('../forecastingService');

    const zeroDurBenchmark = {
      ...mockBenchmark,
      stageDurations: [
        { stage: 'SCREEN', medianDays: 0, p25Days: 0, p75Days: 0, sampleSize: 40 },
        { stage: 'HM_SCREEN', medianDays: 0, p25Days: 0, p75Days: 0, sampleSize: 35 },
        { stage: 'ONSITE', medianDays: 0, p25Days: 0, p75Days: 0, sampleSize: 30 },
        { stage: 'OFFER', medianDays: 0, p25Days: 0, p75Days: 0, sampleSize: 25 },
      ],
    };
    getCohortBenchmark.mockReturnValue({
      benchmark: zeroDurBenchmark,
      cohortDescription: 'zero durations',
    });

    const input = createBasicInput({
      plan: {
        ...createBasicInput().plan,
        currentPipelineByStage: { APPLIED: 0, SCREEN: 0, HM_SCREEN: 0, ONSITE: 0 },
        targetStartDate: new Date(Date.UTC(2026, 2, 15)),
      },
    });
    const result = computeOnTrackPlan(input);

    const allRecs = [result.primaryRecommendation, ...result.alternativeRecommendations].filter(Boolean);
    for (const rec of allRecs) {
      expect(Number.isFinite(rec!.etaDeltaDaysP50)).toBe(true);
      expect(Number.isFinite(rec!.etaDeltaDaysP75)).toBe(true);
    }
  });

  // ── 41. Feasibility impact: bottleneck fixed ──
  test('#41 Feasibility impact shows bottleneck fixed when capacity doubled at constrained stage', () => {
    const { computeOnTrackPlan } = getService();

    // Very tight SCREEN capacity creates a simulation bottleneck
    const cap = defaultCapacityReturn();
    cap.recruiter.screens_per_week.throughput_per_week = 1;
    const { inferCapacity } = require('../capacityInferenceService');
    inferCapacity.mockReturnValue(cap);

    const input = createBasicInput({
      plan: {
        ...createBasicInput().plan,
        currentPipelineByStage: { APPLIED: 30, SCREEN: 3, HM_SCREEN: 0, ONSITE: 0 },
        targetStartDate: new Date(Date.UTC(2026, 2, 15)),
      },
    });
    const result = computeOnTrackPlan(input);

    const screenRec = [result.primaryRecommendation, ...result.alternativeRecommendations]
      .filter(Boolean)
      .find(r => r!.constraintType === 'recruiter-capacity');

    expect(screenRec).toBeDefined();
    expect(screenRec!.feasibilityImpact).not.toBeNull();
    expect(screenRec!.feasibilityImpact!.beforeBottleneck).toBe(true);
    expect(screenRec!.feasibilityImpact!.constraintStage).toBe(CanonicalStage.SCREEN);
  });

  // ── 42. Feasibility impact null when no capacity data ──
  test('#42 Feasibility impact is null when capacity profile is null', () => {
    const { computeOnTrackPlan } = getService();
    const { inferCapacity } = require('../capacityInferenceService');
    inferCapacity.mockReturnValue(null);

    const input = createBasicInput({
      plan: {
        ...createBasicInput().plan,
        currentPipelineByStage: { APPLIED: 0, SCREEN: 0, HM_SCREEN: 0, ONSITE: 0 },
        targetStartDate: new Date(Date.UTC(2026, 2, 15)),
      },
    });
    const result = computeOnTrackPlan(input);

    // All stage-based recs should have null feasibilityImpact (no capacity data)
    const allRecs = [result.primaryRecommendation, ...result.alternativeRecommendations].filter(Boolean);
    for (const rec of allRecs) {
      // pipeline-volume always has null; stage-based should too without capacity
      expect(rec!.feasibilityImpact).toBeNull();
    }
  });

  // ── 43. ShowYourWork includes simulation method label ──
  test('#43 ShowYourWork includes simulation method in formulas', () => {
    const { computeOnTrackPlan } = getService();
    const input = createBasicInput({
      plan: {
        ...createBasicInput().plan,
        targetStartDate: new Date(Date.UTC(2026, 2, 15)),
      },
    });
    const result = computeOnTrackPlan(input);

    expect(result.showYourWork.formulas.some(
      (f: string) => f.includes('pipeline simulation')
    )).toBe(true);
    expect(result.showYourWork.notes.some(
      (n: string) => n.includes('deterministic simulation') || n.includes('scenario proxies')
    )).toBe(true);
  });

  // ── 44. ShowYourWork includes intervention multipliers ──
  test('#44 ShowYourWork includes intervention multiplier notes', () => {
    const { computeOnTrackPlan } = getService();
    const input = createBasicInput({
      plan: {
        ...createBasicInput().plan,
        targetStartDate: new Date(Date.UTC(2026, 2, 15)),
      },
    });
    const result = computeOnTrackPlan(input);

    // Should document intervention multipliers
    const multiplierNotes = result.showYourWork.notes.filter(
      (n: string) => n.includes('Intervention:') && n.includes('×')
    );
    expect(multiplierNotes.length).toBeGreaterThan(0);
  });

  // ── 35a. Null openedAt still yields an ETA (anchored to today, not fabricated) ──
  test('#35a Null openedAt keeps the ETA (anchored to today) and flags the missing overrun check', () => {
    const { computeOnTrackPlan } = getService();
    const input = createBasicInput();
    input.plan.openedAt = null;
    const result = computeOnTrackPlan(input);

    // The ETA needs today plus the remaining benchmark days — not opened_at.
    expect(result.etaP50!.getTime()).toBe(new Date(Date.UTC(2026, 2, 9)).getTime());
    expect(result.etaP75!.getTime()).toBe(new Date(Date.UTC(2026, 2, 12)).getTime());
    expect(result.status).toBe('on-track');
    expect(result.showYourWork.notes).toContain(
      'Missing open date — elapsed-time overrun check unavailable; milestone dates use today as reference'
    );
  });

  test('#35b Null openedAt does not infer capacity over an invented window', () => {
    const { computeOnTrackPlan } = getService();
    const { inferCapacity } = require('../capacityInferenceService');
    inferCapacity.mockClear();
    const input = createBasicInput();
    input.plan.openedAt = null;
    computeOnTrackPlan(input);
    expect(inferCapacity).not.toHaveBeenCalled();
  });

  test('#35c A known openedAt infers capacity from that date', () => {
    const { computeOnTrackPlan } = getService();
    const { inferCapacity } = require('../capacityInferenceService');
    inferCapacity.mockClear();
    const input = createBasicInput();
    computeOnTrackPlan(input);
    expect(inferCapacity).toHaveBeenCalled();
    expect(inferCapacity.mock.calls[0][0].dateRange.start).toEqual(input.plan.openedAt);
  });

  // ── 35. Milestone dates are populated from timeline ──
  test('#35 Backward plan milestones have non-null P50 and P75 dates', () => {
    const { computeOnTrackPlan } = getService();
    const input = createBasicInput();
    const result = computeOnTrackPlan(input);

    // At least one milestone should have dates (not all null)
    const milestonesWithDates = result.milestones.filter(
      m => m.milestoneDateP50 !== null && m.milestoneDateP75 !== null
    );
    expect(milestonesWithDates.length).toBeGreaterThanOrEqual(3);

    // Screen milestone should use 'Screens Complete' timeline entry (targetDay=7, rangeMax=14)
    const screenMs = result.milestones.find(m => m.stage === 'Screen');
    expect(screenMs).toBeDefined();
    expect(screenMs!.milestoneDateP50).not.toBeNull();
    expect(screenMs!.milestoneDateP75).not.toBeNull();
    // P75 date should be after P50 date
    expect(screenMs!.milestoneDateP75!.getTime()).toBeGreaterThanOrEqual(screenMs!.milestoneDateP50!.getTime());
  });

  // ── 36. Milestone date ordering is correct ──
  test('#36 Milestone dates follow chronological order Screen < HM < Onsite < Offer', () => {
    const { computeOnTrackPlan } = getService();
    const input = createBasicInput();
    const result = computeOnTrackPlan(input);

    const stageOrder = ['Screen', 'HM Screen', 'Onsite', 'Offer'];
    const datedMilestones = stageOrder
      .map(s => result.milestones.find(m => m.stage === s))
      .filter(Boolean) as NonNullable<typeof result.milestones[0]>[];

    // All should have P50 dates
    for (const m of datedMilestones) {
      expect(m.milestoneDateP50).not.toBeNull();
    }

    // P50 dates should be in order
    for (let i = 1; i < datedMilestones.length; i++) {
      expect(datedMilestones[i].milestoneDateP50!.getTime())
        .toBeGreaterThanOrEqual(datedMilestones[i - 1].milestoneDateP50!.getTime());
    }
  });

  // ── 45. Slow HM produces worse ETA via simulation ──
  test('#45 Slow HM (weight 1.3) produces worse ETA than default HM', () => {
    const { computeOnTrackPlan } = getService();

    // Baseline: no HM friction
    const baseInput = createBasicInput();
    const baseResult = computeOnTrackPlan(baseInput);

    // Slow HM: weight 1.3 inflates HM_SCREEN latency
    const slowHmInput = createBasicInput({
      hmFriction: [
        { hmId: 'hm1', hmWeight: 1.3, feedbackLatency: 72, decisionLatency: 48, hmName: 'Slow HM' },
      ],
    });
    const slowResult = computeOnTrackPlan(slowHmInput);

    // Slow HM should produce equal or worse (later) P75 ETA
    // The sim applies hmLatencyMultiplier to HM_SCREEN stage duration,
    // which should delay the overall fill timeline
    expect(slowResult.etaDaysP75).toBeGreaterThanOrEqual(baseResult.etaDaysP75);
  });

  // ── 46. HM weight appears in ShowYourWork notes ──
  test('#46 HM weight appears in ShowYourWork notes when friction present', () => {
    const { computeOnTrackPlan } = getService();

    const input = createBasicInput({
      hmFriction: [
        { hmId: 'hm1', hmWeight: 1.2, feedbackLatency: 48, decisionLatency: 36, hmName: 'Friction HM' },
      ],
    });
    const result = computeOnTrackPlan(input);

    const hmNote = result.showYourWork.notes.find(n => n.includes('HM friction'));
    expect(hmNote).toBeDefined();
    expect(hmNote).toContain('HM_SCREEN');
    expect(hmNote).toContain('1.20');
  });

  // ── 47. Missing HM uses multiplier 1.0 (no friction note) ──
  test('#47 Missing HM (no hmId) uses multiplier 1.0 — no HM friction note', () => {
    const { computeOnTrackPlan } = getService();

    const input = createBasicInput({
      plan: {
        ...createBasicInput().plan,
        hmId: null,
      },
    });
    const result = computeOnTrackPlan(input);

    const hmNote = result.showYourWork.notes.find(n => n.includes('HM friction'));
    expect(hmNote).toBeUndefined();
  });

  // ── 48. Pipeline-volume recommendation names best source when data exists ──
  test('#48 Pipeline-volume recommendation names best source when benchmark has source data', () => {
    const { predictTimeToFill, getCohortBenchmark } = require('../forecastingService');

    // Make the req at-risk so recommendations fire
    predictTimeToFill.mockReturnValue({
      ...defaultTTFReturn(),
      medianDays: 120,
      p75Days: 150,
    });
    // Uncapped stage capacity: with no capacity ceiling the sourcing lever moves
    // the simulated ETA, so the recommendation survives the "must move the
    // projected date by at least a day" filter.
    require('../capacityInferenceService').inferCapacity.mockReturnValue(null);

    // Give the benchmark real source hire rates
    const benchmarkWithSources = {
      ...mockBenchmark,
      sourceHireRates: { Referral: 0.12, Sourced: 0.08, Inbound: 0.05 },
      sourceTTF: { Referral: 32, Sourced: 45, Inbound: 38 },
    };
    getCohortBenchmark.mockReturnValue({
      benchmark: benchmarkWithSources,
      cohortDescription: 'test cohort',
      tier: 'function' as const,
    });

    const { computeOnTrackPlan } = getService();
    const input = createBasicInput({
      plan: {
        ...createBasicInput().plan,
        currentPipelineByStage: { APPLIED: 2 }, // thin pipeline → pipeline-volume constraint
      },
    });
    const result = computeOnTrackPlan(input);

    // Find the pipeline-volume recommendation
    const pipelineRec = [result.primaryRecommendation, ...result.alternativeRecommendations]
      .filter(Boolean)
      .find(r => r!.constraintType === 'pipeline-volume');
    expect(pipelineRec).toBeDefined();
    expect(pipelineRec!.action).toContain('prioritize');
    // The source name should come from recommendSourceMix mock
    expect(pipelineRec!.action).toContain('Referral');
  });

  // ── 49. Pipeline-volume with empty sourceHireRates uses generic text ──
  test('#49 Pipeline-volume with empty sourceHireRates uses generic "sourcing boost"', () => {
    const { predictTimeToFill } = require('../forecastingService');

    // Make the req at-risk
    predictTimeToFill.mockReturnValue({
      ...defaultTTFReturn(),
      medianDays: 120,
      p75Days: 150,
    });
    // Uncapped stage capacity: with no capacity ceiling the sourcing lever moves
    // the simulated ETA, so the recommendation survives the "must move the
    // projected date by at least a day" filter.
    require('../capacityInferenceService').inferCapacity.mockReturnValue(null);

    const { computeOnTrackPlan } = getService();
    // Default mockBenchmark has empty sourceHireRates: {}
    const input = createBasicInput({
      plan: {
        ...createBasicInput().plan,
        currentPipelineByStage: { APPLIED: 2 }, // thin pipeline
      },
    });
    const result = computeOnTrackPlan(input);

    const pipelineRec = [result.primaryRecommendation, ...result.alternativeRecommendations]
      .filter(Boolean)
      .find(r => r!.constraintType === 'pipeline-volume');
    expect(pipelineRec).toBeDefined();
    expect(pipelineRec!.action).toContain('sourcing boost');
    expect(pipelineRec!.action).not.toContain('prioritize');
  });

  // ── 50. ShowYourWork source note matches recommendation action text ──
  test('#50 ShowYourWork source note matches recommendation when source data exists', () => {
    const { predictTimeToFill, getCohortBenchmark } = require('../forecastingService');

    predictTimeToFill.mockReturnValue({
      ...defaultTTFReturn(),
      medianDays: 120,
      p75Days: 150,
    });
    // Uncapped stage capacity: with no capacity ceiling the sourcing lever moves
    // the simulated ETA, so the recommendation survives the "must move the
    // projected date by at least a day" filter.
    require('../capacityInferenceService').inferCapacity.mockReturnValue(null);

    const benchmarkWithSources = {
      ...mockBenchmark,
      sourceHireRates: { Referral: 0.12, Sourced: 0.08 },
      sourceTTF: { Referral: 32, Sourced: 45 },
    };
    getCohortBenchmark.mockReturnValue({
      benchmark: benchmarkWithSources,
      cohortDescription: 'test cohort',
      tier: 'function' as const,
    });

    const { computeOnTrackPlan } = getService();
    const input = createBasicInput({
      plan: {
        ...createBasicInput().plan,
        currentPipelineByStage: { APPLIED: 2 },
      },
    });
    const result = computeOnTrackPlan(input);

    // Find the pipeline rec — must exist and contain source-aware text
    const allRecs = [result.primaryRecommendation, ...result.alternativeRecommendations].filter(Boolean);
    const pipelineRec = allRecs.find(r => r!.constraintType === 'pipeline-volume');
    expect(pipelineRec).toBeDefined();
    expect(pipelineRec!.action).toContain('prioritize');
    expect(pipelineRec!.action).toContain('Referral');

    // ShowYourWork should have a matching source guidance note
    const sourceNote = result.showYourWork.notes.find(n => n.includes('Source guidance'));
    expect(sourceNote).toBeDefined();
    expect(sourceNote).toContain('Referral');
  });

  // ===== CALIBRATION GATING TESTS (Slice 5) =====

  test('#51 Calibration gates confidence HIGH→LOW', () => {
    const { computeOnTrackPlan } = getService();
    const input = createBasicInput({
      calibrationMetrics: {
        p75Coverage: 0.3,
        etaMAE: 25,
        onTrackPrecision: 0.5,
        onTrackRecall: 0.5,
        bottleneckHitRate: 0.3,
        sampleSize: 8,
        lookbackDays: 180,
        calibrationConfidence: 'low' as const,
      },
    });
    const result = computeOnTrackPlan(input);
    // Statistical confidence would be high (mockBenchmark.sampleSize=50, good CV)
    // But calibration is low → final should be low
    expect(result.confidence).toBe('low');
  });

  test('#52 Calibration does not upgrade confidence (statistical=LOW stays LOW)', () => {
    const { getCohortBenchmark } = require('../forecastingService');
    // Force low statistical confidence by using tiny sample size
    const lowBenchmark = { ...mockBenchmark, sampleSize: 5 };
    getCohortBenchmark.mockReturnValue({
      benchmark: lowBenchmark,
      cohortDescription: 'test cohort',
      tier: 'function' as const,
    });

    const { computeOnTrackPlan } = getService();
    const input = createBasicInput({
      calibrationMetrics: {
        p75Coverage: 0.9,
        etaMAE: 5,
        onTrackPrecision: 0.95,
        onTrackRecall: 0.95,
        bottleneckHitRate: 0.9,
        sampleSize: 50,
        lookbackDays: 180,
        calibrationConfidence: 'high' as const,
      },
    });
    const result = computeOnTrackPlan(input);
    // Statistical = low (n=5), calibration = high → min = low
    expect(result.confidence).toBe('low');
  });

  test('#53 ShowYourWork includes calibration when metrics provided', () => {
    const { computeOnTrackPlan } = getService();
    const calibrationMetrics = {
      p75Coverage: 0.71,
      etaMAE: 12,
      onTrackPrecision: 0.8,
      onTrackRecall: 0.75,
      bottleneckHitRate: 0.6,
      sampleSize: 42,
      lookbackDays: 180,
      calibrationConfidence: 'high' as const,
    };
    const input = createBasicInput({ calibrationMetrics });
    const result = computeOnTrackPlan(input);

    expect(result.showYourWork.calibration).toBeDefined();
    expect(result.showYourWork.calibration!.p75Coverage).toBe(0.71);
    expect(result.showYourWork.calibration!.etaMAE).toBe(12);
    expect(result.showYourWork.calibration!.sampleSize).toBe(42);
    expect(result.showYourWork.calibration!.lookbackDays).toBe(180);

    const calibNote = result.showYourWork.notes.find(n => n.includes('Calibration:'));
    expect(calibNote).toBeDefined();
    expect(calibNote).toContain('71%');
    expect(calibNote).toContain('n=42');
  });

  test('#54 ShowYourWork omits calibration when no metrics', () => {
    const { computeOnTrackPlan } = getService();
    const input = createBasicInput(); // no calibrationMetrics
    const result = computeOnTrackPlan(input);

    expect(result.showYourWork.calibration).toBeUndefined();
    const calibNote = result.showYourWork.notes.find(n => n.includes('Calibration:'));
    expect(calibNote).toBeUndefined();
  });
});

// ── Data truth: a missing target start date is never replaced with an invented one ──

describe('no target start date', () => {
  function getService() {
    return require('../onTrackPlanService');
  }

  test('#55 verdict is no-target-date and no on-track/at-risk claim is made', () => {
    const { computeOnTrackPlan } = getService();
    const input = createBasicInput();
    input.plan.targetStartDate = null;

    const result = computeOnTrackPlan(input);

    expect(result.status).toBe('no-target-date');
    expect(result.status).not.toBe('on-track');
    expect(result.status).not.toBe('at-risk');
  });

  test('#56 no fabricated target date appears in outputs — only forward-looking ETAs', () => {
    const { computeOnTrackPlan } = getService();
    const input = createBasicInput();
    input.plan.targetStartDate = null;

    const result = computeOnTrackPlan(input);

    // ETAs are projections from today (Mar 1 2026 + the remaining 8 / 11 benchmark
    // days for the stages not yet reached), not deadlines.
    expect(result.etaP50!.getTime()).toBe(new Date(Date.UTC(2026, 2, 9)).getTime());
    expect(result.etaP75!.getTime()).toBe(new Date(Date.UTC(2026, 2, 12)).getTime());
    // Nothing in the output carries a synthesized target start date.
    expect(Object.keys(result)).not.toContain('targetStartDate');
  });

  test('#57a ETA is anchored to today, so an old req never gets an ETA in the past', () => {
    const { computeOnTrackPlan } = getService();
    const input = createBasicInput({
      plan: {
        ...createBasicInput().plan,
        // Open 120 days before the as-of date, against a 60-day P75 benchmark.
        openedAt: new Date(Date.UTC(2025, 10, 1)),
        currentPipelineByStage: {},   // nothing reached → full cycle still to run
      },
    });

    const result = computeOnTrackPlan(input);

    // Anchored to opened_at this was Nov 1 + 60 = Dec 31 2025 — a date in the past.
    expect(result.etaP75!.getTime()).toBeGreaterThanOrEqual(new Date(Date.UTC(2026, 2, 1)).getTime());
    expect(result.etaP75!.getTime()).toBe(new Date(Date.UTC(2026, 3, 30)).getTime());
  });

  test('#57b req already open longer than its benchmark is at-risk, with a recommendation', () => {
    const { computeOnTrackPlan } = getService();
    // Pipeline has reached ONSITE, so only OFFER remains: ETA P75 = Mar 12, well
    // inside the June 1 target. Anchored to opened_at this graded 'on-track'
    // despite the req having been open twice its P75 benchmark.
    const input = createBasicInput({
      plan: {
        ...createBasicInput().plan,
        openedAt: new Date(Date.UTC(2025, 10, 1)),  // 120 days open, P75 benchmark is 60
      },
    });

    const result = computeOnTrackPlan(input);

    expect(result.etaP75!.getTime()).toBeLessThan(new Date(Date.UTC(2026, 5, 1)).getTime());
    expect(result.status).toBe('at-risk');
    expect(result.primaryRecommendation).not.toBeNull();
  });

  test('#57c an overrun req with no measurable constraint still carries a recommendation', () => {
    const { calculatePipelineRequirements } = require('../forecastingService');
    // No pipeline requirement → no constraint → the constraint-driven
    // recommendation list is empty.
    calculatePipelineRequirements.mockReturnValue({
      totalCandidatesNeeded: 0,
      byStage: [],
      assumptions: [],
    });

    const { computeOnTrackPlan } = getService();
    const input = createBasicInput({
      plan: {
        ...createBasicInput().plan,
        openedAt: new Date(Date.UTC(2025, 10, 1)),
      },
    });

    const result = computeOnTrackPlan(input);

    expect(result.status).toBe('at-risk');
    expect(result.primaryRecommendation).not.toBeNull();
    expect(result.primaryRecommendation.constraintType).toBeNull();
    expect(result.primaryRecommendation.action).toMatch(/overrun/i);
    expect(result.primaryRecommendation.why).toMatch(/120 days/);
  });

  test('#57 scenario wrapper keeps null through overrides that clear the date', () => {
    const { computeOnTrackPlanScenario } = getService();
    const input = createBasicInput();

    const result = computeOnTrackPlanScenario(input, { targetStartDate: null });

    expect(result.plan.status).toBe('no-target-date');
    // Original input untouched
    expect(input.plan.targetStartDate!.getTime()).toBe(new Date(Date.UTC(2026, 5, 1)).getTime());
  });
});

// ── No target start date: time-bound work is not computable ──

describe('no target start date', () => {
  function getService() {
    return require('../onTrackPlanService');
  }

  test('feasibility is null — every field is per-week and there is no window', () => {
    const { computeOnTrackPlanScenario } = getService();
    const input = createBasicInput({
      plan: { ...createBasicInput().plan, targetStartDate: null },
    });

    const result = computeOnTrackPlanScenario(input, {});

    expect(result.feasibility).toBeNull();
    expect(result.plan.status).toBe('no-target-date');
  });

  test('classifyConstraints with a null window derives no per-week figures', () => {
    const { classifyConstraints } = getService();
    const pipelineReqs = {
      totalCandidatesNeeded: 0,
      byStage: [{ stage: 'Screen', candidatesNeeded: 40, conversionRateUsed: 0.5, confidenceLevel: 'high' }],
      assumptions: [],
    };

    const windowed = classifyConstraints(pipelineReqs, { SCREEN: 40 }, defaultCapacityReturn(), 4);
    const unwindowed = classifyConstraints(pipelineReqs, { SCREEN: 40 }, defaultCapacityReturn(), null);

    // With a 4-week window the per-week capacity gap wins: 40/4 = 10 needed vs 5 available.
    const windowedRecruiter = windowed.find((c: any) => c.constraintType === 'recruiter-capacity');
    expect(windowedRecruiter.required).toBe(10);
    expect(windowedRecruiter.available).toBe(5);

    // With no window only the count-based stage constraint remains — no per-week
    // figure is derived from an assumed 4 weeks.
    const unwindowedRecruiter = unwindowed.find((c: any) => c.constraintType === 'recruiter-capacity');
    expect(unwindowedRecruiter.required).toBe(40);
    expect(unwindowedRecruiter.available).toBe(40);
  });
});

// ── A recommendation has to move the projected date ──

describe('recommendations that do not move the date', () => {
  function getService() {
    return require('../onTrackPlanService');
  }

  test('a lever with a sub-day simulated delta is dropped, not ranked first', () => {
    const { computeOnTrackPlan } = getService();
    const { predictTimeToFill } = require('../forecastingService');
    // Overrun the benchmark so recommendations fire at all.
    predictTimeToFill.mockReturnValue({ ...defaultTTFReturn(), medianDays: 120, p75Days: 150 });

    const input = createBasicInput({
      plan: { ...createBasicInput().plan, currentPipelineByStage: { APPLIED: 2, SCREEN: 1 } },
    });
    const result = computeOnTrackPlan(input);

    const shown = [result.primaryRecommendation, ...result.alternativeRecommendations].filter(Boolean);
    // Capacity is capped in this fixture, so the sourcing lever changes nothing:
    // it used to rank first and print "ETA: +0d".
    expect(shown.every(rec => rec!.constraintType !== 'pipeline-volume')).toBe(true);
    for (const rec of shown) {
      expect(Math.abs(rec!.etaDeltaDaysP75)).toBeGreaterThanOrEqual(1);
    }
  });

  test('the lever that survives is the one that moves the date most', () => {
    const { computeOnTrackPlan } = getService();
    const { predictTimeToFill } = require('../forecastingService');
    predictTimeToFill.mockReturnValue({ ...defaultTTFReturn(), medianDays: 120, p75Days: 150 });

    // A serial pipeline has one binding stage, so relieving any other stage
    // moves nothing: the survivor is the binding one, and it is the biggest
    // mover. Ordering among survivors is covered by #10 / #11.
    const cap = defaultCapacityReturn();
    cap.recruiter.screens_per_week.throughput_per_week = 1;
    require('../capacityInferenceService').inferCapacity.mockReturnValue(cap);

    const input = createBasicInput({
      plan: { ...createBasicInput().plan, currentPipelineByStage: { APPLIED: 1 } },
    });
    const result = computeOnTrackPlan(input);

    const shown = [result.primaryRecommendation, ...result.alternativeRecommendations].filter(Boolean);
    expect(shown.length).toBeGreaterThan(0);
    expect(shown[0]!.constraintType).toBe('recruiter-capacity');
    for (let i = 1; i < shown.length; i++) {
      expect(Math.abs(shown[i - 1]!.etaDeltaDaysP75)).toBeGreaterThanOrEqual(
        Math.abs(shown[i]!.etaDeltaDaysP75),
      );
    }
  });

  test('when nothing moves the date the plan offers no constraint recommendation', () => {
    const { calculatePipelineRequirements } = require('../forecastingService');
    // No stage requirement → no constraint → no lever to simulate.
    calculatePipelineRequirements.mockReturnValue({
      totalCandidatesNeeded: 0,
      byStage: [],
      assumptions: [],
    });

    const { computeOnTrackPlan } = getService();
    const input = createBasicInput();  // inside its benchmark, so not an overrun
    const result = computeOnTrackPlan(input);

    expect(result.alternativeRecommendations).toHaveLength(0);
    expect(
      result.primaryRecommendation === null ||
      result.primaryRecommendation.constraintType === null,
    ).toBe(true);
  });
});

// ── The forward plan does not need a target date ──

describe('forward plan without a target date', () => {
  function getService() {
    return require('../onTrackPlanService');
  }

  test('projection, constraint and stage targets are all present', () => {
    const { computeOnTrackPlan } = getService();
    const input = createBasicInput();
    input.plan.targetStartDate = null;

    const result = computeOnTrackPlan(input);

    // The dates the page leads with.
    expect(result.etaP50).toBeInstanceOf(Date);
    expect(result.etaP75).toBeInstanceOf(Date);
    expect(result.etaP75!.getTime()).toBeGreaterThanOrEqual(result.etaP50!.getTime());
    // The sentence that explains them.
    expect(result.primaryConstraint).not.toBeNull();
    expect(result.constraints.length).toBeGreaterThan(0);
    expect(result.showYourWork.stageDurations[result.constraints[0].stage]).toBeDefined();
    // The pipeline picture: current vs. needed per stage, gap included.
    const screenRow = result.milestones.find((m: any) => m.stage === 'Screen');
    expect(screenRow).toBeDefined();
    expect(screenRow.requiredP50).toBe(10);
    expect(screenRow.current).toBe(3);
    expect(screenRow.gap).toBe(-7);
  });
});

// ── Capacity-gap constraints must reach the UI ──

describe('classifyConstraints capacity gap', () => {
  function getService() {
    return require('../onTrackPlanService');
  }

  test('#58 emits the recruiter capacity gap even when the pipeline gap is zero', () => {
    const { classifyConstraints } = getService();
    const constraints = classifyConstraints(
      {
        totalCandidatesNeeded: 0,
        byStage: [{ stage: 'Screen', candidatesNeeded: 40, conversionRateUsed: 0.5, confidenceLevel: 'high' }],
        assumptions: [],
      },
      { SCREEN: 40 },            // pipeline is fully stocked -> pipeline gap 0
      defaultCapacityReturn(),   // recruiter does 5 screens/week
      4,                         // 4 weeks remaining
    );

    const recruiter = constraints.find((c: any) => c.constraintType === 'recruiter-capacity');
    expect(recruiter).toBeDefined();
    // 40 screens over 4 weeks = 10/week required vs 5/week available -> 50% gap
    expect(recruiter.required).toBe(10);
    expect(recruiter.available).toBe(5);
    expect(recruiter.gapRatio).toBeCloseTo(0.5, 5);
    expect(recruiter.stage).toBe(CanonicalStage.SCREEN);
  });

  test('#59 emits the HM capacity gap even when the pipeline gap is zero', () => {
    const { classifyConstraints } = getService();
    const constraints = classifyConstraints(
      {
        totalCandidatesNeeded: 0,
        byStage: [{ stage: 'HM Screen', candidatesNeeded: 24, conversionRateUsed: 0.4, confidenceLevel: 'high' }],
        assumptions: [],
      },
      { HM_SCREEN: 24 },
      defaultCapacityReturn(),   // HM does 3 interviews/week
      4,
    );

    const hm = constraints.find((c: any) => c.constraintType === 'hm-responsiveness');
    expect(hm).toBeDefined();
    // 24 over 4 weeks = 6/week required vs 3/week available -> 50% gap
    expect(hm.required).toBe(6);
    expect(hm.available).toBe(3);
    expect(hm.gapRatio).toBeCloseTo(0.5, 5);
    expect(hm.stage).toBe(CanonicalStage.HM_SCREEN);
  });

  test('#60 a smaller capacity gap does not clobber a larger pipeline gap', () => {
    const { classifyConstraints } = getService();
    const constraints = classifyConstraints(
      {
        totalCandidatesNeeded: 0,
        byStage: [{ stage: 'Screen', candidatesNeeded: 20, conversionRateUsed: 0.5, confidenceLevel: 'high' }],
        assumptions: [],
      },
      { SCREEN: 0 },             // pipeline gap = 1.0 (nothing in stage)
      defaultCapacityReturn(),   // 20 over 4 weeks = 5/week required vs 5/week available -> gap 0
      4,
    );

    const recruiter = constraints.find((c: any) => c.constraintType === 'recruiter-capacity');
    expect(recruiter).toBeDefined();
    expect(recruiter.gapRatio).toBe(1.0);
    expect(recruiter.required).toBe(20);
    expect(recruiter.available).toBe(0);
  });
});

describe('milestone evidence', () => {
  function getService() {
    return require('../onTrackPlanService');
  }
  function mockDefaults() {
    const fs = require('../forecastingService');
    fs.getCohortBenchmark.mockReturnValue(defaultCohortReturn());
    fs.predictTimeToFill.mockReturnValue(defaultTTFReturn());
    fs.calculatePipelineRequirements.mockReturnValue(defaultPipelineReturn());
    fs.generateMilestoneTimeline.mockReturnValue(defaultMilestoneReturn());
    fs.recommendSourceMix.mockReturnValue({ recommendations: [], topRecommendation: '', insights: [] });
    require('../capacityInferenceService').inferCapacity.mockReturnValue(defaultCapacityReturn());
  }

  test('activePipelineByStage counts active candidates by current stage and carries their ids', () => {
    const { activePipelineByStage } = getService();
    const candidates = [
      { candidate_id: 'c1', req_id: 'req1', disposition: 'Active', current_stage: 'SCREEN' },
      { candidate_id: 'c2', req_id: 'req1', disposition: 'Active', current_stage: 'SCREEN' },
      { candidate_id: 'c3', req_id: 'req1', disposition: 'Active', current_stage: '' },
      { candidate_id: 'c4', req_id: 'req1', disposition: 'Rejected', current_stage: 'SCREEN' },
      { candidate_id: 'c5', req_id: 'req2', disposition: 'Active', current_stage: 'SCREEN' },
    ];
    const { counts, idsByStage } = activePipelineByStage(candidates, 'req1');
    expect(counts).toEqual({ SCREEN: 2, APPLIED: 1 });
    expect(idsByStage).toEqual({ SCREEN: ['c1', 'c2'], APPLIED: ['c3'] });
  });

  test('activePipelineByStage counts Final candidates at Onsite and keeps their ids apart', () => {
    const { activePipelineByStage } = getService();
    const candidates = [
      { candidate_id: 'o1', req_id: 'req1', disposition: 'Active', current_stage: 'ONSITE' },
      { candidate_id: 'f1', req_id: 'req1', disposition: 'Active', current_stage: 'FINAL' },
    ];
    const { counts, idsByStage, finalIdsInOnsite } = activePipelineByStage(candidates, 'req1');
    expect(counts).toEqual({ ONSITE: 2 });
    expect(idsByStage).toEqual({ ONSITE: ['o1', 'f1'] });
    expect(finalIdsInOnsite).toEqual(['f1']);
  });

  test('milestones carry the candidate ids behind Now when the plan inputs carry them', () => {
    mockDefaults();
    const { computeOnTrackPlan } = getService();
    const input = createBasicInput({
      plan: {
        ...createBasicInput().plan,
        currentPipelineByStage: { APPLIED: 2, LEAD: 1, SCREEN: 2 },
        currentCandidateIdsByStage: { APPLIED: ['a1', 'a2'], LEAD: ['l1'], SCREEN: ['s1', 's2'] },
      },
    });
    const result = computeOnTrackPlan(input);
    const applicants = result.milestones.find((m: any) => m.stage === 'Applicants');
    const screen = result.milestones.find((m: any) => m.stage === 'Screen');
    const onsite = result.milestones.find((m: any) => m.stage === 'Onsite');
    expect(applicants.currentCandidateIds).toEqual(['a1', 'a2', 'l1']);
    expect(applicants.currentCandidateIds).toHaveLength(applicants.current);
    expect(screen.currentCandidateIds).toEqual(['s1', 's2']);
    expect(onsite.current).toBe(0);
    expect(onsite.currentCandidateIds).toEqual([]);
  });

  test('milestones drop ids that disagree with the count, and carry none when none were given', () => {
    mockDefaults();
    const { computeOnTrackPlan } = getService();
    const mismatched = computeOnTrackPlan(createBasicInput({
      plan: { ...createBasicInput().plan, currentPipelineByStage: { SCREEN: 3 }, currentCandidateIdsByStage: { SCREEN: ['s1'] } },
    }));
    expect(mismatched.milestones.find((m: any) => m.stage === 'Screen').currentCandidateIds).toBeUndefined();

    const none = computeOnTrackPlan(createBasicInput());
    for (const m of none.milestones) expect(m.currentCandidateIds).toBeUndefined();
  });
});

// ── Show your work: two cohort counts, named apart, and readable notes ──
describe('showYourWork sample sizes and notes', () => {
  function getService() {
    return require('../onTrackPlanService');
  }

  test('names the closed-requisition count and the measured-hire count apart, and they differ when ttfSampleSize is set', () => {
    const { computeOnTrackPlan, SAMPLE_SIZE_KEYS } = getService();
    const { getCohortBenchmark } = require('../forecastingService');
    // The demo: 8 closed reqs in the cohort, 69 hires the fill clock measured.
    const benchmark = { ...mockBenchmark, sampleSize: 8, ttfSampleSize: 69 };
    getCohortBenchmark.mockReturnValue({ benchmark, cohortDescription: 'all roles (global average)', tier: 'global' as const });

    const result = computeOnTrackPlan(createBasicInput());
    const sizes = result.showYourWork.sampleSizes;

    expect(sizes[SAMPLE_SIZE_KEYS.closedReqs]).toBe(8);
    expect(sizes[SAMPLE_SIZE_KEYS.measuredHires]).toBe(69);
    expect(sizes['Cohort hires']).toBeUndefined();
  });

  test('falls back to the closed-requisition count when the benchmark carries no ttfSampleSize', () => {
    const { computeOnTrackPlan, SAMPLE_SIZE_KEYS } = getService();
    const result = computeOnTrackPlan(createBasicInput());
    expect(result.showYourWork.sampleSizes[SAMPLE_SIZE_KEYS.measuredHires]).toBe(mockBenchmark.sampleSize);
  });

  test('labels stage duration samples with the reader\'s stage names, never the enum', () => {
    const { computeOnTrackPlan } = getService();
    const sizes = computeOnTrackPlan(createBasicInput()).showYourWork.sampleSizes;
    expect(sizes['HM Screen duration']).toBe(35);
    expect(sizes['Screen duration']).toBe(40);
    expect(sizes['HM_SCREEN duration']).toBeUndefined();
    expect(Object.keys(sizes).some(k => /[A-Z]_[A-Z]/.test(k))).toBe(false);
  });

  test('intervention notes say what is fixed, not the constraint key', () => {
    const { computeOnTrackPlan } = getService();
    const notes: string[] = computeOnTrackPlan(createBasicInput()).showYourWork.notes;
    const interventions = notes.filter(n => n.startsWith('Intervention:'));
    expect(interventions.length).toBe(4);
    for (const n of interventions) {
      expect(n).not.toMatch(/recruiter-capacity|hm-responsiveness|panel-debrief-capacity|pipeline-volume/);
      expect(n).toContain('×');
    }
    expect(interventions.some(n => n.includes('screen capacity') && n.includes('×2'))).toBe(true);
  });
});
