// Metrics types for the Recruiter Productivity Dashboard

import { Requisition, CanonicalStage } from './entities';
import type { EvidenceRef } from './evidence';

// ===== DATE RANGE =====

export interface DateRange {
  startDate: Date;
  endDate: Date;
}

export type DateRangePreset = '30' | '60' | '90' | '180' | '365' | 'custom';

// ===== FILTERS =====

/**
 * Sentinel value for "this req has no value on that dimension".
 * The ATS leaves function / business unit / job family / level / region blank on
 * plenty of reqs; those reqs are still real and a leader must be able to select
 * them. Filter dropdowns show this as "Unspecified" — never as the string
 * "null", and never by silently dropping the reqs from the option list.
 */
export const UNSPECIFIED_FILTER_VALUE = '__unspecified__';

/** Label shown for {@link UNSPECIFIED_FILTER_VALUE} in every filter surface. */
export const UNSPECIFIED_FILTER_LABEL = 'Unspecified';

/**
 * Match a single requisition dimension (function, business unit, job family,
 * level, region) against the selected filter values.
 *
 * - No selection: everything matches.
 * - Null / empty value on the req: matches only when the caller selected the
 *   Unspecified sentinel.
 */
export function matchesDimensionFilter(
  value: string | null | undefined,
  selected: string[] | undefined
): boolean {
  if (!selected || selected.length === 0) return true;
  if (value === null || value === undefined || value === '') {
    return selected.includes(UNSPECIFIED_FILTER_VALUE);
  }
  return selected.includes(value);
}

/** Normalize a raw req dimension value to the key used by filters and counts. */
export function dimensionFilterValue(value: string | null | undefined): string {
  return value === null || value === undefined || value === ''
    ? UNSPECIFIED_FILTER_VALUE
    : value;
}

export interface MetricFilters {
  dateRange: DateRange;
  recruiterIds?: string[];
  functions?: string[];
  /** Requisition business unit (Greenhouse job custom field), e.g. "ALPHA", "BETA". */
  businessUnits?: string[];
  costCenters?: string[];
  jobFamilies?: string[];
  levels?: string[];
  regions?: string[];
  locationTypes?: string[];
  hiringManagerIds?: string[];
  sources?: string[];
  useWeighted: boolean;
  normalizeByLoad: boolean;
}

// ===== OUTCOME METRICS =====

export interface OutcomeMetrics {
  hires: number;
  offersExtended: number;
  offersAccepted: number;
  offerAcceptanceRate: number | null;  // null if no offers
  timeToFillMedian: number | null;  // days, null if no hires
  /** Hires the median is built from (a start the ATS supplied, before the hire). */
  timeToFillSample: number;
  /**
   * Hires with no measurable start: the ATS gave no opening date, and the
   * job-level open date falls after the candidate applied. Reported, never
   * guessed.
   */
  timeToFillExcluded: number;
  /**
   * Measured hires whose opening was created AFTER the candidate applied.
   * Their elapsed time is real (and Greenhouse reports it the same way) but
   * it measures how fast the headcount opened, not how long the search took.
   */
  timeToFillStartedAfterApplied: number;
  /** Median days from application to hire. Immune to requisition-date faults. */
  timeToHireMedian: number | null;
  /** Hires behind timeToHireMedian. */
  timeToHireSample: number;
  /**
   * The candidates each count above was taken over, so a tile opens exactly
   * the rows it counted. Absent on payloads computed before it existed.
   */
  ids?: OutcomeIds;
}

/** The candidate ids behind an OutcomeMetrics, one list per count. */
export interface OutcomeIds {
  /** `hires`: effective hires with a hire date in the window. */
  hireIds: string[];
  /** `offersExtended`: offers extended in the window. */
  offerIds: string[];
  /** Of `offerIds`, the offers the candidate accepted (offerOutcomeOf). */
  acceptedOfferIds: string[];
  /** Of `offerIds`, the offers the candidate declined (offerOutcomeOf). */
  declinedOfferIds: string[];
  /** The hires behind `timeToFillMedian` (`timeToFillSample`). */
  timeToFillMeasuredIds: string[];
  /** The hires with no measurable start (`timeToFillExcluded`). */
  timeToFillExcludedIds: string[];
}

// ===== EXECUTION VOLUME METRICS =====

