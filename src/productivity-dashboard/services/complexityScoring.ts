// Complexity Scoring Service for the Recruiter Productivity Dashboard

import { differenceInHours } from 'date-fns';
import {
  Requisition,
  Candidate,
  Event,
  User,
  EventType,
  CanonicalStage,
  ComplexityScore,
  HiringManagerFriction,
  HMWeightDefaultReason,
  HMStageMoveCounts,
  HMTimeComposition,
  HMWaitObservation,
  HMUntimedDecision,
  StageTimeBreakdown,
  MetricFilters
} from '../types';
import { DashboardConfig } from '../types/config';
import { normalizeStage } from './stageNormalization';
import { isActiveRecruiterStatus, isOpenApplication } from './enrichment/selectors';
import { offerOutcomeOf } from './offerAnalysisService';
import { DEFAULT_HM_RULES } from '../config/hmRules';
import { calendarDays } from '../../shared/calendarDays';
import { assignFeedbackByApplication } from './interviewFeedbackMatch';
import { isNoScorecardStepEvent } from './interviewCalendarService';
import type { SittingFeedback } from './interviewFeedbackMatch';
import {
  decisionAfterLastHeld,
  hmHeldInterviewsOf,
  hmInterviewSourceOf,
  sittingRulesOf,
  type HMDecisionAfter,
  type HMHeldInterview,
  type HMInterviewSource,
} from './hmHeldInterviews';

/**
 * Which interviews were held (docs/unbooked-interviews-2026-10-11.md): the
 * run's classification when the caller has one (the metrics Worker's
 * interview context), else the held rule over `events` at `asOf` with the
 * org config's options and these booked kits (pass the store's when `events`
 * is a slice).
 */
export interface HMFrictionInterviews {
  classification?: HMInterviewSource | null;
  bookedKits?: ReadonlySet<string>;
  asOf?: Date;
}

// ===== UTILITY =====

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

/**
 * Format an ID-style string into a proper display name
 * e.g., "thomas_garcia_" -> "Thomas Garcia"
 */
function formatIdAsDisplayName(id: string): string {
  if (!id) return 'Unknown';
  return id
    .replace(/_+$/, '')           // Remove trailing underscores
    .replace(/_/g, ' ')           // Replace underscores with spaces
    .replace(/\b\w/g, c => c.toUpperCase()) // Title case
    .trim();
}

// ===== STAGE TIME CALCULATION =====

/**
 * A stage held this long or longer is not timed: the move out of it is left
 * out of the stage medians. The feedback and decision waits carry no such
 * limit (whether they should is the owner's call); the page says which moves
 * were left out rather than calling them missing stage dates.
 */
export const STAGE_TIME_LIMIT_HOURS = 720;

/**
 * Indexed version of calculateStageTimesForHM — uses pre-built eventsByReqId
 * to avoid re-scanning the full events array for each HM.
 */
function calculateStageTimesForHMIndexed(
  hmReqIds: Set<string>,
  eventsByReqId: Map<string, Event[]>,
  config: DashboardConfig
): { times: Partial<StageTimeBreakdown>; moves: HMStageMoveCounts } {
  // Collect stage-change events for this HM's reqs from the index
  const hmEvents: Event[] = [];
  for (const reqId of hmReqIds) {
    const reqEvents = eventsByReqId.get(reqId);
    if (!reqEvents) continue;
    for (const e of reqEvents) {
      // Any event with a destination stage: ATS pulls record offers, hires,
      // rejections and withdrawals as their own types, and those are what
      // close the last stage a candidate reached.
      if (e.to_stage) hmEvents.push(e);
    }
  }
  hmEvents.sort((a, b) => a.event_at.getTime() - b.event_at.getTime());

  // Group events by candidate
  const eventsByCandidate = new Map<string, Event[]>();
  for (const e of hmEvents) {
    const existing = eventsByCandidate.get(e.candidate_id) || [];
    existing.push(e);
    eventsByCandidate.set(e.candidate_id, existing);
  }

  // Calculate stage durations per candidate
  const sourcingHours: number[] = [];
  const screeningHours: number[] = [];
  const hmReviewHours: number[] = [];
  const interviewHours: number[] = [];
  const moves: HMStageMoveCounts = { timed: 0, overLimit: 0, underHour: 0 };

  for (const [, candEvents] of eventsByCandidate) {
    if (candEvents.length === 0) continue;

    let lastStageEntry: { stage: CanonicalStage | null; enteredAt: Date } | null = null;

    for (const event of candEvents) {
      const toCanonical = normalizeStage(event.to_stage, config.stageMapping);
      const prevStage: CanonicalStage | null = lastStageEntry ? lastStageEntry.stage : null;

      if (lastStageEntry && lastStageEntry.stage && toCanonical && toCanonical !== lastStageEntry.stage) {
        const hoursInStage = differenceInHours(event.event_at, lastStageEntry.enteredAt);

        let bucket: number[] | null = null;
        switch (lastStageEntry.stage) {
          case CanonicalStage.LEAD:
          case CanonicalStage.APPLIED:
            bucket = sourcingHours;
            break;
          case CanonicalStage.SCREEN:
            bucket = screeningHours;
            break;
          case CanonicalStage.HM_SCREEN:
            bucket = hmReviewHours;
            break;
          case CanonicalStage.ONSITE:
          case CanonicalStage.FINAL:
            bucket = interviewHours;
            break;
        }
        // Counted either way, so a missing cycle can say whether there were
        // no moves or only moves outside the timed range.
        if (bucket) {
          if (hoursInStage >= STAGE_TIME_LIMIT_HOURS) moves.overLimit++;
          else if (hoursInStage <= 0) moves.underHour++;
          else {
            moves.timed++;
            bucket.push(hoursInStage);
          }
        }
      }

      // Same-stage events (interview, feedback) keep the first entry as anchor.
      if (toCanonical && toCanonical !== prevStage) {
        lastStageEntry = { stage: toCanonical, enteredAt: event.event_at };
      }
    }
  }

  // A stage with no measured transition stays null. Returning 0 said "this
  // stage took no time", which is not what "we have no timestamps" means.
  return {
    times: {
      sourcingHours: median(sourcingHours),
      screeningHours: median(screeningHours),
      hmReviewHours: median(hmReviewHours),
      interviewHours: median(interviewHours)
    },
    moves,
  };
}

