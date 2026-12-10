/**
 * blueprintBacktest — how often the Hiring Blueprint's fill-time range held
 * on past reqs.
 *
 * Blueprint plans a role before it exists, so each past req is replayed as of
 * the day its fill clock started (never its close date minus a window): the
 * benchmarks and the hire index hold only what was known that day, and the
 * req's own cohort is read the way the Blueprint reads it
 * (`predictTimeToFill`). The req's actual fill time is the shortest fill of
 * its hires in the current hire index.
 *
 * Which reqs count: only those whose outcome was settled either way, i.e.
 * more than their replayed P75 has passed since they opened. Scoring every
 * filled req would read high, because a recent req that is already filled
 * filled fast while its slow siblings are still open. Past that point a req
 * filled within its P75 is a hit, and one filled later or still open is a
 * miss. Younger reqs are too soon to tell and are left out (counted), as is a
 * req closed with no hire.
 *
 * Leak rule: benchmarks are cached per month and each month is built as of
 * the instant before that month began, which is before every req in the
 * month. A hire made later in the month is not in the benchmarks, which can
 * only make the replay slightly less informed, never better informed.
 *
 * Plain numbers and strings only, so the report is structured-cloned out of
 * the Worker.
 */

import type { Candidate, Event, Requisition, User } from '../../types/entities';
import type { DashboardConfig } from '../../types/config';
import type { CohortTier, ForecastingBenchmarks } from '../../types/forecastingTypes';
import type { ConfidenceLevel } from '../../types/onTrackPlanTypes';
import { buildHireIndex, type HireRecord } from './hireIndex';
import { getCohortBenchmark, NoMeasuredHiresError, predictTimeToFill } from '../forecastingService';
import { buildBenchmarksAsOf, computeCalibrationConfidence } from '../onTrackCalibrationService';
import { hiringRequisitions } from '../requisitionPurpose';
import { isOpenReq, officeOf } from '../enrichment/selectors';
import { calendarDays } from '../../../shared/calendarDays';

const DAY_MS = 86_400_000;

export const BLUEPRINT_BACKTEST_LOOKBACK_DAYS = 730;
export const BLUEPRINT_BACKTEST_MAX_REQS = 60;

export interface BlueprintBacktestInput {
  requisitions: Requisition[];
  candidates: Candidate[];
  events: Event[];
  users: User[];
  config: DashboardConfig;
  /** "Today" as epoch ms: the data date. The lookback counts back from it. */
  nowMs: number;
  lookbackDays?: number;
  maxReqs?: number;
}

export interface BlueprintBacktestResult {
  reqId: string;
  /** Day the req's fill clock started (UTC, YYYY-MM-DD): the day Blueprint is replayed as of. */
  startedOn: string;
  /** The cohort rung the replayed estimate came from. */
  tier: CohortTier;
  p25: number;
  p50: number;
  p75: number;
  /** Days to the first hire; null for a req still open (scored only once it is past its P75: a miss). */
  actualDays: number | null;
  /** Days from the clock's start to the data date. */
  elapsedDays: number;
}

export interface BlueprintBacktestReport {
  /** Reqs replayed with an estimate. */
  n: number;
  /** Of n, the actual fill time was at or under P75. */
  p75Held: number;
  /** Of n, the actual fill time was within P25 to P75. */
  rangeHeld: number;
  /** Of n, reqs still open past their P75 (each a miss on both counts). */
  openPastP75: number;
  /** Median of |actual - P50| in days over the filled reqs; null with none. */
  medianAbsErrorDays: number | null;
  /** Open reqs inside their replayed P75: too soon to tell, left out. */
  tooSoon: number;
  /** Reqs with no measured hire in the as-of history (nothing to estimate from). */
  skippedNoHistory: number;
  lookbackDays: number;
  results: BlueprintBacktestResult[];
}

export interface BacktestReq {
  reqId: string;
  startMs: number;
  /** Null while the req is still open. */
  actualDays: number | null;
  elapsedDays: number;
  profile: { function: string; level: string; jobFamily: string; locationType: string; office?: string };
}

