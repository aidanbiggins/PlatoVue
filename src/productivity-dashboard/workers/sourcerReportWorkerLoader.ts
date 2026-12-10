export function createSourcerReportWorker(): Worker | null {
  try {
    return new Worker(new URL('./sourcerReport.worker.ts', import.meta.url));
  } catch {
    return null;
  }
}
