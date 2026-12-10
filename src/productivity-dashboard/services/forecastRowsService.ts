/**
 * Forecasting's rows: one verdict, one forecast per open req.
 *
 * Plan Phase 2 (owner-approved 2026-10-19):
 *  - "On track" is the one rule (`onTrackStatusFor`): the On-track kernel's
 *    75% ETA on or before the req's target. The target is the one Open Req
 *    Status uses (`resolveReqTarget`: your team's override, else the ATS
 *    target, else the time-to-fill goal), shown with its source. Three states
 *    only: on track, at risk, no target date. The 0-100 health score is a
 *    driver in the req drawer, not a verdict.
 *  - The forecast is the Monte Carlo P50 with its P10-P90 range, for every
 *    req (reqForecastService, run in the benchmarks Worker). A req with no
 *    simulated forecast shows the benchmark range (`predictedFillDateRange`)
 *    and says so.
 * Pure: the page and its tests feed it plain rows.
 */

import { startOfMonth, addMonths, format } from 'date-fns';
import type { RoleHealthMetrics } from '../types/forecastingTypes';
import type { ReqForecast } from './reqForecastService';
import type { ReqTarget } from './openReqTargets';
import { onTrackStatusFor } from './onTrackPlanService';

/** 'pending': the req's ETA or its shared target is still loading. */
export type ForecastStatus = 'on-track' | 'at-risk' | 'no-target-date' | 'pending';

export const FORECAST_STATUS_LABEL: Record<ForecastStatus, string> = {
  'on-track': 'On track',
  'at-risk': 'At risk',
  'no-target-date': 'No target date',
  pending: 'Checking',
};

export interface ForecastRow {
  reqId: string;
  target: ReqTarget;
  /** The target as a date (local noon of its calendar day), or null. */
  targetDate: Date | null;
  status: ForecastStatus;
  etaP50: Date | null;
  etaP75: Date | null;
  /** Days the 75% ETA lands after the target (negative: days to spare). Null without both. */
  daysLate: number | null;
  /** The simulated fill dates, or null (no pipeline, no hire in any run, or not simulated). */
  forecast: { p10: Date; p50: Date; p90: Date; confidence: 'HIGH' | 'MEDIUM' | 'LOW' } | null;
  /** The benchmark range shown when there is no simulated forecast. */
  benchmarkRange: { min: Date; max: Date } | null;
  /** The req's forecast pass has not reached it yet. */
  forecastPending: boolean;
}

const DAY_MS = 86_400_000;

/** A target's calendar day as a Date at local noon (never shifts a day in any zone). */
export function targetDateOf(target: ReqTarget): Date | null {
  return target.date ? new Date(`${target.date}T12:00:00`) : null;
}

/** The UTC calendar day of a local date, for comparing with the kernel's UTC date-only ETAs. */
function utcDay(date: Date): Date {
  return new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
}

export function forecastRow(health: RoleHealthMetrics, forecast: ReqForecast | undefined, target: ReqTarget): ForecastRow {
  const targetDate = targetDateOf(target);
  const etaP50 = forecast?.etaP50Ms != null ? new Date(forecast.etaP50Ms) : null;
  const etaP75 = forecast?.etaP75Ms != null ? new Date(forecast.etaP75Ms) : null;
  const targetLoading = target.source === 'Loading';
  let status: ForecastStatus;
  if (!forecast || targetLoading) status = 'pending';
  else status = onTrackStatusFor(targetDate ? utcDay(targetDate) : null, etaP75, forecast.pastBenchmark);
  const daysLate = etaP75 && targetDate ? Math.round((etaP75.getTime() - utcDay(targetDate).getTime()) / DAY_MS) : null;
  const mc = forecast?.monteCarlo ?? null;
  return {
    reqId: health.reqId,
    target,
    targetDate,
    status,
    etaP50,
    etaP75,
    daysLate,
    forecast: mc ? { p10: new Date(mc.p10Ms), p50: new Date(mc.p50Ms), p90: new Date(mc.p90Ms), confidence: mc.confidence } : null,
    benchmarkRange: health.predictedFillDateRange,
    forecastPending: !forecast,
  };
}

export interface ForecastSummary {
  total: number;
  onTrack: number;
  atRisk: number;
  noTarget: number;
  pending: number;
}

export function forecastSummary(rows: readonly ForecastRow[]): ForecastSummary {
  const summary: ForecastSummary = { total: rows.length, onTrack: 0, atRisk: 0, noTarget: 0, pending: 0 };
  for (const row of rows) {
    if (row.status === 'on-track') summary.onTrack++;
    else if (row.status === 'at-risk') summary.atRisk++;
    else if (row.status === 'no-target-date') summary.noTarget++;
    else summary.pending++;
  }
  return summary;
}

const STATUS_ORDER: Record<ForecastStatus, number> = { 'at-risk': 0, pending: 1, 'no-target-date': 2, 'on-track': 3 };

/**
 * The table's default order: at risk first, latest first; then the reqs
 * still being checked; then those with no target; then on track, the ones
 * with the least time to spare first.
 */
export function compareByOnTrack(a: ForecastRow, b: ForecastRow): number {
  const byStatus = STATUS_ORDER[a.status] - STATUS_ORDER[b.status];
  if (byStatus !== 0) return byStatus;
  const lateA = a.daysLate ?? -Infinity;
  const lateB = b.daysLate ?? -Infinity;
  if (lateA !== lateB) return lateB - lateA;
  return a.reqId.localeCompare(b.reqId);
}

export interface ExpectedFillMonth {
  /** First day of the month; null for the "later" bucket. */
  monthStart: Date | null;
  label: string;
  reqIds: string[];
}

/**
 * Reqs expected to fill, by the month of their simulated P50 fill date. A req
 * fills once in this model (the first hire), so a req with several openings
 * counts once. Reqs with no simulated forecast are not placed; the caller
 * says how many. `months` buckets from the as-of month, then one "Later".
 */
export function expectedFillsByMonth(rows: readonly ForecastRow[], asOf: Date, months = 6): { buckets: ExpectedFillMonth[]; notForecast: string[] } {
  const first = startOfMonth(asOf);
  const buckets: ExpectedFillMonth[] = Array.from({ length: months }, (_, i) => {
    const monthStart = addMonths(first, i);
    return { monthStart, label: format(monthStart, monthStart.getFullYear() === asOf.getFullYear() ? 'MMM' : 'MMM yyyy'), reqIds: [] };
  });
  const later: ExpectedFillMonth = { monthStart: null, label: 'Later', reqIds: [] };
  const notForecast: string[] = [];
  for (const row of rows) {
    if (!row.forecast) { notForecast.push(row.reqId); continue; }
    const p50 = row.forecast.p50;
    const index = (p50.getFullYear() - first.getFullYear()) * 12 + (p50.getMonth() - first.getMonth());
    if (index < 0) buckets[0].reqIds.push(row.reqId);
    else if (index < months) buckets[index].reqIds.push(row.reqId);
    else later.reqIds.push(row.reqId);
  }
  return { buckets: later.reqIds.length ? [...buckets, later] : buckets, notForecast };
}
