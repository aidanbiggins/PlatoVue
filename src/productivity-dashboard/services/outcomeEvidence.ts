/**
 * outcomeEvidence — the drawer requests behind the outcome tiles.
 *
 * Hires, offers, the offer accept rate, time to fill and the requisition
 * counts appear on the Command Center, the Overview and the Recruiter page.
 * Each tile opens the rows it was counted from, and those rows are the ids
 * the metric service left beside the count (OutcomeIds, AgingMetrics,
 * req health), never a second filter written in the component. This module
 * turns those ids into one drawer request, so the three screens open the same
 * drawer for the same number.
 *
 * Terminology: candidates accept and decline offers; the company rejects.
 */

import { calendarDays } from '../../shared/calendarDays';
import type { Candidate, Requisition } from '../types/entities';
import type { EvidenceMeasure, EvidenceRequest, EvidenceRow, EvidenceSectionSpec } from '../types/evidence';
import type { HMDecisionWait, OutcomeIds } from '../types/metrics';
import { evidenceRowOf, evidenceRowsForIds, evidenceSection, requisitionEvidenceSection, type EvidenceLookup } from './evidenceRows';
import { offerOutcomeOf } from './offerAnalysisService';
import { fillClockStart, timeToFillDays } from './fillClock';
import { hasLeftPipeline } from './enrichment/selectors';

export interface OutcomeEvidenceContext {
  candidateById: Map<string, Candidate>;
  lookup: EvidenceLookup;
  /** The window the counts were taken in, as the screen names it ("Aug 12 – Sep 11, 2026"). */
  rangeLabel: string;
  /** Whose numbers these are, in a sentence ("the current filters", a masked recruiter name). */
  scope: string;
  /** Eyebrow above the drawer title: the screen the number came from. */
  subtitle?: string;
}

/** A tile computed before the service kept its ids cannot open rows; it says so rather than showing none. */
const IDS_NOT_KEPT_NOTE = 'The rows behind this number were not kept with it. Reload the page to work them out again.';

function idsNotKept(title: string, ctx: OutcomeEvidenceContext): EvidenceRequest {
  return { title, subtitle: ctx.subtitle, description: 'The rows behind this number are not available.', sections: [], note: IDS_NOT_KEPT_NOTE };
}

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;

const daysText = (days: number) => `${days.toLocaleString()} ${days === 1 ? 'day' : 'days'}`;

/** Hires credited in the window. */
export function hiresEvidence(ids: OutcomeIds | undefined, ctx: OutcomeEvidenceContext, title = 'Hires'): EvidenceRequest {
  if (!ids) return idsNotKept(title, ctx);
  return {
    title,
    subtitle: ctx.subtitle,
    description: `Hires credited to ${ctx.scope}, with a hire date in ${ctx.rangeLabel}.`,
    sections: [evidenceSection('hires', 'Hires', evidenceRowsForIds(ids.hireIds, ctx.candidateById, ctx.lookup, c => c.hired_at ?? null), 'Hired on', 'hire')],
  };
}

/**
 * Weighted hires: the same hires, each with the weight it added. The weights
 * are the service's own (its req's complexity score, 1 when the req has none),
 * so the column adds up to the number on the tile.
 */
export function weightedHiresEvidence(
  hireIds: string[] | undefined,
  weights: Record<string, number> | undefined,
  total: string,
  ctx: OutcomeEvidenceContext,
  title = 'Weighted hires',
): EvidenceRequest {
  if (!hireIds) return idsNotKept(title, ctx);
  const rows = evidenceRowsForIds(hireIds, ctx.candidateById, ctx.lookup, c => c.hired_at ?? null).map((row): EvidenceRow => {
    const weight = weights?.[row.candidateId];
    return { ...row, measure: weight === undefined ? { value: null, text: '—' } : { value: weight, text: weight.toFixed(2) } };
  });
  return {
    title,
    subtitle: ctx.subtitle,
    description: `The ${plural(rows.length, 'hire')} credited to ${ctx.scope} in ${ctx.rangeLabel}. Each counts by its requisition's complexity score, and the weights add up to ${total}.`,
    sections: [{ ...evidenceSection('hires', 'Hires', rows, 'Hired on', 'hire'), ...(weights ? { measureHeader: 'Weight' } : {}) }],
  };
}

