/**
 * Lifecycle-Based Workload Calculator
 *
 * Calculates recruiter workload based on the recruiting lifecycle:
 * - Build phase: Front-loaded effort to fill pipelines (sourcing, screens)
 * - Run phase: Execution and coordination (scheduling, debriefs, offers)
 *
 * Output is in HOURS, not abstract points.
 */

import { Requisition, Candidate, User, CanonicalStage, CandidateDisposition } from '../types/entities';
import { isOpenReq, makeActionableRecruiterFilter } from './enrichment/selectors';
import {
  WorkloadConfig,
  DEFAULT_WORKLOAD_CONFIG,
  ReqWorkloadBreakdown,
  RecruiterWorkloadSummary,
  TeamWorkloadSummary,
  WorkloadAnalysisResult,
  WorkloadBottleneck,
  WorkloadConfidence,
  WorkloadProvenance,
  ProvenanceStep,
  ProvenanceSource,
  WorkloadOverrideMap,
  WorkloadOverride,
  SeniorityLevel,
  LocationType,
  MarketCompetitiveness,
  HMQualityLevel,
  HMWorkloadMetrics,
  LoopComplexity,
  getWorkloadStatus,
  RecruiterScreenLoad,
} from '../types/workloadTypes';
import type { ScreenLoadObservations } from './screenLoad';
import { interviewMinutes, lengthBasisText } from './interviewLength';
import {
  getFieldOverride,
  asSeniorityLevel,
  asLocationType,
  asMarketCompetitiveness,
  asHMQualityLevel,
  asLoopComplexity,
} from './overrideService';

// ===== MAIN ENTRY POINT =====

export function analyzeWorkload(
  requisitions: Requisition[],
  candidates: Candidate[],
  users: User[],
  hmMetrics: Map<string, HMWorkloadMetrics>,
  config: WorkloadConfig = DEFAULT_WORKLOAD_CONFIG,
  overrides?: WorkloadOverrideMap,
  /**
   * Screens the ATS recorded, from `observeScreenLoad`. When present and
   * non-empty, each recruiter's modelled screen time is replaced by what
   * they actually spent; when absent the model keeps its assumption and
   * says so in the provenance.
   */
  screenObservations?: ScreenLoadObservations,
): WorkloadAnalysisResult {
  // Filter to open reqs (enrichment-aware)
  const openReqs = requisitions.filter(r => isOpenReq(r));

  // Filter to active candidates
  const activeCandidates = candidates.filter(c =>
    c.disposition === CandidateDisposition.Active || !c.disposition
  );

  // Separate real recruiter assignments from synthetic/placeholder IDs
  // Placeholder ids (parser or ATS "unknown recruiter") and departed /
  // disabled users are not workload anyone can carry or be handed.
  const isRealRecruiterAssignment = makeActionableRecruiterFilter(users);
  const assignedReqs = openReqs.filter(r => isRealRecruiterAssignment(r.recruiter_id));
  // The reqs left out, kept beside their count so the count opens them.
  const unassignedReqIds = openReqs.filter(r => !isRealRecruiterAssignment(r.recruiter_id)).map(r => r.req_id);
  const unassignedReqCount = unassignedReqIds.length;

  // Check blocking conditions — only count real recruiter assignments
  const recruitersWithReqs = new Set(assignedReqs.map(r => r.recruiter_id));
  if (recruitersWithReqs.size < 1) {
    return {
      blocked: true,
      blockReason: 'No requisitions with assigned recruiters',
      teamSummary: null,
      recruiterSummaries: [],
      reqBreakdowns: [],
      config,
      unassignedReqCount,
      unassignedReqIds,
    };
  }

  // Build user lookup
  const userMap = new Map(users.map(u => [u.user_id, u]));

  // Pre-index active candidates by req_id (O(n) once instead of O(n) per req)
  const candidatesByReqId = new Map<string, Candidate[]>();
  for (const c of activeCandidates) {
    const list = candidatesByReqId.get(c.req_id);
    if (list) list.push(c); else candidatesByReqId.set(c.req_id, [c]);
  }

  // Calculate workload for each req (only those with real recruiter assignments)
  const reqBreakdowns = assignedReqs
    .map(req => calculateReqWorkload(req, candidatesByReqId.get(req.req_id) || [], userMap, hmMetrics, config, overrides));

  // Group by recruiter
  const recruiterSummaries = buildRecruiterSummaries(reqBreakdowns, userMap, config, screenObservations);

  // Build team summary
  const teamSummary = buildTeamSummary(recruiterSummaries, config);

  return {
    blocked: false,
    blockReason: null,
    teamSummary,
    recruiterSummaries,
    reqBreakdowns,
    config,
    unassignedReqCount,
    unassignedReqIds,
  };
}

// ===== REQ-LEVEL CALCULATION =====

