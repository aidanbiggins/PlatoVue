/**
 * Capacity Inference Service for Oracle v1
 *
 * Infers recruiter and HM throughput capacity from historical event data.
 * Uses Bayesian shrinkage toward cohort/global priors when sample sizes are small.
 *
 * Key principles:
 * - Only uses observed timestamps (no fabrication)
 * - Falls back to conservative defaults with LOW confidence when data insufficient
 * - Sample-size gating for defensible estimates
 */

import { differenceInWeeks } from 'date-fns';
import { CanonicalStage, Event, Candidate, Requisition, User, EventType } from '../types';
import { StageMappingConfig } from '../types/config';
import { stageEnteredBy } from './enrichment/stageEntry';
import type { EvidenceRef } from '../types/evidence';
import { getOpenReqs, makeActionableHMFilter, makeActionableRecruiterFilter } from './enrichment/selectors';
import {
    OracleInferCapacityInput,
    OracleCapacityProfile,
    OracleRecruiterCapacity,
    OracleHMCapacity,
    OracleStageCapacity,
    OracleCapacityConfidenceReason,
    OracleCohortCapacityDefaults,
    ConfidenceLevel,
    ORACLE_CAPACITY_CONSTANTS,
    ORACLE_GLOBAL_CAPACITY_PRIORS,
} from '../types/capacityTypes';
import { shrinkRate } from './probabilisticEngine';

const { MIN_WEEKS_FOR_CAPACITY, MIN_TRANSITIONS_FOR_THROUGHPUT, CONFIDENCE_THRESHOLDS } = ORACLE_CAPACITY_CONSTANTS;

// ============================================
// MAIN INFERENCE FUNCTION
// ============================================

/**
 * Infer capacity profile for a specific recruiter and HM
 */
export function inferCapacity(
    input: OracleInferCapacityInput,
    stageMapping: StageMappingConfig,
    /**
     * Optional precomputed index (see `buildCapacityInferenceIndex`). Must have
     * been built from the same events / requisitions / users / dateRange /
     * stageMapping. Results are identical with or without it; the index only
     * avoids re-scanning every event and re-deriving the cohort prior for each
     * caller-supplied recruiter.
     */
    index?: CapacityInferenceIndex
): OracleCapacityProfile {
    const { recruiterId, hmId, dateRange, events, candidates, requisitions, users } = input;

    // Calculate cohort defaults from all data first (identical for every
    // recruiter and HM over the same data, so an index carries it)
    const cohortDefaults = index
        ? index.cohortDefaults
        : calculateCohortDefaults(
            events, candidates, dateRange, requisitions, users ?? [], stageMapping
        );

    // Infer recruiter capacity
    const recruiterCapacity = inferRecruiterCapacity(
        recruiterId,
        events,
        candidates,
        requisitions,
        users,
        dateRange,
        cohortDefaults,
        stageMapping,
        index ? {
            reqIds: index.recruiterReqIds.get(recruiterId),
            windowEvents: index.recruiterWindowEvents.get(recruiterId) ?? []
        } : undefined
    );

    // Infer HM capacity
    const hmCapacity = inferHMCapacity(
        hmId,
        events,
        candidates,
        requisitions,
        users,
        dateRange,
        cohortDefaults,
        stageMapping,
        index ? {
            reqIds: index.hmReqIds.get(hmId),
            windowEvents: index.hmWindowEvents.get(hmId) ?? []
        } : undefined
    );

    // Determine overall confidence
    const recruiterConf = recruiterCapacity?.overall_confidence || 'LOW';
    const hmConf = hmCapacity?.overall_confidence || 'LOW';
    const usedFallback = recruiterCapacity === null || hmCapacity === null;

    const overall_confidence = combineConfidence(recruiterConf, hmConf);

    // Aggregate reasons
    const confidence_reasons: OracleCapacityConfidenceReason[] = [];
    if (recruiterCapacity) {
        confidence_reasons.push(...recruiterCapacity.confidence_reasons);
    }
    if (hmCapacity) {
        confidence_reasons.push(...hmCapacity.confidence_reasons);
    }
    if (usedFallback) {
        confidence_reasons.push({
            type: 'missing_data',
            message: 'Using cohort defaults for some capacity estimates',
            impact: 'negative'
        });
    }

    return {
        recruiter: recruiterCapacity,
        hm: hmCapacity,
        cohort_defaults: cohortDefaults,
        overall_confidence,
        confidence_reasons,
        used_cohort_fallback: usedFallback
    };
}

