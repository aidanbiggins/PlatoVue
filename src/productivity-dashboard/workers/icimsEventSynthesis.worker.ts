/**
 * iCIMS Event Synthesis Worker
 *
 * Synthesizes events from iCIMS timestamp columns (Last Interview, Last Offer, etc.)
 * off the main thread. Receives raw CSV + accepted candidates, parses with PapaParse,
 * produces chained STAGE_CHANGE events, and posts results back.
 *
 * Follows the same ack → progress → complete/error protocol as eventGeneration.worker.ts.
 */

// Weeks start on Monday everywhere in PlatoVue. The main bundle loads this
// setting at startup; a worker is its own bundle and must load it too, or
// every weekly number it computes starts on Sunday while the drawers that
// open those numbers start on Monday: the chart said 8 for one week and
// the drawer listed 1 from the week before it.
import '../../weekStart';
import Papa from 'papaparse';
import {
  ICIMS_STAGE_COLUMNS,
  normalizeColumnName,
  applicationKeyer,
  stripImportNamespace,
  parseISODate,
} from '../services/icimsCsvShared';
import { EventType } from '../types/entities';
import type { ColumnMappingConfig } from '../types/config';

/* eslint-disable no-restricted-globals */
const ctx: Worker = self as any;

// ===== MESSAGE TYPES =====

interface SerializedCandidate {
  candidate_id: string;
  req_id: string;
  applied_at: string | null;
  current_stage: string;
  current_stage_entered_at: string | null;
}

interface WorkerInMessage {
  id: string;
  candidatesCsv: string;
  acceptedCandidateIds: string[];
  acceptedCandidates: SerializedCandidate[];
  customMappings?: ColumnMappingConfig;
}

interface SynthesizedEvent {
  event_id: string;
  candidate_id: string;
  req_id: string;
  event_type: string;
  from_stage: string | null;
  to_stage: string;
  actor_user_id: string;
  event_at: string; // ISO string — rehydrated on main thread
  metadata_json: string | null;
}

interface CandidateStageUpdate {
  candidate_id: string;
  current_stage: string;
  current_stage_entered_at: string; // ISO string
}

// ===== HANDLER =====

ctx.addEventListener('message', (event: MessageEvent<WorkerInMessage>) => {
  const { id, candidatesCsv, acceptedCandidateIds, acceptedCandidates, customMappings } = event.data;

  // Ack immediately
  ctx.postMessage({ id, type: 'started' });

  try {
    // Parse CSV with normalized headers
    const parsed = Papa.parse<Record<string, string>>(candidatesCsv, {
      header: true,
      skipEmptyLines: true,
      transformHeader: (h: string) => normalizeColumnName(h, customMappings),
    });

    const rows = parsed.data;
    const fields = parsed.meta.fields || [];
    const headerSet = new Set(fields);

    // Detect which iCIMS stage columns are present
    const presentStageColumns = ICIMS_STAGE_COLUMNS.filter(sc => headerSet.has(sc.column));
    if (presentStageColumns.length === 0) {
      ctx.postMessage({ id, type: 'complete', events: [], updatedCandidates: [] });
      return;
    }

    // Build lookup structures, by the row key the parser gave each candidate
    // (applicationKeyer), without any import namespace.
    const acceptedIdSet = new Set(acceptedCandidateIds.map(stripImportNamespace));
    const candidateMap = new Map<string, SerializedCandidate>();
    for (const c of acceptedCandidates) {
      candidateMap.set(stripImportNamespace(c.candidate_id), c);
    }
    const keyOf = applicationKeyer(rows);

    const events: SynthesizedEvent[] = [];
    const stageUpdates: CandidateStageUpdate[] = [];
    const processedIds = new Set<string>();

    const PROGRESS_INTERVAL = 5000;

    for (let i = 0; i < rows.length; i++) {
      // Progress every 5K rows
      if (i > 0 && i % PROGRESS_INTERVAL === 0) {
        ctx.postMessage({
          id,
          type: 'progress',
          processed: i,
          total: rows.length,
          eventsGenerated: events.length,
        });
      }

      const raw = rows[i];
      const rawId = keyOf(raw);
      if (!rawId) continue;

      // Skip duplicates — mirrors parseCandidates dedup
      if (processedIds.has(rawId)) continue;
      processedIds.add(rawId);

      // Only process candidates that survived parseCandidates
      if (!acceptedIdSet.has(rawId)) continue;

      const candidate = candidateMap.get(rawId);
      if (!candidate) continue;

      const candidateId = candidate.candidate_id;
      const reqId = candidate.req_id;

      // Event 1: Application (only if real applied date — never fabricate)
      const appliedAt = candidate.applied_at ? new Date(candidate.applied_at) : null;
      if (appliedAt) {
        events.push({
          event_id: `evt_app_${candidateId}`,
          candidate_id: candidateId,
          req_id: reqId,
          event_type: EventType.STAGE_CHANGE,
          from_stage: null,
          to_stage: 'Application',
          actor_user_id: 'system',
          event_at: appliedAt.toISOString(),
          metadata_json: null,
        });
      }

      // Event 2: Inferred current-stage (if different from application and has a date)
      const currentStage = candidate.current_stage || '';
      const currentStageEnteredAt = candidate.current_stage_entered_at
        ? new Date(candidate.current_stage_entered_at)
        : null;
      if (
        currentStage.toLowerCase() !== 'application' &&
        currentStage.toLowerCase() !== 'applied' &&
        currentStageEnteredAt
      ) {
        events.push({
          event_id: `evt_stage_${candidateId}_curr`,
          candidate_id: candidateId,
          req_id: reqId,
          event_type: EventType.STAGE_CHANGE,
          from_stage: 'Application',
          to_stage: currentStage,
          actor_user_id: 'system',
          event_at: currentStageEnteredAt.toISOString(),
          metadata_json: null,
        });
      }

      // Events 3+: iCIMS stage timestamp columns
      const stageEvents: Array<{ stage: string; date: Date }> = [];

      for (const stageCol of presentStageColumns) {
        const colValue = raw[stageCol.column]?.trim();
        if (colValue) {
          const stageDate = parseISODate(colValue);
          if (stageDate) {
            stageEvents.push({ stage: stageCol.stage, date: stageDate });
          }
        }
      }

      // Sort by date and emit chained STAGE_CHANGE events
      stageEvents.sort((a, b) => a.date.getTime() - b.date.getTime());

      let previousStage = 'Application';
      stageEvents.forEach((se, idx) => {
        events.push({
          event_id: `evt_icims_${candidateId}_${idx}`,
          candidate_id: candidateId,
          req_id: reqId,
          event_type: EventType.STAGE_CHANGE,
          from_stage: previousStage,
          to_stage: se.stage,
          actor_user_id: 'system',
          event_at: se.date.toISOString(),
          metadata_json: JSON.stringify({ source: 'icims_timestamp' }),
        });
        previousStage = se.stage;
      });

      // Track candidate stage update if latest iCIMS event is newer
      if (stageEvents.length > 0) {
        const latestStage = stageEvents[stageEvents.length - 1];
        if (!currentStageEnteredAt || latestStage.date > currentStageEnteredAt) {
          stageUpdates.push({
            candidate_id: candidateId,
            current_stage: latestStage.stage,
            current_stage_entered_at: latestStage.date.toISOString(),
          });
        }
      }
    }

    ctx.postMessage({
      id,
      type: 'complete',
      events,
      updatedCandidates: stageUpdates,
    });
  } catch (err) {
    ctx.postMessage({
      id,
      type: 'error',
      error: err instanceof Error ? err.message : String(err),
    });
  }
});
