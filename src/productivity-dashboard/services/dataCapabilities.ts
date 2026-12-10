/**
 * dataCapabilities — what the loaded data can measure (owner 2026-10-25: a
 * feature the data cannot support is hidden, not shown empty or wrong).
 *
 * Two facts, read from the whole dataset, never a filtered slice:
 *  - interviews: any interview or scorecard record. Report-file imports carry
 *    none, so the calendar, interviewer load, feedback latency, held screens
 *    (the runway's yield, the capacity model's screen time) cannot be measured.
 *  - stageHistory: an application entering two different interview steps
 *    (screen, hiring manager, onsite, final). An import without a stage
 *    history records each application's current stage only; conversion
 *    between steps, time in a step, pace and stage SLAs cannot be measured.
 *
 * The Greenhouse sync and both example datasets record both; on them nothing
 * is hidden.
 */

import type { Event } from '../types/entities';
import { CanonicalStage } from '../types/entities';
import type { StageMappingConfig } from '../types/config';
import { stageEnteredBy } from './enrichment/stageEntry';
import { hasInterviewRecords } from './interviewCalendarService';

export interface DataCapabilities {
  interviews: boolean;
  stageHistory: boolean;
}

export const ALL_CAPABILITIES: DataCapabilities = { interviews: true, stageHistory: true };

const INTERVIEW_STEPS = new Set<CanonicalStage>([CanonicalStage.SCREEN, CanonicalStage.HM_SCREEN, CanonicalStage.ONSITE, CanonicalStage.FINAL]);

export function measureDataCapabilities(events: readonly Event[], mapping: StageMappingConfig): DataCapabilities {
  // Nothing loaded yet: nothing to hide on.
  if (events.length === 0) return ALL_CAPABILITIES;
  const firstStep = new Map<string, CanonicalStage>();
  let stageHistory = false;
  for (const event of events) {
    const stage = stageEnteredBy(event as Event, mapping);
    if (!stage || !INTERVIEW_STEPS.has(stage)) continue;
    const key = `${event.req_id}\u0000${event.candidate_id}`;
    const seen = firstStep.get(key);
    if (seen === undefined) firstStep.set(key, stage);
    else if (seen !== stage) { stageHistory = true; break; }
  }
  return { interviews: hasInterviewRecords(events), stageHistory };
}

/** What a page needs that the data may lack. Pages not listed need neither. */
const PAGE_NEEDS: Record<string, keyof DataCapabilities> = {
  'diagnose:interview-calendar': 'interviews',
  'diagnose:interviewers': 'interviews',
  'plan:capacity': 'interviews',
  'diagnose:bottlenecks': 'stageHistory',
  'diagnose:velocity': 'stageHistory',
  'diagnose:quality': 'stageHistory',
  'plan:forecasting': 'stageHistory',
  'plan:on-track': 'stageHistory',
  'plan:hiring-blueprint': 'stageHistory',
};

const MISSING: Record<keyof DataCapabilities, { title: string; description: string }> = {
  interviews: {
    title: 'This page needs interview records',
    description: 'The loaded data holds no interviews or scorecards, so this page has nothing it can measure. It appears once interviews come in through the Greenhouse connection.',
  },
  stageHistory: {
    title: 'This page needs a stage history',
    description: 'The loaded data records each application’s current stage only, not the date it entered each stage, so this page cannot measure conversion or time between stages. Import a stage history file (Settings › File import) to turn it on.',
  },
};

/** Why the data cannot support this page, or null when it can. */
export function pageDataGap(navId: string, capabilities: DataCapabilities): { title: string; description: string } | null {
  const need = PAGE_NEEDS[navId];
  return need && !capabilities[need] ? MISSING[need] : null;
}
