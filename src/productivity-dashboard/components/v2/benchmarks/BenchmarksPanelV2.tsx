/**
 * BenchmarksPanelV2 — "How you compare", on the Overview tab.
 *
 * Four tiles, one per launch metric: the organization's own nightly number,
 * and under it the median across PlatoVue customers when enough of them
 * share (the server applies the anonymity floor and says why when it
 * suppresses). The panel is always shown and says what is missing instead of
 * leaving a gap. A missing number is "–", never 0.
 */

import React, { useState } from 'react';
import { useAuth } from '../../../../contexts/AuthContext';
import { useOwnBenchmarks } from '../../../hooks/useBenchmarks';
import {
  BENCHMARK_FLOOR,
  BENCHMARK_METRICS,
  BENCHMARK_METRIC_KEYS,
  BENCHMARK_PERIODS,
  type BenchmarkCohort,
  type BenchmarkMetricKey,
  type BenchmarkPeriod,
  type BenchmarkRow,
} from '../../../../shared/benchmarkTypes';
import { KPICardV2 } from '../KPICardV2';
import { PanelTitle } from '../HeadingsV2';
import { Segmented } from '../../common/controls';
import { formatBenchmarkValue, NO_VALUE, PERIOD_DAYS_LABEL, relativeComputed } from './benchmarkFormat';

const NO_EVIDENCE = 'Computed nightly over your whole organization, not the filters on this page, so no row set here adds up to it.';

/** The line under a tile: the customers' median, or why there is none. */
export function comparisonSubtitle(metric: BenchmarkMetricKey, cohort: BenchmarkCohort | undefined, hasRow: boolean): string {
  if (!hasRow) return 'Computed nightly';
  if (!cohort) return 'Comparison not available right now';
  if (!cohort.suppressed && cohort.median !== null) {
    return `Customers’ median: ${formatBenchmarkValue(metric, cohort.median)} (${cohort.organizations} organizations)`;
  }
  if (cohort.reason === 'one_organization_dominates') return 'Not shown: one organization would dominate the sample';
  return `Benchmarks appear once at least ${BENCHMARK_FLOOR.minOrganizations} organizations share anonymous data`;
}

export function BenchmarksPanelV2() {
  const { currentOrg } = useAuth();
  const [period, setPeriod] = useState<BenchmarkPeriod>('trailing_90d');
  const load = useOwnBenchmarks(currentOrg?.id, period);

  const rows: BenchmarkRow[] = load.status === 'ready' ? load.data.rows : [];
  const cohorts = load.status === 'ready' ? load.data.cohorts : {};
  // Phase 2 waits for the floor (owner decision D4): the panel exists only
  // once at least one cohort can be shown. Until then, nothing on Overview.
  const anyShown = load.status === 'ready' && BENCHMARK_METRIC_KEYS.some(metric => cohorts[metric] && !cohorts[metric].suppressed);
  if (!anyShown) return null;

  return (
    <section aria-labelledby="ov-benchmarks-title" className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <PanelTitle id="ov-benchmarks-title">How you compare</PanelTitle>
        <Segmented
          size="sm"
          ariaLabel="Comparison window"
          value={period}
          onChange={setPeriod}
          options={BENCHMARK_PERIODS.map(p => ({ value: p, label: PERIOD_DAYS_LABEL[p] }))}
        />
      </div>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {BENCHMARK_METRIC_KEYS.map(metric => {
          const own = rows.find(r => r.metric_key === metric && r.period === period);
          const cohort = cohorts[metric];
          return (
            <KPICardV2
              key={metric}
              accent="primary"
              label={BENCHMARK_METRICS[metric].label}
              value={own ? formatBenchmarkValue(metric, own.value) : NO_VALUE}
              subtitle={comparisonSubtitle(metric, cohort, !!own)}
              helpText={own
                ? `${own.value === null ? 'Not enough data for a number' : 'Your number'} (n=${own.sample_size.toLocaleString()}), over the last ${PERIOD_DAYS_LABEL[period]}. Computed ${relativeComputed(own.computed_at)}.`
                : undefined}
              noEvidence={NO_EVIDENCE}
            />
          );
        })}
      </div>
    </section>
  );
}

export default BenchmarksPanelV2;
