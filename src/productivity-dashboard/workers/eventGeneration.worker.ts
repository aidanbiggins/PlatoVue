/**
 * Event Generation Worker
 *
 * Runs event generation off the main thread to keep the UI responsive.
 * Receives serialized candidates/requisitions, generates events, and posts results back.
 *
 * Follows the same pattern as forecasting.worker.ts.
 */

// Weeks start on Monday everywhere in PlatoVue. The main bundle loads this
// setting at startup; a worker is its own bundle and must load it too, or
// every weekly number it computes starts on Sunday while the drawers that
// open those numbers start on Monday: the chart said 8 for one week and
// the drawer listed 1 from the week before it.
import '../../weekStart';
import {
  generateEventsFromCandidates,
  EventGenerationProgress,
} from '../services/eventGeneration';
import type { Candidate, Requisition } from '../types';

/* eslint-disable no-restricted-globals */
const ctx: Worker = self as any;

interface WorkerMessage {
  id: string;
  candidates: any[]; // Serialized Candidate[] (Dates as ISO strings)
  requisitions: any[]; // Serialized Requisition[] (Dates as ISO strings)
  /** Demo data only: invent timestamps for candidates without any. */
  allowSynthesis?: boolean;
}

interface WorkerProgressResponse {
  id: string;
  type: 'progress';
  progress: EventGenerationProgress;
}

interface WorkerCompleteResponse {
  id: string;
  type: 'complete';
  events: any[]; // Event[] with Dates as ISO strings
  stats: Record<string, number>;
}

interface WorkerErrorResponse {
  id: string;
  type: 'error';
  error: string;
}

/**
 * Rehydrate Date fields from ISO strings (structured clone doesn't preserve Date objects).
 * Same pattern used in dbService.ts for Supabase round-tripping.
 */
function rehydrateCandidateDates(raw: any): Candidate {
  return {
    ...raw,
    applied_at: raw.applied_at ? new Date(raw.applied_at) : null,
    first_contacted_at: raw.first_contacted_at ? new Date(raw.first_contacted_at) : null,
    current_stage_entered_at: raw.current_stage_entered_at ? new Date(raw.current_stage_entered_at) : null,
    hired_at: raw.hired_at ? new Date(raw.hired_at) : null,
    offer_extended_at: raw.offer_extended_at ? new Date(raw.offer_extended_at) : null,
    offer_accepted_at: raw.offer_accepted_at ? new Date(raw.offer_accepted_at) : null,
    rejected_at: raw.rejected_at ? new Date(raw.rejected_at) : null,
    withdrawn_at: raw.withdrawn_at ? new Date(raw.withdrawn_at) : null,
  };
}

function rehydrateRequisitionDates(raw: any): Requisition {
  return {
    ...raw,
    opened_at: raw.opened_at ? new Date(raw.opened_at) : null,
    closed_at: raw.closed_at ? new Date(raw.closed_at) : null,
  };
}

ctx.addEventListener('message', async (event: MessageEvent<WorkerMessage>) => {
  const { id, candidates: rawCandidates, requisitions: rawRequisitions, allowSynthesis } = event.data;

  // Ack immediately so the main thread knows we're alive
  ctx.postMessage({ id, type: 'started' });

  try {
    // Rehydrate Date fields
    const candidates = rawCandidates.map(rehydrateCandidateDates);
    const requisitions = rawRequisitions.map(rehydrateRequisitionDates);

    const result = await generateEventsFromCandidates(
      candidates,
      requisitions,
      (progress: EventGenerationProgress) => {
        const msg: WorkerProgressResponse = { id, type: 'progress', progress };
        ctx.postMessage(msg);
      },
      { allowSynthesis: allowSynthesis === true }
    );

    const msg: WorkerCompleteResponse = {
      id,
      type: 'complete',
      events: result.events,
      stats: result.stats,
    };
    ctx.postMessage(msg);
  } catch (err) {
    const msg: WorkerErrorResponse = {
      id,
      type: 'error',
      error: err instanceof Error ? err.message : String(err),
    };
    ctx.postMessage(msg);
  }
});
