/**
 * Monte Carlo truth tests — a simulation that never reaches a hire has no date.
 *
 * Two fabrications are locked out here:
 *
 *   1. `params.stageConversionRates[stage] || 0.5` treated a MEASURED 0% pass
 *      rate as a missing value and simulated it at 50%. A cohort where nobody
 *      has ever cleared SCREEN still produced hires, and the widget rendered a
 *      confident P50 fill date for it.
 *   2. When no iteration reached a hire (or the pipeline was empty), the engine
 *      returned `startDate + 365` as p10/p50/p90. A sentinel dressed as a
 *      forecast. It now returns null, which every caller already handles by
 *      showing NO_FORECAST_REASON.
 */

import {
  runSimulation,
  runPipelineSimulation,
  runCapacityAwareForecast,
  simulateCandidateJourney,
  sampleDuration,
  type SimulationParameters,
  type PipelineCandidate,
} from '../probabilisticEngine';
import { NO_FORECAST_REASON } from '../forecastingService';
import { CanonicalStage } from '../../types/entities';
import {
  ORACLE_GLOBAL_CAPACITY_PRIORS,
  type OracleCapacityProfile,
} from '../../types/capacityTypes';

// forecastingService pulls in the worker loader, which carries `import.meta.url`
// and cannot be parsed by the CJS Jest environment.
jest.mock('../../workers/forecastingWorkerLoader', () => ({
  getForecastingWorker: jest.fn(() => null),
}));

const START = new Date('2026-03-01T00:00:00.000Z');

it('preserves raw iteration alignment on request without changing seeded percentiles', () => {
  const configuration = params({ SCREEN: 0.5, HM_SCREEN: 0.6, ONSITE: 0.7, OFFER: 0.8 });
  const input = { currentStage: CanonicalStage.SCREEN, startDate: START, seed: 'iteration-order', iterations: 100 };
  const normal = runSimulation(input, configuration)!;
  const aligned = runSimulation({ ...input, includeIterationDays: true }, configuration)!;
  expect(normal.iterationDays).toBeUndefined();
  expect(aligned.iterationDays).toHaveLength(100);
  expect(aligned.iterationDays).not.toEqual(aligned.simulatedDays);
  expect(aligned.iterationDays?.filter((day): day is number => day !== null).sort((first, second) => first - second)).toEqual(normal.simulatedDays);
  expect(aligned.p10Date).toEqual(normal.p10Date);
  expect(aligned.p50Date).toEqual(normal.p50Date);
  expect(aligned.p90Date).toEqual(normal.p90Date);
});

function params(rates: Record<string, number>, days = 3): SimulationParameters {
  const stageDurations: SimulationParameters['stageDurations'] = {};
  for (const stage of [
    CanonicalStage.SCREEN,
    CanonicalStage.HM_SCREEN,
    CanonicalStage.ONSITE,
    CanonicalStage.OFFER,
  ]) {
    stageDurations[stage] = { type: 'constant', days };
  }
  return {
    stageConversionRates: rates,
    stageDurations,
    sampleSizes: { SCREEN: 40, HM_SCREEN: 40, ONSITE: 40, OFFER: 40 },
  };
}

const ALL_PASS = {
  [CanonicalStage.SCREEN]: 1,
  [CanonicalStage.HM_SCREEN]: 1,
  [CanonicalStage.ONSITE]: 1,
  [CanonicalStage.OFFER]: 1,
};

const ZERO_SCREEN = { ...ALL_PASS, [CanonicalStage.SCREEN]: 0 };

const pipeline: PipelineCandidate[] = [
  { candidateId: 'c1', currentStage: CanonicalStage.SCREEN },
  { candidateId: 'c2', currentStage: CanonicalStage.SCREEN },
];

// ── A measured 0% pass rate stays 0% ─────────────────────────

