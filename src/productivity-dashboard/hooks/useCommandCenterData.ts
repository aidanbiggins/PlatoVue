// useCommandCenterData — pure data derivation hook for CommandCenterV2.
// Extracted from CommandCenterV2.tsx to separate data computation from UI.

import { useMemo, useCallback, useSyncExternalStore } from 'react';
import { format, isWithinInterval } from 'date-fns';
import type { Candidate, DashboardState } from '../types';
import {
  DEFAULT_HYGIENE_SETTINGS,
  RequisitionStatus,
} from '../types';
import { getActiveRecruiters, isOpenReq, looksFinishedReason, isActiveRecruiterStatus, hasLeftPipeline } from '../services/enrichment/selectors';
import { computeExpectedHires } from '../services/expectedHiresService';
import { offerOutcomeOf } from '../services/offerAnalysisService';
import { hiringRequisitions } from '../services/requisitionPurpose';
import { candidatesInScope, reqsInDimensionScope, reqsOwnedBySelected } from '../services/commandCenterScope';
import { assessReqHealth } from '../services/reqHealthService';
import { getFilteredReqsByHealth } from '../services/reqHealthSelectors';
import { analyzeWorkload, DEFAULT_WORKLOAD_CONFIG } from '../services/lifecycleWorkloadService';
import { interviewSittingsForView, observeScreenLoad } from '../services/screenLoad';
import { generateUnifiedActionQueue, getOpenActions } from '../services/actionQueueService';
import { getActionStatesVersion, subscribeActionStates } from '../services/actionStateCache';
import { actionStatesDatasetId, useActionStateMember } from './useAccountActionStates';
import { paceActions } from '../services/paceService';
import { buildHMFactTables, storeHMInterviews } from '../services/hmFactTables';
import { calculatePendingActions, buildHMReqRollups, buildHMRollups } from '../services/hmMetricsEngine';
import { DEFAULT_HM_RULES } from '../config/hmRules';
import { DEFAULT_PIPELINE_BENCHMARKS } from '../types/pipelineTypes';
import {
  reqHealthStatusToScore,
  mapOverviewToKPIs,
  openReqAge,
  createBottlenecks,
  createPipelineStages,
  createTeamCapacityFromWorkload,
} from '../components/v2/commandCenterHelpers';
import type { HMWorkloadMetrics } from '../types/workloadTypes';
import type { TeamCapacity } from '../components/v2/types';

/** The rows a main-thread interview fallback classifies: the store before the source filter, and the kits ever booked. */
export interface InterviewStoreInput {
  store: Pick<DashboardState['dataStore'], 'events' | 'candidates'>;
  bookedKits?: ReadonlySet<string>;
}

/**
 * Derives all computed data for CommandCenterV2 from dashboard state.
 *
 * @param state     — DashboardState from useDashboard()
 * @param actionUpdateCounter — bumped when a user marks an action done (forces re-computation)
 * @param interviewStore — the store before the source filter (useDashboard().hiringDataStore)
 *   and the kits ever booked: the workload fallback classifies interviews on
 *   the store (kept per array) and reads the view's sittings from it, never
 *   classifying a slice. Omitted, `state.dataStore` is taken as the store.
 */
