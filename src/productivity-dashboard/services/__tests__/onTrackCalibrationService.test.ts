// On-Track Calibration Service — backtest engine tests
// 29 tests covering pipeline reconstruction, benchmark pre-filtering,
// calibration metrics, confidence mapping, end-to-end, and edge cases.

import { EventType, CanonicalStage, CandidateDisposition } from '../../types/entities';
import type { Requisition, Candidate, Event } from '../../types/entities';
import type { BacktestResult, ConstraintType } from '../../types/onTrackPlanTypes';
import { CALIBRATION_THRESHOLDS } from '../../types/onTrackPlanTypes';
import { DEFAULT_CONFIG } from '../../types/config';

// ========== MOCKS ==========

jest.mock('../forecastingService', () => ({
  buildForecastingBenchmarks: jest.fn(),
  getCohortBenchmark: jest.fn(),
  predictTimeToFill: jest.fn(),
  calculatePipelineRequirements: jest.fn(),
  generateMilestoneTimeline: jest.fn(),
  recommendSourceMix: jest.fn(),
}));

jest.mock('../capacityInferenceService', () => ({
  inferCapacity: jest.fn(),
}));

// ========== FACTORIES ==========

let nextId = 1;
function uid(): string {
  return `id-${nextId++}`;
}

function makeReq(overrides: Partial<Requisition> = {}): Requisition {
  return {
    req_id: uid(),
    req_title: 'Test Req',
    function: 'Engineering',
    job_family: 'Backend',
    level: 'IC3',
    location_type: 'Remote' as any,
    location_region: 'US' as any,
    location_city: null,
    comp_band_min: null,
    comp_band_max: null,
    opened_at: new Date(Date.UTC(2025, 6, 1)),
    closed_at: new Date(Date.UTC(2025, 9, 1)),
    status: 'Closed' as any,
    hiring_manager_id: 'hm1',
    recruiter_id: 'rec1',
    business_unit: null,
    headcount_type: 'New' as any,
    priority: null,
    target_start_date: new Date(Date.UTC(2025, 10, 1)),
    candidate_slate_required: false,
    search_firm_used: false,
    ...overrides,
  } as Requisition;
}

function makeCandidate(reqId: string, overrides: Partial<Candidate> = {}): Candidate {
  return {
    candidate_id: uid(),
    name: 'Test Candidate',
    req_id: reqId,
    source: 'Sourced',
    current_stage: CanonicalStage.APPLIED,
    disposition: CandidateDisposition.Active,
    applied_at: new Date(Date.UTC(2025, 6, 5)),
    hired_at: null,
    rejected_at: null,
    withdrawn_at: null,
    offer_extended_at: null,
    offer_accepted_at: null,
    ...overrides,
  } as Candidate;
}

function makeEvent(
  candidateId: string,
  reqId: string,
  eventType: EventType,
  eventAt: Date,
  overrides: Partial<Event> = {}
): Event {
  return {
    event_id: uid(),
    candidate_id: candidateId,
    req_id: reqId,
    event_type: eventType,
    from_stage: null,
    to_stage: null,
    actor_user_id: 'rec1',
    event_at: eventAt,
    metadata_json: null,
    ...overrides,
  };
}

function makeStageChange(
  candidateId: string,
  reqId: string,
  fromStage: string | null,
  toStage: string,
  eventAt: Date
): Event {
  return makeEvent(candidateId, reqId, EventType.STAGE_CHANGE, eventAt, {
    from_stage: fromStage,
    to_stage: toStage,
  });
}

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

const defaultBenchmarks = {
  byFunction: {},
  byLevel: {},
  byLocationType: {},
  byJobFamily: {},
  byCohort: {},
  byHM: {},
  global: mockBenchmark,
};

// ========== HELPERS ==========

function getService() {
  return require('../onTrackCalibrationService');
}

function setupMocks() {
  const { buildForecastingBenchmarks, getCohortBenchmark, predictTimeToFill, calculatePipelineRequirements, generateMilestoneTimeline, recommendSourceMix } = require('../forecastingService');
  const { inferCapacity } = require('../capacityInferenceService');

  buildForecastingBenchmarks.mockReturnValue(defaultBenchmarks);
  getCohortBenchmark.mockReturnValue({ benchmark: mockBenchmark, cohortDescription: 'test cohort', tier: 'function' as const });
  predictTimeToFill.mockReturnValue({
    medianDays: 45, p25Days: 30, p75Days: 60,
    confidenceLevel: 'high', sampleSize: 50, cohortDescription: 'test', isFallback: false,
  });
  calculatePipelineRequirements.mockReturnValue({
    totalCandidatesNeeded: 20,
    byStage: [
      { stage: 'SCREEN', candidatesNeeded: 10, conversionRateUsed: 0.5, confidenceLevel: 'high' },
      { stage: 'HM_SCREEN', candidatesNeeded: 5, conversionRateUsed: 0.4, confidenceLevel: 'high' },
      { stage: 'ONSITE', candidatesNeeded: 2, conversionRateUsed: 0.3, confidenceLevel: 'high' },
      { stage: 'OFFER', candidatesNeeded: 1, conversionRateUsed: 0.8, confidenceLevel: 'high' },
    ],
    assumptions: [],
  });
  generateMilestoneTimeline.mockReturnValue({
    milestones: [
      { milestone: 'Screen', targetDay: 7, rangeMin: 4, rangeMax: 14, isCriticalPath: true },
      { milestone: 'HM Screen', targetDay: 14, rangeMin: 8, rangeMax: 28, isCriticalPath: true },
      { milestone: 'Onsite', targetDay: 24, rangeMin: 14, rangeMax: 46, isCriticalPath: true },
      { milestone: 'Offer', targetDay: 29, rangeMin: 17, rangeMax: 56, isCriticalPath: true },
    ],
    totalDays: 45,
    criticalPathDays: 29,
  });
  inferCapacity.mockReturnValue(null);
  recommendSourceMix.mockReturnValue({
    recommendations: [],
    topRecommendation: 'Sourced',
    insights: [],
  });
}

beforeEach(() => {
  jest.resetModules();
  nextId = 1;
  setupMocks();
});

// ========== TESTS ==========

