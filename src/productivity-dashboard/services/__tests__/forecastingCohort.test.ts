// getCohortBenchmark: the cohort ladder (owner decisions D1/D2, 2026-10-21).
//
// The narrowest cohort with at least MIN_COHORT_HIRES measured hires wins,
// widening function × level × job family → function × level → function × job
// family → function → job family → location type → level → every role (job
// family narrows within a function, owner decision 2026-10-22). The gate counts hires (ttfSampleSize), never closed reqs.

import { getCohortBenchmark, cohortKeyOf, MIN_COHORT_HIRES, patchProfileCohorts, riskTTFBenchmarks } from '../forecastingService';
import type { ForecastingBenchmarks, CohortBenchmark, RoleProfile, CohortTier } from '../../types/forecastingTypes';

jest.mock('../../workers/forecastingWorkerLoader', () => ({ getForecastingWorker: jest.fn(() => null) }));

function makeBenchmark(cohortKey: string, hires: number, closedReqs = 50): CohortBenchmark {
  return {
    cohortKey,
    medianTTF: 45,
    p25TTF: 30,
    p75TTF: 60,
    sampleSize: closedReqs,
    ttfSampleSize: hires,
    medianPipelineDepth: 20,
    stageConversionRates: {},
    sourceHireRates: {},
    sourceTTF: {},
    stageDurations: [],
  };
}

function buildBenchmarks(hires: { pair?: number; fn?: number; family?: number; location?: number; level?: number } = {}): ForecastingBenchmarks {
  const { pair = 0, fn = 0, family = 0, location = 0, level = 0 } = hires;
  return {
    global: makeBenchmark('global', 100),
    byCohort: pair > 0 ? { [cohortKeyOf('Engineering', 'IC4')]: makeBenchmark('cohort:Engineering|IC4', pair) } : {},
    byFunction: fn > 0 ? { Engineering: makeBenchmark('function:Engineering', fn) } : {},
    byJobFamily: family > 0 ? { Backend: makeBenchmark('family:Backend', family) } : {},
    byLocationType: location > 0 ? { Remote: makeBenchmark('location:Remote', location) } : {},
    byLevel: level > 0 ? { IC4: makeBenchmark('level:IC4', level) } : {},
    byHM: {},
  };
}

const ROLE: RoleProfile = { function: 'Engineering', level: 'IC4', locationType: 'Remote', jobFamily: 'Backend' };