function isoDay(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

function monthKey(ms: number): string {
  return new Date(ms).toISOString().slice(0, 7);
}

/** The instant before the month of `ms` began (UTC): earlier than every req that started in that month. */
export function monthBoundaryBefore(ms: number): number {
  const d = new Date(ms);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1) - 1;
}

/**
 * Past reqs whose clock started inside the lookback, newest first: every
 * filled req (its fill is its fastest measured hire, its start that hire's
 * clock start) and every req still open (its start is its open date). A req
 * closed with no hire has no outcome and is not selected. An unknown field
 * stays '' (the cohort ladder skips a rung with no value).
 */
export function selectBlueprintBacktestReqs(
  hires: HireRecord[],
  nowMs: number,
  lookbackDays: number,
  maxReqs: number,
  openReqs: Requisition[] = [],
): BacktestReq[] {
  const cutoff = nowMs - lookbackDays * DAY_MS;
  const fastest = new Map<string, HireRecord>();
  for (const h of hires) {
    const seen = fastest.get(h.reqId);
    if (!seen || h.fillDays < seen.fillDays) fastest.set(h.reqId, h);
  }
  const filled: BacktestReq[] = [...fastest.values()].map(h => ({
    reqId: h.reqId, startMs: h.startMs, actualDays: h.fillDays, elapsedDays: calendarDays(new Date(nowMs), new Date(h.startMs)),
    profile: { function: h.function ?? '', level: h.level ?? '', jobFamily: h.jobFamily ?? '', locationType: h.locationType ?? '', office: h.office ?? undefined },
  }));
  const open: BacktestReq[] = openReqs
    .filter(r => !fastest.has(r.req_id) && r.opened_at)
    .map(r => ({
      reqId: r.req_id, startMs: r.opened_at!.getTime(), actualDays: null,
      elapsedDays: calendarDays(new Date(nowMs), r.opened_at!),
      profile: { function: r.function ?? '', level: r.level ?? '', jobFamily: r.job_family ?? '', locationType: r.location_type ?? '', office: officeOf(r) ?? undefined },
    }));
  return [...filled, ...open]
    .filter(r => r.startMs >= cutoff && r.startMs <= nowMs)
    .sort((a, b) => b.startMs - a.startMs || a.reqId.localeCompare(b.reqId))
    .slice(0, maxReqs);
}

/** One req's replay against benchmarks as of its start; null when the history had no measured hire. */
export function replayBlueprintReq(
  req: BacktestReq,
  asOfBenchmarks: ForecastingBenchmarks,
  config: DashboardConfig,
): BlueprintBacktestResult | null {
  try {
    const prediction = predictTimeToFill(req.profile, asOfBenchmarks, [], config);
    return {
      reqId: req.reqId,
      startedOn: isoDay(req.startMs),
      tier: getCohortBenchmark(req.profile, asOfBenchmarks).tier,
      p25: prediction.p25Days,
      p50: prediction.medianDays,
      p75: prediction.p75Days,
      actualDays: req.actualDays,
      elapsedDays: req.elapsedDays,
    };
  } catch (err) {
    if (err instanceof NoMeasuredHiresError) return null;
    throw err;
  }
}

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/** A replay whose outcome is settled either way: more than its P75 has passed since the req opened. */
const decided = (r: BlueprintBacktestResult) => r.elapsedDays > r.p75;

export function summarizeBlueprintBacktest(
  replayed: BlueprintBacktestResult[],
  skippedNoHistory: number,
  lookbackDays: number,
): BlueprintBacktestReport {
  const results = replayed.filter(decided);
  const filled = results.filter((r): r is BlueprintBacktestResult & { actualDays: number } => r.actualDays !== null);
  return {
    n: results.length,
    p75Held: filled.filter(r => r.actualDays <= r.p75).length,
    rangeHeld: filled.filter(r => r.actualDays >= r.p25 && r.actualDays <= r.p75).length,
    openPastP75: results.length - filled.length,
    medianAbsErrorDays: median(filled.map(r => Math.abs(r.actualDays - r.p50))),
    tooSoon: replayed.length - results.length,
    skippedNoHistory,
    lookbackDays,
    results,
  };
}

