/**
 * Hiring Freeze Scenario
 *
 * Models the impact of pausing hiring for X weeks.
 * Deterministic computation with citations for every claim.
 */

import {
  ScenarioInput,
  ScenarioOutput,
  ScenarioContext,
  HiringFreezeParams,
  Feasibility,
  Bottleneck,
  Citation,
  SampleSize,
  MIN_OFFERS_FOR_DECAY,
  ACCEPT_RATE_DROP_IMPOSSIBLE,
  ACCEPT_RATE_DROP_AT_RISK,
} from '../../types/scenarioTypes';
import {
  calculateConfidence,
  createBlockedOutput,
  buildSampleSize,
  collectCitations,
  generateDeepLinks,
  meanHoursPerOpenReq,
} from '../scenarioEngine';
import { generateHiringFreezeActions } from '../scenarioActionPlanService';
import { measureWithdrawalRate, WithdrawalRate } from '../scenarioAttrition';
import { calendarDays } from '../../../shared/calendarDays';

/**
 * Flexible stage matching - handles case variations
 */
function matchesStage(actual: string, ...expected: string[]): boolean {
  const normalizedActual = actual?.toLowerCase() || '';
  return expected.some(exp => normalizedActual === exp.toLowerCase());
}

/**
 * Check if stage is terminal (hired, rejected, withdrawn)
 */
function isTerminalStage(stage: string): boolean {
  return matchesStage(stage, 'HIRED', 'REJECTED', 'WITHDREW', 'WITHDRAWN');
}

/**
 * Check if requisition is open using flexible status detection
 */
function isOpenReq(status: string | null | undefined, closedAt?: Date | null): boolean {
  if (!status) return !closedAt;
  const statusLower = status.toLowerCase();
  if (statusLower === 'open' || statusLower.includes('open') || statusLower === 'active') return true;
  if (statusLower !== 'closed' && !closedAt) return true;
  return false;
}

/**
 * Run the Hiring Freeze scenario
 */
