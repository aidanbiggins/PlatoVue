/**
 * CapacityTabV2
 *
 * Main capacity planning tab showing recruiter workload and rebalancing.
 * V2 version using SubViewHeader, glass-panel, and Tailwind tokens.
 *
 * Uses lifecycle-based workload model (shown to the reader as "filling
 * pipelines" and "moving candidates"):
 * - Build phase: Front-loaded effort (sourcing, screens, scheduling)
 * - Run phase: Execution (coordination, debriefs, offers)
 * Output is in HOURS, not abstract points.
 */

import { SectionHeaderV2 } from '../SectionHeaderV2';
import React, { useState, useMemo, useEffect, useCallback, useRef } from 'react';
import { useDashboard } from '../../../hooks/useDashboardContext';
import { useDataMasking } from '../../../contexts/DataMaskingContext';
import { generateMeetingPackNarration } from '../../../services/meetingPackNarrationService';
import type { MeetingPackAINarration } from '../../../services/meetingPackNarrationService';
import { SubViewHeader } from '../SubViewHeader';
import { MobileSection } from '../MobileSection';
import { TeamWorkloadSummaryV2 } from './TeamWorkloadSummaryV2';
import { RecruiterWorkloadTableV2 } from './RecruiterWorkloadTableV2';
import { RebalanceRecommendationsV2 } from './RebalanceRecommendationsV2';
import { OverCapacityActionsV2 } from './OverCapacityActionsV2';
import { MeetingPackDialog } from './MeetingPackDialog';
import { WorkloadExplainDrawerV2 } from './WorkloadExplainDrawerV2';
import { CAPACITY_PAGE_HELP, CAPACITY_PANEL_HELP } from '../../../help/pageHelp';
import { analyzeWorkload, DEFAULT_WORKLOAD_CONFIG } from '../../../services/lifecycleWorkloadService';
import { interviewSittingsForView, observeScreenLoad } from '../../../services/screenLoad';
import type { WorkloadAnalysisResult, HMWorkloadMetrics, WorkloadBottleneck, TeamWorkloadSummary } from '../../../types/workloadTypes';
import { useEvidence } from '../evidence';
import { evidenceLookup, evidenceRowsForRefs, evidenceSection, rebalanceMoveEvidenceSection } from '../../../services/evidenceRows';
import { activeCandidateRowsOnReqs, requisitionEvidence } from '../../../services/outcomeEvidence';
import type { EvidenceRef } from '../../../types/evidence';
import { workloadEvidenceRequest, type WorkloadEvidenceMetric } from './workloadEvidence';
import { RebalanceRecommendation } from '../../../types/capacityTypes';
import { REBALANCER_CONSTANTS } from '../../../types/rebalancerTypes';
import { buildRebalancerInput, planRebalanceMoves, suggestionToRecommendation } from '../../../services/capacityRebalancerService';
import { buildHMFactTables, storeHMInterviews } from '../../../services/hmFactTables';
import { buildHMReqRollups, buildHMRollups } from '../../../services/hmMetricsEngine';
import {
  getCurrentWeekKey,
  generateDecisionId,
  loadWeekDecisions,
  loadAllDecisions,
  saveDecision,
  createPendingDecision,
  applyDecision,
  computeDecisionMetrics,
  exportDecisionsCSV,
  formatDecisionsForClipboard,
  snapshotRealizedUtilizations,
  getRealizedUtilizations,
  updateFollowThrough,
  computeFollowThroughSummary,
  snapshotCapacityWeek,
  getCapacitySnapshot,
  getPreviousWeekKey,
  computeUtilizationSpread,
  computeProjectedSpread,
  exportMeetingPackMarkdown,
} from '../../../services/rebalanceDecisionService';
import { createRebalanceActions, dismissRebalanceActions } from '../../../services/rebalanceActionService';
import { trackEvent } from '../../../services/analyticsService';
import type {
  RebalanceDecision,
  RebalanceDecisionStatus,
  RebalanceDecisionMetrics,
  CapacityWeekSnapshot,
  FollowThroughBucket,
} from '../../../types/rebalanceDecisionTypes';
import { Clipboard, Download, FileText, Users } from 'lucide-react';
import { Badge, InfoTip, Notice } from '../../common/controls';
import { useIsMobile } from '../../../hooks/useIsMobile';
import { useFlashStatus } from '../common/FlashStatus';
import type { PageMoreItem } from '../common/PageMoreMenu';
import { PlanVerdict } from '../plan/PlanVerdict';
import { capacityPlanVerdict } from './capacityPlanVerdict';
import { EmptyStateV2 } from '../EmptyStateV2';
import { TableSkeletonV2 } from '../ChartSkeletonV2';
import { useMetricsReadiness } from '../../../hooks/useMetricsReadiness';
import { useSoWhatRegister } from '../../../hooks/useSoWhat';
import type { PageFactPack } from '../../../types/soWhatTypes';
import { collectKeyPaths } from '../../../services/soWhatScrubber';
import { AnimatedEntry } from '../AnimatedEntry';
import { relatedPages, PLAN_SCOPE_NOTE } from '../pageMeta';

/**
 * Build HM metrics map for the lifecycle workload service
 */
function buildHMMetricsMap(
  requisitions: any[],
  candidates: any[],
  events: any[],
  users: any[],
  config: any,
  interviewStore: { events: any[]; candidates: any[] },
  bookedKits: ReadonlySet<string> | undefined
): Map<string, HMWorkloadMetrics> {
  const hmMetricsMap = new Map<string, HMWorkloadMetrics>();

  try {
    // Build HM fact tables (requires stageMapping config)
    const stageMappingConfig = config?.stageMapping;
    if (!stageMappingConfig) {
      return hmMetricsMap; // Can't compute HM metrics without stage mapping
    }

    const asOf = new Date();
    const factTables = buildHMFactTables(
      requisitions,
      candidates,
      events,
      users,
      stageMappingConfig,
      asOf,
      events,
      events,
      // The store's classification under the org's held rule, as worker 9b reads it.
      storeHMInterviews(interviewStore, config, bookedKits, asOf)
    );
    const hmReqRollups = buildHMReqRollups(factTables, users);
    const hmRollups = buildHMRollups(factTables, users, hmReqRollups);

    // Extract avg feedback hours for each HM
    for (const rollup of hmRollups) {
      const feedbackMedianDays = rollup.latencyMetrics.feedbackLatency.median;
      // Data truth: no measured median stays null — never a stand-in 48h.
      const avgFeedbackHours = feedbackMedianDays !== null ? feedbackMedianDays * 24 : null;
      hmMetricsMap.set(rollup.hmUserId, { avgFeedbackHours, rejectionRate: null });
    }
  } catch (e) {
    // If HM metrics fail, return empty map (will use default HM quality)
    console.warn('Could not compute HM metrics for workload analysis:', e);
  }

  return hmMetricsMap;
}

