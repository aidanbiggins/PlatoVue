// Expected Hires — weights each pending offer by the best-available
// historical acceptance rate and sums the result.
//
// A "pending offer" is an extended offer still awaiting the candidate's
// decision, by the one offer rule every surface shares (offerOutcomeOf):
// not accepted, not declined, and not on an application that closed without
// a decision. The tile, this model and the Hires chart therefore count the
// same offers.
//
// Each pending offer gets a resolved-accept rate via hierarchical fallback:
// specific → general, requiring MIN_SAMPLE resolved historical offers at
// each level before using it. This keeps noisy 1–2-offer histories from
// dominating the forecast.
//
// Fallback order (most specific first):
//   1. hm × level       — same HM, same level
//   2. hm               — this HM across all levels
//   3. function × level — same role family, same level
//   4. function         — this role family
//   5. recruiter        — this recruiter's book
//   6. region           — location region
//   7. overall          — global org rate
//
// "Resolved" means the candidate decided: accepted or declined. Pending
// offers are excluded from the denominator (today's open offers would drag
// rates down before their outcome is known), and so are offers whose
// application closed without a decision, because a closure says nothing
// about whether the candidate would have said yes.
//
// An offer with no qualifying history at any level is UNESTIMATED: it is
// listed as such, and adds nothing to the sum. It is never a silent zero.

import type { Candidate, Requisition } from '../types';
import { getCandidateRecruiterId } from './enrichment/selectors';
import { offerOutcomeOf } from './offerAnalysisService';

export type RateDimension =
  | 'hm_level'
  | 'hm'
  | 'function_level'
  | 'function'
  | 'recruiter'
  | 'region'
  | 'overall'
  | 'none';

export interface PerOfferPrediction {
  candidateId: string;
  reqId: string;
  rate: number;
  dimension: RateDimension;
  sampleSize: number;
}

export interface ExpectedHiresResult {
  pendingOfferCount: number;
  /** Sum of per-offer resolved-accept rates. */
  expectedHires: number;
  /** How many pending offers resolved via each dimension. */
  dimensionMix: Record<RateDimension, number>;
  /** Org-wide resolved accept rate (null when there are zero resolved offers). */
  overallRate: number | null;
  overallSampleSize: number;
  perOffer: PerOfferPrediction[];
  /** Pending offers with no qualifying rate at any level (`dimension: 'none'`). They contribute nothing to `expectedHires`. */
  unestimatedCount: number;
  unestimatedIds: string[];
}

/** How much evidence stands behind the forecast, for the tile that used to be called Confidence. */
export interface ForecastEvidence {
  pending: number;
  /** Offers scored on any qualifying history. */
  scored: number;
  /** Scored on the hiring manager, role or recruiter's own history. */
  specific: number;
  /** Scored on the region or the org-wide rate. */
  general: number;
  unestimated: number;
  /** Resolved offers behind the org-wide rate. */
  overallSampleSize: number;
}

export function summarizeForecastEvidence(r: Pick<ExpectedHiresResult, 'pendingOfferCount' | 'dimensionMix' | 'unestimatedCount' | 'overallSampleSize'>): ForecastEvidence {
  const m = r.dimensionMix;
  const specific = m.hm_level + m.hm + m.function_level + m['function'] + m.recruiter;
  const general = m.region + m.overall;
  return { pending: r.pendingOfferCount, scored: specific + general, specific, general, unestimated: r.unestimatedCount, overallSampleSize: r.overallSampleSize };
}

export const MIN_SAMPLE = 5;

export function isPendingOffer(c: Candidate): boolean {
  return c.offer_extended_at != null && offerOutcomeOf(c).outcome === 'pending';
}

/** Decided by the candidate: accepted or declined. An offer closed without a decision is neither. */
function isResolvedOffer(c: Candidate): boolean {
  if (!c.offer_extended_at) return false;
  const o = offerOutcomeOf(c).outcome;
  return o === 'accepted' || o === 'declined';
}

interface Bucket {
  extended: number;
  accepted: number;
}

function emptyBucket(): Bucket {
  return { extended: 0, accepted: 0 };
}

function bumpBucket(buckets: Map<string, Bucket>, key: string, accepted: boolean) {
  let b = buckets.get(key);
  if (!b) {
    b = emptyBucket();
    buckets.set(key, b);
  }
  b.extended += 1;
  if (accepted) b.accepted += 1;
}

function rate(b: Bucket | undefined): { rate: number; n: number } | null {
  if (!b || b.extended < MIN_SAMPLE) return null;
  return { rate: b.accepted / b.extended, n: b.extended };
}

function k(...parts: Array<string | null | undefined>): string {
  return parts.map(p => (p ?? '∅')).join('§');
}

