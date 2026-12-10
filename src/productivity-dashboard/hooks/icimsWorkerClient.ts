import type { Event, Candidate } from '../types';
import type { ColumnMappingConfig } from '../types/config';
import type { SynthesisProgressCallback } from './icimsAbort';

// Worker singleton (lazy loaded, same pattern as useEventGeneration)
let icimsWorker: Worker | null = null;
let workerFailed = false;

function getIcimsWorker(): Worker | null {
  // CRA dev server serves .ts as video/mp2t — Workers always fail in dev.
  if (process.env.NODE_ENV !== 'production') return null;

  if (workerFailed) return null;
  if (icimsWorker) return icimsWorker;

  try {
    icimsWorker = new Worker(
      new URL('../workers/icimsEventSynthesis.worker.ts', import.meta.url)
    );
    icimsWorker.onerror = () => {
      console.warn('[iCIMS Synthesis] Worker failed to load, falling back to main thread');
      workerFailed = true;
      icimsWorker = null;
    };
    return icimsWorker;
  } catch {
    console.warn('[iCIMS Synthesis] Worker not supported, falling back to main thread');
    workerFailed = true;
    return null;
  }
}

/**
 * Run event synthesis in the Web Worker.
 * Returns events + candidate stage updates, or null if worker unavailable.
 */
export function runInWorker(
  candidatesCsv: string,
  acceptedCandidateIds: string[],
  acceptedCandidates: Candidate[],
  customMappings?: ColumnMappingConfig,
  onProgress?: SynthesisProgressCallback
): Promise<{
  events: Event[];
  updatedCandidates: Array<{ candidate_id: string; current_stage: string; current_stage_entered_at: string }>;
} | null> {
  const worker = getIcimsWorker();
  if (!worker) return Promise.resolve(null);

  return new Promise((resolve) => {
    const id = Math.random().toString(36).substring(7);
    let resolved = false;

    const cleanup = () => {
      worker.removeEventListener('message', messageHandler);
      worker.removeEventListener('error', errorHandler);
      if (timeoutId) clearTimeout(timeoutId);
    };

    const resolveOnce = (value: typeof resolved extends true ? never : any) => {
      if (resolved) return;
      resolved = true;
      cleanup();
      resolve(value);
    };

    const errorHandler = () => {
      console.warn('[iCIMS Synthesis] Worker error event — falling back to main thread');
      resolveOnce(null);
    };

    let timeoutId: ReturnType<typeof setTimeout> | null = null;

    const messageHandler = (event: MessageEvent) => {
      if (event.data.id !== id) return;

      if (event.data.type === 'started') {
        if (timeoutId) clearTimeout(timeoutId);
        timeoutId = setTimeout(() => {
          console.warn('[iCIMS Synthesis] Worker heartbeat timeout (10s) — falling back');
          resolveOnce(null);
        }, 10_000);
      } else if (event.data.type === 'progress') {
        console.log(`[iCIMS Synthesis] Progress: ${event.data.processed}/${event.data.total} rows, ${event.data.eventsGenerated} events`);
        onProgress?.('compute', event.data.processed, event.data.total);
        if (timeoutId) clearTimeout(timeoutId);
        timeoutId = setTimeout(() => {
          console.warn('[iCIMS Synthesis] Worker heartbeat timeout (10s) — falling back');
          resolveOnce(null);
        }, 10_000);
      } else if (event.data.type === 'complete') {
        // Rehydrate event dates from ISO strings
        const events: Event[] = event.data.events.map((e: any) => ({
          ...e,
          event_at: e.event_at ? new Date(e.event_at) : new Date(),
        }));
        resolveOnce({ events, updatedCandidates: event.data.updatedCandidates });
      } else if (event.data.type === 'error') {
        console.error('[iCIMS Synthesis] Worker error:', event.data.error);
        resolveOnce(null);
      }
    };

    worker.addEventListener('message', messageHandler);
    worker.addEventListener('error', errorHandler);

    // Delay postMessage to let MIME errors fire first (same pattern as eventGeneration)
    setTimeout(() => {
      if (resolved) return;
      if (!getIcimsWorker()) {
        resolveOnce(null);
        return;
      }
      try {
        // Slim candidate payload — only fields the worker needs
        const slimCandidates = acceptedCandidates.map(c => ({
          candidate_id: c.candidate_id,
          req_id: c.req_id,
          applied_at: c.applied_at ? c.applied_at.toISOString() : null,
          current_stage: c.current_stage || '',
          current_stage_entered_at: c.current_stage_entered_at
            ? c.current_stage_entered_at.toISOString()
            : null,
        }));

        worker.postMessage({
          id,
          candidatesCsv,
          acceptedCandidateIds,
          acceptedCandidates: slimCandidates,
          customMappings,
        });

        // Start ack timeout AFTER postMessage
        timeoutId = setTimeout(() => {
          console.warn('[iCIMS Synthesis] Worker ack timeout (3s) — falling back');
          resolveOnce(null);
        }, 3000);
      } catch (err) {
        console.error('[iCIMS Synthesis] postMessage failed:', err);
        resolveOnce(null);
      }
    }, 100);
  });
}

