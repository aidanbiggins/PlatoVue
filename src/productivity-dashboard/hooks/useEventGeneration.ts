// Event generation and demo snapshot hook
// Extracted from useDashboardContext.tsx — generates events from candidates,
// persists to Supabase, and regenerates demo snapshots.
//
// Event generation runs in a Web Worker to keep the UI responsive.
// Falls back to main thread if the worker fails to load.

import { useCallback, useEffect, useRef } from 'react';
import { DashboardState, Event } from '../types';
import {
  generateEventsFromCandidates,
  isEventGenerationNeeded,
  EventGenerationProgress,
} from '../services';
import { generateSnapshotsFromLoadedData } from '../utils/sampleDataGenerator';
import { computeCoverageMetrics } from '../services/coverageMetricsService';
import { generateRepairSuggestions } from '../services/repairSuggestionsService';
import { invalidateCache } from '../services/dataCache';
import type { DashboardAction } from './useDashboardContext';
import type { PersistenceProgress } from './useDashboardContext';

import { runInWorker } from './eventGenerationWorkerClient';

// ===== PERSIST-IN-FLIGHT GUARD =====
// Counter (not boolean) so concurrent persists don't clear each other.
// Prevents silent data loss if the tab closes mid-persist.
let persistsInFlight = 0;

function onBeforeUnload(e: BeforeUnloadEvent) {
  if (persistsInFlight > 0) {
    e.preventDefault();
    // Modern browsers ignore custom messages, but returnValue is required
    e.returnValue = 'Events are still saving to the database.';
  }
}

// Installed once per module; removed when no longer needed.
if (typeof window !== 'undefined') {
  window.addEventListener('beforeunload', onBeforeUnload);
}

/** Upsert a batch of event chunks in parallel, returning the number of failures. */
async function upsertBatch(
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
      timeoutPromise
    ]).then((response: any) => {
      if (response?.error) {
        console.error(`[Event Generation] DB error (chunk ${chunkNum}):`, response.error);
        failures++;
      }
    }).catch((err: unknown) => {
      console.warn(`[Event Generation] Chunk ${chunkNum} failed:`, err instanceof Error ? err.message : err);
      failures++;
    });
  });
  await Promise.all(promises);
  return failures;
}

