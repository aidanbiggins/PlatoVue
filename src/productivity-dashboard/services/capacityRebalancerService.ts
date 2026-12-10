/**
 * Capacity Rebalancer Service
 *
 * ONE CAPACITY MODEL. The lifecycle workload-hours model
 * (`lifecycleWorkloadService.analyzeWorkload`, 40 hrs/week per recruiter) is the
 * single source of truth for "who is over capacity".
 * `computeHoursCapacityVerdict()` below turns it into the one verdict every
 * capacity surface renders. See docs/CAPACITY_MODEL.md.
 *
 * The stage-throughput engine in this file (computeRecruiterUtilization /
 * simulateMoveImpact) is a RANKING engine only: given an hours-overloaded source
 * and an hours-available target it scores which req move buys the most delay
 * reduction. It never decides the verdict — pass `options.hoursLoad` and it can
 * only propose moves between recruiters the hours model already classified.
 *
 * Answers three questions:
 * 1. Who is overloaded vs has slack? (computeHoursCapacityVerdict — hours)
 * 2. Which req moves reduce delay the most? (suggestReassignments — ranking)
 * 3. What is the predicted improvement? (simulateMoveImpact — ranking)
 *
 * Uses global workload (not per-req) for accurate demand assessment.
 * Leverages existing capacity infrastructure: inferCapacity(), computeGlobalDemand(), applyCapacityPenaltyV11()
 */

import { Candidate, Requisition, User, Event, CandidateDisposition, CanonicalStage } from '../types/entities';
import { isOpenReq, makeActionableRecruiterFilter } from './enrichment/selectors';
import {
    ConfidenceLevel,
    getLoadStatus,
    OracleCapacityProfile,
    OraclePipelineByStage,
    OracleCapacityConfidenceReason,
    ORACLE_CAPACITY_LIMITED_STAGES,
    ORACLE_CAPACITY_STAGE_LABELS,
    ORACLE_STAGE_OWNER_MAP,
    CAPACITY_CONSTANTS,
} from '../types/capacityTypes';
import {
    RecruiterUtilizationRow,
    UtilizationResult,
    ReassignmentCandidate,
    ReassignmentSuggestion,
    MoveScore,
    RebalancerOptions,
    RebalancerResult,
    SimulatedMoveImpact,
    StageUtilization,
    REBALANCER_CONSTANTS,
    getHedgeMessage,
    aggregateConfidences,
} from '../types/rebalancerTypes';
import type { StageMappingConfig } from '../types/config';
import type { WorkloadAnalysisResult } from '../types/workloadTypes';
import type { RebalanceRecommendation } from '../types/capacityTypes';
import { inferCapacity, buildCapacityInferenceIndex } from './capacityInferenceService';
import type { CapacityInferenceIndex } from './capacityInferenceService';
import {
    computeGlobalDemand,
    applyCapacityPenaltyV11,
    buildGlobalDemandIndex,
    moveReqInDemandIndex,
} from './capacityPenaltyModel';
import type { GlobalDemandIndex } from './capacityPenaltyModel';
import type { OracleGlobalDemand, OracleCapacityPenaltyResultV11 } from '../types/capacityTypes';
import { DurationDistribution } from './probabilisticEngine';

// ============================================
// HELPERS
// ============================================

/**
 * Convert ID like "emily_watson" to "Emily Watson"
 */
function formatIdAsName(id: string): string {
    return id
        .split('_')
        .map(word => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())
        .join(' ');
}

// ============================================
// CONSTANTS
// ============================================

/**
 * The stages a recruiter is actually the bottleneck for.
 *
 * ORACLE_CAPACITY_LIMITED_STAGES also contains HM_SCREEN, which
 * `computeGlobalDemand` books to the hiring manager (`hm_demand`) and never to
 * `recruiter_demand`. Keeping it in a recruiter's weighted mean added a row
 * that always reads 0 demand against a non-zero capacity, and divided every
 * recruiter's utilization by a weight total of 1.0 when only 0.75 of that
 * weight could ever carry demand — so a recruiter running at 100% displayed 75%.
 */
const RECRUITER_OWNED_CAPACITY_STAGES = ORACLE_CAPACITY_LIMITED_STAGES.filter(
    stage => ORACLE_STAGE_OWNER_MAP[stage] !== 'hm'
);

const DEFAULT_STAGE_DURATIONS: Record<string, DurationDistribution> = {
    [CanonicalStage.SCREEN]: { type: 'lognormal', mu: 1.1, sigma: 0.5 },
    [CanonicalStage.HM_SCREEN]: { type: 'lognormal', mu: 1.4, sigma: 0.5 },
    [CanonicalStage.ONSITE]: { type: 'lognormal', mu: 1.6, sigma: 0.5 },
    [CanonicalStage.OFFER]: { type: 'lognormal', mu: 1.4, sigma: 0.5 }
};

// ============================================
// MAIN FUNCTIONS
// ============================================

// ============================================
// ONE INDEXING PASS PER CALL
// ============================================

/**
 * Everything the throughput engine derives from the full candidate / event /
 * requisition lists that does not depend on which recruiter is asked about:
 * the active candidates and open reqs, the cohort prior, every recruiter's
 * in-window events, and every recruiter's active candidates. Built once per
 * `suggestReassignments` / `computeRecruiterUtilization` call and shared by the
 * utilization table and every simulated move, so cost no longer scales with
 * recruiters x moves x the whole dataset. Outputs are identical to calling
 * `inferCapacity` / `computeGlobalDemand` unindexed.
 */
