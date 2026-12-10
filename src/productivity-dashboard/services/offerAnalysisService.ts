// offerAnalysisService
//
// Connects each offer to its outcome and to the req's compensation band:
// where the offer sat in the band, whether the candidate accepted, and the
// ATS's reason when they declined. Pure; no thresholds invented here.
//
// Units: a req's band and its offers share a unit (annual for salaried
// roles, hourly for non-exempt), so band position is comparable across
// levels while raw amounts are not. Nothing here averages amounts across
// reqs.

import { isWithinInterval } from 'date-fns';
import type { Candidate, Requisition, User } from '../types/entities';
import { CandidateDisposition } from '../types/entities';
import type { MetricFilters } from '../types/metrics';
import { reqMatchesFilters } from './filterUtils';
import { candidateMatchesSources } from './sourceFilter';
import { getCandidateRecruiterId, isEffectiveHire } from './enrichment/selectors';
import { reqDisplayId } from './reqDisplay';

/**
 * What can have happened to an extended offer. `closed` is the application
 * closing with the offer still out and no dated decision on it: the company
 * rejected the person or moved them to another req, or the candidate left
 * with no withdrawal date the offer can be measured against. Not a decision
 * by the candidate, so it is in neither half of an accept rate, and not
 * awaiting one.
 */
export type OfferOutcome = 'accepted' | 'declined' | 'closed' | 'pending';
export type BandPosition = 'below' | 'within' | 'above' | 'unknown';
/** Why an offer is not scored against its band: something is missing, or the two are not in one known currency. */
export type NotComparableReason = 'no-amount' | 'no-band' | 'currency-unknown' | 'currency-differs';

export interface OfferRecord {
  candidateId: string;
  reqId: string;
  reqNumber: string;
  reqTitle: string;
  level: string | null;
  jobFamily: string | null;
  recruiterId: string;
  recruiterName: string;
  hiringManagerId: string;
  hiringManagerName: string;
  extendedAt: Date;
  resolvedAt: Date | null;
  outcome: OfferOutcome;
  /** ATS reason label when declined; null otherwise or when not recorded. */
  reason: string | null;
  amount: number | null;
  currency: string | null;
  bandCurrency: string | null;
  bandMin: number | null;
  bandMid: number | null;
  bandMax: number | null;
  position: BandPosition;
  /** Null when `position` is a real comparison; otherwise the reason it is not. */
  notComparable: NotComparableReason | null;
  /** amount / band midpoint, when both exist. 1.0 = at midpoint. */
  ratioToMid: number | null;
  /** Equity election label as the ATS records it; null when the offer form did not record one. */
  equityType: string | null;
  /** Equity amount in the unit the ATS field holds; null when not recorded. */
  equityAmount: number | null;
  /** Whether the offer included equity: an amount above zero, else a type that is not a "no equity" label. Null when neither was recorded. */
  hasEquity: boolean | null;
  /** Whether the offer included a sign-on bonus (the ATS yes/no, else an amount above zero). Null when not recorded. */
  hasSignOn: boolean | null;
  signOnAmount: number | null;
  signOnCurrency: string | null;
}

/** One bar of a term breakdown: offers that included the term, by equity type or by sign-on amount. */
export interface TermGroup {
  amountCurrency?: string | null;
  key: string;
  label: string;
  offers: number;
  accepted: number;
  declined: number;
  pending: number;
  /** Application closed without a decision on the offer: in neither half of the rate. */
  closed: number;
  acceptRate: number | null;
  /** Median amount over the offers in the group that carry one. */
  medianAmount: number | null;
  candidateIds: string[];
}

/** Equity or sign-on bonus across the offers in range. Every count carries its ids. */
export interface TermAnalysis {
  amountCurrency?: string | null;
  amountsByCurrency?: Array<{ currency: string; medianAmount: number; candidateIds: string[] }>;
  /** Offers whose ATS record says whether the term was included. */
  recorded: number;
  recordedIds: string[];
  with: number;
  withIds: string[];
  without: number;
  withoutIds: string[];
  /** Offers in range with no record either way. */
  notRecorded: number;
  notRecordedIds: string[];
  acceptRateWith: number | null;
  acceptRateWithout: number | null;
  /** Median amount over offers that include the term and carry an amount. */
  medianAmount: number | null;
  amountIds: string[];
  groups: TermGroup[];
}

