/**
 * useMetricsCalculation hook tests
 *
 * Tests the metrics pipeline orchestration:
 * - Dispatch sequence (operations, metrics, data-ready flags)
 * - Prior period comparison calculation
 * - Empty-state handling (no requisitions → no calculation)
 * - Selected recruiter detail refresh
 *
 * Uses real timers with a delay helper because the hook chains
 * setTimeout (debounce) → requestAnimationFrame → async yields,
 * which is hard to flush with fake timers.
 *
 * NOTE: CRA sets `resetMocks: true`, so all jest.fn() implementations
 * are cleared between tests. We use explicit factories to avoid loading
 * the real services barrel (which has import.meta.url), then re-establish
 * return values in beforeEach.
 */

import { renderHook, act } from '@testing-library/react';
import { useMetricsCalculation } from '../useMetricsCalculation';
import type { DashboardState } from '../../types';
import type { DashboardAction } from '../useDashboardContext';
import { DEFAULT_CONFIG } from '../../types/config';
import { subDays } from 'date-fns';

// Mock the worker loader to avoid import.meta.url in Jest
jest.mock('../../workers/metricsWorkerLoader', () => ({
  getMetricsWorker: jest.fn().mockReturnValue(null), // Force main-thread fallback
  terminateMetricsWorker: jest.fn(),
}));

// Mock metricsEngine to avoid loading the real module
jest.mock('../../services/metricsEngine', () => ({
  buildEventIndex: jest.fn().mockReturnValue({ byCandidateId: new Map(), byReqId: new Map() }),
  datasetRecordsOutreach: jest.fn().mockReturnValue(false),
  // Plain function: resetMocks would clear a jest.fn's return value.
  collectScreensByPerformer: () => new Map(),
  calculateTeamScreenYield: () => null,
  calculateTimeAttribution: () => null,
  funnelStagesRecorded: () => new Set(),
  calculateFunnelConversionMetrics: () => undefined,
  screenYieldClockFor: () => ({ asOf: new Date(0), heldBookings: new Set(), screenMaturityHours: null }),
  UNATTRIBUTED_RECRUITER_ID: '__unattributed__',
  // The board and prior-period rules are what these tests exercise: the real ones.
  isOnRecruiterBoard: (...args: any[]) => jest.requireActual('../../services/metricsEngine').isOnRecruiterBoard(...args),
  averageProductivityIndex: (...args: any[]) => jest.requireActual('../../services/metricsEngine').averageProductivityIndex(...args),
  isActiveReqInWindow: (...args: any[]) => jest.requireActual('../../services/metricsEngine').isActiveReqInWindow(...args),
}));

// The Productivity report is its own service's concern; here only what the
// main thread hands it and what it dispatches matter.
jest.mock('../../services/recruiterProductivityService', () => ({
  measureRecruiterProductivity: jest.fn(),
  establishedSourcerIdsOf: jest.fn(),
}));

// The store's interview classification (booked-length medians) is worked out
// only when a Worker on a slice asks; here only what is asked and sent matter.
jest.mock('../../services/interviewContext', () => ({
  interviewContextOf: jest.fn(),
}));

// The run's interview classification is the services' concern; the services here are mocks.
jest.mock('../../services/hmHeldInterviews', () => ({
  hmInterviewSourceOf: () => ({ sittings: [], unplacedEvents: [] }),
  sittingRulesOf: () => ({}),
}));

// Explicit factory avoids loading the real barrel (import.meta.url in forecastingService)
jest.mock('../../services', () => ({
  normalizeEventStages: jest.fn(),
  calculateOverviewMetrics: jest.fn(),
  calculateRecruiterSummaries: jest.fn(),
  calculateRecruiterSummary: jest.fn(),
  calculateWeeklyTrends: jest.fn(),
  calculateHMFrictionMetrics: jest.fn(),
  createHMWeightsMap: jest.fn(),
  calculateAllComplexityScores: jest.fn(),
  calculateQualityMetrics: jest.fn(),
}));

function overviewFixture() {
  return {
    totalHires: 5,
    totalWeightedHires: 7.5,
    totalOffers: 10,
    totalOfferAcceptanceRate: 0.5,
    medianTTF: 30,
    stalledReqCount: 2,
    recruiterSummaries: [
      {
        recruiterId: 'r1',
        productivityIndex: 80,
        outcomes: { hires: 3, offersExtended: 5, offerAcceptanceRate: 0.6, timeToFillMedian: 25 },
        weighted: { weightedHires: 4 },
        aging: { stalledReqs: { count: 1 } },
      },
    ],
    recruiterPriorPeriods: {},
  };
}

// Helper: create a minimal valid state
function createState(overrides: Partial<DashboardState> = {}): DashboardState {
  const now = new Date();
  return {
    dataStore: {
      requisitions: [{ id: 'r1', title: 'Eng', status: 'open' }] as any[],
      candidates: [{ id: 'c1', name: 'Test' }] as any[],
      events: [],
      users: [{ id: 'u1', name: 'Recruiter' }] as any[],
      config: DEFAULT_CONFIG,
      dataHealth: {
        candidatesMissingFirstContact: { count: 0, percentage: 0 },
        eventsMissingActor: { count: 0, percentage: 0 },
        reqsMissingLevel: { count: 0, percentage: 0 },
        reqsMissingJobFamily: { count: 0, percentage: 0 },
        unmappedStagesCount: 0,
        overallHealthScore: 100,
        lowConfidenceMetrics: [],
      },
      lastImportAt: now.toISOString(),
      importSource: 'csv',
    },
    filters: {
      dateRange: { startDate: subDays(now, 30), endDate: now },
      useWeighted: false,
      normalizeByLoad: false,
    },
    overview: null,
    selectedRecruiterId: null,
    recruiterDetail: null,
    hmFriction: [],
    qualityMetrics: null,
    weeklyTrends: [],
    isLoading: false,
    loadingState: {} as any,
    loadingStatus: null,
    error: null,
    ccWorkerData: null,
    workerCCDone: false,
    ...overrides,
  };
}

// Wait for debounce (300ms) + rAF + async yields + cleanup (500ms) + margin
const delay = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

async function waitForPipeline() {
  await act(async () => {
    await delay(1000);
  });
}

