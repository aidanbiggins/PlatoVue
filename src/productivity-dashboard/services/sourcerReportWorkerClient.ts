import type { SourcerReportInput, SourcerReport } from './sourcerReportService';
import { createSourcerReportWorker } from '../workers/sourcerReportWorkerLoader';

let sequence = 0;

/** A worker's answer is a report. 'Sourced, no sourcer credit' is checked when present; a report built before it existed still passes. */
export function isReport(value: unknown): value is SourcerReport {
  if (!value || typeof value !== 'object') return false;
  const result = value as SourcerReport;
  const uncredited = result.org?.uncreditedSourced;
  const uncreditedOk = uncredited === undefined || (
    !!uncredited && typeof uncredited.count === 'number' && typeof uncredited.screened === 'number' &&
    Array.isArray(uncredited.rows) && Array.isArray(uncredited.byReqOwner) && !!uncredited.sameReqsFunnel
  );
  return result.asOf instanceof Date && result.period?.start instanceof Date && result.period?.end instanceof Date &&
    !!result.org && uncreditedOk && [result.weeks, result.sourcers, result.coverage, result.ledger, result.hires, result.caveats].every(Array.isArray);
}

export function runSourcerReportInWorker(input: SourcerReportInput, signal?: AbortSignal): Promise<SourcerReport | null> {
  if (signal?.aborted) return Promise.resolve(null);
  const worker = createSourcerReportWorker();
  if (!worker) return Promise.resolve(null);

  return new Promise(resolve => {
    const id = `sourcer_${++sequence}`;
    let settled = false;
    let acknowledged = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const finish = (result: SourcerReport | null) => {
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
        finish(isReport(event.data.result) ? event.data.result : null);
      } else if (event.data.type === 'error') {
        finish(null);
      }
    };

    worker.addEventListener('message', onMessage);
    worker.addEventListener('error', onFailure);
    worker.addEventListener('messageerror', onFailure);
    signal?.addEventListener('abort', onAbort, { once: true });
    try {
      worker.postMessage({ type: 'measure', id, input });
      if (!settled && !acknowledged) timer = setTimeout(onFailure, 5_000);
    } catch {
      finish(null);
    }
  });
}
