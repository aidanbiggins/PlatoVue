/**
 * How a benchmark number is written. Null is "–", never 0 (data truth policy);
 * the sample size always travels with the value so a thin number reads as thin.
 */

import { BENCHMARK_METRICS, type BenchmarkMetricKey, type BenchmarkPeriod } from '../../../../shared/benchmarkTypes';
import { calendarDays } from '../../../../shared/calendarDays';

export const NO_VALUE = '–';

export const PERIOD_LABEL: Record<BenchmarkPeriod, string> = {
  trailing_90d: 'Trailing 90 days',
  trailing_365d: 'Trailing 365 days',
};

export const PERIOD_DAYS_LABEL: Record<BenchmarkPeriod, string> = {
  trailing_90d: '90 days',
  trailing_365d: '365 days',
};

/** Days and hours to one decimal with their unit, a rate as a whole percent. Null stays "–". */
export function formatBenchmarkValue(metric: BenchmarkMetricKey, value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return NO_VALUE;
  switch (BENCHMARK_METRICS[metric].unit) {
    case 'rate': return `${(value * 100).toFixed(0)}%`;
    case 'hours': return `${value.toFixed(1)}h`;
    default: return `${value.toFixed(1)}d`;
  }
}

/** "3 min ago", "5 h ago", "2 d ago", else a short date. Unknown is "–". */
export function relativeComputed(iso: string | null | undefined, now: Date = new Date()): string {
  if (!iso) return NO_VALUE;
  const then = new Date(iso).getTime();
  if (!Number.isFinite(then)) return NO_VALUE;
  const minutes = Math.round((now.getTime() - then) / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = calendarDays(now, new Date(iso));
  if (days === 0) return `${hours} h ago`;
  if (days < 14) return `${days} d ago`;
  return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}