describe('reconstructPipelineAtDate', () => {
  test('#1 Empty events → empty pipeline', () => {
    const { reconstructPipelineAtDate } = getService();
    const req = makeReq();
    const cand = makeCandidate(req.req_id);
    const result = reconstructPipelineAtDate(req.req_id, [cand], [], new Date());
    // Candidate with no events defaults to APPLIED
    expect(result[CanonicalStage.APPLIED]).toBe(1);
  });

  test('#2 Single STAGE_CHANGE → 1 at target stage', () => {
    const { reconstructPipelineAtDate } = getService();
    const req = makeReq();
    const cand = makeCandidate(req.req_id);
    const events = [
      makeStageChange(cand.candidate_id, req.req_id, CanonicalStage.APPLIED, CanonicalStage.SCREEN, new Date(Date.UTC(2025, 7, 1))),
    ];
    const result = reconstructPipelineAtDate(req.req_id, [cand], events, new Date(Date.UTC(2025, 8, 1)));
    expect(result[CanonicalStage.SCREEN]).toBe(1);
    expect(result[CanonicalStage.APPLIED]).toBeUndefined();
  });

  test('#3 Multiple candidates at different stages → correct counts', () => {
    const { reconstructPipelineAtDate } = getService();
    const req = makeReq();
    const cand1 = makeCandidate(req.req_id);
    const cand2 = makeCandidate(req.req_id);
    const cand3 = makeCandidate(req.req_id);
    const events = [
      makeStageChange(cand1.candidate_id, req.req_id, null, CanonicalStage.SCREEN, new Date(Date.UTC(2025, 7, 1))),
      makeStageChange(cand2.candidate_id, req.req_id, null, CanonicalStage.SCREEN, new Date(Date.UTC(2025, 7, 2))),
      makeStageChange(cand2.candidate_id, req.req_id, CanonicalStage.SCREEN, CanonicalStage.HM_SCREEN, new Date(Date.UTC(2025, 7, 10))),
    ];
    const result = reconstructPipelineAtDate(req.req_id, [cand1, cand2, cand3], events, new Date(Date.UTC(2025, 8, 1)));
    expect(result[CanonicalStage.SCREEN]).toBe(1);
    expect(result[CanonicalStage.HM_SCREEN]).toBe(1);
    expect(result[CanonicalStage.APPLIED]).toBe(1); // cand3 has no events
  });

  test('#4 Respects asOfDate cutoff', () => {
    const { reconstructPipelineAtDate } = getService();
    const req = makeReq();
    const cand = makeCandidate(req.req_id);
    const events = [
      makeStageChange(cand.candidate_id, req.req_id, null, CanonicalStage.SCREEN, new Date(Date.UTC(2025, 7, 1))),
      makeStageChange(cand.candidate_id, req.req_id, CanonicalStage.SCREEN, CanonicalStage.ONSITE, new Date(Date.UTC(2025, 8, 15))),
    ];
    // asOfDate before the second stage change
    const result = reconstructPipelineAtDate(req.req_id, [cand], events, new Date(Date.UTC(2025, 8, 1)));
    expect(result[CanonicalStage.SCREEN]).toBe(1);
    expect(result[CanonicalStage.ONSITE]).toBeUndefined();
  });

  test('#5 Terminal candidates excluded', () => {
    const { reconstructPipelineAtDate } = getService();
    const req = makeReq();
    const cand = makeCandidate(req.req_id);
    const events = [
      makeStageChange(cand.candidate_id, req.req_id, null, CanonicalStage.SCREEN, new Date(Date.UTC(2025, 7, 1))),
      makeEvent(cand.candidate_id, req.req_id, EventType.REJECTION_SENT, new Date(Date.UTC(2025, 7, 10))),
    ];
    const result = reconstructPipelineAtDate(req.req_id, [cand], events, new Date(Date.UTC(2025, 8, 1)));
    expect(Object.values(result).reduce((s, v) => s + v, 0)).toBe(0);
  });

  test('#6 Candidate with no events → APPLIED', () => {
    const { reconstructPipelineAtDate } = getService();
    const req = makeReq();
    const cand = makeCandidate(req.req_id);
    const result = reconstructPipelineAtDate(req.req_id, [cand], [], new Date(Date.UTC(2025, 8, 1)));
    expect(result[CanonicalStage.APPLIED]).toBe(1);
  });
});

