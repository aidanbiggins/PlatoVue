// useForecastingBenchmarks — one forecasting benchmark pass per dataset, off
// the render path, shared by every screen that needs it.
//
// WHY THIS EXISTS
// ---------------
// `buildForecastingBenchmarks` walks every candidate and every event once per
// cohort, and `runCalibrationBacktest` replays up to 50 closed reqs against
// as-of snapshots of the same data. On a large tenant (about 2,000 reqs, ~200k
// candidates) that is minutes of work.
//
// It used to run inside a `useMemo` in the On-Track Plan panel — synchronously,
// during the render commit that mounted the panel, keyed on `lastImportAt` but
// living in a component that unmounts, so it recomputed every time the panel
// re-opened. Picking a req from the combobox therefore froze the tab before the
// dropdown could even close. `ForecastingTabV2` ran its own second copy.
//
// Now: one pass per dataset epoch, in a Worker (main thread chunked with yields
// when no Worker is available), cached at module level so it survives tab
// switches and remounts, started as soon as the metrics pass finishes rather
// than when a user first asks for it.
//
// STATUS CONTRACT
// ---------------
//   idle       nothing to compute from yet, or nothing has started
//   computing  a pass is running — screens render a skeleton, never an empty
//              state, because "no plan" is a claim they cannot make yet
//   ready      `benchmarks` is populated and safe to render from
//   error      the pass failed; screens say so rather than pretending
//
// `calibrationMetrics` lags `benchmarks` on purpose. The plan renders from the
// benchmarks; calibration only refines the confidence label, and making the
// user wait minutes for it would defeat the point. It stays `undefined` until
// it lands — exactly what the old `catch { return undefined }` produced.

import { useEffect, useMemo, useSyncExternalStore } from 'react';
import type { ForecastingBenchmarks } from '../types/forecastingTypes';
import type { CalibrationMetrics } from '../types/onTrackPlanTypes';
import type { DashboardState } from '../types';
import type { Requisition, Candidate, Event, User } from '../types/entities';
import type { HiringManagerFriction } from '../types/metrics';
import type { DashboardConfig } from '../types/config';
import { buildPlanBenchmarks } from '../services/forecastingService';
import { runCalibrationBacktestChunked } from '../services/onTrackCalibrationService';
import { reqForecastChunks, type ReqForecast } from '../services/reqForecastService';
import { beginBusy } from './useBusy';
import { deriveMetricsReadiness } from './useMetricsReadiness';

// The Worker loader is imported lazily and only in a production bundle. It
// contains a bare `import.meta.url` (webpack 5 needs that exact expression to
// emit a Worker chunk), which Jest's CJS environment cannot parse, and CRA's
// dev server serves .ts as video/mp2t so the Worker could never start there
// anyway. `import()` keeps the module out of both.
type BenchmarksWorkerLoader = typeof import('../workers/forecastingBenchmarksWorkerLoader');
let workerLoader: BenchmarksWorkerLoader | null = null;

async function loadBenchmarksWorker(): Promise<Worker | null> {
  if (process.env.NODE_ENV !== 'production') return null;
  try {
    if (!workerLoader) workerLoader = await import('../workers/forecastingBenchmarksWorkerLoader');
    return workerLoader.getForecastingBenchmarksWorker();
  } catch {
    return null;
  }
}

function terminateBenchmarksWorker(): void {
  workerLoader?.terminateForecastingBenchmarksWorker();
}

// The backtest window the On-Track Plan panel has always used. Kept here, in
// one place, rather than re-declared at every call site — this is not a new
// threshold, it is the existing one given an owner.
export const CALIBRATION_LOOKBACK_DAYS = 180;
export const CALIBRATION_MAX_REQS = 50;

/** The Worker is only useful if it proves it is alive; past this we do it here. */
const WORKER_ACK_TIMEOUT_MS = 8_000;

/**
 * On the main-thread fallback the calibration backtest is skipped past this
 * many rows. It replays up to 50 closed reqs against month-by-month as-of
 * snapshots of every candidate and event; on a large tenant that is tens of
 * seconds of blocked main thread even between yields (each as-of build is
 * one synchronous pass), and a browser that could not start the Worker is
 * usually the one already short of memory. Calibration only refines the
 * confidence label, so the plan renders either way.
 */
