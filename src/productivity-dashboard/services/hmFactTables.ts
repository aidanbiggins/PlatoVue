// HM Fact Tables Builder
// Builds enriched fact tables from raw data for HM analytics

import { calendarDays } from '../../shared/calendarDays';
import { assignFeedback, assignFeedbackByApplication } from './interviewFeedbackMatch';
import type { SittingFeedback } from './interviewFeedbackMatch';
import { Requisition, Candidate, Event, User, CanonicalStage, EventType, UserRole, CandidateDisposition } from '../types/entities';
import {
    HMFactTables,
    ReqFact,
    CandidateFact,
    EventFact,
    HMDecisionBucket,
    HMInterviewDigest,
    HMDigestStageInterview
} from '../types/hmTypes';
import { getBucketForStage, isTerminalStage } from '../config/hmStageTaxonomy';
import type { DashboardConfig, StageMappingConfig } from '../types/config';
import { normalizeStage } from './stageNormalization';
import { makeActionableHMFilter } from './enrichment/selectors';
import { groupStageEntries } from './enrichment/stageEntry';
import { CALENDAR_STAGES, isHeldStatus, isNoScorecardStepEvent, type ClassifiedSitting, type SittingRuleOptions } from './interviewCalendarService';
import { hmHeldInterviewsOf, hmInterviewSourceOf, shadowRecordedOf, sittingRulesOf, type HMInterviewSource } from './hmHeldInterviews';

const CALENDAR_STAGE_SET = new Set<string>(CALENDAR_STAGES);

/**
 * Which interviews were held, for the stage decision record and movement
 * (docs/unbooked-interviews-2026-10-11.md). Pass the run's classification of
 * the store when there is one (the metrics Worker's interview context);
 * otherwise the store's candidates and the org's held-rule options, and the
 * tables classify `scorecardEvents` (the store's array) through the shared
 * cache. Omitted: the tables' own candidates and the default rule.
 */
export interface HMFactInterviews {
    /**
     * The interviews held, already digested (hmInterviewDigestOf): the metrics
     * Worker's, posted with its Command Center data. Given, nothing is
     * classified and `classification` / `candidates` are not read; of
     * `rules`, only `interviewSteps`.
     */
    digest?: HMInterviewDigest | null;
    classification?: HMInterviewSource | null;
    /** The store's candidates, when the tables' `candidates` are a filtered slice. */
    candidates?: Candidate[];
    /**
     * countScorecardOnly / timezone / bookedKits (sittingRulesOf(config, bookedKits)).
     * Its `interviewSteps` also takes the ignored and hosted steps' records out
     * of the scorecard match and the feedback reads (ignoredStepIdsOf).
     */
    rules?: SittingRuleOptions;
}

/**
 * The interviews a main-thread caller hands the tables (R7): the store's
 * classification (useDashboard().hiringDataStore, before the source filter)
 * at `asOf` under the org's held rule and the store's booked kits, through
 * the shared cache, so a filtered view never classifies on its own and the
 * scorecard-only switch and org timezone always apply.
 */
export function storeHMInterviews(
    store: { events: Event[]; candidates: Candidate[] },
    config: Pick<DashboardConfig, 'countScorecardOnlyInterviews' | 'timezone' | 'interviewSteps'> | null | undefined,
    bookedKits: ReadonlySet<string> | undefined,
    asOf: Date
): HMFactInterviews {
    const rules = sittingRulesOf(config, bookedKits);
    return { classification: hmInterviewSourceOf(null, store.events, store.candidates, asOf, rules), candidates: store.candidates, rules };
}

/**
 * Synthesize user records from requisitions when users array is empty.
 * This fallback ensures HM names display correctly even without a dedicated users table.
 */
function synthesizeUsersFromReqs(requisitions: Requisition[], existingUsers: User[]): User[] {
    if (existingUsers.length > 0) {
        return existingUsers;
    }

    const userMap = new Map<string, User>();

    // Extract unique hiring managers
    for (const req of requisitions) {
        if (req.hiring_manager_id && !userMap.has(req.hiring_manager_id)) {
            userMap.set(req.hiring_manager_id, {
                user_id: req.hiring_manager_id,
                // Convert ID to readable name: "jane_doe_abc1" -> "Jane Doe Abc1"
                name: req.hiring_manager_id
                    .replace(/_/g, ' ')
                    .replace(/\b\w/g, c => c.toUpperCase()),
                role: UserRole.HiringManager,
                team: req.function || null,
                manager_user_id: null,
                email: null
            });
        }
    }

    // Extract unique recruiters
    for (const req of requisitions) {
        if (req.recruiter_id && !userMap.has(req.recruiter_id)) {
            userMap.set(req.recruiter_id, {
                user_id: req.recruiter_id,
                name: req.recruiter_id
                    .replace(/_/g, ' ')
                    .replace(/\b\w/g, c => c.toUpperCase()),
                role: UserRole.Recruiter,
                team: 'TA Team',
                manager_user_id: null,
                email: null
            });
        }
    }

    return Array.from(userMap.values());
}

