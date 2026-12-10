/**
 * OracleBacksideV2 - Back face of the Oracle flip card
 * Shows simulation inputs, confidence reasoning, capacity analysis, and what-if knobs
 *
 * V2 version using Tailwind tokens and lucide-react icons.
 */

import React, { useCallback, useMemo, useState } from 'react';
import { format } from 'date-fns';
import {
  X,
  SlidersHorizontal,
  Gauge,
  ArrowLeftRight,
  Filter,
  Database,
  Lightbulb,
  CheckCircle,
  AlertCircle,
  Info,
  Users,
  UserCircle,
  Briefcase,
  Hourglass,
  AlertTriangle,
} from 'lucide-react';
import { DataTableV2, type DataTableColumn, type SortDirection } from '../table';
import {
  OracleExplainData,
  OracleKnobSettings,
  PriorWeightPreset,
  MinNPreset,
  PipelineCountInfo,
  StageRateInfo,
  StageDurationInfo,
  PRIOR_WEIGHT_VALUES,
  MIN_N_VALUES,
  ITERATIONS_RANGE,
} from './oracleTypes';
import {
  OracleCapacityRecommendation,
  OracleRecruiterCapacity,
  OracleStageQueueDiagnostic,
} from '../../../types/capacityTypes';
import { NA } from '../format';
import { TinyLabel } from '../HeadingsV2';
import { Badge, IconButton, Segmented, Slider } from '../../common/controls';
import {
  CONFIDENCE_LABEL,
  CONFIDENCE_TONE,
  toConfidenceKey,
} from '../confidenceTone';
import { useDashboard } from '../../../hooks/useDashboardContext';
import { useEvidence } from '../evidence';
import { evidenceLookup, evidenceRowsForIds, evidenceRowsForRefs, evidenceSection } from '../../../services/evidenceRows';
import type { EvidenceRef } from '../../../types/evidence';
import type { EvidenceRequest } from '../../../types/evidence';

/** Queue-model tables: the numbers are model outputs, not counts of candidates. */
const QUEUE_MODEL_NO_EVIDENCE =
  'Queue delay is a model output — demand at the stage divided by its service rate — not a count of candidates, so there are no rows to open.';

/** Preset labels as copy — the raw enum ('low', 'relaxed', ...) never ships. */
const PRIOR_WEIGHT_OPTIONS: { value: PriorWeightPreset; label: string }[] = [
  { value: 'low', label: 'Low' },
  { value: 'medium', label: 'Medium' },
  { value: 'high', label: 'High' },
];

const MIN_N_OPTIONS: { value: MinNPreset; label: string }[] = [
  { value: 'relaxed', label: 'Relaxed' },
  { value: 'standard', label: 'Standard' },
  { value: 'strict', label: 'Strict' },
];

interface OracleBacksideV2Props {
  explainData: OracleExplainData;
  knobSettings: OracleKnobSettings;
  onKnobChange: (settings: OracleKnobSettings) => void;
  hasKnobChanges: boolean;
  onClose: () => void;
}

/** Helper function to get icon for recommendation types */
function getRecommendationIcon(type: OracleCapacityRecommendation['type']) {
  switch (type) {
    case 'increase_throughput':
      return <Gauge className="w-3 h-3 text-primary" />;
    case 'reassign_workload':
      return <ArrowLeftRight className="w-3 h-3 text-accent-foreground" />;
    case 'reduce_demand':
      return <Filter className="w-3 h-3 text-warning" />;
    case 'improve_data':
      return <Database className="w-3 h-3 text-success" />;
    default:
      return <Lightbulb className="w-3 h-3 text-success" />;
  }
}

// ============================================
// TABLE SORTING (local to this file)
// ============================================

type SortValue = string | number | null | undefined;

const isMissing = (v: SortValue): boolean =>
  v === null || v === undefined || (typeof v === 'number' && Number.isNaN(v));

/** Compare two sort values; missing values always sort last regardless of direction. */
function compareSortValues(a: SortValue, b: SortValue, direction: SortDirection): number {
  const aMissing = isMissing(a);
  const bMissing = isMissing(b);
  if (aMissing && bMissing) return 0;
  if (aMissing) return 1;
  if (bMissing) return -1;
  const cmp =
    typeof a === 'number' && typeof b === 'number'
      ? a - b
      : String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: 'base' });
  return direction === 'asc' ? cmp : -cmp;
}

function sortRows<T>(
  rows: T[],
  getValue: (row: T, column: string) => SortValue,
  column: string,
  direction: SortDirection
): T[] {
  return [...rows].sort((a, b) =>
    compareSortValues(getValue(a, column), getValue(b, column), direction)
  );
}

interface TableSort {
  sortColumn: string;
  sortDirection: SortDirection;
  onSort: (column: string, direction: SortDirection) => void;
}