export interface RebalancerContext {
    activeCandidates: Candidate[];
    openReqs: Requisition[];
    inferenceIndex: CapacityInferenceIndex;
    demandIndex: GlobalDemandIndex;
    /** Move-simulation capacity profiles (no HM), by recruiter. */
    simProfiles: Map<string, OracleCapacityProfile>;
    /** Before / after states already simulated, by recruiter and req. */
    simStates: Map<string, SimState>;
}

interface SimState {
    demand: OracleGlobalDemand;
    penalty: OracleCapacityPenaltyResultV11;
    utilization: number;
}

export function buildRebalancerContext(input: RebalancerInput): RebalancerContext {
    const { candidates, requisitions, events, users, dateRange, stageMapping } = input;
    const activeCandidates = candidates.filter(c =>
        c.disposition === CandidateDisposition.Active || !c.disposition
    );
    const openReqs = requisitions.filter(r => isOpenReq(r));
    return {
        activeCandidates,
        openReqs,
        inferenceIndex: buildCapacityInferenceIndex(
            { dateRange, events, candidates: activeCandidates, requisitions: openReqs, users },
            stageMapping
        ),
        demandIndex: buildGlobalDemandIndex(activeCandidates, openReqs),
        simProfiles: new Map(),
        simStates: new Map()
    };
}

export interface RebalancerInput {
    candidates: Candidate[];
    requisitions: Requisition[];
    events: Event[];
    users: User[];
    dateRange: { start: Date; end: Date };
    /** The org's ATS stage mapping — capacity inference resolves stage entries with it. */
    stageMapping: StageMappingConfig;
}

// ============================================
// THE CAPACITY VERDICT (hours model — single source of truth)
// ============================================

/** One recruiter as the lifecycle workload-hours model sees them. */
export interface HoursCapacityRecruiter {
    recruiterId: string;
    recruiterName: string;
    /** Modelled workload, hrs/week. */
    totalHours: number;
    /** Weekly capacity, hrs/week. */
    capacityHours: number;
}

/**
 * The states a capacity screen can be in, plus "not measurable".
 * - `balanced`      — no recruiter carries more hours than their capacity.
 * - `moves`         — some recruiters are over, others have room: redistribute.
 * - `over_capacity` — the team as a whole is at or over 100%, or nobody has
 *                     room: redistribution cannot fix it, capacity must change.
 * - `unavailable`   — workload hours are not measured for this data. Data truth:
 *                     say so, never borrow another model's verdict.
 */
export type CapacityVerdictKind = 'unavailable' | 'balanced' | 'moves' | 'over_capacity';

export interface HoursCapacityVerdict {
    kind: CapacityVerdictKind;
    /** Recruiters the hours model measured. */
    recruiterCount: number;
    totalWorkloadHours: number;
    totalCapacityHours: number;
    /** totalWorkloadHours / totalCapacityHours (0 when capacity is 0). */
    teamUtilization: number;
    /** Capacity beyond current workload, hrs/week. 0 when the team is over. */
    spareHours: number;
    /** Workload beyond capacity, hrs/week. 0 when the team is under. */
    overageHours: number;
    /** Per-recruiter weekly capacity used by the model (config), hrs/week. */
    weeklyCapacityHours: number;
    /**
     * Headcount the current hours imply at the model's weekly capacity.
     * `null` when hours are not measurable — never a candidate count divided by
     * an invented constant.
     */
    impliedHeadcount: number | null;
    overloaded: HoursCapacityRecruiter[];
    available: HoursCapacityRecruiter[];
}

const UNAVAILABLE_VERDICT: HoursCapacityVerdict = {
    kind: 'unavailable',
    recruiterCount: 0,
    totalWorkloadHours: 0,
    totalCapacityHours: 0,
    teamUtilization: 0,
    spareHours: 0,
    overageHours: 0,
    weeklyCapacityHours: 0,
    impliedHeadcount: null,
    overloaded: [],
    available: []
};

/**
 * The one capacity verdict. Every capacity surface — the Capacity tab, the
 * Rebalancer tiles, its table and its Suggested Moves panel — reads this, so no
 * two of them can disagree about whether the team is over capacity.
 *
 * Rules (hours only, no throughput input):
 * - nobody over their own capacity                       -> `balanced`
 * - someone over, team < 100%, someone else has room     -> `moves`
 * - someone over, and team >= 100% or nobody has room    -> `over_capacity`
 */
