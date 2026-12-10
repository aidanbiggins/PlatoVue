// HM Metrics Engine
// Core metrics calculations for Hiring Manager analytics

import { calendarDays } from '../../shared/calendarDays';
import { assignFeedbackByApplication } from './interviewFeedbackMatch';
import type { SittingFeedback } from './interviewFeedbackMatch';
import {
    HMFactTables,
    ReqFact,
    CandidateFact,
    EventFact,
    HMReqRollup,
    HMRollup,
    HMPendingAction,
    HMActionType,
    HMLatencyMetrics,
    LatencySample,
    LatencyStats,
    StallReason,
    StallReasonCode,
    RiskFlag,
    HMDecisionBucket,
    FillDateForecast,
    PeerComparison,
    PeerComparisonMetric,
    HMRulesConfig
} from '../types/hmTypes';
import { Event, User, UserRole } from '../types/entities';
import { DEFAULT_HM_RULES, STALL_REASON_EXPLANATIONS, RISK_FLAG_DEFINITIONS, PENDING_ACTION_SUGGESTIONS } from '../config/hmRules';
import { getOrderedBuckets } from '../config/hmStageTaxonomy';
import { getUniqueHMs } from './hmFactTables';

/**
 * Synthesize user records from reqFacts when users array is empty.
 * This fallback ensures HM/recruiter names display correctly.
 */
function synthesizeUsersFromReqFacts(reqFacts: ReqFact[], existingUsers: User[]): User[] {
    if (existingUsers.length > 0) {
        return existingUsers;
    }

    const userMap = new Map<string, User>();

    for (const req of reqFacts) {
        // Extract hiring managers
        if (req.hiring_manager_id && !userMap.has(req.hiring_manager_id)) {
            userMap.set(req.hiring_manager_id, {
                user_id: req.hiring_manager_id,
                name: req.hiring_manager_id
                    .replace(/_+$/, '')  // Remove trailing underscores
                    .replace(/_/g, ' ')
                    .replace(/\b\w/g, c => c.toUpperCase())
                    .trim(),
                role: UserRole.HiringManager,
                team: req.function || null,
                manager_user_id: null,
                email: null
            });
        }

        // Extract recruiters
        if (req.recruiter_id && !userMap.has(req.recruiter_id)) {
            userMap.set(req.recruiter_id, {
                user_id: req.recruiter_id,
                name: req.recruiter_id
                    .replace(/_+$/, '')  // Remove trailing underscores
                    .replace(/_/g, ' ')
                    .replace(/\b\w/g, c => c.toUpperCase())
                    .trim(),
                role: UserRole.Recruiter,
                team: 'TA Team',
                manager_user_id: null,
                email: null
            });
        }
    }

    return Array.from(userMap.values());
}

// ===== HM REQ ROLLUP =====

/**
 * Build HM req rollups - one row per HM per open req
 */
export function buildHMReqRollups(
    factTables: HMFactTables,
    users: User[],
    rules: HMRulesConfig = DEFAULT_HM_RULES
): HMReqRollup[] {
    const { reqFacts, candidateFacts, eventFacts, asOfDate } = factTables;
    // Synthesize users from reqFacts if users array is empty
    const effectiveUsers = synthesizeUsersFromReqFacts(reqFacts, users);
    const userMap = new Map(effectiveUsers.map(u => [u.user_id, u]));

    // Pre-index eventFacts and candidateFacts by req_id for O(1) lookups
    const eventsByReq = groupByKey(eventFacts, e => e.req_id);
    const candidatesByReq = groupByKey(candidateFacts, c => c.req_id);

    // Pre-compute last movement dates in a single pass
    const lastMovementByReq = buildLastMovementMap(eventFacts, factTables.heldInterviewAtByReq);
    const isOpen = openApplicationTest(candidateFacts);

    // Only process open reqs
    const openReqs = reqFacts.filter(r => r.isOpen);

    return openReqs.map(req => {
        const hm = userMap.get(req.hiring_manager_id ?? '');
        const recruiter = userMap.get(req.recruiter_id);

        // Get candidates by bucket (use pre-indexed data)
        const reqCandidates = candidatesByReq.get(req.req_id) || [];
        const candidatesByBucket = groupCandidatesByBucket(reqCandidates);

        // Calculate pipeline depth (active candidates)
        const pipelineDepth = Object.values(candidatesByBucket)
            .flat()
            .filter(c => c.decisionBucket !== HMDecisionBucket.DONE)
            .length;

        // Get bucket counts, and the candidates behind each one (evidence)
        const bucketCounts: Record<HMDecisionBucket, number> = {} as Record<HMDecisionBucket, number>;
        const candidateIdsByBucket: Record<HMDecisionBucket, string[]> = {} as Record<HMDecisionBucket, string[]>;
        // Where the manager's decision stands on each of them, so a drawer
        // row can say "scorecard in Sep 15" instead of implying a wait.
        const hmDecisionNoteById: Record<string, string> = {};
        for (const bucket of Object.values(HMDecisionBucket)) {
            const inBucket = candidatesByBucket[bucket] ?? [];
            bucketCounts[bucket] = inBucket.length;
            candidateIdsByBucket[bucket] = inBucket.map(c => c.candidate_id);
            for (const cand of inBucket) hmDecisionNoteById[cand.candidate_id] = hmDecisionNote(cand);
        }
        const activeCandidateIds = Object.values(candidatesByBucket)
            .flat()
            .filter(c => c.decisionBucket !== HMDecisionBucket.DONE)
            .map(c => c.candidate_id);

        // Get last movement date from pre-computed map
        const lastMovementDate = lastMovementByReq.get(req.req_id) || null;
        const daysSinceLastMovement = lastMovementDate
            ? calendarDays(asOfDate, lastMovementDate)
            : null;

        // Calculate risk flags (pass per-req events)
        const reqEvents = eventsByReq.get(req.req_id) || [];
        const riskFlags = calculateRiskFlags(
            req,
            candidatesByBucket,
            reqEvents,
            daysSinceLastMovement,
            asOfDate,
            rules,
            factTables.scorecardAnswers,
            isOpen
        );

        // Calculate stall reason (pass per-req events)
        const primaryStallReason = calculateStallReason(
            req,
            candidatesByBucket,
            reqEvents,
            daysSinceLastMovement,
            asOfDate,
            rules,
            factTables.scorecardAnswers,
            isOpen
        );

        return {
            reqId: req.req_id,
            reqNumber: req.req_number ?? null,
            reqTitle: req.req_title,
            hmUserId: req.hiring_manager_id ?? '',
            hmName: hm?.name ?? 'Unknown',
            // Boundary coercion: null becomes 'Unspecified' so report views surface the data gap explicitly.
            function: (typeof req.function === 'string' ? req.function : req.function ? String(req.function) : null) ?? 'Unspecified',
            level: req.level ?? 'Unspecified',
            location: req.location_city ?? req.location_region,
            recruiterId: req.recruiter_id,
            recruiterName: recruiter?.name ?? 'Unknown',
            reqAgeDays: req.reqAgeDays,
            lastMovementDate,
            daysSinceLastMovement,
            pipelineDepth,
            candidatesByBucket: bucketCounts,
            activeCandidateIds,
            candidateIdsByBucket,
            hmDecisionNoteById,
            riskFlags,
            primaryStallReason,
            forecast: calculateFillDateForecast(req, candidatesByBucket, factTables, rules)
        };
    });
}

