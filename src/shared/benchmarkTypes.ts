/**
 * Cross-company benchmarks (docs/benchmarks-plan-2026-10-08.md).
 *
 * A benchmark row is an aggregate and nothing else: one organization, one
 * metric, one window, the value and the sample size it rests on. No
 * candidate ids, no names, no requisition titles. The value is null, never
 * 0, when the sample is too small or the inputs are missing; sample_size is
 * always set so a reader can tell a thin number from a solid one.
 *
 * Shared by the nightly job (supabase/functions/benchmark-snapshot), the
 * parity harness and the client, so the three agree on every key.
 */

/** The periods a snapshot is computed over, ending at the run's `now`. */
export const BENCHMARK_PERIODS = ['trailing_90d', 'trailing_365d'] as const;
export type BenchmarkPeriod = typeof BENCHMARK_PERIODS[number];

export const BENCHMARK_PERIOD_DAYS: Record<BenchmarkPeriod, number> = { trailing_90d: 90, trailing_365d: 365 };

/**
 * The launch metrics (owner decision D5, 2026-10-08), each computed by the
 * app's own service so an organization's row equals the number it sees in
 * its app for the same window.
 */
export const BENCHMARK_METRICS = {
  /** Median days from the role opening to the hire (true TTF: zombie and re-opened roles excluded). Sample: hires. */
  ttf_days: { label: 'Time to fill', unit: 'days', better: 'lower' },
  /** Accepted offers over decided offers (accepted + declined); pending offers are not in the rate. Sample: decided offers. */
  offer_accept_rate: { label: 'Offer accept rate', unit: 'rate', better: 'higher' },
  /** Median days from the role opening to its first recorded recruiter screen (the role page's rule). Sample: roles opened in the period with a screen. */
  days_to_first_screen: { label: 'Days to first screen', unit: 'days', better: 'lower' },
  /** Median hours from an interview's end to the scorecard being filed. Sample: filed scorecards. */
  scorecard_latency_hours: { label: 'Scorecard turnaround', unit: 'hours', better: 'lower' },
} as const;
export type BenchmarkMetricKey = keyof typeof BENCHMARK_METRICS;
export const BENCHMARK_METRIC_KEYS = Object.keys(BENCHMARK_METRICS) as BenchmarkMetricKey[];

/** One row of benchmark_snapshots, as the job writes it and the client reads it. */
export interface BenchmarkRow {
  organization_id: string;
  metric_key: BenchmarkMetricKey;
  period: BenchmarkPeriod;
  /** Null when the sample is too small or the inputs are missing; never 0 as a stand-in. */
  value: number | null;
  /** The count the value rests on (hires, decided offers, roles, scorecards). Always set. */
  sample_size: number;
  computed_at: string;
}

/** What the job computes before it knows the organization id or the clock. */
export type BenchmarkMeasure = Pick<BenchmarkRow, 'metric_key' | 'period' | 'value' | 'sample_size'>;

/**
 * The cross-company answer for one metric and period, as `benchmark_cohort`
 * returns it. Suppressed below the anonymity floor (owner decision D1:
 * at least 5 contributing organizations, none more than half the sample).
 */
export interface BenchmarkCohort {
  metric_key: BenchmarkMetricKey;
  period: BenchmarkPeriod;
  /** Contributing organizations with a non-null value. */
  organizations: number;
  median: number | null;
  p25: number | null;
  p75: number | null;
  suppressed: boolean;
  /** Why it is suppressed: 'too_few_organizations' | 'one_organization_dominates' | null. */
  reason: string | null;
  /** When the newest contributing row was computed. */
  as_of: string | null;
}

/** The anonymity floor, in one place (owner decision D1). */
export const BENCHMARK_FLOOR = { minOrganizations: 5, maxShareOfSample: 0.5 } as const;

/** A super admin's internal comparison needs this many organizations before it shows anything. */
export const BENCHMARK_INTERNAL_MIN_ORGANIZATIONS = 2;