/**
 * Was the recruiter's screening time well spent? A screen "advances" when
 * the candidate later enters HM Screen or beyond. A screen is only judged
 * once it is older than the maturity window; younger ones are pending, not
 * failures.
 */
export interface ScreenYield {
  /** Screens in the window: matured + pending. */
  screens: number;
  /**
   * The screens behind the counts, each with its screen time: matured screens
   * that advanced, matured screens that did not, and pending screens. A
   * candidate screened twice appears twice. Absent on older cached payloads.
   */
  advancedScreens?: EvidenceRef[];
  missedScreens?: EvidenceRef[];
  pendingScreens?: EvidenceRef[];
  /** Screens older than maturityDays, so old enough to judge. */
  matured: number;
  /** Matured screens whose candidate later entered HM Screen or beyond. */
  advanced: number;
  /** Screens younger than maturityDays: too soon to say. */
  pending: number;
  /** advanced / matured. Null when nothing has matured. */
  advanceRate: number | null;
  /**
   * 2 × the org's median screen→submittal time, in days. Null when the org
   * has no measurable screen→submittal, in which case every screen is pending.
   */
  maturityDays: number | null;
  /**
   * Median screen length, minutes: each screen's booked slot, else an
   * estimate (lengthBasis says how many). Null when no screen's length is known.
   */
  medianScreenMinutes: number | null;
  /**
   * Recruiter-hours of screening per judged screen that advanced: the judged
   * screens' hours (screeningHours) over the advances. Null without
   * advances, or when a judged screen's length is unknown (never 0 h).
   */
  hoursPerAdvance: number | null;
  /**
   * Hours spent on the judged screens, booked slots plus estimates. Null when
   * any judged screen's length is unknown. Absent on the team total and on
   * older cached payloads.
   */
  screeningHours?: number | null;
  /** The part of screeningHours that is estimated (screens with no booked slot). Null with screeningHours. */
  estimatedHours?: number | null;
  /**
   * Every screen by where its length comes from (docs/unbooked-interviews-2026-10-11.md
   * R4): its own booked slot, the person's own median booked screen, the
   * org's median booked screen, or unknown (no booked screen to estimate
   * from). Absent on the team total and on older cached payloads.
   */
  lengthBasis?: { slot: number; ownMedian: number; orgMedian: number; unknown: number };
  /** lengthBasis over the judged (matured) screens only: the screens behind screeningHours. */
  judgedLengthBasis?: { slot: number; ownMedian: number; orgMedian: number; unknown: number };
  /**
   * The run had no booked-length medians (its rows are a slice of the data,
   * as under a Sources filter, and none were kept from a run over all of it),
   * so a screen with no booked time has no estimate in this view. Not the org
   * having no booked screen to estimate from.
   */
  lengthEstimatesUnavailable?: boolean;
}

export interface ExecutionVolumeMetrics {
  /**
   * null when the dataset records no outreach at all (the ATS never syncs
   * OUTREACH_SENT), which is "we cannot see this", not "nobody reached out".
   * A number — including 0 — means the org does log outreach and this
   * recruiter sent that many in the window.
   */
  outreachSent: number | null;
  /**
   * Screens held that this recruiter sat (the field keeps its old name):
   * screen interviews booked and held, or recorded by scorecard alone, one
   * interview counted once (a loop), credited to everyone who sat it. Not
   * entries into the Screen stage, and not only the screens Greenhouse
   * marked complete. Shown as "Screens held".
   */
  screensCompleted: number;
  submittalsToHM: number;
  interviewLoopsScheduled: number;
  followUpVelocityMedian: number | null;  // hours
  /** Null for rows with no recruiter to credit. Absent on older cached payloads. */
  screenYield?: ScreenYield | null;
}

// ===== FUNNEL CONVERSION METRICS =====