export function computeHoursCapacityVerdict(
    analysis: WorkloadAnalysisResult | null | undefined
): HoursCapacityVerdict {
    const summaries = analysis?.recruiterSummaries ?? [];
    if (!analysis || analysis.blocked || !analysis.teamSummary || summaries.length === 0) {
        return UNAVAILABLE_VERDICT;
    }

    const toRecruiter = (r: (typeof summaries)[number]): HoursCapacityRecruiter => ({
        recruiterId: r.recruiterId,
        recruiterName: r.recruiterName,
        totalHours: r.totalHours,
        capacityHours: r.capacityHours
    });

    const overloaded = summaries.filter(r => r.totalHours > r.capacityHours).map(toRecruiter);
    const available = summaries.filter(r => r.totalHours < r.capacityHours).map(toRecruiter);

    const totalWorkloadHours = analysis.teamSummary.totalWorkloadHours;
    const totalCapacityHours = analysis.teamSummary.totalCapacityHours;
    const teamUtilization = totalCapacityHours > 0 ? totalWorkloadHours / totalCapacityHours : 0;
    const weeklyCapacityHours = analysis.config.weeklyCapacityHours;

    const kind: CapacityVerdictKind =
        overloaded.length === 0
            ? 'balanced'
            : teamUtilization >= 1 || available.length === 0
                ? 'over_capacity'
                : 'moves';

    return {
        kind,
        recruiterCount: summaries.length,
        totalWorkloadHours,
        totalCapacityHours,
        teamUtilization,
        spareHours: Math.max(0, totalCapacityHours - totalWorkloadHours),
        overageHours: Math.max(0, totalWorkloadHours - totalCapacityHours),
        weeklyCapacityHours,
        impliedHeadcount:
            weeklyCapacityHours > 0 ? Math.ceil(totalWorkloadHours / weeklyCapacityHours) : null,
        overloaded,
        available
    };
}

/**
 * Compute utilization for all recruiters
 *
 * @returns Utilization table with all recruiters and their load status
 */
export function computeRecruiterUtilization(
    input: RebalancerInput,
    /** Shared indexes from `buildRebalancerContext(input)`; built here when omitted. */
    ctx: RebalancerContext = buildRebalancerContext(input)
): UtilizationResult {
    const { users, dateRange, events, stageMapping } = input;

    // Active candidates and open reqs
    const { activeCandidates, openReqs } = ctx;

    // Calculate recruiter_id coverage
    const reqsWithRecruiter = openReqs.filter(r => r.recruiter_id);
    const recruiterIdCoverage = openReqs.length > 0
        ? reqsWithRecruiter.length / openReqs.length
        : 0;

    // Group reqs by recruiter. Departed / disabled users and the ATS
    // "unknown recruiter" placeholder are neither sources nor targets of a move.
    const isActionable = makeActionableRecruiterFilter(users);
    const recruiterReqs = new Map<string, Requisition[]>();
    for (const req of openReqs) {
        if (!isActionable(req.recruiter_id)) continue;
        const existing = recruiterReqs.get(req.recruiter_id) || [];
        existing.push(req);
        recruiterReqs.set(req.recruiter_id, existing);
    }

    const rows: RecruiterUtilizationRow[] = [];
    const capacityProfiles = new Map<string, OracleCapacityProfile>();

    // Process each recruiter
    for (const [recruiterId, reqs] of recruiterReqs) {
        const reqIds = reqs.map(r => r.req_id);

        // Infer capacity for this recruiter
        const capacityProfile = inferCapacity({
            reqId: reqIds[0],
            recruiterId,
            hmId: reqs[0].hiring_manager_id ?? '',
            dateRange,
            events,
            candidates: activeCandidates,
            // Same cohort as the cohort prior it is shrunk toward: today's open
            // reqs. Measuring a recruiter's throughput across every req they
            // ever owned (a tenant carries years of closed reqs) while the
            // prior is computed over open reqs only made the observation and
            // the prior two different populations — org-wide that ratio is
            // ~2.5x at OFFER, so the published rate overstated real capacity.
            requisitions: openReqs,
            users
        }, stageMapping, ctx.inferenceIndex);
        capacityProfiles.set(recruiterId, capacityProfile);

        // Compute global demand for this recruiter
        const globalDemand = computeGlobalDemand({
            selectedReqId: reqIds[0],
            recruiterId,
            hmId: null,
            allCandidates: activeCandidates,
            allRequisitions: openReqs,
            users
        }, ctx.demandIndex);

        // Compute stage-level utilization
        const stageUtilization: StageUtilization[] = [];
        let weightedUtilSum = 0;
        let weightSum = 0;
        let totalDemand = 0;
        let totalCapacity = 0;

        for (const stage of RECRUITER_OWNED_CAPACITY_STAGES) {
            const demand = globalDemand.recruiter_demand[stage] || 0;
            const capacity = getCapacityForStage(stage, capacityProfile);
            const utilization = demand / Math.max(capacity, REBALANCER_CONSTANTS.EPSILON);

            const weight = REBALANCER_CONSTANTS.STAGE_WEIGHTS[stage] || 0;
            weightedUtilSum += utilization * weight;
            weightSum += weight;

            totalDemand += demand;
            totalCapacity += capacity;

            stageUtilization.push({
                stage,
                stageName: ORACLE_CAPACITY_STAGE_LABELS[stage] || stage,
                demand,
                candidateIds: globalDemand.recruiter_demand_candidate_ids?.[stage] ?? [],
                capacity,
                utilization,
                confidence: capacityProfile.overall_confidence
            });
        }

        const overallUtilization = weightSum > 0 ? weightedUtilSum / weightSum : 0;
        const status = getLoadStatus(overallUtilization);

        // Build confidence reasons
        const confidenceReasons = buildConfidenceReasons(
            recruiterId,
            capacityProfile,
            recruiterIdCoverage
        );
        const confidence = computeUtilizationConfidence(
            recruiterId,
            capacityProfile,
            recruiterIdCoverage
        );

        // Get recruiter name - use || to also catch empty strings, and format ID as name fallback
        const recruiterUser = users.find(u => u.user_id === recruiterId);
        const recruiterName = recruiterUser?.name || formatIdAsName(recruiterId);

        rows.push({
            recruiterId,
            recruiterName,
            reqCount: reqs.length,
            totalDemand,
            totalCapacity,
            utilization: overallUtilization,
            status,
            stageUtilization,
            confidence,
            confidenceReasons,
            capacityProfile
        });
    }

    // Sort by utilization (descending)
    rows.sort((a, b) => b.utilization - a.utilization);

    // Compute summary
    const summary = {
        totalDemand: rows.reduce((sum, r) => sum + r.totalDemand, 0),
        totalCapacity: rows.reduce((sum, r) => sum + r.totalCapacity, 0),
        overallUtilization: rows.length > 0
            ? rows.reduce((sum, r) => sum + r.utilization, 0) / rows.length
            : 0,
        overallStatus: getLoadStatus(
            rows.length > 0 ? rows.reduce((sum, r) => sum + r.utilization, 0) / rows.length : 0
        ),
        criticalCount: rows.filter(r => r.status === 'critical').length,
        overloadedCount: rows.filter(r => r.status === 'overloaded').length,
        availableCount: rows.filter(r => r.status === 'available').length,
        underutilizedCount: rows.filter(r => r.status === 'underutilized').length
    };

    // Overall confidence
    const rowConfidences = rows.map(r => r.confidence);
    const confidence = rowConfidences.length > 0
        ? aggregateConfidences(rowConfidences)
        : 'LOW';

    const confidenceReasons: OracleCapacityConfidenceReason[] = [];
    if (recruiterIdCoverage < REBALANCER_CONSTANTS.MIN_RECRUITER_ID_COVERAGE) {
        confidenceReasons.push({
            type: 'missing_data',
            message: `Only ${Math.round(recruiterIdCoverage * 100)}% of reqs have recruiter_id`,
            impact: 'negative'
        });
    }

    return {
        rows,
        summary,
        dataQuality: {
            recruiterIdCoverage,
            reqsWithoutRecruiter: openReqs.length - reqsWithRecruiter.length,
            totalReqs: openReqs.length
        },
        confidence,
        confidenceReasons,
        hedgeMessage: getHedgeMessage(confidence)
    };
}