function offerRows(ids: string[], ctx: OutcomeEvidenceContext): EvidenceRow[] {
  const rows: EvidenceRow[] = [];
  for (const id of ids) {
    const c = ctx.candidateById.get(id);
    if (!c) continue;
    rows.push({ ...evidenceRowOf(c, ctx.lookup, { at: c.offer_extended_at ?? null }), offerOutcome: offerOutcomeOf(c).outcome });
  }
  return rows;
}

/** Offers extended in the window, each with where it stands now. */
export function offersEvidence(ids: OutcomeIds | undefined, ctx: OutcomeEvidenceContext, title = 'Offers extended'): EvidenceRequest {
  if (!ids) return idsNotKept(title, ctx);
  return {
    title,
    subtitle: ctx.subtitle,
    description: `Offers extended in ${ctx.rangeLabel}, credited to ${ctx.scope}, with where each stands today.`,
    sections: [evidenceSection('offers', 'Offers extended', offerRows(ids.offerIds, ctx), 'Offer extended on', 'offer')],
  };
}

/**
 * The accept rate: accepted over decided (accepted + declined) among the
 * offers extended in the window. Offers still pending, or closed with no
 * decision, are in neither half; they are listed apart so the reader sees
 * why the rate leaves them out.
 */
export function acceptRateEvidence(ids: OutcomeIds | undefined, ctx: OutcomeEvidenceContext, title = 'Offer accept rate'): EvidenceRequest {
  if (!ids) return idsNotKept(title, ctx);
  const decided = new Set([...ids.acceptedOfferIds, ...ids.declinedOfferIds]);
  const undecided = ids.offerIds.filter(id => !decided.has(id));
  const accepted = ids.acceptedOfferIds.length;
  const decidedCount = accepted + ids.declinedOfferIds.length;
  return {
    title,
    subtitle: ctx.subtitle,
    description: decidedCount === 0
      ? `No offer extended in ${ctx.rangeLabel} has a decision yet, so there is no rate.`
      : `${accepted.toLocaleString()} of ${plural(decidedCount, 'decided offer')} extended in ${ctx.rangeLabel} were accepted, credited to ${ctx.scope}.`,
    sections: [
      evidenceSection('accepted', 'Accepted', offerRows(ids.acceptedOfferIds, ctx), 'Offer extended on', 'offer'),
      evidenceSection('declined', 'Declined', offerRows(ids.declinedOfferIds, ctx), 'Offer extended on', 'offer'),
      ...(undecided.length > 0 ? [evidenceSection('undecided', 'Pending or closed, not in the rate', offerRows(undecided, ctx), 'Offer extended on', 'offer')] : []),
    ],
  };
}

/**
 * Time to fill: the measured hires with their days from the opening they
 * filled to the hire (fillClock, the metric's own rule), and the hires the
 * ATS gave no usable start for, with the reason.
 */