const MAIN_THREAD_CALIBRATION_MAX_ROWS = 50_000;

export type BenchmarksStatus = 'idle' | 'computing' | 'ready' | 'error';

/**
 * Every open req's forecast (reqForecastService), after the benchmarks.
 * 'computing' while chunks are landing; 'ready' once every open req has one.
 */
export type ReqForecastStatus = 'idle' | 'computing' | 'ready' | 'error';

export interface ForecastingBenchmarksState {
  benchmarks: ForecastingBenchmarks | null;
  /** Undefined until the backtest lands (or if it failed) — never a stand-in. */
  calibrationMetrics: CalibrationMetrics | undefined;
  status: BenchmarksStatus;
  /** Wall-clock ms the benchmark pass took, or null while it has not finished. */
  elapsedMs: number | null;
  error: string | null;
  /** The dataset epoch this state describes. */
  epoch: string;
  /**
   * DashboardState.datasetEpoch the pass was started for: a refresh within it
   * keeps the last benchmarks on screen (keptReport.ts). Undefined when the
   * caller does not say, and then nothing is kept.
   */
  dataset?: number;
  /** Per open req, keyed by req id. Fills in chunk by chunk. */
  reqForecasts: Record<string, ReqForecast>;
  reqForecastStatus: ReqForecastStatus;
}

export interface BenchmarkInputs {
  requisitions: Requisition[];
  candidates: Candidate[];
  events: Event[];
  users: User[];
  hmFriction: HiringManagerFriction[];
  config: DashboardConfig;
  /** "Today" for every req forecast: the data date (lastImportAt); now when unknown. */
  asOf?: Date;
}

// ===== DATASET EPOCH =====

/**
 * Identifies the data a benchmark pass was computed from.
 *
 * Benchmarks read requisitions, candidates, events and the stage mapping — they
 * do NOT read the dashboard filters, so a filter change must not throw the
 * cache away and put the plan back behind a skeleton. Row counts are in the key
 * so a background refetch that adds rows without touching `lastImportAt` still
 * invalidates.
 */
export function buildDatasetEpoch(
  dataStore: Pick<DashboardState['dataStore'], 'lastImportAt' | 'requisitions' | 'candidates' | 'events' | 'config'>
): string {
  const importAt = dataStore?.lastImportAt;
  const importKey = importAt instanceof Date ? String(importAt.getTime()) : String(importAt ?? 0);
  return [
    importKey,
    dataStore?.requisitions?.length ?? 0,
    dataStore?.candidates?.length ?? 0,
    dataStore?.events?.length ?? 0,
    dataStore?.config ? JSON.stringify(dataStore.config) : '',
  ].join('|');
}

// ===== MODULE-LEVEL STORE =====
// Module level, not React state: the pass must survive the unmount of whatever
// screen happened to trigger it. That unmount-and-recompute loop is the bug
// this hook replaces.

const EMPTY_STATE: ForecastingBenchmarksState = {
  benchmarks: null,
  calibrationMetrics: undefined,
  status: 'idle',
  elapsedMs: null,
  error: null,
  epoch: '',
  reqForecasts: {},
  reqForecastStatus: 'idle',
};

let current: ForecastingBenchmarksState = EMPTY_STATE;
/**
 * The last state that had benchmarks. A Greenhouse sync swaps the rows (and so
 * the epoch) every 10 minutes; within one dataset this stays on screen while
 * the new pass runs, or if it fails, so no screen drops to a skeleton.
 */
let lastReady: ForecastingBenchmarksState | null = null;
const listeners = new Set<() => void>();
/** Monotonic job id — a late reply from a superseded pass is discarded. */
let activeJob = 0;

/**
 * What a running pass holds that someone has to let go of when it is
 * superseded: its busy-bar task and, on the Worker path, its listeners and
 * ack timer. A superseded pass returns early on `isStale()` from wherever it
 * happens to be (a terminated Worker never replies at all), so it cannot be
 * trusted to clean up after itself — the pass that replaces it does.
 *
 * Before this existed a pass superseded mid-flight never ended its busy task,
 * so the bar ran until a reload while the sidebar said "Up to date"; and its
 * ack timer, still armed, fired 8s later and terminated the NEW pass's Worker.
 */