/** Cash, stock, both or neither per job family — the "who takes stock, who takes the bonus" cut. */
export interface TermsByJobFamily {
  jobFamily: string;
  offers: number;
  candidateIds: string[];
  /** Offers with both terms recorded, the base for both / neither. */
  recordedBoth: number;
  equity: number;
  equityIds: string[];
  signOn: number;
  signOnIds: string[];
  both: number;
  bothIds: string[];
  neither: number;
  neitherIds: string[];
}

export interface PositionStats {
  position: BandPosition;
  offers: number;
  accepted: number;
  declined: number;
  pending: number;
  closed: number;
  /** accepted / (accepted + declined); null when nothing has resolved. */
  acceptRate: number | null;
  /** The offers this position counted. Evidence, never re-derived. */
  candidateIds: string[];
}

export interface OfferAnalysis {
  offers: OfferRecord[];
  total: number;
  accepted: number;
  declined: number;
  pending: number;
  /** Offers whose application closed without a dated decision (company rejection, transfer, undated withdrawal). Listed, never in the rate. */
  closed: number;
  acceptRate: number | null;
  /** Offers with an amount and a full band in one known currency. */
  comparable: number;
  withinBandRate: number | null;
  byPosition: PositionStats[];
  /** Offers not scored against a band, and why. Evidence behind the "Not comparable" bar. */
  notComparableByReason: Array<{ reason: NotComparableReason; count: number; candidateIds: string[] }>;
  declineReasons: Array<{ reason: string; count: number; share: number; candidateIds: string[] }>;
  /** Declined offers with no reason recorded in the ATS. */
  declinedWithoutReason: number;
  /** The offers behind accepted / declined / pending / comparable / withinBandRate / declinedWithoutReason. Evidence. */
  acceptedIds: string[];
  declinedIds: string[];
  pendingIds: string[];
  closedIds: string[];
  comparableIds: string[];
  withinBandIds: string[];
  declinedWithoutReasonIds: string[];
  equity: TermAnalysis;
  signOn: TermAnalysis;
  termsByJobFamily: TermsByJobFamily[];
}

/** Equity labels that mean the offer carried none; anything else recorded is an election. */
const NO_EQUITY_LABEL = /^\s*(no|none|n\/a|not applicable)\b/i;

function equityIncluded(type: string | null, amount: number | null): boolean | null {
  if (amount != null) return amount > 0;
  if (type) return !NO_EQUITY_LABEL.test(type);
  return null;
}

function signOnIncluded(flag: boolean | null | undefined, amount: number | null): boolean | null {
  if (flag != null) return flag;
  if (amount != null) return amount > 0;
  return null;
}

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function rate(rows: OfferRecord[]): number | null {
  const acc = rows.filter((o) => o.outcome === 'accepted').length;
  const dec = rows.filter((o) => o.outcome === 'declined').length;
  return acc + dec > 0 ? acc / (acc + dec) : null;
}

function termGroup(key: string, label: string, rows: OfferRecord[], amountOf: (o: OfferRecord) => number | null): TermGroup {
  const accepted = rows.filter((o) => o.outcome === 'accepted').length;
  const declined = rows.filter((o) => o.outcome === 'declined').length;
  const closed = rows.filter((o) => o.outcome === 'closed').length;
  return {
    key,
    label,
    offers: rows.length,
    accepted,
    declined,
    pending: rows.length - accepted - declined - closed,
    closed,
    acceptRate: rate(rows),
    medianAmount: median(rows.map(amountOf).filter((v): v is number => v != null)),
    candidateIds: rows.map((o) => o.candidateId),
  };
}