export function runHiringFreezeScenario(
  input: ScenarioInput,
  context: ScenarioContext
): ScenarioOutput {
  const params = input.parameters as HiringFreezeParams;
  const citations: Citation[] = [];
  const now = new Date();

  // Step 1: Validate scenario-specific gates
  const gating = validateHiringFreezeGates(params, context);
  if (!gating.passed) {
    return createBlockedOutput(input, gating.blocked!);
  }

  // Step 2: Identify affected pipeline.
  // A freeze can only affect candidates still in the process. Hired, rejected
  // and withdrawn candidates are history — counting them inflated every
  // downstream number on a real ATS pull, where they are the vast majority.
  const affectedReqs = filterReqsByScope(context.requisitions, params.scope);
  if (affectedReqs.length === 0) {
    return createBlockedOutput(input, {
      reason: 'Cannot run Hiring Freeze scenario',
      missing_data: [{
        field: 'freeze_scope',
        description: describeEmptyScope(params.scope),
        required_for: 'The freeze needs at least one open requisition in scope',
      }],
      fix_instructions: ['Widen the scope, or pick a value that matches open requisitions'],
    });
  }
  const affectedCandidates = getCandidatesForReqs(affectedReqs, context.candidates)
    .filter(c => !isTerminalStage(c.current_stage));

  // Citation: Affected scope
  citations.push({
    key_path: 'freeze_scope.affected_reqs_count',
    label: 'Affected requisitions',
    value: affectedReqs.length,
    source_service: 'scenario_library',
  });
  citations.push({
    key_path: 'freeze_scope.affected_candidates_count',
    label: 'Affected candidates still in process',
    value: affectedCandidates.length,
    source_service: 'scenario_library',
  });

  // Step 3: Measure attrition. The weekly rate at which candidates withdraw is
  // read off this workspace's own history (see scenarioAttrition); there is no
  // assumed decay curve.
  const attrition = measureWithdrawalRate(context.candidates, now);
  if (attrition.weeklyRate === null) {
    return createBlockedOutput(input, {
      reason: 'Cannot run Hiring Freeze scenario',
      missing_data: [{
        field: 'withdrawal_history',
        description: `No candidate was in process with a known applied date in the last ${attrition.lookbackDays} days`,
        required_for: 'The weekly withdrawal rate is measured from candidate applied and withdrawn dates',
      }],
      fix_instructions: ['Import applied and withdrawn dates on candidates'],
    });
  }
  // Withdrawals on record but none of them dated: the rate would read the
  // missing withdrawn dates as "nobody withdrew". That is a missing field, so
  // the scenario says so instead of reporting no change. (Dated withdrawals,
  // however few, are a measured rate: the result stands with its caveat.)
  if (attrition.withdrawals === 0 && attrition.excludedWithdrawalNoDate > 0) {
    return createBlockedOutput(input, {
      reason: 'Cannot run Hiring Freeze scenario',
      missing_data: [{
        field: 'withdrawn_at',
        description: `${attrition.excludedWithdrawalNoDate.toLocaleString()} withdrawn ${attrition.excludedWithdrawalNoDate === 1 ? 'candidate has' : 'candidates have'} no withdrawal date, and none in the last ${attrition.lookbackDays} days has one`,
        required_for: 'The weekly withdrawal rate counts withdrawals by their withdrawn date',
      }],
      fix_instructions: ['Import the withdrawn date on withdrawn candidates (Withdrawn Date / Withdrawal Date column)'],
    });
  }
  const weeklyRate = attrition.weeklyRate;
  const currentDaysInProcess = calculateAverageDaysInProcess(affectedCandidates, context);
  if (currentDaysInProcess === null) {
    return createBlockedOutput(input, {
      reason: 'Cannot run Hiring Freeze scenario',
      missing_data: [{
        field: 'candidate_applied_at',
        description: 'No affected candidate has an applied date',
        required_for: 'Days in process is measured from the applied date',
      }],
      fix_instructions: ['Import applied dates on candidates'],
    });
  }
  const projectedDaysInProcess = currentDaysInProcess + (params.freeze_weeks * 7);
  // Share of today's candidates still in process after the freeze.
  const survivingShare = weeklyRate >= 1 ? 0 : Math.pow(1 - weeklyRate, params.freeze_weeks);

  // Citation: Attrition and days in process
  citations.push({
    key_path: 'velocity.current_days_in_process',
    label: 'Current avg days in process',
    value: Math.round(currentDaysInProcess),
    source_service: 'velocity_analysis',
  });
  citations.push({
    key_path: 'velocity.projected_days_in_process',
    label: 'Projected avg days after freeze',
    value: Math.round(projectedDaysInProcess),
    source_service: 'scenario_library',
  });
  citations.push({
    key_path: 'attrition.weekly_withdraw_rate',
    label: `Share of candidates in process who withdraw per week (last ${attrition.lookbackDays} days)`,
    value: formatWeeklyRate(weeklyRate),
    source_service: 'velocity_analysis',
  });
  citations.push({
    key_path: 'attrition.withdrawals',
    label: `Candidate withdrawals in the last ${attrition.lookbackDays} days`,
    value: attrition.withdrawals,
    source_service: 'velocity_analysis',
  });
  citations.push({
    key_path: 'attrition.candidate_weeks',
    label: 'Candidate-weeks in process behind that rate',
    value: Math.round(attrition.candidateWeeks),
    source_service: 'velocity_analysis',
  });
  const noDate = attrition.excludedWithdrawalNoDate + attrition.excludedOtherNoDate
    + attrition.excludedNoAppliedDate + attrition.excludedInvalidSequence;
  citations.push({
    key_path: 'attrition.excluded_candidates',
    label: 'Candidates left out of the rate (no applied date, no outcome date, or dates out of order)',
    value: noDate,
    source_service: 'velocity_analysis',
  });
  citations.push({
    key_path: 'attrition.surviving_share',
    label: `Share of candidates still in process after ${params.freeze_weeks} weeks`,
    value: `${Math.round(survivingShare * 100)}%`,
    source_service: 'scenario_library',
  });

  // Step 4: Expected hires, from the measured funnel. Each active candidate's
  // chance of becoming a hire is the product of measured stage conversion from
  // their stage through OFFER -> HIRED (which already includes acceptance).
  const funnelRates = context.benchmarks?.funnel_conversion_rates ?? {};
  const yieldResult = calculateExpectedHires(affectedCandidates, funnelRates);
  if (yieldResult.measuredCandidates === 0) {
    return createBlockedOutput(input, {
      reason: 'Cannot run Hiring Freeze scenario',
      missing_data: [{
        field: 'funnel_conversion',
        description: 'No candidate in scope sits at a stage with a measured path to hire',
        required_for: 'Expected hires multiply the measured stage-to-stage conversion rates',
      }],
      fix_instructions: ['Need stage progression events through offer and hire'],
    });
  }
  const currentExpectedHires = yieldResult.expectedHires;
  const projectedExpectedHires = currentExpectedHires * survivingShare;
  const expectedHiresDelta = projectedExpectedHires - currentExpectedHires;

  // Citation: Expected hires
  citations.push({
    key_path: 'forecast.expected_hires_current',
    label: 'Current expected hires',
    value: Math.round(currentExpectedHires * 10) / 10,
    source_service: 'forecasting_service',
  });
  citations.push({
    key_path: 'forecast.expected_hires_projected',
    label: 'Projected expected hires after freeze',
    value: Math.round(projectedExpectedHires * 10) / 10,
    source_service: 'scenario_library',
  });
  citations.push({
    key_path: 'forecast.candidates_not_measured',
    label: 'Candidates in scope with no measured path to hire (left out of expected hires)',
    value: yieldResult.notMeasured,
    source_service: 'forecasting_service',
  });

  // Step 5: Calculate pipeline gap impact
  const currentPipelineGap = affectedReqs.length - currentExpectedHires;
  const projectedPipelineGap = affectedReqs.length - projectedExpectedHires;
  const pipelineGapDelta = projectedPipelineGap - currentPipelineGap;

  // Citation: Pipeline gap
  citations.push({
    key_path: 'forecast.pipeline_gap_current',
    label: 'Current pipeline gap',
    value: Math.round(currentPipelineGap),
    source_service: 'forecasting_service',
  });
  citations.push({
    key_path: 'forecast.pipeline_gap_projected',
    label: 'Projected pipeline gap after freeze',
    value: Math.round(projectedPipelineGap),
    source_service: 'scenario_library',
  });

  // Step 6: Calculate capacity impact (freed capacity)
  const freedCapacity = calculateFreedCapacity(affectedReqs, context);
  const teamCapacity = context.capacityAnalysis?.team_capacity || 0;
  const utilizationDelta = teamCapacity > 0 && freedCapacity !== null
    ? -freedCapacity / teamCapacity
    : null;

  // Citation: Capacity
  citations.push({
    key_path: 'capacity.freed_hours',
    label: 'Freed recruiter capacity (hours/week)',
    value: freedCapacity !== null ? Math.round(freedCapacity * 10) / 10 : '\u2013',
    source_service: 'scenario_library',
  });

  // Step 7: Determine feasibility
  const feasibility = determineFreezeImpact({
    // Measured share of expected hires lost to withdrawals (negative = loss).
    dropShare: currentExpectedHires > 0 ? expectedHiresDelta / currentExpectedHires : null,
    expectedHiresDelta,
    currentExpectedHires,
    candidateAction: params.candidate_action,
  });

  // Step 8: Identify bottlenecks
  const bottlenecks = identifyFreezeBottlenecks({
    attrition,
    freezeWeeks: params.freeze_weeks,
    projectedDaysInProcess,
    currentExpectedHires,
    expectedHiresDelta,
  });

  // Step 9: Calculate confidence
  const sampleSizes: SampleSize[] = [
    // The withdrawals behind the weekly rate. MIN_OFFERS_FOR_DECAY is the
    // existing minimum-observations constant for this model; it now applies to
    // the measured withdrawals rather than to an offer cohort.
    buildSampleSize('withdrawals_observed', attrition.withdrawals, MIN_OFFERS_FOR_DECAY),
    // Every affected candidate still in process, whatever the stage. The
    // confidence card prints this key as words, so it must read as the
    // population it counts; the action plan's "candidates in interview
    // stages" is a narrower count of the same scenario.
    buildSampleSize('affected_candidates_in_any_active_stage', affectedCandidates.length, 20),
  ];
  const confidence = calculateConfidence(sampleSizes);
  if (yieldResult.notMeasured > 0) {
    confidence.reasons.push(
      `${yieldResult.notMeasured} candidates have no measured path to hire and are not in expected hires`
    );
  }

  // Step 10: Generate action plan
  const activeCandidatesInInterviews = countCandidatesInActiveStages(affectedCandidates);
  const uniqueHMs = getUniqueHMsForReqs(affectedReqs);
  const actionPlan = generateHiringFreezeActions(
    params,
    uniqueHMs.map(hmId => ({ req_id: 'general', hiring_manager_id: hmId })),
    activeCandidatesInInterviews
  );

  // Step 11: Generate deep links
  const deepLinks = generateDeepLinks('hiring_freeze', params, feasibility);

  const offerToHire = funnelRates['OFFER'];

  return {
    scenario_id: 'hiring_freeze',
    scenario_name: `${params.freeze_weeks}-week hiring freeze`,
    generated_at: now,
    feasibility,
    deltas: {
      expected_hires_delta: Math.round(expectedHiresDelta),
      // Offers behind the hires delta, at the measured OFFER -> HIRED rate.
      // That rate already includes acceptance, so it is the only divisor; with
      // no measured rate (or 0%) there is no offers-per-hire ratio to quote.
      offers_delta: offerToHire !== undefined && offerToHire > 0
        ? Math.round(expectedHiresDelta / offerToHire)
        : null,
      pipeline_gap_delta: Math.round(pipelineGapDelta),
      time_to_offer_delta: params.freeze_weeks * 7, // Days added to all timelines
    },
    bottlenecks,
    // No measured per-req workload = no utilization claim to make.
    resource_impact: utilizationDelta === null ? null : {
      team_utilization_delta: utilizationDelta,
      recruiter_impacts: [], // Detailed breakdown not needed for freeze
    },
    action_plan: actionPlan,
    confidence,
    citations: collectCitations(citations),
    deep_links: deepLinks,
    blocked: null,
  };
}

