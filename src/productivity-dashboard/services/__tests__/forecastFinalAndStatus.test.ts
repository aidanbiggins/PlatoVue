// Plan -> Forecasting rules from the 2026-10 app review:
//   1. A req open as long as its median time to fill is never "On track".
//   2. Candidates sitting AT Final are simulated (they used to be dropped as
//      "already out"), with a FINAL -> OFFER rate and FINAL stay derived from
//      the cohort's own history.
//
// The worker loader is mocked: it carries `import.meta.url`, which the CJS Jest
// environment cannot parse.

import {
  buildForecastingBenchmarks,
  prepareSimulationParameters,
  getHealthStatus,
} from '../forecastingService';
import { runSimulation, runPipelineSimulation } from '../probabilisticEngine';
import type { SimulationParameters } from '../probabilisticEngine';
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
import type { Candidate, Event, Requisition } from '../../types/entities';

jest.mock('../../workers/forecastingWorkerLoader', () => ({
  getForecastingWorker: jest.fn(() => null),
}));

describe('getHealthStatus — the one forecast status rule', () => {
  it('keeps the score bands when the req is under its median time to fill', () => {
    expect(getHealthStatus(85, 0.4)).toBe('on-track');
    expect(getHealthStatus(70, 0.99)).toBe('on-track');
    expect(getHealthStatus(69, 0.5)).toBe('at-risk');
    expect(getHealthStatus(39, 0.5)).toBe('off-track');
  });

  it('never calls a req On track once it is past its median time to fill', () => {
    expect(getHealthStatus(95, 1.4)).toBe('at-risk');
    expect(getHealthStatus(70, 2)).toBe('at-risk');
  });

  it('treats a req at exactly its median as past it, the same line as the Past median chip', () => {
    expect(getHealthStatus(90, 1)).toBe('at-risk');
  });

  it('only softens On track: a low score past the median stays as bad as it was', () => {
    expect(getHealthStatus(55, 1.5)).toBe('at-risk');
    expect(getHealthStatus(20, 1.5)).toBe('off-track');
  });

  it('applies no override when pace is unknown (no opened date)', () => {
    expect(getHealthStatus(80, null)).toBe('on-track');
    expect(getHealthStatus(80)).toBe('on-track');
  });
});

const PARAMS: SimulationParameters = {
  stageConversionRates: {
    [CanonicalStage.SCREEN]: 1,
    [CanonicalStage.HM_SCREEN]: 1,
    [CanonicalStage.ONSITE]: 1,
    [CanonicalStage.FINAL]: 1,
    [CanonicalStage.OFFER]: 1,
  },
  stageDurations: {
    [CanonicalStage.SCREEN]: { type: 'constant', days: 100 },
    [CanonicalStage.HM_SCREEN]: { type: 'constant', days: 100 },
    [CanonicalStage.ONSITE]: { type: 'constant', days: 100 },
    [CanonicalStage.FINAL]: { type: 'constant', days: 3 },
    [CanonicalStage.OFFER]: { type: 'constant', days: 2 },
  },
  sampleSizes: {},
};

describe('simulation — candidates at Final', () => {
  const start = new Date('2026-01-01');

  it('simulates a candidate at Final instead of dropping them as already out', () => {
    const result = runSimulation({ currentStage: CanonicalStage.FINAL, startDate: start, iterations: 20, seed: 's' }, PARAMS);
    expect(result).not.toBeNull();
    // FINAL (3d) then OFFER (2d); the earlier stages are not walked again.
    expect(result!.simulatedDays.every(d => d === 5)).toBe(true);
  });

  it('puts a Final candidate in the pipeline simulation', () => {
    const result = runPipelineSimulation(
      [{ candidateId: 'c1', currentStage: CanonicalStage.FINAL }], PARAMS, start, 'seed', 20
    );
    expect(result).not.toBeNull();
  });

  it('honours a measured 0% FINAL pass rate', () => {
    const params = { ...PARAMS, stageConversionRates: { ...PARAMS.stageConversionRates, [CanonicalStage.FINAL]: 0 } };
    expect(runSimulation({ currentStage: CanonicalStage.FINAL, startDate: start, iterations: 20, seed: 's' }, params)).toBeNull();
  });

  it('does not route candidates who start earlier through FINAL', () => {
    const result = runSimulation({ currentStage: CanonicalStage.ONSITE, startDate: start, iterations: 5, seed: 's' }, PARAMS);
    // ONSITE (100d) + OFFER (2d): ONSITE's rate already measures ONSITE -> OFFER.
    expect(result!.simulatedDays.every(d => d === 102)).toBe(true);
  });
});