function calculateReqWorkload(
  req: Requisition,
  reqCandidates: Candidate[],
  userMap: Map<string, User>,
  hmMetrics: Map<string, HMWorkloadMetrics>,
  config: WorkloadConfig,
  overrideMap?: WorkloadOverrideMap,
): ReqWorkloadBreakdown {

  // Count candidates by stage
  const stageCounts = {
    hmScreen: reqCandidates.filter(c => c.current_stage === CanonicalStage.HM_SCREEN).length,
    onsite: reqCandidates.filter(c => c.current_stage === CanonicalStage.ONSITE).length,
    final: reqCandidates.filter(c => c.current_stage === CanonicalStage.FINAL).length,
    offer: reqCandidates.filter(c => c.current_stage === CanonicalStage.OFFER).length,
  };

  // Current pipeline = all active candidates
  const currentPipelineCount = reqCandidates.length;

  // Determine complexity factors first (needed for pipeline target calculation)
  const complexityResult = calculateComplexityFactors(req, hmMetrics, config, overrideMap);

  // Pipeline target — check for per-req override, then compute by difficulty, then fall back to config default
  const pipelineOverride = getFieldOverride(overrideMap, req.req_id, 'pipelineTarget');
  let pipelineTarget: number;
  let pipelineSource: ProvenanceSource;
  let pipelineSourceDetail: string;

  if (pipelineOverride) {
    pipelineTarget = Math.max(1, Math.min(50, Number(pipelineOverride.value) || config.defaultPipelineTarget));
    pipelineSource = 'overridden';
    pipelineSourceDetail = `Override by ${pipelineOverride.setByName}: "${pipelineOverride.reason}"`;
  } else if (config.pipelineTargetsByDifficulty) {
    const ptd = config.pipelineTargetsByDifficulty;
    const senLevel = complexityResult.factors.seniority.level;
    const mktLevel = complexityResult.factors.market.level;
    const senScale = ptd.seniorityScale[senLevel] ?? 1.0;
    const mktScale = ptd.marketScale[mktLevel] ?? 1.0;
    const computed = Math.round(ptd.base * senScale * mktScale);
    pipelineTarget = Math.min(computed, ptd.maxPipelineTarget);
    pipelineSource = 'config';
    pipelineSourceDetail = `${ptd.base} base x ${senScale} (${senLevel}) x ${mktScale} (${mktLevel})${computed > ptd.maxPipelineTarget ? ` capped at ${ptd.maxPipelineTarget}` : ''}`;
  } else {
    pipelineTarget = config.defaultPipelineTarget;
    pipelineSource = 'config';
    pipelineSourceDetail = `Default: ${config.defaultPipelineTarget}`;
  }

  const candidatesNeeded = Math.max(0, pipelineTarget - currentPipelineCount);
  const complexityFactors = complexityResult.factors;
  const rawMultiplier =
    complexityFactors.seniority.factor *
    complexityFactors.location.factor *
    complexityFactors.market.factor *
    complexityFactors.hmQuality.factor *
    complexityFactors.loopComplexity.factor;
  // Cap the composite multiplier to prevent extreme compounding
  const complexityMultiplier = Math.min(rawMultiplier, config.maxComplexityMultiplier);
  const wasCapped = rawMultiplier > config.maxComplexityMultiplier;

  // Build phase hours — amortized over expected pipeline fill duration.
  const buildMinutesPerCandidate =
    config.buildMinutes.sourceOutreach +
    config.buildMinutes.resumeReview +
    config.buildMinutes.recruiterScreen +
    config.buildMinutes.scheduling;

  const buildHoursTotal = (candidatesNeeded * buildMinutesPerCandidate) / 60;
  const safeFillWeeks = Math.max(1, config.pipelineFillWeeks || 4);
  const buildHoursBase = buildHoursTotal / safeFillWeeks;
  const buildHours = buildHoursBase * complexityMultiplier;

  // Run phase hours — only a fraction of candidates need active work each week.
  const activeCandidatesInRun = stageCounts.hmScreen + stageCounts.onsite + stageCounts.final;
  const weeklyActiveCandidates = activeCandidatesInRun * (config.weeklyAttentionFactor ?? 0.3);
  const runMinutesPerCandidate =
    config.runMinutes.scheduling +
    config.runMinutes.coordination +
    config.runMinutes.debrief +
    config.runMinutes.feedbackChasing;

  const runHoursBase = (weeklyActiveCandidates * runMinutesPerCandidate + stageCounts.offer * config.offerMinutes) / 60;
  const runHours = runHoursBase * complexityMultiplier;

  const totalHours = buildHours + runHours;

  // Determine phase
  let phase: 'Build' | 'Run' | 'Mixed' = 'Mixed';
  if (buildHours > runHours * 2) phase = 'Build';
  else if (runHours > buildHours * 2) phase = 'Run';

  // Get recruiter name
  const recruiter = userMap.get(req.recruiter_id || '');
  const recruiterName = recruiter?.name || formatIdAsName(req.recruiter_id || 'Unknown');

  // Build provenance chain
  const steps: ProvenanceStep[] = [];

  // Pipeline
  steps.push({
    label: 'Pipeline gap',
    formula: `${pipelineTarget} target − ${currentPipelineCount} current = ${candidatesNeeded} needed`,
    value: candidatesNeeded,
    source: pipelineSource,
    sourceDetail: pipelineSourceDetail,
  });

  // Build phase
  steps.push({
    label: 'Build hours (base)',
    formula: `${candidatesNeeded} needed × ${buildMinutesPerCandidate} min/cand / ${safeFillWeeks} weeks / 60`,
    value: Math.round(buildHoursBase * 10) / 10,
    source: 'config',
    sourceDetail: `${config.buildMinutes.sourceOutreach}m source + ${config.buildMinutes.resumeReview}m review + ${config.buildMinutes.recruiterScreen}m screen + ${config.buildMinutes.scheduling}m schedule`,
  });

  // Run phase
  steps.push({
    label: 'Run hours (base)',
    formula: `${activeCandidatesInRun} active × ${config.weeklyAttentionFactor} attn × ${runMinutesPerCandidate} min + ${stageCounts.offer} offers × ${config.offerMinutes} min, / 60`,
    value: Math.round(runHoursBase * 10) / 10,
    source: 'config',
    sourceDetail: `${config.runMinutes.scheduling}m sched + ${config.runMinutes.coordination}m coord + ${config.runMinutes.debrief}m debrief + ${config.runMinutes.feedbackChasing}m chase`,
  });

  // Complexity factors
  const src = complexityResult.sources;
  steps.push({
    label: 'Seniority',
    formula: `×${complexityFactors.seniority.factor} (${complexityFactors.seniority.level})`,
    value: complexityFactors.seniority.factor,
    source: src.seniority.source,
    sourceDetail: src.seniority.detail,
  });

  steps.push({
    label: 'Location',
    formula: `×${complexityFactors.location.factor} (${complexityFactors.location.type})`,
    value: complexityFactors.location.factor,
    source: src.location.source,
    sourceDetail: src.location.detail,
  });

  steps.push({
    label: 'Market',
    formula: `×${complexityFactors.market.factor} (${complexityFactors.market.level})`,
    value: complexityFactors.market.factor,
    source: src.market.source,
    sourceDetail: src.market.detail,
  });

  steps.push({
    label: 'HM quality',
    formula: `×${complexityFactors.hmQuality.factor} (${complexityFactors.hmQuality.level})`,
    value: complexityFactors.hmQuality.factor,
    source: src.hmQuality.source,
    sourceDetail: src.hmQuality.detail,
  });

  steps.push({
    label: 'Loop complexity',
    formula: complexityFactors.loopComplexity.hasTakeHome
      ? `×${complexityFactors.loopComplexity.factor} (${complexityFactors.loopComplexity.level} + take-home)`
      : `×${complexityFactors.loopComplexity.factor} (${complexityFactors.loopComplexity.level})`,
    value: complexityFactors.loopComplexity.factor,
    source: src.loopComplexity.source,
    sourceDetail: src.loopComplexity.detail,
  });

  // Combined multiplier
  steps.push({
    label: 'Combined multiplier',
    formula: wasCapped
      ? `${complexityFactors.seniority.factor} × ${complexityFactors.location.factor} × ${complexityFactors.market.factor} × ${complexityFactors.hmQuality.factor} × ${complexityFactors.loopComplexity.factor} = ${Math.round(rawMultiplier * 100) / 100} → capped at ${config.maxComplexityMultiplier}`
      : `${complexityFactors.seniority.factor} × ${complexityFactors.location.factor} × ${complexityFactors.market.factor} × ${complexityFactors.hmQuality.factor} × ${complexityFactors.loopComplexity.factor}`,
    value: Math.round(complexityMultiplier * 100) / 100,
    source: wasCapped ? 'config' : 'inferred',
    sourceDetail: wasCapped ? `Capped at ${config.maxComplexityMultiplier} (config max)` : 'Product of all factors',
  });

  // Final totals
  steps.push({
    label: 'Total hours',
    formula: `(${Math.round(buildHoursBase * 10) / 10} + ${Math.round(runHoursBase * 10) / 10}) × ${Math.round(complexityMultiplier * 100) / 100}`,
    value: Math.round(totalHours * 10) / 10,
    source: 'inferred',
  });

  // Calculate confidence
  const confidenceReasons = [...complexityResult.confidenceReasons];
  if (currentPipelineCount < 3) confidenceReasons.push('Sparse pipeline (<3 candidates)');
  const confidence = calculateWorkloadConfidence(confidenceReasons);

  const provenance: WorkloadProvenance = {
    steps,
    confidence,
    confidenceReasons,
  };

  return {
    reqId: req.req_id,
    reqTitle: req.req_title || `Req ${req.req_id}`,
    recruiterId: req.recruiter_id || '',
    recruiterName,
    hiringManagerId: req.hiring_manager_id || null,
    currentPipelineCount,
    candidateIds: reqCandidates.map(c => c.candidate_id),
    pipelineTarget,
    candidatesNeeded,
    stageCounts,
    complexityFactors,
    complexityMultiplier: Math.round(complexityMultiplier * 100) / 100,
    buildHoursBase: Math.round(buildHoursBase * 10) / 10,
    buildHours: Math.round(buildHours * 10) / 10,
    runHoursBase: Math.round(runHoursBase * 10) / 10,
    runHours: Math.round(runHours * 10) / 10,
    totalHours: Math.round(totalHours * 10) / 10,
    phase,
    provenance,
  };
}