/**
 * Validate scenario-specific gates for Hiring Freeze
 */
function validateHiringFreezeGates(
  params: HiringFreezeParams,
  context: ScenarioContext
): { passed: boolean; blocked: { reason: string; missing_data: any[]; fix_instructions: string[] } | null } {
  const missing_data: any[] = [];
  const fix_instructions: string[] = [];

  // Gate 1: Active pipeline (≥10 candidates in active stages) - lowered threshold
  const activeCandidates = context.candidates.filter(
    c => !isTerminalStage(c.current_stage)
  );
  if (activeCandidates.length < 10) {
    missing_data.push({
      field: 'active_pipeline',
      description: `Only ${activeCandidates.length} candidates in active stages`,
      required_for: 'Need active candidate pipeline data for freeze impact analysis',
    });
    fix_instructions.push('Need active candidate pipeline data');
  }

  // The accept-rate and offer-cohort gates are gone: expected hires and
  // attrition are measured from the funnel and withdrawal history, and each
  // reports its own sample (a thin one lowers confidence rather than blocking).

  // Gate 2: Applied dates. Days-in-process is measured from applied_at.
  const withAppliedAt = activeCandidates.filter(c => c.applied_at !== null).length;
  if (withAppliedAt === 0) {
    missing_data.push({
      field: 'candidate_applied_at',
      description: 'No active candidate has an applied date',
      required_for: 'Days in process is measured from the applied date',
    });
    fix_instructions.push('Import applied dates on candidates');
  }

  if (missing_data.length > 0) {
    return {
      passed: false,
      blocked: {
        reason: 'Cannot run Hiring Freeze scenario',
        missing_data,
        fix_instructions,
      },
    };
  }

  return { passed: true, blocked: null };
}