/**
 * Build all HM fact tables from raw data.
 * These are the foundation for all HM metrics calculations.
 */
export function buildHMFactTables(
    requisitions: Requisition[],
    candidates: Candidate[],
    events: Event[],
    users: User[],
    stageMappingConfig: StageMappingConfig,
    asOfDate: Date = new Date(),
    /**
     * Events used only to date each candidate's entry into its current stage.
     * Callers that window `events` to a date range must pass the UNWINDOWED
     * events for the same reqs here: a candidate who entered HM_SCREEN before
     * the window has no entry event inside it, so the windowed set would leave
     * stageAgeDays null and drop the longest waiters out of the pending
     * review/decision queues — exactly the ones a hiring manager owes an
     * answer. Latency measurements stay windowed; "how long has this person
     * been waiting" does not.
     */
    stageEntryEvents: Event[] = events,
    /**
     * Events scorecards are matched on: every event of these reqs'
     * applications, whatever its date, holding each of `events` itself. A
     * windowed `events` lost a sitting just before the range start, so its
     * card answered the later sitting here and stayed open in every metric
     * matched on the full events. Pass the store's own array when there is
     * one: matching is per application, so extra reqs change no answer, and
     * the same array lets a shared assignment of it be reused.
     */
    scorecardEvents: Event[] = stageEntryEvents,
    interviews?: HMFactInterviews
): HMFactTables {
    // Synthesize users from requisitions if users array is empty
    // This ensures HM/recruiter names display correctly even without a dedicated users table
    const effectiveUsers = synthesizeUsersFromReqs(requisitions, users);

    // Build lookup maps
    const userMap = new Map(effectiveUsers.map(u => [u.user_id, u]));
    // reqMap removed — unused

    // Build req facts
    const reqFacts = buildReqFacts(requisitions, userMap, asOfDate);
    const reqFactMap = new Map(reqFacts.map(r => [r.req_id, r]));

    // The held rule's interviews: completed, held and recorded sittings, and
    // the completions the calendar cannot place (R6). The Worker's digest
    // when given; else classified over the store, never over these (possibly
    // filtered) rows, and digested the same way.
    const interviewDigest = interviews?.digest ?? hmInterviewDigestOf(hmInterviewSourceOf(
        interviews?.classification,
        scorecardEvents,
        interviews?.candidates ?? candidates,
        asOfDate,
        interviews?.rules ?? {}
    ));

    // A step the org marks "Not an interview" is no interview here either, as
    // the calendar drops it with its cards: its records leave the scorecard
    // match and the feedback reads, and stay for stage entry and movement. A
    // hosted step ("Not an interview (no scorecard)") reads the same here.
    const ignoredStepIds = ignoredStepIdsOf(interviews?.rules?.interviewSteps, [scorecardEvents, stageEntryEvents, events]);

    // Build candidate facts
    const candidateFacts = buildCandidateFacts(
        candidates,
        stageEntryEvents,
        reqFactMap,
        userMap,
        stageMappingConfig,
        asOfDate,
        interviewDigest,
        ignoredStepIds
    );

    // Build event facts
    const eventFacts = buildEventFacts(
        events,
        candidates,
        reqFactMap,
        userMap,
        stageMappingConfig
    );
    if (ignoredStepIds) for (const fact of eventFacts) if (ignoredStepIds.has(fact.event_id)) fact.ignoredStep = true;

    // Each interview fact's answer from the full match. eventFacts[i] is
    // built from events[i], so a fact reads the answer of its own event.
    const fullAnswers = assignFeedbackByApplication(ignoredStepIds ? scorecardEvents.filter(e => !ignoredStepIds.has(e.event_id)) : scorecardEvents);
    const scorecardAnswers = new Map<EventFact, SittingFeedback<Event>>();
    eventFacts.forEach((fact, index) => {
        const answer = fullAnswers.get(events[index]);
        if (answer) scorecardAnswers.set(fact, answer);
    });

    return {
        reqFacts,
        candidateFacts,
        eventFacts,
        asOfDate,
        scorecardAnswers,
        heldInterviewAtByReq: heldInterviewAtByReqOf(interviewDigest, events, asOfDate)
    };
}

const INTERVIEW_RECORD_TYPES = new Set<string>([
    EventType.INTERVIEW_COMPLETED,
    EventType.SCREEN_COMPLETED,
    EventType.INTERVIEW_SCHEDULED,
    EventType.FEEDBACK_SUBMITTED,
]);