interface ActivePass {
  /** No benchmarks were on screen when it started; only then is it loud. */
  loud: boolean;
  endBusy: () => void;
  /** Detach from the Worker: listeners off, ack timer cleared. */
  detach: () => void;
  /** The Worker is still working for this pass (benchmarks or calibration). */
  workerBusy: () => boolean;
}

let activePass: ActivePass | null = null;

/** End the current pass's busy task and detach it, then invalidate it. */
function supersedeActivePass(): void {
  const pass = activePass;
  activePass = null;
  activeJob++;
  if (pass) {
    pass.endBusy();
    pass.detach();
  }
}

function setState(next: ForecastingBenchmarksState): void {
  current = next;
  listeners.forEach((l) => l());
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

function getSnapshot(): ForecastingBenchmarksState {
  return current;
}

/** Test seam. Also drops any Worker holding a superseded dataset. */
export function __resetForecastingBenchmarks(): void {
  supersedeActivePass();
  lastReady = null;
  setState(EMPTY_STATE);
}

/** What `dataset` may keep showing while its own pass has no benchmarks yet. */
function keptFor(dataset: number | undefined): ForecastingBenchmarksState | null {
  return dataset !== undefined && lastReady?.dataset === dataset ? lastReady : null;
}

// ===== SCHEDULING =====

type IdleDeadlineCallback = () => void;

/** Off the render path: never in the commit that mounted the caller. */
function scheduleOffRenderPath(fn: IdleDeadlineCallback): void {
  const ric = (globalThis as any).requestIdleCallback;
  if (typeof ric === 'function') ric(fn, { timeout: 500 });
  else setTimeout(fn, 0);
}

/** Let the browser paint between slices of a main-thread pass. */
const yieldToMain = (): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, 0));

// ===== THE PASS =====

function startPass(epoch: string, inputs: BenchmarkInputs, dataset: number | undefined): void {
  // The bar answers "is it doing something I am waiting for". A refresh of
  // benchmarks already on screen (every Greenhouse sync swaps the rows and so
  // the epoch) is background work: the screens that read benchmarks keep the
  // last ones up while it runs (lastReady), and the sidebar's freshness line
  // is where background updates are reported. Only a pass with nothing on
  // screen yet (first load, or after an error) is something a user waits on.
  // A pass that replaces a still-running one inherits its loudness.
  if (current.benchmarks) lastReady = current;
  const kept = keptFor(dataset);
  const previous = activePass;
  const loud = current.status === 'computing' && previous ? previous.loud : current.benchmarks === null && !kept;
  supersedeActivePass();
  const job = activeJob;
  const endBusy = loud ? beginBusy('Building hiring benchmarks') : () => {};
  const startedAt = Date.now();
  const pass: ActivePass = { loud, endBusy, detach: () => {}, workerBusy: () => false };
  activePass = pass;

  setState({ ...EMPTY_STATE, status: 'computing', epoch, dataset });

  const isStale = () => activeJob !== job;

  const onBenchmarks = (benchmarks: ForecastingBenchmarks) => {
    if (isStale()) return;
    // On a refresh the last per-req forecasts and calibration stay until the
    // new ones replace them, req by req.
    setState({
      benchmarks,
      calibrationMetrics: kept?.calibrationMetrics,
      status: 'ready',
      elapsedMs: Date.now() - startedAt,
      error: null,
      epoch,
      dataset,
      reqForecasts: kept ? { ...kept.reqForecasts } : {},
      reqForecastStatus: kept ? kept.reqForecastStatus : 'computing',
    });
    // The bar tracks what the user is waiting for. The plan renders from the
    // benchmarks; calibration finishes quietly behind it.
    endBusy();
  };

  const onReqForecasts = (chunk: ReqForecast[], done: boolean) => {
    if (isStale()) return;
    if (current.epoch !== epoch) return;
    const reqForecasts = { ...current.reqForecasts };
    for (const forecast of chunk) reqForecasts[forecast.reqId] = forecast;
    setState({ ...current, reqForecasts, reqForecastStatus: done ? 'ready' : kept ? current.reqForecastStatus : 'computing' });
  };

  const onReqForecastsFailed = () => {
    if (isStale()) return;
    if (current.epoch !== epoch) return;
    setState({ ...current, reqForecastStatus: 'error' });
  };

  const onCalibration = (metrics: CalibrationMetrics) => {
    if (isStale()) return;
    if (current.epoch !== epoch) return;
    setState({ ...current, calibrationMetrics: metrics });
  };

  const onError = (message: string) => {
    if (isStale()) return;
    setState({ ...EMPTY_STATE, status: 'error', error: message, epoch, dataset });
    endBusy();
  };

  const callbacks: PassCallbacks = {
    isStale,
    onBenchmarks,
    onReqForecasts,
    onReqForecastsFailed,
    onCalibration,
    onError,
    attachWorker: (detach, workerBusy) => { pass.detach = detach; pass.workerBusy = workerBusy; },
  };

  scheduleOffRenderPath(() => {
    if (isStale()) { endBusy(); return; }
    void (async () => {
      const worker = await loadBenchmarksWorker();
      if (isStale()) { endBusy(); return; }
      if (worker && runInWorker(worker, epoch, inputs, callbacks)) return;
      await runOnMainThread(epoch, inputs, callbacks);
    })();
  });
}

