/**
 * RoleHealthDashboard
 * Extracted from ForecastingTabV2.tsx — the "Active Role Health" dashboard.
 * Manages its own health filter/page/selection state.
 */

import React, { useCallback, useRef, useState, useMemo } from 'react';
import { format } from 'date-fns';
import type {
  Candidate,
  Requisition,
  RoleHealthMetrics,
} from '../../../types';
import { useDashboard } from '../../../hooks/useDashboardContext';
import type { DashboardConfig } from '../../../types/config';
import type { ForecastResult, SimulationParameters } from '../../../services/probabilisticEngine';
import {
  generateProbabilisticForecast,
  buildForecastingBenchmarks,
  getCohortBenchmark,
  prepareSimulationParameters,
} from '../../../services/forecastingService';
import { reqSubtitle } from '../../../services/reqSubtitle';
import { ReqHealthDrawerV2 } from './ReqHealthDrawerV2';
import { ExpectedFillsStrip } from './ExpectedFillsStrip';
import { isForecastPipelineCandidate, roleProfileForReq } from '../../../services/reqForecastService';
import {
  FORECAST_STATUS_LABEL,
  compareByOnTrack,
  type ForecastRow,
  type ForecastStatus,
  type ForecastSummary,
} from '../../../services/forecastRowsService';
import { targetSourceLabel } from '../OpenReqTargetEditor';
import {
  PreMortemResult,
  RiskBand,
  getFailureModeLabel,
  type FailureMode,
} from '../../../types/preMortemTypes';
import { ActionItem } from '../../../types/actionTypes';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { DataTableV2 } from '../table';
import type { DataTableColumn, SortDirection } from '../table';
import { NA } from '../format';
import { EntityLink } from '../common/EntityLink';
import { ReqHealthStatus } from '../../../types/dataHygieneTypes';
import { SectionHeaderV2 } from '../SectionHeaderV2';
import { FORECASTING_PANEL_HELP } from '../../../help/pageHelp';
import { EmptyStateV2 } from '../EmptyStateV2';
import { KPICardV2 } from '../KPICardV2';
import { MobileKpiGrid } from '../MobileKpiGrid';
import { Badge, Chip, IconButton, Segmented, Select } from '../../common/controls';
import { ViewButton, ViewSheet, ViewSheetSection, ViewStateLine } from '../common/ViewSheet';
import { useIsMobile } from '../../../hooks/useIsMobile';
import type { ControlTone } from '../../common/controls';
import { useEvidence } from '../evidence';
import { evidenceLookup, evidenceRowsForIds, evidenceSection } from '../../../services/evidenceRows';
import { PlanVerdict, planHref, type PlanStatus } from '../plan/PlanVerdict';
import { lowerFirst } from '../openReqWords';

interface RoleHealthDashboardProps {
  roleHealthMetrics: RoleHealthMetrics[];
  /** Reqs the req health service calls stalled or zombie (no recent candidate activity). */
  idleStatusByReqId?: Map<string, ReqHealthStatus.STALLED | ReqHealthStatus.ZOMBIE>;
  preMortemByReqId: Map<string, PreMortemResult>;
  /** Each req's verdict and forecast (forecastRowsService), keyed by req id. */
  forecastRows: Map<string, ForecastRow>;
  forecastSummary: ForecastSummary;
  /** The per-req forecast pass is still landing. */
  forecastsComputing: boolean;
  /** "Today": the data date every forecast counts from. */
  asOf: Date;
  /** The calibration line ("Our 75% date held on …"), when the backtest has landed. */
  trust?: string;
  candidates: Candidate[];
  benchmarks: ReturnType<typeof buildForecastingBenchmarks>;
  config: DashboardConfig;
  onAddToActionQueue?: (actions: ActionItem[]) => void;
}

/** One tone per verdict word, on every Plan page. */
const STATUS_TONES: Record<ForecastStatus, ControlTone> = {
  'on-track': 'success',
  'at-risk': 'warning',
  'no-target-date': 'neutral',
  pending: 'neutral',
};

type SortState = { column: string; direction: SortDirection } | null;

/**
 * A phone's Sort by choices: the table's sortable columns, each with the
 * words its two directions read in and the direction it starts in. Status is
 * the default order ("at risk first"), so it is not a choice of its own.
 */
const PHONE_SORTS: Record<string, { label: string; asc: string; desc: string; start: SortDirection }> = {
  reqTitle: { label: 'Role', asc: 'A to Z', desc: 'Z to A', start: 'asc' },
  daysOpen: { label: 'Days open', asc: 'Low to high', desc: 'High to low', start: 'desc' },
  pipeline: { label: 'Pipeline', asc: 'Low to high', desc: 'High to low', start: 'desc' },
  risk: { label: 'Risk', asc: 'Low to high', desc: 'High to low', start: 'desc' },
  failureMode: { label: 'Failure mode', asc: 'A to Z', desc: 'Z to A', start: 'asc' },
  forecast: { label: 'Forecast', asc: 'Earliest first', desc: 'Latest first', start: 'asc' },
};
const DEFAULT_SORT = 'at-risk-first';
function sortRows<T>(rows: T[], sort: SortState, get: Record<string, (r: T) => string | number | null | undefined>): T[] {
  if (!sort || !get[sort.column]) return rows;
  const g = get[sort.column]; const dir = sort.direction === 'asc' ? 1 : -1;
  return [...rows].sort((x, y) => {
    const a = g(x); const b = g(y);
    if (a == null && b == null) return 0;
    if (a == null) return 1;
    if (b == null) return -1;
    if (typeof a === 'number' && typeof b === 'number') return (a - b) * dir;
    return String(a).localeCompare(String(b)) * dir;
  });
}