// ============================================
// PRECOMPUTED INDEX (one pass, shared by every recruiter / HM)
// ============================================

/** One owner's slice of the index: their req ids and the in-window events on them. */
interface IndexedOwnerSlice {
    reqIds: Set<string> | undefined;
    windowEvents: Event[];
}

/**
 * What `inferCapacity` recomputes for every caller-supplied recruiter and HM
 * even though it depends only on the data: the cohort prior, each owner's req
 * ids, and each owner's in-window events (original event order kept, so the
 * stage-entry refs come out in the same order).
 */
export interface CapacityInferenceIndex {
    cohortDefaults: OracleCohortCapacityDefaults;
    recruiterReqIds: Map<string, Set<string>>;
    hmReqIds: Map<string, Set<string>>;
    recruiterWindowEvents: Map<string, Event[]>;
    hmWindowEvents: Map<string, Event[]>;
}

/**
 * Index the data once so `inferCapacity(input, stageMapping, index)` does no
 * per-call scan of the full event / requisition lists. Build it from the same
 * inputs the calls will pass.
 */
export function buildCapacityInferenceIndex(
    input: Pick<OracleInferCapacityInput, 'dateRange' | 'events' | 'candidates' | 'requisitions' | 'users'>,
    stageMapping: StageMappingConfig
): CapacityInferenceIndex {
    const { dateRange, events, candidates, requisitions, users } = input;
    const cohortDefaults = calculateCohortDefaults(
        events, candidates, dateRange, requisitions, users ?? [], stageMapping
    );

    const recruiterReqIds = new Map<string, Set<string>>();
    const hmReqIds = new Map<string, Set<string>>();
    // req id -> distinct owners, so each event is routed in O(owners of its req)
    const reqRecruiters = new Map<string, Set<string>>();
    const reqHMs = new Map<string, Set<string>>();
    const addTo = (m: Map<string, Set<string>>, k: string, v: string) => {
        let set = m.get(k);
        if (!set) { set = new Set(); m.set(k, set); }
        set.add(v);
    };
    for (const r of requisitions) {
        addTo(recruiterReqIds, r.recruiter_id, r.req_id);
        addTo(reqRecruiters, r.req_id, r.recruiter_id);
        addTo(hmReqIds, r.hiring_manager_id as string, r.req_id);
        addTo(reqHMs, r.req_id, r.hiring_manager_id as string);
    }

    const recruiterWindowEvents = new Map<string, Event[]>();
    const hmWindowEvents = new Map<string, Event[]>();
    const push = (m: Map<string, Event[]>, k: string, e: Event) => {
        const list = m.get(k);
        if (list) list.push(e); else m.set(k, [e]);
    };
    for (const e of events) {
        if (!(e.event_at >= dateRange.start && e.event_at <= dateRange.end)) continue;
        const rs = reqRecruiters.get(e.req_id);
        if (rs) for (const id of rs) push(recruiterWindowEvents, id, e);
        const hs = reqHMs.get(e.req_id);
        if (hs) for (const id of hs) push(hmWindowEvents, id, e);
    }

    return { cohortDefaults, recruiterReqIds, hmReqIds, recruiterWindowEvents, hmWindowEvents };
}

// ============================================
// RECRUITER CAPACITY INFERENCE
// ============================================

