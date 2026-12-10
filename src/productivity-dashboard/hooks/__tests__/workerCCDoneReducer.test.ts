/**
 * workerCCDone Reducer Integration Tests
 *
 * Exercises the real dashboardReducer to verify that workerCCDone is
 * correctly managed across the Worker message lifecycle:
 *   quality (Phase 7) → cc-data (Phase 9) → complete
 *
 * The key invariant: SET_DATA_READY (which fires on quality flags) must
 * NOT set workerCCDone=true. Only SET_CC_WORKER_DATA and SET_CC_WORKER_DONE
 * should flip it.
 */

// Mock transitive dependencies so useDashboardContext module loads cleanly.
// The reducer itself is a pure function — these mocks just satisfy the import graph.
import { dashboardReducer, initialDashboardState } from '../useDashboardContext';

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

describe('workerCCDone reducer integration', () => {
  it('should have workerCCDone=false in initial state', () => {
    expect(initialDashboardState.workerCCDone).toBe(false);
  });

  it('should reset workerCCDone on IMPORT_DATA', () => {
    const stateWithDone = { ...initialDashboardState, workerCCDone: true };
    const result = dashboardReducer(stateWithDone, {
      type: 'IMPORT_DATA',
      payload: {
        requisitions: [],
        candidates: [],
        events: [],
        users: [],
        isDemo: false,
      },
    });
    expect(result.workerCCDone).toBe(false);
  });

  it('should set workerCCDone=true on SET_CC_WORKER_DATA', () => {
    const result = dashboardReducer(initialDashboardState, {
      type: 'SET_CC_WORKER_DATA',
      payload: {
        reqHealth: [],
        pendingActions: [],
        hmRollups: [],
        hmMetricsMap: {},
        workloadAnalysis: null,
      },
    } as any);
    expect(result.workerCCDone).toBe(true);
    expect(result.ccWorkerData).not.toBeNull();
  });

  it('should set workerCCDone=true on SET_CC_WORKER_DONE', () => {
    const result = dashboardReducer(initialDashboardState, {
      type: 'SET_CC_WORKER_DONE',
    } as any);
    expect(result.workerCCDone).toBe(true);
  });

  it('should NOT set workerCCDone on SET_DATA_READY (the race condition)', () => {
    // This is the key integration test: SET_DATA_READY (quality flag)
    // fires before cc-data. workerCCDone must remain false.
    const result = dashboardReducer(initialDashboardState, {
      type: 'SET_DATA_READY',
      payload: { quality: true },
    });
    expect(result.workerCCDone).toBe(false);
  });

  it('should reproduce the full Worker message ordering (quality → cc-data → complete)', () => {
    // Simulate the exact order from metrics.worker.ts:
    // quality (Phase 7) → cc-data (Phase 9) → complete
    let state = initialDashboardState;

    // Step 1: quality flag fires (Phase 7, line 338)
    state = dashboardReducer(state, {
      type: 'SET_DATA_READY',
      payload: { quality: true },
    });
    expect(state.workerCCDone).toBe(false); // Must still be false!

    // Step 2: cc-data arrives (Phase 9, line 407)
    state = dashboardReducer(state, {
      type: 'SET_CC_WORKER_DATA',
      payload: {
        reqHealth: [{ reqId: 'R1', status: 'ACTIVE' }],
        pendingActions: [],
        hmRollups: [],
        hmMetricsMap: {},
        workloadAnalysis: null,
      },
    } as any);
    expect(state.workerCCDone).toBe(true); // Now true

    // Step 3: complete fires (line 421)
    state = dashboardReducer(state, {
      type: 'SET_CC_WORKER_DONE',
    } as any);
    expect(state.workerCCDone).toBe(true); // Still true
  });

  it('should handle Worker completing WITHOUT cc-data', () => {
    let state = initialDashboardState;

    // Worker sends quality but cc-data phase fails/skips
    state = dashboardReducer(state, {
      type: 'SET_DATA_READY',
      payload: { quality: true },
    });
    expect(state.workerCCDone).toBe(false);

    // Worker sends complete without cc-data
    state = dashboardReducer(state, {
      type: 'SET_CC_WORKER_DONE',
    } as any);
    expect(state.workerCCDone).toBe(true);
    expect(state.ccWorkerData).toBeNull(); // No CC data, will fall back
  });
});

describe('loading progress in dashboard state', () => {
  const progress = { phase: 'fetching' as const, startedAt: 1, tables: { candidates: { rows: 10, estimate: 100, done: false } } };
  it('is stored while loading and cleared when loading ends', () => {
    let s = dashboardReducer(initialDashboardState as any, { type: 'SET_LOADING', payload: true } as any);
    s = dashboardReducer(s, { type: 'SET_LOADING_PROGRESS', payload: progress } as any);
    expect(s.loadingProgress).toEqual(progress);
    s = dashboardReducer(s, { type: 'SET_LOADING', payload: false } as any);
    expect(s.loadingProgress).toBeNull();
  });
  it('starts empty', () => {
    expect((initialDashboardState as any).loadingProgress).toBeNull();
  });

  it('DROP_CC_HM_INTERVIEWS drops only the HM interview digest, and leaves a state without one untouched', () => {
    const withDigest = dashboardReducer(initialDashboardState, {
      type: 'SET_CC_WORKER_DATA',
      payload: { hmInterviews: { stageInterviews: [], hmHeld: [] }, hmInterviewsKey: 'k', hmInterviewsUntil: null } as any,
    });
    const dropped = dashboardReducer(withDigest, { type: 'DROP_CC_HM_INTERVIEWS' });
    expect(dropped.ccWorkerData?.hmInterviews).toBeUndefined();
    expect(dropped.ccWorkerData?.hmInterviewsKey).toBeUndefined();
    expect(dropped.ccWorkerData?.hmInterviewsUntil).toBeUndefined();
    expect(dropped.workerCCDone).toBe(true);
    expect(dashboardReducer(dropped, { type: 'DROP_CC_HM_INTERVIEWS' })).toBe(dropped);
  });
});