describe('buildBenchmarksAsOf', () => {
  test('#7 Closed-before reqs included; not-yet-opened reqs excluded', () => {
    const { buildBenchmarksAsOf } = getService();
    const { buildForecastingBenchmarks } = require('../forecastingService');

    const asOfDate = new Date(Date.UTC(2025, 8, 1));

    // Closed before asOfDate → included as historical outcome
    const earlyReq = makeReq({ closed_at: new Date(Date.UTC(2025, 5, 1)) });
    // Opened before asOfDate, closed after → included as "open as of" asOfDate
    const lateReq = makeReq({
      opened_at: new Date(Date.UTC(2025, 6, 1)),
      closed_at: new Date(Date.UTC(2025, 10, 1)),
    });
    // Not opened until after asOfDate → excluded (temporal leakage)
    const futureReq = makeReq({
      opened_at: new Date(Date.UTC(2025, 9, 1)),
      closed_at: null,
      status: 'Open' as any,
    });

    buildBenchmarksAsOf(asOfDate, [earlyReq, lateReq, futureReq], [], [], [], [], DEFAULT_CONFIG);

    const callArgs = buildForecastingBenchmarks.mock.calls[0];
    const passedReqs: Requisition[] = callArgs[0];
    const passedReqIds = passedReqs.map((r: Requisition) => r.req_id);

    expect(passedReqIds).toContain(earlyReq.req_id);
    expect(passedReqIds).toContain(lateReq.req_id);
    expect(passedReqIds).not.toContain(futureReq.req_id);
  });

  test('#8 Empty filtered set → valid benchmarks', () => {
    const { buildBenchmarksAsOf } = getService();
    const result = buildBenchmarksAsOf(new Date(Date.UTC(2020, 0, 1)), [], [], [], [], [], DEFAULT_CONFIG);
    // Should return whatever buildForecastingBenchmarks returns (mocked)
    expect(result).toBeDefined();
    expect(result.global).toBeDefined();
  });

  test('#7b Includes reqs open as-of asOfDate (temporal, not current status)', () => {
    const { buildBenchmarksAsOf } = getService();
    const { buildForecastingBenchmarks } = require('../forecastingService');

    const asOfDate = new Date(Date.UTC(2025, 8, 1));

    // Req that was open as-of asOfDate (opened before, closed after)
    const openAsOf = makeReq({
      opened_at: new Date(Date.UTC(2025, 6, 1)),
      closed_at: new Date(Date.UTC(2025, 10, 1)),
      status: 'Closed' as any,
    });
    // Req that hadn't opened yet by asOfDate (temporal leakage candidate)
    const notYetOpened = makeReq({
      opened_at: new Date(Date.UTC(2025, 9, 1)),
      closed_at: null,
      status: 'Open' as any,
    });
    // Req that was already closed before asOfDate (should be included)
    const closedBefore = makeReq({
      opened_at: new Date(Date.UTC(2025, 3, 1)),
      closed_at: new Date(Date.UTC(2025, 7, 1)),
    });

    buildBenchmarksAsOf(asOfDate, [openAsOf, notYetOpened, closedBefore], [], [], [], [], DEFAULT_CONFIG);

    const callArgs = buildForecastingBenchmarks.mock.calls[0];
    const passedReqs: Requisition[] = callArgs[0];
    const passedReqIds = passedReqs.map((r: Requisition) => r.req_id);

    // openAsOf: opened before, closed after → included (was open as of date)
    expect(passedReqIds).toContain(openAsOf.req_id);
    // closedBefore: closed before asOfDate → included (historical outcome)
    expect(passedReqIds).toContain(closedBefore.req_id);
    // notYetOpened: opened AFTER asOfDate → excluded (temporal leakage)
    expect(passedReqIds).not.toContain(notYetOpened.req_id);
  });

  test('#7c Does not include current-status Open reqs that did not exist at asOfDate', () => {
    const { buildBenchmarksAsOf } = getService();
    const { buildForecastingBenchmarks } = require('../forecastingService');

    const asOfDate = new Date(Date.UTC(2025, 5, 1)); // June 2025

    // Req opened in Sept 2025, currently open — should NOT appear
    const futureReq = makeReq({
      opened_at: new Date(Date.UTC(2025, 8, 1)),
      closed_at: null,
      status: 'Open' as any,
    });

    buildBenchmarksAsOf(asOfDate, [futureReq], [], [], [], [], DEFAULT_CONFIG);

    const callArgs = buildForecastingBenchmarks.mock.calls[0];
    const passedReqs: Requisition[] = callArgs[0];
    expect(passedReqs).toHaveLength(0);
  });

  test('#7d Open-as-of reqs are snapshotted to Open status', () => {
    const { buildBenchmarksAsOf } = getService();
    const { buildForecastingBenchmarks } = require('../forecastingService');

    const asOfDate = new Date(Date.UTC(2025, 8, 1));

    // Req that was open at asOfDate but later closed (current status = Closed)
    const laterClosed = makeReq({
      opened_at: new Date(Date.UTC(2025, 6, 1)),
      closed_at: new Date(Date.UTC(2025, 10, 1)),
      status: 'Closed' as any,
    });

    buildBenchmarksAsOf(asOfDate, [laterClosed], [], [], [], [], DEFAULT_CONFIG);

    const callArgs = buildForecastingBenchmarks.mock.calls[0];
    const passedReqs: Requisition[] = callArgs[0];
    const snapshotReq = passedReqs.find((r: Requisition) => r.req_id === laterClosed.req_id);

    // Should appear as Open with null closed_at (snapshotted to as-of state)
    expect(snapshotReq).toBeDefined();
    expect(snapshotReq!.status).toBe('Open');
    expect(snapshotReq!.closed_at).toBeNull();
  });

  test('#7e Candidates snapshotted: post-asOfDate hire reverted to Active', () => {
    const { buildBenchmarksAsOf } = getService();
    const { buildForecastingBenchmarks } = require('../forecastingService');

    const asOfDate = new Date(Date.UTC(2025, 8, 1));

    const req = makeReq({
      opened_at: new Date(Date.UTC(2025, 5, 1)),
      closed_at: new Date(Date.UTC(2025, 7, 1)),
    });

    // Candidate was hired AFTER asOfDate — should be reverted to Active
    const cand = makeCandidate(req.req_id, {
      disposition: CandidateDisposition.Hired,
      hired_at: new Date(Date.UTC(2025, 9, 15)),  // hired Oct 15 (after Sep 1 asOfDate)
      current_stage: CanonicalStage.HIRED,
    });

    // Stage change event BEFORE asOfDate — candidate was at SCREEN
    const stageEvent = makeStageChange(
      cand.candidate_id, req.req_id,
      CanonicalStage.APPLIED, CanonicalStage.SCREEN,
      new Date(Date.UTC(2025, 6, 10))
    );

    buildBenchmarksAsOf(asOfDate, [req], [cand], [stageEvent], [], [], DEFAULT_CONFIG);

    const callArgs = buildForecastingBenchmarks.mock.calls[0];
    const passedCandidates: Candidate[] = callArgs[1];
    const snapshot = passedCandidates.find((c: Candidate) => c.candidate_id === cand.candidate_id);

    expect(snapshot).toBeDefined();
    expect(snapshot!.disposition).toBe(CandidateDisposition.Active);
    expect(snapshot!.hired_at).toBeNull();
    expect(snapshot!.current_stage).toBe(CanonicalStage.SCREEN);
  });

  test('#7f Candidates snapshotted: pre-asOfDate hire preserved', () => {
    const { buildBenchmarksAsOf } = getService();
    const { buildForecastingBenchmarks } = require('../forecastingService');

    const asOfDate = new Date(Date.UTC(2025, 8, 1));

    const req = makeReq({
      opened_at: new Date(Date.UTC(2025, 5, 1)),
      closed_at: new Date(Date.UTC(2025, 7, 1)),
    });

    // Candidate was hired BEFORE asOfDate — should stay Hired
    const cand = makeCandidate(req.req_id, {
      disposition: CandidateDisposition.Hired,
      hired_at: new Date(Date.UTC(2025, 7, 15)),  // hired Jul 15 (before Sep 1 asOfDate)
      current_stage: CanonicalStage.HIRED,
    });

    const hireEvent = makeEvent(
      cand.candidate_id, req.req_id,
      EventType.OFFER_ACCEPTED,
      new Date(Date.UTC(2025, 7, 15))
    );

    buildBenchmarksAsOf(asOfDate, [req], [cand], [hireEvent], [], [], DEFAULT_CONFIG);

    const callArgs = buildForecastingBenchmarks.mock.calls[0];
    const passedCandidates: Candidate[] = callArgs[1];
    const snapshot = passedCandidates.find((c: Candidate) => c.candidate_id === cand.candidate_id);

    expect(snapshot).toBeDefined();
    expect(snapshot!.disposition).toBe(CandidateDisposition.Hired);
    expect(snapshot!.hired_at).toEqual(new Date(Date.UTC(2025, 7, 15)));
  });

  test('#7g Future candidates excluded (applied_at after asOfDate)', () => {
    const { buildBenchmarksAsOf } = getService();
    const { buildForecastingBenchmarks } = require('../forecastingService');

    const asOfDate = new Date(Date.UTC(2025, 8, 1));

    const req = makeReq({
      opened_at: new Date(Date.UTC(2025, 5, 1)),
      closed_at: new Date(Date.UTC(2025, 7, 1)),
    });

    // Candidate who applied BEFORE asOfDate — should be included
    const existingCand = makeCandidate(req.req_id, {
      applied_at: new Date(Date.UTC(2025, 6, 1)),
    });
    // Candidate who applied AFTER asOfDate — should be excluded
    const futureCand = makeCandidate(req.req_id, {
      applied_at: new Date(Date.UTC(2025, 9, 15)),
    });

    buildBenchmarksAsOf(asOfDate, [req], [existingCand, futureCand], [], [], [], DEFAULT_CONFIG);

    const callArgs = buildForecastingBenchmarks.mock.calls[0];
    const passedCandidates: Candidate[] = callArgs[1];
    const passedIds = passedCandidates.map((c: Candidate) => c.candidate_id);

    expect(passedIds).toContain(existingCand.candidate_id);
    expect(passedIds).not.toContain(futureCand.candidate_id);
  });

  test('#7h Candidate with null applied_at included if has pre-asOfDate event', () => {
    const { buildBenchmarksAsOf } = getService();
    const { buildForecastingBenchmarks } = require('../forecastingService');

    const asOfDate = new Date(Date.UTC(2025, 8, 1));

    const req = makeReq({
      opened_at: new Date(Date.UTC(2025, 5, 1)),
      closed_at: new Date(Date.UTC(2025, 7, 1)),
    });

    // Candidate with null applied_at but has event before asOfDate
    const sparseCand = makeCandidate(req.req_id, { applied_at: null });
    const earlyEvent = makeStageChange(
      sparseCand.candidate_id, req.req_id,
      null, CanonicalStage.SCREEN,
      new Date(Date.UTC(2025, 6, 10))
    );

    // Candidate with null applied_at and NO events before asOfDate
    const ghostCand = makeCandidate(req.req_id, { applied_at: null });

    buildBenchmarksAsOf(asOfDate, [req], [sparseCand, ghostCand], [earlyEvent], [], [], DEFAULT_CONFIG);

    const callArgs = buildForecastingBenchmarks.mock.calls[0];
    const passedCandidates: Candidate[] = callArgs[1];
    const passedIds = passedCandidates.map((c: Candidate) => c.candidate_id);

    expect(passedIds).toContain(sparseCand.candidate_id);
    expect(passedIds).not.toContain(ghostCand.candidate_id);
  });

  test('#7i Pre-asOfDate hire preserved even without terminal event (timestamps-first)', () => {
    const { buildBenchmarksAsOf } = getService();
    const { buildForecastingBenchmarks } = require('../forecastingService');

    const asOfDate = new Date(Date.UTC(2025, 8, 1));

    const req = makeReq({
      opened_at: new Date(Date.UTC(2025, 5, 1)),
      closed_at: new Date(Date.UTC(2025, 7, 1)),
    });

    // Candidate has hired_at before asOfDate but NO OFFER_ACCEPTED event
    // (common in messy ATS exports)
    const cand = makeCandidate(req.req_id, {
      disposition: CandidateDisposition.Hired,
      hired_at: new Date(Date.UTC(2025, 7, 10)),
      current_stage: CanonicalStage.HIRED,
      applied_at: new Date(Date.UTC(2025, 5, 15)),
    });

    // Only a stage change event, no terminal event
    const stageEvent = makeStageChange(
      cand.candidate_id, req.req_id,
      null, CanonicalStage.OFFER,
      new Date(Date.UTC(2025, 7, 5))
    );

    buildBenchmarksAsOf(asOfDate, [req], [cand], [stageEvent], [], [], DEFAULT_CONFIG);

    const callArgs = buildForecastingBenchmarks.mock.calls[0];
    const passedCandidates: Candidate[] = callArgs[1];
    const snapshot = passedCandidates.find((c: Candidate) => c.candidate_id === cand.candidate_id);

    expect(snapshot).toBeDefined();
    // Timestamps-first: hired_at <= asOfDate → keep Hired even without event
    expect(snapshot!.disposition).toBe(CandidateDisposition.Hired);
    expect(snapshot!.hired_at).toEqual(new Date(Date.UTC(2025, 7, 10)));
  });

  test('#7j Post-asOf timestamp wins over pre-asOf terminal event (conflict case)', () => {
    const { buildBenchmarksAsOf } = getService();
    const { buildForecastingBenchmarks } = require('../forecastingService');

    const asOfDate = new Date(Date.UTC(2025, 8, 1));

    const req = makeReq({
      opened_at: new Date(Date.UTC(2025, 5, 1)),
      closed_at: new Date(Date.UTC(2025, 7, 1)),
    });

    // Conflicting data: hired_at is AFTER asOfDate, but there's an OFFER_ACCEPTED
    // event BEFORE asOfDate. The timestamp should win — candidate was NOT yet hired.
    const cand = makeCandidate(req.req_id, {
      disposition: CandidateDisposition.Hired,
      hired_at: new Date(Date.UTC(2025, 9, 1)), // post-asOf
      current_stage: CanonicalStage.HIRED,
      applied_at: new Date(Date.UTC(2025, 5, 15)),
    });

    // Pre-asOf terminal event (would trigger event fallback if not gated)
    const offerEvent = makeEvent(
      cand.candidate_id, req.req_id,
      EventType.OFFER_ACCEPTED,
      new Date(Date.UTC(2025, 7, 20)) // before asOfDate
    );
    const stageEvent = makeStageChange(
      cand.candidate_id, req.req_id,
      null, CanonicalStage.OFFER,
      new Date(Date.UTC(2025, 7, 10))
    );

    buildBenchmarksAsOf(asOfDate, [req], [cand], [stageEvent, offerEvent], [], [], DEFAULT_CONFIG);

    const callArgs = buildForecastingBenchmarks.mock.calls[0];
    const passedCandidates: Candidate[] = callArgs[1];
    const snapshot = passedCandidates.find((c: Candidate) => c.candidate_id === cand.candidate_id);

    expect(snapshot).toBeDefined();
    // Timestamp says hired_at > asOfDate → candidate should be Active, NOT Hired
    expect(snapshot!.disposition).toBe(CandidateDisposition.Active);
    expect(snapshot!.hired_at).toBeNull();
  });

  test('#9 Events after asOfDate excluded', () => {
    const { buildBenchmarksAsOf } = getService();
    const { buildForecastingBenchmarks } = require('../forecastingService');

    const req = makeReq({ closed_at: new Date(Date.UTC(2025, 5, 1)) });
    const earlyEvent = makeEvent('c1', req.req_id, EventType.STAGE_CHANGE, new Date(Date.UTC(2025, 4, 1)));
    const lateEvent = makeEvent('c1', req.req_id, EventType.STAGE_CHANGE, new Date(Date.UTC(2025, 10, 1)));
    const asOfDate = new Date(Date.UTC(2025, 8, 1));

    buildBenchmarksAsOf(asOfDate, [req], [], [earlyEvent, lateEvent], [], [], DEFAULT_CONFIG);

    const callArgs = buildForecastingBenchmarks.mock.calls[0];
    const passedEvents: Event[] = callArgs[2];
    expect(passedEvents.some(e => e.event_id === earlyEvent.event_id)).toBe(true);
    expect(passedEvents.some(e => e.event_id === lateEvent.event_id)).toBe(false);
  });
});

