/**
 * useIcimsEventSynthesis — blocking iCIMS event synthesis via Web Worker.
 *
 * When importCsvData sets pendingEventSynthesis=true, the provider calls this hook
 * to synthesize events from iCIMS timestamp columns off the main thread.
 *
 * Falls back to main-thread synthesizeEventsFromParsedRows in dev mode
 * (CRA dev server serves .ts as video/mp2t — Workers always fail).
 *
 * After completion, dispatches:
 *   ADD_EVENTS — appends events to state
 *   UPDATE_CANDIDATE_STAGES — merges current_stage updates + clears pendingIcimsSynthesis
 *   SET_COVERAGE_METRICS — recomputed coverage
 *
 * Persists events to Supabase as part of the import flow (blocking, not fire-and-forget).
 */

import { useCallback, useRef, useEffect } from 'react';
import { DashboardState, Event, Candidate } from '../types';
import type { IcimsSynthesisImportContext } from '../types/icimsSynthesis';
import { synthesizeEventsFromParsedRows } from '../services/csvParser';
import { normalizeColumnName } from '../services/icimsCsvShared';
import { computeCoverageMetrics } from '../services/coverageMetricsService';
import { generateRepairSuggestions } from '../services/repairSuggestionsService';
import { invalidateCache } from '../services/dataCache';
import type { DashboardAction } from './useDashboardContext';
import type { ColumnMappingConfig } from '../types/config';
import type { CoverageMetrics, RepairSuggestion } from '../types/resilientImportTypes';
import { resetIcimsPersistAbort, SynthesisProgressCallback } from './icimsAbort';
import { persistToSupabase } from './icimsEventPersist';
import { runInWorker } from './icimsWorkerClient';

/** Fresh import data passed from useDataLifecycle — avoids stale closure reads. */
export type { IcimsSynthesisImportContext } from '../types/icimsSynthesis';

// Re-export SynthesisProgressCallback for backward compat
export type { SynthesisProgressCallback } from './icimsAbort';

/** Return type includes coverage data so the caller can update the summary. */
export interface SynthesisResult {
  success: boolean;
  cancelled?: boolean;
  eventsGenerated: number;
  coverageMetrics?: CoverageMetrics;
  repairSuggestions?: RepairSuggestion[];
  /** True when some persist chunks failed — events are in state but not all reached Supabase. */
  persistPartialFailure?: boolean;
}

/**
 * Main-thread fallback: parse CSV + synthesize using the existing function.
 */
function synthesizeOnMainThread(
  candidatesCsv: string,
  acceptedCandidates: Candidate[],
  customMappings?: ColumnMappingConfig
): { events: Event[]; updatedCandidates: Array<{ candidate_id: string; current_stage: string; current_stage_entered_at: Date }> } {
  const Papa = require('papaparse');
  const parsed = Papa.parse(candidatesCsv, {
    header: true,
    skipEmptyLines: true,
    transformHeader: (h: string) => normalizeColumnName(h, customMappings),
  });
  const rows = parsed.data as Record<string, string>[];
  const fields: string[] = parsed.meta.fields || [];
  const headerSet = new Set(fields);

  // Take a snapshot of candidate stages before synthesis
  const stagesBefore = new Map(
    acceptedCandidates.map(c => [c.candidate_id, {
      stage: c.current_stage,
      entered: c.current_stage_entered_at?.toISOString() ?? null,
    }])
  );

  const result = synthesizeEventsFromParsedRows(rows, headerSet, acceptedCandidates);

  // Detect which candidates had their stage updated (mutated by synthesizeEventsFromParsedRows)
  const updatedCandidates: Array<{ candidate_id: string; current_stage: string; current_stage_entered_at: Date }> = [];
  for (const c of acceptedCandidates) {
    const before = stagesBefore.get(c.candidate_id);
    if (before && (
      before.stage !== c.current_stage ||
      before.entered !== (c.current_stage_entered_at?.toISOString() ?? null)
    )) {
      updatedCandidates.push({
        candidate_id: c.candidate_id,
        current_stage: c.current_stage,
        current_stage_entered_at: c.current_stage_entered_at!,
      });
    }
  }

  return { events: result.data, updatedCandidates };
}

// ===== HOOK =====

