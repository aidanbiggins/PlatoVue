import type { InterviewCalendarData, InterviewCalendarInput } from './interviewCalendarService';
import { createInterviewCalendarWorker } from '../workers/interviewCalendarWorkerLoader';

let sequence = 0;

function isCalendar(value: unknown): value is InterviewCalendarData {
  if (!value || typeof value !== 'object') return false;
  const result = value as InterviewCalendarData;
  return result.asOf instanceof Date && result.from instanceof Date && Array.isArray(result.interviews) && !!result.config;
}

export function runInterviewCalendarInWorker(input: InterviewCalendarInput, signal?: AbortSignal): Promise<InterviewCalendarData | null> {
  if (signal?.aborted) return Promise.resolve(null);
  const worker = createInterviewCalendarWorker();
  if (!worker) return Promise.resolve(null);

  return new Promise(resolve => {
    const id = `calendar_${++sequence}`;
    let settled = false;
    let acknowledged = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const finish = (result: InterviewCalendarData | null) => {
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
        finish(isCalendar(event.data.result) ? event.data.result : null);
      } else if (event.data.type === 'error') {
        finish(null);
      }
    };

    worker.addEventListener('message', onMessage);
    worker.addEventListener('error', onFailure);
    worker.addEventListener('messageerror', onFailure);
    signal?.addEventListener('abort', onAbort, { once: true });
    try {
      worker.postMessage({ type: 'build', id, input });
      if (!settled && !acknowledged) timer = setTimeout(onFailure, 5_000);
    } catch {
      finish(null);
    }
  });
}
