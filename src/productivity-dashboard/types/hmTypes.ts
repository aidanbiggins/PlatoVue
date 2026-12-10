// HM-focused types for the Productivity Dashboard
// These types support the Hiring Manager analytics features

import { Requisition, Candidate, Event } from './entities';
import type { SittingFeedback } from '../services/interviewFeedbackMatch';

// ===== HM DECISION BUCKETS =====

/**
 * Decision buckets represent stages from the HM's perspective.
 * These are used for funnel visualization and action tracking.
 */
export enum HMDecisionBucket {
    HM_REVIEW = 'HM_REVIEW',           // Resume review, HM review, submitted to HM
    HM_INTERVIEW_DECISION = 'HM_INTERVIEW_DECISION', // Move to interview, schedule loop
    HM_FEEDBACK = 'HM_FEEDBACK',       // Feedback due after interview
    HM_FINAL_DECISION = 'HM_FINAL_DECISION', // Debrief, decision pending
    OFFER_DECISION = 'OFFER_DECISION', // Offer approval, comp approval, offer pending
    DONE = 'DONE',                     // Hired, closed, rejected
    OTHER = 'OTHER'                    // Unknown stage, needs mapping
}

// ===== STALL REASON CODES =====

/**
 * Stall reason codes identify why a req is not progressing.
 * Priority order determines which code takes precedence.
 */
export enum StallReasonCode {
    AWAITING_HM_FEEDBACK = 'AWAITING_HM_FEEDBACK',
    AWAITING_HM_REVIEW = 'AWAITING_HM_REVIEW',
    PIPELINE_THIN = 'PIPELINE_THIN',
    NO_ACTIVITY = 'NO_ACTIVITY',
    OFFER_STALL = 'OFFER_STALL',
    LATE_STAGE_EMPTY = 'LATE_STAGE_EMPTY',
    PROCESS_STALL_UNKNOWN = 'PROCESS_STALL_UNKNOWN',
    NONE = 'NONE'
}

export interface StallReason {
    code: StallReasonCode;
    explanation: string;
    evidence: string; // e.g., "3 interviews completed, 0 feedback in 4 days"
    priority: number; // Lower = higher priority
}

// ===== PENDING ACTIONS =====

export enum HMActionType {
    FEEDBACK_DUE = 'FEEDBACK_DUE',
    REVIEW_DUE = 'REVIEW_DUE',
    DECISION_DUE = 'DECISION_DUE'
}

export interface HMPendingAction {
    sourceEventId?: string;
    actionType: HMActionType;
    hmUserId: string;
    hmName: string;
    reqId: string;
    /** Company-facing req number (JR1234) when the ATS provides one. */
    reqNumber?: string | null;
    reqTitle: string;
    candidateId: string;
    /** ATS person id when the candidate row has one; the screen builds the Greenhouse link from it. */
    atsCandidateId?: string | null;
    triggerDate: Date | null;  // STRICT: null if date is missing from source data
    daysWaiting: number;
    daysOverdue: number; // Negative if not overdue yet
    suggestedAction: string;
}

// ===== FILL DATE FORECAST =====

export interface FillDateForecast {
    reqId: string;
    reqTitle: string;
    hmUserId: string;
    currentBucket: HMDecisionBucket;
    activeCandidates: number;

    // Forecast dates
    earliestDate: Date | null;  // P25
    likelyDate: Date | null;    // Median
    lateDate: Date | null;      // P75

    // Confidence
    sampleSize: number;         // How many similar hires used
    cohortDescription: string;  // e.g., "Engineering IC3 Remote"
    isFallback: boolean;        // True if using global medians
}

// ===== LATENCY METRICS =====

/** One measured wait — a value the latency median was taken over. */
export interface LatencySample {
    candidateId: string;
    reqId: string;
    /** When the wait ended: the scorecard's submission, or the entry into the next bucket. */
    at: Date;
    /** Whole days waited. */
    days: number;
}

export interface LatencyStats {
    median: number | null;  // Days
    p75: number | null;
    p90: number | null;
    max: number | null;
    sampleSize: number;
    openItems: number;      // Items still waiting (not in stats)
    /** The waits behind median/p75/p90, one per sample (sampleSize entries). Evidence, never re-derived. */
    samples: LatencySample[];
}

export interface HMLatencyMetrics {
    hmUserId: string;
    hmName: string;

    feedbackLatency: LatencyStats;
    reviewLatency: LatencyStats;
    finalDecisionLatency: LatencyStats;