// ===== INDEXING HELPERS =====

function groupByKey<T>(items: T[], getKey: (item: T) => string): Map<string, T[]> {
    const map = new Map<string, T[]>();
    for (const item of items) {
        const key = getKey(item);
        const list = map.get(key);
        if (list) list.push(item); else map.set(key, [item]);
    }
    return map;
}

const noteDay = (d: Date) => d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });

/**
 * Where the hiring manager's decision stands on one candidate, in a phrase
 * the evidence drawer can print beside them.
 *
 * Only what the ATS recorded: an interview with no scorecard, a scorecard
 * with what it recommended, or no interview in this stage at all. "Not
 * recorded" is never turned into "has not happened".
 */
export function hmDecisionNote(cand: CandidateFact): string {
    if (cand.stageFeedbackAt) {
        const verdict = cand.stageFeedbackDecision
            ? ` · ${cand.stageFeedbackDecision.replace(/_/g, ' ')}`
            : '';
        return `Scorecard in ${noteDay(cand.stageFeedbackAt)}${verdict}`;
    }
    if (cand.stageInterviewAt) {
        return `Interviewed ${noteDay(cand.stageInterviewAt)} · scorecard not in`;
    }
    return 'No interview recorded in this stage';
}

function groupCandidatesByBucket(candidates: CandidateFact[]): Record<HMDecisionBucket, CandidateFact[]> {
    const result: Record<HMDecisionBucket, CandidateFact[]> = {
        [HMDecisionBucket.OTHER]: [],
        [HMDecisionBucket.HM_REVIEW]: [],
        [HMDecisionBucket.HM_INTERVIEW_DECISION]: [],
        [HMDecisionBucket.HM_FEEDBACK]: [],
        [HMDecisionBucket.HM_FINAL_DECISION]: [],
        [HMDecisionBucket.OFFER_DECISION]: [],
        [HMDecisionBucket.DONE]: []
    };
    for (const cand of candidates) {
        if (cand.isActive) {
            result[cand.decisionBucket].push(cand);
        }
    }
    return result;
}

const MOVEMENT_TYPES = new Set(['STAGE_CHANGE', 'INTERVIEW_COMPLETED', 'OFFER_EXTENDED', 'OFFER_ACCEPTED']);

/**
 * Per req, the latest movement: a stage change, a completed interview or an
 * offer extended or accepted, or (`heldInterviewAtByReq`, from the fact
 * tables) an HM interview held that the ATS never marked done or never
 * booked. An interview that happened is movement, booked or not.
 */
function buildLastMovementMap(eventFacts: EventFact[], heldInterviewAtByReq?: ReadonlyMap<string, Date>): Map<string, Date> {
    const map = new Map<string, Date>();
    for (const e of eventFacts) {
        if (!MOVEMENT_TYPES.has(e.event_type)) continue;
        const existing = map.get(e.req_id);
        if (!existing || e.event_at.getTime() > existing.getTime()) {
            map.set(e.req_id, e.event_at);
        }
    }
    for (const [reqId, at] of heldInterviewAtByReq ?? []) {
        const existing = map.get(reqId);
        if (!existing || at.getTime() > existing.getTime()) map.set(reqId, at);
    }
    return map;
}

type OpenApplicationTest = (candidateId: string, reqId: string) => boolean;

/**
 * Whether each application is still open, from the fact tables' own reading
 * of the candidate (determineIfActive: a closed disposition or a terminal
 * stage ends it). An application with no candidate fact is not known to be
 * closed, so it stays open.
 */
export function openApplicationTest(candidateFacts: readonly CandidateFact[]): OpenApplicationTest {
    const closed = new Set(candidateFacts.filter(c => !c.isActive).map(c => `${c.candidate_id}:${c.req_id}`));
    return (candidateId, reqId) => !closed.has(`${candidateId}:${reqId}`);
}

/**
 * Calculate risk flags for a requisition
 */
function calculateRiskFlags(
    req: ReqFact,
    candidatesByBucket: Record<HMDecisionBucket, CandidateFact[]>,
    eventFacts: EventFact[],
    daysSinceLastMovement: number | null,
    asOfDate: Date,
    rules: HMRulesConfig,
    matched?: ScorecardAnswers,
    isOpen?: OpenApplicationTest
): RiskFlag[] {
    const flags: RiskFlag[] = [];

    // No movement flag
    if (daysSinceLastMovement !== null && daysSinceLastMovement > rules.noMovementDays) {
        flags.push(RISK_FLAG_DEFINITIONS.NO_MOVEMENT);
    }

    // Low pipeline flag
    const activeCandidates = Object.entries(candidatesByBucket)
        .filter(([bucket]) => bucket !== HMDecisionBucket.DONE)
        .reduce((sum, [, cands]) => sum + cands.length, 0);

    if (activeCandidates < rules.lowPipelineThreshold) {
        flags.push(RISK_FLAG_DEFINITIONS.LOW_PIPELINE);
    }

    // Feedback backlog flag
    const feedbackDue = findPendingFeedback(req.req_id, eventFacts, asOfDate, rules, matched, isOpen);
    if (feedbackDue.length > 0) {
        flags.push(RISK_FLAG_DEFINITIONS.FEEDBACK_BACKLOG);
    }

    // HM review backlog flag
    const reviewBacklog = candidatesByBucket[HMDecisionBucket.HM_REVIEW]
        // Unknown stage age (no entry event) is not a backlog signal, and
        // neither is a candidate whose scorecard for this stage is already
        // in: the manager has answered, so the wait is not theirs.
        .filter(c => c.stageAgeDays !== null && c.stageAgeDays > rules.hmReviewDueDays && c.stageFeedbackAt === null);
    if (reviewBacklog.length > 0) {
        flags.push(RISK_FLAG_DEFINITIONS.HM_REVIEW_BACKLOG);
    }

    return flags;
}

