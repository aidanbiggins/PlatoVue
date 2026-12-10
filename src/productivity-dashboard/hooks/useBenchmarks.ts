/**
 * Loads the benchmark surfaces' data: the super-admin comparison, and an
 * organization's own rows with the anonymous cohort beside them. Components
 * go through here rather than importing the service (service boundary).
 */

import { useEffect, useState } from 'react';
import { BENCHMARK_METRIC_KEYS, type BenchmarkCohort, type BenchmarkMetricKey, type BenchmarkPeriod, type BenchmarkRow } from '../../shared/benchmarkTypes';
import { getBenchmarkCohort, getOwnBenchmarkRows, listInternalBenchmarkRows, type InternalBenchmarkRow } from '../services/benchmarksService';

type Load<T> = { status: 'loading' } | { status: 'error' } | { status: 'ready'; data: T };

/** Every organization's latest rows. Only call it for a super admin: each call is audited server-side. */
export function useInternalBenchmarks(enabled: boolean): Load<InternalBenchmarkRow[]> {
  const [state, setState] = useState<Load<InternalBenchmarkRow[]>>({ status: 'loading' });
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    setState({ status: 'loading' });
    listInternalBenchmarkRows().then(
      data => { if (live) setState({ status: 'ready', data }); },
      () => { if (live) setState({ status: 'error' }); },
    );
    return () => { live = false; };
  }, [enabled]);
  return state;
}

export interface OwnBenchmarks {
  rows: BenchmarkRow[];
  cohorts: Partial<Record<BenchmarkMetricKey, BenchmarkCohort>>;
}

/** The organization's own latest rows, and the cohort answer for each metric in the period. */
export function useOwnBenchmarks(orgId: string | undefined, period: BenchmarkPeriod): Load<OwnBenchmarks> {
  const [state, setState] = useState<Load<OwnBenchmarks>>({ status: 'loading' });
  useEffect(() => {
    if (!orgId) return;
    let live = true;
    setState({ status: 'loading' });
    (async () => {
      const [rows, cohortList] = await Promise.all([
        getOwnBenchmarkRows(orgId),
        // One metric failing to answer leaves its tile without a median, not the panel blank.
        Promise.all(BENCHMARK_METRIC_KEYS.map(metric => getBenchmarkCohort(metric, period).catch(() => null))),
      ]);
      const cohorts: OwnBenchmarks['cohorts'] = {};
      cohortList.forEach((cohort, i) => { if (cohort) cohorts[BENCHMARK_METRIC_KEYS[i]] = cohort; });
      return { rows, cohorts };
    })().then(
      data => { if (live) setState({ status: 'ready', data }); },
      () => { if (live) setState({ status: 'error' }); },
    );
    return () => { live = false; };
  }, [orgId, period]);
  return state;
}
