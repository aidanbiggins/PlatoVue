/**
 * BenchmarksInternalV2 — the super-admin comparison across organizations.
 *
 * One row per organization, one column per launch metric for the chosen
 * window, each cell the value and the sample size behind it. Aggregates
 * only: no requisition title or candidate id is read or shown. Nothing shows
 * until at least BENCHMARK_INTERNAL_MIN_ORGANIZATIONS organizations have
 * rows. Every load of this page is logged server-side (benchmark_audit).
 */

import React, { useEffect, useMemo, useState } from 'react';
import { BarChart3 } from 'lucide-react';
import { useAuth } from '../../../../contexts/AuthContext';
import { useInternalBenchmarks } from '../../../hooks/useBenchmarks';
import { useIsMobile } from '../../../hooks/useIsMobile';
import {
  BENCHMARK_INTERNAL_MIN_ORGANIZATIONS,
  BENCHMARK_METRICS,
  BENCHMARK_METRIC_KEYS,
  BENCHMARK_PERIODS,
  type BenchmarkMetricKey,
  type BenchmarkPeriod,
} from '../../../../shared/benchmarkTypes';
import { DataTableV2, type DataTableColumn } from '../table/DataTableV2';
import type { SortDirection } from '../table/SortableHeaderV2';
import { SubViewHeader } from '../SubViewHeader';
import { EmptyStateV2 } from '../EmptyStateV2';
import { TableSkeletonV2 } from '../ChartSkeletonV2';
import { Notice, Segmented, Select } from '../../common/controls';
import { ViewButton, ViewSheet, ViewSheetSection, ViewStateLine } from '../common/ViewSheet';
import { formatBenchmarkValue, NO_VALUE, PERIOD_DAYS_LABEL, relativeComputed } from './benchmarkFormat';

interface Cell { value: number | null; n: number }
interface OrgRow {
  id: string;
  name: string;
  cells: Partial<Record<BenchmarkMetricKey, Cell>>;
  computedAt: string | null;
}

const NO_EVIDENCE = 'Other companies’ rows are never shown. Each number is an aggregate computed nightly; it has no requisition or candidate rows to open.';

/** A phone's sort choices, in words: each column, both ways. */
const SORT_CHOICES: Array<{ value: string; label: string }> = [
  { value: 'name:asc', label: 'Organization, A to Z' },
  { value: 'name:desc', label: 'Organization, Z to A' },
  ...BENCHMARK_METRIC_KEYS.flatMap(metric => [
    { value: `${metric}:desc`, label: `${BENCHMARK_METRICS[metric].label}, highest first` },
    { value: `${metric}:asc`, label: `${BENCHMARK_METRICS[metric].label}, lowest first` },
  ]),
  { value: 'computed:desc', label: 'Computed, newest first' },
  { value: 'computed:asc', label: 'Computed, oldest first' },
];

/** A label joined into the state line: only its first word lowercased ("Organization, A to Z" → "organization, A to Z"). */
const lowerFirst = (text: string) => (/^[A-Z][a-z]/.test(text) ? text[0].toLowerCase() + text.slice(1) : text);