function termAnalysis(
  offers: OfferRecord[],
  included: (o: OfferRecord) => boolean | null,
  amountOf: (o: OfferRecord) => number | null,
  groupOf: (o: OfferRecord) => { key: string; label: string } | null,
  currencyOf?: (o: OfferRecord) => string | null,
): TermAnalysis {
  const withRows = offers.filter((o) => included(o) === true);
  const withoutRows = offers.filter((o) => included(o) === false);
  const notRecordedRows = offers.filter((o) => included(o) == null);
  const amountRows = withRows.filter((o) => amountOf(o) != null);
  const groupRows = new Map<string, { label: string; rows: OfferRecord[] }>();
  for (const o of withRows) {
    const g = groupOf(o);
    if (!g) continue;
    const hit = groupRows.get(g.key);
    if (hit) hit.rows.push(o); else groupRows.set(g.key, { label: g.label, rows: [o] });
  }
  const groups = Array.from(groupRows.entries())
    .map(([key, g]) => ({ ...termGroup(key, g.label, g.rows, amountOf), ...(currencyOf ? { amountCurrency: currencyOf(g.rows[0]), medianAmount: currencyOf(g.rows[0]) ? median(g.rows.map(amountOf).filter((value): value is number => value !== null)) : null } : {}) }))
    .sort((a, b) => b.offers - a.offers || a.label.localeCompare(b.label));
  const currencies = currencyOf ? new Set(amountRows.map(currencyOf)) : null;
  const comparable = !currencies || (currencies.size === 1 && !currencies.has(null));
  const amountsByCurrency = currencyOf ? [...currencies!].filter((currency): currency is string => currency !== null).sort().map(currency => {
    const cohort = amountRows.filter(offer => currencyOf(offer) === currency);
    return { currency, medianAmount: median(cohort.map(offer => amountOf(offer)!))!, candidateIds: cohort.map(offer => offer.candidateId) };
  }) : undefined;
  return {
    recorded: withRows.length + withoutRows.length,
    recordedIds: [...withRows, ...withoutRows].map((o) => o.candidateId),
    with: withRows.length,
    withIds: withRows.map((o) => o.candidateId),
    without: withoutRows.length,
    withoutIds: withoutRows.map((o) => o.candidateId),
    notRecorded: notRecordedRows.length,
    notRecordedIds: notRecordedRows.map((o) => o.candidateId),
    acceptRateWith: rate(withRows),
    acceptRateWithout: rate(withoutRows),
    medianAmount: comparable ? median(amountRows.map((o) => amountOf(o) as number)) : null,
    amountCurrency: currencies?.size === 1 ? [...currencies][0] : null,
    amountsByCurrency,
    amountIds: amountRows.map((o) => o.candidateId),
    groups,
  };
}

function termsByJobFamily(offers: OfferRecord[]): TermsByJobFamily[] {
  const byFamily = new Map<string, OfferRecord[]>();
  for (const o of offers) {
    const key = o.jobFamily?.trim() || 'Not recorded';
    const rows = byFamily.get(key);
    if (rows) rows.push(o); else byFamily.set(key, [o]);
  }
  const ids = (rows: OfferRecord[]) => rows.map((o) => o.candidateId);
  return Array.from(byFamily.entries())
    .map(([jobFamily, rows]) => {
      const equity = rows.filter((o) => o.hasEquity === true);
      const signOn = rows.filter((o) => o.hasSignOn === true);
      const recordedBoth = rows.filter((o) => o.hasEquity != null && o.hasSignOn != null);
      const both = recordedBoth.filter((o) => o.hasEquity && o.hasSignOn);
      const neither = recordedBoth.filter((o) => !o.hasEquity && !o.hasSignOn);
      return {
        jobFamily,
        offers: rows.length,
        candidateIds: ids(rows),
        recordedBoth: recordedBoth.length,
        equity: equity.length,
        equityIds: ids(equity),
        signOn: signOn.length,
        signOnIds: ids(signOn),
        both: both.length,
        bothIds: ids(both),
        neither: neither.length,
        neitherIds: ids(neither),
      };
    })
    .sort((a, b) => b.offers - a.offers || a.jobFamily.localeCompare(b.jobFamily));
}

const POSITIONS: BandPosition[] = ['below', 'within', 'above', 'unknown'];

function bandPosition(amount: number | null, min: number | null, max: number | null): BandPosition {
  if (amount == null || min == null || max == null || max <= 0) return 'unknown';
  if (amount < min) return 'below';
  if (amount > max) return 'above';
  return 'within';
}

