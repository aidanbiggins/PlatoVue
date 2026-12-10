import type { Event } from '../types';
import type { EventGenerationProgress } from '../services';

// Worker instance (lazy loaded, singleton)
//
// In development, CRA's dev server serves .ts files as video/mp2t (MPEG Transport Stream),
// which causes every Worker to fail with a MIME type error. Rather than waste time on
// timeouts and structured clone overhead, skip Worker creation entirely in dev builds.
// In production, CRA compiles Workers to proper .js chunks with correct MIME types.
let eventGenWorker: Worker | null = null;
let workerFailed = false;

function getEventGenWorker(): Worker | null {
  // CRA dev server serves .ts as video/mp2t — Workers always fail in dev.
  // Skip entirely to avoid MIME errors, timeouts, and wasted structured clone overhead.
  if (process.env.NODE_ENV !== 'production') return null;

  if (workerFailed) return null;
  if (eventGenWorker) return eventGenWorker;

  try {
    eventGenWorker = new Worker(
      new URL('../workers/eventGeneration.worker.ts', import.meta.url)
    );
    eventGenWorker.onerror = () => {
      console.warn('[Event Generation] Worker failed to load, falling back to main thread');
      workerFailed = true;
      eventGenWorker = null;
    };
    return eventGenWorker;
  } catch {
    console.warn('[Event Generation] Worker not supported, falling back to main thread');
    workerFailed = true;
    return null;
  }
}

/**
 * Run event generation in a Web Worker.
 * Returns the generated events array and stats, or null if the worker is unavailable.
 */
export function runInWorker(
  candidates: any[],
  requisitions: any[],
  onProgress?: (progress: EventGenerationProgress) => void,
  allowSynthesis: boolean = false
): Promise<{ events: Event[]; stats: Record<string, number> } | null> {
  const worker = getEventGenWorker();
  if (!worker) return Promise.resolve(null);

  return new Promise((resolve) => {
    const id = Math.random().toString(36).substring(7);
    let resolved = false;

    const cleanup = () => {
      worker.removeEventListener('message', messageHandler);
      worker.removeEventListener('error', errorHandler);
      if (timeoutId) clearTimeout(timeoutId);
    };

    const resolveOnce = (value: { events: Event[]; stats: Record<string, number> } | null) => {
      if (resolved) return;
      resolved = true;
      cleanup();
      resolve(value);
    };

    // Worker-level error handler — fires on MIME type errors, script load failures.
    // Without this, the Promise hangs forever when the Worker fails to load.
    const errorHandler = () => {
      console.warn('[Event Generation] Worker error event — falling back to main thread');
      resolveOnce(null);
    };

    // Ack timeout — started AFTER postMessage succeeds (see below).
    // Structured clone for large payloads (50K candidates) can take 3-5s,
    // so starting the timer before postMessage would false-trigger.
    let timeoutId: ReturnType<typeof setTimeout> | null = null;

    const messageHandler = (event: MessageEvent) => {
      if (event.data.id !== id) return;

      if (event.data.type === 'started') {
        // Worker is alive — switch from ack timeout to heartbeat
        if (timeoutId) clearTimeout(timeoutId);
        timeoutId = setTimeout(() => {
          console.warn('[Event Generation] Worker heartbeat timeout (10s) — falling back to main thread');
          resolveOnce(null);
        }, 10_000);
      } else if (event.data.type === 'progress') {
        onProgress?.(event.data.progress);
        // Worker is alive and making progress — extend heartbeat
        if (timeoutId) clearTimeout(timeoutId);
        timeoutId = setTimeout(() => {
          console.warn('[Event Generation] Worker heartbeat timeout (10s) — falling back to main thread');
          resolveOnce(null);
        }, 10_000);
      } else if (event.data.type === 'complete') {
        // Rehydrate event dates from ISO strings
        const events: Event[] = event.data.events.map((e: any) => ({
          ...e,
          event_at: e.event_at ? new Date(e.event_at) : new Date(),
        }));
        resolveOnce({ events, stats: event.data.stats });
      } else if (event.data.type === 'error') {
        console.error('[Event Generation] Worker error:', event.data.error);
        resolveOnce(null);
      }
    };

    worker.addEventListener('message', messageHandler);
    worker.addEventListener('error', errorHandler);

    // Delay postMessage to let MIME errors fire BEFORE the expensive structured
    // clone of 50K candidates (~3-5s blocking). MIME errors fire within ~10ms
    // of Worker creation. If the error fires during this delay, errorHandler
    // resolves with null immediately and postMessage is skipped entirely.
    setTimeout(() => {
      if (resolved) return; // errorHandler already fired
      if (!getEventGenWorker()) {
        console.log('[Event Generation] Worker died before postMessage');
        resolveOnce(null);
        return;
      }
      try {
        // Slim payload — only fields used by generateEventsFromCandidates.
        // Drops ~60% of candidate fields and ~90% of requisition fields,
        // reducing structured clone time proportionally.
        const slimCandidates = candidates.map((c: any) => ({
          candidate_id: c.candidate_id,
          req_id: c.req_id,
          applied_at: c.applied_at,
          current_stage: c.current_stage,
          current_stage_entered_at: c.current_stage_entered_at,
          disposition: c.disposition,
          hired_at: c.hired_at,
          offer_extended_at: c.offer_extended_at,
          offer_accepted_at: c.offer_accepted_at,
          stage_timestamps: c.stage_timestamps,
        }));
        const slimRequisitions = requisitions.map((r: any) => ({
          req_id: r.req_id,
          hiring_manager_id: r.hiring_manager_id,
        }));
        console.time('[Event Generation] postMessage (slim payload)');
        worker.postMessage({ id, candidates: slimCandidates, requisitions: slimRequisitions, allowSynthesis });
        console.timeEnd('[Event Generation] postMessage (slim payload)');
        // Start ack timeout AFTER postMessage succeeds — structured clone
        // is synchronous and can take 3-5s for large payloads. Starting
        // the timer before would false-trigger on normal large datasets.
        timeoutId = setTimeout(() => {
          console.warn('[Event Generation] Worker ack timeout (3s) — falling back to main thread');
          resolveOnce(null);
        }, 3000);
      } catch (err) {
        console.error('[Event Generation] postMessage failed:', err);
        resolveOnce(null);
      }
    }, 100);
  });
}