export function useCommandCenterData(
  state: DashboardState,
  actionUpdateCounter: number,
  interviewStore?: InterviewStoreInput
) {
  const { dataStore, overview, hmFriction, filters } = state;

  // ── Dataset identifier (stable across renders for same import) ───

  // The dataVersion is stable while the org's rows are: a reload that paints
  // the same data keeps the same key, so manual actions survive it. Only CSV
  // and demo imports (no dataVersion) fall back to the import timestamp.
  const datasetId = useMemo(
    () => actionStatesDatasetId({ dataVersion: dataStore.dataVersion, lastImportAt: dataStore.lastImportAt }),
    [dataStore.dataVersion, dataStore.lastImportAt]
  );

  // ── Action states: the member's own, saved to the account ─────────
  // Mark done lives on the account (actionStateStore, migration 134); the
  // queue reads this browser's copy at once and repaints when the account's
  // answer lands. The shell sets the member and reads the account
  // (AppLayoutV2 → useAccountActionStates), so writes reach the account on
  // every page; here the member only keys the queue's memo. No workspace
  // (demo, signed out, tests): the dataset's old localStorage store, as before.
  const actionStateScope = useActionStateMember();
  const actionStatesVersion = useSyncExternalStore(subscribeActionStates, getActionStatesVersion, getActionStatesVersion);

  // ── Worker-computed data (off main thread) ──────────────────────
  // In production, the Worker computes reqHealth, pendingActions, hmMetrics,
  // and workloadAnalysis off the main thread (avoids 7.5s long task).
  // In dev mode (Worker unavailable), fall back to main-thread computation.
  const workerCC = state.ccWorkerData;

  // ── Pre-computed indexes (built once, shared by all downstream memos) ──

  const { candidatesByReqId, eventsByReqId } = useMemo(() => {
    const cMap = new Map<string, typeof dataStore.candidates>();
    for (const c of dataStore.candidates) {
      const list = cMap.get(c.req_id);
      if (list) list.push(c); else cMap.set(c.req_id, [c]);
    }
    const eMap = new Map<string, typeof dataStore.events>();
    for (const e of dataStore.events) {
      const list = eMap.get(e.req_id);
      if (list) list.push(e); else eMap.set(e.req_id, [e]);
    }
    return { candidatesByReqId: cMap, eventsByReqId: eMap };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dataStore.candidates, dataStore.events]);

  // ── Core health computations ─────────────────────────────────────

  // The pipeline ratio's numerator, kept as ids so its tile opens these rows.
  const activeCandidateIds = useMemo(() => {
    return dataStore.candidates.filter(c =>
      !c.hired_at &&
      !hasLeftPipeline(c)
    ).map(c => c.candidate_id);
  }, [dataStore.candidates]);
  const activeCandidateCount = activeCandidateIds.length;

  const reqHealthAssessments = useMemo(() => {
    if (workerCC?.reqHealth) return workerCC.reqHealth;
    // In production, wait for Worker CC phase to finish (workerCCDone).
    // If Worker completed without sending cc-data, fall back to main thread.
    if (process.env.NODE_ENV === 'production' && !state.workerCCDone) return [];
    // Dev mode fallback (or production fallback after Worker failure): compute on main thread
    if (!dataStore.requisitions.length) return [];
    const EMPTY_C: typeof dataStore.candidates = [];
    const EMPTY_E: typeof dataStore.events = [];
    return dataStore.requisitions.map(req =>
      assessReqHealth(
        req,
        candidatesByReqId.get(req.req_id) || EMPTY_C,
        eventsByReqId.get(req.req_id) || EMPTY_E,
        DEFAULT_HYGIENE_SETTINGS
      )
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workerCC?.reqHealth, state.workerCCDone, dataStore.requisitions, candidatesByReqId, eventsByReqId]);

  const reqHealthScoreByReqId = useMemo(() => {
    const scores = new Map<string, number>();
    for (const a of reqHealthAssessments) {
      scores.set(a.reqId, reqHealthStatusToScore(a.status));
    }
    return scores;
  }, [reqHealthAssessments]);

  // ── Filtered data (source of truth for all metrics) ──────────────

  // Every filter except the recruiter one. A req belongs to its owner, but a
  // candidate's outcome belongs to whoever the ATS credits on the application
  // (getCandidateRecruiterId), so the recruiter filter has to be applied
  // per candidate — see filteredCandidates below.
  const reqsBeforeRecruiterFilter = useMemo(
    () => reqsInDimensionScope(dataStore.requisitions, filters),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [dataStore.requisitions, filters.functions, filters.businessUnits, filters.costCenters, filters.jobFamilies, filters.levels, filters.regions, filters.locationTypes, filters.hiringManagerIds]
  );

  // Req-level population: owned by the selected recruiters. Used for req
  // counts and req health, which are properties of the req, not of an outcome.
  const filteredRequisitions = useMemo(
    () => reqsOwnedBySelected(reqsBeforeRecruiterFilter, filters.recruiterIds),
    [reqsBeforeRecruiterFilter, filters.recruiterIds]
  );

  // The reqs the ATS marks Open (isOpenReq): the pipeline ratio's denominator
  // and the rows its drawer lists. The name is kept for the page that reads it
  // (CommandCenterV2); on-hold reqs are not open and are counted apart below.
  const openOrHoldReqIds = useMemo(
    () => filteredRequisitions.filter(isOpenReq).map(r => r.req_id),
    [filteredRequisitions]
  );
  const openReqCount = openOrHoldReqIds.length;
  // On-hold reqs in the filter: named beside the Stalled tile, never counted as open.
  const onHoldReqCount = useMemo(
    () => filteredRequisitions.filter(r => r.status === RequisitionStatus.OnHold).length,
    [filteredRequisitions]
  );

  const filteredReqHealth = useMemo(
    () => getFilteredReqsByHealth(filteredRequisitions, reqHealthAssessments),
    [filteredRequisitions, reqHealthAssessments]
  );
  const { stalledReqCount, zombieReqCount } = filteredReqHealth;

  // Every req open today, for the days-open median and its drill-down.
  const openReqsToday = useMemo(() => filteredRequisitions.filter(isOpenReq), [filteredRequisitions]);
  const openAge = useMemo(() => openReqAge(openReqsToday), [openReqsToday]);
  // ATS-Open reqs that look finished (all openings hired, or long idle): still
  // counted as open, surfaced beside the count so someone closes them.
  const looksFinishedReqs = useMemo(
    () => openReqsToday.filter(r => looksFinishedReason(r) !== null),
    [openReqsToday]
  );

  const ttfTargetDays = (dataStore.config.pipelineBenchmarks ?? DEFAULT_PIPELINE_BENCHMARKS).targetTotalTTF;
  const kpiMetrics = useMemo(
    () => mapOverviewToKPIs(overview, openReqCount, hmFriction || [], activeCandidateCount, stalledReqCount, openAge, ttfTargetDays, { open: openReqsToday.length, onHold: onHoldReqCount }),
    [overview, openReqCount, hmFriction, activeCandidateCount, stalledReqCount, openAge, ttfTargetDays, openReqsToday.length, onHoldReqCount]
  );

  // Candidate-level population. Outcomes are credited to
  // getCandidateRecruiterId(c, req) — the recruiter the ATS credits on the
  // application, else the req owner bounded by when they joined — never to
  // the req's current owner, or reassigning a req would move its historical
  // hires and offers to the new owner.
  const candidateScopeReqById = useMemo(
    () => new Map(reqsBeforeRecruiterFilter.map(r => [r.req_id, r])),
    [reqsBeforeRecruiterFilter]
  );

  // The rule as a function, so a series that reads rows the window did not
  // load (the Hires chart's complete ledger) is scoped exactly like the rest.
  const scopeCandidates = useCallback(
    (list: Candidate[]): Candidate[] => candidatesInScope(list, candidateScopeReqById, filters.recruiterIds),
    [candidateScopeReqById, filters.recruiterIds]
  );

  const filteredCandidates = useMemo(() => scopeCandidates(dataStore.candidates), [scopeCandidates, dataStore.candidates]);

  const filteredCandidateIds = useMemo(
    () => new Set(filteredCandidates.map(c => c.candidate_id)),
    [filteredCandidates]
  );

  // ── Shared fact tables (dev fallback only — Worker computes in production) ──

  const factTables = useMemo(() => {
    // Worker handles pendingActions — don't duplicate on main thread
    if (workerCC) return null;
    // In production, wait for Worker CC phase to finish (workerCCDone).
    // If Worker completed without cc-data, fall back to main-thread computation.
    if (process.env.NODE_ENV === 'production' && !state.workerCCDone) return null;
    if (!dataStore.requisitions.length) return null;
    const asOf = dataStore.lastImportAt || new Date();
    return buildHMFactTables(
      dataStore.requisitions,
      dataStore.candidates,
      dataStore.events,
      dataStore.users,
      dataStore.config.stageMapping,
      asOf,
      dataStore.events,
      dataStore.events,
      // The store's classification under the org's held rule, as worker 9b reads it.
      storeHMInterviews(interviewStore?.store ?? dataStore, dataStore.config, interviewStore?.bookedKits, asOf)
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workerCC, state.workerCCDone, dataStore.requisitions, dataStore.candidates, dataStore.events, dataStore.users, dataStore.config, dataStore.lastImportAt, interviewStore?.store, interviewStore?.bookedKits]);

  // ── Action queue ─────────────────────────────────────────────────

  const allUnifiedActions = useMemo(() => {
    // Worker path: use pre-computed pendingActions (avoids sending 100K+ objects)
    if (workerCC?.pendingActions) {
      return generateUnifiedActionQueue({
        hmActions: workerCC.pendingActions,
        explanations: new Map(),
        requisitions: dataStore.requisitions,
        users: dataStore.users,
        datasetId,
        includeManualActions: true,
        paceActions: paceActions(workerCC.pace, dataStore.requisitions, dataStore.users, new Set(workerCC.pendingActions.map(a => a.candidateId).filter((id): id is string => !!id))),
      });
    }

    // Dev fallback: compute from local factTables
    if (!factTables) return [];
    const hmPendingActions = calculatePendingActions(factTables, dataStore.users, DEFAULT_HM_RULES);
    return generateUnifiedActionQueue({
      hmActions: hmPendingActions,
      explanations: new Map(),
      requisitions: dataStore.requisitions,
      users: dataStore.users,
      datasetId,
      includeManualActions: true,
    });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workerCC?.pendingActions, workerCC?.pace, factTables, dataStore.users, dataStore.requisitions, datasetId, actionUpdateCounter, actionStateScope, actionStatesVersion]);

  // The action queue follows the master filters like everything else on the
  // screen: an action belongs to the req it is about, so only actions on reqs
  // in scope are shown. A manual action with no req stays.
  const filteredReqIdSet = useMemo(() => new Set(filteredRequisitions.map(r => r.req_id)), [filteredRequisitions]);
  const unifiedActions = useMemo(
    () => allUnifiedActions.filter(a => !a.req_id || filteredReqIdSet.has(a.req_id)),
    [allUnifiedActions, filteredReqIdSet]
  );
  const openActions = useMemo(() => getOpenActions(unifiedActions), [unifiedActions]);

  // ── Bottlenecks, pipeline, confidence ────────────────────────────

  // Bottlenecks name hiring managers; only those who own a req in scope are
  // named. The friction engine scopes by date range alone, so the dimension
  // filters are applied here, on the req the HM owns.
  const scopedHmFriction = useMemo(() => {
    const hmIds = new Set(filteredRequisitions.map(r => r.hiring_manager_id).filter(Boolean));
    return (hmFriction || []).filter(f => hmIds.has(f.hmId));
  }, [hmFriction, filteredRequisitions]);
  const bottlenecks = useMemo(
    () => createBottlenecks(overview, scopedHmFriction, stalledReqCount, zombieReqCount),
    [overview, scopedHmFriction, stalledReqCount, zombieReqCount]
  );

  // Events for the candidate population (not the req population): the
  // recruiter filter selects candidates by outcome credit, so events follow
  // the candidates.
  const filteredEvents = useMemo(
    () => dataStore.events.filter(e => filteredCandidateIds.has(e.candidate_id)),
    [dataStore.events, filteredCandidateIds]
  );

  // The funnel is a cohort: candidates who applied inside the global date
  // range. The other filters are already applied via filteredCandidates.
  const funnelCandidates = useMemo(() => {
    const { startDate, endDate } = filters.dateRange;
    return filteredCandidates.filter(c => c.applied_at && isWithinInterval(c.applied_at, { start: startDate, end: endDate }));
  }, [filteredCandidates, filters.dateRange]);

  // Says which measure this is: the Recruiter page and Pipeline targets count
  // candidates who ENTERED each stage in the range and reached the very next
  // one; this funnel counts an applied cohort at each stage it reached or
  // went past (reaching Onsite counts at Screen and HM screen too).
  const funnelCohortLabel = useMemo(() => {
    const { startDate, endDate } = filters.dateRange;
    return `Applied ${format(startDate, 'MMM d')} – ${format(endDate, 'MMM d, yyyy')} · reached this stage or later`;
  }, [filters.dateRange]);

  // Events must be restricted to the cohort too: createPipelineStages derives
  // each candidate's max stage from events first, so unfiltered events would
  // pull every candidate back into the funnel.
  const funnelEvents = useMemo(() => {
    const ids = new Set(funnelCandidates.map(c => c.candidate_id));
    return filteredEvents.filter(e => ids.has(e.candidate_id));
  }, [filteredEvents, funnelCandidates]);

  const pipelineStages = useMemo(
    () => createPipelineStages(funnelCandidates, dataStore.config.stageMapping, funnelEvents),
    [funnelCandidates, dataStore.config.stageMapping, funnelEvents]
  );

  // Open reqs still assigned to recruiters the ATS marks disabled (they left).
  // Surfaced on the capacity panel so someone reassigns them.
  const departedOpenReqs = useMemo(() => {
    const statusById = new Map(dataStore.users.map(u => [u.user_id, u.recruiter_status]));
    return filteredRequisitions.filter(r => {
      if (!isOpenReq(r)) return false;
      const status = statusById.get(r.recruiter_id);
      return status != null && !isActiveRecruiterStatus(status) && status !== 'inactive';
    }).length;
  }, [filteredRequisitions, dataStore.users]);

  // An offer is active while the candidate has neither accepted nor declined
  // it (offerOutcomeOf: the one rule every offer metric shares). The previous
  // test kept candidate declines in the count for years.
  const activeOffersCount = useMemo(() => {
    return filteredCandidates.filter(c => c.offer_extended_at && offerOutcomeOf(c).outcome === 'pending').length;
  }, [filteredCandidates]);

  // Expected hires: weight each pending offer by best-available historical
  // accept rate (HM×Level → HM → Function×Level → Function → Recruiter →
  // Region → Overall, with MIN_SAMPLE=5). The offers scored are the filtered
  // view; the lookup and the history are the whole org (review queues
  // excluded), because a filter that dropped the HM's other reqs left an
  // offer with five decided precedents scored as "no data".
  const expectedHiresResult = useMemo(
    () => computeExpectedHires(hiringRequisitions(dataStore.requisitions, dataStore.config), filteredCandidates, dataStore.candidates),
    [dataStore.requisitions, dataStore.config, filteredCandidates, dataStore.candidates]
  );

  const openReqsCount = useMemo(() => {
    return filteredRequisitions.filter(r => isOpenReq(r)).length;
  }, [filteredRequisitions]);

  // ── Workload & capacity ──────────────────────────────────────────

  const hmMetrics = useMemo(() => {
    if (workerCC?.hmMetricsMap) {
      return new Map(Object.entries(workerCC.hmMetricsMap));
    }
    if (process.env.NODE_ENV === 'production' && !state.workerCCDone) {
      return new Map<string, HMWorkloadMetrics>();
    }
    const hmMetricsMap = new Map<string, HMWorkloadMetrics>();
    try {
      if (!factTables) return hmMetricsMap;
      const hmReqRollups = buildHMReqRollups(factTables, dataStore.users);
      const hmRollups = buildHMRollups(factTables, dataStore.users, hmReqRollups);
      for (const rollup of hmRollups) {
        const feedbackMedianDays = rollup.latencyMetrics.feedbackLatency.median;
        // Data truth: no measured median stays null — never a stand-in 48h.
        const avgFeedbackHours = feedbackMedianDays !== null ? feedbackMedianDays * 24 : null;
        hmMetricsMap.set(rollup.hmUserId, { avgFeedbackHours, rejectionRate: null });
      }
    } catch (e) {
      console.warn('Could not compute HM metrics for workload analysis:', e);
    }
    return hmMetricsMap;
  }, [workerCC?.hmMetricsMap, state.workerCCDone, factTables, dataStore.users]);

  const storeRows = interviewStore?.store ?? dataStore;
  const storeBookedKits = interviewStore?.bookedKits;
  const workloadAnalysis = useMemo(() => {
    if (workerCC?.workloadAnalysis) return workerCC.workloadAnalysis;
    if (process.env.NODE_ENV === 'production' && !state.workerCCDone) return null;
    if (!dataStore.requisitions.length) return null;
    // Screens held, from the store's interview classification (kept per
    // array) narrowed to this view, at the clock the trends were worked out at.
    const asOf = state.weeklyTrendsAsOf ?? new Date();
    const interviews = interviewSittingsForView({
      store: { events: storeRows.events, candidates: storeRows.candidates },
      viewCandidates: dataStore.candidates,
      config: dataStore.config,
      users: dataStore.users,
      bookedKits: storeBookedKits,
      asOf,
    });
    return analyzeWorkload(
      dataStore.requisitions,
      dataStore.candidates,
      dataStore.users,
      hmMetrics,
      DEFAULT_WORKLOAD_CONFIG,
      undefined,
      observeScreenLoad(interviews, DEFAULT_WORKLOAD_CONFIG.screenObservationWeeks, asOf)
    );
  }, [workerCC?.workloadAnalysis, state.workerCCDone, state.weeklyTrendsAsOf, dataStore.requisitions, dataStore.candidates, dataStore.config, dataStore.users, storeRows.events, storeRows.candidates, storeBookedKits, hmMetrics]);

  const recruiterTeamLookup = useMemo(() => {
    const lookup = new Map<string, string>();
    if (overview?.recruiterSummaries) {
      for (const r of overview.recruiterSummaries) {
        lookup.set(r.recruiterId, r.team || 'Talent Acquisition');
      }
    }
    return lookup;
  }, [overview]);

  // Active recruiter IDs — only recruiters with recent activity (enrichment-aware)
  const activeRecruiterIds = useMemo(() => {
    // CSV imports may carry no users table; then every recruiter with a
    // summary is the team.
    if (dataStore.users.length === 0) {
      return new Set((overview?.recruiterSummaries ?? []).map(r => r.recruiterId));
    }
    return new Set(getActiveRecruiters(dataStore.users).map(u => u.user_id));
  }, [dataStore.users, overview?.recruiterSummaries]);

  const teamCapacity: TeamCapacity[] = useMemo(() => {
    if (!workloadAnalysis || workloadAnalysis.blocked) {
      if (!overview?.recruiterSummaries) return [];
      const teamMap = new Map<string, TeamCapacity>();
      // Filter to active recruiters only for capacity rebalancer
      const activeSummaries = overview.recruiterSummaries.filter(r => activeRecruiterIds.has(r.recruiterId));
      for (const r of activeSummaries) {
        const team = r.team || 'Talent Acquisition';
        const existing = teamMap.get(team);
        // Open today, as the panel reads it ("open reqs") and as the workload
        // path counts it. activeReqLoad is the window's divisor: with a past
        // range it leaves out reqs opened after the range.
        const reqLoad = r.aging.openReqCount;
        if (existing) {
          existing.headcount += 1;
          existing.openReqs += reqLoad;
        } else {
          teamMap.set(team, {
            team,
            totalCapacity: 0,
            usedCapacity: 0,
            utilization: 0,
            headcount: 1,
            openReqs: reqLoad,
          });
        }
      }
      return Array.from(teamMap.values());
    }
    // Filter workload summaries to active recruiters
    const activeSummaries = workloadAnalysis.recruiterSummaries.filter(
      (r: any) => activeRecruiterIds.has(r.recruiterId)
    );
    return createTeamCapacityFromWorkload(activeSummaries, recruiterTeamLookup);
  }, [workloadAnalysis, overview, recruiterTeamLookup, activeRecruiterIds]);

  const recruiterDetails = useMemo(() => {
    if (!workloadAnalysis || workloadAnalysis.blocked) {
      if (!overview?.recruiterSummaries) return [];
      // Filter to active recruiters for capacity rebalancer
      return overview.recruiterSummaries
        .filter(r => activeRecruiterIds.has(r.recruiterId))
        .map(r => ({
          recruiterId: r.recruiterId,
          recruiterName: r.recruiterName,
          team: r.team || 'Talent Acquisition',
          openReqs: r.aging.openReqCount,
          demandWU: 0,
          capacityWU: 0,
          utilization: 0,
        }));
    }
    return workloadAnalysis.recruiterSummaries
      .filter((r: any) => activeRecruiterIds.has(r.recruiterId))
      .map((r: any) => ({
        recruiterId: r.recruiterId,
        recruiterName: r.recruiterName,
        team: recruiterTeamLookup.get(r.recruiterId) || 'Talent Acquisition',
        openReqs: r.reqCount,
        demandWU: Math.round(r.totalHours),
        capacityWU: Math.round(r.capacityHours),
        utilization: r.utilization,
      }));
  }, [workloadAnalysis, overview, recruiterTeamLookup, activeRecruiterIds]);

  return {
    datasetId,
    activeCandidateCount,
    activeCandidateIds,
    openOrHoldReqIds,
    openReqsToday,
    looksFinishedReqs,
    onHoldReqCount,
    openAge,
    scopedHmFriction,
    reqHealthAssessments,
    reqHealthScoreByReqId,
    filteredRequisitions,
    openReqCount,
    filteredReqHealth,
    stalledReqCount,
    zombieReqCount,
    kpiMetrics,
    filteredCandidates,
    scopeCandidates,
    unifiedActions,
    openActions,
    paceReport: workerCC?.pace,
    bottlenecks,
    pipelineStages,
    funnelCohortLabel,
    departedOpenReqs,
    activeOffersCount,
    expectedHiresResult,
    openReqsCount,
    hmMetrics,
    workloadAnalysis,
    teamCapacity,
    recruiterDetails,
  };
}