/**
 * Filter requisitions by freeze scope
 */
function filterReqsByScope(
  requisitions: ScenarioContext['requisitions'],
  scope: HiringFreezeParams['scope']
): ScenarioContext['requisitions'] {
  const openReqs = requisitions.filter(r => isOpenReq(r.status, r.closed_at));

  switch (scope.type) {
    case 'ALL':
      return openReqs;
    case 'FUNCTION':
      return openReqs.filter(r =>
        r.job_family?.toLowerCase() === scope.filter_value?.toLowerCase()
      );
    case 'LEVEL':
      return openReqs.filter(r =>
        r.level?.toLowerCase() === scope.filter_value?.toLowerCase()
      );
    case 'SPECIFIC_REQS':
      const reqIds = scope.filter_value?.split(',').map(id => id.trim()) || [];
      return openReqs.filter(r => reqIds.includes(r.req_id));
    default:
      return openReqs;
  }
}

/**
 * Get candidates for affected requisitions
 */
function getCandidatesForReqs(
  affectedReqs: ScenarioContext['requisitions'],
  candidates: ScenarioContext['candidates']
): ScenarioContext['candidates'] {
  const reqIds = new Set(affectedReqs.map(r => r.req_id));
  return candidates.filter(c => reqIds.has(c.req_id));
}

