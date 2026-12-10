// Quality Metrics Service for the Recruiter Productivity Dashboard

import { differenceInHours, isWithinInterval } from 'date-fns';
import {
  Requisition,
  Candidate,
  Event,
  User,
  CanonicalStage,
  QualityMetrics,
  MetricFilters
} from '../types';
import { DashboardConfig } from '../types/config';
import type { StageMappingConfig } from '../types/config';
import { CandidateDisposition } from '../types/entities';
import { groupStageEntries } from './enrichment/stageEntry';
import { getCandidateRecruiterId, makeRecruiterRowFilter } from './enrichment/selectors';
import { offerOutcomeOf, type OfferOutcome } from './offerAnalysisService';

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function isInDateRange(date: Date | null, filter: MetricFilters): boolean {
  if (!date) return false;
  // Some states hand us filters before a range is picked; without a range
  // nothing is in range (the same answer the Quality tab used to give).
  const range = filter.dateRange as MetricFilters['dateRange'] | undefined;
  if (!range) return false;
  return isWithinInterval(date, { start: range.startDate, end: range.endDate });
}


/** One candidate a fallout number was taken over, with the timestamp that put them in it. */
export interface FalloutCandidate {
  candidateId: string;
  /** The stage entry (cohort) or the loss (counted); null when the source recorded no date. */
  at: Date | null;
}

export interface FalloutStat {
  count: number;
  cohort: number;
  rate: number | null;
  /** The `count` candidates who were lost. Evidence, never re-derived. */
  counted: FalloutCandidate[];
  /** The `cohort` candidates who entered the stage in the window. Evidence. */
  cohortCandidates: FalloutCandidate[];
  /**
   * Cohort candidates the card cannot place for want of a date, so they are
   * neither in `counted` nor known to be out of it (Offer → Withdraw: an
   * application withdrawn with no withdrawal date and no withdrawal stage
   * entry). Set only where a card has such a case.
   */
  unplaced?: FalloutCandidate[];
  /**
   * Offers extended in the window with no decision yet (offerOutcomeOf:
   * 'pending'). They are NOT in `cohort` (the decided offers) and not in
   * `count`; shown apart beside the rate. Set only on Offer → Decline.
   */
  pending?: FalloutCandidate[];
  /**
   * Offers extended in the window that closed with no candidate decision
   * (offerOutcomeOf: 'closed': the company rejected, moved to another req, or
   * an undated withdrawal). Not in `cohort`, not in `count`. Set only on
   * Offer → Decline.
   */
  closed?: FalloutCandidate[];
}

const LATER_THAN_ONSITE = new Set<CanonicalStage>([CanonicalStage.FINAL, CanonicalStage.OFFER, CanonicalStage.HIRED]);
const TERMINAL = new Set<CanonicalStage>([CanonicalStage.REJECTED, CanonicalStage.WITHDREW, CanonicalStage.HIRED]);

/**
 * Late-stage fallout on one cohort per card, so a rate can never exceed 100%.
 *
 * - Onsite → Reject: of candidates whose first ONSITE entry is in the window,
 *   those the company rejected while at onsite (the rejection followed an
 *   onsite entry with no later stage in between).
 * - Offer → Decline: of the DECIDED offers (accepted + declined) among offers
 *   extended in the window (offer_extended_at, the Offers page's population),
 *   those offerOutcomeOf calls declined: the candidate said no, or the
 *   application carries a withdrawal date on or after the offer with no
 *   acceptance. Dated by the decision. Offers still pending and offers closed
 *   with no candidate decision are in neither half; they are returned apart
 *   (`pending`, `closed`), the same denominator as the Offer accept rate.
 * - Offer → Withdraw: same offer cohort, those with a withdrawal dated on or
 *   after the offer who are not counted as declining it: they had accepted
 *   first, or the withdrawal is dated only by a WITHDREW stage entry (no
 *   withdrawal date on the application, so offerOutcomeOf calls it closed).
 *   A withdrawal with no date at all is not counted: nothing places it after
 *   the offer. Those are returned as `unplaced`, so the card can say its
 *   count leaves them out. No candidate is in both offer cards.
 *
 * Stage entries come from any event with a to_stage (rejections, withdrawals,
 * offers, interviews), never from STAGE_CHANGE alone.
 */
