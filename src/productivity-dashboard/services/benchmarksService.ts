/**
 * Benchmarks client (migration 111, docs/benchmarks-plan-2026-10-08.md).
 *
 * Every read goes through the contract's functions and table; the client
 * never holds another organization's rows except through the super-admin
 * function, which audits each call. Values stay null when the server sends
 * null: a missing number is never turned into 0.
 */

import { supabase } from '../../lib/supabase';
import {
  BENCHMARK_METRIC_KEYS,
  BENCHMARK_PERIODS,
  type BenchmarkCohort,
  type BenchmarkMetricKey,
  type BenchmarkPeriod,
  type BenchmarkRow,
} from '../../shared/benchmarkTypes';

/** One organization's latest row for a metric and period, named (super admins only). */
export interface InternalBenchmarkRow extends BenchmarkRow {
  organization_name: string;
}

const numberOrNull = (value: unknown): number | null => {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
};

const isMetric = (key: unknown): key is BenchmarkMetricKey => BENCHMARK_METRIC_KEYS.includes(key as BenchmarkMetricKey);
const isPeriod = (key: unknown): key is BenchmarkPeriod => BENCHMARK_PERIODS.includes(key as BenchmarkPeriod);

/** The latest row per organization, metric and period, with names. Raises for anyone but a super admin. */
export async function listInternalBenchmarkRows(): Promise<InternalBenchmarkRow[]> {
  if (!supabase) throw new Error('Supabase not configured');
  const { data, error } = await supabase.rpc('benchmark_internal_rows');
  if (error) throw error;
  return ((data ?? []) as any[])
    .filter(row => isMetric(row.metric_key) && isPeriod(row.period))
    .map(row => ({
      organization_id: row.organization_id,
      organization_name: row.organization_name,
      metric_key: row.metric_key,
      period: row.period,
      value: numberOrNull(row.value),
      sample_size: numberOrNull(row.sample_size) ?? 0,
      computed_at: row.computed_at,
    }));
}

/** The cross-company answer for one metric and period; the server applies the anonymity floor. */
export async function getBenchmarkCohort(metric: BenchmarkMetricKey, period: BenchmarkPeriod): Promise<BenchmarkCohort> {
  if (!supabase) throw new Error('Supabase not configured');
  const { data, error } = await supabase.rpc('benchmark_cohort', { p_metric: metric, p_period: period });
  if (error) throw error;
  const row = (data ?? {}) as Record<string, unknown>;
  return {
    metric_key: metric,
    period,
    organizations: numberOrNull(row.organizations) ?? 0,
    median: numberOrNull(row.median),
    p25: numberOrNull(row.p25),
    p75: numberOrNull(row.p75),
    suppressed: row.suppressed !== false,
    reason: typeof row.reason === 'string' ? row.reason : null,
    as_of: typeof row.as_of === 'string' ? row.as_of : null,
  };
}

/** An organization's own latest row for each metric and period (RLS limits the table to its members). */
export async function getOwnBenchmarkRows(orgId: string): Promise<BenchmarkRow[]> {
  if (!supabase) throw new Error('Supabase not configured');
  const { data, error } = await supabase
    .from('benchmark_snapshots')
    .select('organization_id, metric_key, period, value, sample_size, computed_at, computed_on')
    .eq('organization_id', orgId)
    .order('computed_on', { ascending: false });
  if (error) throw error;
  const latest = new Map<string, BenchmarkRow>();
  for (const row of (data ?? []) as any[]) {
    if (!isMetric(row.metric_key) || !isPeriod(row.period)) continue;
    const key = `${row.metric_key}|${row.period}`;
    if (latest.has(key)) continue; // newest first
    latest.set(key, {
      organization_id: row.organization_id,
      metric_key: row.metric_key,
      period: row.period,
      value: numberOrNull(row.value),
      sample_size: numberOrNull(row.sample_size) ?? 0,
      computed_at: row.computed_at,
    });
  }
  return [...latest.values()];
}

/** Admin only. Takes effect at the next nightly run. */
export async function setBenchmarksOptIn(orgId: string, enabled: boolean): Promise<void> {
  if (!supabase) throw new Error('Supabase not configured');
  const { error } = await supabase.rpc('set_benchmarks_opt_in', { p_org: orgId, p_enabled: enabled });
  if (error) throw error;
}

/** Whether the organization shares anonymous aggregates. Off when the column is not there yet. */
export async function getBenchmarksOptIn(orgId: string): Promise<boolean> {
  if (!supabase) return false;
  const { data, error } = await supabase
    .from('organizations')
    .select('benchmarks_opt_in')
    .eq('id', orgId)
    .maybeSingle();
  if (error) {
    if (error.code === '42703') return false; // migration 111 not applied yet
    throw error;
  }
  return (data as { benchmarks_opt_in?: boolean } | null)?.benchmarks_opt_in === true;
}