/**
 * Options for the move ranker.
 *
 * `hoursLoad` carries the hours model's verdict. Supply it and this engine can
 * only ever rank moves from a recruiter the hours model called overloaded to
 * one it said has room, so the suggestions can never contradict the verdict the
 * tiles and the table show.
 */
export interface RebalancerRankingOptions extends RebalancerOptions {
    hoursLoad?: {
        overloaded: HoursCapacityRecruiter[];
        available: HoursCapacityRecruiter[];
    };
}

/**
 * Suggest reassignments to rebalance workload
 *
 * @returns Ranked list of suggested req moves
 */
export function suggestReassignments(
    input: RebalancerInput,
    options: RebalancerRankingOptions = {}
): RebalancerResult {
    const { maxSuggestions = REBALANCER_CONSTANTS.DEFAULT_MAX_SUGGESTIONS } = options;

    // Index the data once; the table and every simulated move share it
    const ctx = buildRebalancerContext(input);

    // First compute utilization
    const utilizationResult = computeRecruiterUtilization(input, ctx);

    // Check if we have enough data
    if (utilizationResult.dataQuality.recruiterIdCoverage < REBALANCER_CONSTANTS.MIN_RECRUITER_ID_COVERAGE) {
        return {
            utilizationResult,
            suggestions: [],
            hasSuggestions: false,
            isBalanced: false,
            confidence: 'LOW',
            hedgeMessage: `Limited data: Only ${Math.round(utilizationResult.dataQuality.recruiterIdCoverage * 100)}% of reqs have recruiter_id assigned`
        };
    }

    // Identify overloaded and available recruiters.
    //
    // When the caller passes `hoursLoad` (the lifecycle workload-hours model),
    // those sets ARE the answer and this engine only ranks moves inside them.
    // Without it the throughput statuses are used, which is the legacy
    // standalone behaviour — but then this engine's verdict is its own and no
    // capacity surface should render it (see the module header).
    const hoursLoad = options.hoursLoad;
    const overloaded = hoursLoad
        ? rowsForRecruiters(hoursLoad.overloaded, utilizationResult.rows)
        : utilizationResult.rows.filter(r =>
            r.status === 'critical' || r.status === 'overloaded'
        );
    const available = hoursLoad
        ? rowsForRecruiters(hoursLoad.available, utilizationResult.rows)
        : utilizationResult.rows.filter(r =>
            r.status === 'available' || r.status === 'underutilized' || r.status === 'balanced'
        );

    // If no overloaded recruiters, we're balanced
    if (overloaded.length === 0) {
        return {
            utilizationResult,
            suggestions: [],
            hasSuggestions: false,
            isBalanced: true,
            confidence: utilizationResult.confidence,
            hedgeMessage: 'All recruiters are operating within capacity'
        };
    }

    // If no available targets, can't suggest moves
    if (available.length === 0) {
        return {
            utilizationResult,
            suggestions: [],
            hasSuggestions: false,
            isBalanced: false,
            confidence: utilizationResult.confidence,
            hedgeMessage: 'All recruiters are at or above capacity - no rebalancing targets available'
        };
    }

    // Generate move options
    const moveOptions = generateMoveOptions(
        overloaded,
        available,
        input.requisitions,
        input.candidates,
        ctx
    );

    // Score each move
    const scoredMoves = moveOptions.map(move =>
        scoreMove(move, input, utilizationResult, ctx)
    );

    // Filter and rank
    const rankedMoves = scoredMoves
        .filter(m => m.score > 0)
        .sort((a, b) => b.score - a.score)
        .slice(0, maxSuggestions);

    // Convert to suggestions
    const suggestions: ReassignmentSuggestion[] = rankedMoves.map((scored, index) => ({
        rank: index + 1,
        reqId: scored.move.reqId,
        reqTitle: scored.move.reqTitle,
        fromRecruiterId: scored.move.fromRecruiterId,
        fromRecruiterName: scored.move.fromRecruiterName,
        toRecruiterId: scored.move.toRecruiterId,
        toRecruiterName: scored.move.toRecruiterName,
        rationale: buildRationale(scored),
        estimatedImpact: {
            delayReductionDays: scored.expectedDelayReduction,
            sourceUtilizationBefore: scored.beforeState.sourceUtilization,
            sourceUtilizationAfter: scored.afterState.sourceUtilization,
            targetUtilizationBefore: scored.beforeState.targetUtilization,
            targetUtilizationAfter: scored.afterState.targetUtilization
        },
        confidence: scored.confidence,
        hedgeMessage: scored.hedgeMessage,
        reqDemand: scored.move.reqDemand
    }));

    const overallConfidence = suggestions.length > 0
        ? aggregateConfidences(suggestions.map(s => s.confidence))
        : utilizationResult.confidence;

    return {
        utilizationResult,
        suggestions,
        hasSuggestions: suggestions.length > 0,
        isBalanced: false,
        confidence: overallConfidence,
        hedgeMessage: getHedgeMessage(overallConfidence)
    };
}

