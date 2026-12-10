// One HM friction wait as an evidence row. HM friction's drawers and one
// hiring manager's page both open waits through it, so a wait reads the same
// in both; it lives in this light module so the page does not load the HM
// friction screen to build a row.

import { evidenceRowOf, type EvidenceLookup } from '../../../services/evidenceRows';
import type { EvidenceRow } from '../../../types/evidence';
import type { Candidate } from '../../../types/entities';
import type { HMWaitObservation } from '../../../types/metrics';

/** One completed wait as an evidence row: the candidate, when it ended, and how long it took. */
export function waitRow(w: HMWaitObservation, candidateById: Map<string, Candidate>, lookup: EvidenceLookup): EvidenceRow | null {
  const c = candidateById.get(w.candidateId);
  if (!c) return null;
  const days = Math.round((w.hours / 24) * 10) / 10;
  return {
    ...evidenceRowOf(c, lookup, { at: w.endedAt ?? w.startedAt, ...(w.stage ? { stage: w.stage } : {}) }),
    measure: { value: w.hours, text: `${days.toLocaleString()} ${days === 1 ? 'day' : 'days'}` },
  };
}
