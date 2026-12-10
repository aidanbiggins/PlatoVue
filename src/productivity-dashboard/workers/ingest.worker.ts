/**
 * Ingest Worker
 *
 * Runs the row transform, coverage pass and enrichment pipeline off the main
 * thread. For a 200k-candidate org this is ~1.5s that used to freeze the UI
 * between the rows arriving and the dashboard painting.
 *
 * The whole pipeline is `ingestSync` in services/ingestService.ts — the same
 * function the main-thread fallback runs, so the two paths cannot drift.
 */

// Weeks start on Monday everywhere in PlatoVue. The main bundle loads this
// setting at startup; a worker is its own bundle and must load it too, or
// every weekly number it computes starts on Sunday while the drawers that
// open those numbers start on Monday: the chart said 8 for one week and
// the drawer listed 1 from the week before it.
import '../../weekStart';
import { ingestSync, epochifyIngestResult } from '../services/ingestPipeline';

/* eslint-disable no-restricted-globals */
const ctx: Worker = self as any;

interface IngestWorkerMessage {
  type: 'ingest';
  id: string;
  raw: { requisitions: any[]; candidates: any[]; events: any[]; users: any[] };
  orgId: string;
  isDemo?: boolean;
  config?: any;
}

ctx.addEventListener('message', (event: MessageEvent<IngestWorkerMessage>) => {
  const data = event.data;
  if (!data || data.type !== 'ingest') return;
  const { id, raw, orgId, isDemo, config } = data;

  // Ack immediately so the main thread knows the Worker is alive.
  ctx.postMessage({ type: 'ack', id });

  try {
    const result = ingestSync({ raw, orgId, isDemo: !!isDemo, config });
    ctx.postMessage({ type: 'ingested', id, data: epochifyIngestResult(result) });
  } catch (err: any) {
    ctx.postMessage({ type: 'error', id, error: err?.message ?? String(err) });
  }
});

export {};