/**
 * Calculates confidence based on the number of reasons the model had to guess.
 * 0 reasons = HIGH, 1 = MED, 2 = LOW, 3+ = INSUFFICIENT.
 */
function calculateWorkloadConfidence(reasons: string[]): WorkloadConfidence {
  if (reasons.length === 0) return 'HIGH';
  if (reasons.length === 1) return 'MED';
  if (reasons.length === 2) return 'LOW';
  return 'INSUFFICIENT';
}

/**
 * Aggregates confidence across multiple req breakdowns.
 * Returns the worst (lowest) confidence level.
 */
function aggregateConfidence(breakdowns: ReqWorkloadBreakdown[]): WorkloadConfidence {
  if (breakdowns.length === 0) return 'INSUFFICIENT';
  const order: WorkloadConfidence[] = ['HIGH', 'MED', 'LOW', 'INSUFFICIENT'];
  let worst = 0; // 'HIGH'
  for (const rb of breakdowns) {
    const idx = order.indexOf(rb.provenance.confidence);
    if (idx > worst) worst = idx;
  }
  return order[worst];
}

// Provenance metadata returned alongside complexity factors
interface ComplexityFactorsResult {
  factors: {
    seniority: { level: SeniorityLevel; factor: number };
    location: { type: LocationType; factor: number };
    market: { level: MarketCompetitiveness; factor: number };
    hmQuality: { level: HMQualityLevel; factor: number };
    loopComplexity: { level: LoopComplexity; factor: number; hasTakeHome: boolean };
  };
  sources: {
    seniority: { source: ProvenanceSource; detail: string };
    location: { source: ProvenanceSource; detail: string };
    market: { source: ProvenanceSource; detail: string };
    hmQuality: { source: ProvenanceSource; detail: string };
    loopComplexity: { source: ProvenanceSource; detail: string };
  };
  confidenceReasons: string[];
}

