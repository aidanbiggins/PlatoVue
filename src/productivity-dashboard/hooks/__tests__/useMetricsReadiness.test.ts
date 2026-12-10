// The single readiness rule, driven through real reducer transitions.
//
// The bug this covers: with 1,500 reqs the metrics Worker takes 30–90s, and
// during that window several screens rendered a data CLAIM ("No bottlenecks
// detected", "Insufficient Data for Workload Analysis") next to peer panels
// that were correctly showing skeletons. `computing` has to stay true for the
// whole of that window and flip to `ready` only when the pass has landed.

// Mock the transitive import graph so useDashboardContext loads under Jest.
// The reducer is a pure function; these mocks only satisfy module resolution
// (the services barrel pulls forecastingService, which uses `import.meta`).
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
import type { DashboardAction } from '../useDashboardContext';
import { deriveMetricsReadiness } from '../useMetricsReadiness';
import type { DashboardState } from '../../types';


function apply(state: DashboardState, ...actions: DashboardAction[]): DashboardState {
  return actions.reduce(dashboardReducer, state);
}

const req = (id: string) => ({ req_id: id }) as any;
const cand = (id: string) => ({ candidate_id: id, req_id: 'R1' }) as any;

const importAction = (reqs: number, cands: number): DashboardAction => ({
  type: 'IMPORT_DATA',
  payload: {
    requisitions: Array.from({ length: reqs }, (_, i) => req(`R${i}`)),
    candidates: Array.from({ length: cands }, (_, i) => cand(`C${i}`)),
    events: [],
    users: [],
  },
});