export interface StageConversion {
  fromStage: CanonicalStage;
  toStage: CanonicalStage;
  entered: number;
  /**
   * Entrants who later reached `toStage` by the one rule
   * (enrichment/stageEntry.ts): an event into it, their current stage, an
   * offer or hire date, or an accepted offer when `toStage` is Hired. No
   * record of `toStage` for the candidate (skipped or not logged) is not a
   * pass, and an offer still out is not a hire.
   */
  converted: number;
  /** null if nobody entered, or when `destinationRecorded` is false. */
  rate: number | null;
  /**
   * False when no stage mapping or date in the whole dataset records a
   * candidate reaching `toStage` (a Hired disposition with no hire date does
   * not count): a pass cannot be seen, so there is no rate (never 0%).
   * Absent when the caller did not ask, and on older cached payloads.
   */
  destinationRecorded?: boolean;
  /**
   * The candidates counted: `enteredRefs` with their first entry into
   * `fromStage` inside the window, `convertedRefs` with the earliest dated
   * fact that puts them in `toStage` (null when none is dated). Absent on
   * older cached payloads.
   */
  enteredRefs?: EvidenceRef[];
  convertedRefs?: EvidenceRef[];
}

export interface FunnelConversionMetrics {
  screenToHmScreen: StageConversion;
  hmScreenToOnsite: StageConversion;
  onsiteToOffer: StageConversion;
  offerToHired: StageConversion;
}

// ===== AGING AND FLOW METRICS =====

export interface AgingBucket {
  label: string;
  min: number;
  max: number | null;  // null for "120+"
  count: number;
  reqIds: string[];
}

export interface AgingMetrics {
  openReqCount: number;
  /** The reqs behind openReqCount. Absent on payloads computed before it existed. */
  openReqIds?: string[];
  agingBuckets: AgingBucket[];
  stalledReqs: {
    count: number;
    threshold: number;  // days
    reqIds: string[];
  };
}

// ===== COMPLEXITY SCORING =====

export interface ComplexityWeights {
  levelWeights: Record<string, number>;
  marketWeights: {
    Remote: number;
    Hybrid: number;
    Onsite: number;
    hardMarketBonus: number;
  };
  nicheWeights: Record<string, number>;
}

export interface ComplexityScore {
  reqId: string;
  levelWeight: number;
  marketWeight: number;
  nicheWeight: number;
  hmWeight: number;
  totalScore: number;
}

// ===== WEIGHTED METRICS =====

export interface WeightedMetrics {
  weightedHires: number;
  weightedOffers: number;
  offerMultiplier: number;
  complexityScores: ComplexityScore[];
  /** The hires and offers the weighted figures were summed over. Absent on older cached payloads. */
  hireIds?: string[];
  offerIds?: string[];
  /** Each hire's weight in weightedHires (its req's complexity score, 1 when unscored), by candidate id. */
  hireWeights?: Record<string, number>;
}

// ===== TIME ATTRIBUTION =====

/** One wait under "Where time is going". */
export type TimeAttributionWait = 'leadToFirstAction' | 'screenToSubmittal' | 'feedbackLatency' | 'decisionLatency' | 'offerToHire';

/**
 * The waits behind one median, as parallel arrays (one index per wait), so
 * the metrics Worker posts ids and numbers rather than an object per wait.
 */
export interface WaitSamples {
  candidateIds: string[];
  /** When each wait ended (ms since epoch): the date its row is listed by. */
  endedAt: number[];
  hours: number[];
}

export interface TimeAttribution {
  recruiterControlledTime: {
    leadToFirstAction: number | null;  // hours median
    screenToSubmittal: number | null;  // hours median
  };
  hmControlledTime: {
    feedbackLatency: number | null;  // hours median
    decisionLatency: number | null;  // hours median
    /**
     * Interviewed candidates with an offer or rejection since their last
     * interview, whose last interview has no time (recorded by scorecard,
     * never booked): the wait is unknown, so they are left out of
     * decisionLatency and counted here. Absent on older payloads.
     */
    decisionUntimed?: number;
  };
  opsControlledTime: {
    offerApprovalLatency: number | null;  // hours median
    available: boolean;
  };
  /**
   * Each median's waits: those that started and ended in the date range.
   * Absent on older cached payloads.
   */
  waits?: Record<TimeAttributionWait, WaitSamples>;
}

// ===== HIRING MANAGER FRICTION =====

// Stage-level time breakdown for pipeline visualization.
//
// The four active-stage fields are medians measured from real stage-entry
// events. They are null when this HM's candidates carry no stage timestamps
// for that transition — never an estimate, and never 0 standing in for
// "unknown".
export interface StageTimeBreakdown {
  sourcingHours: number | null;   // LEAD/APPLIED → SCREEN
  screeningHours: number | null;  // SCREEN → HM_SCREEN
  hmReviewHours: number | null;   // HM_SCREEN → ONSITE
  interviewHours: number | null;  // ONSITE/FINAL duration
  feedbackHours: number | null;   // Median wait for interview feedback; null when none was measured
  decisionHours: number | null;   // Median wait for the hire/no-hire decision; null when none was measured
}