function inferRecruiterCapacity(
    recruiterId: string,
    events: Event[],
    candidates: Candidate[],
    requisitions: Requisition[],
    users: User[] | undefined,
    dateRange: { start: Date; end: Date },
    cohortDefaults: OracleCohortCapacityDefaults,
    stageMapping: StageMappingConfig,
    indexed?: IndexedOwnerSlice
): OracleRecruiterCapacity | null {
    // Get recruiter's reqs
    const recruiterReqs = indexed
        ? (indexed.reqIds ?? new Set<string>())
        : new Set(
            requisitions.filter(r => r.recruiter_id === recruiterId).map(r => r.req_id)
        );

    if (recruiterReqs.size === 0) {
        return null;
    }

    // Filter events to this recruiter's reqs and date range
    const recruiterEvents = indexed
        ? indexed.windowEvents
        : events.filter(e =>
            recruiterReqs.has(e.req_id) &&
            e.event_at >= dateRange.start &&
            e.event_at <= dateRange.end
        );

    const weeksAnalyzed = Math.max(1, differenceInWeeks(dateRange.end, dateRange.start));

    // Count stage entries (any event carrying a destination stage), once per candidate per stage
    const entries = collectStageEntriesByStage(recruiterEvents, stageMapping);
    const screenTransitions = entries.get(CanonicalStage.SCREEN)?.count ?? 0;
    const hmScreenTransitions = entries.get(CanonicalStage.HM_SCREEN)?.count ?? 0;
    const onsiteTransitions = entries.get(CanonicalStage.ONSITE)?.count ?? 0;
    const offerTransitions = entries.get(CanonicalStage.OFFER)?.count ?? 0;

    // Build stage capacities with shrinkage
    const screens_per_week = buildStageCapacity(
        CanonicalStage.SCREEN,
        screenTransitions,
        weeksAnalyzed,
        cohortDefaults.screens_per_week,
        entries.get(CanonicalStage.SCREEN)?.refs
    );

    const hm_screens_per_week = buildStageCapacity(
        CanonicalStage.HM_SCREEN,
        hmScreenTransitions,
        weeksAnalyzed,
        cohortDefaults.hm_screens_per_week,
        entries.get(CanonicalStage.HM_SCREEN)?.refs
    );

    const onsites_per_week = buildStageCapacity(
        CanonicalStage.ONSITE,
        onsiteTransitions,
        weeksAnalyzed,
        cohortDefaults.onsites_per_week,
        entries.get(CanonicalStage.ONSITE)?.refs
    );

    const offers_per_week = buildStageCapacity(
        CanonicalStage.OFFER,
        offerTransitions,
        weeksAnalyzed,
        cohortDefaults.offers_per_week,
        entries.get(CanonicalStage.OFFER)?.refs
    );

    // Determine overall confidence
    const confidences = [
        screens_per_week.confidence,
        hm_screens_per_week?.confidence,
        onsites_per_week?.confidence
    ].filter(Boolean) as ConfidenceLevel[];

    const overall_confidence = aggregateConfidences(confidences);

    // Build reasons
    const confidence_reasons = buildRecruiterConfidenceReasons(
        screenTransitions,
        weeksAnalyzed,
        screens_per_week.confidence
    );

    const recruiterName = users?.find(u => u.user_id === recruiterId)?.name;

    return {
        recruiter_id: recruiterId,
        recruiter_name: recruiterName,
        screens_per_week,
        hm_screens_per_week: hmScreenTransitions > 0 ? hm_screens_per_week : undefined,
        onsites_per_week: onsiteTransitions > 0 ? onsites_per_week : undefined,
        offers_per_week: offerTransitions > 0 ? offers_per_week : undefined,
        overall_confidence,
        confidence_reasons,
        date_range: {
            start: dateRange.start,
            end: dateRange.end,
            weeks_analyzed: weeksAnalyzed
        }
    };
}

// ============================================
// HM CAPACITY INFERENCE
// ============================================

