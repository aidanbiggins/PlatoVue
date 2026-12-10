// Waterfall Engine — v3.0 Operational Hiring Plan
//
// Backward-pass model: target start date → stage-by-stage volume, effort,
// calendar windows, and capacity utilization. When the math doesn't work,
// surfaces exactly where and by how much.

import { CanonicalStage } from '../types/entities';
import { formatUTCDate, toUTCDateOnly } from '../types/onTrackPlanTypes';
import type { OracleCapacityProfile } from '../types/capacityTypes';
import type { CohortBenchmark } from '../types/forecastingTypes';
import {
  InfeasibleError,
  type BottleneckSummary,
  type Commitment,
  type CommitmentOwner,
  type HiringWaterfall,
  type PrecomputedRange,
  type ResolutionOption,
  type StageEffortConfig,
  type StageOwnerType,
  type StageStatus,
  type WaterfallConfidence,
  type WaterfallInput,
  type WaterfallProvenance,
  type WaterfallStage,
  type WaterfallStatus,
} from '../types/waterfallTypes';
import { subtractBusinessDays, calendarToBusinessDays, countBusinessDays } from './calendarUtils';

// ===== CONSTANTS =====

const WATERFALL_STAGES: string[] = [
  'SOURCING',
  CanonicalStage.SCREEN,
  CanonicalStage.HM_SCREEN,
  CanonicalStage.ONSITE,
  CanonicalStage.OFFER,
];

const STAGE_LABELS: Record<string, string> = {
  'SOURCING': 'Sourcing',
  [CanonicalStage.SCREEN]: 'Recruiter Screen',
  [CanonicalStage.HM_SCREEN]: 'HM Screen',
  [CanonicalStage.ONSITE]: 'Onsite + Debrief',
  [CanonicalStage.OFFER]: 'Offer',
};

const OWNER_LABELS: Record<StageOwnerType, string> = {
  recruiter: 'Recruiter',
  hm: 'Hiring Manager',
  panel: 'Interview Panel',
  candidate: 'Candidate',
  system: 'System',
};

const STAGE_EFFORT_DEFAULTS: Record<string, StageEffortConfig> = {
  'SOURCING':                    { effortPerCandidateMinutes: 3,  ownerType: 'recruiter', participantCount: 1 },
  [CanonicalStage.SCREEN]:      { effortPerCandidateMinutes: 30, ownerType: 'recruiter', participantCount: 1 },
  [CanonicalStage.HM_SCREEN]:   { effortPerCandidateMinutes: 45, ownerType: 'hm',        participantCount: 1 },
  [CanonicalStage.ONSITE]:      { effortPerCandidateMinutes: 45, ownerType: 'panel',     participantCount: 5 },
  [CanonicalStage.OFFER]:       { effortPerCandidateMinutes: 30, ownerType: 'recruiter', participantCount: 1 },
};

const DEFAULT_SOURCING_CONVERSION = 0.10;

const RESOURCE_AVAILABILITY_DEFAULTS: Record<StageOwnerType, { availableHoursPerWeek: number }> = {
  recruiter: { availableHoursPerWeek: 30 },
  hm:        { availableHoursPerWeek: 6 },
  panel:     { availableHoursPerWeek: 4 },
  candidate: { availableHoursPerWeek: Infinity },
  system:    { availableHoursPerWeek: Infinity },
};

const UTIL_TIGHT = 80;
const UTIL_BREAKS = 100;
const UTIL_INFEASIBLE = 300;
const MIN_WINDOW_CALENDAR_DAYS = 3;
const MIN_CONVERSION_RATE = 0.01;
const MAX_AVAILABLE_HOURS = 40;
const DEFAULT_SOURCING_WINDOW_DAYS = 14;
/**
 * What a stage with no history in its cohort is planned with. These are
 * assumptions, not measurements, so every plan that uses one says which
 * stages it used them for (buildProvenance), under the stage table.
 */
const ASSUMED_STAGE_DAYS = 7;
const ASSUMED_PASS_RATE = 0.5;

// ===== PUBLIC API =====

export function computeWaterfall(input: WaterfallInput): HiringWaterfall {
  return buildWaterfall(input, false);
}

