/**
 * Ingest — raw rows to the state the dashboard dispatches.
 *
 * This is exactly the sequence `useDataLifecycle` used to run inline on the
 * main thread after every fetch: transform, demo snapshots, coverage, repair
 * suggestions, enrichment. For a 200k-candidate org that is ~1.5s of frozen
 * UI. `ingestRows` runs it in a Worker when one is available and falls back to
 * the identical `ingestSync` when it is not (dev, Jest, Worker failure).
 */

import { getIngestWorker } from '../workers/ingestWorkerLoader';
import { ingestSync, rehydrateIngestResult, type IngestInput, type IngestResult } from './ingestPipeline';
export { ingestSync, epochifyIngestResult, rehydrateIngestResult } from './ingestPipeline';
export type { IngestInput, IngestResult } from './ingestPipeline';

// ===== WORKER DISPATCH =====

/** If the Worker has not acknowledged by then, it is not going to. */
const INGEST_ACK_TIMEOUT_MS = 5_000;
const INGEST_COMPLETION_TIMEOUT_MS = 120_000;

let ingestSeq = 0;

/**
 * Run the ingest in a Worker when there is one, otherwise on this thread.
 * A Worker that errors, times out, or is unavailable falls through to
 * `ingestSync`; invalid input rejects consistently on either path.
 */
export async function ingestRows(input: IngestInput, signal?: AbortSignal): Promise<IngestResult> {
  if (signal?.aborted) throw new DOMException('Data processing cancelled', 'AbortError');
  const worker = getIngestWorker();
  if (!worker) return Promise.resolve(ingestSync(input));

  return new Promise<IngestResult>((resolve, reject) => {
    const id = `ingest_${++ingestSeq}`;
    let settled = false;
    let ackTimer: ReturnType<typeof setTimeout> | null = null;
    let completionTimer: ReturnType<typeof setTimeout> | null = null;
    let acknowledged = false;

    const cleanup = () => {
      worker.removeEventListener('message', onMessage);
      worker.removeEventListener('error', onError);
      worker.removeEventListener('messageerror', onError);
      signal?.removeEventListener('abort', onAbort);
      if (ackTimer) { clearTimeout(ackTimer); ackTimer = null; }
      if (completionTimer) { clearTimeout(completionTimer); completionTimer = null; }
      worker.terminate();
    };

    const onAbort = () => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new DOMException('Data processing cancelled', 'AbortError'));
    };

    const fallback = (why: string) => {
      if (settled) return;
      settled = true;
      cleanup();
      console.warn(`[Ingest] Worker ${why} — running on the main thread`);
      try {
        resolve(ingestSync(input));
      } catch (error) {
        reject(error);
      }
    };

    const onMessage = (event: MessageEvent) => {
      if (!event.data || event.data.id !== id) return;
      if (event.data.type === 'ack') {
        if (settled || acknowledged) return;
        acknowledged = true;
        if (ackTimer) { clearTimeout(ackTimer); ackTimer = null; }
        completionTimer = setTimeout(() => fallback('did not finish'), INGEST_COMPLETION_TIMEOUT_MS);
        return;
      }
      if (event.data.type === 'ingested') {
        if (settled) return;
        try {
          const result = rehydrateIngestResult(event.data.data as IngestResult);
          settled = true;
          cleanup();
          resolve(result);
        } catch {
          fallback('returned an invalid result');
        }
        return;
      }
      if (event.data.type === 'error') {
        fallback(`failed (${event.data.error})`);
      }
    };

    const onError = () => fallback('errored');

    worker.addEventListener('message', onMessage);
    worker.addEventListener('error', onError);
    worker.addEventListener('messageerror', onError);
    signal?.addEventListener('abort', onAbort, { once: true });

    try {
      worker.postMessage({
        type: 'ingest',
        id,
        raw: input.raw,
        orgId: input.orgId,
        isDemo: input.isDemo,
        config: input.config,
      });
    } catch (err: any) {
      fallback(`could not be sent to (${err?.message ?? err})`);
      return;
    }

    // Armed only after postMessage: a large structured clone is synchronous,
    // and starting the clock before it would fire the fallback on the clone.
    if (!settled && !acknowledged) ackTimer = setTimeout(() => fallback('did not acknowledge'), INGEST_ACK_TIMEOUT_MS);
  });
}