function inferHMCapacity(
    hmId: string,
    events: Event[],
    candidates: Candidate[],
    requisitions: Requisition[],
    users: User[] | undefined,
    dateRange: { start: Date; end: Date },
    cohortDefaults: OracleCohortCapacityDefaults,
    stageMapping: StageMappingConfig,
    indexed?: IndexedOwnerSlice
): OracleHMCapacity | null {
    // Get HM's reqs
    const hmReqs = indexed
        ? (indexed.reqIds ?? new Set<string>())
        : new Set(
            requisitions.filter(r => r.hiring_manager_id === hmId).map(r => r.req_id)
        );

    if (hmReqs.size === 0) {
        return null;
    }

    // Filter events to HM's reqs and date range
    const hmEvents = indexed
        ? indexed.windowEvents
        : events.filter(e =>
            hmReqs.has(e.req_id) &&
            e.event_at >= dateRange.start &&
            e.event_at <= dateRange.end
        );

    const weeksAnalyzed = Math.max(1, differenceInWeeks(dateRange.end, dateRange.start));

    // Count HM screen entries (HM interviews), once per candidate
    const hmScreenEntries = collectStageEntriesByStage(hmEvents, stageMapping).get(CanonicalStage.HM_SCREEN);
    const hmScreenTransitions = hmScreenEntries?.count ?? 0;

    // Count feedback events
    const feedbackEvents = hmEvents.filter(e =>
        e.event_type === EventType.FEEDBACK_SUBMITTED &&
        e.actor_user_id === hmId
    );

    // Calculate feedback turnaround if we have data
    let feedback_turnaround_hours;
    if (feedbackEvents.length >= MIN_TRANSITIONS_FOR_THROUGHPUT) {
        // This would require pairing with interview completion events
        // For now, use a proxy based on stage dwell time
        feedback_turnaround_hours = {
            median: cohortDefaults.hm_feedback_hours,
            p75: cohortDefaults.hm_feedback_hours * 1.5,
            n: feedbackEvents.length,
            confidence: feedbackEvents.length >= 15 ? 'HIGH' as ConfidenceLevel :
                feedbackEvents.length >= 5 ? 'MED' as ConfidenceLevel : 'LOW' as ConfidenceLevel
        };
    }

    // Build interviews per week
    const interviews_per_week = buildStageCapacity(
        CanonicalStage.HM_SCREEN,
        hmScreenTransitions,
        weeksAnalyzed,
        cohortDefaults.hm_screens_per_week,
        hmScreenEntries?.refs
    );

    // Determine overall confidence
    const overall_confidence = interviews_per_week.confidence;

    // Build reasons
    const confidence_reasons = buildHMConfidenceReasons(
        hmScreenTransitions,
        weeksAnalyzed,
        overall_confidence
    );

    const hmName = users?.find(u => u.user_id === hmId)?.name;

    return {
        hm_id: hmId,
        hm_name: hmName,
        feedback_turnaround_hours,
        interviews_per_week: hmScreenTransitions > 0 ? interviews_per_week : undefined,
        overall_confidence,
        confidence_reasons,
        date_range: {
            start: dateRange.start,
            end: dateRange.end,
            weeks_analyzed: weeksAnalyzed
        }
    };
}

// ============================================
// COHORT DEFAULTS CALCULATION
// ============================================

