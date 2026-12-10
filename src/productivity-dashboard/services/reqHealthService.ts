// Req Health Service - Identifies Stalled, Zombie, and At-Risk requisitions
// Part of the Data Hygiene Engine

import { calendarDays } from '../../shared/calendarDays';
import {
  Requisition,
  Candidate,
  Event,
  User,
  RequisitionStatus,
  CandidateDisposition
} from '../types/entities';
import {
  ReqHealthStatus,
  ReqHealthAssessment,
  GhostCandidateStatus,
  GhostCandidateAssessment,
  DataHygieneSummary,
  DataHygieneExclusions,
  DEFAULT_HYGIENE_SETTINGS
} from '../types/dataHygieneTypes';
import { isOpenReq, isEffectiveHire } from './enrichment/selectors';
import { summariseFillClock } from './fillClock';

// ===== REQ HEALTH ASSESSMENT =====

/**
 * Whether a requisition gets a health status at all: its source status is
 * Open. An on-hold, closed or canceled req comes back from assessReqHealth as
 * a placeholder ACTIVE with no activity measured, so any caller that counts
 * ACTIVE (or "healthy") must take its population from this predicate first.
 *
 * Who takes its population from it: Data health (DataHealthTabV2's table,
 * status pills and the req_health block of its fact pack) and
 * calculateDataHygieneSummary (the status counts and both halves of the
 * hygiene score).
 *
 * One open rule: this predicate and isOpenReq (enrichment/selectors) are the
 * same test, the ATS status Open, so Ghost detection (detectGhostCandidates),
 * Data health, the hygiene score and every open-req count read the same reqs.
 * A req the ATS calls Open that enrichment thinks is finished (every opening
 * hired, or long idle) is still assessed here and counted open everywhere;
 * it is flagged "Looks finished" (looksFinishedReason) so someone closes it
 * in Greenhouse.
 * - The Command Center's reqHealthScoreByReqId (useCommandCenterData) scores
 *   every req's assessment, so a non-open req's placeholder ACTIVE scores 85.
 * - Overview, On-Track, Velocity, Ask, the attention summary and the explain
 *   stalled-reqs provider filter on status Open themselves or count only
 *   STALLED, ZOMBIE and AT_RISK, which a non-open req never gets.
 */
export function isHealthAssessed(req: Requisition): boolean {
  return req.status === RequisitionStatus.Open;
}

/** Why a req was not assessed, naming its actual status. */
function notAssessedReason(req: Requisition): string {
  return req.status === RequisitionStatus.OnHold ? 'Req is on hold; not assessed' : 'Req is closed';
}

/**
 * Determines the health status of a requisition based on activity patterns.
 *
 * Logic:
 * - ZOMBIE: No candidate status change in 30+ days (Red)
 * - STALLED: No candidate status change in 14-30 days (Yellow)
 * - AT_RISK: Open 120+ days with fewer than 5 candidates
 * - ACTIVE: Normal, healthy req
 */