/**
 * Calculate the primary stall reason for a requisition
 */
function calculateStallReason(
    req: ReqFact,
    candidatesByBucket: Record<HMDecisionBucket, CandidateFact[]>,
    eventFacts: EventFact[],
    daysSinceLastMovement: number | null,
    asOfDate: Date,
    rules: HMRulesConfig,
    matched?: ScorecardAnswers,
    isOpen?: OpenApplicationTest
): StallReason {
    // Priority order check

    // 1. Awaiting HM Feedback
    const feedbackDue = findPendingFeedback(req.req_id, eventFacts, asOfDate, rules, matched, isOpen);
    if (feedbackDue.length > 0) {
        const oldestOverdue = feedbackDue.reduce((oldest, feedback) => Math.max(oldest, feedback.daysOverdue), -Infinity);
        return {
            code: StallReasonCode.AWAITING_HM_FEEDBACK,
            explanation: STALL_REASON_EXPLANATIONS.AWAITING_HM_FEEDBACK.explanation,
            evidence: `${feedbackDue.length} interview(s) awaiting feedback, oldest ${oldestOverdue} days overdue`,
            priority: STALL_REASON_EXPLANATIONS.AWAITING_HM_FEEDBACK.priority
        };
    }

    // 2. Awaiting HM Review
    const reviewBacklog = candidatesByBucket[HMDecisionBucket.HM_REVIEW]
        // Unknown stage age (no entry event) is not a backlog signal, and
        // neither is a candidate whose scorecard for this stage is already
        // in: the manager has answered, so the wait is not theirs.
        .filter(c => c.stageAgeDays !== null && c.stageAgeDays > rules.hmReviewDueDays && c.stageFeedbackAt === null);
    if (reviewBacklog.length > 0) {
        const oldestDays = reviewBacklog.reduce((oldest, candidate) => Math.max(oldest, candidate.stageAgeDays as number), -Infinity);
        return {
            code: StallReasonCode.AWAITING_HM_REVIEW,
            explanation: STALL_REASON_EXPLANATIONS.AWAITING_HM_REVIEW.explanation,
            evidence: `${reviewBacklog.length} candidate(s) waiting ${oldestDays}+ days for review`,
            priority: STALL_REASON_EXPLANATIONS.AWAITING_HM_REVIEW.priority
        };
    }

    // 3. Pipeline thin
    const activeCandidates = Object.entries(candidatesByBucket)
        .filter(([bucket]) => bucket !== HMDecisionBucket.DONE)
        .reduce((sum, [, cands]) => sum + cands.length, 0);
    if (activeCandidates < rules.lowPipelineThreshold) {
        return {
            code: StallReasonCode.PIPELINE_THIN,
            explanation: STALL_REASON_EXPLANATIONS.PIPELINE_THIN.explanation,
            evidence: `Only ${activeCandidates} active candidate(s) (threshold: ${rules.lowPipelineThreshold})`,
            priority: STALL_REASON_EXPLANATIONS.PIPELINE_THIN.priority
        };
    }

    // 4. No activity
    if (daysSinceLastMovement !== null && daysSinceLastMovement > rules.noMovementDays) {
        return {
            code: StallReasonCode.NO_ACTIVITY,
            explanation: STALL_REASON_EXPLANATIONS.NO_ACTIVITY.explanation,
            evidence: `No pipeline movement in ${daysSinceLastMovement} days`,
            priority: STALL_REASON_EXPLANATIONS.NO_ACTIVITY.priority
        };
    }

    // 5. Offer stall
    const offerCandidates = candidatesByBucket[HMDecisionBucket.OFFER_DECISION];
    const offerStalled = offerCandidates.filter(c => c.stageAgeDays !== null && c.stageAgeDays > rules.offerStallDays);
    if (offerStalled.length > 0) {
        return {
            code: StallReasonCode.OFFER_STALL,
            explanation: STALL_REASON_EXPLANATIONS.OFFER_STALL.explanation,
            evidence: `${offerStalled.length} offer(s) pending response for ${offerStalled.reduce((oldest, candidate) => Math.max(oldest, candidate.stageAgeDays as number), -Infinity)} days`,
            priority: STALL_REASON_EXPLANATIONS.OFFER_STALL.priority
        };
    }

    // 6. Late stage empty
    const lateStageCount = (candidatesByBucket[HMDecisionBucket.HM_FINAL_DECISION]?.length || 0) +
        (candidatesByBucket[HMDecisionBucket.OFFER_DECISION]?.length || 0);
    // Unknown req age (no opened_at) is not a late-stage-empty signal.
    if (req.reqAgeDays !== null && req.reqAgeDays > rules.lateStageEmptyDays && lateStageCount === 0) {
        return {
            code: StallReasonCode.LATE_STAGE_EMPTY,
            explanation: STALL_REASON_EXPLANATIONS.LATE_STAGE_EMPTY.explanation,
            evidence: `Req open ${req.reqAgeDays} days but no candidates in final stages`,
            priority: STALL_REASON_EXPLANATIONS.LATE_STAGE_EMPTY.priority
        };
    }

    // No stall detected
    return {
        code: StallReasonCode.NONE,
        explanation: STALL_REASON_EXPLANATIONS.NONE.explanation,
        evidence: 'Req is progressing normally',
        priority: STALL_REASON_EXPLANATIONS.NONE.priority
    };
}

// ===== PENDING ACTIONS =====

/**
 * Calculate all pending HM actions
 */
