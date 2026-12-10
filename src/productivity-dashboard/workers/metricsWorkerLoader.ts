// Isolated module for loading the metrics worker.
// Separated so that Jest tests can mock this module to avoid
// import.meta.url parse errors in CJS test environment.
//
// Uses the single-expression pattern that webpack 5 recognizes:
//   new Worker(new URL('./file', import.meta.url))
// This makes webpack create a separate entry point and bundle
// the worker with all its dependencies as a self-contained chunk.

let metricsWorker: Worker | null = null;
let workerFailed = false;

/**
 * Terminate the current metrics Worker and clear the singleton.
 * Does NOT set workerFailed — next getMetricsWorker() creates a fresh Worker.
 * Used to cancel in-flight full calculations when new data/filters arrive.
 */
export function terminateMetricsWorker(): void {
  if (metricsWorker) {
    metricsWorker.terminate();
    metricsWorker = null;
    console.log('[Metrics] Worker terminated for stale calculation');
  }
}

export function getMetricsWorker(): Worker | null {
  // CRA dev server serves .ts as video/mp2t — Workers always fail in dev.
  // Skip entirely to avoid MIME errors, timeouts, and wasted structured clone overhead.
  if (process.env.NODE_ENV !== 'production') return null;

  if (workerFailed) return null;
  if (metricsWorker) return metricsWorker;

  try {
    // IMPORTANT: must be a single expression for webpack 5 worker detection.
    // Splitting new URL() and new Worker() onto separate lines causes webpack
    // to treat the file as a static asset (copies .ts as-is) instead of creating
    // a proper compiled worker bundle.
    metricsWorker = new Worker(
      new URL('./metrics.worker.ts', import.meta.url)
    );
    metricsWorker.onerror = () => {
      console.warn('[Metrics] Worker failed to load, falling back to main thread');
      workerFailed = true;
      metricsWorker = null;
    };
    return metricsWorker;
  } catch {
    console.warn('[Metrics] Worker not supported, falling back to main thread');
    workerFailed = true;
    return null;
  }
}
