/**
 * Every open req's forecast, computed once, the same way the req drawer does.
 *
 * Forecasting used to show a "Median date" (opened date + cohort median) in
 * its table and run the real forecast only when a row was clicked, against
 * `new Date()`. Plan Phase 2 (owner-approved 2026-10-19): the table shows the
 * Monte Carlo P50 and P10-P90 for every open req, and its verdict is the one
 * "on track" rule (the On-track kernel's P75 ETA on or before the target).
 *
 * This module is that pass:
 *  - the ETA (P50/P75) comes from `computeOnTrackEta`, the function the
 *    On-track plan itself uses, so a req has one date on both pages;
 *  - the Monte Carlo runs `runPipelineSimulation` with exactly the inputs and
 *    seed the drawer's Fill forecast widget uses (`oracleForecastSeed`,
 *    `roleProfileForReq`, `isForecastPipelineCandidate`), so the table's P50
 *    is the drawer's P50.
 * It runs in the forecasting benchmarks Worker. Without a Worker the Monte
 * Carlo is skipped (main-thread budget) and the ETA alone is computed.
 *
 * Results carry epoch milliseconds, never Dates, so they clone cheaply.
 */

import { officeOf } from './enrichment/selectors';
import { CanonicalStage, CandidateDisposition } from '../types/entities';
import type { Candidate, Requisition } from '../types/entities';
import type { DashboardConfig } from '../types/config';
import type { HiringManagerFriction } from '../types/metrics';
import type { ForecastingBenchmarks, RoleProfile } from '../types/forecastingTypes';
import { normalizeStage } from './stageNormalization';
import { hiringRequisitions } from './requisitionPurpose';
import { getOpenReqs } from './enrichment/selectors';
import { prepareSimulationParameters } from './forecastingService';
import { runPipelineSimulation, type PipelineCandidate } from './probabilisticEngine';
import { activePipelineByStage, computeOnTrackEta } from './onTrackPlanService';

/** Monte Carlo iterations: the Fill forecast widget's default (DEFAULT_KNOB_SETTINGS). */
export const ORACLE_ITERATIONS = 1000;

/**
 * Stages a forecast simulates from: candidates who have been screened in.
 * Applicants still in review are not a pipeline the forecast can move.
 */
export const FORECAST_PIPELINE_STAGES: ReadonlySet<CanonicalStage> = new Set([
  CanonicalStage.SCREEN,
  CanonicalStage.HM_SCREEN,
  CanonicalStage.ONSITE,
  CanonicalStage.FINAL,
  CanonicalStage.OFFER,
]);

/**
 * The forecast's pipeline: still in play AND at a pipeline stage. A rejected
 * or withdrawn candidate keeps the stage they left from; counting them handed
 * the forecast dead offers to "accept". Same active rule as Command Center.
 */
export function isForecastPipelineCandidate(c: Candidate, stageMapping: DashboardConfig['stageMapping']): boolean {
  if (c.disposition && c.disposition !== CandidateDisposition.Active) return false;
  const stage = normalizeStage(c.current_stage, stageMapping);
  return stage !== null && FORECAST_PIPELINE_STAGES.has(stage);
}

/** Title-case or any-case stage name → CanonicalStage (as the widget reads candidates). */
export function toForecastStage(stage: string | null | undefined): CanonicalStage | null {
  if (!stage) return null;
  const values = Object.values(CanonicalStage) as string[];
  if (values.includes(stage)) return stage as CanonicalStage;
  const normalized = stage.toUpperCase().replace(/\s+/g, '_');
  return values.includes(normalized) ? (normalized as CanonicalStage) : null;
}

/** A req's role profile; null fields read 'Unspecified' at this boundary. */
export function roleProfileForReq(req: Requisition): RoleProfile {
  return {
    function: req.function ?? 'Unspecified',
    level: req.level ?? 'Unspecified',
    locationType: req.location_type ?? 'Unspecified',
    jobFamily: req.job_family ?? 'Unspecified',
    office: officeOf(req) ?? undefined,
    hiringManagerId: req.hiring_manager_id,
  };
}

/** One count per stage, hashed: the seed changes when the pipeline does. */
export function hashPipelineCounts(counts: Array<{ stage: string; count: number }>): string {
  const sorted = [...counts].sort((a, b) => a.stage.localeCompare(b.stage));
  const str = sorted.map((c) => `${c.stage}:${c.count}`).join('|');
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    hash = (hash << 5) - hash + str.charCodeAt(i);
    hash = hash & hash;
  }
  return Math.abs(hash).toString(36);
}

/** The widget's stable seed: the same random draws for the same req and pipeline. */
export function oracleForecastSeed(reqId: string, pipeline: Array<Pick<Candidate, 'current_stage'>>, iterations = ORACLE_ITERATIONS): string {
  const pipelineHash = hashPipelineCounts(pipeline.map(c => ({ stage: c.current_stage || '', count: 1 })));
  return `oracle-${reqId}-${pipelineHash}-${iterations}`;
}

