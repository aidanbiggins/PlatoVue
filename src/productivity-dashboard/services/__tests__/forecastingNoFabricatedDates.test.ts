// Forecasting truth tests — a forecast with no basis has no dates.
//
// Locks in four fixes:
//   1. An empty pipeline returns no forecast at all. It used to return
//      "today + 1 year" as p10/p50/p90, so a req with zero candidates rendered
//      a confident fill date.
//   2. A run where no iteration reaches a hire returns no forecast, instead of
//      "today + 365 days" dressed up as three percentiles.
//   3. A measured 0% global conversion stays 0% as the shrinkage prior
//      (`priorRates[stage] || 0.5` replaced it with 50%).
//   4. The n behind a stage conversion rate is the rate's own denominator
//      (candidates who entered the stage), not the closed-req count.
//
// The worker loader is mocked because it carries `import.meta.url`, which the
// CJS Jest environment cannot parse.

import {
  buildForecastingBenchmarks,
  generateProbabilisticForecast,
  prepareSimulationParameters,
  NO_FORECAST_REASON,
  type CohortBenchmarkWithStageSamples,
} from '../forecastingService';
import { DEFAULT_CONFIG } from '../../types/config';
import {
  CandidateDisposition,
  CanonicalStage,
  EventType,
  Function as ReqFunction,
  HeadcountType,
  LocationRegion,
  LocationType,
  RequisitionStatus,
} from '../../types/entities';
import type { Candidate, Event, Requisition, RoleProfile } from '../../types';
import { runSimulation } from '../probabilisticEngine';
import { getForecastingWorker } from '../../workers/forecastingWorkerLoader';

jest.mock('../../workers/forecastingWorkerLoader', () => ({
  getForecastingWorker: jest.fn(() => null),
  resetForecastingWorker: jest.fn(),
}));

// The engine is real everywhere except one test, which needs every Monte Carlo
// iteration to fail. CRA sets resetMocks, so the real implementation is
// re-established before each test.
jest.mock('../probabilisticEngine', () => ({
  __esModule: true,
  ...jest.requireActual('../probabilisticEngine'),
  runSimulation: jest.fn(),
}));

const actualEngine = jest.requireActual('../probabilisticEngine');

beforeEach(() => {
  // eslint-disable-next-line @typescript-eslint/no-var-requires, global-require
  const engine = require('../probabilisticEngine');
  engine.runSimulation.mockImplementation(actualEngine.runSimulation);
});

// ── Factories ────────────────────────────────────────────────

function makeReq(overrides: Partial<Requisition> = {}): Requisition {
  return {
    req_id: 'REQ-1',
    req_title: 'Software Engineer',
    function: ReqFunction.Engineering,
    job_family: 'Backend',
    level: 'L4',
    location_type: LocationType.Remote,
    location_region: LocationRegion.AMER,
    location_city: null,
    comp_band_min: null,
    comp_band_max: null,
    opened_at: new Date('2024-01-01'),
    closed_at: new Date('2024-02-15'),
    status: RequisitionStatus.Closed,
    hiring_manager_id: 'HM-1',
    recruiter_id: 'REC-1',
    business_unit: 'Product',
    headcount_type: HeadcountType.New,
    priority: null,
    target_start_date: null,
    candidate_slate_required: false,
    search_firm_used: false,
    ...overrides,
  };
}

let candSeq = 0;
function makeCandidate(overrides: Partial<Candidate> = {}): Candidate {
  candSeq += 1;
  return {
    candidate_id: `CAND-${candSeq}`,
    name: null,
    req_id: 'REQ-1',
    source: 'Referral',
    applied_at: new Date('2024-01-05'),
    first_contacted_at: null,
    current_stage: 'Screen',
    current_stage_entered_at: new Date('2024-01-10'),
    disposition: CandidateDisposition.Active,
    hired_at: null,
    offer_extended_at: null,
    offer_accepted_at: null,
    ...overrides,
  };
}

let eventSeq = 0;
function makeEvent(overrides: Partial<Event> = {}): Event {
  eventSeq += 1;
  return {
    event_id: `EV-${eventSeq}`,
    candidate_id: 'CAND-1',
    req_id: 'REQ-1',
    event_type: EventType.STAGE_CHANGE,
    from_stage: null,
    to_stage: CanonicalStage.SCREEN,
    actor_user_id: 'REC-1',
    event_at: new Date('2024-01-10'),
    ...overrides,
  } as Event;
}

const profile: RoleProfile = {
  function: ReqFunction.Engineering,
  level: 'L4',
  locationType: LocationType.Remote,
  jobFamily: 'Backend',
};

const build = (reqs: Requisition[], cands: Candidate[], events: Event[]) =>
  buildForecastingBenchmarks(reqs, cands, events, [], [], DEFAULT_CONFIG);

/** Four candidates in SCREEN, none past it → an observed 0% SCREEN conversion. */
function zeroScreenConversionFixture() {
  const req = makeReq();
  const candidates = Array.from({ length: 4 }, (_, i) =>
    makeCandidate({ candidate_id: `S${i}`, current_stage: 'Screen' })
  );
  const events = candidates.map(c =>
    makeEvent({ candidate_id: c.candidate_id, to_stage: CanonicalStage.SCREEN })
  );
  return { req, candidates, events };
}