describe('computeCalibrationMetrics', () => {
  test('#10 Perfect model → 100% coverage, 0 MAE', () => {
    const { computeCalibrationMetrics } = getService();
    const results: BacktestResult[] = Array.from({ length: 25 }, (_, i) => ({
      reqId: `req-${i}`,
      evaluationDate: new Date(),
      actualClosedAt: new Date(Date.UTC(2025, 8, 1)),
      predictedEtaP75: new Date(Date.UTC(2025, 8, 1)),
      predictedStatus: 'on-track' as const,
      actualOnTrack: true,
      etaErrorDays: 0,
      p75Hit: true,
      predictedPrimaryConstraint: 'pipeline-volume' as ConstraintType,
      actualBindingConstraint: 'pipeline-volume' as ConstraintType,
    }));
    const metrics = computeCalibrationMetrics(results, 180);
    expect(metrics.p75Coverage).toBe(1);
    expect(metrics.etaMAE).toBe(0);
    expect(metrics.onTrackPrecision).toBe(1);
    expect(metrics.onTrackRecall).toBe(1);
    expect(metrics.bottleneckHitRate).toBe(1);
    expect(metrics.calibrationConfidence).toBe('high');
  });

  test('#11 50% coverage → medium confidence', () => {
    const { computeCalibrationMetrics } = getService();
    const results: BacktestResult[] = Array.from({ length: 20 }, (_, i) => ({
      reqId: `req-${i}`,
      evaluationDate: new Date(),
      actualClosedAt: new Date(Date.UTC(2025, 8, 1)),
      predictedEtaP75: new Date(Date.UTC(2025, 8, 1)),
      predictedStatus: 'on-track' as const,
      actualOnTrack: true,
      etaErrorDays: 10,
      p75Hit: i < 10, // 50% coverage
      predictedPrimaryConstraint: null,
      actualBindingConstraint: null,
    }));
    const metrics = computeCalibrationMetrics(results, 180);
    expect(metrics.p75Coverage).toBe(0.5);
    expect(metrics.calibrationConfidence).toBe('medium');
  });

  test('#12 Low sample < 10 → low regardless', () => {
    const { computeCalibrationMetrics } = getService();
    const results: BacktestResult[] = Array.from({ length: 5 }, (_, i) => ({
      reqId: `req-${i}`,
      evaluationDate: new Date(),
      actualClosedAt: new Date(Date.UTC(2025, 8, 1)),
      predictedEtaP75: new Date(Date.UTC(2025, 8, 1)),
      predictedStatus: 'on-track' as const,
      actualOnTrack: true,
      etaErrorDays: 0,
      p75Hit: true, // 100% coverage but n=5
      predictedPrimaryConstraint: null,
      actualBindingConstraint: null,
    }));
    const metrics = computeCalibrationMetrics(results, 180);
    expect(metrics.calibrationConfidence).toBe('low');
  });

  test('#13 On-track precision correct (3 TP, 1 FP → 75%)', () => {
    const { computeCalibrationMetrics } = getService();
    const results: BacktestResult[] = [
      // 3 TP: predicted on-track, actually on-track
      ...Array.from({ length: 3 }, (_, i) => ({
        reqId: `tp-${i}`,
        evaluationDate: new Date(),
        actualClosedAt: new Date(),
        predictedEtaP75: new Date(),
        predictedStatus: 'on-track' as const,
        actualOnTrack: true,
        etaErrorDays: 0,
        p75Hit: true,
        predictedPrimaryConstraint: null,
        actualBindingConstraint: null,
      })),
      // 1 FP: predicted on-track, actually NOT on-track
      {
        reqId: 'fp-1',
        evaluationDate: new Date(),
        actualClosedAt: new Date(),
        predictedEtaP75: new Date(),
        predictedStatus: 'on-track' as const,
        actualOnTrack: false,
        etaErrorDays: 10,
        p75Hit: true,
        predictedPrimaryConstraint: null,
        actualBindingConstraint: null,
      },
    ];
    const metrics = computeCalibrationMetrics(results, 180);
    expect(metrics.onTrackPrecision).toBeCloseTo(0.75, 2);
  });

  test('#14 On-track recall correct (3 TP, 2 FN → 60%)', () => {
    const { computeCalibrationMetrics } = getService();
    const results: BacktestResult[] = [
      // 3 TP
      ...Array.from({ length: 3 }, (_, i) => ({
        reqId: `tp-${i}`,
        evaluationDate: new Date(),
        actualClosedAt: new Date(),
        predictedEtaP75: new Date(),
        predictedStatus: 'on-track' as const,
        actualOnTrack: true,
        etaErrorDays: 0,
        p75Hit: true,
        predictedPrimaryConstraint: null,
        actualBindingConstraint: null,
      })),
      // 2 FN: predicted at-risk, actually on-track
      ...Array.from({ length: 2 }, (_, i) => ({
        reqId: `fn-${i}`,
        evaluationDate: new Date(),
        actualClosedAt: new Date(),
        predictedEtaP75: new Date(),
        predictedStatus: 'at-risk' as const,
        actualOnTrack: true,
        etaErrorDays: -5,
        p75Hit: true,
        predictedPrimaryConstraint: null,
        actualBindingConstraint: null,
      })),
    ];
    const metrics = computeCalibrationMetrics(results, 180);
    expect(metrics.onTrackRecall).toBeCloseTo(0.6, 2);
  });

  test('#15 Bottleneck hit rate (4/5 → 80%)', () => {
    const { computeCalibrationMetrics } = getService();
    const constraints: ConstraintType[] = ['recruiter-capacity', 'hm-responsiveness', 'pipeline-volume', 'panel-debrief-capacity'];
    const results: BacktestResult[] = [
      // 4 correct predictions
      ...constraints.map((c, i) => ({
        reqId: `hit-${i}`,
        evaluationDate: new Date(),
        actualClosedAt: new Date(),
        predictedEtaP75: new Date(),
        predictedStatus: 'on-track' as const,
        actualOnTrack: true,
        etaErrorDays: 0,
        p75Hit: true,
        predictedPrimaryConstraint: c,
        actualBindingConstraint: c,
      })),
      // 1 miss
      {
        reqId: 'miss-1',
        evaluationDate: new Date(),
        actualClosedAt: new Date(),
        predictedEtaP75: new Date(),
        predictedStatus: 'on-track' as const,
        actualOnTrack: true,
        etaErrorDays: 0,
        p75Hit: true,
        predictedPrimaryConstraint: 'recruiter-capacity' as ConstraintType,
        actualBindingConstraint: 'hm-responsiveness' as ConstraintType,
      },
    ];
    const metrics = computeCalibrationMetrics(results, 180);
    expect(metrics.bottleneckHitRate).toBeCloseTo(0.8, 2);
  });

  test('#16 All null predictions → safe defaults (no NaN)', () => {
    const { computeCalibrationMetrics } = getService();
    const results: BacktestResult[] = Array.from({ length: 5 }, (_, i) => ({
      reqId: `req-${i}`,
      evaluationDate: new Date(),
      actualClosedAt: new Date(),
      predictedEtaP75: null,
      predictedStatus: 'no-target-date' as const,
      actualOnTrack: false,
      etaErrorDays: null,
      p75Hit: false,
      predictedPrimaryConstraint: null,
      actualBindingConstraint: null,
    }));
    const metrics = computeCalibrationMetrics(results, 180);
    expect(Number.isNaN(metrics.p75Coverage)).toBe(false);
    expect(Number.isNaN(metrics.etaMAE)).toBe(false);
    expect(Number.isNaN(metrics.onTrackPrecision)).toBe(false);
    expect(Number.isNaN(metrics.onTrackRecall)).toBe(false);
    expect(Number.isNaN(metrics.bottleneckHitRate)).toBe(false);
  });
});

