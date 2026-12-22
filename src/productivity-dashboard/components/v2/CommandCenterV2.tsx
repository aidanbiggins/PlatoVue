import React, { useMemo, useState, useCallback, useEffect, useRef } from 'react';
import { useDashboard } from '../../hooks/useDashboardContext';
import { useAuth } from '../../../contexts/AuthContext';
import { runPreMortemBatch } from '../../services/preMortemService';
import type { PreMortemResult } from '../../types/preMortemTypes';
import { riskTTFBenchmarks } from '../../services/forecastingService';
import { useForecastingBenchmarks } from '../../hooks/useForecastingBenchmarks';
import { useCommandCenterData } from '../../hooks/useCommandCenterData';
import { useHiresLedger } from '../../hooks/useHiresLedger';
import { defaultPeriodFor, openReqsAtPeriodEnd, openingsOpenedPerPeriod, type HiresPeriod, type HiresPeriodBucket } from '../../services/hiresTrendService';
import { withHireHistory as mergeHireHistory } from '../../services/hiresLedgerService';
import { dataWindowCutoff, dataWindowStart } from '../../services/dataWindowService';
import { buildHiringOutcomes, basisForCandidates } from '../../services/hiringOutcomesService';
import { summarizeForecastEvidence, type RateDimension } from '../../services/expectedHiresService';
import { useSoWhatRegister } from '../../hooks/useSoWhat';
import { trackEvent } from '../../services/analyticsService';
import { BottleneckPanelV2 } from './BottleneckPanelV2';
import { TeamCapacityPanelV2 } from './TeamCapacityPanelV2';
import { PipelineFunnelV2 } from './PipelineFunnelV2';
import { HiresTrendV2 } from './HiresTrendV2';
import { useMemberAccess } from '../../hooks/dashboardContextObject';
import { hasLockedFilters } from '../../services/memberAccessRules';
import { StartsPanelV2 } from './StartsPanelV2';
import { buildStarts } from '../../services/startsService';
import type { AtsSyncStatus } from '../../hooks/useAtsSyncStatus';
import { ExecBriefModal } from './exec-brief/ExecBriefModal';
import { buildWeeklyHiringUpdate, withWeeklyOutreach } from '../../services/weeklyHiringUpdateService';
import { useOutreach, useOutreachSource } from '../../hooks/useOutreach';
import { WEEKLY_OUTREACH_WINDOW, type WeeklyOutreachReport } from '../../services/weeklyOutreachLine';
import { OutreachStripV2, OUTREACH_STRIP_WINDOW, topOfFunnelPack } from './outreach/OutreachStripV2';
import { useWeeklyOutreach, weeklyOutreachEvidence } from './outreach/useWeeklyOutreach';
import { saveActionState, saveActionStateFor } from '../../services/actionQueueService';
import { buildCommandCenterFactPack, evaluateSectionGates, isStaleAction, isUrgentAction } from '../../services/commandCenterService';
import { makeActionableHMFilter, makeActionableRecruiterFilter } from '../../services/enrichment/selectors';
import { buildExecReportFactPack, buildCapacitySummary } from '../../services/execReportService';
import type { CapacityBriefSummary } from '../../services/execReportService';
import { loadWeekDecisions, getCurrentWeekKey } from '../../services/rebalanceDecisionService';
import { generateExecBriefNarration } from '../../services/execBriefNarrationService';
import type { ActionItem } from '../../types/actionTypes';
import type { ExecReportFactPack } from '../../types/execReportTypes';
import type { PageFactPack } from '../../types/soWhatTypes';
import { collectKeyPaths } from '../../services/soWhatScrubber';
import { AlertTriangle, FileText } from 'lucide-react';
import { AnimatedEntry } from './AnimatedEntry';
import { useMetricsReadiness } from '../../hooks/useMetricsReadiness';
import { NoDataPanel } from './NoDataPanel';
import { Badge, Button, Notice } from '../common/controls';
import { CommandCenterSectionHeader } from './CommandCenterSectionHeader';
import { SubViewHeader } from './SubViewHeader';
import { MobileSection } from './MobileSection';
import { revealSection } from '../common/CollapsibleSection';

// Extracted sub-components
import { HealthKPIsSection } from './HealthKPIsSection';
import { OffersOutPanelV2 } from './offers-out/OffersOutPanelV2';
import { useOffersOut } from './offers-out/useOffersOut';
import { HiringRunwayV2, runwayVerdictShort } from './HiringRunwayV2';
import { useEvidence } from './evidence';
import { createCommandCenterEvidence } from '../../services/assistantEvidenceCommandCenter';
import { evidenceLookup, evidenceRowOf, evidenceRowsForIds, evidenceRowsForRefs, evidenceSection, requisitionEvidenceSection } from '../../services/evidenceRows';
import {
  acceptRateEvidence,
  activeCandidateRowsOnReqs,
  daysOpenMeasure,
  hmDecisionWaitSection,
  offersEvidence,
  requisitionEvidence,
  timeToFillEvidence,
  type OutcomeEvidenceContext,
} from '../../services/outcomeEvidence';
import type { EvidenceRow } from '../../types/evidence';
import type { HiringManagerFriction } from '../../types';
import type { Requisition } from '../../types/entities';
import { formatDateRange } from './format';
import { fmtDay, hiredSections, hiresTotalRequest } from './hiresEvidence';
import { OUTLOOK_TITLE, funnelSummaryLine, isStartsUnrecorded } from './commandCenterHelpers';
import { commandCenterHelp, COMMAND_CENTER_PANEL_HELP } from '../../help/pageHelp';
import { ttfTargetDays as configuredTtfTarget } from '../../services/commandCenterService';
import type { RunwayTodayStage } from '../../services/hiringRunwayService';
import { measureHiringRunway, projectHiringRunway, RUNWAY_HORIZON_OPTIONS, type RunwayHorizonWeeks } from '../../services/hiringRunwayService';
import { interviewSittingsForView } from '../../services/screenLoad';
import { commandCenterScopeKey } from '../../services/commandCenterScope';
import { ActionsPanelSection, waitingOn, type ActionPages } from './ActionsPanelSection';
import { CommandCenterAnswer } from './CommandCenterAnswer';
import { AllActionsModal } from './AllActionsModal';
import { recruiterWorkloadEvidenceRequest } from './capacity/workloadEvidence';
import type { RecruiterWorkloadSummary } from '../../types/workloadTypes';
import { useMask } from '../../contexts/DataMaskingContext';
import { ActionDetailModal } from './ActionDetailModal';
import { ActionUndoBar } from './ActionUndoBar';
import { greenhouseApplicationUrl } from '../../services/atsLinks';
import { relatedPages } from './pageMeta';
import { CommandCenterAlso, commandCenterOnThisPage } from './commandCenterSections';
import { ALL_CAPABILITIES } from '../../services/dataCapabilities';

// Props interface
interface CommandCenterV2Props {
  onNavigateToTab?: (tab: string) => void;
  /** Whether this tab is currently visible (false when kept alive but hidden) */
  isActive?: boolean;
  /** The org has an ATS integration (data arrives by sync, not CSV). */
  atsConnected?: boolean;
  /** What the master filters narrow the numbers to, in the filter bar's words; null when nothing does. */
  scopeLabel?: string | null;
  syncStatus?: AtsSyncStatus;
  /** Last data-load error, if the fetch from the server failed. */
  loadError?: string | null;
  onRetry?: () => void;
  retrying?: boolean;
}

