// Velocity Analysis Service
// Calculates decay curves and success factors for hire velocity insights

import { isWithinInterval } from 'date-fns';
import { calendarDays } from '../../shared/calendarDays';
import {
  Candidate,
  Requisition,
  Event,
  User,
  MetricFilters,
  CandidateDisposition,
  RequisitionStatus,
  EventType,
  CanonicalStage,
  VelocityMetrics,
  CandidateDecayAnalysis,
  ReqDecayAnalysis,
  DecayDataPoint,
  VelocityInsight,
  CohortComparison,
  HireCohortStats,
  SuccessFactorComparison,
  matchesDimensionFilter
} from '../types';
import { StageMappingConfig } from '../types/config';
import { stageEnteredBy } from './enrichment/stageEntry';
import { isEffectiveHire } from './enrichment/selectors';
import { candidateMatchesMetricFilters } from './metricsEngine';
import { offerOutcomeOf, type OfferOutcome } from './offerAnalysisService';
import { timeToHireDays } from './fillClock';
import { bookedKitsOf, classifyInterviewSittings, isHeldStatus, isNoScorecardStepEvent, type SittingRuleOptions } from './interviewCalendarService';
import {
  MIN_OFFERS_FOR_DECAY,
  MIN_HIRES_FOR_FAST_VS_SLOW,
  MIN_REQS_FOR_REQ_DECAY,
  MIN_BUCKET_SIZE_FOR_CHART,
  safeRate,
} from './velocityThresholds';

/**
 * The outcome factor the fast and slow cohorts are ranked on: days from
 * application to hire (fillClock's time to hire), the fastest hire per req.
 */
export const TIME_TO_HIRE_FACTOR = 'Avg Time to Hire';

/**
 * A per-hire ratio to one decimal; a value that is not zero never prints as
 * "0.0" (0.045 reads "0.05").
 */
function perHireLabel(value: number): string {
  const oneDecimal = value.toFixed(1);
  return value !== 0 && Number(oneDecimal) === 0 ? value.toFixed(2) : oneDecimal;
}

// Day buckets for decay analysis
const CANDIDATE_DECAY_BUCKETS = [
  { label: '0-14 days', min: 0, max: 14 },
  { label: '15-21 days', min: 15, max: 21 },
  { label: '22-30 days', min: 22, max: 30 },
  { label: '31-45 days', min: 31, max: 45 },
  { label: '46-60 days', min: 46, max: 60 },
  { label: '60+ days', min: 61, max: Infinity }
];

const REQ_DECAY_BUCKETS = [
  { label: '0-30 days', min: 0, max: 30 },
  { label: '31-45 days', min: 31, max: 45 },
  { label: '46-60 days', min: 46, max: 60 },
  { label: '61-90 days', min: 61, max: 90 },
  { label: '91-120 days', min: 91, max: 120 },
  { label: '120+ days', min: 121, max: Infinity }
];

/**
 * Proper median calculation matching metricsEngine.ts
 * For even-length arrays, returns average of two middle values
 */
function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/**
 * True when the date falls inside the selected range. A null date is never in
 * range (data truth policy: unknown is not "now").
 */
function isInDateRange(date: Date | null | undefined, filters: MetricFilters): boolean {
  if (!date) return false;
  if (!filters.dateRange) return true;
  return isWithinInterval(date, { start: filters.dateRange.startDate, end: filters.dateRange.endDate });
}

/**
 * Filter requisitions based on metric filters, including the selected date range.
 *
 * Date-range semantics match OverviewTabV2 / DataHealthTabV2 / metricsEngine:
 * a req is in scope when it was open at any point inside the window
 * (opened on or before the end, not closed before the start). Reqs with no
 * opened_at are kept here (they are dropped later by the analyses that need
 * a real opened_at) rather than silently dated.
 */
function filterRequisitions(requisitions: Requisition[], filters: MetricFilters): Requisition[] {
  const range = filters.dateRange;
  return requisitions.filter(r => {
    if (range && r.opened_at) {
      if (r.opened_at > range.endDate) return false;
      if (r.closed_at && r.closed_at < range.startDate) return false;
    }
    if (filters.recruiterIds?.length && !filters.recruiterIds.includes(r.recruiter_id)) return false;
    if (!matchesDimensionFilter(r.function as string | null, filters.functions)) return false;
    if (!matchesDimensionFilter(r.business_unit, filters.businessUnits)) return false;
    if (!matchesDimensionFilter(r.cost_center ?? null, filters.costCenters)) return false;
    if (!matchesDimensionFilter(r.job_family, filters.jobFamilies)) return false;
    if (!matchesDimensionFilter(r.level, filters.levels)) return false;
    if (!matchesDimensionFilter(r.location_region, filters.regions)) return false;
    if (filters.hiringManagerIds?.length && !filters.hiringManagerIds.includes(r.hiring_manager_id)) return false;
    return true;
  });
}

/**
 * Calculate candidate decay analysis
 * Shows how offer acceptance rate declines with time in process
 *
 * The population is the Offers page's and the Overview's: every offer
 * extended in the window on a candidate the master filters keep
 * (candidateMatchesMetricFilters — the recruiter filter reads the credited
 * recruiter, and a req that closed before the window still owns its offers).
 * Each offer is settled by offerOutcomeOf, and the accept rate is accepted
 * over decided, so a pending offer or an application closed without a
 * decision is in neither half of it.
 */