export function assessReqHealth(
  req: Requisition,
  candidates: Candidate[],
  events: Event[],
  settings: DataHygieneExclusions = DEFAULT_HYGIENE_SETTINGS,
  referenceDate: Date = new Date()
): ReqHealthAssessment {
  const reasons: string[] = [];

  // Only assess open reqs. The ACTIVE status here is a placeholder, not a
  // finding: callers count health over isHealthAssessed reqs only.
  if (!isHealthAssessed(req)) {
    return {
      reqId: req.req_id,
      status: ReqHealthStatus.ACTIVE,
      daysSinceLastActivity: null,
      daysOpen: req.opened_at ? calendarDays(req.closed_at || referenceDate, req.opened_at) : null,
      activeCandidateCount: 0,
      lastActivityDate: req.closed_at,
      reasons: [notAssessedReason(req)],
      excludedFromMetrics: false
    };
  }

  // Get candidates for this req
  const reqCandidates = candidates.filter(c => c.req_id === req.req_id);
  const activeCandidates = reqCandidates.filter(
    c => c.disposition === CandidateDisposition.Active
  );

  // Get events for this req (stage changes indicate activity)
  const reqEvents = events.filter(e => e.req_id === req.req_id);

  // Find the most recent activity date
  // Activity = candidate stage change, new candidate added, or any event
  const candidateDates = reqCandidates.map(c => c.current_stage_entered_at);
  const eventDates = reqEvents.map(e => e.event_at);
  const allDates = [...candidateDates, ...eventDates].filter(d => d != null) as Date[];

  const lastActivityDate = allDates.length > 0
    ? new Date(allDates.reduce((latest, date) => Math.max(latest, date.getTime()), -Infinity))
    : null;

  // Calendar days, the same basis as days open below, so a req reads quiet
  // longer than it has been open only when its last activity is dated before
  // its open date.
  const daysSinceLastActivity = lastActivityDate
    ? calendarDays(referenceDate, lastActivityDate)
    : null;

  const daysOpen = req.opened_at ? calendarDays(referenceDate, req.opened_at) : null;

  // Determine health status
  let status = ReqHealthStatus.ACTIVE;

  // Check for Zombie (30+ days no activity)
  if (daysSinceLastActivity !== null && daysSinceLastActivity >= settings.zombieThresholdDays) {
    status = ReqHealthStatus.ZOMBIE;
    reasons.push(`No activity for ${daysSinceLastActivity} days (threshold: ${settings.zombieThresholdDays})`);
  }
  // Check for Stalled (14-30 days no activity)
  else if (daysSinceLastActivity !== null && daysSinceLastActivity >= settings.stalledThresholdDays) {
    status = ReqHealthStatus.STALLED;
    reasons.push(`No activity for ${daysSinceLastActivity} days (threshold: ${settings.stalledThresholdDays})`);
  }

  // Check for At Risk (120+ days open with <5 candidates) - can stack with Stalled
  if (daysOpen !== null && daysOpen >= settings.atRiskDaysOpen && reqCandidates.length < settings.atRiskMinCandidates) {
    // At Risk takes precedence over Active, but Zombie trumps all
    if (status === ReqHealthStatus.ACTIVE || status === ReqHealthStatus.STALLED) {
      status = ReqHealthStatus.AT_RISK;
    }
    reasons.push(`Open ${daysOpen} days with only ${reqCandidates.length} candidates (threshold: ${settings.atRiskDaysOpen} days, ${settings.atRiskMinCandidates} candidates)`);
  }

  // Check if manually excluded
  const excludedFromMetrics = settings.excludedReqIds.has(req.req_id) ||
    (settings.excludeZombiesFromTTF && status === ReqHealthStatus.ZOMBIE) ||
    (settings.excludeStalledFromTTF && status === ReqHealthStatus.STALLED);

  return {
    reqId: req.req_id,
    status,
    daysSinceLastActivity,
    daysOpen,
    activeCandidateCount: activeCandidates.length,
    lastActivityDate,
    reasons,
    excludedFromMetrics
  };
}

/**
 * Assess health of all requisitions.
 *
 * Pre-indexes candidates and events by req_id once (O(C + E)) before the loop,
 * then passes per-req slices into assessReqHealth so the inner .filter calls
 * scan only the slice rather than the full arrays. Total: O(C + E + R)
 * instead of the previous O(R × (C + E)).
 */
export function assessAllReqHealth(
  requisitions: Requisition[],
  candidates: Candidate[],
  events: Event[],
  settings: DataHygieneExclusions = DEFAULT_HYGIENE_SETTINGS,
  referenceDate: Date = new Date()
): ReqHealthAssessment[] {
  const EMPTY_C: Candidate[] = [];
  const EMPTY_E: Event[] = [];
  const candsByReq = new Map<string, Candidate[]>();
  for (const c of candidates) {
    let bucket = candsByReq.get(c.req_id);
    if (!bucket) { bucket = []; candsByReq.set(c.req_id, bucket); }
    bucket.push(c);
  }
  const eventsByReq = new Map<string, Event[]>();
  for (const e of events) {
    let bucket = eventsByReq.get(e.req_id);
    if (!bucket) { bucket = []; eventsByReq.set(e.req_id, bucket); }
    bucket.push(e);
  }
  return requisitions.map(req =>
    assessReqHealth(
      req,
      candsByReq.get(req.req_id) || EMPTY_C,
      eventsByReq.get(req.req_id) || EMPTY_E,
      settings,
      referenceDate
    )
  );
}

// ===== GHOST CANDIDATE DETECTION =====