export function computeLateStageFallout(
  candidates: Candidate[],
  events: Event[],
  mapping: StageMappingConfig,
  inRange: (date: Date | null) => boolean
): { onsiteToReject: FalloutStat; offerToDecline: FalloutStat; offerToWithdraw: FalloutStat } {
  const entries = groupStageEntries(events, mapping);

  let onsiteCohort = 0, onsiteRejected = 0;
  let offerCohort = 0, offerDeclined = 0, offerWithdrew = 0;
  const onsiteCohortRows: FalloutCandidate[] = [], onsiteRejectedRows: FalloutCandidate[] = [];
  const offerCohortRows: FalloutCandidate[] = [], offerDeclinedRows: FalloutCandidate[] = [], offerWithdrewRows: FalloutCandidate[] = [];
  const offerWithdrewUndatedRows: FalloutCandidate[] = [];
  const offerPendingRows: FalloutCandidate[] = [];
  const offerClosedRows: FalloutCandidate[] = [];
  const offerDecidedRows: FalloutCandidate[] = [];
  let offerDecided = 0;

  for (const c of candidates) {
    const list = entries.get(c.candidate_id) ?? [];

    // Onsite cohort
    const onsiteAt = list.find(e => e.stage === CanonicalStage.ONSITE)?.at ?? null;
    if (onsiteAt && inRange(onsiteAt)) {
      onsiteCohort++;
      onsiteCohortRows.push({ candidateId: c.candidate_id, at: onsiteAt });
      let lastActive: CanonicalStage | null = null;
      let rejectedAtOnsite = false;
      let rejectedAt: Date | null = null;
      let sawRejection = false;
      for (const e of list) {
        if (e.stage === CanonicalStage.REJECTED) {
          sawRejection = true;
          if (e.at >= onsiteAt && lastActive === CanonicalStage.ONSITE && !rejectedAtOnsite) {
            rejectedAtOnsite = true;
            rejectedAt = e.at;
          }
          continue;
        }
        if (!TERMINAL.has(e.stage) && e.stage !== CanonicalStage.WITHDREW) lastActive = e.stage;
      }
      if (!sawRejection && c.disposition === CandidateDisposition.Rejected && !list.some(e => LATER_THAN_ONSITE.has(e.stage))) {
        rejectedAtOnsite = true;
        rejectedAt = c.rejected_at ?? null;
      }
      if (rejectedAtOnsite) {
        onsiteRejected++;
        onsiteRejectedRows.push({ candidateId: c.candidate_id, at: rejectedAt });
      }
    }

    // Offer cohort: offers extended in the window, the same offer date the
    // Offers page, the Overview and this page's acceptance breakdown use. An
    // OFFER stage entry is not an offer extended (a stage can be reached with
    // no offer recorded).
    const offerAt = c.offer_extended_at ?? null;
    if (offerAt && inRange(offerAt)) {
      offerCohort++;
      offerCohortRows.push({ candidateId: c.candidate_id, at: offerAt });
      const { outcome, resolvedAt } = offerOutcomeOf(c);
      if (outcome === 'pending') offerPendingRows.push({ candidateId: c.candidate_id, at: offerAt });
      else if (outcome === 'closed') offerClosedRows.push({ candidateId: c.candidate_id, at: offerAt });
      else { offerDecided++; offerDecidedRows.push({ candidateId: c.candidate_id, at: offerAt }); }
      if (outcome === 'declined') {
        offerDeclined++;
        offerDeclinedRows.push({ candidateId: c.candidate_id, at: resolvedAt });
      } else {
        // Only a dated withdrawal can be placed after the offer.
        const withdrewAt = list.find(e => e.stage === CanonicalStage.WITHDREW && e.at >= offerAt)?.at
          ?? (c.withdrawn_at && c.withdrawn_at >= offerAt ? c.withdrawn_at : null);
        if (withdrewAt) {
          offerWithdrew++;
          offerWithdrewRows.push({ candidateId: c.candidate_id, at: withdrewAt });
        } else if (c.disposition === CandidateDisposition.Withdrawn && !c.withdrawn_at && !list.some(e => e.stage === CanonicalStage.WITHDREW)) {
          // Withdrawn, with no date anywhere: before or after the offer is unknown.
          offerWithdrewUndatedRows.push({ candidateId: c.candidate_id, at: null });
        }
      }
    }
  }

  const stat = (count: number, cohort: number, counted: FalloutCandidate[], cohortCandidates: FalloutCandidate[]): FalloutStat =>
    ({ count, cohort, rate: cohort > 0 ? count / cohort : null, counted, cohortCandidates });
  return {
    onsiteToReject: stat(onsiteRejected, onsiteCohort, onsiteRejectedRows, onsiteCohortRows),
    offerToDecline: { ...stat(offerDeclined, offerDecided, offerDeclinedRows, offerDecidedRows), pending: offerPendingRows, closed: offerClosedRows },
    offerToWithdraw: { ...stat(offerWithdrew, offerCohort, offerWithdrewRows, offerCohortRows), unplaced: offerWithdrewUndatedRows },
  };
}

