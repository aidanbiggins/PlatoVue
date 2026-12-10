'use client';

import React, { useState, useMemo, useCallback, useEffect } from 'react';
import {
  XAxis, YAxis, CartesianGrid,
  Tooltip, ResponsiveContainer, Area, Line, ComposedChart
} from 'recharts';
import { format } from 'date-fns';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  Download,
  AlertTriangle, Activity, ArrowRight, Check,
  TrendingUp, TrendingDown, Minus
} from 'lucide-react';
import { SubViewHeader } from './SubViewHeader';
import { EmptyStateV2 } from './EmptyStateV2';
import { SectionHeaderV2 } from './SectionHeaderV2';
import { NA } from './format';
import { useMask } from '../../contexts/DataMaskingContext';
import { ChartSkeletonV2 } from './ChartSkeletonV2';
import { useMetricsReadiness } from '../../hooks/useMetricsReadiness';
import { Button, Chip, Notice, Segmented } from '../common/controls';
import { useDashboard } from '../../hooks/useDashboardContext';
import { useHireTotals } from '../../hooks/useHireTotals';
import { hiresTotalRequest } from './hiresEvidence';
import { productivityReportOf } from '../../types/recruiterProductivityTypes';
import { useMetricConfidence, useMetricConfidenceCaveats } from '../../hooks/useMetricConfidence';
import { useSoWhatRegister } from '../../hooks/useSoWhat';
import type { PageFactPack } from '../../types/soWhatTypes';
import type { Candidate, Event, RecruiterSummary } from '../../types';
import { exportRecruiterSummaryCSV, calculatePipelineHealth, generateHistoricalBenchmarks } from '../../services';
import { UNATTRIBUTED_RECRUITER_ID, averageProductivityIndex, reqHealthSettingsFor } from '../../services/metricsEngine';
import { assessReqHealth } from '../../services/reqHealthService';
import { stalledRule } from './commandCenterHelpers';
import { BespokeTable, BespokeTableColumn } from '../common/BespokeTable';
import { useIsMobile } from '../../hooks/useIsMobile';
import { BenchmarkConfigModal } from '../pipeline-health';
import { PipelineBenchmarkConfig, HistoricalBenchmarkResult } from '../../types/pipelineTypes';
import { AnimatedEntry } from './AnimatedEntry';
import { MobileKpiGrid } from './MobileKpiGrid';
import { MobileSection } from './MobileSection';
import { BenchmarksPanelV2 } from './benchmarks/BenchmarksPanelV2';
import { KPICardV2 } from './KPICardV2';
import { PipelineHealthCardV2, pipelineHealthSummaryLine } from './PipelineHealthCardV2';
import { KPI_DEFINITIONS, OVERVIEW_PANEL_HELP, overviewPageHelp } from '../../help/pageHelp';
import { acceptRatePoints } from '../common/qualityHelpContent';
import { priorPeriodUnavailableNote } from './overview/priorPeriodNote';
import { PRODUCTIVITY_TREND_TITLE, ProductivityTrendChart } from './ProductivityTrendChart';
import { linearTrend } from '../../services/trendline';
import { useChartScale, ScaleToggle } from '../../hooks/useChartScale';
import { CHART_AXIS_PROPS, useChartDefaults } from '../../services/chartTheme';
import { collectWeekEvidence, openReqIdsForWeek, type WeekEvidence } from '../../services/metricsEngine';
import { heldUnknownReason, type HeldSeriesStage, type InterviewStagesRecorded } from '../../services/interviewCalendarService';
import { WeekEvidenceDrawer, type WeekEvidenceSectionSpec } from './overview/WeekEvidenceDrawer';
import { useRetainedOverlayValue } from '../common/overlay/useRetainedOverlayValue';
import { useEvidence } from './evidence';
import { evidenceLookup, evidenceRowsForIds, evidenceSection, requisitionEvidenceSection } from '../../services/evidenceRows';
import { activeCandidateRowsOnReqs, acceptRateEvidence, offersEvidence, requisitionEvidence, timeToFillEvidence, weightedHiresEvidence, type OutcomeEvidenceContext } from '../../services/outcomeEvidence';
import { formatDateRange } from './format';
import { dataWindowCutoff, dataWindowStart } from '../../services/dataWindowService';
import { earliestRecordMs } from '../../services/priorPeriod';
import { EvidenceStat, useProductivityEvidenceContext, useProductivityOutreach } from './activity/activityEvidence';
import { cellEvidence, outreachRowsEvidence, rangeLabel } from './activity/productivityEvidence';
import { relatedPages } from './pageMeta';
import { ViewButton, ViewSheet, ViewSheetSection, ViewStateLine } from './common/ViewSheet';
import { FUNNEL_METRICS, FUNNEL_INTERVIEWS_KEY, FUNNEL_SCALE_KEY, FUNNEL_TREND_KEY, INTERVIEW_MODES, clampForLog, dottedKeyOf, formatWeeklySlope, plottedKeyOf, plottedLabelOf, type FunnelMetricDef, type FunnelMetricKey, type InterviewMode } from './overview/funnelMetrics';
import { FunnelTooltip } from './overview/FunnelTooltip';
import { ACTIVITY_COLUMN_LABEL, LEADERBOARD_PAGE_SIZE, UNATTRIBUTED_EXPLAINER, isUnattributed, leaderboardColumnsFor } from './overview/leaderboardColumns';
import { ALERT_DESTINATIONS, overviewFactPack } from './overview/overviewFactPack';
import { recruiterPath } from '../../routes/entityPaths';
import type { EntityPageFrom } from './entity/entityBack';

interface OverviewTabV2Props {
  onNavigateToView?: (view: string) => void;
}