describe('useMetricsCalculation', () => {
  let dispatch: jest.Mock;
  let services: any;

  beforeEach(() => {
    dispatch = jest.fn();

    // CRA resetMocks: true clears mock implementations between tests.
    // Re-establish return values via require (same mock module instances).
    services = require('../../services');
    services.normalizeEventStages.mockReturnValue([]);
    // The main-thread run reads one interview context (an empty one here).
    require('../../services/interviewContext').interviewContextOf.mockReturnValue({
      classification: { sittings: [] }, bookedKits: new Set(), lengthMedians: null, personKeyOf: () => null,
    });
    services.calculateOverviewMetrics.mockReturnValue(overviewFixture());
    const summary = {
      recruiterId: 'r1',
      productivityIndex: 80,
      activeReqLoad: 1,
      outcomes: { hires: 3, offersExtended: 5, offerAcceptanceRate: 0.6, timeToFillMedian: 25 },
      executionVolume: { outreachSent: 10 },
      weighted: { weightedHires: 4 },
      aging: { stalledReqs: { count: 1 } },
      timeAttribution: {
        recruiterControlledTime: { leadToFirstAction: null, screenToSubmittal: null },
        hmControlledTime: { feedbackLatency: null, decisionLatency: null },
        opsControlledTime: { offerApprovalLatency: null, available: false },
      },
    };
    // The pipeline builds every leaderboard row in one engine call.
    services.calculateRecruiterSummaries.mockReturnValue([summary]);
    services.calculateRecruiterSummary.mockReturnValue(summary);
    services.calculateWeeklyTrends.mockReturnValue([{ week: '2026-W01', hires: 2 }]);
    services.calculateHMFrictionMetrics.mockReturnValue([{ hmId: 'hm1', frictionScore: 30 }]);
    services.createHMWeightsMap.mockReturnValue(new Map());
    services.calculateAllComplexityScores.mockReturnValue(new Map());
    services.calculateQualityMetrics.mockReturnValue({ overallScore: 85 });
  });

  it('does NOT calculate when requisitions are empty', async () => {
    const state = createState({
      dataStore: {
        ...createState().dataStore,
        requisitions: [],
      },
    });

    renderHook(() => useMetricsCalculation(state, dispatch));

    await delay(500);

    const loadingCalls = dispatch.mock.calls.filter(
      ([a]: [DashboardAction]) => a.type === 'SET_LOADING'
    );
    expect(loadingCalls).toHaveLength(0);
  });

  it('dispatches SET_LOADING true immediately when data exists', async () => {
    const state = createState();

    renderHook(() => useMetricsCalculation(state, dispatch));

    await delay(50);
    expect(dispatch).toHaveBeenCalledWith({ type: 'SET_LOADING', payload: true });
  });

  it('dispatches correct metric types after debounce (main-thread fallback)', async () => {
    const state = createState();

    renderHook(() => useMetricsCalculation(state, dispatch));

    await waitForPipeline();

    const types = dispatch.mock.calls.map(([a]: [DashboardAction]) => a.type);

    expect(types).toContain('SET_LOADING');
    expect(types).toContain('SET_HM_FRICTION');
    expect(types).toContain('SET_DATA_READY');
    expect(types).toContain('SET_OVERVIEW');
    expect(types).toContain('SET_WEEKLY_TRENDS');
    expect(types).toContain('SET_QUALITY_METRICS');
  });

  it('sets isFullyReady at end of pipeline', async () => {
    const state = createState();

    renderHook(() => useMetricsCalculation(state, dispatch));

    await waitForPipeline();

    const readyCalls = dispatch.mock.calls.filter(
      ([a]: [DashboardAction]) =>
        a.type === 'SET_DATA_READY' && (a as any).payload.isFullyReady === true
    );
    expect(readyCalls.length).toBeGreaterThanOrEqual(1);
  });

  it('calculates prior period when date range is valid (<=365 days)', async () => {
    const state = createState(); // 30-day range

    renderHook(() => useMetricsCalculation(state, dispatch));

    await waitForPipeline();

    expect(services.calculateOverviewMetrics).toHaveBeenCalledTimes(2);
  });

  it('measures the prior period over a window as long as the current one, ending the millisecond before it', async () => {
    // The 30-day range starts at now minus 30 days, keeping the time of day.
    // The prior used to end a whole day before that start, leaving a day in
    // neither window.
    const state = createState();

    renderHook(() => useMetricsCalculation(state, dispatch));

    await waitForPipeline();

    const { startDate, endDate } = state.filters.dateRange;
    const priorRange = services.calculateOverviewMetrics.mock.calls[1][5].dateRange;
    expect(priorRange.endDate.getTime()).toBe(startDate.getTime() - 1);
    expect(priorRange.endDate.getTime() - priorRange.startDate.getTime())
      .toBe(endDate.getTime() - startDate.getTime());
  });

  it('skips prior period when date range exceeds 365 days', async () => {
    const now = new Date();
    const state = createState({
      filters: {
        dateRange: { startDate: subDays(now, 400), endDate: now },
        useWeighted: false,
        normalizeByLoad: false,
      },
    });

    renderHook(() => useMetricsCalculation(state, dispatch));

    await waitForPipeline();

    expect(services.calculateOverviewMetrics).toHaveBeenCalledTimes(1);
  });

  it('skips the prior period when it would start before the admin data window', async () => {
    const now = new Date();
    // 90 days back, and the 90 days before that reach past a 180-day window.
    const state = createState({
      filters: {
        dateRange: { startDate: subDays(now, 90), endDate: now },
        useWeighted: false,
        normalizeByLoad: false,
      },
    });
    state.dataStore.config = { ...DEFAULT_CONFIG, dataWindowDays: 180 };

    renderHook(() => useMetricsCalculation(state, dispatch));

    await waitForPipeline();

    expect(services.calculateOverviewMetrics).toHaveBeenCalledTimes(1);
    const overviews = dispatch.mock.calls.filter(([a]: [DashboardAction]) => a.type === 'SET_OVERVIEW');
    const overview = overviews[overviews.length - 1][0].payload;
    expect(overview.priorPeriod).toBeUndefined();
    expect(overview.recruiterPriorPeriods).toEqual({});
  });

  it('keeps the prior period when it starts inside the admin data window', async () => {
    const state = createState(); // 30-day range; its prior starts ~61 days back
    state.dataStore.config = { ...DEFAULT_CONFIG, dataWindowDays: 180 };

    renderHook(() => useMetricsCalculation(state, dispatch));

    await waitForPipeline();

    expect(services.calculateOverviewMetrics).toHaveBeenCalledTimes(2);
    const overviews = dispatch.mock.calls.filter(([a]: [DashboardAction]) => a.type === 'SET_OVERVIEW');
    expect(overviews[overviews.length - 1][0].payload.priorPeriod).toBeDefined();
  });

  it('dispatches SET_RECRUITER_DETAIL null when no recruiter selected', async () => {
    const state = createState({ selectedRecruiterId: null });

    renderHook(() => useMetricsCalculation(state, dispatch));

    await waitForPipeline();

    const detailCalls = dispatch.mock.calls.filter(
      ([a]: [DashboardAction]) => a.type === 'SET_RECRUITER_DETAIL'
    );
    // Recruiter-detail effect fires (null) + main pipeline dispatches null
    expect(detailCalls.length).toBeGreaterThanOrEqual(1);
    expect(detailCalls[0][0].payload).toBeNull();
  });

  it('dispatches recruiter detail when recruiter is selected', async () => {
    const state = createState({ selectedRecruiterId: 'r1' });

    renderHook(() => useMetricsCalculation(state, dispatch));

    await waitForPipeline();

    const detailCalls = dispatch.mock.calls.filter(
      ([a]: [DashboardAction]) => a.type === 'SET_RECRUITER_DETAIL'
    );
    // Recruiter-detail effect fires (null from overview lookup since overview starts null),
    // then main pipeline dispatches the computed detail.
    expect(detailCalls.length).toBeGreaterThanOrEqual(1);
    // The last SET_RECRUITER_DETAIL should have the computed summary
    const lastDetail = detailCalls[detailCalls.length - 1][0].payload;
    expect(lastDetail).toEqual(
      expect.objectContaining({ recruiterId: 'r1' })
    );
  });

  it('works the held series out over the unfiltered data\'s interview stages, and keeps the clock beside the trends', async () => {
    const state = createState();
    // The provider's answer over the store before the source filter.
    const stages = { SCREEN: true, HM_SCREEN: false, ONSITE: true };
    renderHook(() => useMetricsCalculation(state, dispatch, null, stages));

    await waitForPipeline();

    expect(services.calculateWeeklyTrends).toHaveBeenCalledTimes(1);
    const options = services.calculateWeeklyTrends.mock.calls[0][6];
    expect(options.interviewStages).toBe(stages);
    expect(options.now).toBeInstanceOf(Date);
    // The org's scorecard-only switch rides along; unset in the config means on.
    expect(options.countScorecardOnlyInterviews).toBe(true);
    const set = dispatch.mock.calls.map(([a]: [DashboardAction]) => a).find(a => a.type === 'SET_WEEKLY_TRENDS') as any;
    expect(set.asOf).toBe(options.now);
  });

  it('hands the held series the org\'s scorecard-only switch when it is off', async () => {
    const state = createState();
    state.dataStore.config = { ...DEFAULT_CONFIG, countScorecardOnlyInterviews: false };
    renderHook(() => useMetricsCalculation(state, dispatch, null, { SCREEN: true, HM_SCREEN: true, ONSITE: true }));

    await waitForPipeline();

    expect(services.calculateWeeklyTrends).toHaveBeenCalledTimes(1);
    expect(services.calculateWeeklyTrends.mock.calls[0][6].countScorecardOnlyInterviews).toBe(false);
  });

  it('works the Productivity report out on the main thread too, at the trends clock, with the page\'s inputs', async () => {
    // No Worker (development, or after a fallback): without this the page and
    // Overview's columns never get a report.
    const productivity = require('../../services/recruiterProductivityService');
    const report = { team: {}, rows: [] };
    productivity.measureRecruiterProductivity.mockReturnValue(report);
    const state = createState();
    const stages = { SCREEN: true, HM_SCREEN: true, ONSITE: true };
    const inputs = { sourcerIds: ['src-1'], finalInterviewsRecorded: true, sourceCreditRecorded: false, establishedSourcerIds: ['src-1', 'src-2'] };
    renderHook(() => useMetricsCalculation(state, dispatch, null, stages, inputs));

    await waitForPipeline();

    expect(productivity.measureRecruiterProductivity).toHaveBeenCalledTimes(1);
    const given = productivity.measureRecruiterProductivity.mock.calls[0][0];
    expect(given).toMatchObject({
      interviewStages: stages, sourcerIds: ['src-1'], finalInterviewsRecorded: true, sourceCreditRecorded: false,
      establishedSourcerIds: ['src-1', 'src-2'],
    });
    const actions = dispatch.mock.calls.map(([a]: [DashboardAction]) => a) as any[];
    const trends = actions.find(a => a.type === 'SET_WEEKLY_TRENDS');
    expect(given.asOf).toBe(trends.asOf);
    expect(actions.find(a => a.type === 'SET_PRODUCTIVITY_REPORT')?.payload).toBe(report);
  });

  it('classifies the interviews once per run, at the run\'s one clock, and hands that classification to HM friction', async () => {
    // R7: friction, the Overview and decision waits read the same
    // classification as screens held and Productivity, never a second one
    // taken a moment later (which missed the shared cache and classified again).
    const context = require('../../services/interviewContext');
    const classification = { sittings: [], unplacedEvents: [] };
    const bookedKits = new Set(['onsite panel']);
    context.interviewContextOf.mockReturnValue({ classification, bookedKits, lengthMedians: null, personKeyOf: () => null });
    renderHook(() => useMetricsCalculation(createState(), dispatch, null));

    await waitForPipeline();

    expect(context.interviewContextOf).toHaveBeenCalledTimes(1);
    const runAsOf = context.interviewContextOf.mock.calls[0][2];
    const frictionOptions = services.calculateHMFrictionMetrics.mock.calls[0][6];
    expect(frictionOptions.classification).toBe(classification);
    expect(frictionOptions.bookedKits).toBe(bookedKits);
    expect(frictionOptions.asOf).toBe(runAsOf);
    expect(services.calculateOverviewMetrics.mock.calls[0][10].interviews).toBe(classification);
  });

  it('on a source-filtered slice with no medians kept, works the store\'s medians out once and hands them to the run', async () => {
    const context = require('../../services/interviewContext');
    const medians = { byPerson: new Map(), byStage: new Map([['SCREEN', { minutes: 30, n: 40 }]]), keyOf: (id: string | null | undefined) => id ?? null };
    context.interviewContextOf.mockImplementation((_e: unknown, _c: unknown, _at: Date, options: any) => ({
      classification: { sittings: [] }, bookedKits: new Set(),
      lengthMedians: options.rowsAreStore === false ? options.storeLengthMedians ?? null : medians,
      personKeyOf: () => null,
    }));
    const state = createState();
    const storeCandidates = [...state.dataStore.candidates, { candidate_id: 'other' }] as any[];
    const storeEvents = [] as any[];
    renderHook(() => useMetricsCalculation(state, dispatch, null, undefined, undefined, storeCandidates, undefined, storeEvents));

    await waitForPipeline();

    const calls = context.interviewContextOf.mock.calls;
    expect(calls).toHaveLength(2);
    expect(calls[0][0]).toBe(storeEvents);
    expect(calls[0][1]).toBe(storeCandidates);
    expect(calls[1][3]).toMatchObject({ rowsAreStore: false, storeLengthMedians: medians });
  });

  it('asks the store before the source filter who sources, inside the run, and re-works only the report for new Juicebox people', async () => {
    const productivity = require('../../services/recruiterProductivityService');
    productivity.measureRecruiterProductivity.mockReturnValue({ version: 1, selection: ['jb-1'], rows: [] });
    productivity.establishedSourcerIdsOf.mockReturnValue(new Set(['src-1']));
    const state = createState({ productivityReport: { version: 1, selection: ['jb-1'], rows: [], sourcerIds: [] } as any });
    const store = [...state.dataStore.candidates, { candidate_id: 'referral-only' }] as any[];
    const { rerender } = renderHook(
      ({ ids }: { ids: string[] }) => useMetricsCalculation(state, dispatch, null, undefined, { sourcerIds: ids }, store),
      { initialProps: { ids: [] as string[] } }
    );
    // Nothing walks the store while rendering.
    expect(productivity.establishedSourcerIdsOf).not.toHaveBeenCalled();

    await waitForPipeline();

    expect(productivity.establishedSourcerIdsOf).toHaveBeenCalledWith(store);
    expect(productivity.measureRecruiterProductivity).toHaveBeenCalledTimes(1);
    const first = productivity.measureRecruiterProductivity.mock.calls[0][0];
    expect(first.establishedSourcerIds).toEqual(['src-1']);

    const report = { version: 1, selection: ['jb-1'], rows: [], sourcerIds: ['jb-1'] };
    productivity.measureRecruiterProductivity.mockReturnValue(report);
    dispatch.mockClear();
    await act(async () => { rerender({ ids: ['jb-1'] }); });

    // Only the report again, from the run's own inputs: no other phase reruns.
    expect(productivity.measureRecruiterProductivity).toHaveBeenCalledTimes(2);
    const second = productivity.measureRecruiterProductivity.mock.calls[1][0];
    expect(second).toMatchObject({ sourcerIds: ['jb-1'], establishedSourcerIds: ['src-1'] });
    expect(second.asOf).toBe(first.asOf);
    expect(second.complexityScores).toBe(first.complexityScores);
    expect(services.calculateWeeklyTrends).toHaveBeenCalledTimes(1);
    expect(dispatch).toHaveBeenCalledWith({ type: 'REPLACE_PRODUCTIVITY_REPORT', payload: report });
    expect(dispatch).not.toHaveBeenCalledWith({ type: 'SET_REFRESHING', payload: true });
  });

  it('returns refreshMetrics function', () => {
    const state = createState();
    const { result } = renderHook(() => useMetricsCalculation(state, dispatch));
    expect(typeof result.current.refreshMetrics).toBe('function');
  });

  it('dispatches SET_LOADING false when pipeline completes', async () => {
    const state = createState();

    renderHook(() => useMetricsCalculation(state, dispatch));

    await waitForPipeline();

    const loadingFalse = dispatch.mock.calls.filter(
      ([a]: [DashboardAction]) => a.type === 'SET_LOADING' && a.payload === false
    );
    expect(loadingFalse.length).toBeGreaterThanOrEqual(1);
  });

  it('clears loading even when a service function throws', async () => {
    // Simulate a crash in the metrics pipeline
    services.normalizeEventStages.mockImplementation(() => {
      throw new Error('Simulated crash');
    });

    const state = createState();
    renderHook(() => useMetricsCalculation(state, dispatch));

    await waitForPipeline();

    // Loading should still be cleared despite the error
    const loadingFalse = dispatch.mock.calls.filter(
      ([a]: [DashboardAction]) => a.type === 'SET_LOADING' && a.payload === false
    );
    expect(loadingFalse.length).toBeGreaterThanOrEqual(1);
  });

  it('final dispatch is always SET_LOADING false (never stuck on true)', async () => {
    const state = createState();
    renderHook(() => useMetricsCalculation(state, dispatch));

    await waitForPipeline();

    // Find the last SET_LOADING dispatch
    const loadingCalls = dispatch.mock.calls.filter(
      ([a]: [DashboardAction]) => a.type === 'SET_LOADING'
    );
    expect(loadingCalls.length).toBeGreaterThanOrEqual(2);
    // The very last one must be false
    const lastLoading = loadingCalls[loadingCalls.length - 1][0];
    expect(lastLoading.payload).toBe(false);
  });
});

