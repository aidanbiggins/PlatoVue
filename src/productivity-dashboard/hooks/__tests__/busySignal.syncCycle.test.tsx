/**
 * The owner's report: "PlatoVue is CONSTANTLY running this white line across
 * the screen. Is that a signal that it's doing some kind of background sync
 * with GH?"
 *
 * It was. Every ~10 minutes the Greenhouse cron writes rows, the sync-status
 * poll sees it, and refreshFromServer('sync') swaps the rows in with
 * REPLACE_DATA. That starts one silent metrics pass and one benchmark pass,
 * and both used to hold the app-wide bar.
 *
 * This drives the same chain AppLayoutV2 wires up — the real reducer,
 * useMetricsCalculation, useMetricsReadiness, useForecastingBenchmarks and
 * useBusyWhen(metricsComputing) — and counts the work and the bar over several
 * sync cycles:
 *   - first load is work the user waits on: the bar shows;
 *   - state churn that changes no input starts nothing;
 *   - each sync that carried rows runs exactly one metrics pass and one
 *     benchmark pass, and neither touches the bar.
 */

import { useReducer } from 'react';
import { renderHook, act } from '@testing-library/react';

import { dashboardReducer, initialDashboardState } from '../useDashboardContext';
import { useMetricsCalculation } from '../useMetricsCalculation';
import { useMetricsReadiness } from '../useMetricsReadiness';
import { useForecastingBenchmarks, __resetForecastingBenchmarks } from '../useForecastingBenchmarks';
import { useBusyWhen, getBusySnapshot, subscribeBusy, __resetBusy } from '../useBusy';

class FakeMetricsWorker {
  private listeners: Record<string, Set<(e: any) => void>> = { message: new Set(), error: new Set() };
  calculates: string[] = [];
  addEventListener(type: string, fn: (e: any) => void) { this.listeners[type].add(fn); }
  removeEventListener(type: string, fn: (e: any) => void) { this.listeners[type].delete(fn); }
  postMessage(msg: any) {
    if (msg.type !== 'calculate') return;
    this.calculates.push(msg.id);
    setTimeout(() => this.emit({ id: msg.id, type: 'ack' }), 0);
  }
  emit(data: any) { this.listeners.message.forEach((fn) => fn({ data })); }
}

const mockWorker = new FakeMetricsWorker();

jest.mock('../../workers/metricsWorkerLoader', () => ({
  getMetricsWorker: () => mockWorker,
  terminateMetricsWorker: () => {},
}));
jest.mock('../../services/snapshotStore', () => ({
  saveMetricsSnapshot: () => {},
}));
jest.mock('../../services/forecastingService', () => ({
  buildPlanBenchmarks: jest.fn(),
}));
// The provider module pulls in every loader; each carries a bare
// `import.meta.url` that Jest's CJS environment cannot parse.
jest.mock('../../workers/forecastingWorkerLoader', () => ({}));
jest.mock('../../workers/forecastingBenchmarksWorkerLoader', () => ({}));
jest.mock('../../workers/csvImportWorkerLoader', () => ({}));
jest.mock('../../workers/excelImportWorkerLoader', () => ({}));
jest.mock('../../workers/ingestWorkerLoader', () => ({}));
jest.mock('../../workers/interviewCalendarWorkerLoader', () => ({}));
jest.mock('../../workers/interviewerLoadWorkerLoader', () => ({}));
jest.mock('../../workers/openReqBuildWorkerLoader', () => ({}));
jest.mock('../../workers/orgStructureWorkerLoader', () => ({}));
jest.mock('../../workers/sourcerReportWorkerLoader', () => ({}));
jest.mock('../../services/dbService', () => ({}));
jest.mock('../../../contexts/AuthContext', () => ({ useAuth: () => ({}) }));
jest.mock('../eventGenerationWorkerClient', () => ({}));
jest.mock('../useEventGeneration', () => ({ useEventGeneration: () => ({}) }));
jest.mock('../useIcimsEventSynthesis', () => ({ useIcimsEventSynthesis: () => ({}) }));
jest.mock('../useDataLifecycle', () => ({ useDataLifecycle: () => ({}) }));
jest.mock('../../contexts/AiContext', () => ({ AiContext: { Provider: 'div' } }));
jest.mock('../../services/configService', () => ({ saveOrgConfig: () => true }));
jest.mock('../../services/onTrackCalibrationService', () => ({
  runCalibrationBacktestChunked: jest.fn(),
}));

const forecasting = require('../../services/forecastingService');
const calibration = require('../../services/onTrackCalibrationService');