/**
 * Identifies candidates stuck in a status without action.
 *
 * Logic:
 * - ABANDONED: Stuck 30+ days without action
 * - STAGNANT: Stuck 10+ days without action
 * - ACTIVE: Normal progression
 *
 * Scope: candidates on reqs that are open right now. A candidate sitting in
 * SCREEN on a req that was filled or cancelled months ago is not stuck — there
 * is nothing left for a recruiter to unstick — and listing them buried the
 * rows anyone can act on.
 */
/** Days in one stage after which a candidate is abandoned. Shared with the hiring runway so "in flight" and "ghost" can never disagree. */
export const ABANDONED_STAGE_DAYS = 30;

/**
 * Whether one active candidate is stuck, by the stage-age rule ghost
 * detection uses: abandoned at ABANDONED_STAGE_DAYS in the current stage,
 * stagnant at the org's ghost threshold. A candidate with no stage-entry
 * date cannot be judged, so it returns null (unknown), never "not stuck".
 */
export function ghostStatusOf(
  c: Candidate,
  settings: DataHygieneExclusions = DEFAULT_HYGIENE_SETTINGS,
  referenceDate: Date = new Date()
): GhostCandidateStatus | null {
  if (!c.current_stage_entered_at) return null;
  const days = calendarDays(referenceDate, c.current_stage_entered_at);
  if (days >= ABANDONED_STAGE_DAYS) return GhostCandidateStatus.ABANDONED;
  if (days >= settings.ghostThresholdDays) return GhostCandidateStatus.STAGNANT;
  return GhostCandidateStatus.ACTIVE;
}

export function detectGhostCandidates(
  candidates: Candidate[],
  requisitions: Requisition[],
  events: Event[],
  users: User[],
  settings: DataHygieneExclusions = DEFAULT_HYGIENE_SETTINGS,
  referenceDate: Date = new Date()
): GhostCandidateAssessment[] {
  const reqMap = new Map(requisitions.map(r => [r.req_id, r]));
  const userMap = new Map(users.map(u => [u.user_id, u]));

  // Pre-index events by candidate_id once so the inner per-candidate lookup
  // is O(1) instead of a full scan per candidate (was O(C × E)).
  const eventsByCandidate = new Map<string, Event[]>();
  for (const e of events) {
    let bucket = eventsByCandidate.get(e.candidate_id);
    if (!bucket) { bucket = []; eventsByCandidate.set(e.candidate_id, bucket); }
    bucket.push(e);
  }

  return candidates
    .filter(c => {
      if (c.disposition !== CandidateDisposition.Active) return false;
      const req = reqMap.get(c.req_id);
      return !!req && isOpenReq(req);
    })
    .map(c => {
      const req = reqMap.get(c.req_id);
      const candidateEvents = eventsByCandidate.get(c.candidate_id) || [];

      // Find the last action date (stage change or any event)
      const eventDates = candidateEvents.map(e => e.event_at);
      const stageDates = [c.current_stage_entered_at];
      const allDates = [...eventDates, ...stageDates].filter(d => d != null) as Date[];

      const lastActionDate = allDates.length > 0
        ? new Date(allDates.reduce((latest, date) => Math.max(latest, date.getTime()), -Infinity))
        : c.current_stage_entered_at;

      const daysInCurrentStage = c.current_stage_entered_at
        ? calendarDays(referenceDate, c.current_stage_entered_at)
        : 0;

      // Determine ghost status (the one rule the hygiene score also uses)
      const status = ghostStatusOf(c, settings, referenceDate) ?? GhostCandidateStatus.ACTIVE;

      // Get names
      const recruiter = req ? userMap.get(req.recruiter_id) : null;
      const hm = req ? userMap.get(req.hiring_manager_id) : null;

      return {
        candidateId: c.candidate_id,
        reqId: c.req_id,
        reqTitle: req?.req_title || 'Unknown',
        currentStage: c.current_stage,
        status,
        daysInCurrentStage,
        lastActionDate,
        recruiterName: recruiter?.name || 'Unknown',
        hiringManagerName: hm?.name || 'Unknown'
      };
    })
    .filter(assessment =>
      assessment.status !== GhostCandidateStatus.ACTIVE
    );
}

// ===== DATA HYGIENE SUMMARY =====

/**
 * Generates a comprehensive data hygiene summary.
 */
