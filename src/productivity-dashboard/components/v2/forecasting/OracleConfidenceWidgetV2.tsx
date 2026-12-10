/**
 * OracleConfidenceWidgetV2
 *
 * Flip-card widget showing probabilistic hiring forecast with what-if analysis.
 * V2 version using Tailwind tokens and lucide-react icons.
 */

import { oracleForecastSeed, toForecastStage } from '../../../services/reqForecastService';
import React, { useState, useMemo, useCallback, useRef, useEffect } from 'react';
import { format, isValid, subWeeks } from 'date-fns';
import { calendarDays } from '../../../../shared/calendarDays';
import {
  Info,
  ChevronUp,
  ChevronDown,
  SlidersHorizontal,
  ArrowRight,
  ArrowDown,
  ArrowUp,
  Gauge,
  CheckCircle,
  AlertCircle,
} from 'lucide-react';
import {
  ForecastResult,
  SimulationParameters,
  runPipelineSimulation,
  runCapacityAwareForecast,
  shrinkRate,
  PipelineCandidate,
} from '../../../services/probabilisticEngine';
import { CanonicalStage, Candidate, Event, Requisition, User } from '../../../types';
import type { StageMappingConfig } from '../../../types/config';
import { OracleBacksideV2 } from './OracleBacksideV2';
import {
  OracleKnobSettings,
  OracleExplainData,
  PipelineCountInfo,
  StageRateInfo,
  StageDurationInfo,
  ConfidenceReason,
  CapacityExplainData,
  DEFAULT_KNOB_SETTINGS,
  PRIOR_WEIGHT_VALUES,
  MIN_N_VALUES,
  STAGE_LABELS,
  generateCacheKey,
  hashPipelineCounts,
} from './oracleTypes';
import { inferCapacity } from '../../../services/capacityInferenceService';
import { NA } from '../format';
import { TinyLabel } from '../HeadingsV2';
import { Badge, Button, Slider } from '../../common/controls';
import {
  CONFIDENCE_LABEL,
  CONFIDENCE_TONE,
  toConfidenceKey,
} from '../confidenceTone';
import { NO_FORECAST_REASON } from '../../../services/forecastingService';
import {
  applyCapacityPenalty,
  computeGlobalDemand,
  applyCapacityPenaltyV11,
} from '../../../services/capacityPenaltyModel';
import {
  OracleCapacityProfile,
  OracleCapacityAwareForecastResult,
  OraclePipelineByStage,
  OracleGlobalDemand,
} from '../../../types/capacityTypes';

// One stage reader and one seed with the table's per-req pass (reqForecastService),
// so the table's P50 is this widget's P50.
const toCanonicalStage = toForecastStage;

interface OracleConfidenceWidgetV2Props {
  /** Parent's async forecast. Null when there was nothing to forecast. */
  forecast: ForecastResult | null;
  startDate: Date;
  className?: string;
  targetDate?: Date;
  onTargetDateChange?: (date: Date) => void;
  simulationParams?: SimulationParameters;
  pipelineCandidates?: Candidate[];
  reqId?: string;
  observedRates?: Record<string, number>;
  priorRates?: Record<string, number>;
  events?: Event[];
  requisitions?: Requisition[];
  users?: User[];
  recruiterId?: string;
  hmId?: string;
  allCandidates?: Candidate[];
  /** The org's ATS stage mapping — capacity inference resolves stage entries with it. */
  stageMapping: StageMappingConfig;
}

const CONTROLLABLE_STAGES = [
  CanonicalStage.SCREEN,
  CanonicalStage.HM_SCREEN,
  CanonicalStage.ONSITE,
  CanonicalStage.OFFER,
];

// A What-If lever keeps the pass rate it moves inside these bounds, so a lever
// can never promise a stage that passes everyone or no one. A stage nobody
// moved keeps the rate the simulation already runs (a measured 100% stays
// 100%), so moving one lever never quietly changes another stage and the P50
// delta belongs to the lever that moved.
const PASS_RATE_FLOOR = 0.05;
const PASS_RATE_CAP = 0.99;
const clampPassRate = (rate: number) => Math.max(PASS_RATE_FLOOR, Math.min(PASS_RATE_CAP, rate));
const LEVER_RANGE_PP = 30;
const LEVER_STEP_PP = 5;
/** Whole lever steps (pp) that fit in `room` (a rate difference), up to the lever's range. */
const leverRoom = (room: number) =>
  Math.max(0, Math.min(LEVER_RANGE_PP, Math.floor((room * 100) / LEVER_STEP_PP + 1e-9) * LEVER_STEP_PP));

/**
 * The rate the What-If model starts a stage from: the one the simulation
 * already uses, re-shrunk toward the prior only when the prior-weight knob
 * moved and both an observation and a prior were supplied (inventing a 50%
 * stand-in for either one moves the whole forecast). Undefined when the
 * simulation has no rate for the stage.
 */
function leverBaseRate(
  stage: CanonicalStage,
  params: SimulationParameters,
  observedRates: Record<string, number>,
  priorRates: Record<string, number>,
  knobSettings: OracleKnobSettings,
): number | undefined {
  const obs = observedRates[stage];
  const prior = priorRates[stage];
  if (knobSettings.priorWeight !== DEFAULT_KNOB_SETTINGS.priorWeight && obs !== undefined && prior !== undefined) {
    const n = params.sampleSizes[`${stage}_rate`] ?? 0;
    return shrinkRate(obs, prior, n, PRIOR_WEIGHT_VALUES[knobSettings.priorWeight]);
  }
  return params.stageConversionRates[stage];
}