export interface HMTimeComposition {
  /** Sum of the measured active-stage medians. Null when none were measured. */
  activeTimeHours: number | null;
  /** Median wait for interview feedback. Null when none was measured — never 0. */
  feedbackLatencyHours: number | null;
  /** Median wait for the hire/no-hire decision. Null when none was measured — never 0. */
  decisionLatencyHours: number | null;
  /**
   * feedbackLatency + decisionLatency. Null unless both were measured: a sum
   * with one side unknown is not a total.
   */
  totalLatencyHours: number | null;
  /**
   * % of the median candidate cycle spent waiting on this HM (0-100).
   * Null when no active-stage time was measured (no denominator) or when
   * either wait was not measured (no numerator); an unknown wait is not 0.
   */
  timeTaxPercent: number | null;
  // Stage breakdown for detailed visualization
  stageBreakdown: StageTimeBreakdown;
}

/**
 * One measured wait behind an HM's latency medians — the evidence a user needs
 * to answer "which candidates, where did they get stuck, for how long".
 *
 * `endedAt` is null for a wait that is still open (nobody has submitted the
 * scorecard / made the decision yet); `hours` is then the wait so far.
 */
export interface HMWaitObservation {
  candidateId: string;
  reqId: string;
  kind: 'feedback' | 'decision';
  /** Interview completion the wait is measured from. */
  startedAt: Date;
  /** Scorecard submitted / offer extended or rejection sent. Null while still waiting. */
  endedAt: Date | null;
  hours: number;
  /** Canonical stage the candidate was in when the wait started. */
  stage: CanonicalStage | null;
  /** For a missing scorecard: the interview's name, when the sync recorded it. */
  interviewName?: string | null;
  /** For a missing scorecard: who sat on that interview (whose card it is), when recorded. */
  interviewerIds?: string[] | null;
  /**
   * An open decision whose last interview was recorded by scorecard (no
   * booked slot): `startedAt` is the end of the day the card names (or its
   * filing), so `hours` is a lower bound, not a measured wait.
   */
  untimed?: boolean;
}

/**
 * Per-observation detail behind the friction medians. The medians of
 * `feedbackWaits` / `decisionWaits` are exactly `feedbackLatencyMedian` /
 * `decisionLatencyMedian` — these rows ARE the medians' inputs.
 */
export interface HMFrictionEvidence {
  feedbackWaits: HMWaitObservation[];
  decisionWaits: HMWaitObservation[];
  /** Interviewed candidates with no decision yet (endedAt null). */
  openDecisions: HMWaitObservation[];
  /** Completed interviews past the feedback SLA with no scorecard (endedAt null). */
  missingFeedback: HMWaitObservation[];
  /** Decided candidates whose last interview has no time, so no measured decision wait (decisionUntimedCount). Absent on older payloads. */
  untimedDecisions?: HMUntimedDecision[];
}

/**
 * A candidate with an offer or rejection since their last interview held,
 * when that interview was recorded by scorecard alone (no booked slot): the
 * wait for the decision cannot be measured. It is never measured from an
 * earlier interview instead.
 */
export interface HMUntimedDecision {
  candidateId: string;
  reqId: string;
  /** The interview day the scorecard names, or when it was filed if it names none. */
  interviewAt: Date;
  /** Canonical stage the candidate was in at that interview, when known. */
  stage?: CanonicalStage | null;
}

/**
 * Why a hiring manager's `hmWeight` is the default 1.0 rather than a reading:
 * too few candidates interviewed (`config.thresholds.minLoopsForHMWeight`), no
 * measured decision wait of their own, or a median decision wait across
 * managers of zero, which leaves nothing to compare against.
 */
export type HMWeightDefaultReason = 'few_loops' | 'no_decision_wait' | 'zero_median';

/**
 * The stage moves on an HM's candidates that the cycle's stage medians could
 * be built from (a move out of LEAD/APPLIED, SCREEN, HM_SCREEN, ONSITE or
 * FINAL), split by whether the move was timed. A stage is timed only when it
 * lasted at least an hour and under `STAGE_TIME_LIMIT_HOURS` (30 days), so a
 * missing cycle can mean "no moves" or "moves, none timed" — and the page
 * must not call the second one missing stage dates.
 */