export interface ReqForecast {
  reqId: string;
  /** The On-track kernel's ETAs (epoch ms, UTC date-only). Null without benchmarks for the req. */
  etaP50Ms: number | null;
  etaP75Ms: number | null;
  /** The req has already used its whole P75 time to fill. */
  pastBenchmark: boolean;
  /** Monte Carlo P10/P50/P90 fill dates (epoch ms). Null: empty pipeline, no hire in any run, or not run. */
  monteCarlo: { p10Ms: number; p50Ms: number; p90Ms: number; confidence: 'HIGH' | 'MEDIUM' | 'LOW' } | null;
  /** Candidates the Monte Carlo simulated from (isForecastPipelineCandidate). */
  pipelineSize: number;
  /** The Monte Carlo was run for this req (false on the no-Worker path). */
  simulated: boolean;
}

export interface ReqForecastInput {
  requisitions: Requisition[];
  candidates: Candidate[];
  benchmarks: ForecastingBenchmarks;
  hmFriction: HiringManagerFriction[];
  config: DashboardConfig;
  /** "Today": the data date (dataStore.lastImportAt), never wall clock. */
  asOf: Date;
}

/** The reqs Forecasting covers: open hiring reqs (the same set as its health rows). */
export function forecastReqs(requisitions: Requisition[], config: DashboardConfig): Requisition[] {
  return getOpenReqs(hiringRequisitions(requisitions, config));
}

/** Candidates by req, once. */
export function candidatesByReq(candidates: Candidate[]): Map<string, Candidate[]> {
  const out = new Map<string, Candidate[]>();
  for (const c of candidates) {
    const list = out.get(c.req_id);
    if (list) list.push(c); else out.set(c.req_id, [c]);
  }
  return out;
}

/** One req's forecast. `simulate: false` computes the ETA only. */
export function forecastReq(
  req: Requisition,
  reqCandidates: Candidate[],
  input: Omit<ReqForecastInput, 'requisitions' | 'candidates'>,
  simulate: boolean,
): ReqForecast {
  const { benchmarks, hmFriction, config, asOf } = input;
  const roleProfile = roleProfileForReq(req);

  let etaP50Ms: number | null = null;
  let etaP75Ms: number | null = null;
  let pastBenchmark = false;
  try {
    const eta = computeOnTrackEta({
      roleProfile, benchmarks, hmFriction, config,
      currentPipelineByStage: activePipelineByStage(reqCandidates, req.req_id).counts,
      openedAt: req.opened_at ?? null,
      asOfDate: asOf,
    });
    etaP50Ms = eta.etaP50.getTime();
    etaP75Ms = eta.etaP75.getTime();
    pastBenchmark = eta.pastBenchmark;
  } catch {
    // No ETA for this req: it stays null (no verdict), never a stand-in date.
  }

  const pipeline = reqCandidates.filter(c => isForecastPipelineCandidate(c, config.stageMapping));
  let monteCarlo: ReqForecast['monteCarlo'] = null;
  if (simulate && pipeline.length > 0) {
    const forSim: PipelineCandidate[] = pipeline
      .map(c => ({ candidateId: c.candidate_id, currentStage: toForecastStage(c.current_stage) }))
      .filter((c): c is PipelineCandidate => c.currentStage !== null);
    if (forSim.length > 0) {
      const params = prepareSimulationParameters(roleProfile, benchmarks, config);
      const result = runPipelineSimulation(forSim, params, asOf, oracleForecastSeed(req.req_id, pipeline), ORACLE_ITERATIONS);
      if (result) {
        monteCarlo = {
          p10Ms: result.p10Date.getTime(),
          p50Ms: result.p50Date.getTime(),
          p90Ms: result.p90Date.getTime(),
          confidence: result.confidenceLevel,
        };
      }
    }
  }

  return { reqId: req.req_id, etaP50Ms, etaP75Ms, pastBenchmark, monteCarlo, pipelineSize: pipeline.length, simulated: simulate };
}

/**
 * Every open req, in chunks: yields after each chunk so a caller can post
 * partial results (Worker) or let the browser paint (main thread).
 */
export function* reqForecastChunks(input: ReqForecastInput, simulate: boolean, chunkSize = 20): Generator<ReqForecast[]> {
  const reqs = forecastReqs(input.requisitions, input.config);
  const byReq = candidatesByReq(input.candidates);
  for (let i = 0; i < reqs.length; i += chunkSize) {
    yield reqs.slice(i, i + chunkSize).map(req => forecastReq(req, byReq.get(req.req_id) ?? [], input, simulate));
  }
}