interface PassCallbacks {
  isStale: () => boolean;
  onBenchmarks: (b: ForecastingBenchmarks) => void;
  onReqForecasts: (chunk: ReqForecast[], done: boolean) => void;
  onReqForecastsFailed: () => void;
  onCalibration: (m: CalibrationMetrics) => void;
  onError: (message: string) => void;
  /** Hands the pass what it needs to detach from the Worker if superseded. */
  attachWorker: (detach: () => void, workerBusy: () => boolean) => void;
}

function runInWorker(worker: Worker, epoch: string, inputs: BenchmarkInputs, cb: PassCallbacks): boolean {
  const { requisitions, candidates, events, users, hmFriction, config } = inputs;
  const id = `bench_${epoch.length}_${Date.now()}`;
  let acked = false;
  let settled = false;

  const cleanup = () => {
    if (settled) return;
    settled = true;
    worker.removeEventListener('message', onMessage);
    worker.removeEventListener('error', onWorkerError);
    clearTimeout(ackTimer);
  };

  const onMessage = (event: MessageEvent) => {
    const data = event.data;
    if (!data || data.id !== id) return;
    if (cb.isStale()) { cleanup(); return; }

    switch (data.type) {
      case 'ack':
        acked = true;
        clearTimeout(ackTimer);
        break;
      case 'benchmarks':
        cb.onBenchmarks(data.data);
        break;
      case 'req-forecasts':
        cb.onReqForecasts(data.data ?? [], data.done === true);
        break;
      case 'req-forecasts-failed':
        console.warn('[Benchmarks] Req forecasts failed:', data.error);
        cb.onReqForecastsFailed();
        break;
      case 'calibration':
        cb.onCalibration(data.data);
        cleanup();
        break;
      case 'calibration-failed':
        // Benchmarks already landed; confidence just stays uncalibrated.
        console.warn('[Benchmarks] Worker calibration failed:', data.error);
        cleanup();
        break;
      case 'error':
        cleanup();
        cb.onError(data.error ?? 'The benchmark pass failed.');
        break;
    }
  };

  const onWorkerError = () => {
    cleanup();
    if (cb.isStale()) return;
    terminateBenchmarksWorker();
    void runOnMainThread(epoch, inputs, cb);
  };

  const ackTimer = setTimeout(() => {
    if (acked || settled) return;
    cleanup();
    // A superseded pass must never touch the Worker: it now belongs to the
    // pass that replaced this one.
    if (cb.isStale()) return;
    console.warn('[Benchmarks] Worker did not ack — computing on the main thread');
    terminateBenchmarksWorker();
    void runOnMainThread(epoch, inputs, cb);
  }, WORKER_ACK_TIMEOUT_MS);

  worker.addEventListener('message', onMessage);
  worker.addEventListener('error', onWorkerError);
  cb.attachWorker(cleanup, () => !settled);

  // Dates cost ~20x a number to structured-clone. Mutate in place and restore
  // in `finally` — postMessage's clone is synchronous, so nothing else can
  // observe the epoch numbers. Same trick the metrics pipeline uses.
  const d2e = (d: any): any => (d instanceof Date ? d.getTime() : d);
  const e2d = (v: any): any => (typeof v === 'number' ? new Date(v) : v);
  try {
    for (const r of requisitions as any[]) {
      r.opened_at = d2e(r.opened_at);
      r.closed_at = d2e(r.closed_at);
      r.target_start_date = d2e(r.target_start_date);
    }
    for (const c of candidates as any[]) {
      c.applied_at = d2e(c.applied_at);
      c.first_contacted_at = d2e(c.first_contacted_at);
      c.current_stage_entered_at = d2e(c.current_stage_entered_at);
      c.hired_at = d2e(c.hired_at);
      c.offer_extended_at = d2e(c.offer_extended_at);
      c.offer_accepted_at = d2e(c.offer_accepted_at);
      c.rejected_at = d2e(c.rejected_at);
      c.withdrawn_at = d2e(c.withdrawn_at);
      c.offer_declined_at = d2e(c.offer_declined_at);
    }
    for (const e of events as any[]) e.event_at = d2e(e.event_at);

    worker.postMessage({
      type: 'compute',
      id,
      epoch,
      requisitions,
      candidates,
      events,
      users,
      hmFriction,
      config,
      lookbackDays: CALIBRATION_LOOKBACK_DAYS,
      maxReqs: CALIBRATION_MAX_REQS,
      asOfMs: (inputs.asOf ?? new Date()).getTime(),
    });
  } catch (err) {
    console.warn('[Benchmarks] Worker postMessage failed:', err);
    cleanup();
    return false;
  } finally {
    for (const r of requisitions as any[]) {
      r.opened_at = e2d(r.opened_at);
      r.closed_at = e2d(r.closed_at);
      r.target_start_date = e2d(r.target_start_date);
    }
    for (const c of candidates as any[]) {
      c.applied_at = e2d(c.applied_at);
      c.first_contacted_at = e2d(c.first_contacted_at);
      c.current_stage_entered_at = e2d(c.current_stage_entered_at);
      c.hired_at = e2d(c.hired_at);
      c.offer_extended_at = e2d(c.offer_extended_at);
      c.offer_accepted_at = e2d(c.offer_accepted_at);
      c.rejected_at = e2d(c.rejected_at);
      c.withdrawn_at = e2d(c.withdrawn_at);
      c.offer_declined_at = e2d(c.offer_declined_at);
    }
    for (const e of events as any[]) e.event_at = e2d(e.event_at);
  }

  return true;
}