describe('Confidence mapping (CALIBRATION_THRESHOLDS)', () => {
  test('#17 HIGH: coverage≥70%, n≥20, MAE≤15', () => {
    const { computeCalibrationMetrics } = getService();
    const results: BacktestResult[] = Array.from({ length: 25 }, (_, i) => ({
      reqId: `req-${i}`,
      evaluationDate: new Date(),
      actualClosedAt: new Date(Date.UTC(2025, 8, 1)),
      predictedEtaP75: new Date(Date.UTC(2025, 8, i < 18 ? 1 : 20)), // 18/25 = 72% hit
      predictedStatus: 'on-track' as const,
      actualOnTrack: true,
      etaErrorDays: i < 18 ? 0 : 10, // MAE will be well under 15
      p75Hit: i < 18,
      predictedPrimaryConstraint: null,
      actualBindingConstraint: null,
    }));
    const metrics = computeCalibrationMetrics(results, 180);
    expect(metrics.p75Coverage).toBeGreaterThanOrEqual(CALIBRATION_THRESHOLDS.HIGH_P75_COVERAGE);
    expect(metrics.sampleSize).toBeGreaterThanOrEqual(CALIBRATION_THRESHOLDS.HIGH_MIN_SAMPLE);
    expect(metrics.etaMAE).toBeLessThanOrEqual(CALIBRATION_THRESHOLDS.HIGH_MAX_MAE);
    expect(metrics.calibrationConfidence).toBe('high');
  });

  test('#18 MEDIUM: coverage≥50%, n≥10', () => {
    const { computeCalibrationMetrics } = getService();
    const results: BacktestResult[] = Array.from({ length: 12 }, (_, i) => ({
      reqId: `req-${i}`,
      evaluationDate: new Date(),
      actualClosedAt: new Date(),
      predictedEtaP75: new Date(),
      predictedStatus: 'on-track' as const,
      actualOnTrack: true,
      etaErrorDays: 20, // High MAE pushes out of HIGH
      p75Hit: i < 7, // ~58% coverage
      predictedPrimaryConstraint: null,
      actualBindingConstraint: null,
    }));
    const metrics = computeCalibrationMetrics(results, 180);
    expect(metrics.calibrationConfidence).toBe('medium');
  });

  test('#19 LOW: coverage<50%', () => {
    const { computeCalibrationMetrics } = getService();
    const results: BacktestResult[] = Array.from({ length: 20 }, (_, i) => ({
      reqId: `req-${i}`,
      evaluationDate: new Date(),
      actualClosedAt: new Date(),
      predictedEtaP75: new Date(),
      predictedStatus: 'on-track' as const,
      actualOnTrack: true,
      etaErrorDays: 0,
      p75Hit: i < 8, // 40% coverage
      predictedPrimaryConstraint: null,
      actualBindingConstraint: null,
    }));
    const metrics = computeCalibrationMetrics(results, 180);
    expect(metrics.calibrationConfidence).toBe('low');
  });

  test('#20 LOW: n<10 regardless', () => {
    const { computeCalibrationMetrics } = getService();
    const results: BacktestResult[] = Array.from({ length: 8 }, (_, i) => ({
      reqId: `req-${i}`,
      evaluationDate: new Date(),
      actualClosedAt: new Date(),
      predictedEtaP75: new Date(),
      predictedStatus: 'on-track' as const,
      actualOnTrack: true,
      etaErrorDays: 0,
      p75Hit: true, // 100% coverage but n=8
      predictedPrimaryConstraint: null,
      actualBindingConstraint: null,
    }));
    const metrics = computeCalibrationMetrics(results, 180);
    expect(metrics.calibrationConfidence).toBe('low');
  });
});