/** The records an ignored step's are skipped from: its interviews, bookings and scorecards. */
const IGNORED_STEP_TYPES = new Set<string>([
    EventType.INTERVIEW_SCHEDULED,
    EventType.INTERVIEW_COMPLETED,
    EventType.FEEDBACK_SUBMITTED,
]);

/** The ids of the records of steps mapped to 'ignore' or hosted (isNoScorecardStepEvent) among the lists (each array read once); null when none. */
function ignoredStepIdsOf(steps: SittingRuleOptions['interviewSteps'], lists: Event[][]): Set<string> | null {
    if (!steps) return null;
    const ids = new Set<string>();
    for (const list of new Set(lists)) {
        for (const e of list) if (IGNORED_STEP_TYPES.has(e.event_type) && isNoScorecardStepEvent(e, steps)) ids.add(e.event_id);
    }
    return ids.size > 0 ? ids : null;
}

/**
 * Per req, the latest HM interview held (hmHeldInterviews: completed, held
 * or recorded at HM screen, onsite or final, and unplaced completions) whose
 * record is among `events` (by event id, so a digest from the Worker reads
 * the same), so a date range cuts it as it cuts the movement events. A
 * recorded interview is dated by the day its card names (or its filing); a
 * held slot by its end, never later than the clock.
 */
function heldInterviewAtByReqOf(digest: HMInterviewDigest, events: Event[], asOfDate: Date): Map<string, Date> {
    const inScope = new Set<string>();
    for (const e of events) if (INTERVIEW_RECORD_TYPES.has(e.event_type)) inScope.add(e.event_id);
    const latestMs = new Map<string, number>();
    const cap = asOfDate.getTime();
    for (const h of digest.hmHeld) {
        if (!inScope.has(h.eventId)) continue;
        const at = Math.min(h.at, cap);
        const kept = latestMs.get(h.reqId);
        if (kept === undefined || at > kept) latestMs.set(h.reqId, at);
    }
    const latest = new Map<string, Date>();
    for (const [reqId, at] of latestMs) latest.set(reqId, at === cap ? asOfDate : new Date(at));
    return latest;
}

/**
 * The canonical stage a digested interview counts at. The calendar places a
 * screen record with a stage name it does not know (a CSV's raw "Manager
 * Chat") at SCREEN; the stage record keys it by the org's mapping of that
 * name, as it did before. A completion the calendar cannot place counts at
 * its mapped to_stage, and not at all without one (R6).
 */
function digestStageOf(i: HMDigestStageInterview, stageMappingConfig: StageMappingConfig): CanonicalStage | null {
    const raw = i.rawStage;
    if (i.calendarStage) {
        return (raw && !CALENDAR_STAGE_SET.has(raw)
            ? (normalizeStage(raw, stageMappingConfig) ?? i.calendarStage)
            : i.calendarStage) as CanonicalStage;
    }
    return raw ? normalizeStage(raw, stageMappingConfig) : null;
}

/**
 * The digest cut to what fact tables over these candidates (or any of them)
 * can read: the stage record is only ever read at a candidate's current
 * stage, so an interview at another stage is dropped. The metrics Worker
 * posts this cut, which keeps the message (and the saved snapshot) small.
 */
export function hmInterviewDigestForCandidates(
    digest: HMInterviewDigest,
    candidates: readonly Candidate[],
    stageMappingConfig: StageMappingConfig
): HMInterviewDigest {
    const currentStages = new Map<string, Set<CanonicalStage>>();
    for (const c of candidates) {
        const stage = c.current_stage ? normalizeStage(c.current_stage, stageMappingConfig) : null;
        if (!stage) continue;
        const set = currentStages.get(c.candidate_id);
        if (set) set.add(stage); else currentStages.set(c.candidate_id, new Set([stage]));
    }
    return {
        stageInterviews: digest.stageInterviews.filter(i => {
            const stage = digestStageOf(i, stageMappingConfig);
            return stage !== null && !!currentStages.get(i.candidateId)?.has(stage);
        }),
        hmHeld: digest.hmHeld,
    };
}

/** Per classification (its sittings array), its digest. */
const DIGEST_CACHE = new WeakMap<readonly ClassifiedSitting[], HMInterviewDigest>();

/**
 * The interviews held the fact tables read, from a classification of the
 * held rule (hmInterviewSourceOf): every held sitting that is not a held
 * interview's second card (shadowRecordedOf), the completions the calendar
 * cannot place (R6), and the HM interviews held (hmHeldInterviewsOf).
 * JSON-safe, so the metrics Worker posts it and the Hiring Managers tab
 * reads it without classifying on the main thread. Kept per classification.
 */