// ── Benchmarks derive FINAL from the cohort's own history ───────────

function req(): Requisition {
  return {
    req_id: 'REQ-1', req_title: 'Software Engineer', function: ReqFunction.Engineering, job_family: 'Backend', level: 'L4',
    location_type: LocationType.Remote, location_region: LocationRegion.AMER, location_city: null, comp_band_min: null,
    comp_band_max: null, opened_at: new Date('2024-01-01'), closed_at: new Date('2024-03-01'), status: RequisitionStatus.Closed,
    hiring_manager_id: 'HM-1', recruiter_id: 'REC-1', business_unit: 'Product', headcount_type: HeadcountType.New, priority: null,
    target_start_date: null, candidate_slate_required: false, search_firm_used: false,
  } as Requisition;
}
function cand(id: string): Candidate {
  return {
    candidate_id: id, name: null, req_id: 'REQ-1', source: 'Referral', applied_at: new Date('2024-01-05'), first_contacted_at: null,
    current_stage: 'Screen', current_stage_entered_at: new Date('2024-01-10'), disposition: CandidateDisposition.Rejected,
    hired_at: null, offer_extended_at: null, offer_accepted_at: null,
  } as Candidate;
}
let seq = 0;
function ev(candidateId: string, to: CanonicalStage, at: string): Event {
  seq += 1;
  return {
    event_id: `E${seq}`, candidate_id: candidateId, req_id: 'REQ-1', event_type: EventType.STAGE_CHANGE, from_stage: null,
    to_stage: to, actor_user_id: 'REC-1', event_at: new Date(at),
  } as Event;
}

const profile = { function: ReqFunction.Engineering, level: 'L4', locationType: LocationType.Remote, jobFamily: 'Backend' } as any;

describe('benchmarks — FINAL -> OFFER from history', () => {
  // Four candidates reach FINAL; three of them reach OFFER. One more reaches
  // OFFER without ever being at FINAL (a tenant path that skips it).
  const ids = ['a', 'b', 'c', 'd', 'e'];
  const events: Event[] = [
    ...ids.map(id => ev(id, CanonicalStage.SCREEN, '2024-01-10')),
    ...['a', 'b', 'c', 'd'].map(id => ev(id, CanonicalStage.FINAL, '2024-01-20')),
    ...['a', 'b', 'c', 'e'].map(id => ev(id, CanonicalStage.OFFER, '2024-01-25')),
  ];
  const benchmarks = buildForecastingBenchmarks([req()], ids.map(cand), events, [], [], DEFAULT_CONFIG);

  it('derives the rate per candidate who reached FINAL, so skipping candidates do not inflate it', () => {
    const final = benchmarks.global.finalStage!;
    expect(final.sampleSize).toBe(4);
    expect(final.passRate).toBeCloseTo(0.75, 5);
    expect([...final.sampleIds].sort()).toEqual(['a', 'b', 'c', 'd']);
  });

  it('keeps FINAL out of the funnel stages, and so out of the On-Track plan inputs', () => {
    // Only measured links carry a rate (no priors): SCREEN had entrants; FINAL is never a funnel link.
    expect(Object.keys(benchmarks.global.stageConversionRates)).not.toContain(CanonicalStage.FINAL);
    expect(benchmarks.global.stageConversionRates[CanonicalStage.SCREEN]).toBeDefined();
    expect(benchmarks.global.stageDurations.map(s => s.stage)).not.toContain(CanonicalStage.FINAL);
  });

  it('hands the simulation a FINAL rate and its sample', () => {
    const params = prepareSimulationParameters(profile, benchmarks, DEFAULT_CONFIG);
    // Observed 0.75 shrunk toward the global 0.75: unchanged.
    expect(params.stageConversionRates[CanonicalStage.FINAL]).toBeCloseTo(0.75, 5);
    expect(params.sampleSizes[`${CanonicalStage.FINAL}_rate`]).toBe(4);
    expect(params.stageDurations[CanonicalStage.FINAL]).toBeDefined();
  });

  it('adds nothing when no one in the data reached FINAL', () => {
    const none = buildForecastingBenchmarks(
      [req()], ids.map(cand), events.filter(e => e.to_stage !== CanonicalStage.FINAL), [], [], DEFAULT_CONFIG
    );
    expect(none.global.finalStage).toBeUndefined();
    const params = prepareSimulationParameters(profile, none, DEFAULT_CONFIG);
    expect(params.stageConversionRates[CanonicalStage.FINAL]).toBeUndefined();
    expect(params.sampleSizes[`${CanonicalStage.FINAL}_rate`]).toBeUndefined();
  });
});
