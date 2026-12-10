/**
 * The quiet recompute.
 *
 * A refresh that finds newer rows must never turn the screens into skeletons:
 * the numbers on screen are real, they are just about to be replaced. So a
 * silent run sets `refreshing` (background work, no bar) instead of `isLoading`, and ends
 * by marking the data "updated" rather than "loaded".
 *
 * And a version that was painted from a snapshot must not be recomputed at
 * all — that is the whole point of saving it.
 *
 * Real timers with a delay helper, as in useMetricsCalculation.test.ts: the
 * hook chains setTimeout (debounce) → requestAnimationFrame → async yields.
 */

import { renderHook, act } from '@testing-library/react';
import { useMetricsCalculation } from '../useMetricsCalculation';
import type { DashboardState } from '../../types';
import type { DashboardAction } from '../useDashboardContext';
import { DEFAULT_CONFIG } from '../../types/config';
import { filtersFingerprint } from '../../services/dataVersion';
import { subDays } from 'date-fns';

jest.mock('../../workers/metricsWorkerLoader', () => ({
  getMetricsWorker: jest.fn().mockReturnValue(null), // Force main-thread fallback
  terminateMetricsWorker: jest.fn(),
}));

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
  // The board and prior-period rules run for real.
  isOnRecruiterBoard: (...args: any[]) => jest.requireActual('../../services/metricsEngine').isOnRecruiterBoard(...args),
  averageProductivityIndex: (...args: any[]) => jest.requireActual('../../services/metricsEngine').averageProductivityIndex(...args),
  isActiveReqInWindow: (...args: any[]) => jest.requireActual('../../services/metricsEngine').isActiveReqInWindow(...args),
}));

jest.mock('../../services/snapshotStore', () => ({
  saveMetricsSnapshot: jest.fn(),
}));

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

const DATA_VERSION = 'MARK|cfgfp|buildhash';

