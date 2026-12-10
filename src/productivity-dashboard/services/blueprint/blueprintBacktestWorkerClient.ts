import type { BlueprintBacktestInput, BlueprintBacktestReport } from './blueprintBacktest';
import { createBlueprintBacktestWorker } from '../../workers/blueprintBacktestWorkerLoader';

let sequence = 0;

function isReport(value: unknown): value is BlueprintBacktestReport {
  if (!value || typeof value !== 'object') return false;
  const r = value as BlueprintBacktestReport;
  return typeof r.n === 'number' && typeof r.p75Held === 'number' && typeof r.rangeHeld === 'number' &&
    typeof r.skippedNoHistory === 'number' && typeof r.lookbackDays === 'number' && Array.isArray(r.results);
}

const d2e = (d: any): any => (d instanceof Date ? d.getTime() : d);
const e2d = (v: any): any => (typeof v === 'number' ? new Date(v) : v);

/** Swap every date the backtest reads for its epoch number (or back), in place. */
function mapDates(input: BlueprintBacktestInput, convert: (v: any) => any): void {
  for (const r of input.requisitions as any[]) {
    r.opened_at = convert(r.opened_at);
    r.closed_at = convert(r.closed_at);
    r.target_start_date = convert(r.target_start_date);
  }
  for (const c of input.candidates as any[]) {
    c.applied_at = convert(c.applied_at);
    c.first_contacted_at = convert(c.first_contacted_at);
    c.current_stage_entered_at = convert(c.current_stage_entered_at);
    c.hired_at = convert(c.hired_at);
    c.offer_extended_at = convert(c.offer_extended_at);
    c.offer_accepted_at = convert(c.offer_accepted_at);
    c.rejected_at = convert(c.rejected_at);
    c.withdrawn_at = convert(c.withdrawn_at);
    c.offer_declined_at = convert(c.offer_declined_at);
  }
  for (const e of input.events as any[]) e.event_at = convert(e.event_at);
}

/**
 * Runs the backtest in its own Worker (never the benchmarks Worker, which is
 * busy for minutes). Resolves null when there is no Worker, it fails, it goes
 * silent, or the caller aborts; the caller then decides on a fallback.
 * Dates cross as epoch numbers (about 20x cheaper to clone) and are restored
 * in `finally`: postMessage's clone is synchronous, so nothing observes them.
 */
export function runBlueprintBacktestInWorker(input: BlueprintBacktestInput, signal?: AbortSignal): Promise<BlueprintBacktestReport | null> {
  if (signal?.aborted) return Promise.resolve(null);
  const worker = createBlueprintBacktestWorker();
  if (!worker) return Promise.resolve(null);

  return new Promise(resolve => {
    const id = `blueprint_backtest_${++sequence}`;
    let settled = false;
    let acknowledged = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const finish = (result: BlueprintBacktestReport | null) => {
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
        timer = setTimeout(onFailure, 300_000);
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
      mapDates(input, d2e);
      worker.postMessage({ type: 'measure', id, input });
      if (!settled && !acknowledged) timer = setTimeout(onFailure, 8_000);
    } catch {
      finish(null);
    } finally {
      mapDates(input, e2d);
    }
  });
}