/**
 * The health score does not weigh the whole story: a req can be off the pace
 * and still have had activity, or on the pace with none. The req health
 * service sees the idle days, so any req it calls stalled or zombie carries
 * that chip beside the badge, in whatever band it sits (OD-05). The words and
 * tones are Data health's.
 */
const IDLE_CHIP: Record<ReqHealthStatus.STALLED | ReqHealthStatus.ZOMBIE, { label: string; tone: ControlTone; title: string }> = {
  [ReqHealthStatus.STALLED]: { label: 'Stalled', tone: 'warning', title: 'Stalled: no candidate activity in 14–30 days.' },
  [ReqHealthStatus.ZOMBIE]: { label: 'Zombie', tone: 'destructive', title: 'Zombie: no candidate activity in 30+ days. It inflates time to fill.' },
};

function IdleChip({ req, idleStatusByReqId }: { req: RoleHealthMetrics; idleStatusByReqId?: RoleHealthDashboardProps['idleStatusByReqId'] }) {
  const status = idleStatusByReqId?.get(req.reqId);
  if (!status) return null;
  const chip = IDLE_CHIP[status];
  return <Badge tone={chip.tone} title={chip.title}>{chip.label}</Badge>;
}

/**
 * The forecast words its idle issue "Stalled: no activity in Nd" for any req
 * past 14 days. When Data health calls the req a zombie, the issue says so in
 * Data health's word, with the same real day count.
 */
function primaryIssueText(req: RoleHealthMetrics, idleStatusByReqId: RoleHealthDashboardProps['idleStatusByReqId']): string | null {
  const issue = req.primaryIssue;
  const idle = idleStatusByReqId?.get(req.reqId);
  if (!issue || !idle || !issue.startsWith('Stalled: no activity in')) return issue;
  return issue.replace(/^Stalled/, IDLE_CHIP[idle].label);
}

/** A low-risk req has no failure to name: the band is the answer. */
const failureModeFor = (pm: PreMortemResult | undefined) => (pm && pm.risk_band !== 'LOW' ? pm.failure_mode : null);

/** The table's default order: the one on-track rule (at risk first, latest first). */
function byOnTrack(forecastRows: Map<string, ForecastRow>) {
  return (a: RoleHealthMetrics, b: RoleHealthMetrics) => {
    const rowA = forecastRows.get(a.reqId);
    const rowB = forecastRows.get(b.reqId);
    if (rowA && rowB) return compareByOnTrack(rowA, rowB);
    return rowA ? -1 : rowB ? 1 : 0;
  };
}

interface ForecastVerdictProps {
  roleHealthMetrics: RoleHealthMetrics[];
  preMortemByReqId: Map<string, PreMortemResult>;
  forecastRows: Map<string, ForecastRow>;
  forecastSummary: ForecastSummary;
  trust?: string;
  onTrackPlanEnabled: boolean;
}

/**
 * The answer to "which open reqs will land on time?", from the same counts
 * the tiles show: the one on-track rule (75% ETA on or before the target).
 * The cause is the failure mode the table already names per row; nothing here
 * is scored again.
 */
export function ForecastVerdict({ roleHealthMetrics, preMortemByReqId, forecastRows, forecastSummary, trust, onTrackPlanEnabled }: ForecastVerdictProps) {
  const { total, onTrack, atRisk, noTarget, pending } = forecastSummary;
  const judged = onTrack + atRisk;
  const status: PlanStatus = total === 0 || judged === 0 ? 'unknown' : atRisk > 0 ? 'at-risk' : 'on-track';
  const headline = total === 0
    ? 'No open reqs to forecast yet.'
    : judged === 0
      ? pending > 0
        ? `Checking ${pending} open ${pending === 1 ? 'req' : 'reqs'} against ${pending === 1 ? 'its target' : 'their targets'}.`
        : `None of the ${total} open reqs has a target date to check.`
      : atRisk === 0
        ? `All ${onTrack} open ${onTrack === 1 ? 'req' : 'reqs'} with a target ${onTrack === 1 ? 'is' : 'are'} on track.`
        : `${atRisk} of ${judged} open reqs with a target ${atRisk === 1 ? 'is' : 'are'} at risk of missing it.`;

  // Most common named failure mode among reqs at risk. Ties go to the mode
  // seen first in the table's default (at-risk-first) order.
  const ordered = [...roleHealthMetrics].sort(byOnTrack(forecastRows));
  const counts = new Map<FailureMode, number>();
  for (const req of ordered) {
    if (forecastRows.get(req.reqId)?.status !== 'at-risk') continue;
    const mode = failureModeFor(preMortemByReqId.get(req.reqId));
    // 'Unknown risk' names no cause, so it is not counted as one.
    if (mode && mode !== 'UNKNOWN') counts.set(mode, (counts.get(mode) ?? 0) + 1);
  }
  const top = Array.from(counts).reduce<[FailureMode, number] | null>((best, entry) => (!best || entry[1] > best[1] ? entry : best), null);
  const detailParts = [
    top ? `Most common cause: ${getFailureModeLabel(top[0])} (${top[1]} ${top[1] === 1 ? 'req' : 'reqs'}).` : null,
    judged > 0 && noTarget > 0 ? `${noTarget} ${noTarget === 1 ? 'req has' : 'reqs have'} no target date.` : null,
  ].filter(Boolean);
  const detail = detailParts.length ? detailParts.join(' ') : undefined;

  const riskiest = ordered.find(req => forecastRows.get(req.reqId)?.status === 'at-risk');
  const next = [
    ...(onTrackPlanEnabled && riskiest ? [{ label: 'Open the latest req in On-track plan', to: planHref('/plan/on-track', { req: riskiest.reqId }) }] : []),
    { label: 'Plan a new role', to: planHref('/plan/hiring-blueprint') },
    { label: 'Check team capacity', to: planHref('/plan/capacity') },
  ];

  return <PlanVerdict className="mb-0" status={status} headline={headline} detail={detail} trust={trust} next={next} />;
}

