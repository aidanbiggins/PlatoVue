/**
 * Spin Up Team Scenario Tests
 *
 * Tests for the Spin Up Team scenario implementation.
 */

import { runSpinUpTeamScenario } from '../scenarios/spinUpTeamScenario';
import { buildBlueprint } from '../blueprint/blueprintPlan';
import { computeOnTrackEta } from '../onTrackPlanService';
import {
  ScenarioInput,
  ScenarioContext,
  SpinUpTeamParams,
} from '../../types/scenarioTypes';
import { DEFAULT_CONFIG } from '../../types/config';
import type { CohortBenchmark, ForecastingBenchmarks } from '../../types/forecastingTypes';

// forecastingService reaches a Worker loader that uses import.meta.url (webpack-only).
jest.mock('../../workers/forecastingWorkerLoader', () => ({ getForecastingWorker: jest.fn(() => null) }));

// A cohort benchmark whose numbers are easy to carry by hand.
function cohort(p25: number, median: number, p75: number, ttfSampleSize: number): CohortBenchmark {
  return {
    cohortKey: 'test',
    medianTTF: median,
    p25TTF: p25,
    p75TTF: p75,
    sampleSize: ttfSampleSize,
    ttfSampleSize,
    medianPipelineDepth: 20,
    stageConversionRates: {},
    sourceHireRates: {},
    sourceTTF: {},
    stageDurations: [],
  };
}

function forecastingFor(global: CohortBenchmark, hmWeights: Record<string, number> = {}): NonNullable<ScenarioContext['forecasting']> {
  const benchmarks = {
    byFunction: {}, byLevel: {}, byLocationType: {}, byJobFamily: {}, byCohort: {}, byHM: {},
    global,
  } as ForecastingBenchmarks;
  return {
    benchmarks,
    hmFriction: Object.entries(hmWeights).map(([hmId, hmWeight]) => ({ hmId, hmWeight })) as any,
    config: DEFAULT_CONFIG,
  };
}

// Helper to create mock scenario input
function mockSpinUpTeamInput(overrides: Partial<SpinUpTeamParams> = {}): ScenarioInput {
  const now = new Date();
  const targetDate = new Date(now.getTime() + 60 * 24 * 60 * 60 * 1000); // 60 days

  return {
    scenario_id: 'spin_up_team',
    date_range: {
      start_date: now,
      end_date: targetDate,
    },
    parameters: {
      headcount: 5,
      role_profile: {
        function: 'Engineering',
        level: 'L4', // not in levelWeights: weight 1.0
        location_type: 'Remote', // marketWeights.Remote = 1.0
      },
      target_days: 60,
      ...overrides,
    },
    context: {
      org_id: 'test-org',
      dataset_id: 'test-dataset',
      current_filters: {},
    },
  };
}