function calculateCohortDefaults(
    events: Event[],
    candidates: Candidate[],
    dateRange: { start: Date; end: Date },
    requisitions: Requisition[],
    users: User[],
    stageMapping: StageMappingConfig
): OracleCohortCapacityDefaults {
    const weeksAnalyzed = Math.max(1, differenceInWeeks(dateRange.end, dateRange.start));

    // The cohort is one population: the open reqs of actionable owners, and
    // only the work done on those reqs. Numerator and denominator must be the
    // same cohort — counting every event on every req (a tenant's closed reqs
    // carry years of history) while dividing by today's recruiters inflates
    // per-person throughput by an order of magnitude, which erases the
    // queueing penalty and makes every req look achievable.
    //
    // Event actors are not a headcount either: an ATS records hiring managers,
    // coordinators and interviewers as actors, which inflates the divisor and
    // makes every per-person rate read low.
    const openReqs = getOpenReqs(requisitions);
    const isActionableRecruiter = makeActionableRecruiterFilter(users);
    const isActionableHM = makeActionableHMFilter(users);
    const recruiterIds = new Set<string>();
    const hmIds = new Set<string>();
    const recruiterReqIds = new Set<string>();
    const hmReqIds = new Set<string>();
    for (const r of openReqs) {
        if (r.recruiter_id && isActionableRecruiter(r.recruiter_id)) {
            recruiterIds.add(r.recruiter_id);
            recruiterReqIds.add(r.req_id);
        }
        if (r.hiring_manager_id && isActionableHM(r.hiring_manager_id)) {
            hmIds.add(r.hiring_manager_id);
            hmReqIds.add(r.req_id);
        }
    }
    const recruitersActive = recruiterIds.size;
    const hmsActive = hmIds.size;

    // Count stage entries in the window, on the cohort's reqs only.
    const inWindow = events.filter(e =>
        e.event_at >= dateRange.start && e.event_at <= dateRange.end
    );

    const recruiterEntryCounts = countStageEntriesByStage(
        inWindow.filter(e => recruiterReqIds.has(e.req_id)), stageMapping
    );
    const hmEntryCounts = countStageEntriesByStage(
        inWindow.filter(e => hmReqIds.has(e.req_id)), stageMapping
    );

    const screenCount = recruiterEntryCounts.get(CanonicalStage.SCREEN) ?? 0;
    const onsiteCount = recruiterEntryCounts.get(CanonicalStage.ONSITE) ?? 0;
    const offerCount = recruiterEntryCounts.get(CanonicalStage.OFFER) ?? 0;
    const hmScreenCount = hmEntryCounts.get(CanonicalStage.HM_SCREEN) ?? 0;

    // Calculate per-person per-week rates. With no known headcount there is no
    // defensible divisor, so fall back to the global prior.
    const screens_per_week = screenCount > 0 && recruitersActive > 0 ?
        screenCount / weeksAnalyzed / recruitersActive : ORACLE_GLOBAL_CAPACITY_PRIORS.screens_per_week;

    const hm_screens_per_week = hmScreenCount > 0 && hmsActive > 0 ?
        hmScreenCount / weeksAnalyzed / hmsActive : ORACLE_GLOBAL_CAPACITY_PRIORS.hm_screens_per_week;

    const onsites_per_week = onsiteCount > 0 && recruitersActive > 0 ?
        onsiteCount / weeksAnalyzed / recruitersActive : ORACLE_GLOBAL_CAPACITY_PRIORS.onsites_per_week;

    const offers_per_week = offerCount > 0 && recruitersActive > 0 ?
        offerCount / weeksAnalyzed / recruitersActive : ORACLE_GLOBAL_CAPACITY_PRIORS.offers_per_week;

    // No floors. When a stage was observed, the measured rate is the answer —
    // clamping it up publishes a number the tenant never achieved (a cohort
    // that ran 300 HM screens in 12 weeks across 90 HMs works at about 0.28/wk,
    // and a 0.5 floor would report far more capacity than exists, which hides the
    // bottleneck the page is meant to surface). When a stage was NOT observed,
    // the branches above already return the global prior, so a floor would only
    // ever bite on measured values.
    return {
        screens_per_week,
        hm_screens_per_week,
        onsites_per_week,
        offers_per_week,
        hm_feedback_hours: ORACLE_GLOBAL_CAPACITY_PRIORS.hm_feedback_hours,
        sample_sizes: {
            recruiters: recruitersActive,
            hms: hmsActive,
            weeks: weeksAnalyzed
        }
    };
}

// ============================================
// HELPER FUNCTIONS
// ============================================