/** The target under a status badge: its date and where it comes from. */
function TargetLine({ row }: { row: ForecastRow }) {
  if (row.target.source === 'Loading') return <div className="text-xs text-muted-foreground">Loading target…</div>;
  if (!row.targetDate) return null;
  const late = row.status === 'at-risk' && row.daysLate !== null && row.daysLate > 0 ? ` · ${row.daysLate}d late` : '';
  return (
    <div className="text-xs text-muted-foreground tabular-nums" title={`Target ${format(row.targetDate, 'MMM d, yyyy')} (${targetSourceLabel(row.target.source)}); 75% forecast ${row.etaP75 ? format(row.etaP75, 'MMM d, yyyy') : 'not available'}`}>
      Target {format(row.targetDate, 'MMM d')} · {targetSourceLabel(row.target.source)}{late}
    </div>
  );
}

/**
 * The forecast cell: the simulated 50% date with its 10–90% range, or the
 * benchmark range (labelled) when there is no simulated forecast.
 */
function ForecastCell({ row, compact = false }: { row: ForecastRow | undefined; compact?: boolean }) {
  if (!row || row.forecastPending) return <span className="text-muted-foreground text-sm">Forecasting…</span>;
  if (row.forecast) {
    return (
      <span className="inline-flex flex-col items-end">
        <span className="text-foreground tabular-nums">{format(row.forecast.p50, 'MMM d')}</span>
        {!compact && (
          <span className="text-xs text-muted-foreground tabular-nums" title="10% to 90% of simulated fill dates">
            {format(row.forecast.p10, 'MMM d')} – {format(row.forecast.p90, 'MMM d')}
          </span>
        )}
      </span>
    );
  }
  if (row.benchmarkRange) {
    return (
      <span className="inline-flex flex-col items-end" title="No simulated forecast (no candidate past review, or no hire in any run). Range: what similar roles took, from today.">
        <span className="text-muted-foreground tabular-nums">{format(row.benchmarkRange.min, 'MMM d')} – {format(row.benchmarkRange.max, 'MMM d')}</span>
        {!compact && <span className="text-xs text-muted-foreground">Benchmark range</span>}
      </span>
    );
  }
  return <span className="text-muted-foreground text-sm" title="No simulated forecast and no benchmark range: no candidate past review, and the req is past its benchmark time to fill">{NA}</span>;
}