/** Offer tallies shared by every acceptance bucket (recruiter, function, month). */
export interface OfferTally {
  /** Offers extended in the window, whatever their outcome. */
  offerCount: number;
  accepted: number;
  declined: number;
  /** Still waiting on the candidate (offerOutcomeOf 'pending'). */
  pendingCount: number;
  /** The application closed with the offer out and no dated decision (offerOutcomeOf 'closed'): in no rate, and not pending. */
  closedCount: number;
  /** accepted + declined — the denominator of acceptanceRate. */
  decidedCount: number;
  /** accepted / decidedCount; null while nothing has been decided. */
  acceptanceRate: number | null;
  /** The candidates behind accepted / declined / pendingCount / closedCount. Evidence, never re-derived. */
  acceptedIds: string[];
  declinedIds: string[];
  pendingIds: string[];
  closedIds: string[];
}

export interface RecruiterOfferAcceptance extends OfferTally {
  recruiterId: string;
  recruiterName: string;
}

export interface FunctionOfferAcceptance extends OfferTally {
  function: string;
}

export interface OfferAcceptanceBreakdown {
  byRecruiter: RecruiterOfferAcceptance[];
  byFunction: FunctionOfferAcceptance[];
}

interface Counter {
  offers: number; accepted: number; declined: number;
  acceptedIds: string[]; declinedIds: string[]; pendingIds: string[]; closedIds: string[];
}

function bump(map: Map<string, Counter>, key: string, outcome: OfferOutcome, candidateId: string): void {
  const entry = map.get(key) ?? { offers: 0, accepted: 0, declined: 0, acceptedIds: [], declinedIds: [], pendingIds: [], closedIds: [] };
  entry.offers++;
  if (outcome === 'accepted') { entry.accepted++; entry.acceptedIds.push(candidateId); }
  else if (outcome === 'declined') { entry.declined++; entry.declinedIds.push(candidateId); }
  else if (outcome === 'pending') entry.pendingIds.push(candidateId);
  // An offer whose application closed without a decision is an offer
  // extended, in no rate, and pending on nobody: listed as closed.
  else entry.closedIds.push(candidateId);
  map.set(key, entry);
}

function tally(c: Counter | undefined): OfferTally {
  const offers = c?.offers ?? 0;
  const accepted = c?.accepted ?? 0;
  const declined = c?.declined ?? 0;
  const decidedCount = accepted + declined;
  const pendingIds = c?.pendingIds ?? [];
  const closedIds = c?.closedIds ?? [];
  return {
    offerCount: offers,
    accepted,
    declined,
    // Each count is the length of the list it opens.
    pendingCount: pendingIds.length,
    closedCount: closedIds.length,
    decidedCount,
    acceptanceRate: decidedCount > 0 ? accepted / decidedCount : null,
    acceptedIds: c?.acceptedIds ?? [],
    declinedIds: c?.declinedIds ?? [],
    pendingIds,
    closedIds,
  };
}

/**
 * Offer acceptance bucketed by recruiter and by function — the single
 * implementation behind both the metrics engine and the Quality tab, so the
 * tab and the fact pack can never disagree.
 *
 * - The rate is accepted / (accepted + declined), the same rule the Command
 *   Center, metricsEngine and the Ask fact pack use (offerOutcomeOf). Offers
 *   still waiting on the candidate are counted in offerCount and pendingCount
 *   but never in the denominator, so a fresh offer cannot drag a rate down.
 *   A withdrawal dated on the application on or after the offer counts as a
 *   decline; one with no date, or dated before the offer, is closed.
 * - An offer is credited to getCandidateRecruiterId(candidate, req), never to
 *   the req's current owner: reassigning a req must not move its historical
 *   offers to the new owner.
 * - Recruiter rows are the req owners the dataset can show
 *   (makeRecruiterRowFilter): placeholder and departed ids are out, so
 *   'rec-unknown' never renders as a person, and so is anyone the ATS credited
 *   who owns no requisition — a referring employee or a hiring manager is not
 *   recruiting staff. Their offers still count in byFunction and in the KPI.
 * - A null function buckets as 'Unspecified' so the data-completeness gap is
 *   visible rather than silently dropped.
 * - Numerator and denominator are the same cohort: only offers whose
 *   offer_extended_at is in the window are counted at all, so the rate can
 *   never exceed 100%.
 */