export function hmInterviewDigestOf(source: HMInterviewSource): HMInterviewDigest {
    const kept = DIGEST_CACHE.get(source.sittings);
    if (kept) return kept;
    const stageInterviews: HMDigestStageInterview[] = [];
    // A second card on a held interview from someone off its panel is that
    // interview's write-up, not an interview of its own (shadowRecordedOf).
    const shadows = shadowRecordedOf(source.sittings);
    for (const s of source.sittings) {
        if (!isHeldStatus(s.status) || shadows.has(s) || !s.candidateId) continue;
        const ownCard = s.status === 'completed' ? null : ownCardOf(s);
        stageInterviews.push({
            candidateId: s.candidateId,
            reqId: s.reqId,
            rawStage: s.event.to_stage ?? null,
            calendarStage: s.stage,
            // A completion and a held slot are dated by their end (the
            // completion's event_at is the scheduled end the sync writes); a
            // recorded interview by the day its card names.
            at: (s.status === 'recorded' ? s.startedAt : s.status === 'held' ? (s.endedAt ?? s.event.event_at) : s.event.event_at).getTime(),
            startedAt: s.startedAt.getTime(),
            interviewId: s.stepId,
            interviewerIds: s.interviewerIds.length > 0 ? [...s.interviewerIds] : null,
            ownCard: ownCard ? { ...ownCard, at: ownCard.at.getTime() } : null,
            recorded: s.status === 'recorded',
        });
    }
    for (const event of source.unplacedEvents) {
        if (!UNPLACED_COMPLETION_TYPES.has(event.event_type) || !event.candidate_id) continue;
        const meta = readMeta(event.metadata_json);
        const started = typeof meta.started_at === 'string' ? new Date(meta.started_at) : null;
        stageInterviews.push({
            candidateId: event.candidate_id,
            reqId: event.req_id,
            rawStage: event.to_stage ?? null,
            calendarStage: null,
            at: event.event_at.getTime(),
            startedAt: (started && !Number.isNaN(started.getTime()) ? started : event.event_at).getTime(),
            interviewId: meta.gh_interview_id != null ? String(meta.gh_interview_id) : null,
            interviewerIds: Array.isArray(meta.interviewer_ids) ? (meta.interviewer_ids as unknown[]).filter((id): id is string => typeof id === 'string') : null,
            ownCard: null,
            recorded: false,
        });
    }
    const hmHeld = hmHeldInterviewsOf(source).all.map(h => ({ reqId: h.reqId, eventId: h.event.event_id, at: h.at.getTime() }));
    const digest: HMInterviewDigest = { stageInterviews, hmHeld };
    DIGEST_CACHE.set(source.sittings, digest);
    return digest;
}

/**
 * Build enriched requisition facts
 */
function buildReqFacts(
    requisitions: Requisition[],
    userMap: Map<string, User>,
    asOfDate: Date
): ReqFact[] {
    return requisitions.map(req => {
        const isOpen = !req.closed_at && req.status === 'Open';
        // Age is unknown, not zero, when the source dates are missing. A req with
        // no opened_at (or a closed req with no closed_at) has no derivable age;
        // returning 0 would read downstream as "opened today".
        const reqAgeDays: number | null = !req.opened_at ? null : (isOpen
            ? calendarDays(asOfDate, req.opened_at)
            : (req.closed_at
                ? calendarDays(req.closed_at, req.opened_at)
                : null));

        const hm = userMap.get(req.hiring_manager_id ?? '');
        const recruiter = userMap.get(req.recruiter_id);

        return {
            ...req,
            isOpen,
            reqAgeDays,
            hmName: hm?.name || (req.hiring_manager_id ?? '').replace(/_+$/, '').replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase()).trim() || 'Unknown',
            recruiterName: recruiter?.name || (req.recruiter_id ?? '').replace(/_+$/, '').replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase()).trim() || 'Unknown'
        } as ReqFact;
    });
}

/**
 * Build enriched candidate facts with stage and bucket info
 */