// Helper to create mock context with controllable values
function mockContext(overrides: Partial<{
  recruiters: number;
  openReqs: number;
  historicalHires: number;
  stableWeeks: number;
  predictedTTF: number;
  capacityGap: number;
  ttfSampleSize: number;
  forecasting: ScenarioContext['forecasting'];
}>): ScenarioContext {
  const {
    recruiters = 5,
    openReqs = 20,
    historicalHires = 10,
    predictedTTF = 45,
    capacityGap = 0.1,
    ttfSampleSize = 25,
  } = overrides;

  // Create requisitions with valid timestamps
  const now = new Date();
  const reqs = [];

  // Open reqs (for gating)
  for (let i = 0; i < openReqs; i++) {
    reqs.push({
      req_id: `open-${i}`,
      title: `Engineer ${i}`,
      status: 'OPEN',
      recruiter_id: `recruiter-${i % recruiters}`,
      hiring_manager_id: `hm-${i % 3}`,
      job_family: 'Engineering',
      level: 'L4',
      location_type: 'Hybrid',
      opened_at: new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000),
      closed_at: null,
    });
  }

  // Historical hires (for TTF calculation)
  for (let i = 0; i < historicalHires; i++) {
    const opened = new Date(now.getTime() - (120 + i * 7) * 24 * 60 * 60 * 1000);
    const closed = new Date(opened.getTime() + predictedTTF * 24 * 60 * 60 * 1000);
    reqs.push({
      req_id: `hire-${i}`,
      title: `Hired Engineer ${i}`,
      status: 'CLOSED',
      recruiter_id: `recruiter-${i % recruiters}`,
      hiring_manager_id: `hm-${i % 3}`,
      job_family: 'Engineering',
      level: 'L4',
      location_type: 'Hybrid',
      opened_at: opened,
      closed_at: closed,
    });
  }

  // Create recruiters
  const recruiterList = [];
  for (let i = 0; i < recruiters; i++) {
    recruiterList.push({
      recruiter_id: `recruiter-${i}`,
      name: `Recruiter ${i + 1}`,
      capacity_hours: 100,
      demand_hours: 60 + capacityGap * 100,
      utilization: 0.6 + capacityGap,
    });
  }

  // Create candidates
  const candidates = [];
  for (let i = 0; i < 50; i++) {
    const stages = ['APPLIED', 'SCREEN', 'HM_SCREEN', 'ONSITE', 'FINAL', 'OFFER'];
    candidates.push({
      candidate_id: `cand-${i}`,
      req_id: `open-${i % openReqs}`,
      current_stage: stages[i % stages.length],
      current_stage_entered_at: new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000),
      applied_at: new Date(now.getTime() - 14 * 24 * 60 * 60 * 1000),
    });
  }

  // Create events
  const events = [];
  for (let i = 0; i < 100; i++) {
    events.push({
      event_id: `event-${i}`,
      candidate_id: `cand-${i % 50}`,
      from_stage: 'APPLIED',
      to_stage: 'SCREEN',
      timestamp: new Date(now.getTime() - (i * 24 * 60 * 60 * 1000)),
    });
  }

  // Create hiring managers
  const hiringManagers = [
    { hm_id: 'hm-0', name: 'Manager 1', avg_feedback_days: 2 },
    { hm_id: 'hm-1', name: 'Manager 2', avg_feedback_days: 4 },
    { hm_id: 'hm-2', name: 'Manager 3', avg_feedback_days: 1 },
  ];

  return {
    org_id: 'test-org',
    dataset_id: 'test-dataset',
    requisitions: reqs,
    candidates,
    events,
    recruiters: recruiterList,
    hiringManagers,
    capacityAnalysis: {
      team_capacity: recruiters * 100,
      team_demand: recruiters * (60 + capacityGap * 100),
      team_utilization: 0.6 + capacityGap,
      capacity_gap: capacityGap,
      recruiter_loads: recruiterList,
    },
    fitMatrix: {
      scores: Object.fromEntries(
        recruiterList.map(r => [
          r.recruiter_id,
          Object.fromEntries(reqs.slice(0, openReqs).map(req => [req.req_id, 0.7]))
        ])
      ),
    },
    benchmarks: {
      median_ttf_days: predictedTTF,
      funnel_conversion_rates: {
        'APPLIED': 0.5,
        'SCREEN': 0.6,
        'HM_SCREEN': 0.7,
        'ONSITE': 0.8,
        'FINAL': 0.9,
        'OFFER': 0.85,
      },
      accept_rate: 0.85,
      candidates_per_hire: 10,
    },
    // P25/P50/P75 = predictedTTF - 10 / predictedTTF / predictedTTF + 20.
    forecasting: 'forecasting' in overrides
      ? overrides.forecasting
      : forecastingFor(cohort(predictedTTF - 10, predictedTTF, predictedTTF + 20, ttfSampleSize)),
  };
}