/**
 * No Worker (CRA dev serves .ts as video/mp2t, so there never is one there, and
 * a browser can always fail to start it). Run the same pass here, but yield
 * between the two halves and between every backtested req so the tab paints
 * instead of freezing.
 */
async function runOnMainThread(epoch: string, inputs: BenchmarkInputs, cb: PassCallbacks): Promise<void> {
  const { requisitions, candidates, events, users, hmFriction, config } = inputs;

  await yieldToMain();
  if (cb.isStale()) return;

  let benchmarks: ForecastingBenchmarks;
  try {
    benchmarks = buildPlanBenchmarks(requisitions, candidates, events, users, hmFriction, config, inputs.asOf ?? new Date());
  } catch (err) {
    cb.onError(err instanceof Error ? err.message : String(err));
    return;
  }
  cb.onBenchmarks(benchmarks);

  // Each open req's ETA (the on-track verdict needs it), in chunks between
  // paints. The Monte Carlo is not run here: hundreds of 1,000-run
  // simulations are a Worker's job, and the table falls back to the
  // benchmark range for a req with no simulated forecast.
  try {
    for (const chunk of reqForecastChunks({ requisitions, candidates, benchmarks, hmFriction, config, asOf: inputs.asOf ?? new Date() }, false)) {
      await yieldToMain();
      if (cb.isStale()) return;
      cb.onReqForecasts(chunk, false);
    }
    cb.onReqForecasts([], true);
  } catch (err) {
    console.warn('[Benchmarks] Req forecasts failed:', err);
    cb.onReqForecastsFailed();
  }

  await yieldToMain();
  if (cb.isStale()) return;

  if (candidates.length + events.length > MAIN_THREAD_CALIBRATION_MAX_ROWS) {
    console.warn(`[Benchmarks] Calibration backtest skipped on the main thread (${candidates.length} candidates, ${events.length} events); confidence stays uncalibrated.`);
    return;
  }

  try {
    const report = await runCalibrationBacktestChunked(
      {
        requisitions, candidates, events, users, hmFriction, config,
        lookbackDays: CALIBRATION_LOOKBACK_DAYS,
        maxReqs: CALIBRATION_MAX_REQS,
      },
      yieldToMain,
      cb.isStale
    );
    if (report) cb.onCalibration(report.metrics);
  } catch (err) {
    // Confidence stays uncalibrated; the plan itself is unaffected.
    console.warn('[Benchmarks] Calibration backtest failed:', err);
  }
}

