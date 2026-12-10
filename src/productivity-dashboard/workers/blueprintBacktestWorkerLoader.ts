export function createBlueprintBacktestWorker(): Worker | null {
  try {
    return new Worker(new URL('./blueprintBacktest.worker.ts', import.meta.url));
  } catch {
    return null;
  }
}
