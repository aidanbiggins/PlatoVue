// useForecastingBenchmarks — one pass per dataset, off the render path.
//
// The bug this hook replaces: `buildPlanBenchmarks` and
// `runCalibrationBacktest` ran inside a `useMemo` in the On-Track Plan panel,
// synchronously, in the commit that mounted the panel — and the panel unmounts,
// so every re-open paid for the whole thing again. On a 1,500-req tenant that
// froze the tab for minutes with nothing on screen to say why.
//
// So the contract under test is: nothing heavy during render, one pass per
// dataset epoch, the cache survives an unmount, and the status a screen gates
// its skeleton on actually transitions.

import React from 'react';
import { act, render, screen, waitFor } from '@testing-library/react';

import {
  useForecastingBenchmarks,
  buildDatasetEpoch,
  __resetForecastingBenchmarks,
} from '../useForecastingBenchmarks';
import { __resetBusy, getBusySnapshot } from '../useBusy';

// jest.mock is hoisted above these imports by babel-plugin-jest-hoist.
jest.mock('../../services/forecastingService', () => ({
  buildPlanBenchmarks: jest.fn(),
}));
jest.mock('../../services/onTrackCalibrationService', () => ({
  runCalibrationBacktestChunked: jest.fn(),
}));
jest.mock('../../services/reqForecastService', () => ({
  reqForecastChunks: jest.fn(),
}));

const forecasting = require('../../services/forecastingService');
const calibration = require('../../services/onTrackCalibrationService');
const reqForecast = require('../../services/reqForecastService');
const REQ_FORECAST = { reqId: 'r1', etaP50Ms: 1, etaP75Ms: 2, pastBenchmark: false, monteCarlo: null, pipelineSize: 0, simulated: false };

const BENCHMARKS = { global: { cohortKey: 'global' }, byFunction: {} } as any;
const CALIBRATION_METRICS = { sampleSize: 12, calibrationConfidence: 'medium' } as any;

function makeState(overrides: Partial<any> = {}, stateOverrides: Partial<any> = {}) {
  return {
    dataStore: {
      requisitions: [{ req_id: 'r1' }],
      candidates: [{ candidate_id: 'c1' }],
      events: [],
      users: [],
      config: { stageMapping: { mappings: [] } },
      lastImportAt: new Date('2026-01-01T00:00:00Z'),
      ...overrides,
    },
    hmFriction: [],
    isLoading: false,
    workerCCDone: true,
    ...stateOverrides,
  } as any;
}

/** Renders the hook and paints its status + benchmark identity. */
function Probe({ state }: { state: any }) {
  const { status, benchmarks, calibrationMetrics, elapsedMs, reqForecasts, reqForecastStatus } = useForecastingBenchmarks(state);
  return (
    <div>
      <span data-testid="req-forecasts">{Object.keys(reqForecasts).join(',')}</span>
      <span data-testid="req-forecast-status">{reqForecastStatus}</span>
      <span data-testid="status">{status}</span>
      <span data-testid="benchmarks">{benchmarks ? 'yes' : 'no'}</span>
      <span data-testid="calibration">{calibrationMetrics ? 'yes' : 'no'}</span>
      <span data-testid="elapsed">{elapsedMs === null ? 'null' : 'number'}</span>
    </div>
  );
}

