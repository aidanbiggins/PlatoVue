/**
 * Hiring Freeze Scenario Tests
 *
 * Tests for the Hiring Freeze scenario implementation.
 */

import { runHiringFreezeScenario } from '../scenarios/hiringFreezeScenario';
import {
  ScenarioInput,
  ScenarioContext,
  HiringFreezeParams,
  CandidateForScenario,
  MIN_OFFERS_FOR_DECAY,
} from '../../types/scenarioTypes';

// forecastingService (reached through the scenario engine) loads a Worker with import.meta.url, which Jest cannot parse.
jest.mock('../../workers/forecastingWorkerLoader', () => ({ getForecastingWorker: jest.fn(() => null) }));

// Helper to create mock scenario input
function mockHiringFreezeInput(overrides: Partial<HiringFreezeParams> = {}): ScenarioInput {
  const now = new Date();
  const endDate = new Date(now.getTime() + 28 * 24 * 60 * 60 * 1000); // 4 weeks

  return {
    scenario_id: 'hiring_freeze',
    date_range: {
      start_date: now,
      end_date: endDate,
    },
    parameters: {
      freeze_weeks: 4,
      candidate_action: 'HOLD',
      scope: { type: 'ALL' },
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
  activeCandidates: number;
  offersCount: number;
  avgDaysInProcess: number;
  withdrawals: number;
}>): ScenarioContext {
  const {
    recruiters = 5,
    openReqs = 20,
    activeCandidates = 50,
    offersCount = 15,
    avgDaysInProcess = 14,
    withdrawals = 10,
  } = overrides;

  const now = new Date();

  // Create requisitions
  const reqs = [];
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

  // Create recruiters
  const recruiterList = [];
  for (let i = 0; i < recruiters; i++) {
    recruiterList.push({
      recruiter_id: `recruiter-${i}`,
      name: `Recruiter ${i + 1}`,
      capacity_hours: 100,
      demand_hours: 70,
      utilization: 0.7,
    });
  }

  // Create candidates with varying stages
  const stages = ['APPLIED', 'SCREEN', 'HM_SCREEN', 'ONSITE', 'FINAL', 'OFFER', 'HIRED', 'REJECTED'];
  const candidates = [];

  // Active candidates
  for (let i = 0; i < activeCandidates; i++) {
    const stage = stages[i % 6]; // Keep most in active stages
    candidates.push({
      candidate_id: `cand-${i}`,
      req_id: `open-${i % openReqs}`,
      current_stage: stage,
      current_stage_entered_at: new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000),
      applied_at: new Date(now.getTime() - avgDaysInProcess * 24 * 60 * 60 * 1000),
    });
  }

  // Add offers/hires for decay curve
  for (let i = 0; i < offersCount; i++) {
    candidates.push({
      candidate_id: `offer-cand-${i}`,
      req_id: `open-${i % openReqs}`,
      current_stage: i % 2 === 0 ? 'OFFER' : 'HIRED',
      current_stage_entered_at: new Date(now.getTime() - (i * 7 + 14) * 24 * 60 * 60 * 1000),
      applied_at: new Date(now.getTime() - (i * 7 + 30) * 24 * 60 * 60 * 1000),
    });
  }

  // Withdrawal history: candidates who withdrew 14 days ago after 14 days in process.
  for (let i = 0; i < withdrawals; i++) {
    candidates.push({
      candidate_id: `withdrew-${i}`,
      req_id: `open-${i % openReqs}`,
      current_stage: 'WITHDREW',
      current_stage_entered_at: new Date(now.getTime() - 14 * 24 * 60 * 60 * 1000),
      applied_at: new Date(now.getTime() - 28 * 24 * 60 * 60 * 1000),
      disposition: 'Withdrawn',
      withdrawn_at: new Date(now.getTime() - 14 * 24 * 60 * 60 * 1000),
    });
  }

  // Create events
  const events = [];
  for (let i = 0; i < 100; i++) {
    events.push({
      event_id: `event-${i}`,
      candidate_id: `cand-${i % activeCandidates}`,
      from_stage: 'APPLIED',
      to_stage: 'SCREEN',
      timestamp: new Date(now.getTime() - (i * 24 * 60 * 60 * 1000)),
    });
  }

  // Create hiring managers
  const hiringManagers = [
    { hm_id: 'hm-0', name: 'Manager 1', avg_feedback_days: 2 },
    { hm_id: 'hm-1', name: 'Manager 2', avg_feedback_days: 3 },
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
      team_demand: recruiters * 70,
      team_utilization: 0.7,
      capacity_gap: 0,
      recruiter_loads: recruiterList,
    },
    fitMatrix: null,
    benchmarks: {
      median_ttf_days: 45,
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
  };
}