export function computeBaselineWaterfall(input: WaterfallInput): HiringWaterfall {
  return buildWaterfall(input, true);
}

export function precomputeWaterfallRange(
  input: Omit<WaterfallInput, 'targetStartDate'>,
  days: number = 180,
): PrecomputedRange {
  const start = performance.now();
  const sweepStart = toUTCDateOnly(input.asOfDate);
  const results = new Map<string, HiringWaterfall | null>();
  const infeasibleDates = new Set<string>();

  for (let d = 0; d <= days; d++) {
    const targetDate = new Date(sweepStart.getTime() + d * 86400000);
    const dateStr = targetDate.toISOString().slice(0, 10);
    try {
      const wf = computeWaterfall({ ...input, targetStartDate: targetDate });
      results.set(dateStr, wf);
    } catch (e) {
      if (e instanceof InfeasibleError) {
        results.set(dateStr, null);
        infeasibleDates.add(dateStr);
      } else {
        results.set(dateStr, null);
        infeasibleDates.add(dateStr);
      }
    }
  }

  const sweepEnd = new Date(sweepStart.getTime() + days * 86400000);
  return {
    sweepStartDate: sweepStart,
    sweepEndDate: sweepEnd,
    results,
    infeasibleDates,
    sweepDurationMs: performance.now() - start,
  };
}

export function queryPrecomputed(
  range: PrecomputedRange,
  date: Date,
): HiringWaterfall | null | undefined {
  const dateStr = toUTCDateOnly(date).toISOString().slice(0, 10);
  if (!range.results.has(dateStr)) return undefined; // out of range
  return range.results.get(dateStr) ?? null;          // null = infeasible
}

/**
 * Find the nearest non-infeasible date in a precomputed range.
 * Includes off_track dates (achievable but behind schedule).
 * Scans forward from the sweep start. Returns null if no such date exists.
 */
export function findNearestFeasibleDate(
  precomputed: PrecomputedRange,
): { date: Date; waterfall: HiringWaterfall } | null {
  for (const [dateStr, wf] of precomputed.results) {
    // A null overallStatus is ungraded (unknown capacity), not feasible.
    if (wf && wf.overallStatus != null && wf.overallStatus !== 'infeasible') {
      return { date: new Date(dateStr + 'T00:00:00Z'), waterfall: wf };
    }
  }
  return null;
}

/**
 * Earliest date where the waterfall is achievable (on_track or at_risk).
 * Excludes infeasible and off_track dates. Returns null if none exists in the sweep.
 * Used as the projected fill date for the slider ETA marker.
 */
export function findEtaDate(precomputed: PrecomputedRange): Date | null {
  for (const [dateStr, wf] of precomputed.results) {
    if (wf && wf.overallStatus != null && wf.overallStatus !== 'off_track' && wf.overallStatus !== 'infeasible') {
      return new Date(dateStr + 'T00:00:00Z');
    }
  }
  return null;
}

// ===== CORE ENGINE =====