function calculateCandidateDecay(
  candidates: Candidate[],
  requisitions: Requisition[],
  filters: MetricFilters
): CandidateDecayAnalysis {
  const reqById = new Map(requisitions.map(r => [r.req_id, r]));

  const offers = candidates
    .filter(c => isInDateRange(c.offer_extended_at, filters) && candidateMatchesMetricFilters(c, reqById.get(c.req_id), filters))
    .map(c => ({ candidate: c, outcome: offerOutcomeOf(c).outcome }));
  const idsWith = (outcome: OfferOutcome) => offers.filter(o => o.outcome === outcome).map(o => o.candidate.candidate_id);
  const acceptedCandidateIds = idsWith('accepted');
  const declinedCandidateIds = idsWith('declined');
  const decidedCount = acceptedCandidateIds.length + declinedCandidateIds.length;

  // Days from the start of the process to the offer, for the decided offers
  // whose start is known and does not run after the offer. The buckets and
  // the decay are read off these alone: a pending offer is not a decision,
  // and one with no measurable time has no bucket.
  const candidatesWithTime = offers
    .filter(o => o.outcome === 'accepted' || o.outcome === 'declined')
    .map(o => {
      const c = o.candidate;
      const startDate = c.applied_at || c.first_contacted_at;
      const daysToOffer = startDate ? calendarDays(c.offer_extended_at!, startDate) : null;
      return { candidate: c, daysToOffer, accepted: o.outcome === 'accepted' };
    })
    .filter(c => c.daysToOffer !== null && c.daysToOffer >= 0);

  // Group into buckets. Buckets with no decided offers are omitted entirely —
  // a bucket with n=0 has no acceptance rate, and plotting it as 0% reads as
  // "nobody accepted" instead of "no data".
  const dataPoints: DecayDataPoint[] = [];
  for (const bucket of CANDIDATE_DECAY_BUCKETS) {
    const inBucket = candidatesWithTime.filter(
      c => c.daysToOffer! >= bucket.min && c.daysToOffer! <= bucket.max
    );
    const accepted = inBucket.filter(c => c.accepted).length;

    // Use safe rate calculation - null (0/0) means "no data", so skip the bucket
    const rate = safeRate(accepted, inBucket.length).value;
    if (rate === null) continue;

    dataPoints.push({
      bucket: bucket.label,
      minDays: bucket.min,
      maxDays: bucket.max === Infinity ? 999 : bucket.max,
      count: inBucket.length,
      rate,
      cumulativeRate: 0, // Will calculate below
      candidateIds: inBucket.map(c => c.candidate.candidate_id),
      acceptedCandidateIds: inBucket.filter(c => c.accepted).map(c => c.candidate.candidate_id),
    });
  }

  // Calculate cumulative rates
  let cumulativeAccepted = 0;
  let cumulativeTotal = 0;
  dataPoints.forEach(dp => {
    cumulativeAccepted += dp.count * dp.rate;
    cumulativeTotal += dp.count;
    dp.cumulativeRate = cumulativeTotal > 0 ? cumulativeAccepted / cumulativeTotal : 0;
  });

  // The accept rate over every decided offer in the population, measurable
  // time in process or not: the same number the Offers page shows.
  const overallAcceptanceRate = decidedCount > 0 ? acceptedCandidateIds.length / decidedCount : null;

  // Calculate median days to decision
  const acceptedDays = candidatesWithTime
    .filter(c => c.accepted)
    .map(c => c.daysToOffer!)
    .sort((a, b) => a - b);
  // Use proper median function matching metricsEngine.ts
  const medianDaysToDecision = median(acceptedDays);

  // Calculate decay rate (simplified: compare first bucket to last bucket with data)
  const bucketsWithData = dataPoints.filter(dp => dp.count >= 3);
  let decayRatePerDay: number | null = null;
  let decayStartDay: number | null = null;

  if (bucketsWithData.length >= 2) {
    const first = bucketsWithData[0];
    const last = bucketsWithData[bucketsWithData.length - 1];
    const daySpan = last.minDays - first.minDays;
    const rateDrop = first.rate - last.rate;

    if (daySpan > 0 && rateDrop > 0) {
      decayRatePerDay = rateDrop / daySpan;
      // Find where decay becomes significant (>5% drop from peak)
      const peakRate = Math.max(...bucketsWithData.map(b => b.rate));
      const decayBucket = bucketsWithData.find(b => b.rate < peakRate * 0.95);
      decayStartDay = decayBucket ? decayBucket.minDays : null;
    }
  }

  const pendingCandidateIds = idsWith('pending');
  const closedCandidateIds = idsWith('closed');
  return {
    dataPoints,
    medianDaysToDecision,
    overallAcceptanceRate,
    totalOffers: offers.length,
    totalAccepted: acceptedCandidateIds.length,
    totalDeclined: declinedCandidateIds.length,
    totalPending: pendingCandidateIds.length,
    totalClosed: closedCandidateIds.length,
    decaySampleSize: candidatesWithTime.length,
    decayRatePerDay,
    decayStartDay,
    offerCandidateIds: offers.map(o => o.candidate.candidate_id),
    acceptedCandidateIds,
    declinedCandidateIds,
    pendingCandidateIds,
    closedCandidateIds,
  };
}

/**
 * Calculate requisition decay analysis
 * Shows how fill probability declines with days open
 *
 * IMPORTANT: medianDaysToFill uses candidate.hired_at - req.opened_at
 * to match the calculation in metricsEngine.ts for consistency across all views.
 */