// ============================================
// THE ONE MOVE ENGINE (shared by Capacity and the Rebalancer)
// ============================================

/** The inputs the move ranker needs, from the loaded data store. */
export function buildRebalancerInput(
    data: {
        candidates: Candidate[];
        requisitions: Requisition[];
        events: Event[];
        users: User[];
        stageMapping: StageMappingConfig;
    },
    now: Date = new Date()
): RebalancerInput | null {
    if (!data.requisitions.length) return null;
    return {
        candidates: data.candidates,
        requisitions: data.requisitions,
        events: data.events,
        users: data.users,
        dateRange: { start: new Date(now.getTime() - 90 * 24 * 60 * 60 * 1000), end: now },
        stageMapping: data.stageMapping
    };
}

/**
 * The one answer to "which reqs should move?". Capacity and the Rebalancer both
 * call this: hours model -> verdict -> ranked moves. Outside the `moves` state
 * the ranker is handed nothing to rank (an empty overloaded set makes it return
 * early), and `suggestions` is [] by construction.
 */
export function planRebalanceMoves(
    analysis: WorkloadAnalysisResult | null | undefined,
    input: RebalancerInput | null,
    /**
     * The Rebalancer page also reads the ranker's utilization pass (data
     * coverage, confidence) outside the `moves` state. Capacity does not, so it
     * passes false and skips that whole-dataset pass unless there is ranking to do.
     */
    runOutsideMoves: boolean = true
): { verdict: HoursCapacityVerdict; result: RebalancerResult | null; suggestions: ReassignmentSuggestion[] } {
    const verdict = computeHoursCapacityVerdict(analysis);
    if (!input || (!runOutsideMoves && verdict.kind !== 'moves')) return { verdict, result: null, suggestions: [] };
    const hoursLoad = verdict.kind === 'moves'
        ? { overloaded: verdict.overloaded, available: verdict.available }
        : { overloaded: [], available: [] };
    const result = suggestReassignments(input, { hoursLoad });
    return { verdict, result, suggestions: verdict.kind === 'moves' ? result.suggestions : [] };
}

/**
 * A ranked move in the shape the decision workflow stores (accept / reject /
 * defer, CSV, meeting pack, follow-through). The numbers come from the hours
 * model, the same ones the Capacity table shows: each recruiter's utilization
 * and the req's own weekly hours. The ranker's throughput figures stay on the
 * Rebalancer's move cards and detail drawer.
 */
export function suggestionToRecommendation(
    suggestion: ReassignmentSuggestion,
    analysis: WorkloadAnalysisResult
): RebalanceRecommendation {
    const summaryOf = (id: string) => analysis.recruiterSummaries.find(r => r.recruiterId === id);
    const reqHours = analysis.reqBreakdowns.find(b => b.reqId === suggestion.reqId)?.totalHours ?? 0;
    const fromUtilization = summaryOf(suggestion.fromRecruiterId)?.utilization ?? 0;
    const toUtilization = summaryOf(suggestion.toRecruiterId)?.utilization ?? 0;
    return {
        reqId: suggestion.reqId,
        reqTitle: suggestion.reqTitle,
        fromRecruiterId: suggestion.fromRecruiterId,
        fromRecruiterName: suggestion.fromRecruiterName,
        fromUtilization,
        toRecruiterId: suggestion.toRecruiterId,
        toRecruiterName: suggestion.toRecruiterName,
        toUtilization,
        // The ranker's own sentence quotes throughput percentages; this card's
        // chips are hours, so the sentence says the same hours.
        rationale: `${suggestion.fromRecruiterName} is at ${Math.round(fromUtilization * 100)}% capacity. ` +
            `${suggestion.toRecruiterName} has availability at ${Math.round(toUtilization * 100)}%.`,
        fitScoreImprovement: null,
        demandImpact: reqHours,
        rank: suggestion.rank
    };
}