/** Controlled sort state for one table. */
function useTableSort(defaultColumn: string, defaultDirection: SortDirection): TableSort {
  const [sortColumn, setSortColumn] = useState<string>(defaultColumn);
  const [sortDirection, setSortDirection] = useState<SortDirection>(defaultDirection);
  const onSort = useCallback((column: string, direction: SortDirection) => {
    setSortColumn(column);
    setSortDirection(direction);
  }, []);
  return { sortColumn, sortDirection, onSort };
}

// Row shapes. `order` is the row's position in the pipeline sequence so the
// "Stage" column sorts in funnel order rather than alphabetically.
type PipelineCountRow = PipelineCountInfo & { order: number };
type StageRateRow = StageRateInfo & { order: number };
type StageDurationRow = StageDurationInfo & { order: number };
interface ThroughputRow {
  key: string;
  stageName: string;
  perWeek: number;
  n: number;
  order: number;
  /** The stage entries behind `n`, when capacity inference carried them. */
  refs?: EvidenceRef[];
}
type BottleneckRow = OracleStageQueueDiagnostic & { order: number };

const stageCell = (label: string) => (
  <span className="text-sm font-medium text-foreground">{label}</span>
);

const pipelineCountColumns: DataTableColumn<PipelineCountRow>[] = [
  { key: 'stage', header: 'Stage', sortable: true, render: (r) => stageCell(r.stageName) },
  {
    key: 'count',
    header: 'Count',
    align: 'right',
    sortable: true,
    render: (r) => <span className="tabular-nums text-foreground">{r.count}</span>,
  },
];

const pipelineCountSortValue = (r: PipelineCountRow, column: string): SortValue =>
  column === 'count' ? r.count : r.order;

/** A rate with no observation behind it is shown as em dash, never as a number. */
const ratePct = (rate: number | null): string =>
  rate === null ? NA : `${(rate * 100).toFixed(0)}%`;

const stageRateColumns: DataTableColumn<StageRateRow>[] = [
  { key: 'stage', header: 'Stage', sortable: true, render: (r) => stageCell(r.stageName) },
  {
    key: 'observed',
    header: 'Obs',
    align: 'center',
    sortable: true,
    cellClass: 'text-xs',
    render: (r) => <span className="tabular-nums text-foreground">{ratePct(r.observed)}</span>,
  },
  {
    key: 'prior',
    header: 'Prior',
    align: 'center',
    sortable: true,
    cellClass: 'text-xs',
    render: (r) => <span className="tabular-nums text-muted-foreground">{ratePct(r.prior)}</span>,
  },
  {
    key: 'shrunk',
    header: 'Final',
    align: 'center',
    sortable: true,
    cellClass: 'text-xs',
    render: (r) => <span className="tabular-nums text-primary">{ratePct(r.shrunk)}</span>,
  },
  {
    key: 'n',
    header: 'n',
    align: 'center',
    sortable: true,
    cellClass: 'text-xs',
    render: (r) => <span className="tabular-nums text-muted-foreground">{r.n}</span>,
  },
];

const stageRateSortValue = (r: StageRateRow, column: string): SortValue => {
  switch (column) {
    case 'observed':
      return r.observed;
    case 'prior':
      return r.prior;
    case 'shrunk':
      return r.shrunk;
    case 'n':
      return r.n;
    default:
      return r.order;
  }
};

const durationModelLabel = (model: StageDurationInfo['model']): string =>
  model === 'lognormal' ? 'Log-N' : model === 'constant' ? 'Const' : model;

const stageDurationColumns: DataTableColumn<StageDurationRow>[] = [
  { key: 'stage', header: 'Stage', sortable: true, render: (r) => stageCell(r.stageName) },
  {
    key: 'model',
    header: 'Model',
    align: 'center',
    sortable: true,
    cellClass: 'text-xs',
    render: (r) => (
      <span
        className={`tabular-nums ${r.model === 'lognormal' ? 'text-success' : 'text-muted-foreground'}`}
      >
        {durationModelLabel(r.model)}
      </span>
    ),
  },
  {
    key: 'medianDays',
    header: 'Median',
    align: 'center',
    sortable: true,
    cellClass: 'text-xs',
    render: (r) => <span className="tabular-nums text-foreground">{r.medianDays}d</span>,
  },
  {
    key: 'n',
    header: 'n',
    align: 'center',
    sortable: true,
    cellClass: 'text-xs',
    render: (r) => <span className="tabular-nums text-muted-foreground">{r.n}</span>,
  },
];

const stageDurationSortValue = (r: StageDurationRow, column: string): SortValue => {
  switch (column) {
    case 'model':
      return durationModelLabel(r.model);
    case 'medianDays':
      return r.medianDays;
    case 'n':
      return r.n;
    default:
      return r.order;
  }
};

