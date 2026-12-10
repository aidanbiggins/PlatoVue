// Isolated module for loading the forecasting-benchmarks Worker.
// Separated so Jest can mock it: a bare `import.meta.url` cannot be parsed in
// the CJS test environment. Same pattern as metricsWorkerLoader.ts.

let benchmarksWorker: Worker | null = null;
let workerFailed = false;

/**
 * Terminate the current Worker and clear the singleton. Used when the dataset
 * epoch changes while a benchmark pass is still running — the in-flight result
 * is about data the user has moved on from.
 */
export function terminateForecastingBenchmarksWorker(): void {
  if (benchmarksWorker) {
    benchmarksWorker.terminate();
    benchmarksWorker = null;
  }
}

export function getForecastingBenchmarksWorker(): Worker | null {
  // CRA's dev server serves .ts as video/mp2t, so Workers always fail there.
  // Skip entirely to avoid MIME errors and a wasted structured clone.
  if (process.env.NODE_ENV !== 'production') return null;

  if (workerFailed) return null;
  if (benchmarksWorker) return benchmarksWorker;

  try {
    // IMPORTANT: must be a single expression for webpack 5 worker detection.
    benchmarksWorker = new Worker(
      new URL('./forecastingBenchmarks.worker.ts', import.meta.url)
    );
    benchmarksWorker.onerror = () => {
      console.warn('[Benchmarks] Worker failed to load, falling back to main thread');
      workerFailed = true;
      benchmarksWorker = null;
    };
    return benchmarksWorker;
  } catch {
    console.warn('[Benchmarks] Worker not supported, falling back to main thread');
    workerFailed = true;
    return null;
  }
}