function buildWaterfall(input: WaterfallInput, isBaseline: boolean): HiringWaterfall {
  const {
    targetStartDate, targetHires, currentPipelineByStage, currentCandidateIdsByStage,
    benchmark, capacityProfile, recruiterId, hmId,
    recruiterName, hmName, asOfDate, observedWeeklyInflow,
  } = input;

  // Evidence for `volumeCurrent`: the ids the caller counted, attached only
  // when they agree with the count.
  const currentIdsFor = (count: number, ...stages: string[]): string[] | undefined => {
    if (!currentCandidateIdsByStage) return undefined;
    const ids = stages.flatMap(stage => currentCandidateIdsByStage[stage] ?? []);
    return ids.length === count ? ids : undefined;
  };

  // Build conversion rate map from benchmark
  const conversionRates = buildConversionRateMap(benchmark, observedWeeklyInflow);
  const stageDurations = buildStageDurationMap(benchmark);

  // Backward pass: OFFER → SOURCING
  const stagesReversed: WaterfallStage[] = [];
  let windowEnd = toUTCDateOnly(targetStartDate);
  let previousVolumeNeeded = 0;

  // Early guard: target date on or before today is infeasible (non-baseline only)
  const today = toUTCDateOnly(asOfDate);
  if (!isBaseline && windowEnd <= today) {
    throw new InfeasibleError('calendar', 'ALL', 'Target date is on or before today');
  }

  const reversedOrder = [...WATERFALL_STAGES].reverse(); // OFFER → SOURCING

  for (let i = 0; i < reversedOrder.length; i++) {
    const stageKey = reversedOrder[i];
    const effortConfig = STAGE_EFFORT_DEFAULTS[stageKey];
    const convRate = conversionRates[stageKey];

    // a. Volume needed
    let volumeNeeded: number;
    if (i === 0) {
      // OFFER: need enough to produce targetHires
      volumeNeeded = targetHires / convRate;
    } else {
      // Each prior stage needs enough to produce the next stage's volume
      volumeNeeded = previousVolumeNeeded / convRate;
    }

    // b. Volume current
    let volumeCurrent: number;
    let currentCandidateIds: string[] | undefined;
    if (stageKey === 'SOURCING') {
      // SOURCING: APPLIED + LEAD candidates represent sourced pipeline
      volumeCurrent = (currentPipelineByStage[CanonicalStage.APPLIED] ?? 0)
                    + (currentPipelineByStage[CanonicalStage.LEAD] ?? 0);
      currentCandidateIds = currentIdsFor(volumeCurrent, CanonicalStage.APPLIED, CanonicalStage.LEAD);
    } else {
      volumeCurrent = currentPipelineByStage[stageKey] ?? 0;
      currentCandidateIds = currentIdsFor(volumeCurrent, stageKey);
    }
    const volumeGap = Math.max(0, volumeNeeded - volumeCurrent);

    // c. Effort total hours
    const effortTotalHours = volumeNeeded * effortConfig.effortPerCandidateMinutes * effortConfig.participantCount / 60;

    // d. Derive availability
    // Baseline models an unconstrained calendar: capacity is deliberately not
    // applied, so it is reported as unknown rather than as 0% utilization.
    const { availableHrs, source } = isBaseline
      ? { availableHrs: null as number | null, source: 'default' as const }
      : deriveAvailability(stageKey, effortConfig, capacityProfile);

    // e. Window duration (calendar days)
    let windowDurationCalDays: number;
    if (stageKey === 'SOURCING') {
      if (isBaseline) {
        windowDurationCalDays = DEFAULT_SOURCING_WINDOW_DAYS;
      } else {
        // Effort-driven: how many weeks needed at available hours
        const weeksFromEffort = availableHrs != null
          ? Math.ceil(effortTotalHours / availableHrs)
          : 1;
        windowDurationCalDays = Math.max(MIN_WINDOW_CALENDAR_DAYS, weeksFromEffort * 7);
      }
    } else {
      const benchmarkDuration = stageDurations[stageKey]?.medianDays ?? ASSUMED_STAGE_DAYS;
      const effortWeeks = availableHrs != null
        ? Math.ceil(effortTotalHours / availableHrs)
        : 1;
      windowDurationCalDays = Math.max(
        MIN_WINDOW_CALENDAR_DAYS,
        benchmarkDuration,
        effortWeeks * 7,
      );
    }

    // f. Calendar window (ideal, before clamping)
    const idealWindowBizDays = Math.max(1, calendarToBusinessDays(windowDurationCalDays));
    let windowStart = subtractBusinessDays(windowEnd, idealWindowBizDays);
    let windowBizDays = idealWindowBizDays;
    let compressed = false;

    // g. Clamp to today if window starts before asOfDate (non-baseline only)
    if (!isBaseline && windowStart < today) {
      windowStart = today;
      windowBizDays = Math.max(1, countBusinessDays(today, windowEnd));
      compressed = true;
    }

    // h. Capacity (recomputed with actual window after clamping)
    const weeksInWindow = Math.max(1, windowBizDays / 5);
    const requiredHoursPerWeek = effortTotalHours / weeksInWindow;
    const utilizationPercent = utilizationOrNull(requiredHoursPerWeek, availableHrs);

    const stageStatus: StageStatus = stageStatusFor(utilizationPercent);

    // i. Capacity infeasibility check (skip for baseline)
    if (!isBaseline && utilizationPercent != null && utilizationPercent > UTIL_INFEASIBLE) {
      throw new InfeasibleError(
        'capacity', stageKey,
        `${STAGE_LABELS[stageKey]} requires ${utilizationPercent.toFixed(0)}% utilization (>${UTIL_INFEASIBLE}% threshold)`,
      );
    }

    const stage: WaterfallStage = {
      stage: stageKey,
      label: STAGE_LABELS[stageKey] ?? stageKey,
      ownerType: effortConfig.ownerType,
      ownerLabel: OWNER_LABELS[effortConfig.ownerType],
      volumeNeeded,
      volumeCurrent,
      volumeGap,
      ...(currentCandidateIds ? { currentCandidateIds } : {}),
      conversionRate: convRate,
      effortTotalHours,
      effortPerCandidateMinutes: effortConfig.effortPerCandidateMinutes,
      participantCount: effortConfig.participantCount,
      calendarWindow: { start: windowStart, end: windowEnd, durationBusinessDays: windowBizDays },
      capacity: {
        requiredHoursPerWeek,
        availableHoursPerWeek: availableHrs,
        utilizationPercent,
        source,
      },
      stageStatus,
      compressed,
      idealWindowDurationBusinessDays: compressed ? idealWindowBizDays : undefined,
    };

    stagesReversed.push(stage);
    previousVolumeNeeded = volumeNeeded;
    windowEnd = windowStart; // Chain to next stage (uses clamped value)
  }

  // Reverse to SOURCING → OFFER order for display
  const stages = stagesReversed.reverse();

  // Distribute surplus calendar time across stages.
  // Cap each stage at 2x its base window; leftover goes to SOURCING
  // (more sourcing time always helps volume; later stages have fixed weekly capacity).
  if (!isBaseline) {
    const totalIdealBizDays = stages.reduce((sum, s) => sum + s.calendarWindow.durationBusinessDays, 0);
    const availableBizDays = countBusinessDays(today, toUTCDateOnly(targetStartDate));

    if (availableBizDays > totalIdealBizDays) {
      const scaleFactor = availableBizDays / totalIdealBizDays;
      const MAX_EXPANSION_FACTOR = 2;

      // First pass: expand proportionally but cap at 2x base
      const expandedDays = stages.map(s => {
        const base = s.calendarWindow.durationBusinessDays;
        return Math.min(
          Math.max(1, Math.round(base * scaleFactor)),
          Math.round(base * MAX_EXPANSION_FACTOR),
        );
      });

      // Leftover surplus goes to SOURCING (index 0)
      const totalExpanded = expandedDays.reduce((sum, d) => sum + d, 0);
      if (totalExpanded < availableBizDays) {
        expandedDays[0] += availableBizDays - totalExpanded;
      }

      // Backward rechain from target with capped windows
      let wEnd = toUTCDateOnly(targetStartDate);
      for (let i = stages.length - 1; i >= 0; i--) {
        const s = stages[i];
        const bizDays = expandedDays[i];
        const wStart = subtractBusinessDays(wEnd, bizDays);

        s.calendarWindow = { start: wStart, end: wEnd, durationBusinessDays: bizDays };

        // Recompute capacity with expanded window
        const weeksInWindow = Math.max(1, bizDays / 5);
        const requiredHoursPerWeek = s.effortTotalHours / weeksInWindow;
        const utilizationPercent = utilizationOrNull(requiredHoursPerWeek, s.capacity.availableHoursPerWeek);
        s.capacity = { ...s.capacity, requiredHoursPerWeek, utilizationPercent };
        s.stageStatus = stageStatusFor(utilizationPercent);

        wEnd = wStart;
      }
    }
  }

  // Overall status
  const overallStatus = computeOverallStatus(stages);

  // Bottleneck: highest utilization among actionable stages
  const bottleneck = findBottleneck(stages);

  // Commitments
  const commitments = generateCommitments(stages, asOfDate, recruiterId, hmId, recruiterName, hmName);

  // Resolution options for breaking stages
  const resolutionOptions: ResolutionOption[] = [];
  for (const s of stages) {
    if (s.stageStatus === 'breaks') {
      resolutionOptions.push(...generateResolutionOptions(s));
    }
  }

  // Confidence
  const confidence = computeWaterfallConfidence(benchmark, stages);

  // Provenance
  const provenance = buildProvenance(benchmark, conversionRates, stageDurations, stages);

  return {
    targetStartDate: toUTCDateOnly(targetStartDate),
    targetHires,
    // UTC date-only: this value is rendered with formatUTCDate, so a wall-clock
    // instant would print tomorrow's date for viewers behind UTC after 19:00 ET.
    computedAt: toUTCDateOnly(new Date()),
    stages,
    overallStatus,
    bottleneck,
    commitments,
    confidence,
    resolutionOptions,
    provenance,
  };
}