export function calculateDataHygieneSummary(
  requisitions: Requisition[],
  candidates: Candidate[],
  events: Event[],
  users: User[],
  settings: DataHygieneExclusions = DEFAULT_HYGIENE_SETTINGS
): DataHygieneSummary {
  const reqAssessments = assessAllReqHealth(requisitions, candidates, events, settings);
  const ghostCandidates = detectGhostCandidates(candidates, requisitions, events, users, settings);

  // Count by status over the assessed (open) reqs only. An on-hold or closed
  // req is never assessed, so it is neither Active nor healthy here.
  // Pre-index requisitions by id so the filter below is O(R) instead of O(R²).
  const reqById = new Map(requisitions.map(r => [r.req_id, r]));
  const openReqAssessments = reqAssessments.filter(a => {
    const req = reqById.get(a.reqId);
    return !!req && isHealthAssessed(req);
  });

  const activeReqCount = openReqAssessments.filter(a => a.status === ReqHealthStatus.ACTIVE).length;
  const stalledReqCount = openReqAssessments.filter(a => a.status === ReqHealthStatus.STALLED).length;
  const zombieReqCount = openReqAssessments.filter(a => a.status === ReqHealthStatus.ZOMBIE).length;
  const atRiskReqCount = openReqAssessments.filter(a => a.status === ReqHealthStatus.AT_RISK).length;

  // Count ghost candidates
  const stagnantCandidateCount = ghostCandidates.filter(
    g => g.status === GhostCandidateStatus.STAGNANT
  ).length;
  const abandonedCandidateCount = ghostCandidates.filter(
    g => g.status === GhostCandidateStatus.ABANDONED
  ).length;

  // Calculate TTF comparison
  const { rawMedianTTF, trueMedianTTF, rawHireIds, trueHireIds } = calculateTTFComparison(
    requisitions,
    candidates,
    reqAssessments,
    settings
  );

  // Null whenever either side is unmeasurable — a missing median is not a zero,
  // and no improvement can be claimed against a number we do not have.
  const ttfDifferencePercent = (rawMedianTTF !== null && trueMedianTTF !== null && rawMedianTTF > 0)
    ? ((rawMedianTTF - trueMedianTTF) / rawMedianTTF) * 100
    : null;

  // Calculate hygiene score (0-100). The req half is the share of assessed
  // (open) reqs that are Active. With no open req in scope that share is
  // unknown, so the score is null: never 0, and never scored off on-hold or
  // closed reqs standing in as healthy.
  const totalOpenReqs = openReqAssessments.length;
  const healthyReqRatio = totalOpenReqs > 0 ? activeReqCount / totalOpenReqs : null;

  // The candidate half is the share of active candidates not stuck, over the
  // same population the req half assesses: every active candidate on an
  // assessed (isHealthAssessed) req, judged by ghost detection's own
  // stage-age rule (ghostStatusOf). A candidate on an on-hold or closed req is
  // never counted as not stuck, and one with no stage-entry date cannot be
  // judged, so it is left out rather than scored. When active candidates exist
  // but none can be judged, the half is unknown and so is the score.
  let hasCandidatesOnAssessedReqs = false;
  let activeOnAssessedReqs = 0;
  let judgedCandidates = 0;
  let stuckCandidates = 0;
  for (const c of candidates) {
    const req = reqById.get(c.req_id);
    if (!req || !isHealthAssessed(req)) continue;
    hasCandidatesOnAssessedReqs = true;
    if (c.disposition !== CandidateDisposition.Active) continue;
    activeOnAssessedReqs++;
    const ghost = ghostStatusOf(c, settings);
    if (ghost === null) continue;
    judgedCandidates++;
    if (ghost !== GhostCandidateStatus.ACTIVE) stuckCandidates++;
  }
  const healthyCandidateRatio: number | null = judgedCandidates > 0
    ? (judgedCandidates - stuckCandidates) / judgedCandidates
    : activeOnAssessedReqs > 0
      ? null
      // No active candidate at all: the long-standing fallbacks, left for the
      // owner (docs/metric-decisions-2026-09-30.md, item 13).
      : (hasCandidatesOnAssessedReqs ? 0.5 : 0);

  const hygieneScore = healthyReqRatio !== null && healthyCandidateRatio !== null
    ? Math.round((healthyReqRatio * 0.6 + healthyCandidateRatio * 0.4) * 100)
    : null;

  return {
    activeReqCount,
    stalledReqCount,
    zombieReqCount,
    atRiskReqCount,
    stagnantCandidateCount,
    abandonedCandidateCount,
    rawMedianTTF,
    trueMedianTTF,
    ttfDifferencePercent,
    hygieneScore,
    rawHireIds,
    trueHireIds,
  };
}