/**
 * Simulate the impact of a specific move
 *
 * @returns Detailed before/after impact analysis
 */
export function simulateMoveImpact(
    move: ReassignmentCandidate,
    input: RebalancerInput,
    /** Shared indexes from `buildRebalancerContext(input)`; built here when omitted. */
    ctx: RebalancerContext = buildRebalancerContext(input)
): SimulatedMoveImpact {
    const { users, events, dateRange } = input;
    const { activeCandidates, openReqs } = ctx;

    // A recruiter's capacity does not depend on the move (HM unknown here).
    const profileFor = (recruiterId: string): OracleCapacityProfile => {
        let profile = ctx.simProfiles.get(recruiterId);
        if (!profile) {
            profile = inferCapacity({
                reqId: move.reqId,
                recruiterId,
                hmId: '',
                dateRange,
                events,
                candidates: activeCandidates,
                requisitions: openReqs,
                users
            }, input.stageMapping, ctx.inferenceIndex);
            ctx.simProfiles.set(recruiterId, profile);
        }
        return profile;
    };
    const stateFor = (
        kind: 'before' | 'after',
        recruiterId: string,
        getIndex: () => GlobalDemandIndex
    ): SimState => {
        // A recruiter's state for a req (before, or after the req lands on / leaves
        // them) does not depend on the other side of the move, so it is shared by
        // every move of that req.
        const key = `${kind}\u0000${recruiterId}\u0000${move.reqId}`;
        const cached = ctx.simStates.get(key);
        if (cached) return cached;
        const profile = profileFor(recruiterId);
        const demand = computeGlobalDemand({
            selectedReqId: move.reqId,
            recruiterId,
            hmId: null,
            allCandidates: activeCandidates,
            allRequisitions: openReqs,
            users
        }, getIndex());
        const state: SimState = {
            demand,
            penalty: applyCapacityPenaltyV11(DEFAULT_STAGE_DURATIONS, demand, profile),
            utilization: computeOverallUtilization(demand.recruiter_demand, profile)
        };
        ctx.simStates.set(key, state);
        return state;
    };

    // BEFORE state - Source and target recruiters
    const sourceProfile = profileFor(move.fromRecruiterId);
    const targetProfile = profileFor(move.toRecruiterId);
    const beforeSource = stateFor('before', move.fromRecruiterId, () => ctx.demandIndex);
    const beforeTarget = stateFor('before', move.toRecruiterId, () => ctx.demandIndex);
    const beforeSourceDemand = beforeSource.demand;
    const beforeTargetDemand = beforeTarget.demand;
    const beforeSourcePenalty = beforeSource.penalty;
    const beforeTargetPenalty = beforeTarget.penalty;
    const beforeSourceUtilization = beforeSource.utilization;
    const beforeTargetUtilization = beforeTarget.utilization;

    // AFTER state - the req moved from source to target
    let afterIndex: GlobalDemandIndex | undefined;
    const getAfterIndex = () => afterIndex ??=
        moveReqInDemandIndex(ctx.demandIndex, move.reqId, move.fromRecruiterId, move.toRecruiterId);
    const afterSource = stateFor('after', move.fromRecruiterId, getAfterIndex);
    const afterTarget = stateFor('after', move.toRecruiterId, getAfterIndex);
    const afterSourceDemand = afterSource.demand;
    const afterTargetDemand = afterTarget.demand;
    const afterSourcePenalty = afterSource.penalty;
    const afterTargetPenalty = afterTarget.penalty;
    const afterSourceUtilization = afterSource.utilization;
    const afterTargetUtilization = afterTarget.utilization;

    // Calculate deltas
    const sourceDelayReduction = beforeSourcePenalty.total_queue_delay_days - afterSourcePenalty.total_queue_delay_days;
    const targetDelayIncrease = afterTargetPenalty.total_queue_delay_days - beforeTargetPenalty.total_queue_delay_days;
    const netDelayReduction = sourceDelayReduction - targetDelayIncrease;

    const minConfidence = aggregateConfidences([
        sourceProfile.overall_confidence,
        targetProfile.overall_confidence,
        beforeSourceDemand.confidence,
        beforeTargetDemand.confidence
    ]);

    return {
        move,
        beforeSource: {
            utilization: beforeSourceUtilization,
            queueDelayDays: beforeSourcePenalty.total_queue_delay_days,
            status: getLoadStatus(beforeSourceUtilization),
            demandByStage: beforeSourceDemand.recruiter_demand
        },
        afterSource: {
            utilization: afterSourceUtilization,
            queueDelayDays: afterSourcePenalty.total_queue_delay_days,
            status: getLoadStatus(afterSourceUtilization),
            demandByStage: afterSourceDemand.recruiter_demand
        },
        beforeTarget: {
            utilization: beforeTargetUtilization,
            queueDelayDays: beforeTargetPenalty.total_queue_delay_days,
            status: getLoadStatus(beforeTargetUtilization),
            demandByStage: beforeTargetDemand.recruiter_demand
        },
        afterTarget: {
            utilization: afterTargetUtilization,
            queueDelayDays: afterTargetPenalty.total_queue_delay_days,
            status: getLoadStatus(afterTargetUtilization),
            demandByStage: afterTargetDemand.recruiter_demand
        },
        netImpact: {
            delayReductionDays: netDelayReduction,
            sourceReliefPercent: (beforeSourceUtilization - afterSourceUtilization) * 100,
            targetImpactPercent: (afterTargetUtilization - beforeTargetUtilization) * 100
        },
        confidence: minConfidence,
        hedgeMessage: getHedgeMessage(minConfidence)
    };
}