// ===== TIME COMPOSITION =====

/**
 * The canonical stage a candidate stood in at `at`, read from the last event
 * with a `to_stage` at or before that moment. Null when the ATS recorded no
 * stage for them — we never guess one.
 */
function stageAtTime(
  at: Date,
  candEvents: Event[] | undefined,
  config: DashboardConfig
): CanonicalStage | null {
  if (!candEvents) return null;
  let bestAt = -Infinity;
  let best: string | null = null;
  for (const e of candEvents) {
    if (!e.to_stage) continue;
    const t = e.event_at.getTime();
    if (t <= at.getTime() && t >= bestAt) {
      bestAt = t;
      best = e.to_stage;
    }
  }
  return best ? normalizeStage(best, config.stageMapping) : null;
}

/** Stage for an event: its own destination stage, else the stage in force then. */
function stageAt(
  event: Event,
  candEvents: Event[] | undefined,
  config: DashboardConfig
): CanonicalStage | null {
  if (event.to_stage) return normalizeStage(event.to_stage, config.stageMapping);
  return stageAtTime(event.event_at, candEvents, config);
}

/** Rounds a measured median, keeping null as null. */
function roundOrNull(value: number | null | undefined): number | null {
  return value == null ? null : Math.round(value);
}

/**
 * Calculates time composition metrics for an HM.
 *
 * Everything here is measured. The active stage medians come from real stage
 * entries; when this HM's candidates carry none, those stages stay null and
 * the time tax is null too — there is no cycle to take a percentage of.
 * (This function used to invent a cycle from a hash of the HM id so the bars
 * looked different per HM; the resulting "23% time tax" was not a measurement.)
 *
 * An unmeasured wait stays null too. It used to enter as 0, so a manager with
 * no decision on record showed "Decision wait 0h", a "total wait" that was
 * the feedback wait alone, and a time tax built on half its numerator.
 */
export function calculateTimeComposition(
  feedbackLatencyMedian: number | null,
  decisionLatencyMedian: number | null,
  stageTimesOverride?: Partial<StageTimeBreakdown>
): HMTimeComposition {
  const feedbackLatencyHours = roundOrNull(feedbackLatencyMedian);
  const decisionLatencyHours = roundOrNull(decisionLatencyMedian);
  // A total needs both sides; one unknown side makes the sum unknown.
  const rawTotalLatencyHours = feedbackLatencyMedian != null && decisionLatencyMedian != null
    ? feedbackLatencyMedian + decisionLatencyMedian
    : null;

  const stageBreakdown: StageTimeBreakdown = {
    sourcingHours: roundOrNull(stageTimesOverride?.sourcingHours),
    screeningHours: roundOrNull(stageTimesOverride?.screeningHours),
    hmReviewHours: roundOrNull(stageTimesOverride?.hmReviewHours),
    interviewHours: roundOrNull(stageTimesOverride?.interviewHours),
    feedbackHours: feedbackLatencyHours,
    decisionHours: decisionLatencyHours
  };

  // Active time is the sum of the active-stage medians we actually measured.
  const activeParts = [
    stageBreakdown.sourcingHours,
    stageBreakdown.screeningHours,
    stageBreakdown.hmReviewHours,
    stageBreakdown.interviewHours
  ].filter((h): h is number => h !== null);

  const activeTimeHours = activeParts.length > 0
    ? activeParts.reduce((sum, h) => sum + h, 0)
    : null;

  // Time Tax: share of the median candidate cycle spent waiting on the HM.
  // No measured cycle → no denominator; an unmeasured wait → no numerator.
  // Either way null (rendered as "—", never 0%).
  const totalCycleTime = cycleHoursFromComposition({ activeTimeHours, stageBreakdown });

  const timeTaxPercent = totalCycleTime !== null && rawTotalLatencyHours !== null && totalCycleTime > 0
    ? Math.round((rawTotalLatencyHours / totalCycleTime) * 100)
    : null;

  return {
    activeTimeHours,
    feedbackLatencyHours,
    decisionLatencyHours,
    totalLatencyHours: roundOrNull(rawTotalLatencyHours),
    timeTaxPercent,
    stageBreakdown
  };
}