/** A follow-through count's name and the rule that put a move in it, in the reader's words. */
const FOLLOW_THROUGH_WORDS: Record<FollowThroughBucket, { label: string; rule: string }> = {
  open: { label: 'Open', rule: 'not yet marked in progress or done' },
  in_progress: { label: 'In progress', rule: 'marked in progress' },
  done: { label: 'Done', rule: 'marked done' },
  overdue: { label: 'Overdue', rule: 'still open or in progress after their due date' },
};

/** What the page answers, in the reader's words — not the model's name. */

export function CapacityTabV2() {
  const { state, isAiEnabled, aiConfig, hiringDataStore, bookedKits } = useDashboard();
  const { isMasked, mask } = useDataMasking();
  // The bottleneck lines name a recruiter; with masking on they read as the
  // masked name, the same as every other name on the page.
  const maskedTeamSummary = (summary: TeamWorkloadSummary): TeamWorkloadSummary => isMasked
    ? { ...summary, topBottlenecks: summary.topBottlenecks.map(b => (b.recruiterName ? { ...b, recruiterName: mask(b.recruiterName, 'name') } : b)) }
    : summary;
  const { computing } = useMetricsReadiness(state);
  const { dataStore, filters } = state;
  const { requisitions, candidates, events, users, config } = dataStore;
  const { openEvidence } = useEvidence();
  const evidenceIndex = useMemo(() => evidenceLookup(requisitions, users), [requisitions, users]);
  const candidateById = useMemo(() => new Map(candidates.map(c => [c.candidate_id, c])), [candidates]);

  // Local state for drawers
  const [selectedRecruiterId, setSelectedRecruiterId] = useState<string | null>(null);

  // A phone keeps the rebalance tools in the header's ⋯ menu; a copy there
  // says it worked in a moment's flash, since the menu has closed.
  const phone = useIsMobile();
  const moreRef = useRef<HTMLButtonElement | null>(null);
  const flash = useFlashStatus();

  // Decision state
  const [decisions, setDecisions] = useState<Record<string, RebalanceDecision>>({});

  // Analytics refs — StrictMode fires effects twice, so guard with refs
  const didFireStartedRef = useRef(false);
  const decisionCountRef = useRef(0);
  const didFireSessionRef = useRef(false);
  const mountTimeRef = useRef(Date.now());
  const decisionsRef = useRef<Record<string, RebalanceDecision>>({});
  const datasetIdRef = useRef('');
  const weekKeyRef = useRef('');
  // Track decision IDs made during THIS session mount (not pre-existing ones)
  const sessionDecisionIdsRef = useRef<Set<string>>(new Set());
  // Segment key for correlating start/completed events
  const segmentKeyRef = useRef('');

  // Derive datasetId (same pattern as useCommandCenterData.ts)
  const datasetId = useMemo(() => {
    if (dataStore.dataVersion) return dataStore.dataVersion;
    if (dataStore.lastImportAt) {
      return `dataset_${(dataStore.lastImportAt as Date).getTime()}`;
    }
    return 'dataset_default';
  }, [dataStore.dataVersion, dataStore.lastImportAt]);

  // No useMemo — getCurrentWeekKey() is trivially cheap, and recomputing on
  // every render ensures the week key stays current across Monday rollover
  // even if the dataset hasn't changed.
  const weekKey = getCurrentWeekKey();

  // HM metrics — use Worker-computed data when available
  const hmMetrics = useMemo(() => {
    if (state.ccWorkerData?.hmMetricsMap) {
      return new Map(Object.entries(state.ccWorkerData.hmMetricsMap));
    }
    if (process.env.NODE_ENV === 'production' && !state.workerCCDone) {
      return new Map<string, HMWorkloadMetrics>();
    }
    return buildHMMetricsMap(requisitions, candidates, events, users, config, hiringDataStore ?? { events, candidates }, bookedKits);
  }, [state.ccWorkerData?.hmMetricsMap, state.workerCCDone, requisitions, candidates, events, users, config, hiringDataStore, bookedKits]);

  // Workload analysis — use Worker-computed data when available
  const analysis = useMemo((): WorkloadAnalysisResult | null => {
    if (state.ccWorkerData?.workloadAnalysis) {
      return state.ccWorkerData.workloadAnalysis;
    }
    if (process.env.NODE_ENV === 'production' && !state.workerCCDone) {
      return null;
    }
    if (!requisitions.length) return null;
    // Screens held, from the store's interview classification (kept per
    // array) narrowed to this view, at the clock the trends were worked out at.
    const asOf = state.weeklyTrendsAsOf ?? new Date();
    const interviews = interviewSittingsForView({
      store: hiringDataStore ?? { events, candidates },
      viewCandidates: candidates,
      config,
      users,
      bookedKits,
      asOf,
    });
    return analyzeWorkload(
      requisitions, candidates, users, hmMetrics, DEFAULT_WORKLOAD_CONFIG, undefined,
      observeScreenLoad(interviews, DEFAULT_WORKLOAD_CONFIG.screenObservationWeeks, asOf)
    );
  }, [state.ccWorkerData?.workloadAnalysis, state.workerCCDone, state.weeklyTrendsAsOf, requisitions, candidates, events, users, config, hiringDataStore, bookedKits, hmMetrics]);

  // Find selected recruiter for drawer
  const selectedRecruiterSummary = useMemo(() => {
    if (!selectedRecruiterId || !analysis) return null;
    return analysis.recruiterSummaries.find(r => r.recruiterId === selectedRecruiterId) || null;
  }, [selectedRecruiterId, analysis]);

  // Handle recruiter click
  const handleRecruiterClick = (recruiterId: string) => {
    setSelectedRecruiterId(recruiterId);
  };

  // A bottleneck names its reqs; the recruiter who owns them is the one to open.
  const handleBottleneckClick = (bottleneck: WorkloadBottleneck) => {
    const owner = analysis?.recruiterSummaries.find(r =>
      r.reqBreakdowns.some(rb => bottleneck.reqIds.includes(rb.reqId))
    );
    if (owner) setSelectedRecruiterId(owner.recruiterId);
  };

  // A recruiter's screen load opens the screens behind it, each with how it
  // was held and where its length came from (booked slot or estimate).
  const handleOpenScreens = (screens: EvidenceRef[], windowWeeks: number) => {
    const name = selectedRecruiterSummary?.recruiterName ?? 'This recruiter';
    openEvidence({
      title: 'Screens held',
      description: `Screens ${name} held in the last ${windowWeeks} full weeks; the pace is the median week. Each row says how the screen was held and its length: the booked slot, or an estimate from booked screen lengths.`,
      sections: [evidenceSection('screens', 'Screens held', evidenceRowsForRefs(screens, candidateById, evidenceIndex, { stage: 'SCREEN' }), 'Screened on')],
    });
  };

  // The team totals open the candidates whose load they price.
  const handleOpenWorkloadEvidence = (metric: WorkloadEvidenceMetric, title: string) => {
    const request = workloadEvidenceRequest(metric, title, analysis, candidateById, evidenceIndex);
    if (request) openEvidence(request);
  };

  // Rebalance suggestions come from the one move engine the Rebalancer page
  // uses (hours verdict -> ranked moves), shown in the decision workflow's
  // shape with the hours-model numbers the table above shows.
  const rebalancerInput = useMemo(
    () => buildRebalancerInput({ candidates, requisitions, events, users, stageMapping: config.stageMapping }),
    [candidates, requisitions, events, users, config.stageMapping]
  );
  const movePlan = useMemo(() => planRebalanceMoves(analysis, rebalancerInput, false), [analysis, rebalancerInput]);
  const rebalanceRecommendations = useMemo((): RebalanceRecommendation[] => {
    if (!analysis || analysis.blocked) return [];
    return movePlan.suggestions.map(s => suggestionToRecommendation(s, analysis));
  }, [analysis, movePlan]);

  // The page's answer: the one hours verdict the move plan already computed.
  const planVerdict = useMemo(() => capacityPlanVerdict(movePlan.verdict, {
    totalReqs: analysis?.teamSummary?.totalReqs ?? null,
    topMove: rebalanceRecommendations[0],
    mask: (name: string) => mask(name, 'name'),
  }), [movePlan.verdict, analysis, rebalanceRecommendations, mask]);

  // Build capacity hours lookup for projected utilization calculations
  const capacityByRecruiter = useMemo(() => {
    const map: Record<string, number> = {};
    if (analysis && !analysis.blocked) {
      for (const rs of analysis.recruiterSummaries) {
        map[rs.recruiterId] = rs.capacityHours;
      }
    }
    return map;
  }, [analysis]);

  // Map from reqId to decision_id for current week's recommendations
  const recToDecisionId = useMemo(() => {
    const map: Record<string, string> = {};
    for (const rec of rebalanceRecommendations) {
      map[rec.reqId] = generateDecisionId(rec.reqId, weekKey, rec.fromRecruiterId, rec.toRecruiterId);
    }
    return map;
  }, [rebalanceRecommendations, weekKey]);

  // Load persisted decisions on mount / dataset change
  useEffect(() => {
    const weekDecisions = loadWeekDecisions(datasetId, weekKey);
    const map: Record<string, RebalanceDecision> = {};
    for (const d of weekDecisions) {
      map[d.decision_id] = d;
    }
    setDecisions(map);
  }, [datasetId, weekKey]);

  // Segment key for correlating analytics events across dataset/week changes
  const currentSegmentKey = `${datasetId}:${weekKey}`;

  // Segment tracking: flush prior segment + reset when dataset or week changes
  useEffect(() => {
    if (segmentKeyRef.current && segmentKeyRef.current !== currentSegmentKey) {
      flushSessionAnalyticsRef.current();
      didFireStartedRef.current = false;
      didFireSessionRef.current = false;
      decisionCountRef.current = 0;
      sessionDecisionIdsRef.current = new Set();
    }
    segmentKeyRef.current = currentSegmentKey;
  }, [currentSegmentKey]);

  // Analytics: capacity_planning_started (deduped per segment, StrictMode-safe)
  useEffect(() => {
    if (didFireStartedRef.current) return;
    didFireStartedRef.current = true;
    trackEvent('capacity_planning_started', {
      week_key: weekKey,
      segment_key: currentSegmentKey,
    });
  }, [currentSegmentKey]); // eslint-disable-line react-hooks/exhaustive-deps

  // Keep refs in sync for cleanup closure (avoids stale values on unmount)
  useEffect(() => {
    decisionsRef.current = decisions;
    datasetIdRef.current = datasetId;
    weekKeyRef.current = weekKey;
  });

  // Flush session analytics: fires the planning_session_completed event for
  // decisions made since the last flush. Called on unmount AND when
  // datasetId/weekKey changes (so decisions aren't lost when state resets).
  const flushSessionAnalyticsRef = useRef(() => {});
  flushSessionAnalyticsRef.current = () => {
    const sessionIds = sessionDecisionIdsRef.current;
    if (sessionIds.size === 0) return;

    // Filter to only decisions made during this session segment
    const sessionDecs = Object.values(decisionsRef.current)
      .filter(d => sessionIds.has(d.decision_id) && d.status !== 'PENDING');
    if (sessionDecs.length === 0) {
      // Reset for next segment even if nothing qualified
      sessionDecisionIdsRef.current = new Set();
      mountTimeRef.current = Date.now();
      return;
    }

    const curDatasetId = datasetIdRef.current;
    const curWeekKey = weekKeyRef.current;
    const durationMinutes = (Date.now() - mountTimeRef.current) / 60_000;
    const accepted = sessionDecs.filter(d => d.status === 'ACCEPTED');
    const rejected = sessionDecs.filter(d => d.status === 'REJECTED');
    const deferred = sessionDecs.filter(d => d.status === 'DEFERRED');

    // Compute spread improvement from snapshot
    const snapshot = getCapacitySnapshot(curDatasetId, curWeekKey);
    const baselineSpread = snapshot?.recruiterUtilizations
      ? computeUtilizationSpread(snapshot.recruiterUtilizations)
      : null;
    const projectedSpread = (snapshot?.recruiterUtilizations && accepted.length > 0)
      ? computeProjectedSpread(snapshot.recruiterUtilizations, accepted)
      : null;

    trackEvent('planning_session_completed', {
      segment_key: `${curDatasetId}:${curWeekKey}`,
      week_key: curWeekKey,
      duration_minutes: Math.round(durationMinutes * 10) / 10,
      decisions_made: sessionDecs.length,
      accepted: accepted.length,
      rejected: rejected.length,
      deferred: deferred.length,
      baseline_spread_stddev: baselineSpread?.stdDev ?? null,
      projected_spread_stddev: projectedSpread?.stdDev ?? null,
      spread_improvement_pct: (baselineSpread && projectedSpread && baselineSpread.stdDev > 0)
        ? Math.round((1 - projectedSpread.stdDev / baselineSpread.stdDev) * 1000) / 10
        : null,
      recruiter_count: baselineSpread?.count ?? null,
    });

    // Reset tracking for next segment
    sessionDecisionIdsRef.current = new Set();
    mountTimeRef.current = Date.now();
  };

  // Flush on unmount
  useEffect(() => {
    return () => {
      flushSessionAnalyticsRef.current();
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Initialize PENDING decisions for new recommendations (that don't have persisted decisions)
  const initializedRecsRef = useRef<Set<string>>(new Set());
  const prevDatasetIdRef = useRef(datasetId);

  // Reset initialization tracking when dataset changes (#1: prevents stale IDs blocking new decisions)
  if (prevDatasetIdRef.current !== datasetId) {
    initializedRecsRef.current = new Set();
    prevDatasetIdRef.current = datasetId;
  }

  useEffect(() => {
    if (rebalanceRecommendations.length === 0) return;

    const newDecisions: RebalanceDecision[] = [];
    for (const rec of rebalanceRecommendations) {
      const decisionId = recToDecisionId[rec.reqId];
      if (!decisionId) continue;
      // Skip if already have a decision (loaded or previously initialized)
      if (decisions[decisionId]) continue;
      if (initializedRecsRef.current.has(decisionId)) continue;

      const capFrom = capacityByRecruiter[rec.fromRecruiterId] || 40;
      const capTo = capacityByRecruiter[rec.toRecruiterId] || 40;
      const pending = createPendingDecision(rec, weekKey, capFrom, capTo);
      newDecisions.push(pending);
      initializedRecsRef.current.add(decisionId);
    }

    if (newDecisions.length > 0) {
      const updated = { ...decisions };
      for (const d of newDecisions) {
        updated[d.decision_id] = d;
        saveDecision(datasetId, d);
      }
      setDecisions(updated);
    }
    // Only run when recommendations or recToDecisionId change
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rebalanceRecommendations, recToDecisionId, datasetId, weekKey, capacityByRecruiter]);

  // Snapshot realized utilizations for previous week on data refresh
  useEffect(() => {
    if (!analysis || analysis.blocked) return;

    // Build previous week key
    const now = new Date();
    const lastWeek = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
    const prevWeekKey = getCurrentWeekKey(lastWeek);

    // Check if previous week has accepted decisions but no realized data
    const existing = getRealizedUtilizations(datasetId, prevWeekKey);
    if (existing) return; // Already snapshotted

    const prevDecisions = loadWeekDecisions(datasetId, prevWeekKey);
    const hasAccepted = prevDecisions.some(d => d.status === 'ACCEPTED');
    if (!hasAccepted) return;

    // Capture current utilizations
    const utilMap: Record<string, number> = {};
    for (const rs of analysis.recruiterSummaries) {
      utilMap[rs.recruiterId] = rs.utilization;
    }
    snapshotRealizedUtilizations(datasetId, prevWeekKey, utilMap);
  }, [analysis, datasetId]);

  // Handle decision
  const handleDecide = useCallback((
    rec: RebalanceRecommendation,
    status: RebalanceDecisionStatus,
    reason: string | null
  ) => {
    const decisionId = recToDecisionId[rec.reqId];
    if (!decisionId) return;

    const existing = decisions[decisionId];
    if (!existing) return;

    const updated = applyDecision(existing, status, reason);
    saveDecision(datasetId, updated);

    // The decision is the record; the work it asks for goes to the action
    // queue (same dataset id the queue is built under). Reject or Defer
    // after an Accept dismisses what that Accept opened.
    const hmId = requisitions.find(r => r.req_id === rec.reqId)?.hiring_manager_id || null;
    if (status === 'ACCEPTED') {
      const hmName = hmId ? users.find(u => u.user_id === hmId)?.name : undefined;
      createRebalanceActions(datasetId, rec, hmId && hmName ? { id: hmId, name: hmName } : null);
    } else {
      dismissRebalanceActions(datasetId, rec, hmId);
    }
    setDecisions(prev => ({ ...prev, [decisionId]: updated }));

    // Track this decision as made during THIS session mount
    sessionDecisionIdsRef.current.add(decisionId);

    // Analytics: rebalance_decision
    const timeToDecide = existing.shown_at
      ? Math.round((Date.now() - new Date(existing.shown_at).getTime()) / 1000)
      : null;
    trackEvent('rebalance_decision', {
      status,
      has_reason: !!reason,
      time_to_decide_seconds: timeToDecide,
    });

    // Analytics: weekly_planning_session on 2nd+ decision (deduped per session)
    decisionCountRef.current += 1;
    if (decisionCountRef.current >= 2 && !didFireSessionRef.current) {
      didFireSessionRef.current = true;
      trackEvent('weekly_planning_session', { week_key: weekKey, decisions_so_far: decisionCountRef.current });
    }
  }, [recToDecisionId, decisions, datasetId, weekKey, requisitions, users]);

  // Export handlers
  const handleExportCSV = useCallback(() => {
    const allDecisions = loadAllDecisions(datasetId);
    exportDecisionsCSV(allDecisions, weekKey, isMasked ? 'anonymized' : 'normal');
    trackEvent('rebalance_export', { format: 'csv', week_key: weekKey });
  }, [datasetId, weekKey, isMasked]);

  const handleCopyAgenda = useCallback(async (): Promise<boolean> => {
    const allDecisions = loadAllDecisions(datasetId);
    const text = formatDecisionsForClipboard(allDecisions, weekKey, isMasked ? 'anonymized' : 'normal');
    try {
      await navigator.clipboard.writeText(text);
      trackEvent('rebalance_export', { format: 'clipboard', week_key: weekKey });
      return true;
    } catch {
      console.warn('Clipboard API not available');
      return false;
    }
  }, [datasetId, weekKey, isMasked]);

  // Meeting Pack state + handlers
  const [meetingPackOpen, setMeetingPackOpen] = useState(false);
  const [meetingPackAiLoading, setMeetingPackAiLoading] = useState(false);
  const [meetingPackAiFallbackReason, setMeetingPackAiFallbackReason] = useState<string | undefined>();
  const [meetingPackAiNarration, setMeetingPackAiNarration] = useState<MeetingPackAINarration | null>(null);

  const handleOpenMeetingPack = useCallback(() => {
    setMeetingPackOpen(true);
  }, []);

  const handleCloseMeetingPack = useCallback(() => {
    setMeetingPackOpen(false);
    setMeetingPackAiLoading(false);
    setMeetingPackAiFallbackReason(undefined);
    setMeetingPackAiNarration(null);
  }, []);

  const handleCopyMeetingPack = useCallback(async (text: string): Promise<boolean> => {
    try {
      await navigator.clipboard.writeText(text);
      trackEvent('rebalance_export', {
        format: 'meeting_pack_clipboard',
        week_key: weekKey,
        segment_key: `${datasetId}:${weekKey}`,
      });
      return true;
    } catch {
      console.warn('Clipboard API not available');
      return false;
    }
  }, [weekKey, datasetId]);

  const handleExportMeetingPackMarkdown = useCallback((text: string, wk: string) => {
    exportMeetingPackMarkdown(text, wk);
    trackEvent('rebalance_export', {
      format: 'meeting_pack_markdown',
      week_key: weekKey,
      segment_key: `${datasetId}:${weekKey}`,
    });
  }, [weekKey, datasetId]);

  // Compute pilot metrics
  const decisionMetrics = useMemo((): RebalanceDecisionMetrics | null => {
    const allDecisions = Object.values(decisions);
    if (allDecisions.length === 0) return null;

    // Build realized utils map from all weeks in store
    const realizedByWeek: Record<string, Record<string, number>> = {};
    // Check current and previous weeks
    const now = new Date();
    for (let i = 0; i < 4; i++) {
      const d = new Date(now.getTime() - i * 7 * 24 * 60 * 60 * 1000);
      const wk = getCurrentWeekKey(d);
      const realized = getRealizedUtilizations(datasetId, wk);
      if (realized) {
        realizedByWeek[wk] = realized;
      }
    }

    // Include decisions from all weeks for richer engagement metrics,
    // but scope spread to current week (snapshot is current-week only).
    const allStoredDecisions = loadAllDecisions(datasetId);
    const snapshot = getCapacitySnapshot(datasetId, weekKey);
    return computeDecisionMetrics(allStoredDecisions, realizedByWeek, weekKey, snapshot ?? undefined);
  }, [decisions, datasetId, weekKey]);

  // Meeting Pack AI context + handler (must be after decisionMetrics)
  const meetingPackContext = useMemo(() => {
    if (!analysis?.teamSummary) return undefined;
    return {
      teamUtilizationPct: Math.round(analysis.teamSummary.utilization * 100),
      totalReqs: analysis.teamSummary.totalReqs,
      overloadCount: analysis.teamSummary.recruiterCounts.critical + analysis.teamSummary.recruiterCounts.overloaded,
      availableCount: analysis.teamSummary.recruiterCounts.available + analysis.teamSummary.recruiterCounts.underutilized,
      metrics: decisionMetrics,
    };
  }, [analysis, decisionMetrics]);

  const handleMeetingPackAINarration = useCallback(async () => {
    if (!aiConfig) return;
    setMeetingPackAiLoading(true);
    setMeetingPackAiFallbackReason(undefined);
    try {
      const narration = await generateMeetingPackNarration(
        Object.values(decisions),
        weekKey,
        meetingPackContext,
        aiConfig
      );
      if (narration) {
        setMeetingPackAiNarration(narration);
      } else {
        setMeetingPackAiFallbackReason('Validation failed');
      }
    } catch (err) {
      console.error('[MeetingPack] AI narration error:', err);
      setMeetingPackAiFallbackReason('Request failed');
    } finally {
      setMeetingPackAiLoading(false);
    }
  }, [aiConfig, decisions, weekKey, meetingPackContext]);

  // Follow-through handler
  const handleUpdateFollowThrough = useCallback((
    decisionId: string,
    update: Partial<Pick<RebalanceDecision, 'owner' | 'due_date' | 'follow_through_status' | 'follow_through_note'>>
  ) => {
    updateFollowThrough(datasetId, decisionId, weekKey, update);
    // Update local state to reflect change
    setDecisions(prev => {
      const existing = prev[decisionId];
      if (!existing) return prev;
      return {
        ...prev,
        [decisionId]: {
          ...existing,
          ...('owner' in update ? { owner: update.owner ?? null } : {}),
          ...('due_date' in update ? { due_date: update.due_date ?? null } : {}),
          ...('follow_through_status' in update ? { follow_through_status: update.follow_through_status ?? null } : {}),
          ...('follow_through_note' in update ? { follow_through_note: update.follow_through_note ?? null } : {}),
        },
      };
    });
    trackEvent('follow_through_updated', { decision_id: decisionId, fields: Object.keys(update) });
  }, [datasetId, weekKey]);

  // Follow-through summary
  const followThroughSummary = useMemo(() => {
    const allDecisions = Object.values(decisions);
    if (allDecisions.length === 0) return null;
    return computeFollowThroughSummary(allDecisions);
  }, [decisions]);

  // Snapshot capacity for current week (once per week key per dataset, guarded by fingerprint).
  // Only snapshot unfiltered views — filtered data would poison the baseline for delta comparisons.
  const hasActiveFilters = !!(
    (filters?.recruiterIds && filters.recruiterIds.length > 0) ||
    (filters?.functions && filters.functions.length > 0) ||
    (filters?.businessUnits && filters.businessUnits.length > 0) ||
    (filters?.costCenters && filters.costCenters.length > 0) ||
    (filters?.jobFamilies && filters.jobFamilies.length > 0) ||
    (filters?.levels && filters.levels.length > 0) ||
    (filters?.regions && filters.regions.length > 0) ||
    (filters?.locationTypes && filters.locationTypes.length > 0) ||
    (filters?.hiringManagerIds && filters.hiringManagerIds.length > 0) ||
    (filters?.sources && filters.sources.length > 0)
  );

  useEffect(() => {
    if (!analysis || analysis.blocked || !analysis.teamSummary) return;
    if (hasActiveFilters) return; // skip — filtered view is not a stable baseline
    const ts = analysis.teamSummary;
    const recruiterUtils = Object.fromEntries(
      analysis.recruiterSummaries.map(r => [r.recruiterId, r.utilization])
    );
    const spread = computeUtilizationSpread(recruiterUtils);
    snapshotCapacityWeek(datasetId, weekKey, {
      import_fingerprint: datasetId,
      totalReqs: ts.totalReqs,
      totalWorkloadHours: ts.totalWorkloadHours,
      totalCapacityHours: ts.totalCapacityHours,
      utilization: ts.utilization,
      status: ts.status,
      recruiterUtilizations: recruiterUtils,
      spread_stddev: spread?.stdDev,
      recruiterCounts: ts.recruiterCounts,
    });
  }, [analysis, datasetId, weekKey, hasActiveFilters]);

  // Load previous week snapshot for delta annotations
  const previousSnapshot = useMemo((): CapacityWeekSnapshot | null => {
    const prevWeek = getPreviousWeekKey(weekKey);
    if (!prevWeek) return null;
    return getCapacitySnapshot(datasetId, prevWeek);
  }, [datasetId, weekKey]);

  // "So what?" copilot — register fact pack for this page
  const soWhatFactPack = useMemo<PageFactPack | null>(() => {
    if (!analysis || analysis.blocked) return null;
    const teamSummary = analysis.teamSummary;
    const data = {
      team: teamSummary ? {
        total_reqs: teamSummary.totalReqs,
        utilization: teamSummary.utilization,
        overloaded_count: teamSummary.recruiterCounts.critical + teamSummary.recruiterCounts.overloaded,
        available_count: teamSummary.recruiterCounts.available + teamSummary.recruiterCounts.underutilized,
        total_workload_hours: teamSummary.totalWorkloadHours,
        // Screen hours inside total_workload_hours priced at an estimated
        // length (screens with no booked slot), not a measured one.
        estimated_screen_hours: teamSummary.estimatedScreenHours ?? null,
        capacity_hours: teamSummary.totalCapacityHours,
        status: teamSummary.status,
      } : null,
      recruiter_summaries: analysis.recruiterSummaries.slice(0, 5).map(r => ({
        name: r.recruiterName,
        utilization: r.utilization,
        status: r.status,
        total_hours: r.totalHours,
        screen_hours: r.screenLoad?.source === 'observed' ? r.screenLoad.hoursPerWeek : null,
        estimated_screen_hours: r.screenLoad?.source === 'observed' ? (r.screenLoad.estimatedHoursPerWeek ?? null) : null,
        req_count: r.reqBreakdowns.length,
      })),
      rebalance_recommendations: rebalanceRecommendations.slice(0, 3).map(r => ({
        req_title: r.reqTitle,
        from: r.fromRecruiterName,
        to: r.toRecruiterName,
        rationale: r.rationale,
      })),
    };
    return {
      page_id: 'capacity',
      page_label: 'Capacity',
      generated_at: new Date().toISOString(),
      data,
      valid_key_paths: collectKeyPaths(data),
      filter_context: {
        // Capacity plans for every open req; only the Source master filter narrows it.
        sources: filters?.sources,
      },
      data_quality: analysis.recruiterSummaries.length > 3 ? 'HIGH' : 'MEDIUM',
      sample_sizes: {
        recruiters: analysis.recruiterSummaries.length,
        requisitions: requisitions.length,
      },
    };
  }, [analysis, rebalanceRecommendations, filters, requisitions.length]);
  useSoWhatRegister(soWhatFactPack);

  const privacyModeValue = isMasked ? 'anonymized' : 'normal';

  // The workload model is not there yet. Two very different reasons hide
  // behind that, and they must not share a screen: the metrics pass is still
  // running (skeleton), or it finished and the model is genuinely empty
  // (a one-sentence statement of what is missing).
  // One-line summaries so a collapsed section on a phone still says what is
  // inside it.
  const rebalanceSummaryLine = rebalanceRecommendations.length === 1
    ? '1 suggestion'
    : `${rebalanceRecommendations.length} suggestions`;
  const workloadSummaryLine = useMemo(() => {
    const rows = analysis?.recruiterSummaries ?? [];
    const over = rows.filter(r => r.status === 'critical' || r.status === 'overloaded').length;
    const people = `${rows.length} ${rows.length === 1 ? 'recruiter' : 'recruiters'}`;
    return over > 0 ? `${people} \u00b7 ${over} over capacity` : people;
  }, [analysis]);

  // Blocked state - insufficient data for analysis
  if (!analysis || analysis.blocked) {
    if (computing) {
      return (
        <div className="space-y-6">
          <SubViewHeader
            title="Capacity"
            related={relatedPages('plan:capacity')}
            navId="plan:capacity"
            notice={<p className="text-xs text-muted-foreground">{PLAN_SCOPE_NOTE}</p>}
            // A phone's Plan scope line (PlanTabV2) says it once.
            phoneNotice={null}
            helpContent={CAPACITY_PAGE_HELP}
          />
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="glass-panel p-4 animate-pulse space-y-3">
                <div className="h-3 w-2/3 rounded bg-muted" />
                <div className="h-8 w-1/2 rounded bg-muted" />
              </div>
            ))}
          </div>
          <div className="glass-panel p-4">
            <TableSkeletonV2 rows={6} />
          </div>
        </div>
      );
    }
    return (
      <div className="space-y-6">
        <SubViewHeader
          title="Capacity"
          related={relatedPages('plan:capacity')}
          navId="plan:capacity"
            notice={<p className="text-xs text-muted-foreground">{PLAN_SCOPE_NOTE}</p>}
          phoneNotice={null}
          helpContent={CAPACITY_PAGE_HELP}
        />

        <EmptyStateV2
          className="rounded-xl border border-border bg-card px-6"
          icon={Users}
          title="No workload to analyze"
          description="No open requisition has a recruiter assigned in this period."
        />
      </div>
    );
  }

  // A follow-through count opens the accepted moves it counted: the req, who
  // it moves from and to, the owner and the due date, with the candidates
  // still in play on each req. Names read masked when masking is on.
  const handleOpenFollowThrough = (bucket: FollowThroughBucket) => {
    const moves = (followThroughSummary?.decisionIds[bucket] ?? []).flatMap(id => {
      const decision = decisions[id];
      if (!decision) return [];
      const rec = decision.recommendation;
      return [{
        reqId: rec.reqId,
        reqTitle: rec.reqTitle,
        from: mask(rec.fromRecruiterName, 'name'),
        to: mask(rec.toRecruiterName, 'name'),
        owner: decision.owner ? mask(decision.owner, 'name') : null,
        dueDate: decision.due_date,
      }];
    });
    const words = FOLLOW_THROUGH_WORDS[bucket];
    openEvidence({
      title: `Follow-through · ${words.label.toLowerCase()}`,
      description: `This week's accepted moves ${words.rule}. Each row is the req being moved, with who it moves from and to, who owns the follow-through and when it is due.`,
      sections: [rebalanceMoveEvidenceSection(bucket, words.label, moves, evidenceIndex, activeCandidateRowsOnReqs(moves.map(move => move.reqId), candidates, evidenceIndex))],
      note: 'A move is a decision logged on this page, not a change in your ATS. Candidates in play are the active candidates on each req, for context.',
    });
  };

  // Over capacity, moves cannot help: the panel offers the levers that change
  // the total instead (no recommendations exist in this state).
  const rebalancePanel = movePlan.verdict.kind === 'over_capacity' ? (
    <OverCapacityActionsV2 verdict={movePlan.verdict} onOpenEvidence={handleOpenWorkloadEvidence} />
  ) : (
    <RebalanceRecommendationsV2
      recommendations={rebalanceRecommendations}
      decisions={decisions}
      onDecide={handleDecide}
      onExportCSV={handleExportCSV}
      onCopyAgenda={handleCopyAgenda}
      metrics={decisionMetrics}
      recToDecisionId={recToDecisionId}
      privacyMode={privacyModeValue}
      verdictKind={movePlan.verdict.kind}
      insufficientRecruiterData={(movePlan.result?.utilizationResult.dataQuality.recruiterIdCoverage ?? 1) < REBALANCER_CONSTANTS.MIN_RECRUITER_ID_COVERAGE}
      onUpdateFollowThrough={handleUpdateFollowThrough}
      followThroughSummary={followThroughSummary}
      onOpenFollowThrough={handleOpenFollowThrough}
      onOpenMeetingPack={handleOpenMeetingPack}
      toolsInMenu={phone}
    />
  );

  // The rebalance tools as the ⋯ menu's items (SubViewHeader shows them on a
  // phone only, where the panel leaves them out): shown exactly
  // when the suggestions panel shows them (suggestions to decide, at least
  // one decision made). The CSV and the clipboard run inside the tap.
  const moreItems: PageMoreItem[] | undefined = rebalanceRecommendations.length > 0
    && movePlan.verdict.kind !== 'over_capacity'
    && Object.keys(decisions).length > 0
    ? [
      { label: 'Meeting pack', icon: <FileText className="h-4 w-4" aria-hidden="true" />, onSelect: handleOpenMeetingPack },
      { label: 'Export decisions (CSV)', icon: <Download className="h-4 w-4" aria-hidden="true" />, immediate: true, onSelect: handleExportCSV },
      { label: 'Copy agenda', icon: <Clipboard className="h-4 w-4" aria-hidden="true" />, immediate: true, onSelect: () => { void handleCopyAgenda().then(ok => { if (ok) flash('Agenda copied'); }); } },
    ]
    : undefined;

  // The unassigned count opens the reqs it counted. An analysis built before
  // the ids were kept shows the number alone.
  const unassignedIds = analysis.unassignedReqIds;
  const openUnassigned = unassignedIds && unassignedIds.length === analysis.unassignedReqCount
    ? () => openEvidence(requisitionEvidence({
      title: 'Reqs with no recruiter assigned',
      description: 'Open requisitions whose recruiter is missing, a placeholder, or no longer active in the ATS. Workload calculations leave them out. Each row shows the candidates still in play on the req.',
      label: 'Reqs with no recruiter assigned',
      reqIds: unassignedIds,
      candidates,
      lookup: evidenceIndex,
    }))
    : undefined;
  const unassignedLabel = `${analysis.unassignedReqCount} ${analysis.unassignedReqCount === 1 ? 'req' : 'reqs'} with no recruiter assigned. Open the reqs`;

  // On a phone the unassigned reqs are one plain line under the team's
  // totals, which they qualify, not a box between the answer and the numbers.
  const unassignedInTotals = phone && !!analysis.teamSummary;
  const unassignedNote = unassignedInTotals && analysis.unassignedReqCount > 0 ? (
    <p className="text-xs text-muted-foreground">
      {openUnassigned ? (
        // A 16px line: the button is 44px tall and wide outside the line's
        // layout (padding taken back by a negative margin), as the totals' numbers are.
        <button
          type="button"
          onClick={openUnassigned}
          aria-label={unassignedLabel}
          className="relative -mx-1.5 -my-[14px] min-w-[44px] rounded-sm px-1.5 py-[14px] text-left tabular-nums text-foreground underline decoration-border decoration-dotted underline-offset-4 outline-none transition-colors hover:decoration-foreground focus-visible:ring-2 focus-visible:ring-ring/50"
        >
          {analysis.unassignedReqCount}
        </button>
      ) : <span className="tabular-nums">{analysis.unassignedReqCount}</span>}
      {' '}{analysis.unassignedReqCount === 1 ? 'req has' : 'reqs have'} no recruiter assigned and {analysis.unassignedReqCount === 1 ? 'is' : 'are'} excluded from workload calculations.
    </p>
  ) : undefined;

  return (
    <div className="space-y-6">
      <SubViewHeader
        title="Capacity"
        related={relatedPages('plan:capacity')}
        navId="plan:capacity"
            notice={<p className="text-xs text-muted-foreground">{PLAN_SCOPE_NOTE}</p>}
        phoneNotice={null}
        moreItems={moreItems}
        moreRef={moreRef}
        helpContent={CAPACITY_PAGE_HELP}
      />

      <PlanVerdict
        status={planVerdict.status}
        statusLabel={planVerdict.statusLabel}
        headline={planVerdict.headline}
        detail={planVerdict.detail}
        // The team's totals below say the recruiters, hours and reqs the
        // answer rests on; the card says them only when that panel is missing.
        trust={analysis.teamSummary ? undefined : planVerdict.trust}
        next={planVerdict.next}
      />

      {/* Unassigned reqs warning (a phone says it under the team's totals) */}
      {analysis.unassignedReqCount > 0 && !unassignedInTotals && (
        <Notice tone="info" role="none" compact>
          {openUnassigned ? (
            <button
              type="button"
              onClick={openUnassigned}
              aria-label={unassignedLabel}
              className="rounded-sm text-sm text-foreground font-medium tabular-nums underline decoration-border decoration-dotted underline-offset-4 outline-none transition-colors hover:decoration-foreground focus-visible:ring-2 focus-visible:ring-ring/50"
            >
              {analysis.unassignedReqCount}
            </button>
          ) : <span className="text-sm text-foreground font-medium tabular-nums">{analysis.unassignedReqCount}</span>}
          {' '}{analysis.unassignedReqCount === 1 ? 'req has' : 'reqs have'} no recruiter assigned and {analysis.unassignedReqCount === 1 ? 'is' : 'are'} excluded from workload calculations.
        </Notice>
      )}

      {/* Team summary and rebalance suggestions. The team's week leads either
          way. With nothing to decide, the rebalancer's answer is one line
          under a full-width summary (above it, a green banner outranked the
          headline it qualifies); with suggestions, the two sit side by side
          and the suggestions rail stays in view while the summary scrolls. */}
      <AnimatedEntry>
        {rebalanceRecommendations.length === 0 ? (
          <div className="space-y-4">
            {analysis.teamSummary && (
              <TeamWorkloadSummaryV2
                summary={maskedTeamSummary(analysis.teamSummary)}
                config={analysis.config}
                previousSnapshot={previousSnapshot}
                onOpenEvidence={handleOpenWorkloadEvidence}
                onBottleneckClick={handleBottleneckClick}
                layout="wide"
                footnote={unassignedNote}
              />
            )}
            {rebalancePanel}
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-[3fr_2fr] gap-4 md:gap-6">
            {/* Team Summary — the one panel this screen leads with, open on every
                viewport. */}
            <div>
              {analysis.teamSummary && (
                <TeamWorkloadSummaryV2
                  summary={maskedTeamSummary(analysis.teamSummary)}
                  config={analysis.config}
                  previousSnapshot={previousSnapshot}
                  onOpenEvidence={handleOpenWorkloadEvidence}
                  onBottleneckClick={handleBottleneckClick}
                  footnote={unassignedNote}
                />
              )}
            </div>

            {/* Rebalance Suggestions — titled inside its card, like the summary. */}
            <MobileSection
              id="capacity-rebalance-suggestions"
              title="Rebalance suggestions"
              summary={rebalanceSummaryLine}
              className="lg:sticky lg:top-4 lg:self-start"
              /* On a phone the fold's title row is the header, so the panel's ? sits there. */
              headerExtra={<InfoTip label="About rebalance suggestions" content={<p className="text-xs">{CAPACITY_PANEL_HELP.rebalanceSuggestions}</p>} />}
            >
              <div className="glass-panel overflow-hidden">
                <div className="hidden md:block px-4 md:px-5 pt-4">
                  <SectionHeaderV2 title="Rebalance suggestions" badge={<Badge tone="neutral" className="tabular-nums">{rebalanceRecommendations.length}</Badge>} help={CAPACITY_PANEL_HELP.rebalanceSuggestions} helpLabel="About rebalance suggestions" />
                </div>
                <div className="p-4 md:p-5">
                  {rebalancePanel}
                </div>
              </div>
            </MobileSection>
          </div>
        )}
      </AnimatedEntry>

      {/* Recruiter Workload Table - Full Width. Titled inside its card. */}
      <AnimatedEntry>
        <MobileSection
          id="capacity-recruiter-workload"
          title="Recruiter workload"
          summary={workloadSummaryLine}
        >
          <RecruiterWorkloadTableV2
            rows={analysis.recruiterSummaries}
            onRecruiterClick={handleRecruiterClick}
            privacyMode={privacyModeValue}
          />
        </MobileSection>
      </AnimatedEntry>

      {/* Workload Explain Drawer */}
      <WorkloadExplainDrawerV2
        isOpen={!!selectedRecruiterId}
        onClose={() => setSelectedRecruiterId(null)}
        recruiterSummary={selectedRecruiterSummary}
        privacyMode={privacyModeValue}
        onOpenScreens={handleOpenScreens}
      />

      <MeetingPackDialog
        isOpen={meetingPackOpen}
        onClose={handleCloseMeetingPack}
        decisions={Object.values(decisions)}
        weekKey={weekKey}
        privacyMode={privacyModeValue}
        context={meetingPackContext}
        onCopy={handleCopyMeetingPack}
        onExport={handleExportMeetingPackMarkdown}
        aiEnabled={isAiEnabled}
        onRequestAINarration={handleMeetingPackAINarration}
        aiLoading={meetingPackAiLoading}
        aiFallbackReason={meetingPackAiFallbackReason}
        aiNarration={meetingPackAiNarration}
      />
      {/* Out of the flow, last, so a copy never moves the page. */}
      {phone && flash.node}
    </div>
  );
}

export default CapacityTabV2;