export function CommandCenterV2({ onNavigateToTab, isActive = true, atsConnected = false, scopeLabel = null, syncStatus, loadError = null, onRetry, retrying = false }: CommandCenterV2Props) {
  const { state, isAiEnabled, aiConfig, interviewStages, bookedKits, hiringDataStore, dataCapabilities } = useDashboard();
  // What the data cannot measure is not shown (services/dataCapabilities):
  // no interviews, no runway forecast or team capacity; no stage history, no
  // time in stage.
  const capabilities = dataCapabilities ?? ALL_CAPABILITIES;
  const { currentOrg, userRole } = useAuth();
  const isAdmin = userRole === 'admin' || userRole === 'super_admin';
  const { dataStore, overview, hmFriction, filters } = state;
  // One readiness rule for the whole screen: while the metrics/Worker pass is
  // in flight every derived array below is legitimately empty, so panels must
  // pulse rather than assert "no bottlenecks" / "no actions".
  const { computing } = useMetricsReadiness(state);
  // Risk model for the brief's Risks section: without it the brief would
  // assert "no high-risk requisitions" as a fact.
  // Roles are held to the time to fill Forecasting holds them to (the shared
  // benchmarks: every row, no filter, so the date picker never moves a role's
  // risk) and their stage pace to the open roles'. The batch waits for the
  // benchmarks (the shell already runs that pass, in a Worker), so a cold load
  // runs it once, not once without them and again with them; on a refresh the
  // last results stand until the new benchmarks land. If the pass fails, age
  // is not assessed and each role's confidence says so.
  const { benchmarks: forecastingBenchmarks, status: benchmarksStatus } = useForecastingBenchmarks(state);
  const shownPreMortems = useRef<PreMortemResult[] | null>(null);
  const riskTTF = useMemo(
    () => (forecastingBenchmarks ? riskTTFBenchmarks(dataStore.requisitions, forecastingBenchmarks) : null),
    [dataStore.requisitions, forecastingBenchmarks]
  );
  const preMortemResults = useMemo<PreMortemResult[] | null>(() => {
    if (!riskTTF && benchmarksStatus === 'computing') return shownPreMortems.current;
    return runPreMortemBatch(dataStore.requisitions, dataStore.candidates, dataStore.events, [], riskTTF?.byReq ?? new Map(), undefined, undefined, { stageMapping: dataStore.config.stageMapping, fallbackTTF: riskTTF?.fallbackTTF ?? null });
  }, [dataStore.requisitions, dataStore.candidates, dataStore.events, dataStore.config.stageMapping, riskTTF, benchmarksStatus]);
  useEffect(() => { if (preMortemResults) shownPreMortems.current = preMortemResults; }, [preMortemResults]);

  // ── Modal state ────────────────────────────────────────────────

  const [actionUpdateCounter, setActionUpdateCounter] = useState(0);
  const [showAllActions, setShowAllActions] = useState(false);
  // 'P0' when the queue was opened from the alert strip's urgent count.
  const [actionsPriority, setActionsPriority] = useState<'P0' | null>(null);
  const [actionsKind, setActionsKind] = useState<string | null>(null);
  const [actionsStale, setActionsStale] = useState<'live' | 'stale' | null>(null);
  const [actionsOwner, setActionsOwner] = useState<string | null>(null);
  const [actionsRankPeople, setActionsRankPeople] = useState(false);
  /**
   * Opens the action queue on one slice. Every opener goes through here, so
   * each opening starts from exactly the filters it names and none left over
   * from the last.
   */
  const openActionQueue = useCallback((slice: { priority?: 'P0'; kind?: string; stale?: 'live' | 'stale'; owner?: string; rankPeople?: boolean } = {}) => {
    setActionsPriority(slice.priority ?? null);
    setActionsKind(slice.kind ?? null);
    setActionsStale(slice.stale ?? null);
    setActionsOwner(slice.owner ?? null);
    setActionsRankPeople(!!slice.rankPeople);
    setShowAllActions(true);
  }, []);
  const closeActionQueue = useCallback(() => {
    setShowAllActions(false);
    setActionsPriority(null);
    setActionsKind(null);
    setActionsStale(null);
    setActionsOwner(null);
    setActionsRankPeople(false);
  }, []);
  const [selectedAction, setSelectedAction] = useState<ActionItem | null>(null);
  // The action names an application; the Greenhouse link needs the person id
  // from the candidate row. Null for CSV tenants or rows without one.
  const candidateById = useMemo(() => new Map(dataStore.candidates.map(c => [c.candidate_id, c])), [dataStore.candidates]);
  const greenhouseUrlFor = useCallback((applicationId: string) => {
    const c = candidateById.get(applicationId);
    return c ? greenhouseApplicationUrl(c) : null;
  }, [candidateById]);
  const selectedActionGreenhouseUrl = useMemo(
    () => (selectedAction?.application_id ? greenhouseUrlFor(selectedAction.application_id) : null),
    [selectedAction?.application_id, greenhouseUrlFor]
  );
  // The Hires panel's period: the range's own default until the reader picks
  // one, then that pick, remembered per browser. Short ranges open weekly, and
  // a reader who switched to Monthly to read a month's total lost it on every
  // visit (owner, 2026-10-01: "it doesn't show how many people we hired in
  // September").
  const [hiresPeriodChoice, setHiresPeriodChoice] = useState<HiresPeriod | null>(() => {
    try {
      const v = localStorage.getItem('cc-hires-period');
      return v === 'week' || v === 'month' || v === 'quarter' || v === 'year' ? v : null;
    } catch {
      return null;
    }
  });
  const handleHiresPeriodChoice = useCallback((period: HiresPeriod) => {
    setHiresPeriodChoice(period);
    try { localStorage.setItem('cc-hires-period', period); } catch { /* per-browser convenience only */ }
  }, []);
  const [showExecBrief, setShowExecBrief] = useState(false);
  const openBrief = useCallback(() => { setShowExecBrief(true); trackEvent('brief_opened'); }, []);
  const [aiNarrationLoading, setAiNarrationLoading] = useState(false);
  const [aiFallbackReason, setAiFallbackReason] = useState<string | undefined>();
  const [execReportFactPack, setExecReportFactPack] = useState<ExecReportFactPack | null>(null);
  const [capacitySummary, setCapacitySummary] = useState<CapacityBriefSummary | null>(null);

  // Juicebox outreach, from the shared layer: the strip's last four complete
  // weeks, and last week against the weeks before it for the two weekly
  // reports. Demo data shows none: none of it would be real.
  const isDemo = dataStore.importSource === 'demo';
  const stripOutreach = useOutreach(OUTREACH_STRIP_WINDOW);
  const weeklyOutreachSummary = useOutreach(WEEKLY_OUTREACH_WINDOW);
  // When the snapshot was read: a week is final only once read after it ended.
  const outreachRead = useOutreachSource();
  // Each report keyed by what it says: the hiring update follows every change
  // in the facts; the brief only its own block, so a reply landing or a status
  // re-check that changes nothing never rebuilds it (and drops its AI narration).
  const { facts: weeklyOutreach, brief: briefOutreach } = useWeeklyOutreach(weeklyOutreachSummary, outreachRead, { off: isDemo, isAdmin });

  // Every Hires surface on the page reads one account of hiring, built from
  // the tenant's complete hire history (the ledger) merged with the loaded
  // rows. Ledger rows get the same attribution and hire classification the
  // loaded rows had, the same channel filter, then the same req and
  // recruiter scope as everything else. A data refresh reads the ledger
  // again; a failed read can be retried from the panel.
  const hiresLedger = useHiresLedger(currentOrg?.id, dataStore.dataVersion);
  // The loaded rows with every hire on record, before the page's scope.
  // The ledger is read from the server, past the data boundary, so it
  // leaves out review queues the way the loaded rows already do.
  const withHireHistory = useMemo(() => mergeHireHistory({
    ledgerRows: hiresLedger.rows,
    candidates: dataStore.candidates,
    requisitions: dataStore.requisitions,
    users: dataStore.users,
    config: dataStore.config,
    sources: filters.sources,
  }), [hiresLedger.rows, filters.sources, dataStore.candidates, dataStore.requisitions, dataStore.users, dataStore.config]);
  // The hiring update runs its own windows (last complete Monday-to-Sunday
  // week, calendar months), so it takes the dimension filters and ignores the
  // date range. Built only while the modal is open; outreach is attached
  // separately, so a Juicebox sync landing never rebuilds the rest.
  const hiringUpdateBase = useMemo(() => {
    if (!showExecBrief) return null;
    return buildWeeklyHiringUpdate({
      requisitions: dataStore.requisitions,
      candidates: dataStore.candidates,
      events: dataStore.events,
      users: dataStore.users,
      config: dataStore.config,
      filters,
      asOf: new Date(),
      interviewStages,
      bookedKits,
      // Hire counts read every hire on record once the ledger is in; until
      // then (or if it fails) they start where the loaded data window does.
      hireHistory: hiresLedger.status === 'ready' ? withHireHistory ?? dataStore.candidates : null,
      hiresCompleteFrom: hiresLedger.status === 'ready' ? null : dataWindowCutoff(dataStore.config.dataWindowDays),
    });
  }, [showExecBrief, dataStore.requisitions, dataStore.candidates, dataStore.events, dataStore.users, dataStore.config, filters, interviewStages, bookedKits, hiresLedger.status, withHireHistory]);
  const hiringUpdate = useMemo(
    () => (hiringUpdateBase ? withWeeklyOutreach(hiringUpdateBase, weeklyOutreach) : null),
    [hiringUpdateBase, weeklyOutreach]
  );

  // Source data for the hiring update's .xlsx report pack. The pack itself is
  // built on click (it walks every candidate and req), so this hands over the
  // inputs rather than the result. Once the ledger is in, the candidates carry
  // every hire on record, so All Offers lists every accepted offer and the
  // hires pivot counts every week; until then the pack says where the loaded
  // rows start instead of showing the weeks before it as zero.
  const hiringUpdateReportSources = useMemo(() => {
    if (!showExecBrief || state.isLoading) return null;
    const historyReady = hiresLedger.status === 'ready';
    return {
      requisitions: dataStore.requisitions,
      candidates: historyReady ? withHireHistory ?? dataStore.candidates : dataStore.candidates,
      users: dataStore.users,
      filters,
      asOf: new Date(),
      dataWindowStart: dataWindowCutoff(dataStore.config.dataWindowDays),
      hireHistoryComplete: historyReady,
      operationalInventory: { events: dataStore.events, config: dataStore.config, loadedAt: dataStore.lastImportAt || null },
    };
  }, [showExecBrief, state.isLoading, dataStore.requisitions, dataStore.candidates, dataStore.users, dataStore.events, dataStore.config, dataStore.lastImportAt, filters, hiresLedger.status, withHireHistory]);

  // ── Derived data (extracted hook) ────────────────────────────────

  // The store before the source filter: main-thread interview fallbacks
  // classify it (kept per array) and read the view's sittings from it.
  const interviewStore = useMemo(
    () => (hiringDataStore ? { store: hiringDataStore, bookedKits } : undefined),
    [hiringDataStore, bookedKits]
  );
  const {
    datasetId,
    filteredRequisitions,
    filteredReqHealth,
    filteredCandidates,
    reqHealthAssessments,
    activeCandidateIds,
    openOrHoldReqIds,
    openReqsToday,
    looksFinishedReqs,
    openAge,
    scopedHmFriction,
    kpiMetrics,
    unifiedActions,
    openActions,
    paceReport,
    bottlenecks,
    pipelineStages,
    funnelCohortLabel,
    departedOpenReqs,
    expectedHiresResult,
    openReqsCount,
    teamCapacity,
    recruiterDetails,
    workloadAnalysis,
    scopeCandidates,
  } = useCommandCenterData(state, actionUpdateCounter, interviewStore);

  // Offers out: the same offers as the Pending offers tile, with what each is
  // chased with. Under Hires, and first in the answer's attention line.
  const offersOut = useOffersOut(filteredCandidates, expectedHiresResult);
  const openOffersOut = offersOut.open;

  const hiresChartCandidates = useMemo(
    () => (withHireHistory ? scopeCandidates(withHireHistory) : filteredCandidates),
    [withHireHistory, filteredCandidates, scopeCandidates]
  );
  const hiresRequestedPeriod = hiresPeriodChoice ?? defaultPeriodFor(filters.dateRange);
  // Read from the rows: an org load is stamped 'csv' even when Greenhouse
  // synced every row, so the import source never said "offer acceptance".
  const hiresBasis = useMemo(() => basisForCandidates(dataStore.candidates), [dataStore.candidates]);
  const hiringOutcomes = useMemo(() => buildHiringOutcomes({
    candidates: hiresChartCandidates,
    historicalCandidates: dataStore.candidates,
    perOffer: expectedHiresResult.perOffer,
    dateRange: filters.dateRange,
    requestedPeriod: hiresRequestedPeriod,
    basis: hiresBasis,
    ledgerStatus: hiresLedger.status,
    dataWindowStart: dataWindowStart(dataStore.config.dataWindowDays),
  }), [hiresChartCandidates, dataStore.candidates, hiresBasis, expectedHiresResult.perOffer, filters.dateRange, hiresRequestedPeriod, hiresLedger.status, dataStore.config.dataWindowDays]);
  // Starts: the same rows as Hires, by the start date on the accepted offer.
  const starts = useMemo(() => buildStarts({ candidates: hiresChartCandidates, dateRange: filters.dateRange }), [hiresChartCandidates, filters.dateRange]);
  // The requisition each hire filled, for coloring the Hires bars by exempt status or level.
  const requisitionOfHire = useMemo(() => {
    const reqById = new Map(dataStore.requisitions.map(r => [r.req_id, r]));
    const reqOf = new Map(hiresChartCandidates.map(c => [c.candidate_id, c.req_id]));
    return (candidateId: string) => {
      const reqId = reqOf.get(candidateId);
      return reqId ? reqById.get(reqId) : undefined;
    };
  }, [dataStore.requisitions, hiresChartCandidates]);

  // ── Hiring runway: will the screening being done produce the hires needed? ──
  // The horizon is the reader's choice, remembered per browser; 8 weeks until
  // they pick one.
  const [runwayHorizon, setRunwayHorizon] = useState<RunwayHorizonWeeks>(() => {
    try {
      const v = Number(localStorage.getItem('cc-runway-horizon'));
      return (RUNWAY_HORIZON_OPTIONS as readonly number[]).includes(v) ? (v as RunwayHorizonWeeks) : 8;
    } catch {
      return 8;
    }
  });
  const handleRunwayHorizon = useCallback((weeks: RunwayHorizonWeeks) => {
    setRunwayHorizon(weeks);
    try { localStorage.setItem('cc-runway-horizon', String(weeks)); } catch { /* per-browser convenience only */ }
  }, []);
  // The measurement is the expensive part — one pass over every event and
  // candidate, and the interviews held read from the store's classification.
  // The metrics worker measures both the unfiltered dataset and, when a
  // dimension or recruiter filter narrows the reqs, that view (keyed by the
  // filters). In production the main thread never measures while the worker
  // reports: a view the worker has not measured yet shows nothing until it
  // has. Only a run the worker could not do (the main-thread fallback, no
  // worker data at all) measures here.
  const dimensionFiltered = filteredRequisitions.length !== dataStore.requisitions.length;
  const runwayScopeKey = useMemo(() => commandCenterScopeKey(filters), [filters]);
  const runwayMeasurements = useMemo(() => {
    const workerCC = state.ccWorkerData;
    if (!dimensionFiltered && workerCC?.hiringRunway) return workerCC.hiringRunway;
    if (dimensionFiltered && workerCC?.hiringRunwayScoped && workerCC.hiringRunwayScoped.scopeKey === runwayScopeKey) {
      return workerCC.hiringRunwayScoped.measurements;
    }
    if (process.env.NODE_ENV === 'production' && (!state.workerCCDone || workerCC)) return null;
    if (filteredRequisitions.length === 0) return null;
    const reqIds = new Set(filteredRequisitions.map(r => r.req_id));
    const events = dimensionFiltered ? dataStore.events.filter(e => reqIds.has(e.req_id)) : dataStore.events;
    // Screens held come from the store's interview classification (kept per
    // array), narrowed to this view and its reqs: a filtered slice is never
    // classified on its own. Same clock as the trends.
    const asOf = state.weeklyTrendsAsOf ?? new Date();
    const interviews = interviewSittingsForView({
      store: interviewStore?.store ?? dataStore,
      viewCandidates: dataStore.candidates,
      reqIds: dimensionFiltered ? reqIds : undefined,
      config: dataStore.config,
      users: dataStore.users,
      bookedKits: interviewStore?.bookedKits,
      asOf,
    });
    return measureHiringRunway({
      requisitions: filteredRequisitions,
      candidates: filteredCandidates,
      events,
      users: dataStore.users,
      config: dataStore.config,
      now: asOf,
      interviews,
    });
  }, [state.ccWorkerData, state.workerCCDone, state.weeklyTrendsAsOf, dimensionFiltered, runwayScopeKey, filteredRequisitions, filteredCandidates, dataStore, interviewStore]);
  // How past runway forecasts did: the whole organization only, so a filtered view shows none.
  const runwayTrackRecord = !dimensionFiltered ? state.ccWorkerData?.runwayTrackRecord ?? null : null;
  const hiringRunway = useMemo(() => {
    if (!runwayMeasurements) return null;
    const headroom = new Map<string, number | null>();
    if (workloadAnalysis && !workloadAnalysis.blocked) {
      for (const r of workloadAnalysis.recruiterSummaries) headroom.set(r.recruiterId, r.screenLoad?.headroomScreens ?? null);
    }
    return projectHiringRunway(runwayMeasurements, runwayHorizon, headroom);
  }, [runwayMeasurements, workloadAnalysis, runwayHorizon]);

  // ── Navigation handlers ────────────────────────────────────────

  const handleViewHealthDetails = useCallback(() => {
    onNavigateToTab?.('overview');
  }, [onNavigateToTab]);

  // A member an admin fixed filters for does not see panels that list the
  // whole team whatever the filters (member access).
  const memberAccess = useMemberAccess();
  const teamWideHidden = hasLockedFilters(memberAccess?.lockedFilters);
  // Team capacity's utilisation rests on held screens: no interviews, no panel.
  const capacityHidden = teamWideHidden || !capabilities.interviews;

  // The Today view of the funnel: every row opens its people in the shared drawer.
  const { openEvidence } = useEvidence();
  // An action about several people (pace) opens them all, each with the day their wait began.
  const openActionPeople = useCallback((action: ActionItem) => {
    const ids = action.candidate_ids ?? [];
    if (!ids.length) return;
    const lookup = evidenceLookup(dataStore.requisitions, dataStore.users);
    const byId = new Map(dataStore.candidates.map(c => [c.candidate_id, c]));
    const since = new Map((paceReport?.behind ?? []).map(w => [w.candidateId, new Date(w.since)]));
    openEvidence({
      title: action.title,
      description: `${action.req_title ?? ''}${action.req_title ? '. ' : ''}${action.evidence.short_reason}.`,
      sections: [evidenceSection('waiting', 'Waiting', evidenceRowsForIds(ids, byId, lookup, c => since.get(c.candidate_id) ?? null), 'Waiting since')],
    });
    trackEvent('drill_down', { type: 'pace_action' });
  }, [dataStore.requisitions, dataStore.users, dataStore.candidates, paceReport, openEvidence]);
  const todayStages = runwayMeasurements?.inFlight.today ?? null;
  const handleTodayStageClick = useCallback((row: RunwayTodayStage) => {
    const lookup = evidenceLookup(dataStore.requisitions, dataStore.users);
    const byId = new Map(dataStore.candidates.map(c => [c.candidate_id, c]));
    const label = row.stage.replace('HM_SCREEN', 'HM Screen').replace(/^([A-Z])([A-Z]+)$/, (_m, a: string, b: string) => a + b.toLowerCase());
    openEvidence({
      title: `${label} today`,
      description: `${row.active.toLocaleString()} active candidates on open reqs. ` + (row.hireRate === null
        ? 'No cohort hire rate exists for this stage, so no hires are expected from it yet.'
        : `${Math.round(row.hireRate * 100)}% of cohort candidates who reached this stage were hired, so the ${row.inFlight.toLocaleString()} live ones should become about ${(Math.round((row.expectedHires ?? 0) * 10) / 10).toLocaleString()} hires.`),
      sections: [
        evidenceSection('live', 'Live (counted)', evidenceRowsForIds(row.candidateIds, byId, lookup, c => c.current_stage_entered_at), 'In stage since'),
        ...(row.parkedCandidateIds.length ? [evidenceSection('parked', 'Parked 30+ days (not counted)', evidenceRowsForIds(row.parkedCandidateIds, byId, lookup, c => c.current_stage_entered_at), 'In stage since')] : []),
      ],
    });
    trackEvent('drill_down', { type: 'pipeline_today' });
  }, [dataStore.requisitions, dataStore.users, dataStore.candidates, openEvidence]);

  // A bar on the Hires chart: the people hired in that period, and the
  // pending offers expected to land in it. Read from the chart's own rows,
  // which reach back past the data window through the hires ledger.
  const handleHiresPeriodClick = useCallback((bucket: HiresPeriodBucket) => {
    const lookup = evidenceLookup(dataStore.requisitions, dataStore.users);
    const byId = new Map(hiresChartCandidates.map(c => [c.candidate_id, c]));
    const accepted = hiringOutcomes.basis === 'accepted';
    const hired = hiredSections(bucket.hiredIds, byId, lookup, accepted, hiringOutcomes.awaitingStart?.ids ?? null);
    // The reqs the Open reqs line counted for this period: open at its end, or now for the period under way.
    const openAt = bucket.isCurrent ? new Date() : bucket.periodEnd;
    const openReqIds = openReqsAtPeriodEnd(filteredRequisitions, [bucket], openAt).byBucket[0] ?? [];
    // The openings the Openings opened bars counted, by req (a req that added two counts two).
    const openingsHere = openingsOpenedPerPeriod(filteredRequisitions, [bucket]).byBucket[0] ?? [];
    const openingsByReq = new Map<string, Date[]>();
    for (const o of openingsHere) openingsByReq.set(o.reqId, [...(openingsByReq.get(o.reqId) ?? []), o.at]);
    openEvidence({
      title: `Hires · ${bucket.rangeLabel}`,
      description: `${bucket.hires.toLocaleString()} hired${hired.summary}${bucket.pendingOffers > 0 ? ` · ${bucket.pendingOffers} pending ${bucket.pendingOffers === 1 ? 'offer' : 'offers'} ≈ ${bucket.expected.toFixed(1)} expected` : ''}. ` + (bucket.isFuture
        ? 'This period has not started. Only pending offers can land in it.'
        : `Hires are ${hiringOutcomes.basisLabel}. A pending offer is placed in the period its decision is likely to land, at the offer’s own accept probability.`),
      sections: [
        ...hired.sections,
        ...(bucket.pendingOfferIds.length ? [evidenceSection('pending', 'Pending offers expected here (not yet hires)', evidenceRowsForIds(bucket.pendingOfferIds, byId, lookup, c => c.offer_extended_at ?? null), 'Offer extended on')] : []),
        ...(openingsByReq.size ? [requisitionEvidenceSection(
          'openings',
          // The section counts reqs; when a req opened more than one, say how many openings the bar counted.
          openingsHere.length === openingsByReq.size ? 'Openings opened in this period' : `Reqs that opened openings in this period (${openingsHere.length.toLocaleString()} openings)`,
          [...openingsByReq.keys()], lookup, activeCandidateRowsOnReqs([...openingsByReq.keys()], dataStore.candidates, lookup),
          { measureHeader: 'Openings opened', measureOf: (_req, reqId) => {
            const dates = (openingsByReq.get(reqId) ?? []).slice().sort((a, b) => a.getTime() - b.getTime());
            return { value: dates.length, text: `${dates.length} · ${dates.map(fmtDay).join(', ')}` };
          } },
        )] : []),
        ...(openReqIds.length ? [requisitionEvidenceSection(
          'open-reqs',
          bucket.isCurrent ? 'Open reqs now' : 'Open reqs at period end',
          openReqIds, lookup, activeCandidateRowsOnReqs(openReqIds, dataStore.candidates, lookup),
          { measureHeader: 'Days open', measureOf: req => daysOpenMeasure(req, openAt) },
        )] : []),
      ],
    });
    trackEvent('drill_down', { type: 'hires_period' });
  }, [dataStore.requisitions, dataStore.users, dataStore.candidates, filteredRequisitions, hiresChartCandidates, hiringOutcomes.basis, hiringOutcomes.basisLabel, hiringOutcomes.awaitingStart, openEvidence]);

  // The headline number: every hire it counted, in one drawer.
  const handleHiresTotalClick = useCallback(() => {
    openEvidence(hiresTotalRequest(hiringOutcomes, hiresChartCandidates, evidenceLookup(dataStore.requisitions, dataStore.users)));
    trackEvent('drill_down', { type: 'hires_total' });
  }, [dataStore.requisitions, dataStore.users, hiresChartCandidates, hiringOutcomes, openEvidence]);

  // The Forecast Evidence tile: every pending offer, with the history that
  // weighted it. An unestimated offer is listed as such, never as a zero.
  const handleForecastEvidenceClick = useCallback(() => {
    const lookup = evidenceLookup(dataStore.requisitions, dataStore.users);
    const byId = new Map(filteredCandidates.map(c => [c.candidate_id, c]));
    const DIM_LABEL: Record<RateDimension, string> = {
      hm_level: 'this hiring manager at this level', hm: 'this hiring manager', function_level: 'this role at this level', function: 'this role',
      recruiter: 'this recruiter', region: 'this region', overall: 'the whole org', none: 'no qualifying history',
    };
    const refs = (dims: RateDimension[]) => expectedHiresResult.perOffer
      .filter(p => dims.includes(p.dimension))
      .map(p => ({ candidateId: p.candidateId, at: byId.get(p.candidateId)?.offer_extended_at ?? null, reason: p.dimension === 'none' ? DIM_LABEL.none : `${Math.round(p.rate * 100)}% from ${p.sampleSize} decided offers, ${DIM_LABEL[p.dimension]}` }));
    // Each offer's own accept probability, so the column adds up to the
    // Expected hires tile. An unestimated offer carries no figure (null sorts last).
    const rateById = new Map(expectedHiresResult.perOffer.map(p => [p.candidateId, p]));
    const section = (key: string, label: string, dims: RateDimension[]) => {
      const rows = evidenceRowsForRefs(refs(dims), byId, lookup).map(row => {
        const p = rateById.get(row.candidateId);
        if (!p) return row;
        return {
          ...row,
          measure: p.dimension === 'none'
            ? { value: null, text: 'Unestimated' }
            : { value: p.rate, text: `${Math.round(p.rate * 100)}%` },
        };
      });
      return rows.length ? [{ ...evidenceSection(key, label, rows, 'Offer extended on'), measureHeader: 'Accept probability' }] : [];
    };
    const evidence = summarizeForecastEvidence(expectedHiresResult);
    openEvidence({
      title: 'Forecast evidence',
      description: `${evidence.scored} of ${evidence.pending} pending offers scored · ${evidence.overallSampleSize.toLocaleString()} decided offers behind the org-wide rate. `
        + 'Each pending offer is weighted by the accept rate of the most specific history with at least five decided offers: this hiring manager at this level, the hiring manager, the role at this level, the role, the recruiter, the region, then the whole org. Offers whose application closed without a decision are in no rate. An offer with no qualifying history is unestimated and adds nothing to Expected Hires. '
        + `The Accept probability column adds up to Expected from offers (${expectedHiresResult.expectedHires.toFixed(1)}); unestimated offers add nothing.`,
      sections: [
        ...section('specific', 'Scored on hiring manager, role or recruiter history', ['hm_level', 'hm', 'function_level', 'function', 'recruiter']),
        ...section('general', 'Scored on the region or org-wide rate', ['region', 'overall']),
        ...section('none', 'Unestimated: no qualifying history', ['none']),
      ],
    });
    trackEvent('drill_down', { type: 'forecast_evidence' });
  }, [dataStore.requisitions, dataStore.users, filteredCandidates, expectedHiresResult, openEvidence]);

  // The funnel's bars: the applied cohort's candidates who reached the stage
  // or went past it, the very ids the bar counted.
  const handlePipelineStageClick = useCallback((stageName: string, count: number) => {
    const stage = pipelineStages.find(s => s.name === stageName);
    const lookup = evidenceLookup(dataStore.requisitions, dataStore.users);
    openEvidence({
      title: `${stageName} · reached or later`,
      subtitle: 'Pipeline funnel',
      description: `${count.toLocaleString()} candidates who applied ${funnelCohortLabel.split(' · ')[0].replace(/^Applied /, '')} and reached ${stageName} or a later stage. The stage column is where each one is now.`,
      sections: [evidenceSection('reached', `Reached ${stageName}`, evidenceRowsForIds(stage?.candidateIds ?? [], candidateById, lookup, c => c.applied_at ?? null), 'Applied on', 'source')],
    });
    trackEvent('drill_down', { type: 'pipeline_stage' });
  }, [pipelineStages, dataStore.requisitions, dataStore.users, candidateById, funnelCohortLabel, openEvidence]);

  // Pending Offers (and the Expected Hires built on them) open the offers
  // still waiting on a candidate, with what they are chased with: the role
  // and its owners, when it opened, the proposed start, the expiry, who is
  // behind on the role and what an acceptance does to its openings.
  // The open reqs that look finished (every opening hired, or quiet a long time): close them in the ATS.
  const openLooksFinished = useCallback(() => {
    openEvidence(requisitionEvidence({
      title: 'Open reqs that look finished',
      subtitle: 'Outlook',
      description: `${looksFinishedReqs.length.toLocaleString()} of the ${openReqsCount.toLocaleString()} open reqs look finished: every opening hired, or no activity for a long time. They still count as open, and their openings as needed, until they are closed in the ATS.`,
      label: 'Open reqs that look finished',
      reqIds: looksFinishedReqs.map(r => r.req_id),
      candidates: dataStore.candidates,
      lookup: evidenceLookup(dataStore.requisitions, dataStore.users),
      measureHeader: 'Days open',
      measureOf: req => daysOpenMeasure(req),
    }));
    trackEvent('drill_down', { type: 'looks_finished' });
  }, [looksFinishedReqs, openReqsCount, dataStore.candidates, dataStore.requisitions, dataStore.users, openEvidence]);

  const handleForecastClick = useCallback((type: 'offers' | 'openReqs') => {
    if (type !== 'offers') {
      // Open Reqs: the reqs open today (isOpenReq), oldest first, with the
      // candidates still in play on each.
      openEvidence(requisitionEvidence({
        title: 'Open reqs',
        subtitle: 'Command Center',
        description: `The ${openReqsCount.toLocaleString()} requisitions open in the ATS today in the current filters, with the days each has been open and the candidates still in play on it.`
          + (looksFinishedReqs.length > 0 ? ` ${looksFinishedReqs.length.toLocaleString()} of them look finished (every opening hired, or no activity for a long time): close them in the ATS.` : ''),
        label: 'Open reqs',
        reqIds: openReqsToday.map(r => r.req_id),
        candidates: dataStore.candidates,
        lookup: evidenceLookup(dataStore.requisitions, dataStore.users),
        measureHeader: 'Days open',
        measureOf: req => daysOpenMeasure(req),
      }));
      trackEvent('drill_down', { type: 'open_reqs' });
      return;
    }
    openOffersOut();
  }, [openOffersOut, dataStore.candidates, dataStore.requisitions, dataStore.users, openEvidence, openReqsCount, openReqsToday, looksFinishedReqs.length]);

  // The Offers page: every offer's terms and outcomes, led by the offers still out.
  const handleViewOffers = useCallback(() => {
    onNavigateToTab?.('offers');
  }, [onNavigateToTab]);

  const handleViewCapacityPlanning = useCallback(() => {
    onNavigateToTab?.('capacity');
  }, [onNavigateToTab]);

  // ── KPI & risk click handlers ──────────────────────────────────
  // Every Health tile and bottleneck row opens the shared evidence drawer
  // over the ids its number was counted from: the overview's outcome ids,
  // the req-health split, the open-req age, the hiring managers' waits.

  const outcomeCtx = useMemo<OutcomeEvidenceContext>(() => ({
    candidateById,
    lookup: evidenceLookup(dataStore.requisitions, dataStore.users),
    rangeLabel: formatDateRange(filters.dateRange.startDate, filters.dateRange.endDate),
    scope: 'the current filters',
    subtitle: 'Command Center',
  }), [candidateById, dataStore.requisitions, dataStore.users, filters.dateRange.startDate, filters.dateRange.endDate]);

  // Stalled and zombie reqs list the days since their last activity, read
  // from the same assessment that put them in the count.
  const reqHealthById = useMemo(() => new Map(reqHealthAssessments.map(a => [a.reqId, a])), [reqHealthAssessments]);
  const daysQuiet = useCallback((_req: Requisition | undefined, reqId: string) => {
    const days = reqHealthById.get(reqId)?.daysSinceLastActivity ?? null;
    return days === null ? { value: null, text: 'None recorded' } : { value: days, text: `${days.toLocaleString()} ${days === 1 ? 'day' : 'days'}` };
  }, [reqHealthById]);

  const openStalledReqs = useCallback(() => {
    openEvidence(requisitionEvidence({
      title: 'Stalled reqs',
      subtitle: 'Command Center',
      description: 'Open requisitions in the current filters with no candidate activity for 14 to 30 days, with the days since their last activity and the candidates still in play on them. Restart sourcing on each, or close it before it becomes a zombie.',
      label: 'Stalled reqs',
      reqIds: filteredReqHealth.stalledReqs.map(r => r.req_id),
      candidates: dataStore.candidates,
      lookup: outcomeCtx.lookup,
      measureHeader: 'Days since activity',
      measureOf: daysQuiet,
    }));
  }, [filteredReqHealth.stalledReqs, dataStore.candidates, outcomeCtx.lookup, daysQuiet, openEvidence]);

  const openZombieReqs = useCallback(() => {
    openEvidence(requisitionEvidence({
      title: 'Zombie reqs',
      subtitle: 'Command Center',
      description: 'Open requisitions in the current filters with no candidate activity for 30 days or more, with the days since their last activity and the candidates still in play on them. Close each in Greenhouse, or ask its hiring manager if the role is still open.',
      label: 'Zombie reqs',
      reqIds: filteredReqHealth.zombieReqs.map(r => r.req_id),
      candidates: dataStore.candidates,
      lookup: outcomeCtx.lookup,
      measureHeader: 'Days since activity',
      measureOf: daysQuiet,
    }));
  }, [filteredReqHealth.zombieReqs, dataStore.candidates, outcomeCtx.lookup, daysQuiet, openEvidence]);

  // A hiring manager's feedback waits: the interviews their median is taken over.
  const feedbackWaitRows = useCallback((hms: HiringManagerFriction[]): EvidenceRow[] => hms.flatMap(hm =>
    hm.evidence.feedbackWaits.flatMap(w => {
      const c = candidateById.get(w.candidateId);
      if (!c) return [];
      const days = Math.round((w.hours / 24) * 10) / 10;
      return [{ ...evidenceRowOf(c, outcomeCtx.lookup, { at: w.endedAt ?? w.startedAt }), measure: { value: w.hours, text: `${days.toLocaleString()} ${days === 1 ? 'day' : 'days'}` } }];
    })), [candidateById, outcomeCtx.lookup]);

  const openHmLatency = useCallback(() => {
    if (overview?.medianHMDecisionLatency != null) {
      const waits = overview.hmDecisionWaits;
      openEvidence({
        title: 'HM latency',
        subtitle: 'Command Center',
        description: `Candidates whose last interview fell in ${outcomeCtx.rangeLabel}, with the wait from that interview to the first offer or rejection after it. The tile is the median wait.`,
        sections: waits ? [hmDecisionWaitSection(waits, outcomeCtx)] : [],
        ...(waits ? {} : { note: 'The rows behind this number were not kept with it. Reload the page to work them out again.' }),
      });
      return;
    }
    // No decision wait was measured, so the tile averages each hiring
    // manager's median feedback time instead (mapOverviewToKPIs).
    const withMedian = (hmFriction ?? []).filter(hm => hm.feedbackLatencyMedian !== null);
    openEvidence({
      title: 'HM latency',
      subtitle: 'Command Center',
      description: `No decision after a last interview was measured, so the tile averages the median feedback wait of the ${withMedian.length.toLocaleString()} hiring managers who have one. These are the interview-to-scorecard waits behind those medians.`,
      sections: [{ ...evidenceSection('feedback', 'Feedback waits', feedbackWaitRows(withMedian), 'Scorecard on'), measureHeader: 'Wait' }],
    });
  }, [overview?.hmDecisionWaits, overview?.medianHMDecisionLatency, hmFriction, outcomeCtx, feedbackWaitRows, openEvidence]);

  const openDaysOpen = useCallback(() => {
    const lookup = outcomeCtx.lookup;
    const inPlay = activeCandidateRowsOnReqs(openReqsToday.map(r => r.req_id), dataStore.candidates, lookup);
    openEvidence({
      title: 'Median days open',
      subtitle: 'Command Center',
      description: `The ${openAge.measured.toLocaleString()} requisitions open today with an opening date, by days since it, and the candidates still in play on them. The tile is the median.`,
      sections: [
        requisitionEvidenceSection('open', 'Open reqs', openAge.measuredReqIds, lookup, inPlay, { measureHeader: 'Days open', measureOf: req => daysOpenMeasure(req) }),
        ...(openAge.noOpenDateReqIds.length > 0 ? [requisitionEvidenceSection('no-open-date', 'No opening date (not in the median)', openAge.noOpenDateReqIds, lookup, inPlay)] : []),
      ],
    });
  }, [outcomeCtx.lookup, openReqsToday, openAge, dataStore.candidates, openEvidence]);

  const openPipelineRatio = useCallback(() => {
    const lookup = outcomeCtx.lookup;
    openEvidence({
      title: 'Pipeline ratio',
      subtitle: 'Command Center',
      description: `${activeCandidateIds.length.toLocaleString()} active candidates against ${openOrHoldReqIds.length.toLocaleString()} open requisitions in the current filters.`,
      sections: [
        evidenceSection('active', 'Active candidates', evidenceRowsForIds(activeCandidateIds, candidateById, lookup, c => c.current_stage_entered_at ?? null), 'In stage since', 'reqSummary'),
        requisitionEvidenceSection('reqs', 'Open or on-hold reqs', openOrHoldReqIds, lookup, activeCandidateRowsOnReqs(openOrHoldReqIds, dataStore.candidates, lookup)),
      ],
      note: 'The active candidates are counted across every loaded requisition, not only the ones in the current filters.',
    });
  }, [outcomeCtx.lookup, activeCandidateIds, openOrHoldReqIds, candidateById, dataStore.candidates, openEvidence]);

  // Team capacity: a recruiter line, or the headline, opens the active
  // candidates on the reqs the capacity model prices for them. Only when the
  // hours model ran; without it the panel has no workload numbers.
  const { mask } = useMask();
  const capacitySummaries = useMemo((): RecruiterWorkloadSummary[] | null => {
    if (!workloadAnalysis || workloadAnalysis.blocked) return null;
    const listed = new Set(recruiterDetails.map((r: { recruiterId: string }) => r.recruiterId));
    return (workloadAnalysis.recruiterSummaries as RecruiterWorkloadSummary[]).filter(r => listed.has(r.recruiterId));
  }, [workloadAnalysis, recruiterDetails]);

  const openRecruiterWorkload = useCallback((recruiterId: string) => {
    const summary = capacitySummaries?.find(r => r.recruiterId === recruiterId);
    if (!summary) return;
    const name = mask(summary.recruiterName, 'name');
    openEvidence({
      ...recruiterWorkloadEvidenceRequest(
        `Workload · ${name}`,
        `Active candidates on the ${summary.reqCount} open ${summary.reqCount === 1 ? 'req' : 'reqs'} the capacity model prices for ${name}; their hours make up ${Math.round(summary.totalHours).toLocaleString()} of ${Math.round(summary.capacityHours).toLocaleString()} hours a week.`,
        [summary],
        candidateById,
        outcomeCtx.lookup,
      ),
      subtitle: 'Team capacity',
    });
  }, [capacitySummaries, mask, candidateById, outcomeCtx.lookup, openEvidence]);

  const openTeamWorkload = useCallback(() => {
    if (!capacitySummaries) return;
    // The hours as the panel's headline prints them: its teams' totals.
    const demand = teamCapacity.reduce((sum, t) => sum + (t.usedCapacity || 0), 0);
    const capacity = teamCapacity.reduce((sum, t) => sum + (t.totalCapacity || 0), 0);
    const reqs = capacitySummaries.reduce((sum, r) => sum + r.reqCount, 0);
    openEvidence({
      ...recruiterWorkloadEvidenceRequest(
        'Team capacity',
        `Active candidates on the ${reqs.toLocaleString()} open reqs the capacity model prices for the ${capacitySummaries.length} active recruiters; their hours make up ${Math.round(demand).toLocaleString()} of ${Math.round(capacity).toLocaleString()} hours a week.`,
        capacitySummaries,
        candidateById,
        outcomeCtx.lookup,
      ),
      subtitle: 'Command Center',
    });
  }, [capacitySummaries, teamCapacity, candidateById, outcomeCtx.lookup, openEvidence]);

  const handleKpiClick = useCallback((kpiId: string) => {
    const ids = overview?.outcomeIds;
    switch (kpiId) {
      case 'ttf': openEvidence(timeToFillEvidence(ids, outcomeCtx, 'Median time to fill (TTF)')); break;
      case 'days-open': openDaysOpen(); break;
      case 'offers': openEvidence(offersEvidence(ids, outcomeCtx, 'Offers made')); break;
      case 'accept-rate': openEvidence(acceptRateEvidence(ids, outcomeCtx)); break;
      case 'stalled': openStalledReqs(); break;
      case 'hm-latency': openHmLatency(); break;
      case 'pipeline-ratio': openPipelineRatio(); break;
      default: return;
    }
    trackEvent('drill_down', { type: `kpi_${kpiId}` });
  }, [overview?.outcomeIds, outcomeCtx, openDaysOpen, openStalledReqs, openHmLatency, openPipelineRatio, openEvidence]);

  const handleRiskClick = useCallback((riskId: string) => {
    if (riskId === 'stalled-reqs') {
      openStalledReqs();
    } else if (riskId === 'zombie-reqs') {
      openZombieReqs();
    } else if (riskId === 'ttf-slow') {
      openEvidence(timeToFillEvidence(overview?.outcomeIds, outcomeCtx, 'Time to fill'));
    } else if (riskId === 'accept-rate-low') {
      openEvidence(acceptRateEvidence(overview?.outcomeIds, outcomeCtx));
    } else if (riskId.startsWith('hm-slow-')) {
      // The row is one hiring manager's median feedback time: open their waits.
      const hmId = bottlenecks.find(b => b.id === riskId)?.hmId;
      const hm = scopedHmFriction.find(f => f.hmId === hmId);
      if (!hm) return;
      openEvidence({
        title: hm.hmName || 'Unknown hiring manager',
        subtitle: 'Bottlenecks',
        description: `Interview-to-scorecard waits on ${hm.hmName || 'this hiring manager'}'s interviews. The row is their median.`,
        sections: [{ ...evidenceSection('feedback', 'Feedback waits', feedbackWaitRows([hm]), 'Scorecard on'), measureHeader: 'Wait' }],
      });
    } else {
      return;
    }
    trackEvent('drill_down', { type: `risk_${riskId}` });
  }, [openStalledReqs, openZombieReqs, overview?.outcomeIds, outcomeCtx, bottlenecks, scopedHmFriction, feedbackWaitRows, openEvidence]);

  // ── Action handlers ──────────────────────────────────────────────

  // The action last marked done, while it can still be undone (ActionUndoBar),
  // and whether it was done from its own view (Undo goes back to it there).
  const [undoable, setUndoable] = useState<{ action: ActionItem; fromDetail: boolean } | null>(null);
  const undoableAction = undoable?.action ?? null;
  React.useEffect(() => { setUndoable(null); }, [datasetId]);
  // Mark done and Undo save to the member's account (actionStateStore), so a
  // done action stays done after sign-out, a sync, or on another device.
  const handleMarkActionDone = useCallback((actionId: string) => {
    const action = openActions.find(a => a.action_id === actionId);
    if (action) saveActionStateFor(datasetId, action, 'DONE');
    else saveActionState(datasetId, actionId, 'DONE');
    setActionUpdateCounter(c => c + 1);
    setUndoable(action ? { action, fromDetail: false } : null);
  }, [datasetId, openActions]);

  // Back / Next walk the same list the queue shows. Mark as Done moves on to
  // the next action instead of closing, so a queue can be worked in one pass.
  // Opened from the Action queue sheet, the list is the one on screen there
  // (filtered, grouped by owner); opened from the panel, the ranked queue.
  const [actionNavIds, setActionNavIds] = useState<string[] | null>(null);
  const actionNavList = useMemo(() => {
    if (!actionNavIds) return openActions;
    const byId = new Map(openActions.map(a => [a.action_id, a]));
    return actionNavIds.map(id => byId.get(id)).filter((a): a is ActionItem => !!a);
  }, [actionNavIds, openActions]);
  // Who the actions wait on: people only, by the people-list rule (no
  // placeholder, team or departed owner), most urgent first.
  const waitingPeople = useMemo(() => {
    const hmOk = makeActionableHMFilter(dataStore.users);
    const recruiterOk = makeActionableRecruiterFilter(dataStore.users);
    return waitingOn(openActions, a => (a.owner_type === 'HIRING_MANAGER' ? hmOk(a.owner_id) : recruiterOk(a.owner_id)));
  }, [openActions, dataStore.users]);
  // An action's owner and role link to their pages when the loaded data has
  // them, as those pages decide "not found": a person any user row or
  // requisition carries, a requisition by id. Team owners ("HM Team") have none.
  const actionPages = useMemo<ActionPages>(() => {
    const people = new Set(dataStore.users.map(user => user.user_id));
    const roles = new Set<string>();
    for (const req of dataStore.requisitions) {
      roles.add(req.req_id);
      if (req.recruiter_id) people.add(req.recruiter_id);
      if (req.hiring_manager_id) people.add(req.hiring_manager_id);
    }
    return { person: id => people.has(id), role: reqId => roles.has(reqId) };
  }, [dataStore.users, dataStore.requisitions]);
  const selectActionFromPanel = useCallback((action: ActionItem) => {
    setActionNavIds(null);
    setSelectedAction(action);
  }, []);
  const selectActionFromSheet = useCallback((action: ActionItem, shownOrder: ActionItem[]) => {
    setActionNavIds(shownOrder.map(a => a.action_id));
    setSelectedAction(action);
  }, []);
  const selectedActionIndex = useMemo(
    () => (selectedAction ? actionNavList.findIndex(a => a.action_id === selectedAction.action_id) : -1),
    [selectedAction, actionNavList]
  );
  const actionPosition = selectedActionIndex >= 0 ? { index: selectedActionIndex, total: actionNavList.length } : undefined;
  const goToAction = useCallback((index: number) => {
    const next = actionNavList[index];
    if (next) setSelectedAction(next);
  }, [actionNavList]);
  const handleMarkSelectedActionDone = useCallback(() => {
    if (selectedAction) {
      saveActionStateFor(datasetId, selectedAction, 'DONE');
      setActionUpdateCounter(c => c + 1);
      setUndoable({ action: selectedAction, fromDetail: true });
      const next = selectedActionIndex >= 0 ? actionNavList[selectedActionIndex + 1] : undefined;
      setSelectedAction(next ?? null);
    }
  }, [datasetId, selectedAction, selectedActionIndex, actionNavList]);

  // Undo puts the action back where it was. Undone from the action's own view,
  // which had moved on to the next action, it goes back to the one undone.
  const handleUndoActionDone = useCallback(() => {
    if (!undoable) return;
    saveActionStateFor(datasetId, undoable.action, 'OPEN');
    setActionUpdateCounter(c => c + 1);
    if (undoable.fromDetail) setSelectedAction(current => (current ? undoable.action : current));
    setUndoable(null);
  }, [datasetId, undoable]);

  // ── "So what?" copilot fact pack ───────────────────────────────

  const soWhatCcPack = useMemo(() => {
    // The Risks wait for the risk model, so the pack never says "no high-risk roles" before it has looked.
    if (!overview || !preMortemResults) return null;
    return buildCommandCenterFactPack({
      requisitions: dataStore.requisitions,
      candidates: dataStore.candidates,
      events: dataStore.events,
      users: dataStore.users,
      overview,
      hmFriction: hmFriction || [],
      actions: unifiedActions,
      preMortems: preMortemResults,
      filters,
      config: dataStore.config,
      coverage: dataStore.coverageMetrics,
    });
  }, [dataStore, overview, hmFriction, unifiedActions, filters, preMortemResults]);
  // The strip's numbers ride beside the page's own, labelled as Juicebox
  // counts; the exec brief's pack (buildCommandCenterFactPack) never carries them.
  const topOfFunnelJson = isDemo ? 'null' : JSON.stringify(topOfFunnelPack(stripOutreach, outreachRead));
  const topOfFunnel = useMemo<Record<string, unknown> | null>(() => JSON.parse(topOfFunnelJson), [topOfFunnelJson]);
  const soWhatFactPack = useMemo<PageFactPack | null>(() => {
    const ccPack = soWhatCcPack;
    if (!ccPack) return null;
    const data = topOfFunnel ? { ...ccPack, top_of_funnel: topOfFunnel } : ccPack;
    return {
      page_id: 'command-center',
      page_label: 'Command Center',
      generated_at: new Date().toISOString(),
      data,
      valid_key_paths: collectKeyPaths(data),
      filter_context: {
        recruiters: filters.recruiterIds,
        functions: filters.functions,
      },
      data_quality: ccPack.meta.confidence === 'HIGH' ? 'HIGH' : ccPack.meta.confidence === 'MED' ? 'MEDIUM' : 'LOW',
      sample_sizes: {
        requisitions: dataStore.requisitions.length,
        candidates: dataStore.candidates.length,
      },
    };
  }, [soWhatCcPack, topOfFunnel, filters, dataStore.requisitions.length, dataStore.candidates.length]);
  // The scoreboard rows in an answer open what the Health tiles open: the
  // overview's own outcome ids, through the same drawer builders.
  const soWhatEvidence = useMemo(
    () => (soWhatFactPack
      ? createCommandCenterEvidence({ data: soWhatFactPack.data, outcomeIds: overview?.outcomeIds, ctx: outcomeCtx })
      : null),
    [soWhatFactPack, overview?.outcomeIds, outcomeCtx],
  );
  useSoWhatRegister(soWhatFactPack, isActive, soWhatEvidence);

  // ── Exec brief ─────────────────────────────────────────────────

  React.useEffect(() => {
    if (!showExecBrief) {
      setExecReportFactPack(null);
      setCapacitySummary(null);
      setAiFallbackReason(undefined);
      return;
    }
    // The brief's Risks wait for the risk model (a few seconds on a cold load), as the page's other panels wait for theirs.
    if (!preMortemResults) return;

    const sectionGates = evaluateSectionGates(dataStore.coverageMetrics);
    const commandCenterPack = buildCommandCenterFactPack({
      requisitions: dataStore.requisitions,
      candidates: dataStore.candidates,
      events: dataStore.events,
      users: dataStore.users,
      overview,
      hmFriction: hmFriction || [],
      actions: unifiedActions,
      preMortems: preMortemResults,
      filters,
      config: dataStore.config,
      coverage: dataStore.coverageMetrics,
    });

    setExecReportFactPack(buildExecReportFactPack({
      commandCenterPack,
      sectionGates,
      coverage: dataStore.coverageMetrics ?? null,
      orgName: currentOrg?.name ?? '',
      orgId: currentOrg?.id ?? '',
      dateRange: filters.dateRange,
      // The same count the Hires panel shows: ledger-backed, scope-filtered.
      hiresInWindow: hiringOutcomes.total,
      // Last week's Juicebox outreach as the brief carries it: a line under What changed.
      outreach: briefOutreach,
    }));

    // Load capacity decisions for the brief
    const weekKey = getCurrentWeekKey();
    const ccDecisions = loadWeekDecisions(datasetId, weekKey);
    setCapacitySummary(buildCapacitySummary(ccDecisions, weekKey));
  }, [showExecBrief, dataStore, overview, hmFriction, unifiedActions, filters, datasetId, preMortemResults, currentOrg?.id, currentOrg?.name, hiringOutcomes.total, briefOutreach]);

  // The Juicebox rows behind a report's outreach line: last week's, one
  // section per number the line says.
  const weeklyOutreachShown = weeklyOutreach?.state === 'ok';
  const handleOutreachEvidence = useCallback((report: WeeklyOutreachReport) => {
    const request = weeklyOutreachEvidence(weeklyOutreachSummary, weeklyOutreach, report);
    if (request) openEvidence(request);
  }, [weeklyOutreach, weeklyOutreachSummary, openEvidence]);

  const handleRequestAINarration = useCallback(async () => {
    if (!execReportFactPack || !aiConfig) return;
    setAiNarrationLoading(true);
    setAiFallbackReason(undefined);
    try {
      const result = await generateExecBriefNarration(execReportFactPack, aiConfig);
      if (result.narration) {
        const { narration } = result;
        setExecReportFactPack(prev => prev ? { ...prev, ai_narration: narration } : prev);
      } else {
        // The service says which of four things happened; the badge repeats it.
        setAiFallbackReason(result.reason);
      }
    } catch (err) {
      console.error('[ExecBrief] AI narration error:', err);
      setAiFallbackReason('Request failed');
    } finally {
      setAiNarrationLoading(false);
    }
  }, [execReportFactPack, aiConfig]);

  const handleOpenCapacity = useCallback(() => {
    setShowExecBrief(false);
    onNavigateToTab?.('capacity');
  }, [onNavigateToTab]);

  // ── Empty state ────────────────────────────────────────────────

  if (dataStore.requisitions.length === 0) {
    return <NoDataPanel loadError={loadError} atsConnected={atsConnected} syncStatus={syncStatus} onRetry={onRetry} retrying={retrying} loadedAt={dataStore.lastImportAt} freshness={state.freshness} onOpenGreenhouse={() => onNavigateToTab?.('greenhouse-integration')} />;
  }

  const actionCount = openActions.length;
  const criticalBottleneckCount = bottlenecks.filter(b => b.severity === 'bad').length;
  // Urgent means live: a P0 a month overdue is cleanup, named apart (owner decision 2026-10-22).
  const p0Count = openActions.filter(isUrgentAction).length;
  const staleP0Count = openActions.filter(a => a.priority === 'P0' && isStaleAction(a)).length;

  // One line per folded section, so the collapsed state on a phone still
  // reports something. Every number here is already on screen when the
  // section is open — none of it is a new metric.
  // `utilization` is a ratio here (1 = 100%), the same value the panel
  // multiplies by 100 to draw its bars.
  const overCapacityCount = recruiterDetails.filter(
    (r: { utilization: number }) => r.utilization > 1
  ).length;
  // The runway verdict rides along, so a folded Outlook still says whether
  // the pipeline is enough (the card's own gap and horizon).
  const runwayShort = runwayVerdictShort(hiringRunway);
  // Outlook holds the runway and the outreach lines; with neither (no
  // interviews in the data, Juicebox not connected) it is not shown at all.
  const outreachKind = stripOutreach?.status?.kind;
  // Still loading counts as not shown, so an org without Juicebox never sees the section flash in and out.
  const outreachShown = !isDemo && outreachKind !== undefined && outreachKind !== 'loading' && outreachKind !== 'unavailable' && outreachKind !== 'not_connected';
  const outlookShown = capabilities.interviews || outreachShown;
  const outlookSummary = runwayShort ? `Runway ${runwayShort}` : capabilities.interviews ? 'Hiring runway' : 'Top of funnel';
  // Offers out, folded: how many, how many lapsed, the hires they are worth,
  // and who is at Offer with nothing sent yet.
  const offersOutCount = offersOut.pending.length;
  const preparingCount = offersOut.preparing.length;
  const preparingPart = preparingCount > 0 ? `${preparingCount.toLocaleString()} at Offer, not sent` : null;
  const offersOutSummary = offersOutCount === 0
    ? (preparingPart ? `None out · ${preparingPart}` : 'No offers waiting on a candidate')
    : [
      `${offersOutCount.toLocaleString()} out`,
      offersOut.lapsed.length > 0 ? `${offersOut.lapsed.length.toLocaleString()} lapsed` : null,
      `${expectedHiresResult.expectedHires.toFixed(1)} expected`,
      preparingPart,
    ].filter(Boolean).join(' · ');
  // The funnel's folded line carries its headline numbers (first stage →
  // last stage, overall conversion as the card prints it), not the method
  // caption: a date range beside "Actions · 33 open" read as an empty section.
  const funnelSummary = funnelSummaryLine(pipelineStages) ?? funnelCohortLabel;
  // The page's help names the same TTF target the Health tile grades against.
  // A plain call, not a hook: this runs after the page's early returns.
  // Its "On this page" lists the sections this reader has, so a long page is
  // mapped without a line of its own above the answer.
  const helpContent = {
    ...commandCenterHelp(configuredTtfTarget(dataStore.config)),
    onThisPage: commandCenterOnThisPage(kpiMetrics.map(m => m.id ?? ''), [...(teamWideHidden ? ['Team capacity'] : []), ...(outlookShown ? [] : [OUTLOOK_TITLE])]),
    also: (close: () => void) => <CommandCenterAlso onNavigate={close} />,
  };
  // The Starts panel has nothing to show when no accepted offer in scope
  // carries a start date; a card-sized empty state between Hires and the
  // Outlook said so at 271px. One line says it instead, and the full panel
  // returns the moment a start date is recorded.
  const startsUnrecorded = isStartsUnrecorded(starts, computing, hiresLedger.status);
  const capacitySummaryLine = recruiterDetails.length > 0
    ? `${recruiterDetails.length} recruiters · ${overCapacityCount} over capacity`
    : undefined;

  // ── Render ─────────────────────────────────────────────────────

  return (
    <div className="max-w-[1600px] mx-auto">
      <SubViewHeader
        title="Command Center"
        related={relatedPages('group:command-center')}
        question="What needs attention this week, and is hiring on pace?"
        helpContent={helpContent}
        // The page's one main action on a laptop. A weekly brief is not what a
        // phone visit is for, so there it is the first item in the ⋯ menu
        // rather than a row of its own above the answer.
        actions={
          <Button
            variant="primary"
            icon={FileText}
            aria-label="Generate brief"
            onClick={openBrief}
            // Opened before the risk model has run (a cold load's first seconds): the brief opens when its Risks are ready.
            loading={showExecBrief && !execReportFactPack}
          >
            Generate brief
          </Button>
        }
        phoneActions={null}
        moreItems={[{ key: 'brief', label: 'Generate brief', icon: <FileText className="h-4 w-4" aria-hidden="true" />, onSelect: openBrief }]}
      />

      {/* No "every number opens its rows" banner: a tile that does carries a
          chevron and lights its border on hover (KPICardV2). */}

      <div>
        {/* Hires lead. What is urgent right now sits above them in one line,
            so the outcome is first without the problems being buried. */}
        <CommandCenterAnswer
          runway={hiringRunway}
          record={runwayTrackRecord?.byHorizon[runwayHorizon] ?? null}
          onOpenOpenings={() => handleForecastClick('openReqs')}
          onOpenRunway={() => revealSection('cc-runway', 'cc-forecast')}
          forecastable={capabilities.interviews}
          attention={{
            live: p0Count,
            stale: staleP0Count,
            criticalBottlenecks: criticalBottleneckCount,
            onSeeLive: () => openActionQueue({ priority: 'P0', stale: 'live' }),
            onSeeStale: () => openActionQueue({ priority: 'P0', stale: 'stale' }),
            onSeeBottlenecks: () => revealSection('cc-bottlenecks', 'cc-bottlenecks-fold'),
            offers: {
              count: offersOutCount,
              lapsed: offersOut.lapsed.length,
              onSee: () => openOffersOut(),
              onSeeLapsed: () => openOffersOut(offersOut.lapsed, 'Lapsed offers'),
            },
          }}
        />

        {/* 1. Hiring outcomes: the one number, the chart, the table behind it.
            Never folded, on a phone either: it is what the page leads with,
            and a fold header over it only repeated the panel's own title. */}
        <AnimatedEntry><div id="cc-hires-trend" className="mb-5 md:mb-8">
          <HiresTrendV2
            outcomes={hiringOutcomes}
            scopeLabel={scopeLabel}
            requestedPeriod={hiresRequestedPeriod}
            onPeriodChange={handleHiresPeriodChoice}
            historyStatus={hiresLedger.status}
            onRetryHistory={hiresLedger.retry}
            onPeriodClick={handleHiresPeriodClick}
            onTotalClick={handleHiresTotalClick}
            computing={computing}
            requisitionOfHire={requisitionOfHire}
            requisitions={filteredRequisitions}
          />
        </div></AnimatedEntry>

        {/* 1a. Offers out: the next hires, if they are closed. Right under
            Hires because an offer out turns into one; soonest to lapse first. */}
        <div id="cc-offers-out" className="mb-5 md:mb-8">
          <MobileSection id="cc-offers" title="Offers out" summary={offersOutSummary}>
            <OffersOutPanelV2
              offers={offersOut}
              expectedHires={expectedHiresResult.expectedHires}
              evidence={summarizeForecastEvidence(expectedHiresResult)}
              onEvidenceClick={handleForecastEvidenceClick}
              onViewOffers={handleViewOffers}
              computing={computing}
            />
          </MobileSection>
        </div>

        {/* 1b. Starts: who starts each week, and the starts still ahead. */}
        {startsUnrecorded ? (
          <AnimatedEntry><div id="cc-starts" className="mb-5 md:mb-8">
            <MobileSection id="cc-starts-notice" title="Starts" summary="No start dates recorded">
              <Notice tone="neutral" compact title="Starts" id="cc-starts-unrecorded">
                No hire in scope has a start date on its accepted offer.
              </Notice>
            </MobileSection>
          </div></AnimatedEntry>
        ) : (
          <AnimatedEntry><div id="cc-starts" className="mb-5 md:mb-8">
            <StartsPanelV2
              starts={starts}
              candidates={hiresChartCandidates}
              requisitions={dataStore.requisitions}
              users={dataStore.users}
              basis={hiringOutcomes.basis}
              dateRange={filters.dateRange}
              scopeLabel={scopeLabel}
              computing={computing}
              historyStatus={hiresLedger.status}
              hiredIds={hiringOutcomes.hiredIds}
            />
          </div></AnimatedEntry>
        )}

        {/* 2. Outlook: whether the pipeline behind the offers will produce the
            hires needed, and the top of the funnel. One name at every width:
            the desktop header, the phone fold and the help all say Outlook. */}
        {outlookShown && <div id="cc-section-outlook">
        <MobileSection id="cc-forecast" title={OUTLOOK_TITLE} summary={outlookSummary} className="mb-5 md:mb-8">
          <div>
            {capabilities.interviews && <HiringRunwayV2
              runway={hiringRunway}
              horizonWeeks={runwayHorizon}
              onHorizonChange={handleRunwayHorizon}
              computing={computing}
              onViewCapacity={handleViewCapacityPlanning}
              looksFinished={{ count: looksFinishedReqs.length, onOpen: openLooksFinished }}
              trackRecord={runwayTrackRecord}
              answeredAbove
            />}
            {/* Top of funnel (Juicebox): its own three lines, not part of the runway */}
            {outreachShown && <OutreachStripV2 summary={stripOutreach} read={outreachRead} isAdmin={isAdmin} />}
          </div>
        </MobileSection>
        </div>}

        {/* 3. What unblocks hires: the actions, and the bottlenecks behind them */}
        <AnimatedEntry><div className="grid gap-4 mb-5 md:gap-6 md:mb-8 lg:grid-cols-2 items-start">
          {/* On a phone the queue stays folded (owner move 2026-10-31): the
              answer's "N urgent actions" link is the way in from the top, and
              the folded line still says how many are urgent. */}
          <div id="cc-section-actions" className="min-w-0">
          <MobileSection id="cc-actions" title="Actions" summary={p0Count > 0 ? `${actionCount} open · ${p0Count} urgent` : `${actionCount} open`}>
            <ActionsPanelSection
              openActions={openActions}
              actionCount={actionCount}
              onViewAll={() => openActionQueue()}
              onMarkDone={handleMarkActionDone}
              onSelectAction={selectActionFromPanel}
              isLoading={computing}
              onViewKind={kind => openActionQueue({ kind })}
              people={waitingPeople}
              onViewOwner={owner => openActionQueue({ owner })}
              onViewOwnerUrgent={owner => openActionQueue({ owner, priority: 'P0', stale: 'live' })}
              onViewPeople={() => openActionQueue({ rankPeople: true })}
              onViewUrgent={() => openActionQueue({ priority: 'P0', stale: 'live' })}
              hasPage={actionPages}
            />
          </MobileSection>
          </div>

          {/* The id sits outside the phone fold, so the answer's link can always
              scroll to it. On a laptop the panel is far shorter than the queue
              beside it, so it stays in view under the filter bar while the
              queue scrolls, instead of leaving a column of empty page. */}
          <div id="cc-bottlenecks" className="min-w-0 scroll-mt-[calc(var(--filter-bar-h,0px)+2rem)] lg:sticky lg:top-[calc(var(--filter-bar-h,0px)+2rem)]">
            {/* shareHeader: the header's badge sits on the fold's title row
                once open, not on a row of its own under it. */}
            <MobileSection id="cc-bottlenecks-fold" title="Bottlenecks & risks" summary={criticalBottleneckCount > 0 ? `${criticalBottleneckCount} critical` : `${bottlenecks.length} flagged`} shareHeader>
              <section>
                {/* The same header as Actions beside it, so the titles
                    and the panels under them start level. */}
                <CommandCenterSectionHeader
                  icon={AlertTriangle}
                  title="Bottlenecks & risks"
                  help={COMMAND_CENTER_PANEL_HELP.bottlenecks}
                  badge={criticalBottleneckCount > 0 ? <Badge tone="destructive">{criticalBottleneckCount} critical</Badge> : undefined}
                />
                <BottleneckPanelV2 bottlenecks={bottlenecks} onRiskClick={handleRiskClick} computing={computing} />
              </section>
            </MobileSection>
          </div>
        </div></AnimatedEntry>

        {/* 4. Supporting detail: health, funnel, capacity */}
        <HealthKPIsSection
          kpiMetrics={kpiMetrics}
          onKpiClick={handleKpiClick}
          onViewDetails={handleViewHealthDetails}
          isLoading={computing}
        />

        <AnimatedEntry><div className="grid grid-cols-1 lg:grid-cols-3 gap-4 md:gap-6">
          <div id="cc-section-funnel" className={capacityHidden ? 'lg:col-span-3' : 'lg:col-span-2'}>
            <MobileSection id="cc-pipeline-funnel" title="Pipeline funnel" summary={funnelSummary} shareHeader>
              <PipelineFunnelV2
                stages={pipelineStages}
                benchmarks={dataStore.config?.pipelineBenchmarks}
                onStageClick={handlePipelineStageClick}
                cohortLabel={funnelCohortLabel}
                computing={computing}
                today={todayStages}
                onTodayStageClick={handleTodayStageClick}
                showStageTimes={capabilities.stageHistory}
              />
            </MobileSection>
          </div>
          {/* Every recruiter's workload, whatever the filters: not for a member an admin fixed filters for. */}
          {!capacityHidden && <div id="cc-section-capacity">
            <MobileSection id="cc-team-capacity" title="Team capacity" summary={capacitySummaryLine} shareHeader>
              <TeamCapacityPanelV2
                teams={teamCapacity}
                recruiters={recruiterDetails}
                onViewAll={handleViewCapacityPlanning}
                isComplexityWeighted={!!(workloadAnalysis && !workloadAnalysis.blocked)}
                departedOpenReqs={departedOpenReqs}
                onOpenRecruiter={capacitySummaries ? openRecruiterWorkload : undefined}
                onOpenAll={capacitySummaries ? openTeamWorkload : undefined}
              />
            </MobileSection>
          </div>}
        </div></AnimatedEntry>
      </div>

      {/* Extracted Modals */}
      <AllActionsModal
        isOpen={showAllActions}
        onClose={closeActionQueue}
        initialPriority={actionsPriority ?? undefined}
        initialKind={actionsKind ?? undefined}
        initialOwner={actionsOwner ?? undefined}
        ownerRank={actionsRankPeople ? waitingPeople.map(p => p.name) : undefined}
        initialStale={actionsStale ?? undefined}
        actions={openActions}
        actionCount={actionCount}
        onMarkDone={handleMarkActionDone}
        greenhouseUrlFor={greenhouseUrlFor}
        onSelectAction={selectActionFromSheet}
        onOpenPeople={openActionPeople}
      />

      <ActionDetailModal
        action={selectedAction}
        greenhouseUrl={selectedActionGreenhouseUrl}
        atsCandidateId={selectedAction?.application_id ? candidateById.get(selectedAction.application_id)?.ats_candidate_id ?? null : null}
        onLeave={() => { setSelectedAction(null); closeActionQueue(); }}
        onClose={() => setSelectedAction(null)}
        onMarkDone={handleMarkSelectedActionDone}
        position={actionPosition}
        onPrev={() => goToAction(selectedActionIndex - 1)}
        onNext={() => goToAction(selectedActionIndex + 1)}
        onOpenPeople={openActionPeople}
      />

      {/* Marked done in the panel, the queue or the action's view: a moment to undo it. */}
      <ActionUndoBar action={undoableAction} onUndo={handleUndoActionDone} onExpire={() => setUndoable(null)} />

      {/* Exec Brief Modal */}
      {execReportFactPack && (
        <ExecBriefModal
          isOpen={showExecBrief}
          onClose={() => setShowExecBrief(false)}
          factPack={execReportFactPack}
          aiEnabled={isAiEnabled}
          onRequestAINarration={handleRequestAINarration}
          aiLoading={aiNarrationLoading}
          aiFallbackReason={aiFallbackReason}
          capacitySummary={capacitySummary}
          onOpenCapacity={handleOpenCapacity}
          confidenceSummary={state.confidenceSummary}
          hiringUpdate={hiringUpdate}
          hiringUpdateReportSources={hiringUpdateReportSources}
          onOutreachEvidence={weeklyOutreachShown ? handleOutreachEvidence : undefined}
        />
      )}
    </div>
  );
}

export default CommandCenterV2;