export function calculatePendingActions(
    factTables: HMFactTables,
    users: User[],
    rules: HMRulesConfig = DEFAULT_HM_RULES
): HMPendingAction[] {
    const { reqFacts, candidateFacts, eventFacts, asOfDate } = factTables;
    // Synthesize users from reqFacts if users array is empty
    const effectiveUsers = synthesizeUsersFromReqFacts(reqFacts, users);
    const userMap = new Map(effectiveUsers.map(u => [u.user_id, u]));
    const candidateMap = new Map(candidateFacts.map(c => [`${c.candidate_id}:${c.req_id}`, c]));

    // Pre-index events and candidates by req_id for O(1) lookups
    const eventsByReq = groupByKey(eventFacts, e => e.req_id);
    const candidatesByReq = groupByKey(candidateFacts, c => c.req_id);

    const actions: HMPendingAction[] = [];

    // Only consider open reqs
    const openReqs = reqFacts.filter(r => r.isOpen);

    for (const req of openReqs) {
        const hm = userMap.get(req.hiring_manager_id ?? '');
        const reqEvents = eventsByReq.get(req.req_id) || [];
        const reqCandidates = candidatesByReq.get(req.req_id) || [];

        // 1. Feedback due (pass per-req events)
        const feedbackPending = findPendingFeedback(req.req_id, reqEvents, asOfDate, rules, factTables.scorecardAnswers, openApplicationTest(reqCandidates));
        for (const feedback of feedbackPending) {
            const cand = candidateMap.get(`${feedback.candidateId}:${req.req_id}`);
            // Nobody owes a scorecard on a candidate already rejected, withdrawn or hired.
            if (cand && !cand.isActive) continue;
            actions.push({
                sourceEventId: feedback.eventId,
                actionType: HMActionType.FEEDBACK_DUE,
                hmUserId: req.hiring_manager_id ?? '',
                hmName: hm?.name ?? 'Unknown',
                reqId: req.req_id,
                reqNumber: req.req_number ?? null,
                reqTitle: req.req_title,
                candidateId: feedback.candidateId,
                atsCandidateId: cand?.ats_candidate_id ?? null,
                triggerDate: feedback.interviewDate,
                daysWaiting: feedback.daysWaiting,
                daysOverdue: feedback.daysOverdue,
                suggestedAction: PENDING_ACTION_SUGGESTIONS.FEEDBACK_DUE
            });
        }

        // 2. Review due (use pre-indexed per-req candidates). The HM_SCREEN
        // stage holds both "resume review" and "hiring-manager screen" steps.
        // Once a screen has been held in this stage the ask is no longer a
        // review of the resume but a decision on the person they met. Held is
        // the fact tables' stage record (stageInterviewAt): completed, held
        // or recorded at this stage in this stay, the one rule the bucket, the
        // risk flag and the drawer note read.
        for (const cand of reqCandidates) {
            if (cand.decisionBucket === HMDecisionBucket.HM_REVIEW &&
                cand.stageAgeDays !== null &&
                cand.stageAgeDays > rules.hmReviewDueDays &&
                cand.isActive) {
                const screened = cand.stageInterviewAt !== null;
                actions.push({
                    actionType: screened ? HMActionType.DECISION_DUE : HMActionType.REVIEW_DUE,
                    hmUserId: req.hiring_manager_id ?? '',
                    hmName: hm?.name ?? 'Unknown',
                    reqId: req.req_id,
                    reqNumber: req.req_number ?? null,
                    reqTitle: req.req_title,
                    candidateId: cand.candidate_id,
                    atsCandidateId: cand.ats_candidate_id ?? null,
                    triggerDate: cand.currentStageEnteredAt ?? null,
                    daysWaiting: cand.stageAgeDays,
                    daysOverdue: cand.stageAgeDays - rules.hmReviewDueDays,
                    suggestedAction: screened ? PENDING_ACTION_SUGGESTIONS.SCREEN_DECISION_DUE : PENDING_ACTION_SUGGESTIONS.REVIEW_DUE
                });
            }
        }

        // 3. Decision due (use pre-indexed per-req candidates)
        for (const cand of reqCandidates) {
            if (cand.decisionBucket === HMDecisionBucket.HM_FINAL_DECISION &&
                cand.stageAgeDays !== null &&
                cand.stageAgeDays > rules.decisionDueDays &&
                cand.isActive) {
                actions.push({
                    actionType: HMActionType.DECISION_DUE,
                    hmUserId: req.hiring_manager_id ?? '',
                    hmName: hm?.name ?? 'Unknown',
                    reqId: req.req_id,
                    reqNumber: req.req_number ?? null,
                    reqTitle: req.req_title,
                    candidateId: cand.candidate_id,
                    atsCandidateId: cand.ats_candidate_id ?? null,
                    triggerDate: cand.currentStageEnteredAt ?? null,
                    daysWaiting: cand.stageAgeDays,
                    daysOverdue: cand.stageAgeDays - rules.decisionDueDays,
                    suggestedAction: PENDING_ACTION_SUGGESTIONS.DECISION_DUE
                });
            }
        }
    }

    // Sort by days overdue (most overdue first)
    return actions.sort((a, b) => b.daysOverdue - a.daysOverdue);
}

/** Each interview fact's scorecard answer (HMFactTables.scorecardAnswers). */
type ScorecardAnswers = ReadonlyMap<EventFact, SittingFeedback<Event>>;

/**
 * Every interview's scorecard answer among `eventFacts`, by the shared
 * matcher (interviewFeedbackMatch.assignFeedbackByApplication): each
 * application's cards against all of its sittings at once, from when each
 * sitting started, so a card answers at most one sitting and the same one
 * every other metric gives it. The pending list and the feedback-latency
 * open items both read this, so they cannot disagree about which interviews
 * are still owed a card.
 *
 * Fact tables carry the answers matched on every date
 * (HMFactTables.scorecardAnswers); when given, those are the answers, so an
 * interview inside a date range is answered as it is everywhere else. Only
 * hand-built tables match on their own (possibly windowed) eventFacts.
 */
function scorecardAnswers(eventFacts: EventFact[], include: (e: EventFact) => boolean, matched?: ScorecardAnswers): ScorecardAnswers {
    // An ignored or hosted step's sittings and cards are no interviews (EventFact.ignoredStep).
    return matched ?? assignFeedbackByApplication(eventFacts.filter(e => include(e) && !e.ignoredStep));
}

/**
 * Interviews with no scorecard yet. Scorecards go to interviews by the shared
 * matcher (scorecardAnswers), all of a candidate's at once: a card can
 * answer an interview when it was submitted on or after the interview
 * *started* (Greenhouse records the scheduled end, and interviewers
 * often submit before that clock runs out), names the same Greenhouse step
 * or leaves it unknown, and came from someone on the panel when both sides
 * record people. Each card answers at most one interview.
 *
 * An interview is off this list when every consistent pairing of the cards
 * gives it one. Two hm-1 cards for two hm-1 sittings of one step clear both,
 * whichever card is whose. One card that fits two sittings clears neither:
 * one of them is owed and nothing says which, so clearing both would hide a
 * scorecard the manager owes, and clearing one would invent the pairing.
 * The list can then name one interview more than is owed for each such
 * card, never fewer; it is the rule already kept for a card with no
 * interview id (hmPendingFeedback.test.ts). Exported for tests.
 *
 * `matched` is the fact tables' scorecardAnswers: with it, the interviews
 * listed are this req's among `eventFacts`, and whether each is owed comes
 * from the match over every date.
 */
