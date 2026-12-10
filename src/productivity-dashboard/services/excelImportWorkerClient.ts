import type { MultiSheetResult } from '../utils/excelParserCore';
import { createExcelImportWorker } from '../workers/excelImportWorkerLoader';

let sequence = 0;

function validSheets(value: unknown): value is MultiSheetResult {
  if (!value || typeof value !== 'object') return false;
  const sheets = value as MultiSheetResult;
  return Array.isArray(sheets.unclassified) &&
    sheets.unclassified.every(sheet => sheet && typeof sheet.name === 'string' && typeof sheet.csv === 'string') &&
    [sheets.requisitions, sheets.candidates, sheets.events, sheets.users].every(csv => csv === undefined || typeof csv === 'string');
}

export async function runExcelImportInWorker(
  file: File,
  mode: 'all' | 'first',
  signal?: AbortSignal,
): Promise<MultiSheetResult | string | null> {
  if (signal?.aborted) throw new DOMException('Import cancelled', 'AbortError');
  const worker = createExcelImportWorker();
  if (!worker) return null;
  return new Promise((resolve, reject) => {
    const id = `excel_${++sequence}`;
    let settled = false;
    let acknowledged = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const finish = (result?: MultiSheetResult | string, error?: Error) => {
      if (settled) return;
      settled = true;
      if (timer !== undefined) clearTimeout(timer);
      worker.removeEventListener('message', onMessage);
      worker.removeEventListener('error', onFailure);
      worker.removeEventListener('messageerror', onFailure);
      signal?.removeEventListener('abort', onAbort);
      worker.terminate();
      if (error) reject(error);
      else resolve(result!);
    };
    const onFailure = () => finish(undefined, new Error('Excel processing stopped. Please try again or export the workbook as CSV.'));
    const onTimeout = () => finish(undefined, new Error('Excel processing took too long. Try a smaller workbook or export it as CSV.'));
    const onAbort = () => finish(undefined, new DOMException('Import cancelled', 'AbortError'));
    const onMessage = (event: MessageEvent) => {
      if (settled || event.data?.id !== id) return;
      if (event.data.type === 'started') {
        if (acknowledged) return;
        acknowledged = true;
        if (timer !== undefined) clearTimeout(timer);
        timer = setTimeout(onTimeout, 120_000);
      } else if (event.data.type === 'complete') {
        const result = event.data.result;
        if (mode === 'first' ? typeof result === 'string' : validSheets(result)) finish(result);
        else onFailure();
      } else if (event.data.type === 'error') {
        finish(undefined, new Error(typeof event.data.error === 'string' ? event.data.error : 'Excel parsing failed'));
      }
    };
    worker.addEventListener('message', onMessage);
    worker.addEventListener('error', onFailure);
    worker.addEventListener('messageerror', onFailure);
    signal?.addEventListener('abort', onAbort, { once: true });
    try {
      worker.postMessage({ type: 'parse', id, file, mode });
      if (!settled && !acknowledged) timer = setTimeout(onTimeout, 5_000);
    } catch {
      onFailure();
    }
  });
}