/**
 * The rate the What-If model runs for a stage: its base rate untouched, the
 * clamped base + lever once its own lever moves. An unknown base stays
 * unknown (its lever is disabled).
 */
function leverModelRate(base: number | undefined, adjustmentPp: number): number | undefined {
  if (base === undefined) return undefined;
  return adjustmentPp === 0 ? base : clampPassRate(base + adjustmentPp / 100);
}

/**
 * What the label adds beside a pass rate when the lever has run out of room.
 * The "capped" / "floor" wording appears only when the rate shown is the
 * bound itself; a rate short of the bound whose lever cannot move further
 * says the bound is the limit; a measured rate outside the bounds says which
 * way the lever can still go.
 */
function leverLimitNote(ratePct: number, adjustmentPp: number, up: number, down: number): string | null {
  const capPct = Math.round(PASS_RATE_CAP * 100);
  const floorPct = Math.round(PASS_RATE_FLOOR * 100);
  const noRoomUp = up < LEVER_RANGE_PP && adjustmentPp >= up;
  const noRoomDown = down < LEVER_RANGE_PP && adjustmentPp <= -down;
  if (ratePct === capPct && noRoomUp) return `capped at ${capPct}%`;
  if (ratePct === floorPct && noRoomDown) return `floor ${floorPct}%`;
  if (ratePct > capPct) return 'can only lower';
  if (ratePct < floorPct) return 'can only raise';
  if (noRoomUp) return `max ${capPct}%`;
  if (noRoomDown) return `min ${floorPct}%`;
  return null;
}

