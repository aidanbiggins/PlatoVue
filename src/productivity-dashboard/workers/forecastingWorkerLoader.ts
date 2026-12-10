// Isolated module for loading the forecasting worker.
// Separated so that Jest tests can import forecastingService without hitting
// an `import.meta.url` parse error in the CJS test environment — same pattern
// as metricsWorkerLoader.ts.

let forecastingWorker: Worker | null = null;

export function getForecastingWorker(): Worker | null {
  // CRA dev server serves .ts as video/mp2t — Workers always fail in dev.
  // Skip entirely to avoid MIME errors and hangs.
  if (process.env.NODE_ENV !== 'production') return null;

  if (!forecastingWorker) {
    // IMPORTANT: must be a single expression for webpack 5 worker detection.
    forecastingWorker = new Worker(
      new URL('./forecasting.worker.ts', import.meta.url)
    );
  }
  return forecastingWorker;
}

export function resetForecastingWorker(worker: Worker): void {
  if (forecastingWorker !== worker) return;
  forecastingWorker.terminate();
  forecastingWorker = null;
}