describe('deriveMetricsReadiness', () => {
  it('is ready with nothing loaded and nothing in flight — the first-run state must appear instantly', () => {
    const r = deriveMetricsReadiness(initialDashboardState);
    expect(r.dataLoaded).toBe(false);
    expect(r.computing).toBe(false);
    expect(r.ready).toBe(true);
  });

  it('is computing while rows are being fetched, before any of them land', () => {
    const state = apply(initialDashboardState, { type: 'SET_LOADING', payload: true });
    const r = deriveMetricsReadiness(state);
    expect(r.dataLoaded).toBe(false);
    expect(r.computing).toBe(true);
    expect(r.ready).toBe(false);
  });

  it('stays computing after IMPORT_DATA lands rows but before the worker reports back', () => {
    // This is the exact production window: 1,500 reqs in the store, every
    // metric output still empty.
    const state = apply(initialDashboardState, importAction(1500, 200_000 / 1000));
    expect(state.workerCCDone).toBe(false);
    const r = deriveMetricsReadiness(state);
    expect(r.dataLoaded).toBe(true);
    expect(r.computing).toBe(true);
    expect(r.ready).toBe(false);
  });

  it('stays computing through the whole worker pass, including after partial metric results', () => {
    const state = apply(
      initialDashboardState,
      importAction(1500, 50),
      { type: 'SET_LOADING', payload: true },
      // Worker emits overview, HM friction, trends and quality one at a time.
      { type: 'SET_DATA_READY', payload: { hasOverviewMetrics: true } },
      { type: 'SET_DATA_READY', payload: { hasHMMetrics: true } },
      { type: 'SET_DATA_READY', payload: { hasTrendMetrics: true } },
      { type: 'SET_DATA_READY', payload: { hasQualityMetrics: true } },
    );
    expect(deriveMetricsReadiness(state).computing).toBe(true);
  });

  it('becomes ready once the CC phase resolves and loading clears', () => {
    const state = apply(
      initialDashboardState,
      importAction(1500, 50),
      { type: 'SET_LOADING', payload: true },
      { type: 'SET_CC_WORKER_DONE' },
      { type: 'SET_LOADING', payload: false },
    );
    const r = deriveMetricsReadiness(state);
    expect(r.dataLoaded).toBe(true);
    expect(r.computing).toBe(false);
    expect(r.ready).toBe(true);
  });

  it('becomes ready when the worker delivers cc-data', () => {
    const state = apply(
      initialDashboardState,
      importAction(10, 10),
      { type: 'SET_CC_WORKER_DATA', payload: { reqHealth: [] } as any },
      { type: 'SET_LOADING', payload: false },
    );
    expect(deriveMetricsReadiness(state).ready).toBe(true);
  });

  it('does not wait on isFullyReady, which never turns on for a dataset with no events', () => {
    // `hasEvents` is only set when events.length > 0, and SET_DATA_READY
    // recomputes isFullyReady from all six flags — so an events-free org would
    // pulse forever if readiness were gated on it.
    const state = apply(
      initialDashboardState,
      importAction(5, 5),
      { type: 'SET_CC_WORKER_DONE' },
      { type: 'SET_DATA_READY', payload: {
        hasOverviewMetrics: true, hasHMMetrics: true,
        hasQualityMetrics: true, hasTrendMetrics: true, hasRecruiterMetrics: true,
      } },
      { type: 'SET_LOADING', payload: false },
    );
    expect(state.loadingState.hasEvents).toBe(false);
    expect(state.loadingState.isFullyReady).toBe(false);
    expect(deriveMetricsReadiness(state).ready).toBe(true);
  });

  it('goes back to computing when a new import starts a second pass', () => {
    const settled = apply(
      initialDashboardState,
      importAction(10, 10),
      { type: 'SET_CC_WORKER_DONE' },
      { type: 'SET_LOADING', payload: false },
    );
    expect(deriveMetricsReadiness(settled).ready).toBe(true);

    const reimporting = apply(settled, importAction(20, 20));
    expect(deriveMetricsReadiness(reimporting).computing).toBe(true);
  });

  it('is ready — not computing — for an org that genuinely has zero rows after loading', () => {
    const state = apply(
      initialDashboardState,
      importAction(0, 0),
      { type: 'SET_LOADING', payload: false },
    );
    const r = deriveMetricsReadiness(state);
    expect(r.dataLoaded).toBe(false);
    expect(r.computing).toBe(false);
    expect(r.ready).toBe(true);
  });

  it('treats candidates-only data as loaded', () => {
    const state = apply(initialDashboardState, importAction(0, 12));
    expect(deriveMetricsReadiness(state).dataLoaded).toBe(true);
    expect(deriveMetricsReadiness(state).computing).toBe(true);
  });

  it('releases after RESET', () => {
    const state = apply(initialDashboardState, importAction(10, 10), { type: 'RESET' });
    expect(deriveMetricsReadiness(state).ready).toBe(true);
  });

  // A background refresh recomputes numbers the user is already reading. The
  // rows and every metric result stay valid for the whole of that pass, so
  // `computing` must NOT go true — that would put skeletons over good data,
  // which is the same class of bug this hook exists to prevent.
  it('stays ready through a silent recompute', () => {
    const loaded = apply(
      initialDashboardState,
      importAction(10, 10),
      { type: 'SET_CC_WORKER_DATA', payload: { reqHealth: [] } as any },
      { type: 'SET_LOADING', payload: false },
    );
    expect(deriveMetricsReadiness(loaded).computing).toBe(false);

    const refreshing = apply(
      loaded,
      {
        type: 'REPLACE_DATA',
        payload: {
          dataset: {
            requisitions: Array.from({ length: 11 }, (_, i) => req(`R${i}`)),
            candidates: Array.from({ length: 10 }, (_, i) => cand(`C${i}`)),
            events: [],
            users: [],
            dataVersion: 'NEW|cfg|build',
          },
        },
      },
      { type: 'SET_REFRESHING', payload: true },
    );
    expect(refreshing.silentRecompute).toBe(true);
    expect(refreshing.refreshing).toBe(true);
    expect(deriveMetricsReadiness(refreshing).computing).toBe(false);
    expect(deriveMetricsReadiness(refreshing).ready).toBe(true);
  });

  // Rows painted from a snapshot with no matching numbers are exactly the
  // "loaded but not computed" state the skeleton exists for.
  it('is computing when a snapshot painted rows without numbers', () => {
    const dataset = {
      requisitions: [req('R1')],
      candidates: [cand('C1')],
      events: [],
      users: [],
      dataVersion: 'MARK|cfg|build',
    };
    const rowsOnly = apply(initialDashboardState, {
      type: 'HYDRATE_SNAPSHOT',
      payload: { dataset, metrics: null },
    });
    expect(deriveMetricsReadiness(rowsOnly).computing).toBe(true);

    const withNumbers = apply(initialDashboardState, {
      type: 'HYDRATE_SNAPSHOT',
      payload: {
        dataset,
        metrics: {
          metricsVersion: 'MARK|cfg|build|window',
          overview: { totalHires: 1 } as any,
          hmFriction: [],
          qualityMetrics: null,
          weeklyTrends: [],
          ccWorkerData: null,
        },
      },
    });
    expect(deriveMetricsReadiness(withNumbers).computing).toBe(false);
  });
});
