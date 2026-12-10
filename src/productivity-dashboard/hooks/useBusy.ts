// useBusy — the app-wide "something is running" registry.
//
// WHY THIS EXISTS
// ---------------
// Long calculations (the metrics Worker pass, the forecasting benchmark pass)
// used to run with nothing on screen to say so. The user's report was exactly
// that: "the app feels like it's hanging — I have no idea as the user that is
// happening." A screen-level skeleton answers it where the work is, but a task
// that started on one tab and is still running on another needs one shared,
// quiet signal.
//
// This is a registry, not a spinner: `beginBusy(label)` returns the function
// that ends that task. The bar shows while at least one task is open. No
// toasts, no percentages — the durations are not predictable enough to promise
// one, and a bar that earns its place says only "still working".

import { useEffect } from 'react';

export interface BusyTask {
  id: number;
  label: string;
}

let nextId = 1;
const tasks = new Map<number, string>();
const listeners = new Set<() => void>();

/** Cached snapshot — useSyncExternalStore requires a stable reference. */
let snapshot: BusyTask[] = [];

function publish(): void {
  snapshot = Array.from(tasks, ([id, label]) => ({ id, label }));
  listeners.forEach((l) => l());
}

export function subscribeBusy(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function getBusySnapshot(): BusyTask[] {
  return snapshot;
}

/**
 * Register a running task. Returns the function that ends it — call it exactly
 * once, from a `finally` or an effect cleanup, so a thrown error cannot leave
 * the bar running forever.
 */
export function beginBusy(label: string): () => void {
  const id = nextId++;
  tasks.set(id, label);
  publish();
  let ended = false;
  return () => {
    if (ended) return;
    ended = true;
    tasks.delete(id);
    publish();
  };
}

/** Test seam — clears every open task. */
export function __resetBusy(): void {
  tasks.clear();
  nextId = 1;
  publish();
}

/**
 * `useBusyWhen(computing, 'Updating metrics')` — keeps a task registered for as
 * long as `active` is true. The cleanup ends it, so an unmount cannot strand a
 * task in the registry.
 */
export function useBusyWhen(active: boolean, label: string): void {
  useEffect(() => {
    if (!active) return;
    return beginBusy(label);
  }, [active, label]);
}