function calculateComplexityFactors(
  req: Requisition,
  hmMetrics: Map<string, HMWorkloadMetrics>,
  config: WorkloadConfig,
  overrideMap?: WorkloadOverrideMap,
): ComplexityFactorsResult {
  const confidenceReasons: string[] = [];
  const reqId = req.req_id;

  // Helper: format override provenance detail
  const overrideDetail = (o: WorkloadOverride) =>
    `Override by ${o.setByName} (${new Date(o.setAt).toLocaleDateString()}): "${o.reason}"`;

  // Seniority
  const seniorityOvr = getFieldOverride(overrideMap, reqId, 'seniority');
  let seniorityLevel: SeniorityLevel;
  let senioritySource: ProvenanceSource;
  let seniorityDetail: string;
  if (seniorityOvr) {
    seniorityLevel = asSeniorityLevel(seniorityOvr.value);
    senioritySource = 'overridden';
    seniorityDetail = overrideDetail(seniorityOvr);
  } else {
    const rawLevel = req.level || '';
    seniorityLevel = inferSeniorityLevel(rawLevel);
    senioritySource = 'inferred';
    seniorityDetail = rawLevel
      ? `Inferred "${seniorityLevel}" from level "${rawLevel}"`
      : 'Defaulted to "Mid" (no level data)';
    if (seniorityLevel === 'Mid' && !rawLevel) confidenceReasons.push('Seniority defaulted (no level data)');
  }
  const seniorityFactor = config.seniorityFactors[seniorityLevel];

  // Location
  const locationOvr = getFieldOverride(overrideMap, reqId, 'location');
  let locationType: LocationType;
  let locationSource: ProvenanceSource;
  let locationDetail: string;
  if (locationOvr) {
    locationType = asLocationType(locationOvr.value);
    locationSource = 'overridden';
    locationDetail = overrideDetail(locationOvr);
  } else {
    const rawLocationType = req.location_type || '';
    locationType = inferLocationType(rawLocationType);
    locationSource = 'inferred';
    locationDetail = rawLocationType
      ? `Inferred "${locationType}" from location type "${rawLocationType}"`
      : 'Defaulted to "Single TZ" (no location data)';
  }
  const locationFactor = config.locationFactors[locationType];

  // Market competitiveness
  const marketOvr = getFieldOverride(overrideMap, reqId, 'market');
  let marketLevel: MarketCompetitiveness;
  let marketSource: ProvenanceSource;
  let marketDetail: string;
  if (marketOvr) {
    marketLevel = asMarketCompetitiveness(marketOvr.value);
    marketSource = 'overridden';
    marketDetail = overrideDetail(marketOvr);
  } else {
    const rawJobFamily = req.job_family || '';
    const rawTitle = req.req_title || '';
    marketLevel = inferMarketCompetitiveness(rawJobFamily, rawTitle);
    marketSource = 'inferred';
    marketDetail = `Inferred "${marketLevel}" from job family "${rawJobFamily}" and title "${rawTitle}"`;
    if (marketLevel === 'Normal' && !rawJobFamily && !rawTitle) {
      confidenceReasons.push('Market defaulted (no job family or title)');
    }
  }
  const marketFactor = config.marketFactors[marketLevel];

  // HM Quality
  const hmQualityOvr = getFieldOverride(overrideMap, reqId, 'hmQuality');
  let hmQuality: HMQualityLevel;
  let hmQualitySource: ProvenanceSource;
  let hmQualityDetail: string;
  if (hmQualityOvr) {
    hmQuality = asHMQualityLevel(hmQualityOvr.value);
    hmQualitySource = 'overridden';
    hmQualityDetail = overrideDetail(hmQualityOvr);
  } else {
    const hmId = req.hiring_manager_id || '';
    hmQuality = inferHMQuality(hmId, hmMetrics);
    const hmMetricsData = hmMetrics.get(hmId);
    hmQualitySource = 'inferred';
    const measuredFeedbackHours = hmMetricsData?.avgFeedbackHours ?? null;
    hmQualityDetail = measuredFeedbackHours !== null
      ? `Inferred "${hmQuality}" from ${Math.round(measuredFeedbackHours)}h avg feedback time`
      : 'Defaulted to "Average" (no HM feedback data)';
    if (measuredFeedbackHours === null) confidenceReasons.push('HM quality defaulted (no feedback data)');
  }
  const hmQualityFactor = config.hmQualityFactors[hmQuality];

  // Loop complexity
  const loopOvr = getFieldOverride(overrideMap, reqId, 'loopComplexity');
  let loopLevel: LoopComplexity;
  let loopSource: ProvenanceSource;
  let loopDetail: string;
  let hasTakeHome: boolean;
  if (loopOvr) {
    loopLevel = asLoopComplexity(loopOvr.value);
    loopSource = 'overridden';
    loopDetail = overrideDetail(loopOvr);
    hasTakeHome = false; // override replaces full loop factor
  } else {
    const inferred = inferLoopComplexity(req);
    loopLevel = inferred.loopLevel;
    hasTakeHome = inferred.hasTakeHome;
    loopSource = 'inferred';
    loopDetail = hasTakeHome
      ? `Inferred "${loopLevel}" from seniority + take-home adder (${config.takeHomeAdder})`
      : `Inferred "${loopLevel}" from seniority level`;
  }
  let loopFactor = config.loopComplexityFactors[loopLevel];
  if (hasTakeHome) {
    loopFactor += config.takeHomeAdder;
  }

  return {
    factors: {
      seniority: { level: seniorityLevel, factor: seniorityFactor },
      location: { type: locationType, factor: locationFactor },
      market: { level: marketLevel, factor: marketFactor },
      hmQuality: { level: hmQuality, factor: hmQualityFactor },
      loopComplexity: { level: loopLevel, factor: loopFactor, hasTakeHome },
    },
    sources: {
      seniority: { source: senioritySource, detail: seniorityDetail },
      location: { source: locationSource, detail: locationDetail },
      market: { source: marketSource, detail: marketDetail },
      hmQuality: { source: hmQualitySource, detail: hmQualityDetail },
      loopComplexity: { source: loopSource, detail: loopDetail },
    },
    confidenceReasons,
  };
}

// ===== INFERENCE HELPERS =====