function buildCandidateFacts(
    candidates: Candidate[],
    stageEntryEvents: Event[],
    reqFactMap: Map<string, ReqFact>,
    userMap: Map<string, User>,
    stageMappingConfig: StageMappingConfig,
    asOfDate: Date,
    interviewDigest: HMInterviewDigest,
    ignoredStepIds: ReadonlySet<string> | null
): CandidateFact[] {
    // Build a map of candidate stage entry times from events
    const stageEntryMap = buildStageEntryMap(stageEntryEvents, stageMappingConfig);

    const decisionMap = buildStageDecisionMap(stageEntryEvents, stageMappingConfig, interviewDigest, candidates, ignoredStepIds);

    return candidates.map(cand => {
        // Normalize the stage
        const canonicalStage = cand.current_stage
            ? normalizeStage(cand.current_stage, stageMappingConfig)
            : null;

        const req = reqFactMap.get(cand.req_id);

        // Determine if candidate is active
        const isActive = determineIfActive(cand, canonicalStage);

        // Get when candidate entered current stage. Keyed on the CANONICAL
        // stage: current_stage is a raw ATS label ("Take Home Test") that
        // rarely string-matches an event's to_stage ("Assessment").
        const currentStageEnteredAt = canonicalStage
            ? (stageEntryMap.get(cand.candidate_id)?.get(canonicalStage) ?? null)
            : null;

        // Where the hiring manager's decision stands in this stage.
        const stageDecision = resolveStageDecision(
            canonicalStage ? decisionMap.get(cand.candidate_id)?.get(canonicalStage) : undefined,
            currentStageEnteredAt
        );

        // The bucket says what the hiring manager is being asked for, not
        // only which stage the row sits in. An interview held in this stage
        // with no scorecard yet is the one state where the wait is genuinely
        // theirs, and that is what the Feedback due bucket means. Once the
        // scorecard is in, the ask is a decision, not feedback, so the row
        // stays in its stage bucket rather than claiming the manager still
        // owes an opinion they have already given.
        const stageBucket = getBucketForStage(canonicalStage);
        const decisionBucket = HM_DECISION_BUCKETS.has(stageBucket)
            && stageDecision.interviewAt !== null
            && stageDecision.feedbackAt === null
            ? HMDecisionBucket.HM_FEEDBACK
            : stageBucket;

        // Stage age. Null when no event records entry into this stage —
        // unknown is not zero, and a fabricated 0 made every unmatched
        // candidate look freshly moved, so review-backlog and stall logic
        // never fired for them.
        const stageAgeDays = currentStageEnteredAt
            ? calendarDays(asOfDate, currentStageEnteredAt)
            : null;

        return {
            ...cand,
            reqTitle: req?.req_title ?? 'Unknown Req',
            hmUserId: req?.hiring_manager_id ?? '',
            hmName: req?.hmName ?? 'Unknown',
            recruiterId: req?.recruiter_id ?? '',
            recruiterName: req?.recruiterName ?? 'Unknown',
            canonicalStage: canonicalStage,
            decisionBucket,
            stageBucket,
            currentStageEnteredAt,
            stageAgeDays,
            stageInterviewAt: stageDecision.interviewAt,
            stageFeedbackAt: stageDecision.feedbackAt,
            stageFeedbackDecision: stageDecision.decision,
            isActive
        } as CandidateFact;
    });
}

/** The buckets that name something the hiring manager owes an answer on. */
const HM_DECISION_BUCKETS = new Set<HMDecisionBucket>([
    HMDecisionBucket.HM_REVIEW,
    HMDecisionBucket.HM_INTERVIEW_DECISION,
    HMDecisionBucket.HM_FINAL_DECISION,
]);

/** The completions the calendar cannot place still stand as interviews held (R6). */
const UNPLACED_COMPLETION_TYPES = new Set<string>([
    EventType.INTERVIEW_COMPLETED,
    EventType.SCREEN_COMPLETED,
]);

/**
 * Greenhouse writes the stage move and the interview that prompted it
 * minutes apart, and not always in that order, so an interview within a day
 * of the move still belongs to the stay it opened.
 */
const STAGE_EVENT_TOLERANCE_MS = 86_400_000;

type StageFeedback = { id: string; at: Date; interviewId: string | null; interviewerId: string | null; decision: string | null };

/** Interviews held and scorecards landed, per canonical stage. */
interface StageDecisionRecord {
    interviews: {
        at: Date;
        startedAt: Date;
        interviewId: string | null;
        interviewerIds: string[] | null;
        /**
         * The interview's own first scorecard, when the calendar already
         * paired it: a held booking's filed card, or the card that is a
         * recorded interview's only record. Null: the shared matcher decides.
         */
        ownCard: StageFeedback | null;
        /** Recorded by scorecard alone (no booking). */
        recorded: boolean;
    }[];
    feedback: StageFeedback[];
}

function readMeta(json: string | null): Record<string, unknown> {
    if (!json) return {};
    try {
        return JSON.parse(json) as Record<string, unknown>;
    } catch {
        return {};
    }
}

/**
 * Index every interview held and every scorecard by the stage it happened in:
 * candidateId -> canonical stage -> what was held and what came back.
 *
 * Interviews held are the calendar's held rule (classifyInterviewSittings):
 * completed, held (a booking with a card filed against it) and recorded (a
 * card that is the interview's only record), at the sitting's stage. With
 * the scorecard-only switch off recorded ones are not there, and a second
 * card on a held interview from someone off its panel is its write-up
 * (shadowRecordedOf), not another interview. A completion the calendar
 * cannot place (a CSV's raw stage name), or a screen record it places at
 * SCREEN only for want of a stage it knows, counts at its mapped to_stage (R6). Scorecards are keyed on their own `to_stage`, so a
 * recruiter screen and a hiring-manager screen never answer for each other.
 *
 * A held or recorded sitting brings the card the calendar paired it with
 * (its first one): a recorded sitting is dated by the day its card names,
 * which can fall after the card was filed, so the matcher (cards from when a
 * sitting started) could never give it its own card. Completed interviews
 * still take their cards from the shared matcher over every card, exactly as
 * findPendingFeedback does, so the bucket and the action queue cannot
 * disagree about who still owes one.
 */
