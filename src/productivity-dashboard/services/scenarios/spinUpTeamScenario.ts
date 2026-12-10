/**
 * Spin Up Team Scenario
 *
 * Models the hiring plan to spin up a new team by a target date.
 * Deterministic computation with citations for every claim.
 */

import {
  ScenarioInput,
  ScenarioOutput,
  ScenarioContext,
  SpinUpTeamParams,
  Feasibility,
  Bottleneck,
  RecruiterImpact,
  Citation,
  SampleSize,
  TTF_IMPOSSIBLE_MULTIPLIER,
  TTF_AT_RISK_MULTIPLIER,
  CAPACITY_AT_RISK_THRESHOLD,
  TEAM_UTILIZATION_IMPOSSIBLE,
  TEAM_UTILIZATION_AT_RISK,
  UTILIZATION_OVERLOADED,
} from '../../types/scenarioTypes';
import {
  calculateConfidence,
  createBlockedOutput,
  buildSampleSize,
  collectCitations,
  generateDeepLinks,
  buildRecruiterNameMap,
  meanHoursPerOpenReq,
  recruiterNameOf,
} from '../scenarioEngine';
import { generateSpinUpTeamActions } from '../scenarioActionPlanService';
import { predictTimeToFill, NoMeasuredHiresError } from '../forecastingService';
import type { RoleProfile, TTFPrediction } from '../../types/forecastingTypes';

/** What a citation or a piece of evidence shows when the value was never observed. */
const NOT_OBSERVED = '\u2013';

/** Percentage string for a ratio, or "–" when the ratio could not be computed. */
function formatRatioPct(ratio: number | null): string {
  return ratio === null ? NOT_OBSERVED : `${Math.round(ratio * 100)}%`;
}

/**
 * Run the Spin Up Team scenario
 */