function createState(overrides: Partial<DashboardState> = {}): DashboardState {
  const now = new Date('2026-09-09T12:00:00Z');
  return {
    dataStore: {
      requisitions: [{ req_id: 'r1' }] as any[],
      candidates: [{ candidate_id: 'c1' }] as any[],
      events: [],
      users: [{ user_id: 'u1' }] as any[],
      config: DEFAULT_CONFIG,
      dataHealth: {} as any,
      lastImportAt: now,
      importSource: 'csv',
      dataVersion: DATA_VERSION,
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
    pendingIcimsSynthesis: false,
    freshness: { state: 'cold', checkedAt: null },
    silentRecompute: false,
    refreshing: false,
    hydratedMetricsVersion: null,
    ...overrides,
  };
}

const delay = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
async function waitForPipeline() {
  await act(async () => { await delay(1000); });
}

const typesOf = (dispatch: jest.Mock) =>
  dispatch.mock.calls.map(([a]: [DashboardAction]) => a.type);

describe('useMetricsCalculation — silent recompute', () => {
  let dispatch: jest.Mock;
  let services: any;

  beforeEach(() => {
    dispatch = jest.fn();
    services = require('../../services');
    services.normalizeEventStages.mockReturnValue([]);
    services.calculateOverviewMetrics.mockReturnValue({
      totalHires: 5, totalWeightedHires: 5, totalOffers: 5, totalOfferAcceptanceRate: 0.5,
      medianTTF: 30, stalledReqCount: 0, recruiterSummaries: [], recruiterPriorPeriods: {},
    });
    services.calculateRecruiterSummaries.mockReturnValue([]);
    services.calculateRecruiterSummary.mockReturnValue(null);
    services.calculateWeeklyTrends.mockReturnValue([{ week: '2026-W01' }]);
    services.calculateHMFrictionMetrics.mockReturnValue([{ hmId: 'hm1' }]);
    services.createHMWeightsMap.mockReturnValue(new Map());
    services.calculateAllComplexityScores.mockReturnValue(new Map());
    services.calculateQualityMetrics.mockReturnValue({ overallScore: 85 });
    require('../../services/snapshotStore').saveMetricsSnapshot.mockReturnValue(undefined);
  });

  it('a normal run still shows the loading state', async () => {
    renderHook(() => useMetricsCalculation(createState(), dispatch, 'org1'));
    await waitForPipeline();

    const loading = dispatch.mock.calls.filter(
      ([a]: [DashboardAction]) => a.type === 'SET_LOADING' && a.payload === true
    );
    expect(loading).toHaveLength(1);
    // It states that it is not a silent run, so a superseded one cannot leave
    // `refreshing` stuck on; it never sets it itself.
    const refreshing = dispatch.mock.calls
      .filter(([a]: [DashboardAction]) => a.type === 'SET_REFRESHING')
      .map(([a]: any) => a.payload);
    expect(refreshing.filter((v: boolean) => v === true)).toHaveLength(0);
  });

  it('a silent run never turns the screens into skeletons', async () => {
    renderHook(() => useMetricsCalculation(createState({ silentRecompute: true }), dispatch, 'org1'));
    await waitForPipeline();

    const loadingTrue = dispatch.mock.calls.filter(
      ([a]: [DashboardAction]) => a.type === 'SET_LOADING' && a.payload === true
    );
    expect(loadingTrue).toHaveLength(0);
    // And it never clears a loading state it did not set.
    expect(typesOf(dispatch)).not.toContain('SET_LOADING');
  });

  it('consumes the silent flag so the next run is loud again', async () => {
    renderHook(() => useMetricsCalculation(createState({ silentRecompute: true }), dispatch, 'org1'));
    await waitForPipeline();

    const consumed = dispatch.mock.calls.filter(
      ([a]: [DashboardAction]) => a.type === 'SET_SILENT_RECOMPUTE'
    );
    expect(consumed).toHaveLength(1);
    expect(consumed[0][0].payload).toBe(false);
  });

  it('sets refreshing instead: on at the start, off at the end', async () => {
    renderHook(() => useMetricsCalculation(createState({ silentRecompute: true }), dispatch, 'org1'));
    await waitForPipeline();

    const refreshing = dispatch.mock.calls
      .filter(([a]: [DashboardAction]) => a.type === 'SET_REFRESHING')
      .map(([a]: any) => a.payload);
    expect(refreshing).toEqual([true, false]);
  });

  it('a loud run that supersedes a silent one clears refreshing with it', async () => {
    // The reducer ignores a repeat of the same value, so this is free when
    // nothing was running — and it is the only thing that clears `refreshing`
    // (which holds the benchmark pass back) when a filter change lands
    // mid-refresh.
    const { rerender } = renderHook(
      ({ s }: any) => useMetricsCalculation(s, dispatch, 'org1'),
      { initialProps: { s: createState({ silentRecompute: true }) } }
    );
    await waitForPipeline();
    dispatch.mockClear();

    const later = createState({ refreshing: true });
    rerender({ s: { ...later, filters: { ...later.filters, recruiterIds: ['u1'] } } });
    await waitForPipeline();

    const refreshing = dispatch.mock.calls
      .filter(([a]: [DashboardAction]) => a.type === 'SET_REFRESHING')
      .map(([a]: any) => a.payload);
    expect(refreshing[0]).toBe(false);
  });

  it('marks the data updated when the quiet run lands', async () => {
    renderHook(() => useMetricsCalculation(createState({ silentRecompute: true }), dispatch, 'org1'));
    await waitForPipeline();

    const freshness = dispatch.mock.calls
      .filter(([a]: [DashboardAction]) => a.type === 'SET_FRESHNESS')
      .map(([a]: any) => a.payload);
    expect(freshness).toHaveLength(1);
    expect(freshness[0].state).toBe('updated');
    expect(freshness[0].checkedAt).toBeInstanceOf(Date);
  });

  it('a normal run says nothing about freshness', async () => {
    renderHook(() => useMetricsCalculation(createState(), dispatch, 'org1'));
    await waitForPipeline();
    expect(typesOf(dispatch)).not.toContain('SET_FRESHNESS');
  });
});

describe('useMetricsCalculation — the skip rule', () => {
  let dispatch: jest.Mock;

  beforeEach(() => {
    dispatch = jest.fn();
    const services = require('../../services');
    services.normalizeEventStages.mockReturnValue([]);
    services.calculateOverviewMetrics.mockReturnValue({ recruiterSummaries: [], recruiterPriorPeriods: {} });
    services.calculateRecruiterSummaries.mockReturnValue([]);
    services.calculateWeeklyTrends.mockReturnValue([]);
    services.calculateHMFrictionMetrics.mockReturnValue([]);
    services.createHMWeightsMap.mockReturnValue(new Map());
    services.calculateAllComplexityScores.mockReturnValue(new Map());
    services.calculateQualityMetrics.mockReturnValue({});
    require('../../services/snapshotStore').saveMetricsSnapshot.mockReturnValue(undefined);
  });

  it('computes nothing when the version on screen was painted from a snapshot', async () => {
    const state = createState();
    const hydrated = `${DATA_VERSION}|${filtersFingerprint(state.filters)}`;
    renderHook(() => useMetricsCalculation({ ...state, hydratedMetricsVersion: hydrated }, dispatch, 'org1'));
    await waitForPipeline();

    const services = require('../../services');
    expect(services.calculateOverviewMetrics).not.toHaveBeenCalled();
    expect(typesOf(dispatch)).not.toContain('SET_LOADING');
    expect(typesOf(dispatch)).not.toContain('SET_OVERVIEW');
  });

  it('still computes when the snapshot was for a different filter window', async () => {
    const state = createState();
    renderHook(() => useMetricsCalculation(
      { ...state, hydratedMetricsVersion: `${DATA_VERSION}|some-other-window` },
      dispatch,
      'org1'
    ));
    await waitForPipeline();

    expect(require('../../services').calculateOverviewMetrics).toHaveBeenCalled();
    expect(typesOf(dispatch)).toContain('SET_OVERVIEW');
  });
});

describe('useMetricsCalculation — saving the numbers for next time', () => {
  let dispatch: jest.Mock;
  let saveMetricsSnapshot: jest.Mock;

  beforeEach(() => {
    dispatch = jest.fn();
    const services = require('../../services');
    services.normalizeEventStages.mockReturnValue([]);
    services.calculateOverviewMetrics.mockReturnValue({
      totalHires: 5, recruiterSummaries: [], recruiterPriorPeriods: {},
    });
    services.calculateRecruiterSummaries.mockReturnValue([]);
    services.calculateWeeklyTrends.mockReturnValue([{ week: '2026-W01' }]);
    services.calculateHMFrictionMetrics.mockReturnValue([{ hmId: 'hm1' }]);
    services.createHMWeightsMap.mockReturnValue(new Map());
    services.calculateAllComplexityScores.mockReturnValue(new Map());
    services.calculateQualityMetrics.mockReturnValue({ overallScore: 85 });
    saveMetricsSnapshot = require('../../services/snapshotStore').saveMetricsSnapshot;
    saveMetricsSnapshot.mockReturnValue(undefined);
  });

  it('writes the completed run under its metrics version', async () => {
    const state = createState();
    renderHook(() => useMetricsCalculation(state, dispatch, 'org1'));
    await waitForPipeline();

    expect(saveMetricsSnapshot).toHaveBeenCalledTimes(1);
    const [orgId, version, results] = saveMetricsSnapshot.mock.calls[0];
    expect(orgId).toBe('org1');
    expect(version).toBe(`${DATA_VERSION}|${filtersFingerprint(state.filters)}`);
    expect(results.overview).toMatchObject({ totalHires: 5 });
    expect(results.hmFriction).toEqual([{ hmId: 'hm1' }]);
    expect(results.qualityMetrics).toEqual({ overallScore: 85 });
    expect(results.weeklyTrends).toEqual([{ week: '2026-W01' }]);
  });

  it('writes nothing for a CSV or demo dataset — there is no server mark to key it by', async () => {
    const state = createState();
    renderHook(() => useMetricsCalculation(
      { ...state, dataStore: { ...state.dataStore, dataVersion: null } },
      dispatch,
      'org1'
    ));
    await waitForPipeline();

    expect(saveMetricsSnapshot).not.toHaveBeenCalled();
  });

  it('writes nothing when there is no org', async () => {
    renderHook(() => useMetricsCalculation(createState(), dispatch, null));
    await waitForPipeline();
    expect(saveMetricsSnapshot).not.toHaveBeenCalled();
  });
});