export function findPendingFeedback(
    reqId: string,
    eventFacts: EventFact[],
    asOfDate: Date,
    rules: HMRulesConfig,
    matched?: ScorecardAnswers,
    /**
     * Whether the application is still open (isOpenApplication). A scorecard
     * is owed only while it is: once the candidate is rejected, withdraws or
     * is hired, a missing card is no longer something anyone chases. Omitted,
     * every application counts as open.
     */
    isOpen?: (candidateId: string, reqId: string) => boolean
): { eventId: string; candidateId: string; interviewDate: Date; daysWaiting: number; daysOverdue: number }[] {
    const pending: { eventId: string; candidateId: string; interviewDate: Date; daysWaiting: number; daysOverdue: number }[] = [];

    const reqEvents = eventFacts.filter(e => e.req_id === reqId);
    // A step the org marks "Not an interview" owes no scorecard.
    const interviewEvents = reqEvents.filter(e => e.event_type === 'INTERVIEW_COMPLETED' && !e.ignoredStep);
    const answers = scorecardAnswers(reqEvents, () => true, matched);

    interviewEvents.sort((a, b) => a.event_at.getTime() - b.event_at.getTime());

    for (const interview of interviewEvents) {
        if (!interview.candidate_id) continue;
        if (isOpen && !isOpen(interview.candidate_id, interview.req_id)) continue;
        if (!answers.get(interview)?.answered) {
            const daysWaiting = calendarDays(asOfDate, interview.event_at);
            pending.push({
                eventId: interview.event_id,
                candidateId: interview.candidate_id,
                interviewDate: interview.event_at,
                daysWaiting,
                daysOverdue: daysWaiting - rules.feedbackDueDays
            });
        }
    }

    return pending;
}

// ===== LATENCY METRICS =====

/**
 * Pre-indexed data for computing latency metrics per HM without rescanning full arrays.
 * Build once in buildHMRollups, pass to each HM's latency calculation.
 */
interface HMPreIndexedData {
    hmReqs: ReqFact[];
    hmReqIds: Set<string>;
    hmCandidates: CandidateFact[];
    hmEvents: EventFact[];
    movementMap: Map<string, Date>;
    userMap: Map<string, User>;
}

/**
 * Calculate HM latency metrics.
 * When preIndexed is provided, avoids O(N) rescans of the full arrays.
 */
export function calculateHMLatencyMetrics(
    hmUserId: string,
    factTables: HMFactTables,
    users: User[],
    rules: HMRulesConfig = DEFAULT_HM_RULES,
    preIndexed?: HMPreIndexedData
): HMLatencyMetrics {
    const { asOfDate } = factTables;

    let hmReqs: ReqFact[];
    let hmReqIds: Set<string>;
    let candidateSource: CandidateFact[];
    let eventSource: EventFact[];
    let movementMap: Map<string, Date>;
    let userMap: Map<string, User>;

    if (preIndexed) {
        hmReqs = preIndexed.hmReqs;
        hmReqIds = preIndexed.hmReqIds;
        candidateSource = preIndexed.hmCandidates;
        eventSource = preIndexed.hmEvents;
        movementMap = preIndexed.movementMap;
        userMap = preIndexed.userMap;
    } else {
        const { reqFacts, candidateFacts, eventFacts } = factTables;
        const effectiveUsers = synthesizeUsersFromReqFacts(reqFacts, users);
        userMap = new Map(effectiveUsers.map(u => [u.user_id, u]));
        hmReqs = reqFacts.filter(r => r.hiring_manager_id === hmUserId);
        hmReqIds = new Set(hmReqs.map(r => r.req_id));
        candidateSource = candidateFacts;
        eventSource = eventFacts;
        movementMap = buildLastMovementMap(eventFacts, factTables.heldInterviewAtByReq);
    }

    const hm = userMap.get(hmUserId);

    // Calculate feedback latency (pre-indexed: events already filtered to this HM's reqs)
    // A missing scorecard is an open item only while its application is open.
    const isOpen = openApplicationTest(candidateSource);
    const feedbackLatency = preIndexed
        ? calculateFeedbackLatencyPreFiltered(eventSource, asOfDate, factTables.scorecardAnswers, isOpen)
        : calculateFeedbackLatency(hmReqIds, eventSource, asOfDate, factTables.scorecardAnswers, isOpen);

    // Calculate review latency (pre-indexed: candidates/events already filtered to this HM's reqs)
    const reviewLatency = calculateBucketLatency(
        HMDecisionBucket.HM_REVIEW,
        candidateSource,
        eventSource,
        preIndexed ? undefined : hmReqIds
    );

    // Calculate final decision latency
    const finalDecisionLatency = calculateBucketLatency(
        HMDecisionBucket.HM_FINAL_DECISION,
        candidateSource,
        eventSource,
        preIndexed ? undefined : hmReqIds
    );

    // Calculate median days since movement across all reqs
    const movementDays = hmReqs
        .map(r => {
            const lastMove = movementMap.get(r.req_id) || null;
            return lastMove ? calendarDays(asOfDate, lastMove) : null;
        })
        .filter((d): d is number => d !== null);

    return {
        hmUserId,
        hmName: hm?.name ?? 'Unknown',
        feedbackLatency,
        reviewLatency,
        finalDecisionLatency,
        medianDaysSinceMovement: calculateMedian(movementDays)
    };
}

/** Pre-filtered variant: events already belong to this HM's reqs. */
function calculateFeedbackLatencyPreFiltered(
    eventFacts: EventFact[],
    asOfDate: Date,
    matched?: ScorecardAnswers,
    isOpen?: OpenApplicationTest
): LatencyStats {
    return measureFeedbackLatency(eventFacts, () => true, matched, isOpen);
}

function calculateFeedbackLatency(
    reqIds: Set<string>,
    eventFacts: EventFact[],
    asOfDate: Date,
    matched?: ScorecardAnswers,
    isOpen?: OpenApplicationTest
): LatencyStats {
    return measureFeedbackLatency(eventFacts, e => reqIds.has(e.req_id), matched, isOpen);
}

