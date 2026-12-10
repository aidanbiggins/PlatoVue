// useForecastingBenchmarks on the Worker path: what happens to a pass that a
// newer dataset replaces while the Worker is still working on it.
//
// Seen on a returning-user reload: the snapshot paint
// started pass A in the Worker; the startup delta swapped the rows in 4.5s
// later and started pass B. A never ended its busy task (the bar swept across
// the screen until a reload while the sidebar said "Up to date"), and A's ack
// timer, still armed, fired 8s later and terminated B's Worker, pushing B onto
// the blocking main-thread fallback.

import React from 'react';
import { act, render, screen } from '@testing-library/react';

import { useForecastingBenchmarks, __resetForecastingBenchmarks } from '../useForecastingBenchmarks';
import { __resetBusy, getBusySnapshot } from '../useBusy';

jest.mock('../../services/forecastingService', () => ({
  buildForecastingBenchmarks: jest.fn(),
}));
jest.mock('../../services/onTrackCalibrationService', () => ({
  runCalibrationBacktestChunked: jest.fn(),
}));
jest.mock('../../workers/forecastingBenchmarksWorkerLoader', () => ({
  getForecastingBenchmarksWorker: jest.fn(),
  terminateForecastingBenchmarksWorker: jest.fn(),
}));

const forecasting = require('../../services/forecastingService');
const loader = require('../../workers/forecastingBenchmarksWorkerLoader');

const BENCHMARKS = { global: { cohortKey: 'global' }, byFunction: {} } as any;

class FakeWorker {
  private listeners: Record<string, Set<(e: any) => void>> = { message: new Set(), error: new Set() };
  posted: any[] = [];
  terminated = false;
  addEventListener(type: string, fn: (e: any) => void) { this.listeners[type].add(fn); }
  removeEventListener(type: string, fn: (e: any) => void) { this.listeners[type].delete(fn); }
  postMessage(msg: any) { this.posted.push(msg); }
  /** A terminated Worker never replies — exactly the case that leaked. */
  reply(data: any) {
    if (this.terminated) return;
    this.listeners.message.forEach((fn) => fn({ data }));
  }
}

let workers: FakeWorker[] = [];
const liveWorker = () => workers[workers.length - 1];

function makeState(lastImportAt: string) {
  return {
    dataStore: {
      requisitions: [{ req_id: 'r1' }],
      candidates: [{ candidate_id: 'c1' }],
      events: [],
      users: [],
      config: { stageMapping: { mappings: [] } },
      lastImportAt: new Date(lastImportAt),
    },
    hmFriction: [],
    isLoading: false,
    workerCCDone: true,
    refreshing: false,
  } as any;
}

function Probe({ state }: { state: any }) {
  const { status } = useForecastingBenchmarks(state);
  return <span data-testid="status">{status}</span>;
}

/** Run the idle callback and the lazy loader import. */
async function settle() {
  for (let i = 0; i < 10; i++) {
    await act(async () => { jest.advanceTimersByTime(0); });
  }
}

const A = '2026-10-01T12:40:00Z';
const B = '2026-10-01T12:40:05Z';

describe('useForecastingBenchmarks — Worker path', () => {
  const env = process.env as Record<string, string | undefined>;
  const originalEnv = env.NODE_ENV;

  beforeEach(() => {
    jest.useFakeTimers();
    // The loader is only reached in a production bundle.
    env.NODE_ENV = 'production';
    workers = [new FakeWorker()];
    loader.getForecastingBenchmarksWorker.mockImplementation(() => liveWorker());
    loader.terminateForecastingBenchmarksWorker.mockImplementation(() => {
      liveWorker().terminated = true;
      workers.push(new FakeWorker());
    });
    forecasting.buildForecastingBenchmarks.mockReturnValue(BENCHMARKS);
    act(() => {
      __resetForecastingBenchmarks();
      __resetBusy();
    });
  });

  afterEach(() => {
    env.NODE_ENV = originalEnv;
    jest.useRealTimers();
  });

  it('a pass superseded in the Worker releases the bar and leaves the new Worker alone', async () => {
    const { rerender } = render(<Probe state={makeState(A)} />);
    await settle();
    const first = workers[0];
    expect(first.posted).toHaveLength(1);
    expect(getBusySnapshot().map((t) => t.label)).toEqual(['Building hiring benchmarks']);

    // The startup delta lands before A has even acked.
    rerender(<Probe state={makeState(B)} />);
    await settle();
    expect(loader.terminateForecastingBenchmarksWorker).toHaveBeenCalledTimes(1);
    const second = liveWorker();
    expect(second).not.toBe(first);
    expect(second.posted).toHaveLength(1);
    const bId = second.posted[0].id;
    act(() => { second.reply({ type: 'ack', id: bId }); });

    // Well past A's ack window: A's timer must not kill B's Worker or start a
    // main-thread pass of its own.
    await act(async () => { jest.advanceTimersByTime(20_000); });
    expect(loader.terminateForecastingBenchmarksWorker).toHaveBeenCalledTimes(1);
    expect(second.terminated).toBe(false);
    expect(forecasting.buildForecastingBenchmarks).not.toHaveBeenCalled();
    expect(getBusySnapshot().length).toBeLessThanOrEqual(1);

    act(() => { second.reply({ type: 'benchmarks', id: bId, data: BENCHMARKS }); });
    expect(screen.getByTestId('status').textContent).toBe('ready');
    // Nothing left in the registry: the bar comes down.
    expect(getBusySnapshot()).toHaveLength(0);
  });

  it('a new dataset does not queue behind the old pass\'s calibration', async () => {
    const { rerender } = render(<Probe state={makeState(A)} />);
    await settle();
    const first = workers[0];
    const aId = first.posted[0].id;
    act(() => {
      first.reply({ type: 'ack', id: aId });
      first.reply({ type: 'benchmarks', id: aId, data: BENCHMARKS });
    });
    expect(screen.getByTestId('status').textContent).toBe('ready');
    expect(getBusySnapshot()).toHaveLength(0);

    // A's calibration is still running in the Worker when B arrives.
    rerender(<Probe state={makeState(B)} />);
    await settle();
    expect(loader.terminateForecastingBenchmarksWorker).toHaveBeenCalledTimes(1);
    expect(liveWorker().posted).toHaveLength(1);
    // Benchmarks were on screen: refreshing them is background work.
    expect(getBusySnapshot()).toHaveLength(0);
  });

  it('keeps the Worker when the old pass had finished completely', async () => {
    const { rerender } = render(<Probe state={makeState(A)} />);
    await settle();
    const first = workers[0];
    const aId = first.posted[0].id;
    act(() => {
      first.reply({ type: 'ack', id: aId });
      first.reply({ type: 'benchmarks', id: aId, data: BENCHMARKS });
      first.reply({ type: 'calibration', id: aId, data: { sampleSize: 3 } });
    });

    rerender(<Probe state={makeState(B)} />);
    await settle();
    expect(loader.terminateForecastingBenchmarksWorker).not.toHaveBeenCalled();
    expect(first.posted).toHaveLength(2);
  });
});
