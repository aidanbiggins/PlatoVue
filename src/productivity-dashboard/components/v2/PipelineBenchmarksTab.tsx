/**
 * Pipeline Benchmarks Tab - Configure target pass-through rates and stage durations
 *
 * Allows users to set target PTR (pass-through rate) for each pipeline stage.
 * Shows actual performance vs target to identify underperforming stages.
 */

import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { TrendingUp, TrendingDown, CheckCircle, AlertTriangle, RotateCcw } from 'lucide-react';
import { useInRouterContext, useNavigate } from 'react-router-dom';
import { useDashboard } from '../../hooks/useDashboardContext';
import { useAuth } from '../../../contexts/AuthContext';
import {
  PipelineBenchmarkConfig,
  DEFAULT_PIPELINE_BENCHMARKS,
  getPerformanceStatus,
  PerformanceStatus
} from '../../types/pipelineTypes';
import { CanonicalStage } from '../../types/entities';
import type { EvidenceRef } from '../../types/evidence';
import type { MetricFilters } from '../../types/metrics';
import { useEvidence } from './evidence';
import { evidenceLookup, evidenceRowsForRefs, evidenceSection } from '../../services/evidenceRows';
import { saveOrgConfig, loadOrgConfig } from '../../services/configService';
import { PanelTitle } from './HeadingsV2';
import { DataTableV2, type DataTableColumn, type SortDirection } from './table';
import { Badge, Button, InfoTip, NumberInput } from '../common/controls';
import { SettingsSaveBar, SettingsSection } from './SettingsSection';
import { ConfirmDialog } from '../common/overlay';
import { NA, formatDateRange } from './format';
import { InAppLink } from './common/InAppLink';

// Stage display configuration
const STAGE_CONFIG: Record<string, { label: string; description: string }> = {
  [CanonicalStage.SCREEN]: {
    label: 'Screen',
    description: 'Initial recruiter screen to HM screen'
  },
  [CanonicalStage.HM_SCREEN]: {
    label: 'HM screen',
    description: 'HM phone screen to onsite/technical'
  },
  [CanonicalStage.ONSITE]: {
    label: 'Onsite',
    description: 'Onsite interviews to offer decision'
  },
  [CanonicalStage.OFFER]: {
    label: 'Offer',
    description: 'Offer extended to accepted/hired'
  },
};

interface ActualPTRData {
  stage: CanonicalStage;
  /** The stage a pass leads to. */
  toStage: CanonicalStage;
  /** Null when the data never records anyone reaching `toStage` (see notRecorded). */
  actualRate: number | null;
  /** Nothing in the data marks anyone reaching `toStage`: no rate, no grade. */
  notRecorded: boolean;
  sampleSize: number;
  /** The candidates the rate was computed from: entered the stage in the period, and those who passed. */
  enteredRefs: EvidenceRef[];
  convertedRefs: EvidenceRef[];
}

/** How the table names the stage a pass leads to. */
const NEXT_STAGE_LABEL: Partial<Record<CanonicalStage, string>> = {
  [CanonicalStage.HM_SCREEN]: 'HM screen',
  [CanonicalStage.ONSITE]: 'Onsite',
  [CanonicalStage.OFFER]: 'Offer',
  [CanonicalStage.HIRED]: 'Hired',
};

/** One row of the stage benchmarks table: config + derived actuals, computed once per render. */
interface BenchmarkRow {
  stage: CanonicalStage;
  /** Position in the configured pipeline order; the default sort. */
  pipelineIndex: number;
  label: string;
  description: string | undefined;
  targetPassRate: number;
  minPassRate: number;
  actual: ActualPTRData | undefined;
  status: PerformanceStatus | null;
  /** Actual minus target, in percentage points (formatted string), null without data. */
  variance: string | null;
}