const throughputColumns: DataTableColumn<ThroughputRow>[] = [
  { key: 'stage', header: 'Stage', sortable: true, render: (r) => stageCell(r.stageName) },
  {
    key: 'perWeek',
    header: '/wk',
    align: 'center',
    sortable: true,
    cellClass: 'text-micro',
    render: (r) => <span className="tabular-nums text-foreground">{r.perWeek.toFixed(1)}</span>,
  },
  {
    key: 'n',
    header: 'n',
    align: 'center',
    sortable: true,
    cellClass: 'text-micro',
    render: (r) => <span className="tabular-nums text-muted-foreground">{r.n}</span>,
  },
];

const throughputSortValue = (r: ThroughputRow, column: string): SortValue => {
  switch (column) {
    case 'perWeek':
      return r.perWeek;
    case 'n':
      return r.n;
    default:
      return r.order;
  }
};

/** Recruiter throughput rows in pipeline order; optional stages are omitted when absent. */
function buildRecruiterThroughputRows(recruiter: OracleRecruiterCapacity | null | undefined): ThroughputRow[] {
  if (!recruiter) return [];
  const stages: Array<[string, string, OracleRecruiterCapacity['hm_screens_per_week']]> = [
    ['screen', 'Screen', recruiter.screens_per_week],
    ['hm_screen', 'HM Screen', recruiter.hm_screens_per_week],
    ['onsite', 'Onsite', recruiter.onsites_per_week],
    ['offer', 'Offer', recruiter.offers_per_week],
  ];
  const rows: ThroughputRow[] = [];
  for (const [key, stageName, cap] of stages) {
    if (!cap) continue;
    rows.push({
      key,
      stageName,
      perWeek: cap.throughput_per_week,
      n: cap.n_transitions,
      order: rows.length,
      refs: cap.transition_refs,
    });
  }
  return rows;
}

const ownerLabel = (owner: OracleStageQueueDiagnostic['bottleneck_owner_type']): string =>
  owner === 'hm' ? 'HM' : owner === 'recruiter' ? 'RC' : 'Both';

const bottleneckColumns: DataTableColumn<BottleneckRow>[] = [
  { key: 'stage', header: 'Stage', sortable: true, render: (r) => stageCell(r.stage_name) },
  {
    key: 'owner',
    header: 'Owner',
    align: 'center',
    sortable: true,
    cellClass: 'text-micro',
    render: (r) => (
      <span
        className={`inline-flex items-center px-1.5 py-0.5 rounded text-micro font-medium ${
          r.bottleneck_owner_type === 'hm'
            ? 'bg-accent/20 text-accent-foreground'
            : 'bg-primary/20 text-primary'
        }`}
      >
        {ownerLabel(r.bottleneck_owner_type)}
      </span>
    ),
  },
  {
    key: 'demand',
    header: 'Demand',
    align: 'center',
    sortable: true,
    cellClass: 'text-micro',
    render: (r) => <span className="tabular-nums text-foreground">{r.demand}</span>,
  },
  {
    key: 'delay',
    header: 'Delay',
    align: 'center',
    sortable: true,
    cellClass: 'text-micro',
    render: (r) => <span className="tabular-nums text-warning">+{r.queue_delay_days.toFixed(1)}d</span>,
  },
];

const queueDelayColumns: DataTableColumn<BottleneckRow>[] = [
  { key: 'stage', header: 'Stage', sortable: true, render: (r) => stageCell(r.stage_name) },
  {
    key: 'demand',
    header: 'Demand',
    align: 'center',
    sortable: true,
    cellClass: 'text-micro',
    render: (r) => <span className="tabular-nums text-foreground">{r.demand}</span>,
  },
  {
    key: 'rate',
    header: 'Rate',
    align: 'center',
    sortable: true,
    cellClass: 'text-micro',
    render: (r) => <span className="tabular-nums text-foreground">{r.service_rate.toFixed(1)}/wk</span>,
  },
  {
    key: 'delay',
    header: 'Delay',
    align: 'center',
    sortable: true,
    cellClass: 'text-micro',
    render: (r) => <span className="tabular-nums text-warning">+{r.queue_delay_days.toFixed(1)}d</span>,
  },
];

const bottleneckSortValue = (r: BottleneckRow, column: string): SortValue => {
  switch (column) {
    case 'owner':
      return ownerLabel(r.bottleneck_owner_type);
    case 'demand':
      return r.demand;
    case 'rate':
      return r.service_rate;
    case 'delay':
      return r.queue_delay_days;
    default:
      return r.order;
  }
};

const withOrder = <T,>(rows: T[]): Array<T & { order: number }> =>
  rows.map((row, order) => ({ ...row, order }));