function calculateReqDecay(
  requisitions: Requisition[],
  candidates: Candidate[],
  filters: MetricFilters
): ReqDecayAnalysis {
  const filteredReqs = filterRequisitions(requisitions, filters);
  const filteredReqIds = new Set(filteredReqs.map(r => r.req_id));
  const reqMap = new Map(filteredReqs.map(r => [r.req_id, r]));

  // Only look at reqs that have been open long enough or are closed
  // Exclude reqs that are too new to judge or missing opened_at
  const analyzableReqs = filteredReqs.filter(r => {
    if (!r.opened_at) return false; // STRICT: skip reqs without opened_at
    if (r.status === RequisitionStatus.Closed) return true;
    if (r.status === RequisitionStatus.Canceled) return false; // Don't count canceled
    // For open reqs, only include if they're old enough
    const daysOpen = calendarDays(new Date(), r.opened_at);
    return daysOpen >= 30; // At least 30 days old
  });

  // A req is filled when the ATS closed it as filled or it has an effective
  // hire. A req closed without a hire (closed_unfilled, canceled) is not
  // filled, and an open req whose opening was hired is.
  const reqIdsWithHire = new Set<string>();
  for (const c of candidates) {
    if (filteredReqIds.has(c.req_id) && isEffectiveHire(c)) reqIdsWithHire.add(c.req_id);
  }
  const isFilled = (r: Requisition): boolean => {
    if (r.inferred_status === 'closed_unfilled' || r.status === RequisitionStatus.Canceled) return false;
    return r.inferred_status === 'closed_filled' || reqIdsWithHire.has(r.req_id);
  };

  // Calculate days open and fill status for each req
  const reqsWithTime = analyzableReqs.map(r => {
    const endDate = r.closed_at || new Date();
    const daysOpen = calendarDays(endDate, r.opened_at!); // opened_at guaranteed by filter above
    const filled = isFilled(r);
    return { req: r, daysOpen, filled };
  });

  // Group into buckets. Buckets with no reqs are omitted — n=0 has no fill rate,
  // and a plotted 0% would read as "none of these reqs filled".
  const dataPoints: DecayDataPoint[] = [];
  for (const bucket of REQ_DECAY_BUCKETS) {
    const inBucket = reqsWithTime.filter(
      r => r.daysOpen >= bucket.min && r.daysOpen <= bucket.max
    );
    const filled = inBucket.filter(r => r.filled).length;

    const rate = safeRate(filled, inBucket.length).value;
    if (rate === null) continue;

    dataPoints.push({
      bucket: bucket.label,
      minDays: bucket.min,
      maxDays: bucket.max === Infinity ? 999 : bucket.max,
      count: inBucket.length,
      rate,
      cumulativeRate: 0,
      reqIds: inBucket.map(r => r.req.req_id),
      filledReqIds: inBucket.filter(r => r.filled).map(r => r.req.req_id),
    });
  }

  // Calculate cumulative rates (for reqs, this is fill rate up to that duration)
  let cumulativeFilled = 0;
  let cumulativeTotal = 0;
  dataPoints.forEach(dp => {
    cumulativeFilled += dp.count * dp.rate;
    cumulativeTotal += dp.count;
    dp.cumulativeRate = cumulativeTotal > 0 ? cumulativeFilled / cumulativeTotal : 0;
  });

  // Calculate overall stats using safe rate
  const totalReqs = reqsWithTime.length;
  const totalFilled = reqsWithTime.filter(r => r.filled).length;
  const fillRateResult = safeRate(totalFilled, totalReqs);
  const overallFillRate = fillRateResult.value ?? 0;

  // Calculate median days to fill using HIRED CANDIDATES (matches metricsEngine.ts)
  // This ensures consistency with Overview/Control Tower TTF calculations.
  // Hires are counted by hire date inside the selected window, exactly as
  // calculateOutcomeMetrics does. No hires in the window → median stays null.
  const hiresInRange = candidates
    .filter(c =>
      filteredReqIds.has(c.req_id) &&
      c.disposition === CandidateDisposition.Hired &&
      isInDateRange(c.hired_at, filters)
    );
  const ttfHires = hiresInRange
    .map(c => {
      const req = reqMap.get(c.req_id);
      if (!req?.opened_at || !c.hired_at) return null;
      const ttf = calendarDays(c.hired_at, req.opened_at);
      return ttf >= 0 ? { candidateId: c.candidate_id, ttf } : null;
    })
    .filter((h): h is { candidateId: string; ttf: number } => h !== null);
  const ttfValues = ttfHires.map(h => h.ttf).sort((a, b) => a - b);

  // Use proper median function matching metricsEngine.ts
  const medianDaysToFill = median(ttfValues);

  // Calculate decay rate
  const bucketsWithData = dataPoints.filter(dp => dp.count >= 3);
  let decayRatePerDay: number | null = null;
  let decayStartDay: number | null = null;

  if (bucketsWithData.length >= 2) {
    const first = bucketsWithData[0];
    const last = bucketsWithData[bucketsWithData.length - 1];
    const daySpan = last.minDays - first.minDays;
    const rateDrop = first.rate - last.rate;

    if (daySpan > 0 && rateDrop > 0) {
      decayRatePerDay = rateDrop / daySpan;
      const peakRate = Math.max(...bucketsWithData.map(b => b.rate));
      const decayBucket = bucketsWithData.find(b => b.rate < peakRate * 0.90);
      decayStartDay = decayBucket ? decayBucket.minDays : null;
    }
  }

  return {
    dataPoints,
    medianDaysToFill,
    overallFillRate,
    totalReqs,
    totalFilled,
    decayRatePerDay,
    decayStartDay,
    reqIds: reqsWithTime.map(r => r.req.req_id),
    filledReqIds: reqsWithTime.filter(r => r.filled).map(r => r.req.req_id),
    ttfCandidateIds: ttfHires.map(h => h.candidateId),
    ttfHiresInRange: hiresInRange.length,
  };
}

/**
 * Calculate cohort comparison between fast and slow hires
 * Identifies what factors differentiate successful fast hires from slow ones
 *
 * Returns the comparison (null under the gate) and the hires the gate
 * counted, so a "not enough data" line can quote the gate's own sample.
 */