function buildStageDecisionMap(
    events: Event[],
    stageMappingConfig: StageMappingConfig,
    interviewDigest: HMInterviewDigest,
    candidates: Candidate[],
    /** Scorecards of steps the org ignores: they answer no interview. */
    ignoredStepIds: ReadonlySet<string> | null
): Map<string, Map<CanonicalStage, StageDecisionRecord>> {
    const byCandidate = new Map<string, Map<CanonicalStage, StageDecisionRecord>>();
    const recordOf = (candidateId: string, stage: CanonicalStage): StageDecisionRecord => {
        let byStage = byCandidate.get(candidateId);
        if (!byStage) {
            byStage = new Map();
            byCandidate.set(candidateId, byStage);
        }
        let record = byStage.get(stage);
        if (!record) {
            record = { interviews: [], feedback: [] };
            byStage.set(stage, record);
        }
        return record;
    };

    // The digest covers the store: keep these candidates' applications.
    const applications = new Set(candidates.map(c => `${c.candidate_id}:${c.req_id}`));

    for (const i of interviewDigest.stageInterviews) {
        if (!applications.has(`${i.candidateId}:${i.reqId}`)) continue;
        const stage = digestStageOf(i, stageMappingConfig);
        if (!stage) continue;
        recordOf(i.candidateId, stage).interviews.push({
            at: new Date(i.at),
            startedAt: new Date(i.startedAt),
            interviewId: i.interviewId,
            interviewerIds: i.interviewerIds,
            ownCard: i.ownCard ? { ...i.ownCard, at: new Date(i.ownCard.at) } : null,
            recorded: i.recorded,
        });
    }

    for (const event of events) {
        if (!event.candidate_id || event.event_type !== EventType.FEEDBACK_SUBMITTED) continue;
        if (ignoredStepIds?.has(event.event_id)) continue;
        const stage = event.to_stage ? normalizeStage(event.to_stage, stageMappingConfig) : null;
        if (!stage) continue;
        const meta = readMeta(event.metadata_json);
        recordOf(event.candidate_id, stage).feedback.push({
            // Breaks a tie between two cards filed at one instant, so the
            // decision reported does not depend on the order events load in.
            id: event.event_id,
            at: event.event_at,
            interviewId: meta.gh_interview_id != null ? String(meta.gh_interview_id) : null,
            interviewerId: typeof meta.interviewer_id === 'string' ? meta.interviewer_id : null,
            decision: typeof meta.overall_recommendation === 'string' ? meta.overall_recommendation : null,
        });
    }
    return byCandidate;
}

/** A held or recorded sitting's first filed card, as the stage record reads it; null when none is in. */
function ownCardOf(s: ClassifiedSitting): StageFeedback | null {
    let first: StageFeedback | null = null;
    for (const card of s.scorecards?.values() ?? []) {
        if (!card) continue;
        const at = card.submittedAt;
        if (!first || at.getTime() < first.at.getTime() || (at.getTime() === first.at.getTime() && card.eventId < first.id)) {
            first = { id: card.eventId, at, interviewId: card.stepId, interviewerId: card.interviewerId, decision: card.recommendation };
        }
    }
    return first;
}

/**
 * Where the hiring manager's decision stands inside the current stay: the
 * oldest interview still waiting to be written up, or, once every one of
 * them has been, the last scorecard and what it said.
 *
 * Scorecards go to interviews by the shared matcher
 * (interviewFeedbackMatch.assignFeedback) — the same rule
 * `findPendingFeedback` applies, so the bucket and the action queue can
 * never disagree about who is holding a candidate up. An interview is
 * answered when every consistent pairing of the cards gives it one. A card
 * that fits two interviews of the stay (two sittings of one step) answers
 * neither, so both stay unanswered. That is still a true answer for the
 * stage: one card for two sittings leaves at least one of them owed. The
 * wait then runs from the older of the two, which may be the one the card
 * answered: an upper bound on the wait, not on whether one is owed.
 *
 * When every interview is answered but which card is whose is open (two
 * hm-1 cards for two hm-1 sittings), an interview's card is the latest one
 * any consistent pairing makes its FIRST card (latestFirst). The stage's
 * last first card is then the latest any pairing gives, and the pairing that
 * gives it is real: the row reports a time by which the stage was written up
 * whichever pairing is true, and what that card said. A later card that no
 * pairing makes a sitting's first (hm-2's second opinion after hm-1 wrote up
 * both panels) is never the one reported.
 * Interviews from an earlier stay in the same stage are excluded, so a
 * re-entered candidate is not credited with an answer given last time.
 */