export interface HMStageMoveCounts {
  /** Moves the stage medians were built from. */
  timed: number;
  /** Moves after 30 days or more in the stage; not timed. */
  overLimit: number;
  /** Moves within the hour the stage was entered; not timed. */
  underHour: number;
}

export interface HiringManagerFriction {
  hmId: string;
  hmName: string;
  reqsInRange: number;
  feedbackLatencyMedian: number | null;  // hours
  decisionLatencyMedian: number | null;  // hours
  /** Resolved decisions behind decisionLatencyMedian (offer or rejection after the last interview). */
  decisionSampleSize: number;
  /**
   * Decided candidates (an offer or rejection since) left out of the decision
   * median because their last interview has no time (recorded by scorecard
   * only). The rows are evidence.untimedDecisions. Absent on older payloads.
   */
  decisionUntimedCount?: number;
  /** Feedback submissions behind feedbackLatencyMedian. */
  feedbackSampleSize: number;
  /**
   * Interviewed candidates with no offer, rejection, or withdrawal since their
   * last interview. The count includes those whose last interview was
   * recorded by scorecard (rows marked `untimed`); the median and longest
   * wait are the timed ones only.
   */
  openDecisions: { count: number; medianWaitDays: number | null; maxWaitDays: number | null };
  /** Completed interviews past the feedback SLA with no scorecard submitted. Invisible to the latency median. */
  missingFeedback: { count: number; ofInterviews: number; medianDaysOverdue: number | null };
  offerAcceptanceRate: number | null;
  hmWeight: number;
  /** Set when `hmWeight` is the default 1.0, not a measurement; null when it was measured. */
  hmWeightDefaultReason: HMWeightDefaultReason | null;
  loopCount: number;  // for confidence indicator
  // Time composition metrics
  composition: HMTimeComposition;
  /** Stage moves behind `composition`'s stage medians. Absent on payloads computed before it existed. */
  stageMoves?: HMStageMoveCounts;
  /** Per-observation detail behind the medians above. */
  evidence: HMFrictionEvidence;
}

// ===== RECRUITER SUMMARY =====

export interface RecruiterSummary {
  recruiterId: string;
  recruiterName: string;
  team: string | null;
  outcomes: OutcomeMetrics;
  executionVolume: ExecutionVolumeMetrics;
  funnelConversion: FunnelConversionMetrics;
  aging: AgingMetrics;
  weighted: WeightedMetrics;
  timeAttribution: TimeAttribution;
  productivityIndex: number;
  activeReqLoad: number;
}

// ===== OVERVIEW METRICS =====

export interface PriorPeriodMetrics {
  hires: number;
  weightedHires: number;
  offers: number;
  acceptRate: number | null;
  medianTTF: number | null;
  // No stalledReqCount: a req's past activity state is not kept, so a prior
  // "stalled" count was today's count again and every comparison read flat.
  avgProductivity: number | null;
  label: string;  // e.g., "prior 90d"
}

/**
 * One recruiter's prior figures. Hires, weighted hires and offers are null,
 * not 0, when the recruiter was not there to measure: no req load in the
 * prior window, or joined the ATS after it, with nothing credited there.
 */
export interface RecruiterPriorPeriodMetrics extends Omit<PriorPeriodMetrics, 'hires' | 'weightedHires' | 'offers'> {
  hires: number | null;
  weightedHires: number | null;
  offers: number | null;
  /** Each "Where time is going" median in the prior window, and how many waits it was taken over. Absent on older payloads. */
  waits?: Record<TimeAttributionWait, { median: number | null; count: number }>;
}

/** Actual date span of outcome data (ignores date filter). Null = no data at all. */
export interface DataDateRange {
  earliestHire: Date | null;
  latestHire: Date | null;
  earliestOffer: Date | null;
  latestOffer: Date | null;
  allTimeHires: number;
  allTimeOffers: number;
}

