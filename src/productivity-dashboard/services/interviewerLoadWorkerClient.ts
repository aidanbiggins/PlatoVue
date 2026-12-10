import type { InterviewerLoadInput, InterviewerLoadReport } from './interviewerLoadService';
import { createInterviewerLoadWorker } from '../workers/interviewerLoadWorkerLoader';

let sequence = 0;

function isReport(value: unknown): value is InterviewerLoadReport {
  if (!value || typeof value !== 'object') return false;
  const result = value as InterviewerLoadReport;
  return result.asOf instanceof Date && result.period?.start instanceof Date && result.period?.end instanceof Date &&
    !!result.org && !!result.fairness && !!result.config &&
    [result.interviewers, result.fragility, result.overBudget, result.chase, result.ledger, result.caveats].every(Array.isArray);
}

export function runInterviewerLoadInWorker(input: InterviewerLoadInput, signal?: AbortSignal): Promise<InterviewerLoadReport | null> {
  if (signal?.aborted) return Promise.resolve(null);
  const worker = createInterviewerLoadWorker();
  if (!worker) return Promise.resolve(null);

  return new Promise(resolve => {
    const id = `interviewer_${++sequence}`;
    let settled = false;
    let acknowledged = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const finish = (result: InterviewerLoadReport | null) => {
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