// Display ordinal for the status column (worst first when ascending). Not a threshold.
const STATUS_SORT_ORDER: Record<PerformanceStatus, number> = {
  critical: 0,
  behind: 1,
  'on-track': 2,
  ahead: 3,
  // Ungraded (no observations) carries no risk signal — sorts last.
  'no-data': 4,
};

type SortValue = number | string | null | undefined;

function getSortValue(row: BenchmarkRow, column: string): SortValue {
  switch (column) {
    case 'stage': return row.pipelineIndex;
    case 'targetPassRate': return row.targetPassRate;
    case 'minPassRate': return row.minPassRate;
    case 'actualRate': return row.actual?.actualRate ?? null;
    case 'status': return row.status ? STATUS_SORT_ORDER[row.status] : null;
    case 'variance': return row.variance !== null ? parseFloat(row.variance) : null;
    default: return row.pipelineIndex;
  }
}

/** Nulls last regardless of direction; numbers numerically, strings by locale. */
function compareSortValues(a: SortValue, b: SortValue, direction: SortDirection): number {
  const aNull = a === null || a === undefined;
  const bNull = b === null || b === undefined;
  if (aNull && bNull) return 0;
  if (aNull) return 1;
  if (bNull) return -1;
  let cmp: number;
  if (typeof a === 'number' && typeof b === 'number') cmp = a - b;
  else cmp = String(a).localeCompare(String(b), undefined, { numeric: true });
  return direction === 'asc' ? cmp : -cmp;
}

/**
 * The status in the words a settings page uses for a target and a minimum:
 * at or above the target, between the minimum and the target, under the
 * minimum. The engine's finer grades (ahead / on track / behind) still sort the
 * column; a reader sees only where the rate sits against the two numbers typed
 * on this page.
 */
const STATUS_FACE: Record<Exclude<PerformanceStatus, 'no-data'>, { tone: 'success' | 'warning' | 'destructive'; label: string; icon: typeof CheckCircle }> = {
  ahead: { tone: 'success', label: 'At target', icon: CheckCircle },
  'on-track': { tone: 'warning', label: 'Below target', icon: AlertTriangle },
  behind: { tone: 'warning', label: 'Below target', icon: AlertTriangle },
  critical: { tone: 'destructive', label: 'Below minimum', icon: AlertTriangle },
};

function getStatusBadge(status: PerformanceStatus) {
  if (status === 'no-data') return null;
  const face = STATUS_FACE[status];
  const Icon = face.icon;
  return <Badge tone={face.tone} className="gap-1"><Icon className="w-3 h-3" />{face.label}</Badge>;
}

const VARIANCE_TEXT: Record<'success' | 'warning' | 'destructive', string> = {
  success: 'text-success',
  warning: 'text-warning',
  destructive: 'text-destructive',
};

/** The filter dimensions the master filter bar can narrow reqs by, as the caption names them. */
const FILTER_DIMENSIONS: Array<[keyof MetricFilters, string]> = [
  ['recruiterIds', 'recruiter'],
  ['hiringManagerIds', 'hiring manager'],
  ['functions', 'function'],
  ['businessUnits', 'business unit'],
  ['costCenters', 'cost center'],
  ['jobFamilies', 'job family'],
  ['levels', 'level'],
  ['regions', 'region'],
  ['locationTypes', 'location type'],
  ['sources', 'source'],
];

/** "all reqs", or "filtered by recruiter and region": what the master filters leave in. */
function reqScopeLine(filters: MetricFilters | undefined): string {
  const active = FILTER_DIMENSIONS
    .filter(([key]) => Array.isArray(filters?.[key]) && (filters?.[key] as unknown[]).length > 0)
    .map(([, label]) => label);
  if (active.length === 0) return 'all reqs';
  const named = active.length > 1 ? `${active.slice(0, -1).join(', ')} and ${active[active.length - 1]}` : active[0];
  return `filtered by ${named}`;
}

