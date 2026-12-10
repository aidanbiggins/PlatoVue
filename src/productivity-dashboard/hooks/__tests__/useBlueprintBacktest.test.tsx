// The hook runs the backtest lazily (only when mounted), once per dataset, and
// keeps the answer across a remount. Dev/test has no Worker, so the main-thread
// pass is what runs here.
import { renderHook, waitFor } from '@testing-library/react';
import { useBlueprintBacktest, __resetBlueprintBacktest } from '../useBlueprintBacktest';
import * as backtest from '../../services/blueprint/blueprintBacktest';
import { DEFAULT_CONFIG } from '../../types/config';

jest.mock('../../workers/forecastingWorkerLoader', () => ({ getForecastingWorker: jest.fn(() => null) }));

const REPORT: backtest.BlueprintBacktestReport = {
  n: 3, p75Held: 2, rangeHeld: 1, medianAbsErrorDays: 9, skippedNoHistory: 1, lookbackDays: 730, results: [],
};

const store = (reqs: number, importAt = 1_000) => ({
  lastImportAt: new Date(importAt),
  requisitions: Array.from({ length: reqs }, (_, i) => ({ req_id: `r${i}` })) as any[],
  candidates: [] as any[], events: [] as any[], users: [] as any[], config: DEFAULT_CONFIG,
});

describe('useBlueprintBacktest', () => {
  let run: jest.SpyInstance;
  beforeEach(() => {
    __resetBlueprintBacktest();
    run = jest.spyOn(backtest, 'runBlueprintBacktestChunked').mockResolvedValue(REPORT);
  });
  afterEach(() => run.mockRestore());

  test('does nothing without data', () => {
    const { result } = renderHook(() => useBlueprintBacktest({ dataStore: store(0) }));
    expect(result.current).toEqual({ report: null, status: 'idle' });
    expect(run).not.toHaveBeenCalled();
  });

  test('runs once per dataset: running, then ready, and a remount reuses the answer', async () => {
    const dataStore = store(2);
    const first = renderHook(() => useBlueprintBacktest({ dataStore }));
    expect(first.result.current.status).toBe('running');
    await waitFor(() => expect(first.result.current.status).toBe('ready'));
    expect(first.result.current.report).toEqual(REPORT);
    first.unmount();

    const second = renderHook(() => useBlueprintBacktest({ dataStore: store(2) }));
    expect(second.result.current).toEqual({ report: REPORT, status: 'ready' });
    expect(run).toHaveBeenCalledTimes(1);
  });

  test('a new dataset runs again and the old answer is not shown for it', async () => {
    const first = renderHook(() => useBlueprintBacktest({ dataStore: store(2) }));
    await waitFor(() => expect(first.result.current.status).toBe('ready'));
    first.unmount();
    const second = renderHook(() => useBlueprintBacktest({ dataStore: store(3) }));
    expect(second.result.current).toEqual({ report: null, status: 'running' });
    await waitFor(() => expect(second.result.current.status).toBe('ready'));
    expect(run).toHaveBeenCalledTimes(2);
  });

  test('a sync within one dataset keeps the track record up while it re-runs, or if the re-run fails', async () => {
    const { result, rerender } = renderHook(({ dataStore }) => useBlueprintBacktest({ dataStore, datasetEpoch: 1 }), { initialProps: { dataStore: store(2) } });
    await waitFor(() => expect(result.current.status).toBe('ready'));
    run.mockResolvedValue(null);
    rerender({ dataStore: store(2, 2_000) });
    expect(result.current).toEqual({ report: REPORT, status: 'ready' });
    await waitFor(() => expect(run).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(result.current).toEqual({ report: REPORT, status: 'ready' }));
  });

  test('another dataset epoch (an org switch, an import) never shows the last track record', async () => {
    const { result, rerender } = renderHook(({ dataStore, datasetEpoch }) => useBlueprintBacktest({ dataStore, datasetEpoch }), { initialProps: { dataStore: store(2), datasetEpoch: 1 } });
    await waitFor(() => expect(result.current.status).toBe('ready'));
    rerender({ dataStore: store(2, 2_000), datasetEpoch: 2 });
    expect(result.current).toEqual({ report: null, status: 'running' });
    await waitFor(() => expect(result.current.status).toBe('ready'));
  });

  test('a failed pass is an error with no report', async () => {
    run.mockResolvedValue(null);
    const { result } = renderHook(() => useBlueprintBacktest({ dataStore: store(2) }));
    await waitFor(() => expect(result.current.status).toBe('error'));
    expect(result.current.report).toBeNull();
  });
});