    // Overall
    medianDaysSinceMovement: number | null;
}

// ===== PEER COMPARISON =====

export interface PeerComparisonMetric {
    metricName: string;
    hmValue: number | null;
    cohortMedian: number | null;
    cohortP75: number | null;
    percentileRank: number | null;  // 0-100, higher = better (or worse for latency)
    isHigherBetter: boolean;
    insufficientData: boolean;
}

export interface PeerComparison {
    hmUserId: string;
    hmName: string;
    cohortDescription: string;
    cohortSize: number;
    metrics: PeerComparisonMetric[];
}

// ===== HM REQ ROLLUP =====

/**
 * Per-HM per-Req metrics for the scorecard
 */
export interface HMReqRollup {
    reqId: string;
    /** Company-facing req number when the ATS supplied one. */
    reqNumber?: string | null;
    reqTitle: string;
    hmUserId: string;
    hmName: string;
    function: string;
    level: string;
    location: string;
    recruiterId: string;
    recruiterName: string;

    // Timing
    /** null when the req's age cannot be derived (no opened_at, or closed with no closed_at). */
    reqAgeDays: number | null;
    lastMovementDate: Date | null;
    daysSinceLastMovement: number | null;

    // Pipeline
    pipelineDepth: number;  // Total active candidates
    candidatesByBucket: Record<HMDecisionBucket, number>;
    /** The active candidates pipelineDepth counted (every bucket but DONE). Evidence. */
    activeCandidateIds: string[];
    /** The candidates behind each candidatesByBucket count. Evidence. */
    candidateIdsByBucket: Record<HMDecisionBucket, string[]>;
    /**
     * Where the hiring manager's decision stands on each active candidate,
     * as a phrase ("Scorecard in Sep 15 · no"). Evidence, so a drawer never
     * implies a wait on someone who has already answered.
     */
    hmDecisionNoteById: Record<string, string>;

    // Risk flags
    riskFlags: RiskFlag[];
    primaryStallReason: StallReason;

    // Forecast
    forecast: FillDateForecast | null;
}

export interface RiskFlag {
    code: string;
    label: string;
    severity: 'warning' | 'danger' | 'info';
}

// ===== HM ROLLUP (AGGREGATE) =====

/**
 * Aggregate metrics per HM across all their reqs
 */
export interface HMRollup {
    hmUserId: string;
    hmName: string;
    team: string;
    managerUserId: string | null;

    // Req counts
    totalOpenReqs: number;
    totalClosedReqs: number;
    reqsWithRiskFlags: number;
    /** The open reqs totalOpenReqs counted. Evidence. */
    openReqIds: string[];
    /** The open reqs reqsWithRiskFlags counted. Evidence. */
    riskFlaggedReqIds: string[];

    // Pipeline totals
    totalActiveCandidates: number;
    candidatesByBucket: Record<HMDecisionBucket, number>;
    /** The active candidates totalActiveCandidates counted, across this HM's open reqs. Evidence. */
    activeCandidateIds: string[];

    // Pending actions
    pendingActionsCount: number;
    feedbackDueCount: number;
    reviewDueCount: number;
    decisionDueCount: number;
    /** The actions the four counts above were taken over. Evidence. */
    pendingActions: HMPendingAction[];

    // Latency
    latencyMetrics: HMLatencyMetrics;
    peerComparison: PeerComparison | null;

    // Function/level mix for cohort matching
    functionMix: Record<string, number>;  // function -> req count
    levelMix: Record<string, number>;     // level -> req count
}

// ===== FACT TABLES =====

/**
 * Enriched requisition with derived fields
 */
export interface ReqFact extends Requisition {
    isOpen: boolean;
    /** null when the req's age cannot be derived (no opened_at, or closed with no closed_at). */
    reqAgeDays: number | null;
    hmName: string;
    recruiterName: string;
}

/**
 * Enriched candidate with derived fields
 */
export interface CandidateFact extends Candidate {
    reqTitle: string;
    hmUserId: string;
    hmName: string;
    recruiterId: string;
    recruiterName: string;

    // Stage info
    canonicalStage: string | null;
    /**
     * What the hiring manager is being asked for. Usually the stage bucket,
     * but HM_FEEDBACK when an interview held in this stage has no scorecard.
     */
    decisionBucket: HMDecisionBucket;
    /** Where the candidate sits in the process, from the stage alone. */
    stageBucket: HMDecisionBucket;
    currentStageEnteredAt: Date | null;
    /** Null when no event records entry into the current stage — unknown, not 0. */
    stageAgeDays: number | null;