// ===== CONVERSION RATES =====

function buildConversionRateMap(
  benchmark: CohortBenchmark,
  observedWeeklyInflow: number,
): Record<string, number> {
  const rates: Record<string, number> = {};

  for (const stageKey of WATERFALL_STAGES) {
    if (stageKey === 'SOURCING') {
      // Sourcing → Screen conversion = response/interest rate
      rates[stageKey] = DEFAULT_SOURCING_CONVERSION;
    } else {
      const benchRate = benchmark.stageConversionRates[stageKey] ?? 0;
      rates[stageKey] = Math.max(MIN_CONVERSION_RATE, benchRate || ASSUMED_PASS_RATE);
    }
  }

  return rates;
}

// ===== STAGE DURATIONS =====

function buildStageDurationMap(
  benchmark: CohortBenchmark,
): Record<string, { medianDays: number; p75Days: number }> {
  const durations: Record<string, { medianDays: number; p75Days: number }> = {};

  for (const sd of benchmark.stageDurations) {
    if (sd.medianDays === null || sd.p75Days === null) continue;
    durations[sd.stage] = { medianDays: sd.medianDays, p75Days: sd.p75Days };
  }

  return durations;
}

// ===== CAPACITY DERIVATION =====

/**
 * Weekly availability for a stage owner, or null when it is not measurable.
 *
 * Data truth: a non-finite or non-positive availability is UNKNOWN, not zero.
 * Collapsing it to 0 would make utilization 0% and score the stage 'ok', which
 * paints a stage with no measurable capacity green.
 */