/** Where the filter bar lives: the page that carries the same numbers. Absent outside a router. */
function FilterBarLink() {
  const navigate = useNavigate();
  return <InAppLink tone="primary" onClick={() => navigate('/diagnose/overview')}>Change range or filters on Overview</InAppLink>;
}

export function PipelineBenchmarksTab() {
  const { state } = useDashboard();
  const { openEvidence } = useEvidence();
  const inRouter = useInRouterContext();
  const { candidates: storeCandidates, requisitions: storeRequisitions, users: storeUsers } = state.dataStore;
  const evidenceIndex = useMemo(() => evidenceLookup(storeRequisitions, storeUsers), [storeRequisitions, storeUsers]);
  const candidateById = useMemo(() => new Map(storeCandidates.map(c => [c.candidate_id, c])), [storeCandidates]);
  const { currentOrg, user } = useAuth();
  const organizationId = currentOrg?.id;

  const [benchmarks, setBenchmarks] = useState<PipelineBenchmarkConfig>(DEFAULT_PIPELINE_BENCHMARKS);
  // What is saved, so Discard has something to go back to.
  const [savedBenchmarks, setSavedBenchmarks] = useState<PipelineBenchmarkConfig>(DEFAULT_PIPELINE_BENCHMARKS);
  const [isDirty, setIsDirty] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [success, setSuccess] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Stage table sort (controlled). Default: pipeline order.
  const [sortColumn, setSortColumn] = useState<string>('stage');
  const [sortDirection, setSortDirection] = useState<SortDirection>('asc');
  const [confirmReset, setConfirmReset] = useState(false);

  // Load config on mount and whenever the org changes.
  useEffect(() => {
    if (!organizationId) {
      setBenchmarks(DEFAULT_PIPELINE_BENCHMARKS);
      setSavedBenchmarks(DEFAULT_PIPELINE_BENCHMARKS);
      return;
    }

    // Cancellation token: a slow load for the previous org must not overwrite
    // the benchmarks the newly selected org just loaded.
    let cancelled = false;

    async function loadConfig() {
      const config = await loadOrgConfig(organizationId!);
      if (cancelled) return;
      // An org with no saved benchmarks gets the defaults — inheriting the
      // previous org's targets would mislabel this org's stages on/off track
      // and write those targets back on the next save.
      setBenchmarks(config?.pipelineBenchmarks ?? DEFAULT_PIPELINE_BENCHMARKS);
      setSavedBenchmarks(config?.pipelineBenchmarks ?? DEFAULT_PIPELINE_BENCHMARKS);
      setIsDirty(false);
      setSuccess(null);
      setError(null);
    }
    loadConfig();

    return () => { cancelled = true; };
  }, [organizationId]);

  // Actual pass-through rates: the team funnel the engine computed once over
  // every req in the filters, with the candidates it counted beside each
  // count, so a row opens exactly the people behind its rate. Adding up the
  // recruiter rows instead dropped the reqs whose owner has no row.
  const teamFunnel = state.overview?.funnelConversion;
  const actualPTRs = useMemo<ActualPTRData[]>(() => {
    if (!teamFunnel) return [];
    const results: ActualPTRData[] = [];
    for (const c of [teamFunnel.screenToHmScreen, teamFunnel.hmScreenToOnsite, teamFunnel.onsiteToOffer, teamFunnel.offerToHired]) {
      if (c.entered === 0) continue;
      results.push({
        stage: c.fromStage,
        toStage: c.toStage,
        actualRate: c.rate,
        notRecorded: c.destinationRecorded === false,
        sampleSize: c.entered,
        enteredRefs: c.enteredRefs ?? [],
        convertedRefs: c.convertedRefs ?? [],
      });
    }
    return results;
  }, [teamFunnel]);

  // Get actual PTR for a specific stage
  const getActualPTR = useCallback((stage: CanonicalStage): ActualPTRData | undefined => {
    return actualPTRs.find(p => p.stage === stage);
  }, [actualPTRs]);

  // Derive table rows (status + variance) once, then apply the controlled sort
  const sortedRows = useMemo<BenchmarkRow[]>(() => {
    const rows = benchmarks.stages.map((benchmark, pipelineIndex): BenchmarkRow => {
      const config = STAGE_CONFIG[benchmark.stage];
      const actual = getActualPTR(benchmark.stage);
      const hasActual = !!actual && actual.actualRate !== null;

      const status = hasActual
        ? getPerformanceStatus(
            actual!.actualRate!,
            benchmark.targetPassRate,
            benchmark.minPassRate,
            true // higher is better for pass rates
          )
        : null;

      const variance = hasActual
        ? ((actual!.actualRate! - benchmark.targetPassRate) * 100).toFixed(0)
        : null;

      return {
        stage: benchmark.stage,
        pipelineIndex,
        label: config?.label || benchmark.stage,
        description: config?.description,
        targetPassRate: benchmark.targetPassRate,
        minPassRate: benchmark.minPassRate,
        actual,
        status,
        variance,
      };
    });

    return rows.sort((a, b) =>
      compareSortValues(getSortValue(a, sortColumn), getSortValue(b, sortColumn), sortDirection)
    );
  }, [benchmarks.stages, getActualPTR, sortColumn, sortDirection]);

  const handleSort = useCallback((column: string, direction: SortDirection) => {
    setSortColumn(column);
    setSortDirection(direction);
  }, []);

  // Update a benchmark field
  const handleUpdateBenchmark = useCallback((
    stage: CanonicalStage,
    field: 'targetPassRate' | 'minPassRate' | 'targetDays' | 'maxDays',
    value: number
  ) => {
    setBenchmarks(prev => ({
      ...prev,
      stages: prev.stages.map(s =>
        s.stage === stage ? { ...s, [field]: value } : s
      ),
      lastUpdated: new Date(),
      source: 'manual',
    }));
    setIsDirty(true);
  }, []);

  // Update total TTF target
  const handleUpdateTTFTarget = useCallback((value: number) => {
    setBenchmarks(prev => ({
      ...prev,
      targetTotalTTF: value,
      lastUpdated: new Date(),
      source: 'manual',
    }));
    setIsDirty(true);
  }, []);

  // Save to Supabase
  const handleSave = useCallback(async () => {
    if (!organizationId) {
      setError('No organization selected. Pipeline targets are saved per organization.');
      return;
    }

    setIsSaving(true);
    setError(null);

    try {
      // Load current config
      const currentConfig = await loadOrgConfig(organizationId);
      const configToSave = {
        ...(currentConfig || state.dataStore.config),
        pipelineBenchmarks: benchmarks,
        lastUpdated: new Date(),
        lastUpdatedBy: user?.email || 'unknown',
      };

      const saved = await saveOrgConfig(organizationId, configToSave, user?.id);

      if (saved) {
        setSuccess('Pipeline targets saved.');
        setSavedBenchmarks(benchmarks);
        setIsDirty(false);
        setTimeout(() => setSuccess(null), 3000);
      } else {
        setError('Pipeline targets could not be saved. Your edits are still here; try again.');
      }
    } catch (err) {
      console.error('Error saving benchmarks:', err);
      setError('Pipeline targets could not be saved. Your edits are still here; try again.');
    } finally {
      setIsSaving(false);
    }
  }, [organizationId, benchmarks, user, state.dataStore.config]);

  // Reset to defaults
  const handleReset = useCallback(() => {
    setBenchmarks(DEFAULT_PIPELINE_BENCHMARKS);
    setIsDirty(true);
    setConfirmReset(false);
  }, []);

  // Put the form back to what is saved.
  const handleDiscard = useCallback(() => {
    setBenchmarks(savedBenchmarks);
    setIsDirty(false);
    setError(null);
  }, [savedBenchmarks]);

  // The actual rate's own cohort: everyone who entered the stage in the
  // period, and those of them who passed. Targets are config, not counts.
  const openActual = useCallback((row: BenchmarkRow) => {
    const start = state.filters?.dateRange?.startDate;
    const end = state.filters?.dateRange?.endDate;
    const period = start && end
      ? `${start.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })} – ${end.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}`
      : 'the selected period';
    const next = row.actual ? (NEXT_STAGE_LABEL[row.actual.toStage] ?? row.actual.toStage) : null;
    openEvidence({
      title: `${row.label} pass-through`,
      description: !row.actual
        ? `No candidate entered ${row.label} in ${period}, so there is no actual rate to compare with the target.`
        : row.actual.notRecorded
        ? `Candidates who entered ${row.label} in ${period} on every req in the current filters. No stage mapping or date records anyone reaching ${next}, so a pass cannot be seen and there is no actual rate.`
        : `Candidates who entered ${row.label} in ${period} on every req in the current filters, and those of them who later reached ${next}.`,
      sections: row.actual
        ? [
            evidenceSection('entered', `Entered ${row.label}`, evidenceRowsForRefs(row.actual.enteredRefs, candidateById, evidenceIndex, { stage: row.stage }), 'Entered on'),
            ...(row.actual.notRecorded ? [] : [
              evidenceSection('passed', `Reached ${next}`, evidenceRowsForRefs(row.actual.convertedRefs, candidateById, evidenceIndex, { stage: row.actual.toStage }), 'Reached on'),
            ]),
          ]
        : [],
      note: 'Target and minimum rates are configuration, not counts; only the actual rate has rows. A candidate with no record of the next stage (skipped or not logged) counts as not passed; an accepted offer counts as reaching Hired, and an offer still out as not hired yet.',
    });
  }, [state.filters?.dateRange?.startDate, state.filters?.dateRange?.endDate, openEvidence, candidateById, evidenceIndex]);

  // ---- Stage table columns (DataTableV2 is the one table shell) ----------
  const stageColumns: DataTableColumn<BenchmarkRow>[] = [
    {
      key: 'stage', header: 'Stage', sortable: true, render: (row) => (
        <div>
          <p className="text-sm font-medium text-foreground">{row.label}</p>
          <p className="text-xs text-muted-foreground">{row.description}</p>
        </div>
      ),
    },
    {
      key: 'targetPassRate', header: 'Target', sortable: true, align: 'center',
      title: 'Your goal for the share of candidates who move on from this stage to the next.',
      render: (row) => (
        <div className="flex items-center justify-center gap-1">
          <NumberInput
            aria-label={`${row.label} target pass rate (%)`}
            className="w-20 text-center tabular-nums"
            value={Math.round(row.targetPassRate * 100)}
            onValueChange={(pct) => handleUpdateBenchmark(row.stage, 'targetPassRate', pct / 100)}
            min={0}
            max={100}
          />
          <span className="text-xs text-muted-foreground">%</span>
        </div>
      ),
    },
    {
      key: 'minPassRate', header: 'Minimum', sortable: true, align: 'center',
      title: 'Your red-flag floor. Below it, look at sourcing quality, the job description or how strict screening is.',
      render: (row) => (
        <div className="flex items-center justify-center gap-1">
          <NumberInput
            aria-label={`${row.label} minimum pass rate (%)`}
            className="w-20 text-center tabular-nums"
            value={Math.round(row.minPassRate * 100)}
            onValueChange={(pct) => handleUpdateBenchmark(row.stage, 'minPassRate', pct / 100)}
            min={0}
            max={100}
          />
          <span className="text-xs text-muted-foreground">%</span>
        </div>
      ),
    },
    {
      key: 'actualRate', header: 'Actual', sortable: true, align: 'center',
      title: 'Of the candidates who entered this stage in the selected period, on every req in the current filters, the share who later reached the next stage. A candidate with no record of the next stage (skipped or not logged) counts as not passing; an offer still out counts as not hired yet. Select a rate to see them.',
      render: (row) => {
        if (row.actual && row.actual.actualRate !== null) {
          const next = NEXT_STAGE_LABEL[row.actual.toStage] ?? row.actual.toStage;
          return (
            <button
              type="button"
              onClick={() => openActual(row)}
              title={`Entered ${row.label} in the selected period: the share that later reached ${next}.`}
              aria-label={`${row.label} actual pass-through: ${Math.round(row.actual.actualRate * 100)}% of ${row.actual.sampleSize.toLocaleString()} entered reached ${next}. Show them.`}
              className="group inline-flex min-h-[44px] flex-col items-center justify-center rounded-md px-2 outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
            >
              <span className="tabular-nums text-sm font-medium text-foreground underline-offset-4 group-hover:underline">{Math.round(row.actual.actualRate * 100)}%</span>
              <span className="text-xs text-muted-foreground tabular-nums">{row.actual.sampleSize.toLocaleString()} entered</span>
            </button>
          );
        }
        if (row.actual?.notRecorded) {
          // Entrants are known; passes cannot be seen. No rate, so no grade.
          const next = NEXT_STAGE_LABEL[row.actual.toStage] ?? row.actual.toStage;
          const reason = `Not recorded: no stage mapping or date records anyone reaching ${next}. Map an ATS stage to ${next} in Settings › Stage mapping.`;
          return (
            <button
              type="button"
              onClick={() => openActual(row)}
              title={reason}
              aria-label={`${row.label} actual pass-through: no rate. ${reason} ${row.actual.sampleSize.toLocaleString()} entered. Show them.`}
              className="group inline-flex min-h-[44px] flex-col items-center justify-center rounded-md px-2 outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
            >
              <span className="text-sm text-muted-foreground">{NA}</span>
              <span className="text-xs text-muted-foreground tabular-nums underline-offset-4 group-hover:underline">Not recorded · {row.actual.sampleSize.toLocaleString()} entered</span>
            </button>
          );
        }
        return (
          <span
            className="text-muted-foreground text-xs"
            title={!teamFunnel ? 'Not calculated yet.' : 'No candidate entered this stage in the selected period.'}
          >
            {NA}
          </span>
        );
      },
    },
    {
      key: 'status', header: 'Status', sortable: true, align: 'center', render: (row) => (
        row.status ? getStatusBadge(row.status) : <span className="text-muted-foreground text-xs">{NA}</span>
      ),
    },
    {
      key: 'variance', header: 'Variance', sortable: true, align: 'center', render: (row) => (
        row.variance !== null ? (
          <span className={`tabular-nums text-sm flex items-center justify-center gap-1 ${
            row.status && row.status !== 'no-data' ? VARIANCE_TEXT[STATUS_FACE[row.status].tone] : 'text-muted-foreground'
          }`}>
            {parseFloat(row.variance) >= 0
              ? <TrendingUp className="w-3 h-3" />
              : <TrendingDown className="w-3 h-3" />}
            {parseFloat(row.variance) >= 0 ? '+' : ''}{row.variance} pts
          </span>
        ) : <span className="text-muted-foreground text-xs">{NA}</span>
      ),
    },
  ];

  const medianTTF = state.overview?.medianTTF ?? null;

  return (
    <div className="space-y-6">
      {/* Overall TTF Target */}
      <section className="glass-panel p-4 md:p-6" aria-labelledby="ttf-target-title">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          {/* That the target is a median, from opening to hire, is in the page's help. */}
          <div className="min-w-0">
            <PanelTitle id="ttf-target-title">Time-to-fill target</PanelTitle>
          </div>
          <div className="flex flex-wrap items-center gap-4">
            <div className="flex items-center gap-2">
              <NumberInput
                aria-label="Target total time to fill (days)"
                className="w-20 text-center tabular-nums"
                value={benchmarks.targetTotalTTF}
                onValueChange={handleUpdateTTFTarget}
                min={1}
                max={365}
              />
              <span className="text-sm text-muted-foreground">days</span>
            </div>
            <div className="flex items-center gap-1 border-l border-border pl-4 text-sm">
              <span className="text-muted-foreground">Actual</span>
              <span className={`tabular-nums font-medium ${
                medianTTF === null
                  ? 'text-muted-foreground'
                  : medianTTF <= benchmarks.targetTotalTTF ? 'text-success' : 'text-warning'
              }`}>
                {medianTTF === null ? NA : `${medianTTF}d`}
              </span>
              {/* The actual's hires open from Overview's own tile; this page
                  has no copy of them, so it says where they are. */}
              <InfoTip
                label="About the actual time to fill"
                content={!state.overview
                  ? 'Metrics are still calculating.'
                  : medianTTF === null
                  ? 'No hire in the selected period has a measurable time to fill.'
                  : 'The median time to fill of the hires in the selected period, measured from the opening to the hire. The hires behind it open from Overview › Median time to fill.'}
              />
            </div>
          </div>
        </div>
      </section>

      {/* Stage Benchmarks Table. The columns name the target and the minimum;
          that a rate below its minimum raises an alert is in the page's help. */}
      <SettingsSection
        title="Stage pass-through rates"
        actions={(
          <Button variant="ghost" icon={RotateCcw} onClick={() => setConfirmReset(true)}>
            Reset to defaults
          </Button>
        )}
        // A phone: Reset is occasional, so it waits in the ⋯ beside the title
        // and the Actuals line leads the card. It still asks first.
        phoneActions={null}
        moreItems={[{ label: 'Reset to defaults…', icon: <RotateCcw aria-hidden="true" />, onSelect: () => setConfirmReset(true) }]}
      >
        {/* Actuals follow the master filters; this page has no picker of its own. */}
        <p className="mb-3 text-sm text-muted-foreground">
          Actuals: {state.filters?.dateRange?.startDate && state.filters?.dateRange?.endDate
            ? formatDateRange(state.filters.dateRange.startDate, state.filters.dateRange.endDate)
            : 'the selected period'} · {reqScopeLine(state.filters)}
          {inRouter && <> · <FilterBarLink /></>}
        </p>
        <div className="-mx-4 md:-mx-6">
          <DataTableV2<BenchmarkRow>
            columns={stageColumns}
            data={sortedRows}
            keyExtractor={(row) => row.stage}
            sortColumn={sortColumn}
            sortDirection={sortDirection}
            onSort={handleSort}
            noEvidence="Targets and minimums are settings you type, not counts. Each actual rate is its own button and opens the candidates behind it."
            minWidth="760px"
            mobileCards={{ titleKey: 'stage', badgeKey: 'status', primaryKeys: ['targetPassRate', 'minPassRate', 'actualRate'] }}
            fixedLayout={false}
            caption="Stage pass-through rate targets against actuals"
          />
        </div>
        {benchmarks.source === 'manual' && benchmarks.lastUpdated && (
          <p className="mt-3 text-xs text-muted-foreground">
            Last updated {new Date(benchmarks.lastUpdated).toLocaleDateString()}
          </p>
        )}
      </SettingsSection>

      <SettingsSaveBar
        dirty={isDirty}
        onSave={() => { void handleSave(); }}
        onDiscard={handleDiscard}
        saving={isSaving}
        error={error}
        savedMessage={success}
        subject="pipeline targets"
      />

      <ConfirmDialog
        open={confirmReset}
        title="Reset pipeline targets?"
        confirmLabel="Reset to defaults"
        tone="danger"
        onConfirm={handleReset}
        onCancel={() => setConfirmReset(false)}
      >
        Every stage target and minimum, and the time-to-fill target, go back to the shipped
        defaults. Nothing is overwritten until you press Save changes.
      </ConfirmDialog>
    </div>
  );
}

export default PipelineBenchmarksTab;
