/**
 * The hiring runway's track record (owner decision 2026-10-22: every forecast
 * shows how often it came true). The runway is replayed as of past Mondays,
 * on the rows as they stood that day (asOfRows), and each forecast is set
 * against the hires that then landed inside its horizon. Only forecasts whose
 * horizon has fully passed are scored. Replays stop at the time budget, so a
 * large organization gets fewer points rather than a slow page; the count is
 * always shown with the result.
 */

import { startOfWeek, subWeeks } from 'date-fns';
import type { Candidate, Event, Requisition, User } from '../types/entities';
import type { DashboardConfig } from '../types/config';
import { makeRowsAsOf } from './asOfRows';
import { measureHiringRunway, projectHiringRunway, RUNWAY_HORIZON_OPTIONS, RUNWAY_YIELD_WINDOW_DAYS } from './hiringRunwayService';
import { hiringRequisitions } from './requisitionPurpose';
import { isEffectiveHire } from './enrichment/selectors';
import { dataWindowStart } from './dataWindowService';
import type { ScreenSittings } from './screenLoad';

const WEEK = 7 * 86_400_000;
const DAY = 86_400_000;
/** How long a track record replays past days before it stops; the days it scored stand. */
export const TRACK_RECORD_BUDGET_MS = 3000;

export interface RunwayTrackPoint {
  /** The Monday the forecast is replayed as of. */
  asOf: Date;
  horizonWeeks: number;
  expected: number;
  /** Hires that landed in the horizon after it. */
  actual: number;
}

export interface RunwayHorizonRecord {
  /** Scored forecasts at this horizon. */
  n: number;
  /** Mean of |forecast − hires|, in hires. */
  typicalMiss: number;
  /** Mean of forecast − hires: above 0 the runway ran high. */
  bias: number;
  /** Mean hires that landed, for scale. */
  meanActual: number;
}

export interface RunwayTrackRecord {
  points: RunwayTrackPoint[];
  byHorizon: Partial<Record<number, RunwayHorizonRecord>>;
  /** Replay days dropped because the time budget ran out. */
  skipped: number;
}

export interface RunwayTrackRecordInput {
  requisitions: Requisition[];
  candidates: Candidate[];
  events: Event[];
  users: User[];
  config: DashboardConfig;
  now: Date;
  /** Weeks between replay days. */
  everyWeeks?: number;
  /** Replay days at most. */
  maxDays?: number;
  /** Stop replaying after this long; the scored days stand. */
  budgetMs?: number;
  /**
   * The run's classified interviews: each replay keeps the sittings that started
   * on or before its day instead of classifying every event again (most of a
   * replay's cost). Omitted, each replay classifies its own events.
   */
  interviews?: ScreenSittings;
  clock?: () => number;
}

export function runwayTrackRecord(input: RunwayTrackRecordInput): RunwayTrackRecord {
  const { requisitions, candidates, events, users, config, now, interviews, everyWeeks = 3, maxDays = 9, budgetMs = TRACK_RECORD_BUDGET_MS, clock = () => Date.now() } = input;
  const started = clock();
  const shortest = Math.min(...RUNWAY_HORIZON_OPTIONS);
  // The first replay day whose shortest horizon has fully passed, then back.
  const latest = startOfWeek(subWeeks(now, shortest));
  // A replay needs its yield window inside the loaded data.
  const windowStart = dataWindowStart(config.dataWindowDays, now);
  const earliest = windowStart ? windowStart.getTime() + RUNWAY_YIELD_WINDOW_DAYS * DAY : -Infinity;
  const days: Date[] = [];
  for (let i = 0; i < maxDays; i++) {
    const day = subWeeks(latest, i * everyWeeks);
    if (day.getTime() < earliest) break;
    days.push(day);
  }

  const hiring = new Set(hiringRequisitions(requisitions, config).map(r => r.req_id));
  const hireTimes = candidates
    .filter(c => hiring.has(c.req_id) && c.hired_at && isEffectiveHire(c))
    .map(c => c.hired_at!.getTime());
  const hiresIn = (from: number, to: number) => hireTimes.reduce((n, t) => (t > from && t <= to ? n + 1 : n), 0);

  const rowsAsOf = makeRowsAsOf({ requisitions, candidates, events, users });
  const points: RunwayTrackPoint[] = [];
  let skipped = 0;
  for (const day of days) {
    if (clock() - started > budgetMs) { skipped++; continue; }
    const rows = rowsAsOf(day, { strict: true });
    const asOfInterviews = interviews ? { sittings: interviews.sittings.filter(s => s.startedAt.getTime() <= day.getTime()), lengthMedians: interviews.lengthMedians } : undefined;
    const measured = measureHiringRunway({ ...rows, config, now: day, interviews: asOfInterviews });
    for (const horizon of RUNWAY_HORIZON_OPTIONS) {
      const end = day.getTime() + horizon * WEEK;
      if (end > now.getTime()) continue;
      const expected = projectHiringRunway(measured, horizon).projection.expectedHires;
      if (expected === null) continue;
      points.push({ asOf: day, horizonWeeks: horizon, expected, actual: hiresIn(day.getTime(), end) });
    }
  }

  const byHorizon: RunwayTrackRecord['byHorizon'] = {};
  for (const horizon of RUNWAY_HORIZON_OPTIONS) {
    const mine = points.filter(p => p.horizonWeeks === horizon);
    if (!mine.length) continue;
    const mean = (f: (p: RunwayTrackPoint) => number) => mine.reduce((s, p) => s + f(p), 0) / mine.length;
    byHorizon[horizon] = { n: mine.length, typicalMiss: mean(p => Math.abs(p.expected - p.actual)), bias: mean(p => p.expected - p.actual), meanActual: mean(p => p.actual) };
  }
  return { points, byHorizon, skipped };
}
