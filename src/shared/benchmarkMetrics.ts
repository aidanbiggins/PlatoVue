/**
 * The benchmark measures (docs/benchmarks-plan-2026-10-08.md, section 4).
 *
 * One value per (metric, period), each computed by the service the app shows
 * the same number from, over the window the app's own "last N days" preset
 * builds (src/shared/presetRange.ts: the end of today, N days back). Nothing
 * here re-implements a rule:
 *
 *   ttf_days                 calculateTTFComparison (Data Health): trueMedianTTF over hires
 *                            dated in the window; zombie and re-opened roles are out.
 *                            Sample: the hires the median is built from (trueMeasured).
 *   offer_accept_rate        buildOfferAnalysis (Offers page tile): accepted over accepted +
 *                            declined, offers extended in the window; pending and closed out.
 *                            Sample: accepted + declined.
 *   days_to_first_screen     rolePeerComparisonService.daysToFirstScreen (role page): the
 *                            role's open date to its first dated screen entry, median over
 *                            roles opened in the window, counted in UTC calendar days
 *                            (src/shared/calendarDays.ts). Sample: roles with a measured value.
 *   scorecard_latency_hours  computeInterviewerLoad (Interviewers): org.latencyMedianHours, over
 *                            interviews that ENDED in the window (the service's rule, not
 *                            "filed in the window"). Sample: org.latencyCount.
 *
 * The rows arrive already past the dashboard's data boundary (removed
 * applications, review queues, the source filter: src/shared/prepareOrgRows.ts),
 * so this module counts and never filters. A value is null, never 0, when
 * its inputs are missing; sample_size is the true count. Pure and
 * deterministic: the clock is an input.
 */

import type { Candidate, Event, Requisition, User } from '../productivity-dashboard/types/entities';
import type { DashboardConfig } from '../productivity-dashboard/types/config';
import { calculateTTFComparison, assessAllReqHealth } from '../productivity-dashboard/services/reqHealthService';
import { DEFAULT_HYGIENE_SETTINGS } from '../productivity-dashboard/types/dataHygieneTypes';
import { buildOfferAnalysis } from '../productivity-dashboard/services/offerAnalysisService';
import { daysToFirstScreen, median } from '../productivity-dashboard/services/rolePeerComparisonService';
import { rowsByReq } from '../productivity-dashboard/services/roleCohortService';
import { computeInterviewerLoad } from '../productivity-dashboard/services/interviewerLoadService';
import { BENCHMARK_METRIC_KEYS, BENCHMARK_PERIODS, BENCHMARK_PERIOD_DAYS, type BenchmarkMeasure, type BenchmarkMetricKey, type BenchmarkPeriod } from './benchmarkTypes';
import { lastDaysRange, type DateWindow } from './presetRange';
import { calendarDays } from './calendarDays';

export interface BenchmarkInput {
  requisitions: Requisition[];
  candidates: Candidate[];
  events: Event[];
  users: User[];
  config: DashboardConfig;
  now: Date;
  /** prepareOrgRows' kits ever booked (review queues included); absent, the events are asked. */
  bookedKits?: ReadonlySet<string>;
}

/** The window the app's "last N days" preset builds: the end of `now`'s day, N days back. */
export function benchmarkWindow(period: BenchmarkPeriod, now: Date): DateWindow {
  return lastDaysRange(BENCHMARK_PERIOD_DAYS[period], now);
}

type Value = { value: number | null; sample_size: number };

export function computeBenchmarkMeasures(input: BenchmarkInput): BenchmarkMeasure[] {
  const { requisitions, candidates, events, users, config, now, bookedKits } = input;

  // Health assessments do not depend on the window: once.
  const assessments = assessAllReqHealth(requisitions, candidates, events, DEFAULT_HYGIENE_SETTINGS, now);
  const reqRows = rowsByReq(candidates, events, requisitions.map(r => r.req_id));

  const compute: Record<BenchmarkMetricKey, (window: DateWindow) => Value> = {
    ttf_days: window => {
      const ttf = calculateTTFComparison(requisitions, candidates, assessments, DEFAULT_HYGIENE_SETTINGS, window);
      return { value: ttf.trueMedianTTF, sample_size: ttf.trueMeasured };
    },
    offer_accept_rate: window => {
      const offers = buildOfferAnalysis({ candidates, requisitions, users, filters: { dateRange: window, useWeighted: false, normalizeByLoad: false } });
      return { value: offers.acceptRate, sample_size: offers.accepted + offers.declined };
    },
    days_to_first_screen: window => {
      const days: number[] = [];
      for (const req of requisitions) {
        if (!req.opened_at || req.opened_at < window.startDate || req.opened_at > window.endDate) continue;
        const rows = reqRows.get(req.req_id);
        if (!rows) continue;
        const { value } = daysToFirstScreen({ req, rows }, config, calendarDays);
        if (value !== null) days.push(value);
      }
      return { value: median(days), sample_size: days.length };
    },
    scorecard_latency_hours: window => {
      const load = computeInterviewerLoad({
        requisitions, candidates, events, users, now, bookedKits,
        filters: { dateRange: window, useWeighted: false, normalizeByLoad: false },
        config: { countScorecardOnlyInterviews: config.countScorecardOnlyInterviews ?? true, timezone: config.timezone, interviewSteps: config.interviewSteps },
      });
      return { value: load.org.latencyMedianHours, sample_size: load.org.latencyCount };
    },
  };

  const out: BenchmarkMeasure[] = [];
  for (const period of BENCHMARK_PERIODS) {
    const window = benchmarkWindow(period, now);
    for (const metric_key of BENCHMARK_METRIC_KEYS) {
      const { value, sample_size } = compute[metric_key](window);
      out.push({ metric_key, period, value: value !== null && Number.isFinite(value) ? value : null, sample_size });
    }
  }
  return out;
}