/**
 * Days from each interview to its own first scorecard (scorecardAnswers),
 * never just the next card on the application: that one may answer another
 * sitting, and one card must not close two. An interview that some
 * consistent pairing leaves without a card is an open item. One that is
 * answered, but whose first card depends on which card is whose (two cards
 * for two sittings of one step), is neither: nothing is owed and no wait can
 * be measured.
 */
function measureFeedbackLatency(eventFacts: EventFact[], include: (e: EventFact) => boolean, matched?: ScorecardAnswers, isOpen?: OpenApplicationTest): LatencyStats {
    const latencies: number[] = [];
    const samples: LatencySample[] = [];
    let openItems = 0;
    const answers = scorecardAnswers(eventFacts, include, matched);

    for (const interview of eventFacts) {
        if (interview.event_type !== 'INTERVIEW_COMPLETED' || interview.ignoredStep || !interview.candidate_id || !include(interview)) continue;
        const answer = answers.get(interview);
        if (answer?.first) {
            // A card filed before the recorded (scheduled) end waited no days.
            const days = Math.max(0, calendarDays(answer.first.event_at, interview.event_at));
            latencies.push(days);
            samples.push({ candidateId: interview.candidate_id, reqId: interview.req_id, at: answer.first.event_at, days });
        } else if (!answer?.answered && (!isOpen || isOpen(interview.candidate_id, interview.req_id))) {
            openItems++;
        }
    }

    return computeLatencyStats(latencies, openItems, samples);
}

/**
 * Time a candidate sat in one HM decision bucket before the hiring manager
 * moved them on.
 *
 * A period opens at the candidate's entry into the bucket and closes at
 * their NEXT entry into a different bucket, whatever event carried it —
 * the same "stage entry comes from any event with a to_stage" rule as
 * services/enrichment/stageEntry.ts (groupStageEntries +
 * stageDurationsFromEntries), applied to HM buckets instead of canonical
 * stages. Closing on `fromBucket` instead only saw events that record a
 * from_stage: on ATS tenants every STAGE_CHANGE has from_stage null, so the
 * only detectable exits were rejections and withdrawals and the metric
 * measured time-to-reject, not decision time. Every candidate the HM
 * advanced was dropped or left counted as waiting.
 *
 * Consecutive entries into the same bucket keep the first as the anchor, so
 * the duration is the whole stay. A candidate whose latest entry is this
 * bucket, with no later entry, is genuinely pending (openItems) when they
 * are still active there.
 */
function calculateBucketLatency(
    bucket: HMDecisionBucket,
    candidateFacts: CandidateFact[],
    eventFacts: EventFact[],
    reqIds?: Set<string>
): LatencyStats {
    const latencies: number[] = [];
    const samples: LatencySample[] = [];
    let openItems = 0;

    // Index stage entries (any event carrying a destination bucket) by candidate+req
    const entriesByCandReq = new Map<string, EventFact[]>();
    for (const e of eventFacts) {
        if (!e.candidate_id || !e.toBucket) continue;
        if (reqIds && !reqIds.has(e.req_id)) continue;
        const key = `${e.candidate_id}:${e.req_id}`;
        const list = entriesByCandReq.get(key);
        if (list) list.push(e); else entriesByCandReq.set(key, [e]);
    }

    for (const cand of candidateFacts) {
        if (reqIds && !reqIds.has(cand.req_id)) continue;

        const entries = entriesByCandReq.get(`${cand.candidate_id}:${cand.req_id}`);
        if (!entries || entries.length === 0) continue;
        const sorted = [...entries].sort((a, b) => a.event_at.getTime() - b.event_at.getTime());

        let anchor: EventFact | null = null;
        for (const entry of sorted) {
            if (anchor && entry.toBucket === anchor.toBucket) continue;
            if (anchor && anchor.toBucket === bucket) {
                const days = calendarDays(entry.event_at, anchor.event_at);
                latencies.push(days);
                samples.push({ candidateId: cand.candidate_id, reqId: cand.req_id, at: entry.event_at, days });
            }
            anchor = entry;
        }

        // Still in the bucket: no later entry into a different one.
        if (anchor && anchor.toBucket === bucket &&
            cand.decisionBucket === bucket && cand.isActive) {
            openItems++;
        }
    }

    return computeLatencyStats(latencies, openItems, samples);
}

// ===== FORECASTING =====

/**
 * Calculate expected fill date for a req
 */