function inferSeniorityLevel(level: string): SeniorityLevel {
  const normalized = level.toUpperCase().replace(/[^A-Z0-9]/g, '');

  if (/^(L|IC)?[12]$/.test(normalized) || /JUNIOR|ENTRY|ASSOCIATE|INTERN/.test(normalized)) {
    return 'Junior';
  }
  if (/^(L|IC)?[34]$/.test(normalized) || /MID|INTERMEDIATE/.test(normalized)) {
    return 'Mid';
  }
  if (/^(L|IC)?[56]$/.test(normalized) || /SENIOR|STAFF|PRINCIPAL/.test(normalized)) {
    return 'Senior';
  }
  if (/^(L|IC)?[789]$/.test(normalized) || /DIRECTOR|VP|HEAD|LEAD|CHIEF|EXEC/.test(normalized)) {
    return 'Leadership';
  }

  return 'Mid'; // Default
}

function inferLocationType(location: string): LocationType {
  const normalized = location.toLowerCase();

  if (/global|worldwide|international|emea|apac/.test(normalized)) {
    return 'Global';
  }
  if (/remote|distributed|multi|hybrid/.test(normalized)) {
    return 'Multi-TZ';
  }

  return 'Single TZ'; // Default
}

function inferMarketCompetitiveness(jobFamily: string, title: string): MarketCompetitiveness {
  const combined = `${jobFamily} ${title}`.toLowerCase();

  // Very hot markets
  if (/ai|machine learning|ml|data scientist|staff eng|principal|sre|security/.test(combined)) {
    return 'Very Hot';
  }

  // Competitive markets
  if (/software|engineer|product|design|devops|cloud/.test(combined)) {
    return 'Competitive';
  }

  return 'Normal';
}

function inferHMQuality(
  hmId: string,
  hmMetrics: Map<string, HMWorkloadMetrics>
): HMQualityLevel {
  const metrics = hmMetrics.get(hmId);
  // No HM, or no measured feedback latency → no friction adjustment.
  // 'Average' carries a 1.0 multiplier, so workload is left unchanged.
  if (!metrics || metrics.avgFeedbackHours === null) return 'Average';

  // Based on feedback response time
  if (metrics.avgFeedbackHours < 24) return 'Great';
  if (metrics.avgFeedbackHours < 48) return 'Average';
  if (metrics.avgFeedbackHours < 72) return 'Slow';
  return 'Problematic';
}

function inferLoopComplexity(req: Requisition): { loopLevel: LoopComplexity; hasTakeHome: boolean } {
  // Try to infer from interview_stages if available
  // For now, infer from seniority and job family
  const level = inferSeniorityLevel(req.level || '');
  const title = (req.req_title || '').toLowerCase();

  const hasTakeHome = /engineer|developer|design/.test(title);

  if (level === 'Leadership') {
    return { loopLevel: 'Complex', hasTakeHome: false };
  }
  if (level === 'Senior') {
    return { loopLevel: 'Standard', hasTakeHome };
  }

  return { loopLevel: 'Simple', hasTakeHome: false };
}

// ===== RECRUITER SUMMARY =====

function buildRecruiterSummaries(
  reqBreakdowns: ReqWorkloadBreakdown[],
  userMap: Map<string, User>,
  config: WorkloadConfig,
  screenObservations?: ScreenLoadObservations,
): RecruiterWorkloadSummary[] {
  // Group by recruiter
  const byRecruiter = new Map<string, ReqWorkloadBreakdown[]>();
  for (const rb of reqBreakdowns) {
    const existing = byRecruiter.get(rb.recruiterId) || [];
    existing.push(rb);
    byRecruiter.set(rb.recruiterId, existing);
  }

  const summaries: RecruiterWorkloadSummary[] = [];

  for (const [recruiterId, reqs] of byRecruiter) {
    // Screens: the one build-phase activity the ATS records. When it has,
    // the modelled screen bundle comes out of the build hours and the
    // observed hours go in. Observed hours carry no complexity multiplier —
    // they already happened at whatever complexity the roles have.
    const screenLoad = resolveScreenLoad(recruiterId, reqs, config, screenObservations);
    const modelledBuildHours = reqs.reduce((sum, r) => sum + r.buildHours, 0);
    const buildHours = screenLoad.source === 'observed'
      ? Math.max(0, modelledBuildHours - screenLoad.assumedHoursReplaced) + screenLoad.hoursPerWeek
      : modelledBuildHours;
    const runHours = reqs.reduce((sum, r) => sum + r.runHours, 0);
    const totalHours = buildHours + runHours;
    const totalCandidates = reqs.reduce((sum, r) => sum + r.currentPipelineCount, 0);

    const utilization = totalHours / config.weeklyCapacityHours;
    const status = getWorkloadStatus(utilization);

    if (screenLoad.source === 'observed') {
      // How many more screens fit this week at this recruiter's pace, once
      // everything else they carry is paid for. Never negative.
      const otherHours = totalHours - screenLoad.hoursPerWeek;
      const roomHours = Math.max(0, config.weeklyCapacityHours - otherHours);
      const perScreenMinutes = screenLoad.screenMinutes + screenLoad.overheadMinutes;
      screenLoad.headroomScreens = perScreenMinutes > 0 ? Math.floor((roomHours * 60) / perScreenMinutes) : null;
      screenLoad.steps.push({
        label: 'Screen headroom',
        formula: `(${config.weeklyCapacityHours} − ${Math.round(otherHours * 10) / 10} other hours) × 60 ÷ ${perScreenMinutes} min`,
        value: screenLoad.headroomScreens ?? 0,
        source: 'observed',
        sourceDetail: 'Screens that would still fit this week at the observed pace',
      });
    }

    // Estimate activity breakdown
    const activityBreakdown = estimateActivityBreakdown(reqs, config, screenLoad);

    // Identify bottlenecks
    const bottlenecks = identifyBottlenecks(reqs);

    // Get recruiter name
    const recruiter = userMap.get(recruiterId);
    const recruiterName = recruiter?.name || reqs[0]?.recruiterName || formatIdAsName(recruiterId);

    summaries.push({
      recruiterId,
      recruiterName,
      reqCount: reqs.length,
      totalCandidates,
      buildHours: Math.round(buildHours * 10) / 10,
      runHours: Math.round(runHours * 10) / 10,
      totalHours: Math.round(totalHours * 10) / 10,
      capacityHours: config.weeklyCapacityHours,
      utilization: Math.round(utilization * 100) / 100,
      status,
      confidence: aggregateConfidence(reqs),
      activityBreakdown,
      bottlenecks,
      reqBreakdowns: reqs,
      screenLoad,
    });
  }

  // Sort by utilization descending
  return summaries.sort((a, b) => b.utilization - a.utilization);
}

