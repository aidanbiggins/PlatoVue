import type { MultiSheetResult } from './excelParserCore';
export type { MultiSheetResult } from './excelParserCore';

export function isExcelFile(file: File): boolean {
  return /\.xlsx?$/i.test(file.name);
}

async function convertExcel(file: File, mode: 'all' | 'first', signal?: AbortSignal): Promise<MultiSheetResult | string> {
  if (signal?.aborted) throw new DOMException('Import cancelled', 'AbortError');
  if (process.env.NODE_ENV === 'production') {
    const { runExcelImportInWorker } = await import('../services/excelImportWorkerClient');
    const result = await runExcelImportInWorker(file, mode, signal);
    if (result !== null) return result;
  }
  if (signal?.aborted) throw new DOMException('Import cancelled', 'AbortError');
  const parser = await import('./excelParserCore');
  return mode === 'all' ? parser.extractAllSheets(file) : parser.excelToCsv(file);
}

export async function extractAllSheets(file: File, signal?: AbortSignal): Promise<MultiSheetResult> {
  return await convertExcel(file, 'all', signal) as MultiSheetResult;
}

export async function excelToCsv(file: File, signal?: AbortSignal): Promise<string> {
  return await convertExcel(file, 'first', signal) as string;
}

export async function readFileAsTextOrExcel(file: File, signal?: AbortSignal): Promise<string> {
  if (signal?.aborted) throw new DOMException('Import cancelled', 'AbortError');
  if (isExcelFile(file)) return excelToCsv(file, signal);
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    const cleanup = () => signal?.removeEventListener('abort', cancel);
    const cancel = () => {
      cleanup();
      reader.abort();
      reject(new DOMException('Import cancelled', 'AbortError'));
    };
    reader.onload = () => { cleanup(); resolve(reader.result as string); };
    reader.onerror = () => { cleanup(); reject(new Error(`Failed to read ${file.name}`)); };
    signal?.addEventListener('abort', cancel, { once: true });
    try { reader.readAsText(file); } catch (error) { cleanup(); reject(error); }
  });
}

export const SUPPORTED_EXTENSIONS = '.csv, .xls, .xlsx';
export const FILE_ACCEPT = '.csv,.xls,.xlsx,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/html,text/csv,text/plain';
