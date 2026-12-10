import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { FileText, Target } from 'lucide-react';
import { useDashboard } from '../../../hooks/useDashboardContext';
import { reqMatchesFilters } from '../../../services/filterUtils';
import { getOpenReqs, officeOf } from '../../../services/enrichment/selectors';
import { hiringRequisitions } from '../../../services/requisitionPurpose';
import { assessAllReqHealth } from '../../../services/reqHealthService';
import { EmptyStateV2 } from '../EmptyStateV2';
import { NA } from '../format';
import { useMask } from '../../../contexts/DataMaskingContext';
import { useAuth } from '../../../../contexts/AuthContext';
import { useOpenReqTargets } from '../../../hooks/useOpenReqTargets';
import { resolvePlanTarget, type PlanTarget } from './planTarget';
import { PrimaryRecommendationCard } from './PrimaryRecommendationCard';
import { ForwardPlanCard } from './ForwardPlanCard';
import { StagePlanTable } from './StagePlanTable';
import { ShowYourWorkDrawer, ShowYourWorkButton } from './ShowYourWorkDrawer';
import { PlanControlsPanel } from './PlanControlsPanel';
import { activePipelineByStage, computeOnTrackPlanScenario } from '../../../services/onTrackPlanService';
import { getCohortBenchmark } from '../../../services/forecastingService';
import { inferCapacity } from '../../../services/capacityInferenceService';
import { computeObservedInflow } from '../../../services/pipelineSimulator';
import { computeWaterfall, precomputeWaterfallRange, queryPrecomputed, findNearestFeasibleDate, findEtaDate } from '../../../services/waterfallEngine';
import { PlanCardSummary, PlanReqTitle } from './PlanCardSummary';
import { TargetDateSlider } from './TargetDateSlider';
import type { PlanOverrides } from '../../../types/onTrackPlanTypes';
import { formatUTCDate, toUTCDateOnly, CONSTRAINT_LABELS } from '../../../types/onTrackPlanTypes';
import { InfeasibleError } from '../../../types/waterfallTypes';
import { InfeasibleCard } from './InfeasibleCard';
import type { Requisition } from '../../../types/entities';
import { CandidateDisposition } from '../../../types/entities';
import { useSoWhatRegister } from '../../../hooks/useSoWhat';
import { collectKeyPaths } from '../../../services/soWhatScrubber';
import type { PageFactPack } from '../../../types/soWhatTypes';
import { ReqSearchCombobox } from './ReqSearchCombobox';
import { ReqTriageGrid } from './ReqTriageGrid';
import { ownReqNumber, reqDisplayId, reqHeading } from '../../../services/reqDisplay';
import { useMetricsReadiness } from '../../../hooks/useMetricsReadiness';
import { useForecastingBenchmarks } from '../../../hooks/useForecastingBenchmarks';
import type { ForecastingBenchmarks } from '../../../types/forecastingTypes';
import type { CalibrationMetrics } from '../../../types/onTrackPlanTypes';
import { ChartSkeletonV2, TableSkeletonV2 } from '../ChartSkeletonV2';
import { SubViewHeader } from '../SubViewHeader';
import { Notice } from '../../common/controls';
import { SharedTargetsNotice } from '../common/SharedTargetsNotice';
import { ON_TRACK_PAGE_HELP } from '../../../help/pageHelp';
import { useIsMobile } from '../../../hooks/useIsMobile';
import { relatedPages } from '../pageMeta';
import { PlanVerdict } from '../plan/PlanVerdict';
import { makeActionableRecruiterFilter } from '../../../services/enrichment/selectors';
import { buildOnTrackVerdict } from './onTrackVerdict';
import type { ReqHealthStatus } from '../../../types/dataHygieneTypes';

const PAGE_TITLE = 'On-track plan';


