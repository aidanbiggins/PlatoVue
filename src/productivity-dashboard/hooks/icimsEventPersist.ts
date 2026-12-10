/**
 * icimsEventPersist — Supabase persistence for synthesized iCIMS events.
 *
 * Extracted from useIcimsEventSynthesis to keep import.meta.url out of this
 * file so it can be tested under Jest.
 */

import type { Event } from '../types';
import { isIcimsPersistAborted } from './icimsAbort';
import type { SynthesisProgressCallback } from './icimsAbort';

// ===== PERSIST-IN-FLIGHT GUARD =====
let persistsInFlight = 0;

function onBeforeUnload(e: BeforeUnloadEvent) {
  if (persistsInFlight > 0) {
    e.preventDefault();
    e.returnValue = 'Events are still saving to the database.';
  }
}

if (typeof window !== 'undefined') {
  window.addEventListener('beforeunload', onBeforeUnload);
}

/** Upsert event chunks in parallel batches. */
export async function upsertBatch(
  supabase: any,
  batch: any[][],
  batchStart: number
): Promise<number> {
  let failures = 0;
  const promises = batch.map((chunk, idx) => {
    const chunkNum = batchStart + idx + 1;
    const timeoutPromise = new Promise((_, reject) =>
      setTimeout(() => reject(new Error('Upsert timeout')), 30000)
    );
    return Promise.race([
      supabase.from('events').upsert(chunk),
      timeoutPromise,
    ]).then((response: any) => {
      if (response?.error) {
        console.error(`[iCIMS Synthesis] DB error (chunk ${chunkNum}):`, response.error);
        failures++;
      }
    }).catch((err: unknown) => {
      console.warn(`[iCIMS Synthesis] Chunk ${chunkNum} failed:`, err instanceof Error ? err.message : err);
      failures++;
    });
  });
  await Promise.all(promises);
  return failures;
}

/** Result of persistToSupabase — tracks partial failures. */
export interface PersistResult {
  failedEventChunks: number;
  failedCandidateChunks: number;
  totalEventChunks: number;
  totalCandidateChunks: number;
  aborted: boolean;
}

/**
 * Persist synthesized events + candidate stage updates to Supabase.
 * Blocking — does not return until all writes are done (or aborted).
 * Returns failure counts so the caller can surface partial persistence.
 */
export async function persistToSupabase(
  events: Event[],
  stageUpdates: Array<{ candidate_id: string; current_stage: string; current_stage_entered_at: string }>,
  orgId: string,
  onProgress?: SynthesisProgressCallback
): Promise<PersistResult> {
  const result: PersistResult = {
    failedEventChunks: 0,
    failedCandidateChunks: 0,
    totalEventChunks: 0,
    totalCandidateChunks: 0,
    aborted: false,
  };

  persistsInFlight++;
  try {
    console.log(`[iCIMS Synthesis] Persisting ${events.length} events to Supabase...`);
    const dbEvents = events.map(e => ({
      event_id: e.event_id,
      candidate_id: e.candidate_id,
      req_id: e.req_id,
      event_type: e.event_type,
      from_stage: e.from_stage,
      to_stage: e.to_stage,
      actor_user_id: e.actor_user_id,
      event_at: e.event_at,
      metadata: e.metadata_json ? JSON.parse(e.metadata_json) : null,
      organization_id: orgId,
    }));

    const { supabase } = await import('../../lib/supabase');
    if (!supabase) return result;

    const chunkSize = 2000;
    const concurrency = 3;

    // Build event chunks
    const eventChunks: any[][] = [];
    for (let i = 0; i < dbEvents.length; i += chunkSize) {
      eventChunks.push(dbEvents.slice(i, i + chunkSize));
    }

    // Build candidate stage chunks
    const candChunks: any[][] = [];
    if (stageUpdates.length > 0) {
      const candUpdates = stageUpdates.map(u => ({
        candidate_id: u.candidate_id,
        current_stage: u.current_stage,
        current_stage_entered_at: u.current_stage_entered_at,
        organization_id: orgId,
      }));
      for (let i = 0; i < candUpdates.length; i += chunkSize) {
        candChunks.push(candUpdates.slice(i, i + chunkSize));
      }
    }

    result.totalEventChunks = eventChunks.length;
    result.totalCandidateChunks = candChunks.length;
    const totalChunks = eventChunks.length + candChunks.length;
    let completedChunks = 0;

    // Persist event chunks
    for (let batchStart = 0; batchStart < eventChunks.length; batchStart += concurrency) {
      if (isIcimsPersistAborted()) {
        console.warn(`[iCIMS Synthesis] Persist aborted after ${completedChunks}/${totalChunks} chunks`);
        result.aborted = true;
        return result;
      }

      const batch = eventChunks.slice(batchStart, batchStart + concurrency);
      const batchFailures = await upsertBatch(supabase, batch, batchStart);
      result.failedEventChunks += batchFailures;
      completedChunks += batch.length;
      onProgress?.('persist', completedChunks, totalChunks);
    }

    if (result.failedEventChunks > 0) {
      console.warn(`[iCIMS Synthesis] Event persist completed with ${result.failedEventChunks}/${eventChunks.length} failed chunks`);
    } else {
      console.log('[iCIMS Synthesis] Persisted events to Supabase');
    }

    // Persist candidate stage updates (included in total progress)
    for (const chunk of candChunks) {
      if (isIcimsPersistAborted()) {
        result.aborted = true;
        break;
      }
      const { error: candError } = await supabase.from('candidates').upsert(chunk, { onConflict: 'candidate_id,organization_id' });
      if (candError) {
        console.warn('[iCIMS Synthesis] Candidate stage persist failed:', candError);
        result.failedCandidateChunks++;
      }
      completedChunks++;
      onProgress?.('persist', completedChunks, totalChunks);
    }
  } catch (err) {
    console.error('[iCIMS Synthesis] Persist failed:', err);
  } finally {
    persistsInFlight = Math.max(0, persistsInFlight - 1);
  }

  return result;
}