/**
 * @param requisitions — the reqs to look pending offers AND history up on.
 *   Pass every hiring req the org has (review queues excluded), not the
 *   filtered view: history on a req outside the filter is still history, and
 *   a recruiter filter that dropped the HM's other reqs left an offer with
 *   five resolved precedents scored as "no data".
 * @param pendingCandidates — the candidates to score (typically the filtered view)
 * @param historicalCandidates — candidates whose resolved offers feed the rate
 *   buckets. Pass the broadest available set (usually the full unfiltered
 *   dataset) so HMs/recruiters with prior history outside the date window
 *   still contribute. Defaults to `pendingCandidates` for convenience/tests.
 */
export function computeExpectedHires(
  requisitions: Requisition[],
  pendingCandidates: Candidate[],
  historicalCandidates: Candidate[] = pendingCandidates
): ExpectedHiresResult {
  const reqById = new Map<string, Requisition>();
  for (const r of requisitions) reqById.set(r.req_id, r);

  // ── Build historical rate buckets from resolved offers only ──
  const hmLevelBuckets = new Map<string, Bucket>();
  const hmBuckets = new Map<string, Bucket>();
  const fnLevelBuckets = new Map<string, Bucket>();
  const fnBuckets = new Map<string, Bucket>();
  const recruiterBuckets = new Map<string, Bucket>();
  const regionBuckets = new Map<string, Bucket>();
  const overall: Bucket = emptyBucket();

  for (const c of historicalCandidates) {
    if (!isResolvedOffer(c)) continue;
    const req = reqById.get(c.req_id);
    if (!req) continue;
    const accepted = offerOutcomeOf(c).outcome === 'accepted';

    const fn = typeof req.function === 'string' ? req.function : (req.function ?? null);
    const level = req.level ?? null;

    bumpBucket(hmLevelBuckets, k(req.hiring_manager_id, level), accepted);
    bumpBucket(hmBuckets, k(req.hiring_manager_id), accepted);
    bumpBucket(fnLevelBuckets, k(fn, level), accepted);
    bumpBucket(fnBuckets, k(fn), accepted);
    bumpBucket(recruiterBuckets, k(getCandidateRecruiterId(c, req)), accepted);
    bumpBucket(regionBuckets, k(req.location_region), accepted);
    overall.extended += 1;
    if (accepted) overall.accepted += 1;
  }

  const overallRate: { rate: number; n: number } | null =
    overall.extended >= MIN_SAMPLE
      ? { rate: overall.accepted / overall.extended, n: overall.extended }
      : null;

  // ── Score each pending offer ──
  const perOffer: PerOfferPrediction[] = [];
  const dimensionMix: Record<RateDimension, number> = {
    hm_level: 0, hm: 0, function_level: 0, function: 0,
    recruiter: 0, region: 0, overall: 0, none: 0,
  };
  let expectedHires = 0;
  const unestimatedIds: string[] = [];

  for (const c of pendingCandidates) {
    if (!isPendingOffer(c)) continue;
    const req = reqById.get(c.req_id);
    if (!req) {
      dimensionMix.none += 1;
      unestimatedIds.push(c.candidate_id);
      perOffer.push({ candidateId: c.candidate_id, reqId: c.req_id, rate: 0, dimension: 'none', sampleSize: 0 });
      continue;
    }

    const fn = typeof req.function === 'string' ? req.function : (req.function ?? null);
    const level = req.level ?? null;

    const candidates_: Array<{ dim: RateDimension; r: { rate: number; n: number } | null }> = [
      { dim: 'hm_level',       r: rate(hmLevelBuckets.get(k(req.hiring_manager_id, level))) },
      { dim: 'hm',             r: rate(hmBuckets.get(k(req.hiring_manager_id))) },
      { dim: 'function_level', r: rate(fnLevelBuckets.get(k(fn, level))) },
      { dim: 'function',       r: rate(fnBuckets.get(k(fn))) },
      { dim: 'recruiter',      r: rate(recruiterBuckets.get(k(getCandidateRecruiterId(c, req)))) },
      { dim: 'region',         r: rate(regionBuckets.get(k(req.location_region))) },
      { dim: 'overall',        r: overallRate },
    ];

    const chosen = candidates_.find(x => x.r !== null);
    if (chosen && chosen.r) {
      expectedHires += chosen.r.rate;
      dimensionMix[chosen.dim] += 1;
      perOffer.push({
        candidateId: c.candidate_id,
        reqId: c.req_id,
        rate: chosen.r.rate,
        dimension: chosen.dim,
        sampleSize: chosen.r.n,
      });
    } else {
      dimensionMix.none += 1;
      unestimatedIds.push(c.candidate_id);
      perOffer.push({ candidateId: c.candidate_id, reqId: c.req_id, rate: 0, dimension: 'none', sampleSize: 0 });
    }
  }

  return {
    pendingOfferCount: perOffer.length,
    expectedHires,
    dimensionMix,
    overallRate: overallRate?.rate ?? null,
    overallSampleSize: overall.extended,
    perOffer,
    unestimatedCount: unestimatedIds.length,
    unestimatedIds,
  };
}
