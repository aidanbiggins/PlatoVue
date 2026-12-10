/**
 * The two actions that paint rows without a fresh import.
 *
 * HYDRATE_SNAPSHOT puts last visit's rows — and, when the filters still match,
 * last visit's numbers — on screen with nothing in flight.
 * REPLACE_DATA swaps newer rows in *behind* numbers the user is already
 * reading: every metric result and `workerCCDone` survive, so no screen flips
 * to a skeleton while the quiet recompute runs.
 *
 * The readiness rule this protects is in useMetricsReadiness: `computing` is
 * `isLoading || (dataLoaded && !workerCCDone)`. Either flag going the wrong
 * way here is a screen full of pulsing boxes over data that is already good.
 */

// Mock the transitive import graph so useDashboardContext loads under Jest.
jest.mock('../../services', () => ({
  generateEventsFromCandidates: jest.fn(),
  isEventGenerationNeeded: jest.fn(),
  computeMetrics: jest.fn(),
  computeComparisons: jest.fn(),
}));
jest.mock('../../services/coverageMetricsService', () => ({ computeCoverageMetrics: jest.fn() }));
jest.mock('../../services/repairSuggestionsService', () => ({ generateRepairSuggestions: jest.fn() }));
jest.mock('../../services/dataCache', () => ({ invalidateCache: jest.fn() }));
jest.mock('../../services/configService', () => ({ saveOrgConfig: jest.fn() }));
jest.mock('../../services/dbService', () => ({}));
jest.mock('../../../contexts/AuthContext', () => ({ useAuth: jest.fn() }));
jest.mock('../../contexts/AiContext', () => ({ AiContext: { Provider: 'div' } }));
jest.mock('../useLoadingOperations', () => ({ useLoadingOperations: jest.fn() }));
jest.mock('../useMetricsCalculation', () => ({ useMetricsCalculation: jest.fn() }));
jest.mock('../useDataLifecycle', () => ({ useDataLifecycle: jest.fn() }));
jest.mock('../useEventGeneration', () => ({ useEventGeneration: jest.fn() }));
jest.mock('../useIcimsEventSynthesis', () => ({ useIcimsEventSynthesis: jest.fn() }));

/* eslint-disable import/first */
import { dashboardReducer, initialDashboardState } from '../useDashboardContext';
import type { DashboardAction, DatasetPayload, HydratedMetrics } from '../useDashboardContext';
import { deriveMetricsReadiness } from '../useMetricsReadiness';
import type { DashboardState } from '../../types';

const req = (id: string) => ({ req_id: id }) as any;
const cand = (id: string) => ({ candidate_id: id, req_id: 'R1' }) as any;

const dataset = (overrides: Partial<DatasetPayload> = {}): DatasetPayload => ({
  requisitions: [req('R1'), req('R2')],
  candidates: [cand('C1')],
  events: [{ event_id: 'E1' } as any],
  users: [{ user_id: 'U1' } as any],
  dataVersion: 'MARK|cfg|build',
  isDemo: false,
  coverageMetrics: { overall: 0.9 } as any,
  repairSuggestions: [],
  ...overrides,
});

// The clock last visit's weekly trends were worked out with.
const TRENDS_AS_OF = new Date(2026, 8, 9, 8, 30);

const metrics = (overrides: Partial<HydratedMetrics> = {}): HydratedMetrics => ({
  metricsVersion: 'MARK|cfg|build|2026-06-01|2026-09-09',
  overview: { totalHires: 7 } as any,
  hmFriction: [{ hmId: 'U2' }] as any,
  qualityMetrics: { score: 3 } as any,
  weeklyTrends: [{ week: '2026-W30' }] as any,
  weeklyTrendsAsOf: TRENDS_AS_OF,
  ccWorkerData: { reqHealth: [], pendingActions: [], hmRollups: [], hmMetricsMap: {}, workloadAnalysis: null } as any,
  ...overrides,
});

function apply(state: DashboardState, ...actions: DashboardAction[]): DashboardState {
  return actions.reduce(dashboardReducer, state);
}