function OnTrackPlanTabV2({ initialReqId }: { initialReqId?: string }) {
  const { state } = useDashboard();
  const location = useLocation();
  const navigate = useNavigate();
  const [selectedReqId, setSelectedReqId] = useState<string | null>(initialReqId ?? null);
  const [showDrawer, setShowDrawer] = useState(false);
  // Whether a req's plan is on screen (not its building skeleton): only then
  // does a phone's ⋯ menu offer Show your work.
  const [planShown, setPlanShown] = useState(false);
  const phone = useIsMobile();
  const moreRef = useRef<HTMLButtonElement | null>(null);
  const manualClearRef = useRef(false);
  const prevFilterKeyRef = useRef('');

  const { requisitions, candidates, events, users, config } = state.dataStore;
  const filters = state.filters;
  const hmFriction = state.hmFriction ?? [];

  // --- Filter integration ---
  // The app's one rule for "open": the enrichment's inferred status, the same
  // call Forecasting makes (forecastingService). The raw ATS status kept reqs
  // that already hold a hire (inferred 'closed_filled'), so this page planned
  // 40 reqs where Forecasting and Capacity counted 14.
  const openReqs = useMemo(
    () => getOpenReqs(hiringRequisitions(requisitions, config)),
    [requisitions, config]
  );

  const filteredOpenReqs = useMemo(
    () => openReqs.filter(r => reqMatchesFilters(r, filters)),
    [openReqs, filters]
  );

  // Health assessments for triage grid + combobox badges
  const healthMap = useMemo(() => {
    const assessments = assessAllReqHealth(requisitions, candidates, events);
    return new Map(assessments.map(a => [a.reqId, a]));
  }, [requisitions, candidates, events]);

  // Active candidates per req (the Forecasting predicate: disposition Active),
  // and beside each count the ids it counted (the evidence the triage grid
  // opens). Every candidate ever on the req is carried too, for the drawer.
  const { candidateCountMap, candidateIdsByReq, everIdsByReq } = useMemo(() => {
    const counts = new Map<string, number>();
    const ids = new Map<string, string[]>();
    const ever = new Map<string, string[]>();
    for (const c of candidates) {
      const everList = ever.get(c.req_id);
      if (everList) everList.push(c.candidate_id); else ever.set(c.req_id, [c.candidate_id]);
      if (c.disposition !== CandidateDisposition.Active) continue;
      counts.set(c.req_id, (counts.get(c.req_id) || 0) + 1);
      const list = ids.get(c.req_id);
      if (list) list.push(c.candidate_id); else ids.set(c.req_id, [c.candidate_id]);
    }
    return { candidateCountMap: counts, candidateIdsByReq: ids, everIdsByReq: ever };
  }, [candidates]);

  // --- Manual-clear guard ---
  // Normalized filter key: sort arrays to avoid false resets from order noise
  const filterKey = useMemo(() => {
    const s = (arr?: string[]) => arr?.slice().sort() ?? [];
    return JSON.stringify([
      s(filters.recruiterIds), s(filters.hiringManagerIds), s(filters.functions as unknown as string[]),
      s(filters.businessUnits), s(filters.costCenters), s(filters.jobFamilies), s(filters.levels), s(filters.regions),
    ]);
  }, [filters]);

  useEffect(() => {
    if (filterKey !== prevFilterKeyRef.current) {
      prevFilterKeyRef.current = filterKey;
      manualClearRef.current = false;
    }
  }, [filterKey]);

  // --- Selection precedence ---

  // 1. URL/deep-link always wins
  useEffect(() => {
    if (initialReqId) {
      setSelectedReqId(initialReqId);
      manualClearRef.current = false;
    }
  }, [initialReqId]);

  // 2. Auto-select only when exactly 1 filtered match, no selection, and not manually cleared
  useEffect(() => {
    if (filteredOpenReqs.length === 1 && !selectedReqId && !manualClearRef.current) {
      setSelectedReqId(filteredOpenReqs[0].req_id);
    }
  }, [filteredOpenReqs, selectedReqId]);

  // --- URL sync with replace ---
  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const currentUrlReq = params.get('req');
    if (selectedReqId) {
      if (currentUrlReq === selectedReqId) return;
      params.set('req', selectedReqId);
    } else {
      if (!currentUrlReq) return;
      params.delete('req');
    }
    const qs = params.toString();
    navigate(`${location.pathname}${qs ? `?${qs}` : ''}`, { replace: true });
  }, [selectedReqId, location.pathname, location.search, navigate]);

  // --- Handlers ---
  const handleSelect = useCallback((reqId: string) => {
    setSelectedReqId(reqId);
    manualClearRef.current = false;
  }, []);

  const handleClear = useCallback(() => {
    setSelectedReqId(null);
    manualClearRef.current = true;
  }, []);

  // "No data loaded" is a claim about the data: rows may still be landing, or
  // the metrics pass may not have finished. While either is true the screen
  // pulses instead. One rule for every screen: hooks/useMetricsReadiness.
  const { computing } = useMetricsReadiness(state);

  // The benchmark pass every plan is built on. One pass per dataset, off the
  // main thread, started as soon as this tab mounts — not inside the commit
  // that mounts the plan panel, which is what made picking a req freeze the
  // tab (the dropdown could not even close). See hooks/useForecastingBenchmarks.
  const { benchmarks, calibrationMetrics, status: benchmarksStatus } =
    useForecastingBenchmarks(state);

  const selectedReq = selectedReqId ? requisitions.find(r => r.req_id === selectedReqId) : null;
  const isOutsideFilters = selectedReq != null && !filteredOpenReqs.some(r => r.req_id === selectedReqId);

  // The page header, the same in every state. With a req open it carries the
  // switcher; the req itself is named once, as the plan's title below. On a
  // phone the switcher is the page's own full-width row under the header,
  // and Show your work sits in the header's ⋯ menu.
  const switcher = (phoneRow: boolean) => (
    <ReqSearchCombobox
      compact
      fullWidth={phoneRow}
      openReq={phoneRow ? selectedReq : null}
      reqs={filteredOpenReqs}
      healthMap={healthMap}
      candidateCountMap={candidateCountMap}
      selectedReqId={selectedReqId}
      onSelect={handleSelect}
      onClear={handleClear}
      users={users}
    />
  );
  const header = (
    <SubViewHeader
      title={PAGE_TITLE}
      related={relatedPages('plan:on-track')}
      navId="plan:on-track"
      helpContent={ON_TRACK_PAGE_HELP}
      actions={selectedReq && config.featureFlags?.onTrackPlanV1 ? switcher(false) : undefined}
      phoneActions={null}
      moreItems={selectedReq && planShown ? [
        { label: 'Show your work', icon: <FileText className="h-4 w-4" aria-hidden="true" />, onSelect: () => setShowDrawer(true) },
      ] : undefined}
      moreRef={moreRef}
    />
  );

  // Feature flag guard
  if (!config.featureFlags?.onTrackPlanV1) {
    return (
      <div className="space-y-6">
        {header}
        <EmptyStateV2
          className="glass-panel px-6"
          icon={Target}
          title="Not enabled yet"
          description="This feature is not yet enabled."
        />
      </div>
    );
  }

  // Still loading rows / still computing: pulse, do not prompt for an import.
  if (!requisitions.length && computing) {
    return (
      <div className="space-y-6" data-testid="on-track-plan-skeleton">
        {header}
        <div className="glass-panel p-4">
          <TableSkeletonV2 rows={6} />
        </div>
      </div>
    );
  }

  // No data state
  if (!requisitions.length) {
    return (
      <div className="space-y-6">
        {header}
        <EmptyStateV2
          className="glass-panel px-6"
          icon={Target}
          title="No data loaded"
          description="Import your recruiting data to use On-Track Planning."
        />
      </div>
    );
  }

  return (
    <div className="space-y-6" data-section="on-track-plan">
      {header}

      {/* A phone's switcher: the page's one control row while a req is open. */}
      {phone && selectedReq && switcher(true)}

      {/* Notice when selected req is outside active filters */}
      {isOutsideFilters && (
        <Notice compact tone="warning">
          Selected req is outside active filters.
        </Notice>
      )}

      {!selectedReq ? (
        <ReqTriageGrid
          reqs={filteredOpenReqs}
          healthMap={healthMap}
          candidateCountMap={candidateCountMap}
          candidateIdsByReq={candidateIdsByReq}
          everIdsByReq={everIdsByReq}
          users={users}
          targetTotalTTF={config.pipelineBenchmarks.targetTotalTTF}
          onSelect={handleSelect}
        />
      ) : benchmarksStatus === 'error' ? (
        <EmptyStateV2
          className="glass-panel px-6"
          title="The plan could not be built"
          description="The benchmarks this plan is measured against could not be computed from the loaded data."
        />
      ) : benchmarks === null ? (
        <PlanBuildingSkeleton req={selectedReq} healthStatus={healthMap.get(selectedReq.req_id)?.status} />
      ) : benchmarks.global.medianTTF === null ? (
        <EmptyStateV2
          className="glass-panel px-6"
          title="No time to fill to plan against yet"
          description="Not one hire in your data has both the opening it filled and a hire date, so there is no measured time to fill. The plan appears once one does."
        />
      ) : (
        <OnTrackPlanContent
          req={selectedReq}
          healthStatus={healthMap.get(selectedReq.req_id)?.status}
          requisitions={requisitions}
          candidates={candidates}
          events={events}
          users={users}
          config={config}
          hmFriction={hmFriction}
          benchmarks={benchmarks}
          calibrationMetrics={calibrationMetrics}
          lastImportAt={state.dataStore.lastImportAt}
          showDrawer={showDrawer}
          onShowDrawer={() => setShowDrawer(true)}
          onCloseDrawer={() => setShowDrawer(false)}
          onDrawerAfterClose={() => { if (phone) moreRef.current?.focus(); }}
          onPlanShown={setPlanShown}
        />
      )}
    </div>
  );
}