function deriveAvailability(
  stageKey: string,
  effortConfig: StageEffortConfig,
  capacityProfile: OracleCapacityProfile | null,
): { availableHrs: number | null; source: 'inferred' | 'default' } {
  if (capacityProfile) {
    const throughput = getThroughputForStage(stageKey, capacityProfile);
    if (throughput > 0) {
      const hrs = Math.min(
        throughput * effortConfig.effortPerCandidateMinutes / 60,
        MAX_AVAILABLE_HOURS,
      );
      return { availableHrs: measurableHours(hrs), source: 'inferred' };
    }
  }
  return {
    availableHrs: measurableHours(RESOURCE_AVAILABILITY_DEFAULTS[effortConfig.ownerType].availableHoursPerWeek),
    source: 'default',
  };
}

/** A finite, positive hours figure, else null (unknown). */
function measurableHours(hrs: number): number | null {
  return Number.isFinite(hrs) && hrs > 0 ? hrs : null;
}

/** Utilization, or null when availability is unknown. */
function utilizationOrNull(requiredHoursPerWeek: number, availableHrs: number | null): number | null {
  return availableHrs == null ? null : (requiredHoursPerWeek / availableHrs) * 100;
}

/** Stage status from utilization. Unknown utilization stays unknown. */
function stageStatusFor(utilizationPercent: number | null): StageStatus {
  if (utilizationPercent == null) return 'unknown';
  if (utilizationPercent < UTIL_TIGHT) return 'ok';
  if (utilizationPercent < UTIL_BREAKS) return 'tight';
  return 'breaks';
}