// ============================================
// HELPER FUNCTIONS
// ============================================

/**
 * Resolve hours-model recruiters to the throughput rows the move ranker needs.
 *
 * The two models cover the same population (open reqs, actionable recruiters),
 * but a recruiter with no active candidates has hours and no throughput row.
 * They still own reqs worth moving, so synthesize a zero row rather than
 * silently dropping them.
 */
function rowsForRecruiters(
    recruiters: HoursCapacityRecruiter[],
    throughputRows: RecruiterUtilizationRow[]
): RecruiterUtilizationRow[] {
    const byId = new Map(throughputRows.map(r => [r.recruiterId, r]));
    return recruiters.map(r => {
        const existing = byId.get(r.recruiterId);
        if (existing) return existing;
        return {
            recruiterId: r.recruiterId,
            recruiterName: r.recruiterName,
            reqCount: 0,
            totalDemand: 0,
            totalCapacity: 0,
            utilization: 0,
            status: 'underutilized' as const,
            stageUtilization: [],
            confidence: 'LOW' as const,
            confidenceReasons: [],
            capacityProfile: null
        };
    });
}

/**
 * Generate all possible move options
 */
function generateMoveOptions(
    overloadedRecruiters: RecruiterUtilizationRow[],
    availableRecruiters: RecruiterUtilizationRow[],
    requisitions: Requisition[],
    candidates: Candidate[],
    ctx: RebalancerContext
): ReassignmentCandidate[] {
    const options: ReassignmentCandidate[] = [];

    for (const source of overloadedRecruiters) {
        // Get reqs owned by this overloaded recruiter
        const sourceReqs = source.recruiterId
            ? (ctx.demandIndex.recruiterReqs.get(source.recruiterId) ?? [])
            : requisitions.filter(r => r.recruiter_id === source.recruiterId && isOpenReq(r));

        for (const req of sourceReqs) {
            // Count pipeline for this req
            const reqCandidates = ctx.demandIndex.candidatesByReq.get(req.req_id) ?? [];

            // Skip reqs with no active candidates (no demand to move)
            if (reqCandidates.length === 0) continue;

            // Never hand off a req mid-offer (owner, 2026-10-17): an offer out or
            // a candidate at Final is the riskiest moment to change recruiters.
            if (reqCandidates.some(c => c.current_stage === CanonicalStage.OFFER || c.current_stage === CanonicalStage.FINAL)) continue;

            // Compute demand by stage
            const reqDemand: OraclePipelineByStage = {};
            for (const c of reqCandidates) {
                if (c.current_stage) {
                    reqDemand[c.current_stage] = (reqDemand[c.current_stage] || 0) + 1;
                }
            }

            // Find suitable targets
            for (const target of availableRecruiters) {
                // Skip same recruiter
                if (target.recruiterId === source.recruiterId) continue;

                options.push({
                    reqId: req.req_id,
                    reqTitle: req.req_title ?? `Req ${req.req_id}`,
                    fromRecruiterId: source.recruiterId,
                    fromRecruiterName: source.recruiterName,
                    toRecruiterId: target.recruiterId,
                    toRecruiterName: target.recruiterName,
                    reqDemand,
                    totalCandidates: reqCandidates.length
                });
            }
        }
    }

    return options;
}

/**
 * Score a potential move
 */
function scoreMove(
    move: ReassignmentCandidate,
    input: RebalancerInput,
    utilizationResult: UtilizationResult,
    ctx: RebalancerContext
): MoveScore {
    const impact = simulateMoveImpact(move, input, ctx);

    // Check constraint: target should not become overloaded
    const violatesConstraint = impact.afterTarget.utilization > CAPACITY_CONSTANTS.MAX_DEST_UTILIZATION_AFTER_MOVE;

    // Score = expected_delay_reduction - transfer_cost_penalty
    const score = violatesConstraint
        ? -1000
        : (impact.netImpact.delayReductionDays - REBALANCER_CONSTANTS.TRANSFER_COST_DAYS);

    return {
        move,
        score,
        beforeState: {
            sourceUtilization: impact.beforeSource.utilization,
            sourceQueueDelay: impact.beforeSource.queueDelayDays,
            targetUtilization: impact.beforeTarget.utilization,
            targetQueueDelay: impact.beforeTarget.queueDelayDays
        },
        afterState: {
            sourceUtilization: impact.afterSource.utilization,
            sourceQueueDelay: impact.afterSource.queueDelayDays,
            targetUtilization: impact.afterTarget.utilization,
            targetQueueDelay: impact.afterTarget.queueDelayDays
        },
        expectedDelayReduction: impact.netImpact.delayReductionDays,
        utilizationBalanceImprovement: Math.abs(impact.beforeSource.utilization - impact.beforeTarget.utilization) -
            Math.abs(impact.afterSource.utilization - impact.afterTarget.utilization),
        confidence: impact.confidence,
        hedgeMessage: impact.hedgeMessage
    };
}