export function OverviewTabV2({ onNavigateToView }: OverviewTabV2Props) {
  const { state, updateConfig, interviewStages, bookedKits } = useDashboard();
  const navigate = useNavigate();
  const location = useLocation();
  // A leaderboard name or row opens that recruiter's page, which says "Back to Overview".
  const openRecruiter = useCallback((recruiterId: string) => {
    const from: EntityPageFrom = { from: `${location.pathname}${location.search}`, fromLabel: 'Overview' };
    navigate(recruiterPath(recruiterId), { state: from });
  }, [navigate, location.pathname, location.search]);
  const { mask } = useMask();
  const confidenceByMetric = useMetricConfidence();
  const caveatsByMetric = useMetricConfidenceCaveats();
  const isLow = (id: string) => confidenceByMetric.get(id) === 'low';
  const caveatFor = (id: string) => caveatsByMetric.get(id);
  const { overview, weeklyTrends, weeklyTrendsAsOf, filters, dataStore } = state;
  // The first load / metrics pass has not settled. Until it has, a chart shows
  // a skeleton: "No activity data for the selected period" is a claim about
  // the data, and mid-calculation we cannot make it. One rule for every
  // screen: hooks/useMetricsReadiness.
  const { computing: isCalculating } = useMetricsReadiness(state);
  const { candidates, requisitions, users, events, config } = dataStore;
  // The all-time fallbacks count the loaded rows, with no date bound. Under an
  // admin window those are not every one on record (a role still open keeps
  // its older candidates), so they say where the window starts, not "total".
  const windowCutoff = dataWindowCutoff(config.dataWindowDays);
  const loadedTotal = (what: 'hires' | 'offers') => (windowCutoff
    ? `${what} in the loaded data (window since ${windowCutoff.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })})`
    : `${what} total`);
  const hmFriction = state.hmFriction;

  const isMobile = useIsMobile();
  const chartHeight = isMobile ? 180 : 220;

  const [selectedFunnelMetrics, setSelectedFunnelMetrics] = useState<Set<FunnelMetricKey>>(
    new Set(['offers', 'hires'])
  );

  // Trend lines off by default: the weekly shape is the point, the fit is an
  // opt-in overlay. Remembered per browser, best-effort.
  const [showFunnelTrend, setShowFunnelTrend] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem(FUNNEL_TREND_KEY) === '1';
    } catch {
      return false;
    }
  });

  const toggleFunnelTrend = () => {
    setShowFunnelTrend(prev => {
      const next = !prev;
      try { window.localStorage.setItem(FUNNEL_TREND_KEY, next ? '1' : '0'); } catch { /* ignore */ }
      return next;
    });
  };

  // Linear by default: log is the opt-in view for reading applicants (thousands)
  // against hires (single digits) on one axis.
  const [funnelScale, setFunnelScale] = useChartScale(FUNNEL_SCALE_KEY, 'linear');

  // Entered, held or both for the interview stages; both by default.
  // Remembered per browser, best-effort.
  const [interviewMode, setInterviewModeState] = useState<InterviewMode>(() => {
    try {
      const saved = window.localStorage.getItem(FUNNEL_INTERVIEWS_KEY);
      return saved === 'entered' || saved === 'held' ? saved : 'both';
    } catch {
      return 'both';
    }
  });
  const setInterviewMode = (mode: InterviewMode) => {
    setInterviewModeState(mode);
    try { window.localStorage.setItem(FUNNEL_INTERVIEWS_KEY, mode); } catch { /* ignore */ }
  };

  const toggleFunnelMetric = (key: FunnelMetricKey) => {
    setSelectedFunnelMetrics(prev => {
      const next = new Set(prev);
      if (next.has(key)) {
        next.delete(key);
      } else {
        next.add(key);
      }
      return next;
    });
  };

  // A phone's series choice (the chips and Entered / Held / Both) sits in a
  // sheet; the line under the chart's controls names what is drawn.
  const [seriesSheetOpen, setSeriesSheetOpen] = useState(false);
  useEffect(() => { if (!isMobile) setSeriesSheetOpen(false); }, [isMobile]);

  // Pipeline Health state
  const [showBenchmarkConfig, setShowBenchmarkConfig] = useState(false);
  const [historicalBenchmarks, setHistoricalBenchmarks] = useState<HistoricalBenchmarkResult | null>(null);
  const [isLoadingHistorical, setIsLoadingHistorical] = useState(false);
  const [benchmarkSaveError, setBenchmarkSaveError] = useState<string | null>(null);

  // Calculate pipeline health
  const pipelineHealth = useMemo(() => {
    if (!requisitions.length || !candidates.length) return null;
    return calculatePipelineHealth(
      requisitions,
      candidates,
      events,
      users,
      hmFriction,
      config,
      filters
    );
  }, [requisitions, candidates, events, users, hmFriction, config, filters]);

  // The rows that are people. The residual "Unattributed" row carries outcomes
  // whose credited recruiter is unknown — it is not somebody's performance, so
  // it never enters an average, a headcount, or a data-quality judgement. It
  // stays in the leaderboard table, where its outcomes still have to be seen.
  const attributedSummaries = useMemo(
    () => (overview?.recruiterSummaries ?? []).filter(r => !isUnattributed(r)),
    [overview?.recruiterSummaries]
  );

  // Average productivity across the people on the board, by the same rule the
  // prior-period figure uses. Unknown (not 0) when no attributed recruiter has
  // a row.
  const avgProductivity = useMemo(() => averageProductivityIndex(attributedSummaries), [attributedSummaries]);

  // The Stalled reqs band, from the settings the count uses: stalled from the
  // configured threshold up to the day before a req becomes a zombie.
  const stalledBand = useMemo(() => {
    const s = reqHealthSettingsFor(config.thresholds.stalledReqDays);
    const band = `${s.stalledThresholdDays}–${s.zombieThresholdDays - 1} days`;
    return {
      subtitle: `No candidate activity ${band}`,
      // The tile's help states the rule in the Command Center's words.
      help: `Open reqs with no candidate activity for ${stalledRule(s)}. One open ${s.atRiskDaysOpen}+ days with fewer than ${s.atRiskMinCandidates} candidates counts as at risk instead. Counted as of today, so there is no prior-period figure.`,
      definition: `Open requisitions whose last candidate activity was ${s.stalledThresholdDays} to ${s.zombieThresholdDays - 1} days ago. At ${s.zombieThresholdDays} days a requisition is a zombie and leaves this count, and one open ${s.atRiskDaysOpen}+ days with fewer than ${s.atRiskMinCandidates} candidates counts as at risk instead.`,
    };
  }, [config.thresholds.stalledReqDays]);

  // Productivity opens the hires and offers it was summed over — the ids the
  // engine credited to each recruiter on the board, never re-derived here.
  const { openEvidence } = useEvidence();

  // Outreach, Screens and HM screens on the leaderboard are the Productivity
  // page's numbers (same definitions, same rows): held visits from the metrics
  // worker's productivity report, and Juicebox outreach over complete weeks.
  const productivity = productivityReportOf(state);
  // One candidate index and one lookup for every drawer on this page: the
  // productivity context reuses them rather than indexing the store again.
  const evidenceIndex = useMemo(() => evidenceLookup(requisitions, users), [requisitions, users]);
  // Hires: Command Center's count and prior period (the complete hire
  // history, merged with the loaded rows), so the one label reads one number
  // on both pages. The tiles beside it read the loaded rows.
  const { hiringOutcomes, hiresCandidates } = useHireTotals();
  const hiresTotal = hiringOutcomes?.total ?? 0;
  const hiresComparison = hiringOutcomes?.comparison ?? null;
  const candidateById = useMemo(() => new Map(candidates.map(c => [c.candidate_id, c])), [candidates]);
  const evidenceIndexes = useMemo(() => ({ candidateById, lookup: evidenceIndex }), [candidateById, evidenceIndex]);
  const productivityCtx = useProductivityEvidenceContext(productivity, evidenceIndexes);
  const { summary: outreachSummary, facts: outreachFacts } = useProductivityOutreach(productivity);
  // The leaderboard is keyed by req owner, one line per record; a person with
  // two records has one Productivity row with the person's whole count. Only
  // one of their lines may carry it (the primary record's when it has a line,
  // else the first record that does), or the column counts the person twice
  // and puts their screens beside another record's hires. Their other lines
  // read unknown.
  const productivityRowById = useMemo(() => {
    const onBoard = new Set((overview?.recruiterSummaries ?? []).map(r => r.recruiterId));
    const byId = new Map<string, NonNullable<typeof productivity>['rows'][number]>();
    for (const row of productivity?.rows ?? []) {
      const ids = row.userIds ?? [row.key];
      const line = onBoard.has(row.key) ? row.key : ids.find(id => onBoard.has(id)) ?? row.key;
      byId.set(line, row);
    }
    return byId;
  }, [productivity, overview?.recruiterSummaries]);
  /** A recruiter's count on the Productivity page; null = unknown ("—"). */
  const activityCount = useCallback((recruiterId: string, column: 'outreach' | 'screens' | 'submittals'): number | null => {
    if (column === 'outreach') {
      if (!outreachFacts.known) return null;
      const personKey = outreachFacts.personOfUser.get(recruiterId);
      return personKey ? (outreachFacts.byPerson.get(personKey)?.contacted ?? 0) : null;
    }
    const measure = column === 'screens' ? 'screens' : 'hm_screens';
    const row = productivityRowById.get(recruiterId);
    if (!productivity || !row || !productivity.recorded[measure]) return null;
    return row.cells[measure].count;
  }, [outreachFacts, productivity, productivityRowById]);
  /**
   * Why a whole activity column is unknown ("—" on every row), or null when
   * it is known for the board. The same facts `activityCount` reads, said in
   * the words the Productivity page uses, so a dash is never bare.
   */
  const columnUnknownReason = useCallback((column: 'outreach' | 'screens' | 'submittals'): string | null => {
    if (column === 'outreach') return outreachFacts.known ? null : (outreachFacts.unknownReason ?? 'Juicebox outreach is unknown for this range');
    if (!productivity) return 'The Productivity report has not been worked out yet';
    const measure = column === 'screens' ? 'screens' : 'hm_screens';
    if (!productivity.recorded[measure]) {
      return productivity.unknownNote ?? `This data has no ${column === 'screens' ? 'screen' : 'HM screen'} interview records, so the count is unknown, not 0`;
    }
    return null;
  }, [outreachFacts, productivity]);
  /** Why one recruiter's activity cell reads "—". */
  const activityReason = useCallback((r: RecruiterSummary, column: 'outreach' | 'screens' | 'submittals'): string => {
    if (isUnattributed(r)) return UNATTRIBUTED_EXPLAINER;
    const columnReason = columnUnknownReason(column);
    if (columnReason) return columnReason;
    if (column === 'outreach') return 'Not matched to a Juicebox person, so their outreach is unknown';
    // The Recruiter page's Screen yield says the same: screen interviews, not stage entries.
    if (column === 'screens') return 'No screen interviews recorded in this window';
    return 'No Productivity row for this person in this range';
  }, [columnUnknownReason]);
  const openActivityCount = useCallback((r: RecruiterSummary, column: 'outreach' | 'screens' | 'submittals') => {
    const name = mask(r.recruiterName, 'name');
    if (column === 'outreach') {
      const personKey = outreachFacts.personOfUser.get(r.recruiterId) ?? null;
      const tally = personKey ? outreachFacts.byPerson.get(personKey) : undefined;
      openEvidence(outreachRowsEvidence(outreachSummary, { rowIds: tally?.rowIds ?? [], measure: 'contacted', title: `Outreach · ${name}`, weeks: outreachFacts.countedWeeks, personKey }));
      return;
    }
    const row = productivityRowById.get(r.recruiterId);
    if (!productivity || !productivityCtx || !row) return;
    const measure = column === 'screens' ? 'screens' : 'hm_screens';
    openEvidence(cellEvidence(productivityCtx, {
      measure,
      cell: row.cells[measure],
      mode: 'raw',
      title: `${column === 'screens' ? 'Screens' : 'HM screens'} · ${name}`,
      subject: name,
      spanLabel: rangeLabel(productivity.range.start, productivity.range.end),
    }));
  }, [mask, outreachFacts, outreachSummary, productivity, productivityCtx, productivityRowById, openEvidence]);
  const openProductivityEvidence = () => {
    const start = filters?.dateRange?.startDate;
    const end = filters?.dateRange?.endDate;
    const rangeLabel = start && end ? `${format(start, 'MMM d, yyyy')} – ${format(end, 'MMM d, yyyy')}` : 'the selected period';
    const hireIds = attributedSummaries.flatMap(r => r.weighted.hireIds ?? []);
    const offerIds = attributedSummaries.flatMap(r => r.weighted.offerIds ?? []);
    openEvidence({
      title: 'Weighted output per req',
      description: `Hires and offers credited to the ${attributedSummaries.length} recruiters whose productivity index is averaged, ${rangeLabel}.`,
      sections: [
        evidenceSection('hires', 'Hires (weighted by req complexity)', evidenceRowsForIds(hireIds, candidateById, evidenceIndex, c => c.hired_at), 'Hired on'),
        evidenceSection('offers', 'Offers extended (weighted below a hire)', evidenceRowsForIds(offerIds, candidateById, evidenceIndex, c => c.offer_extended_at), 'Offer extended on'),
      ],
      note: 'Each recruiter\'s index divides weighted hires plus half of weighted offers by their active req load plus one; the reqs in the divisor are not candidate rows.',
    });
  };

  // "So what?" copilot — register fact pack for this page
  const soWhatFactPack = useMemo<PageFactPack | null>(() => overviewFactPack({
    overview, attributedSummaries, pipelineHealth, weeklyTrends, filters,
    requisitionCount: requisitions.length, candidateCount: candidates.length,
    stalledBand, hiresTotal,
  }), [overview, attributedSummaries, pipelineHealth, weeklyTrends, filters, requisitions.length, candidates.length, stalledBand, hiresTotal]);
  useSoWhatRegister(soWhatFactPack);

  // Load historical benchmarks. The suggestion keeps the modal's current
  // targets where the history measures nothing, so it runs on those (unsaved
  // edits included), and the last result is cleared so its notes never show
  // while the new one is worked out.
  const handleLoadHistorical = (current: PipelineBenchmarkConfig) => {
    setHistoricalBenchmarks(null);
    setIsLoadingHistorical(true);
    setTimeout(() => {
      const result = generateHistoricalBenchmarks(requisitions, candidates, events, { ...config, pipelineBenchmarks: current });
      setHistoricalBenchmarks(result);
      setIsLoadingHistorical(false);
    }, 100);
  };

  // Save benchmark config. updateConfig persists before it applies, so the
  // modal's targets only take effect once the write actually lands — a rejected
  // save must say so instead of leaving the old targets in silently.
  const handleSaveBenchmarks = async (newConfig: PipelineBenchmarkConfig) => {
    setBenchmarkSaveError(null);
    const result = await updateConfig({
      ...config,
      pipelineBenchmarks: newConfig
    });
    if (!result.saved) {
      setBenchmarkSaveError(result.error ?? 'Could not save pipeline benchmarks. Your previous targets are still in effect.');
    }
  };

  // Critical alerts from pipeline health for the attention strip. The title
  // counts every one (the service's top list stops at five); the strip names
  // the first two and says how many more the Pipeline health card holds.
  const allCriticalAlerts = useMemo(
    () => (pipelineHealth?.stagePerformance ?? []).flatMap(s => s.insights).filter(i => i.severity === 'critical'),
    [pipelineHealth],
  );
  const criticalAlerts = useMemo(() => allCriticalAlerts.slice(0, 2), [allCriticalAlerts]);
  // One link per page the alerts point at, in the order the alerts name them,
  // never the same link under every alert.
  const alertLinks = useMemo(() => {
    const links: { view: string; label: string }[] = [];
    for (const alert of allCriticalAlerts) {
      const destination = ALERT_DESTINATIONS[alert.category];
      if (destination && !links.some(l => l.view === destination.view)) links.push(destination);
    }
    return links;
  }, [allCriticalAlerts]);

  // Sorting state for leaderboard
  const [sortColumn, setSortColumn] = useState<string>('productivity');
  const [sortDirection, setSortDirection] = useState<'asc' | 'desc'>('desc');
  const [leaderboardPage, setLeaderboardPage] = useState(0);
  const handleSort = (key: string, direction: 'asc' | 'desc') => {
    setSortColumn(key);
    setSortDirection(direction);
    setLeaderboardPage(0);
  };

  // null = unknown, not zero. Unknown values sort last in both directions so a
  // recruiter with no offers never leads the "worst accept rate" view.
  const getSortValue = (r: RecruiterSummary, column: string): number | null => {
    switch (column) {
      case 'hires': return r.outcomes.hires;
      case 'weighted': return r.weighted.weightedHires;
      case 'offers': return r.outcomes.offersExtended;
      case 'accept': return r.outcomes.offerAcceptanceRate;
      case 'openReqs': return isUnattributed(r) ? null : r.aging.openReqCount;
      case 'stalled': return isUnattributed(r) ? null : r.aging.stalledReqs.count;
      case 'outreach': return isUnattributed(r) ? null : activityCount(r.recruiterId, 'outreach');
      case 'screens': return isUnattributed(r) ? null : activityCount(r.recruiterId, 'screens');
      case 'screenYield': return isUnattributed(r) ? null : (r.executionVolume.screenYield?.advanceRate ?? null);
      case 'submittals': return isUnattributed(r) ? null : activityCount(r.recruiterId, 'submittals');
      case 'productivity': return isUnattributed(r) ? null : r.productivityIndex;
      default: return 0;
    }
  };

  const sortedRecruiters = useMemo(() => {
    if (!overview?.recruiterSummaries) return [];
    return [...overview.recruiterSummaries].sort((a, b) => {
      const aVal = getSortValue(a, sortColumn);
      const bVal = getSortValue(b, sortColumn);
      if (aVal === null && bVal === null) return 0;
      if (aVal === null) return 1;
      if (bVal === null) return -1;
      return sortDirection === 'asc' ? aVal - bVal : bVal - aVal;
    });
    // getSortValue is rebuilt every render; what it reads is listed here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [overview?.recruiterSummaries, sortColumn, sortDirection, activityCount]);

  // One page of the sorted board; a filter that shrinks the board never
  // strands the reader on a page past its end.
  const leaderboardPageCount = Math.max(1, Math.ceil(sortedRecruiters.length / LEADERBOARD_PAGE_SIZE));
  const leaderboardPageIndex = Math.min(leaderboardPage, leaderboardPageCount - 1);
  const leaderboardRows = useMemo(
    () => sortedRecruiters.slice(leaderboardPageIndex * LEADERBOARD_PAGE_SIZE, (leaderboardPageIndex + 1) * LEADERBOARD_PAGE_SIZE),
    [sortedRecruiters, leaderboardPageIndex]
  );

  // A dash always carries its reason (hover or long-press): unknown is not 0,
  // and the reader should not have to guess which kind of unknown it is.
  const renderActivityCount = useCallback((r: RecruiterSummary, column: 'outreach' | 'screens' | 'submittals') => {
    const value = isUnattributed(r) ? null : activityCount(r.recruiterId, column);
    if (value === null) return <span title={activityReason(r, column)}>{NA}</span>;
    const label = column === 'outreach' ? 'outreach' : column === 'screens' ? 'screens' : 'HM screens';
    return (
      <EvidenceStat className="-my-2" label={`${label} for ${mask(r.recruiterName, 'name')}`} onClick={() => openActivityCount(r, column)}>
        {value.toLocaleString()}
      </EvidenceStat>
    );
  }, [activityCount, activityReason, openActivityCount, mask]);

  // The activity columns unknown for every recruiter on the board, with why,
  // for one line under the table: on a board with Juicebox off and no screen
  // records, two columns of dashes should say so once, not twelve times.
  const unknownActivityColumns = useMemo(() => {
    const board = sortedRecruiters.filter(r => !isUnattributed(r));
    if (board.length === 0) return [];
    return (['outreach', 'screens', 'submittals'] as const)
      .filter(column => board.every(r => activityCount(r.recruiterId, column) === null))
      .map(column => ({ key: column, label: ACTIVITY_COLUMN_LABEL[column], reason: columnUnknownReason(column) ?? 'No Productivity row for anyone on the board' }));
  }, [sortedRecruiters, activityCount, columnUnknownReason]);

  const leaderboardColumns = useMemo<BespokeTableColumn<RecruiterSummary>[]>(
    () => leaderboardColumnsFor(mask, renderActivityCount, openRecruiter, isMobile),
    [mask, renderActivityCount, openRecruiter, isMobile]
  );

  // An activity column with a dash on every row is left out: a column of
  // dashes says nothing the line under the table does not say once, with the
  // reason, and it kept the table wider than the screen. Same predicate as
  // that line, so the two never disagree; a column unknown only for some
  // recruiters stays, each dash carrying its own reason.
  const orderedLeaderboardColumns = useMemo(() => {
    const unknownKeys = new Set<string>(unknownActivityColumns.map(c => c.key));
    if (unknownKeys.size === 0) return leaderboardColumns;
    return leaderboardColumns.filter(col => !unknownKeys.has(col.key));
  }, [leaderboardColumns, unknownActivityColumns]);
  // The table is as wide as the columns it shows, not a fixed 1320px: with
  // the unknown activity columns left out it fits about 1150px.
  const leaderboardMinWidth = useMemo(() => {
    const total = orderedLeaderboardColumns.reduce((sum, col) => (col.hidden ? sum : sum + (parseInt(col.width ?? '', 10) || 0)), 0);
    return `${Math.max(total, 640)}px`;
  }, [orderedLeaderboardColumns]);

  const handleLeaderboardRowClick = useCallback((r: RecruiterSummary) => {
    // The residual row is not a person — there is no detail pane to open.
    if (r.recruiterId === UNATTRIBUTED_RECRUITER_ID) return;
    openRecruiter(r.recruiterId);
  }, [openRecruiter]);

  // The KPI tiles open the shared evidence drawer over the ids the overview
  // counted (outcomeIds, stalledReqIds), so every list adds up to its tile.
  const outcomeCtx = useMemo<OutcomeEvidenceContext | null>(() => (filters?.dateRange ? {
    candidateById,
    lookup: evidenceIndex,
    rangeLabel: formatDateRange(filters.dateRange.startDate, filters.dateRange.endDate),
    scope: 'the current filters',
    subtitle: 'Overview',
  } : null), [candidateById, evidenceIndex, filters?.dateRange]);

  /**
   * Days since each stalled req's last candidate activity, from the same
   * assessment (assessReqHealth with the engine's settings) that put it in the
   * count: the figure the stalled rule is about. Worked out on click, for the
   * stalled reqs only; the engine keeps the ids, not the days.
   */
  const stalledDaysQuiet = (reqIds: string[]) => {
    const wanted = new Set(reqIds);
    const candidatesByReq = new Map<string, Candidate[]>();
    const eventsByReq = new Map<string, Event[]>();
    for (const c of candidates) {
      if (!wanted.has(c.req_id)) continue;
      const list = candidatesByReq.get(c.req_id);
      if (list) list.push(c); else candidatesByReq.set(c.req_id, [c]);
    }
    for (const e of events) {
      if (!wanted.has(e.req_id)) continue;
      const list = eventsByReq.get(e.req_id);
      if (list) list.push(e); else eventsByReq.set(e.req_id, [e]);
    }
    const settings = reqHealthSettingsFor(config.thresholds.stalledReqDays);
    const now = new Date();
    const daysById = new Map<string, number | null>();
    for (const reqId of reqIds) {
      const req = evidenceIndex.reqById.get(reqId);
      if (!req) continue;
      daysById.set(reqId, assessReqHealth(req, candidatesByReq.get(reqId) ?? [], eventsByReq.get(reqId) ?? [], settings, now).daysSinceLastActivity);
    }
    return (_req: unknown, reqId: string) => {
      const days = daysById.get(reqId) ?? null;
      return days === null
        ? { value: null, text: 'None recorded' }
        : { value: days, text: `${days.toLocaleString()} ${days === 1 ? 'day' : 'days'}` };
    };
  };

  const openOutcome = (kind: 'hires' | 'offers' | 'acceptRate' | 'ttf' | 'weightedHires' | 'stalledReqs') => {
    if (!overview || !outcomeCtx) return;
    const ids = overview.outcomeIds;
    switch (kind) {
      case 'hires': if (hiringOutcomes) openEvidence(hiresTotalRequest(hiringOutcomes, hiresCandidates, evidenceIndex)); break;
      case 'offers': openEvidence(offersEvidence(ids, outcomeCtx, 'Offers')); break;
      case 'acceptRate': openEvidence(acceptRateEvidence(ids, outcomeCtx)); break;
      case 'ttf': openEvidence(timeToFillEvidence(ids, outcomeCtx, 'Median time to fill (TTF)')); break;
      case 'weightedHires': openEvidence(weightedHiresEvidence(ids?.hireIds, overview.hireWeights, overview.totalWeightedHires.toFixed(1), outcomeCtx)); break;
      case 'stalledReqs': {
        const reqIds = overview.stalledReqIds ?? [];
        openEvidence(requisitionEvidence({
          title: 'Stalled reqs',
          subtitle: 'Overview',
          description: `${stalledBand.definition} These are the ones in the current filters today, with the days since their last activity and the candidates still in play on them.`,
          label: 'Stalled reqs',
          reqIds,
          candidates,
          lookup: evidenceIndex,
          // The same column the Command Center's Stalled reqs drawer carries,
          // so the one number opens the one drawer on both pages.
          measureHeader: 'Days since activity',
          measureOf: stalledDaysQuiet(reqIds),
        }));
        break;
      }
    }
  };

  // Format trend data (already filtered by global filters upstream)
  const trendData = useMemo(() => {
    if (!weeklyTrends) return [];
    return weeklyTrends.map(t => ({
      week: format(t.weekStart, 'MMM d'),
      weekStart: t.weekStart,
      hires: t.hires,
      offers: t.offers,
      screens: t.screens,
      submissions: t.submissions,
      applicants: t.applicants,
      onsites: t.onsites,
      screensEntered: t.screensEntered,
      submissionsEntered: t.submissionsEntered,
      onsitesEntered: t.onsitesEntered,
      withdrawals: t.withdrawals,
      offerDeclines: t.offerDeclines,
      transfers: t.transfers,
      productivityIndex: t.productivityIndex
    }));
  }, [weeklyTrends]);

  // The weeks the charts cover, first week's start to last week's end. It used
  // to print the last week's START, so a one-week range read "Oct 5 – Oct 5"
  // and a range ending Oct 10 read "– Oct 5" with that week's hires in it.
  const trendTimeframe = useMemo(() => {
    if (!weeklyTrends || weeklyTrends.length === 0) return '';
    const first = weeklyTrends[0].weekStart;
    const last = weeklyTrends[weeklyTrends.length - 1].weekEnd ?? weeklyTrends[weeklyTrends.length - 1].weekStart;
    return `Weeks of ${format(first, 'MMM d')} – ${format(last, 'MMM d, yyyy')}`;
  }, [weeklyTrends]);
  // Weeks are counted whole, so the first and last may reach past the date
  // range (the filter Jul 12 – Oct 10 is charted as the weeks of Jul 6 – Oct
  // 11). Which ends do: the funnel marks those weeks with an open dot (as the
  // Command Center's Hires chart stripes them) and one line names the dots.
  const cutShortWeeks = useMemo(() => {
    if (!weeklyTrends || weeklyTrends.length === 0 || !filters?.dateRange) return { startsBefore: false, endsAfter: false };
    const first = weeklyTrends[0];
    const last = weeklyTrends[weeklyTrends.length - 1];
    return {
      startsBefore: new Date(first.weekStart).getTime() < filters.dateRange.startDate.getTime(),
      endsAfter: new Date(last.weekEnd ?? last.weekStart).getTime() > filters.dateRange.endDate.getTime(),
    };
  }, [weeklyTrends, filters?.dateRange]);
  // The open dots' legend. Why weeks are whole is in the page's help.
  const cutShortWeeksNote = useMemo(() => {
    const { startsBefore, endsAfter } = cutShortWeeks;
    if ((!startsBefore && !endsAfter) || !filters?.dateRange) return null;
    const range = formatDateRange(filters.dateRange.startDate, filters.dateRange.endDate);
    return startsBefore && endsAfter
      ? `Open dots mark the first and last weeks, which reach past the date range (${range}).`
      : `An open dot marks the ${startsBefore ? 'first' : 'last'} week, which reaches past the date range (${range}).`;
  }, [cutShortWeeks, filters?.dateRange]);

  // An open dot on a week the date range cuts short; nothing on the others.
  const renderCutShortDot = (color: string) => (props: { cx?: number; cy?: number; index?: number }) => {
    const { cx, cy, index } = props;
    const cut = (index === 0 && cutShortWeeks.startsBefore)
      || (index === (weeklyTrends?.length ?? 0) - 1 && cutShortWeeks.endsAfter);
    if (!cut || cx == null || cy == null) return <g key={`cut-${index}`} />;
    return <circle key={`cut-${index}`} data-testid="cut-short-week-dot" cx={cx} cy={cy} r={4} fill="hsl(var(--card))" stroke={color} strokeWidth={2} />;
  };

  // The held series on screen, by stage, under the chart's own names.
  const shownHeldLabels = useMemo(() => {
    const labels: Partial<Record<HeldSeriesStage, string>> = {};
    for (const m of FUNNEL_METRICS) if (m.heldStage && selectedFunnelMetrics.has(m.key)) labels[m.heldStage] = m.label;
    return labels;
  }, [selectedFunnelMetrics]);
  // A held series is unknown when the data records no interview at its stage:
  // it is null in every week, decided per series.
  const trendStagesRecorded = useMemo<InterviewStagesRecorded | null>(() => {
    if (!weeklyTrends || weeklyTrends.length === 0) return null;
    const recorded = (key: 'screens' | 'submissions' | 'onsites') => weeklyTrends.some(w => w[key] !== null);
    return { SCREEN: recorded('screens'), HM_SCREEN: recorded('submissions'), ONSITE: recorded('onsites') };
  }, [weeklyTrends]);
  const heldShown = interviewMode !== 'entered';
  const heldUnknownNote = trendStagesRecorded && heldShown ? heldUnknownReason(trendStagesRecorded, shownHeldLabels) : null;
  const interviewSeriesShown = FUNNEL_METRICS.some(m => m.entered && selectedFunnelMetrics.has(m.key));

  // Direction of the productivity line: a least-squares fit over the weeks that
  // actually have a productivity index. A week with no open reqs is unknown,
  // not zero, so it is left out of the fit and gets no point on the line.
  // Fewer than three points is not a trend — the header then says nothing.
  const productivityTrend = useMemo(() => {
    const points = trendData
      .map((d, index) => ({ x: index, y: d.productivityIndex }))
      .filter((p): p is { x: number; y: number } => p.y !== null);

    const fit = linearTrend(points);
    if (!fit) return null;

    const firstX = points[0].x;
    const lastX = points[points.length - 1].x;
    const weeks = lastX - firstX + 1;
    const changeOverWindow = fit.slope * (lastX - firstX);
    const mean = points.reduce((sum, p) => sum + p.y, 0) / points.length;

    // Dead band: a drift smaller than 5% of the average week is noise, not a
    // direction. Without a mean to compare against, nothing is significant.
    const isFlat = mean === 0 || Math.abs(changeOverWindow) < 0.05 * Math.abs(mean);
    const direction: 'up' | 'down' | 'flat' = isFlat ? 'flat' : fit.slope > 0 ? 'up' : 'down';

    const signal = direction === 'flat'
      ? `Flat over ${weeks} weeks`
      : `Trending ${direction}: ${fit.slope > 0 ? '+' : '−'}${Math.abs(fit.slope).toFixed(3)} per week over ${weeks} weeks`;

    // One fitted value per plotted week, so the dashed line spans the chart.
    const series = trendData.map((_row, index) => fit.intercept + fit.slope * index);

    return { direction, signal, series };
  }, [trendData]);

  // The productivity chart's rows carry the fitted value; the funnel chart's
  // rows do not need it.
  const productivityData = useMemo(
    () => trendData.map((row, index) => ({
      ...row,
      productivityFit: productivityTrend ? productivityTrend.series[index] : null,
    })),
    [trendData, productivityTrend]
  );

  // A week's point on the weighted-hires chart opens what it divides: that
  // week's hires, each with the weight it added, and the reqs open that week
  // (the same rule as openReqCount, re-derived here so the trend payload does
  // not carry req ids for every week). trendData rows map 1:1 to weeklyTrends.
  const openProductivityWeek = useCallback((index: number) => {
    const t = weeklyTrends?.[index];
    if (!t || !filters) return;
    const weightById = new Map<string, number>();
    (t.hireIds ?? []).forEach((id, i) => {
      const w = t.hireWeights?.[i];
      if (w !== undefined) weightById.set(id, w);
    });
    const hireRows = evidenceRowsForIds(t.hireIds ?? [], candidateById, evidenceIndex, c => c.hired_at ?? null).map(row => {
      const w = weightById.get(row.candidateId);
      return { ...row, measure: w === undefined ? { value: null, text: NA } : { value: w, text: w.toFixed(2) } };
    });
    const reqIds = openReqIdsForWeek(requisitions, filters, t.weekStart);
    openEvidence({
      title: `Weighted hires per open req · week of ${format(t.weekStart, 'MMM d')}`,
      subtitle: 'Overview',
      description: `${t.weightedHires.toFixed(2)} weighted hires ÷ ${t.openReqCount} reqs open that week = ${t.productivityIndex === null ? 'unknown (no req open that week)' : t.productivityIndex.toFixed(2)}.`,
      sections: [
        { ...evidenceSection('hires', 'Hires (weighted by req complexity)', hireRows, 'Hired on', 'hire'), measureHeader: 'Weight' },
        requisitionEvidenceSection('reqs', 'Reqs open that week', reqIds, evidenceIndex, activeCandidateRowsOnReqs(reqIds, candidates, evidenceIndex)),
      ],
      ...(t.hireIds === undefined ? { note: 'This week was worked out before its hire rows were kept; reload the data to list them.' } : {}),
    });
  }, [weeklyTrends, filters, candidateById, evidenceIndex, requisitions, candidates, openEvidence]);

  // One least-squares fit per funnel series, over the weeks that actually have
  // a count. The fit is always computed on the RAW weekly counts — never on
  // log-transformed values. Fitting in log space would report a growth rate
  // dressed up as counts per week, and would drop every zero week silently.
  // On a log axis the already-fitted values pass through the same clamp as the
  // data, so the dashed line and its area sit on the same transformed axis.
  const funnelTrends = useMemo(() => {
    const fits = new Map<FunnelMetricKey, { direction: 'up' | 'down' | 'flat'; signal: string; series: number[] }>();

    for (const metric of FUNNEL_METRICS) {
      const plotted = plottedKeyOf(metric, interviewMode);
      const points = trendData
        .map((row, index) => ({ x: index, y: (row as Record<string, unknown>)[plotted] }))
        .filter((p): p is { x: number; y: number } => typeof p.y === 'number' && Number.isFinite(p.y));

      const fit = linearTrend(points);
      if (!fit) continue;

      const firstX = points[0].x;
      const lastX = points[points.length - 1].x;
      const changeOverWindow = fit.slope * (lastX - firstX);
      const mean = points.reduce((sum, p) => sum + p.y, 0) / points.length;

      // Same 5%-of-mean dead band as the Productivity Trend header: a drift
      // smaller than that is noise, not a direction.
      const isFlat = mean === 0 || Math.abs(changeOverWindow) < 0.05 * Math.abs(mean);
      const direction: 'up' | 'down' | 'flat' = isFlat ? 'flat' : fit.slope > 0 ? 'up' : 'down';

      const label = plottedLabelOf(metric, interviewMode);
      const signal = direction === 'flat'
        ? `${label} flat`
        : `${label} trending ${direction} ${fit.slope > 0 ? '+' : '−'}${formatWeeklySlope(fit.slope)}/wk`;

      fits.set(metric.key, {
        direction,
        signal,
        series: trendData.map((_row, index) => fit.intercept + fit.slope * index),
      });
    }

    return fits;
  }, [trendData, interviewMode]);

  // Signal line under the chips: one direction per visible series, in funnel order.
  const funnelTrendSignals = useMemo(
    () => FUNNEL_METRICS
      .filter(m => selectedFunnelMetrics.has(m.key) && funnelTrends.has(m.key))
      .map(m => ({ key: m.key, ...funnelTrends.get(m.key)! })),
    [funnelTrends, selectedFunnelMetrics]
  );

  // Rows carry the raw counts untouched (the tooltip and the PTR helpers read
  // those), plus the plotted keys: `*Trend` for the fit and, on a log axis,
  // `*Log` / `*TrendLog` for the clamped values the axis can actually draw.
  const funnelChartData = useMemo(() => trendData.map((row, index) => {
    const out: Record<string, unknown> = { ...row };
    for (const metric of FUNNEL_METRICS) {
      const plotted = plottedKeyOf(metric, interviewMode);
      const fitted = funnelTrends.get(metric.key)?.series[index];
      if (fitted !== undefined) out[`${plotted}Trend`] = fitted;
      if (funnelScale === 'log') {
        for (const key of [metric.dataKey, metric.entered?.key]) {
          if (key) out[`${key}Log`] = clampForLog((row as Record<string, unknown>)[key] as number | null);
        }
        if (fitted !== undefined) out[`${plotted}TrendLog`] = clampForLog(fitted);
      }
    }
    return out;
  }), [trendData, funnelTrends, funnelScale, interviewMode]);

  // --- Week evidence drawer ---
  const [evidenceWeek, setEvidenceWeek] = useState<Date | null>(null);

  // `week` is what recharts hands back as activeLabel; map it to the real date.
  const weekStartByLabel = useMemo(() => {
    const map = new Map<string, Date>();
    for (const row of trendData) map.set(row.week, row.weekStart);
    return map;
  }, [trendData]);

  const handleChartClick = useCallback((next: any) => {
    const label = next?.activeLabel;
    if (typeof label !== 'string') return;
    const weekStart = weekStartByLabel.get(label);
    if (weekStart) setEvidenceWeek(weekStart);
  }, [weekStartByLabel]);

  // Re-derived at the clock the chart's numbers were worked out with (a
  // booked slot that starts after it cannot add a row the point did not
  // count), over the unfiltered data's answer to which stages record
  // interviews, as the chart was, and under the org's scorecard-only switch
  // (unset means on: a saved org config is not merged with the defaults).
  const countScorecardOnly = config.countScorecardOnlyInterviews ?? true;
  const activeWeekEvidence = useMemo<WeekEvidence | null>(
    () => (evidenceWeek
      ? collectWeekEvidence(candidates, events, requisitions, users, filters, evidenceWeek, {
        interviewStages,
        now: weeklyTrendsAsOf ?? undefined,
        countScorecardOnlyInterviews: countScorecardOnly,
        timezone: config.timezone,
        interviewSteps: config.interviewSteps,
        bookedKits,
      })
      : null),
    [evidenceWeek, candidates, events, requisitions, users, filters, interviewStages, weeklyTrendsAsOf, countScorecardOnly, config.timezone, config.interviewSteps, bookedKits]
  );
  const weekEvidence = useRetainedOverlayValue(activeWeekEvidence);

  // One section per VISIBLE series, in funnel order. An interview stage lists
  // its entrants, then those of them with an interview held there so far,
  // then the interviews held, as the mode shows them.
  const weekEvidenceSections = useMemo<WeekEvidenceSectionSpec[]>(() => {
    if (!weekEvidence) return [];
    const sections: WeekEvidenceSectionSpec[] = [];
    for (const m of FUNNEL_METRICS) {
      if (!selectedFunnelMetrics.has(m.key)) continue;
      // An unknown held series has no rows to list; the drawer's note says why.
      const heldKnown = !m.heldStage || weekEvidence.interviewStages[m.heldStage];
      if (m.entered && interviewMode !== 'held') {
        const entrants = weekEvidence[m.entered.key];
        sections.push({ key: `${m.key}-entered`, label: m.entered.label, dateHeader: 'Entered on', shape: 'people', rows: entrants });
        // Only beside the held count: Entered mode says nothing about held.
        if (interviewMode === 'both' && heldKnown && entrants.length > 0) {
          sections.push({
            key: `${m.key}-entered-held`,
            label: `Of the ${entrants.length} who entered, held ${m.entered.noun} so far`,
            dateHeader: 'Held on',
            shape: 'people',
            rows: weekEvidence[`${m.entered.key}Held` as 'screensEnteredHeld' | 'submissionsEnteredHeld' | 'onsitesEnteredHeld'],
          });
        }
        if (interviewMode === 'entered') continue;
      }
      if (!heldKnown) continue;
      sections.push({ key: m.key, label: m.label, dateHeader: m.dateHeader, shape: m.evidenceShape, rows: weekEvidence[m.dataKey] });
    }
    return sections;
  }, [weekEvidence, selectedFunnelMetrics, interviewMode]);

  const weekEvidenceTitle = weekEvidence
    ? `Week of ${format(weekEvidence.weekStart, 'MMM d')} – ${format(weekEvidence.weekEnd, 'MMM d')}`
    : '';

  // Mobile chart geometry. Desktop keeps the heights and axis gutters it had;
  // only the phone reads these.
  const funnelChart = useChartDefaults(funnelChartData.length, {
    series: selectedFunnelMetrics.size,
  });
  // Eight overlapping areas and eight legend entries are unreadable at 390px.
  // The chips still toggle what is selected; the chart draws the first four.
  const drawnFunnelMetrics = useMemo(() => {
    const active = FUNNEL_METRICS.filter(m => selectedFunnelMetrics.has(m.key));
    return funnelChart.isMobile ? active.slice(0, funnelChart.maxSeries) : active;
  }, [selectedFunnelMetrics, funnelChart.isMobile, funnelChart.maxSeries]);

  // A phone's key, in place of the chips: the drawn series in their colours,
  // the interview stages by name with what they count said once, a series
  // with nothing recorded marked, and how many of the picked ones are drawn.
  // Two lines' room at 360px, so a choice in the sheet never moves the chart.
  const funnelKey = useMemo(() => {
    const items = drawnFunnelMetrics.map(m => ({
      key: m.key,
      color: m.color,
      name: m.entered ? m.entered.stageLabel : m.label,
      // Held is plotted but the data records no interview at that stage.
      unknown: !!m.heldStage && interviewMode !== 'entered' && !!trendStagesRecorded && !trendStagesRecorded[m.heldStage],
    }));
    const unknownMark = interviewMode === 'both' ? ' (held not recorded)' : ' (not recorded)';
    const interviews = drawnFunnelMetrics.some(m => m.entered);
    const mode = !interviews ? null : interviewMode === 'both' ? 'held solid, entered dotted' : interviewMode;
    const drawn = selectedFunnelMetrics.size > drawnFunnelMetrics.length ? `${drawnFunnelMetrics.length} of ${selectedFunnelMetrics.size} drawn` : null;
    const words = [
      items.length ? items.map(i => `${i.name}${i.unknown ? unknownMark : ''}`).join(', ') : 'No series',
      mode,
      drawn,
    ].filter(Boolean).join(' · ');
    return { items, unknownMark, mode, drawn, words };
  }, [drawnFunnelMetrics, interviewMode, trendStagesRecorded, selectedFunnelMetrics]);

  // Human tick values for the log axis: 1, 10, 100, 1000 … up to the largest
  // visible count.
  const funnelLogTicks = useMemo(() => {
    let max = 1;
    for (const row of trendData) {
      for (const metric of FUNNEL_METRICS) {
        if (!selectedFunnelMetrics.has(metric.key)) continue;
        for (const key of [plottedKeyOf(metric, interviewMode), dottedKeyOf(metric, interviewMode)]) {
          const value = key ? (row as Record<string, unknown>)[key] : null;
          if (typeof value === 'number' && Number.isFinite(value) && value > max) max = value;
        }
      }
    }
    const ticks = [1];
    while (ticks[ticks.length - 1] < max) ticks.push(ticks[ticks.length - 1] * 10);
    return ticks;
  }, [trendData, selectedFunnelMetrics, interviewMode]);

  // The export writes the Outreach, Screens and HM screens the leaderboard
  // shows (the Productivity page's numbers), blank where the screen says "—".
  const handleExport = () => {
    if (overview) {
      exportRecruiterSummaryCSV(overview.recruiterSummaries, filters, (recruiterId, column) =>
        recruiterId === UNATTRIBUTED_RECRUITER_ID ? null : activityCount(recruiterId, column === 'hm_screens' ? 'submittals' : column));
    }
  };

  if (!overview) {
    return (
      <EmptyStateV2
        className="glass-panel px-6"
        icon={Activity}
        title="Overview"
        description="Import data to view overview metrics."
      />
    );
  }

  const priorPeriod = overview.priorPeriod;
  // The Hires tile's subtitle: the period the count was taken in, as the
  // drawer names it. Until the complete hire history is read (or if it
  // fails), the count is the loaded rows', and a range before the data window
  // says so. When the range holds no hire the fallback counts the loaded rows.
  const loadedOnly = hiringOutcomes?.completeness.ledger !== 'ready' && !!windowCutoff && !!filters.dateRange && filters.dateRange.startDate.getTime() < windowCutoff.getTime();
  const hiresSubtitle = hiresTotal === 0 && overview.dataDateRange && overview.dataDateRange.allTimeHires > 0
    ? `${overview.dataDateRange.allTimeHires} ${loadedTotal('hires')} (latest ${overview.dataDateRange.latestHire?.toLocaleDateString('en-US', { month: 'short', year: 'numeric' })})`
    : `Hire date in ${outcomeCtx?.rangeLabel ?? 'the selected period'}${loadedOnly && windowCutoff ? ` · loaded data only (window since ${windowCutoff.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })})` : ''}`;
  // No prior-period pills: say why under the row, rather than leave seven
  // bare numbers beside help that promises arrows.
  // Hires compares with every hire on record, so it can have a prior when the
  // rest of the row has none: then the note speaks for the other tiles.
  const rowPriorNote = priorPeriod || !filters?.dateRange
    ? null
    : priorPeriodUnavailableNote(filters.dateRange, dataWindowStart(config.dataWindowDays), earliestRecordMs(overview.dataDateRange));
  const priorNote = rowPriorNote && hiresComparison
    ? rowPriorNote.replace(/^No prior period to compare:/, 'No prior period to compare beside Hires (which compares with every hire on record):')
    : rowPriorNote;

  // The open dots' legend and the trend readout: above the chart on a wide
  // screen, under it on a phone, where the chart follows its one control row.
  // That a week opens its people is in the tooltip and the page's help.
  const cutShortLegend = cutShortWeeksNote ? <p className="text-xs text-muted-foreground">{cutShortWeeksNote}</p> : null;
  // One chip per series: in the chart's toolbar on a wide screen, in the
  // Chart series sheet on a phone.
  const seriesChip = (metric: FunnelMetricDef) => {
    const isActive = selectedFunnelMetrics.has(metric.key);
    return (
      <Chip
        key={metric.key}
        selected={isActive}
        onClick={() => toggleFunnelMetric(metric.key)}
        className={`shrink-0 gap-1.5 md:min-h-0 md:h-8 ${isActive ? 'bg-muted text-foreground border-border hover:bg-muted' : 'border-border/60'}`}
      >
        {/* The series colour once it is drawn; a muted dot while it is off. */}
        <span
          className={`w-2 h-2 rounded-full shrink-0 ${isActive ? '' : 'bg-muted-foreground/40'}`}
          style={isActive ? { backgroundColor: metric.color } : undefined}
          aria-hidden="true"
        />
        {metric.entered ? metric.entered.stageLabel : metric.label}
      </Chip>
    );
  };
  const trendSignalsRow = showFunnelTrend && funnelTrendSignals.length > 0 ? (
    <div className={isMobile ? 'flex flex-wrap items-center gap-x-3 gap-y-1 mt-3 text-xs text-muted-foreground' : 'flex flex-wrap items-center gap-x-3 gap-y-1 mb-3 text-xs text-muted-foreground'}>
      {funnelTrendSignals.map(signal => (
        <span key={signal.key} className="flex items-center gap-1">
          {signal.direction === 'up' && <TrendingUp className="w-3.5 h-3.5" />}
          {signal.direction === 'down' && <TrendingDown className="w-3.5 h-3.5" />}
          {signal.direction === 'flat' && <Minus className="w-3.5 h-3.5" />}
          {signal.signal}
        </span>
      ))}
    </div>
  ) : null;

  return (
    <div className="space-y-4 pb-20">
      <SubViewHeader
        title="Overview"
        related={relatedPages('diagnose:overview')}
        navId="diagnose:overview"
        helpContent={overviewPageHelp(config.thresholds.stalledReqDays)}
        // A phone's leaderboard export: run inside the tap, so Safari allows the download.
        moreItems={[{ label: 'Export leaderboard (CSV)', icon: <Download className="h-4 w-4" aria-hidden="true" />, onSelect: handleExport, immediate: true }]}
      />

      {/* Benchmark save failure */}
      {benchmarkSaveError && (
        <div className="flex items-center gap-2 p-3 rounded-lg bg-destructive/10 border border-destructive/30 text-destructive text-sm">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          {benchmarkSaveError}
        </div>
      )}

      {/* Attention strip: the critical alerts from Pipeline health, in one
          notice with one link per page they point at. The recommendation is
          on hover; the card further down carries the detail. */}
      {criticalAlerts.length > 0 && (
        <AnimatedEntry animation="fade-in">
          <Notice
            tone="danger"
            role="none"
            icon={AlertTriangle}
            title={`${allCriticalAlerts.length} critical ${allCriticalAlerts.length === 1 ? 'alert' : 'alerts'} from pipeline health`}
            action={onNavigateToView && alertLinks.length > 0 ? (
              // On a phone the links wrap under the message, lined up with its
              // text rather than with the warning icon.
              <div className="flex flex-wrap items-center gap-x-4 pl-7 sm:pl-0">
                {alertLinks.map(link => (
                  <Button key={link.view} variant="link" size="sm" className="px-0" onClick={() => onNavigateToView(link.view)}>
                    {link.label}
                    <ArrowRight className="w-4 h-4" aria-hidden="true" />
                  </Button>
                ))}
              </div>
            ) : undefined}
          >
            <ul className="flex flex-col gap-1 sm:flex-row sm:flex-wrap sm:gap-x-2">
              {criticalAlerts.map((alert, i) => (
                <li key={i} title={alert.recommendation || undefined} className="flex items-center gap-2">
                  {i > 0 && <span aria-hidden="true" className="hidden sm:inline">·</span>}
                  {alert.message}
                </li>
              ))}
              {allCriticalAlerts.length > criticalAlerts.length && (
                <li className="flex items-center gap-2 text-muted-foreground">
                  <span aria-hidden="true" className="hidden sm:inline">·</span>
                  and {allCriticalAlerts.length - criticalAlerts.length} more in Pipeline health
                </li>
              )}
            </ul>
          </Notice>
        </AnimatedEntry>
      )}

      {/* KPI Cards — 4 + 3 until the screen is wide enough for all 7 in one
          row. The switch is a viewport width, and the sidebar takes about 260px
          of it, so it waits until the content beside the sidebar can hold seven
          tiles with every label on two lines at most (at 1440px seven tiles
          were about 150px each and the labels wrapped to three). The leading
          four on a phone, the rest behind MobileKpiGrid's toggle. */}
      <AnimatedEntry>
      <MobileKpiGrid mobileVisible={4} desktopCols="sm:grid-cols-4 min-[1760px]:grid-cols-7">
        <KPICardV2
          accent="primary"
          label="Hires"
          value={hiresTotal.toLocaleString()}
          helpText={KPI_DEFINITIONS.hires}
          subtitle={hiresSubtitle}
          priorValue={hiresComparison ? hiresComparison.priorTotal : undefined}
          priorLabel={hiresComparison ? `${hiresComparison.rangeLabel}${hiresComparison.elapsedToDate ? ', same days elapsed' : ''}` : undefined}
          trend={hiresComparison ? (hiresTotal > hiresComparison.priorTotal ? 'up' : hiresTotal < hiresComparison.priorTotal ? 'down' : 'flat') : 'flat'}
          /* hire_count now uses absolute-count scoring. Flags LOW only
             when <3 captured hires, not when the hire rate is normal. */
          lowConfidence={isLow('hire_count')}
          lowConfidenceReason={caveatFor('hire_count')}
          onClick={() => openOutcome('hires')}
        />
        <KPICardV2
          accent="primary"
          label="Offers"
          value={overview.totalOffers.toLocaleString()}
          helpText={KPI_DEFINITIONS.offers}
          subtitle={overview.totalOffers === 0 && overview.dataDateRange && overview.dataDateRange.allTimeOffers > 0
            ? `${overview.dataDateRange.allTimeOffers} ${loadedTotal('offers')} (latest ${overview.dataDateRange.latestOffer?.toLocaleDateString('en-US', { month: 'short', year: 'numeric' })})`
            : undefined}
          priorValue={priorPeriod ? priorPeriod.offers : undefined}
          priorLabel={priorPeriod?.label}
          trend={priorPeriod ? (overview.totalOffers > priorPeriod.offers ? 'up' : overview.totalOffers < priorPeriod.offers ? 'down' : 'flat') : 'flat'}
          /* offer_volume uses absolute-count scoring (fixed 2026-04-21).
             Flags LOW only when <3 captured offers, never on normal
             attrition. Offer accept rate below keeps offer_acceptance_rate
             (per-all-candidates coverage — meaningful for rates). */
          lowConfidence={isLow('offer_volume')}
          lowConfidenceReason={caveatFor('offer_volume')}
          onClick={() => openOutcome('offers')}
        />
        <KPICardV2
          accent="primary"
          label="Offer accept rate"
          value={overview.totalOfferAcceptanceRate !== null
            ? `${acceptRatePoints(overview.totalOfferAcceptanceRate)}%`
            : NA}
          helpText={KPI_DEFINITIONS.accept_rate}
          subtitle={overview.totalOfferAcceptanceRate === null && overview.dataDateRange && overview.dataDateRange.allTimeOffers > 0
            ? `${overview.dataDateRange.allTimeOffers} ${loadedTotal('offers')} (latest ${overview.dataDateRange.latestOffer?.toLocaleDateString('en-US', { month: 'short', year: 'numeric' })})`
            : undefined}
          priorValue={priorPeriod && priorPeriod.acceptRate !== null
            ? `${acceptRatePoints(priorPeriod.acceptRate)}%`
            : undefined}
          priorLabel={priorPeriod?.label}
          trend={priorPeriod && priorPeriod.acceptRate !== null && overview.totalOfferAcceptanceRate !== null
            ? (overview.totalOfferAcceptanceRate > priorPeriod.acceptRate ? 'up' : overview.totalOfferAcceptanceRate < priorPeriod.acceptRate ? 'down' : 'flat')
            : undefined}
          lowConfidence={isLow('offer_acceptance_rate')}
          lowConfidenceReason={caveatFor('offer_acceptance_rate')}
          onClick={() => openOutcome('acceptRate')}
        />
        <KPICardV2
          accent="primary"
          label="Median time to fill (TTF)"
          /* Whole days, as the Command Center prints the same median: a
             half-day median of whole-day samples is a sampling artefact, and
             "43.5d" beside the Command Center's "44d" read as two medians. */
          value={overview.medianTTF !== null ? `${Math.round(overview.medianTTF)}d` : NA}
          helpText={KPI_DEFINITIONS.median_ttf}
          subtitle={overview.medianTTF === null && overview.dataDateRange && overview.dataDateRange.allTimeHires > 0
            ? `${overview.dataDateRange.allTimeHires} ${loadedTotal('hires')} (latest ${overview.dataDateRange.latestHire?.toLocaleDateString('en-US', { month: 'short', year: 'numeric' })})`
            : undefined}
          priorValue={priorPeriod && priorPeriod.medianTTF !== null
            ? `${Math.round(priorPeriod.medianTTF)}d`
            : undefined}
          priorLabel={priorPeriod?.label}
          // Compared in the whole days the tile and pill print, so "44d vs
          // 44d" never carries an up or down arrow.
          trend={priorPeriod && priorPeriod.medianTTF !== null && overview.medianTTF !== null
            ? (Math.round(overview.medianTTF) > Math.round(priorPeriod.medianTTF) ? 'up'
              : Math.round(overview.medianTTF) < Math.round(priorPeriod.medianTTF) ? 'down' : 'flat')
            : undefined}
          lowerIsBetter
          lowConfidence={isLow('ttf')}
          lowConfidenceReason={caveatFor('ttf')}
          onClick={() => openOutcome('ttf')}
        />
        <KPICardV2
          accent="primary"
          label="Weighted hires"
          value={overview.totalWeightedHires.toFixed(1)}
          helpText={KPI_DEFINITIONS.weighted_hires}
          priorValue={priorPeriod ? priorPeriod.weightedHires.toFixed(1) : undefined}
          priorLabel={priorPeriod?.label}
          trend={priorPeriod ? (overview.totalWeightedHires > priorPeriod.weightedHires ? 'up' : overview.totalWeightedHires < priorPeriod.weightedHires ? 'down' : 'flat') : 'flat'}
          onClick={() => openOutcome('weightedHires')}
        />
        <KPICardV2
          accent="primary"
          label="Stalled reqs"
          value={overview.stalledReqCount.toLocaleString()}
          // The band the count uses; "14+ days" also described the zombies,
          // which are not in it. No prior-period figure: a req's past activity
          // state is not kept, so the "prior" was today's count again and
          // every comparison read flat.
          subtitle={stalledBand.subtitle}
          helpText={stalledBand.help}
          onClick={() => openOutcome('stalledReqs')}
        />
        <KPICardV2
          accent="primary"
          label="Weighted output per req"
          value={avgProductivity !== null ? avgProductivity.toFixed(2) : NA}
          helpText="Each recruiter’s index is their weighted hires and offers, divided by the reqs they had active in the period plus one; each counts by its req’s complexity, and an offer counts for less than a hire. This is the average of those indexes over the recruiters on the board: recruiters credited with a hire or offer in the period, and recruiters who own a req open today and had a req active in the period or sent outreach in it. A recruiter whose reqs have all closed or gone on hold, with no hire or offer, is not on the board. The prior figure averages the prior period’s board by the same rule. Higher is better."
          priorValue={priorPeriod && priorPeriod.avgProductivity !== null
            ? priorPeriod.avgProductivity.toFixed(2)
            : undefined}
          priorLabel={priorPeriod?.label}
          trend={priorPeriod && priorPeriod.avgProductivity !== null && avgProductivity !== null
            ? (avgProductivity > priorPeriod.avgProductivity ? 'up' : avgProductivity < priorPeriod.avgProductivity ? 'down' : 'flat')
            : undefined}
          onClick={openProductivityEvidence}
        />
      </MobileKpiGrid>
      {priorNote && (
        <p className="mt-2 text-xs text-muted-foreground" data-testid="prior-period-note">{priorNote}</p>
      )}
      </AnimatedEntry>

      <BenchmarksPanelV2 />

      {/* Weekly Funnel Activity Chart */}
      <MobileSection
        id="ov-weekly-funnel"
        title="Weekly funnel activity"
        summary={`${selectedFunnelMetrics.size} of ${FUNNEL_METRICS.length} series`}
      >
      <AnimatedEntry><div className="glass-panel glass-chart p-4 relative">
        {/* One header row: the title and its weeks on the left, the display
            controls (trend, axis) on the right. The series chips sit under
            the rule as the chart's own key: one toolbar, not three rows. On a
            phone the MobileSection heading above is the title, so the panel's
            own is read, not seen, there (the weeks and controls stay). */}
        <div className="max-md:[&_h3]:sr-only">
        <SectionHeaderV2
          title="Weekly funnel activity"
          badge={trendTimeframe ? <span className="text-xs text-muted-foreground font-normal">{trendTimeframe}</span> : undefined}
          help={<>
            <p>{OVERVIEW_PANEL_HELP.weeklyFunnel}</p>
            <p className="mt-2">{OVERVIEW_PANEL_HELP.interviewSeries}</p>
          </>}
          // On a phone the controls take a full-width row of their own under
          // the weeks: Trend and the axis on the left, View at the right end.
          actionsPlacement={isMobile ? 'below' : 'inline'}
          actions={
            // One row at 360px: on a phone Trend says its state with a tick
            // instead of an On/Off word (same width either way, so the row
            // never re-wraps on a toggle).
            <div role="group" aria-label="Funnel chart display" className={isMobile ? 'flex w-full flex-wrap items-center gap-2' : 'flex shrink-0 items-center gap-2'}>
              <button
                type="button"
                aria-pressed={showFunnelTrend}
                onClick={toggleFunnelTrend}
                title="Show a least-squares trend line for each visible series"
                className={`inline-flex min-h-[44px] md:min-h-0 md:h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-3 max-md:px-2.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50 ${showFunnelTrend ? 'bg-muted text-foreground border-border' : 'border-border/60 text-muted-foreground hover:text-foreground hover:bg-muted/50'}`}
              >
                {isMobile && showFunnelTrend
                  ? <Check className="h-3.5 w-3.5" aria-hidden="true" />
                  : <TrendingUp className="h-3.5 w-3.5" aria-hidden="true" />}
                Trend
                {!isMobile && <span aria-hidden="true" className="text-muted-foreground">{showFunnelTrend ? 'On' : 'Off'}</span>}
              </button>
              <ScaleToggle
                scale={funnelScale}
                onChange={setFunnelScale}
                logHint="Log axis so hires stay readable next to applicants"
              />
              {isMobile && <ViewButton state={funnelKey.words} onClick={() => setSeriesSheetOpen(true)} className="ml-auto" />}
            </div>
          }
        />
        </div>
        {isMobile ? (
          // The chart's key on a phone: the series it draws, in their colours.
          <ViewStateLine className="mb-2">
            {funnelKey.items.length === 0 ? 'No series' : funnelKey.items.map(item => (
              <React.Fragment key={item.key}>
                <span className="whitespace-nowrap">
                  <span className="mr-1 inline-block h-2 w-2 rounded-full align-middle" style={{ backgroundColor: item.color }} aria-hidden="true" />
                  {item.name}{item.unknown ? funnelKey.unknownMark : ''}
                </span>{' '}
              </React.Fragment>
            ))}
            {funnelKey.mode && <>· {funnelKey.mode} </>}
            {funnelKey.drawn && <>· {funnelKey.drawn}</>}
          </ViewStateLine>
        ) : (
        <div className="mb-3 space-y-2">
          <div role="group" aria-label="Visible funnel series" tabIndex={0}
            className="flex items-center gap-1.5 max-w-full overflow-x-auto pb-1 md:overflow-x-visible md:flex-wrap md:pb-0 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50">
          {FUNNEL_METRICS.map(seriesChip)}
          </div>
          {interviewSeriesShown && (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
              <span>Screens, HM screens and onsites</span>
              <Segmented
                ariaLabel="Screens, HM screens and onsites: entered, held or both"
                value={interviewMode}
                onChange={setInterviewMode}
                options={INTERVIEW_MODES}
              />
              {interviewMode === 'both' && (
                <span>Held solid, entered dotted</span>
              )}
            </div>
          )}
          {/* What the open dots mark, when the range cuts a week short. */}
          {cutShortLegend}
        </div>
        )}
        {!isMobile && heldUnknownNote && (
          <p className="mb-2 text-xs text-muted-foreground">{heldUnknownNote}</p>
        )}
        {!isMobile && trendSignalsRow}
        {isCalculating ? (
          <ChartSkeletonV2 height={192} bars={5} />
        ) : trendData.length === 0 ? (
          <div className="flex items-center justify-center h-32 md:h-48 text-muted-foreground text-sm">
            No activity data for the selected period
          </div>
        ) : (
          <ResponsiveContainer width="100%" height={funnelChart.isMobile ? funnelChart.height : chartHeight + 30}>
            {/* Recharts sets cursor:default inline on its wrapper, so a
                Tailwind class never wins; its `style` is spread after that
                default and does. */}
            <ComposedChart data={funnelChartData} margin={{ top: 10, right: 10, left: 0, bottom: 0 }} onClick={handleChartClick} style={{ cursor: 'pointer' }}>
              <CartesianGrid
                strokeDasharray="3 3"
                vertical={false}
                stroke="hsl(var(--border))"
              />
              <XAxis
                dataKey="week"
                axisLine={false}
                tickLine={false}
                dy={8}
                {...(funnelChart.isMobile
                  ? funnelChart.xAxisProps
                  : { tick: CHART_AXIS_PROPS.tick })}
              />
              {funnelScale === 'log' ? (
                <YAxis
                  {...CHART_AXIS_PROPS}
                  scale="log"
                  domain={[1, 'dataMax']}
                  allowDataOverflow
                  ticks={funnelLogTicks}
                  tickFormatter={(v: number) => String(v)}
                  width={funnelChart.isMobile ? 36 : 70}
                  label={funnelChart.isMobile ? undefined : {
                    value: 'log scale (0 shown as 1)',
                    angle: -90,
                    position: 'insideLeft',
                    style: { fill: 'hsl(var(--muted-foreground))', fontSize: 10, textAnchor: 'middle' },
                  }}
                />
              ) : (
                <YAxis
                  axisLine={false}
                  tickLine={false}
                  tick={CHART_AXIS_PROPS.tick}
                  // Counts of people: no 0.75 of a screen on the axis.
                  allowDecimals={false}
                />
              )}
              <Tooltip
                content={<FunnelTooltip selectedFunnelMetrics={selectedFunnelMetrics} interviewMode={interviewMode} isMobile={isMobile} />}
                wrapperStyle={{ zIndex: 50 }}
              />
              {drawnFunnelMetrics.map(metric => {
                const plotted = plottedKeyOf(metric, interviewMode);
                return (
                  <Area
                    key={metric.key}
                    /* Weekly counts are discrete: a monotone spline overshoots
                       between two weeks and draws values that never happened. */
                    type="linear"
                    dataKey={funnelScale === 'log' ? `${plotted}Log` : plotted}
                    fill={metric.color}
                    /* A lone series keeps its wash; two or more are lines, so
                       overlapping fills never mix into a colour no series has. */
                    fillOpacity={drawnFunnelMetrics.length === 1 ? 0.15 : 0}
                    stroke={metric.color}
                    strokeWidth={2}
                    dot={renderCutShortDot(metric.color)}
                    name={plottedLabelOf(metric, interviewMode)}
                  />
                );
              })}
              {/* Both: the entered count beside the held one, same colour,
                  dotted and unfilled so the held area stays the one to read. */}
              {drawnFunnelMetrics.map(metric => {
                const dotted = dottedKeyOf(metric, interviewMode);
                return dotted ? (
                  <Line
                    key={`${metric.key}-entered`}
                    type="linear"
                    dataKey={funnelScale === 'log' ? `${dotted}Log` : dotted}
                    stroke={metric.color}
                    strokeWidth={2}
                    strokeDasharray="1 4"
                    strokeLinecap="round"
                    dot={false}
                    name={metric.entered!.label}
                    legendType="none"
                    isAnimationActive={false}
                  />
                ) : null;
              })}
              {/* Fits drawn last so they sit on top. Thin, dashed and dimmed:
                  they read the direction, they do not compete with the weeks. */}
              {showFunnelTrend && drawnFunnelMetrics
                .filter(m => funnelTrends.has(m.key))
                .map(metric => (
                  <Line
                    key={`${metric.key}-trend`}
                    type="linear"
                    dataKey={funnelScale === 'log' ? `${plottedKeyOf(metric, interviewMode)}TrendLog` : `${plottedKeyOf(metric, interviewMode)}Trend`}
                    stroke={metric.color}
                    strokeOpacity={0.7}
                    strokeWidth={1.5}
                    strokeDasharray="4 4"
                    dot={false}
                    activeDot={false}
                    name={`${plottedLabelOf(metric, interviewMode)} trend`}
                    legendType="none"
                    isAnimationActive={false}
                  />
                ))}
            </ComposedChart>
          </ResponsiveContainer>
        )}
        {/* A phone reads the chart first, then what the trend says and what
            the open dots mark; toggling Trend changes nothing above the chart.
            What entered and held count is in the page's help. */}
        {isMobile && (
          <>
            {trendSignalsRow}
            {(cutShortLegend || heldUnknownNote) && (
              <div className="mt-3 space-y-2">
                {cutShortLegend}
                {heldUnknownNote && <p className="text-xs text-muted-foreground">{heldUnknownNote}</p>}
              </div>
            )}
          </>
        )}
        {trendData.length > 0 && (
          <div>
            {/* The same weeks for keyboard and screen-reader users: hidden
                until one takes focus, so the chart stays the only affordance on screen. */}
            <ul className="flex flex-wrap gap-1" aria-label="Open a week">
              {trendData.map(row => (
                <li key={row.week}>
                  <button
                    type="button"
                    className="sr-only focus:not-sr-only focus:inline-flex focus:mt-2 focus:min-h-[44px] focus:items-center focus:rounded-lg focus:bg-muted focus:px-3 focus:text-sm focus:outline-none focus:ring-2 focus:ring-ring"
                    onClick={() => setEvidenceWeek(row.weekStart)}
                  >
                    Open week of {row.week}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div></AnimatedEntry>
      </MobileSection>

      {/* Pipeline Health — full width. Folded on a phone like the two charts
          around it, with the card's three readings as the summary. */}
      <MobileSection
        id="ov-pipeline-health"
        title="Pipeline health"
        summary={pipelineHealth ? pipelineHealthSummaryLine(pipelineHealth) : 'Insufficient data'}
      >
      <AnimatedEntry>
        <PipelineHealthCardV2
          healthSummary={pipelineHealth}
          onConfigureClick={() => setShowBenchmarkConfig(true)}
        />
      </AnimatedEntry>
      </MobileSection>

      {/* Weighted hires per open req, by week — full width. Named for its
          measure: the Weighted output per req tile is a different number. */}
      <MobileSection
        id="ov-productivity-trend"
        title={PRODUCTIVITY_TREND_TITLE}
        summary={productivityTrend?.signal}
      >
      <AnimatedEntry>
        <div className="glass-panel glass-chart p-4">
          {/* On a phone the MobileSection heading is the title (see the funnel
              panel). No caption: what the measure divides, and that a first or
              last week reaching past the range holds part of a week, are behind
              the "?" and in the page's help (one sentence, OVERVIEW_PANEL_HELP). */}
          <div className="max-md:[&_h3]:sr-only">
          <SectionHeaderV2
            title={PRODUCTIVITY_TREND_TITLE}
            badge={productivityTrend ? (
              <span className="flex items-center gap-1 text-xs text-muted-foreground font-normal normal-case tracking-normal">
                {productivityTrend.direction === 'up' && <TrendingUp className="w-3.5 h-3.5" />}
                {productivityTrend.direction === 'down' && <TrendingDown className="w-3.5 h-3.5" />}
                {productivityTrend.direction === 'flat' && <Minus className="w-3.5 h-3.5" />}
                {productivityTrend.signal}
              </span>
            ) : undefined}
            help={OVERVIEW_PANEL_HELP.productivityTrend}
          />
          </div>
          {isCalculating ? (
            <ChartSkeletonV2 height={192} bars={5} />
          ) : trendData.length === 0 ? (
            <div className="flex items-center justify-center h-32 md:h-48 text-muted-foreground text-sm">
              No activity data for the selected period
            </div>
          ) : (
            <>
              <ProductivityTrendChart data={productivityData} xKey="week" height={chartHeight} showFit={!!productivityTrend} onWeekClick={openProductivityWeek} />
              {/* The same weeks for keyboard and screen-reader users: hidden
                  until one takes focus, so the chart stays the only affordance on screen. */}
              <ul className="flex flex-wrap gap-1" aria-label="Open a week of weighted hires per open req">
                {trendData.map((row, index) => (
                  <li key={row.week}>
                    <button
                      type="button"
                      className="sr-only focus:not-sr-only focus:inline-flex focus:mt-2 focus:min-h-[44px] focus:items-center focus:rounded-lg focus:bg-muted focus:px-3 focus:text-sm focus:outline-none focus:ring-2 focus:ring-ring"
                      onClick={() => openProductivityWeek(index)}
                    >
                      Open week of {row.week}
                    </button>
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      </AnimatedEntry>
      </MobileSection>

      {/* Benchmark Config Modal */}
      <BenchmarkConfigModal
        isOpen={showBenchmarkConfig}
        onClose={() => setShowBenchmarkConfig(false)}
        currentConfig={config.pipelineBenchmarks}
        historicalBenchmarks={historicalBenchmarks}
        onSave={handleSaveBenchmarks}
        onLoadHistorical={handleLoadHistorical}
        isLoadingHistorical={isLoadingHistorical}
      />


      {weekEvidence && (
        <WeekEvidenceDrawer
          open={activeWeekEvidence !== null}
          title={weekEvidenceTitle}
          sections={weekEvidenceSections}
          extraNote={heldShown ? heldUnknownReason(weekEvidence.interviewStages, shownHeldLabels) ?? undefined : undefined}
          onClose={() => setEvidenceWeek(null)}
        />
      )}

      {/* A phone's Chart series: which series the funnel draws and what the
          interview stages count. Each choice applies as it is made. */}
      {isMobile && (
        <ViewSheet open={seriesSheetOpen} onClose={() => setSeriesSheetOpen(false)} title="Chart series" subtitle="Weekly funnel activity">
          <ViewSheetSection label="Series">
            <div role="group" aria-label="Visible funnel series" className="flex flex-wrap items-center gap-1.5">
              {FUNNEL_METRICS.map(seriesChip)}
            </div>
            <p className="text-xs text-muted-foreground">A phone draws the first {funnelChart.maxSeries} picked, in funnel order.</p>
          </ViewSheetSection>
          {interviewSeriesShown && (
            <ViewSheetSection label="Screens, HM screens and onsites">
              <Segmented
                fill
                ariaLabel="Screens, HM screens and onsites: entered, held or both"
                value={interviewMode}
                onChange={setInterviewMode}
                options={INTERVIEW_MODES}
              />
              {interviewMode === 'both' && <p className="text-xs text-muted-foreground">Held solid, entered dotted</p>}
            </ViewSheetSection>
          )}
        </ViewSheet>
      )}

      {/* Recruiter Leaderboard */}
      <AnimatedEntry><div className="glass-panel overflow-hidden">
        <div className="px-4 pt-4">
          {/* Who the rows are (collectRecruiterRowIds + isOnRecruiterBoard) is behind the "?" and in the page's help. */}
          <SectionHeaderV2
            title="Recruiter leaderboard"
            help={OVERVIEW_PANEL_HELP.leaderboard}
            // On a phone the export is in the page's ⋯ menu.
            actions={isMobile ? undefined : (
              <Button variant="ghost" onClick={handleExport}>
                <Download className="w-4 h-4" />
                Export CSV
              </Button>
            )}
          />
        </div>

        {/* Twelve columns do not fit a phone. Below md each recruiter is a
            card carrying the four numbers a leaderboard is read for; the rest
            sit behind "All metrics". Ten rows a page: the board is one page
            scroll, never a scroller inside the page. */}
        <BespokeTable<RecruiterSummary>
          minWidth={leaderboardMinWidth}
          columns={orderedLeaderboardColumns}
          data={leaderboardRows}
          keyExtractor={(r) => r.recruiterId}
          sortColumn={sortColumn}
          sortDirection={sortDirection}
          onSort={handleSort}
          onRowClick={handleLeaderboardRowClick}
          isRowClickable={(r) => r.recruiterId !== UNATTRIBUTED_RECRUITER_ID}
          emptyState={
            <EmptyStateV2
              size="sm"
              title="No recruiters found"
              description="No recruiter owns a requisition in this range. Widen the date range or clear a filter."
            />
          }
          mobileCards={{
            titleKey: 'recruiterName',
            primaryKeys: ['hires', 'accept', 'openReqs', 'productivity'],
            disclosureLabel: 'All metrics',
          }}
          pagination={{
            page: leaderboardPageIndex,
            pageSize: LEADERBOARD_PAGE_SIZE,
            totalItems: sortedRecruiters.length,
            onPageChange: setLeaderboardPage,
          }}
        />
        {unknownActivityColumns.length > 0 && (
          <p className="border-t border-border/50 px-4 py-2 text-xs text-muted-foreground" data-testid="leaderboard-unknown-columns">
            Unknown for every recruiter here: {unknownActivityColumns.map(c => `${c.label} (${c.reason})`).join(' · ')}
          </p>
        )}
      </div></AnimatedEntry>

    </div>
  );
}

export default OverviewTabV2;