function resolveStageDecision(
    record: StageDecisionRecord | undefined,
    stageEnteredAt: Date | null
): { interviewAt: Date | null; feedbackAt: Date | null; decision: string | null } {
    const none = { interviewAt: null, feedbackAt: null, decision: null };
    if (!record || record.interviews.length === 0) return none;

    const floor = stageEnteredAt ? stageEnteredAt.getTime() - STAGE_EVENT_TOLERANCE_MS : -Infinity;
    // Only this stay's interviews can own or contend for a scorecard: an
    // interview from an earlier stay in the same stage must not make the
    // current one look ambiguous, or claim its scorecard.
    const inStay = record.interviews.filter(interview => interview.at.getTime() >= floor);
    // A held or recorded sitting already has its card; the matcher shares
    // the cards out among the completions.
    const completions = inStay.filter(interview => !interview.ownCard);
    const scorecards = assignFeedback(completions, record.feedback);
    const matchedCardFor = (interview: StageDecisionRecord['interviews'][number]) => {
        const answer = scorecards.get(interview);
        return answer?.answered ? answer.first ?? answer.latestFirst : null;
    };
    // One card backs one interview: a recorded interview whose only card the
    // matcher already gave a completion (a card typed in by someone off the
    // panel) is that completion's write-up, not a second interview.
    const matchedCards = new Set<string>();
    for (const interview of completions) {
        const card = matchedCardFor(interview);
        if (card) matchedCards.add(card.id);
    }
    const stay = inStay.filter(interview => !(interview.recorded && interview.ownCard && matchedCards.has(interview.ownCard.id)));
    const scorecardFor = (interview: StageDecisionRecord['interviews'][number]) => interview.ownCard ?? matchedCardFor(interview);

    // A stage can hold a whole loop. One missing scorecard anywhere in it
    // still leaves the manager owing an answer, so the oldest unanswered
    // interview is the one the wait is measured from; only when every
    // interview in the stay has been written up is the stage answered, and
    // then the last scorecard is what the row reports.
    let oldestUnanswered: Date | null = null;
    let lastAnswered: { interviewAt: Date; feedbackAt: Date; decision: string | null } | null = null;
    let held = false;
    for (const interview of stay) {
        held = true;
        const scorecard = scorecardFor(interview);
        if (!scorecard) {
            if (!oldestUnanswered || interview.at.getTime() < oldestUnanswered.getTime()) oldestUnanswered = interview.at;
        } else if (
            !lastAnswered
            || scorecard.at.getTime() > lastAnswered.feedbackAt.getTime()
            // Two interviews can report one card when which is whose is
            // open; the later interview wins so input order cannot decide.
            || (scorecard.at.getTime() === lastAnswered.feedbackAt.getTime() && interview.at.getTime() > lastAnswered.interviewAt.getTime())
        ) {
            lastAnswered = { interviewAt: interview.at, feedbackAt: scorecard.at, decision: scorecard.decision };
        }
    }
    if (!held) return none;
    if (oldestUnanswered) return { interviewAt: oldestUnanswered, feedbackAt: null, decision: null };
    return {
        interviewAt: lastAnswered?.interviewAt ?? null,
        feedbackAt: lastAnswered?.feedbackAt ?? null,
        decision: lastAnswered?.decision ?? null,
    };
}

/**
 * When each candidate entered each CANONICAL stage: candidateId -> stage -> Date.
 *
 * Stage entry comes from any event carrying a to_stage (ATS pulls record
 * OFFER via OFFER_EXTENDED, never as STAGE_CHANGE) — groupStageEntries is
 * the single rule for that. A run of same-stage events (interview scheduled,
 * then feedback submitted, both inside ONSITE) keeps the first entry of the
 * run as the anchor, so the age is the whole stay, not the tail of it.
 * When a candidate re-enters a stage after leaving it, the later stay wins.
 */
function buildStageEntryMap(
    events: Event[],
    stageMappingConfig: StageMappingConfig
): Map<string, Map<CanonicalStage, Date>> {
    const entriesByCandidate = groupStageEntries(events, stageMappingConfig);
    const entryMap = new Map<string, Map<CanonicalStage, Date>>();

    for (const [candidateId, entries] of entriesByCandidate) {
        const byStage = new Map<CanonicalStage, Date>();
        let lastStage: CanonicalStage | null = null;
        for (const entry of entries) {
            // Entries are already sorted by time; only a change of stage
            // starts a new stay.
            if (entry.stage !== lastStage) {
                byStage.set(entry.stage, entry.at);
                lastStage = entry.stage;
            }
        }
        entryMap.set(candidateId, byStage);
    }

    return entryMap;
}