/**
 * The single definition of what happened to an offer. Every surface reads
 * it: the Command Center's pending-offer tile and forecast, the Hires chart,
 * the Offers tab, metricsEngine's accept rate, the weekly packs. In order:
 *   accepted  the ATS recorded an acceptance, or recorded the person as
 *             hired (an import can carry a hire date and no acceptance date;
 *             a hire is a decided offer)
 *   declined  the candidate said no, or withdrew after the offer went out
 *             and the ATS never resolved the offer itself
 *   closed    the application closed with the offer still out and no dated
 *             decision: the company rejected the person or moved them to
 *             another req, or the candidate withdrew with no date after the
 *             offer. Not a candidate decision: in neither half of an accept
 *             rate, and not "awaiting a decision". Before this state existed
 *             the pending tile counted many offers as pending where
 *             only a few were actually waiting on a candidate.
 *   pending   still awaiting the candidate's decision
 */
export function offerOutcomeOf(
  c: Pick<Candidate, 'offer_accepted_at' | 'offer_declined_at' | 'withdrawn_at' | 'offer_extended_at' | 'disposition' | 'rejected_at' | 'transferred_at' | 'hired_at' | 'is_hire'>
): { outcome: OfferOutcome; resolvedAt: Date | null } {
  if (c.offer_accepted_at) return { outcome: 'accepted', resolvedAt: c.offer_accepted_at };
  if (isEffectiveHire(c as Candidate)) return { outcome: 'accepted', resolvedAt: c.hired_at ?? null };
  if (c.offer_declined_at) return { outcome: 'declined', resolvedAt: c.offer_declined_at };
  // Candidate withdrew after the offer went out and the ATS did not resolve
  // the offer itself: still a decline for this analysis.
  if (c.withdrawn_at && c.offer_extended_at && c.withdrawn_at >= c.offer_extended_at) {
    return { outcome: 'declined', resolvedAt: c.withdrawn_at };
  }
  // A closure can only settle an offer that was actually extended: a
  // rejection or withdrawal with no offer on the application is not an offer
  // outcome at all. A withdrawal is a decline only by the dated rule above;
  // one dated before the offer, or undated, closes the application without
  // a decision (the weekly funnel still counts it as a withdrawal).
  if (c.offer_extended_at) {
    if (c.disposition === CandidateDisposition.Rejected) return { outcome: 'closed', resolvedAt: c.rejected_at ?? null };
    if (c.disposition === CandidateDisposition.Transferred) return { outcome: 'closed', resolvedAt: c.transferred_at ?? null };
    if (c.disposition === CandidateDisposition.Withdrawn) return { outcome: 'closed', resolvedAt: c.withdrawn_at ?? null };
  }
  return { outcome: 'pending', resolvedAt: null };
}

/**
 * The candidate-level master filter, the rule metricsEngine's
 * candidateMatchesMetricFilters applies to the Overview's offers (it cannot be
 * imported here: metricsEngine imports this module). Every req filter but the
 * recruiter one applies to the req; the recruiter filter reads the recruiter
 * the offer is credited to (getCandidateRecruiterId), never the req's current
 * owner; the source filter reads the candidate.
 */
function offerMatchesFilters(c: Candidate, req: Requisition, filters: MetricFilters): boolean {
  if (!candidateMatchesSources(c, filters.sources)) return false;
  if (!reqMatchesFilters(req, { ...filters, recruiterIds: undefined })) return false;
  if (filters.recruiterIds?.length) {
    const rid = getCandidateRecruiterId(c, req);
    if (!rid || !filters.recruiterIds.includes(rid)) return false;
  }
  return true;
}