function calculateCohortComparison(
  candidates: Candidate[],
  requisitions: Requisition[],
  events: Event[],
  filters: MetricFilters,
  stageMapping: StageMappingConfig,
  sittingOptions: SittingRuleOptions
): { comparison: CohortComparison | null; sampleHires: number } {
  const filteredReqs = filterRequisitions(requisitions, filters);
  const filteredReqMap = new Map(filteredReqs.map(r => [r.req_id, r]));

  // Identify hires from candidate disposition (not req status).
  // A candidate is a hire if disposition === Hired, both applied_at and hired_at
  // exist, and the hire date falls inside the selected window.
  const hiredCandidates = candidates.filter(c =>
    filteredReqMap.has(c.req_id) &&
    c.disposition === CandidateDisposition.Hired &&
    c.applied_at !== null &&
    isInDateRange(c.hired_at, filters)
  );

  if (hiredCandidates.length < MIN_HIRES_FOR_FAST_VS_SLOW) {
    return { comparison: null, sampleHires: hiredCandidates.length };
  }

  // Build per-req time to hire (application to hire, fillClock's
  // timeToHireDays) from the fastest hire on each req. A hire whose dates run
  // backwards has no time to hire and is left out, never read as a fast one.
  const reqTTFMap = new Map<string, number>();
  for (const c of hiredCandidates) {
    const ttf = timeToHireDays(c);
    if (ttf === null) continue;
    const existing = reqTTFMap.get(c.req_id);
    if (existing === undefined || ttf < existing) {
      reqTTFMap.set(c.req_id, ttf);
    }
  }

  // Interview records of the hires, classified once by the calendar's rule
  // (classifyInterviewSittings): a sitting is held when the ATS marked it
  // completed, when a scorecard was filed against the booked slot, or (while
  // the org counts scorecard-only interviews) when a scorecard records an
  // interview never booked. Every hire a cohort below can hold (hired in the
  // window on an in-scope req), with or without an application date.
  const hireIds = new Set(candidates
    .filter(c => filteredReqMap.has(c.req_id) && c.disposition === CandidateDisposition.Hired && isInDateRange(c.hired_at, filters))
    .map(c => c.candidate_id));
  const candidateById = new Map(candidates.map(c => [c.candidate_id, c]));
  const { sittings } = classifyInterviewSittings(
    events.filter(e => hireIds.has(e.candidate_id)),
    id => candidateById.get(id),
    new Date(),
    undefined,
    // The hires' events are a slice: kits ever booked are asked of every event given (or the caller's store set).
    { ...sittingOptions, bookedKits: sittingOptions.bookedKits ?? bookedKitsOf(events) }
  );
  const sittingsByHire = new Map<string, number>();
  const heldByHire = new Map<string, number>();
  for (const s of sittings) {
    sittingsByHire.set(s.candidateId, (sittingsByHire.get(s.candidateId) ?? 0) + 1);
    if (isHeldStatus(s.status)) heldByHire.set(s.candidateId, (heldByHire.get(s.candidateId) ?? 0) + 1);
  }

  const reqsWithTTF = Array.from(reqTTFMap.entries())
    .map(([reqId, ttf]) => ({ req: filteredReqMap.get(reqId)!, ttf }))
    .sort((a, b) => a.ttf - b.ttf);

  // Split into quartiles - fast (bottom 25%) and slow (top 25%)
  const quartileSize = Math.max(Math.floor(reqsWithTTF.length / 4), 1);
  const fastReqs = reqsWithTTF.slice(0, quartileSize);
  const slowReqs = reqsWithTTF.slice(-quartileSize);
  const allReqs = reqsWithTTF;

  // Helper to calculate cohort stats
  function calculateCohortStats(reqs: { req: Requisition; ttf: number }[]): HireCohortStats {
    const reqIds = new Set(reqs.map(r => r.req.req_id));
    // hmIds removed — unused

    // Get candidates for these reqs. Pipeline depth is a lifetime property of a
    // req, so every candidate on the cohort reqs counts; the reqs themselves are
    // already scoped to the window.
    const cohortCandidates = candidates.filter(c => reqIds.has(c.req_id));
    // Hires: same window as every other rate on this tab.
    const hiredCandidates = cohortCandidates.filter(c =>
      c.disposition === CandidateDisposition.Hired && isInDateRange(c.hired_at, filters)
    );

    // Events on the cohort reqs inside the window, used for the process metrics below.
    const cohortEvents = events.filter(e => reqIds.has(e.req_id) && isInDateRange(e.event_at, filters));

    // Calculate referral percentage using safe rate
    const referralCount = hiredCandidates.filter(c =>
      c.source === 'Referral' || c.source === 'referral'
    ).length;
    const referralRateResult = safeRate(referralCount, hiredCandidates.length, false);
    const referralPercent = (referralRateResult.value ?? 0) * 100;

    // Calculate average pipeline depth (candidates per req)
    const avgPipelineDepth = reqs.length > 0
      ? cohortCandidates.length / reqs.length
      : 0;

    // Calculate HM latency from events
    // Look for feedback events and calculate time from interview to feedback.
    // A step answered Ignore or "No scorecard" (hosted) is not an interview:
    // neither its sitting nor its card enters the latency.
    const steps = sittingOptions.interviewSteps;
    const feedbackEvents = cohortEvents.filter(e => e.event_type === EventType.FEEDBACK_SUBMITTED && !isNoScorecardStepEvent(e, steps));

    const interviewEvents = cohortEvents.filter(e => e.event_type === EventType.INTERVIEW_COMPLETED && !isNoScorecardStepEvent(e, steps));

    // Calculate average HM latency (simplified: time between interview and feedback).
    // Stays null when no interview→feedback pair was observed: an unmeasured
    // latency is not a zero-hour latency.
    let avgHMLatency: number | null = null;
    if (interviewEvents.length > 0 && feedbackEvents.length > 0) {
      // Group by candidate and find pairs
      const candidateFeedbackTimes: number[] = [];
      const interviewByCandidate = new Map<string, Date>();

      interviewEvents.forEach(e => {
        const existing = interviewByCandidate.get(e.candidate_id);
        if (!existing || e.event_at > existing) {
          interviewByCandidate.set(e.candidate_id, e.event_at);
        }
      });

      feedbackEvents.forEach(e => {
        const interviewDate = interviewByCandidate.get(e.candidate_id);
        if (interviewDate && e.event_at > interviewDate) {
          const latencyHours = (e.event_at.getTime() - interviewDate.getTime()) / (1000 * 60 * 60);
          if (latencyHours > 0 && latencyHours < 720) { // Cap at 30 days
            candidateFeedbackTimes.push(latencyHours);
          }
        }
      });

      if (candidateFeedbackTimes.length > 0) {
        avgHMLatency = candidateFeedbackTimes.reduce((a, b) => a + b, 0) / candidateFeedbackTimes.length;
      }
    }

    // Both "per hire" ratios follow ONE rule: count the cohort's own process
    // history, never clipped to the window. The window already picked the reqs
    // and the hires; clipping their events on top would make both numbers move
    // with the width of the date picker instead of with the process.
    //
    // Interviews per hire: the held interviews (screens, HM screens, onsites,
    // finals) of the hired candidates themselves, not every interview on the
    // req. A hire with no interview record at all is unknown, not zero
    // interviews, so the average is over the hires that have one; with none,
    // there is no average.
    const hiresWithRecords = hiredCandidates.filter(c => (sittingsByHire.get(c.candidate_id) ?? 0) > 0);
    const heldInterviewCount = hiresWithRecords.reduce((sum, c) => sum + (heldByHire.get(c.candidate_id) ?? 0), 0);
    const avgInterviewsPerHire = hiresWithRecords.length > 0
      ? heldInterviewCount / hiresWithRecords.length
      : null;

    // Submittals per hire: how many candidates on these reqs were put in front
    // of the HM for each hire — a funnel ratio, so the numerator is every
    // candidate on the cohort reqs that entered HM_SCREEN, over the whole
    // process. Stage entry comes from ANY event carrying a to_stage (ATS pulls
    // record HM screens as INTERVIEW_SCHEDULED / INTERVIEW_COMPLETED /
    // FEEDBACK_SUBMITTED, never as a STAGE_CHANGE), resolved through the org's
    // stage mapping.
    const uniqueSubmittalIds = new Set<string>();
    for (const e of events) {
      if (!e.candidate_id) continue;
      if (!reqIds.has(e.req_id)) continue;
      if (stageEnteredBy(e, stageMapping) === CanonicalStage.HM_SCREEN) {
        uniqueSubmittalIds.add(e.candidate_id);
      }
    }
    const uniqueSubmittals = uniqueSubmittalIds.size;
    const avgSubmittalsPerHire = hiredCandidates.length > 0
      ? uniqueSubmittals / hiredCandidates.length
      : 0;

    // Calculate TTF stats
    const ttfValues = reqs.map(r => r.ttf);
    const avgTimeToFill = ttfValues.length > 0
      ? ttfValues.reduce((a, b) => a + b, 0) / ttfValues.length
      : 0;
    // Use proper median function matching metricsEngine.ts.
    // ttfValues is non-empty whenever the cohort has reqs (each entry carries a
    // TTF), so the fallback only covers the empty-cohort case, which callers
    // already detect through count === 0.
    const medianTimeToFill = median(ttfValues) ?? 0;

    return {
      count: reqs.length,
      reqIds: reqs.map(r => r.req.req_id),
      hiredCandidateIds: hiredCandidates.map(c => c.candidate_id),
      avgTimeToFill,
      medianTimeToFill,
      avgHMLatency,
      referralPercent,
      avgPipelineDepth,
      avgInterviewsPerHire,
      hiresWithInterviewRecords: hiresWithRecords.length,
      avgSubmittalsPerHire
    };
  }

  const fastStats = calculateCohortStats(fastReqs);
  const slowStats = calculateCohortStats(slowReqs);
  const allStats = calculateCohortStats(allReqs);

  // Build factor comparisons
  const factors: SuccessFactorComparison[] = [];

  // HM Latency (lower is better). Both sides must be measured — with one side
  // unobserved there is no comparison to draw, so the row is suppressed rather
  // than shown as "0 hrs".
  if (fastStats.avgHMLatency !== null && slowStats.avgHMLatency !== null) {
    const delta = slowStats.avgHMLatency - fastStats.avgHMLatency;
    factors.push({
      factor: 'HM Feedback Latency',
      fastHiresValue: Math.round(fastStats.avgHMLatency),
      slowHiresValue: Math.round(slowStats.avgHMLatency),
      delta: delta > 0 ? `+${Math.round(delta)}` : Math.round(delta),
      unit: 'hrs',
      impactLevel: Math.abs(delta) > 24 ? 'high' : Math.abs(delta) > 8 ? 'medium' : 'low'
    });
  }

  // Referral percentage (higher is better)
  const referralDelta = fastStats.referralPercent - slowStats.referralPercent;
  factors.push({
    factor: 'Referral Source %',
    fastHiresValue: Math.round(fastStats.referralPercent),
    slowHiresValue: Math.round(slowStats.referralPercent),
    delta: referralDelta > 0 ? `+${Math.round(referralDelta)}` : Math.round(referralDelta),
    unit: '%',
    impactLevel: Math.abs(referralDelta) > 20 ? 'high' : Math.abs(referralDelta) > 10 ? 'medium' : 'low'
  });

  // Pipeline depth (more candidates = more options, usually better)
  const pipelineDelta = fastStats.avgPipelineDepth - slowStats.avgPipelineDepth;
  factors.push({
    factor: 'Pipeline Depth',
    fastHiresValue: fastStats.avgPipelineDepth.toFixed(1),
    slowHiresValue: slowStats.avgPipelineDepth.toFixed(1),
    delta: pipelineDelta > 0 ? `+${pipelineDelta.toFixed(1)}` : pipelineDelta.toFixed(1),
    unit: 'candidates/req',
    impactLevel: Math.abs(pipelineDelta) > 5 ? 'high' : Math.abs(pipelineDelta) > 2 ? 'medium' : 'low'
  });

  // Interviews per hire (fewer is more efficient). Like HM latency, both
  // sides must be measured: a cohort whose hires have no interview record has
  // no average to compare. Each side says how many of its hires it was
  // measured on.
  if (fastStats.avgInterviewsPerHire !== null && slowStats.avgInterviewsPerHire !== null &&
      (fastStats.avgInterviewsPerHire > 0 || slowStats.avgInterviewsPerHire > 0)) {
    const interviewDelta = slowStats.avgInterviewsPerHire - fastStats.avgInterviewsPerHire;
    const coverage = (s: HireCohortStats) =>
      `${s.hiresWithInterviewRecords.toLocaleString()} of ${s.hiredCandidateIds.length.toLocaleString()} hires with interview records`;
    factors.push({
      factor: 'Interviews per Hire',
      fastHiresValue: perHireLabel(fastStats.avgInterviewsPerHire),
      slowHiresValue: perHireLabel(slowStats.avgInterviewsPerHire),
      delta: interviewDelta > 0 ? `+${perHireLabel(interviewDelta)}` : perHireLabel(interviewDelta),
      unit: 'interviews',
      impactLevel: Math.abs(interviewDelta) > 3 ? 'high' : Math.abs(interviewDelta) > 1.5 ? 'medium' : 'low',
      fastCoverage: coverage(fastStats),
      slowCoverage: coverage(slowStats),
    });
  }

  // Submittals per hire (fewer is better calibration)
  if (fastStats.avgSubmittalsPerHire > 0 || slowStats.avgSubmittalsPerHire > 0) {
    const submittalDelta = slowStats.avgSubmittalsPerHire - fastStats.avgSubmittalsPerHire;
    factors.push({
      factor: 'Submittals per Hire',
      fastHiresValue: fastStats.avgSubmittalsPerHire.toFixed(1),
      slowHiresValue: slowStats.avgSubmittalsPerHire.toFixed(1),
      delta: submittalDelta > 0 ? `+${submittalDelta.toFixed(1)}` : submittalDelta.toFixed(1),
      unit: 'submittals',
      impactLevel: Math.abs(submittalDelta) > 3 ? 'high' : Math.abs(submittalDelta) > 1.5 ? 'medium' : 'low'
    });
  }

  // Time to hire comparison: application to hire, the fastest hire per req
  // (the cohorts are ranked on it). Not time to fill, which starts at the
  // opening, not the application.
  const ttfDelta = slowStats.avgTimeToFill - fastStats.avgTimeToFill;
  factors.push({
    factor: TIME_TO_HIRE_FACTOR,
    fastHiresValue: Math.round(fastStats.avgTimeToFill),
    slowHiresValue: Math.round(slowStats.avgTimeToFill),
    delta: `+${Math.round(ttfDelta)}`,
    unit: 'days',
    impactLevel: 'high' // This is the outcome metric
  });

  // Sort factors by impact level
  const impactOrder = { high: 0, medium: 1, low: 2 };
  factors.sort((a, b) => impactOrder[a.impactLevel] - impactOrder[b.impactLevel]);

  return {
    comparison: {
      fastHires: fastStats,
      slowHires: slowStats,
      allHires: allStats,
      factors
    },
    sampleHires: hiredCandidates.length
  };
}