/** State as it looks after a normal load has computed everything. */
function loadedState(): DashboardState {
  return apply(
    initialDashboardState,
    { type: 'IMPORT_DATA', payload: { ...dataset(), dataVersion: 'OLD|cfg|build' } as any },
    { type: 'SET_OVERVIEW', payload: { totalHires: 4 } as any },
    { type: 'SET_HM_FRICTION', payload: [{ hmId: 'U9' }] as any },
    { type: 'SET_QUALITY_METRICS', payload: { score: 1 } as any },
    { type: 'SET_WEEKLY_TRENDS', payload: [{ week: '2026-W01' }] as any },
    { type: 'SET_CC_WORKER_DATA', payload: { reqHealth: [{ reqId: 'R1' }] } as any },
    { type: 'SET_DATA_READY', payload: { isFullyReady: true } },
  );
}

describe('HYDRATE_SNAPSHOT with metrics', () => {
  const state = apply(initialDashboardState, {
    type: 'HYDRATE_SNAPSHOT',
    payload: { dataset: dataset(), metrics: metrics() },
  });

  it('paints the rows', () => {
    expect(state.dataStore.requisitions).toHaveLength(2);
    expect(state.dataStore.candidates).toHaveLength(1);
    expect(state.dataStore.dataVersion).toBe('MARK|cfg|build');
    expect(state.dataStore.lastImportAt).toBeInstanceOf(Date);
    expect(state.dataStore.coverageMetrics).toEqual({ overall: 0.9 });
  });

  it('paints the numbers, and records which version they are', () => {
    expect(state.overview).toEqual({ totalHires: 7 });
    expect(state.hmFriction).toHaveLength(1);
    expect(state.qualityMetrics).toEqual({ score: 3 });
    expect(state.weeklyTrends).toHaveLength(1);
    expect(state.ccWorkerData).not.toBeNull();
    expect(state.hydratedMetricsVersion).toBe('MARK|cfg|build|2026-06-01|2026-09-09');
  });

  it('restores the clock the weekly trends were worked out with, for the week drawer', () => {
    expect(state.weeklyTrendsAsOf).toEqual(TRENDS_AS_OF);
  });

  it('leaves nothing in flight — no skeletons over real data', () => {
    expect(state.isLoading).toBe(false);
    expect(state.workerCCDone).toBe(true);
    expect(state.loadingState.isFullyReady).toBe(true);
    expect(state.loadingState.hasOverviewMetrics).toBe(true);
    expect(state.loadingState.hasHMMetrics).toBe(true);
    expect(state.loadingState.hasQualityMetrics).toBe(true);
    expect(state.loadingState.hasTrendMetrics).toBe(true);
    expect(deriveMetricsReadiness(state).computing).toBe(false);
  });

  it('says where the numbers stand: painted, server not asked yet', () => {
    expect(state.freshness).toEqual({ state: 'snapshot', checkedAt: null });
    expect(state.silentRecompute).toBe(false);
  });
});

describe('HYDRATE_SNAPSHOT without metrics', () => {
  const state = apply(initialDashboardState, {
    type: 'HYDRATE_SNAPSHOT',
    payload: { dataset: dataset(), metrics: null },
  });

  it('paints the rows but claims no numbers', () => {
    expect(state.dataStore.requisitions).toHaveLength(2);
    expect(state.overview).toBeNull();
    expect(state.ccWorkerData).toBeNull();
    expect(state.hydratedMetricsVersion).toBeNull();
  });

  it('keeps the screens on skeletons until the pass lands — an empty result here would be a claim we cannot support', () => {
    expect(state.workerCCDone).toBe(false);
    expect(state.loadingState.hasOverviewMetrics).toBe(false);
    expect(state.loadingState.isFullyReady).toBe(false);
    expect(deriveMetricsReadiness(state).computing).toBe(true);
  });
});

