export function createCsvImportWorker(): Worker | null {
  try {
    return new Worker(new URL('./csvImport.worker.ts', import.meta.url));
  } catch {
    return null;
  }
}