describe('SpinUpTeamScenario', () => {
  describe('gating', () => {
    it('does not run, and does not fall back to another TTF model, while the benchmarks are not ready', () => {
      const input = mockSpinUpTeamInput();
      // Plenty of closed reqs and a measured median in the context: still no run.
      const context = mockContext({ historicalHires: 10, forecasting: null });
      const output = runSpinUpTeamScenario(input, context);

      expect(output.feasibility).toBe('NOT_ENOUGH_DATA');
      expect(output.blocked?.reason).toMatch(/still being computed/);
      expect(output.blocked?.missing_data).toContainEqual(
        expect.objectContaining({ field: 'ttf_benchmarks' })
      );
      expect(output.citations.some(c => c.key_path === 'ttf_prediction.median_days')).toBe(false);
    });

    it('passes gating when all requirements met', () => {
      const input = mockSpinUpTeamInput();
      const context = mockContext({ historicalHires: 10 });
      const output = runSpinUpTeamScenario(input, context);

      expect(output.feasibility).not.toBe('NOT_ENOUGH_DATA');
      expect(output.blocked).toBeNull();
    });
  });

  describe('feasibility', () => {
    it('returns AT_RISK when TTF exceeds target by 20%', () => {
      const input = mockSpinUpTeamInput({ target_days: 60 });
      const context = mockContext({ predictedTTF: 75 }); // 25% over target

      const output = runSpinUpTeamScenario(input, context);

      expect(output.feasibility).toBe('AT_RISK');
    });

    it('returns IMPOSSIBLE when TTF exceeds target by 50%', () => {
      const input = mockSpinUpTeamInput({ target_days: 60 });
      const context = mockContext({ predictedTTF: 100 }); // 67% over target

      const output = runSpinUpTeamScenario(input, context);

      expect(output.feasibility).toBe('IMPOSSIBLE');
    });

    it('returns ON_TRACK when TTF is within target', () => {
      const input = mockSpinUpTeamInput({ target_days: 60 });
      const context = mockContext({ predictedTTF: 45, capacityGap: 0.1 });

      const output = runSpinUpTeamScenario(input, context);

      expect(output.feasibility).toBe('ON_TRACK');
    });
  });

  describe('time to fill (shared forecasting engine)', () => {
    const cite = (o: ReturnType<typeof runSpinUpTeamScenario>, k: string) => o.citations.find(c => c.key_path === k)?.value;

    it('cites P25 / P50 / P75 straight from the benchmark when no weight applies', () => {
      const output = runSpinUpTeamScenario(mockSpinUpTeamInput(), mockContext({ predictedTTF: 50 }));
      expect(cite(output, 'ttf_prediction.p25_days')).toBe(40);
      expect(cite(output, 'ttf_prediction.median_days')).toBe(50);
      expect(cite(output, 'ttf_prediction.p75_days')).toBe(70);
      expect(cite(output, 'ttf_prediction.measured_hires')).toBe(25);
      expect(cite(output, 'ttf_prediction.basis')).toBe('Measured from hires');
    });

    it('one engine: Blueprint, Scenarios spin-up and On-track give the same time to fill for the same role', () => {
      const forecasting = mockContext({ predictedTTF: 50 }).forecasting!;
      const input = mockSpinUpTeamInput();
      const role = input.parameters as unknown as { role_profile: { function: string; level: string; location_type: string } };
      const profile = { function: role.role_profile.function, level: role.role_profile.level, locationType: role.role_profile.location_type, jobFamily: '' };
      const spinUp = runSpinUpTeamScenario(input, mockContext({ predictedTTF: 50 }));
      const blueprint = buildBlueprint({ profile, hires: 1, kickoff: new Date('2026-10-01'), target: null, confidence: 75, benchmarks: forecasting.benchmarks, hmFriction: [], config: DEFAULT_CONFIG });
      const onTrack = computeOnTrackEta({ roleProfile: profile, benchmarks: forecasting.benchmarks, hmFriction: [], config: DEFAULT_CONFIG, currentPipelineByStage: {}, openedAt: null, asOfDate: new Date('2026-10-01') });
      const three = (p25: unknown, p50: unknown, p75: unknown) => [p25, p50, p75];
      expect(three(blueprint.timing.p25, blueprint.timing.p50, blueprint.timing.p75))
        .toEqual(three(cite(spinUp, 'ttf_prediction.p25_days'), cite(spinUp, 'ttf_prediction.median_days'), cite(spinUp, 'ttf_prediction.p75_days')));
      expect(three(onTrack.ttfPrediction.p25Days, onTrack.ttfPrediction.medianDays, onTrack.ttfPrediction.p75Days))
        .toEqual(three(blueprint.timing.p25, blueprint.timing.p50, blueprint.timing.p75));
    });

    it('keys on function, as Hiring blueprint does: the function and level cohort, never a job family that shares the name', () => {
      const base = forecastingFor(cohort(80, 100, 120, 50));
      const forecasting = {
        ...base,
        benchmarks: {
          ...base.benchmarks,
          byCohort: { 'Engineering|L4': cohort(30, 44, 60, 8) },
          byFunction: { Engineering: cohort(40, 55, 70, 20) },
          // A job family named like the function. Passing the function as the
          // job family too let these narrower or wider rungs answer instead.
          byCohortFamily: { 'Engineering|L4|Engineering': cohort(10, 12, 14, 9) },
          byFunctionFamily: { 'Engineering||Engineering': cohort(11, 13, 15, 9) },
          byJobFamily: { Engineering: cohort(60, 90, 110, 30) },
        } as ForecastingBenchmarks,
      };
      const input = mockSpinUpTeamInput();
      const spinUp = runSpinUpTeamScenario(input, { ...mockContext({ predictedTTF: 50 }), forecasting });
      const role = (input.parameters as SpinUpTeamParams).role_profile;
      // Blueprint with the same function and level and no job family set.
      const blueprint = buildBlueprint({
        profile: { function: role.function, level: role.level, locationType: role.location_type, jobFamily: '' },
        hires: 1, kickoff: new Date('2026-10-01'), target: null, confidence: 75,
        benchmarks: forecasting.benchmarks, hmFriction: [], config: DEFAULT_CONFIG,
      });
      expect(cite(spinUp, 'ttf_prediction.cohort')).toBe('similar Engineering L4 roles');
      expect(cite(spinUp, 'ttf_prediction.cohort')).toBe(blueprint.cohort.description);
      expect([cite(spinUp, 'ttf_prediction.p25_days'), cite(spinUp, 'ttf_prediction.median_days'), cite(spinUp, 'ttf_prediction.p75_days')])
        .toEqual([30, 44, 60]);
      expect([blueprint.timing.p25, blueprint.timing.p50, blueprint.timing.p75]).toEqual([30, 44, 60]);
    });

    it('has no invented HM penalty: a slow-feedback HM with no measured weight changes nothing', () => {
      const without = runSpinUpTeamScenario(mockSpinUpTeamInput(), mockContext({ predictedTTF: 50 }));
      // hm-1 has avg_feedback_days 4; the old model added (4 - 2) * 2 = 4 days.
      const withHm = runSpinUpTeamScenario(
        mockSpinUpTeamInput({ hiring_manager_id: 'hm-1' }),
        mockContext({ predictedTTF: 50 })
      );
      expect(cite(withHm, 'ttf_prediction.median_days')).toBe(50);
      expect(cite(withHm, 'ttf_prediction.median_days')).toBe(cite(without, 'ttf_prediction.median_days'));
    });

    it("the hiring manager's weight no longer multiplies the cohort's measured quartiles (owner decision D5)", () => {
      const context = mockContext({
        predictedTTF: 50,
        forecasting: forecastingFor(cohort(40, 50, 70, 25), { 'hm-1': 1.5 }),
      });
      const output = runSpinUpTeamScenario(mockSpinUpTeamInput({ hiring_manager_id: 'hm-1' }), context);
      expect(cite(output, 'ttf_prediction.p25_days')).toBe(40);
      expect(cite(output, 'ttf_prediction.median_days')).toBe(50);
      expect(cite(output, 'ttf_prediction.p75_days')).toBe(70);
    });

    it('level and location select the cohort; config complexity weights no longer scale the TTF (owner decision D5)', () => {
      const base = mockContext({ predictedTTF: 50 });
      const heavy = runSpinUpTeamScenario(
        mockSpinUpTeamInput({ role_profile: { function: 'Engineering', level: 'IC4', location_type: 'Onsite' } }),
        base
      );
      expect(cite(heavy, 'ttf_prediction.median_days')).toBe(50);
      expect(cite(heavy, 'ttf_prediction.p25_days')).toBe(40);
      expect(cite(heavy, 'ttf_prediction.p75_days')).toBe(70);
    });

    it('compares P50 (not P25 or P75) with the target multipliers', () => {
      // P50 = 70 vs target 60: 70 <= 72 so not AT_RISK on TTF; P75 = 90 would be.
      const output = runSpinUpTeamScenario(
        mockSpinUpTeamInput({ target_days: 60 }),
        mockContext({ predictedTTF: 70, capacityGap: 0.1 })
      );
      expect(output.feasibility).toBe('ON_TRACK');
      const miss = output.bottlenecks.find(b => b.evidence.metric_key === 'ttf_prediction.median_days');
      expect(miss?.description).toBe('Predicted TTF (70d, typical range 60 to 90d) exceeds target (60d)');
    });

    it('says so when the prediction rests on default estimates, and never reads as HIGH confidence', () => {
      const none = runSpinUpTeamScenario(
        mockSpinUpTeamInput(),
        mockContext({ forecasting: forecastingFor(cohort(30, 45, 60, 0)) })
      );
      expect(cite(none, 'ttf_prediction.basis')).toBe('Default estimate: no measured hires');
      expect(none.confidence.level).toBe('LOW');
      expect(none.confidence.reasons[0]).toMatch(/default estimate/);

      const few = runSpinUpTeamScenario(
        mockSpinUpTeamInput(),
        mockContext({ forecasting: forecastingFor(cohort(30, 45, 60, 4)) })
      );
      expect(cite(few, 'ttf_prediction.basis')).toBe('Estimate: only 4 measured hires');
      expect(few.confidence.level).toBe('LOW');
    });
  });

  describe('pipeline requirements', () => {
    it('calculates pipeline requirements from headcount', () => {
      const input = mockSpinUpTeamInput({ headcount: 5 });
      const context = mockContext({});

      const output = runSpinUpTeamScenario(input, context);

      // Check that pipeline requirements citation exists
      const pipelineCitation = output.citations.find(
        c => c.key_path === 'pipeline_requirements.total_candidates_needed'
      );
      expect(pipelineCitation).toBeDefined();
      expect(pipelineCitation?.value).toBe(50); // 5 hires × 10 candidates/hire
    });
  });

  describe('bottlenecks', () => {
    it('identifies capacity bottleneck when team utilization increases significantly', () => {
      // Create a context with high utilization so adding more work triggers bottleneck
      const input = mockSpinUpTeamInput({ headcount: 10 }); // High headcount = more workload
      const context = mockContext({ capacityGap: 0.3, recruiters: 3 }); // Smaller team, higher gap

      const output = runSpinUpTeamScenario(input, context);

      // Should have a capacity bottleneck or AT_RISK feasibility
      const capacityBottleneck = output.bottlenecks.find(
        b => b.constraint_type === 'CAPACITY_GAP'
      );
      // Either bottleneck exists or feasibility shows the issue
      expect(capacityBottleneck || output.feasibility === 'AT_RISK' || output.feasibility === 'IMPOSSIBLE').toBeTruthy();
    });

    it('identifies HM friction bottleneck when HM has high latency', () => {
      const input = mockSpinUpTeamInput({ hiring_manager_id: 'hm-1' }); // HM with 4-day latency
      const context = mockContext({});

      const output = runSpinUpTeamScenario(input, context);

      const hmBottleneck = output.bottlenecks.find(
        b => b.constraint_type === 'HM_FRICTION'
      );
      expect(hmBottleneck).toBeDefined();
      expect(hmBottleneck?.severity).toBe('MEDIUM'); // 4 days > 3 but < 5
    });
  });

  describe('deltas', () => {
    it('sets expected_hires_delta to headcount', () => {
      const input = mockSpinUpTeamInput({ headcount: 5 });
      const context = mockContext({});

      const output = runSpinUpTeamScenario(input, context);

      expect(output.deltas.expected_hires_delta).toBe(5);
    });

    it('calculates offers_delta from accept rate', () => {
      const input = mockSpinUpTeamInput({ headcount: 5 });
      const context = mockContext({});

      const output = runSpinUpTeamScenario(input, context);

      // 5 hires / 0.85 accept rate = ~6 offers
      expect(output.deltas.offers_delta).toBe(6);
    });

    it('sets pipeline_gap_delta to negative headcount', () => {
      const input = mockSpinUpTeamInput({ headcount: 5 });
      const context = mockContext({});

      const output = runSpinUpTeamScenario(input, context);

      expect(output.deltas.pipeline_gap_delta).toBe(-5);
    });
  });

  describe('resource impact', () => {
    it('calculates team utilization delta', () => {
      const input = mockSpinUpTeamInput({ headcount: 5 });
      const context = mockContext({ recruiters: 5, capacityGap: 0 });

      const output = runSpinUpTeamScenario(input, context);

      expect(output.resource_impact).not.toBeNull();
      expect(output.resource_impact?.team_utilization_delta).toBeGreaterThan(0);
    });

    it('assigns workload to specified recruiters if provided', () => {
      const input = mockSpinUpTeamInput({
        headcount: 5,
        assigned_recruiter_ids: ['recruiter-0', 'recruiter-1'],
      });
      const context = mockContext({ recruiters: 5 });

      const output = runSpinUpTeamScenario(input, context);

      expect(output.resource_impact?.recruiter_impacts.length).toBe(2);
    });
  });

  describe('action plan', () => {
    it('generates create requisitions action as P0', () => {
      const input = mockSpinUpTeamInput({ headcount: 5 });
      const context = mockContext({});

      const output = runSpinUpTeamScenario(input, context);

      const createAction = output.action_plan.find(a =>
        a.title.toLowerCase().includes('open') &&
        a.title.toLowerCase().includes('requisition')
      );

      expect(createAction).toBeDefined();
      expect(createAction?.priority).toBe('P0');
      expect(createAction?.title).toContain('5');
      expect(createAction?.title).toContain('Engineering');
    });

    it('generates capacity gap action when bottleneck exists', () => {
      // Create extreme capacity pressure to trigger capacity action
      const input = mockSpinUpTeamInput({ headcount: 10 });
      const context = mockContext({ capacityGap: 0.3, recruiters: 3 });

      const output = runSpinUpTeamScenario(input, context);

      // Either there's a capacity action or the feasibility reflects capacity issues
      const capacityAction = output.action_plan.find(a =>
        a.title.toLowerCase().includes('capacity')
      );

      // Verify either action exists or feasibility shows capacity issue
      expect(
        capacityAction ||
        output.feasibility === 'AT_RISK' ||
        output.feasibility === 'IMPOSSIBLE' ||
        output.bottlenecks.some(b => b.constraint_type === 'CAPACITY_GAP')
      ).toBeTruthy();
    });
  });

  describe('confidence', () => {
    it("takes predictTimeToFill's level: HIGH at 20+ measured hires", () => {
      const output = runSpinUpTeamScenario(mockSpinUpTeamInput(), mockContext({ ttfSampleSize: 20 }));
      expect(output.confidence.level).toBe('HIGH');
    });

    it('MED at 10-19 measured hires', () => {
      const output = runSpinUpTeamScenario(mockSpinUpTeamInput(), mockContext({ ttfSampleSize: 12 }));
      expect(output.confidence.level).toBe('MED');
    });

    it('LOW below 10 measured hires', () => {
      const output = runSpinUpTeamScenario(mockSpinUpTeamInput(), mockContext({ ttfSampleSize: 7 }));
      expect(output.confidence.level).toBe('LOW');
    });
  });

  describe('citations', () => {
    it('includes TTF prediction citation', () => {
      const input = mockSpinUpTeamInput();
      const context = mockContext({});

      const output = runSpinUpTeamScenario(input, context);

      expect(output.citations).toContainEqual(
        expect.objectContaining({ key_path: 'ttf_prediction.median_days' })
      );
    });

    it('includes capacity citations', () => {
      const input = mockSpinUpTeamInput();
      const context = mockContext({});

      const output = runSpinUpTeamScenario(input, context);

      expect(output.citations).toContainEqual(
        expect.objectContaining({ key_path: 'capacity.team_capacity' })
      );
      expect(output.citations).toContainEqual(
        expect.objectContaining({ key_path: 'capacity.team_demand' })
      );
    });

    it('cites how much of the team demand is screen time at estimated lengths, beside the demand', () => {
      const input = mockSpinUpTeamInput();
      const base = mockContext({});
      const context = { ...base, capacityAnalysis: { ...base.capacityAnalysis!, estimated_screen_hours: 4.54 } };

      const output = runSpinUpTeamScenario(input, context);

      const keys = output.citations.map(c => c.key_path);
      expect(keys.indexOf('capacity.team_demand_estimated_screen_hours')).toBe(keys.indexOf('capacity.team_demand') + 1);
      expect(output.citations.find(c => c.key_path === 'capacity.team_demand_estimated_screen_hours')?.value).toBe(4.5);
    });

    it('cites no estimated share when it is not known', () => {
      const output = runSpinUpTeamScenario(mockSpinUpTeamInput(), mockContext({}));
      expect(output.citations.some(c => c.key_path === 'capacity.team_demand_estimated_screen_hours')).toBe(false);
    });
  });

  describe('deep links', () => {
    it('includes velocity tab link', () => {
      const input = mockSpinUpTeamInput();
      const context = mockContext({});

      const output = runSpinUpTeamScenario(input, context);

      const velocityLink = output.deep_links.find(l => l.tab === 'velocity');
      expect(velocityLink).toBeDefined();
    });

    it('includes forecasting tab link', () => {
      const input = mockSpinUpTeamInput();
      const context = mockContext({});

      const output = runSpinUpTeamScenario(input, context);

      const forecastLink = output.deep_links.find(l => l.tab === 'forecasting');
      expect(forecastLink).toBeDefined();
    });
  });
});