function getThroughputForStage(
  stageKey: string,
  profile: OracleCapacityProfile,
): number {
  switch (stageKey) {
    case 'SOURCING':
      // Sourcing throughput ≈ screen throughput (recruiter does both)
      return profile.recruiter?.screens_per_week?.throughput_per_week ?? 0;
    case CanonicalStage.SCREEN:
      return profile.recruiter?.screens_per_week?.throughput_per_week ?? 0;
    case CanonicalStage.HM_SCREEN:
      return profile.hm?.interviews_per_week?.throughput_per_week
          ?? profile.recruiter?.hm_screens_per_week?.throughput_per_week ?? 0;
    case CanonicalStage.ONSITE:
      return profile.recruiter?.onsites_per_week?.throughput_per_week ?? 0;
    case CanonicalStage.OFFER:
      return profile.recruiter?.offers_per_week?.throughput_per_week ?? 0;
    default:
      return 0;
  }
}

// ===== STATUS =====

/**
 * Overall status, or null when any capacity-bearing stage is unknown.
 *
 * A green overall verdict requires every stage we can staff to be measured. One
 * unmeasured stage means the plan cannot be graded — the UI renders '—' and
 * says why. Candidate- and system-owned stages carry no staffable capacity, so
 * they are always "unknown" and are exempted here the same way findBottleneck
 * and computeWaterfallConfidence exempt them; otherwise one of them would
 * ungrade every plan.
 */
function computeOverallStatus(stages: WaterfallStage[]): WaterfallStatus | null {
  let hasBreaks = false;
  let hasTight = false;
  for (const s of stages) {
    if (s.ownerType === 'candidate' || s.ownerType === 'system') continue;
    if (s.stageStatus === 'unknown') return null;
    if (s.stageStatus === 'breaks') hasBreaks = true;
    if (s.stageStatus === 'tight') hasTight = true;
  }
  if (hasBreaks) return 'off_track';
  if (hasTight) return 'at_risk';
  return 'on_track';
}

// ===== BOTTLENECK =====

function findBottleneck(stages: WaterfallStage[]): BottleneckSummary | null {
  let maxUtil = 0;
  let bottleneckStage: WaterfallStage | null = null;

  for (const s of stages) {
    if (s.ownerType === 'candidate' || s.ownerType === 'system') continue;
    // Unknown utilization is not a bottleneck claim in either direction.
    if (s.capacity.utilizationPercent == null) continue;
    if (s.capacity.utilizationPercent > maxUtil) {
      maxUtil = s.capacity.utilizationPercent;
      bottleneckStage = s;
    }
  }

  if (!bottleneckStage || maxUtil < UTIL_TIGHT) return null;

  const available = bottleneckStage.capacity.availableHoursPerWeek;
  const surplusHrs = available == null
    ? 0
    : Math.max(0, bottleneckStage.capacity.requiredHoursPerWeek - available);

  return {
    stage: bottleneckStage.stage,
    label: bottleneckStage.label,
    ownerType: bottleneckStage.ownerType,
    utilizationPercent: maxUtil,
    surplusHoursNeeded: surplusHrs,
    description: `${bottleneckStage.ownerLabel} needs ${bottleneckStage.capacity.requiredHoursPerWeek.toFixed(1)} hrs/wk for ${bottleneckStage.label.toLowerCase()}, has ${available == null ? 'an unknown number of' : available.toFixed(1)} hrs available`,
  };
}

// ===== CONFIDENCE =====

function computeWaterfallConfidence(
  benchmark: CohortBenchmark,
  stages: WaterfallStage[],
): WaterfallConfidence {
  const hasGoodSample = benchmark.sampleSize >= 50;
  const hasMediumSample = benchmark.sampleSize >= 20;
  const allInferred = stages.every(s => s.capacity.source === 'inferred' || s.ownerType === 'candidate' || s.ownerType === 'system');

  if (hasGoodSample && allInferred) return 'high';
  if (hasMediumSample) return 'medium';
  return 'low';
}

// ===== COMMITMENT GENERATION =====