/**
 * Determine if a candidate is still active in the pipeline
 */
function determineIfActive(
    candidate: Candidate,
    canonicalStage: CanonicalStage | string | null
): boolean {
    // Any closed disposition ends the application: rejected, withdrawn,
    // hired, transferred to another req ("On another job"), declined. Only
    // an Active (or missing) disposition can still owe anyone an action.
    if (candidate.disposition && candidate.disposition !== CandidateDisposition.Active) {
        return false;
    }

    // Check if in terminal stage
    if (isTerminalStage(canonicalStage)) {
        return false;
    }

    // Default to active
    return true;
}

/**
 * Build enriched event facts
 */
function buildEventFacts(
    events: Event[],
    candidates: Candidate[],
    reqFactMap: Map<string, ReqFact>,
    userMap: Map<string, User>,
    stageMappingConfig: StageMappingConfig
): EventFact[] {
    return events.map(event => {
        const req = reqFactMap.get(event.req_id);
        const actor = userMap.get(event.actor_user_id ?? '');

        // Normalize stages to buckets
        const fromCanonical = event.from_stage
            ? normalizeStage(event.from_stage, stageMappingConfig)
            : null;
        const toCanonical = event.to_stage
            ? normalizeStage(event.to_stage, stageMappingConfig)
            : null;

        return {
            ...event,
            reqTitle: req?.req_title ?? 'Unknown Req',
            actorName: actor?.name ?? 'Unknown',
            hmUserId: req?.hiring_manager_id ?? '',
            fromBucket: fromCanonical ? getBucketForStage(fromCanonical) : null,
            toBucket: toCanonical ? getBucketForStage(toCanonical) : null
        } as EventFact;
    });
}

/**
 * Get the last movement date for a requisition
 * Movement = stage_change, interview_completed, offer_extended, offer_accepted
 */
export function getLastMovementDate(
    reqId: string,
    eventFacts: EventFact[]
): Date | null {
    const movementTypes = [
        'STAGE_CHANGE',
        'INTERVIEW_COMPLETED',
        'OFFER_EXTENDED',
        'OFFER_ACCEPTED'
    ];

    const movementEvents = eventFacts
        .filter(e => e.req_id === reqId && movementTypes.includes(e.event_type))
        .sort((a, b) => b.event_at.getTime() - a.event_at.getTime());

    return movementEvents.length > 0 ? movementEvents[0].event_at : null;
}

/**
 * Get active candidates for a requisition by bucket
 */
export function getCandidatesByBucket(
    reqId: string,
    candidateFacts: CandidateFact[]
): Record<HMDecisionBucket, CandidateFact[]> {
    const result: Record<HMDecisionBucket, CandidateFact[]> = {
        [HMDecisionBucket.OTHER]: [],
        [HMDecisionBucket.HM_REVIEW]: [],
        [HMDecisionBucket.HM_INTERVIEW_DECISION]: [],
        [HMDecisionBucket.HM_FEEDBACK]: [],
        [HMDecisionBucket.HM_FINAL_DECISION]: [],
        [HMDecisionBucket.OFFER_DECISION]: [],
        [HMDecisionBucket.DONE]: []
    };

    for (const cand of candidateFacts) {
        if (cand.req_id === reqId && cand.isActive) {
            result[cand.decisionBucket].push(cand);
        }
    }

    return result;
}

/**
 * Get the furthest progressed active candidate for a req
 */
export function getFurthestProgressedBucket(
    reqId: string,
    candidateFacts: CandidateFact[]
): HMDecisionBucket {
    const bucketOrder = [
        HMDecisionBucket.OFFER_DECISION,
        HMDecisionBucket.HM_FINAL_DECISION,
        HMDecisionBucket.HM_FEEDBACK,
        HMDecisionBucket.HM_INTERVIEW_DECISION,
        HMDecisionBucket.HM_REVIEW,
        HMDecisionBucket.OTHER
    ];

    const activeCandidates = candidateFacts.filter(
        c => c.req_id === reqId && c.isActive
    );

    for (const bucket of bucketOrder) {
        if (activeCandidates.some(c => c.decisionBucket === bucket)) {
            return bucket;
        }
    }

    return HMDecisionBucket.OTHER;
}

/**
 * Get all unique HM user IDs from reqs
 */
export function getUniqueHMs(reqFacts: ReqFact[], users: User[] = []): string[] {
    // Departed / placeholder users are not hiring managers anyone can act on.
    const isActionable = makeActionableHMFilter(users);
    const hmIds = new Set<string>();
    for (const req of reqFacts) {
        if (isActionable(req.hiring_manager_id)) {
            hmIds.add(req.hiring_manager_id as string);
        }
    }
    return Array.from(hmIds);
}