export function RoleHealthDashboard({
  roleHealthMetrics,
  idleStatusByReqId,
  preMortemByReqId,
  forecastRows,
  forecastSummary,
  forecastsComputing,
  asOf,
  trust,
  candidates,
  benchmarks,
  config,
  onAddToActionQueue,
}: RoleHealthDashboardProps) {
  const HEALTH_PAGE_SIZE = 25;

  // Reqs carry the location type the Oracle needs; RoleHealthMetrics does not.
  const { state } = useDashboard();
  const reqById = useMemo(() => {
    const map = new Map<string, Requisition>();
    for (const r of state.dataStore.requisitions) map.set(r.req_id, r);
    return map;
  }, [state.dataStore.requisitions]);

  // One subtitle rule for the open-req tables: job family or function, level,
  // region, from the req itself (the metrics row coerces gaps to 'Unspecified').
  const subtitleFor = useCallback((req: RoleHealthMetrics): string | null => {
    const source = reqById.get(req.reqId);
    return source ? reqSubtitle(source) : reqSubtitle({ function: req.function, level: req.level });
  }, [reqById]);

  // Evidence for the Pipeline column: the active candidates the health pass
  // counted (`pipelineCandidateIds`), mapped to rows — never re-filtered here.
  const { openEvidence } = useEvidence();
  const lookup = useMemo(
    () => evidenceLookup(state.dataStore.requisitions, state.dataStore.users),
    [state.dataStore.requisitions, state.dataStore.users]
  );
  const candidateById = useMemo(
    () => new Map(state.dataStore.candidates.map(c => [c.candidate_id, c])),
    [state.dataStore.candidates]
  );
  const openPipeline = useCallback((req: RoleHealthMetrics) => {
    openEvidence({
      title: `${req.reqTitle} · Pipeline`,
      subtitle: 'Forecasting',
      description: `Active candidates on ${req.reqTitle} today — the Pipeline column (${req.currentPipelineDepth}), read against a benchmark depth of ${req.benchmarkPipelineDepth}.`,
      sections: [evidenceSection('pipeline', 'Pipeline', evidenceRowsForIds(req.pipelineCandidateIds, candidateById, lookup, c => c.current_stage_entered_at), 'In stage since')],
    });
  }, [openEvidence, candidateById, lookup]);

  // The forecast's pipeline: one rule with the per-req pass (reqForecastService).
  const isActivePipelineCandidate = useCallback(
    (c: Candidate) => isForecastPipelineCandidate(c, config.stageMapping),
    [config.stageMapping]
  );

  // Health dashboard state
  const [selectedHealthReq, setSelectedHealthReq] = useState<string | null>(null);
  const [healthFilter, setHealthFilter] = useState<ForecastStatus | 'all'>('all');
  // The tiles filter the list below them. On a phone that list starts under
  // the fold, so a tap would look like it did nothing: bring the list's
  // header up when it sits in the lower half of the screen.
  const listRef = useRef<HTMLDivElement>(null);
  const isMobile = useIsMobile();
  const chooseHealthFilter = useCallback((next: ForecastStatus | 'all') => {
    setHealthFilter(next);
    if (!isMobile) return;
    requestAnimationFrame(() => {
      const list = listRef.current;
      if (!list || typeof list.scrollIntoView !== 'function') return;
      if (list.getBoundingClientRect().top > window.innerHeight / 2) list.scrollIntoView({ block: 'start', behavior: 'smooth' });
    });
  }, [isMobile]);
  const [healthPage, setHealthPage] = useState(0);
  const [healthSort, setHealthSort] = useState<SortState>(null); // null = at risk first (the on-track rule)
  // A phone sorts the cards from a View sheet (the table's headers do it
  // wider); the tiles stay the list's switch.
  const [viewSheetOpen, setViewSheetOpen] = useState(false);

  // Oracle state for selected req
  const [forecastReadyForReqId, setForecastReadyForReqId] = useState<string | null>(null);
  const [probForecast, setProbForecast] = useState<ForecastResult | null>(null);
  const [forecastLoading, setForecastLoading] = useState(false);
  const [forecastError, setForecastError] = useState<string | null>(null);
  const [forecastRetry, setForecastRetry] = useState(0);
  const [simParams, setSimParams] = useState<SimulationParameters | null>(null);
  // The rates behind the Oracle's shrinkage, so its explain panel can show the
  // real numbers instead of a hardcoded 50% prior for every stage.
  const [observedRates, setObservedRates] = useState<Record<string, number> | undefined>(undefined);
  const [priorRates, setPriorRates] = useState<Record<string, number> | undefined>(undefined);

  // Filter health metrics
  const filteredHealthMetrics = useMemo(() => {
    if (healthFilter === 'all') return roleHealthMetrics;
    return roleHealthMetrics.filter((r) => forecastRows.get(r.reqId)?.status === healthFilter);
  }, [roleHealthMetrics, healthFilter, forecastRows]);
  const sortedHealth = useMemo(() => {
    const byStatus = [...filteredHealthMetrics].sort(byOnTrack(forecastRows));
    const rank = (r: RoleHealthMetrics) => byStatus.indexOf(r);
    return sortRows(byStatus, healthSort, {
      reqTitle: r => r.reqTitle,
      daysOpen: r => r.daysOpen,
      pipeline: r => r.currentPipelineDepth,
      status: r => rank(r),
      risk: r => preMortemByReqId.get(r.reqId)?.risk_score ?? null,
      failureMode: r => failureModeFor(preMortemByReqId.get(r.reqId)),
      forecast: r => forecastRows.get(r.reqId)?.forecast?.p50.getTime() ?? null,
    });
  }, [filteredHealthMetrics, preMortemByReqId, healthSort, forecastRows]);

  // Reset page when filter changes
  React.useEffect(() => {
    setHealthPage(0);
  }, [healthFilter]);

  // Selected health req details
  const selectedHealthDetails = useMemo(() => {
    if (!selectedHealthReq) return null;
    return roleHealthMetrics.find((r) => r.reqId === selectedHealthReq);
  }, [selectedHealthReq, roleHealthMetrics]);

  // Pipeline candidates for selected req
  const selectedReqPipelineCandidates = useMemo(() => {
    if (!selectedHealthReq) return [];
    return candidates.filter(
      (c) => c.req_id === selectedHealthReq && isActivePipelineCandidate(c)
    );
  }, [selectedHealthReq, candidates, isActivePipelineCandidate]);

  // Run Oracle when selecting a health req
  React.useEffect(() => {
    const controller = new AbortController();
    setForecastReadyForReqId(null);
    setProbForecast(null);
    setForecastError(null);
    setForecastLoading(false);

    if (selectedHealthReq && selectedHealthDetails) {
      const activeCandidates = candidates.filter(
        (c) => c.req_id === selectedHealthReq && isActivePipelineCandidate(c)
      );

      // The req's own profile, built by the same function the per-req pass
      // uses, so the drawer's forecast is the table's forecast.
      const selectedReq = reqById.get(selectedHealthReq);
      if (!selectedReq) return () => controller.abort();
      const profile = roleProfileForReq(selectedReq);

      const params = prepareSimulationParameters(profile, benchmarks, config);
      setSimParams(params);
      // Observed = this req's own cohort; prior = the global rates the shrinkage
      // pulls towards. Both are what prepareSimulationParameters used.
      setObservedRates(getCohortBenchmark(profile, benchmarks).benchmark.stageConversionRates);
      setPriorRates(benchmarks.global.stageConversionRates);
      setForecastReadyForReqId(selectedHealthReq);

      setForecastLoading(true);
      generateProbabilisticForecast(profile, benchmarks, config, activeCandidates, asOf, controller.signal).then(
        result => {
          if (controller.signal.aborted) return;
          setProbForecast(result);
          setForecastLoading(false);
        },
        () => {
          if (controller.signal.aborted) return;
          setForecastError('We couldn’t finish this forecast. Your role health details are still available.');
          setForecastLoading(false);
        },
      );
    } else {
      setProbForecast(null);
      setSimParams(null);
      setObservedRates(undefined);
      setPriorRates(undefined);
    }
    return () => controller.abort();
  }, [selectedHealthReq, candidates, selectedHealthDetails, benchmarks, config, isActivePipelineCandidate, reqById, forecastRetry, asOf]);

  // Badge tones — one map per scale, so the same band is one colour everywhere.
  const RISK_TONES: Record<RiskBand, ControlTone> = {
    HIGH: 'destructive',
    MED: 'warning',
    LOW: 'success',
  };
  const RISK_LABELS: Record<RiskBand, string> = {
    HIGH: 'High',
    MED: 'Medium',
    LOW: 'Low',
  };
  const handleSort = useCallback((column: string, direction: SortDirection) => {
    setHealthSort({ column, direction });
    setHealthPage(0);
  }, []);

  const pagedHealth = useMemo(
    () => sortedHealth.slice(healthPage * HEALTH_PAGE_SIZE, (healthPage + 1) * HEALTH_PAGE_SIZE),
    [sortedHealth, healthPage, HEALTH_PAGE_SIZE]
  );

  // The line under a phone's list title: which reqs are listed and in what
  // order. It keeps two lines' room, so a tile or a sort rewrites it in place.
  const phoneSort = healthSort ? PHONE_SORTS[healthSort.column] : undefined;
  const shownWords = healthFilter === 'all'
    ? `All ${sortedHealth.length} open ${sortedHealth.length === 1 ? 'req' : 'reqs'}`
    : `${FORECAST_STATUS_LABEL[healthFilter]}: ${sortedHealth.length} ${sortedHealth.length === 1 ? 'req' : 'reqs'}`;
  const sortWords = !healthSort
    ? 'at risk first'
    : `by ${lowerFirst(phoneSort?.label ?? 'Status')}${phoneSort ? `, ${lowerFirst(phoneSort[healthSort.direction])}` : ''}`;
  const viewState = `${shownWords} · ${sortWords}`;
  // Picking a column starts it in its natural order; picking the sort already
  // in force changes nothing (the Order switch is the way to reverse it).
  const chooseSort = (value: string) => {
    if (value === (healthSort?.column ?? DEFAULT_SORT)) return;
    if (value === DEFAULT_SORT) { setHealthSort(null); setHealthPage(0); return; }
    handleSort(value, PHONE_SORTS[value]?.start ?? 'desc');
  };
  const sortChoices = [
    { value: DEFAULT_SORT, label: 'At risk first' },
    // A Status sort set on a wider screen stays named until it is changed.
    ...(healthSort?.column === 'status' ? [{ value: 'status', label: 'Status' }] : []),
    ...Object.entries(PHONE_SORTS).map(([value, sort]) => ({ value, label: sort.label })),
  ];

  const healthColumns: DataTableColumn<RoleHealthMetrics>[] = useMemo(() => [
    {
      key: 'reqTitle',
      header: 'Role',
      sortable: true,
      width: '220px',
      cellClass: 'max-w-[220px]',
      render: (req) => (
        <div className="min-w-0">
          <div className="text-sm font-medium text-foreground truncate" title={req.reqTitle}>
            <EntityLink kind="role" id={req.reqId} from="Forecasting"><span className="min-w-0 truncate">{req.reqTitle}</span></EntityLink>
          </div>
          {subtitleFor(req) && (
            <div className="text-xs text-muted-foreground truncate" title={subtitleFor(req) ?? undefined}>
              {subtitleFor(req)}
            </div>
          )}
        </div>
      ),
    },
    {
      key: 'daysOpen',
      header: 'Days open',
      sortable: true,
      align: 'right',
      cellClass: 'whitespace-nowrap',
      render: (req) =>
        req.daysOpen !== null ? (
          <>
            <span className="text-foreground tabular-nums">{req.daysOpen}d</span>
            {/* Over the benchmark, only the overrun is red: one signal, not a red column. */}
            {req.benchmarkTTF === null ? null : req.daysOpen > req.benchmarkTTF ? (
              <div className="text-xs text-muted-foreground tabular-nums">
                <span className="text-destructive">+{req.daysOpen - req.benchmarkTTF}d</span> vs {req.benchmarkTTF}d
              </div>
            ) : (
              <div className="text-xs text-muted-foreground tabular-nums">{req.benchmarkTTF}d benchmark</div>
            )}
          </>
        ) : (
          <span className="text-muted-foreground">{NA}</span>
        ),
    },
    {
      key: 'pipeline',
      header: 'Pipeline',
      sortable: true,
      align: 'right',
      cellClass: 'whitespace-nowrap',
      render: (req) => (
        <>
          <button
            type="button"
            aria-label={`${req.reqTitle}: ${req.currentPipelineDepth} in pipeline, open the candidates`}
            className={`underline decoration-dotted underline-offset-4 hover:text-primary rounded-sm px-1 -mx-1 outline-none focus-visible:ring-2 focus-visible:ring-ring/50 ${
              req.pipelineGap !== null && req.pipelineGap < 0 ? 'text-destructive font-bold' : 'text-foreground'
            }`}
            onClick={(e) => { e.stopPropagation(); openPipeline(req); }}
          >
            {req.currentPipelineDepth}
          </button>
          <span className="text-muted-foreground">/{req.benchmarkPipelineDepth}</span>
        </>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      sortable: true,
      title: 'On track: the 75% forecast date is on or before the target. The target is your team’s, else Greenhouse’s, else the time-to-fill goal.',
      render: (req) => {
        const row = forecastRows.get(req.reqId);
        if (!row) return <span className="text-muted-foreground text-sm">{NA}</span>;
        return (
          <div className="min-w-0">
            <span className="inline-flex items-center gap-2 whitespace-nowrap">
              <Badge tone={STATUS_TONES[row.status]}>{FORECAST_STATUS_LABEL[row.status]}</Badge>
              <IdleChip req={req} idleStatusByReqId={idleStatusByReqId} />
            </span>
            <TargetLine row={row} />
          </div>
        );
      },
    },
    {
      key: 'risk',
      header: 'Risk',
      sortable: true,
      title: 'Pre-mortem risk band from the 0–100 risk score (higher is riskier)',
      render: (req) => {
        const preMortemItem = preMortemByReqId.get(req.reqId);
        if (!preMortemItem) return <span className="text-muted-foreground text-sm">{NA}</span>;
        return (
          <span className="inline-flex items-center gap-2 whitespace-nowrap">
            <Badge tone={RISK_TONES[preMortemItem.risk_band]}>{RISK_LABELS[preMortemItem.risk_band]}</Badge>
            <span className="text-xs text-muted-foreground tabular-nums" title="Risk score, 0–100">{preMortemItem.risk_score}</span>
          </span>
        );
      },
    },
    {
      key: 'failureMode',
      header: 'Failure mode',
      sortable: true,
      title: 'How the pre-mortem expects this req to fail, with its main issue beneath',
      cellClass: 'min-w-[220px]',
      // The main issue sits under the failure mode it explains, like the
      // function and level under a role: in its own column it was cut off
      // at the panel's edge ("Behind pace: taking longer than sim…").
      render: (req) => {
        const preMortemItem = preMortemByReqId.get(req.reqId);
        const issueText = primaryIssueText(req, idleStatusByReqId);
        return (
          <div className="min-w-0">
            {/* The risk badge already carries the band's colour; the words stay plain.
                A Low band names no failure mode. */}
            <div className={`text-sm ${failureModeFor(preMortemItem) ? 'text-foreground' : 'text-muted-foreground'}`}>
              {failureModeFor(preMortemItem) ? getFailureModeLabel(failureModeFor(preMortemItem)!) : NA}
            </div>
            {issueText !== null && (
              <div className="text-xs text-muted-foreground line-clamp-2" title={issueText}>
                {issueText}
              </div>
            )}
          </div>
        );
      },
    },
    {
      key: 'forecast',
      header: 'Forecast',
      title: 'Simulated fill date: 50% likely by the date shown, 10–90% range beneath. With no candidate past review it shows the benchmark range instead.',
      sortable: true,
      align: 'right',
      cellClass: 'whitespace-nowrap',
      render: (req) => <ForecastCell row={forecastRows.get(req.reqId)} />,
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
  ], [preMortemByReqId, openPipeline, idleStatusByReqId, subtitleFor, forecastRows]);

  const healthEmptyState = (
    <EmptyStateV2
      size="sm"
      className="py-4"
      title="No requisitions match this filter"
      description="Pick a different status above to see reqs."
    />
  );

  return (
    <div className="space-y-4">
      <ForecastVerdict
        roleHealthMetrics={roleHealthMetrics}
        preMortemByReqId={preMortemByReqId}
        forecastRows={forecastRows}
        forecastSummary={forecastSummary}
        // A phone's header has no notice line: the answer says the data
        // date every forecast counts from, with or without a track record.
        trust={isMobile ? `As of ${format(asOf, 'MMM d')}.${trust ? ` ${trust}` : ''}` : trust}
        onTrackPlanEnabled={!!config.featureFlags?.onTrackPlanV1}
      />
      <ExpectedFillsStrip
        rows={Array.from(forecastRows.values())}
        asOf={asOf}
        computing={forecastsComputing}
        candidates={state.dataStore.candidates}
        lookup={lookup}
      />
      {/* Summary Cards — each one filters the list below */}
      <MobileKpiGrid desktopCols="sm:grid-cols-2 lg:grid-cols-4">
        <KPICardV2
          label="Total open"
          value={forecastSummary.total}
          accent="info"
          isActive={healthFilter === 'all'}
          helpText="All open requisitions currently being tracked"
          onClick={() => chooseHealthFilter('all')}
        />
        <KPICardV2
          label="On track"
          value={forecastSummary.onTrack}
          accent="success"
          isActive={healthFilter === 'on-track'}
          helpText="The 75% forecast date is on or before the req’s target"
          onClick={() => chooseHealthFilter('on-track')}
        />
        <KPICardV2
          label="At risk"
          value={forecastSummary.atRisk}
          accent="warning"
          isActive={healthFilter === 'at-risk'}
          helpText="The 75% forecast date is after the target, or the req has already used its whole 75% time to fill"
          onClick={() => chooseHealthFilter('at-risk')}
        />
        <KPICardV2
          label="No target date"
          value={forecastSummary.noTarget}
          accent="muted"
          isActive={healthFilter === 'no-target-date'}
          helpText="No target to check against: no team target, no Greenhouse target and no open date to set a time-to-fill goal from"
          onClick={() => chooseHealthFilter('no-target-date')}
        />
      </MobileKpiGrid>

      {/* Health List - Cards on mobile, Table on desktop */}
      <div ref={listRef} className="glass-panel scroll-mt-32">
        <div className="px-4 pt-3">
          {isMobile ? (
            <>
              {/* A phone: the title and one View button (the sort), then a
                  line saying what the list holds, with the way back to all
                  reqs when a tile narrows it. */}
              <SectionHeaderV2
                title="Open requisitions"
                help={FORECASTING_PANEL_HELP.openRequisitions}
                actions={<ViewButton state={viewState} onClick={() => setViewSheetOpen(true)} />}
              />
              <ViewStateLine className="-mt-1 mb-2">
                {viewState}
                {healthFilter !== 'all' && (
                  <>
                    {' · '}
                    {/* 44px tall (16px line + 14px above and below, taken back by
                        the margins, so the line keeps its height); relative so the
                        part that reaches past the line stays on top of the first card. */}
                    <button
                      type="button"
                      onClick={() => chooseHealthFilter('all')}
                      className="relative -my-[14px] rounded-sm py-[14px] text-xs font-medium text-foreground underline decoration-border underline-offset-4 outline-none hover:decoration-foreground focus-visible:ring-2 focus-visible:ring-ring/50"
                    >
                      Show all
                    </button>
                  </>
                )}
              </ViewStateLine>
            </>
          ) : (
            <SectionHeaderV2
              title="Open requisitions"
              help={FORECASTING_PANEL_HELP.openRequisitions}
              /* Which tile is filtering the list, and the way back to all of them. */
              badge={healthFilter !== 'all' ? (
                <Chip tone={STATUS_TONES[healthFilter]} onRemove={() => chooseHealthFilter('all')} removeLabel="Show every open requisition">
                  Showing: {FORECAST_STATUS_LABEL[healthFilter]}
                </Chip>
              ) : undefined}
              actions={!healthSort ? <span className="text-xs text-muted-foreground">At risk first</span> : undefined}
            />
          )}
        </div>

        {/* Mobile Card Layout */}
        <div className="md:hidden divide-y divide-border">
          {pagedHealth.map((req) => {
            const preMortemItem = preMortemByReqId.get(req.reqId);
            return (
              <div key={req.reqId} className={selectedHealthReq === req.reqId ? 'bg-primary/10' : ''}>
              {/* The card opens the req's health; its title opens the role page.
                  The card's button covers the card and the title sits above it. */}
              <div className="relative w-full text-left p-3 pb-1 active:bg-muted/50 transition-colors">
              <button
                type="button"
                aria-label={`${req.reqTitle}: open its health`}
                className="absolute inset-0 outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
                onClick={() =>
                  setSelectedHealthReq(selectedHealthReq === req.reqId ? null : req.reqId)
                }
              />
                {/* Row 1: Title + Badges */}
                <div className="flex items-start justify-between gap-2 mb-2">
                  <div className="min-w-0 flex-1">
                    <div className="font-medium text-foreground text-sm leading-tight">
                      <span className="pointer-events-none relative [&_button]:pointer-events-auto">
                        <EntityLink kind="role" id={req.reqId} from="Forecasting">{req.reqTitle}</EntityLink>
                      </span>
                    </div>
                    {subtitleFor(req) && <div className="text-xs text-muted-foreground">{subtitleFor(req)}</div>}
                  </div>
                  {/* Without the table's column headers a bare "Medium" says
                      nothing, so the risk badge names its scale. */}
                  <div className="flex gap-1 flex-shrink-0">
                    {forecastRows.get(req.reqId) && (
                      <Badge tone={STATUS_TONES[forecastRows.get(req.reqId)!.status]}>{FORECAST_STATUS_LABEL[forecastRows.get(req.reqId)!.status]}</Badge>
                    )}
                    <IdleChip req={req} idleStatusByReqId={idleStatusByReqId} />
                    {preMortemItem && (
                      <Badge tone={RISK_TONES[preMortemItem.risk_band]}>
                        {RISK_LABELS[preMortemItem.risk_band]} risk
                      </Badge>
                    )}
                  </div>
                </div>
                {/* Row 2: Metrics — label over value, like the On-Track Plan cards */}
                <dl className="grid grid-cols-3 gap-3 text-xs">
                  <div className="min-w-0">
                    <dt className="text-muted-foreground">Days open</dt>
                    <dd className="mt-0.5 tabular-nums">
                      <span className="text-sm font-medium text-foreground">{req.daysOpen !== null ? `${req.daysOpen}d` : NA}</span>
                      <span className="text-muted-foreground"> vs {req.benchmarkTTF}d</span>
                    </dd>
                  </div>
                  <div className="min-w-0">
                    <dt className="text-muted-foreground">Pipeline</dt>
                    <dd className="mt-0.5 tabular-nums">
                      <span className={`text-sm font-medium ${req.pipelineGap !== null && req.pipelineGap < 0 ? 'text-destructive' : 'text-foreground'}`}>
                        {req.currentPipelineDepth}
                      </span>
                      <span className="text-muted-foreground">/{req.benchmarkPipelineDepth}</span>
                    </dd>
                  </div>
                  <div className="min-w-0">
                    <dt className="text-muted-foreground">Forecast</dt>
                    <dd className="mt-0.5 text-sm font-medium"><ForecastCell row={forecastRows.get(req.reqId)} compact /></dd>
                  </div>
                </dl>
              </div>
              {req.currentPipelineDepth === 0 ? (
                <p className="px-3 pb-2 text-xs text-muted-foreground">No active candidates</p>
              ) : (
                <button
                  type="button"
                  aria-label={`${req.reqTitle}: ${req.currentPipelineDepth} in pipeline, open the candidates`}
                  className="w-full min-h-[44px] px-3 pb-2 text-left text-xs text-muted-foreground underline decoration-dotted underline-offset-4 hover:text-primary outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
                  onClick={() => openPipeline(req)}
                >
                  {req.currentPipelineDepth === 1 ? 'Open the 1 pipeline candidate' : `Open the ${req.currentPipelineDepth} pipeline candidates`}
                </button>
              )}
              </div>
            );
          })}
          {pagedHealth.length === 0 && <div className="p-4 text-center">{healthEmptyState}</div>}
        </div>

        {/* Desktop Table Layout */}
        <div className="hidden md:block">
          <DataTableV2
            columns={healthColumns}
            data={pagedHealth}
            keyExtractor={(req) => req.reqId}
            rowLabel={(req) => req.reqTitle}
            sortColumn={healthSort?.column ?? ''}
            sortDirection={healthSort?.direction ?? 'desc'}
            onSort={handleSort}
            onRowClick={(req) =>
              setSelectedHealthReq(selectedHealthReq === req.reqId ? null : req.reqId)
            }
            pagination={{ page: healthPage, pageSize: HEALTH_PAGE_SIZE, totalItems: sortedHealth.length, onPageChange: setHealthPage }}
            emptyState={healthEmptyState}
            fixedLayout={false}
            minWidth="900px"
            caption="Open requisitions by on-track status, forecast and risk"
          />
        </div>

        {/* Phone pages: the cards above page like the table's own footer. */}
        {sortedHealth.length > HEALTH_PAGE_SIZE && (
          <div className="md:hidden px-4 py-3 border-t border-border flex justify-between items-center gap-2 text-sm text-muted-foreground">
            <span className="tabular-nums">
              {healthPage * HEALTH_PAGE_SIZE + 1}–
              {Math.min((healthPage + 1) * HEALTH_PAGE_SIZE, sortedHealth.length)} of {sortedHealth.length}
            </span>
            <div className="flex items-center gap-1">
              <IconButton
                aria-label="Previous page"
                disabled={healthPage === 0}
                onClick={() => setHealthPage((p) => p - 1)}
              >
                <ChevronLeft className="w-4 h-4" aria-hidden="true" />
              </IconButton>
              <IconButton
                aria-label="Next page"
                disabled={(healthPage + 1) * HEALTH_PAGE_SIZE >= sortedHealth.length}
                onClick={() => setHealthPage((p) => p + 1)}
              >
                <ChevronRight className="w-4 h-4" aria-hidden="true" />
              </IconButton>
            </div>
          </div>
        )}
      </div>

      {/* A phone's View options: the list's sort. Which reqs it lists is the
          tiles' job, so the sheet does not repeat them. */}
      {isMobile && (
        <ViewSheet open={viewSheetOpen} onClose={() => setViewSheetOpen(false)} subtitle="Forecasting">
          <ViewSheetSection label="Sort by" labelId="forecast-sheet-sort">
            <Select id="forecast-sheet-sort-select" labelledBy="forecast-sheet-sort" value={healthSort?.column ?? DEFAULT_SORT} onChange={chooseSort} options={sortChoices} />
          </ViewSheetSection>
          {healthSort && phoneSort && (
            <ViewSheetSection label="Order">
              <Segmented<SortDirection>
                fill
                ariaLabel="Order"
                value={healthSort.direction}
                onChange={direction => handleSort(healthSort.column, direction)}
                options={[{ value: 'asc', label: phoneSort.asc }, { value: 'desc', label: phoneSort.desc }]}
              />
            </ViewSheetSection>
          )}
        </ViewSheet>
      )}

      {/* Req Health Detail Drawer */}
      <ReqHealthDrawerV2
        isOpen={!!selectedHealthReq && !!selectedHealthDetails && forecastReadyForReqId === selectedHealthReq}
        onClose={() => setSelectedHealthReq(null)}
        healthData={selectedHealthDetails}
        forecast={probForecast}
        forecastLoading={forecastLoading}
        forecastError={forecastError}
        onRetryForecast={() => setForecastRetry(value => value + 1)}
        preMortem={selectedHealthReq ? preMortemByReqId.get(selectedHealthReq) : null}
        simulationParams={simParams}
        pipelineCandidates={selectedReqPipelineCandidates}
        reqId={selectedHealthReq || undefined}
        observedRates={observedRates}
        priorRates={priorRates}
        stageMapping={config.stageMapping}
        onTrackPlanEnabled={!!config.featureFlags?.onTrackPlanV1}
        requisition={selectedHealthReq ? reqById.get(selectedHealthReq) ?? null : null}
        asOf={asOf}
        forecastRow={selectedHealthReq ? forecastRows.get(selectedHealthReq) : undefined}
        // The capacity-aware forecast: the recruiter's and HM's measured
        // throughput beside the pipeline-only date.
        events={state.dataStore.events}
        requisitions={state.dataStore.requisitions}
        users={state.dataStore.users}
        allCandidates={state.dataStore.candidates}
      />
    </div>
  );
}