export function buildOfferAnalysis(params: {
  candidates: Candidate[];
  requisitions: Requisition[];
  users: User[];
  filters: MetricFilters;
}): OfferAnalysis {
  const { candidates, requisitions, users, filters } = params;
  const reqById = new Map(requisitions.map((r) => [r.req_id, r]));
  const userName = new Map(users.map((u) => [u.user_id, u.name]));
  const { startDate, endDate } = filters.dateRange;

  const offers: OfferRecord[] = [];
  for (const c of candidates) {
    if (!c.offer_extended_at) continue;
    if (!isWithinInterval(c.offer_extended_at, { start: startDate, end: endDate })) continue;
    const req = reqById.get(c.req_id);
    if (!req || !offerMatchesFilters(c, req, filters)) continue;

    const amount = c.offer_base_salary ?? null;
    const bandMin = req.comp_band_min ?? null;
    const bandMid = req.comp_band_mid ?? null;
    const bandMax = req.comp_band_max ?? null;
    const currency = c.offer_currency?.trim().toUpperCase() || null;
    const bandCurrency = req.comp_currency?.trim().toUpperCase() || null;
    const sameCurrency = currency !== null && currency === bandCurrency;
    // Every way an offer can fail to be scored, named, so the screen never
    // files a currency mismatch under "no band or amount".
    const notComparable: NotComparableReason | null = amount == null ? 'no-amount'
      : bandMin == null || bandMax == null || bandMax <= 0 ? 'no-band'
      : currency === null || bandCurrency === null ? 'currency-unknown'
      : currency !== bandCurrency ? 'currency-differs'
      : null;
    const { outcome, resolvedAt } = offerOutcomeOf(c);
    // An offer belongs to the recruiter the ATS credits on the application,
    // not to whoever owns the req today — reassigning a req must not move its
    // historical offers. See getCandidateRecruiterId.
    const creditedRecruiterId = getCandidateRecruiterId(c, req);

    offers.push({
      candidateId: c.candidate_id,
      reqId: req.req_id,
      reqNumber: reqDisplayId(req),
      reqTitle: req.req_title,
      level: req.level ?? null,
      jobFamily: req.job_family ?? null,
      recruiterId: creditedRecruiterId ?? req.recruiter_id,
      recruiterName: creditedRecruiterId
        ? (userName.get(creditedRecruiterId) ?? creditedRecruiterId)
        : (userName.get(req.recruiter_id) ?? req.recruiter_id),
      hiringManagerId: req.hiring_manager_id,
      hiringManagerName: userName.get(req.hiring_manager_id) ?? req.hiring_manager_id,
      extendedAt: c.offer_extended_at,
      resolvedAt,
      outcome,
      reason: outcome === 'declined' ? (c.rejection_reason?.trim() || null) : null,
      amount,
      currency,
      bandCurrency,
      bandMin,
      bandMid,
      bandMax,
      position: notComparable ? 'unknown' : bandPosition(amount, bandMin, bandMax),
      notComparable,
      ratioToMid: sameCurrency && amount != null && bandMid != null && bandMid > 0 ? Math.round((amount / bandMid) * 1000) / 1000 : null,
      equityType: c.offer_equity_type?.trim() || null,
      equityAmount: c.offer_equity_amount ?? null,
      hasEquity: equityIncluded(c.offer_equity_type?.trim() || null, c.offer_equity_amount ?? null),
      hasSignOn: signOnIncluded(c.offer_sign_on_bonus, c.offer_sign_on_bonus_amount ?? null),
      signOnAmount: c.offer_sign_on_bonus_amount ?? null,
      signOnCurrency: c.offer_sign_on_bonus_currency?.trim().toUpperCase() || null,
    });
  }
  offers.sort((a, b) => b.extendedAt.getTime() - a.extendedAt.getTime());

  const acceptedIds = offers.filter((o) => o.outcome === 'accepted').map((o) => o.candidateId);
  const declinedIds = offers.filter((o) => o.outcome === 'declined').map((o) => o.candidateId);
  const pendingIds = offers.filter((o) => o.outcome === 'pending').map((o) => o.candidateId);
  const closedIds = offers.filter((o) => o.outcome === 'closed').map((o) => o.candidateId);
  const accepted = acceptedIds.length;
  const declined = declinedIds.length;
  const pending = pendingIds.length;
  const closed = closedIds.length;
  const resolved = accepted + declined;

  const byPosition: PositionStats[] = POSITIONS.map((position) => {
    const rows = offers.filter((o) => o.position === position);
    const acc = rows.filter((o) => o.outcome === 'accepted').length;
    const dec = rows.filter((o) => o.outcome === 'declined').length;
    const clo = rows.filter((o) => o.outcome === 'closed').length;
    return {
      position,
      offers: rows.length,
      accepted: acc,
      declined: dec,
      pending: rows.length - acc - dec - clo,
      closed: clo,
      acceptRate: acc + dec > 0 ? acc / (acc + dec) : null,
      candidateIds: rows.map((o) => o.candidateId),
    };
  });

  const comparableIds = offers.filter((o) => o.position !== 'unknown').map((o) => o.candidateId);
  const NOT_COMPARABLE_REASONS: NotComparableReason[] = ['no-amount', 'no-band', 'currency-unknown', 'currency-differs'];
  const notComparableByReason = NOT_COMPARABLE_REASONS
    .map((reason) => { const candidateIds = offers.filter((o) => o.notComparable === reason).map((o) => o.candidateId); return { reason, count: candidateIds.length, candidateIds }; })
    .filter((r) => r.count > 0);
  const withinBandIds = offers.filter((o) => o.position === 'within').map((o) => o.candidateId);
  const comparable = comparableIds.length;
  const within = withinBandIds.length;

  const reasonCounts = new Map<string, string[]>();
  const declinedWithoutReasonIds: string[] = [];
  for (const o of offers) {
    if (o.outcome !== 'declined') continue;
    if (!o.reason) { declinedWithoutReasonIds.push(o.candidateId); continue; }
    const ids = reasonCounts.get(o.reason);
    if (ids) ids.push(o.candidateId); else reasonCounts.set(o.reason, [o.candidateId]);
  }
  const declinedWithoutReason = declinedWithoutReasonIds.length;
  const reasonTotal = Array.from(reasonCounts.values()).reduce((a, b) => a + b.length, 0) || 1;
  const declineReasons = Array.from(reasonCounts.entries())
    .map(([reason, candidateIds]) => ({ reason, count: candidateIds.length, share: Math.round((candidateIds.length / reasonTotal) * 1000) / 10, candidateIds }))
    .sort((a, b) => b.count - a.count);

  return {
    offers,
    total: offers.length,
    accepted,
    declined,
    pending,
    closed,
    acceptRate: resolved > 0 ? accepted / resolved : null,
    comparable,
    withinBandRate: comparable > 0 ? within / comparable : null,
    byPosition,
    notComparableByReason,
    declineReasons,
    declinedWithoutReason,
    acceptedIds,
    declinedIds,
    pendingIds,
    closedIds,
    comparableIds,
    withinBandIds,
    declinedWithoutReasonIds,
    equity: termAnalysis(
      offers,
      (o) => o.hasEquity,
      (o) => o.equityAmount,
      (o) => (o.equityType ? { key: o.equityType, label: o.equityType } : { key: 'unlabelled', label: 'Type not recorded' }),
    ),
    signOn: termAnalysis(
      offers,
      (o) => o.hasSignOn,
      (o) => o.signOnAmount,
      (o) => (o.signOnAmount != null
        ? { key: `${o.signOnCurrency ?? 'unknown'}:${o.signOnAmount}`, label: formatAmount(o.signOnAmount, o.signOnCurrency) }
        : { key: 'unlabelled', label: 'Amount not recorded' }),
      (o) => o.signOnCurrency,
    ),
    termsByJobFamily: termsByJobFamily(offers),
  };
}

/** "$1,000" / "1,000 EUR" for a group label; absent units remain unknown. */
/**
 * Monetary columns sort in blocks by currency, since amounts in different
 * currencies are not one scale. Unknown currency always sits last, like an
 * unknown value; the known blocks follow the sort direction so a toggle
 * reorders them too.
 */
export function currencyBlockOrder(a: string | null, b: string | null, direction: 'asc' | 'desc'): number {
  if (a === b) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  const order = a.localeCompare(b);
  return direction === 'asc' ? order : -order;
}

export function formatAmount(v: number, currency: string | null): string {
  const s = v >= 1000 ? Math.round(v).toLocaleString() : v.toLocaleString(undefined, { maximumFractionDigits: 2 });
  return currency === 'USD' ? `$${s}` : `${s} ${currency ?? '(currency unknown)'}`;
}