export function runSpinUpTeamScenario(
  input: ScenarioInput,
  context: ScenarioContext
): ScenarioOutput {
  const params = input.parameters as SpinUpTeamParams;
  const citations: Citation[] = [];
  const now = new Date();

  // Step 1: Validate scenario-specific gates
  const gating = validateSpinUpTeamGates(params, context);
  if (!gating.passed) {
    return createBlockedOutput(input, gating.blocked!);
  }

  // Real names for the impact table (masked in the UI, redacted before AI).
  const recruiterNames = buildRecruiterNameMap(context.recruiters);

  // Step 2: Time to fill from the shared forecasting engine, so Blueprint,
  // Forecasting, On-track and Scenarios agree. The benchmark pass runs off the
  // render path; until it has finished there is no prediction and no stand-in.
  if (!context.forecasting) {
    return createBlockedOutput(input, {
      reason: 'Time-to-fill benchmarks are still being computed',
      missing_data: [{
        field: 'ttf_benchmarks',
        description: 'The forecasting benchmarks have not finished computing',
        required_for: 'Time to fill is predicted from them (percentiles, level, location and hiring manager)',
      }],
      fix_instructions: ['Wait for the benchmarks to finish, then run the scenario again'],
    });
  }
  let prediction: TTFPrediction;
  try {
    prediction = predictSpinUpTTF(params, context.forecasting);
  } catch (err) {
    if (!(err instanceof NoMeasuredHiresError)) throw err;
    return createBlockedOutput(input, {
      reason: 'No hire in your data has a measurable time to fill yet',
      missing_data: [{
        field: 'ttf_benchmarks',
        description: 'Not one hire has both an open date and a hire date',
        required_for: 'Time to fill is predicted from measured hires',
      }],
      fix_instructions: ['Check that hires carry their hire date and the opening they filled, then run the scenario again'],
    });
  }
  const predictedTTF = prediction.medianDays;
  const ttfConfidence = prediction.confidenceLevel;
  const ttfSampleSize = prediction.sampleSize;
  const targetDays = params.target_days;

  // Citation: TTF prediction. P50 is what the feasibility multipliers compare;
  // P25 and P75 are the range.
  citations.push({
    key_path: 'ttf_prediction.median_days',
    label: 'Predicted median TTF (days)',
    value: predictedTTF,
    source_service: 'forecasting_service',
  });
  citations.push({
    key_path: 'ttf_prediction.p25_days',
    label: 'Fast-end TTF, 25th percentile (days)',
    value: prediction.p25Days,
    source_service: 'forecasting_service',
  });
  citations.push({
    key_path: 'ttf_prediction.p75_days',
    label: 'Slow-end TTF, 75th percentile (days)',
    value: prediction.p75Days,
    source_service: 'forecasting_service',
  });
  citations.push({
    key_path: 'ttf_prediction.confidence',
    label: 'TTF prediction confidence',
    value: ttfConfidence,
    source_service: 'forecasting_service',
  });
  citations.push({
    key_path: 'ttf_prediction.measured_hires',
    label: 'Hires measured behind the prediction',
    value: ttfSampleSize,
    source_service: 'forecasting_service',
  });
  citations.push({
    key_path: 'ttf_prediction.cohort',
    label: 'Comparable roles used',
    value: prediction.cohortDescription,
    source_service: 'forecasting_service',
  });
  // Default estimates are never presented as measured.
  citations.push({
    key_path: 'ttf_prediction.basis',
    label: 'Basis of the prediction',
    value: prediction.isFallback
      ? (ttfSampleSize === 0
        ? 'Default estimate: no measured hires'
        : `Estimate: only ${ttfSampleSize} measured ${ttfSampleSize === 1 ? 'hire' : 'hires'}`)
      : 'Measured from hires',
    source_service: 'forecasting_service',
  });

  // Step 3: Calculate pipeline requirements
  const pipelineReqs = calculatePipelineRequirements(params, context);
  const totalCandidatesNeeded = pipelineReqs.candidatesPerHire !== null
    ? pipelineReqs.candidatesPerHire * params.headcount
    : null;

  // Citation: Pipeline requirements
  citations.push({
    key_path: 'pipeline_requirements.candidates_per_hire',
    label: 'Candidates needed per hire',
    value: pipelineReqs.candidatesPerHire ?? NOT_OBSERVED,
    source_service: 'velocity_analysis',
  });
  citations.push({
    key_path: 'pipeline_requirements.total_candidates_needed',
    label: 'Total candidates needed',
    value: totalCandidatesNeeded ?? NOT_OBSERVED,
    source_service: 'scenario_library',
  });

  // Step 4: Calculate capacity impact
  const capacityBefore = context.capacityAnalysis?.team_capacity || 0;
  const demandBefore = context.capacityAnalysis?.team_demand || 0;
  // Each new req is assumed to carry the measured mean load of an open req in
  // THIS dataset. With nothing measured there is no workload to add, and every
  // capacity claim below is suppressed rather than assumed.
  const hoursPerNewReq = meanHoursPerOpenReq(context);
  const newWorkload = hoursPerNewReq !== null ? hoursPerNewReq * params.headcount : null;
  const capacityGapBefore = context.capacityAnalysis?.capacity_gap || 0;
  const capacityGapAfter = newWorkload !== null ? capacityGapBefore + newWorkload : null;
  const demandAfter = newWorkload !== null ? demandBefore + newWorkload : null;
  // No team capacity on record = no divisor. Unknown, not Infinity.
  const utilizationAfter = capacityBefore > 0 && demandAfter !== null
    ? demandAfter / capacityBefore
    : null;

  // Citation: Capacity metrics
  citations.push({
    key_path: 'capacity.team_capacity',
    label: 'Team capacity (hours/week)',
    value: Math.round(capacityBefore * 10) / 10,
    source_service: 'capacity_fit_engine',
  });
  citations.push({
    key_path: 'capacity.team_demand',
    label: 'Current team demand (hours/week)',
    value: Math.round(demandBefore * 10) / 10,
    source_service: 'capacity_fit_engine',
  });
  // How much of that demand is estimated screen time, so it is never read as measured.
  const estimatedScreenHours = context.capacityAnalysis?.estimated_screen_hours;
  if (estimatedScreenHours !== undefined && estimatedScreenHours !== null) {
    citations.push({
      key_path: 'capacity.team_demand_estimated_screen_hours',
      label: 'Of current team demand, screen time at estimated lengths (hours/week)',
      value: Math.round(estimatedScreenHours * 10) / 10,
      source_service: 'capacity_fit_engine',
    });
  }
  citations.push({
    key_path: 'capacity.new_workload',
    label: 'New workload from hiring (hours/week)',
    value: newWorkload !== null ? Math.round(newWorkload * 10) / 10 : NOT_OBSERVED,
    source_service: 'scenario_library',
  });
  citations.push({
    key_path: 'capacity.projected_utilization',
    label: 'Projected team utilization',
    value: formatRatioPct(utilizationAfter),
    source_service: 'capacity_fit_engine',
  });

  // Step 5: Determine feasibility
  const feasibility = determineFeasibility({
    predictedTTF,
    targetDays,
    capacityGapAfter,
    capacityBefore,
    ttfConfidence,
    utilizationAfter,
  });

  // Step 6: Identify bottlenecks
  const bottlenecks = identifyBottlenecks({
    predictedTTF,
    ttfRange: { p25: prediction.p25Days, p75: prediction.p75Days },
    targetDays,
    capacityGapAfter,
    capacityBefore,
    pipelineReqs,
    params,
    context,
    utilizationAfter,
  });

  // Step 7: Calculate deltas.
  // Accept rate is measured or null — an unobserved rate leaves offers_delta
  // null rather than substituting a default. An observed 0% also leaves it
  // null: zero accepted offers gives no offers-per-hire ratio.
  const acceptRate = context.benchmarks?.accept_rate ?? null;
  const deltas = {
    expected_hires_delta: params.headcount,
    offers_delta: acceptRate !== null && acceptRate > 0
      ? Math.ceil(params.headcount / acceptRate)
      : null,
    pipeline_gap_delta: -params.headcount, // Improvement by filling positions
    time_to_offer_delta: null, // Not applicable for new team
  };

  // Citation: Accept rate
  citations.push({
    key_path: 'benchmarks.accept_rate',
    label: 'Historical accept rate',
    value: formatRatioPct(acceptRate),
    source_service: 'velocity_analysis',
  });

  // Step 8: Calculate resource impact
  const resourceImpact = calculateResourceImpact(
    params,
    newWorkload,
    context,
    recruiterNames
  );

  // Step 9: Calculate confidence
  // The level is predictTimeToFill's own (hires measured: <10 low, <20 medium);
  // a thin funnel sample can only pull it down.
  // 5 is predictTimeToFill's own boundary for "measured" (isFallback = fewer than 5 hires).
  const sampleSizes: SampleSize[] = [
    { metric_key: 'historical_hires', n: ttfSampleSize, threshold: 5, sufficient: !prediction.isFallback },
    buildSampleSize('funnel_conversion', pipelineReqs.sampleSize, 10),
  ];
  const funnelConfidence = calculateConfidence([sampleSizes[1]]);
  const ttfLevel: 'HIGH' | 'MED' | 'LOW' = ttfConfidence === 'high' ? 'HIGH' : ttfConfidence === 'medium' ? 'MED' : 'LOW';
  const confidence = {
    level: funnelConfidence.level === 'LOW' ? 'LOW' as const : ttfLevel,
    reasons: [
      prediction.isFallback
        ? `Time to fill is a default estimate: ${ttfSampleSize} measured ${ttfSampleSize === 1 ? 'hire' : 'hires'} in ${prediction.cohortDescription}`
        : `Time to fill is measured from ${ttfSampleSize} hires in ${prediction.cohortDescription}`,
      ...(funnelConfidence.level === 'LOW' ? funnelConfidence.reasons : []),
    ],
    sample_sizes: sampleSizes,
  };

  // Step 10: Generate action plan
  const actionPlan = generateSpinUpTeamActions(params, bottlenecks);

  // Step 11: Generate deep links
  const deepLinks = generateDeepLinks('spin_up_team', params, feasibility);

  return {
    scenario_id: 'spin_up_team',
    scenario_name: `Spin up ${params.headcount}-person ${params.role_profile.function} team`,
    generated_at: now,
    feasibility,
    deltas,
    bottlenecks,
    resource_impact: resourceImpact,
    action_plan: actionPlan,
    confidence,
    citations: collectCitations(citations),
    deep_links: deepLinks,
    blocked: null,
  };
}