/** A funnel with a real, non-zero observed conversion at every stage. */
function healthyFunnelFixture() {
  const req = makeReq();
  const reached: Record<string, number> = {
    [CanonicalStage.SCREEN]: 8,
    [CanonicalStage.HM_SCREEN]: 6,
    [CanonicalStage.ONSITE]: 4,
    [CanonicalStage.OFFER]: 3,
    [CanonicalStage.HIRED]: 2,
  };
  const candidates = Array.from({ length: 8 }, (_, i) =>
    makeCandidate({ candidate_id: `H${i}`, current_stage: 'Screen' })
  );
  const events: Event[] = [];
  // Entries on Jan 10, 15, 20, 25 and 30. Starting at 15 put the HIRED entry
  // on "2024-01-35", an invalid date, so no offer stay was ever measured and
  // the 7-day prior hid it.
  let day = 5;
  for (const [stage, count] of Object.entries(reached)) {
    day += 5;
    for (let i = 0; i < count; i++) {
      events.push(
        makeEvent({
          candidate_id: `H${i}`,
          to_stage: stage as CanonicalStage,
          event_at: new Date(`2024-01-${String(day).padStart(2, '0')}`),
        })
      );
    }
  }
  return { req, candidates, events };
}

// ── 1. Empty pipeline ────────────────────────────────────────

describe('generateProbabilisticForecast — nothing to forecast', () => {
  it('combines the same simulation iterations rather than pairing sorted candidate percentiles', async () => {
    const { req, candidates, events } = healthyFunnelFixture();
    const benchmarks = build([req], candidates, events);
    const base = { p10Date: new Date('2024-03-02'), p50Date: new Date('2024-03-11'), p90Date: new Date('2024-03-11'), simulatedDays: [1, 10], confidenceLevel: 'LOW', debug: { iterations: 3, seed: 'test' } };
    (runSimulation as jest.Mock).mockReturnValueOnce({ ...base, iterationDays: [1, null, 10] }).mockReturnValueOnce({ ...base, iterationDays: [10, null, 1] });
    const result = await generateProbabilisticForecast(profile, benchmarks, DEFAULT_CONFIG, [
      makeCandidate({ candidate_id: 'first', current_stage: 'Screen' }),
      makeCandidate({ candidate_id: 'second', current_stage: 'Screen' }),
    ], new Date('2024-03-01'));
    expect(result?.simulatedDays).toEqual([1, 1]);
    expect(runSimulation).toHaveBeenCalledWith(expect.objectContaining({ includeIterationDays: true }), expect.anything());
  });

  it('keeps main-thread and worker results identical for the same inputs and seeds', async () => {
    const { req, candidates, events } = healthyFunnelFixture();
    const benchmarks = build([req], candidates, events);
    const pipeline = [makeCandidate({ candidate_id: 'parity-first', current_stage: 'Screen' }), makeCandidate({ candidate_id: 'parity-second', current_stage: 'Offer' })];
    const start = new Date('2024-03-01');
    const expected = await generateProbabilisticForecast(profile, benchmarks, DEFAULT_CONFIG, pipeline, start);
    class SimulationWorker extends EventTarget {
      postMessage(message: any) {
        const results = message.inputs.map((input: any) => actualEngine.runSimulation(input, message.params));
        this.dispatchEvent(new MessageEvent('message', { data: { id: message.id, results } }));
      }
    }
    const worker = new SimulationWorker();
    (getForecastingWorker as jest.Mock).mockReturnValue(worker);
    try {
      const actual = await generateProbabilisticForecast(profile, benchmarks, DEFAULT_CONFIG, pipeline, start);
      expect(actual).toEqual(expected);
    } finally { worker.dispatchEvent(new Event('error')); }
  });

  it('returns no forecast when the pipeline is empty', async () => {
    const { req, candidates, events } = zeroScreenConversionFixture();
    const benchmarks = build([req], candidates, events);

    const result = await generateProbabilisticForecast(profile, benchmarks, DEFAULT_CONFIG, []);

    // Used to be "today + 1 year" on all three percentiles.
    expect(result).toBeNull();
  });

  it('returns no forecast when every pipeline candidate is already terminal', async () => {
    const { req, candidates, events } = zeroScreenConversionFixture();
    const benchmarks = build([req], candidates, events);

    const terminal = [
      makeCandidate({ current_stage: CanonicalStage.HIRED }),
      makeCandidate({ current_stage: CanonicalStage.REJECTED }),
      makeCandidate({ current_stage: CanonicalStage.WITHDREW }),
    ];

    const result = await generateProbabilisticForecast(
      profile,
      benchmarks,
      DEFAULT_CONFIG,
      terminal
    );

    expect(result).toBeNull();
  });

  it('names the two reasons a forecast has no dates', () => {
    expect(NO_FORECAST_REASON.EMPTY_PIPELINE).toMatch(/nothing to forecast/i);
    expect(NO_FORECAST_REASON.NO_SUCCESSFUL_ITERATION).toMatch(/no iteration/i);
  });
});

