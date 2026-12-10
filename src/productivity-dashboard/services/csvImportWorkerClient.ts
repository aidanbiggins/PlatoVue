import type { ColumnMappingConfig } from '../types/config';
import type { CsvImportResult } from './csvParser';
import { createCsvImportWorker } from '../workers/csvImportWorkerLoader';

export interface CsvImportInput {
  requisitionsCsv: string;
  candidatesCsv: string;
  eventsCsv: string;
  usersCsv: string;
  columnMapping?: ColumnMappingConfig;
}

let sequence = 0;

function isImportResult(value: unknown): value is CsvImportResult {
  if (!value || typeof value !== 'object') return false;
  const result = value as CsvImportResult;
  return typeof result.isValid === 'boolean' && Array.isArray(result.criticalErrors) &&
    [result.requisitions, result.candidates, result.events, result.users].every(entity =>
      entity && Array.isArray(entity.data) && Array.isArray(entity.errors) && Array.isArray(entity.warnings) &&
      Number.isFinite(entity.rowCount) && Number.isFinite(entity.successCount));
}

export function runCsvImportInWorker(input: CsvImportInput, signal?: AbortSignal): Promise<CsvImportResult | null> {
  if (signal?.aborted) return Promise.resolve(null);
  const worker = createCsvImportWorker();
  if (!worker) return Promise.resolve(null);

  return new Promise(resolve => {
    const id = `csv_${++sequence}`;
    let settled = false;
    let acknowledged = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const finish = (result: CsvImportResult | null) => {
      if (settled) return;
      settled = true;
      if (timer !== undefined) clearTimeout(timer);
      worker.removeEventListener('message', onMessage);
      worker.removeEventListener('error', onFailure);
      worker.removeEventListener('messageerror', onFailure);
      signal?.removeEventListener('abort', onAbort);
      worker.terminate();
      resolve(result);
    };
    const onFailure = () => finish(null);
    const onAbort = () => finish(null);
    const onMessage = (event: MessageEvent) => {
      if (settled || event.data?.id !== id) return;
      if (event.data.type === 'started') {
        if (acknowledged) return;
        acknowledged = true;
        if (timer !== undefined) clearTimeout(timer);
        timer = setTimeout(onFailure, 120_000);
      } else if (event.data.type === 'complete') {
        finish(isImportResult(event.data.result) ? event.data.result : null);
      } else if (event.data.type === 'error') {
        finish(null);
      }
    };

    worker.addEventListener('message', onMessage);
    worker.addEventListener('error', onFailure);
    worker.addEventListener('messageerror', onFailure);
    signal?.addEventListener('abort', onAbort, { once: true });
    try {
      worker.postMessage({ type: 'parse', id, input });
      if (!settled && !acknowledged) timer = setTimeout(onFailure, 5_000);
    } catch {
      finish(null);
    }
  });
}