// ===== Integration test: recruiter change during in-flight Worker calc =====

describe('useMetricsCalculation — recruiter race (Worker path)', () => {
  let dispatch: jest.Mock;
  let services: any;
  let mockWorkerLoader: any;

  // Fake Worker that queues messages and processes them on demand
  class FakeWorker {
    private listeners: Map<string, Set<Function>> = new Map();
    public postMessageCalls: any[] = [];
    public terminated = false;

    addEventListener(type: string, fn: Function) {
      if (!this.listeners.has(type)) this.listeners.set(type, new Set());
      this.listeners.get(type)!.add(fn);
    }
    removeEventListener(type: string, fn: Function) {
      this.listeners.get(type)?.delete(fn);
    }
    postMessage(data: any) {
      this.postMessageCalls.push(data);
    }
    terminate() {
      this.terminated = true;
    }
    // Simulate Worker sending a message back to main thread
    simulateMessage(data: any) {
      // Snapshot first: like a real event dispatch, a listener added while
      // this message is being delivered must not receive this message.
      const fns = [...(this.listeners.get('message') ?? [])];
      for (const fn of fns) fn({ data });
    }
  }

  let fakeWorker: FakeWorker;

  beforeEach(() => {
    dispatch = jest.fn();
    fakeWorker = new FakeWorker();

    // Make getMetricsWorker return our fake
    mockWorkerLoader = require('../../workers/metricsWorkerLoader');
    mockWorkerLoader.getMetricsWorker.mockReturnValue(fakeWorker);
    mockWorkerLoader.terminateMetricsWorker.mockImplementation(() => {
      fakeWorker.terminated = true;
    });

    services = require('../../services');
    services.normalizeEventStages.mockReturnValue([]);
    // The main-thread run reads one interview context (an empty one here).
    require('../../services/interviewContext').interviewContextOf.mockReturnValue({
      classification: { sittings: [] }, bookedKits: new Set(), lengthMedians: null, personKeyOf: () => null,
    });
    services.calculateOverviewMetrics.mockReturnValue({
      totalHires: 5, recruiterSummaries: [],
    });
    const workerSummary = {
      recruiterId: 'r1', activeReqLoad: 1,
      outcomes: { hires: 3, offersExtended: 5 },
      executionVolume: { outreachSent: 10 },
      weighted: { weightedHires: 4 },
      aging: { stalledReqs: { count: 1 } },
      timeAttribution: {
        recruiterControlledTime: { leadToFirstAction: null, screenToSubmittal: null },
        hmControlledTime: { feedbackLatency: null, decisionLatency: null },
        opsControlledTime: { offerApprovalLatency: null, available: false },
      },
    };
    services.calculateRecruiterSummaries.mockReturnValue([workerSummary]);
    services.calculateRecruiterSummary.mockReturnValue(workerSummary);
    services.calculateWeeklyTrends.mockReturnValue([]);
    services.calculateHMFrictionMetrics.mockReturnValue([]);
    services.createHMWeightsMap.mockReturnValue(new Map());
    services.calculateAllComplexityScores.mockReturnValue(new Map());
    services.calculateQualityMetrics.mockReturnValue({ overallScore: 85 });
  });

  // WORKER_ACK_TIMEOUT_MS in useMetricsCalculation.ts (not exported).
  const WORKER_ACK_TIMEOUT_MS = 5_000;

  it('a no-op filter dispatch keeps the Worker-ack fallback armed', async () => {
    // SET_FILTERS always allocates a new filters object, so "Clear all filters"
    // with nothing filtered re-runs the effect even though datasetVersion is
    // unchanged. That must not disarm the in-flight fallback timers — otherwise
    // a Worker that then dies leaves the UI on a permanent spinner.
    const state = createState();
    const { rerender } = renderHook(
      ({ s }: { s: DashboardState }) => useMetricsCalculation(s, dispatch),
      { initialProps: { s: state } }
    );

    await act(async () => { await delay(400); });
    expect(fakeWorker.postMessageCalls.some(m => m.type === 'calculate')).toBe(true);

    services.normalizeEventStages.mockClear();
    dispatch.mockClear();

    // Same data, same filter values — a new object identity only.
    await act(async () => {
      rerender({ s: { ...state, filters: { ...state.filters } } });
    });

    // The Worker never answers. The ack timeout must still fire and fall back.
    await act(async () => { await delay(WORKER_ACK_TIMEOUT_MS + 800); });

    expect(services.normalizeEventStages).toHaveBeenCalled();
    const loadingFalse = dispatch.mock.calls.filter(
      ([a]: [DashboardAction]) => a.type === 'SET_LOADING' && a.payload === false
    );
    expect(loadingFalse.length).toBeGreaterThanOrEqual(1);
  }, 20_000);

  it('does NOT send selectedRecruiterId in full calculate postMessage', async () => {
    const state = createState({ selectedRecruiterId: 'r1' });
    renderHook(() => useMetricsCalculation(state, dispatch));

    // Wait for debounce to fire
    await act(async () => { await delay(400); });

    const calcMsg = fakeWorker.postMessageCalls.find(m => m.type === 'calculate');
    expect(calcMsg).toBeDefined();
    // selectedRecruiterId should NOT be in the message
    expect(calcMsg.selectedRecruiterId).toBeUndefined();
  });

  it('sends recruiter-detail message from the fast-path effect', async () => {
    const state = createState({ selectedRecruiterId: 'r1' });
    renderHook(() => useMetricsCalculation(state, dispatch));

    // Fast-path effect fires immediately (no debounce)
    await act(async () => { await delay(50); });

    const detailMsg = fakeWorker.postMessageCalls.find(m => m.type === 'recruiter-detail');
    expect(detailMsg).toBeDefined();
    expect(detailMsg.selectedRecruiterId).toBe('r1');
  });

  it('stale Phase 8 detail does NOT overwrite current selection', async () => {
    // Start with r1 selected — use a stable base state so rerender doesn't trigger main effect
    const baseState = createState({ selectedRecruiterId: 'r1' });
    const { rerender } = renderHook(
      ({ s, d }) => useMetricsCalculation(s, d),
      { initialProps: { s: baseState, d: dispatch } }
    );

    await act(async () => { await delay(400); });

    const calcMsg = fakeWorker.postMessageCalls.find(m => m.type === 'calculate');
    expect(calcMsg).toBeDefined();

    // Change selection to r2 (same base state, only selectedRecruiterId differs)
    const state2 = { ...baseState, selectedRecruiterId: 'r2' as string | null };
    await act(async () => {
      rerender({ s: state2, d: dispatch });
      await delay(50);
    });

    // Clear dispatch history to only check post-rerender behavior
    dispatch.mockClear();

    // NOW simulate Worker sending stale Phase 8 detail for r1 (arrives after user changed to r2)
    await act(async () => {
      fakeWorker.simulateMessage({
        id: calcMsg!.id, type: 'recruiter-detail',
        data: { recruiterId: 'r1', stale: true },
      });
      await delay(50);
    });

    // The stale r1 detail should NOT have been dispatched (gated by selectedRecruiterIdRef)
    const detailCalls = dispatch.mock.calls.filter(
      ([a]: [DashboardAction]) => a.type === 'SET_RECRUITER_DETAIL'
    );
    for (const [action] of detailCalls) {
      expect(action.payload?.recruiterId).not.toBe('r1');
    }
  });

  it('re-requests recruiter detail after full calc completes', async () => {
    const state = createState({ selectedRecruiterId: 'r1' });
    renderHook(() => useMetricsCalculation(state, dispatch));

    await act(async () => { await delay(400); });

    const calcMsg = fakeWorker.postMessageCalls.find(m => m.type === 'calculate');
    expect(calcMsg).toBeDefined();

    // Clear postMessage history to track retry
    fakeWorker.postMessageCalls.length = 0;

    // Simulate Worker completing full calc
    await act(async () => {
      fakeWorker.simulateMessage({ id: calcMsg!.id, type: 'ack' });
      fakeWorker.simulateMessage({ id: calcMsg!.id, type: 'recruiter-detail', data: null });
      fakeWorker.simulateMessage({ id: calcMsg!.id, type: 'complete' });
      await delay(50);
    });

    // After 'complete', the hook should have sent a retry recruiter-detail
    const retryMsg = fakeWorker.postMessageCalls.find(m => m.type === 'recruiter-detail');
    expect(retryMsg).toBeDefined();
    expect(retryMsg.selectedRecruiterId).toBe('r1');
  });

  it('retry after complete uses current selection, not original', async () => {
    // Start with r1 — use stable base state so rerender doesn't trigger new full calc
    const baseState = createState({ selectedRecruiterId: 'r1' });
    const { rerender } = renderHook(
      ({ s, d }) => useMetricsCalculation(s, d),
      { initialProps: { s: baseState, d: dispatch } }
    );

    await act(async () => { await delay(400); });

    const calcMsg = fakeWorker.postMessageCalls.find(m => m.type === 'calculate');
    expect(calcMsg).toBeDefined();

    // Change selection to r2 while full calc is in-flight (same base, only recruiter changes)
    const state2 = { ...baseState, selectedRecruiterId: 'r2' as string | null };
    await act(async () => {
      rerender({ s: state2, d: dispatch });
      await delay(50);
    });

    fakeWorker.postMessageCalls.length = 0;

    // Complete the full calc
    await act(async () => {
      fakeWorker.simulateMessage({ id: calcMsg!.id, type: 'ack' });
      fakeWorker.simulateMessage({ id: calcMsg!.id, type: 'recruiter-detail', data: null });
      fakeWorker.simulateMessage({ id: calcMsg!.id, type: 'complete' });
      await delay(50);
    });

    // Retry should be for r2 (current), not r1 (original)
    const retryMsg = fakeWorker.postMessageCalls.find(m => m.type === 'recruiter-detail');
    expect(retryMsg).toBeDefined();
    expect(retryMsg.selectedRecruiterId).toBe('r2');
  });

  it('sends the unfiltered data\'s interview stages and the held clock, and keeps that clock beside the trends', async () => {
    const state = createState();
    const stages = { SCREEN: false, HM_SCREEN: true, ONSITE: true };
    renderHook(() => useMetricsCalculation(state, dispatch, null, stages));
    await act(async () => { await delay(400); });

    const calcMsg = fakeWorker.postMessageCalls.find(m => m.type === 'calculate');
    expect(calcMsg.interviewStages).toBe(stages);
    expect(typeof calcMsg.heldAsOf).toBe('number');

    const trends = [{ week: '2026-W40' }];
    await act(async () => {
      fakeWorker.simulateMessage({ id: calcMsg.id, type: 'ack' });
      fakeWorker.simulateMessage({ id: calcMsg.id, type: 'trends', data: trends });
    });
    const set = dispatch.mock.calls.map(([a]: [DashboardAction]) => a).find(a => a.type === 'SET_WEEKLY_TRENDS') as any;
    expect(set.payload).toBe(trends);
    expect(set.asOf.getTime()).toBe(calcMsg.heldAsOf);
  });

  it('passes the Worker\'s recruiter productivity report through with the rest of the Command Center data', async () => {
    const state = createState();
    renderHook(() => useMetricsCalculation(state, dispatch));
    await act(async () => { await delay(400); });

    const calcMsg = fakeWorker.postMessageCalls.find(m => m.type === 'calculate');
    // The report's clock and period floor travel with the message.
    expect(typeof calcMsg.heldAsOf).toBe('number');
    expect('dataWindowStart' in calcMsg).toBe(true);

    const recruiterProductivity = { version: 1, asOf: calcMsg.heldAsOf };
    const cc = { reqHealth: [], pendingActions: [], hmRollups: [], hmMetricsMap: {}, workloadAnalysis: null, recruiterProductivity };
    await act(async () => {
      fakeWorker.simulateMessage({ id: calcMsg.id, type: 'ack' });
      fakeWorker.simulateMessage({ id: calcMsg.id, type: 'cc-data', data: cc });
    });
    const set = dispatch.mock.calls.map(([a]: [DashboardAction]) => a).find(a => a.type === 'SET_CC_WORKER_DATA') as any;
    expect(set.payload.recruiterProductivity).toBe(recruiterProductivity);
  });

  it('stamps the Worker\'s HM interview digest with the rows its run covered', async () => {
    const { interviewRowsKey } = require('../../services/dataVersion');
    const state = createState();
    renderHook(() => useMetricsCalculation(state, dispatch));
    await act(async () => { await delay(400); });
    const calcMsg = fakeWorker.postMessageCalls.find(m => m.type === 'calculate');
    const hmInterviews = { stageInterviews: [], hmHeld: [] };
    const cc = { reqHealth: [], pendingActions: [], hmRollups: [], hmMetricsMap: {}, workloadAnalysis: null, hmInterviews };
    await act(async () => {
      fakeWorker.simulateMessage({ id: calcMsg.id, type: 'ack' });
      fakeWorker.simulateMessage({ id: calcMsg.id, type: 'cc-data', data: cc });
    });
    const set = dispatch.mock.calls.map(([a]: [DashboardAction]) => a).find(a => a.type === 'SET_CC_WORKER_DATA') as any;
    expect(set.payload.hmInterviews).toBe(hmInterviews);
    expect(set.payload.hmInterviewsKey).toBe(interviewRowsKey(state.dataStore, state.filters.sources));
  });

  describe('the Productivity report\'s inputs from the main thread', () => {
    const calcMessages = () => fakeWorker.postMessageCalls.filter(m => m.type === 'calculate');
    const finish = (message: any) => {
      fakeWorker.simulateMessage({ id: message.id, type: 'ack' });
      fakeWorker.simulateMessage({ id: message.id, type: 'complete' });
    };
    const reportFor = (selection: string[] | null, sourcerIds?: string[]) => ({ version: 1, selection, rows: [], ...(sourcerIds ? { sourcerIds } : {}) });

    it('sends the store-wide flags and the Juicebox-matched people with the rows', async () => {
      const inputs = { finalInterviewsRecorded: true, sourceCreditRecorded: false, sourcerIds: ['jb-1'] };
      renderHook(() => useMetricsCalculation(createState(), dispatch, null, undefined, inputs));
      await act(async () => { await delay(400); });
      expect(calcMessages()[0].productivity).toBe(inputs);
    });

    const productivityMessages = () => fakeWorker.postMessageCalls.filter(m => m.type === 'productivity');

    it('re-works only the report, once idle, when a selected sourcer arrives that the report on screen was built without', async () => {
      const state = createState({ ccWorkerData: { recruiterProductivity: reportFor(['jb-1']) } as any });
      const { rerender } = renderHook(
        ({ ids }: { ids: string[] }) => useMetricsCalculation(state, dispatch, null, undefined, { sourcerIds: ids }),
        { initialProps: { ids: [] as string[] } }
      );
      await act(async () => { await delay(400); });
      const [first] = calcMessages();
      await act(async () => { finish(first); });
      expect(calcMessages()).toHaveLength(1);
      dispatch.mockClear();

      await act(async () => { rerender({ ids: ['jb-1'] }); });
      // No second pass of the whole pipeline: one productivity message for the version on screen.
      expect(calcMessages()).toHaveLength(1);
      const [request] = productivityMessages();
      expect(request).toMatchObject({ sourcerIds: ['jb-1'], datasetVersion: first.datasetVersion });
      expect(dispatch).not.toHaveBeenCalledWith({ type: 'SET_REFRESHING', payload: true });
      expect(dispatch).not.toHaveBeenCalledWith({ type: 'SET_LOADING', payload: true });

      const report = reportFor(['jb-1'], ['jb-1']);
      await act(async () => {
        fakeWorker.simulateMessage({ id: request.id, type: 'ack' });
        fakeWorker.simulateMessage({ id: request.id, type: 'productivity', data: report });
      });
      expect(dispatch).toHaveBeenCalledWith({ type: 'REPLACE_PRODUCTIVITY_REPORT', payload: report });
      expect(productivityMessages()).toHaveLength(1);
    });

    it.each([
      ['the Worker did not build the report on screen', 'stale-cache'],
      ['the Worker failed', 'error'],
    ])('runs the whole pass quietly, once, when %s', async (_label, reply) => {
      const state = createState({ ccWorkerData: { recruiterProductivity: reportFor(['jb-1']) } as any });
      const { rerender } = renderHook(
        ({ ids }: { ids: string[] }) => useMetricsCalculation(state, dispatch, null, undefined, { sourcerIds: ids }),
        { initialProps: { ids: [] as string[] } }
      );
      await act(async () => { await delay(400); });
      await act(async () => { finish(calcMessages()[0]); });
      dispatch.mockClear();
      await act(async () => { rerender({ ids: ['jb-1'] }); });
      const [request] = productivityMessages();
      await act(async () => {
        fakeWorker.simulateMessage({ id: request.id, type: 'ack' });
        fakeWorker.simulateMessage({ id: request.id, type: reply, error: 'boom' });
      });
      const rerun = calcMessages()[1];
      expect(rerun).toBeDefined();
      expect(rerun.productivity.sourcerIds).toEqual(['jb-1']);
      expect(dispatch).toHaveBeenCalledWith({ type: 'SET_REFRESHING', payload: true });
      expect(dispatch).not.toHaveBeenCalledWith({ type: 'SET_LOADING', payload: true });
      // The pass lands with the same report (say its 9g failed too): no second pass.
      await act(async () => { finish(rerun); });
      await act(async () => { rerender({ ids: ['jb-1'] }); });
      const again = productivityMessages()[1];
      if (again) {
        await act(async () => { fakeWorker.simulateMessage({ id: again.id, type: 'stale-cache' }); });
      }
      expect(calcMessages()).toHaveLength(2);
    });

    it.each([
      ['with no Recruiters filter (the page reads their cells from the report)', null, undefined],
      ['when the report was already built with them', ['jb-1'], ['jb-1']],
    ])('does not re-run %s', async (_label, selection, given) => {
      const state = createState({ ccWorkerData: { recruiterProductivity: reportFor(selection, given) } as any });
      const { rerender } = renderHook(
        ({ ids }: { ids: string[] }) => useMetricsCalculation(state, dispatch, null, undefined, { sourcerIds: ids }),
        { initialProps: { ids: [] as string[] } }
      );
      await act(async () => { await delay(400); });
      await act(async () => { finish(calcMessages()[0]); });
      await act(async () => { rerender({ ids: ['jb-1'] }); });
      await act(async () => { await delay(400); });
      expect(calcMessages()).toHaveLength(1);
      expect(productivityMessages()).toHaveLength(0);
    });

    it('waits for a run in flight instead of cutting across it, then re-works the report once it lands', async () => {
      // Same rows, filters and config each render; only the posted report is a new object.
      const base = createState();
      const stateWith = (): DashboardState => ({ ...base, ccWorkerData: { recruiterProductivity: reportFor(['jb-1']) } as any });
      const { rerender } = renderHook(
        ({ ids, s }: { ids: string[]; s: DashboardState }) => useMetricsCalculation(s, dispatch, null, undefined, { sourcerIds: ids }),
        { initialProps: { ids: [] as string[], s: stateWith() } }
      );
      await act(async () => { await delay(400); });
      const [first] = calcMessages();
      expect(first.productivity.sourcerIds).toEqual([]);
      // The ids arrive while that run is still in the Worker.
      await act(async () => { rerender({ ids: ['jb-1'], s: stateWith() }); });
      expect(calcMessages()).toHaveLength(1);
      expect(productivityMessages()).toHaveLength(0);
      expect(fakeWorker.terminated).toBe(false);
      // It lands with a report built without them: now the report is re-worked.
      await act(async () => { finish(first); });
      await act(async () => { rerender({ ids: ['jb-1'], s: stateWith() }); });
      expect(calcMessages()).toHaveLength(1);
      expect(productivityMessages()).toHaveLength(1);
      expect(productivityMessages()[0].sourcerIds).toEqual(['jb-1']);
      // Re-renders while it is on its way send nothing more.
      await act(async () => { rerender({ ids: ['jb-1'], s: stateWith() }); });
      expect(productivityMessages()).toHaveLength(1);
    });

    it('drops a reply that a newer pass has overtaken', async () => {
      const base = createState();
      const stateWith = (): DashboardState => ({ ...base, ccWorkerData: { recruiterProductivity: reportFor(['jb-1']) } as any });
      const { rerender } = renderHook(
        ({ ids, s }: { ids: string[]; s: DashboardState }) => useMetricsCalculation(s, dispatch, null, undefined, { sourcerIds: ids }),
        { initialProps: { ids: [] as string[], s: stateWith() } }
      );
      await act(async () => { await delay(400); });
      await act(async () => { finish(calcMessages()[0]); });
      await act(async () => { rerender({ ids: ['jb-1'], s: stateWith() }); });
      const [request] = productivityMessages();
      // A new date range starts a whole pass before the reply comes back.
      const narrowed: DashboardState = { ...stateWith(), filters: { ...base.filters, dateRange: { startDate: subDays(new Date(), 7), endDate: new Date() } } };
      await act(async () => { rerender({ ids: ['jb-1'], s: narrowed }); });
      await act(async () => { await delay(400); });
      expect(calcMessages()).toHaveLength(2);
      dispatch.mockClear();
      await act(async () => {
        fakeWorker.simulateMessage({ id: request.id, type: 'productivity', data: reportFor(['jb-1'], ['jb-1']) });
      });
      expect(dispatch).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'REPLACE_PRODUCTIVITY_REPORT' }));
    });

    describe('the recent weeks\' Juicebox people (the week-to-week rows read only the report)', () => {
      const recentReport = (selection: string[] | null, extra: Record<string, unknown> = {}) => ({ version: 1, selection, rows: [], ...extra });
      const runWith = async (report: Record<string, unknown>, recentIds: string[]) => {
        const state = createState({ ccWorkerData: { recruiterProductivity: report } as any });
        const { rerender } = renderHook(
          ({ ids }: { ids: string[] }) => useMetricsCalculation(state, dispatch, null, undefined, { sourcerIds: [], recentSourcerIds: ids }),
          { initialProps: { ids: [] as string[] } }
        );
        await act(async () => { await delay(400); });
        await act(async () => { finish(calcMessages()[0]); });
        await act(async () => { rerender({ ids: recentIds }); });
        await act(async () => { await delay(400); });
      };

      it('re-works the report, with no Recruiters filter too, when one arrives the report was built without', async () => {
        await runWith(recentReport(null, { recentSourcerIds: [] }), ['jb-1']);
        expect(calcMessages()).toHaveLength(1);
        expect(productivityMessages()).toHaveLength(1);
        expect(productivityMessages()[0].recentSourcerIds).toEqual(['jb-1']);
      });

      it.each([
        ['when the report was built with them', recentReport(null, { recentSourcerIds: ['jb-1'] })],
        ['when they already have a recent row', recentReport(null, { recentSourcerIds: [], recentRowKinds: { 'jb-1': 'recruiter' } })],
        ['for someone outside the Recruiters filter', recentReport(['rec-1'], { recentSourcerIds: [] })],
      ])('does not re-run %s', async (_label, report) => {
        await runWith(report, ['jb-1']);
        expect(calcMessages()).toHaveLength(1);
        expect(productivityMessages()).toHaveLength(0);
      });
    });
  });

  describe('who the store shows sourcing: asked inside a run, not while rendering', () => {
    const calcMessages = () => fakeWorker.postMessageCalls.filter(m => m.type === 'calculate');
    const finish = (message: any) => {
      fakeWorker.simulateMessage({ id: message.id, type: 'ack' });
      fakeWorker.simulateMessage({ id: message.id, type: 'complete' });
    };
    const productivityService = () => require('../../services/recruiterProductivityService');

    it('lets the Worker work the ids out of rows that are the store, then read them back for a source-filtered slice', async () => {
      const state = createState();
      const store = state.dataStore.candidates;
      const { rerender } = renderHook(
        ({ s }: { s: DashboardState }) => useMetricsCalculation(s, dispatch, null, undefined, { sourcerIds: [] }, store),
        { initialProps: { s: state } }
      );
      await act(async () => { await delay(400); });
      const [first] = calcMessages();
      expect(first.productivity.establishedSourcerIds).toBeUndefined();
      expect(first.productivity.establishedSourcersOf).toEqual({ storeKey: expect.any(Number), rowsAreStore: true });
      await act(async () => { finish(first); });

      // A source filter: the rows sent are a slice; the Worker reads what it kept.
      const slice: DashboardState = {
        ...state,
        dataStore: { ...state.dataStore, candidates: [] },
        filters: { ...state.filters, sources: ['Referral'] } as any,
      };
      await act(async () => { rerender({ s: slice }); });
      await act(async () => { await delay(400); });
      const second = calcMessages()[1];
      expect(second.candidates).toBe(slice.dataStore.candidates);
      expect(second.productivity.establishedSourcersOf).toEqual({ storeKey: first.productivity.establishedSourcersOf.storeKey, rowsAreStore: false });
      expect(productivityService().establishedSourcerIdsOf).not.toHaveBeenCalled();

      // A Worker that no longer holds them asks once; the ids themselves follow.
      productivityService().establishedSourcerIdsOf.mockReturnValue(new Set(['src-1']));
      await act(async () => {
        fakeWorker.simulateMessage({ id: second.id, type: 'ack' });
        fakeWorker.simulateMessage({ id: second.id, type: 'established-required' });
      });
      const third = calcMessages()[2];
      expect(third.id).toBe(second.id);
      expect(third.productivity.establishedSourcerIds).toEqual(['src-1']);
      expect(third.productivity.establishedSourcersOf).toBeUndefined();
      expect(productivityService().establishedSourcerIdsOf).toHaveBeenCalledWith(store);
    });

    it("names the store and whether the rows are it on every run (the Worker builds interview-length medians only on the store), with the store's booked kits as a sorted list", async () => {
      const state = createState();
      const store = state.dataStore.candidates;
      const kits = new Set(['recruiter screen', 'hiring manager screen']);
      const { rerender } = renderHook(
        ({ s }: { s: DashboardState }) => useMetricsCalculation(s, dispatch, null, undefined, { sourcerIds: [] }, store, kits),
        { initialProps: { s: state } }
      );
      await act(async () => { await delay(400); });
      const [first] = calcMessages();
      expect(first.interviewStore).toEqual({ storeKey: expect.any(Number), rowsAreStore: true });
      expect(first.bookedKits).toEqual(['hiring manager screen', 'recruiter screen']);
      await act(async () => { finish(first); });

      const slice: DashboardState = { ...state, dataStore: { ...state.dataStore, candidates: [] }, filters: { ...state.filters, sources: ['Referral'] } as any };
      await act(async () => { rerender({ s: slice }); });
      await act(async () => { await delay(400); });
      const second = calcMessages()[1];
      expect(second.interviewStore).toEqual({ storeKey: first.interviewStore.storeKey, rowsAreStore: false });
      expect(second.bookedKits).toEqual(['hiring manager screen', 'recruiter screen']);

      // Also when the sourcer ids travel themselves (no establishedSourcersOf on the message).
      productivityService().establishedSourcerIdsOf.mockReturnValue(new Set(['src-1']));
      await act(async () => {
        fakeWorker.simulateMessage({ id: second.id, type: 'ack' });
        fakeWorker.simulateMessage({ id: second.id, type: 'established-required' });
      });
      const third = calcMessages()[2];
      expect(third.productivity.establishedSourcersOf).toBeUndefined();
      expect(third.interviewStore).toEqual({ storeKey: first.interviewStore.storeKey, rowsAreStore: false });
    });

    it('sends the ids themselves when this Worker never saw the store (a source filter from the first load)', async () => {
      productivityService().establishedSourcerIdsOf.mockReturnValue(new Set(['src-2']));
      const state = createState();
      const store = [...state.dataStore.candidates, { candidate_id: 'other' }] as any[];
      renderHook(() => useMetricsCalculation(state, dispatch, null, undefined, { sourcerIds: [] }, store));
      await act(async () => { await delay(400); });
      const [first] = calcMessages();
      expect(first.productivity.establishedSourcerIds).toEqual(['src-2']);
      expect(productivityService().establishedSourcerIdsOf).toHaveBeenCalledWith(store);
    });
  });

  describe("the store's booked-length medians reach a Worker on a source-filtered slice", () => {
    const calcMessages = () => fakeWorker.postMessageCalls.filter(m => m.type === 'calculate');
    const interviewContext = () => require('../../services/interviewContext');
    const wire = { byPerson: [['gh-recruiter-15', [['SCREEN', { minutes: 15, n: 4 }]]]], byStage: [['SCREEN', { minutes: 30, n: 40 }]] };
    // A slice from the first load also sends the store's sourcer ids themselves.
    beforeEach(() => { require('../../services/recruiterProductivityService').establishedSourcerIdsOf.mockReturnValue(new Set()); });

    it('keeps the medians a store run posts back and sends them with every slice run', async () => {
      const state = createState();
      const store = state.dataStore.candidates;
      const { rerender } = renderHook(
        ({ s }: { s: DashboardState }) => useMetricsCalculation(s, dispatch, null, undefined, { sourcerIds: [] }, store, undefined, state.dataStore.events),
        { initialProps: { s: state } }
      );
      await act(async () => { await delay(400); });
      const [first] = calcMessages();
      expect(first.storeLengthMedians).toBeUndefined();
      await act(async () => {
        fakeWorker.simulateMessage({ id: first.id, type: 'ack' });
        fakeWorker.simulateMessage({ id: first.id, type: 'length-medians', data: { storeKey: first.interviewStore.storeKey, medians: wire } });
        fakeWorker.simulateMessage({ id: first.id, type: 'complete' });
      });

      const slice: DashboardState = { ...state, dataStore: { ...state.dataStore, candidates: [] }, filters: { ...state.filters, sources: ['Referral'] } as any };
      await act(async () => { rerender({ s: slice }); });
      await act(async () => { await delay(400); });
      const second = calcMessages()[1];
      expect(second.interviewStore.rowsAreStore).toBe(false);
      expect(second.storeLengthMedians).toEqual({ storeKey: first.interviewStore.storeKey, medians: wire });
      expect(interviewContext().interviewContextOf).not.toHaveBeenCalled();
    });

    it('works them out once from the store when a Worker that never saw it asks, then sends them', async () => {
      const keyOf = (id: string | null | undefined) => id ?? null;
      interviewContext().interviewContextOf.mockReturnValue({
        lengthMedians: {
          byPerson: new Map([['gh-recruiter-15', new Map([['SCREEN', { minutes: 15, n: 4 }]])]]),
          byStage: new Map([['SCREEN', { minutes: 30, n: 40 }]]),
          keyOf,
        },
      });
      const state = createState();
      const storeCandidates = [...state.dataStore.candidates, { candidate_id: 'other' }] as any[];
      const storeEvents = [...state.dataStore.events] as any[];
      renderHook(() => useMetricsCalculation(state, dispatch, null, undefined, { sourcerIds: [] }, storeCandidates, undefined, storeEvents));
      await act(async () => { await delay(400); });
      const [first] = calcMessages();
      expect(first.interviewStore.rowsAreStore).toBe(false);
      expect(first.storeLengthMedians).toBeUndefined();
      await act(async () => {
        fakeWorker.simulateMessage({ id: first.id, type: 'ack' });
        fakeWorker.simulateMessage({ id: first.id, type: 'medians-required' });
      });
      expect(interviewContext().interviewContextOf).toHaveBeenCalledTimes(1);
      expect(interviewContext().interviewContextOf.mock.calls[0][0]).toBe(storeEvents);
      expect(interviewContext().interviewContextOf.mock.calls[0][1]).toBe(storeCandidates);
      const second = calcMessages()[1];
      expect(second.id).toBe(first.id);
      expect(second.storeLengthMedians).toEqual({ storeKey: first.interviewStore.storeKey, medians: wire });
    });

    it('works them out on the main thread at most once: a new store array (a sync) reuses the kept medians', async () => {
      const keyOf = (id: string | null | undefined) => id ?? null;
      interviewContext().interviewContextOf.mockReturnValue({
        lengthMedians: {
          byPerson: new Map([['gh-recruiter-15', new Map([['SCREEN', { minutes: 15, n: 4 }]])]]),
          byStage: new Map([['SCREEN', { minutes: 30, n: 40 }]]),
          keyOf,
        },
      });
      const state = createState();
      const storeEvents = [...state.dataStore.events] as any[];
      const firstStore = [...state.dataStore.candidates, { candidate_id: 'other' }] as any[];
      const { rerender } = renderHook(
        ({ s, store }: { s: DashboardState; store: any[] }) => useMetricsCalculation(s, dispatch, null, undefined, { sourcerIds: [] }, store, undefined, storeEvents),
        { initialProps: { s: state, store: firstStore } }
      );
      await act(async () => { await delay(400); });
      const [first] = calcMessages();
      await act(async () => {
        fakeWorker.simulateMessage({ id: first.id, type: 'ack' });
        fakeWorker.simulateMessage({ id: first.id, type: 'medians-required' });
      });
      const resent = calcMessages()[1];
      await act(async () => {
        fakeWorker.simulateMessage({ id: resent.id, type: 'ack' });
        fakeWorker.simulateMessage({ id: resent.id, type: 'complete' });
      });
      expect(interviewContext().interviewContextOf).toHaveBeenCalledTimes(1);

      // A Greenhouse sync replaces the store's arrays: a new store key. The
      // kept medians go with the next slice run under that key, and the store
      // is not classified on the main thread again.
      const secondStore = [...firstStore] as any[];
      const refreshed: DashboardState = { ...state, dataStore: { ...state.dataStore, candidates: [...state.dataStore.candidates], dataVersion: 'after-sync' } as any };
      await act(async () => { rerender({ s: refreshed, store: secondStore }); });
      await act(async () => { await delay(400); });
      const third = calcMessages()[calcMessages().length - 1];
      expect(third.interviewStore.storeKey).not.toBe(first.interviewStore.storeKey);
      expect(third.storeLengthMedians).toEqual({ storeKey: third.interviewStore.storeKey, medians: wire });
      await act(async () => {
        fakeWorker.simulateMessage({ id: third.id, type: 'ack' });
        fakeWorker.simulateMessage({ id: third.id, type: 'medians-required' });
      });
      expect(interviewContext().interviewContextOf).toHaveBeenCalledTimes(1);
    });

    it('keeps the medians a store run posted even when another calculation replaced that run before they arrived', async () => {
      const state = createState();
      const store = state.dataStore.candidates;
      const { rerender } = renderHook(
        ({ s }: { s: DashboardState }) => useMetricsCalculation(s, dispatch, null, undefined, { sourcerIds: [] }, store, undefined, state.dataStore.events),
        { initialProps: { s: state } }
      );
      await act(async () => { await delay(400); });
      const [first] = calcMessages();
      await act(async () => { fakeWorker.simulateMessage({ id: first.id, type: 'ack' }); });
      // A filter change starts another calculation before the medians land.
      const later: DashboardState = { ...state, filters: { ...state.filters, dateRange: { startDate: subDays(new Date(), 60), endDate: new Date() } } };
      await act(async () => { rerender({ s: later }); });
      await act(async () => {
        fakeWorker.simulateMessage({ id: first.id, type: 'length-medians', data: { storeKey: first.interviewStore.storeKey, medians: wire } });
      });
      await act(async () => { await delay(400); });
      expect(calcMessages()).toHaveLength(2);

      const slice: DashboardState = { ...later, dataStore: { ...later.dataStore, candidates: [] }, filters: { ...later.filters, sources: ['Referral'] } as any };
      await act(async () => { rerender({ s: slice }); });
      await act(async () => { await delay(400); });
      const last = calcMessages()[calcMessages().length - 1];
      expect(last.interviewStore.rowsAreStore).toBe(false);
      expect(last.storeLengthMedians).toEqual({ storeKey: first.interviewStore.storeKey, medians: wire });
    });

    it('keeps "none to give" only for the store it was found on: a later store with events is asked once', async () => {
      const keyOf = (id: string | null | undefined) => id ?? null;
      const state = createState();
      const firstStore = [...state.dataStore.candidates, { candidate_id: 'other' }] as any[];
      // First load: the store's events are not in yet, so it has none to give.
      const { rerender } = renderHook(
        ({ s, store, events }: { s: DashboardState; store: any[]; events: any[] | undefined }) =>
          useMetricsCalculation(s, dispatch, null, undefined, { sourcerIds: [] }, store, undefined, events),
        { initialProps: { s: state, store: firstStore, events: undefined as any[] | undefined } }
      );
      await act(async () => { await delay(400); });
      const [first] = calcMessages();
      await act(async () => {
        fakeWorker.simulateMessage({ id: first.id, type: 'ack' });
        fakeWorker.simulateMessage({ id: first.id, type: 'medians-required' });
      });
      const resent = calcMessages()[1];
      expect(resent.storeLengthMedians).toEqual({ storeKey: first.interviewStore.storeKey, medians: null });
      await act(async () => {
        fakeWorker.simulateMessage({ id: resent.id, type: 'ack' });
        fakeWorker.simulateMessage({ id: resent.id, type: 'complete' });
      });
      expect(interviewContext().interviewContextOf).not.toHaveBeenCalled();

      // The events arrive with a new store: the null is not carried over, so
      // the Worker asks and the store is worked out once.
      interviewContext().interviewContextOf.mockReturnValue({
        lengthMedians: {
          byPerson: new Map([['gh-recruiter-15', new Map([['SCREEN', { minutes: 15, n: 4 }]])]]),
          byStage: new Map([['SCREEN', { minutes: 30, n: 40 }]]),
          keyOf,
        },
      });
      const secondStore = [...firstStore] as any[];
      const loaded: DashboardState = { ...state, dataStore: { ...state.dataStore, candidates: [...state.dataStore.candidates], dataVersion: 'events-in' } as any };
      await act(async () => { rerender({ s: loaded, store: secondStore, events: [...state.dataStore.events] }); });
      await act(async () => { await delay(400); });
      const third = calcMessages()[calcMessages().length - 1];
      expect(third.interviewStore.storeKey).not.toBe(first.interviewStore.storeKey);
      expect(third.storeLengthMedians).toBeUndefined();
      await act(async () => {
        fakeWorker.simulateMessage({ id: third.id, type: 'ack' });
        fakeWorker.simulateMessage({ id: third.id, type: 'medians-required' });
      });
      expect(interviewContext().interviewContextOf).toHaveBeenCalledTimes(1);
      expect(calcMessages()[calcMessages().length - 1].storeLengthMedians).toEqual({ storeKey: third.interviewStore.storeKey, medians: wire });
    });

    it('says the store has none to give when it holds no events, so the Worker cannot ask again', async () => {
      const state = createState();
      const storeCandidates = [...state.dataStore.candidates, { candidate_id: 'other' }] as any[];
      renderHook(() => useMetricsCalculation(state, dispatch, null, undefined, { sourcerIds: [] }, storeCandidates));
      await act(async () => { await delay(400); });
      const [first] = calcMessages();
      await act(async () => {
        fakeWorker.simulateMessage({ id: first.id, type: 'ack' });
        fakeWorker.simulateMessage({ id: first.id, type: 'medians-required' });
      });
      expect(calcMessages()[1].storeLengthMedians).toEqual({ storeKey: first.interviewStore.storeKey, medians: null });
    });
  });

  describe('row reuse: the dataset crosses the thread boundary once', () => {
    const calcMessages = () => fakeWorker.postMessageCalls.filter(m => m.type === 'calculate');
    const finish = (message: any) => {
      fakeWorker.simulateMessage({ id: message.id, type: 'ack' });
      fakeWorker.simulateMessage({ id: message.id, type: 'complete' });
    };
    const withNewFilters = (state: DashboardState, days: number): DashboardState => ({
      ...state,
      filters: { ...state.filters, dateRange: { startDate: subDays(new Date(), days), endDate: new Date() } },
    });

    it('sends only filters and config for a filter change on the same rows, then the rows again when the Worker asks', async () => {
      const state = createState();
      const { rerender } = renderHook(
        ({ s }: { s: DashboardState }) => useMetricsCalculation(s, dispatch),
        { initialProps: { s: state } }
      );
      await act(async () => { await delay(400); });
      const [first] = calcMessages();
      expect(first.candidates).toBe(state.dataStore.candidates);
      expect(typeof first.rowsKey).toBe('number');
      await act(async () => { finish(first); });

      const filtered = withNewFilters(state, 10);
      await act(async () => { rerender({ s: filtered }); });
      await act(async () => { await delay(400); });
      const second = calcMessages()[1];
      expect(second).toBeDefined();
      expect(second.rowsKey).toBe(first.rowsKey);
      expect(second.candidates).toBeUndefined();
      expect(second.events).toBeUndefined();
      expect(second.requisitions).toBeUndefined();
      expect(second.users).toBe(state.dataStore.users);
      expect(second.config).toBe(state.dataStore.config);
      expect(second.filters).toBe(filtered.filters);
      expect(fakeWorker.terminated).toBe(false);

      // A Worker that lost its rows (or never had them) asks once; the rows follow.
      await act(async () => { fakeWorker.simulateMessage({ id: second.id, type: 'ack' }); fakeWorker.simulateMessage({ id: second.id, type: 'rows-required' }); });
      const third = calcMessages()[2];
      expect(third).toBeDefined();
      expect(third.id).toBe(second.id);
      expect(third.candidates).toBe(state.dataStore.candidates);
      expect(third.rowsKey).not.toBe(first.rowsKey);
      expect(services.normalizeEventStages).not.toHaveBeenCalled();
    });

    it('sends the rows again when they change and when the in-flight Worker was replaced', async () => {
      const state = createState();
      const { rerender } = renderHook(
        ({ s }: { s: DashboardState }) => useMetricsCalculation(s, dispatch),
        { initialProps: { s: state } }
      );
      await act(async () => { await delay(400); });
      const [first] = calcMessages();
      await act(async () => { finish(first); });

      const reloaded: DashboardState = { ...state, dataStore: { ...state.dataStore, candidates: [...state.dataStore.candidates], lastImportAt: new Date().toISOString() } as any };
      await act(async () => { rerender({ s: reloaded }); });
      await act(async () => { await delay(400); });
      const second = calcMessages()[1];
      expect(second.candidates).toBe(reloaded.dataStore.candidates);
      expect(second.rowsKey).not.toBe(first.rowsKey);
      // Still in flight: a filter change terminates this Worker, so the next
      // instance cannot be assumed to hold anything.
      await act(async () => { rerender({ s: withNewFilters(reloaded, 5) }); });
      await act(async () => { await delay(400); });
      expect(fakeWorker.terminated).toBe(true);
      const third = calcMessages()[2];
      expect(third.candidates).toBe(reloaded.dataStore.candidates);
      expect(third.rowsKey).not.toBe(second.rowsKey);
    });
  });
});