export function computeOfferAcceptance(
  requisitions: Requisition[],
  candidates: Candidate[],
  users: User[],
  inRange: (date: Date | null) => boolean
): OfferAcceptanceBreakdown {
  const reqById = new Map<string, Requisition>();
  const reqToFunction = new Map<string, string>();
  const userMap = new Map(users.map(u => [u.user_id, u]));
  for (const r of requisitions) {
    reqById.set(r.req_id, r);
    reqToFunction.set(r.req_id, r.function ?? 'Unspecified');
  }

  const isRecruiterRow = makeRecruiterRowFilter(users, requisitions);

  const byRecruiterCounts = new Map<string, Counter>();
  const byFunctionCounts = new Map<string, Counter>();
  const creditedRecruiterIds = new Set<string>();

  for (const c of candidates) {
    if (!inRange(c.offer_extended_at)) continue;
    const rid = getCandidateRecruiterId(c, reqById.get(c.req_id));
    const func = reqToFunction.get(c.req_id);
    const { outcome } = offerOutcomeOf(c);

    if (rid && isRecruiterRow(rid)) {
      creditedRecruiterIds.add(rid);
      bump(byRecruiterCounts, rid, outcome, c.candidate_id);
    }
    if (func !== undefined) bump(byFunctionCounts, func, outcome, c.candidate_id);
  }

  const recruiterIds = Array.from(new Set([
    ...requisitions.map(r => r.recruiter_id),
    ...creditedRecruiterIds,
  ])).filter(isRecruiterRow);

  const byRecruiter = recruiterIds.map(rid => ({
    recruiterId: rid,
    recruiterName: userMap.get(rid)?.name || rid,
    ...tally(byRecruiterCounts.get(rid)),
  }));

  const functions = Array.from(new Set(requisitions.map(r => r.function ?? 'Unspecified')));
  const byFunction = functions.map(func => ({
    function: func,
    ...tally(byFunctionCounts.get(func)),
  }));

  return { byRecruiter, byFunction };
}

export interface OfferAcceptanceTrendPoint {
  /** Calendar month of the offer, 'YYYY-MM'. */
  month: string;
  /** Unambiguous month label, e.g. "Jan '26" — never mistakable for a day. */
  label: string;
  /** Acceptance rate as a whole percentage, 0-100. */
  rate: number;
  /** Decided offers in the month — the denominator of rate. */
  offers: number;
  accepted: number;
  declined: number;
  /** The candidates behind accepted / declined. Evidence. */
  acceptedIds: string[];
  declinedIds: string[];
}

const MONTH_ABBR = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** Minimum decided offers before a month is stable enough to plot. */
const MIN_DECIDED_OFFERS_PER_MONTH = 2;

/**
 * Monthly offer acceptance, on exactly the cohort and the rule the rest of the
 * app uses: only offers extended inside the caller's window, rate =
 * accepted / (accepted + declined) via offerOutcomeOf. The window already
 * bounds the series, so the current month is not dropped — a partial month is
 * still the month the user asked for.
 *
 * A month needs MIN_DECIDED_OFFERS_PER_MONTH decided offers to plot; one
 * decision is a coin flip, not a trend.
 */
export function computeOfferAcceptanceTrend(
  candidates: Candidate[],
  inRange: (date: Date | null) => boolean
): OfferAcceptanceTrendPoint[] {
  const byMonth = new Map<string, Counter>();
  for (const c of candidates) {
    const extendedAt = c.offer_extended_at;
    if (!extendedAt || !inRange(extendedAt)) continue;
    const key = `${extendedAt.getFullYear()}-${String(extendedAt.getMonth() + 1).padStart(2, '0')}`;
    bump(byMonth, key, offerOutcomeOf(c).outcome, c.candidate_id);
  }

  return Array.from(byMonth.entries())
    .map(([month, counter]) => {
      const decided = counter.accepted + counter.declined;
      const monthIndex = Number(month.slice(5, 7)) - 1;
      return {
        month,
        label: `${MONTH_ABBR[monthIndex]} '${month.slice(2, 4)}`,
        rate: decided > 0 ? Math.round((counter.accepted / decided) * 100) : 0,
        offers: decided,
        accepted: counter.accepted,
        declined: counter.declined,
        acceptedIds: counter.acceptedIds,
        declinedIds: counter.declinedIds,
      };
    })
    .filter(p => p.offers >= MIN_DECIDED_OFFERS_PER_MONTH)
    .sort((a, b) => a.month.localeCompare(b.month));
}