/**
 * Validate scenario-specific gates for Spin Up Team
 */
function validateSpinUpTeamGates(
  params: SpinUpTeamParams,
  context: ScenarioContext
): { passed: boolean; blocked: { reason: string; missing_data: any[]; fix_instructions: string[] } | null } {
  const missing_data: any[] = [];
  const fix_instructions: string[] = [];

  // (The closed-requisition gates are gone: time to fill is predicted by the
  // forecasting engine, which reports its own sample and says when it is a default.)

  // Gate: Velocity data (funnel conversion rates)
  if (!context.benchmarks || !context.benchmarks.funnel_conversion_rates) {
    missing_data.push({
      field: 'velocity_data',
      description: 'No funnel conversion rates available',
      required_for: 'Pipeline requirements calculation needs stage progression events',
    });
    fix_instructions.push('Need stage progression events');
  }

  if (missing_data.length > 0) {
    return {
      passed: false,
      blocked: {
        reason: 'Cannot run Spin Up Team scenario',
        missing_data,
        fix_instructions,
      },
    };
  }

  return { passed: true, blocked: null };
}

/**
 * Predict time to fill with the shared forecasting engine.
 *
 * Role profile from the form: `function` is a req.function value (the form's
 * list is built from it, as Hiring blueprint's is), so it keys the function
 * cohorts the ladder starts from. The form asks for no job family, so the
 * job-family rungs are skipped, as they are on Blueprint with no job family
 * set: both plan the same role from the same cohort. `level` feeds the level
 * cohorts; `location_type` ('Remote' | 'Hybrid' | 'Onsite') is passed through
 * unchanged because it is already the key of the location cohorts. The hiring
 * manager's weight (hmFriction.hmWeight) is applied by the engine; there is
 * no separate penalty here.
 */