describe('End-to-end runCalibrationBacktest', () => {
  test('#21 No completed reqs → empty report, safe defaults', () => {
    const { runCalibrationBacktest } = getService();
    const report = runCalibrationBacktest({
      requisitions: [],
      candidates: [],
      events: [],
      users: [],
      hmFriction: [],
      config: DEFAULT_CONFIG,
    });
    expect(report.results).toHaveLength(0);
    expect(report.metrics.sampleSize).toBe(0);
    expect(report.metrics.calibrationConfidence).toBe('low');
    expect(Number.isNaN(report.metrics.p75Coverage)).toBe(false);
  });

  test('#22 Single completed req → valid result', () => {
    const { runCalibrationBacktest } = getService();
    const req = makeReq({
      opened_at: new Date(Date.now() - 120 * 86400000),
      closed_at: new Date(Date.now() - 10 * 86400000),
      target_start_date: new Date(Date.now() + 30 * 86400000),
    });
    const cand = makeCandidate(req.req_id, { disposition: CandidateDisposition.Hired });
    const events = [
      makeStageChange(cand.candidate_id, req.req_id, null, CanonicalStage.SCREEN, new Date(Date.now() - 100 * 86400000)),
      makeStageChange(cand.candidate_id, req.req_id, CanonicalStage.SCREEN, CanonicalStage.HM_SCREEN, new Date(Date.now() - 80 * 86400000)),
    ];

    const report = runCalibrationBacktest({
      requisitions: [req],
      candidates: [cand],
      events,
      users: [],
      hmFriction: [],
      config: DEFAULT_CONFIG,
      evaluationWindowDays: [28],
    });

    expect(report.results.length).toBeGreaterThanOrEqual(1);
    expect(report.metrics).toBeDefined();
  });

  test('#23 Respects lookbackDays', () => {
    const { runCalibrationBacktest } = getService();

    // One req closed recently (within 30d lookback)
    const recentReq = makeReq({
      opened_at: new Date(Date.now() - 50 * 86400000),
      closed_at: new Date(Date.now() - 10 * 86400000),
    });
    // One req closed 200 days ago (outside 30d lookback)
    const oldReq = makeReq({
      opened_at: new Date(Date.now() - 300 * 86400000),
      closed_at: new Date(Date.now() - 200 * 86400000),
    });

    const cand1 = makeCandidate(recentReq.req_id);
    const cand2 = makeCandidate(oldReq.req_id);
    const ev1 = makeEvent(cand1.candidate_id, recentReq.req_id, EventType.STAGE_CHANGE, new Date(Date.now() - 40 * 86400000));
    const ev2 = makeEvent(cand2.candidate_id, oldReq.req_id, EventType.STAGE_CHANGE, new Date(Date.now() - 250 * 86400000));

    const report = runCalibrationBacktest({
      requisitions: [recentReq, oldReq],
      candidates: [cand1, cand2],
      events: [ev1, ev2],
      users: [],
      hmFriction: [],
      config: DEFAULT_CONFIG,
      lookbackDays: 30,
      evaluationWindowDays: [14],
    });

    // Only the recent req should be included
    const testedReqIds = new Set(report.results.map(r => r.reqId));
    expect(testedReqIds.has(recentReq.req_id)).toBe(true);
    expect(testedReqIds.has(oldReq.req_id)).toBe(false);
  });

  test('#24 Respects maxReqs', () => {
    const { selectBacktestReqs } = getService();

    const reqs = Array.from({ length: 10 }, (_, i) =>
      makeReq({
        closed_at: new Date(Date.now() - (i + 1) * 86400000),
        opened_at: new Date(Date.now() - (i + 100) * 86400000),
      })
    );
    const cands = reqs.map(r => makeCandidate(r.req_id));
    const events = cands.map(c =>
      makeEvent(c.candidate_id, c.req_id, EventType.STAGE_CHANGE, new Date(Date.now() - 50 * 86400000))
    );

    const selected = selectBacktestReqs(reqs, cands, events, 365, 3);
    expect(selected.length).toBe(3);
  });

  test('#25 Null opened_at reqs excluded', () => {
    const { selectBacktestReqs } = getService();

    const goodReq = makeReq({
      opened_at: new Date(Date.now() - 100 * 86400000),
      closed_at: new Date(Date.now() - 10 * 86400000),
    });
    const badReq = makeReq({
      opened_at: null,
      closed_at: new Date(Date.now() - 10 * 86400000),
    });

    const cand1 = makeCandidate(goodReq.req_id);
    const cand2 = makeCandidate(badReq.req_id);
    const ev1 = makeEvent(cand1.candidate_id, goodReq.req_id, EventType.STAGE_CHANGE, new Date());
    const ev2 = makeEvent(cand2.candidate_id, badReq.req_id, EventType.STAGE_CHANGE, new Date());

    const selected = selectBacktestReqs([goodReq, badReq], [cand1, cand2], [ev1, ev2], 365, 50);
    expect(selected.some(r => r.req_id === goodReq.req_id)).toBe(true);
    expect(selected.some(r => r.req_id === badReq.req_id)).toBe(false);
  });
});