export interface OverviewMetrics {
  totalHires: number;
  totalWeightedHires: number;
  totalOffers: number;
  totalOfferAcceptanceRate: number | null;
  medianTTF: number | null;
  /** Hires behind medianTTF, and hires with no measurable start. */
  medianTTFSample?: number;
  medianTTFExcluded?: number;
  /** Measured hires whose opening was created after the candidate applied. */
  medianTTFStartedAfterApplied?: number;
  /** Median days application → hire, always computable. */
  medianTimeToHire?: number | null;
  medianTimeToHireSample?: number;
  medianHMDecisionLatency: number | null;
  /** The waits behind medianHMDecisionLatency: last interview in the window to the first offer or rejection after it. */
  hmDecisionWaits?: HMDecisionWait[];
  /** Decided candidates left out of medianHMDecisionLatency: their last interview in the window has no time (recorded by scorecard only). */
  hmDecisionUntimed?: HMUntimedDecision[];
  /** The candidates behind totalHires, totalOffers, the accept rate and medianTTF. */
  outcomeIds?: OutcomeIds;
  /** Each hire's weight in totalWeightedHires, by candidate id. */
  hireWeights?: Record<string, number>;
  stalledReqCount: number;
  /** The reqs behind stalledReqCount, so a team view reads the one count and opens its rows. */
  stalledReqIds?: string[];
  /**
   * The team's screen yield: every held SCREEN loop on the filtered reqs,
   * whoever sat it or nobody, each once (calculateTeamScreenYield), the
   * Overview's "Screens held". The recruiter rows added up drop the screens
   * sat by people with no row. Set with the recruiter rows.
   */
  teamScreenYield?: ScreenYield;
  recruiterSummaries: RecruiterSummary[];
  /**
   * The same rows without the Recruiters filter, set only while that filter
   * is on: what Character sheets reads each recruiter's expected results
   * from, so narrowing the view to a few people does not leave them nobody
   * to be compared with. Absent when the filter is off (recruiterSummaries
   * is then the whole board).
   */
  recruiterSummariesUnfiltered?: RecruiterSummary[];
  /**
   * The team's stage conversion: every stage entry on the filtered reqs,
   * computed once (calculateFunnelConversionMetrics, recruiterId null), never
   * pooled from leaderboard rows, which drop the reqs whose owner has no row.
   * Set with the recruiter rows; absent until they are.
   */
  funnelConversion?: FunnelConversionMetrics;
  /**
   * The team's "Where time is going": the same waits over every req the
   * filters allow (calculateTimeAttribution, recruiterId null), pooled wait
   * by wait, never a median of the rows' medians. Set with the recruiter
   * rows, beside the team funnel it is compared the same way as.
   */
  teamTimeAttribution?: TimeAttribution;
  priorPeriod?: PriorPeriodMetrics;
  recruiterPriorPeriods?: Record<string, RecruiterPriorPeriodMetrics>;  // Per-recruiter prior period data
  dataDateRange?: DataDateRange;
}

/** One wait behind the Overview's median HM decision latency. */
export interface HMDecisionWait {
  candidateId: string;
  /** The candidate's last interview held in the window (a timed one). */
  interviewAt: Date;
  /** The first offer or rejection after it. */
  decisionAt: Date;
  hours: number;
}

// ===== QUALITY GUARDRAILS =====

export interface QualityMetrics {
  offerAcceptanceByRecruiter: Array<{
    recruiterId: string;
    recruiterName: string;
    acceptanceRate: number | null;
    offerCount: number;
  }>;
  offerAcceptanceByFunction: Array<{
    function: string;
    acceptanceRate: number | null;
    offerCount: number;
  }>;
  lateStageFallout: {
    /** count = candidates lost, cohort = candidates who entered the stage in the window, rate = count / cohort */
    onsiteToReject: { count: number; cohort: number; rate: number | null };
    offerToDecline: { count: number; cohort: number; rate: number | null };
    offerToWithdraw: { count: number; cohort: number; rate: number | null };
  };
  candidateExperience: {
    applicationToFirstTouchMedian: number | null;  // hours
    timeBetweenStepsMedian: number | null;  // hours
  };
}

// ===== METRIC AUDITABILITY =====

export interface MetricAudit {
  metricName: string;
  formula: string;
  includedRecordsCount: number;
  includedRecordIds: string[];
  computedAt: Date;
  filters: MetricFilters;
}

// ===== REQ DETAIL =====