// ===== TTF CALCULATION =====

/**
 * Helper to calculate median value
 */
function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/**
 * Raw median time to fill (every hire) vs "true" median (hires on reqs the
 * health assessment flags as zombies, or that the org excluded by hand, are
 * dropped).
 *
 * The clock start comes from services/fillClock.ts — the opening the hire
 * actually filled — so this pair reads the same as the Command Center KPI.
 * It used to be `hired_at - requisitions.opened_at`, the job-level open date,
 * which ratchets forward as the opening set changes and made the two surfaces
 * disagree on the same org over the same window.
 *
 * The fill clock is per hire, not per requisition: a job with three openings
 * filled by three hires is three fill events, and each one starts at its own
 * opening. So every hire contributes one value here, where the old code took
 * only the earliest hire on each closed requisition. The zombie exclusion
 * still works per requisition — it drops every hire on an excluded req.
 *
 * A hire whose start the ATS never supplied contributes nothing rather than a
 * zero, and an empty cohort yields null, which surfaces render as a dash.
 *
 * `hiredWithin` bounds the sample to hires dated in a period (inclusive), the
 * way the Command Center's median TTF reads the master date range. Without
 * it every hire passed in counts, which on a live tenant is whatever the
 * admin data window happened to load.
 */
export function calculateTTFComparison(
  requisitions: Requisition[],
  candidates: Candidate[],
  reqAssessments: ReqHealthAssessment[],
  settings: DataHygieneExclusions = DEFAULT_HYGIENE_SETTINGS,
  hiredWithin: { startDate: Date; endDate: Date } | null = null
): {
  rawMedianTTF: number | null;
  trueMedianTTF: number | null;
  /** How much faster the true median is, in percent; null when either median is unmeasurable. */
  ttfDifferencePercent: number | null;
  rawHireIds: string[];
  trueHireIds: string[];
  /** How many of `trueHireIds` have a measurable start; the rest are listed but not in the median. */
  trueMeasured: number;
} {
  const reqById = new Map(requisitions.map(r => [r.req_id, r]));

  // One entry per hire. A hire on a requisition we do not hold has no start,
  // so summariseFillClock reports it as not measurable and it drops out.
  const hires = candidates
    .filter(c => isEffectiveHire(c) && c.hired_at &&
      (!hiredWithin || (c.hired_at >= hiredWithin.startDate && c.hired_at <= hiredWithin.endDate)))
    .map(c => ({ candidate: c, req: reqById.get(c.req_id) }));

  const rawMedianTTF = median(summariseFillClock(hires).days);

  const excludedReqIds = new Set(
    reqAssessments
      .filter(a => a.status === ReqHealthStatus.ZOMBIE || settings.excludedReqIds.has(a.reqId))
      .map(a => a.reqId)
  );

  const trueHires = hires.filter(h => !excludedReqIds.has(h.candidate.req_id));
  const trueFill = summariseFillClock(trueHires);
  const trueMedianTTF = median(trueFill.days);

  return {
    rawMedianTTF,
    trueMedianTTF,
    ttfDifferencePercent: (rawMedianTTF !== null && trueMedianTTF !== null && rawMedianTTF > 0)
      ? ((rawMedianTTF - trueMedianTTF) / rawMedianTTF) * 100
      : null,
    rawHireIds: hires.map(h => h.candidate.candidate_id),
    trueHireIds: trueHires.map(h => h.candidate.candidate_id),
    trueMeasured: trueFill.measured,
  };
}

/**
 * Get list of active (non-zombie) req IDs for metric calculations
 */
export function getActiveReqIds(
  requisitions: Requisition[],
  candidates: Candidate[],
  events: Event[],
  settings: DataHygieneExclusions = DEFAULT_HYGIENE_SETTINGS
): Set<string> {
  const assessments = assessAllReqHealth(requisitions, candidates, events, settings);

  return new Set(
    assessments
      .filter(a => !a.excludedFromMetrics)
      .map(a => a.reqId)
  );
}
