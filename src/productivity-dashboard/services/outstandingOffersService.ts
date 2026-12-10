/**
 * Outstanding offers: every offer extended and still waiting on the
 * candidate (offerOutcomeOf === 'pending', the Pending Offers definition),
 * with what a TA leader chases it with: the role and who owns it, when the
 * role opened, when the offer went out, the start date it proposes, when it
 * lapses, whether anyone else is close behind on the role, and how many
 * openings the role still has.
 */

import { CandidateDisposition, CanonicalStage, type Candidate, type Requisition } from '../types/entities';
import type { StageMappingConfig } from '../types/config';
import type { EvidenceRow } from '../types/evidence';
import { offerOutcomeOf } from './offerAnalysisService';
import { evidenceRowOf, type EvidenceLookup } from './evidenceRows';
import { normalizeStage } from './stageNormalization';
import { calendarDays } from '../../shared/calendarDays';

/** An offer extended and not yet accepted or declined, on an application still open. */
export function isOutstandingOffer(c: Candidate): boolean {
  return !!c.offer_extended_at && offerOutcomeOf(c).outcome === 'pending';
}

/** The order offers are chased in: soonest to lapse first (no expiry last), then the longest out, then by id. */
export function compareOutstanding(a: Candidate, b: Candidate): number {
  return (a.offer_expires_at?.getTime() ?? Infinity) - (b.offer_expires_at?.getTime() ?? Infinity)
    || (a.offer_extended_at?.getTime() ?? 0) - (b.offer_extended_at?.getTime() ?? 0)
    || a.candidate_id.localeCompare(b.candidate_id);
}

/** Past its expiry with no decision recorded: chase it or close it in the ATS. */
export function hasLapsed(c: Candidate, today: Date = new Date()): boolean {
  const left = daysToExpiry(c.offer_expires_at ?? null, today);
  return left !== null && left < 0;
}

/** normalizeStage per raw stage name, per mapping: the predicate below runs over every candidate. */
const OFFER_STAGE_CACHE = new WeakMap<StageMappingConfig, Map<string, CanonicalStage | null>>();

/**
 * In the Offer stage with nothing sent: an active application whose current
 * stage normalizes to OFFER, with no offer extended and none accepted. An
 * offer is recorded only once it has a sent date, so this is what can be said
 * of an offer being prepared: the candidate is at the stage and nothing has
 * gone out. It is never called "drafted" or "pending review".
 */
export function isInOfferStageNotSent(c: Candidate, mapping: StageMappingConfig): boolean {
  if (c.disposition !== CandidateDisposition.Active || c.offer_extended_at || c.offer_accepted_at || c.hired_at) return false;
  if (!c.current_stage) return false;
  let cache = OFFER_STAGE_CACHE.get(mapping);
  if (!cache) { cache = new Map(); OFFER_STAGE_CACHE.set(mapping, cache); }
  let stage = cache.get(c.current_stage);
  if (stage === undefined) { stage = normalizeStage(c.current_stage, mapping); cache.set(c.current_stage, stage); }
  return stage === CanonicalStage.OFFER;
}

/**
 * The outstanding offers among `pending`, as evidence rows carrying their
 * facts. `allCandidates` is the whole loaded set (backups on a role are
 * counted from it); `openings` is the openings still to fill per role, as
 * Open Req Status settles them (absent or null = not settled).
 */
export function buildOutstandingOfferRows(params: {
  pending: Candidate[];
  allCandidates: Candidate[];
  requisitions: Requisition[];
  lookup: EvidenceLookup;
  mapping: StageMappingConfig;
  openings: Map<string, number | null>;
}): EvidenceRow[] {
  const { pending, allCandidates, requisitions, lookup, mapping, openings } = params;
  const reqById = new Map(requisitions.map(req => [req.req_id, req]));
  const onReq = new Map<string, Candidate[]>();
  for (const c of allCandidates) {
    const list = onReq.get(c.req_id);
    if (list) list.push(c); else onReq.set(c.req_id, [c]);
  }
  const pendingIds = new Set(allCandidates.filter(isOutstandingOffer).map(c => c.candidate_id));

  return pending.filter(isOutstandingOffer).map(c => {
    const others = (onReq.get(c.req_id) ?? []).filter(other => other.candidate_id !== c.candidate_id);
    const finalBackups = others.filter(other =>
      other.disposition === CandidateDisposition.Active
      && !pendingIds.has(other.candidate_id)
      && !other.offer_accepted_at
      && other.current_stage != null
      && normalizeStage(other.current_stage, mapping) === CanonicalStage.FINAL).length;
    const otherOffers = others.filter(other => pendingIds.has(other.candidate_id)).length;
    const req = reqById.get(c.req_id);
    const row = evidenceRowOf(c, lookup, { at: c.offer_extended_at ?? null });
    return {
      ...row,
      offerOutcome: 'pending' as const,
      outstanding: {
        roleOpenedAt: req?.opened_at ?? null,
        proposedStart: c.planned_start_at ?? null,
        expiresAt: c.offer_expires_at ?? null,
        finalBackups,
        otherOffers,
        openings: openings.has(c.req_id) ? openings.get(c.req_id)! : null,
      },
    };
  });
}

/**
 * Days an offer has been out, from its extended date to `today`. Negative
 * when the offer is dated ahead of today (a future-dated offer is not
 * waiting yet, and is not "today" either).
 */
export function daysOut(extendedAt: Date | null, today: Date = new Date()): number | null {
  return extendedAt ? calendarDays(today, extendedAt) : null;
}

/** Days until an offer lapses (negative once it has); null when no expiry is recorded. */
export function daysToExpiry(expiresAt: Date | null, today: Date = new Date()): number | null {
  return expiresAt ? calendarDays(expiresAt, today) : null;
}

/** What accepting this offer does to the role's openings, in words. */
export function openingsNote(facts: { openings: number | null; otherOffers: number }): string {
  if (facts.openings == null) return 'Openings not settled in the ATS';
  const offersOut = facts.otherOffers + 1;
  if (facts.openings <= 0) return 'No open openings recorded';
  if (offersOut >= facts.openings) {
    return facts.openings === 1
      ? offersOut === 1 ? 'Fills the last opening' : `${offersOut} offers out for the last opening`
      : `${offersOut} offers out for ${facts.openings} openings`;
  }
  const left = facts.openings - offersOut;
  return `${left} ${left === 1 ? 'opening' : 'openings'} left if accepted`;
}

/** Who is behind this offer on the role, in words. */
export function backupsNote(facts: { finalBackups: number; otherOffers: number }): string {
  const parts: string[] = [];
  if (facts.finalBackups) parts.push(`${facts.finalBackups} at Final`);
  if (facts.otherOffers) parts.push(`${facts.otherOffers} other ${facts.otherOffers === 1 ? 'offer' : 'offers'} out`);
  return parts.length ? parts.join(' · ') : 'No one at Final';
}
