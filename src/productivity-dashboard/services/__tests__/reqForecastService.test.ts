// Plan Phase 2: every open req's forecast, computed once in the benchmarks
// Worker. The pass must give a req the SAME numbers the other screens show:
//  - its ETA is the On-track plan's ETA (one date on both pages);
//  - its Monte Carlo is the req drawer's Fill forecast (same inputs, same seed);
//  - "today" is the data date it is given, never the wall clock;
//  - rejected and withdrawn candidates are never simulated.
import { DEFAULT_CONFIG } from '../../types/config';
import { CandidateDisposition, CanonicalStage, type Candidate, type Requisition } from '../../types/entities';
import type { ForecastingBenchmarks } from '../../types/forecastingTypes';
import {
  forecastReq,
  forecastReqs,
  isForecastPipelineCandidate,
  oracleForecastSeed,
  ORACLE_ITERATIONS,
  reqForecastChunks,
  roleProfileForReq,
  toForecastStage,
} from '../reqForecastService';
import { activePipelineByStage, computeOnTrackPlan } from '../onTrackPlanService';
import { prepareSimulationParameters } from '../forecastingService';
import { runPipelineSimulation } from '../probabilisticEngine';

jest.mock('../../workers/forecastingWorkerLoader', () => ({ getForecastingWorker: jest.fn(() => null), resetForecastingWorker: jest.fn() }));

const benchmark = {
  cohortKey: 'global',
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
const benchmarks = {
  byFunction: {}, byLevel: {}, byLocationType: {}, byJobFamily: {}, byCohort: {}, byHM: {}, global: benchmark,
} as unknown as ForecastingBenchmarks;

const AS_OF = new Date(Date.UTC(2026, 9, 16)); // the data date, a Friday
const req = {
  req_id: 'req-1', req_title: 'Engineer', status: 'Open', function: 'Engineering', level: 'IC3',
  location_type: 'Remote', job_family: 'Backend', hiring_manager_id: 'hm-1', recruiter_id: 'rec-1',
  opened_at: new Date(Date.UTC(2026, 8, 1)), closed_at: null,
} as unknown as Requisition;

const cand = (id: string, stage: CanonicalStage, disposition: CandidateDisposition = CandidateDisposition.Active) =>
  ({ candidate_id: id, req_id: 'req-1', current_stage: stage, disposition }) as unknown as Candidate;

const candidates = [
  cand('a', CanonicalStage.APPLIED),
  cand('s', CanonicalStage.SCREEN),
  cand('o', CanonicalStage.ONSITE),
  cand('dead-offer', CanonicalStage.OFFER, CandidateDisposition.Rejected),
  cand('gone', CanonicalStage.ONSITE, CandidateDisposition.Withdrawn),
];
const input = { benchmarks, hmFriction: [], config: DEFAULT_CONFIG, asOf: AS_OF };

it("gives a req the On-track plan's own ETA", () => {
  const forecast = forecastReq(req, candidates, input, false);
  const plan = computeOnTrackPlan({
    plan: {
      reqId: 'req-1', targetStartDate: null, roleProfile: roleProfileForReq(req),
      currentPipelineByStage: activePipelineByStage(candidates, 'req-1').counts,
      openedAt: req.opened_at, recruiterId: 'rec-1', hmId: 'hm-1',
    },
    benchmarks, hmFriction: [], config: DEFAULT_CONFIG, events: [], candidates, requisitions: [req], users: [],
    asOfDate: AS_OF,
  });
  expect(forecast.etaP75Ms).toBe(plan.etaP75!.getTime());
  expect(forecast.etaP50Ms).toBe(plan.etaP50!.getTime());
});

it("gives a req the drawer's Monte Carlo: same pipeline, same parameters, same seed", () => {
  const forecast = forecastReq(req, candidates, input, true);
  const pipeline = candidates.filter(c => isForecastPipelineCandidate(c, DEFAULT_CONFIG.stageMapping));
  const drawer = runPipelineSimulation(
    pipeline.map(c => ({ candidateId: c.candidate_id, currentStage: toForecastStage(c.current_stage)! })),
    prepareSimulationParameters(roleProfileForReq(req), benchmarks, DEFAULT_CONFIG),
    AS_OF,
    oracleForecastSeed('req-1', pipeline),
    ORACLE_ITERATIONS,
  )!;
  expect(forecast.simulated).toBe(true);
  expect(forecast.monteCarlo).toEqual({
    p10Ms: drawer.p10Date.getTime(), p50Ms: drawer.p50Date.getTime(), p90Ms: drawer.p90Date.getTime(), confidence: drawer.confidenceLevel,
  });
});

it('never simulates a rejected or withdrawn candidate, nor one still in review', () => {
  const forecast = forecastReq(req, candidates, input, true);
  expect(forecast.pipelineSize).toBe(2); // the Screen and Onsite candidates
});

it('counts from the data date it is given, not the wall clock', () => {
  const later = forecastReq(req, candidates, { ...input, asOf: new Date(Date.UTC(2026, 9, 26)) }, false);
  const now = forecastReq(req, candidates, input, false);
  expect(later.etaP75Ms! - now.etaP75Ms!).toBe(10 * 86_400_000);
  expect(forecastReq(req, candidates, input, true).monteCarlo!.p10Ms).toBeGreaterThanOrEqual(AS_OF.getTime());
});

it('leaves the Monte Carlo out on the no-Worker path, and for an empty pipeline', () => {
  expect(forecastReq(req, candidates, input, false)).toMatchObject({ monteCarlo: null, simulated: false });
  expect(forecastReq(req, [cand('a', CanonicalStage.APPLIED)], input, true)).toMatchObject({ monteCarlo: null, pipelineSize: 0 });
});

it('covers open hiring reqs only, in chunks', () => {
  const closed = { ...req, req_id: 'req-2', status: 'Closed', closed_at: new Date(Date.UTC(2026, 9, 1)) } as Requisition;
  expect(forecastReqs([req, closed], DEFAULT_CONFIG).map(r => r.req_id)).toEqual(['req-1']);
  const many = Array.from({ length: 45 }, (_, i) => ({ ...req, req_id: `r${i}` }) as Requisition);
  const chunks = Array.from(reqForecastChunks({ requisitions: many, candidates: [], ...input }, false, 20));
  expect(chunks.map(c => c.length)).toEqual([20, 20, 5]);
});
