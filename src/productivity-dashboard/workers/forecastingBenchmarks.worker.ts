/**
 * Forecasting Benchmarks Worker
 *
 * WHY THIS EXISTS
 * ---------------
 * `buildForecastingBenchmarks` walks every candidate and every event once per
 * cohort (global + one per function, level, job family and location type), and
 * `runCalibrationBacktest` then replays up to 50 closed reqs against as-of
 * snapshots of the same data. On a 1,500-req / ~200k-candidate tenant that is
 * minutes of work. Both used to run inside a `useMemo` in the On-Track Plan
 * panel, on the main thread, in the same commit that mounted the panel — so
 * picking a req from the combobox froze the tab before the dropdown could even
 * close.
 *
 * This Worker does the same computation off the main thread and posts the two
 * results as they land: benchmarks first (that is what the plan needs to
 * render), calibration afterwards (it only refines the confidence label).
 *
 * It is deliberately a SEPARATE Worker from metrics.worker.ts. That Worker is a
 * singleton the metrics pipeline terminates and re-sends to on every filter
 * change; a multi-minute benchmark job queued in it would delay every metrics
 * pass behind it. Two Workers run in parallel and neither can stall the other.
 *
 * Both payloads are plain numbers/strings/records — no Dates, no Maps — so they
 * are structured-clone-safe on the way back.
 */

// Weeks start on Monday everywhere in PlatoVue. The main bundle loads this
// setting at startup; a worker is its own bundle and must load it too, or
// every weekly number it computes starts on Sunday while the drawers that
// open those numbers start on Monday: the chart said 8 for one week and
// the drawer listed 1 from the week before it.
import '../../weekStart';
import { buildPlanBenchmarks } from '../services/forecastingService';
import { runCalibrationBacktest } from '../services/onTrackCalibrationService';
import { reqForecastChunks } from '../services/reqForecastService';
import type { User } from '../types/entities';
import type { HiringManagerFriction } from '../types/metrics';
import type { DashboardConfig } from '../types/config';

/* eslint-disable no-restricted-globals */
const ctx: Worker = self as any;

export interface ForecastingBenchmarksRequest {
  type: 'compute';
  id: string;
  epoch: string;
  /** Dates arrive as epoch numbers (~20x cheaper to clone than Date objects). */
  requisitions: any[];
  candidates: any[];
  events: any[];
  users: User[];
  hmFriction: HiringManagerFriction[];
  config: DashboardConfig;
  /** Backtest lookback window in days — the caller owns this threshold. */
  lookbackDays: number;
  /** Maximum closed reqs to backtest — the caller owns this threshold. */
  maxReqs: number;
  /** "Today" for every open req's forecast: the data date (lastImportAt), epoch ms. */
  asOfMs: number;
}

function ensureDate(v: any): Date | null {
  if (v === null || v === undefined) return null;
  if (v instanceof Date) return v;
  if (typeof v === 'number') return new Date(v);
  if (typeof v === 'string') return new Date(v);
  return null;
}

/** Rehydrate in place — avoids allocating a second copy of 200k candidates. */
function rehydrateDatesInPlace(requisitions: any[], candidates: any[], events: any[]): void {
  for (const r of requisitions) {
    r.opened_at = ensureDate(r.opened_at);
    r.closed_at = ensureDate(r.closed_at);
    r.target_start_date = ensureDate(r.target_start_date);
  }
  for (const c of candidates) {
    c.applied_at = ensureDate(c.applied_at);
    c.first_contacted_at = ensureDate(c.first_contacted_at);
    c.current_stage_entered_at = ensureDate(c.current_stage_entered_at);
    c.hired_at = ensureDate(c.hired_at);
    c.offer_extended_at = ensureDate(c.offer_extended_at);
    c.offer_accepted_at = ensureDate(c.offer_accepted_at);
    c.rejected_at = ensureDate(c.rejected_at);
    c.withdrawn_at = ensureDate(c.withdrawn_at);
    c.offer_declined_at = ensureDate(c.offer_declined_at);
  }
  for (const e of events) {
    e.event_at = ensureDate(e.event_at);
  }
}

ctx.addEventListener('message', (event: MessageEvent<ForecastingBenchmarksRequest>) => {
  const data = event.data;
  if (!data || data.type !== 'compute') return;

  const { id, epoch, requisitions, candidates, events, users, hmFriction, config } = data;

  // Prove the Worker is alive so the main thread can cancel its fallback timer.
  ctx.postMessage({ id, epoch, type: 'ack' });

  rehydrateDatesInPlace(requisitions, candidates, events);

  let benchmarks;
  try {
    const t0 = Date.now();
    benchmarks = buildPlanBenchmarks(
      requisitions, candidates, events, users, hmFriction, config, new Date(data.asOfMs)
    );
    ctx.postMessage({ id, epoch, type: 'benchmarks', data: benchmarks, elapsedMs: Date.now() - t0 });
  } catch (err) {
    ctx.postMessage({
      id, epoch, type: 'error',
      error: err instanceof Error ? err.message : String(err),
    });
    return;
  }

  // Every open req's forecast (ETA + Monte Carlo), posted in chunks as they
  // land: Forecasting's table fills in while the rest computes. Before
  // calibration, which only refines a trust line.
  try {
    const t2 = Date.now();
    let posted = 0;
    for (const chunk of reqForecastChunks({ requisitions, candidates, benchmarks, hmFriction, config, asOf: new Date(data.asOfMs) }, true)) {
      posted += chunk.length;
      ctx.postMessage({ id, epoch, type: 'req-forecasts', data: chunk, done: false });
    }
    ctx.postMessage({ id, epoch, type: 'req-forecasts', data: [], done: true, count: posted, elapsedMs: Date.now() - t2 });
  } catch (err) {
    ctx.postMessage({ id, epoch, type: 'req-forecasts-failed', error: err instanceof Error ? err.message : String(err) });
  }

  // Calibration is a refinement, not a prerequisite: the plan renders from the
  // benchmarks above. A failure here leaves calibration undefined — the same
  // thing the old `catch { return undefined }` did — rather than blanking the
  // whole tab.
  try {
    const t1 = Date.now();
    const report = runCalibrationBacktest({
      requisitions, candidates, events, users, hmFriction, config,
      lookbackDays: data.lookbackDays,
      maxReqs: data.maxReqs,
    });
    ctx.postMessage({
      id, epoch, type: 'calibration',
      data: report.metrics,
      elapsedMs: Date.now() - t1,
    });
  } catch (err) {
    ctx.postMessage({
      id, epoch, type: 'calibration-failed',
      error: err instanceof Error ? err.message : String(err),
    });
  }
});

export {};
