export function createExcelImportWorker(): Worker | null {
  try {
    return new Worker(new URL('./excelImport.worker.ts', import.meta.url));
  } catch {
    return null;
  }
}