export function OracleBacksideV2({
  explainData,
  knobSettings,
  onKnobChange,
  hasKnobChanges,
  onClose,
}: OracleBacksideV2Props) {
  const showPerfWarning = knobSettings.iterations >= ITERATIONS_RANGE.performanceWarningThreshold;

  // Evidence: each input table row opens the candidates its number was
  // measured from — the ids and refs the services carried beside the count.
  const { state } = useDashboard();
  const { candidates, requisitions, users } = state.dataStore;
  const { openEvidence } = useEvidence();
  const lookup = useMemo(() => evidenceLookup(requisitions, users), [requisitions, users]);
  const candidateById = useMemo(() => new Map(candidates.map(c => [c.candidate_id, c])), [candidates]);
  const NOT_CARRIED = 'This forecast was built without the candidates behind this number, so its rows cannot be shown.';
  const open = useCallback((request: EvidenceRequest) => openEvidence({ subtitle: 'Forecasting', ...request }), [openEvidence]);

  const openPipelineCount = useCallback((r: PipelineCountRow) => open({
    title: `Pipeline by Stage · ${r.stageName}`,
    description: `Candidates on this requisition now in ${r.stageName} — the Count column (${r.count}), as the simulation started from them today.`,
    sections: [evidenceSection('count', 'Count', evidenceRowsForIds(r.candidateIds ?? [], candidateById, lookup, c => c.current_stage_entered_at), 'In stage since')],
    note: r.candidateIds === undefined ? NOT_CARRIED : undefined,
  }), [open, candidateById, lookup]);

  const openStageRate = useCallback((r: StageRateRow) => open({
    title: `Stage Pass Rates · ${r.stageName}`,
    description: `The ${r.n} candidates in the benchmark cohort observed entering ${r.stageName} — the n column and the observed rate's denominator. The observed rate is the share of them who went on to the next stage.`,
    sections: [evidenceSection('entered', `Entered ${r.stageName}`, evidenceRowsForIds(r.candidateIds ?? [], candidateById, lookup, c => c.applied_at, { stage: r.stage }), 'Applied on')],
    note: r.candidateIds === undefined
      ? NOT_CARRIED
      : 'Cohort history, not the current pipeline. Stage entry dates are not carried with the rate, so the date shown is when each candidate applied.',
  }), [open, candidateById, lookup]);

  const openStageDuration = useCallback((r: StageDurationRow) => open({
    title: `Stage Durations · ${r.stageName}`,
    description: `The ${r.n} measured stays in ${r.stageName} in the benchmark cohort — the n column behind the median of ${r.medianDays}d. A candidate who entered the stage twice appears twice.`,
    sections: [evidenceSection('stays', 'Measured stays', evidenceRowsForRefs(r.sampleRefs ?? [], candidateById, lookup, { stage: r.stage }), 'Entered stage on')],
    note: r.sampleRefs === undefined ? NOT_CARRIED : (r.n === 0 ? 'No stay was measured, so the median is the prior.' : undefined),
  }), [open, candidateById, lookup]);

  const openThroughput = useCallback((who: 'Recruiter' | 'HM', r: ThroughputRow, window: { start: Date; end: Date } | null | undefined) => {
    const when = window ? ` between ${format(window.start, 'MMM d')} and ${format(window.end, 'MMM d, yyyy')}` : ' in the capacity window';
    const owner = who === 'Recruiter' ? 'this recruiter moved into' : "moved into, on this hiring manager's requisitions,";
    const refs = r.refs;
    const unnamed = refs ? r.n - refs.length : 0;
    open({
      title: `${who} Throughput · ${r.stageName}`,
      description: `The ${r.n} candidates ${owner} ${r.stageName}${when} — the n column. Per week is that count over the window, shrunk toward the cohort prior.`,
      sections: [evidenceSection('entries', `Entered ${r.stageName}`, evidenceRowsForRefs(refs ?? [], candidateById, lookup), 'Entered stage on')],
      note: refs === undefined
        ? NOT_CARRIED
        : unnamed > 0 ? `${unnamed} of the ${r.n} movements ${unnamed === 1 ? 'was' : 'were'} recorded with no candidate and cannot be shown.` : undefined,
    });
  }, [open, candidateById, lookup]);

  // Controlled sort state per table. Input tables default to pipeline order;
  // bottleneck tables default to the largest delay first.
  const pipelineSort = useTableSort('stage', 'asc');
  const rateSort = useTableSort('stage', 'asc');
  const durationSort = useTableSort('stage', 'asc');
  const recruiterSort = useTableSort('stage', 'asc');
  const hmSort = useTableSort('stage', 'asc');
  const bottleneckSort = useTableSort('delay', 'desc');
  const queueSort = useTableSort('delay', 'desc');

  const pipelineCountRows = useMemo(
    () => sortRows(withOrder(explainData.pipelineCounts), pipelineCountSortValue, pipelineSort.sortColumn, pipelineSort.sortDirection),
    [explainData.pipelineCounts, pipelineSort.sortColumn, pipelineSort.sortDirection]
  );
  const stageRateRows = useMemo(
    () => sortRows(withOrder(explainData.stageRates), stageRateSortValue, rateSort.sortColumn, rateSort.sortDirection),
    [explainData.stageRates, rateSort.sortColumn, rateSort.sortDirection]
  );
  const stageDurationRows = useMemo(
    () => sortRows(withOrder(explainData.stageDurations), stageDurationSortValue, durationSort.sortColumn, durationSort.sortDirection),
    [explainData.stageDurations, durationSort.sortColumn, durationSort.sortDirection]
  );

  const capacity = explainData.capacity;
  const recruiterProfile = capacity?.profile?.recruiter;
  const hmInterviews = capacity?.profile?.hm?.interviews_per_week;
  const recruiterThroughputRows = useMemo(
    () => sortRows(buildRecruiterThroughputRows(recruiterProfile), throughputSortValue, recruiterSort.sortColumn, recruiterSort.sortDirection),
    [recruiterProfile, recruiterSort.sortColumn, recruiterSort.sortDirection]
  );
  const hmThroughputRows = useMemo<ThroughputRow[]>(() => {
    if (!hmInterviews) return [];
    const rows: ThroughputRow[] = [
      { key: 'interviews', stageName: 'Interviews', perWeek: hmInterviews.throughput_per_week, n: hmInterviews.n_transitions, order: 0, refs: hmInterviews.transition_refs },
    ];
    return sortRows(rows, throughputSortValue, hmSort.sortColumn, hmSort.sortDirection);
  }, [hmInterviews, hmSort.sortColumn, hmSort.sortDirection]);

  const topBottlenecks = capacity?.penaltyResultV11?.top_bottlenecks;
  const bottleneckRows = useMemo(
    () => sortRows(withOrder(topBottlenecks ?? []), bottleneckSortValue, bottleneckSort.sortColumn, bottleneckSort.sortDirection),
    [topBottlenecks, bottleneckSort.sortColumn, bottleneckSort.sortDirection]
  );
  const stageDiagnostics = capacity?.penaltyResult?.stage_diagnostics;
  const queueDelayRows = useMemo(() => {
    const top = (stageDiagnostics ?? [])
      .filter((d) => d.queue_delay_days > 0)
      .sort((a, b) => b.queue_delay_days - a.queue_delay_days)
      .slice(0, 4);
    return sortRows(withOrder(top), bottleneckSortValue, queueSort.sortColumn, queueSort.sortDirection);
  }, [stageDiagnostics, queueSort.sortColumn, queueSort.sortDirection]);

  return (
    <div className="p-3">
      {/* Header */}
      <div className="flex justify-between items-center mb-3">
        <div className="flex items-center gap-2">
          <span className="font-bold text-foreground">Fill forecast explained</span>
          {hasKnobChanges && (
            <Badge tone="accent" className="gap-1">
              <SlidersHorizontal className="w-3 h-3" aria-hidden="true" />
              Adjusted
            </Badge>
          )}
        </div>
        <IconButton
          className="bg-primary/20 text-primary hover:bg-primary/30 hover:text-primary"
          onClick={onClose}
          aria-label="Back to forecast"
        >
          <X className="w-5 h-5" aria-hidden="true" />
        </IconButton>
      </div>

      {/* Section: Inputs Used */}
      <div className="mb-3 p-2 rounded-md bg-muted/30">
        <TinyLabel className="mb-2">Inputs used</TinyLabel>

        {/* Pipeline Counts */}
        <div className="mb-2">
          <div className="text-muted-foreground mb-1 text-micro">Pipeline by Stage</div>
          <DataTableV2
            columns={pipelineCountColumns}
            data={pipelineCountRows}
            keyExtractor={(r) => r.stage}
            rowLabel={(r) => `${r.stageName}: ${r.count} in pipeline`}
            sortColumn={pipelineSort.sortColumn}
            sortDirection={pipelineSort.sortDirection}
            onSort={pipelineSort.onSort}
            onRowClick={openPipelineCount}
            fixedLayout={false}
            caption="Pipeline counts by stage"
          />
        </div>

        {/* Stage Pass Rates */}
        <div className="mb-2">
          <div className="text-muted-foreground mb-1 text-micro">Stage Pass Rates</div>
          <DataTableV2
            columns={stageRateColumns}
            data={stageRateRows}
            keyExtractor={(r) => r.stage}
            rowLabel={(r) => `${r.stageName}: pass rate from ${r.n} candidates`}
            sortColumn={rateSort.sortColumn}
            sortDirection={rateSort.sortDirection}
            onSort={rateSort.onSort}
            onRowClick={openStageRate}
            fixedLayout={false}
            caption="Stage pass rates"
          />
        </div>

        {/* Stage Durations */}
        <div className="mb-2">
          <div className="text-muted-foreground mb-1 text-micro">Stage Durations</div>
          <DataTableV2
            columns={stageDurationColumns}
            data={stageDurationRows}
            keyExtractor={(r) => r.stage}
            rowLabel={(r) => `${r.stageName}: median ${r.medianDays} days from ${r.n} stays`}
            sortColumn={durationSort.sortColumn}
            sortDirection={durationSort.sortDirection}
            onSort={durationSort.onSort}
            onRowClick={openStageDuration}
            fixedLayout={false}
            caption="Stage durations"
          />
        </div>

        {/* Simulation params */}
        <div className="flex gap-3 mt-2 text-micro">
          <div>
            <span className="text-muted-foreground">Iterations: </span>
            <span className="tabular-nums text-foreground">
              {explainData.iterations.toLocaleString()}
            </span>
          </div>
          <div>
            <span className="text-muted-foreground">Seed: </span>
            <span className="tabular-nums text-foreground text-micro" title={explainData.seed}>
              {explainData.seed.length > 12
                ? explainData.seed.substring(0, 12) + '…'
                : explainData.seed}
            </span>
          </div>
        </div>
      </div>

      {/* Section: Confidence */}
      <div className="mb-3 p-2 rounded-md bg-muted/30">
        <TinyLabel className="mb-2">Confidence analysis</TinyLabel>
        <div className="flex items-center gap-2 mb-2">
          <Badge tone={CONFIDENCE_TONE[toConfidenceKey(explainData.confidenceLevel)]}>
            {CONFIDENCE_LABEL[toConfidenceKey(explainData.confidenceLevel)]}
          </Badge>
        </div>
        <div className="text-micro">
          {explainData.confidenceReasons.map((reason, idx) => (
            <div key={idx} className="flex items-start gap-1 mb-1">
              {reason.impact === 'positive' ? (
                <CheckCircle className="w-3 h-3 text-success flex-shrink-0 mt-0.5" />
              ) : reason.impact === 'negative' ? (
                <AlertCircle className="w-3 h-3 text-warning flex-shrink-0 mt-0.5" />
              ) : (
                <Info className="w-3 h-3 text-muted-foreground flex-shrink-0 mt-0.5" />
              )}
              <span className="text-muted-foreground">{reason.message}</span>
            </div>
          ))}
        </div>
      </div>

      {/* Section: Capacity Analysis */}
      {explainData.capacity && (
        <div className="mb-3 p-2 rounded-md bg-muted/30">
          <div className="mb-2 flex items-center gap-2">
            <TinyLabel>Capacity analysis</TinyLabel>
            <Badge tone={explainData.capacity.isAvailable ? 'success' : 'neutral'}>
              {explainData.capacity.isAvailable ? 'Active' : 'Unavailable'}
            </Badge>
          </div>

          {explainData.capacity.isAvailable && explainData.capacity.profile ? (
            <div className="text-micro">
              {/* Inference Window */}
              {explainData.capacity.inferenceWindow && (
                <div className="text-muted-foreground mb-2 text-micro">
                  Based on {format(explainData.capacity.inferenceWindow.start, 'MMM d')} –{' '}
                  {format(explainData.capacity.inferenceWindow.end, 'MMM d, yyyy')}
                </div>
              )}

              {/* Global Workload Context */}
              {explainData.capacity.globalDemand && (
                <div className="mb-2 p-2 rounded bg-primary/10 border border-primary/20">
                  <div className="flex items-center gap-1 mb-1">
                    <Users className="w-3 h-3 text-primary" />
                    <span className="font-semibold text-foreground">Workload Context</span>
                  </div>
                  <div className="flex gap-3 text-micro">
                    <div>
                      <span className="text-muted-foreground">Recruiter: </span>
                      <span className="tabular-nums text-foreground">
                        {explainData.capacity.globalDemand.recruiter_context.open_req_count} reqs,{' '}
                        {explainData.capacity.globalDemand.recruiter_context.total_candidates_in_flight}{' '}
                        in-flight
                      </span>
                    </div>
                    {explainData.capacity.globalDemand.hm_context.hm_id && (
                      <div>
                        <span className="text-muted-foreground">HM: </span>
                        <span className="tabular-nums text-foreground">
                          {explainData.capacity.globalDemand.hm_context.open_req_count} reqs,{' '}
                          {explainData.capacity.globalDemand.hm_context.total_candidates_in_flight}{' '}
                          in-flight
                        </span>
                      </div>
                    )}
                  </div>
                  {explainData.capacity.globalDemand.demand_scope !== 'single_req' && (
                    <div className="text-muted-foreground mt-1 text-micro italic">
                      Demand computed from{' '}
                      {explainData.capacity.globalDemand.demand_scope === 'global_by_recruiter'
                        ? "recruiter's"
                        : "HM's"}{' '}
                      full portfolio
                    </div>
                  )}
                </div>
              )}

              {/* Recruiter Capacity */}
              {explainData.capacity.profile.recruiter && (
                <div className="mb-2">
                  <div className="flex items-center gap-1 mb-1">
                    <UserCircle className="w-3 h-3 text-primary" />
                    <span className="font-semibold text-foreground">Recruiter Throughput</span>
                    <Badge
                      tone={CONFIDENCE_TONE[toConfidenceKey(explainData.capacity.profile.recruiter.overall_confidence)]}
                    >
                      {CONFIDENCE_LABEL[toConfidenceKey(explainData.capacity.profile.recruiter.overall_confidence)]}
                    </Badge>
                  </div>
                  <DataTableV2
                    columns={throughputColumns}
                    data={recruiterThroughputRows}
                    keyExtractor={(r) => r.key}
                    rowLabel={(r) => `${r.stageName}: ${r.n} entries by this recruiter`}
                    sortColumn={recruiterSort.sortColumn}
                    sortDirection={recruiterSort.sortDirection}
                    onSort={recruiterSort.onSort}
                    onRowClick={(r) => openThroughput('Recruiter', r, explainData.capacity?.inferenceWindow)}
                    fixedLayout={false}
                    caption="Recruiter throughput"
                  />
                </div>
              )}

              {/* HM Capacity */}
              {explainData.capacity.profile.hm &&
                explainData.capacity.profile.hm.interviews_per_week && (
                  <div className="mb-2">
                    <div className="flex items-center gap-1 mb-1">
                      <Briefcase className="w-3 h-3 text-accent-foreground" />
                      <span className="font-semibold text-foreground">HM Throughput</span>
                      <Badge
                        tone={CONFIDENCE_TONE[toConfidenceKey(explainData.capacity.profile.hm.overall_confidence)]}
                      >
                        {CONFIDENCE_LABEL[toConfidenceKey(explainData.capacity.profile.hm.overall_confidence)]}
                      </Badge>
                    </div>
                    <DataTableV2
                      columns={throughputColumns}
                      data={hmThroughputRows}
                      keyExtractor={(r) => r.key}
                      rowLabel={(r) => `${r.stageName}: ${r.n} entries on this hiring manager's requisitions`}
                      sortColumn={hmSort.sortColumn}
                      sortDirection={hmSort.sortDirection}
                      onSort={hmSort.onSort}
                      onRowClick={(r) => openThroughput('HM', r, explainData.capacity?.inferenceWindow)}
                      fixedLayout={false}
                      caption="Hiring manager throughput"
                    />
                  </div>
                )}

              {/* Queue Delays with Bottleneck Attribution */}
              {explainData.capacity.penaltyResultV11 &&
              explainData.capacity.penaltyResultV11.top_bottlenecks.length > 0 ? (
                <div className="mb-2">
                  <div className="flex items-center gap-1 mb-1">
                    <Hourglass className="w-3 h-3 text-warning" />
                    <span className="font-semibold text-foreground">Bottlenecks</span>
                  </div>
                  <DataTableV2
                    columns={bottleneckColumns}
                    data={bottleneckRows}
                    keyExtractor={(r) => r.stage}
                    sortColumn={bottleneckSort.sortColumn}
                    sortDirection={bottleneckSort.sortDirection}
                    onSort={bottleneckSort.onSort}
                    noEvidence={QUEUE_MODEL_NO_EVIDENCE}
                    fixedLayout={false}
                    caption="Bottlenecks"
                  />
                  <div className="flex justify-between mt-1 font-semibold text-foreground">
                    <span>Total Queue Delay:</span>
                    <span className="text-warning">
                      +{explainData.capacity.totalQueueDelayDays.toFixed(1)}d
                    </span>
                  </div>
                </div>
              ) : explainData.capacity.penaltyResult &&
                explainData.capacity.penaltyResult.top_bottlenecks.length > 0 ? (
                /* Fallback to v1 display if v1.1 not available */
                <div className="mb-2">
                  <div className="flex items-center gap-1 mb-1">
                    <Hourglass className="w-3 h-3 text-warning" />
                    <span className="font-semibold text-foreground">Queue Delays</span>
                  </div>
                  <DataTableV2
                    columns={queueDelayColumns}
                    data={queueDelayRows}
                    keyExtractor={(r) => r.stage}
                    sortColumn={queueSort.sortColumn}
                    sortDirection={queueSort.sortDirection}
                    onSort={queueSort.onSort}
                    noEvidence={QUEUE_MODEL_NO_EVIDENCE}
                    fixedLayout={false}
                    caption="Queue delays"
                  />
                  <div className="flex justify-between mt-1 font-semibold text-foreground">
                    <span>Total Queue Delay:</span>
                    <span className="text-warning">
                      +{explainData.capacity.totalQueueDelayDays.toFixed(1)}d
                    </span>
                  </div>
                </div>
              ) : null}

              {/* Prescriptive Recommendations */}
              {explainData.capacity.recommendations &&
                explainData.capacity.recommendations.length > 0 && (
                  <div className="mb-2 p-2 rounded bg-success/10 border border-success/20">
                    <div className="flex items-center gap-1 mb-1">
                      <Lightbulb className="w-3 h-3 text-success" />
                      <span className="font-semibold text-foreground">To Improve</span>
                      <Badge
                        className="ml-1"
                        tone={CONFIDENCE_TONE[toConfidenceKey(explainData.capacity.profile?.overall_confidence || 'LOW')]}
                      >
                        {CONFIDENCE_LABEL[toConfidenceKey(explainData.capacity.profile?.overall_confidence || 'LOW')]}
                      </Badge>
                    </div>
                    <div className="text-micro">
                      {explainData.capacity.recommendations.slice(0, 2).map((rec, idx) => (
                        <div key={idx} className="flex items-start gap-1 mb-1">
                          {getRecommendationIcon(rec.type)}
                          <div>
                            <span className="text-foreground">{rec.description}</span>
                            {rec.estimated_impact_days > 0 && (
                              <span className="text-success ml-1 italic">
                                (est. ~{rec.estimated_impact_days}d faster)
                              </span>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

              {/* Cohort Fallback Notice */}
              {explainData.capacity.profile.used_cohort_fallback && (
                <div className="mt-2 p-1 rounded bg-warning/10 text-micro text-warning flex items-center gap-1">
                  <Info className="w-3 h-3" />
                  Using cohort averages (insufficient individual data)
                </div>
              )}

              {/* Confidence Reasons */}
              {(explainData.capacity.profile.confidence_reasons.length > 0 ||
                (explainData.capacity.globalDemand?.confidence_reasons.length ?? 0) > 0) && (
                <div className="mt-2 text-micro">
                  {[
                    ...(explainData.capacity.globalDemand?.confidence_reasons || []),
                    ...explainData.capacity.profile.confidence_reasons,
                  ]
                    .slice(0, 3)
                    .map((r, i) => (
                      <div key={i} className="flex items-start gap-1 mb-1">
                        {r.impact === 'positive' ? (
                          <CheckCircle className="w-3 h-3 text-success flex-shrink-0 mt-0.5" />
                        ) : r.impact === 'negative' ? (
                          <AlertCircle className="w-3 h-3 text-warning flex-shrink-0 mt-0.5" />
                        ) : (
                          <Info className="w-3 h-3 text-muted-foreground flex-shrink-0 mt-0.5" />
                        )}
                        <span className="text-muted-foreground">{r.message}</span>
                      </div>
                    ))}
                </div>
              )}
            </div>
          ) : (
            <div className="p-2 rounded bg-muted text-muted-foreground text-xs flex items-center gap-1">
              <Info className="w-3.5 h-3.5" />
              {!explainData.capacity.profile
                ? 'Capacity data not available'
                : 'No capacity constraints detected'}
            </div>
          )}
        </div>
      )}

      {/* Section: What-If Knobs */}
      <div className="p-2 rounded-md bg-muted/30">
        <TinyLabel className="mb-2">Assumptions (What-If)</TinyLabel>

        {/* Prior Weight (m) */}
        <div className="mb-3">
          <div className="flex justify-between items-center mb-1">
            <span className="text-xs text-foreground">Prior Weight (m)</span>
            <span className="text-xs tabular-nums text-primary">
              {PRIOR_WEIGHT_VALUES[knobSettings.priorWeight]}
            </span>
          </div>
          <Segmented<PriorWeightPreset>
            ariaLabel="Prior weight"
            fill
            value={knobSettings.priorWeight}
            onChange={(next) => onKnobChange({ ...knobSettings, priorWeight: next })}
            options={PRIOR_WEIGHT_OPTIONS}
          />
        </div>

        {/* Min N Threshold */}
        <div className="mb-3">
          <div className="flex justify-between items-center mb-1">
            <span className="text-xs text-foreground">Sample Threshold</span>
            <span className="text-xs tabular-nums text-primary">
              n≥{MIN_N_VALUES[knobSettings.minNThreshold]}
            </span>
          </div>
          <Segmented<MinNPreset>
            ariaLabel="Sample threshold"
            fill
            value={knobSettings.minNThreshold}
            onChange={(next) => onKnobChange({ ...knobSettings, minNThreshold: next })}
            options={MIN_N_OPTIONS}
          />
        </div>

        {/* Iterations */}
        <div>
          <div className="flex justify-between items-center mb-1">
            <span className="text-xs text-foreground">Iterations</span>
            <span className="text-xs tabular-nums text-primary">
              {knobSettings.iterations.toLocaleString()}
            </span>
          </div>
          <Slider
            aria-label="Simulation iterations"
            aria-valuetext={`${knobSettings.iterations.toLocaleString()} iterations`}
            min={ITERATIONS_RANGE.min}
            max={ITERATIONS_RANGE.max}
            step={1000}
            value={knobSettings.iterations}
            onChange={(e) => onKnobChange({ ...knobSettings, iterations: Number(e.target.value) })}
          />
          {showPerfWarning && (
            <div className="mt-1 text-micro text-warning flex items-center gap-1">
              <AlertTriangle className="w-3 h-3" aria-hidden="true" />
              Higher iterations may slow down updates
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export default OracleBacksideV2;