/**
 * What this recruiter's screens cost per week, and whether that is measured
 * or assumed. The assumed figure is the modelled screen bundle — resume
 * review, the screen itself, scheduling — for every candidate the pipelines
 * still need; the observed figure is screens the ATS says happened, at the
 * slot length it scheduled, plus the same review and scheduling around each.
 */
function resolveScreenLoad(
  recruiterId: string,
  reqs: ReqWorkloadBreakdown[],
  config: WorkloadConfig,
  observations: ScreenLoadObservations | undefined,
): RecruiterScreenLoad {
  const bm = config.buildMinutes;
  const overheadMinutes = bm.resumeReview + bm.scheduling;
  const bundleMinutes = bm.recruiterScreen + overheadMinutes;
  const fillWeeks = Math.max(1, config.pipelineFillWeeks || 4);
  const r1 = (n: number) => Math.round(n * 10) / 10;
  const assumedBundleHours = reqs.reduce(
    (sum, r) => sum + ((r.candidatesNeeded / fillWeeks) * bundleMinutes / 60) * r.complexityMultiplier,
    0
  );
  const windowWeeks = observations?.windowWeeks ?? config.screenObservationWeeks;

  if (!observations || !observations.available) {
    const reason = observations
      ? `No screens held by anyone in the last ${windowWeeks} full weeks`
      : 'No screen observations supplied';
    return {
      source: 'assumed',
      screensPerWeek: null,
      weeklyCounts: [],
      windowWeeks,
      screenMinutes: bm.recruiterScreen,
      screenMinutesSource: 'config',
      overheadMinutes,
      hoursPerWeek: r1(assumedBundleHours),
      assumedHoursReplaced: 0,
      headroomScreens: null,
      steps: [{
        label: 'Screen hours (assumed)',
        formula: `Σ needed ÷ ${fillWeeks} wk × ${bundleMinutes} min × complexity ÷ 60`,
        value: r1(assumedBundleHours),
        source: 'config',
        sourceDetail: `${reason}; ${bm.recruiterScreen}m screen + ${bm.resumeReview}m review + ${bm.scheduling}m scheduling per candidate the pipelines still need`,
      }],
    };
  }

  const obs = observations.byRecruiter.get(recruiterId);
  const weeklyCounts = obs?.weeklyCounts ?? new Array<number>(windowWeeks).fill(0);
  const screensPerWeek = obs?.screensPerWeek ?? 0;
  const booked = obs?.bookedScreens ?? 0;
  const estimated = obs?.estimatedScreens ?? 0;
  const unknown = obs?.unknownLengthScreens ?? 0;
  const screensHeld = booked + estimated + unknown;
  const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

  // Minutes per screen (the owner's option 2): the median length of this
  // recruiter's screens in the window, each its booked slot or, with none,
  // their own median booked screen length, else the org's. With no known
  // length among them (or no screen in the window): their own median over
  // all loaded data, then the org's, then the window's booked slots, then
  // the config default. A screen of unknown length is priced at the figure
  // chosen, never at 0.
  let screenMinutes: number;
  let screenMinutesSource: RecruiterScreenLoad['screenMinutesSource'];
  let minutesDetail: string;
  const unknownNote = unknown > 0
    ? `; ${plural(unknown, 'screen', 'screens')} with no booked length and no median to estimate from ${unknown === 1 ? 'is' : 'are'} priced at this figure`
    : '';
  // Where an unknown-length screen's price comes from, named plainly for the
  // estimated-hours line (never "booked screen lengths" when none were used).
  let unknownPricedAt: string;
  if (obs && obs.medianDurationMin !== null) {
    screenMinutes = obs.medianDurationMin;
    // A median that takes in estimated lengths is itself an estimate: only a
    // median of booked slots alone is observed.
    screenMinutesSource = estimated === 0 ? 'observed' : 'estimated';
    unknownPricedAt = `the median length of this recruiter's other screens (${r1(screenMinutes)} min)`;
    minutesDetail = estimated === 0
      ? `Median booked slot of ${plural(booked, 'screen', 'screens')} this recruiter held${unknownNote}`
      : `Median length of ${plural(booked + estimated, 'screen', 'screens')} this recruiter held: ${booked} with a booked slot, ${estimated} estimated at their own median booked screen length, else the org's${unknownNote}`;
  } else {
    const idle = observations.lengthMedians
      ? interviewMinutes({ stage: 'SCREEN', durationMin: null }, recruiterId, observations.lengthMedians)
      : null;
    if (idle && idle.minutes !== null) {
      // Their own (else the org's) median booked length over all data: an
      // estimate for this window, not a slot anyone booked in it.
      screenMinutes = idle.minutes;
      screenMinutesSource = 'estimated';
      unknownPricedAt = idle.basis === 'own-median'
        ? `this recruiter's own median booked screen length (${r1(screenMinutes)} min)`
        : `the team's median booked screen length (${r1(screenMinutes)} min)`;
      minutesDetail = `Estimated: ${lengthBasisText(idle)}${unknownNote}`;
    } else if (observations.orgMedianDurationMin !== null) {
      screenMinutes = observations.orgMedianDurationMin;
      screenMinutesSource = 'org-observed';
      unknownPricedAt = `the team's median booked slot in the window (${r1(screenMinutes)} min)`;
      minutesDetail = `Org median booked slot: none of this recruiter's screens in the window has a known length${unknownNote}`;
    } else {
      screenMinutes = bm.recruiterScreen;
      screenMinutesSource = 'config';
      unknownPricedAt = `the default screen length in settings (${r1(screenMinutes)} min)`;
      minutesDetail = `Config default: no screen in the window has a booked length${unknownNote}`;
    }
  }
  const minutesFormula = screenMinutesSource === 'estimated'
    ? (estimated > 0 && booked > 0 ? `${r1(screenMinutes)} min median length, ${estimated} of ${booked + estimated} estimated` : `${r1(screenMinutes)} min, estimated`)
    : screenMinutesSource === 'config'
      ? `${r1(screenMinutes)} min default`
      : `${r1(screenMinutes)} min slot`;
  const perScreenMinutes = screenMinutes + overheadMinutes;
  const hoursPerWeek = (screensPerWeek * perScreenMinutes) / 60;
  // The part of the hours resting on a length nobody booked: the hours times
  // the share of this recruiter's screens with no booked slot.
  const notBooked = estimated + unknown;
  const estimatedHoursPerWeek = screensHeld > 0 ? (hoursPerWeek * notBooked) / screensHeld : 0;

  const steps: ProvenanceStep[] = [
    {
      label: 'Screens per week',
      formula: `median of [${weeklyCounts.join(', ')}] over ${windowWeeks} full weeks`,
      value: screensPerWeek,
      source: 'observed',
      sourceDetail: obs
        ? 'Screens this recruiter held, from the ATS: booked in Greenhouse or recorded by scorecard'
        : 'The ATS recorded screens for others in the window, none for this recruiter',
    },
    {
      label: 'Minutes per screen',
      formula: `${minutesFormula} + ${overheadMinutes} min review and scheduling`,
      value: r1(perScreenMinutes),
      source: screenMinutesSource === 'config' ? 'config' : screenMinutesSource === 'estimated' ? 'inferred' : 'observed',
      sourceDetail: minutesDetail,
    },
    {
      label: 'Screen hours (observed)',
      formula: `${screensPerWeek} × ${r1(perScreenMinutes)} min ÷ 60`,
      value: r1(hoursPerWeek),
      source: 'observed',
      sourceDetail: 'No complexity multiplier: these hours already happened',
    },
  ];
  if (notBooked > 0) {
    steps.push({
      label: 'Screen hours estimated',
      formula: `${r1(hoursPerWeek)} h × ${notBooked} of ${screensHeld} screens with no booked length`,
      value: r1(estimatedHoursPerWeek),
      source: 'inferred',
      sourceDetail: estimatedScreensDetail(estimated, unknown, unknownPricedAt),
    });
  }
  steps.push({
    label: 'Assumed screen hours removed',
    formula: `Σ needed ÷ ${fillWeeks} wk × ${bundleMinutes} min × complexity ÷ 60`,
    value: r1(assumedBundleHours),
    source: 'config',
    sourceDetail: 'Modelled review, screen and scheduling for candidates the pipelines still need; replaced by the observed line',
  });

  return {
    source: 'observed',
    screensPerWeek,
    weeklyCounts,
    windowWeeks,
    screenMinutes: r1(screenMinutes),
    screenMinutesSource,
    overheadMinutes,
    hoursPerWeek: r1(hoursPerWeek),
    assumedHoursReplaced: r1(assumedBundleHours),
    headroomScreens: null,
    steps,
    bookedScreens: booked,
    estimatedLengthScreens: estimated,
    unknownLengthScreens: unknown,
    estimatedHoursPerWeek: r1(estimatedHoursPerWeek),
    ...(unknown > 0 ? { unknownLengthPricedAt: unknownPricedAt } : {}),
    screens: obs?.screens ?? [],
  };
}