function calculateFillDateForecast(
    req: ReqFact,
    candidatesByBucket: Record<HMDecisionBucket, CandidateFact[]>,
    factTables: HMFactTables,
    rules: HMRulesConfig
): FillDateForecast | null {
    const { asOfDate } = factTables;

    // Get currently active bucket (furthest progressed)
    const activeBuckets = Object.values(HMDecisionBucket)
        .filter(b => b !== HMDecisionBucket.DONE && (candidatesByBucket[b]?.length || 0) > 0);

    if (activeBuckets.length === 0) return null;

    // Derive furthest bucket without calling getFurthestProgressedBucket,
    // which scans ALL candidates.
    //
    // Read from each candidate's STAGE, not from the decision bucket. The two
    // differ once a scorecard is outstanding: a hiring-manager screen with
    // feedback due is a wait, not progress, and scoring it as further along
    // than an onsite would shorten the forecast for a req that has not
    // actually moved.
    const BUCKET_PRIORITY = [
        HMDecisionBucket.OFFER_DECISION,
        HMDecisionBucket.HM_FINAL_DECISION,
        HMDecisionBucket.HM_INTERVIEW_DECISION,
        HMDecisionBucket.HM_REVIEW,
        HMDecisionBucket.OTHER,
    ];
    const activeCandidates = Object.values(candidatesByBucket).flat();
    let currentBucket = HMDecisionBucket.OTHER;
    for (const bucket of BUCKET_PRIORITY) {
        if (activeCandidates.some(c => c.stageBucket === bucket)) {
            currentBucket = bucket;
            break;
        }
    }
    const activeCandidateCount = activeCandidates.length;

    // Use historical velocity (in days) per bucket
    // For now, using rough industry/internal medians if we don't have enough history
    const historicalMedians: Record<HMDecisionBucket, number> = {
        [HMDecisionBucket.HM_REVIEW]: 5,
        [HMDecisionBucket.HM_INTERVIEW_DECISION]: 7,
        [HMDecisionBucket.HM_FEEDBACK]: 5,
        [HMDecisionBucket.HM_FINAL_DECISION]: 7,
        [HMDecisionBucket.OFFER_DECISION]: 10,
        [HMDecisionBucket.DONE]: 0,
        [HMDecisionBucket.OTHER]: 14  // Pre-HM stages (sourcing, screening)
    };

    // Calculate remaining days based on current bucket
    const orderedBuckets = getOrderedBuckets();
    const currentIndex = orderedBuckets.indexOf(currentBucket);

    let remainingDays = 0;

    if (currentBucket === HMDecisionBucket.OTHER) {
        // Candidate is in pre-HM stages - add pre-HM time plus all HM stages
        remainingDays = historicalMedians[HMDecisionBucket.OTHER];
        for (const bucket of orderedBuckets) {
            remainingDays += historicalMedians[bucket];
        }
    } else if (currentIndex !== -1) {
        // Candidate is in an HM stage - sum remaining stages
        for (let i = currentIndex; i < orderedBuckets.length; i++) {
            const bucket = orderedBuckets[i];
            remainingDays += historicalMedians[bucket];
        }
    } else {
        // Fallback for unknown bucket
        remainingDays = 30;
    }

    // Adjust based on pipeline density: if many candidates, it's more likely to fill faster
    const pipelineAdjustment = activeCandidateCount > 5 ? 0.8 : (activeCandidateCount < 2 ? 1.5 : 1.0);
    // Ensure minimum of 1 day for forecasts
    const likelyDays = Math.max(1, Math.round(remainingDays * pipelineAdjustment));

    const addDays = (date: Date, days: number) => {
        const result = new Date(date);
        result.setDate(result.getDate() + days);
        return result;
    };

    // Calculate date windows ensuring earliestDate <= likelyDate <= lateDate
    const earliestDays = Math.max(1, Math.round(likelyDays * 0.7));
    const lateDays = Math.max(likelyDays + 1, Math.round(likelyDays * 1.5));

    return {
        reqId: req.req_id,
        reqTitle: req.req_title,
        hmUserId: req.hiring_manager_id ?? '',
        currentBucket,
        activeCandidates: activeCandidateCount,
        earliestDate: addDays(asOfDate, earliestDays),
        likelyDate: addDays(asOfDate, likelyDays),
        lateDate: addDays(asOfDate, lateDays),
        sampleSize: 0, // Placeholder
        cohortDescription: 'Global Medians',
        isFallback: true
    };
}

/**
 * `samples` are the waits `latencies` were taken from, one per value, so the
 * screen can open them without recomputing. Global benchmarks are medians of
 * medians and carry none.
 */
function computeLatencyStats(latencies: number[], openItems: number, samples: LatencySample[] = []): LatencyStats {
    if (latencies.length === 0) {
        return {
            median: null,
            p75: null,
            p90: null,
            max: null,
            sampleSize: 0,
            openItems,
            samples: []
        };
    }

    const sorted = [...latencies].sort((a, b) => a - b);

    return {
        median: calculateMedian(sorted),
        p75: calculatePercentile(sorted, 75),
        p90: calculatePercentile(sorted, 90),
        max: sorted.reduce((maximum, latency) => Math.max(maximum, latency), -Infinity),
        sampleSize: sorted.length,
        openItems,
        samples
    };
}

// ===== HM ROLLUP (AGGREGATE) =====

/**
 * Build aggregate HM rollups
 */
export function buildHMRollups(
    factTables: HMFactTables,
    users: User[],
    hmReqRollups: HMReqRollup[],
    rules: HMRulesConfig = DEFAULT_HM_RULES
): HMRollup[] {
    // Synthesize users from reqFacts if users array is empty
    const effectiveUsers = synthesizeUsersFromReqFacts(factTables.reqFacts, users);
    const userMap = new Map(effectiveUsers.map(u => [u.user_id, u]));
    const hmIds = getUniqueHMs(factTables.reqFacts, users);

    // Compute pending actions ONCE and index by HM (was called per-HM before)
    const allPendingActions = calculatePendingActions(factTables, users, rules);
    const actionsByHM = groupByKey(allPendingActions, a => a.hmUserId);

    // Pre-index req rollups by HM
    const rollupsByHM = groupByKey(hmReqRollups, r => r.hmUserId);

    // Pre-count closed reqs per HM
    const closedReqsByHM = new Map<string, number>();
    for (const r of factTables.reqFacts) {
        if (!r.isOpen && r.hiring_manager_id) {
            closedReqsByHM.set(r.hiring_manager_id, (closedReqsByHM.get(r.hiring_manager_id) || 0) + 1);
        }
    }

    // Pre-index candidateFacts and eventFacts by hmUserId for O(1) per-HM access.
    // Eliminates O(HMs × candidates) scans inside calculateHMLatencyMetrics.
    const reqToHM = new Map<string, string>();
    for (const r of factTables.reqFacts) {
        if (r.hiring_manager_id) reqToHM.set(r.req_id, r.hiring_manager_id);
    }

    const reqFactsByHM = groupByKey(factTables.reqFacts.filter(r => r.hiring_manager_id), r => r.hiring_manager_id!);
    const candidateFactsByHM = new Map<string, CandidateFact[]>();
    for (const c of factTables.candidateFacts) {
        const hmId = reqToHM.get(c.req_id);
        if (!hmId) continue;
        const list = candidateFactsByHM.get(hmId);
        if (list) list.push(c); else candidateFactsByHM.set(hmId, [c]);
    }
    const eventFactsByHM = new Map<string, EventFact[]>();
    for (const e of factTables.eventFacts) {
        const hmId = reqToHM.get(e.req_id);
        if (!hmId) continue;
        const list = eventFactsByHM.get(hmId);
        if (list) list.push(e); else eventFactsByHM.set(hmId, [e]);
    }

    // Build movement map once (shared across all HMs)
    const movementMap = buildLastMovementMap(factTables.eventFacts, factTables.heldInterviewAtByReq);

    return hmIds.map(hmUserId => {
        const hm = userMap.get(hmUserId);
        const hmReqs = rollupsByHM.get(hmUserId) || [];

        // Aggregate bucket counts
        const bucketTotals: Record<HMDecisionBucket, number> = {} as Record<HMDecisionBucket, number>;
        for (const bucket of Object.values(HMDecisionBucket)) {
            bucketTotals[bucket] = hmReqs.reduce((sum, r) => sum + (r.candidatesByBucket[bucket] ?? 0), 0);
        }

        // Get pre-computed pending actions for this HM
        const pendingActions = actionsByHM.get(hmUserId) || [];

        // Calculate function/level mix
        const functionMix: Record<string, number> = {};
        const levelMix: Record<string, number> = {};
        for (const req of hmReqs) {
            // Boundary coercion: null becomes 'Unspecified' bucket so mix totals stay consistent.
            const funcKey = req.function ? String(req.function) : 'Unspecified';
            const levelKey = req.level ?? 'Unspecified';
            functionMix[funcKey] = (functionMix[funcKey] ?? 0) + 1;
            levelMix[levelKey] = (levelMix[levelKey] ?? 0) + 1;
        }

        // Pre-indexed data for this HM — avoids full-array scans in latency calculations
        const hmReqFacts = reqFactsByHM.get(hmUserId) || [];
        const preIndexed: HMPreIndexedData = {
            hmReqs: hmReqFacts,
            hmReqIds: new Set(hmReqFacts.map(r => r.req_id)),
            hmCandidates: candidateFactsByHM.get(hmUserId) || [],
            hmEvents: eventFactsByHM.get(hmUserId) || [],
            movementMap,
            userMap,
        };

        return {
            hmUserId,
            hmName: hm?.name || hmUserId.replace(/_+$/, '').replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase()).trim() || 'Unknown',
            team: hm?.team ?? 'Unknown',
            managerUserId: hm?.manager_user_id ?? null,
            totalOpenReqs: hmReqs.length,
            totalClosedReqs: closedReqsByHM.get(hmUserId) || 0,
            reqsWithRiskFlags: hmReqs.filter(r => r.riskFlags.length > 0).length,
            openReqIds: hmReqs.map(r => r.reqId),
            riskFlaggedReqIds: hmReqs.filter(r => r.riskFlags.length > 0).map(r => r.reqId),
            totalActiveCandidates: Object.entries(bucketTotals)
                .filter(([bucket]) => bucket !== HMDecisionBucket.DONE)
                .reduce((sum, [, count]) => sum + count, 0),
            candidatesByBucket: bucketTotals,
            activeCandidateIds: hmReqs.flatMap(r => r.activeCandidateIds),
            pendingActionsCount: pendingActions.length,
            feedbackDueCount: pendingActions.filter(a => a.actionType === HMActionType.FEEDBACK_DUE).length,
            reviewDueCount: pendingActions.filter(a => a.actionType === HMActionType.REVIEW_DUE).length,
            decisionDueCount: pendingActions.filter(a => a.actionType === HMActionType.DECISION_DUE).length,
            pendingActions,
            latencyMetrics: calculateHMLatencyMetrics(hmUserId, factTables, users, rules, preIndexed),
            peerComparison: null, // Calculated in next pass
            functionMix,
            levelMix
        };
    });
}