describe('getCohortBenchmark ladder', () => {
  test('function × level wins when it has enough hires', () => {
    const r = getCohortBenchmark(ROLE, buildBenchmarks({ pair: 5, fn: 40, family: 40, location: 40, level: 40 }));
    expect(r.tier).toBe('functionLevel');
    expect(r.benchmark.cohortKey).toBe('cohort:Engineering|IC4');
    expect(r.cohortDescription).toBe('similar Engineering IC4 roles');
  });

  test('widens in order: function, job family, location type, level, every role', () => {
    const cases: Array<[Parameters<typeof buildBenchmarks>[0], CohortTier]> = [
      [{ pair: 4, fn: 5, family: 9, location: 9, level: 9 }, 'function'],
      [{ pair: 4, fn: 4, family: 5, location: 9, level: 9 }, 'jobFamily'],
      [{ fn: 4, family: 4, location: 5, level: 9 }, 'location'],
      [{ fn: 4, family: 4, location: 4, level: 5 }, 'level'],
      [{ pair: 4, fn: 4, family: 4, location: 4, level: 4 }, 'global'],
    ];
    for (const [hires, tier] of cases) expect(getCohortBenchmark(ROLE, buildBenchmarks(hires)).tier).toBe(tier);
  });

  test('the gate counts measured hires, not closed reqs', () => {
    const benchmarks = buildBenchmarks({ fn: 40 });
    benchmarks.byCohort[cohortKeyOf('Engineering', 'IC4')] = makeBenchmark('cohort:Engineering|IC4', MIN_COHORT_HIRES - 1, 200);
    expect(getCohortBenchmark(ROLE, benchmarks).tier).toBe('function');
  });

  test('a benchmark without ttfSampleSize falls back to its closed-req count', () => {
    const benchmarks = buildBenchmarks();
    const old = makeBenchmark('function:Engineering', 0, 6);
    delete old.ttfSampleSize;
    benchmarks.byFunction.Engineering = old;
    expect(getCohortBenchmark(ROLE, benchmarks).tier).toBe('function');
  });

  test('empty profile fields skip their rungs', () => {
    const r = getCohortBenchmark({ function: 'Engineering', level: '', locationType: '', jobFamily: '' }, buildBenchmarks({ pair: 9, level: 9 }));
    expect(r.tier).toBe('global');
  });

  test('a stage the chosen cohort never measured is borrowed from the next wider cohort, named, without changing the shared object', () => {
    const benchmarks = buildBenchmarks({ pair: 6, fn: 40 });
    const pair = benchmarks.byCohort[cohortKeyOf('Engineering', 'IC4')];
    pair.stageConversionRates = { SCREEN: 0.5 };
    pair.stageDurations = [{ stage: 'SCREEN', medianDays: 4, p25Days: 2, p75Days: 6, sampleSize: 9 }];
    benchmarks.byFunction.Engineering.stageConversionRates = { SCREEN: 0.3, ONSITE: 0.4 };
    benchmarks.byFunction.Engineering.stageDurations = [{ stage: 'ONSITE', medianDays: 8, p25Days: 5, p75Days: 12, sampleSize: 20 }];
    benchmarks.global.stageConversionRates = { HM_SCREEN: 0.6, ONSITE: 0.2, OFFER: 0.7 };

    const r = getCohortBenchmark(ROLE, benchmarks);
    expect(r.tier).toBe('functionLevel');
    expect(r.benchmark.stageConversionRates).toEqual({ SCREEN: 0.5, ONSITE: 0.4, HM_SCREEN: 0.6, OFFER: 0.7 });
    expect(r.benchmark.borrowedFrom).toEqual({
      ONSITE_rate: 'similar Engineering roles',
      HM_SCREEN_rate: 'all roles (global average)',
      OFFER_rate: 'all roles (global average)',
      ONSITE_duration: 'similar Engineering roles',
    });
    expect(r.benchmark.stageDurations.find(d => d.stage === 'ONSITE')?.medianDays).toBe(8);
    expect(pair.stageConversionRates).toEqual({ SCREEN: 0.5 });
    expect(pair.borrowedFrom).toBeUndefined();
  });

  test('nothing missing returns the cohort itself', () => {
    const benchmarks = buildBenchmarks({ fn: 40 });
    const fn = benchmarks.byFunction.Engineering;
    fn.stageConversionRates = { SCREEN: 0.5, HM_SCREEN: 0.5, ONSITE: 0.5, OFFER: 0.5 };
    fn.stageDurations = ['SCREEN', 'HM_SCREEN', 'ONSITE', 'OFFER'].map(stage => ({ stage, medianDays: 3, p25Days: 2, p75Days: 5, sampleSize: 4 }));
    expect(getCohortBenchmark(ROLE, benchmarks).benchmark).toBe(fn);
  });
});

describe('job family narrows within a function, as level does', () => {
  const withFamily = (hires: { trio?: number; pair?: number; fnFam?: number; fn?: number }) => ({
    ...buildBenchmarks({ pair: hires.pair ?? 0, fn: hires.fn ?? 0 }),
    byCohortFamily: hires.trio ? { [cohortKeyOf('Engineering', 'IC4', 'Backend')]: makeBenchmark('cohort-family:Engineering|IC4|Backend', hires.trio) } : {},
    byFunctionFamily: hires.fnFam ? { [cohortKeyOf('Engineering', '', 'Backend')]: makeBenchmark('function-family:Engineering||Backend', hires.fnFam) } : {},
  });

  test('function × level × job family comes first, then function × level, then function × job family', () => {
    expect(getCohortBenchmark(ROLE, withFamily({ trio: 5, pair: 9, fnFam: 9, fn: 9 })).tier).toBe('functionLevelFamily');
    expect(getCohortBenchmark(ROLE, withFamily({ trio: 4, pair: 5, fnFam: 9, fn: 9 })).tier).toBe('functionLevel');
    expect(getCohortBenchmark(ROLE, withFamily({ trio: 4, pair: 4, fnFam: 5, fn: 9 })).tier).toBe('functionFamily');
    expect(getCohortBenchmark(ROLE, withFamily({ trio: 4, pair: 4, fnFam: 4, fn: 5 })).tier).toBe('function');
    expect(getCohortBenchmark(ROLE, withFamily({ trio: 5 })).cohortDescription).toBe('similar Engineering IC4 Backend roles');
  });

  test('no job family on the role: the family rungs are skipped', () => {
    const r = getCohortBenchmark({ ...ROLE, jobFamily: '' }, withFamily({ trio: 9, pair: 5, fnFam: 9, fn: 9 }));
    expect(r.tier).toBe('functionLevel');
  });

  test('benchmarks without the family maps (older passes) still resolve', () => {
    expect(getCohortBenchmark(ROLE, buildBenchmarks({ pair: 5 })).tier).toBe('functionLevel');
  });
});