describe('useForecastingBenchmarks', () => {
  beforeEach(() => {
    act(() => {
      __resetForecastingBenchmarks();
      __resetBusy();
    });
    forecasting.buildPlanBenchmarks.mockReturnValue(BENCHMARKS);
    calibration.runCalibrationBacktestChunked.mockResolvedValue({ metrics: CALIBRATION_METRICS });
    reqForecast.reqForecastChunks.mockImplementation(function* () { yield [REQ_FORECAST]; });
  });

  it('collects every open req\'s ETA after the benchmarks, from the data date, with no Monte Carlo off the Worker', async () => {
    const state = makeState();
    render(<Probe state={state} />);
    await waitFor(() => expect(screen.getByTestId('req-forecast-status').textContent).toBe('ready'));
    expect(screen.getByTestId('req-forecasts').textContent).toBe('r1');
    const [input, simulate] = reqForecast.reqForecastChunks.mock.calls[0];
    expect(input.asOf.toISOString()).toBe('2026-01-01T00:00:00.000Z');
    expect(simulate).toBe(false);
  });

  it('keeps the benchmarks when the per-req forecasts fail', async () => {
    reqForecast.reqForecastChunks.mockImplementation(() => ({ next: () => { throw new Error('no'); }, [Symbol.iterator]() { return this; } }));
    render(<Probe state={makeState()} />);
    await waitFor(() => expect(screen.getByTestId('req-forecast-status').textContent).toBe('error'));
    expect(screen.getByTestId('status').textContent).toBe('ready');
    expect(screen.getByTestId('benchmarks').textContent).toBe('yes');
  });

  it('does no benchmark work during render, then transitions computing → ready', async () => {
    const state = makeState();
    render(<Probe state={state} />);

    // The commit that mounts a screen must not pay for the pass.
    expect(forecasting.buildPlanBenchmarks).not.toHaveBeenCalled();
    expect(screen.getByTestId('status').textContent).toBe('computing');
    expect(screen.getByTestId('benchmarks').textContent).toBe('no');
    expect(screen.getByTestId('elapsed').textContent).toBe('null');

    await waitFor(() => expect(screen.getByTestId('status').textContent).toBe('ready'));
    expect(screen.getByTestId('benchmarks').textContent).toBe('yes');
    expect(screen.getByTestId('elapsed').textContent).toBe('number');
    expect(forecasting.buildPlanBenchmarks).toHaveBeenCalledTimes(1);
  });

  it('lands the calibration metrics after the benchmarks, not with them', async () => {
    const state = makeState();
    render(<Probe state={state} />);

    // The plan renders from the benchmarks; the backtest is a refinement that
    // must never hold them up. Until it lands, calibration is undefined —
    // never a stand-in default.
    expect(screen.getByTestId('calibration').textContent).toBe('no');

    await waitFor(() => expect(screen.getByTestId('calibration').textContent).toBe('yes'));

    const benchOrder = forecasting.buildPlanBenchmarks.mock.invocationCallOrder[0];
    const calibOrder = calibration.runCalibrationBacktestChunked.mock.invocationCallOrder[0];
    expect(benchOrder).toBeLessThan(calibOrder);
  });

  it('keeps the plan usable when only the backtest fails', async () => {
    calibration.runCalibrationBacktestChunked.mockRejectedValue(new Error('backtest blew up'));
    render(<Probe state={makeState()} />);

    await waitFor(() => expect(screen.getByTestId('status').textContent).toBe('ready'));
    await act(async () => { await new Promise((r) => setTimeout(r, 5)); });
    // Benchmarks stand; confidence just stays uncalibrated.
    expect(screen.getByTestId('benchmarks').textContent).toBe('yes');
    expect(screen.getByTestId('calibration').textContent).toBe('no');
    expect(screen.getByTestId('status').textContent).toBe('ready');
  });

  it('computes once per epoch and serves the cache on remount', async () => {
    const state = makeState();
    const first = render(<Probe state={state} />);
    await waitFor(() => expect(screen.getByTestId('status').textContent).toBe('ready'));
    expect(forecasting.buildPlanBenchmarks).toHaveBeenCalledTimes(1);

    first.unmount();

    // Remounting the screen is exactly what used to re-run the whole pass.
    render(<Probe state={makeState()} />);
    expect(screen.getByTestId('status').textContent).toBe('ready');
    expect(screen.getByTestId('benchmarks').textContent).toBe('yes');
    expect(forecasting.buildPlanBenchmarks).toHaveBeenCalledTimes(1);
  });

  it('two screens mounted at once still produce one pass', async () => {
    const state = makeState();
    render(
      <>
        <Probe state={state} />
        <Probe state={state} />
      </>
    );
    await waitFor(() =>
      expect(screen.getAllByTestId('status').every((n) => n.textContent === 'ready')).toBe(true)
    );
    expect(forecasting.buildPlanBenchmarks).toHaveBeenCalledTimes(1);
  });

  it('recomputes when the dataset epoch changes', async () => {
    const { rerender } = render(<Probe state={makeState()} />);
    await waitFor(() => expect(screen.getByTestId('status').textContent).toBe('ready'));

    // A refetch that adds rows is a different dataset even at the same import time.
    rerender(<Probe state={makeState({ candidates: [{ candidate_id: 'c1' }, { candidate_id: 'c2' }] })} />);
    expect(screen.getByTestId('status').textContent).toBe('computing');
    await waitFor(() => expect(forecasting.buildPlanBenchmarks).toHaveBeenCalledTimes(2));
  });

  it('reports an error instead of an empty benchmark set when the pass throws', async () => {
    forecasting.buildPlanBenchmarks.mockImplementation(() => { throw new Error('bad data'); });
    render(<Probe state={makeState()} />);
    await waitFor(() => expect(screen.getByTestId('status').textContent).toBe('error'));
    expect(screen.getByTestId('benchmarks').textContent).toBe('no');
  });

  it('waits for the metrics pass before running the backtest', async () => {
    // hmFriction is an output of the metrics pass and the backtest reads it —
    // starting first would calibrate against an org that appears to have no
    // hiring-manager friction at all.
    const { rerender } = render(<Probe state={makeState({}, { workerCCDone: false })} />);
    expect(screen.getByTestId('status').textContent).toBe('computing');
    await act(async () => { await new Promise((r) => setTimeout(r, 5)); });
    expect(forecasting.buildPlanBenchmarks).not.toHaveBeenCalled();

    rerender(<Probe state={makeState({}, { workerCCDone: true })} />);
    await waitFor(() => expect(screen.getByTestId('status').textContent).toBe('ready'));
    expect(forecasting.buildPlanBenchmarks).toHaveBeenCalledTimes(1);
  });

  it('never starts a pass for an org with no requisitions', async () => {
    render(<Probe state={makeState({ requisitions: [], candidates: [] })} />);
    expect(screen.getByTestId('status').textContent).toBe('idle');
    await act(async () => { await new Promise((r) => setTimeout(r, 5)); });
    expect(forecasting.buildPlanBenchmarks).not.toHaveBeenCalled();
  });

  it('registers with the busy registry while it runs and releases it when ready', async () => {
    render(<Probe state={makeState()} />);
    expect(getBusySnapshot().map((t) => t.label)).toEqual(['Building hiring benchmarks']);

    await waitFor(() => expect(screen.getByTestId('status').textContent).toBe('ready'));
    expect(getBusySnapshot()).toHaveLength(0);
  });

  // The owner's report: "PlatoVue is CONSTANTLY running this white line across
  // the screen." A returning user paints from the snapshot (pass A starts), and
  // the startup delta lands new rows before A finishes (pass B). A returned
  // early on isStale() without ending its busy task, so the bar ran until a
  // reload while the sidebar said "Up to date".
  it('a pass superseded mid-flight releases its busy task', async () => {
    const { rerender } = render(<Probe state={makeState()} />);
    expect(getBusySnapshot()).toHaveLength(1);

    // A has not replied yet: the new dataset arrives.
    rerender(<Probe state={makeState({ candidates: [{ candidate_id: 'c1' }, { candidate_id: 'c2' }] })} />);
    expect(getBusySnapshot().length).toBeLessThanOrEqual(1);

    await waitFor(() => expect(screen.getByTestId('status').textContent).toBe('ready'));
    await act(async () => { await new Promise((r) => setTimeout(r, 5)); });
    expect(getBusySnapshot()).toHaveLength(0);
    // A was abandoned before it computed anything; only B ran.
    expect(forecasting.buildPlanBenchmarks).toHaveBeenCalledTimes(1);
  });

  it('refreshing benchmarks already on screen is background work: no busy task', async () => {
    const { rerender } = render(<Probe state={makeState()} />);
    await waitFor(() => expect(screen.getByTestId('status').textContent).toBe('ready'));
    expect(getBusySnapshot()).toHaveLength(0);

    // A Greenhouse sync swaps the rows in: a new epoch.
    rerender(<Probe state={makeState({ lastImportAt: new Date('2026-01-01T00:10:00Z') })} />);
    // The screen still says the numbers for THIS dataset are on their way...
    expect(screen.getByTestId('status').textContent).toBe('computing');
    // ...but the app-wide bar stays down.
    expect(getBusySnapshot()).toHaveLength(0);

    // Another sync lands before that refresh finishes: still quiet.
    rerender(<Probe state={makeState({ lastImportAt: new Date('2026-01-01T00:20:00Z') })} />);
    expect(getBusySnapshot()).toHaveLength(0);

    await waitFor(() => expect(screen.getByTestId('status').textContent).toBe('ready'));
    expect(getBusySnapshot()).toHaveLength(0);
  });

  it('a pass after an error is loud again — nothing is on screen', async () => {
    forecasting.buildPlanBenchmarks.mockImplementationOnce(() => { throw new Error('bad data'); });
    const { rerender } = render(<Probe state={makeState()} />);
    await waitFor(() => expect(screen.getByTestId('status').textContent).toBe('error'));
    expect(getBusySnapshot()).toHaveLength(0);

    rerender(<Probe state={makeState({ lastImportAt: new Date('2026-01-01T00:10:00Z') })} />);
    expect(getBusySnapshot().map((t) => t.label)).toEqual(['Building hiring benchmarks']);
    await waitFor(() => expect(screen.getByTestId('status').textContent).toBe('ready'));
    expect(getBusySnapshot()).toHaveLength(0);
  });

  it('waits for a silent metrics recompute to finish before refreshing', async () => {
    const { rerender } = render(<Probe state={makeState()} />);
    await waitFor(() => expect(screen.getByTestId('status').textContent).toBe('ready'));

    // REPLACE_DATA: new rows, the silent recompute is running.
    const next = { lastImportAt: new Date('2026-01-01T00:10:00Z') };
    rerender(<Probe state={makeState(next, { refreshing: true })} />);
    await act(async () => { await new Promise((r) => setTimeout(r, 5)); });
    expect(forecasting.buildPlanBenchmarks).toHaveBeenCalledTimes(1);

    rerender(<Probe state={makeState(next, { refreshing: false })} />);
    await waitFor(() => expect(forecasting.buildPlanBenchmarks).toHaveBeenCalledTimes(2));
  });

  it('a sync within one dataset keeps the benchmarks, forecasts and calibration on screen until the new pass replaces them', async () => {
    const { rerender } = render(<Probe state={makeState({}, { datasetEpoch: 1 })} />);
    await waitFor(() => expect(screen.getByTestId('calibration').textContent).toBe('yes'));
    expect(screen.getByTestId('req-forecasts').textContent).toBe('r1');

    let release: () => void = () => {};
    reqForecast.reqForecastChunks.mockImplementation(function* () { yield [REQ_FORECAST]; });
    calibration.runCalibrationBacktestChunked.mockImplementation(() => new Promise((resolve) => { release = () => resolve({ metrics: CALIBRATION_METRICS }); }));
    rerender(<Probe state={makeState({ lastImportAt: new Date('2026-01-01T00:10:00Z') }, { datasetEpoch: 1 })} />);
    expect(screen.getByTestId('status').textContent).toBe('ready');
    expect(screen.getByTestId('benchmarks').textContent).toBe('yes');
    expect(screen.getByTestId('req-forecasts').textContent).toBe('r1');
    expect(screen.getByTestId('calibration').textContent).toBe('yes');
    expect(getBusySnapshot()).toHaveLength(0);

    await waitFor(() => expect(forecasting.buildPlanBenchmarks).toHaveBeenCalledTimes(2));
    expect(screen.getByTestId('status').textContent).toBe('ready');
    expect(screen.getByTestId('calibration').textContent).toBe('yes');
    await act(async () => { release(); });
  });

  it('a failed refresh within one dataset keeps the last benchmarks', async () => {
    const { rerender } = render(<Probe state={makeState({}, { datasetEpoch: 1 })} />);
    await waitFor(() => expect(screen.getByTestId('status').textContent).toBe('ready'));
    forecasting.buildPlanBenchmarks.mockImplementation(() => { throw new Error('bad data'); });
    rerender(<Probe state={makeState({ lastImportAt: new Date('2026-01-01T00:10:00Z') }, { datasetEpoch: 1 })} />);
    await waitFor(() => expect(forecasting.buildPlanBenchmarks).toHaveBeenCalledTimes(2));
    await act(async () => { await new Promise((r) => setTimeout(r, 5)); });
    expect(screen.getByTestId('status').textContent).toBe('ready');
    expect(screen.getByTestId('benchmarks').textContent).toBe('yes');
  });

  it('a new dataset (another org, an import) never shows the last one\'s benchmarks', async () => {
    const { rerender } = render(<Probe state={makeState({}, { datasetEpoch: 1 })} />);
    await waitFor(() => expect(screen.getByTestId('status').textContent).toBe('ready'));
    rerender(<Probe state={makeState({ lastImportAt: new Date('2026-01-01T00:10:00Z') }, { datasetEpoch: 2 })} />);
    expect(screen.getByTestId('status').textContent).toBe('computing');
    expect(screen.getByTestId('benchmarks').textContent).toBe('no');
    await waitFor(() => expect(screen.getByTestId('status').textContent).toBe('ready'));
  });

  it('re-renders with the same dataset never start another pass', async () => {
    const { rerender } = render(<Probe state={makeState()} />);
    await waitFor(() => expect(screen.getByTestId('status').textContent).toBe('ready'));

    // Fresh objects, same rows: what every filter change or freshness ping does.
    for (let i = 0; i < 10; i++) {
      rerender(<Probe state={makeState({}, { refreshing: i % 2 === 0 })} />);
      await act(async () => { await new Promise((r) => setTimeout(r, 1)); });
    }
    rerender(<Probe state={makeState()} />);
    await act(async () => { await new Promise((r) => setTimeout(r, 5)); });
    expect(forecasting.buildPlanBenchmarks).toHaveBeenCalledTimes(1);
    expect(getBusySnapshot()).toHaveLength(0);
  });
});

describe('buildDatasetEpoch', () => {
  it('ignores dashboard filters — benchmarks do not read them', () => {
    // Filters are not part of the store slice the epoch is built from, so two
    // states that differ only in filters cannot produce different epochs. A
    // filter change must not throw the cached pass away.
    const store = makeState().dataStore;
    expect(buildDatasetEpoch(store)).toBe(buildDatasetEpoch({ ...store }));
  });

  it('changes when the row counts change', () => {
    const a = makeState().dataStore;
    const b = makeState({ events: [{ event_id: 'e1' }] }).dataStore;
    expect(buildDatasetEpoch(a)).not.toBe(buildDatasetEpoch(b));
  });

  it('changes when the stage mapping changes', () => {
    const a = makeState().dataStore;
    const b = makeState({ config: { stageMapping: { mappings: [{ raw: 'Phone', canonical: 'SCREEN' }] } } }).dataStore;
    expect(buildDatasetEpoch(a)).not.toBe(buildDatasetEpoch(b));
  });
});