function predictSpinUpTTF(
  params: SpinUpTeamParams,
  forecasting: NonNullable<ScenarioContext['forecasting']>
): TTFPrediction {
  const roleProfile: RoleProfile = {
    function: params.role_profile.function,
    level: params.role_profile.level,
    locationType: params.role_profile.location_type,
    jobFamily: '',
    hiringManagerId: params.hiring_manager_id,
  };
  return predictTimeToFill(roleProfile, forecasting.benchmarks, forecasting.hmFriction, forecasting.config);
}

/**
 * Calculate pipeline requirements based on funnel conversion
 */
function calculatePipelineRequirements(
  params: SpinUpTeamParams,
  context: ScenarioContext
): { candidatesPerHire: number | null; sampleSize: number } {
  // Use the measured benchmark if there is one (null means no hires observed).
  const benchmark = context.benchmarks?.candidates_per_hire ?? null;
  if (benchmark !== null) {
    return {
      candidatesPerHire: benchmark,
      sampleSize: context.events.length,
    };
  }

  // Otherwise derive it from the observed funnel. A stage with no observed
  // conversion makes the whole chain unknown — no 50% stand-in.
  const rates = context.benchmarks?.funnel_conversion_rates || {};
  // Matches the funnel spine the benchmarks are measured on (scenarioContextBuilder).
  const stages = ['APPLIED', 'SCREEN', 'HM_SCREEN', 'ONSITE', 'OFFER', 'HIRED'];

  let cumulativeConversion = 1;
  for (let i = 0; i < stages.length - 1; i++) {
    const rate = rates[stages[i]];
    if (rate === undefined) {
      return { candidatesPerHire: null, sampleSize: context.events.length };
    }
    cumulativeConversion *= rate;
  }

  // An all-the-way-through conversion of 0 means nobody converts: there is no
  // finite number of candidates per hire to quote.
  if (cumulativeConversion <= 0) {
    return { candidatesPerHire: null, sampleSize: context.events.length };
  }

  return {
    candidatesPerHire: Math.max(1, Math.ceil(1 / cumulativeConversion)),
    sampleSize: context.events.length,
  };
}