/**
 * Count entries into every canonical stage, in one pass.
 *
 * Stage entry comes from ANY event carrying a `to_stage` — an ATS records
 * interviews, offers, hires and rejections as their own event types and never
 * writes a STAGE_CHANGE for OFFER or HIRED, so reading STAGE_CHANGE alone sees
 * an empty offer stage and undercounts every other stage.
 *
 * A candidate counts once per stage: repeat events inside a stage (interview
 * scheduled, interview completed, feedback submitted all carry the stage they
 * happened in) and a later re-entry into the same stage are not new
 * transitions — the throughput question is how many candidates a recruiter
 * moved into the stage.
 */
function countStageEntriesByStage(
    events: Event[],
    stageMapping: StageMappingConfig
): Map<CanonicalStage, number> {
    const counts = new Map<CanonicalStage, number>();
    for (const [stage, entries] of collectStageEntriesByStage(events, stageMapping)) {
        counts.set(stage, entries.count);
    }
    return counts;
}

/** A stage's entries in the window: the count, and a ref for every entry that names a candidate. */
interface StageEntries {
    count: number;
    refs: EvidenceRef[];
}

/**
 * The entries behind `countStageEntriesByStage`, with the candidate and time
 * of each so the count can open its rows. Same rule, one pass: a candidate
 * counts once per stage; a movement with no candidate counts but has no ref.
 */
function collectStageEntriesByStage(
    events: Event[],
    stageMapping: StageMappingConfig
): Map<CanonicalStage, StageEntries> {
    const seenByCandidate = new Map<string, Set<CanonicalStage>>();
    const entries = new Map<CanonicalStage, StageEntries>();

    for (const e of events) {
        const stage = stageEnteredBy(e, stageMapping);
        if (!stage) continue;
        // An event with no candidate still records one movement.
        const key = e.candidate_id || `event:${e.event_id}`;
        let seen = seenByCandidate.get(key);
        if (!seen) { seen = new Set(); seenByCandidate.set(key, seen); }
        if (seen.has(stage)) continue;
        seen.add(stage);
        let list = entries.get(stage);
        if (!list) { list = { count: 0, refs: [] }; entries.set(stage, list); }
        list.count += 1;
        if (e.candidate_id) list.refs.push({ candidateId: e.candidate_id, at: e.event_at, stage });
    }

    return entries;
}

/**
 * Count entries into a single stage (see countStageEntriesByStage).
 */
function countStageTransitions(
    events: Event[],
    targetStage: CanonicalStage,
    stageMapping: StageMappingConfig
): number {
    return countStageEntriesByStage(events, stageMapping).get(targetStage) ?? 0;
}

/**
 * Build a stage capacity with shrinkage toward prior
 */
function buildStageCapacity(
    stage: CanonicalStage,
    transitions: number,
    weeksAnalyzed: number,
    priorThroughput: number,
    /** The entries behind `transitions`, when the caller collected them. */
    transitionRefs?: EvidenceRef[]
): OracleStageCapacity {
    const observedThroughput = transitions / weeksAnalyzed;

    // Apply Bayesian shrinkage.
    // The sample size is the number of observed transitions, not the length of
    // the window. Passing weeksAnalyzed made the prior a fixed share of every
    // answer (a 90-day window is always 12 weeks, so the prior held 4/(12+4) =
    // 25% no matter whether the recruiter ran 2 offers or 200) — the shrinkage
    // then never relaxed for well-observed recruiters and pulled real, HIGH
    // confidence throughput toward a cohort average.
    const shrunkThroughput = shrinkRate(
        observedThroughput,
        priorThroughput,
        transitions,
        MIN_WEEKS_FOR_CAPACITY // prior weight
    );

    // Determine confidence
    let confidence: ConfidenceLevel = 'LOW';
    if (weeksAnalyzed >= CONFIDENCE_THRESHOLDS.HIGH.min_weeks &&
        transitions >= CONFIDENCE_THRESHOLDS.HIGH.min_transitions) {
        confidence = 'HIGH';
    } else if (weeksAnalyzed >= CONFIDENCE_THRESHOLDS.MED.min_weeks &&
        transitions >= CONFIDENCE_THRESHOLDS.MED.min_transitions) {
        confidence = 'MED';
    }

    return {
        stage,
        throughput_per_week: Math.max(0.1, shrunkThroughput),
        n_weeks: weeksAnalyzed,
        n_transitions: transitions,
        ...(transitionRefs ? { transition_refs: transitionRefs } : {}),
        confidence,
        prior_throughput: priorThroughput,
        observed_throughput: observedThroughput
    };
}