export function timeToFillEvidence(ids: OutcomeIds | undefined, ctx: OutcomeEvidenceContext, title = 'Median time to fill'): EvidenceRequest {
  if (!ids) return idsNotKept(title, ctx);
  const measured = evidenceRowsForIds(ids.timeToFillMeasuredIds, ctx.candidateById, ctx.lookup, c => c.hired_at ?? null).map((row): EvidenceRow => {
    const c = ctx.candidateById.get(row.candidateId)!;
    const days = timeToFillDays(c, ctx.lookup.reqById.get(c.req_id));
    return { ...row, measure: days === null ? { value: null, text: '—' } : { value: days, text: daysText(days) } };
  });
  const excluded = ids.timeToFillExcludedIds.flatMap((id): EvidenceRow[] => {
    const c = ctx.candidateById.get(id);
    if (!c) return [];
    const start = fillClockStart(c, ctx.lookup.reqById.get(c.req_id));
    return [evidenceRowOf(c, ctx.lookup, {
      at: c.hired_at ?? null,
      // No start, or a start after the hire: either way the ATS's dates give no fill time.
      reason: start.reason ?? 'The hire date is before the opening date the ATS recorded.',
    })];
  });
  return {
    title,
    subtitle: ctx.subtitle,
    description: `Days from the opening each hire filled to the hire date, for hires credited to ${ctx.scope} in ${ctx.rangeLabel}. The median is taken over the measured hires.`,
    sections: [
      { ...evidenceSection('measured', 'Measured hires', measured, 'Hired on'), measureHeader: 'Days to fill' },
      ...(excluded.length > 0 ? [evidenceSection('not-measured', 'Not measured', excluded, 'Hired on', 'reason')] : []),
    ],
  };
}

/** Candidates still in play on a set of reqs: the supporting rows under a requisition count. */
export function activeCandidateRowsOnReqs(reqIds: Iterable<string>, candidates: Candidate[], lookup: EvidenceLookup): EvidenceRow[] {
  const ids = new Set(reqIds);
  const rows: EvidenceRow[] = [];
  for (const c of candidates) {
    if (!ids.has(c.req_id) || c.hired_at || hasLeftPipeline(c)) continue;
    rows.push(evidenceRowOf(c, lookup, { at: c.current_stage_entered_at ?? null }));
  }
  return rows;
}

/** Days a requisition has been open as of `asOf`, the way openReqAge measures it. */
export function daysOpenMeasure(requisition: Requisition | undefined, asOf: Date = new Date()): EvidenceMeasure {
  if (!requisition?.opened_at) return { value: null, text: 'No open date' };
  const days = Math.max(0, calendarDays(asOf, requisition.opened_at));
  return { value: days, text: daysText(days) };
}

export interface RequisitionEvidenceOptions {
  title: string;
  description: string;
  /** Section label, as the number reads on the screen. */
  label: string;
  reqIds: string[];
  candidates: Candidate[];
  lookup: EvidenceLookup;
  subtitle?: string;
  measureHeader?: string;
  measureOf?: (requisition: Requisition | undefined, reqId: string) => EvidenceMeasure;
  note?: string;
}

/** A requisition count: the reqs it counted, each with the candidates still in play on it. */
export function requisitionEvidence(options: RequisitionEvidenceOptions): EvidenceRequest {
  const { title, description, label, reqIds, candidates, lookup, subtitle, measureHeader, measureOf, note } = options;
  const section: EvidenceSectionSpec = requisitionEvidenceSection(
    'reqs', label, reqIds, lookup, activeCandidateRowsOnReqs(reqIds, candidates, lookup), { measureHeader, measureOf },
  );
  return {
    title,
    subtitle,
    description,
    sections: [section],
    note: note ?? 'A requisition with no candidate in play still counts; it shows 0 candidate records.',
  };
}

/** The waits behind the median HM decision latency: last interview to the first offer or rejection after it. */
export function hmDecisionWaitSection(waits: HMDecisionWait[], ctx: Pick<OutcomeEvidenceContext, 'candidateById' | 'lookup'>): EvidenceSectionSpec {
  const rows: EvidenceRow[] = [];
  for (const w of waits) {
    const c = ctx.candidateById.get(w.candidateId);
    if (!c) continue;
    const days = Math.round((w.hours / 24) * 10) / 10;
    rows.push({ ...evidenceRowOf(c, ctx.lookup, { at: w.decisionAt }), measure: { value: w.hours, text: `${days.toLocaleString()} ${days === 1 ? 'day' : 'days'}` } });
  }
  return { ...evidenceSection('decisions', 'Decisions after the last interview', rows, 'Decided on'), measureHeader: 'Wait' };
}