export function generateCommitments(
  stages: WaterfallStage[],
  asOfDate: Date,
  recruiterId: string,
  hmId: string,
  recruiterName: string | null,
  hmName: string | null,
): Commitment[] {
  const commitments: Commitment[] = [];

  for (const stage of stages) {
    if (stage.ownerType === 'candidate' || stage.ownerType === 'system') continue;
    if (stage.stageStatus === 'ok' && stage.volumeGap === 0) continue;

    const owner = buildOwner(stage.ownerType, recruiterId, hmId, recruiterName, hmName);
    // Calendar dates apart in the plan's own UTC date frame: the window start
    // and today are both UTC date-only, so a window clamped to today is 0.
    const daysFromNow = Math.round(
      (stage.calendarWindow.start.getTime() - toUTCDateOnly(asOfDate).getTime()) / 86400000,
    );

    commitments.push({
      id: `${stage.stage}-primary`,
      owner,
      action: generateActionDescription(stage),
      byDate: stage.calendarWindow.start,
      daysFromNow,
      urgency: daysFromNow < 7 ? 'immediate' : daysFromNow < 30 ? 'near' : 'strategic',
      stage: stage.stage,
      stageLabel: stage.label,
      volumeTarget: Math.ceil(stage.volumeNeeded),
      effortDescription: formatEffortDuration(stage.effortTotalHours, stage.calendarWindow.durationBusinessDays),
      isOverdue: daysFromNow < 0,
      isBusinessAsk: stage.ownerType !== 'recruiter',
      stageStatus: stage.stageStatus,
    });
  }

  // Sort: overdue first, then by date
  commitments.sort((a, b) => {
    if (a.isOverdue !== b.isOverdue) return a.isOverdue ? -1 : 1;
    return a.byDate.getTime() - b.byDate.getTime();
  });

  return commitments;
}

function buildOwner(
  ownerType: StageOwnerType,
  recruiterId: string,
  hmId: string,
  recruiterName: string | null,
  hmName: string | null,
): CommitmentOwner {
  switch (ownerType) {
    case 'recruiter':
      return { type: 'recruiter', id: recruiterId, displayName: recruiterName ?? 'Recruiter' };
    case 'hm':
      return { type: 'hm', id: hmId, displayName: hmName ?? 'Hiring Manager' };
    case 'panel':
      return { type: 'panel', id: null, displayName: 'Interview Panel' };
    default:
      return { type: ownerType, id: null, displayName: OWNER_LABELS[ownerType] };
  }
}

function generateActionDescription(stage: WaterfallStage): string {
  const vol = Math.ceil(stage.volumeNeeded);
  switch (stage.stage) {
    case 'SOURCING':
      return `Launch sourcing outreach (${vol} targets)`;
    case CanonicalStage.SCREEN:
      return stage.volumeGap > 0
        ? `Screen ${vol} candidates (${Math.ceil(stage.volumeGap)} still needed)`
        : `Run recruiter screens (${vol} candidates)`;
    case CanonicalStage.HM_SCREEN:
      return `Complete ${vol} HM screens, ${stage.effortPerCandidateMinutes} min each`;
    case CanonicalStage.ONSITE:
      return `Schedule and complete ${vol} interview loops (${stage.participantCount - 1} interviewers + debrief)`;
    case CanonicalStage.OFFER:
      return `Prepare and extend ${vol} offer(s)`;
    default:
      return `Process ${vol} candidates at ${stage.label}`;
  }
}

export function formatEffortDuration(totalHours: number, businessDays: number): string {
  const weeks = Math.ceil(businessDays / 5);
  if (totalHours < 1) return `${Math.round(totalHours * 60)} min`;
  if (weeks <= 1) return `${totalHours.toFixed(1)} hrs over 1 week`;
  return `${totalHours.toFixed(1)} hrs over ${weeks} weeks`;
}

// ===== RESOLUTION OPTIONS =====