/**
 * Build confidence reasons for recruiter
 */
function buildRecruiterConfidenceReasons(
    transitions: number,
    weeksAnalyzed: number,
    confidence: ConfidenceLevel
): OracleCapacityConfidenceReason[] {
    const reasons: OracleCapacityConfidenceReason[] = [];

    if (weeksAnalyzed >= CONFIDENCE_THRESHOLDS.HIGH.min_weeks) {
        reasons.push({
            type: 'sample_size',
            message: `${weeksAnalyzed} weeks of history analyzed`,
            impact: 'positive'
        });
    } else if (weeksAnalyzed >= CONFIDENCE_THRESHOLDS.MED.min_weeks) {
        reasons.push({
            type: 'sample_size',
            message: `${weeksAnalyzed} weeks of history (moderate sample)`,
            impact: 'neutral'
        });
    } else {
        reasons.push({
            type: 'sample_size',
            message: `Only ${weeksAnalyzed} weeks of history (limited)`,
            impact: 'negative'
        });
    }

    if (transitions < MIN_TRANSITIONS_FOR_THROUGHPUT) {
        reasons.push({
            type: 'missing_data',
            message: `Few stage transitions observed (${transitions})`,
            impact: 'negative'
        });
    }

    if (confidence === 'LOW' || confidence === 'INSUFFICIENT') {
        reasons.push({
            type: 'shrinkage',
            message: 'Estimates rely heavily on cohort priors',
            impact: 'negative'
        });
    }

    return reasons;
}

/**
 * Build confidence reasons for HM
 */
function buildHMConfidenceReasons(
    transitions: number,
    weeksAnalyzed: number,
    confidence: ConfidenceLevel
): OracleCapacityConfidenceReason[] {
    const reasons: OracleCapacityConfidenceReason[] = [];

    if (transitions >= CONFIDENCE_THRESHOLDS.HIGH.min_transitions) {
        reasons.push({
            type: 'sample_size',
            message: `${transitions} HM interactions observed`,
            impact: 'positive'
        });
    } else if (transitions >= CONFIDENCE_THRESHOLDS.MED.min_transitions) {
        reasons.push({
            type: 'sample_size',
            message: `${transitions} HM interactions (moderate)`,
            impact: 'neutral'
        });
    } else {
        reasons.push({
            type: 'sample_size',
            message: `Few HM interactions (${transitions})`,
            impact: 'negative'
        });
    }

    return reasons;
}

/**
 * Combine two confidence levels (take the worse)
 */
function combineConfidence(a: ConfidenceLevel, b: ConfidenceLevel): ConfidenceLevel {
    const order: ConfidenceLevel[] = ['INSUFFICIENT', 'LOW', 'MED', 'HIGH'];
    const aIdx = order.indexOf(a);
    const bIdx = order.indexOf(b);
    return order[Math.min(aIdx, bIdx)];
}

/**
 * Aggregate multiple confidence levels
 */
function aggregateConfidences(confidences: ConfidenceLevel[]): ConfidenceLevel {
    if (confidences.length === 0) return 'LOW';
    const order: ConfidenceLevel[] = ['INSUFFICIENT', 'LOW', 'MED', 'HIGH'];
    const minIdx = Math.min(...confidences.map(c => order.indexOf(c)));
    return order[minIdx];
}

// ============================================
// EXPORTS
// ============================================

export {
    calculateCohortDefaults,
    buildStageCapacity,
    countStageTransitions,
    countStageEntriesByStage
};