/**
 * Calculate global benchmarks from all HMs
 */
export function calculateGlobalBenchmarks(hmRollups: HMRollup[]): Record<string, LatencyStats> {
    const feedbackMedians = hmRollups.map(r => r.latencyMetrics.feedbackLatency.median).filter((m): m is number => m !== null);
    const reviewMedians = hmRollups.map(r => r.latencyMetrics.reviewLatency.median).filter((m): m is number => m !== null);
    const decisionMedians = hmRollups.map(r => r.latencyMetrics.finalDecisionLatency.median).filter((m): m is number => m !== null);

    return {
        feedback: computeLatencyStats(feedbackMedians, 0),
        review: computeLatencyStats(reviewMedians, 0),
        decision: computeLatencyStats(decisionMedians, 0)
    };
}

/**
 * Enhanced HM rollups with peer comparisons
 */
export function buildHMRollupsWithBenchmarks(
    factTables: HMFactTables,
    users: User[],
    hmReqRollups: HMReqRollup[],
    rules: HMRulesConfig = DEFAULT_HM_RULES
): HMRollup[] {
    const rollups = buildHMRollups(factTables, users, hmReqRollups, rules);
    const globalBenchmarks = calculateGlobalBenchmarks(rollups);

    return rollups.map(rollup => ({
        ...rollup,
        peerComparison: calculatePeerComparison(rollup, globalBenchmarks)
    }));
}

/**
 * Compare an HM to global benchmarks
 */
function calculatePeerComparison(
    rollup: HMRollup,
    benchmarks: Record<string, LatencyStats>
): PeerComparison {
    const metrics: PeerComparisonMetric[] = [];

    // 1. Feedback Latency
    const fb = rollup.latencyMetrics.feedbackLatency;
    const fbBench = benchmarks.feedback;
    metrics.push({
        metricName: 'Feedback Speed',
        hmValue: fb.median,
        cohortMedian: fbBench.median,
        cohortP75: fbBench.p75,
        percentileRank: calculatePercentileRank(fb.median, fbBench),
        isHigherBetter: false,
        insufficientData: fb.sampleSize < 3
    });

    // 2. Review Latency
    const rv = rollup.latencyMetrics.reviewLatency;
    const rvBench = benchmarks.review;
    metrics.push({
        metricName: 'Review Speed',
        hmValue: rv.median,
        cohortMedian: rvBench.median,
        cohortP75: rvBench.p75,
        percentileRank: calculatePercentileRank(rv.median, rvBench),
        isHigherBetter: false,
        insufficientData: rv.sampleSize < 3
    });

    return {
        hmUserId: rollup.hmUserId,
        hmName: rollup.hmName,
        cohortDescription: 'All Hiring Managers',
        cohortSize: benchmarks.feedback.sampleSize,
        metrics
    };
}

function calculatePercentileRank(value: number | null, stats: LatencyStats): number | null {
    if (value === null || stats.median === null) return null;
    // Simple heuristic for now: 100 if below median, 50 if at median, 0 if at max
    if (value <= stats.median) return 75; // "Above average" (faster)
    if (stats.p90 !== null && value > stats.p90) return 10; // Slow
    return 40; // Average
}

// ===== UTILITY FUNCTIONS =====

function calculateMedian(numbers: number[]): number | null {
    if (numbers.length === 0) return null;
    const sorted = [...numbers].sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    return sorted.length % 2 !== 0
        ? sorted[mid]
        : (sorted[mid - 1] + sorted[mid]) / 2;
}

function calculatePercentile(sortedNumbers: number[], percentile: number): number | null {
    if (sortedNumbers.length === 0) return null;
    const index = Math.ceil((percentile / 100) * sortedNumbers.length) - 1;
    return sortedNumbers[Math.max(0, Math.min(index, sortedNumbers.length - 1))];
}