/**
 * Get confidence level based on sample size
 */
function getInsightConfidence(sampleSize: number, threshold: number): 'HIGH' | 'MED' | 'LOW' | 'INSUFFICIENT' {
  if (sampleSize < threshold) return 'INSUFFICIENT';
  if (sampleSize >= threshold * 2) return 'HIGH';
  if (sampleSize >= threshold * 1.5) return 'MED';
  return 'LOW';
}

/**
 * Generate insights from decay analysis and cohort comparison
 * Each insight includes: sample size (n), evidence string, conditional language,
 * soWhat, nextStep, confidence, and contributing items for evidence drilldown
 */
function generateInsights(
  candidateDecay: CandidateDecayAnalysis,
  reqDecay: ReqDecayAnalysis,
  cohortComparison: CohortComparison | null
): VelocityInsight[] {
  const insights: VelocityInsight[] = [];

  // Only generate decay insights if we have sufficient data. The decay is
  // read off decided offers with a measurable time in process, so that is
  // the sample it is gated on and quoted with.
  const decaySample = candidateDecay.decaySampleSize;
  const hasEnoughOffers = decaySample >= MIN_OFFERS_FOR_DECAY;
  const hasEnoughReqs = reqDecay.totalReqs >= MIN_REQS_FOR_REQ_DECAY;
  const offerConfidence = getInsightConfidence(decaySample, MIN_OFFERS_FOR_DECAY);
  const reqConfidence = getInsightConfidence(reqDecay.totalReqs, MIN_REQS_FOR_REQ_DECAY);

  // Candidate decay insights - only if we have enough offers
  if (hasEnoughOffers && candidateDecay.decayRatePerDay && candidateDecay.decayStartDay) {
    const dailyDropPercent = (candidateDecay.decayRatePerDay * 100).toFixed(1);
    // Use conditional language for LOW confidence
    const decayVerb = offerConfidence === 'LOW' ? 'may drop' : 'drops';
    insights.push({
      type: 'warning',
      title: 'Candidate Interest May Decay Over Time',
      description: `Based on ${decaySample} decided offers with a known time in process, acceptance rate ${decayVerb} ~${dailyDropPercent}% per day after day ${candidateDecay.decayStartDay}.`,
      metric: `${dailyDropPercent}%/day decay`,
      action: 'Prioritize candidates who have been in process longest',
      evidence: `n=${decaySample} decided offers with a known time in process, decay starts day ${candidateDecay.decayStartDay}`,
      sampleSize: decaySample,
      soWhat: 'Candidates lose interest over time, reducing your offer acceptance rate.',
      nextStep: 'Move candidates to offer within the decay window to maximize acceptance.',
      confidence: offerConfidence
    });
  }

  const overallRate = candidateDecay.overallAcceptanceRate;
  if (hasEnoughOffers && candidateDecay.medianDaysToDecision && overallRate !== null) {
    const fastBucket = candidateDecay.dataPoints.find(dp => dp.minDays === 0);
    if (fastBucket && fastBucket.count >= MIN_BUCKET_SIZE_FOR_CHART && fastBucket.rate > overallRate * 1.2) {
      const bucketConfidence = getInsightConfidence(fastBucket.count, MIN_BUCKET_SIZE_FOR_CHART);
      // winVerb removed — unused
      insights.push({
        type: 'success',
        title: `Fast Processes ${bucketConfidence === 'LOW' ? 'Tend to' : ''} Win`,
        description: `Candidates receiving offers within 14 days accept at ${Math.round(fastBucket.rate * 100)}% (n=${fastBucket.count} decided) vs ${Math.round(overallRate * 100)}% of all decided offers.`,
        metric: `+${Math.round((fastBucket.rate - overallRate) * 100)}% acceptance`,
        action: 'Target 14-day offer timeline',
        evidence: `Fast bucket: ${fastBucket.count} decided offers at ${Math.round(fastBucket.rate * 100)}%`,
        sampleSize: fastBucket.count,
        soWhat: 'Speed is a competitive advantage in hiring top talent.',
        nextStep: 'Set a goal to extend offers within 14 days of first contact.',
        confidence: bucketConfidence
      });
    }
  }

  // Req decay insights - only if we have enough reqs
  if (hasEnoughReqs && reqDecay.decayRatePerDay && reqDecay.decayStartDay) {
    const dailyDropPercent = (reqDecay.decayRatePerDay * 100).toFixed(1);
    const decayVerb = reqConfidence === 'LOW' ? 'may decline' : 'declines';
    insights.push({
      type: 'warning',
      title: 'Req Fill Probability May Decline',
      description: `Based on ${reqDecay.totalReqs} reqs, fill probability ${decayVerb} ~${dailyDropPercent}% per day after day ${reqDecay.decayStartDay}.`,
      metric: `${dailyDropPercent}%/day decay`,
      action: 'Reassess strategy on reqs open >60 days',
      evidence: `n=${reqDecay.totalReqs} reqs, decay starts day ${reqDecay.decayStartDay}`,
      sampleSize: reqDecay.totalReqs,
      soWhat: 'Stale reqs are harder to fill and may indicate misaligned requirements.',
      nextStep: 'Review reqs older than 60 days for scope, comp, or HM engagement issues.',
      confidence: reqConfidence
    });
  }

  // Compare fast vs slow buckets for reqs - only with sufficient bucket sizes
  const fastReqBucket = reqDecay.dataPoints.find(dp => dp.minDays === 0);
  const slowReqBucket = reqDecay.dataPoints.find(dp => dp.minDays === 91);
  if (fastReqBucket && slowReqBucket &&
    fastReqBucket.count >= MIN_BUCKET_SIZE_FOR_CHART &&
    slowReqBucket.count >= MIN_BUCKET_SIZE_FOR_CHART) {
    if (fastReqBucket.rate > slowReqBucket.rate * 1.5) {
      const combinedCount = fastReqBucket.count + slowReqBucket.count;
      const combinedConfidence = getInsightConfidence(combinedCount, MIN_BUCKET_SIZE_FOR_CHART * 2);
      // correlateVerb removed — unused
      insights.push({
        type: 'info',
        title: 'Early Closure May Correlate with Success',
        description: `Reqs closed within 30 days show ${Math.round(fastReqBucket.rate * 100)}% fill rate (n=${fastReqBucket.count}) vs ${Math.round(slowReqBucket.rate * 100)}% for 90+ day reqs (n=${slowReqBucket.count}).`,
        metric: `${Math.round(fastReqBucket.rate * 100)}% vs ${Math.round(slowReqBucket.rate * 100)}%`,
        evidence: `Fast: n=${fastReqBucket.count}, Slow: n=${slowReqBucket.count}`,
        sampleSize: combinedCount,
        soWhat: 'Quick closures indicate strong alignment between job specs and candidate market.',
        nextStep: 'Identify patterns in fast-closing reqs to replicate success.',
        confidence: combinedConfidence
      });
    }
  }

  // Cohort comparison insights - only if cohort exists (already gated by MIN_HIRES_FOR_FAST_VS_SLOW)
  if (cohortComparison) {
    const { fastHires, slowHires, factors } = cohortComparison;
    const ttfDiff = slowHires.avgTimeToFill - fastHires.avgTimeToFill;
    const totalCohortSize = fastHires.count + slowHires.count;
    const cohortConfidence = getInsightConfidence(totalCohortSize, MIN_HIRES_FOR_FAST_VS_SLOW);

    // Overall speed difference. The cohorts are requisitions; each carries
    // its own number of hires.
    const cohortSize = (s: HireCohortStats) =>
      `${s.count} ${s.count === 1 ? 'req' : 'reqs'}, ${s.hiredCandidateIds.length} ${s.hiredCandidateIds.length === 1 ? 'hire' : 'hires'}`;
    insights.push({
      type: 'info',
      title: 'Speed Gap Between Cohorts',
      description: `The fastest 25% of reqs hire in ${Math.round(fastHires.avgTimeToFill)} days from application (${cohortSize(fastHires)}) vs ${Math.round(slowHires.avgTimeToFill)} days for the slowest 25% (${cohortSize(slowHires)}) — ${Math.round(ttfDiff)} day difference.`,
      metric: `${Math.round(ttfDiff)} day gap`,
      evidence: `Fast cohort: ${cohortSize(fastHires)}; Slow cohort: ${cohortSize(slowHires)}`,
      sampleSize: totalCohortSize,
      soWhat: 'Understanding what makes fast hires different can improve overall velocity.',
      nextStep: 'Review the factors below to identify actionable improvements.',
      confidence: cohortConfidence
    });

    // Find the most impactful differentiating factor
    const highImpactFactors = factors.filter(f => f.impactLevel === 'high' && f.factor !== TIME_TO_HIRE_FACTOR);
    if (highImpactFactors.length > 0) {
      const topFactor = highImpactFactors[0];
      const potentialQualifier = cohortConfidence === 'LOW' ? 'Potential ' : '';
      insights.push({
        type: 'success',
        title: `${potentialQualifier}Differentiator: ${topFactor.factor}`,
        description: `Fast hires: ${topFactor.fastHiresValue} ${topFactor.unit}${topFactor.fastCoverage ? ` (${topFactor.fastCoverage})` : ''} vs slow hires: ${topFactor.slowHiresValue} ${topFactor.unit}${topFactor.slowCoverage ? ` (${topFactor.slowCoverage})` : ''}. Delta: ${topFactor.delta} ${topFactor.unit}.`,
        metric: `${topFactor.delta} ${topFactor.unit}`,
        action: topFactor.factor.includes('Referral') ? 'Increase referral pipeline' :
          topFactor.factor.includes('HM') ? 'Coach HMs on faster feedback' :
            topFactor.factor.includes('Interview') ? 'Streamline interview process' :
              'Monitor this metric',
        evidence: `Fast: ${topFactor.fastHiresValue}, Slow: ${topFactor.slowHiresValue}`,
        sampleSize: totalCohortSize,
        soWhat: `This factor shows a meaningful difference between fast and slow hires.`,
        nextStep: topFactor.factor.includes('Referral') ? 'Launch a referral campaign for hard-to-fill roles.' :
          topFactor.factor.includes('HM') ? 'Set SLA expectations with HMs for feedback turnaround.' :
            topFactor.factor.includes('Interview') ? 'Audit interview loops for unnecessary stages.' :
              'Track this metric over time to validate correlation.',
        confidence: cohortConfidence
      });
    }

    // Referral insight if significant
    const referralDiff = fastHires.referralPercent - slowHires.referralPercent;
    if (referralDiff > 15) {
      // correlateVerb removed — unused
      insights.push({
        type: 'success',
        title: `Referrals ${cohortConfidence === 'LOW' ? 'May Correlate' : 'Correlate'} with Speed`,
        description: `Fast hires: ${Math.round(fastHires.referralPercent)}% referrals vs ${Math.round(slowHires.referralPercent)}% for slow hires.`,
        metric: `+${Math.round(referralDiff)}% referrals`,
        action: 'Push for referrals on stalled reqs',
        evidence: `Referral delta: ${Math.round(referralDiff)}%`,
        sampleSize: totalCohortSize,
        soWhat: 'Referrals often have faster hire cycles due to pre-existing trust.',
        nextStep: 'Prioritize referral outreach for roles that have been open >30 days.',
        confidence: cohortConfidence
      });
    }
  }

  // Sample size warning - use threshold constant
  if (decaySample < MIN_OFFERS_FOR_DECAY) {
    insights.push({
      type: 'info',
      title: 'Limited Offer Data',
      description: `Analysis based on ${decaySample} decided offers with a known time in process. Need ${MIN_OFFERS_FOR_DECAY} for full analysis.`,
      evidence: `n=${decaySample} decided offers with a known time in process`,
      sampleSize: decaySample,
      soWhat: 'Some decay insights are unavailable due to limited sample size.',
      nextStep: 'Continue collecting data to unlock additional analysis.',
      confidence: 'INSUFFICIENT'
    });
  }

  if (reqDecay.totalReqs < MIN_REQS_FOR_REQ_DECAY) {
    insights.push({
      type: 'info',
      title: 'Limited Req Data',
      description: `Analysis based on ${reqDecay.totalReqs} reqs. Need ${MIN_REQS_FOR_REQ_DECAY} for full analysis.`,
      evidence: `n=${reqDecay.totalReqs} reqs`,
      sampleSize: reqDecay.totalReqs,
      soWhat: 'Some req decay insights are unavailable due to limited sample size.',
      nextStep: 'Continue collecting data to unlock additional analysis.',
      confidence: 'INSUFFICIENT'
    });
  }

  return insights;
}