/**
 * Median candidate cycle for an HM: the measured active-stage medians plus the
 * two waits. Null when no active stage was measured — the denominator the time
 * tax needs simply does not exist for that HM — and null when either wait was
 * not measured, since a cycle missing a step is not the cycle.
 */
export function cycleHoursFromComposition(
  c: Pick<HMTimeComposition, 'activeTimeHours' | 'stageBreakdown'>
): number | null {
  const { feedbackHours, decisionHours } = c.stageBreakdown;
  if (c.activeTimeHours === null || feedbackHours === null || decisionHours === null) return null;
  return c.activeTimeHours + feedbackHours + decisionHours;
}

/** The middle of a list of hours; null when there are none (never 0). */
export function medianHours(hours: number[]): number | null {
  if (hours.length === 0) return null;
  const sorted = [...hours].sort((x, y) => x - y);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/** An HM's completed feedback and decision waits: the median of each and of both together, with how many. */
export interface HMCompletedWaitMedians {
  /** Median of every completed wait, feedback and decision together. Null with none. */
  medianHours: number | null;
  feedbackMedianHours: number | null;
  feedbackCount: number;
  decisionMedianHours: number | null;
  decisionCount: number;
  /** feedbackCount + decisionCount. */
  count: number;
}

/**
 * The completed waits an HM's evidence carries (exactly the rows the time tax
 * drawer lists under "Waits behind the medians"), as medians. Open waits have
 * no end yet, and a decision after an untimed last interview is not a measured
 * wait (decisionAfterLastHeld), so neither is in it. "Median wait" reads
 * these, so every figure in it traces to a wait someone can open. (It used to
 * add them up; a sum of waits is not a number anyone can act on.)
 */
export function completedWaitMedians(f: Pick<HiringManagerFriction, 'evidence'>): HMCompletedWaitMedians {
  // A row built without evidence has no wait rows to count: nothing measured,
  // which the page shows as unknown, never as 0 days.
  const feedback = (f.evidence?.feedbackWaits ?? []).map(w => w.hours);
  const decision = (f.evidence?.decisionWaits ?? []).map(w => w.hours);
  return {
    medianHours: medianHours([...feedback, ...decision]),
    feedbackMedianHours: medianHours(feedback),
    feedbackCount: feedback.length,
    decisionMedianHours: medianHours(decision),
    decisionCount: decision.length,
    count: feedback.length + decision.length,
  };
}

/* Kept for the legacy V1 HM friction page only; V2 reads completedWaitMedians. */
/** An HM's completed feedback and decision waits, summed, with how many there were. */
export interface HMCompletedWaitTotals {
  feedbackHours: number;
  feedbackCount: number;
  decisionHours: number;
  decisionCount: number;
  /** feedbackHours + decisionHours. */
  hours: number;
  /** feedbackCount + decisionCount. */
  count: number;
}

/**
 * The completed waits an HM's evidence carries — exactly the rows the time
 * tax drawer lists under "Waits behind the medians" — summed. The legacy V1 page adds these up, so every day in it traces to a wait someone can
 * open. (It used to add each HM's two medians, with an unmeasured median as
 * 0: a sum of medians is not a total of anything.) Open waits have no end
 * yet and are not in it.
 */
export function completedWaitTotals(f: Pick<HiringManagerFriction, 'evidence'>): HMCompletedWaitTotals {
  // A row built without evidence has no wait rows to count: nothing measured,
  // which the page shows as unknown, never as 0 days.
  const feedbackWaits = f.evidence?.feedbackWaits ?? [];
  const decisionWaits = f.evidence?.decisionWaits ?? [];
  const feedbackHours = feedbackWaits.reduce((sum, w) => sum + w.hours, 0);
  const decisionHours = decisionWaits.reduce((sum, w) => sum + w.hours, 0);
  const feedbackCount = feedbackWaits.length;
  const decisionCount = decisionWaits.length;
  return {
    feedbackHours,
    feedbackCount,
    decisionHours,
    decisionCount,
    hours: feedbackHours + decisionHours,
    count: feedbackCount + decisionCount,
  };
}

// ===== COMPLEXITY SCORING =====

/**
 * Calculates the complexity score for a single requisition
 */
export function calculateReqComplexityScore(
  req: Requisition,
  hmWeight: number,
  config: DashboardConfig
): ComplexityScore {
  // Level weight
  const levelWeight = (req.level && config.levelWeights[req.level]) || 1.0;

  // Market weight
  let marketWeight: number;
  switch (req.location_type) {
    case 'Remote': marketWeight = config.marketWeights.Remote; break;
    case 'Hybrid': marketWeight = config.marketWeights.Hybrid; break;
    case 'Onsite': marketWeight = config.marketWeights.Onsite; break;
    default: marketWeight = 1.0;
  }

  // Add hard market bonus if applicable
  if (req.location_city) {
    const isHardMarket = config.marketWeights.hardMarketsList.some(
      city => city.toLowerCase() === req.location_city?.toLowerCase()
    );
    if (isHardMarket) {
      marketWeight = marketWeight + config.marketWeights.hardMarketBonus;
    }
  }

  // Niche weight (by job family)
  const nicheWeight = (req.job_family && config.nicheWeights[req.job_family]) || 1.0;

  // Total complexity score
  const totalScore = levelWeight * marketWeight * nicheWeight * hmWeight;

  return {
    reqId: req.req_id,
    levelWeight,
    marketWeight,
    nicheWeight,
    hmWeight,
    totalScore
  };
}

/**
 * Calculates complexity scores for all requisitions
 */
export function calculateAllComplexityScores(
  requisitions: Requisition[],
  hmWeights: Map<string, number>,
  config: DashboardConfig
): Map<string, number> {
  const scores = new Map<string, number>();

  for (const req of requisitions) {
    const hmWeight = hmWeights.get(req.hiring_manager_id) || 1.0;
    const score = calculateReqComplexityScore(req, hmWeight, config);
    scores.set(req.req_id, score.totalScore);
  }

  return scores;
}

// ===== HIRING MANAGER FRICTION INDEX =====

/** The interview's name and panel, as the sync recorded them. */
function sittingOf(event: Event): { interviewName: string | null; interviewerIds: string[] | null } {
  if (!event.metadata_json) return { interviewName: null, interviewerIds: null };
  try {
    const meta = JSON.parse(event.metadata_json) as Record<string, unknown>;
    return {
      interviewName: typeof meta.interview_name === 'string' && meta.interview_name.trim() ? meta.interview_name.trim() : null,
      interviewerIds: Array.isArray(meta.interviewer_ids) ? (meta.interviewer_ids as unknown[]).filter((id): id is string => typeof id === 'string') : null,
    };
  } catch {
    return { interviewName: null, interviewerIds: null };
  }
}

/**
 * Calculates the hiring manager friction metrics for all HMs
 */
export function calculateHMFrictionMetrics(
  requisitions: Requisition[],
  events: Event[],
  users: User[],
  filter: MetricFilters,
  config: DashboardConfig,
  /**
   * The candidates, to tell which applications are still open. A scorecard is
   * owed only while the application is open: once the candidate is rejected,
   * withdraws or is hired, nobody chases the card. Omitted, every application
   * counts as open.
   */
  candidates?: readonly Candidate[],
  interviews?: HMFrictionInterviews
): HiringManagerFriction[] {
  // Scope to the date range: a req counts if it was open at any point in the
  // window (or is open now), and only events inside the window feed latency.
  // Without this, an HM whose last req closed years ago still shows up with
  // multi-year "decision waits". Tests may pass a filter without a range.
  const range = filter?.dateRange;
  const inRange = (d: Date | null | undefined): boolean =>
    !range || (!!d && d >= range.startDate && d <= range.endDate);
  // Reqs with no opened_at can't be placed in time. Keep them — the same
  // overlap-or-null rule HiringManagersTabV2 uses — so both tabs count the
  // same reqs and name the same hiring managers. Requiring opened_at dropped
  // every null-opened req and the HMs who only own those.
  const overlapsRange = (r: Requisition): boolean =>
    !r.opened_at ||
    (r.opened_at <= range!.endDate && (!r.closed_at || r.closed_at >= range!.startDate));
  const scopedReqs = range ? requisitions.filter(overlapsRange) : requisitions;
  const scopedEvents = range ? events.filter(e => inRange(e.event_at)) : events;

  // Departed / placeholder users are not hiring managers anyone can act on.
  const userStatus = new Map(users.map(u => [u.user_id, u.recruiter_status]));
  const isDeparted = (hmId: string) => {
    const s = userStatus.get(hmId);
    return s != null && !isActiveRecruiterStatus(s) && s !== 'inactive';
  };

  // Get unique HMs from requisitions
  const hmIds = Array.from(new Set(scopedReqs.map(r => r.hiring_manager_id)))
    .filter((id): id is string => !!id && !isDeparted(id));

  // Group requisitions by HM
  const reqsByHM = new Map<string, Requisition[]>();
  for (const req of scopedReqs) {
    if (!req.hiring_manager_id) continue;
    const existing = reqsByHM.get(req.hiring_manager_id) || [];
    existing.push(req);
    reqsByHM.set(req.hiring_manager_id, existing);
  }

  // Pre-build event indexes in O(n) — avoids O(HMs × events) scanning
  const eventsByReqId = new Map<string, Event[]>();
  const eventsByCandidateId = new Map<string, Event[]>();
  for (const e of scopedEvents) {
    let reqList = eventsByReqId.get(e.req_id);
    if (!reqList) { reqList = []; eventsByReqId.set(e.req_id, reqList); }
    reqList.push(e);
    let candList = eventsByCandidateId.get(e.candidate_id);
    if (!candList) { candList = []; eventsByCandidateId.set(e.candidate_id, candList); }
    candList.push(e);
  }

  // Build user lookup map
  const userMap = new Map(users.map(u => [u.user_id, u]));
  // Applications that are closed, by the rule the Interviewers and Calendar pages use.
  // Offers by req, for the per-HM accept rate: candidate-level, the rule every
  // other accept rate uses (offerOutcomeOf; a hire is an accepted offer).
  const offerCandidatesByReq = new Map<string, Candidate[]>();
  for (const c of candidates ?? []) {
    if (!c.offer_extended_at || !inRange(c.offer_extended_at)) continue;
    const list = offerCandidatesByReq.get(c.req_id);
    if (list) list.push(c); else offerCandidatesByReq.set(c.req_id, [c]);
  }
  const closedApplications = new Set((candidates ?? []).filter(c => !isOpenApplication(c)).map(c => `${c.candidate_id}:${c.req_id}`));

  // Each interview's scorecard by the shared matcher
  // (interviewFeedbackMatch.assignFeedbackByApplication), all of an
  // application's interviews at once so one card answers at most one
  // sitting, whichever hiring manager reads it, and the same sitting every
  // other metric gives it. Matched on every event, not the windowed ones:
  // a sitting just before the range start still competes for its cards, so
  // an interview inside the range is answered here as it is in time
  // attribution, and a card filed after the range end still answers it. The
  // range only decides which interviews are measured (interviewCompleted).
  // One call over the caller's whole array, so a shared assignment of the
  // same events is reused rather than rebuilt per candidate.
  // Steps the admin marked "Not an interview" or hosted, no scorecard (a meet
  // and greet, a lunch) are dropped from the match: no scorecard is owed or
  // measured for one, and its card answers no real interview.
  const interviewSteps = config?.interviewSteps;
  let scorecardAnswers: Map<Event, SittingFeedback<Event>> | null = null;
  const scorecardAnswerOf = (interview: Event): SittingFeedback<Event> | undefined => {
    if (!scorecardAnswers) {
      // Only the records the matcher reads are asked; other rows pass through.
      const ignored = (e: Event) =>
        (e.event_type === EventType.INTERVIEW_COMPLETED || e.event_type === EventType.FEEDBACK_SUBMITTED) &&
        isNoScorecardStepEvent(e, interviewSteps);
      const matchable = events.some(ignored) ? events.filter(e => !ignored(e)) : events;
      scorecardAnswers = assignFeedbackByApplication(matchable);
    }
    return scorecardAnswers.get(interview);
  };

  // The interviews held (hmHeldInterviews): completed, held and recorded HM
  // screens, onsites and finals, and completions the calendar cannot place.
  // Loops and decision waits read them; feedback latency and missing
  // scorecards stay on completed interviews and the shared matcher. Inside
  // the range by when each was held.
  const heldByReq = new Map<string, HMHeldInterview[]>();
  for (const h of hmHeldInterviewsOf(hmInterviewSourceOf(
    interviews?.classification, events, candidates, interviews?.asOf ?? new Date(), sittingRulesOf(config, interviews?.bookedKits)
  )).all) {
    if (!inRange(h.at)) continue;
    const list = heldByReq.get(h.reqId);
    if (list) list.push(h); else heldByReq.set(h.reqId, [h]);
  }

  // Calculate metrics for each HM
  const results: HiringManagerFriction[] = [];
  // Preserve real stage times for hmWeight recalc (keyed by result index)
  const stageTimesPerHM: Array<Partial<StageTimeBreakdown>> = [];

  for (const hmId of hmIds) {
    const hmReqs = reqsByHM.get(hmId) || [];
    const hmReqIds = new Set(hmReqs.map(r => r.req_id));

    // Get interview completed events for this HM's reqs using index
    const interviewCompleted: Event[] = [];
    // Offers extended in the window on this manager's reqs, by outcome.
    let acceptCount = 0;
    let declineCount = 0;
    for (const reqId of hmReqIds) {
      for (const c of offerCandidatesByReq.get(reqId) ?? []) {
        const { outcome } = offerOutcomeOf(c);
        if (outcome === 'accepted') acceptCount++;
        else if (outcome === 'declined') declineCount++;
      }
      const reqEvents = eventsByReqId.get(reqId);
      if (!reqEvents) continue;
      for (const e of reqEvents) {
        if (e.event_type === EventType.INTERVIEW_COMPLETED && !isNoScorecardStepEvent(e, interviewSteps)) interviewCompleted.push(e);
      }
    }

    // The candidates this manager interviewed ('loops'): any HM interview
    // held on their reqs in the range, booked or not.
    const heldByCandidate = new Map<string, HMHeldInterview[]>();
    for (const reqId of hmReqIds) {
      for (const h of heldByReq.get(reqId) ?? []) {
        const list = heldByCandidate.get(h.candidateId);
        if (list) list.push(h); else heldByCandidate.set(h.candidateId, [h]);
      }
    }

    // Calculate feedback latencies using candidate index
    const feedbackLatencies: number[] = [];

    // Evidence: the individual waits behind the medians, in the same order
    // they are pushed into the latency arrays. These rows ARE the inputs.
    const feedbackWaits: HMWaitObservation[] = [];
    const decisionWaits: HMWaitObservation[] = [];
    const openDecisionWaits: HMWaitObservation[] = [];
    const missingFeedbackWaits: HMWaitObservation[] = [];
    const untimedDecisions: HMUntimedDecision[] = [];

    // Interviews past the feedback SLA with no scorecard at all. These never
    // reach the latency median (nothing to measure), so they get counted.
    const feedbackDueDays = DEFAULT_HM_RULES.feedbackDueDays;
    const missingOverdueDays: number[] = [];
    for (const ic of interviewCompleted) {
      // This interview's own first scorecard, never just the next card on
      // the candidate: that one may answer another sitting.
      const candEvents = eventsByCandidateId.get(ic.candidate_id);
      const answer = scorecardAnswerOf(ic);
      const feedback = answer?.first ?? null;

      if (feedback) {
        // A card filed before the recorded (scheduled) end waited no hours.
        const hours = Math.max(0, differenceInHours(feedback.event_at, ic.event_at));
        feedbackLatencies.push(hours);
        feedbackWaits.push({
          candidateId: ic.candidate_id,
          reqId: ic.req_id,
          kind: 'feedback',
          startedAt: ic.event_at,
          endedAt: feedback.event_at,
          hours,
          stage: stageAt(ic, candEvents, config),
        });
      } else if (!answer?.answered && calendarDays(new Date(), ic.event_at) > feedbackDueDays && !closedApplications.has(`${ic.candidate_id}:${ic.req_id}`)) {
        // Missing only when some consistent pairing leaves it without a card.
        // An answered interview whose first card is open (two cards for two
        // sittings of one step) is neither missing nor measured.
        missingOverdueDays.push(calendarDays(new Date(), ic.event_at) - feedbackDueDays);
        missingFeedbackWaits.push({
          candidateId: ic.candidate_id,
          reqId: ic.req_id,
          kind: 'feedback',
          startedAt: ic.event_at,
          endedAt: null,
          hours: (Date.now() - ic.event_at.getTime()) / 3_600_000,
          stage: stageAt(ic, candEvents, config),
          // Which sitting, and whose card: a panel is several interviews of one candidate.
          ...sittingOf(ic),
        });
      }
    }

    // Decision latency: from each interviewed candidate's last interview
    // held to the first offer or rejection after it (decisionAfterLastHeld,
    // the rule the Overview and Recruiter pages read). When that last
    // interview was recorded by scorecard alone it has no time: a candidate
    // with a decision since is counted in untimedDecisions, never measured
    // from an earlier interview; one with none is still waiting.
    const decisionLatencies: number[] = [];
    // Interviewed candidates still waiting: no offer, rejection, or
    // withdrawal after their last interview. They never enter the median, so
    // without this an HM with two people waiting 40 days looks fine. The
    // days are the timed waits only; a wait since a recorded interview is a
    // lower bound, listed and counted but kept out of the median and longest.
    const openWaitDays: number[] = [];
    const nowMs = Date.now();
    for (const [candId, held] of heldByCandidate) {
      const candEvents = eventsByCandidateId.get(candId);
      const { last, since, decision } = decisionAfterLastHeld(held, candEvents, e => hmReqIds.has(e.req_id)) as HMDecisionAfter;
      const stageAtWait = candEvents ? stageAtTime(last.at, candEvents, config) : null;
      if (decision && !last.timed) {
        untimedDecisions.push({ candidateId: candId, reqId: decision.req_id, interviewAt: last.at, stage: stageAtWait });
        continue;
      }
      if (decision) {
        const hours = differenceInHours(decision.event_at, last.at);
        decisionLatencies.push(hours);
        decisionWaits.push({
          candidateId: candId,
          reqId: decision.req_id,
          kind: 'decision',
          startedAt: last.at,
          endedAt: decision.event_at,
          hours,
          stage: stageAtWait,
        });
        continue;
      }
      if (!candEvents) continue;
      const closedOtherwise = candEvents.some(e =>
        hmReqIds.has(e.req_id) &&
        (e.event_type === EventType.CANDIDATE_WITHDREW || e.event_type === EventType.OFFER_DECLINED || e.event_type === EventType.OFFER_ACCEPTED) &&
        (!since || e.event_at > since)
      );
      if (closedOtherwise) continue;
      // An untimed wait runs at least from the end of the day the card names.
      const from = last.timed ? last.at : last.latestAt;
      const waitHours = Math.max(0, (nowMs - from.getTime()) / 3_600_000);
      if (last.timed) openWaitDays.push(Math.max(0, calendarDays(new Date(nowMs), from)));
      openDecisionWaits.push({
        candidateId: candId,
        reqId: last.timed ? (candEvents.find(e => hmReqIds.has(e.req_id))?.req_id ?? '') : last.reqId,
        kind: 'decision',
        startedAt: from,
        endedAt: null,
        hours: waitHours,
        stage: stageAtWait,
        ...(last.timed ? {} : { untimed: true }),
      });
    }

    const user = userMap.get(hmId);
    const feedbackLatencyMed = median(feedbackLatencies);
    const decisionLatencyMed = median(decisionLatencies);

    // Calculate actual stage times from event data (pass pre-grouped events)
    const { times: stageTimes, moves: stageMoves } = calculateStageTimesForHMIndexed(hmReqIds, eventsByReqId, config);

    stageTimesPerHM.push(stageTimes);
    results.push({
      hmId,
      hmName: user?.name || formatIdAsDisplayName(hmId),
      reqsInRange: hmReqs.length,
      feedbackLatencyMedian: feedbackLatencyMed,
      decisionLatencyMedian: decisionLatencyMed,
      decisionSampleSize: decisionLatencies.length,
      decisionUntimedCount: untimedDecisions.length,
      feedbackSampleSize: feedbackLatencies.length,
      openDecisions: {
        count: openDecisionWaits.length,
        medianWaitDays: median(openWaitDays),
        maxWaitDays: openWaitDays.length > 0 ? openWaitDays.reduce((maximum, days) => Math.max(maximum, days), -Infinity) : null,
      },
      missingFeedback: {
        count: missingOverdueDays.length,
        ofInterviews: interviewCompleted.length,
        medianDaysOverdue: median(missingOverdueDays),
      },
      // Offer accept rate: accepted / (accepted + declined) among offers
      // extended in the window on this manager's reqs. Offers still open are
      // not a decision. Null with none decided (or no candidates passed).
      offerAcceptanceRate: acceptCount + declineCount === 0 ? null : acceptCount / (acceptCount + declineCount),
      hmWeight: 1.0,  // Will be calculated after we have all HM medians
      hmWeightDefaultReason: null,  // Set with the weight below
      loopCount: heldByCandidate.size,
      composition: calculateTimeComposition(feedbackLatencyMed, decisionLatencyMed, stageTimes),
      stageMoves,
      evidence: {
        feedbackWaits,
        decisionWaits,
        openDecisions: openDecisionWaits,
        missingFeedback: missingFeedbackWaits,
        untimedDecisions,
      },
    });
  }

  // Now calculate hm_weight based on relative decision latency
  const allDecisionLatencies = results
    .filter(r => r.decisionLatencyMedian !== null)
    .map(r => r.decisionLatencyMedian as number);

  const p50Latency = median(allDecisionLatencies);

  // Why a manager keeps the default 1.0: their own data first (too few
  // candidates interviewed, no decision wait), then a median of zero, which
  // leaves nothing to divide by. Null means the weight below is a reading.
  const defaultReasonFor = (r: HiringManagerFriction): HMWeightDefaultReason | null => {
    if (r.loopCount < config.thresholds.minLoopsForHMWeight) return 'few_loops';
    if (r.decisionLatencyMedian === null) return 'no_decision_wait';
    if (p50Latency === null || p50Latency <= 0) return 'zero_median';
    return null;
  };
  for (const result of results) {
    result.hmWeightDefaultReason = defaultReasonFor(result);
  }

  if (p50Latency !== null && p50Latency > 0) {
    for (let i = 0; i < results.length; i++) {
      const result = results[i];
      if (result.decisionLatencyMedian !== null && result.loopCount >= config.thresholds.minLoopsForHMWeight) {
        result.hmWeight = clamp(result.decisionLatencyMedian / p50Latency, 0.8, 1.3);
      } else {
        result.hmWeight = 1.0;  // Default if insufficient data
      }
      // hmWeight does not enter the composition (it never should have — it was
      // only feeding the fabricated baseline). Recompute from the same real
      // stage measurements so this pass stays a no-op on the numbers.
      result.composition = calculateTimeComposition(
        result.feedbackLatencyMedian,
        result.decisionLatencyMedian,
        stageTimesPerHM[i] // Real stage measurements from first pass
      );
    }
  }

  return results;
}

/**
 * Creates a map of HM ID to their friction weight
 */
export function createHMWeightsMap(
  frictionMetrics: HiringManagerFriction[]
): Map<string, number> {
  const map = new Map<string, number>();
  for (const hm of frictionMetrics) {
    map.set(hm.hmId, hm.hmWeight);
  }
  return map;
}

// ===== DETAILED COMPLEXITY BREAKDOWN =====

export interface ComplexityBreakdown {
  reqId: string;
  reqTitle: string;
  level: string;
  jobFamily: string;
  locationType: string;
  locationCity: string | null;
  hmName: string;
  levelWeight: number;
  levelWeightReason: string;
  marketWeight: number;
  marketWeightReason: string;
  nicheWeight: number;
  nicheWeightReason: string;
  hmWeight: number;
  hmWeightReason: string;
  totalScore: number;
}

/**
 * Gets detailed complexity breakdown for a requisition (for drill-down)
 */
export function getComplexityBreakdown(
  req: Requisition,
  hmWeight: number,
  hmName: string,
  config: DashboardConfig
): ComplexityBreakdown {
  const levelWeight = (req.level && config.levelWeights[req.level]) || 1.0;

  let marketWeight: number;
  switch (req.location_type) {
    case 'Remote': marketWeight = config.marketWeights.Remote; break;
    case 'Hybrid': marketWeight = config.marketWeights.Hybrid; break;
    case 'Onsite': marketWeight = config.marketWeights.Onsite; break;
    default: marketWeight = 1.0;
  }
  const isHardMarket = req.location_city &&
    config.marketWeights.hardMarketsList.some(
      city => city.toLowerCase() === req.location_city?.toLowerCase()
    );
  if (isHardMarket) {
    marketWeight = marketWeight + config.marketWeights.hardMarketBonus;
  }

  const nicheWeight = (req.job_family && config.nicheWeights[req.job_family]) || 1.0;
  const totalScore = levelWeight * marketWeight * nicheWeight * hmWeight;

  // Boundary coercion: Requisition allows null for level/job_family; ComplexityBreakdown view expects strings.
  const levelLabel = req.level ?? 'Unknown';
  const jobFamilyLabel = req.job_family ?? 'Unknown';
  return {
    reqId: req.req_id,
    reqTitle: req.req_title,
    level: levelLabel,
    jobFamily: jobFamilyLabel,
    locationType: req.location_type ?? 'Unspecified',
    locationCity: req.location_city,
    hmName,
    levelWeight,
    levelWeightReason: (req.level && config.levelWeights[req.level])
      ? `Level ${levelLabel} has weight ${levelWeight}`
      : `Level ${levelLabel} not in config, using default 1.0`,
    marketWeight,
    marketWeightReason: isHardMarket
      ? `${req.location_type} (${marketWeight - config.marketWeights.hardMarketBonus}) + hard market bonus (${config.marketWeights.hardMarketBonus}) for ${req.location_city}`
      : `${req.location_type} location type`,
    nicheWeight,
    nicheWeightReason: (req.job_family && config.nicheWeights[req.job_family])
      ? `${jobFamilyLabel} has niche weight ${nicheWeight}`
      : `${jobFamilyLabel} not in config, using default 1.0`,
    hmWeight,
    hmWeightReason: hmWeight === 1.0
      ? 'Default weight (insufficient data or new HM)'
      : `Based on HM decision latency relative to median`,
    totalScore
  };
}