/**
 * Calculate average days in process for candidates
 */
function calculateAverageDaysInProcess(
  candidates: ScenarioContext['candidates'],
  context: ScenarioContext
): number | null {
  const now = new Date();
  const daysInProcess = candidates
    .filter(c => c.applied_at !== null)
    .map(c => calendarDays(now, new Date(c.applied_at!)));

  // No applied date in the cohort = nothing measured. Null, not 14.
  if (daysInProcess.length === 0) return null;

  return daysInProcess.reduce((sum, d) => sum + d, 0) / daysInProcess.length;
}

/** "1.8%" — one decimal, because weekly withdrawal rates are small. */
function formatWeeklyRate(rate: number): string {
  return `${(rate * 100).toFixed(1)}%`;
}

/**
 * The funnel spine the benchmarks are measured on (scenarioContextBuilder).
 * `funnel_conversion_rates` is keyed by the FROM stage: rates['OFFER'] is
 * OFFER -> HIRED, which already includes the candidate saying yes.
 */
const HIRE_PATH = ['APPLIED', 'SCREEN', 'HM_SCREEN', 'ONSITE', 'OFFER'];

/**
 * Chance an active candidate at `stage` ends as a hire: the product of measured
 * conversion from their stage through OFFER -> HIRED. null when the stage is not
 * on the spine or any rate on the path is unmeasured — "not measured", never 0
 * and never 1.
 *
 * FINAL is not a link in the measured chain (tenants that skip it would show a
 * 0% ONSITE conversion), so a candidate at FINAL is scored like one at ONSITE:
 * ONSITE->OFFER then OFFER->HIRED. That UNDERSTATES their chance (they have
 * already cleared part of ONSITE) but invents no number; using OFFER->HIRED alone
 * would assume they are certain to get an offer. The share of hires lost to
 * withdrawals does not depend on this level.
 */
function hireYieldFromStage(stage: string, rates: Record<string, number>): number | null {
  const upper = (stage || '').toUpperCase();
  const start = HIRE_PATH.indexOf(upper === 'FINAL' ? 'ONSITE' : upper);
  if (start === -1) return null;
  let product = 1;
  for (let i = start; i < HIRE_PATH.length; i++) {
    const rate = rates[HIRE_PATH[i]];
    if (rate === undefined || rate === null || !Number.isFinite(rate)) return null;
    product *= rate;
  }
  return product;
}

/**
 * Expected hires from the candidates still in process. Candidates with no
 * measured path are counted in `notMeasured` and contribute nothing — they are
 * unknown, not zero.
 */
function calculateExpectedHires(
  candidates: ScenarioContext['candidates'],
  rates: Record<string, number>
): { expectedHires: number; measuredCandidates: number; notMeasured: number } {
  let expectedHires = 0;
  let measuredCandidates = 0;
  let notMeasured = 0;
  for (const c of candidates) {
    const yieldFromStage = hireYieldFromStage(c.current_stage, rates);
    if (yieldFromStage === null) { notMeasured++; continue; }
    expectedHires += yieldFromStage;
    measuredCandidates++;
  }
  return { expectedHires, measuredCandidates, notMeasured };
}