/**
 * Main function to calculate all velocity metrics
 *
 * Every cohort here honours filters.dateRange: reqs open during the window,
 * offers extended in the window, hires by hire date in the window.
 *
 * `stageMapping` is the org's ATS stage mapping, used to resolve which stage an
 * event entered. Callers pass config.stageMapping — without it an org's custom
 * stage names resolve to no stage at all.
 *
 * `sittingOptions` is the held rule's switch: callers pass
 * `{ countScorecardOnly: config.countScorecardOnlyInterviews ?? true }` so the
 * interviews per hire count what the Interview Calendar counts.
 */
export function calculateVelocityMetrics(
  candidates: Candidate[],
  requisitions: Requisition[],
  events: Event[],
  users: User[],
  filters: MetricFilters,
  stageMapping: StageMappingConfig,
  sittingOptions: SittingRuleOptions = {}
): VelocityMetrics {
  const candidateDecay = calculateCandidateDecay(candidates, requisitions, filters);
  const reqDecay = calculateReqDecay(requisitions, candidates, filters);
  const { comparison: cohortComparison, sampleHires: cohortSampleHires } =
    calculateCohortComparison(candidates, requisitions, events, filters, stageMapping, sittingOptions);
  const insights = generateInsights(candidateDecay, reqDecay, cohortComparison);

  return {
    candidateDecay,
    reqDecay,
    cohortComparison,
    cohortSampleHires,
    insights
  };
}