/**
 * Where the estimated screen lengths came from, split by basis: screens with
 * no booked slot priced at a booked median (the recruiter's own, else the
 * team's), and screens with no booked length anywhere to estimate from,
 * priced at the figure named (`pricedAt`, e.g. the default in settings).
 */
export function estimatedScreensDetail(estimated: number, unknown: number, pricedAt: string | undefined): string {
  const parts: string[] = [];
  if (estimated > 0) parts.push(`${estimated} priced at booked screen lengths (this recruiter's own, else the team's)`);
  if (unknown > 0) parts.push(`${unknown} with no booked length anywhere to estimate from, priced at ${pricedAt ?? 'the minutes per screen above'}`);
  return parts.join('; ');
}

function estimateActivityBreakdown(
  reqs: ReqWorkloadBreakdown[],
  config: WorkloadConfig,
  screenLoad: RecruiterScreenLoad,
): RecruiterWorkloadSummary['activityBreakdown'] {
  let sourcing = 0;
  let screens = 0;
  let scheduling = 0;
  let coordination = 0;
  let offers = 0;
  const observed = screenLoad.source === 'observed';

  for (const req of reqs) {
    const multiplier = req.complexityMultiplier;

    // Build phase activities (amortized over pipeline fill weeks). With
    // observed screens, the review and scheduling around each screen are
    // counted inside the screen line, so they are not modelled here too.
    const safeFillWeeks = Math.max(1, config.pipelineFillWeeks || 4);
    const buildCandidatesWeekly = req.candidatesNeeded / safeFillWeeks;
    sourcing += (buildCandidatesWeekly * config.buildMinutes.sourceOutreach / 60) * multiplier;
    if (!observed) {
      sourcing += (buildCandidatesWeekly * config.buildMinutes.resumeReview / 60) * multiplier;
      screens += (buildCandidatesWeekly * config.buildMinutes.recruiterScreen / 60) * multiplier;
      scheduling += (buildCandidatesWeekly * config.buildMinutes.scheduling / 60) * multiplier;
    }

    // Run phase activities
    const runCandidates = req.stageCounts.hmScreen + req.stageCounts.onsite + req.stageCounts.final;
    scheduling += (runCandidates * config.runMinutes.scheduling / 60) * multiplier;
    coordination += (runCandidates * (config.runMinutes.coordination + config.runMinutes.debrief + config.runMinutes.feedbackChasing) / 60) * multiplier;

    // Offer work
    offers += (req.stageCounts.offer * config.offerMinutes / 60) * multiplier;
  }

  if (observed) screens = screenLoad.hoursPerWeek;

  return {
    sourcing: Math.round(sourcing * 10) / 10,
    screens: Math.round(screens * 10) / 10,
    scheduling: Math.round(scheduling * 10) / 10,
    coordination: Math.round(coordination * 10) / 10,
    offers: Math.round(offers * 10) / 10,
  };
}

