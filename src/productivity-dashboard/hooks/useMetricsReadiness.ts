// useMetricsReadiness — the single readiness rule every V2 screen gates on.
//
// WHY THIS EXISTS
// ---------------
// Metrics for a large workspace (thousands of reqs, many candidates) run in a
// Web Worker that can take 30–90s after the rows land. During that window the
// dataStore is full but `overview`, `hmFriction`, `qualityMetrics`,
// `weeklyTrends` and `ccWorkerData` are still empty. A screen that reads those
// and renders "No bottlenecks detected" or "Insufficient data" is making a
// CLAIM ABOUT THE DATA that it cannot support yet — the same class of bug as
// inventing a timestamp. Screens must render a skeleton until the claim is
// safe to make.
//
// THE FLAGS THAT FEED IT
// ----------------------
// `state.isLoading`      — set true by useMetricsCalculation the moment a
//                          pipeline run starts (and by useDataLifecycle while
//                          rows are being fetched from Supabase); cleared on
//                          the Worker's `complete` message, in the main-thread
//                          path's `finally`, and by the 30s safety timeout.
// `state.workerCCDone`   — reset to false by IMPORT_DATA, set true by
//                          SET_CC_WORKER_DATA / SET_CC_WORKER_DONE. This is
//                          the flag that gates the Command Center fallback:
//                          useCommandCenterData refuses to compute on the main
//                          thread until it flips, so before it flips every
//                          CC-derived array is legitimately empty.
//                          `loadingState.isFullyReady` is deliberately NOT
//                          used: it is recomputed from six sub-flags, one of
//                          which (`hasEvents`) never turns on for a dataset
//                          with no events, so it can stay false forever.
// `dataStore.requisitions` / `dataStore.candidates`
//                        — whether there is anything to compute from at all.
//
// THE RULE
// --------
//   dataLoaded = there are reqs or candidates in the store
//   computing  = isLoading OR (dataLoaded AND the CC/worker phase has not
//                resolved yet)
//   ready      = NOT computing
//
// An org with genuinely zero rows is `ready` immediately (dataLoaded false,
// nothing in flight), so first-run and empty states still appear instantly.

import { useMemo } from 'react';
import type { DashboardState } from '../types';

export interface MetricsReadiness {
  /** There are requisitions or candidates in the store. */
  dataLoaded: boolean;
  /** Rows are loading, or they landed and the metrics/worker pass has not finished. */
  computing: boolean;
  /** Nothing is in flight — an empty result is now a fact, not a gap. */
  ready: boolean;
}

/**
 * Pure derivation, exported so it can be unit-tested directly against reducer
 * states without rendering a component.
 */
export function deriveMetricsReadiness(
  state: Pick<DashboardState, 'dataStore' | 'isLoading' | 'workerCCDone'>
): MetricsReadiness {
  // Defensive reads: several screen tests mock a partial dataStore, and a
  // readiness check must never be the thing that throws inside a render.
  const dataLoaded =
    (state.dataStore?.requisitions?.length ?? 0) > 0 ||
    (state.dataStore?.candidates?.length ?? 0) > 0;
  const computing = Boolean(state.isLoading) || (dataLoaded && !state.workerCCDone);
  return { dataLoaded, computing, ready: !computing };
}

/**
 * `const { computing, ready } = useMetricsReadiness(state);`
 *
 * Takes the dashboard state the caller already holds rather than reaching into
 * the context itself, so screens that already destructure `state` from
 * `useDashboard()` do not subscribe twice and tests can drive it with a plain
 * state object.
 */
export function useMetricsReadiness(
  state: Pick<DashboardState, 'dataStore' | 'isLoading' | 'workerCCDone'>
): MetricsReadiness {
  return useMemo(
    () => deriveMetricsReadiness(state),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [state.isLoading, state.workerCCDone, state.dataStore?.requisitions, state.dataStore?.candidates]
  );
}

export default useMetricsReadiness;
