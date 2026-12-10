/**
 * calculatePipelineRequirements — a target nobody has ever hit is not a number.
 *
 * The backward maths divides by the observed stage pass rate.
 * `stageConversionRates[stage] || 0.5` treated a MEASURED 0% rate as missing
 * and used 50%, so a stage nobody has ever cleared produced a tidy, achievable
 * candidate target. Switching to `??` keeps the 0 — and `n / 0` is Infinity,
 * which is not a target either. The requirement is now null: "not achievable at
 * the observed pass rate", rendered '—'.
 */

import { calculatePipelineRequirements } from '../forecastingService';
import { CanonicalStage } from '../../types/entities';
import type {
  CohortBenchmark,
  ForecastingBenchmarks,
  RoleProfile,
} from '../../types/forecastingTypes';

jest.mock('../../workers/forecastingWorkerLoader', () => ({
  getForecastingWorker: jest.fn(() => null),
}));

const profile: RoleProfile = {
  function: 'Engineering',
  level: 'IC4',
  locationType: 'Remote',
  jobFamily: 'Backend',
};

function benchmarks(rates: Record<string, number>): ForecastingBenchmarks {
  const global: CohortBenchmark = {
    cohortKey: 'global',
    medianTTF: 45,
    p25TTF: 30,
    p75TTF: 60,
    sampleSize: 25,
    medianPipelineDepth: 20,
    stageConversionRates: rates,
    sourceHireRates: {},
    sourceTTF: {},
    stageDurations: [],
  };
  return {
    byFunction: {},
    byLevel: {},
    byLocationType: {},
    byJobFamily: {},
    byCohort: {},
    byHM: {},
    global,
  };
}

const HEALTHY = {
  [CanonicalStage.SCREEN]: 0.5,
  [CanonicalStage.HM_SCREEN]: 0.5,
  [CanonicalStage.ONSITE]: 0.5,
  [CanonicalStage.OFFER]: 0.5,
};

const byStage = (r: ReturnType<typeof calculatePipelineRequirements>, stage: string) =>
  r.byStage.find(s => s.stage === stage);

describe('calculatePipelineRequirements', () => {
  it('sizes the funnel backwards from one hire when every rate is measured', () => {
    const result = calculatePipelineRequirements(profile, benchmarks(HEALTHY));
    expect(byStage(result, 'Offer')?.candidatesNeeded).toBe(2);
    expect(byStage(result, 'Onsite')?.candidatesNeeded).toBe(4);
    expect(byStage(result, 'HM Screen')?.candidatesNeeded).toBe(8);
    expect(byStage(result, 'Screen')?.candidatesNeeded).toBe(16);
    expect(result.totalCandidatesNeeded).toBe(16);
  });

  it('reports no target for a stage with a measured 0% pass rate', () => {
    const result = calculatePipelineRequirements(
      profile,
      benchmarks({ ...HEALTHY, [CanonicalStage.ONSITE]: 0 })
    );
    // Offer is below the 0% stage and still sizeable.
    expect(byStage(result, 'Offer')?.candidatesNeeded).toBe(2);
    // Onsite itself and everything above it cannot be met at that rate.
    expect(byStage(result, 'Onsite')?.candidatesNeeded).toBeNull();
    expect(byStage(result, 'HM Screen')?.candidatesNeeded).toBeNull();
    expect(byStage(result, 'Screen')?.candidatesNeeded).toBeNull();
    expect(result.totalCandidatesNeeded).toBeNull();
  });

  it('never reports Infinity or a coerced 50% stand-in for a 0% rate', () => {
    const result = calculatePipelineRequirements(
      profile,
      benchmarks({ ...HEALTHY, [CanonicalStage.SCREEN]: 0 })
    );
    const screen = byStage(result, 'Screen');
    expect(screen?.candidatesNeeded).toBeNull();
    // The rate reported alongside the requirement is the measured one, not 0.5.
    expect(screen?.conversionRateUsed).toBe(0);
    for (const s of result.byStage) {
      expect(s.candidatesNeeded === null || Number.isFinite(s.candidatesNeeded)).toBe(true);
    }
  });

  it('says why there is no target, so the UI can explain the dash', () => {
    const result = calculatePipelineRequirements(
      profile,
      benchmarks({ ...HEALTHY, [CanonicalStage.SCREEN]: 0 })
    );
    expect(result.assumptions.some(a => /0% observed pass rate/i.test(a))).toBe(true);
  });

  it('has no target from a stage with no measured rate up, and says why (no 0.5 prior)', () => {
    const noOnsite: Record<string, number> = { ...HEALTHY };
    delete noOnsite[CanonicalStage.ONSITE];
    const result = calculatePipelineRequirements(profile, benchmarks(noOnsite));
    expect(byStage(result, 'Onsite')?.conversionRateUsed).toBeNull();
    expect(byStage(result, 'Onsite')?.candidatesNeeded).toBeNull();
    expect(byStage(result, 'Offer')?.candidatesNeeded).not.toBeNull();
    expect(result.totalCandidatesNeeded).toBeNull();
    expect(result.assumptions.some(a => /No pass rate is measured for Onsite/.test(a))).toBe(true);
  });
});
