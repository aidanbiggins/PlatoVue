/**
 * useBlueprintBacktest — how often the Hiring Blueprint's range held on past
 * reqs, computed once per dataset.
 *
 * Lazy: nothing runs until a component using this hook mounts. The result is
 * kept at module level, keyed on the dataset epoch, so leaving the page and
 * coming back does not run it again, and a new load (new epoch) does.
 *
 * Production runs it in its own Worker (not the benchmarks Worker, which is
 * busy for minutes). Development has no Worker, so the same pass runs on the
 * main thread with a yield between reqs. A failed production Worker is an
 * error, not a silent multi-minute main-thread run.
 */

import { useEffect, useMemo, useSyncExternalStore } from 'react';
import type { DashboardState } from '../types';
import { buildDatasetEpoch } from './useForecastingBenchmarks';
import { runBlueprintBacktestChunked, type BlueprintBacktestReport } from '../services/blueprint/blueprintBacktest';

export type BlueprintBacktestStatus = 'idle' | 'running' | 'ready' | 'error';

interface StoreState {
  epoch: string;
  /** DashboardState.datasetEpoch the run was started for (keptReport.ts). */
  dataset?: number;
  status: BlueprintBacktestStatus;
  report: BlueprintBacktestReport | null;
}

const EMPTY: StoreState = { epoch: '', status: 'idle', report: null };

let current: StoreState = EMPTY;
/** The last run with a report: on screen while a sync's re-run of the same dataset goes (or fails). */
let lastReady: StoreState | null = null;
const listeners = new Set<() => void>();
let activeJob = 0;
let activeController: AbortController | null = null;

function setState(next: StoreState): void {
  current = next;
  listeners.forEach(l => l());
}
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
const getSnapshot = () => current;

/** Test seam: drop the cache and any run in flight. */
export function __resetBlueprintBacktest(): void {
  activeController?.abort();
  activeController = null;
  activeJob++;
  lastReady = null;
  setState(EMPTY);
}

type DataStore = Pick<DashboardState['dataStore'], 'lastImportAt' | 'requisitions' | 'candidates' | 'events' | 'users' | 'config'>;

const yieldToMain = (): Promise<void> => new Promise(resolve => setTimeout(resolve, 0));

function ensureBacktest(epoch: string, dataStore: DataStore, dataset: number | undefined): void {
  if (!epoch) return;
  if (current.epoch === epoch && current.status !== 'idle') return;

  activeController?.abort();
  const controller = new AbortController();
  activeController = controller;
  const job = ++activeJob;
  const isStale = () => activeJob !== job || controller.signal.aborted;
  if (current.report) lastReady = current;
  setState({ epoch, dataset, status: 'running', report: null });

  const input = {
    requisitions: dataStore.requisitions,
    candidates: dataStore.candidates,
    events: dataStore.events,
    users: dataStore.users,
    config: dataStore.config,
    // "Today" is the data date; it is in the epoch, so a new load re-runs.
    nowMs: (dataStore.lastImportAt ?? new Date()).getTime(),
  };

  void (async () => {
    try {
      let report: BlueprintBacktestReport | null;
      if (process.env.NODE_ENV === 'production') {
        const { runBlueprintBacktestInWorker } = await import('../services/blueprint/blueprintBacktestWorkerClient');
        if (isStale()) return;
        report = await runBlueprintBacktestInWorker(input, controller.signal);
      } else {
        await yieldToMain();
        report = await runBlueprintBacktestChunked(input, yieldToMain, isStale);
      }
      if (isStale()) return;
      setState({ epoch, dataset, status: report ? 'ready' : 'error', report });
    } catch {
      if (!isStale()) setState({ epoch, dataset, status: 'error', report: null });
    }
  })();
}

export function useBlueprintBacktest(
  state: { dataStore: DataStore; datasetEpoch?: number }
): { report: BlueprintBacktestReport | null; status: BlueprintBacktestStatus } {
  const snapshot = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  const dataStore = state.dataStore;
  const epoch = useMemo(() => buildDatasetEpoch(dataStore), [dataStore]);
  const hasData = (dataStore?.requisitions?.length ?? 0) > 0;

  useEffect(() => {
    if (!hasData) return;
    ensureBacktest(epoch, dataStore, state.datasetEpoch);
    // The epoch is the dataset's identity; a new dataStore object with the
    // same epoch must not restart the run.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [epoch, hasData]);

  if (!hasData) return { report: null, status: 'idle' };
  // A sync's re-run of this dataset is going, or failed: the last track record stays up.
  if ((snapshot.epoch !== epoch || !snapshot.report) && state.datasetEpoch !== undefined && lastReady?.dataset === state.datasetEpoch) {
    return { report: lastReady.report, status: 'ready' };
  }
  // A cached result for another dataset must not be read as this one's.
  if (snapshot.epoch !== epoch) return { report: null, status: 'running' };
  return { report: snapshot.report, status: snapshot.status };
}

export default useBlueprintBacktest;
