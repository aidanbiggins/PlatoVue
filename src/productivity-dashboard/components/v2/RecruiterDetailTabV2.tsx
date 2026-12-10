'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  ComposedChart, Line, BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Cell, Legend, LabelList
} from 'recharts';
import { format } from 'date-fns';
import { Download, Activity, ArrowLeft } from 'lucide-react';
import { SubViewHeader } from './SubViewHeader';
import { LabelTitle } from './HeadingsV2';
import { EmptyStateV2 } from './EmptyStateV2';
import { personLineProps, useReportingLinesOn } from './common/personLine';
import { SectionHeaderV2 } from './SectionHeaderV2';
import { NA } from './format';
import { CountShareSwitch, formatShare, pctTick, sharePct, useCountShare } from './CountShareSwitch';
import { Button, Badge } from '../common/controls';
import { BespokeTable, BespokeTableColumn } from '../common/BespokeTable';
import { AnimatedEntry } from './AnimatedEntry';
import { MobileKpiGrid } from './MobileKpiGrid';
import { MobileSection } from './MobileSection';
import { KPICardV2 } from './KPICardV2';
import { RECRUITER_TILE_HELP } from './kpiTileHelp';
import { PRODUCTIVITY_TREND_TITLE, ProductivityTrendChart } from './ProductivityTrendChart';
import type { EvidenceRef } from '../../types/evidence';
import { productivityReportOf } from '../../types/recruiterProductivityTypes';
import { useDashboard } from '../../hooks/useDashboardContext';
import { useHireTotals } from '../../hooks/useHireTotals';
import { scopeEntityRows, useEntityBrief } from '../../hooks/useEntityBrief';
import { useMemberAccess } from '../../hooks/dashboardContextObject';
import { RouteFoldPicker } from './FoldedViews';
import { acceptRatePoints } from '../common/qualityHelpContent';
import { useMetricsReadiness } from '../../hooks/useMetricsReadiness';
import { ChartSkeletonV2, TableSkeletonV2 } from './ChartSkeletonV2';
import { useMask } from '../../contexts/DataMaskingContext';
import { useSoWhatRegister } from '../../hooks/useSoWhat';
import type { PageFactPack } from '../../types/soWhatTypes';
import { collectKeyPaths } from '../../services/soWhatScrubber';
import { RecruiterSummary, Requisition, Candidate, Event as DashboardEvent, RequisitionStatus, type TimeAttributionWait } from '../../types';
import { exportReqListCSV } from '../../services';
import { getCandidateRecruiterId } from '../../services/enrichment/selectors';
import { UNATTRIBUTED_RECRUITER_ID, reqMatchesMetricFilters } from '../../services/metricsEngine';
import { timeAttributionMedian } from '../../services/timeAttributionWaits';
import { useIsMobile } from '../../hooks/useIsMobile';
import { reqDisplayId } from '../../services/reqDisplay';
import { useEvidence } from './evidence';
import { getPathFromTab } from '../../routes/routes';
import { reqComplexityEvidence } from './reqComplexityEvidence';
import { evidenceLookup, evidenceRowOf, evidenceRowsForIds, evidenceRowsForRefs, evidenceSection, requisitionEvidenceSection } from '../../services/evidenceRows';
import { buildOutstandingOfferRows, compareOutstanding, isOutstandingOffer } from '../../services/outstandingOffersService';
import { buildOpenReqInventory } from '../../services/openReqStatusService';
import { acceptRateEvidence, activeCandidateRowsOnReqs, daysOpenMeasure, hiresEvidence, offersEvidence, requisitionEvidence, weightedHiresEvidence, type OutcomeEvidenceContext } from '../../services/outcomeEvidence';
import { RecruiterOutreachSection, recruiterOutreachPack, useRecruiterOutreach } from './outreach/RecruiterOutreachSection';
import {
  getStatusChartColor,
  CHART_AXIS_PROPS,
  CHART_GRID_PROPS,
  useChartDefaults,
} from '../../services/chartTheme';
import { STAGE_COLORS } from '../../chartColors';
import { relatedPages } from './pageMeta';
import { RECRUITER_PANEL_HELP, recruiterPageHelp } from '../../help/pageHelp';
import { calendarDays } from '../../../shared/calendarDays';
import { acceptDecidedSubtitle, screenYieldHelp, screenYieldSubtitle } from './recruiter-detail/tileText';
import { ACTIVITY_SERIES_TITLE, calculateWeeklyActivity, chartComplexityWeights } from './recruiter-detail/weeklyActivity';
import { FUNNEL_COUNT_BUTTON, FUNNEL_NOT_CALCULATED, FUNNEL_STEPS, FunnelValueLabel, funnelRateLabel } from './recruiter-detail/stageConversion';
import { ChartEmptyState } from './recruiter-detail/ChartEmptyState';
import { WaitTiles, waitText } from './recruiter-detail/WaitTiles';
import { buildReqTableColumns, maskPerson, type ReqDetailRow } from './recruiter-detail/reqTable';
import { aggregateRecruiterSummaries } from './recruiter-detail/teamAggregate';
import { ScorecardsPanel } from './recruiter-detail/InterviewsPanels';
import { votesByCurrentStage, yesShare, type StageVotes } from './recruiter-detail/scorecardVotes';
import { InterviewTimePanel, WEEK_MEASURE_LABEL, weekLabel } from './recruiter-detail/InterviewTimePanel';
import { WEEK_MEASURES, interviewWeeks, productivityKeyOf, screenLoadOf, teamScreenLoadOf, type InterviewWeek } from './recruiter-detail/interviewTime';
import { CloseToOfferPanel, NeedsAMovePanel } from './entity';
import { EntityNoAccess, reqInLock } from './entity/EntityPageShell';
import { entityBackTarget } from './entity/entityBack';
import { hasLockedFilters } from '../../services/memberAccessRules';
import { useProductivityEvidenceContext } from './activity/activityEvidence';
import { cellEvidence, measureSection } from './activity/productivityEvidence';
import type { HeldMeasure } from '../../types/recruiterProductivityTypes';

export { acceptDecidedSubtitle, screenHoursNote, screenYieldSubtitle } from './recruiter-detail/tileText';
export { calculateWeeklyActivity, chartComplexityWeights } from './recruiter-detail/weeklyActivity';
export { funnelRateLabel } from './recruiter-detail/stageConversion';

interface RecruiterDetailTabV2Props {
  onSelectRecruiter?: (id: string | null) => void;
}

/** The productivity trend's desktop height: the Overview draws it the same. */
const PRODUCTIVITY_TREND_HEIGHT = 220;

/** Requisitions per page of the recruiter's list. */
const REQ_PAGE_SIZE = 25;