export interface ReqDetail {
  req: Requisition;
  candidateCount: number;
  stageDistribution: Record<string, number>;
  lastActivityAt: Date | null;
  lastActivityType: string | null;
  complexityScore: number;
  isStalled: boolean;
  ageInDays: number;
  hmName: string;
  delayContributor: 'HM' | 'Recruiter' | 'Ops' | 'None';
  delayDays: number;
}

// ===== WEEKLY TREND DATA =====

export interface WeeklyTrend {
  weekStart: Date;
  weekEnd: Date;
  hires: number;
  offers: number;
  hmLatencyMedian: number | null;
  outreachSent: number;
  // screens / submissions / onsites count interviews HELD, as the Interview
  // Calendar marks them (interviewCalendarService classifyInterviewSittings):
  // Greenhouse marked it complete, a scorecard was filed for the booked slot,
  // or (while config.countScorecardOnlyInterviews is on) a scorecard is the
  // only record of it, dated by the day the card names. Each interview once
  // (one Greenhouse interview step, else one day, per candidate and stage: a
  // panel split over two days is one), in the week of its first held start.
  // A screen with no Greenhouse record at all is not counted. A series is
  // null in every week when the loaded data holds no interview record at its
  // stage (unknown, not 0), decided per series (interviewStagesRecorded).
  screens: number | null;        // Recruiter screens held
  submissions: number | null;    // HM screens held
  // Candidates ENTERING each stage this week: one per contiguous run of
  // same-stage entries (any event with a to_stage), in the week the run
  // starts. Entered and held in the same week are different people, so the
  // two are never divided. Never unknown for want of interview records.
  screensEntered: number;
  submissionsEntered: number;
  onsitesEntered: number;
  stageChanges: number;      // Total pipeline movement (all stage transitions)
  applicants: number;        // New applications received
  onsites: number | null;        // Onsites held
  withdrawals: number;       // Candidates who withdrew this week (withdrawn_at); a withdrawal after an offer counts as an offer decline instead
  offerDeclines: number;     // Offers the candidate said no to this week (offerOutcomeOf === 'declined', bucketed on resolvedAt)
  transfers: number;         // Applications closed because the person moved to another req this week (transferred_at); never a rejection
  weightedHires: number;     // Sum of complexity scores for hires this week
  openReqCount: number;      // Number of open reqs during this week
  productivityIndex: number | null;  // weightedHires / openReqCount
  // The hires behind weightedHires and each one's weight (parallel arrays).
  // Optional: weeks cached before these were kept carry neither.
  hireIds?: string[];
  hireWeights?: number[];
}

// ===== SOURCE EFFECTIVENESS =====

export interface StageFunnelData {
  stage: string;
  entered: number;
  passed: number;
  passRate: number | null;
  /** The candidates counted as entered / passed — the rows behind the cell. */
  enteredIds: string[];
  passedIds: string[];
  /**
   * Offer step only: passRate is accepted / decided (accepted + declined);
   * `passed` / `passedIds` are the accepted ones. Offers still out (pendingIds)
   * and offers closed with no candidate decision (closedIds) are in neither half.
   */
  decided?: number;
  declinedIds?: string[];
  pendingIds?: string[];
  closedIds?: string[];
}

export interface SourceMetrics {
  source: string;
  totalCandidates: number;
  hires: number;
  hireRate: number | null;  // hires / total, null if 0 candidates
  offers: number;
  offerAcceptRate: number | null;  // accepted / decided (accepted + declined)
  medianTimeToHire: number | null;  // days
  screenPassRate: number | null;  // passed screen / total screened
  onsitePassRate: number | null;  // passed onsite / total onsite
  funnel: StageFunnelData[];  // stage-by-stage progression
  /** The rows behind the counts: every candidate from this source in range, the offers, the hires. */
  candidateIds: string[];
  offerIds: string[];
  hireIds: string[];
}

export interface SourceEffectivenessMetrics {
  bySource: SourceMetrics[];
  bestSource: {
    name: string;
    hireRate: number;  // For best: % of all hires from this source
    hires: number;
    totalCandidates: number;
  } | null;
  worstSource: {
    name: string;
    hireRate: number;  // For worst: actual conversion rate (hires/candidates)
    hires: number;
    totalCandidates: number;
  } | null;
  totalCandidates: number;
  totalHires: number;  // Total hires across all sources
  sourceDistribution: Array<{ source: string; percentage: number }>;
}