describe('HiringFreezeScenario', () => {
  describe('gating', () => {
    it('returns NOT_ENOUGH_DATA when active candidates < 10', () => {
      const input = mockHiringFreezeInput();
      // Create a context with only 5 active candidates (threshold is now 10)
      const now = new Date();
      const context: ScenarioContext = {
        ...mockContext({ activeCandidates: 0, offersCount: 0 }),
        candidates: [
          // Only 5 active candidates (in early stages)
          ...Array.from({ length: 5 }, (_, i) => ({
            candidate_id: `cand-${i}`,
            req_id: `open-${i % 10}`,
            current_stage: 'SCREEN', // Active stage
            current_stage_entered_at: new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000),
            applied_at: new Date(now.getTime() - 14 * 24 * 60 * 60 * 1000),
          })),
          // Add 5 HIRED candidates for decay curve (terminal, not active)
          ...Array.from({ length: 5 }, (_, i) => ({
            candidate_id: `hired-cand-${i}`,
            req_id: `open-${i % 10}`,
            current_stage: 'HIRED', // Terminal stage - not counted as active
            current_stage_entered_at: new Date(now.getTime() - (i * 7 + 14) * 24 * 60 * 60 * 1000),
            applied_at: new Date(now.getTime() - (i * 7 + 30) * 24 * 60 * 60 * 1000),
          })),
        ],
      };
      const output = runHiringFreezeScenario(input, context);

      expect(output.feasibility).toBe('NOT_ENOUGH_DATA');
      expect(output.blocked?.missing_data).toContainEqual(
        expect.objectContaining({ field: 'active_pipeline' })
      );
    });

    it('passes gating when all requirements met', () => {
      const input = mockHiringFreezeInput();
      const context = mockContext({ activeCandidates: 30, offersCount: 15 });
      const output = runHiringFreezeScenario(input, context);

      expect(output.feasibility).not.toBe('NOT_ENOUGH_DATA');
      expect(output.blocked).toBeNull();
    });
  });

  describe('measured model', () => {
    it('loses expected hires to measured withdrawals', () => {
      const input = mockHiringFreezeInput({ freeze_weeks: 4 });
      const context = mockContext({});

      const output = runHiringFreezeScenario(input, context);

      expect(output.deltas.expected_hires_delta).toBeLessThan(0);
    });

    it('with no withdrawals on record, a freeze loses nothing (rate 0 is measured, not assumed)', () => {
      const output = runHiringFreezeScenario(
        mockHiringFreezeInput({ freeze_weeks: 8 }),
        mockContext({ withdrawals: 0 })
      );
      expect(output.blocked).toBeNull();
      expect(output.deltas.expected_hires_delta).toBe(0);
      expect(output.citations.find(c => c.key_path === 'attrition.weekly_withdraw_rate')?.value).toBe('0.0%');
      expect(output.feasibility).toBe('ON_TRACK');
    });

    it('withdrawals on record with no withdrawn date are a missing field, not "nobody withdrew"', () => {
      const context = mockContext({ withdrawals: 0 });
      for (let i = 0; i < 5; i++) {
        context.candidates.push({
          candidate_id: `undated-${i}`,
          req_id: 'open-0',
          current_stage: 'WITHDREW',
          current_stage_entered_at: null,
          applied_at: new Date(Date.now() - 28 * 24 * 60 * 60 * 1000),
          disposition: 'Withdrawn',
          withdrawn_at: null,
        } as typeof context.candidates[number]);
      }
      const output = runHiringFreezeScenario(mockHiringFreezeInput({ freeze_weeks: 8 }), context);
      expect(output.blocked?.missing_data[0]).toMatchObject({ field: 'withdrawn_at' });
      expect(output.blocked?.missing_data[0].description).toContain('5 withdrawn candidates have no withdrawal date');
      expect(output.feasibility).toBe('NOT_ENOUGH_DATA');
    });

    it('adds freeze_weeks × 7 to time_to_offer_delta', () => {
      const input = mockHiringFreezeInput({ freeze_weeks: 6 });
      const context = mockContext({});

      const output = runHiringFreezeScenario(input, context);

      expect(output.deltas.time_to_offer_delta).toBe(42); // 6 weeks × 7 days
    });

    it('calculates pipeline gap delta', () => {
      const input = mockHiringFreezeInput({ freeze_weeks: 4 });
      const context = mockContext({});

      const output = runHiringFreezeScenario(input, context);

      // Pipeline gap should increase (positive delta)
      expect(output.deltas.pipeline_gap_delta).toBeGreaterThanOrEqual(0);
    });
  });

  describe('hand-computed fixture', () => {
    // asOf 2026-06-30. Weekly withdrawal rate = 5 withdrawals / 125 candidate-weeks = 4.0%.
    //   10 active, applied 70 days ago ........ 10 x 10 wk = 100 candidate-weeks
    //    5 withdrew (applied 35d, left 14d ago) .  5 x  3 wk =  15 candidate-weeks, 5 withdrawals
    //    2 rejected (applied 42d, left 7d ago) ..  2 x  5 wk =  10 candidate-weeks
    //    1 withdrew with NO withdrawn_at ......... excluded (cannot be placed in time)
    //    1 LEAD, no applied_at ................... excluded from the rate; in scope, no measured path
    // Rates (APPLIED..OFFER all 0.5): OFFER 0.5, ONSITE-through-OFFER 0.25.
    // Expected hires = 4 OFFER x 0.5 + 4 ONSITE x 0.25 + 2 FINAL x 0.25 (scored like ONSITE) = 3.5.
    const NOW = new Date('2026-06-30T00:00:00Z');
    const DAY = 24 * 60 * 60 * 1000;
    const ago = (d: number) => new Date(NOW.getTime() - d * DAY);

    function fixture(): ScenarioContext {
      const base = mockContext({ openReqs: 5, activeCandidates: 0, offersCount: 0, withdrawals: 0 });
      const cand = (id: string, stage: string, extra: Partial<CandidateForScenario> = {}): CandidateForScenario => ({
        candidate_id: id, req_id: 'open-0', current_stage: stage,
        current_stage_entered_at: ago(7), applied_at: ago(70), ...extra,
      });
      const candidates: CandidateForScenario[] = [
        ...['OFFER', 'OFFER', 'OFFER', 'OFFER', 'ONSITE', 'ONSITE', 'ONSITE', 'ONSITE', 'FINAL', 'FINAL']
          .map((stage, i) => cand(`a${i}`, stage)),
        cand('lead', 'LEAD', { applied_at: null }),
        ...Array.from({ length: 5 }, (_, i) => cand(`w${i}`, 'WITHDREW', {
          disposition: 'Withdrawn', applied_at: ago(35), withdrawn_at: ago(14),
        })),
        cand('w-nodate', 'WITHDREW', { disposition: 'Withdrawn', applied_at: ago(35), withdrawn_at: null }),
        ...Array.from({ length: 2 }, (_, i) => cand(`r${i}`, 'REJECTED', {
          disposition: 'Rejected', applied_at: ago(42), rejected_at: ago(7),
        })),
      ];
      return {
        ...base,
        candidates,
        benchmarks: {
          ...base.benchmarks!,
          funnel_conversion_rates: { APPLIED: 0.5, SCREEN: 0.5, HM_SCREEN: 0.5, ONSITE: 0.5, OFFER: 0.5 },
        },
      };
    }

    const cite = (o: ReturnType<typeof runHiringFreezeScenario>, k: string) => o.citations.find(c => c.key_path === k)?.value;

    beforeEach(() => { jest.useFakeTimers('modern'); jest.setSystemTime(NOW); });
    afterEach(() => { jest.useRealTimers(); });

    it('measures the weekly withdrawal rate from history, leaving out undated withdrawals', () => {
      const output = runHiringFreezeScenario(mockHiringFreezeInput({ freeze_weeks: 4 }), fixture());
      expect(output.blocked).toBeNull();
      expect(cite(output, 'attrition.weekly_withdraw_rate')).toBe('4.0%');
      expect(cite(output, 'attrition.withdrawals')).toBe(5);
      expect(cite(output, 'attrition.candidate_weeks')).toBe(125);
      expect(cite(output, 'attrition.excluded_candidates')).toBe(2); // undated withdrawal + no applied_at
    });

    it('expected hires multiply the measured path; acceptance is not applied twice', () => {
      const context = fixture();
      // A very different accept_rate changes nothing: OFFER->HIRED already includes it.
      context.benchmarks = { ...context.benchmarks!, accept_rate: 0.1 };
      const output = runHiringFreezeScenario(mockHiringFreezeInput({ freeze_weeks: 4 }), context);
      expect(cite(output, 'forecast.expected_hires_current')).toBe(3.5);
      expect(cite(output, 'forecast.candidates_not_measured')).toBe(1); // the LEAD candidate: not 0, not 1
    });

    it('projects surviving share (1 - 0.04)^weeks', () => {
      const output = runHiringFreezeScenario(mockHiringFreezeInput({ freeze_weeks: 4 }), fixture());
      // 0.96^4 = 0.84934656 -> 3.5 x that = 2.97271296
      expect(cite(output, 'attrition.surviving_share')).toBe('85%');
      expect(cite(output, 'forecast.expected_hires_projected')).toBe(3);
      expect(output.deltas.expected_hires_delta).toBe(-1);            // -0.527 rounds to -1
      expect(output.deltas.offers_delta).toBe(-1);                    // -0.527 / 0.5 (OFFER->HIRED) = -1.05
      expect(output.deltas.pipeline_gap_delta).toBe(1);               // 5 open reqs: gap 1.5 -> 2.027
      expect(output.deltas.time_to_offer_delta).toBe(28);
    });

    it('a 4-week freeze (share lost -15%) is ON_TRACK on HOLD, AT_RISK when candidates are not held; 8 weeks (-28%) is AT_RISK', () => {
      const hold = runHiringFreezeScenario(mockHiringFreezeInput({ freeze_weeks: 4, candidate_action: 'HOLD' }), fixture());
      expect(hold.feasibility).toBe('ON_TRACK');
      const notHeld = runHiringFreezeScenario(mockHiringFreezeInput({ freeze_weeks: 4, candidate_action: 'REJECT_SOFT' }), fixture());
      expect(notHeld.feasibility).toBe('AT_RISK'); // below -10%, same threshold as before
      const long = runHiringFreezeScenario(mockHiringFreezeInput({ freeze_weeks: 8 }), fixture());
      expect(long.feasibility).toBe('AT_RISK'); // 0.96^8 = 0.7214 -> -27.9%, below the -20% line
    });

    it('describes the measured rate and its sample in the bottleneck', () => {
      const output = runHiringFreezeScenario(mockHiringFreezeInput({ freeze_weeks: 4 }), fixture());
      const b = output.bottlenecks.find(x => x.constraint_type === 'VELOCITY_DECAY');
      expect(b?.description).toBe(
        '4.0% of candidates in process withdraw each week (5 withdrawals over 125 candidate-weeks); a 4-week freeze loses 15% of expected hires'
      );
    });

    it('a candidate on a path with a missing rate is not measured (not 0, not 1)', () => {
      const context = fixture();
      context.benchmarks = {
        ...context.benchmarks!,
        funnel_conversion_rates: { APPLIED: 0.5, SCREEN: 0.5, HM_SCREEN: 0.5, OFFER: 0.5 }, // ONSITE->OFFER unmeasured
      };
      const output = runHiringFreezeScenario(mockHiringFreezeInput({ freeze_weeks: 4 }), context);
      // Only the 4 OFFER candidates have a complete path: 4 x 0.5 = 2.
      expect(cite(output, 'forecast.expected_hires_current')).toBe(2);
      expect(cite(output, 'forecast.candidates_not_measured')).toBe(7); // 4 ONSITE + 2 FINAL + 1 LEAD
      expect(output.confidence.reasons.join(' ')).toMatch(/7 candidates have no measured path/);
    });

    it('a thin withdrawal sample is exposed and lowers confidence', () => {
      const context = fixture();
      context.candidates = context.candidates.filter(c => !/^w\d$/.test(c.candidate_id)).concat(
        ['w0', 'w1'].map(id => ({
          candidate_id: id, req_id: 'open-0', current_stage: 'WITHDREW', current_stage_entered_at: ago(14),
          applied_at: ago(35), disposition: 'Withdrawn', withdrawn_at: ago(14),
        }))
      );
      const output = runHiringFreezeScenario(mockHiringFreezeInput({ freeze_weeks: 4 }), context);
      const sample = output.confidence.sample_sizes.find(s => s.metric_key === 'withdrawals_observed');
      expect(sample).toEqual(expect.objectContaining({ n: 2, threshold: MIN_OFFERS_FOR_DECAY, sufficient: false }));
      expect(output.confidence.level).toBe('LOW');
      expect(output.bottlenecks.some(b => b.constraint_type === 'FORECAST_CONFIDENCE')).toBe(true);
    });
  });

  describe('feasibility', () => {
    it('returns AT_RISK when more than a fifth of expected hires are lost', () => {
      // Longer freeze = more decay
      const input = mockHiringFreezeInput({ freeze_weeks: 8 }); // Long freeze
      const context = mockContext({});

      const output = runHiringFreezeScenario(input, context);

      // 8-week freeze should cause significant decay
      expect(['AT_RISK', 'IMPOSSIBLE']).toContain(output.feasibility);
    });

    it('returns ON_TRACK for short freeze with HOLD action', () => {
      const input = mockHiringFreezeInput({
        freeze_weeks: 2, // Short freeze
        candidate_action: 'HOLD',
      });
      const context = mockContext({});

      const output = runHiringFreezeScenario(input, context);

      expect(output.feasibility).toBe('ON_TRACK');
    });
  });

  describe('scope filtering', () => {
    it('applies ALL scope to all open reqs', () => {
      const input = mockHiringFreezeInput({
        scope: { type: 'ALL' },
      });
      const context = mockContext({ openReqs: 20 });

      const output = runHiringFreezeScenario(input, context);

      const affectedReqsCitation = output.citations.find(
        c => c.key_path === 'freeze_scope.affected_reqs_count'
      );
      expect(affectedReqsCitation?.value).toBe(20);
    });

    it('applies FUNCTION scope to filter reqs', () => {
      const input = mockHiringFreezeInput({
        scope: { type: 'FUNCTION', filter_value: 'Engineering' },
      });
      const context = mockContext({});

      const output = runHiringFreezeScenario(input, context);

      // All our test reqs are Engineering, so should match all
      expect(output.citations.find(c => c.key_path === 'freeze_scope.affected_reqs_count')).toBeDefined();
    });
  });

  describe('bottlenecks', () => {
    it('identifies velocity decay bottleneck', () => {
      const input = mockHiringFreezeInput({ freeze_weeks: 6 });
      const context = mockContext({});

      const output = runHiringFreezeScenario(input, context);

      const decayBottleneck = output.bottlenecks.find(
        b => b.constraint_type === 'VELOCITY_DECAY'
      );
      // 6-week freeze should trigger decay bottleneck
      expect(decayBottleneck).toBeDefined();
    });

    it('identifies pipeline depth bottleneck when losing hires', () => {
      const input = mockHiringFreezeInput({ freeze_weeks: 8 }); // Long freeze
      const context = mockContext({});

      const output = runHiringFreezeScenario(input, context);

      // Check if pipeline bottleneck exists
      const pipelineBottleneck = output.bottlenecks.find(
        b => b.constraint_type === 'PIPELINE_DEPTH' || b.constraint_type === 'VELOCITY_DECAY'
      );
      expect(pipelineBottleneck).toBeDefined();
    });
  });

  describe('action plan', () => {
    it('generates candidate communication action for active pipeline', () => {
      const input = mockHiringFreezeInput();
      const context = mockContext({ activeCandidates: 50 });

      const output = runHiringFreezeScenario(input, context);

      const commAction = output.action_plan.find(a =>
        a.title.toLowerCase().includes('communicate') &&
        a.title.toLowerCase().includes('candidate')
      );

      expect(commAction).toBeDefined();
      expect(commAction?.priority).toBe('P0');
    });

    it('generates HM briefing action as P0', () => {
      const input = mockHiringFreezeInput();
      const context = mockContext({});

      const output = runHiringFreezeScenario(input, context);

      const briefAction = output.action_plan.find(a =>
        a.title.toLowerCase().includes('brief') &&
        a.title.toLowerCase().includes('hiring manager')
      );

      expect(briefAction).toBeDefined();
      expect(briefAction?.priority).toBe('P0');
    });

    it('generates re-engagement plan action as P1', () => {
      const input = mockHiringFreezeInput({ freeze_weeks: 4 });
      const context = mockContext({});

      const output = runHiringFreezeScenario(input, context);

      const reengageAction = output.action_plan.find(a =>
        a.title.toLowerCase().includes('re-engagement')
      );

      expect(reengageAction).toBeDefined();
      expect(reengageAction?.priority).toBe('P1');
      // Due date should be 1 week before freeze ends
      expect(reengageAction?.due_in_days).toBe(4 * 7 - 7); // 21 days
    });
  });

  describe('resource impact', () => {
    it('calculates freed capacity from frozen reqs', () => {
      const input = mockHiringFreezeInput();
      const context = mockContext({ openReqs: 20 });

      const output = runHiringFreezeScenario(input, context);

      // Freed capacity should be positive (releasing workload)
      const freedCitation = output.citations.find(
        c => c.key_path === 'capacity.freed_hours'
      );
      expect(freedCitation?.value).toBeGreaterThan(0);
    });

    it('calculates negative utilization delta (freed capacity)', () => {
      const input = mockHiringFreezeInput();
      const context = mockContext({});

      const output = runHiringFreezeScenario(input, context);

      // Utilization should decrease (negative delta)
      expect(output.resource_impact?.team_utilization_delta).toBeLessThan(0);
    });
  });

  describe('confidence', () => {
    it('includes the observed withdrawals in the confidence assessment', () => {
      const input = mockHiringFreezeInput();
      const context = mockContext({ withdrawals: MIN_OFFERS_FOR_DECAY * 2 });

      const output = runHiringFreezeScenario(input, context);

      const withdrawalSample = output.confidence.sample_sizes.find(
        s => s.metric_key === 'withdrawals_observed'
      );
      expect(withdrawalSample?.n).toBe(MIN_OFFERS_FOR_DECAY * 2);
    });

    it('names the affected-candidate sample as every active stage, apart from the action plan\'s interview-stage count', () => {
      const input = mockHiringFreezeInput();
      const context = mockContext({ offersCount: MIN_OFFERS_FOR_DECAY * 2 });

      const output = runHiringFreezeScenario(input, context);

      const keys = output.confidence.sample_sizes.map(s => s.metric_key);
      expect(keys).toContain('affected_candidates_in_any_active_stage');
      expect(keys).not.toContain('active_candidates');
    });
  });

  describe('citations', () => {
    it('includes measured attrition citations', () => {
      const input = mockHiringFreezeInput();
      const context = mockContext({});

      const output = runHiringFreezeScenario(input, context);

      expect(output.citations).toContainEqual(
        expect.objectContaining({ key_path: 'attrition.weekly_withdraw_rate' })
      );
      expect(output.citations).toContainEqual(
        expect.objectContaining({ key_path: 'attrition.surviving_share' })
      );
      expect(output.citations.some(c => c.key_path.includes('accept_rate'))).toBe(false);
    });

    it('includes expected hires citations', () => {
      const input = mockHiringFreezeInput();
      const context = mockContext({});

      const output = runHiringFreezeScenario(input, context);

      expect(output.citations).toContainEqual(
        expect.objectContaining({ key_path: 'forecast.expected_hires_current' })
      );
      expect(output.citations).toContainEqual(
        expect.objectContaining({ key_path: 'forecast.expected_hires_projected' })
      );
    });
  });

  describe('deep links', () => {
    it('includes control tower link for pipeline health', () => {
      const input = mockHiringFreezeInput();
      const context = mockContext({});

      const output = runHiringFreezeScenario(input, context);

      const controlTowerLink = output.deep_links.find(l => l.tab === 'control-tower');
      expect(controlTowerLink).toBeDefined();
    });
  });
});