export function RecruiterDetailTabV2({ onSelectRecruiter }: RecruiterDetailTabV2Props) {
  const { state, selectRecruiter } = useDashboard();
  // "No recruiters match the current filters" is a claim about the data. The
  // metrics Worker fills `overview.recruiterSummaries` 30-90s after the rows
  // land on a large tenant, so until it does this screen pulses instead of
  // making it. One rule for every screen: hooks/useMetricsReadiness.
  const { computing } = useMetricsReadiness(state);
  const { mask } = useMask();
  const linesOn = useReportingLinesOn();
  const { overview, filters, dataStore } = state;
  const { candidates, requisitions, users, events, config } = dataStore;
  const { openEvidence } = useEvidence();
  const navigate = useNavigate();
  const location = useLocation();
  const evidenceIndex = useMemo(() => evidenceLookup(requisitions, users), [requisitions, users]);
  // Opened date by req, to name the open reqs the aging chart cannot age.
  const openedAtByReqId = useMemo(() => new Map(requisitions.map(r => [r.req_id, r.opened_at])), [requisitions]);
  const candidateById = useMemo(() => new Map(candidates.map(c => [c.candidate_id, c])), [candidates]);

  const isMobile = useIsMobile();
  const chartHeight = isMobile ? 200 : 260;
  // Mobile chart geometry. Desktop keeps the heights it had.
  const chart = useChartDefaults(0);

  // Defer chart computation to a second frame to reduce initial blocking.
  // KPI cards + table render immediately; charts fill in ~1 frame later.
  const [chartsReady, setChartsReady] = useState(false);
  useEffect(() => {
    const raf = requestAnimationFrame(() => setChartsReady(true));
    return () => cancelAnimationFrame(raf);
  }, []);

  // ── Global data indexes ────────────────────────────────────────
  // Built once per data change, reused across recruiter selections.
  // Avoids 300k+ iterations on every recruiter switch.
  const dataIndexes = useMemo(() => {
    const reqById = new Map<string, Requisition>();
    for (const r of requisitions) reqById.set(r.req_id, r);

    const candidatesByReq = new Map<string, Candidate[]>();
    // Outcomes belong to the credited recruiter, never to the req's current
    // owner: reassigning a req must not move its historical hires and offers.
    const candidatesByRecruiter = new Map<string, Candidate[]>();
    for (const c of candidates) {
      let list = candidatesByReq.get(c.req_id);
      if (!list) { list = []; candidatesByReq.set(c.req_id, list); }
      list.push(c);

      const creditedTo = getCandidateRecruiterId(c, reqById.get(c.req_id));
      if (creditedTo) {
        let credited = candidatesByRecruiter.get(creditedTo);
        if (!credited) { credited = []; candidatesByRecruiter.set(creditedTo, credited); }
        credited.push(c);
      }
    }

    const latestEventByReq = new Map<string, DashboardEvent>();
    for (const e of events) {
      const existing = latestEventByReq.get(e.req_id);
      if (!existing || e.event_at > existing.event_at) {
        latestEventByReq.set(e.req_id, e);
      }
    }

    const userById = new Map<string, string>();
    for (const u of users) {
      userById.set(u.user_id, u.name);
    }

    return { candidatesByReq, candidatesByRecruiter, latestEventByReq, userById };
  }, [candidates, events, users, requisitions]);

  // Filter requisitions based on master filters: the engine's own rule
  // (reqMatchesMetricFilters: any assigned hiring manager, the location type),
  // so every series on the page covers the reqs the metrics run counted.
  const filteredRequisitions = useMemo(() => {
    if (!filters) return requisitions;
    return requisitions.filter(r => reqMatchesMetricFilters(r, filters));
  }, [requisitions, filters]);

  // Get recruiter IDs that have matching requisitions
  const recruiterIdsWithData = useMemo(() => {
    return new Set(filteredRequisitions.map(r => r.recruiter_id).filter(Boolean));
  }, [filteredRequisitions]);

  // Filter recruiter summaries
  const filteredRecruiterSummaries = useMemo(() => {
    if (!overview?.recruiterSummaries) return [];
    if (filters?.recruiterIds?.length) {
      return overview.recruiterSummaries.filter(r => filters.recruiterIds!.includes(r.recruiterId));
    }
    return overview.recruiterSummaries.filter(r => recruiterIdsWithData.has(r.recruiterId));
  }, [overview?.recruiterSummaries, filters, recruiterIdsWithData]);

  // The recruiter shown. The one the address names (/diagnose/recruiter/<id>,
  // a name clicked elsewhere) is the person, whatever the Recruiters filter
  // holds and whether or not they own a req in the filters, as the hiring
  // manager page reads its person; with none named, a single-recruiter filter.
  // 'all' is the team row's synthetic id, never a person.
  const pickedRecruiterId = state.selectedRecruiterId && state.selectedRecruiterId !== 'all' ? state.selectedRecruiterId : null;
  const effectiveSelectedRecruiterId = pickedRecruiterId ?? (filters?.recruiterIds?.length === 1 ? filters.recruiterIds[0] : null);

  // The team's screens held, when the view is the whole team: no recruiter
  // picked and no recruiter filter.
  const teamScreenYield = !effectiveSelectedRecruiterId && !filters?.recruiterIds?.length
    ? overview?.teamScreenYield ?? null
    : null;

  // Get selected recruiter or aggregate all. One recruiter is their row on the
  // metrics run's board (an open req in the filters, or a hire or offer
  // credited to them there); with no row, the page says so (never the team).
  const detail = useMemo<RecruiterSummary | null>(() => {
    if (effectiveSelectedRecruiterId) {
      if (effectiveSelectedRecruiterId === UNATTRIBUTED_RECRUITER_ID) return null;
      return overview?.recruiterSummaries?.find(r => r.recruiterId === effectiveSelectedRecruiterId) ?? null;
    }
    if (filteredRecruiterSummaries.length === 0) return null;

    return aggregateRecruiterSummaries(filteredRecruiterSummaries, filteredRequisitions, teamScreenYield, overview);
  }, [filteredRecruiterSummaries, effectiveSelectedRecruiterId, filteredRequisitions, teamScreenYield, overview]);

  // ── Hires: the Command Center's count (decision OD-03) ─────────
  // The loaded rows plus every hire on record (the ledger), kept to reqs in
  // the dimension filters, credited by getCandidateRecruiterId, counted and
  // compared by buildHiringOutcomes (useHireTotals). The team figure is every
  // hire in the filters (Unattributed included), so it matches the Command
  // Center's Hires; one recruiter's is the hires credited to them. The prior
  // period is the same rule's, so the tile never sets a count from the
  // complete history against a prior from the loaded rows only.
  const { hiringOutcomes: hireTotals, hiresCandidates: hireHistory, scopedCandidates: creditedOutcomeRows } = useHireTotals(
    effectiveSelectedRecruiterId ? [effectiveSelectedRecruiterId] : undefined
  );
  const hireHistoryById = useMemo(() => new Map(hireHistory.map(c => [c.candidate_id, c])), [hireHistory]);
  const scopedHireIds = useMemo(() => hireTotals?.hiredIds ?? [], [hireTotals]);
  const hiresCount = hireTotals?.total ?? 0;
  const hiresComparison = hireTotals?.comparison ?? null;

  // One recruiter in view (never the All-recruiters board): their own
  // Juicebox outreach, matched by email. Null when there is none to show.
  const recruiterOutreach = useRecruiterOutreach(
    effectiveSelectedRecruiterId && effectiveSelectedRecruiterId !== 'all' ? effectiveSelectedRecruiterId : null
  );
  const outreachPack = useMemo(() => recruiterOutreachPack(recruiterOutreach), [recruiterOutreach]);

  // "So what?" copilot — register fact pack for this page
  const soWhatFactPack = useMemo<PageFactPack | null>(() => {
    if (!detail) return null;
    const data = {
      recruiter_name: detail.recruiterName,
      is_aggregate: !effectiveSelectedRecruiterId,
      kpis: {
        hires: hiresCount,
        weighted_hires: detail.weighted.weightedHires,
        offers: detail.outcomes.offersExtended,
        accept_rate: detail.outcomes.offerAcceptanceRate,
        open_reqs: detail.aging.openReqCount,
        stalled: detail.aging.stalledReqs.count,
        productivity: detail.productivityIndex,
      },
      // Screens held the recruiter sat (booked and held, or recorded by
      // scorecard alone) and their yield. Screening hours are booked slots
      // plus estimates; estimated_hours is the estimated part, so the
      // assistant never presents an estimate as measured.
      screens: (() => {
        const y = detail.executionVolume.screenYield;
        return {
          screens_held: detail.executionVolume.screensCompleted,
          judged: y?.matured ?? null,
          advanced: y?.advanced ?? null,
          advance_rate: y?.advanceRate ?? null,
          screening_hours: y?.screeningHours ?? null,
          estimated_hours: y?.estimatedHours ?? null,
          hours_per_advance: y?.hoursPerAdvance ?? null,
          // Over the judged screens: the screens behind screening_hours.
          judged_screens_estimated_length: y?.judgedLengthBasis ? y.judgedLengthBasis.ownMedian + y.judgedLengthBasis.orgMedian : null,
          judged_screens_unknown_length: y?.judgedLengthBasis?.unknown ?? null,
        };
      })(),
      funnel: {
        screen_to_hm: detail.funnelConversion.screenToHmScreen.rate,
        hm_to_onsite: detail.funnelConversion.hmScreenToOnsite.rate,
        onsite_to_offer: detail.funnelConversion.onsiteToOffer.rate,
        offer_to_hired: detail.funnelConversion.offerToHired.rate,
      },
      time_attribution: {
        recruiter_lead_to_action_hrs: detail.timeAttribution.recruiterControlledTime.leadToFirstAction,
        recruiter_screen_to_submittal_hrs: detail.timeAttribution.recruiterControlledTime.screenToSubmittal,
        hm_feedback_latency_hrs: detail.timeAttribution.hmControlledTime.feedbackLatency,
        hm_decision_latency_hrs: detail.timeAttribution.hmControlledTime.decisionLatency,
      },
      // Juicebox counts under this person's email; never written into
      // executionVolume.outreachSent, which stays the ATS's own count.
      ...(outreachPack ? { outreach: outreachPack } : {}),
    };
    return {
      page_id: 'diagnose-recruiter',
      page_label: 'Recruiter performance',
      generated_at: new Date().toISOString(),
      data,
      valid_key_paths: collectKeyPaths(data),
      filter_context: {
        recruiters: filters?.recruiterIds,
        functions: filters?.functions,
      },
      data_quality: 'HIGH',
      sample_sizes: { requisitions: requisitions.length, candidates: candidates.length },
    };
  }, [detail, hiresCount, effectiveSelectedRecruiterId, filters, requisitions.length, candidates.length, outreachPack]);
  useSoWhatRegister(soWhatFactPack);

  // Get prior period data for the selected recruiter (or aggregate)
  const priorPeriod = useMemo(() => {
    if (!overview?.recruiterPriorPeriods) return null;

    if (effectiveSelectedRecruiterId && overview.recruiterPriorPeriods[effectiveSelectedRecruiterId]) {
      return overview.recruiterPriorPeriods[effectiveSelectedRecruiterId];
    }

    // For "All Recruiters", use overview-level prior period
    if (!effectiveSelectedRecruiterId && overview.priorPeriod) {
      return overview.priorPeriod;
    }

    return null;
  }, [overview?.recruiterPriorPeriods, overview?.priorPeriod, effectiveSelectedRecruiterId]);

  // The team funnel a recruiter is compared with: the engine's own, over every
  // req in the filters (the recruiter filter included), never the rows added up.
  const teamFunnel = overview?.funnelConversion ?? null;

  // Every req's complexity weight, from the metrics run's own inputs (its HM
  // weights, this config). The summaries carry scores only for the reqs a
  // recruiter owns, so a hire credited to them on another recruiter's req was
  // weighed 1 in the chart and the Weighted hires drill-down while the tile
  // weighed it by that req's complexity.
  const complexityScoresMap = useMemo(
    () => chartComplexityWeights(requisitions, state.hmFriction ?? [], config),
    [requisitions, state.hmFriction, config]
  );

  // 'all' is the aggregate row's synthetic id, not a real recruiter.
  const selectedRecruiterId = effectiveSelectedRecruiterId === 'all' ? null : effectiveSelectedRecruiterId;

  // The 1:1: what to do on the roles this recruiter owns (useEntityBrief over
  // the Open Req build). With no one recruiter shown, the hook is handed an
  // empty build so no Open Req build runs for the team view.
  const [noBuildClock] = useState(() => new Date());
  const entityBrief = useEntityBrief(
    selectedRecruiterId ? { kind: 'recruiter', id: selectedRecruiterId } : { kind: 'all' },
    selectedRecruiterId ? undefined : { build: { build: null, cutoff: noBuildClock } },
  );

  // Scorecards on candidates in play: their roles (the brief's rows) beside
  // every open role in the filters other than Recruiters, both from the same
  // build, so their roles are part of the comparison.
  const lock = useMemberAccess()?.lockedFilters ?? null;
  const briefBuild = entityBrief.build;
  const briefRows = entityBrief.rows;
  const ownVotes = useMemo(
    () => (selectedRecruiterId && briefBuild && briefRows ? votesByCurrentStage(briefRows, briefBuild.pipelineEvidence, config) : null),
    [selectedRecruiterId, briefBuild, briefRows, config]
  );
  const teamVotes = useMemo(() => {
    if (!selectedRecruiterId || !briefBuild) return null;
    const rows = scopeEntityRows(briefBuild.inventory, { ...filters, recruiterIds: undefined }, { kind: 'all' }, lock);
    return votesByCurrentStage(rows, briefBuild.pipelineEvidence, config);
  }, [selectedRecruiterId, briefBuild, filters, lock, config]);

  // Offers out now: offers credited to them still waiting on the candidate,
  // Command Center's rule (isOutstandingOffer) over the rows useHireTotals
  // already scoped and credited. As of today, whatever the date range.
  const offersOutNow = useMemo(
    () => (selectedRecruiterId ? creditedOutcomeRows.filter(isOutstandingOffer).sort(compareOutstanding) : null),
    [selectedRecruiterId, creditedOutcomeRows]
  );

  // Time on screens and onsites, from what the metrics worker already sent.
  const productivityReport = productivityReportOf(state);
  const screenLoadRead = useMemo(
    () => (selectedRecruiterId ? screenLoadOf(state.ccWorkerData?.workloadAnalysis, selectedRecruiterId) : null),
    [selectedRecruiterId, state.ccWorkerData?.workloadAnalysis]
  );
  const teamScreenLoad = useMemo(() => teamScreenLoadOf(state.ccWorkerData?.workloadAnalysis), [state.ccWorkerData?.workloadAnalysis]);
  const interviewWeekRows = useMemo(
    () => (selectedRecruiterId && productivityReport ? interviewWeeks(productivityReport, productivityKeyOf(productivityReport, selectedRecruiterId)) : null),
    [selectedRecruiterId, productivityReport]
  );
  const interviewWeeksReason = !productivityReport
    ? 'Productivity has not been counted for this view yet.'
    : !productivityReport.recentWeeks
      ? 'This Productivity count was saved before it kept recent weeks.'
      : 'Productivity has no recruiter row for this person in the recent weeks.';
  const productivityCtx = useProductivityEvidenceContext(selectedRecruiterId ? productivityReport : null, { candidateById, lookup: evidenceIndex });

  const filteredReqIdSet = useMemo(
    () => new Set(filteredRequisitions.map(r => r.req_id)),
    [filteredRequisitions]
  );

  // Reqs the recruiter OWNS. Req-level counts (open reqs, aging, the table)
  // are keyed on ownership; candidate outcomes are keyed on credit below.
  const activityRecruiterReqs = useMemo(() => {
    return selectedRecruiterId ? filteredRequisitions.filter(r => r.recruiter_id === selectedRecruiterId) : filteredRequisitions;
  }, [filteredRequisitions, selectedRecruiterId]);

  // Candidates CREDITED to the recruiter, scoped to the reqs the master
  // filters allow. Selecting by req ownership dropped every candidate on a
  // req that has since been reassigned.
  const activityRecruiterCandidates = useMemo(() => {
    // All-recruiters mode still respects every master filter: the cohort is
    // the candidates on the filtered reqs, not the whole dataset. Returning
    // the full array here made Weekly Activity Volume and Productivity Trend
    // ignore the Recruiter / Function / Business Unit / Job Family / Level /
    // Region / HM filters, so an HM with 4 open reqs and no hires still
    // charted the org's 7 hires and 138 screens for the week.
    if (!selectedRecruiterId) return candidates.filter(c => filteredReqIdSet.has(c.req_id));
    const credited = dataIndexes.candidatesByRecruiter.get(selectedRecruiterId) ?? [];
    return credited.filter(c => filteredReqIdSet.has(c.req_id));
  }, [dataIndexes, selectedRecruiterId, candidates, filteredReqIdSet]);

  // Events on exactly those candidates — same cohort as the KPI strip.
  const activityRecruiterEvents = useMemo(() => {
    const candidateIds = new Set(activityRecruiterCandidates.map(c => c.candidate_id));
    return events.filter(e => e.candidate_id && candidateIds.has(e.candidate_id));
  }, [activityRecruiterCandidates, events]);

  // The chart honours the selected date range (calculateWeeklyActivity falls
  // back to the last 12 weeks only when no range is set), so the subtitle has
  // to say the same thing rather than always claiming "Last 12 Weeks".
  const activityWindowLabel = useMemo(() => {
    if (!filters?.dateRange?.startDate || !filters?.dateRange?.endDate) return 'Last 12 weeks';
    return `${format(filters.dateRange.startDate, 'MMM d, yyyy')} \u2013 ${format(filters.dateRange.endDate, 'MMM d, yyyy')}`;
  }, [filters?.dateRange?.startDate, filters?.dateRange?.endDate]);

  // The screens held behind the Screen yield tile, every one of them: the
  // weekly bars count these, so they add up to the tile. Read from the
  // metrics run's own list (the board's is each screen once), never
  // classified again here.
  const screenYieldOfDetail = detail?.executionVolume.screenYield;
  const activityScreenRefs = useMemo<EvidenceRef[]>(() => (screenYieldOfDetail ? [
    ...(screenYieldOfDetail.advancedScreens ?? []),
    ...(screenYieldOfDetail.missedScreens ?? []),
    ...(screenYieldOfDetail.pendingScreens ?? []),
  ] : []), [screenYieldOfDetail]);

  // Activity data - deferred to second frame (see chartsReady above)
  const activityData = useMemo(() => {
    if (!chartsReady) return [];
    return calculateWeeklyActivity(
      config.stageMapping,
      activityRecruiterReqs,
      activityRecruiterCandidates,
      activityRecruiterEvents,
      complexityScoresMap,
      filters?.dateRange,
      activityScreenRefs
    );
  }, [chartsReady, config.stageMapping, activityRecruiterReqs, activityRecruiterCandidates, activityRecruiterEvents, complexityScoresMap, filters?.dateRange, activityScreenRefs]);

  // Reqs the recruiter owns — the population behind the req table.
  const recruiterRequisitions = activityRecruiterReqs;

  // The KPI tiles open the shared evidence drawer over the ids the engine
  // counted for this recruiter (or pooled over the board), never a second
  // filter written here.
  const outcomeCtx = useMemo<OutcomeEvidenceContext | null>(() => (detail ? {
    candidateById,
    lookup: evidenceIndex,
    rangeLabel: activityWindowLabel,
    scope: detail.recruiterId === 'all' ? 'the recruiters on the board' : mask(detail.recruiterName, 'name'),
    subtitle: 'Recruiter performance',
  } : null), [detail, candidateById, evidenceIndex, activityWindowLabel, mask]);
  const openOutcome = (kind: 'hires' | 'weightedHires' | 'offers' | 'acceptRate' | 'openReqs' | 'stalledReqs') => {
    if (!detail || !outcomeCtx) return;
    const ids = detail.outcomes.ids;
    const who = outcomeCtx.scope;
    // The team's outcomes are the Overview's (see the aggregate above), which
    // include outcomes credited to no one: their drawers say so. Req counts
    // keep "owned by" (outcomeCtx.scope).
    const teamScope = filters?.recruiterIds?.length ? 'the recruiters in your filters' : 'anyone, or no one (Unattributed), on reqs in your filters';
    const outcomeScopeCtx = detail.recruiterId === 'all' && overview?.outcomeIds ? { ...outcomeCtx, scope: teamScope } : outcomeCtx;
    switch (kind) {
      // The tile's own count: the Command Center's rule (see scopedHireIds).
      case 'hires': openEvidence(hiresEvidence(
        { hireIds: scopedHireIds, offerIds: [], acceptedOfferIds: [], declinedOfferIds: [], timeToFillMeasuredIds: [], timeToFillExcludedIds: [] },
        {
          ...outcomeCtx,
          candidateById: hireHistoryById,
          scope: detail.recruiterId !== 'all' ? outcomeCtx.scope : teamScope,
        }
      )); break;
      case 'weightedHires': openEvidence(weightedHiresEvidence(detail.weighted.hireIds, detail.weighted.hireWeights, detail.weighted.weightedHires.toFixed(1), outcomeScopeCtx)); break;
      case 'offers': openEvidence(offersEvidence(ids, outcomeScopeCtx, 'Offers')); break;
      // The board's rate is the Overview's team rate (see the aggregate above), so its rows are too.
      case 'acceptRate': openEvidence(acceptRateEvidence(detail.recruiterId === 'all' ? overview?.outcomeIds : ids, outcomeCtx)); break;
      case 'openReqs': openEvidence(requisitionEvidence({
        title: 'Open reqs',
        subtitle: 'Recruiter performance',
        description: `Requisitions open today owned by ${who}, with the days each has been open and the candidates still in play on it.`,
        label: 'Open reqs',
        reqIds: detail.aging.openReqIds ?? [],
        candidates,
        lookup: evidenceIndex,
        measureHeader: 'Days open',
        measureOf: req => daysOpenMeasure(req),
      })); break;
      case 'stalledReqs': openEvidence(requisitionEvidence({
        title: 'Stalled reqs',
        subtitle: 'Recruiter performance',
        description: `Open requisitions owned by ${who} with no candidate activity for 14 to 30 days, and the candidates still in play on them.`,
        label: 'Stalled reqs',
        reqIds: detail.aging.stalledReqs.reqIds,
        candidates,
        lookup: evidenceIndex,
      })); break;
    }
  };

  // The weekly charts open the rows each week counted (calculateWeeklyActivity
  // keeps them beside the counts). activityData rows map 1:1 to the chart rows.
  type ActivitySeries = 'screens' | 'submittals' | 'hires';
  const activitySection = (week: (typeof activityData)[number], series: ActivitySeries) => {
    switch (series) {
      case 'screens': return evidenceSection('screens', ACTIVITY_SERIES_TITLE.screens, evidenceRowsForRefs(week.screenRefs, candidateById, evidenceIndex, { stage: 'SCREEN' }), 'Screened on', 'reason');
      case 'submittals': return evidenceSection('submittals', ACTIVITY_SERIES_TITLE.submittals, evidenceRowsForRefs(week.submittalRefs, candidateById, evidenceIndex, { stage: 'HM_SCREEN' }), 'Entered HM screen on');
      case 'hires': return evidenceSection('hires', 'Hires', evidenceRowsForIds(week.hireIds, candidateById, evidenceIndex, c => c.hired_at ?? null), 'Hired on', 'hire');
    }
  };
  const activityScope = outcomeCtx?.scope ?? 'this recruiter';
  const openActivityWeek = (index: number, series?: ActivitySeries) => {
    const week = activityData[index];
    if (!week) return;
    const shown: ActivitySeries[] = series ? [series] : ['screens', 'submittals', 'hires'];
    // Screens held are the screens the people sat; the other series are the
    // candidates credited to them. The line says both rules it shows.
    const rules = [
      ...(shown.includes('screens') ? [`${ACTIVITY_SERIES_TITLE.screens}: ${teamScreenYield ? 'screens on reqs in your filters, whoever sat them,' : `screens ${activityScope} sat,`} booked and held or recorded by a scorecard when never booked`] : []),
      ...(shown.some(k => k !== 'screens') ? [`${shown.filter(k => k !== 'screens').map(k => ACTIVITY_SERIES_TITLE[k]).join(' and ')}: ${teamScreenYield ? 'candidates on reqs in your filters' : `candidates credited to ${activityScope}`}`] : []),
    ];
    openEvidence({
      title: `${series ? ACTIVITY_SERIES_TITLE[series] : 'Weekly activity'} · week of ${week.name}`,
      subtitle: 'Recruiter performance',
      description: `${rules.join('. ')}. Week of ${week.name}.`,
      sections: shown.map(k => activitySection(week, k)),
    });
  };
  // A point on the weighted-hires chart opens what it divides: the week's
  // hires with the weight each added, and the reqs open that week.
  const openProductivityWeek = (index: number) => {
    const week = activityData[index];
    if (!week) return;
    const hireRows = evidenceRowsForIds(week.hireIds, candidateById, evidenceIndex, c => c.hired_at ?? null).map(row => {
      const i = week.hireIds.indexOf(row.candidateId);
      const w = i >= 0 ? week.hireWeights[i] : undefined;
      return { ...row, measure: w === undefined ? { value: null, text: NA } : { value: w, text: w.toFixed(2) } };
    });
    openEvidence({
      title: `Weighted hires per open req · week of ${week.name}`,
      subtitle: 'Recruiter performance',
      description: `${week.weightedHires.toFixed(2)} weighted hires ÷ ${week.openReqCount} reqs open that week = ${week.productivityIndex === null ? 'unknown (no req open that week)' : week.productivityIndex.toFixed(2)}.`,
      sections: [
        { ...evidenceSection('hires', 'Hires (weighted by req complexity)', hireRows, 'Hired on', 'hire'), measureHeader: 'Weight' },
        requisitionEvidenceSection('reqs', 'Reqs open that week', week.openReqIds, evidenceIndex, activeCandidateRowsOnReqs(week.openReqIds, candidates, evidenceIndex)),
      ],
    });
  };
  // Each aging bar opens the open reqs in its bucket.
  const openAgingBucket = (index: number) => {
    const bucket = detail?.aging.agingBuckets[index];
    if (!bucket) return;
    openEvidence(requisitionEvidence({
      title: `Req aging · ${bucket.label}`,
      subtitle: 'Recruiter performance',
      description: `Open requisitions owned by ${activityScope} open ${bucket.label}, with the candidates still in play on them.`,
      label: bucket.label,
      reqIds: bucket.reqIds,
      candidates,
      lookup: evidenceIndex,
      measureHeader: 'Days open',
      measureOf: req => daysOpenMeasure(req),
    }));
  };

  // Sorting state
  // Default: open reqs first, newest opened first. Sorting by age put
  // five-year-old closed reqs on the first screen.
  const [sortColumn, setSortColumn] = useState<string>('recency');
  const [sortDirection, setSortDirection] = useState<'asc' | 'desc'>('desc');
  const [reqPage, setReqPage] = useState(0);
  // Req aging: # or % of the aged open reqs.
  const [agingMode, setAgingMode] = useCountShare();

  const handleSort = (column: string) => {
    if (sortColumn === column) {
      setSortDirection(sortDirection === 'asc' ? 'desc' : 'asc');
    } else {
      setSortColumn(column);
      setSortDirection(['ageInDays', 'candidateCount', 'complexityScore'].includes(column) ? 'desc' : 'asc');
    }
    setReqPage(0);
  };

  // Build req details — uses pre-built global indexes (no full-array scans).
  // Same owner-keyed req list as the drill-downs above.
  const recruiterReqs = recruiterRequisitions;

  const reqDetails: ReqDetailRow[] = useMemo(() => {
    if (!detail) return [];
    const now = new Date();
    const { candidatesByReq, latestEventByReq, userById } = dataIndexes;

    const complexityByReq = new Map<string, number>();
    for (const cs of detail.weighted.complexityScores) {
      complexityByReq.set(cs.reqId, cs.totalScore);
    }

    const stalledSet = new Set(detail.aging.stalledReqs.reqIds);

    return recruiterReqs.map(req => {
      const reqCandidates = candidatesByReq.get(req.req_id) || [];
      const lastEvent = latestEventByReq.get(req.req_id) || null;

      const stageDistribution: Record<string, number> = {};
      for (const c of reqCandidates) {
        stageDistribution[c.current_stage] = (stageDistribution[c.current_stage] || 0) + 1;
      }

      return {
        req,
        candidateCount: reqCandidates.length,
        stageDistribution,
        lastActivityAt: lastEvent?.event_at || null,
        lastActivityType: lastEvent?.event_type || null,
        complexityScore: complexityByReq.get(req.req_id) || 1,
        complexityScored: complexityByReq.has(req.req_id),
        isStalled: stalledSet.has(req.req_id),
        // Open req: days open so far. Closed req: days it was open (opened → closed).
        // "Days since it opened" on a req closed years ago is not an age.
        // No opened date: the age is unknown, never 0.
        ageInDays: req.opened_at ? Math.max(0, calendarDays(req.closed_at ?? now, req.opened_at)) : null,
        // Masked here rather than in the cell so the column sorts on what the
        // reader actually sees.
        hmName: maskPerson(mask, (req.hiring_manager_id && userById.get(req.hiring_manager_id)) || req.hiring_manager_id),
        delayContributor: 'None' as const,
        delayDays: 0
      };
    });
  }, [recruiterReqs, dataIndexes, detail, mask]);

  // Requisition table columns (static — hoisted out of JSX to avoid re-creation).
  // The title takes the room the numbers do not need; a status shows only
  // when it is news (not open, or stalled), so the column reads as exceptions.
  // A req row's links. Each opens what the cell names: the Candidates count
  // opens the candidates it counted (the same per-req list), the Complexity
  // score opens how it was calculated. No row click exists to compete with,
  // and each link stops its click at the cell anyway.
  const hmFriction = state.hmFriction;
  const openReqCandidates = useCallback((rd: ReqDetailRow) => {
    const reqCandidates = dataIndexes.candidatesByReq.get(rd.req.req_id) ?? [];
    const label = `${reqDisplayId(rd.req)} · ${rd.req.req_title}`;
    openEvidence({
      title: `Candidates · ${reqDisplayId(rd.req)}`,
      subtitle: 'Recruiter performance',
      description: `Every candidate on ${label}, in any stage or outcome and from any date.`,
      sections: [
        evidenceSection('candidates', 'Candidates', evidenceRowsForIds(reqCandidates.map(c => c.candidate_id), candidateById, evidenceIndex, c => c.applied_at), 'Applied on'),
      ],
      note: 'Applied on is the date the ATS recorded; a dash means it recorded none.',
    });
  }, [dataIndexes, candidateById, evidenceIndex, openEvidence]);
  const openReqComplexity = useCallback((rd: ReqDetailRow) => {
    openEvidence(reqComplexityEvidence({
      req: rd.req,
      shown: rd.complexityScore,
      scored: rd.complexityScored,
      hmFriction: hmFriction ?? [],
      config,
    }));
  }, [openEvidence, hmFriction, config]);

  const reqTableColumns = useMemo<BespokeTableColumn<ReqDetailRow>[]>(() => buildReqTableColumns({
    openReqCandidates,
    openReqComplexity,
  }), [openReqCandidates, openReqComplexity]);

  // While nothing is drawn yet, a phone keeps the page's view picker (pageFolds.ts) so it can still leave.
  if (!detail && computing) {
    return (
      <div className="space-y-4" data-testid="recruiter-detail-skeleton">
        <RouteFoldPicker />
        <div className="glass-panel p-4">
          <TableSkeletonV2 rows={4} />
        </div>
        <div className="glass-panel p-4">
          <ChartSkeletonV2 height={220} bars={4} />
        </div>
      </div>
    );
  }

  const teamPath = getPathFromTab('recruiter');
  const backToTeam = () => { selectRecruiter(null); navigate(teamPath); };

  // The recruiter the address names has no row in this run: named, with the
  // reason and the way back, never the whole team in their place. A member
  // whose locked filters leave out every req they own is told they have no
  // access and shown nothing else, not even the name (the hiring manager
  // page's rule).
  if (!detail && pickedRecruiterId) {
    if (hasLockedFilters(lock) && !requisitions.some(req => req.recruiter_id === pickedRecruiterId && reqInLock(req, lock))) {
      return (
        <>
          <RouteFoldPicker />
          <div className="glass-panel px-6">
            <EntityNoAccess title="You don't have access to this recruiter" />
          </div>
        </>
      );
    }
    const pickedName = dataIndexes.userById.get(pickedRecruiterId);
    const leftOutByFilter = !!filters?.recruiterIds?.length && !filters.recruiterIds.includes(pickedRecruiterId);
    return (
      <>
        <RouteFoldPicker />
        <EmptyStateV2
          className="glass-panel px-6"
          icon={Activity}
          title={pickedName ? <span {...personLineProps(pickedRecruiterId, linesOn)}>{mask(pickedName, 'name')}</span> : 'Recruiter performance'}
          description={leftOutByFilter
            ? 'Your Recruiters filter leaves this recruiter out.'
            : 'This recruiter has no requisitions or outcomes in your current filters and date range.'}
          actions={
            <Button variant="secondary" icon={ArrowLeft} onClick={backToTeam}>
              All recruiters
            </Button>
          }
        />
      </>
    );
  }

  if (!detail) {
    return (
      <>
        <RouteFoldPicker />
        <EmptyStateV2
          className="glass-panel px-6"
          icon={Activity}
          title="Recruiter performance"
          description="No recruiters match the current filters. Clear a recruiter or function filter, or widen the date range."
        />
      </>
    );
  }

  // Sort req details
  const sortedReqDetails = [...reqDetails].sort((a, b) => {
    if (sortColumn === 'recency') {
      const openA = a.req.status === RequisitionStatus.Open ? 1 : 0;
      const openB = b.req.status === RequisitionStatus.Open ? 1 : 0;
      if (openA !== openB) return openB - openA;
      const tA = a.req.opened_at?.getTime() ?? 0;
      const tB = b.req.opened_at?.getTime() ?? 0;
      return sortDirection === 'desc' ? tB - tA : tA - tB;
    }
    if (sortColumn === 'reqId') {
      const c = reqDisplayId(a.req).localeCompare(reqDisplayId(b.req), undefined, { numeric: true });
      return sortDirection === 'asc' ? c : -c;
    }
    let aVal: any, bVal: any;
    switch (sortColumn) {
      case 'title': aVal = a.req.req_title; bVal = b.req.req_title; break;
      case 'level': aVal = a.req.level; bVal = b.req.level; break;
      case 'hmName': aVal = a.hmName; bVal = b.hmName; break;
      case 'ageInDays': aVal = a.ageInDays; bVal = b.ageInDays; break;
      case 'candidateCount': aVal = a.candidateCount; bVal = b.candidateCount; break;
      case 'complexityScore': aVal = a.complexityScore; bVal = b.complexityScore; break;
      case 'status': aVal = a.req.status; bVal = b.req.status; break;
      default: aVal = a.ageInDays; bVal = b.ageInDays;
    }
    if (aVal === bVal) return 0;
    if (aVal === null) return 1;
    if (bVal === null) return -1;
    if (aVal < bVal) return sortDirection === 'asc' ? -1 : 1;
    return sortDirection === 'asc' ? 1 : -1;
  });
  // One page of the sorted list, never past its end after a filter shrinks it.
  const reqPageCount = Math.max(1, Math.ceil(sortedReqDetails.length / REQ_PAGE_SIZE));
  const reqPageIndex = Math.min(reqPage, reqPageCount - 1);
  const reqPageRows = sortedReqDetails.slice(reqPageIndex * REQ_PAGE_SIZE, (reqPageIndex + 1) * REQ_PAGE_SIZE);

  // Stage conversion. With no recruiter picked the funnel IS the team funnel
  // of the current filters: one series, named for what it is. A picked
  // recruiter is compared with that team funnel (the whole team, or the
  // recruiters the filter picked). With one recruiter filtered, that team is
  // the recruiter, so a second bar would only repeat the first.
  const showTeamBenchmark = !!effectiveSelectedRecruiterId && (filters?.recruiterIds?.length ?? 0) !== 1;
  const benchmarkName = filters?.recruiterIds?.length ? 'Selected recruiters' : 'Whole team';
  const funnelSeriesName = effectiveSelectedRecruiterId ? 'Recruiter' : filters?.recruiterIds?.length ? 'Selected recruiters' : 'Team';
  const funnelNotCalculated = detail.funnelConversion === FUNNEL_NOT_CALCULATED;
  const funnelData = FUNNEL_STEPS.map(step => {
    const own = detail.funnelConversion[step.key];
    const team = showTeamBenchmark ? teamFunnel?.[step.key] ?? null : null;
    return {
      key: step.key,
      name: step.name,
      rate: own.rate === null ? null : own.rate * 100,
      rateLabel: funnelRateLabel(own),
      benchmark: team && team.rate !== null ? team.rate * 100 : null,
      benchmarkLabel: team ? funnelRateLabel(team) : `${NA} not calculated`,
    };
  });
  const openFunnelStep = (key: typeof FUNNEL_STEPS[number]['key'], series: 'own' | 'team') => {
    const step = FUNNEL_STEPS.find(s => s.key === key);
    const conversion = series === 'team' ? teamFunnel?.[key] : detail.funnelConversion[key];
    if (!step || !conversion) return;
    const scope = series === 'team' || !effectiveSelectedRecruiterId
      ? (filters?.recruiterIds?.length ? "the selected recruiters' reqs" : 'every req in the current filters')
      : `${mask(detail.recruiterName, 'name')}'s reqs`;
    openEvidence({
      title: `${step.name} · ${series === 'team' ? benchmarkName : funnelSeriesName}`,
      description: conversion.destinationRecorded === false
        ? `Candidates who entered ${step.from} on ${scope}, ${activityWindowLabel}.`
        : `Candidates who entered ${step.from} on ${scope}, ${activityWindowLabel}, and those of them who later reached ${step.to}.`,
      sections: [
        evidenceSection('entered', `Entered ${step.from}`, evidenceRowsForRefs(conversion.enteredRefs ?? [], candidateById, evidenceIndex, { stage: conversion.fromStage }), 'Entered on'),
        ...(conversion.destinationRecorded === false ? [] : [
          evidenceSection('passed', `Reached ${step.to}`, evidenceRowsForRefs(conversion.convertedRefs ?? [], candidateById, evidenceIndex, { stage: conversion.toStage }), 'Reached on'),
        ]),
      ],
      note: conversion.destinationRecorded === false
        ? `No stage mapping or date records anyone reaching ${step.to}, so a pass cannot be seen and there is no rate.`
        : `${key === 'offerToHired'
          ? 'An accepted offer counts as reaching Hired; an offer still out counts as not hired yet.'
          : `A candidate with no record of ${step.to} (skipped or not logged) counts as not passed.`} Reached on is the earliest date the ATS recorded for it; a dash means it recorded none.`,
    });
  };

  // Where time is going: the team a recruiter's waits are compared with is
  // Stage conversion's (every req in the filters, the Recruiters filter
  // included), under the same name, and none when that team is them.
  const teamWaits = showTeamBenchmark ? overview?.teamTimeAttribution ?? null : null;
  const openWait = (wait: TimeAttributionWait, series: 'own' | 'team', label: string) => {
    const source = series === 'team' ? teamWaits : detail.timeAttribution;
    const samples = source?.waits?.[wait];
    if (!source || !samples) return;
    const rows = samples.candidateIds.flatMap((id, i) => {
      const c = candidateById.get(id);
      return c ? [{
        ...evidenceRowOf(c, evidenceIndex, { at: new Date(samples.endedAt[i]) }),
        measure: { value: samples.hours[i], text: waitText(samples.hours[i]) },
      }] : [];
    });
    const median = timeAttributionMedian(source, wait);
    const scope = series === 'team'
      ? (filters?.recruiterIds?.length ? "the selected recruiters' reqs" : 'every req in the current filters')
      : `${mask(detail.recruiterName, 'name')}'s reqs`;
    openEvidence({
      title: `${label} · ${series === 'team' ? benchmarkName : funnelSeriesName}`,
      description: `Waits on ${scope} that started and ended in ${activityWindowLabel}.`,
      sections: [{ ...evidenceSection('waits', 'Waits', rows, 'Ended on'), measureHeader: 'Wait' }],
      note: median !== null ? `The figure is the median of these ${samples.hours.length.toLocaleString()} waits: ${waitText(median)}.` : undefined,
    });
  };

  // Every step with entrants opens its rows from its entered count under the
  // chart as well as from its bar: a step at 0%, or with no rate, draws no bar
  // to click, and a keyboard cannot reach a bar at all. One column per series
  // drawn, so the recruiter's count sits beside the team's.
  const funnelCountColumns = (showTeamBenchmark ? (['own', 'team'] as const) : (['own'] as const)).map(series => ({
    series,
    name: series === 'team' ? benchmarkName : funnelSeriesName,
    color: getStatusChartColor(series === 'team' ? 'neutral' : 'info'),
    conversions: FUNNEL_STEPS.map(step => (series === 'team' ? teamFunnel?.[step.key] : detail.funnelConversion[step.key]) ?? null),
  }));

  // Aging data
  // The share's base is the aged reqs (the bars' sum), not every open req: one with no opened date is in no bucket.
  const agingTotal = detail.aging.agingBuckets.reduce((n, b) => n + b.count, 0);
  const agingAsShare = agingMode === 'share';
  const agingData = detail.aging.agingBuckets.map(b => ({ name: b.label, count: b.count, plotted: agingAsShare ? sharePct(b.count, agingTotal) : b.count }));

  // Chart emptiness. activityData is [] until chartsReady, so only claim
  // "no data" once the deferred computation has actually run.
  const hasProductivity = chartsReady && activityData.some(d => d.productivityIndex !== null);
  const hasActivity = chartsReady && activityData.some(d => d.screens > 0 || d.submittals > 0 || d.hires > 0);
  const hasFunnel = !funnelNotCalculated && FUNNEL_STEPS.some(s =>
    detail.funnelConversion[s.key].entered > 0 || (showTeamBenchmark && (teamFunnel?.[s.key].entered ?? 0) > 0));
  const hasAging = agingData.some(d => d.count > 0);
  // Open reqs the bars leave out because no opened date was recorded: listed, never guessed.
  const unagedOpenReqs = (detail.aging.openReqIds ?? []).filter(id => !openedAtByReqId.get(id)).length;
  const widenHint = effectiveSelectedRecruiterId
    ? 'Widen the date range or pick another recruiter.'
    : 'Widen the date range or clear a filter.';

  const handleExportReqs = () => exportReqListCSV(reqDetails);
  const teamView = detail.recruiterName === 'All Recruiters';

  // ── The 1:1: one recruiter shown ─────────────────────────────────
  const oneOnOne = !!selectedRecruiterId && !teamView;
  const who = mask(detail.recruiterName, 'name');
  // Offers out now opens the Outstanding offers drawer Command Center opens,
  // over this recruiter's offers (openings worked out on the tap, as there).
  const openOffersOut = () => {
    if (!offersOutNow) return;
    const reqIds = new Set(offersOutNow.map(c => c.req_id));
    const openings = new Map(
      buildOpenReqInventory(requisitions.filter(req => reqIds.has(req.req_id)), candidates, events, config, new Date())
        .map(row => [row.req.req_id, row.remaining] as const),
    );
    const rows = buildOutstandingOfferRows({
      pending: offersOutNow,
      allCandidates: candidates.filter(c => reqIds.has(c.req_id)),
      requisitions,
      lookup: evidenceIndex,
      mapping: config.stageMapping,
      openings,
    });
    openEvidence({
      title: 'Offers out',
      subtitle: 'Recruiter performance',
      description: `${rows.length.toLocaleString()} ${rows.length === 1 ? 'offer' : 'offers'} credited to ${who} waiting on a candidate decision, as of today, whatever the offer date. Soonest to lapse first; start and expiry are the latest sent offer's; backups are other active candidates at Final and other offers out on the same role.`,
      sections: [evidenceSection('outstanding', 'Outstanding offers', rows, 'Offer out', 'outstandingOffer')],
      note: 'An expiry in the past means the offer lapsed without a recorded decision; chase it or close it in Greenhouse.',
    });
  };
  const offersOutLine = offersOutNow ? [{
    key: 'out',
    parts: [offersOutNow.length > 0
      ? { text: `${offersOutNow.length.toLocaleString()} out now`, onClick: openOffersOut, ariaLabel: `Offers out now: ${offersOutNow.length} waiting on the candidate. Show them.` }
      : { text: '0 out now', noEvidence: 'No offer credited to this recruiter is waiting on a candidate.' }],
  }] : undefined;

  // Scorecards: the applications behind a figure, each with its own cards.
  // All open roles reads the filters other than Recruiters, as their roles do.
  const openScorecards = (votes: StageVotes, scope: 'own' | 'team') => {
    const where = scope === 'own' ? `the open roles ${who} owns` : 'every open role in your filters other than Recruiters';
    const rows = votes.applications.map(app => ({
      ...evidenceRowOf(app.candidate, evidenceIndex, { at: app.enteredAt }),
      measure: { value: yesShare(app), text: `${app.yes.toLocaleString()} yes · ${app.no.toLocaleString()} no` },
    }));
    openEvidence({
      title: `Scorecards · ${votes.label} · ${scope === 'own' ? who : 'All open roles'}`,
      subtitle: 'Recruiter performance',
      description: `Candidates in play now at ${votes.label} on ${where} with a yes or no scorecard filed: ${votes.yes.toLocaleString()} of ${(votes.yes + votes.no).toLocaleString()} cards say yes.`,
      sections: [{ ...evidenceSection('scorecards', 'Candidates', rows, 'In stage since'), measureHeader: 'Scorecards' }],
      note: 'Each interviewer’s latest card at each interview stage counts once; strong yes counts as yes, definitely not as no, and no decision is not a vote. In stage since is blank when the move into the stage was not recorded.',
    });
  };

  // Screens a week and screen hours: the screens the capacity model counted.
  const screenLoad = screenLoadRead?.load ?? null;
  const openScreenLoad = () => {
    if (!screenLoad) return;
    openEvidence({
      title: 'Screens held',
      subtitle: 'Recruiter performance',
      description: `Screens ${who} held in the last ${screenLoad.windowWeeks} full weeks; the pace is the median week. Each row says how the screen was held and its length: the booked slot, or an estimate from booked screen lengths.`,
      sections: [evidenceSection('screens', 'Screens held', evidenceRowsForRefs(screenLoad.screens ?? [], candidateById, evidenceIndex, { stage: 'SCREEN' }), 'Screened on')],
      note: `Screen hours a week: ${screenLoad.screensPerWeek.toLocaleString()} screens × ${(screenLoad.screenMinutes + screenLoad.overheadMinutes).toLocaleString()} min (${screenLoad.screenMinutes.toLocaleString()} min a screen + ${screenLoad.overheadMinutes.toLocaleString()} min review and scheduling) = ${screenLoad.hoursPerWeek.toLocaleString()}h.`,
    });
  };
  // A week of the table: one measure's interviews, or all three.
  const openInterviewWeek = (week: InterviewWeek, measure?: HeldMeasure) => {
    if (!productivityCtx) return;
    const span = week.current ? 'this week so far' : `the week of ${format(new Date(week.start), 'MMM d, yyyy')}`;
    if (measure) {
      const cell = week.cells[measure];
      if (!cell) return;
      openEvidence({
        ...cellEvidence(productivityCtx, { measure, cell, mode: 'raw', title: `${WEEK_MEASURE_LABEL[measure]} · ${weekLabel(week)}`, subject: who, spanLabel: span }),
        subtitle: 'Recruiter performance',
      });
      return;
    }
    const measures = WEEK_MEASURES.filter(m => week.cells[m]);
    openEvidence({
      title: `Interviews held · ${weekLabel(week)}`,
      subtitle: 'Recruiter performance',
      description: `Screens ${who} sat, and HM screens and full loops (onsites and finals) held for candidates credited to them, ${span}. Each interview counts once, in the week of its first sitting.`,
      sections: measures.map(m => measureSection(productivityCtx, m, week.cells[m]!, 'raw', WEEK_MEASURE_LABEL[m])),
    });
  };
  const timeSummary = screenLoad
    ? `${screenLoad.screensPerWeek.toLocaleString()} screens a week · ${screenLoad.hoursPerWeek.toLocaleString()}h`
    : undefined;

  // Requisitions Table: the recruiter's own list. One recruiter's 1:1 shows
  // it after time on screens; the team view keeps it last.
  const requisitionsPanel = (
      <AnimatedEntry>
      <div className="glass-panel overflow-hidden">
        <div className="p-4 border-b border-border flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <LabelTitle>Requisitions</LabelTitle>
            <Badge tone="neutral">{recruiterReqs.length.toLocaleString()}</Badge>
            {/* On a phone the card list's Sort by names the default order instead. */}
            {sortColumn === 'recency' ? (
              !isMobile && <span className="text-xs text-muted-foreground">Open first, newest opened first</span>
            ) : (
              <Button
                variant="link"
                className="px-0"
                onClick={() => { setSortColumn('recency'); setSortDirection('desc'); setReqPage(0); }}
              >
                Reset order
              </Button>
            )}
          </div>
          {/* On a phone the export is in the page's ⋯ menu. */}
          {!isMobile && (
            <Button variant="ghost" className="whitespace-nowrap" onClick={handleExportReqs}>
              <Download className="w-4 h-4" />
              Export CSV
            </Button>
          )}
        </div>
        {/* Eight columns do not fit a phone. Below md each req is a card:
            title, then age, candidates and status; level, HM and complexity
            sit behind "More". On a phone the cards page with Show more only;
            the table pages by 25. 1100px keeps the title column about 230px
            beside the fixed columns at 1280, so the table scrolls instead of
            clipping titles. */}
        <BespokeTable<ReqDetailRow>
          columns={reqTableColumns}
          data={isMobile ? sortedReqDetails : reqPageRows}
          minWidth="1100px"
          keyExtractor={(rd) => rd.req.req_id}
          sortColumn={sortColumn}
          sortDirection={sortDirection}
          onSort={handleSort}
          mobileCards={{
            titleKey: 'title',
            subtitleKey: 'reqId',
            badgeKey: 'status',
            primaryKeys: ['ageInDays', 'candidateCount'],
            // The default order is not a column: open first, then by opened
            // date, which the direction button flips.
            // Short enough to read whole in the picker at 360px.
            defaultSortLabel: sortDirection === 'asc' ? 'Open first, oldest' : 'Open first, newest',
          }}
          pagination={isMobile ? undefined : { page: reqPageIndex, pageSize: REQ_PAGE_SIZE, totalItems: sortedReqDetails.length, onPageChange: setReqPage }}
        />
      </div>
      </AnimatedEntry>
  );

  // Stage conversion and req aging: in the 1:1 they sit with the scorecards,
  // so "how do their candidates do in interviews" reads in one place; the
  // team view keeps them in their place below the trends.
  const funnelAgingSection = (
    <>
        <MobileSection
          id="rd-funnel-aging"
          title="Funnel and req aging"
        >
        <AnimatedEntry>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {/* Stage conversion: the entered-each-stage measure. The Command
              Center funnel is a different measure (applied cohort, counted at
              every stage up to the furthest reached). How it counts is in the
              page's help and in the note of the drawer each step opens. */}
          <div className="glass-panel glass-chart p-4">
            <SectionHeaderV2 title="Stage conversion" help={RECRUITER_PANEL_HELP.stageConversion} />
            {!hasFunnel ? (
              <ChartEmptyState
                height={chart.isMobile ? chart.height : 220}
                message={funnelNotCalculated
                  ? 'Stage conversion is still being calculated.'
                  : `No candidate entered Screen, HM screen, Onsite or Offer in this window. ${widenHint}`}
              />
            ) : (
            <>
            <ResponsiveContainer width="100%" height={chart.isMobile ? chart.height : 220}>
              <BarChart data={funnelData} layout="vertical" barGap={4} margin={{ top: 4, right: 36, bottom: 0, left: 0 }}>
                <CartesianGrid {...CHART_GRID_PROPS} horizontal={false} vertical={true} />
                <XAxis type="number" domain={[0, 100]} ticks={[0, 25, 50, 75, 100]} unit="%" {...CHART_AXIS_PROPS} />
                {/* Wide enough that "Onsite → Offer" stays on one line. */}
                <YAxis type="category" dataKey="name" width={chart.isMobile ? 96 : 120} {...CHART_AXIS_PROPS} />
                <Tooltip
                  cursor={{ fill: 'transparent' }}
                  formatter={(value, name, item) => {
                    // No rate: say why (none entered, or the next stage is not recorded).
                    const row = item?.payload as { rateLabel?: string; benchmarkLabel?: string } | undefined;
                    const text = value === null || value === undefined
                      ? (item?.dataKey === 'benchmark' ? row?.benchmarkLabel : row?.rateLabel) ?? NA
                      : `${Number(value).toFixed(1)}%`;
                    return [text, name];
                  }}
                />
                {showTeamBenchmark && <Legend {...chart.legendProps} iconType="circle" />}
                {/* Each bar opens the candidates behind it: who entered, who reached the next stage.
                    No animation: Recharts replays it whenever the page redraws (a drawer
                    opening) and hides the rate labels while it runs. */}
                <Bar dataKey="rate" name={funnelSeriesName} fill={getStatusChartColor('info')} radius={[0, 4, 4, 0]} barSize={showTeamBenchmark ? 12 : 16} isAnimationActive={false} className="cursor-pointer" onClick={(bar) => { const key = (bar.payload as { key?: typeof FUNNEL_STEPS[number]['key'] } | undefined)?.key; if (key) openFunnelStep(key, 'own'); }}>
                  <LabelList dataKey="rateLabel" content={<FunnelValueLabel tone="strong" />} />
                </Bar>
                {showTeamBenchmark && (
                  <Bar dataKey="benchmark" name={benchmarkName} fill={getStatusChartColor('neutral')} radius={[0, 4, 4, 0]} barSize={12} isAnimationActive={false} className="cursor-pointer" onClick={(bar) => { const key = (bar.payload as { key?: typeof FUNNEL_STEPS[number]['key'] } | undefined)?.key; if (key) openFunnelStep(key, 'team'); }}>
                    <LabelList dataKey="benchmarkLabel" content={<FunnelValueLabel />} />
                  </Bar>
                )}
              </BarChart>
            </ResponsiveContainer>
            {/* Entered each stage: a row per stage and a column per series, so
                the recruiter's count reads straight across to the team's. A
                stage nobody entered reads 0 and opens nothing. */}
            <div role="group" aria-label="Candidates who entered each stage" className={`mt-2 grid w-fit items-center gap-x-4 text-xs ${funnelCountColumns.length > 1 ? 'grid-cols-[auto_auto_auto]' : 'grid-cols-[auto_auto]'}`}>
              <span className="py-1 text-muted-foreground">Entered</span>
              {funnelCountColumns.map(col => (
                <span key={col.series} className="inline-flex items-center justify-end gap-1.5 px-2 py-1 text-muted-foreground">
                  {showTeamBenchmark && <span aria-hidden="true" className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: col.color }} />}
                  {col.name}
                </span>
              ))}
              {FUNNEL_STEPS.map((step, index) => (
                <React.Fragment key={step.key}>
                  <span className="inline-flex min-h-[44px] items-center text-muted-foreground md:min-h-0 md:py-1">{step.from}</span>
                  {funnelCountColumns.map(col => {
                    const conversion = col.conversions[index];
                    if (!conversion || conversion.entered === 0) {
                      return <span key={col.series} className="inline-flex min-h-[44px] items-center justify-end px-2 tabular-nums text-muted-foreground md:min-h-0 md:py-1">{conversion ? '0' : NA}</span>;
                    }
                    return (
                      <button
                        key={col.series}
                        type="button"
                        onClick={() => openFunnelStep(step.key, col.series)}
                        // The name holds the count the button shows (so speech
                        // input can say it), then its stage, step and series.
                        // "Screen stage: 324 entered" reads apart from the
                        // Screen yield tile's screens held.
                        aria-label={`${step.from} stage: ${conversion.entered.toLocaleString()} entered (${step.name}, ${col.name}): ${conversion.rate !== null
                          ? `${Math.round(conversion.rate * 100)}% reached ${step.to}`
                          : `no rate because ${step.to} is not recorded`}. Show them.`}
                        className={FUNNEL_COUNT_BUTTON}
                      >
                        {conversion.entered.toLocaleString()}
                      </button>
                    );
                  })}
                </React.Fragment>
              ))}
            </div>
            </>
            )}
          </div>

          {/* Req Aging */}
          <div className="glass-panel glass-chart p-4">
            {/* How it counts is behind the ?; the date range does not apply, so the scope says so. */}
            <SectionHeaderV2
              title="Req aging distribution"
              badge={<Badge tone="neutral">As of today</Badge>}
              help={RECRUITER_PANEL_HELP.reqAging}
              actions={hasAging ? <CountShareSwitch value={agingMode} onChange={setAgingMode} ariaLabel="Show req aging as" /> : undefined}
              subtitle={unagedOpenReqs > 0 ? `${unagedOpenReqs.toLocaleString()} open ${unagedOpenReqs === 1 ? 'req has' : 'reqs have'} no opened date and ${unagedOpenReqs === 1 ? 'is' : 'are'} not aged` : undefined} // caption-ok: the reason for a gap in the bars
            />
            {!hasAging ? (
              <ChartEmptyState height={chart.isMobile ? chart.height : 220} message={`No open reqs to age in this window. ${widenHint}`} />
            ) : (
            <ResponsiveContainer width="100%" height={chart.isMobile ? chart.height : 220}>
              <BarChart data={agingData}>
                <CartesianGrid {...CHART_GRID_PROPS} vertical={false} />
                <XAxis dataKey="name" {...CHART_AXIS_PROPS} />
                <YAxis {...CHART_AXIS_PROPS} allowDecimals={false} tickFormatter={agingAsShare ? pctTick : undefined} />
                <Tooltip
                  cursor={{ fill: 'hsl(var(--muted) / 0.4)' }}
                  formatter={(_value, _name, item) => {
                    const count = (item?.payload as { count?: number } | undefined)?.count ?? 0;
                    return [`${count.toLocaleString()} of ${agingTotal.toLocaleString()}, ${formatShare(count, agingTotal)}`, 'Reqs'];
                  }}
                />
                {/* Neutral until a bucket is old enough to worry about: colour
                    marks only the buckets that were already amber and red. */}
                <Bar dataKey="plotted" name="Reqs" fill={getStatusChartColor('neutral')} barSize={36} radius={[4, 4, 0, 0]} className="cursor-pointer" onClick={(_bar, index) => openAgingBucket(index)}>
                  {agingData.map((_, index) => (
                    <Cell key={`cell-${index}`} fill={index <= 1 ? getStatusChartColor('neutral') : index === 2 ? getStatusChartColor('warning') : getStatusChartColor('critical')} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
            )}
            {hasAging && (
              <ul className="flex flex-wrap gap-1" aria-label="Open a req aging bucket">
                {agingData.map((row, index) => (
                  <li key={row.name}>
                    <button
                      type="button"
                      className="sr-only focus:not-sr-only focus:inline-flex focus:mt-2 focus:min-h-[44px] focus:items-center focus:rounded-lg focus:bg-muted focus:px-3 focus:text-sm focus:outline-none focus:ring-2 focus:ring-ring"
                      onClick={() => openAgingBucket(index)}
                    >
                      Open reqs open {row.name}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
        </AnimatedEntry>
        </MobileSection>
    </>
  );

  // One recruiter picked (not a filter): Back, top left, as on the other pages
  // of one thing (entityBack.ts). With a history it is one step back, named
  // after the opener when it said so; on a fresh tab, to the opener's address,
  // else All recruiters, the team.
  const back = pickedRecruiterId && !teamView
    ? entityBackTarget(location.state, location.key, { label: 'All recruiters', to: teamPath })
    : null;

  return (
    <div className="space-y-4">
      {back && (
        <Button
          variant="ghost"
          icon={ArrowLeft}
          className="-ml-4"
          onClick={() => (back.to === -1 ? navigate(-1) : back.to === teamPath ? backToTeam() : navigate(back.to))}
        >
          {back.label}
        </Button>
      )}
      <SubViewHeader
        title={teamView ? 'Recruiter' : mask(detail.recruiterName, 'name')}
        related={relatedPages('diagnose:recruiter')}
        navId="diagnose:recruiter"
        // One recruiter's name is the page's heading on a phone too, above
        // the view picker; the whole team is named by the app bar.
        titleOnPhone={!teamView}
        // A phone's requisitions export: run inside the tap, so Safari allows the download.
        moreItems={[{ label: 'Export requisitions (CSV)', icon: <Download className="h-4 w-4" aria-hidden="true" />, onSelect: handleExportReqs, immediate: true }]}
        helpContent={recruiterPageHelp(config.thresholds.stalledReqDays)}
      />

      {/* KPI Cards Row — two rows of four on a laptop, the leading four on a
          phone with the rest behind MobileKpiGrid's toggle. */}
      <AnimatedEntry>
      <MobileKpiGrid mobileVisible={4} desktopCols="sm:grid-cols-2 lg:grid-cols-4">
        <KPICardV2
          label="Hires"
          helpText={RECRUITER_TILE_HELP.hires}
          value={hiresCount}
          // Who the count is: the Command Center's Hires (HiringOutcomes'
          // rule): every hire in the filters for the team, Unattributed
          // included; for one recruiter, the hires credited to them
          // (getCandidateRecruiterId), not the req owner's. The team needs no
          // line (the page's help says it); a pick is a scope, so it says so.
          subtitle={effectiveSelectedRecruiterId ? 'Credited to this recruiter' : filters?.recruiterIds?.length ? 'Credited to these recruiters' : undefined}
          // A prior of null: they were not there to measure (no "vs 0").
          priorValue={hiresComparison ? hiresComparison.priorTotal : undefined}
          priorLabel={hiresComparison ? `${hiresComparison.rangeLabel}${hiresComparison.elapsedToDate ? ', same days elapsed' : ''}` : undefined}
          trend={hiresComparison ? (hiresCount > hiresComparison.priorTotal ? 'up' : hiresCount < hiresComparison.priorTotal ? 'down' : 'flat') : undefined}
          onClick={() => openOutcome('hires')}
        />
        <KPICardV2
          label="Weighted hires"
          helpText={RECRUITER_TILE_HELP.weightedHires}
          value={detail.weighted.weightedHires.toFixed(1)}
          priorValue={priorPeriod ? priorPeriod.weightedHires?.toFixed(1) ?? NA : undefined}
          priorLabel={priorPeriod?.label}
          trend={priorPeriod && priorPeriod.weightedHires !== null ? (detail.weighted.weightedHires > priorPeriod.weightedHires ? 'up' : detail.weighted.weightedHires < priorPeriod.weightedHires ? 'down' : 'flat') : undefined}
          onClick={() => openOutcome('weightedHires')}
        />
        <KPICardV2
          label="Offers"
          helpText={RECRUITER_TILE_HELP.offers}
          value={detail.outcomes.offersExtended}
          priorValue={priorPeriod ? priorPeriod.offers ?? NA : undefined}
          priorLabel={priorPeriod?.label}
          trend={priorPeriod && priorPeriod.offers !== null ? (detail.outcomes.offersExtended > priorPeriod.offers ? 'up' : detail.outcomes.offersExtended < priorPeriod.offers ? 'down' : 'flat') : undefined}
          onClick={() => openOutcome('offers')}
          // One recruiter: their offers still waiting on the candidate, as of today.
          lines={offersOutLine}
        />
        <KPICardV2
          label="Offer accept rate"
          helpText={RECRUITER_TILE_HELP.offerAcceptRate}
          subtitle={acceptDecidedSubtitle(detail.recruiterId === 'all' ? overview?.outcomeIds ?? detail.outcomes.ids : detail.outcomes.ids, candidateById)}
          value={detail.outcomes.offerAcceptanceRate !== null
            ? `${acceptRatePoints(detail.outcomes.offerAcceptanceRate)}%`
            : NA}
          priorValue={priorPeriod && priorPeriod.acceptRate !== null
            ? `${acceptRatePoints(priorPeriod.acceptRate)}%`
            : undefined}
          priorLabel={priorPeriod?.label}
          trend={priorPeriod && priorPeriod.acceptRate !== null && detail.outcomes.offerAcceptanceRate !== null
            ? (detail.outcomes.offerAcceptanceRate > priorPeriod.acceptRate ? 'up' : detail.outcomes.offerAcceptanceRate < priorPeriod.acceptRate ? 'down' : 'flat')
            : undefined}
          onClick={() => openOutcome('acceptRate')}
        />
        <KPICardV2
          label="Open reqs"
          helpText={RECRUITER_TILE_HELP.openReqs}
          value={detail.aging.openReqCount}
          onClick={() => openOutcome('openReqs')}
        />
        <KPICardV2
          label="Stalled reqs"
          helpText={RECRUITER_TILE_HELP.stalledReqs}
          value={detail.aging.stalledReqs.count}
          // No prior-period figure: a req's past activity state is not kept,
          // so the "prior" was today's count again and always read flat.
          onClick={() => openOutcome('stalledReqs')}
        />
        <KPICardV2
          label="Screen yield"
          value={detail.executionVolume.screenYield?.advanceRate != null
            ? `${Math.round(detail.executionVolume.screenYield.advanceRate * 100)}%`
            : NA}
          subtitle={screenYieldSubtitle(detail.executionVolume.screenYield, productivityReportOf(state)?.recorded.screens !== false)}
          helpText={screenYieldHelp(detail.executionVolume.screenYield)}
          onClick={() => {
            // The engine's own screens, split the way the rate splits them.
            const y = detail.executionVolume.screenYield;
            const who = detail.recruiterId === 'all' ? 'the recruiters on the board' : mask(detail.recruiterName, 'name');
            const held = teamScreenYield ? 'Screens held on reqs in your filters, whoever sat them,' : `Screens held that ${who} sat,`;
            openEvidence({
              title: 'Screen yield',
              description: `${held} ${activityWindowLabel}: booked and held, or recorded by their own scorecard when the screen was never booked. Credit goes to a recorded interviewer, or to the organizer where the ATS recorded no interviewer. Judged screens that advanced the candidate to HM Screen or beyond, judged screens that did not, and screens too young to judge. Each row says how long the screen took: its booked time, or an estimate from median booked screens when it had none.`,
              sections: [
                evidenceSection('advanced', 'Advanced', evidenceRowsForRefs(y?.advancedScreens ?? [], candidateById, evidenceIndex, { stage: 'SCREEN' }), 'Screened on', 'reason'),
                evidenceSection('missed', 'Did not advance', evidenceRowsForRefs(y?.missedScreens ?? [], candidateById, evidenceIndex, { stage: 'SCREEN' }), 'Screened on', 'reason'),
                evidenceSection('pending', 'Pending', evidenceRowsForRefs(y?.pendingScreens ?? [], candidateById, evidenceIndex, { stage: 'SCREEN' }), 'Screened on', 'reason'),
              ],
              note: y?.maturityDays === null
                ? 'The org has no measurable screen-to-submittal time, so no screen is old enough to judge.'
                : y?.maturityDays != null ? `A screen is judged once it is older than ${y.maturityDays} days.` : undefined,
            });
          }}
        />
        <KPICardV2
          label="Weighted output per req"
          value={detail.productivityIndex.toFixed(2)}
          // Said the way the engine counts it (the drawer's note repeats it):
          // "weighted hires divided by open reqs" left out the offers and the
          // +1, so it described a different number. The offer weight is a
          // setting, so the tip says "less than a hire", not a fraction.
          helpText={detail.recruiterId === 'all'
            ? 'The average of each recruiter’s weighted output: their weighted hires and offers, divided by the reqs they had active in the period plus one. Each counts by its req’s complexity, and an offer counts for less than a hire. Higher is better.'
            : 'Weighted hires and offers, divided by the reqs active in the period plus one. Each counts by its req’s complexity, and an offer counts for less than a hire. Higher is better.'}
          priorValue={priorPeriod && priorPeriod.avgProductivity !== null
            ? priorPeriod.avgProductivity.toFixed(2)
            : undefined}
          priorLabel={priorPeriod?.label}
          trend={priorPeriod && priorPeriod.avgProductivity !== null
            ? (detail.productivityIndex > priorPeriod.avgProductivity ? 'up' : detail.productivityIndex < priorPeriod.avgProductivity ? 'down' : 'flat')
            : undefined}
          onClick={() => {
            const team = detail.recruiterId === 'all';
            const who = team ? 'the recruiters on the board' : mask(detail.recruiterName, 'name');
            // The team figure averages the Overview's board (every recruiter
            // credited in the run, not Unattributed), so its rows are that board's.
            const board = team && overview?.recruiterSummaries ? overview.recruiterSummaries.filter(r => r.recruiterId !== UNATTRIBUTED_RECRUITER_ID) : null;
            const hireIds = board ? board.flatMap(r => r.weighted.hireIds ?? []) : detail.weighted.hireIds ?? [];
            const offerIds = board ? board.flatMap(r => r.weighted.offerIds ?? []) : detail.weighted.offerIds ?? [];
            openEvidence({
              title: 'Weighted output per req',
              description: `Hires and offers credited to ${who}, ${activityWindowLabel}, that the weighted output was summed over.`,
              sections: [
                evidenceSection('hires', 'Hires (weighted by req complexity)', evidenceRowsForIds(hireIds, candidateById, evidenceIndex, c => c.hired_at), 'Hired on'),
                evidenceSection('offers', 'Offers extended (weighted below a hire)', evidenceRowsForIds(offerIds, candidateById, evidenceIndex, c => c.offer_extended_at), 'Offer extended on'),
              ],
              // The team figure is the mean of each recruiter's index, not the
              // pooled totals run through the formula (a different number).
              note: detail.recruiterId === 'all'
                ? 'The team figure is the average of each recruiter’s index; each divides that recruiter’s weighted hires plus half of their weighted offers by their active req load plus one. The reqs in the divisors are not candidate rows.'
                : 'The index divides weighted hires plus half of weighted offers by the active req load plus one; the reqs in the divisor are not candidate rows.',
            });
          }}
        />
      </MobileKpiGrid>
      </AnimatedEntry>

      {/* One recruiter: the 1:1, in the order it is talked through. What to
          do first (the roles they own), their candidates' scorecards and
          their pass-through (Stage conversion, with req aging beside it),
          their time on screens and onsites, then their roles. The phone keeps
          the order; the two read-outs fold. */}
      {oneOnOne && (
        <>
          {/* self: their own name in Whose move is plain text, not a link back to this page. */}
          <NeedsAMovePanel brief={entityBrief} from="Recruiter" self={selectedRecruiterId ?? undefined} />
          <CloseToOfferPanel brief={entityBrief} from="Recruiter" self={selectedRecruiterId ?? undefined} />
          <MobileSection id="rd-interviews" title="Interviews">
            <ScorecardsPanel own={ownVotes} team={teamVotes} onOpen={openScorecards} />
          </MobileSection>
          {funnelAgingSection}
          {screenLoadRead && (
            <MobileSection id="rd-interview-time" title="Time on screens and onsites" summary={timeSummary}>
              <InterviewTimePanel
                screenLoad={screenLoadRead}
                weeks={interviewWeekRows}
                weeksReason={interviewWeeksReason}
                team={teamScreenLoad}
                onOpenScreens={openScreenLoad}
                onOpenWeek={openInterviewWeek}
              />
            </MobileSection>
          )}
          {requisitionsPanel}
        </>
      )}

      {/* Weekly Activity Volume is the one chart that answers "is this
          recruiter working"; the other three are folded away on a phone. */}
      <MobileSection
        id="rd-productivity-trend"
        title={PRODUCTIVITY_TREND_TITLE}
      >
      <AnimatedEntry>
      <div className="glass-panel glass-chart p-4">
        <SectionHeaderV2 title={PRODUCTIVITY_TREND_TITLE} help={RECRUITER_PANEL_HELP.productivityTrend} />
        {!hasProductivity ? (
          <ChartEmptyState height={chart.isMobile ? chart.height : PRODUCTIVITY_TREND_HEIGHT} message={`No weighted hires against open reqs in this window. ${widenHint}`} />
        ) : (
          <>
          <ProductivityTrendChart data={activityData} xKey="name" height={PRODUCTIVITY_TREND_HEIGHT} onWeekClick={openProductivityWeek} />
          {/* The same weeks for keyboard and screen-reader users: hidden
              until one takes focus, so the chart stays the only affordance on screen. */}
          <ul className="flex flex-wrap gap-1" aria-label="Open a week of weighted hires per open req">
            {activityData.map((row, index) => (
              <li key={row.name}>
                <button
                  type="button"
                  className="sr-only focus:not-sr-only focus:inline-flex focus:mt-2 focus:min-h-[44px] focus:items-center focus:rounded-lg focus:bg-muted focus:px-3 focus:text-sm focus:outline-none focus:ring-2 focus:ring-ring"
                  onClick={() => openProductivityWeek(index)}
                >
                  Open week of {row.name}
                </button>
              </li>
            ))}
          </ul>
          </>
        )}
      </div>
      </AnimatedEntry>
      </MobileSection>

      {/* Weekly Activity Volume — stays open on a phone */}
      <AnimatedEntry>
      <div className="glass-panel glass-chart p-4">
        <SectionHeaderV2
          title="Weekly activity volume"
          subtitle={activityWindowLabel} // caption-ok: a scope, the weeks the chart covers
          help={RECRUITER_PANEL_HELP.weeklyActivity}
        />
        {!hasActivity ? (
          <ChartEmptyState height={chartHeight} message={`No screens held, HM screen entries or hires in this window. ${widenHint}`} />
        ) : (
        <ResponsiveContainer width="100%" height={chartHeight}>
          <ComposedChart data={activityData} margin={{ top: 10, right: 10, left: 0, bottom: 0 }}>
            <CartesianGrid {...CHART_GRID_PROPS} vertical={false} />
            <XAxis dataKey="name" {...CHART_AXIS_PROPS} />
            <YAxis {...CHART_AXIS_PROPS} />
            <Tooltip />
            <Legend {...chart.legendProps} iconType="circle" />
            <Bar dataKey="screens" name={ACTIVITY_SERIES_TITLE.screens} stackId="a" fill={STAGE_COLORS.SCREEN} barSize={20} radius={[0, 0, 4, 4]} className="cursor-pointer" onClick={(_bar, index) => openActivityWeek(index, 'screens')} />
            <Bar dataKey="submittals" name={ACTIVITY_SERIES_TITLE.submittals} stackId="a" fill={STAGE_COLORS.HM_SCREEN} barSize={20} radius={[4, 4, 0, 0]} className="cursor-pointer" onClick={(_bar, index) => openActivityWeek(index, 'submittals')} />
            {/* Weekly counts are discrete: straight segments, as the Overview
                draws them, not a spline that bends between two weeks. The
                hovered week's dot opens that week's hires (recharts 3 hands an
                object activeDot's handlers the object, not the point, so the
                dot is drawn here with the point's index). */}
            <Line
              type="linear"
              dataKey="hires"
              name="Hires"
              stroke={getStatusChartColor('good')}
              strokeWidth={2}
              dot={{ r: 3, fill: getStatusChartColor('good') }}
              activeDot={(dot: { cx?: number; cy?: number; index: number; fill?: string; stroke?: string; strokeWidth?: number }) => (
                typeof dot.cx === 'number' && typeof dot.cy === 'number' ? (
                  <circle
                    cx={dot.cx}
                    cy={dot.cy}
                    r={5}
                    fill={dot.fill}
                    stroke={dot.stroke}
                    strokeWidth={dot.strokeWidth}
                    className="cursor-pointer"
                    onClick={() => openActivityWeek(dot.index, 'hires')}
                  />
                ) : null
              )}
            />
          </ComposedChart>
        </ResponsiveContainer>
        )}
        {/* The same weeks for keyboard and screen-reader users: hidden
            until one takes focus, so the chart stays the only affordance on screen. */}
        {hasActivity && (
          <ul className="flex flex-wrap gap-1" aria-label="Open a week of activity">
            {activityData.map((row, index) => (
              <li key={row.name}>
                <button
                  type="button"
                  className="sr-only focus:not-sr-only focus:inline-flex focus:mt-2 focus:min-h-[44px] focus:items-center focus:rounded-lg focus:bg-muted focus:px-3 focus:text-sm focus:outline-none focus:ring-2 focus:ring-ring"
                  onClick={() => openActivityWeek(index)}
                >
                  Open week of {row.name}
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
      </AnimatedEntry>

      {/* One recruiter's own Juicebox outreach, beside their screens and hires */}
      {recruiterOutreach && (
        <MobileSection
          id="rd-outreach"
          title="Outreach"
          summary={recruiterOutreach.matched && recruiterOutreach.summary.totals
            ? `${recruiterOutreach.summary.totals.contacted.toLocaleString()} put into outreach`
            : undefined}
        >
          <AnimatedEntry>
            <RecruiterOutreachSection outreach={recruiterOutreach} recruiterName={detail.recruiterName} />
          </AnimatedEntry>
        </MobileSection>
      )}

      {/* Funnel + Aging Row (the 1:1 shows it with the scorecards) */}
      {!oneOnOne && funnelAgingSection}

      {/* Time Attribution */}
      <MobileSection
        id="rd-time-attribution"
        title="Where time is going"
      >
      <AnimatedEntry>
      {!effectiveSelectedRecruiterId ? (
        <div className="glass-panel p-4">
          <SectionHeaderV2 title="Where time is going" help={RECRUITER_PANEL_HELP.timeAttribution} />
          <EmptyStateV2
            size="sm"
            title="Pick one recruiter to see where their time goes"
            // Opens the master filter bar (AppLayoutV2 listens for this event).
            actions={
              <Button variant="secondary" onClick={() => window.dispatchEvent(new Event('platovue:open-filters'))}>
                Choose a recruiter in Filters
              </Button>
            }
          />
        </div>
      ) : (
        // Each wait is its own KPI tile, with its trend and the team beside
        // it, in a panel as Time on screens and onsites sets its tiles.
        <section className="glass-panel p-4" aria-label="Where time is going">
          <SectionHeaderV2 title="Where time is going" help={RECRUITER_PANEL_HELP.timeAttribution} />
          <WaitTiles
            own={detail.timeAttribution}
            prior={overview?.recruiterPriorPeriods?.[effectiveSelectedRecruiterId] ?? null}
            team={teamWaits}
            teamName={benchmarkName}
            onOpen={openWait}
          />
        </section>
      )}
      </AnimatedEntry>
      </MobileSection>

      {/* Requisitions Table — the team's list comes last, open on a phone */}
      {!oneOnOne && requisitionsPanel}

    </div>
  );
}

export default RecruiterDetailTabV2;