/**
 * Weekly recruiter hours released by freezing these reqs.
 *
 * Per-req hours come from the lifecycle workload model (the Capacity tab's
 * model). Reqs the model did not break down fall back to the measured mean
 * hours per open req; with nothing measured at all the answer is null and the
 * scenario makes no capacity claim.
 */
function calculateFreedCapacity(
  affectedReqs: ScenarioContext['requisitions'],
  context: ScenarioContext
): number | null {
  const fallback = meanHoursPerOpenReq(context);
  let total = 0;
  let measured = false;

  for (const req of affectedReqs) {
    const hours = typeof req.workload_hours === 'number' && req.workload_hours > 0
      ? req.workload_hours
      : fallback;
    if (hours === null) continue;
    total += hours;
    measured = true;
  }

  return measured ? total : null;
}

/** Why a scope matched no open requisition, in the user's own terms. */
function describeEmptyScope(scope: HiringFreezeParams['scope']): string {
  switch (scope.type) {
    case 'FUNCTION':
      return `No open requisition has the job family "${scope.filter_value}"`;
    case 'LEVEL':
      return `No open requisition has the level "${scope.filter_value}"`;
    case 'SPECIFIC_REQS':
      return 'None of those requisition IDs match an open requisition';
    default:
      return 'There are no open requisitions to freeze';
  }
}

/**
 * Determine feasibility of the freeze.
 *
 * The thresholds keep their old values (ACCEPT_RATE_DROP_*, -10%). They used to
 * apply to a drop in an invented accept-rate decay; they now apply to the
 * MEASURED share of expected hires lost to candidates withdrawing during the
 * freeze. Same numbers, new (measured) quantity.
 */
function determineFreezeImpact(inputs: {
  /**
   * Expected-hires change as a share of current expected hires (-0.2 = a fifth
   * lost). null when there are no expected hires to lose.
   */
  dropShare: number | null;
  expectedHiresDelta: number;
  currentExpectedHires: number;
  candidateAction: HiringFreezeParams['candidate_action'];
}): Feasibility {
  const { dropShare, expectedHiresDelta, currentExpectedHires, candidateAction } = inputs;

  // Rule 1: If losing >50% of expected hires, impossible to recover
  if (currentExpectedHires > 0 && expectedHiresDelta < currentExpectedHires * ACCEPT_RATE_DROP_IMPOSSIBLE) {
    return 'IMPOSSIBLE';
  }

  // Rule 2: If more than a fifth of expected hires are lost, high risk
  if (dropShare !== null && dropShare < ACCEPT_RATE_DROP_AT_RISK) {
    return 'AT_RISK';
  }

  // Rule 3: Soft-rejecting or withdrawing candidates raises the bar
  if (candidateAction !== 'HOLD' && dropShare !== null && dropShare < -0.10) {
    return 'AT_RISK';
  }

  // Rule 4: Moderate impact is on track with caveats
  return 'ON_TRACK';
}

/**
 * Identify bottlenecks from the freeze
 */