    // Where the hiring manager's decision stands inside the current stage.
    /** The last interview or screen held in this stage. Null when none is recorded. */
    stageInterviewAt: Date | null;
    /** When the scorecard for that interview landed. Null while it is still owed. */
    stageFeedbackAt: Date | null;
    /** What that scorecard recommended, as the ATS recorded it. Null when none is in. */
    stageFeedbackDecision: string | null;

    // Status
    isActive: boolean;
}

/**
 * Enriched event with derived fields
 */
export interface EventFact extends Event {
    reqTitle: string;
    actorName: string;
    hmUserId: string;

    // Bucket transitions
    fromBucket: HMDecisionBucket | null;
    toBucket: HMDecisionBucket | null;

    /**
     * An interview, booking or scorecard of a step the org marks "Not an
     * interview" or hosted, no scorecard (isNoScorecardStepEvent;
     * buildHMFactTables sets it). It still
     * dates stage entry and movement; the feedback reads skip it. Absent
     * otherwise.
     */
    ignoredStep?: true;
}

/**
 * The interviews held the HM fact tables read (hmInterviewDigestOf), worked
 * out from the held rule's classification. The metrics Worker builds it from
 * its run's classification and posts it with its Command Center data, so the
 * Hiring Managers tab never classifies the store on the main thread.
 * JSON-safe: ids, epoch milliseconds and arrays only.
 */
export interface HMInterviewDigest {
    /**
     * Every held sitting (completed, held or recorded, at any stage) that is
     * not a held interview's second card, then every completion the calendar
     * could not place: the stage decision record's interviews.
     */
    stageInterviews: HMDigestStageInterview[];
    /** The HM interviews held (hmHeldInterviewsOf): the req, the record's event id, when (ms). */
    hmHeld: { reqId: string; eventId: string; at: number }[];
}

export interface HMDigestStageInterview {
    candidateId: string;
    reqId: string;
    /** The record's own to_stage, as written. */
    rawStage: string | null;
    /** The calendar's stage for the sitting; null for a completion it could not place. */
    calendarStage: string | null;
    /** When it happened (ms): a completion's event_at, a held slot's end, a recorded interview's day. */
    at: number;
    startedAt: number;
    interviewId: string | null;
    interviewerIds: string[] | null;
    /** The sitting's own first card (held or recorded), as the stage record reads it. */
    ownCard: { id: string; at: number; interviewId: string | null; interviewerId: string | null; decision: string | null } | null;
    recorded: boolean;
}

/**
 * All fact tables bundled together
 */
export interface HMFactTables {
    reqFacts: ReqFact[];
    candidateFacts: CandidateFact[];
    eventFacts: EventFact[];
    asOfDate: Date;
    /**
     * Each interview fact's scorecard answer, matched against every event of
     * its application whatever its date (buildHMFactTables). `eventFacts` may
     * be cut to a date range; this map is not, so a sitting just outside the
     * range still competes for its cards. Absent on hand-built tables, where
     * readers match on `eventFacts` instead.
     */
    scorecardAnswers?: ReadonlyMap<EventFact, SittingFeedback<Event>>;
    /**
     * Per req, the latest HM interview held among the tables' events
     * (completed, held or recorded at HM screen, onsite or final;
     * hmHeldInterviews), capped at asOfDate. Movement reads it beside the
     * movement events, so a req whose interviews were never booked or marked
     * done in the ATS does not look stalled. Absent on hand-built tables.
     */
    heldInterviewAtByReq?: ReadonlyMap<string, Date>;
}

// ===== FILTER STATE =====

export interface HMFilterState {
    selectedHmUserId: string | null;  // null = all HMs
    functions: string[];
    levels: string[];
    locations: string[];
    recruiterId: string | null;
    dateWindowDays: number;  // For historical closed reqs (default 180)
}

// ===== CONFIG TYPES =====

export interface HMRulesConfig {
    noMovementDays: number;
    feedbackDueDays: number;
    hmReviewDueDays: number;
    decisionDueDays: number;
    lowPipelineThreshold: number;
    lateStageEmptyDays: number;
    offerStallDays: number;
    cohortKeys: ('function' | 'level' | 'location')[];
    minSampleSize: number;
    minCohortSize: number;
}

export interface StageBucketMapping {
    stage: string;           // Canonical stage name
    bucket: HMDecisionBucket;
    isTerminal: boolean;     // True for hired, rejected, withdrew
}