describe('Edge cases + Performance', () => {
  test('#26 Null target_start_date → actualOnTrack=false', () => {
    const { runCalibrationBacktest } = getService();
    const req = makeReq({
      opened_at: new Date(Date.now() - 120 * 86400000),
      closed_at: new Date(Date.now() - 10 * 86400000),
      target_start_date: null,
    });
    const cand = makeCandidate(req.req_id);
    const ev = makeEvent(cand.candidate_id, req.req_id, EventType.STAGE_CHANGE, new Date(Date.now() - 50 * 86400000));

    const report = runCalibrationBacktest({
      requisitions: [req],
      candidates: [cand],
      events: [ev],
      users: [],
      hmFriction: [],
      config: DEFAULT_CONFIG,
      evaluationWindowDays: [28],
    });

    for (const r of report.results) {
      expect(r.actualOnTrack).toBe(false);
    }
  });

  test('#27 Req closed before evaluation window → skipped', () => {
    const { runCalibrationBacktest } = getService();

    // Req that was open only 7 days — 28-day window would put eval date before opened_at
    const req = makeReq({
      opened_at: new Date(Date.now() - 20 * 86400000),
      closed_at: new Date(Date.now() - 13 * 86400000),
    });
    const cand = makeCandidate(req.req_id);
    const ev = makeEvent(cand.candidate_id, req.req_id, EventType.STAGE_CHANGE, new Date(Date.now() - 18 * 86400000));

    const report = runCalibrationBacktest({
      requisitions: [req],
      candidates: [cand],
      events: [ev],
      users: [],
      hmFriction: [],
      config: DEFAULT_CONFIG,
      evaluationWindowDays: [28], // eval = closed - 28 = before opened
    });

    // Should have 0 results because eval date is before opened_at
    expect(report.results).toHaveLength(0);
  });

  test('#28 Empty pipeline at eval date → valid result', () => {
    const { reconstructPipelineAtDate } = getService();
    const req = makeReq();
    // No candidates at all for this req
    const result = reconstructPipelineAtDate(req.req_id, [], [], new Date());
    expect(result).toEqual({});
  });

  test('#29 50 reqs < 500ms', () => {
    const { runCalibrationBacktest } = getService();

    const reqs = Array.from({ length: 50 }, (_, i) =>
      makeReq({
        opened_at: new Date(Date.now() - (i + 90) * 86400000),
        closed_at: new Date(Date.now() - (i + 1) * 86400000),
      })
    );
    const cands = reqs.map(r => makeCandidate(r.req_id));
    const events = cands.map(c =>
      makeStageChange(c.candidate_id, c.req_id, null, CanonicalStage.SCREEN, new Date(Date.now() - 50 * 86400000))
    );

    const t0 = performance.now();
    const report = runCalibrationBacktest({
      requisitions: reqs,
      candidates: cands,
      events,
      users: [],
      hmFriction: [],
      config: DEFAULT_CONFIG,
      evaluationWindowDays: [14],
      maxReqs: 50,
    });
    const elapsed = performance.now() - t0;

    expect(elapsed).toBeLessThan(500);
    expect(report.metrics).toBeDefined();
  });
});