/**
 * The plan panel while the shared benchmark pass is still running.
 *
 * Shaped like what replaces it — the primary recommendation card, then the
 * stage waterfall — so the layout does not jump when the real plan lands. The
 * sentence is the point: the previous build showed nothing at all, and the user
 * read a multi-minute calculation as a hang.
 */
function PlanBuildingSkeleton({ req, healthStatus }: { req: Requisition; healthStatus?: ReqHealthStatus }) {
  // A phone's switcher row already names the req.
  const phone = useIsMobile();
  return (
    <div className="space-y-4" data-testid="on-track-plan-building">
      <PlanReqTitle reqTitle={reqHeading(req)} reqId={req.req_id} healthStatus={healthStatus} hideName={phone} />
      <p className="text-sm text-muted-foreground" role="status" aria-live="polite">
        Building the plan for {ownReqNumber(req) ?? req.req_title} — usually a few seconds on large orgs.
      </p>
      <div className="glass-panel p-4">
        <ChartSkeletonV2 height={140} bars={3} />
      </div>
      <div className="glass-panel p-4">
        <TableSkeletonV2 rows={6} />
      </div>
    </div>
  );
}

interface OnTrackPlanContentProps {
  req: Requisition;
  healthStatus?: ReqHealthStatus;
  requisitions: Requisition[];
  candidates: import('../../../types/entities').Candidate[];
  events: import('../../../types/entities').Event[];
  users: import('../../../types/entities').User[];
  config: import('../../../types/config').DashboardConfig;
  hmFriction: import('../../../types/metrics').HiringManagerFriction[];
  benchmarks: ForecastingBenchmarks;
  calibrationMetrics: CalibrationMetrics | undefined;
  lastImportAt: Date | null;
  showDrawer: boolean;
  onShowDrawer: () => void;
  onCloseDrawer: () => void;
  /** Runs once Show your work has closed (a phone hands focus back to ⋯). */
  onDrawerAfterClose?: () => void;
  /** Told when the plan itself is on screen, and when it leaves. */
  onPlanShown?: (shown: boolean) => void;
}