/** Driven one req at a time, so a caller can run it straight through or yield between reqs. */
function* backtestSteps(input: BlueprintBacktestInput): Generator<void, BlueprintBacktestReport, void> {
  const { requisitions, candidates, events, users, config, nowMs } = input;
  const lookbackDays = input.lookbackDays ?? BLUEPRINT_BACKTEST_LOOKBACK_DAYS;
  const maxReqs = input.maxReqs ?? BLUEPRINT_BACKTEST_MAX_REQS;

  const openReqs = hiringRequisitions(requisitions, config).filter(isOpenReq);
  // Every candidate req, newest first; the cap counts reqs with a known outcome,
  // so a run of recent open reqs (too soon to tell) cannot shrink the sample.
  const reqs = selectBlueprintBacktestReqs(buildHireIndex(requisitions, candidates, events, config), nowMs, lookbackDays, Infinity, openReqs);
  yield;

  const cache = new Map<string, ForecastingBenchmarks>();
  const results: BlueprintBacktestResult[] = [];
  let skippedNoHistory = 0;
  let known = 0;
  for (const req of reqs) {
    if (known >= maxReqs) break;
    const key = monthKey(req.startMs);
    let benchmarks = cache.get(key);
    if (!benchmarks) {
      benchmarks = buildBenchmarksAsOf(new Date(monthBoundaryBefore(req.startMs)), requisitions, candidates, events, users, [], config, { withHireIndex: true });
      cache.set(key, benchmarks);
    }
    const result = replayBlueprintReq(req, benchmarks, config);
    if (result) { results.push(result); if (decided(result)) known++; } else skippedNoHistory++;
    yield;
  }
  return summarizeBlueprintBacktest(results, skippedNoHistory, lookbackDays);
}

export function runBlueprintBacktest(input: BlueprintBacktestInput): BlueprintBacktestReport {
  const steps = backtestSteps(input);
  let step = steps.next();
  while (!step.done) step = steps.next();
  return step.value;
}

/** Same pass with a yield between reqs (main-thread fallback). Null when cancelled. Identical results to the sync run. */
export async function runBlueprintBacktestChunked(
  input: BlueprintBacktestInput,
  yieldToHost: () => Promise<void>,
  isCancelled: () => boolean = () => false,
): Promise<BlueprintBacktestReport | null> {
  const steps = backtestSteps(input);
  let step = steps.next();
  while (!step.done) {
    await yieldToHost();
    if (isCancelled()) return null;
    step = steps.next();
  }
  return step.value;
}

/**
 * High / medium / low by the On-Track calibration thresholds: P75 coverage,
 * replayed reqs, and the MEAN absolute miss in days (the thresholds' own
 * definition of etaMAE, computed here from the results; the report's headline
 * miss is a median). Null with no replayed reqs.
 */
export function blueprintAccuracyConfidence(report: BlueprintBacktestReport): ConfidenceLevel | null {
  if (report.n === 0) return null;
  const filled = report.results.filter(r => r.actualDays !== null);
  if (filled.length === 0) return 'low';
  const meanAbsError = filled.reduce((sum, r) => sum + Math.abs(r.actualDays! - r.p50), 0) / filled.length;
  return computeCalibrationConfidence(report.p75Held / report.n, report.n, meanAbsError);
}

/** The plain-words accuracy line; null when no past req could be replayed. */
export function blueprintAccuracyLine(report: BlueprintBacktestReport): string | null {
  if (report.n === 0) return null;
  const pct = (part: number) => Math.round((part / report.n) * 100);
  const open = report.openPastP75 > 0 ? ` ${report.openPastP75} of the misses are reqs still open past their P75.` : '';
  return `Blueprint's P75 held on ${report.p75Held} of ${report.n} past reqs (${pct(report.p75Held)}%), and the P25–P75 range on ${report.rangeHeld} (${pct(report.rangeHeld)}%).${open}`;
}