// Stage entry comes from ANY event carrying a to_stage. An ATS records
// interviews, offers, hires and rejections as their own event types and never
// writes a STAGE_CHANGE for OFFER or HIRED, so a STAGE_CHANGE-only replay left
// those candidates parked at APPLIED.
describe('stage entry from any event type', () => {
  const ASOF = new Date(Date.UTC(2025, 8, 1));

  test('reconstructPipelineAtDate places a candidate by OFFER_EXTENDED', () => {
    const { reconstructPipelineAtDate } = getService();
    const req = makeReq();
    const cand = makeCandidate(req.req_id);
    const events = [
      makeEvent(cand.candidate_id, req.req_id, EventType.SCREEN_COMPLETED, new Date(Date.UTC(2025, 7, 1)), { to_stage: CanonicalStage.SCREEN }),
      makeEvent(cand.candidate_id, req.req_id, EventType.OFFER_EXTENDED, new Date(Date.UTC(2025, 7, 20)), { to_stage: CanonicalStage.OFFER }),
    ];

    const result = reconstructPipelineAtDate(req.req_id, [cand], events, ASOF, DEFAULT_CONFIG.stageMapping);

    expect(result[CanonicalStage.OFFER]).toBe(1);
    expect(result[CanonicalStage.APPLIED]).toBeUndefined();
  });

  test('reconstructPipelineAtDate reads mixed event types like STAGE_CHANGE', () => {
    const { reconstructPipelineAtDate } = getService();
    const req = makeReq();
    const cand = makeCandidate(req.req_id);
    const stageChangeOnly = [
      makeStageChange(cand.candidate_id, req.req_id, null, CanonicalStage.SCREEN, new Date(Date.UTC(2025, 7, 1))),
      makeStageChange(cand.candidate_id, req.req_id, CanonicalStage.SCREEN, CanonicalStage.ONSITE, new Date(Date.UTC(2025, 7, 15))),
    ];
    const mixedTypes = [
      makeEvent(cand.candidate_id, req.req_id, EventType.SCREEN_COMPLETED, new Date(Date.UTC(2025, 7, 1)), { to_stage: CanonicalStage.SCREEN }),
      makeEvent(cand.candidate_id, req.req_id, EventType.INTERVIEW_COMPLETED, new Date(Date.UTC(2025, 7, 15)), { to_stage: CanonicalStage.ONSITE }),
    ];

    const fromStageChange = reconstructPipelineAtDate(req.req_id, [cand], stageChangeOnly, ASOF, DEFAULT_CONFIG.stageMapping);
    const fromMixed = reconstructPipelineAtDate(req.req_id, [cand], mixedTypes, ASOF, DEFAULT_CONFIG.stageMapping);

    expect(fromMixed).toEqual(fromStageChange);
    expect(fromMixed[CanonicalStage.ONSITE]).toBe(1);
  });

  test('buildBenchmarksAsOf snapshots current_stage from an OFFER_EXTENDED event', () => {
    const { buildBenchmarksAsOf } = getService();
    const { buildForecastingBenchmarks } = require('../forecastingService');
    const req = makeReq({ opened_at: new Date(Date.UTC(2025, 6, 1)), closed_at: null, status: 'Open' as any });
    const cand = makeCandidate(req.req_id, { applied_at: new Date(Date.UTC(2025, 6, 5)) });
    const offerEvent = makeEvent(cand.candidate_id, req.req_id, EventType.OFFER_EXTENDED, new Date(Date.UTC(2025, 7, 10)), { to_stage: CanonicalStage.OFFER });

    buildBenchmarksAsOf(ASOF, [req], [cand], [offerEvent], [], [], DEFAULT_CONFIG);

    const snapshotted = buildForecastingBenchmarks.mock.calls[0][1];
    expect(snapshotted[0].current_stage).toBe(CanonicalStage.OFFER);
  });

  test('buildBenchmarksAsOf keeps the last pipeline stage, not a terminal one', () => {
    const { buildBenchmarksAsOf } = getService();
    const { buildForecastingBenchmarks } = require('../forecastingService');
    const req = makeReq({ opened_at: new Date(Date.UTC(2025, 6, 1)), closed_at: null, status: 'Open' as any });
    const cand = makeCandidate(req.req_id, {
      applied_at: new Date(Date.UTC(2025, 6, 5)),
      rejected_at: new Date(Date.UTC(2025, 7, 20)),
      disposition: CandidateDisposition.Rejected,
    });
    const events = [
      makeEvent(cand.candidate_id, req.req_id, EventType.SCREEN_COMPLETED, new Date(Date.UTC(2025, 7, 10)), { to_stage: CanonicalStage.SCREEN }),
      makeEvent(cand.candidate_id, req.req_id, EventType.REJECTION_SENT, new Date(Date.UTC(2025, 7, 20)), { to_stage: CanonicalStage.REJECTED }),
    ];

    buildBenchmarksAsOf(ASOF, [req], [cand], events, [], [], DEFAULT_CONFIG);

    const snapshotted = buildForecastingBenchmarks.mock.calls[0][1];
    expect(snapshotted[0].current_stage).toBe(CanonicalStage.SCREEN);
    expect(snapshotted[0].disposition).toBe(CandidateDisposition.Rejected);
  });

  test('determineActualBindingConstraint sees stages recorded by ATS event types', () => {
    const { determineActualBindingConstraint } = getService();
    const req = makeReq();
    const hired = makeCandidate(req.req_id, {
      disposition: CandidateDisposition.Hired,
      hired_at: new Date(Date.UTC(2025, 8, 1)),
    });
    // Longest stay is HM_SCREEN (30 days), recorded only by ATS event types.
    const events = [
      makeEvent(hired.candidate_id, req.req_id, EventType.SCREEN_COMPLETED, new Date(Date.UTC(2025, 6, 1)), { to_stage: CanonicalStage.SCREEN }),
      makeEvent(hired.candidate_id, req.req_id, EventType.INTERVIEW_COMPLETED, new Date(Date.UTC(2025, 6, 8)), { to_stage: CanonicalStage.HM_SCREEN }),
      makeEvent(hired.candidate_id, req.req_id, EventType.FEEDBACK_SUBMITTED, new Date(Date.UTC(2025, 6, 20)), { to_stage: CanonicalStage.HM_SCREEN }),
      makeEvent(hired.candidate_id, req.req_id, EventType.INTERVIEW_COMPLETED, new Date(Date.UTC(2025, 7, 7)), { to_stage: CanonicalStage.ONSITE }),
      makeEvent(hired.candidate_id, req.req_id, EventType.OFFER_EXTENDED, new Date(Date.UTC(2025, 7, 12)), { to_stage: CanonicalStage.OFFER }),
      makeEvent(hired.candidate_id, req.req_id, EventType.OFFER_ACCEPTED, new Date(Date.UTC(2025, 7, 15)), { to_stage: CanonicalStage.HIRED }),
    ];

    const constraint: ConstraintType | null = determineActualBindingConstraint(
      req.req_id, events, [hired], DEFAULT_CONFIG.stageMapping
    );

    expect(constraint).toBe('hm-responsiveness');
  });

  test('determineActualBindingConstraint anchors a stay at its first event', () => {
    const { determineActualBindingConstraint } = getService();
    const req = makeReq();
    const hired = makeCandidate(req.req_id, {
      disposition: CandidateDisposition.Hired,
      hired_at: new Date(Date.UTC(2025, 8, 1)),
    });
    // SCREEN entered on Jul 1 and left on Aug 1 (31 days) with repeat events
    // inside it; ONSITE lasts 10 days. Anchoring on the last SCREEN event
    // would wrongly make ONSITE the longest stay.
    const events = [
      makeStageChange(hired.candidate_id, req.req_id, null, CanonicalStage.SCREEN, new Date(Date.UTC(2025, 6, 1))),
      makeEvent(hired.candidate_id, req.req_id, EventType.FEEDBACK_SUBMITTED, new Date(Date.UTC(2025, 6, 28)), { to_stage: CanonicalStage.SCREEN }),
      makeStageChange(hired.candidate_id, req.req_id, CanonicalStage.SCREEN, CanonicalStage.ONSITE, new Date(Date.UTC(2025, 7, 1))),
      makeEvent(hired.candidate_id, req.req_id, EventType.OFFER_EXTENDED, new Date(Date.UTC(2025, 7, 11)), { to_stage: CanonicalStage.OFFER }),
    ];

    const constraint: ConstraintType | null = determineActualBindingConstraint(
      req.req_id, events, [hired], DEFAULT_CONFIG.stageMapping
    );

    expect(constraint).toBe('recruiter-capacity');
  });
});