/**
 * Determine feasibility of the spin-up plan
 */
function determineFeasibility(inputs: {
  predictedTTF: number;
  targetDays: number;
  /** null when no per-req workload was measured — capacity rules stay silent. */
  capacityGapAfter: number | null;
  capacityBefore: number;
  ttfConfidence: string;
  utilizationAfter: number | null;
}): Feasibility {
  const { predictedTTF, targetDays, capacityGapAfter, capacityBefore, ttfConfidence, utilizationAfter } = inputs;

  // Rule 1: If predicted TTF > target × 1.5, impossible
  if (predictedTTF > targetDays * TTF_IMPOSSIBLE_MULTIPLIER) {
    return 'IMPOSSIBLE';
  }

  // Rule 2: If team becomes critically overloaded, impossible.
  // Unknown utilization never triggers a verdict.
  if (utilizationAfter !== null && utilizationAfter > TEAM_UTILIZATION_IMPOSSIBLE) {
    return 'IMPOSSIBLE';
  }

  // Rule 3: If significant capacity gap (>30%), at risk
  const capacityGapPercent = capacityBefore > 0 && capacityGapAfter !== null
    ? capacityGapAfter / capacityBefore
    : null;
  if (capacityGapPercent !== null && capacityGapPercent > CAPACITY_AT_RISK_THRESHOLD) {
    return 'AT_RISK';
  }

  // Rule 4: If TTF within target but low confidence, at risk
  if (predictedTTF <= targetDays && ttfConfidence === 'low') {
    return 'AT_RISK';
  }

  // Rule 5: If team utilization exceeds 110%, at risk
  if (utilizationAfter !== null && utilizationAfter > TEAM_UTILIZATION_AT_RISK) {
    return 'AT_RISK';
  }

  // Rule 6: If TTF exceeds target × 1.2, at risk
  if (predictedTTF > targetDays * TTF_AT_RISK_MULTIPLIER) {
    return 'AT_RISK';
  }

  return 'ON_TRACK';
}

/**
 * Identify bottlenecks in the spin-up plan
 */