export function BenchmarksInternalV2() {
  const { userRole } = useAuth();
  const isSuperAdmin = userRole === 'super_admin';
  const load = useInternalBenchmarks(isSuperAdmin);
  const phone = useIsMobile();
  const [period, setPeriod] = useState<BenchmarkPeriod>('trailing_90d');
  const [sort, setSort] = useState<{ column: string; direction: SortDirection }>({ column: 'name', direction: 'asc' });
  // A phone: the period and the sort live in one View sheet, and one line
  // always names the period, since it changes every number.
  const [sheetOpen, setSheetOpen] = useState(false);
  useEffect(() => { if (!phone) setSheetOpen(false); }, [phone]);

  // Organizations with at least one real value: an empty sign-up has rows
  // (null values, sample 0) and must not count toward the gate.
  const organizations = useMemo(() => (load.status === 'ready' ? new Set(load.data.filter(r => r.value !== null).map(r => r.organization_id)) : new Set<string>()), [load]);

  const rows = useMemo<OrgRow[]>(() => {
    if (load.status !== 'ready') return [];
    const byOrg = new Map<string, OrgRow>();
    for (const r of load.data) {
      if (r.period !== period) continue;
      const row = byOrg.get(r.organization_id) ?? { id: r.organization_id, name: r.organization_name, cells: {}, computedAt: null };
      row.cells[r.metric_key] = { value: r.value, n: r.sample_size };
      if (!row.computedAt || r.computed_at > row.computedAt) row.computedAt = r.computed_at;
      byOrg.set(r.organization_id, row);
    }
    return [...byOrg.values()];
  }, [load, period]);

  const sorted = useMemo(() => {
    const key = (row: OrgRow): string | number | null => {
      if (sort.column === 'name') return row.name;
      if (sort.column === 'computed') return row.computedAt ? new Date(row.computedAt).getTime() : null;
      return row.cells[sort.column as BenchmarkMetricKey]?.value ?? null;
    };
    const dir = sort.direction === 'asc' ? 1 : -1;
    return [...rows].sort((x, y) => {
      const a = key(x); const b = key(y);
      if (a === null && b === null) return 0;
      if (a === null) return 1;
      if (b === null) return -1;
      return (typeof a === 'number' && typeof b === 'number' ? a - b : String(a).localeCompare(String(b))) * dir;
    });
  }, [rows, sort]);

  const columns = useMemo<DataTableColumn<OrgRow>[]>(() => [
    { key: 'name', header: 'Organization', sortable: true, render: row => <span className="text-sm font-medium text-foreground">{row.name}</span> },
    ...BENCHMARK_METRIC_KEYS.map<DataTableColumn<OrgRow>>(metric => ({
      key: metric,
      header: BENCHMARK_METRICS[metric].label,
      align: 'right',
      sortable: true,
      render: row => {
        const cell = row.cells[metric];
        if (!cell) return <span className="text-muted-foreground">{NO_VALUE}</span>;
        return (
          <span className="tabular-nums">
            <span className="text-foreground">{formatBenchmarkValue(metric, cell.value)}</span>
            <span className="text-muted-foreground"> · n={cell.n.toLocaleString()}</span>
          </span>
        );
      },
    })),
    { key: 'computed', header: 'Computed', align: 'right', sortable: true, render: row => <span className="text-muted-foreground">{relativeComputed(row.computedAt)}</span> },
  ], []);

  if (!isSuperAdmin) {
    return <EmptyStateV2 className="glass-panel px-6" icon={BarChart3} title="Not available" description="This page is for PlatoVue staff." />;
  }

  // The header and the audit note sit above every state; the audit row is
  // written on every call, the empty and failed ones included. A phone says
  // it once, quietly, under the list, so the organizations come first.
  const frame = (body: React.ReactNode) => (
    <div className="space-y-4">
      <SubViewHeader
        title="Benchmarks"
        navId="tab:benchmarks"
      />
      {!phone && <Notice tone="neutral" role="none" compact>Every view of this page is logged.</Notice>}
      {body}
      {phone && <p className="px-1 text-xs text-muted-foreground">Every view of this page is logged.</p>}
    </div>
  );

  if (load.status === 'loading') {
    return frame(
      <div role="status" aria-label="Loading benchmarks">
        <TableSkeletonV2 rows={6} />
      </div>,
    );
  }
  if (load.status === 'error') {
    return frame(<Notice tone="warning" role="alert">We couldn&rsquo;t load benchmarks. Try again in a moment.</Notice>);
  }
  if (organizations.size < BENCHMARK_INTERNAL_MIN_ORGANIZATIONS) {
    return frame(
      <EmptyStateV2
        className="glass-panel px-6"
        icon={BarChart3}
        title={`Benchmarks appear once at least ${BENCHMARK_INTERNAL_MIN_ORGANIZATIONS} organizations have data`}
        description={`${organizations.size} ${organizations.size === 1 ? 'organization has' : 'organizations have'} shared data so far. Benchmarks are recomputed nightly.`}
      />,
    );
  }

  const periodOptions = BENCHMARK_PERIODS.map(p => ({ value: p, label: `Trailing ${PERIOD_DAYS_LABEL[p]}` }));
  const sortValue = `${sort.column}:${sort.direction}`;
  const viewState = `Trailing ${PERIOD_DAYS_LABEL[period]} · sorted by ${lowerFirst(SORT_CHOICES.find(c => c.value === sortValue)?.label ?? SORT_CHOICES[0].label)}`;

  return frame(
    <>
      {phone ? (
        // The control row (no search here, so View alone at its right end),
        // then the full-width line saying how the list is set; it keeps two
        // lines' room, so a choice never moves the list.
        <div className="space-y-2">
          <div className="flex items-center justify-end">
            <ViewButton state={viewState} onClick={() => setSheetOpen(true)} />
          </div>
          <ViewStateLine>{viewState}</ViewStateLine>
        </div>
      ) : (
        <Segmented
          ariaLabel="Benchmark period"
          value={period}
          onChange={setPeriod}
          options={periodOptions}
        />
      )}
      <DataTableV2
        columns={columns}
        data={sorted}
        keyExtractor={row => row.id}
        sortColumn={sort.column}
        sortDirection={sort.direction}
        onSort={(column, direction) => setSort({ column, direction })}
        noEvidence={NO_EVIDENCE}
        minWidth="720px"
        caption="Benchmarks by organization"
        mobileCards={{ titleKey: 'name', primaryKeys: [...BENCHMARK_METRIC_KEYS], sortControl: phone ? 'none' : 'inline' }}
      />
      {phone && (
        <ViewSheet open={sheetOpen} onClose={() => setSheetOpen(false)} subtitle="Benchmarks">
          <ViewSheetSection label="Period">
            <Segmented fill ariaLabel="Benchmark period" value={period} onChange={setPeriod} options={periodOptions} />
          </ViewSheetSection>
          <ViewSheetSection label="Sort by" labelId="benchmarks-sheet-sort">
            <Select
              id="benchmarks-sheet-sort-select"
              labelledBy="benchmarks-sheet-sort"
              value={sortValue}
              onChange={value => { const [column, direction] = value.split(':'); setSort({ column, direction: direction as SortDirection }); }}
              options={SORT_CHOICES}
            />
          </ViewSheetSection>
        </ViewSheet>
      )}
    </>,
  );
}

export default BenchmarksInternalV2;