describe('office narrows within function × level, never in place of level (owner order B)', () => {
  const OFFICE_ROLE: RoleProfile = { ...ROLE, office: 'Lakeside, OR' };
  const withOffice = (hires: { flfo?: number; flo?: number; fo?: number; pair?: number; fn?: number }) => ({
    ...buildBenchmarks({ pair: hires.pair ?? 0, fn: hires.fn ?? 0 }),
    byCohortFamilyOffice: hires.flfo ? { 'Engineering|IC4|Backend|Lakeside, OR': makeBenchmark('cfo', hires.flfo) } : {},
    byCohortOffice: hires.flo ? { 'Engineering|IC4|Lakeside, OR': makeBenchmark('co', hires.flo) } : {},
    byFunctionOffice: hires.fo ? { 'Engineering|Lakeside, OR': makeBenchmark('fo', hires.fo) } : {},
  });

  test('function × level × job family × office, function × level × office, then function × level, then function × office', () => {
    expect(getCohortBenchmark(OFFICE_ROLE, withOffice({ flfo: 5, flo: 9, fo: 9, pair: 9 })).tier).toBe('functionLevelFamilyOffice');
    expect(getCohortBenchmark(OFFICE_ROLE, withOffice({ flfo: 4, flo: 5, fo: 9, pair: 9 })).tier).toBe('functionLevelOffice');
    expect(getCohortBenchmark(OFFICE_ROLE, withOffice({ flfo: 4, flo: 4, fo: 9, pair: 5 })).tier).toBe('functionLevel');
    expect(getCohortBenchmark(OFFICE_ROLE, withOffice({ flfo: 4, flo: 4, fo: 5, pair: 4 })).tier).toBe('functionOffice');
    expect(getCohortBenchmark(OFFICE_ROLE, withOffice({ fo: 5 })).cohortDescription).toBe('similar Engineering roles in Lakeside, OR');
  });


  test('no office on the role: the office rungs are skipped', () => {
    expect(getCohortBenchmark(ROLE, withOffice({ flfo: 9, flo: 9, fo: 9, pair: 5 })).tier).toBe('functionLevel');
  });
  test('what-if edits reach whichever rung the plan lands on, without changing the shared benchmarks', () => {
    const benchmarks = withOffice({ flfo: 5, flo: 5, fo: 5, pair: 5, fn: 5 });
    const patched = patchProfileCohorts(benchmarks, OFFICE_ROLE, b => ({ ...b, medianTTF: 99 }));
    expect(getCohortBenchmark(OFFICE_ROLE, patched).benchmark.medianTTF).toBe(99);
    expect(patched.byCohort[cohortKeyOf('Engineering', 'IC4')].medianTTF).toBe(99);
    expect(patched.byFunctionOffice?.['Engineering|Lakeside, OR'].medianTTF).toBe(99);
    expect(patched.global.medianTTF).toBe(99);
    expect(getCohortBenchmark(OFFICE_ROLE, benchmarks).benchmark.medianTTF).toBe(45);
    expect(benchmarks.byCohort[cohortKeyOf('Engineering', 'IC4')].medianTTF).toBe(45);
  });

});

describe('riskTTFBenchmarks: the time to fill the risk model holds a role to', () => {
  const req = (req_id: string, status = 'Open') => ({ req_id, status, function: 'Engineering', level: 'IC4', location_type: 'Remote', job_family: 'Backend' }) as any;

  test('each open role gets its cohort\'s median, and the global median is the fallback', () => {
    const benchmarks = buildBenchmarks({ pair: 6 });
    benchmarks.byCohort[cohortKeyOf('Engineering', 'IC4')].medianTTF = 30;
    const { byReq, fallbackTTF } = riskTTFBenchmarks([req('R1'), req('R2', 'Closed')], benchmarks);
    expect([...byReq]).toEqual([['R1', 30]]);
    expect(fallbackTTF).toBe(45);
  });

  test('below MIN_COHORT_HIRES measured hires nothing is measured, even at the ladder\'s bottom rung', () => {
    const benchmarks = buildBenchmarks();
    benchmarks.global = makeBenchmark('global', MIN_COHORT_HIRES - 1);
    const { byReq, fallbackTTF } = riskTTFBenchmarks([req('R1')], benchmarks);
    expect(byReq.size).toBe(0);
    expect(fallbackTTF).toBeNull();
  });
});