function identifyBottlenecks(inputs: {
  predictedTTF: number;
  ttfRange: { p25: number; p75: number };
  targetDays: number;
  capacityGapAfter: number | null;
  capacityBefore: number;
  pipelineReqs: { candidatesPerHire: number | null; sampleSize: number };
  params: SpinUpTeamParams;
  context: ScenarioContext;
  utilizationAfter: number | null;
}): Bottleneck[] {
  const { predictedTTF, ttfRange, targetDays, capacityGapAfter, capacityBefore, pipelineReqs, params, context, utilizationAfter } = inputs;
  const bottlenecks: Bottleneck[] = [];
  let rank = 1;

  // Bottleneck 1: TTF exceeds target
  if (predictedTTF > targetDays && rank <= 3) {
    const severity = predictedTTF > targetDays * TTF_IMPOSSIBLE_MULTIPLIER ? 'CRITICAL' :
                     predictedTTF > targetDays * TTF_AT_RISK_MULTIPLIER ? 'HIGH' : 'MEDIUM';
    bottlenecks.push({
      rank: rank++ as 1 | 2 | 3,
      constraint_type: 'VELOCITY_DECAY',
      description: `Predicted TTF (${predictedTTF}d, typical range ${ttfRange.p25} to ${ttfRange.p75}d) exceeds target (${targetDays}d)`,
      severity,
      evidence: {
        metric_key: 'ttf_prediction.median_days',
        current_value: predictedTTF,
        threshold: targetDays,
        source_citation: 'forecasting_service',
      },
      mitigation: 'Reduce interview stages or improve HM responsiveness',
    });
  }

  // Bottleneck 2: Capacity gap. No measured per-req workload = no claim.
  const capacityGapPercent = capacityBefore > 0 && capacityGapAfter !== null
    ? capacityGapAfter / capacityBefore
    : null;
  if (capacityGapPercent !== null && capacityGapPercent > 0.15 && rank <= 3) {
    const severity = utilizationAfter === null ? 'MEDIUM' :
                     utilizationAfter > TEAM_UTILIZATION_IMPOSSIBLE ? 'CRITICAL' :
                     utilizationAfter > TEAM_UTILIZATION_AT_RISK ? 'HIGH' : 'MEDIUM';
    bottlenecks.push({
      rank: rank++ as 1 | 2 | 3,
      constraint_type: 'CAPACITY_GAP',
      description: `Team capacity gap increases by ${Math.round(capacityGapPercent * 100)}%`,
      severity,
      evidence: {
        metric_key: 'capacity.projected_utilization',
        current_value: formatRatioPct(utilizationAfter),
        threshold: `${Math.round(TEAM_UTILIZATION_AT_RISK * 100)}%`,
        source_citation: 'capacity_fit_engine',
      },
      mitigation: 'Add more recruiters or reduce existing workload',
    });
  }

  // Bottleneck 3: HM friction
  if (params.hiring_manager_id && context.hiringManagers && rank <= 3) {
    const hm = context.hiringManagers.find(h => h.hm_id === params.hiring_manager_id);
    // Suppressed entirely when the HM has no measured feedback latency.
    if (hm && hm.avg_feedback_days !== null && hm.avg_feedback_days > 3) {
      bottlenecks.push({
        rank: rank++ as 1 | 2 | 3,
        constraint_type: 'HM_FRICTION',
        description: `HM feedback latency is ${hm.avg_feedback_days.toFixed(1)} days (target: 2d)`,
        severity: hm.avg_feedback_days > 5 ? 'HIGH' : 'MEDIUM',
        evidence: {
          metric_key: 'hm_friction.feedback_latency',
          current_value: hm.avg_feedback_days,
          threshold: 2,
          source_citation: 'hm_metrics_engine',
        },
        mitigation: 'Establish SLA with HM for faster feedback',
      });
    }
  }

  // Bottleneck 4: Pipeline depth (if we need many candidates)
  const activeCandidates = context.candidates.filter(
    c => !['HIRED', 'REJECTED', 'WITHDREW', 'WITHDRAWN'].includes(c.current_stage)
  ).length;
  // No measured candidates-per-hire = no pipeline-depth claim to make.
  const totalNeeded = pipelineReqs.candidatesPerHire !== null
    ? pipelineReqs.candidatesPerHire * params.headcount
    : null;
  if (totalNeeded !== null && activeCandidates < totalNeeded * 0.5 && rank <= 3) {
    bottlenecks.push({
      rank: rank++ as 1 | 2 | 3,
      constraint_type: 'PIPELINE_DEPTH',
      description: `Current pipeline (${activeCandidates}) is less than half of needed (${totalNeeded})`,
      severity: activeCandidates < totalNeeded * 0.25 ? 'HIGH' : 'MEDIUM',
      evidence: {
        metric_key: 'pipeline_requirements.total_candidates_needed',
        current_value: activeCandidates,
        threshold: totalNeeded,
        source_citation: 'scenario_library',
      },
      mitigation: 'Activate sourcing channels to build pipeline',
    });
  }

  return bottlenecks;
}