const delay = (ms: number) => new Promise((r) => setTimeout(r, ms));
const settle = () => act(async () => { await delay(600); });

function rows(tag: string) {
  return {
    requisitions: [{ req_id: 'r1', recruiter_id: 'u1', opened_at: new Date('2026-01-01') }],
    candidates: [{ candidate_id: `c1-${tag}`, req_id: 'r1' }],
    events: [{ event_id: `e1-${tag}`, candidate_id: `c1-${tag}`, req_id: 'r1', event_at: new Date('2026-02-01') }],
    users: [{ user_id: 'u1' }],
  };
}

/** The busy wiring of AppLayoutV2, verbatim. */
function useAppChain() {
  const [state, dispatch] = useReducer(dashboardReducer, initialDashboardState);
  useMetricsCalculation(state, dispatch, 'org1');
  const { computing: metricsComputing } = useMetricsReadiness(state);
  useBusyWhen(metricsComputing, 'Updating metrics');
  useForecastingBenchmarks(state);
  return { state, dispatch };
}

const completeLastCalculate = () => act(async () => {
  const id = mockWorker.calculates[mockWorker.calculates.length - 1];
  mockWorker.emit({ id, type: 'cc-data', data: {} });
  mockWorker.emit({ id, type: 'complete' });
  await delay(50);
});

describe('busy bar over Greenhouse sync cycles', () => {
  beforeEach(() => {
    act(() => {
      __resetBusy();
      __resetForecastingBenchmarks();
    });
    mockWorker.calculates = [];
    forecasting.buildPlanBenchmarks.mockReturnValue({ global: {}, byFunction: {} });
    calibration.runCalibrationBacktestChunked.mockResolvedValue(null);
  });

  it('shows for first load only; sync refreshes recompute once each and never raise the bar', async () => {
    const { result } = renderHook(() => useAppChain());

    // ── First load: work the user is waiting on ──
    const firstLoadLabels = new Set<string>();
    const stopFirst = subscribeBusy(() => getBusySnapshot().forEach((t) => firstLoadLabels.add(t.label)));
    act(() => {
      result.current.dispatch({ type: 'IMPORT_DATA', payload: { ...rows('v1'), dataVersion: 'MARK1|cfg|b' } as any });
    });
    await settle();
    expect(mockWorker.calculates).toHaveLength(1);
    expect(getBusySnapshot().map((t) => t.label)).toEqual(['Updating metrics']);
    await completeLastCalculate();
    await settle();
    stopFirst();
    expect(firstLoadLabels).toEqual(new Set(['Updating metrics', 'Building hiring benchmarks']));
    expect(forecasting.buildPlanBenchmarks).toHaveBeenCalledTimes(1);
    expect(getBusySnapshot()).toHaveLength(0);

    // ── From here on, record every task that is ever registered ──
    const backgroundLabels: string[] = [];
    const stop = subscribeBusy(() => getBusySnapshot().forEach((t) => backgroundLabels.push(t.label)));

    // Sync checks that found nothing new, and filter objects with the same values.
    for (let i = 0; i < 5; i++) {
      act(() => {
        result.current.dispatch({ type: 'SET_FRESHNESS', payload: { state: 'fresh', checkedAt: new Date() } });
        result.current.dispatch({ type: 'SET_FILTERS', payload: { ...result.current.state.filters } });
      });
      await settle();
    }
    expect(mockWorker.calculates).toHaveLength(1);
    expect(forecasting.buildPlanBenchmarks).toHaveBeenCalledTimes(1);

    // Three cron cycles that each wrote real rows.
    for (const v of ['v2', 'v3', 'v4']) {
      act(() => {
        result.current.dispatch({
          type: 'REPLACE_DATA',
          payload: { dataset: { ...rows(v), dataVersion: `MARK_${v}|cfg|b`, isDemo: false } } as any,
        });
      });
      await settle();
      // The silent pass is running: numbers stay on screen, nothing loads.
      expect(result.current.state.refreshing).toBe(true);
      expect(result.current.state.isLoading).toBe(false);
      await completeLastCalculate();
      await settle();
      expect(result.current.state.refreshing).toBe(false);
    }
    stop();

    // One metrics pass and one benchmark pass per sync — nothing more...
    expect(mockWorker.calculates).toHaveLength(4);
    expect(forecasting.buildPlanBenchmarks).toHaveBeenCalledTimes(4);
    // ...and the bar never came on for any of it.
    expect(backgroundLabels).toEqual([]);
    expect(result.current.state.freshness.state).toBe('updated');
  }, 30_000);
});