/**
 * Resolves the one target this page grades against (the Open Req Status
 * target: team override, else ATS target, else the time-to-fill goal), then
 * mounts the plan. While shared targets load, the plan waits behind the
 * building skeleton: a verdict built on a target that may change is worse
 * than a short wait.
 */
function OnTrackPlanContent(props: OnTrackPlanContentProps) {
  const { req, config, healthStatus } = props;
  const { currentOrg } = useAuth();
  const orgId = currentOrg?.id;
  const shared = useOpenReqTargets(orgId, [req.req_id]);
  const baseTarget = resolvePlanTarget(req, config, {
    enabled: !!orgId,
    ready: shared.ready,
    error: shared.error,
    override: shared.values.get(req.req_id),
  });
  if (baseTarget.state === 'loading') {
    return <PlanBuildingSkeleton req={req} healthStatus={healthStatus} />;
  }
  return <OnTrackPlanBody {...props} baseTarget={baseTarget} onRetryTargets={shared.reload} />;
}

function OnTrackPlanBody({
  req, healthStatus, requisitions, candidates, events, users, config, hmFriction,
  benchmarks, calibrationMetrics,
  lastImportAt, showDrawer, onShowDrawer, onCloseDrawer, onDrawerAfterClose, onPlanShown, baseTarget, onRetryTargets,
}: OnTrackPlanContentProps & { baseTarget: PlanTarget; onRetryTargets: () => unknown }) {
  // Override state — session-only what-if exploration
  const [overrides, setOverrides] = useState<PlanOverrides>({});
  const phone = useIsMobile();

  useEffect(() => {
    onPlanShown?.(true);
    return () => onPlanShown?.(false);
  }, [onPlanShown]);

  // Reset overrides when the selected req changes
  useEffect(() => { setOverrides({}); }, [req.req_id]);

  // Tier 1 (benchmarks) and Tier 1b (calibration) arrive as props: they are one
  // shared pass per dataset, computed off the main thread by
  // hooks/useForecastingBenchmarks. They used to be two `useMemo`s here, which
  // ran during the commit that mounted this panel and recomputed on every
  // re-open because this component unmounts.

  const roleProfile = useMemo(() => ({
    // Boundary coercion: null → 'Unspecified' at the report boundary.
    function: req.function ?? 'Unspecified',
    level: req.level ?? 'Unspecified',
    locationType: req.location_type ?? 'Unspecified',
    jobFamily: req.job_family ?? 'Unspecified',
    office: officeOf(req) ?? undefined,
    hiringManagerId: req.hiring_manager_id,
  }), [req]);

  const benchmarkForControls = useMemo(() => {
    try {
      return getCohortBenchmark(roleProfile, benchmarks).benchmark;
    } catch {
      return null;
    }
  }, [roleProfile, benchmarks]);

  // Build current pipeline by stage for this req
  // Active pipeline by stage: the counts the plan runs on and, beside each,
  // the candidates it counted (one predicate, in the service).
  const activePipeline = useMemo(() => activePipelineByStage(candidates, req.req_id), [candidates, req.req_id]);
  const currentPipeline = activePipeline.counts;
  const currentPipelineIds = activePipeline.idsByStage;

  // Headline counts. Total is every candidate ever on the req; active is the
  // ones still in play. A single "252 candidates" hides which of the two it is.
  const candidateCounts = useMemo(() => {
    let total = 0;
    let active = 0;
    for (const c of candidates) {
      if (c.req_id !== req.req_id) continue;
      total += 1;
      if (c.disposition === 'Active') active += 1;
    }
    return { total, active };
  }, [candidates, req.req_id]);

  // Shared scenario input (stable ref unless data changes)
  const scenarioInput = useMemo(() => ({
    plan: {
      reqId: req.req_id,
      // One target source for the app (services/openReqTargets.resolveReqTarget):
      // team override, else the ATS target, else the time-to-fill goal (opened
      // date + the configured goal). The goal is a labelled goal, never a
      // recorded date: baseTarget.sourceLabel travels with it wherever the
      // page states the target. No opened date and no other target stays null.
      targetStartDate: baseTarget.date,
      roleProfile,
      currentPipelineByStage: currentPipeline,
      currentCandidateIdsByStage: currentPipelineIds,
      openedAt: req.opened_at,
      recruiterId: req.recruiter_id,
      hmId: req.hiring_manager_id,
    },
    benchmarks,
    hmFriction,
    config,
    events,
    candidates,
    requisitions,
    users,
    calibrationMetrics,
    // "Today" is the data date, as on Forecasting.
    asOfDate: lastImportAt ?? undefined,
  }), [req, roleProfile, benchmarks, currentPipeline, currentPipelineIds, hmFriction, config, events, candidates, requisitions, users, calibrationMetrics, baseTarget.date, lastImportAt]);

  // Tier 2: per-req kernel (scenario wrapper applies overrides + computes feasibility)
  const { plan, feasibility } = useMemo(() => {
    const t0 = performance.now();
    const result = computeOnTrackPlanScenario(scenarioInput, overrides);
    const elapsed = performance.now() - t0;
    if (elapsed > 150) {
      console.warn(`[OnTrackPlan] computeOnTrackPlanScenario took ${elapsed.toFixed(0)}ms (budget: 150ms)`);
    }
    return result;
  }, [scenarioInput, overrides]);

  // The target the page grades against: the resolved target, or a session-only
  // what-if override. Null when neither exists — no plan is shown against a
  // date that does not exist.
  const waterfallTargetDate = useMemo(() => {
    if (overrides.targetStartDate !== undefined) return overrides.targetStartDate;
    return baseTarget.date;
  }, [overrides.targetStartDate, baseTarget.date]);
  // Where that date comes from, said wherever the page states it.
  const targetSource = overrides.targetStartDate !== undefined ? 'what-if date' : baseTarget.sourceLabel;

  // ===== WATERFALL v3 =====

  // Capacity profile for this req
  // No opened date, no window: a made-up 90 days would invent the capacity.
  const capacityProfile = useMemo(() => {
    if (!req.opened_at) return null;
    try {
      return inferCapacity({
        reqId: req.req_id, recruiterId: req.recruiter_id, hmId: req.hiring_manager_id,
        dateRange: { start: req.opened_at, end: new Date() },
        events, candidates, requisitions, users,
      }, config.stageMapping);
    } catch { return null; }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [req.req_id, lastImportAt]);

  // Observed weekly inflow for SOURCING stage volume
  const observedInflow = useMemo(() =>
    computeObservedInflow(req.req_id, candidates, events),
    [req.req_id, candidates, events]
  );

  // Recruiter + HM display names. Masked here so the commitment owners the
  // plan prints follow the same privacy toggle as every other person label.
  const { mask } = useMask();
  const recruiterName = useMemo(() => {
    const u = users.find(usr => usr.user_id === req.recruiter_id);
    return u?.name ? mask(u.name, 'name') : null;
  }, [users, req.recruiter_id, mask]);

  const hmName = useMemo(() => {
    const u = users.find(usr => usr.user_id === req.hiring_manager_id);
    return u?.name ? mask(u.name, 'name') : null;
  }, [users, req.hiring_manager_id, mask]);

  // The answer card: the kernel's verdict (P75 ETA vs the target it graded).
  const verdict = useMemo(() => buildOnTrackVerdict({
    plan,
    targetDate: waterfallTargetDate,
    targetSource,
    recruiterId: req.recruiter_id ?? null,
    recruiterName,
    recruiterIsActionable: makeActionableRecruiterFilter(users)(req.recruiter_id),
  }), [plan, waterfallTargetDate, targetSource, req.recruiter_id, recruiterName, users]);

  // Precomputed waterfall range (180 days)
  const precomputedRange = useMemo(() => {
    if (!benchmarkForControls) return null;
    try {
      return precomputeWaterfallRange({
        targetHires: 1,
        currentPipelineByStage: currentPipeline,
        currentCandidateIdsByStage: currentPipelineIds,
        benchmark: benchmarkForControls,
        capacityProfile,
        recruiterId: req.recruiter_id,
        hmId: req.hiring_manager_id,
        recruiterName,
        hmName,
        asOfDate: toUTCDateOnly(new Date()),
        observedWeeklyInflow: observedInflow,
      }, 180);
    } catch { return null; }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lastImportAt, req.req_id]);

  // Current waterfall (from slider or committed target)
  const { waterfallResult, waterfallError } = useMemo(() => {
    if (!benchmarkForControls || !waterfallTargetDate) return { waterfallResult: null, waterfallError: null };
    if (precomputedRange) {
      const cached = queryPrecomputed(precomputedRange, waterfallTargetDate);
      if (cached !== undefined) {
        if (cached === null) {
          // Infeasible date from cache — surface as error so InfeasibleCard renders
          return {
            waterfallResult: null,
            waterfallError: new InfeasibleError('calendar', 'SOURCING', 'Not enough calendar days to complete all stages by this date.'),
          };
        }
        return { waterfallResult: cached, waterfallError: null as InfeasibleError | null };
      }
    }
    try {
      const wf = computeWaterfall({
        targetStartDate: waterfallTargetDate,
        targetHires: 1,
        currentPipelineByStage: currentPipeline,
        currentCandidateIdsByStage: currentPipelineIds,
        benchmark: benchmarkForControls,
        capacityProfile,
        recruiterId: req.recruiter_id,
        hmId: req.hiring_manager_id,
        recruiterName,
        hmName,
        asOfDate: toUTCDateOnly(new Date()),
        observedWeeklyInflow: observedInflow,
      });
      return { waterfallResult: wf, waterfallError: null as InfeasibleError | null };
    } catch (e) {
      if (e instanceof InfeasibleError) return { waterfallResult: null, waterfallError: e };
      return { waterfallResult: null, waterfallError: null as InfeasibleError | null };
    }
  }, [precomputedRange, waterfallTargetDate, benchmarkForControls, currentPipeline, currentPipelineIds, capacityProfile, req.recruiter_id, req.hiring_manager_id, recruiterName, hmName, observedInflow]);

  // Nearest feasible date (for infeasible card)
  const nearestFeasible = useMemo(() => {
    if (!precomputedRange) return null;
    return findNearestFeasibleDate(precomputedRange);
  }, [precomputedRange]);

  // Earliest achievable target — the first on_track or at_risk date in the sweep
  const etaDate = useMemo(() => {
    if (!precomputedRange) return null;
    return findEtaDate(precomputedRange);
  }, [precomputedRange]);

  // The sweep only names a date when some target inside the next 180 days is
  // achievable. When none is, the projection still exists — the plan kernel's
  // P75 ETA — so the marker is drawn from that instead of disappearing.
  const etaMarkerDate = useMemo(
    () => etaDate ?? plan.etaP75,
    [etaDate, plan.etaP75],
  );
  // The marker names the date it is: the sweep's earliest achievable target,
  // or, when the sweep has none, the 75% confidence date standing in for it.
  const etaMarkerSource = etaDate ? 'earliest-target' : 'p75';
  // What the forward plan offers as a target: the earliest achievable target
  // when the sweep found one. When the sweep graded every date and none can
  // be met, the 75% date would land on an off-track target, so nothing is
  // offered; with no sweep at all, the 75% date is offered by that name.
  const sweepGraded = useMemo(
    () => !!precomputedRange && Array.from(precomputedRange.results).some(([, wf]) => wf?.overallStatus != null),
    [precomputedRange],
  );
  const offeredTarget = etaDate ?? (sweepGraded ? null : plan.etaP75);
  const offeredTargetName = etaDate ? 'the earliest achievable target' : 'the 75% confidence date';

  // Header line: the verdict badge covers a req with a target; a req without
  // one states the projection here instead of saying nothing. "Projected" is
  // the P50 date, the one the card below leads with — the P75 date read as a
  // second, contradicting projection a line above it.
  const statusLine = waterfallTargetDate
    ? undefined
    : `No target date \u00b7 projected ${plan.etaP50 ? formatUTCDate(plan.etaP50) : NA}`;

  // Adopting the offered date is the same session-only override the slider
  // sets; Plan Controls is what commits it. Only an achievable date (or, with
  // no sweep, the named 75% date) is offered.
  const handleUseTargetDate = useCallback((d: Date) => {
    setOverrides(prev => ({ ...prev, targetStartDate: d }));
  }, []);

  // "So what?" copilot — register fact pack for this page
  const soWhatFactPack = useMemo<PageFactPack | null>(() => {
    const data = {
      requisition: {
        req_id: req.req_id,
        title: req.req_title,
        target_start_date: waterfallTargetDate ? formatUTCDate(waterfallTargetDate) : null,
        target_source: waterfallTargetDate ? targetSource : null,
        recruiter: req.recruiter_id,
        hiring_manager: req.hiring_manager_id,
      },
      verdict: {
        // 'no-target-date' when the req has no committed target start date — the
        // plan makes no on-track claim in that case.
        status: plan.status,
        eta_p50: plan.etaP50 ? formatUTCDate(plan.etaP50) : null,
        eta_p75: plan.etaP75 ? formatUTCDate(plan.etaP75) : null,
        eta_days_p50: plan.etaDaysP50,
        eta_days_p75: plan.etaDaysP75,
        confidence: plan.confidence,
        primary_constraint: plan.primaryConstraint,
      },
      constraints: plan.constraints.map(c => ({
        type: c.constraintType,
        gap_ratio: c.gapRatio,
        required: c.required,
        available: c.available,
        stage: c.stage,
      })),
      primary_recommendation: plan.primaryRecommendation ? {
        action: plan.primaryRecommendation.action,
        why: plan.primaryRecommendation.why,
        eta_delta_p75: plan.primaryRecommendation.etaDeltaDaysP75,
        eta_delta_p50: plan.primaryRecommendation.etaDeltaDaysP50,
        cost: plan.primaryRecommendation.cost,
        time_to_effect: plan.primaryRecommendation.timeToEffect,
        constraint_type: plan.primaryRecommendation.constraintType,
      } : null,
      alternative_count: plan.alternativeRecommendations.length,
      milestones: plan.milestones.slice(0, 6).map(m => ({
        stage: m.stage,
        required_p75: m.requiredP75,
        current: m.current,
        gap: m.gap,
        milestone_date_p75: m.milestoneDateP75 ? formatUTCDate(m.milestoneDateP75) : null,
      })),
      capacity_feasibility: feasibility ? {
        overall_feasible: feasibility.overallFeasible,
        weeks_remaining: feasibility.weeksRemaining,
        stages: feasibility.stages.map(s => ({
          stage: s.stage,
          label: s.label,
          feasible: s.feasible,
          required_per_week: s.requiredPerWeek,
          available_per_week: s.availablePerWeek,
        })),
      } : null,
      pipeline: currentPipeline,
    };
    return {
      page_id: 'plan-on-track',
      page_label: `On-Track Plan: ${reqDisplayId(req)}`,
      generated_at: new Date().toISOString(),
      data,
      valid_key_paths: collectKeyPaths(data),
      filter_context: {},
      data_quality: plan.confidence === 'high' ? 'HIGH' : plan.confidence === 'medium' ? 'MEDIUM' : 'LOW',
      sample_sizes: {
        candidates: candidates.filter(c => c.req_id === req.req_id).length,
        milestones: plan.milestones.length,
        constraints: plan.constraints.length,
      },
    };
  }, [req, plan, feasibility, currentPipeline, candidates, waterfallTargetDate, targetSource]);
  useSoWhatRegister(soWhatFactPack);

  return (
    <div className="space-y-5 md:space-y-6">
      {baseTarget.state === 'load-error' && (
        <div data-testid="shared-targets-error">
          {phone ? (
            // A phone: the shared one-line warning with Retry, in this page's words.
            <SharedTargetsNotice
              onRetry={onRetryTargets}
              fallback={baseTarget.sourceLabel
                ? `This plan uses the target ${baseTarget.sourceLabel}, which may differ from the one your team set.`
                : 'This req has no target from the ATS or the time-to-fill goal.'}
            />
          ) : (
          <Notice compact tone="warning">
            Shared targets could not be loaded.{' '}
            {baseTarget.sourceLabel
              ? `This plan uses the target ${baseTarget.sourceLabel}, which may differ from the one your team set.`
              : 'This req has no target from the ATS or the time-to-fill goal.'}
          </Notice>
          )}
        </div>
      )}
      {/* 0. The answer: will this req start on time, and what moves the date. */}
      <PlanVerdict
        className="mb-0"
        status={verdict.status}
        statusLabel={verdict.statusLabel}
        headline={verdict.headline}
        detail={verdict.detail}
        trust={verdict.trust}
        next={verdict.next}
      />

      {/* 1. Summary (header + KPIs + action cards) — all fixed-height for layout stability */}
      <div data-section="waterfall-plan">
        <PlanCardSummary
          waterfall={waterfallResult}
          infeasibleError={waterfallError}
          targetStartDate={waterfallTargetDate}
          reqTitle={reqHeading(req)}
          reqId={req.req_id}
          healthStatus={healthStatus}
          computedAt={waterfallResult?.computedAt ?? toUTCDateOnly(new Date())}
          statusLine={statusLine}
          hideName={phone}
        />

        {!req.opened_at && (
          <p className="mt-4 text-sm text-muted-foreground" data-testid="capacity-not-inferred">
            Capacity not inferred: this req has no opened date.
          </p>
        )}

        {/* 4. The one stage table: now, need, gap, need-by date, owner, status.
            Counts and dates only, so it reads the same with or without a target. */}
        <div className="glass-panel p-4 mt-4">
          <StagePlanTable
            milestones={plan.milestones}
            totalCandidates={candidateCounts.total}
            activeCandidates={candidateCounts.active}
            recruiterId={req.recruiter_id}
            hmId={req.hiring_manager_id}
            bindingStageKey={plan.constraints[0]?.stage ?? null}
            waterfall={waterfallResult}
            finalIdsInOnsite={activePipeline.finalIdsInOnsite}
            footer={!plan.primaryRecommendation && plan.status !== 'on-track' ? (
              // No lever moves the date by a day or more: say so where the
              // pipeline is read, instead of printing an action with no effect.
              <p className="text-sm text-muted-foreground" data-testid="no-mover-note">
                No single lever moves the 75% confidence date; the pace is set by{' '}
                {plan.primaryConstraint ? CONSTRAINT_LABELS[plan.primaryConstraint] : 'the cohort benchmark'}.
              </p>
            ) : undefined}
          />
        </div>

        {/* 5. Top recommendation. Only levers that move the 75% confidence
            date by a day or more reach this point. */}
        {plan.primaryRecommendation && (
          <div className="mt-4">
            <PrimaryRecommendationCard
              primary={plan.primaryRecommendation}
              alternatives={plan.alternativeRecommendations}
              currentEtaP75={plan.etaP75}
            />
          </div>
        )}
        {/* 1b. No target start date — no deadline to grade against, but the
            projection and its constraint still exist, so the page leads with
            them and offers the one action that turns them into a target. */}
        {!waterfallTargetDate && (
          <div className="mt-4">
            <ForwardPlanCard
              etaP50={plan.etaP50}
              etaP75={plan.etaP75}
              suggestedTarget={offeredTarget}
              suggestedTargetName={offeredTargetName}
              constraint={plan.constraints[0] ?? null}
              stageDurations={plan.showYourWork.stageDurations}
              cohortLabel={plan.showYourWork.segment}
              onUseTargetDate={handleUseTargetDate}
            />
          </div>
        )}

        {/* 2. Infeasible guidance — prominent, right after header, before slider */}
        {!waterfallResult && waterfallError && (
          <div className="mt-4">
            <InfeasibleCard
              reason={waterfallError.reason}
              stage={waterfallError.stage}
              detail={waterfallError.detail}
              resolutionOptions={[]}
              onSelectDate={(d) => setOverrides({ ...overrides, targetStartDate: d })}
              nearestFeasible={nearestFeasible ? {
                date: nearestFeasible.date,
                status: nearestFeasible.waterfall.overallStatus === 'on_track' ? 'Capacity OK'
                  : nearestFeasible.waterfall.overallStatus === 'at_risk' ? 'Capacity tight'
                  : nearestFeasible.waterfall.overallStatus === 'off_track' ? 'Over capacity'
                  : NA,
              } : null}
            />
          </div>
        )}

        {/* 3. Target date slider — explore dates to find feasible ones */}
        {precomputedRange && (
          <div className="mt-4">
            <TargetDateSlider
              precomputed={precomputedRange}
              committedDate={baseTarget.date}
              committedSource={baseTarget.sourceLabel}
              currentDate={waterfallTargetDate}
              onChange={(d) => setOverrides({ ...overrides, targetStartDate: d })}
              etaDate={etaMarkerDate}
              etaSource={etaMarkerSource}
              projectedDate={plan.etaP50}
            />
          </div>
        )}

      </div>

      {/* 3. Plan Controls (overrides) — collapsed by default */}
      <PlanControlsPanel
        overrides={overrides}
        onOverridesChange={setOverrides}
        currentTargetDate={baseTarget.date}
        currentRecruiterId={req.recruiter_id}
        users={users}
        computedBenchmark={benchmarkForControls}
      />

      {/* 4. Show Your Work (a phone opens it from the header's ⋯ menu) */}
      {!phone && <ShowYourWorkButton onClick={onShowDrawer} />}

      {/* Show Your Work Drawer */}
        <ShowYourWorkDrawer
          open={showDrawer}
          showYourWork={plan.showYourWork}
          overrides={overrides}
          users={users}
          onClose={onCloseDrawer}
          onAfterClose={onDrawerAfterClose}
        />
    </div>
  );
}

export default OnTrackPlanTabV2;