describe('a measured 0% stage pass rate produces no hire', () => {
  it('drops every candidate at the 0% stage instead of passing half of them', () => {
    // rng() === 0 is the worst case: `rng() > passRate` is false at passRate 0,
    // so the old dice roll would have ADVANCED the candidate.
    const alwaysZero = (() => 0) as unknown as Parameters<typeof simulateCandidateJourney>[2];
    const journey = simulateCandidateJourney(
      CanonicalStage.SCREEN,
      params(ZERO_SCREEN),
      alwaysZero
    );
    expect(journey).toBeNull();
  });

  it('returns no forecast from runSimulation', () => {
    const result = runSimulation(
      { currentStage: CanonicalStage.SCREEN, startDate: START, seed: 'zero', iterations: 200 },
      params(ZERO_SCREEN)
    );
    expect(result).toBeNull();
  });

  it('returns no forecast from runPipelineSimulation', () => {
    expect(
      runPipelineSimulation(pipeline, params(ZERO_SCREEN), START, 'zero', 200)
    ).toBeNull();
  });

  it('still forecasts when the same stage has a real, non-zero rate', () => {
    const result = runPipelineSimulation(pipeline, params(ALL_PASS), START, 'ok', 200);
    expect(result).not.toBeNull();
    expect(result!.simulatedDays.length).toBeGreaterThan(0);
  });

  it('falls back to the prior only when the rate is absent, not when it is 0', () => {
    // No SCREEN key at all → the 0.5 prior applies and hires still happen.
    const noKey = { ...ALL_PASS } as Record<string, number>;
    delete noKey[CanonicalStage.SCREEN];
    expect(runPipelineSimulation(pipeline, params(noKey), START, 'prior', 400)).not.toBeNull();
  });
});

// ── No +365 sentinel dates ───────────────────────────────────

describe('no fabricated "+365 days" forecast', () => {
  const oneYearOut = new Date(START);
  oneYearOut.setDate(oneYearOut.getDate() + 365);

  it('returns null for an empty pipeline rather than a date a year out', () => {
    const result = runPipelineSimulation([], params(ALL_PASS), START, 'empty', 200);
    expect(result).toBeNull();
  });

  it('returns null when every candidate is already terminal', () => {
    const terminal: PipelineCandidate[] = [
      { candidateId: 'c1', currentStage: CanonicalStage.HIRED },
      { candidateId: 'c2', currentStage: CanonicalStage.REJECTED },
      { candidateId: 'c3', currentStage: CanonicalStage.WITHDREW },
    ];
    expect(runPipelineSimulation(terminal, params(ALL_PASS), START, 't', 200)).toBeNull();
  });

  it('never emits p10/p50/p90 equal to startDate + 365', () => {
    for (const seed of ['a', 'b', 'c']) {
      const result = runPipelineSimulation(pipeline, params(ZERO_SCREEN), START, seed, 200);
      expect(result).toBeNull();
    }
    const good = runPipelineSimulation(pipeline, params(ALL_PASS), START, 'good', 200)!;
    expect(good.p50Date.getTime()).not.toBe(oneYearOut.getTime());
    expect(good.p90Date.getTime()).not.toBe(oneYearOut.getTime());
  });

  it('the UI has a reason string to render in place of the missing dates', () => {
    expect(NO_FORECAST_REASON.NO_SUCCESSFUL_ITERATION).toMatch(/no iteration/i);
    expect(NO_FORECAST_REASON.EMPTY_PIPELINE).toMatch(/nothing to forecast/i);
  });
});

// ── Capacity-aware forecast inherits the same rule ────────────

describe('runCapacityAwareForecast', () => {
  const profile: OracleCapacityProfile = {
    recruiter: null,
    hm: null,
    cohort_defaults: ORACLE_GLOBAL_CAPACITY_PRIORS,
    overall_confidence: 'LOW',
    confidence_reasons: [],
    used_cohort_fallback: true,
  };

  it('returns no forecast when the pipeline simulation reaches no hire', () => {
    expect(
      runCapacityAwareForecast(pipeline, {}, params(ZERO_SCREEN), profile, START, 'cap', 200)
    ).toBeNull();
  });

  it('still returns a comparison when hires do occur', () => {
    const result = runCapacityAwareForecast(
      pipeline, {}, params(ALL_PASS), profile, START, 'cap', 200
    );
    expect(result).not.toBeNull();
    expect(result!.pipeline_only.p50_date).toBeInstanceOf(Date);
  });
});

// ── A measured 0-day duration is a measurement, not a gap ─────

describe('sampleDuration', () => {
  const rng = (() => 0.5) as unknown as Parameters<typeof sampleDuration>[1];

  it('keeps a measured 0-day constant stage at 0 (`??`, not `||`)', () => {
    expect(sampleDuration({ type: 'constant', days: 0 }, rng)).toBe(0);
  });

  it('uses the 7-day stand-in only when no distribution was measured', () => {
    expect(sampleDuration(undefined, rng)).toBe(7);
    expect(sampleDuration({ type: 'constant' }, rng)).toBe(7);
  });
});