describe('REPLACE_DATA', () => {
  const before = loadedState();
  const after = apply(before, {
    type: 'REPLACE_DATA',
    payload: { dataset: dataset({ candidates: [cand('C1'), cand('C2')], dataVersion: 'NEW|cfg|build' }) },
  });

  it('swaps the rows and the version', () => {
    expect(after.dataStore.candidates).toHaveLength(2);
    expect(after.dataStore.dataVersion).toBe('NEW|cfg|build');
    expect(after.dataStore.lastImportAt).toBeInstanceOf(Date);
  });

  it('keeps every number that is already on screen', () => {
    expect(after.overview).toEqual(before.overview);
    expect(after.hmFriction).toEqual(before.hmFriction);
    expect(after.qualityMetrics).toEqual(before.qualityMetrics);
    expect(after.weeklyTrends).toEqual(before.weeklyTrends);
    expect(after.ccWorkerData).toEqual(before.ccWorkerData);
  });

  it('keeps the readiness flags, so nothing flips to a skeleton', () => {
    expect(after.workerCCDone).toBe(true);
    expect(after.loadingState).toEqual(before.loadingState);
    expect(after.isLoading).toBe(false);
    expect(deriveMetricsReadiness(after).computing).toBe(false);
  });

  it('asks the next metrics run to be silent, and drops the hydrated claim', () => {
    expect(after.silentRecompute).toBe(true);
    expect(after.hydratedMetricsVersion).toBeNull();
  });
});

describe('IMPORT_DATA still resets', () => {
  const after = apply(loadedState(), {
    type: 'IMPORT_DATA',
    payload: { ...dataset(), dataVersion: 'NEW|cfg|build' } as any,
  });

  it('clears the worker data and the metric flags — new rows, no claims', () => {
    expect(after.ccWorkerData).toBeNull();
    expect(after.workerCCDone).toBe(false);
    expect(after.loadingState.hasOverviewMetrics).toBe(false);
    expect(after.loadingState.isFullyReady).toBe(false);
    expect(deriveMetricsReadiness(after).computing).toBe(true);
  });

  it('records the data version and starts cold', () => {
    expect(after.dataStore.dataVersion).toBe('NEW|cfg|build');
    expect(after.freshness).toEqual({ state: 'cold', checkedAt: null });
    expect(after.silentRecompute).toBe(false);
    expect(after.hydratedMetricsVersion).toBeNull();
  });

  it('leaves dataVersion null for a CSV import that has no server mark', () => {
    const csv = apply(initialDashboardState, {
      type: 'IMPORT_DATA',
      payload: { requisitions: [req('R1')], candidates: [], events: [], users: [] } as any,
    });
    expect(csv.dataStore.dataVersion).toBeNull();
  });
});

describe('freshness and the silent flags', () => {
  it('SET_FRESHNESS records the state and when it was checked', () => {
    const at = new Date('2026-09-09T12:00:00Z');
    const s = apply(initialDashboardState, { type: 'SET_FRESHNESS', payload: { state: 'fresh', checkedAt: at } });
    expect(s.freshness).toEqual({ state: 'fresh', checkedAt: at });
  });

  it('SET_SILENT_RECOMPUTE and SET_REFRESHING are plain switches', () => {
    let s = apply(initialDashboardState, { type: 'SET_SILENT_RECOMPUTE', payload: true });
    expect(s.silentRecompute).toBe(true);
    s = apply(s, { type: 'SET_SILENT_RECOMPUTE', payload: false });
    expect(s.silentRecompute).toBe(false);
    s = apply(s, { type: 'SET_REFRESHING', payload: true });
    expect(s.refreshing).toBe(true);
    // A silent run never puts the screens back on skeletons.
    expect(deriveMetricsReadiness(s).computing).toBe(false);
  });

  it('RESET clears the snapshot bookkeeping too', () => {
    const s = apply(loadedState(),
      { type: 'SET_REFRESHING', payload: true },
      { type: 'SET_FRESHNESS', payload: { state: 'updated', checkedAt: new Date() } },
      { type: 'RESET' },
    );
    expect(s.dataStore.dataVersion).toBeNull();
    expect(s.freshness).toEqual({ state: 'cold', checkedAt: null });
    expect(s.refreshing).toBe(false);
    expect(s.silentRecompute).toBe(false);
    expect(s.hydratedMetricsVersion).toBeNull();
  });
});

describe('SET_WEEKLY_TRENDS', () => {
  it('keeps the clock the trends were worked out with beside them', () => {
    const asOf = new Date(2026, 8, 28, 9);
    const state = apply(initialDashboardState, { type: 'SET_WEEKLY_TRENDS', payload: [{ week: '2026-W40' }] as any, asOf });
    expect(state.weeklyTrends).toHaveLength(1);
    expect(state.weeklyTrendsAsOf).toEqual(asOf);
  });
});
