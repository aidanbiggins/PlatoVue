'use client';

/**
 * Evidence plumbing for the Productivity page (Diagnose > Activity).
 *
 * Three pieces: the report's cells become rows through one context built
 * from the store (`useProductivityEvidenceContext`: one candidate index and
 * one lookup per data load); refs a follow-up list left beside its count
 * become rows over that same context's indexes (`useActivityEvidence`); and
 * Juicebox outreach is read for the report's range and selection
 * (`useProductivityOutreach`), for this page and for the Overview
 * leaderboard, so both show the same outreach numbers.
 */

import React, { useCallback, useMemo } from 'react';
import { useDashboard } from '../../../hooks/useDashboardContext';
import { useOutreach, useOutreachSource } from '../../../hooks/useOutreach';
import { useEvidence } from '../evidence';
import { evidenceLookup, evidenceRowsForRefs, evidenceSection } from '../../../services/evidenceRows';
import { createHMWeightsMap } from '../../../services/complexityScoring';
import type { EvidenceRef, EvidenceRequest, EvidenceRow, EvidenceSectionSpec, EvidenceShape } from '../../../types/evidence';
import type { OutreachSummary, OutreachWindow } from '../../../types/outreach';
import type { RecruiterProductivityReport } from '../../../types/recruiterProductivityTypes';
import type { User } from '../../../types/entities';
import type { ProductivityEvidenceContext } from './productivityEvidence';
import { buildOutreachFacts, type OutreachFacts } from './productivityRows';

export interface ActivityEvidenceTools {
  openEvidence: (request: EvidenceRequest) => void;
  /** Rows for a count's refs; `stage` overrides the stage column for every row. */
  rowsFor: (refs: EvidenceRef[], stage?: string | null) => EvidenceRow[];
  /** One section straight from a count's refs. */
  sectionFor: (key: string, label: string, refs: EvidenceRef[], dateHeader: string, shape?: EvidenceShape) => EvidenceSectionSpec;
}

/** The candidate index and lookup a drawer's rows are built from, built once per data load and shared. */
export type EvidenceIndexes = Pick<ProductivityEvidenceContext, 'candidateById' | 'lookup'>;

/** Drawer tools over indexes the caller already holds (the page's evidence context): nothing is re-indexed here. */
export function useActivityEvidence(indexes: EvidenceIndexes): ActivityEvidenceTools {
  const { openEvidence } = useEvidence();
  const { candidateById, lookup } = indexes;

  const rowsFor = useCallback(
    (refs: EvidenceRef[], stage?: string | null) =>
      evidenceRowsForRefs(refs, candidateById, lookup, stage === undefined ? {} : { stage }),
    [candidateById, lookup]
  );

  const sectionFor = useCallback(
    (key: string, label: string, refs: EvidenceRef[], dateHeader: string, shape: EvidenceShape = 'people') =>
      evidenceSection(key, label, rowsFor(refs), dateHeader, shape),
    [rowsFor]
  );

  return useMemo(() => ({ openEvidence, rowsFor, sectionFor }), [openEvidence, rowsFor, sectionFor]);
}

/**
 * What the report's drawers read: the store's candidates and roles, the
 * scoring config and the HM weights the metrics run scored with. Indexes are
 * built once per data load; rows are built on click. A screen that already
 * holds a candidate index and a lookup over the same store passes them as
 * `shared`, and none is built here.
 */
export function useProductivityEvidenceContext(
  report: RecruiterProductivityReport | null | undefined,
  shared?: EvidenceIndexes,
): ProductivityEvidenceContext | null {
  const { state } = useDashboard();
  const { requisitions, candidates, users, config } = state.dataStore;
  const hmFriction = state.hmFriction;
  const sharedLookup = shared?.lookup;
  const sharedCandidates = shared?.candidateById;
  const lookup = useMemo(() => sharedLookup ?? evidenceLookup(requisitions, users), [sharedLookup, requisitions, users]);
  const candidateById = useMemo(
    () => sharedCandidates ?? new Map((candidates ?? []).map((c) => [c.candidate_id, c])),
    [sharedCandidates, candidates]
  );
  const hmWeights = useMemo(() => createHMWeightsMap(hmFriction ?? []), [hmFriction]);
  return useMemo(
    () => (report ? { report, candidateById, lookup, config, hmWeights } : null),
    [report, candidateById, lookup, config, hmWeights]
  );
}

const NO_USERS: User[] = [];

/**
 * Juicebox outreach for the report's range and Recruiters selection, and what
 * of it can be claimed (complete weeks, per person). The report's own range
 * and selection, not the live filters: after a filter change the previous
 * report stays on screen until the next one lands, and its outreach must
 * describe the same run. With no report yet, the master filters.
 */
export function useProductivityOutreach(
  report?: RecruiterProductivityReport | null,
  /** Weeks to read instead of the report's range (the quality section's last weeks). */
  over?: { startDate: Date; endDate: Date } | null,
): { summary: OutreachSummary; facts: OutreachFacts } {
  const { state, rawDataStore } = useDashboard();
  const range = state.filters?.dateRange;
  const window: OutreachWindow = {
    kind: 'range',
    dateRange: (over ?? (report
      ? { startDate: new Date(report.range.start), endDate: new Date(report.range.end) }
      : { startDate: range?.startDate, endDate: range?.endDate })) as { startDate: Date; endDate: Date },
  };
  const selection = report ? report.selection : (state.filters?.recruiterIds?.length ? state.filters.recruiterIds : null);
  const summary = useOutreach(window, report ? { recruiterIds: report.selection } : {});
  const snapshot = useOutreachSource();
  const users = rawDataStore?.users ?? state.dataStore?.users ?? NO_USERS;
  const selectionKey = (selection ?? []).join(',');
  const facts = useMemo(
    () => buildOutreachFacts(summary, snapshot, users, selection),
    // The selection is keyed by value.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [summary, snapshot, users, selectionKey],
  );
  return { summary, facts };
}

/**
 * A number that opens its rows, inside a table cell or a card: a real button
 * (44px under a thumb) that does not also fire the row's own click.
 */
export function EvidenceStat({
  label,
  children,
  onClick,
  title,
  className,
  hoverClass = 'hover:bg-muted/50',
}: {
  /** The number's name, for the accessible label. */
  label: string;
  children: React.ReactNode;
  onClick: () => void;
  title?: string;
  className?: string;
  /** How it answers a pointer; a tinted tile keeps its tint and takes a ring instead. */
  hoverClass?: string;
}) {
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
      onKeyDown={(e) => e.stopPropagation()}
      aria-label={`Open the rows behind ${label}`}
      title={title}
      className={`inline-flex min-h-[44px] items-center rounded-md -mx-1 px-1 text-left tabular-nums ${hoverClass} transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring/50 ${className ?? ''}`}
    >
      {children}
    </button>
  );
}