function identifyFreezeBottlenecks(inputs: {
  attrition: WithdrawalRate;
  freezeWeeks: number;
  projectedDaysInProcess: number;
  currentExpectedHires: number;
  expectedHiresDelta: number;
}): Bottleneck[] {
  const {
    attrition,
    freezeWeeks,
    projectedDaysInProcess,
    currentExpectedHires,
    expectedHiresDelta,
  } = inputs;
  const bottlenecks: Bottleneck[] = [];
  let rank = 1;

  // Bottleneck 1: Candidates withdraw while they wait. Measured as the SHARE of
  // expected hires lost, and the sentence quotes the rate and what it came from.
  const dropShare = currentExpectedHires > 0 ? expectedHiresDelta / currentExpectedHires : null;
  if (dropShare !== null && attrition.weeklyRate !== null && dropShare < -0.10 && rank <= 3) {
    const severity = dropShare < -0.30 ? 'CRITICAL' :
                     dropShare < -0.20 ? 'HIGH' : 'MEDIUM';
    bottlenecks.push({
      rank: rank++ as 1 | 2 | 3,
      constraint_type: 'VELOCITY_DECAY',
      description: `${formatWeeklyRate(attrition.weeklyRate)} of candidates in process withdraw each week `
        + `(${attrition.withdrawals.toLocaleString()} withdrawals over ${Math.round(attrition.candidateWeeks).toLocaleString()} candidate-weeks); `
        + `a ${freezeWeeks}-week freeze loses ${Math.round(Math.abs(dropShare) * 100)}% of expected hires`,
      severity,
      evidence: {
        metric_key: 'attrition.weekly_withdraw_rate',
        current_value: `${Math.round(dropShare * 100)}%`,
        threshold: '-10%',
        source_citation: 'velocity_analysis',
      },
      mitigation: 'Keep candidates warm with regular communication',
    });
  }

  // Bottleneck 2: Extended time in process
  if (projectedDaysInProcess > 56 && rank <= 3) {
    bottlenecks.push({
      rank: rank++ as 1 | 2 | 3,
      constraint_type: 'VELOCITY_DECAY',
      description: `Candidates will be in process for ${Math.round(projectedDaysInProcess)} days (>8 weeks)`,
      severity: projectedDaysInProcess > 70 ? 'HIGH' : 'MEDIUM',
      evidence: {
        metric_key: 'velocity.projected_days_in_process',
        current_value: Math.round(projectedDaysInProcess),
        threshold: 56,
        source_citation: 'scenario_library',
      },
      mitigation: 'Plan for aggressive re-engagement post-freeze',
    });
  }

  // Bottleneck 3: Pipeline gap increase
  if (currentExpectedHires > 0 && expectedHiresDelta < -2 && rank <= 3) {
    const lossPct = Math.round(Math.abs(expectedHiresDelta) / currentExpectedHires * 100);
    bottlenecks.push({
      rank: rank++ as 1 | 2 | 3,
      constraint_type: 'PIPELINE_DEPTH',
      description: `Expected to lose ${Math.round(Math.abs(expectedHiresDelta))} hires (${lossPct}% of current forecast)`,
      severity: lossPct > 40 ? 'CRITICAL' : lossPct > 25 ? 'HIGH' : 'MEDIUM',
      evidence: {
        metric_key: 'forecast.expected_hires_delta',
        current_value: Math.round(expectedHiresDelta),
        threshold: 0,
        source_citation: 'scenario_library',
      },
      mitigation: 'Prioritize top candidates for immediate offers pre-freeze',
    });
  }

  // Bottleneck 4: Too few withdrawals behind the rate
  if (attrition.withdrawals < MIN_OFFERS_FOR_DECAY && rank <= 3) {
    bottlenecks.push({
      rank: rank++ as 1 | 2 | 3,
      constraint_type: 'FORECAST_CONFIDENCE',
      description: `Only ${attrition.withdrawals} candidate withdrawals in the last ${attrition.lookbackDays} days (need ${MIN_OFFERS_FOR_DECAY}); the weekly withdrawal rate is a rough estimate`,
      severity: 'MEDIUM',
      evidence: {
        metric_key: 'attrition.withdrawals',
        current_value: attrition.withdrawals,
        threshold: MIN_OFFERS_FOR_DECAY,
        source_citation: 'velocity_analysis',
      },
      mitigation: 'Treat projections as rough estimates',
    });
  }

  return bottlenecks;
}

/**
 * Count candidates in active interview stages
 */
function countCandidatesInActiveStages(candidates: ScenarioContext['candidates']): number {
  const activeStages = ['SCREEN', 'HM_SCREEN', 'ONSITE', 'FINAL'];
  return candidates.filter(c => activeStages.includes(c.current_stage)).length;
}

/**
 * Get unique hiring manager IDs for affected reqs
 */
function getUniqueHMsForReqs(reqs: ScenarioContext['requisitions']): string[] {
  const hmIds = new Set<string>();
  for (const req of reqs) {
    if (req.hiring_manager_id) {
      hmIds.add(req.hiring_manager_id);
    }
  }
  return Array.from(hmIds);
}