export function generateResolutionOptions(
  brokenStage: WaterfallStage,
  precomputedRange?: PrecomputedRange,
): ResolutionOption[] {
  const options: ResolutionOption[] = [];

  // Option 1: Extend calendar window
  const availableHrs = brokenStage.capacity.availableHoursPerWeek;
  const weeksNeeded = availableHrs != null
    ? Math.ceil(brokenStage.effortTotalHours / availableHrs)
    : 1;
  const extendedDays = weeksNeeded * 5;
  const daysDelta = extendedDays - brokenStage.calendarWindow.durationBusinessDays;
  if (daysDelta > 0) {
    const nearestFeasible = precomputedRange ? findEtaDate(precomputedRange) ?? undefined : undefined;
    options.push({
      id: `${brokenStage.stage}-extend`,
      description: `Extend ${brokenStage.label} window to ${extendedDays} business days`,
      impact: nearestFeasible
        ? `Pushes target to ${formatUTCDate(nearestFeasible)}`
        : `Adds ~${daysDelta} business days to timeline`,
      type: 'slide_date',
      nearestFeasibleDate: nearestFeasible,
    });
  }

  // Option 2: Add capacity (HM or panel)
  if (brokenStage.ownerType === 'hm' || brokenStage.ownerType === 'panel') {
    const gapHours = brokenStage.capacity.requiredHoursPerWeek - (availableHrs ?? 0);
    options.push({
      id: `${brokenStage.stage}-delegate`,
      description: brokenStage.ownerType === 'hm'
        ? `Add a second screener for ${brokenStage.label}`
        : `Add a second interview panel`,
      impact: `Covers the ${gapHours.toFixed(1)} hr/wk gap`,
      type: 'add_capacity',
      capacityDeltaHoursPerWeek: gapHours,
    });
  }

  // Option 3: Augment recruiting
  if (brokenStage.ownerType === 'recruiter') {
    options.push({
      id: `${brokenStage.stage}-augment`,
      description: `Engage contract recruiter or agency for ${brokenStage.label}`,
      impact: `Offloads recruiter effort — requires budget approval`,
      type: 'augment_recruiting',
    });
  }

  return options;
}

// ===== PROVENANCE =====

function buildProvenance(
  benchmark: CohortBenchmark,
  conversionRates: Record<string, number>,
  stageDurations: Record<string, { medianDays: number; p75Days: number }>,
  stages: WaterfallStage[],
): WaterfallProvenance {
  const capacitySources: Record<string, 'inferred' | 'default'> = {};
  for (const s of stages) {
    capacitySources[s.stage] = s.capacity.source;
  }

  const notes: string[] = [];
  const defaultStages = stages.filter(s => s.capacity.source === 'default' && s.ownerType !== 'candidate' && s.ownerType !== 'system');
  if (defaultStages.length > 0) {
    notes.push(`Default capacity used for: ${defaultStages.map(s => s.label).join(', ')}`);
  }
  // Stages the cohort has no history for are planned on an assumption: say which.
  const planned = stages.filter(s => s.stage !== 'SOURCING');
  const noStays = planned.filter(s => !stageDurations[s.stage]);
  if (noStays.length > 0) {
    // The window is at least a week of workload, so a missing stay never sets
    // it: say only that past stays are not behind it.
    notes.push(`No stay history for ${noStays.map(s => s.label).join(', ')}: ${noStays.length === 1 ? 'its window is' : 'their windows are'} not based on past stays`);
  }
  // A missing rate means nobody entered the stage; a rate of 0 means people
  // entered and none of them reached the next step in the chain (a workspace
  // with no Onsite step reads 0 at HM Screen). Both are planned at the
  // assumed rate, and the note names which one it was.
  const noRates = planned.filter(s => benchmark.stageConversionRates[s.stage] === undefined);
  if (noRates.length > 0) {
    notes.push(`No pass-rate history for ${noRates.map(s => s.label).join(', ')}: ${Math.round(ASSUMED_PASS_RATE * 100)}% is assumed`);
  }
  const zeroRates = planned.filter(s => benchmark.stageConversionRates[s.stage] === 0);
  if (zeroRates.length > 0) {
    notes.push(`${zeroRates.map(s => s.label).join(', ')} measured at 0% (nobody reached the next step): ${Math.round(ASSUMED_PASS_RATE * 100)}% is assumed for capacity`);
  }

  return {
    cohortKey: benchmark.cohortKey,
    sampleSize: benchmark.sampleSize,
    conversionRatesUsed: { ...conversionRates },
    stageDurationsUsed: { ...stageDurations },
    capacitySources,
    notes,
  };
}