/**
 * calculateQualityMetrics returns the shared QualityMetrics shape plus the
 * extra offer tallies (decided / pending) that the Quality tab needs to split
 * its leaderboard. Structurally still a QualityMetrics.
 */
/** One step-to-step wait: the entry that closed the gap, on the candidate it belongs to. */
export interface StepGapSample {
  candidateId: string;
  /** The stage entered, ending the wait. */
  stage: CanonicalStage;
  /** When it was entered. */
  at: Date;
}

export interface QualityMetricsResult extends Omit<QualityMetrics, 'offerAcceptanceByRecruiter' | 'offerAcceptanceByFunction' | 'lateStageFallout' | 'candidateExperience'> {
  offerAcceptanceByRecruiter: RecruiterOfferAcceptance[];
  offerAcceptanceByFunction: FunctionOfferAcceptance[];
  lateStageFallout: { onsiteToReject: FalloutStat; offerToDecline: FalloutStat; offerToWithdraw: FalloutStat };
  candidateExperience: QualityMetrics['candidateExperience'] & {
    /** The candidates applicationToFirstTouchMedian was taken over. Evidence. */
    applicationToFirstTouchCandidateIds: string[];
    /** The waits timeBetweenStepsMedian was taken over, one per gap. Evidence. */
    timeBetweenStepsSamples: StepGapSample[];
  };
}

/**
 * Calculates quality guardrail metrics
 */
export function calculateQualityMetrics(
  requisitions: Requisition[],
  candidates: Candidate[],
  events: Event[],
  users: User[],
  filter: MetricFilters,
  config: DashboardConfig
): QualityMetricsResult {
  // Offer acceptance by recruiter and by function — shared with QualityTabV2
  // so both read the same credited-recruiter rule and the same cohort.
  const offerAcceptance = computeOfferAcceptance(requisitions, candidates, users, (d) => isInDateRange(d, filter));
  const offerAcceptanceByRecruiter = offerAcceptance.byRecruiter;
  const offerAcceptanceByFunction = offerAcceptance.byFunction;

  // Late-stage fallout: one cohort per card (see computeLateStageFallout)
  const lateStageFallout = computeLateStageFallout(candidates, events, config.stageMapping, (d) => isInDateRange(d, filter));

  // Candidate experience metrics
  // Time from application to first touch
  const appToFirstTouchTimes: number[] = [];
  const applicationToFirstTouchCandidateIds: string[] = [];
  for (const cand of candidates) {
    if (!cand.applied_at || !cand.first_contacted_at) continue;
    if (!isInDateRange(cand.applied_at, filter)) continue;
    appToFirstTouchTimes.push(differenceInHours(cand.first_contacted_at, cand.applied_at));
    applicationToFirstTouchCandidateIds.push(cand.candidate_id);
  }

  // Time between steps (median gap between consecutive stage entries).
  // A step is any event that puts the candidate into a new stage — interviews,
  // offers, hires, rejections and withdrawals all carry a to_stage. Gating on
  // STAGE_CHANGE alone missed most of an ATS tenant's movements. Repeat events
  // inside the same stage (interview scheduled, then feedback submitted) are
  // not steps, so a run of same-stage entries collapses to its first entry.
  const entriesByCandidate = groupStageEntries(events, config.stageMapping);
  const timeBetweenSteps: number[] = [];
  const timeBetweenStepsSamples: StepGapSample[] = [];

  for (const [candidateId, entries] of entriesByCandidate.entries()) {
    let last: { stage: CanonicalStage; at: Date } | null = null;
    for (const entry of entries) {
      if (!isInDateRange(entry.at, filter)) continue;
      if (last && entry.stage === last.stage) continue;
      if (last) {
        timeBetweenSteps.push(differenceInHours(entry.at, last.at));
        timeBetweenStepsSamples.push({ candidateId, stage: entry.stage, at: entry.at });
      }
      last = entry;
    }
  }

  return {
    offerAcceptanceByRecruiter,
    offerAcceptanceByFunction,
    lateStageFallout,
    candidateExperience: {
      applicationToFirstTouchMedian: median(appToFirstTouchTimes),
      timeBetweenStepsMedian: median(timeBetweenSteps),
      applicationToFirstTouchCandidateIds,
      timeBetweenStepsSamples,
    }
  };
}
