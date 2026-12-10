'use client';

/**
 * Evidence plumbing for the Bottlenecks & SLAs screen.
 *
 * Every count here is a count of stage stays (dwell records): a candidate,
 * the stage, and when the stay began. The SLA summariser leaves those
 * records beside each number; this turns them into rows for the shared
 * evidence drawer, dated by the stage entry.
 */

import { useCallback, useMemo } from 'react';
import { useDashboard } from '../../../hooks/useDashboardContext';
import { useEvidence } from '../evidence';
import { evidenceLookup, evidenceRowsForRefs, evidenceSection } from '../../../services/evidenceRows';
import type { EventCoverage } from '../../../services/slaAttributionService';
import type { EvidenceRef, EvidenceRequest, EvidenceRow, EvidenceSectionSpec, EvidenceShape } from '../../../types/evidence';
import type { SnapshotCoverage } from '../../../types/slaTypes';
import { humanizeId } from '../assistant/answerFormat';

/** A stage key as the screen names it ("HM_SCREEN" → "HM screen"); display only, never a key. */
export const stageName = (stageKey: string): string => humanizeId(stageKey);

/**
 * Median of a list of hours over SLA; null for an empty list (no breach has
 * no typical overage, and 0 would claim it was on time). Many stays summed
 * into one figure ("14,888d over SLA") is a number no one can act on; the
 * typical case and the worst case are, as the requisition drawer reports.
 */
export function medianHours(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

/** What a stage stay needs to become a row: who, which stage, when it began. */
export interface DwellLike {
  candidate_id: string;
  stage_key: string;
  entered_at: Date;
}

/** Stage stays as evidence refs: dated by the entry, labelled with the stay's stage. */
export function dwellRefs(records: DwellLike[]): EvidenceRef[] {
  return records.map((r) => ({ candidateId: r.candidate_id, at: r.entered_at, stage: r.stage_key }));
}

/**
 * The candidates an event-coverage check counted, when the coverage is that
 * kind. Snapshot coverage counts uploads, not people, so it has no rows.
 */
export function eventCoverageIds(coverage: SnapshotCoverage): { active: string[]; withEntry: string[] } | null {
  const ec = coverage as Partial<EventCoverage>;
  if (!Array.isArray(ec.active_candidate_ids) || !Array.isArray(ec.candidate_ids_with_stage_entry)) return null;
  return { active: ec.active_candidate_ids, withEntry: ec.candidate_ids_with_stage_entry };
}

export interface DwellEvidenceTools {
  openEvidence: (request: EvidenceRequest) => void;
  /**
   * The active candidates behind a stage-entry coverage number: those whose
   * current stage has an entry event, and those whose stay cannot be timed.
   * Does nothing for snapshot coverage, which has no people behind it.
   */
  openCoverage: (coverage: SnapshotCoverage) => void;
  rowsForRefs: (refs: EvidenceRef[]) => EvidenceRow[];
  sectionFor: (key: string, label: string, refs: EvidenceRef[], dateHeader?: string, shape?: EvidenceShape) => EvidenceSectionSpec;
  /** One section from stage stays, dated by the entry into the stage. */
  sectionForRecords: (key: string, label: string, records: DwellLike[]) => EvidenceSectionSpec;
}

export function useDwellEvidence(): DwellEvidenceTools {
  const { state } = useDashboard();
  const { requisitions, candidates, users } = state.dataStore;
  const { openEvidence } = useEvidence();
  const lookup = useMemo(() => evidenceLookup(requisitions ?? [], users ?? []), [requisitions, users]);
  const candidateById = useMemo(
    () => new Map((candidates ?? []).map((c) => [c.candidate_id, c])),
    [candidates]
  );

  const rowsForRefs = useCallback(
    (refs: EvidenceRef[]) => evidenceRowsForRefs(refs, candidateById, lookup),
    [candidateById, lookup]
  );

  const sectionFor = useCallback(
    (key: string, label: string, refs: EvidenceRef[], dateHeader = 'Entered on', shape: EvidenceShape = 'people') =>
      evidenceSection(key, label, rowsForRefs(refs), dateHeader, shape),
    [rowsForRefs]
  );

  const sectionForRecords = useCallback(
    (key: string, label: string, records: DwellLike[]) => sectionFor(key, label, dwellRefs(records), 'Entered on'),
    [sectionFor]
  );

  const openCoverage = useCallback(
    (coverage: SnapshotCoverage) => {
      const ids = eventCoverageIds(coverage);
      if (!ids) return;
      const withEntry = new Set(ids.withEntry);
      const ref = (candidateId: string) => ({ candidateId, at: null });
      openEvidence({
        title: 'Stage-entry coverage',
        subtitle: 'SLA tracking',
        description: 'Active candidates on the visible requisitions: those whose current stage has an entry event, and those whose stay cannot be timed because it has none.',
        sections: [
          sectionFor('with', 'With stage-entry event', ids.withEntry.map(ref), 'Date'),
          sectionFor('without', 'Without stage-entry event', ids.active.filter((id) => !withEntry.has(id)).map(ref), 'Date'),
        ],
        note: 'A stay with no entry event has no start, so it is left out of every SLA number rather than dated.',
      });
    },
    [openEvidence, sectionFor]
  );

  return useMemo(
    () => ({ openEvidence, openCoverage, rowsForRefs, sectionFor, sectionForRecords }),
    [openEvidence, openCoverage, rowsForRefs, sectionFor, sectionForRecords]
  );
}

/** A number inside a card that opens its rows: inline, 44px tall, no chrome until hovered. */
export const INLINE_EVIDENCE_BUTTON =
  'inline-flex min-h-[44px] items-center rounded-md px-1 -mx-1 text-left hover:bg-muted/50 transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring/50';

/** The note every stage-stay drawer carries. */
export const DWELL_NOTE = 'A candidate who entered a stage more than once appears once per stay. Stays are dated by the entry into the stage.';