export function OracleConfidenceWidgetV2({
  forecast,
  startDate,
  className,
  targetDate: initialTargetDate,
  onTargetDateChange,
  simulationParams,
  pipelineCandidates = [],
  reqId = 'unknown',
  observedRates = {},
  priorRates = {},
  events = [],
  requisitions = [],
  users = [],
  recruiterId,
  hmId,
  allCandidates = [],
  stageMapping,
}: OracleConfidenceWidgetV2Props) {
  const cacheInputs = [simulationParams, pipelineCandidates, startDate, observedRates, priorRates, reqId];
  const cacheScope = useRef({ inputs: cacheInputs, results: new Map<string, ForecastResult>() });
  if (cacheInputs.some((input, index) => input !== cacheScope.current.inputs[index])) {
    cacheScope.current = { inputs: cacheInputs, results: new Map<string, ForecastResult>() };
  }
  const simulationCache = cacheScope.current.results;
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const [userTargetDate, _setUserTargetDate] = useState<Date | null>(initialTargetDate || null);
  const [showLevers, setShowLevers] = useState(false);
  const [isFlipped, setIsFlipped] = useState(false);
  const [knobSettings, setKnobSettings] = useState<OracleKnobSettings>(DEFAULT_KNOB_SETTINGS);
  const frontRef = useRef<HTMLDivElement>(null);
  const backRef = useRef<HTMLDivElement>(null);
  const explainButtonRef = useRef<HTMLButtonElement>(null);
  // Set when the reader turns the card, so focus follows them to the face
  // they turned to (see the effect below).
  const focusAfterFlipRef = useRef(false);
  const [frontHeight, setFrontHeight] = useState<number | undefined>(undefined);
  const [showCapacityView, setShowCapacityView] = useState(false);

  // State for user-adjusted levers (deltas from baseline)
  const [conversionAdjustments, setConversionAdjustments] = useState<Record<string, number>>({});
  const [durationAdjustments, setDurationAdjustments] = useState<Record<string, number>>({});

  // Generate STABLE seed for Monte Carlo consistency
  // CRITICAL: This seed must NOT include lever values!
  // Both baseline and adjusted forecasts use the same random sequence,
  // so the difference reflects only parameter changes, not Monte Carlo noise.
  const stableSeed = useMemo(
    () => oracleForecastSeed(String(reqId), pipelineCandidates, knobSettings.iterations),
    [reqId, pipelineCandidates, knobSettings.iterations],
  );

  // The parent's forecast may be absent (nothing to forecast); fall back to the
  // widget's own stable seed so cache keys stay deterministic.
  const forecastSeed = forecast?.debug.seed ?? stableSeed;

  // Compute baseline forecast from pipelineCandidates if available
  // This ensures we use fresh data even if the forecast prop is stale
  const baselineForecast = useMemo((): ForecastResult | null => {
    // Need simulation params to run any forecast
    if (!simulationParams) return null;

    const pipelineCandidatesForSim: PipelineCandidate[] = pipelineCandidates
      .map((c) => ({
        candidateId: c.candidate_id,
        currentStage: toCanonicalStage(c.current_stage),
      }))
      .filter((c): c is PipelineCandidate => c.currentStage !== null);

    // No pipeline, no forecast. Simulating one invented candidate at SCREEN
    // gave reqs with zero candidates a confident P50 fill date.
    if (pipelineCandidatesForSim.length === 0) return null;

    return runPipelineSimulation(
      pipelineCandidatesForSim,
      simulationParams,
      startDate,
      stableSeed,
      knobSettings.iterations
    );
  }, [simulationParams, pipelineCandidates, startDate, stableSeed, knobSettings.iterations]);

  // Track front height for backside sizing
  useEffect(() => {
    if (frontRef.current && !isFlipped) {
      setFrontHeight(frontRef.current.offsetHeight);
    }
  }, [isFlipped, showLevers]);

  // The face turned away is hidden (index.css) half-way through the turn, and
  // the button that turned the card goes with it, so focus fell back to the
  // drawer and a keyboard or screen-reader user lost their place. Once the
  // new face is shown, focus moves to its first control: "Back to forecast"
  // on the back, "Explain this forecast" on the front.
  useEffect(() => {
    if (!focusAfterFlipRef.current) return undefined;
    focusAfterFlipRef.current = false;
    const face = isFlipped ? backRef.current : frontRef.current;
    if (!face) return undefined;
    const focusFace = () => {
      const target = isFlipped
        ? face.querySelector<HTMLElement>('button:not([disabled])')
        : explainButtonRef.current;
      target?.focus({ preventScroll: true });
    };
    const onTransitionEnd = (event: TransitionEvent) => {
      if (event.target === face && event.propertyName === 'visibility') focusFace();
    };
    face.addEventListener('transitionend', onTransitionEnd);
    // Fallback for a browser that skips the event (or a test DOM): just after
    // the 0.25s swap.
    const timer = window.setTimeout(focusFace, 300);
    return () => {
      face.removeEventListener('transitionend', onTransitionEnd);
      window.clearTimeout(timer);
    };
  }, [isFlipped]);

  // Check if knobs have been changed from defaults
  const hasKnobChanges = useMemo(() => {
    return (
      knobSettings.priorWeight !== DEFAULT_KNOB_SETTINGS.priorWeight ||
      knobSettings.minNThreshold !== DEFAULT_KNOB_SETTINGS.minNThreshold ||
      knobSettings.iterations !== DEFAULT_KNOB_SETTINGS.iterations
    );
  }, [knobSettings]);

  // Calculate pipeline counts by stage
  const pipelineCounts = useMemo((): PipelineCountInfo[] => {
    const counts: Record<string, number> = {};
    const ids: Record<string, string[]> = {};
    for (const cand of pipelineCandidates) {
      const stage = cand.current_stage;
      counts[stage] = (counts[stage] || 0) + 1;
      (ids[stage] ??= []).push(cand.candidate_id);
    }
    return CONTROLLABLE_STAGES.map((stage) => ({
      stage,
      stageName: STAGE_LABELS[stage] || stage,
      count: counts[stage] || 0,
      candidateIds: ids[stage] ?? [],
    }));
  }, [pipelineCandidates]);

  // Pipeline by stage for capacity model
  const pipelineByStage = useMemo((): OraclePipelineByStage => {
    const counts: OraclePipelineByStage = {};
    for (const cand of pipelineCandidates) {
      const stage = cand.current_stage;
      counts[stage] = (counts[stage] || 0) + 1;
    }
    return counts;
  }, [pipelineCandidates]);

  // Compute global demand across recruiter/HM's full workload
  const globalDemand = useMemo((): OracleGlobalDemand | null => {
    const candidatesForDemand = allCandidates.length > 0 ? allCandidates : pipelineCandidates;

    return computeGlobalDemand({
      selectedReqId: reqId,
      recruiterId: recruiterId || null,
      hmId: hmId || null,
      allCandidates: candidatesForDemand,
      allRequisitions: requisitions,
      users,
    });
  }, [reqId, recruiterId, hmId, allCandidates, pipelineCandidates, requisitions, users]);

  // Check if capacity-aware mode is available
  const capacityModeAvailable = events.length > 0 && simulationParams && (recruiterId || hmId);

  // Infer capacity profile (memoized)
  const capacityProfile = useMemo((): OracleCapacityProfile | null => {
    if (!capacityModeAvailable) return null;

    const dateRange = {
      start: subWeeks(startDate, 12),
      end: startDate,
    };

    return inferCapacity({
      reqId,
      recruiterId: recruiterId || '',
      hmId: hmId || '',
      dateRange,
      events,
      candidates: pipelineCandidates,
      requisitions,
      users,
    }, stageMapping);
  }, [
    capacityModeAvailable,
    reqId,
    recruiterId,
    hmId,
    startDate,
    events,
    pipelineCandidates,
    requisitions,
    users,
    stageMapping,
  ]);

  // Compute penalty result with global demand
  const capacityPenaltyV11 = useMemo(() => {
    if (!capacityProfile || !simulationParams || !globalDemand) return null;

    return applyCapacityPenaltyV11(simulationParams.stageDurations, globalDemand, capacityProfile);
  }, [capacityProfile, simulationParams, globalDemand]);

  // Run capacity-aware forecast
  const capacityAwareForecast = useMemo((): OracleCapacityAwareForecastResult | null => {
    if (!capacityProfile || !simulationParams || pipelineCandidates.length === 0 || !globalDemand)
      return null;

    const pipelineCandidatesForSim: PipelineCandidate[] = pipelineCandidates
      .map((c) => ({
        candidateId: c.candidate_id,
        currentStage: toCanonicalStage(c.current_stage),
      }))
      .filter((c): c is PipelineCandidate => c.currentStage !== null);

    const globalDemandPipeline: OraclePipelineByStage = {};
    for (const stage of CONTROLLABLE_STAGES) {
      const recruiterDemand = globalDemand.recruiter_demand[stage] || 0;
      const hmDemand = globalDemand.hm_demand[stage] || 0;
      globalDemandPipeline[stage] = Math.max(recruiterDemand, hmDemand);
    }

    return runCapacityAwareForecast(
      pipelineCandidatesForSim,
      globalDemandPipeline,
      simulationParams,
      capacityProfile,
      startDate,
      forecastSeed,
      knobSettings.iterations
    );
  }, [
    capacityProfile,
    simulationParams,
    pipelineCandidates,
    globalDemand,
    startDate,
    forecastSeed,
    knobSettings.iterations,
  ]);

  // Generate cache key (includes lever values for memoization, but NOT for the seed)
  const cacheKey = useMemo(() => {
    const leverHash = JSON.stringify({
      conv: conversionAdjustments,
      dur: durationAdjustments,
    });
    return generateCacheKey({
      reqId,
      pipelineHash: hashPipelineCounts(pipelineCounts) + '-' + leverHash,
      seed: forecastSeed,
      knobSettings,
    });
  }, [reqId, pipelineCounts, forecastSeed, knobSettings, conversionAdjustments, durationAdjustments]);

  // Calculate adjusted simulation result when levers or knobs change
  const adjustedForecast = useMemo(() => {
    if (!simulationParams) return null;

    const hasLeverAdjustments =
      Object.values(conversionAdjustments).some((v) => v !== 0) ||
      Object.values(durationAdjustments).some((v) => v !== 0);

    if (!hasLeverAdjustments && !hasKnobChanges) return null;

    const cached = simulationCache.get(cacheKey);
    if (cached) return cached;

    const adjustedParams: SimulationParameters = {
      ...simulationParams,
      stageConversionRates: { ...simulationParams.stageConversionRates },
      stageDurations: { ...simulationParams.stageDurations },
      sampleSizes: { ...simulationParams.sampleSizes },
    };

    const minN = MIN_N_VALUES[knobSettings.minNThreshold];

    // Apply rate adjustments
    for (const stage of CONTROLLABLE_STAGES) {
      const baseRate = leverBaseRate(stage, simulationParams, observedRates, priorRates, knobSettings);
      const modelRate = leverModelRate(baseRate, conversionAdjustments[stage] ?? 0);
      if (modelRate !== undefined) adjustedParams.stageConversionRates[stage] = modelRate;
    }

    // Apply duration adjustments
    for (const stage of CONTROLLABLE_STAGES) {
      const baseDist = simulationParams.stageDurations[stage];
      // Durations have their own denominator; the rate's n is a different cohort.
      const n = simulationParams.sampleSizes[`${stage}_duration`] ?? 0;
      const pctChange = durationAdjustments[stage] ?? 0;

      if (baseDist) {
        const multiplier = 1 + pctChange / 100;

        if (n < minN && baseDist.type === 'lognormal') {
          adjustedParams.stageDurations[stage] = {
            type: 'constant',
            days: Math.max(1, Math.round(7 * multiplier)),
          };
        } else if (baseDist.type === 'lognormal' && baseDist.mu !== undefined) {
          adjustedParams.stageDurations[stage] = {
            ...baseDist,
            mu: baseDist.mu + Math.log(multiplier),
          };
        } else if (baseDist.type === 'constant' && baseDist.days !== undefined) {
          adjustedParams.stageDurations[stage] = {
            ...baseDist,
            days: Math.max(1, Math.round(baseDist.days * multiplier)),
          };
        }
      }
    }

    const pipelineCandidatesForSim: PipelineCandidate[] = pipelineCandidates
      .map((c) => ({
        candidateId: c.candidate_id,
        currentStage: toCanonicalStage(c.current_stage),
      }))
      .filter((c): c is PipelineCandidate => c.currentStage !== null);

    // Same rule as the baseline: no pipeline, no forecast.
    if (pipelineCandidatesForSim.length === 0) return null;

    // CRITICAL: Use stableSeed (not cacheKey) so baseline and adjusted
    // use the SAME random sequence. The delta reflects only parameter changes.
    const result = runPipelineSimulation(
      pipelineCandidatesForSim,
      adjustedParams,
      startDate,
      stableSeed,
      knobSettings.iterations
    );

    // A run with no simulated hire is not a result to cache.
    if (result) simulationCache.set(cacheKey, result);

    if (simulationCache.size > 50) {
      const firstKey = simulationCache.keys().next().value;
      if (firstKey) simulationCache.delete(firstKey);
    }

    return result;
  }, [
    simulationCache,
    simulationParams,
    conversionAdjustments,
    durationAdjustments,
    startDate,
    hasKnobChanges,
    knobSettings,
    cacheKey,
    stableSeed,
    observedRates,
    priorRates,
    pipelineCandidates,
  ]);

  // Reset levers to baseline
  const resetLevers = useCallback(() => {
    setConversionAdjustments({});
    setDurationAdjustments({});
  }, []);

  // Build explainability data for backside
  const explainData = useMemo((): OracleExplainData => {
    const stageRates: StageRateInfo[] = CONTROLLABLE_STAGES.map((stage) => {
      // n is the rate's own denominator: candidates who entered this stage.
      const n = simulationParams?.sampleSizes[`${stage}_rate`] ?? 0;
      const m = PRIOR_WEIGHT_VALUES[knobSettings.priorWeight];
      // With no denominator there is no observation — the table shows a dash,
      // not the shrunk rate dressed up as an observed one.
      const obs = n > 0 ? observedRates[stage] ?? null : null;
      // Whatever prior the caller supplied. Nothing here invents 50%.
      const prior = priorRates[stage] ?? null;
      // The rate the simulation actually used, unless we can recompute it.
      const paramRate = simulationParams?.stageConversionRates[stage] ?? null;
      const shrunk = obs !== null && prior !== null ? shrinkRate(obs, prior, n, m) : paramRate;

      return {
        stage,
        stageName: STAGE_LABELS[stage] || stage,
        observed: obs,
        prior,
        m,
        shrunk,
        n,
        candidateIds: simulationParams?.sampleCandidateIds?.[`${stage}_rate`],
      };
    });

    const stageDurations: StageDurationInfo[] = CONTROLLABLE_STAGES.map((stage) => {
      const dist = simulationParams?.stageDurations[stage];
      // Durations carry their own denominator; the rate's n is a different cohort.
      const n = simulationParams?.sampleSizes[`${stage}_duration`] ?? 0;
      const minN = MIN_N_VALUES[knobSettings.minNThreshold];

      let model: 'empirical' | 'lognormal' | 'constant' | 'global' = 'constant';
      let medianDays = 7;

      if (dist) {
        if (dist.type === 'lognormal' && dist.mu !== undefined) {
          model = n >= minN ? 'lognormal' : 'global';
          medianDays = Math.round(Math.exp(dist.mu));
        } else if (dist.type === 'empirical') {
          model = 'empirical';
          medianDays = 7;
        } else if (dist.type === 'constant') {
          model = 'constant';
          medianDays = dist.days ?? 7;
        }
      }

      return {
        stage,
        stageName: STAGE_LABELS[stage] || stage,
        model,
        medianDays,
        n,
        distribution: dist,
        sampleRefs: simulationParams?.sampleRefs?.[`${stage}_duration`],
      };
    });

    // Build confidence reasons
    const confidenceReasons: ConfidenceReason[] = [];
    const minSampleSize = Math.min(...stageRates.map((sr) => sr.n));

    if (minSampleSize >= 15) {
      confidenceReasons.push({
        type: 'sample_size',
        message: `Good sample sizes (min ${minSampleSize} per stage)`,
        impact: 'positive',
      });
    } else if (minSampleSize >= 5) {
      confidenceReasons.push({
        type: 'sample_size',
        message: `Moderate sample sizes (min ${minSampleSize})`,
        impact: 'neutral',
      });
    } else {
      confidenceReasons.push({
        type: 'sample_size',
        message: `Limited data (min ${minSampleSize} samples)`,
        impact: 'negative',
      });
    }

    const shrinkageReliance = stageRates.filter((sr) => sr.n < 10).length;
    if (shrinkageReliance > 0) {
      confidenceReasons.push({
        type: 'shrinkage',
        message: `${shrinkageReliance} stage(s) rely on prior assumptions`,
        impact: shrinkageReliance > 2 ? 'negative' : 'neutral',
      });
    }

    const lognormalCount = stageDurations.filter((sd) => sd.model === 'lognormal').length;
    if (lognormalCount >= 3) {
      confidenceReasons.push({
        type: 'duration_model',
        message: 'Using fitted duration distributions',
        impact: 'positive',
      });
    } else {
      confidenceReasons.push({
        type: 'duration_model',
        message: `${4 - lognormalCount} stage(s) use fallback durations`,
        impact: 'neutral',
      });
    }

    const explainDisplayForecast = adjustedForecast || baselineForecast || forecast;

    // Build capacity explain data if available
    let capacityData: CapacityExplainData | undefined;
    if (capacityProfile && simulationParams && globalDemand) {
      const legacyPenaltyResult = applyCapacityPenalty(
        simulationParams.stageDurations,
        pipelineByStage,
        capacityProfile
      );

      const inferenceWindow = {
        start: subWeeks(startDate, 12),
        end: startDate,
      };

      capacityData = {
        isAvailable: true,
        profile: capacityProfile,
        penaltyResult: legacyPenaltyResult,
        totalQueueDelayDays:
          capacityPenaltyV11?.total_queue_delay_days || legacyPenaltyResult.total_queue_delay_days,
        inferenceWindow,
        globalDemand,
        penaltyResultV11: capacityPenaltyV11,
        recommendations: capacityPenaltyV11?.recommendations || [],
      };
    } else if (!capacityModeAvailable) {
      capacityData = {
        isAvailable: false,
        profile: null,
        penaltyResult: null,
        totalQueueDelayDays: 0,
        inferenceWindow: null,
        globalDemand: null,
        recommendations: [],
      };
    }

    // IMPORTANT: Never display iterations as 0 - use knob setting or default 1000
    const explainIterations = explainDisplayForecast?.debug.iterations ?? 0;
    const displayIterations =
      explainIterations > 0 ? explainIterations : knobSettings.iterations ?? 1000;

    return {
      pipelineCounts,
      stageRates,
      stageDurations,
      iterations: displayIterations,
      seed: explainDisplayForecast?.debug.seed || 'default',
      confidenceLevel: explainDisplayForecast?.confidenceLevel ?? 'LOW',
      confidenceReasons,
      calibration: {
        lastRunAt: null,
        score: null,
        bias: null,
        isAvailable: false,
      },
      capacity: capacityData,
    };
  }, [
    simulationParams,
    pipelineCounts,
    pipelineByStage,
    knobSettings,
    observedRates,
    priorRates,
    adjustedForecast,
    baselineForecast,
    forecast,
    capacityProfile,
    capacityModeAvailable,
    startDate,
    globalDemand,
    capacityPenaltyV11,
  ]);

  // Use the best available forecast:
  // 1. adjustedForecast (if user made What-If changes)
  // 2. baselineForecast (computed from current pipeline data)
  // 3. forecast prop (fallback from parent)
  const activeForecast = adjustedForecast || baselineForecast || forecast;
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const _probability = useMemo(() => {
    const days = activeForecast?.simulatedDays ?? [];
    if (!userTargetDate || days.length === 0) return null;
    const daysToTarget = calendarDays(userTargetDate, startDate);
    const hits = days.filter((d) => d <= daysToTarget).length;
    return (hits / days.length) * 100;
  }, [userTargetDate, activeForecast, startDate]);

  // Use active forecast for display
  // Priority: adjusted > baseline (fresh) > prop (potentially stale)
  const displayForecast = adjustedForecast || baselineForecast || forecast;

  // A forecast with no successful iteration has no percentiles. The engine
  // returns "today + 365" in that case; showing it as a fill date is a lie.
  const hasForecast = !!displayForecast && displayForecast.simulatedDays.length > 0;
  const noForecastReason = hasForecast
    ? null
    : pipelineCandidates.length === 0
      ? NO_FORECAST_REASON.EMPTY_PIPELINE
      : NO_FORECAST_REASON.NO_SUCCESSFUL_ITERATION;

  // Only a forecast with simulated outcomes has percentiles to render.
  const datedForecast = hasForecast ? displayForecast : null;

  const p50Str =
    datedForecast && isValid(datedForecast.p50Date)
      ? format(datedForecast.p50Date, 'MMM d, yyyy')
      : NA;
  const p10Str =
    datedForecast && isValid(datedForecast.p10Date)
      ? format(datedForecast.p10Date, 'MMM d')
      : NA;
  const p90Str =
    datedForecast && isValid(datedForecast.p90Date)
      ? format(datedForecast.p90Date, 'MMM d')
      : NA;

  const rangeDays =
    datedForecast && isValid(datedForecast.p90Date) && isValid(datedForecast.p10Date)
      ? calendarDays(datedForecast.p90Date, datedForecast.p10Date)
      : null;

  // CRITICAL: Compare delta against baselineForecast (fresh), NOT forecast prop (stale)
  // The forecast prop may be stale/null from parent's async computation
  // baselineForecast is computed synchronously from simulationParams
  const baselineForDelta = baselineForecast || forecast;
  const p50Delta =
    adjustedForecast &&
    baselineForDelta &&
    isValid(adjustedForecast.p50Date) &&
    isValid(baselineForDelta.p50Date)
      ? calendarDays(adjustedForecast.p50Date, baselineForDelta.p50Date)
      : null;

  const hasAdjustments = adjustedForecast !== null;

  return (
    <div className={`oracle-flip-container ${className || ''}`}>
      <div
        className={`oracle-flip-inner ${isFlipped ? 'flipped' : ''}`}
        style={{ minHeight: frontHeight }}
      >
        {/* Front Face */}
        <div ref={frontRef} className="oracle-flip-front">
          <div className="oracle-glass-inner rounded-lg">
          <div className="p-3">
            {/* Compact Header */}
            <div className="flex justify-between items-center mb-3">
              <div className="flex items-center gap-2">
                <span className="font-bold text-foreground">Fill forecast</span>
                {hasForecast && displayForecast && (
                  <Badge tone={CONFIDENCE_TONE[toConfidenceKey(displayForecast.confidenceLevel)]}>
                    {CONFIDENCE_LABEL[toConfidenceKey(displayForecast.confidenceLevel)]}
                  </Badge>
                )}
                {(hasAdjustments || hasKnobChanges) && (
                  <Badge tone="accent">Adjusted</Badge>
                )}
              </div>
              <div className="flex items-center gap-2">
                <span className="text-muted-foreground text-micro">
                  {(displayForecast?.debug.iterations ?? 0) > 0
                    ? displayForecast?.debug.iterations
                    : knobSettings.iterations}{' '}
                  runs
                </span>
                <button
                  ref={explainButtonRef}
                  type="button"
                  className={`min-w-[44px] min-h-[44px] flex items-center justify-center rounded-lg transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring/50 ${
                    isFlipped
                      ? 'bg-primary text-primary-foreground'
                      : 'bg-muted text-muted-foreground hover:bg-muted/80'
                  }`}
                  onClick={() => {
                    focusAfterFlipRef.current = true;
                    setIsFlipped(!isFlipped);
                  }}
                  aria-label="Explain this forecast"
                >
                  <Info className="w-4 h-4" aria-hidden="true" />
                </button>
              </div>
            </div>

            {/* P50 - Main Prediction. No basis, no date: one line that says why, and no range or levers around a blank. */}
            <div className={`text-center p-3 rounded-lg mb-3 border-l-4 ${noForecastReason ? 'bg-muted/30 border-border' : 'bg-primary/10 border-primary'}`}>
              <TinyLabel className="mb-1">Most likely (P50)</TinyLabel>
              {!noForecastReason && <div className="tabular-nums text-2xl font-bold text-foreground">{p50Str}</div>}
              <div className="text-muted-foreground text-sm mt-1">
                {noForecastReason ??
                  (datedForecast && isValid(datedForecast.p50Date)
                    ? `${calendarDays(datedForecast.p50Date, startDate)} days from today`
                    : NA)}
                {p50Delta !== null && p50Delta !== 0 && (
                  <span className={`ml-1.5 ${p50Delta < 0 ? 'text-success' : 'text-destructive'}`}>
                    ({p50Delta > 0 ? '+' : ''}
                    {p50Delta}d)
                  </span>
                )}
              </div>
            </div>

            {/* P10/P90 Range */}
            {!noForecastReason && <div className="flex justify-between items-center text-center mb-3 px-2">
              <div>
                <div className="font-bold text-success text-sm">{p10Str}</div>
                <div className="text-muted-foreground text-micro">Optimistic</div>
              </div>
              <div className="flex-1 mx-3 text-center">
                <div className="text-muted-foreground text-micro">
                  {rangeDays !== null ? `${rangeDays}d range` : NA}
                </div>
                <div className="border-b border-border/40 mt-0.5" />
              </div>
              <div>
                <div className="font-bold text-muted-foreground text-sm">{p90Str}</div>
                <div className="text-muted-foreground text-micro">Conservative</div>
              </div>
            </div>}

            {/* Capacity Comparison View */}
            {capacityAwareForecast && capacityAwareForecast.capacity_constrained && (
              <div className="mb-3 p-2 rounded-lg bg-warning/10 border border-warning/20">
                <div className="flex justify-between items-center mb-2">
                  <div className="flex items-center gap-2">
                    <Gauge className="w-4 h-4 text-warning" />
                    <span className="text-xs font-semibold text-foreground">Capacity impact</span>
                    <Badge
                      tone={CONFIDENCE_TONE[toConfidenceKey(capacityAwareForecast.capacity_confidence)]}
                    >
                      {CONFIDENCE_LABEL[toConfidenceKey(capacityAwareForecast.capacity_confidence)]}
                    </Badge>
                  </div>
                  <Button
                    variant="ghost"
                    className="px-2 gap-1"
                    onClick={() => setShowCapacityView(!showCapacityView)}
                  >
                    {showCapacityView ? 'Hide' : 'Details'}
                    {showCapacityView ? (
                      <ChevronUp className="w-3.5 h-3.5" aria-hidden="true" />
                    ) : (
                      <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
                    )}
                  </Button>
                </div>

                {/* Quick Summary */}
                <div className="flex justify-between items-center text-xs">
                  <div>
                    <span className="text-muted-foreground">Pipeline-only: </span>
                    <span className="tabular-nums text-foreground">
                      {format(capacityAwareForecast.pipeline_only.p50_date, 'MMM d')}
                    </span>
                  </div>
                  <div>
                    <ArrowRight className="w-4 h-4 text-warning mx-2" />
                  </div>
                  <div>
                    <span className="text-muted-foreground">With capacity: </span>
                    <span className="tabular-nums text-warning">
                      {format(capacityAwareForecast.capacity_aware.p50_date, 'MMM d')}
                    </span>
                    {capacityAwareForecast.p50_delta_days > 0 && (
                      <span className="text-destructive text-micro ml-1">
                        +{capacityAwareForecast.p50_delta_days}d
                      </span>
                    )}
                  </div>
                </div>

                {/* Expanded Details */}
                {showCapacityView && (
                  <div className="mt-2 pt-2 border-t border-border/20">
                    {/* Bottlenecks */}
                    {capacityAwareForecast.capacity_bottlenecks.length > 0 && (
                      <div className="mb-2">
                        <div className="text-muted-foreground mb-1 text-micro">Bottlenecks</div>
                        {capacityAwareForecast.capacity_bottlenecks.slice(0, 3).map((b, i) => (
                          <div
                            key={i}
                            className="flex justify-between items-center mb-1 text-xs"
                          >
                            <div className="flex items-center gap-1">
                              <span
                                className={`inline-flex items-center px-1.5 py-0.5 rounded text-micro font-medium ${
                                  b.bottleneck_owner_type === 'hm'
                                    ? 'bg-accent/20 text-accent-foreground'
                                    : 'bg-primary/20 text-primary'
                                }`}
                              >
                                {b.bottleneck_owner_type === 'hm' ? 'HM' : 'RC'}
                              </span>
                              <span className="text-foreground">{b.stage_name}</span>
                            </div>
                            <div className="tabular-nums text-warning">+{Math.round(b.queue_delay_days)}d</div>
                          </div>
                        ))}
                      </div>
                    )}

                    {/* Capacity Reasons */}
                    {capacityAwareForecast.capacity_reasons.length > 0 && (
                      <div className="text-micro text-muted-foreground/80">
                        {capacityAwareForecast.capacity_reasons.slice(0, 2).map((r, i) => (
                          <div key={i} className="flex items-start gap-1 mb-1">
                            {r.impact === 'positive' ? (
                              <CheckCircle className="w-3 h-3 text-success flex-shrink-0 mt-0.5" />
                            ) : r.impact === 'negative' ? (
                              <AlertCircle className="w-3 h-3 text-warning flex-shrink-0 mt-0.5" />
                            ) : (
                              <Info className="w-3 h-3 text-muted-foreground flex-shrink-0 mt-0.5" />
                            )}
                            <span>{r.message}</span>
                          </div>
                        ))}
                      </div>
                    )}

                    <div className="text-muted-foreground mt-2 text-micro italic">
                      Based on observed throughput over past 12 weeks
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* What-If Toggle Button: with no candidate at all there is nothing for a lever to move. */}
            {simulationParams && noForecastReason !== NO_FORECAST_REASON.EMPTY_PIPELINE && (
              <button
                type="button"
                className={`w-full px-3 py-2 text-sm font-medium rounded-lg border transition-colors min-h-[44px] flex items-center justify-center gap-1 outline-none focus-visible:ring-2 focus-visible:ring-ring/50 ${
                  showLevers
                    ? 'bg-primary/15 border-primary/40 text-primary'
                    : 'bg-transparent border-border text-muted-foreground hover:bg-muted'
                }`}
                onClick={() => setShowLevers(!showLevers)}
              >
                {showLevers ? (
                  <ChevronUp className="w-4 h-4" />
                ) : (
                  <SlidersHorizontal className="w-4 h-4" />
                )}
                {showLevers ? 'Hide what-if' : 'What-if analysis'}
              </button>
            )}

            {/* What-If Levers Section */}
            {showLevers && simulationParams && (
              <div className="pt-3 mt-2 border-t border-border">
                <div className="flex justify-between items-center mb-2">
                  <span className="text-muted-foreground text-sm">Adjust levers to see impact</span>
                  {hasAdjustments && (
                    <Button variant="secondary" onClick={resetLevers}>
                      Reset
                    </Button>
                  )}
                </div>

                {/* Two-column layout for sliders */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {/* Conversion Rates */}
                  <div>
                    <TinyLabel className="mb-3 pb-1 text-center text-primary border-b border-primary/30">
                      Pass rates
                    </TinyLabel>
                    {CONTROLLABLE_STAGES.map((stage) => {
                      // The label is the rate the model runs: the stage's own
                      // rate until its lever moves (unknown reads as such,
                      // never a 50% stand-in), then the clamped base + lever.
                      const base = leverBaseRate(stage, simulationParams, observedRates, priorRates, knobSettings);
                      const adjustment = conversionAdjustments[stage] ?? 0;
                      const modelRate = leverModelRate(base, adjustment);
                      const current = modelRate === undefined ? null : Math.round(modelRate * 100);
                      // Slider room is the headroom the cap and floor leave;
                      // an unknown rate has nothing to move.
                      const up = base === undefined ? 0 : leverRoom(PASS_RATE_CAP - base);
                      const down = base === undefined ? 0 : leverRoom(base - PASS_RATE_FLOOR);
                      const limitNote = current === null ? null : leverLimitNote(current, adjustment, up, down);

                      return (
                        <div key={stage} className="mb-2">
                          <div className="flex justify-between items-center mb-1">
                            <span className="text-xs text-foreground">{STAGE_LABELS[stage]}</span>
                            <span className="text-xs tabular-nums min-w-[50px] text-right">
                              <span className={adjustment !== 0 ? 'text-primary' : 'text-foreground'}>
                                {current === null ? NA : `${current}%`}
                              </span>
                              {limitNote && (
                                <span className="text-micro ml-1 text-muted-foreground">{limitNote}</span>
                              )}
                              {adjustment !== 0 && (
                                <span
                                  className={`text-micro ml-0.5 ${
                                    adjustment > 0 ? 'text-success' : 'text-destructive'
                                  }`}
                                >
                                  {adjustment > 0 ? '+' : ''}
                                  {adjustment}pp
                                </span>
                              )}
                            </span>
                          </div>
                          <Slider
                            aria-label={`${STAGE_LABELS[stage]} conversion rate adjustment`}
                            aria-valuetext={`${current === null ? 'Unknown' : `${current} percent`}${limitNote ? `, ${limitNote.replace('%', ' percent')}` : ''}`}
                            origin={0}
                            disabled={base === undefined}
                            min={-down}
                            max={up}
                            step={LEVER_STEP_PP}
                            value={Math.max(-down, Math.min(up, adjustment))}
                            onChange={(e) =>
                              setConversionAdjustments((prev) => ({
                                ...prev,
                                [stage]: Number(e.target.value),
                              }))
                            }
                          />
                        </div>
                      );
                    })}
                  </div>

                  {/* Stage Durations */}
                  <div>
                    <TinyLabel className="mb-3 pb-1 text-center text-primary border-b border-primary/30">
                      Durations
                    </TinyLabel>
                    {CONTROLLABLE_STAGES.map((stage) => {
                      const dist = simulationParams.stageDurations[stage];
                      const baselineDays =
                        dist?.type === 'lognormal' && dist.mu !== undefined
                          ? Math.round(Math.exp(dist.mu))
                          : dist?.days ?? 7;
                      const pctChange = durationAdjustments[stage] ?? 0;
                      const currentDays = Math.round(baselineDays * (1 + pctChange / 100));

                      return (
                        <div key={stage} className="mb-2">
                          <div className="flex justify-between items-center mb-1">
                            <span className="text-xs text-foreground">{STAGE_LABELS[stage]}</span>
                            <span className="text-xs tabular-nums min-w-[50px] text-right">
                              <span className={pctChange !== 0 ? 'text-primary' : 'text-foreground'}>
                                {currentDays}d
                              </span>
                              {pctChange !== 0 && (
                                <span
                                  className={`text-micro ml-0.5 ${
                                    pctChange < 0 ? 'text-success' : 'text-destructive'
                                  }`}
                                >
                                  {pctChange > 0 ? '+' : ''}
                                  {pctChange}%
                                </span>
                              )}
                            </span>
                          </div>
                          <Slider
                            aria-label={`${STAGE_LABELS[stage]} duration adjustment`}
                            aria-valuetext={`${currentDays} days`}
                            origin={0}
                            min={-50}
                            max={50}
                            step={10}
                            value={pctChange}
                            onChange={(e) =>
                              setDurationAdjustments((prev) => ({
                                ...prev,
                                [stage]: Number(e.target.value),
                              }))
                            }
                          />
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Impact Summary */}
                {hasAdjustments && p50Delta !== null && p50Delta !== 0 && (
                  <div
                    className={`mt-3 p-2 rounded text-center text-sm ${
                      p50Delta < 0 ? 'bg-success/15' : 'bg-destructive/15'
                    }`}
                  >
                    {p50Delta < 0 ? (
                      <span className="text-success flex items-center justify-center gap-1">
                        <ArrowDown className="w-4 h-4" />
                        {Math.abs(p50Delta)} days faster
                      </span>
                    ) : (
                      <span className="text-destructive flex items-center justify-center gap-1">
                        <ArrowUp className="w-4 h-4" />
                        {p50Delta} days slower
                      </span>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
          </div>
        </div>

        {/* Back Face */}
        <div ref={backRef} className="oracle-flip-back">
          <div className="oracle-glass-inner rounded-lg" style={{ minHeight: frontHeight }}>
            <OracleBacksideV2
              explainData={explainData}
              knobSettings={knobSettings}
              onKnobChange={setKnobSettings}
              hasKnobChanges={hasKnobChanges}
              onClose={() => {
                focusAfterFlipRef.current = true;
                setIsFlipped(false);
              }}
            />
          </div>
        </div>
      </div>
    </div>
  );
}

export default OracleConfidenceWidgetV2;