// ===== PUBLIC API =====

/**
 * Ensure a pass exists for this epoch. Idempotent: calling it from three
 * screens at once still produces one pass.
 */
export function ensureForecastingBenchmarks(epoch: string, inputs: BenchmarkInputs, dataset?: number): void {
  if (!epoch) return;
  if (current.epoch === epoch && current.status !== 'idle') return;
  if (inputs.requisitions.length === 0) return;
  // A pass for an older dataset is no longer wanted — stop paying for it.
  // That includes a calibration still running behind benchmarks that already
  // landed: the new pass would otherwise queue behind it in the Worker and
  // risk the ack timeout's main-thread fallback.
  if (current.epoch !== epoch && (current.status === 'computing' || activePass?.workerBusy())) {
    terminateBenchmarksWorker();
  }
  startPass(epoch, inputs, dataset);
}

/**
 * `const { benchmarks, status } = useForecastingBenchmarks(state);`
 *
 * Reads the shared pass and starts it if it is not running yet, so a screen
 * that mounts before the eager kick-off still gets its data. Takes the state
 * the caller already holds rather than reaching into the context, so screens do
 * not subscribe twice and tests can drive it with a plain object.
 */
export function useForecastingBenchmarks(
  state: Pick<DashboardState, 'dataStore' | 'hmFriction' | 'isLoading' | 'workerCCDone'> & Partial<Pick<DashboardState, 'refreshing' | 'datasetEpoch'>>
): ForecastingBenchmarksState {
  const snapshot = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  const dataStore = state.dataStore;
  const epoch = useMemo(() => buildDatasetEpoch(dataStore), [dataStore]);

  const hmFriction = state.hmFriction ?? [];

  // Wait for the metrics pass. `hmFriction` is one of its outputs and the
  // calibration backtest reads it, so starting first would measure the model
  // against an org with no recorded hiring-manager friction and then never
  // revisit it. One rule for readiness across the app: useMetricsReadiness.
  // A silent recompute (new rows behind the numbers on screen) counts too once
  // it is under way (`refreshing`). The commit that swaps the rows in can still
  // start this pass a moment before that run claims `refreshing`; gating on
  // `silentRecompute` would close that gap, but a run that is skipped never
  // clears it, and the forecast screens would wait on it forever.
  const { computing: metricsComputing } = deriveMetricsReadiness(state);
  const metricsBusy = metricsComputing || Boolean(state.refreshing);

  useEffect(() => {
    if (metricsBusy) return;
    ensureForecastingBenchmarks(epoch, {
      requisitions: dataStore.requisitions,
      candidates: dataStore.candidates,
      events: dataStore.events,
      users: dataStore.users,
      hmFriction,
      config: dataStore.config,
      // "Today" is the data date; it is in the epoch, so a new load re-runs.
      asOf: dataStore.lastImportAt ?? undefined,
    }, state.datasetEpoch);
    // hmFriction is deliberately not a dependency: it is filter-derived and
    // unused by `buildForecastingBenchmarks`, so re-running the pass when it
    // changes would throw the cache away for nothing.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [epoch, dataStore, metricsBusy]);

  // A refresh of this dataset is computing, or failed: the last benchmarks stay up.
  if (snapshot.epoch !== epoch || !snapshot.benchmarks) {
    const kept = keptFor(state.datasetEpoch);
    if (kept) return kept;
  }
  // A screen asking about a different dataset than the cached one must not read
  // the stale numbers as if they were about this one.
  if (snapshot.epoch !== epoch) {
    return { ...EMPTY_STATE, status: dataStore.requisitions.length > 0 ? 'computing' : 'idle', epoch };
  }
  return snapshot;
}

export default useForecastingBenchmarks;