function identifyBottlenecks(reqs: ReqWorkloadBreakdown[]): WorkloadBottleneck[] {
  const bottlenecks: WorkloadBottleneck[] = [];

  // Too many Build-phase reqs
  const buildReqs = reqs.filter(r => r.phase === 'Build');
  if (buildReqs.length >= 3) {
    bottlenecks.push({
      type: 'too_many_build',
      description: `${buildReqs.length} reqs filling their pipelines at once`,
      impactHours: buildReqs.reduce((sum, r) => sum + r.buildHours, 0),
      reqIds: buildReqs.map(r => r.reqId),
    });
  }

  // High complexity roles
  const complexReqs = reqs.filter(r => r.complexityMultiplier > 2.0);
  if (complexReqs.length > 0) {
    bottlenecks.push({
      type: 'complex_roles',
      description: `${complexReqs.length} high-complexity ${complexReqs.length === 1 ? 'role' : 'roles'} (more than twice the usual hours)`,
      impactHours: complexReqs.reduce((sum, r) => sum + r.totalHours, 0),
      reqIds: complexReqs.map(r => r.reqId),
    });
  }

  // Offer heavy
  const offerReqs = reqs.filter(r => r.stageCounts.offer > 0);
  if (offerReqs.length >= 2) {
    bottlenecks.push({
      type: 'offer_heavy',
      description: `${offerReqs.length} reqs with active offers`,
      impactHours: offerReqs.reduce((sum, r) => sum + (r.stageCounts.offer * 1), 0), // ~1 hour per offer
      reqIds: offerReqs.map(r => r.reqId),
    });
  }

  // Sort by impact
  return bottlenecks.sort((a, b) => b.impactHours - a.impactHours);
}

// ===== TEAM SUMMARY =====

function buildTeamSummary(
  recruiterSummaries: RecruiterWorkloadSummary[],
  config: WorkloadConfig
): TeamWorkloadSummary {
  const totalReqs = recruiterSummaries.reduce((sum, r) => sum + r.reqCount, 0);
  const totalCandidates = recruiterSummaries.reduce((sum, r) => sum + r.totalCandidates, 0);
  const totalBuildHours = recruiterSummaries.reduce((sum, r) => sum + r.buildHours, 0);
  const totalRunHours = recruiterSummaries.reduce((sum, r) => sum + r.runHours, 0);
  const totalWorkloadHours = totalBuildHours + totalRunHours;
  const totalCapacityHours = recruiterSummaries.length * config.weeklyCapacityHours;
  const estimatedScreenHours = recruiterSummaries.reduce((sum, r) => sum + (r.screenLoad?.estimatedHoursPerWeek ?? 0), 0);

  const utilization = totalCapacityHours > 0 ? totalWorkloadHours / totalCapacityHours : 0;
  const status = getWorkloadStatus(utilization);

  const buildPercentage = totalWorkloadHours > 0 ? (totalBuildHours / totalWorkloadHours) * 100 : 0;
  const runPercentage = totalWorkloadHours > 0 ? (totalRunHours / totalWorkloadHours) * 100 : 0;

  const recruiterCounts = {
    critical: recruiterSummaries.filter(r => r.status === 'critical').length,
    overloaded: recruiterSummaries.filter(r => r.status === 'overloaded').length,
    balanced: recruiterSummaries.filter(r => r.status === 'balanced').length,
    available: recruiterSummaries.filter(r => r.status === 'available').length,
    underutilized: recruiterSummaries.filter(r => r.status === 'underutilized').length,
  };

  // Aggregate top bottlenecks
  const allBottlenecks = recruiterSummaries.flatMap(r =>
    r.bottlenecks.map(b => ({ ...b, recruiterName: r.recruiterName }))
  );
  const topBottlenecks = allBottlenecks
    .sort((a, b) => b.impactHours - a.impactHours)
    .slice(0, 3);

  // Aggregate confidence across all recruiters
  const teamConfidence = recruiterSummaries.length === 0
    ? 'INSUFFICIENT' as WorkloadConfidence
    : recruiterSummaries.reduce<WorkloadConfidence>((worst, r) => {
        const order: WorkloadConfidence[] = ['HIGH', 'MED', 'LOW', 'INSUFFICIENT'];
        return order.indexOf(r.confidence) > order.indexOf(worst) ? r.confidence : worst;
      }, 'HIGH');

  return {
    totalReqs,
    totalCandidates,
    totalBuildHours: Math.round(totalBuildHours * 10) / 10,
    totalRunHours: Math.round(totalRunHours * 10) / 10,
    totalWorkloadHours: Math.round(totalWorkloadHours * 10) / 10,
    totalCapacityHours,
    utilization: Math.round(utilization * 100) / 100,
    status,
    confidence: teamConfidence,
    buildPercentage: Math.round(buildPercentage),
    runPercentage: Math.round(runPercentage),
    recruiterCounts,
    topBottlenecks,
    estimatedScreenHours: Math.round(estimatedScreenHours * 10) / 10,
  };
}

// ===== UTILITIES =====

function formatIdAsName(id: string): string {
  return id
    .split('_')
    .map(word => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())
    .join(' ');
}

// ===== EXPORTS FOR CONFIGURATION =====

export { DEFAULT_WORKLOAD_CONFIG };