/**
 * Calculate resource impact on recruiters
 */
function calculateResourceImpact(
  params: SpinUpTeamParams,
  newWorkload: number | null,
  context: ScenarioContext,
  recruiterNames: Map<string, string>
): { team_utilization_delta: number; recruiter_impacts: RecruiterImpact[] } | null {
  if (context.recruiters.length < 3) return null;
  // Nothing measured to add = nothing to project.
  if (newWorkload === null) return null;

  const currentUtilization = context.capacityAnalysis?.team_utilization || 0;
  const teamCapacity = context.capacityAnalysis?.team_capacity || 0;
  const teamDemand = context.capacityAnalysis?.team_demand || 0;

  // With no capacity on record there is no utilization to project and so no
  // resource impact to report — the panel shows nothing rather than "Infinity%".
  if (teamCapacity <= 0) return null;

  const newUtilization = (teamDemand + newWorkload) / teamCapacity;

  // Calculate per-recruiter impact
  const recruiterImpacts: RecruiterImpact[] = [];

  // If specific recruiters are assigned, show their impact
  if (params.assigned_recruiter_ids && params.assigned_recruiter_ids.length > 0) {
    const workloadPerRecruiter = newWorkload / params.assigned_recruiter_ids.length;

    for (const recruiterId of params.assigned_recruiter_ids) {
      const recruiter = context.recruiters.find(r => r.recruiter_id === recruiterId);
      if (recruiter) {
        const projectedUtil = recruiter.capacity_hours > 0
          ? (recruiter.demand_hours + workloadPerRecruiter) / recruiter.capacity_hours
          : null;
        recruiterImpacts.push({
          recruiter_id: recruiterId,
          recruiter_name: recruiterNameOf(recruiterNames, recruiterId),
          current_utilization: recruiter.utilization,
          projected_utilization: projectedUtil,
          status_change: getStatusChange(recruiter.utilization, projectedUtil),
        });
      }
    }
  } else {
    // Distribute evenly across all recruiters
    const workloadPerRecruiter = newWorkload / context.recruiters.length;

    for (const recruiter of context.recruiters) {
      const projectedUtil = recruiter.capacity_hours > 0
        ? (recruiter.demand_hours + workloadPerRecruiter) / recruiter.capacity_hours
        : null;
      recruiterImpacts.push({
        recruiter_id: recruiter.recruiter_id,
        recruiter_name: recruiterNameOf(recruiterNames, recruiter.recruiter_id),
        current_utilization: recruiter.utilization,
        projected_utilization: projectedUtil,
        status_change: getStatusChange(recruiter.utilization, projectedUtil),
      });
    }
  }

  return {
    team_utilization_delta: newUtilization - currentUtilization,
    recruiter_impacts: recruiterImpacts,
  };
}

/**
 * Determine status change from current to projected utilization
 */
function getStatusChange(
  current: number | null,
  projected: number | null
): 'BECOMES_OVERLOADED' | 'BECOMES_AVAILABLE' | 'NO_CHANGE' {
  // Unprojectable load makes no claim either way.
  if (projected === null) return 'NO_CHANGE';
  // No modelled load today = they carry no open req = not overloaded today.
  const wasOverloaded = (current ?? 0) >= UTILIZATION_OVERLOADED;
  const willBeOverloaded = projected >= UTILIZATION_OVERLOADED;

  if (!wasOverloaded && willBeOverloaded) return 'BECOMES_OVERLOADED';
  if (wasOverloaded && !willBeOverloaded) return 'BECOMES_AVAILABLE';
  return 'NO_CHANGE';
}