/**
 * Build human-readable rationale for a move
 */
function buildRationale(scored: MoveScore): string {
    const parts: string[] = [];

    // Source relief
    const sourceRelief = scored.beforeState.sourceUtilization - scored.afterState.sourceUtilization;
    parts.push(`Reduces ${scored.move.fromRecruiterName}'s load by ${Math.round(sourceRelief * 100)}%`);

    // Target has capacity
    parts.push(`${scored.move.toRecruiterName} has capacity (${Math.round(scored.afterState.targetUtilization * 100)}% after)`);

    // Delay improvement
    if (scored.expectedDelayReduction > 0) {
        parts.push(`Expected ~${scored.expectedDelayReduction.toFixed(1)}d faster time-to-hire`);
    }

    return parts.join('. ') + '.';
}

/**
 * Get capacity for a stage from profile
 */
function getCapacityForStage(stage: CanonicalStage, profile: OracleCapacityProfile): number {
    const recruiter = profile.recruiter;
    const defaults = profile.cohort_defaults;

    switch (stage) {
        case CanonicalStage.SCREEN:
            return recruiter?.screens_per_week.throughput_per_week ?? defaults.screens_per_week;
        case CanonicalStage.HM_SCREEN:
            return recruiter?.hm_screens_per_week?.throughput_per_week ?? defaults.hm_screens_per_week;
        case CanonicalStage.ONSITE:
            return recruiter?.onsites_per_week?.throughput_per_week ?? defaults.onsites_per_week;
        case CanonicalStage.OFFER:
            return recruiter?.offers_per_week?.throughput_per_week ?? defaults.offers_per_week;
        default:
            return defaults.screens_per_week;
    }
}

/**
 * Compute overall utilization from demand and capacity
 */
function computeOverallUtilization(
    demand: OraclePipelineByStage,
    profile: OracleCapacityProfile
): number {
    let weightedSum = 0;
    let weightSum = 0;

    // Same recruiter-owned cohort as computeRecruiterUtilization — the before /
    // after numbers a move is judged on must be on the same scale as the table.
    for (const stage of RECRUITER_OWNED_CAPACITY_STAGES) {
        const d = demand[stage] || 0;
        const c = getCapacityForStage(stage, profile);
        const util = d / Math.max(c, REBALANCER_CONSTANTS.EPSILON);

        const weight = REBALANCER_CONSTANTS.STAGE_WEIGHTS[stage] || 0;
        weightedSum += util * weight;
        weightSum += weight;
    }

    return weightSum > 0 ? weightedSum / weightSum : 0;
}

/**
 * Compute utilization confidence
 */
function computeUtilizationConfidence(
    recruiterId: string | null,
    capacityProfile: OracleCapacityProfile,
    recruiterIdCoverage: number
): ConfidenceLevel {
    // Rule 1: recruiter_id must be present
    if (!recruiterId) {
        return 'INSUFFICIENT';
    }

    // Rule 2: Check capacity inference quality
    const recruiterCapacity = capacityProfile.recruiter;
    if (!recruiterCapacity || capacityProfile.used_cohort_fallback) {
        return 'LOW';
    }

    // Rule 3: Check n_transitions
    const minTransitions = Math.min(
        recruiterCapacity.screens_per_week.n_transitions,
        recruiterCapacity.onsites_per_week?.n_transitions ?? 0,
        recruiterCapacity.offers_per_week?.n_transitions ?? 0
    );

    if (minTransitions >= 15) {
        return 'HIGH';
    } else if (minTransitions >= 5) {
        return 'MED';
    } else {
        return 'LOW';
    }
}

/**
 * Build confidence reasons
 */
function buildConfidenceReasons(
    recruiterId: string | null,
    capacityProfile: OracleCapacityProfile,
    recruiterIdCoverage: number
): OracleCapacityConfidenceReason[] {
    const reasons: OracleCapacityConfidenceReason[] = [];

    if (!recruiterId) {
        reasons.push({
            type: 'missing_data',
            message: 'No recruiter_id',
            impact: 'negative'
        });
        return reasons;
    }

    const recruiterCapacity = capacityProfile.recruiter;
    if (!recruiterCapacity || capacityProfile.used_cohort_fallback) {
        reasons.push({
            type: 'sample_size',
            message: 'Using cohort defaults for capacity',
            impact: 'neutral'
        });
    }

    if (recruiterCapacity) {
        const minTransitions = Math.min(
            recruiterCapacity.screens_per_week.n_transitions,
            recruiterCapacity.onsites_per_week?.n_transitions ?? 0,
            recruiterCapacity.offers_per_week?.n_transitions ?? 0
        );

        if (minTransitions >= 15) {
            reasons.push({
                type: 'sample_size',
                message: 'Good sample size',
                impact: 'positive'
            });
        } else if (minTransitions >= 5) {
            reasons.push({
                type: 'sample_size',
                message: 'Moderate sample size',
                impact: 'neutral'
            });
        } else {
            reasons.push({
                type: 'sample_size',
                message: 'Limited sample size',
                impact: 'negative'
            });
        }
    }

    if (recruiterIdCoverage < 0.5) {
        reasons.push({
            type: 'missing_data',
            message: `Only ${Math.round(recruiterIdCoverage * 100)}% of reqs have recruiter_id`,
            impact: 'negative'
        });
    }

    return reasons;
}