export function useEventGeneration(
  state: DashboardState,
  dispatch: React.Dispatch<DashboardAction>,
  currentOrg: { id: string } | null
) {
  const scopeRef = useRef({ orgId: currentOrg?.id, candidates: state.dataStore.candidates, requisitions: state.dataStore.requisitions });
  if (scopeRef.current.orgId !== currentOrg?.id || scopeRef.current.candidates !== state.dataStore.candidates || scopeRef.current.requisitions !== state.dataStore.requisitions) {
    scopeRef.current = { orgId: currentOrg?.id, candidates: state.dataStore.candidates, requisitions: state.dataStore.requisitions };
  }
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  const generateEvents = useCallback(async (
    onProgress?: (progress: EventGenerationProgress) => void,
    onPersistProgress?: (progress: PersistenceProgress) => void,
    options?: { skipPersist?: boolean }
  ): Promise<{ success: boolean; eventsGenerated: number; error?: string }> => {
    const scope = scopeRef.current;
    const isCurrent = () => mountedRef.current && scopeRef.current === scope;
    const cancelled = { success: false, eventsGenerated: 0, error: 'The data or organization changed. Generate activity again for the current view.' };
    const reportProgress = (progress: EventGenerationProgress) => { if (isCurrent()) onProgress?.(progress); };
    const reportPersistence = (progress: PersistenceProgress) => { if (isCurrent()) onPersistProgress?.(progress); };
    const { candidates, requisitions } = state.dataStore;
    // Only demo data may invent timestamps; real imports get only the
    // events their source dates support (data truth policy).
    const allowSynthesis = state.dataStore.importSource === 'demo';

    if (candidates.length === 0) {
      return { success: false, eventsGenerated: 0, error: 'No candidates to generate events from' };
    }

    const startTime = Date.now();
    console.log(`[Event Generation] Starting for ${candidates.length} candidates...`);
    if (typeof performance !== 'undefined' && performance.mark) performance.mark('event-generation-start');

    // Report generation phase
    reportPersistence({ phase: 'generating', current: 0, total: candidates.length, eventsGenerated: 0, startTime });

    try {
      // Try Web Worker first (keeps UI responsive), fall back to main thread
      let result: { events: Event[]; stats: Record<string, number> };

      const workerResult = await runInWorker(candidates, requisitions, (progress) => {
        reportProgress(progress);
        reportPersistence({ phase: 'generating', current: progress.processed, total: progress.total, eventsGenerated: progress.eventsGenerated, startTime });
      }, allowSynthesis);

      if (!isCurrent()) return cancelled;

      if (workerResult) {
        result = workerResult;
        console.log(`[Event Generation] Worker generated ${result.stats.eventsGenerated ?? result.events.length} events`);
      } else {
        // Fallback: run on main thread (will block UI but still works)
        console.log('[Event Generation] Falling back to main thread');
        const mainResult = await generateEventsFromCandidates(candidates, requisitions, (progress) => {
          reportProgress(progress);
          reportPersistence({ phase: 'generating', current: progress.processed, total: progress.total, eventsGenerated: progress.eventsGenerated, startTime });
        }, { allowSynthesis });
        result = mainResult;
      }

      if (!isCurrent()) return cancelled;
      console.log(`[Event Generation] Generated ${result.stats.eventsGenerated ?? result.events.length} events`);
      console.log('[Event Generation] Stats:', result.stats);

      // Add events to state
      dispatch({ type: 'ADD_EVENTS', payload: result.events });

      // Invalidate cache so next load includes the new events
      if (currentOrg?.id) {
        invalidateCache(currentOrg.id).catch(() => {});
      }

      // Persist to Supabase in the background — events are already in state,
      // so the UI is fully usable while persistence runs.
      if (currentOrg?.id && result.events.length > 0 && !options?.skipPersist) {
        const orgId = currentOrg.id;
        const eventsToSave = result.events;
        const eventsGenerated = result.stats.eventsGenerated;

        // Background persist — doesn't block the return, but tracks in-flight
        // status so beforeunload can warn if tab closes mid-persist.
        persistsInFlight++;
        (async () => {
          try {
            console.log('[Event Generation] Persisting to Supabase...');

            const dbEvents = eventsToSave.map(e => ({
              event_id: e.event_id,
              candidate_id: e.candidate_id,
              req_id: e.req_id,
              event_type: e.event_type,
              from_stage: e.from_stage,
              to_stage: e.to_stage,
              actor_user_id: e.actor_user_id,
              event_at: e.event_at,
              metadata: e.metadata_json ? JSON.parse(e.metadata_json) : null,
              organization_id: orgId
            }));

            const { supabase } = await import('../../lib/supabase');
            if (!supabase) return;

            const chunkSize = 2000;
            const concurrency = 3;
            const chunks: any[][] = [];
            for (let i = 0; i < dbEvents.length; i += chunkSize) {
              chunks.push(dbEvents.slice(i, i + chunkSize));
            }
            console.log(`[Event Generation] Persisting ${dbEvents.length} events in ${chunks.length} chunks (concurrency=${concurrency})...`);

            reportPersistence({ phase: 'persisting', current: 0, total: chunks.length, eventsGenerated, startTime });

            let chunksCompleted = 0;
            let failedChunks = 0;
            for (let batchStart = 0; batchStart < chunks.length; batchStart += concurrency) {
              const batch = chunks.slice(batchStart, batchStart + concurrency);
              const batchFailures = await upsertBatch(supabase, batch, batchStart);
              failedChunks += batchFailures;
              chunksCompleted += batch.length;
              reportPersistence({ phase: 'persisting', current: chunksCompleted, total: chunks.length, eventsGenerated, startTime });

              if (chunksCompleted % 10 === 0 || chunksCompleted === chunks.length) {
                console.log(`[Event Generation] Persisted ${chunksCompleted}/${chunks.length} chunks`);
              }
            }
            if (failedChunks > 0) {
              console.warn(`[Event Generation] Persist completed with ${failedChunks}/${chunks.length} failed chunks`);
            } else {
              console.log('[Event Generation] Persisted to Supabase');
            }
          } catch (err) {
            console.error('[Event Generation] Background persist failed:', err);
          } finally {
            persistsInFlight = Math.max(0, persistsInFlight - 1);
          }
        })();
      }

      if (typeof performance !== 'undefined' && performance.mark) {
        performance.mark('event-generation-end');
        performance.measure('event-generation', 'event-generation-start', 'event-generation-end');
      }
      return { success: true, eventsGenerated: result.stats.eventsGenerated };
    } catch (error: any) {
      console.error('[Event Generation] Error:', error);
      return { success: false, eventsGenerated: 0, error: error.message || 'Event generation failed' };
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.dataStore.candidates, state.dataStore.requisitions, currentOrg?.id, dispatch]);

  // Check if event generation is needed
  const needsEventGeneration = isEventGenerationNeeded(
    state.dataStore.candidates.length,
    state.dataStore.events.length
  );

  // Regenerate snapshots from current data (for SLA tracking)
  const regenerateDemoSnapshots = useCallback(() => {
    const { candidates, events, importSource } = state.dataStore;

    if (candidates.length === 0) {
      return { success: false, snapshotCount: 0, eventCount: 0 };
    }

    const orgId = currentOrg?.id || 'demo-org';
    const snapshotData = generateSnapshotsFromLoadedData(candidates, events, orgId);

    // Compute updated coverage metrics
    const snapshotCount = snapshotData.snapshots?.length ?? 1;
    const coverageMetrics = computeCoverageMetrics(
      state.dataStore.requisitions,
      state.dataStore.candidates,
      state.dataStore.events,
      state.dataStore.users,
      snapshotCount
    );
    const repairSuggestions = generateRepairSuggestions(
      { unmappedColumns: [], unmappedStages: [], snapshotDate: new Date(), snapshotDateSource: 'import_date' },
      coverageMetrics
    );

    // Dispatch to update state with new snapshots
    // Keep the original importSource (don't force to 'demo')
    dispatch({
      type: 'IMPORT_DATA',
      payload: {
        requisitions: state.dataStore.requisitions,
        candidates: state.dataStore.candidates,
        events: state.dataStore.events,
        users: state.dataStore.users,
        isDemo: importSource === 'demo',
        snapshots: snapshotData.snapshots,
        snapshotEvents: snapshotData.snapshotEvents,
        coverageMetrics,
        repairSuggestions,
      }
    });

    return {
      success: true,
      snapshotCount: snapshotData.snapshots.length,
      eventCount: snapshotData.snapshotEvents.length
    };
  }, [state.dataStore, currentOrg?.id, dispatch]);

  return { generateEvents, needsEventGeneration, regenerateDemoSnapshots };
}