export function useIcimsEventSynthesis(
  state: DashboardState,
  dispatch: React.Dispatch<DashboardAction>,
  currentOrg: { id: string } | null
) {
  const scopeRef = useRef({ orgId: currentOrg?.id ?? null, version: 0 });
  const mountedRef = useRef(true);
  if (scopeRef.current.orgId !== (currentOrg?.id ?? null)) {
    scopeRef.current = { orgId: currentOrg?.id ?? null, version: scopeRef.current.version + 1 };
  }
  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; scopeRef.current.version += 1; };
  }, []);

  const synthesizeIcimsEvents = useCallback(async (
    candidatesCsv: string,
    acceptedCandidates: Candidate[],
    customMappings?: ColumnMappingConfig,
    importContext?: IcimsSynthesisImportContext,
    onProgress?: SynthesisProgressCallback
  ): Promise<SynthesisResult> => {
    const version = ++scopeRef.current.version;
    const isCurrent = () => mountedRef.current && scopeRef.current.version === version && scopeRef.current.orgId === (currentOrg?.id ?? null);
    const cancelled = (): SynthesisResult => ({ success: false, eventsGenerated: 0, cancelled: true });
    const reportProgress: SynthesisProgressCallback = (phase, current, total) => { if (isCurrent()) onProgress?.(phase, current, total); };
    // Reset abort flag at start of each synthesis
    resetIcimsPersistAbort();

    const acceptedIds = acceptedCandidates.map(c => c.candidate_id);
    console.log(`[iCIMS Synthesis] Starting for ${acceptedCandidates.length} candidates...`);

    try {
      // Try Web Worker first
      const workerResult = await runInWorker(candidatesCsv, acceptedIds, acceptedCandidates, customMappings, reportProgress);
      if (!isCurrent()) return cancelled();

      let events: Event[];
      let stageUpdates: Array<{ candidate_id: string; current_stage: string; current_stage_entered_at: string }>;

      if (workerResult) {
        events = workerResult.events;
        stageUpdates = workerResult.updatedCandidates;
        console.log(`[iCIMS Synthesis] Worker generated ${events.length} events`);
      } else {
        // Fallback: main thread (will block UI)
        console.log('[iCIMS Synthesis] Falling back to main thread');
        const mainResult = synthesizeOnMainThread(candidatesCsv, acceptedCandidates, customMappings);
        events = mainResult.events;
        stageUpdates = mainResult.updatedCandidates.map(u => ({
          ...u,
          current_stage_entered_at: u.current_stage_entered_at.toISOString(),
        }));
        // Report compute complete for main-thread path
        reportProgress('compute', acceptedCandidates.length, acceptedCandidates.length);
      }

      if (events.length === 0) {
        // No iCIMS columns found — clear pending flag
        dispatch({
          type: 'UPDATE_CANDIDATE_STAGES',
          payload: { updates: [] },
        });
        return { success: true, eventsGenerated: 0 };
      }

      // Dispatch ADD_EVENTS to get events into state immediately.
      // DO NOT dispatch UPDATE_CANDIDATE_STAGES yet — that clears
      // pendingIcimsSynthesis in the reducer, which would let the coarse
      // auto-generator fire while persist is still in flight.
      dispatch({ type: 'ADD_EVENTS', payload: events });

      // Recompute coverage metrics using fresh import data (not stale closure state).
      // importContext carries the real requisitions/users/events/unmapped info from
      // the just-completed import. Apply stage updates to acceptedCandidates for accuracy.
      const ctx = importContext ?? {
        requisitions: state.dataStore.requisitions,
        users: state.dataStore.users,
        existingEvents: state.dataStore.events,
        snapshotCount: state.dataStore.snapshots?.length ?? 1,
        unmappedColumns: [],
        unmappedStatuses: undefined,
      };
      const stageUpdateMap = new Map(stageUpdates.map(u => [u.candidate_id, u]));
      const updatedCandidates = acceptedCandidates.map(c => {
        const update = stageUpdateMap.get(c.candidate_id);
        return update
          ? { ...c, current_stage: update.current_stage, current_stage_entered_at: new Date(update.current_stage_entered_at) }
          : c;
      });
      const allEvents = [...ctx.existingEvents, ...events];
      const coverageMetrics = computeCoverageMetrics(
        ctx.requisitions,
        updatedCandidates,
        allEvents,
        ctx.users,
        ctx.snapshotCount
      );
      const repairSuggestions = generateRepairSuggestions(
        {
          unmappedColumns: ctx.unmappedColumns,
          unmappedStages: [],
          unmappedStatuses: ctx.unmappedStatuses,
          snapshotDate: new Date(),
          snapshotDateSource: 'import_date',
        },
        coverageMetrics
      );
      dispatch({
        type: 'SET_COVERAGE_METRICS',
        payload: { coverageMetrics, repairSuggestions },
      });

      // Invalidate cache so next load includes the new events
      if (currentOrg?.id) {
        invalidateCache(currentOrg.id).catch(() => {});
      }

      // Persist to Supabase — BLOCKING (awaited)
      let persistPartialFailure = false;
      if (currentOrg?.id && events.length > 0) {
        const persistResult = await persistToSupabase(events, stageUpdates, currentOrg.id, reportProgress);
        if (!isCurrent()) return cancelled();
        if (persistResult.failedEventChunks > 0 || persistResult.failedCandidateChunks > 0) {
          persistPartialFailure = true;
          console.warn(
            `[iCIMS Synthesis] Partial persist: ${persistResult.failedEventChunks}/${persistResult.totalEventChunks} event chunks failed, ` +
            `${persistResult.failedCandidateChunks}/${persistResult.totalCandidateChunks} candidate chunks failed`
          );
        }
      }

      // NOW clear pendingIcimsSynthesis — all writes are done.
      dispatch({
        type: 'UPDATE_CANDIDATE_STAGES',
        payload: { updates: stageUpdates },
      });

      return {
        success: !persistPartialFailure,
        eventsGenerated: events.length,
        coverageMetrics,
        repairSuggestions,
        persistPartialFailure,
      };
    } catch (error: any) {
      if (!isCurrent()) return cancelled();
      console.error('[iCIMS Synthesis] Error:', error);
      // Clear pending flag even on error
      dispatch({
        type: 'UPDATE_CANDIDATE_STAGES',
        payload: { updates: [] },
      });
      return { success: false, eventsGenerated: 0 };
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.dataStore, currentOrg?.id, dispatch]);

  return { synthesizeIcimsEvents };
}
