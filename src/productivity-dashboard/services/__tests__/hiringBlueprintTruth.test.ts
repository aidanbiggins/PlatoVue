import { buildForecastingBenchmarks, generateRoleForecast, recommendSourceMix, predictTimeToFill, calculatePipelineRequirements } from '../forecastingService';
import { DEFAULT_CONFIG } from '../../types/config';
import type { ForecastingBenchmarks, RoleProfile, Requisition, Candidate } from '../../types';

jest.mock('../../workers/forecastingWorkerLoader', () => ({ getForecastingWorker: jest.fn(() => null) }));

const profile: RoleProfile = { function: 'Engineering', level: 'IC1', locationType: 'Remote', jobFamily: 'Software' };
const benchmarks = (): ForecastingBenchmarks => ({
  byCohort: {}, byFunction: {}, byLevel: {}, byLocationType: {}, byJobFamily: {}, byHM: {},
  global: { cohortKey: 'global', medianTTF: 30, p25TTF: 20, p75TTF: 45, sampleSize: 25, ttfSampleSize: 25, medianPipelineDepth: 12, stageConversionRates: {}, sourceHireRates: {}, sourceTTF: {}, stageDurations: [] },
});

it('does not fabricate source performance when measured source history is absent', () => {
  const result = recommendSourceMix(profile, benchmarks());
  expect(result.recommendations).toEqual([]);
  expect(result.topRecommendation).toBe('');
  expect(result.insights[0]).toMatch(/Not enough measured/);
});

it('does not turn missing source timing into a made-up 45-day historical result', () => {
  const history = benchmarks();
  history.global.sourceHireRates = { Missing: 0.2, Measured: 0.1, Zero: 0, Tiny: 0.9 };
  history.global.sourceTTF = { Measured: 0, Zero: 40, Tiny: 20 };
  history.global.sourceSampleSizes = { Missing: 100, Measured: 100, Zero: 100, Tiny: 1 };
  expect(recommendSourceMix(profile, history).recommendations).toEqual([
    expect.objectContaining({ source: 'Measured', historicalTTF: 0, historicalHireRate: 0.1, targetPercentage: 100 }),
  ]);
});

it('reuses the existing benchmark package without rescanning the raw dataset or changing the planning mathematics', () => {
  const history = benchmarks();
  const requisitions = new Proxy([] as Requisition[], { get() { throw new Error('Raw history must not be scanned'); } });
  const forecast = generateRoleForecast(profile, requisitions, [], [], [], [], DEFAULT_CONFIG, history);
  expect(forecast.ttfPrediction).toEqual(predictTimeToFill(profile, history, [], DEFAULT_CONFIG));
  expect(forecast.pipelineRequirements).toEqual(calculatePipelineRequirements(profile, history));
});

it('keeps unmeasurable source timing absent in the benchmark builder and retains real same-day hires', () => {
  const requisition = { req_id: 'role', function: 'Engineering', level: 'IC1', location_type: 'Remote', job_family: 'Software', status: 'Closed', opened_at: new Date(2026, 7, 1), closed_at: new Date(2026, 8, 1) } as Requisition;
  const hire = { candidate_id: 'hire', req_id: 'role', source: 'Referral', disposition: 'Hired', current_stage: 'HIRED', hired_at: new Date(2026, 8, 1), applied_at: null } as unknown as Candidate;
  const missing = buildForecastingBenchmarks([requisition], [hire], [], [], [], DEFAULT_CONFIG);
  expect(missing.global.sourceHireRates.Referral).toBe(1);
  expect(missing.global.sourceTTF.Referral).toBeUndefined();
  expect('Referral' in missing.global.sourceTTF).toBe(false);
  const measured = buildForecastingBenchmarks([requisition], [{ ...hire, applied_at: hire.hired_at! }], [], [], [], DEFAULT_CONFIG);
  expect(measured.global.sourceTTF.Referral).toBe(0);
});
