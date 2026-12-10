// The Hires drawers, shared by Command Center and the phone's Today: every
// hire a total counted, split by start date, with the prior period beside it.

import type { Candidate } from '../../types/entities';
import type { EvidenceRequest, EvidenceSectionSpec } from '../../types/evidence';
import { evidenceRowsForIds, evidenceSection, type evidenceLookup } from '../../services/evidenceRows';
import { startDayOf } from '../../services/startsService';
import type { HiringOutcomes } from '../../services/hiringOutcomesService';
import { NA } from './format';

export const fmtDay = (d: Date) => d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });

/**
 * A set of hires, split by start date: started (the start day has come),
 * starting later, and no start date recorded. Every row is dated by its start
 * day, with the hire date beside it, so the sections read as one group of
 * hires rather than two kinds of outcome. Data with no start dates at all
 * keeps one section dated by the hire.
 */
export function hiredSections(
  hiredIds: string[],
  byId: Map<string, Candidate>,
  lookup: ReturnType<typeof evidenceLookup>,
  accepted: boolean,
  awaitingIds: string[] | null
): { sections: EvidenceSectionSpec[]; summary: string } {
  const hiredHeader = accepted ? 'Marked hired' : 'Hired on';
  if (awaitingIds === null) {
    return { sections: hiredIds.length ? [evidenceSection('hired', 'Hired', evidenceRowsForIds(hiredIds, byId, lookup, c => c.hired_at ?? null), hiredHeader, 'hire')] : [], summary: '' };
  }
  const awaiting = new Set(awaitingIds);
  const later = hiredIds.filter(id => awaiting.has(id));
  const noStart = hiredIds.filter(id => !awaiting.has(id) && !startDayOf(byId.get(id)?.planned_start_at));
  const started = hiredIds.filter(id => !awaiting.has(id) && !!startDayOf(byId.get(id)?.planned_start_at));
  const byStart = (key: string, label: string, ids: string[]): EvidenceSectionSpec => ({
    ...evidenceSection(key, label, evidenceRowsForIds(ids, byId, lookup, c => startDayOf(c.planned_start_at)).map(row => {
      const hiredAt = byId.get(row.candidateId)?.hired_at ?? null;
      return { ...row, measure: { value: hiredAt ? hiredAt.getTime() : null, text: hiredAt ? fmtDay(hiredAt) : NA } };
    }), 'Starts on', 'hire'),
    measureHeader: hiredHeader,
  });
  const parts = [
    started.length ? `${started.length.toLocaleString()} started` : null,
    later.length ? `${later.length.toLocaleString()} starting later` : null,
    noStart.length ? `${noStart.length.toLocaleString()} with no start date recorded` : null,
  ].filter(Boolean);
  return {
    sections: [
      ...(started.length ? [byStart('started', 'Started', started)] : []),
      ...(later.length ? [byStart('starting-later', 'Starting later', later)] : []),
      ...(noStart.length ? [evidenceSection('no-start', 'No start date recorded', evidenceRowsForIds(noStart, byId, lookup, c => c.hired_at ?? null), hiredHeader, 'hire')] : []),
    ],
    summary: parts.length > 1 ? `: ${parts.join(', ')}` : '',
  };
}

/** The headline Hires number's drawer: every hire it counted, and the prior period's when one is shown. */
export function hiresTotalRequest(hiringOutcomes: HiringOutcomes, candidates: Candidate[], lookup: ReturnType<typeof evidenceLookup>): EvidenceRequest {
  const byId = new Map(candidates.map(c => [c.candidate_id, c]));
  const accepted = hiringOutcomes.basis === 'accepted';
  const hired = hiredSections(hiringOutcomes.hiredIds, byId, lookup, accepted, hiringOutcomes.awaitingStart?.ids ?? null);
  return {
    title: `Hires · ${fmtDay(hiringOutcomes.range.startDate)} – ${fmtDay(hiringOutcomes.range.endDate)}`,
    description: `${hiringOutcomes.total.toLocaleString()} hired${hired.summary}${hiringOutcomes.comparison ? ` · ${hiringOutcomes.comparison.label} before` : ''}. Hires are ${hiringOutcomes.basisLabel}. The prior period, when one is shown, is the same number of days immediately before the range${hiringOutcomes.comparison?.elapsedToDate ? ', cut at the days elapsed so far' : ''}.`,
    sections: [
      ...hired.sections,
      ...(hiringOutcomes.comparison && hiringOutcomes.comparison.priorIds.length ? [evidenceSection('prior', `Prior period · ${hiringOutcomes.comparison.rangeLabel}`, evidenceRowsForIds(hiringOutcomes.comparison.priorIds, byId, lookup, c => c.hired_at ?? null), accepted ? 'Marked hired' : 'Hired on', 'hire')] : []),
    ],
  };
}