// ── 2. No successful iteration ───────────────────────────────

describe('generateProbabilisticForecast — no iteration reaches a hire', () => {
  it('returns no forecast rather than today + 365 days', async () => {
    // Every candidate simulation comes back with zero successful iterations.
    // eslint-disable-next-line @typescript-eslint/no-var-requires, global-require
    const engine = require('../probabilisticEngine');
    engine.runSimulation.mockImplementation(() => ({
      p10Date: new Date('2024-01-01'),
      p50Date: new Date('2024-01-01'),
      p90Date: new Date('2024-01-01'),
      simulatedDays: [],
      confidenceLevel: 'LOW' as const,
      debug: { iterations: 1000, seed: 'no-success' },
    }));

    const { req, candidates, events } = zeroScreenConversionFixture();
    const benchmarks = build([req], candidates, events);

    const result = await generateProbabilisticForecast(
      profile,
      benchmarks,
      DEFAULT_CONFIG,
      [makeCandidate({ current_stage: 'Screen' })],
      new Date('2024-03-01')
    );

    expect(result).toBeNull();
  });

  it('still produces percentile dates when iterations do reach a hire', async () => {
    const { req, candidates, events } = healthyFunnelFixture();
    const benchmarks = build([req], candidates, events);

    const result = await generateProbabilisticForecast(
      profile,
      benchmarks,
      DEFAULT_CONFIG,
      [makeCandidate({ current_stage: 'Screen' })],
      new Date('2024-03-01')
    );

    expect(result).not.toBeNull();
    expect(result?.simulatedDays.length).toBeGreaterThan(0);
    expect(result?.p50Date).toBeInstanceOf(Date);
    expect(Number.isNaN(result!.p50Date.getTime())).toBe(false);
  });
});

// ── 3. A measured 0% prior stays 0% ──────────────────────────

describe('prepareSimulationParameters — priors', () => {
  it('keeps a measured 0% global conversion instead of substituting 50%', () => {
    const { req, candidates, events } = zeroScreenConversionFixture();
    const benchmarks = build([req], candidates, events);

    // Precondition: the global SCREEN rate really is a measured zero.
    expect(benchmarks.global.stageConversionRates[CanonicalStage.SCREEN]).toBe(0);

    const params = prepareSimulationParameters(profile, benchmarks, DEFAULT_CONFIG);

    // `|| 0.5` turned the observed 0 into a 50% prior, which pulled the whole
    // simulated rate up. `??` keeps the measurement.
    expect(params.stageConversionRates[CanonicalStage.SCREEN]).toBe(0);
  });

  it('has no stand-in rate where nothing was measured, and says the stage cannot be simulated', () => {
    const { req, candidates, events } = zeroScreenConversionFixture();
    const benchmarks = build([req], candidates, events);

    const params = prepareSimulationParameters(profile, benchmarks, DEFAULT_CONFIG);

    // Nobody ever entered ONSITE: no 0.4 prior (owner decision D4, 2026-10-21).
    expect(params.stageConversionRates[CanonicalStage.ONSITE]).toBeUndefined();
    expect(params.unmeasuredStages).toContain(CanonicalStage.ONSITE);
  });
});

// ── 4. n is the rate's own denominator ───────────────────────

describe('stage conversion sample sizes', () => {
  it('counts the candidates who entered the stage, not the closed reqs', () => {
    const { req, candidates, events } = zeroScreenConversionFixture();
    const benchmarks = build([req], candidates, events);

    const global = benchmarks.global as CohortBenchmarkWithStageSamples;

    // One closed req, four candidates through SCREEN.
    expect(benchmarks.global.sampleSize).toBe(1);
    expect(global.stageConversionSampleSizes[CanonicalStage.SCREEN]).toBe(4);
    // A stage nobody entered has no denominator, so no observation.
    expect(global.stageConversionSampleSizes[CanonicalStage.ONSITE]).toBe(0);
  });

  it('hands the simulation the rate denominator as the rate sample size', () => {
    const { req, candidates, events } = zeroScreenConversionFixture();
    const benchmarks = build([req], candidates, events);

    const params = prepareSimulationParameters(profile, benchmarks, DEFAULT_CONFIG);

    // Was benchmark.sampleSize (1 closed req) — a different cohort from the
    // four candidates the SCREEN rate was measured over.
    expect(params.sampleSizes[`${CanonicalStage.SCREEN}_rate`]).toBe(4);
    expect(params.sampleSizes[`${CanonicalStage.ONSITE}_rate`]).toBe(0);
  });

  it('keeps duration sample sizes on their own denominator', () => {
    const { req, candidates, events } = zeroScreenConversionFixture();
    const benchmarks = build([req], candidates, events);

    const params = prepareSimulationParameters(profile, benchmarks, DEFAULT_CONFIG);

    // No stage-to-stage moves were recorded, so no observed durations.
    expect(params.sampleSizes[`${CanonicalStage.SCREEN}_duration`]).toBe(0);
  });
});
