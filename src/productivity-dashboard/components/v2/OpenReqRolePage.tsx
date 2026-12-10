/**
 * OpenReqRolePage — one role, full width, at /open-req-status/<reqId>.
 *
 * Reached from "Open role" in the interview calendar's visit drawer and from
 * every role name. Top to bottom:
 *   1. The header (SubViewHeader, as the candidate and hiring manager pages
 *      have): the role's title, the ? that opens the role page help drawer
 *      (ROLE_PAGE_HELP, with every panel's help under "Panel by panel"), the
 *      ⋯ with Related pages, and one line of facts: the status, the condition
 *      when it needs attention or is paused, the health when it is stalled,
 *      zombie or at risk (RoleHealthBadge, opening its rows), the req number
 *      (the Greenhouse link), the days open since the open date (left out when
 *      the open date is not recorded), the recruiter and the hiring manager
 *      (each opens their page), and the On-track plan's status for this role
 *      (role-page/roleOnTrack) with its ?, linking to this role in that plan.
 *      On a phone the facts are a 2-column grid, label over value.
 *   2. The notices: closed, canceled or draft; outside your filters; the
 *      purpose saved.
 *   3. The outcome: every accepted offer with its start date, the openings
 *      filled, the offers still out with days out and expiry
 *      (RoleOutcomeCallout), and anyone at Offer with nothing sent whom
 *      Needs a move below does not list. Nothing when there is none of these.
 *   4. What to do: Needs a move (one candidate's owed scorecards grouped, the
 *      parked line under it) and Close to offer (components/v2/entity), from
 *      useEntityBrief over this page's own Open Req build, with no Role
 *      column. Open hiring roles only.
 *   5. The same detail the Open Req Status drawer shows (OpenReqDetailBody),
 *      from the same worker build. Open and on-hold roles only. What the
 *      header shows (the on-track status, the condition), the detail does
 *      not repeat.
 *   6. Interviews for this role: the calendar's interviews, one row per
 *      candidate (RoleInterviewsByCandidate), the counts in the header.
 *   7. Role history: the Funnel report's weekly table for this one role, its
 *      scope in the header and, when there are records before the open date,
 *      the From open / From first activity switch beside it.
 *   8. Where the pipeline came from (RoleSourcesPanel), then Compared with
 *      similar roles (RolePeerComparison).
 * Items 3 to 8 wait as one skeleton until the panels above the section tabs
 * have every input (the build, the brief, the owed scorecards), so the tabs
 * first paint where they stay.
 * A closed, draft or out-of-filter role says which in one line and still
 * shows its history, its interviews and the Greenhouse link. Back, loading,
 * not found and no access are the other pages of one thing's
 * (entity/EntityPageShell).
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { format, startOfWeek } from 'date-fns';
import { CalendarDays } from 'lucide-react';
import { useDashboard } from '../../hooks/useDashboardContext';
import { useMemberAccess } from '../../hooks/dashboardContextObject';
import { canOpenPage, hasLockedFilters } from '../../services/memberAccessRules';
import { useOrgStructure } from '../../hooks/useOrgStructure';
import { useMask } from '../../contexts/DataMaskingContext';
import { useOpenReqStatusBuild } from '../../hooks/useOpenReqBuild';
import { rowsScopeKey } from '../../services/sourceFilter';
import { useAssessmentClock } from '../../hooks/useAssessmentClock';
import { useOpenReqTargets } from '../../hooks/useOpenReqTargets';
import { useInterviewCalendar } from '../../hooks/useInterviewCalendar';
import { useEntityBrief } from '../../hooks/useEntityBrief';
import { useForecastingBenchmarks } from '../../hooks/useForecastingBenchmarks';
import { matchesOpenReqDimensions } from '../../services/openReqPresentation';
import { reqMatchesFilters } from '../../services/filterUtils';
import { hiringRequisitions, isReviewQueue } from '../../services/requisitionPurpose';
import { resolveReqTarget } from '../../services/openReqTargets';
import { dataWindowCutoff } from '../../services/dataWindowService';
import { calendarDays, calendarDaysOrNull } from '../../../shared/calendarDays';
import { evidenceLookup, evidenceSection } from '../../services/evidenceRows';
import { assessReqHealth, isHealthAssessed } from '../../services/reqHealthService';
import { isInOfferStageNotSent } from '../../services/outstandingOffersService';
import { reqHealthSettingsFor } from '../../types/dataHygieneTypes';
import { ALL_CAPABILITIES, pageDataGap } from '../../services/dataCapabilities';
import {
  PIPELINE_REVIEW_COLUMNS,
  PIPELINE_REVIEW_WEEKS,
  buildPipelineReviewWeeks,
  heldVerdictsByWeek,
  isHeldInterviewColumn,
  pipelineReviewCellRows,
  type PipelineReviewColumn,
  type PipelineReviewWeek,
} from '../../services/pipelineReviewService';
import { groupVisits, lacksInterviewRecords, withLiveStatus, type CalendarVisit } from '../../services/interviewCalendarService';
import { RequisitionStatus, type Candidate, type Requisition } from '../../types/entities';
import { calendarInterviewerPath } from '../../routes/entityPaths';
import { Badge, HelpPopoverButton, Notice, Segmented } from '../common/controls';
import { ReqNumberLink } from '../common/ReqNumberText';
import { useIsMobile } from '../../hooks/useIsMobile';
import { useFlashStatus } from './common/FlashStatus';
import { ownReqNumber } from '../../services/reqDisplay';
import { EntityLink } from './common/EntityLink';
import { CandidateNamesScope } from './common/CandidateLabel';
import { EmptyStateV2 } from './EmptyStateV2';
import { SectionHeaderV2 } from './SectionHeaderV2';
import { SubViewHeader } from './SubViewHeader';
import { TableSkeletonV2 } from './ChartSkeletonV2';
import { NA } from './format';
import { useEvidence } from './evidence';
import { OpenReqDetailBody, detailViewOf, type DetailSection } from './OpenReqDetail';
import { OpenReqPurposeEditor } from './OpenReqPurposeEditor';
import { OpenReqTargetEditor } from './OpenReqTargetEditor';
import { RoleHistoryGrid } from './RoleHistoryGrid';
import { RoleOutcomeCallout } from './role-page/RoleOutcomeCallout';
import { RolePeerComparison, RoleSourcesPanel } from './role-deep-dive';
import { RoleInterviewsByCandidate } from './role-page/RoleInterviewsByCandidate';
import { RoleHealthBadge } from './role-page/RoleHealthBadge';
import { roleOnTrack } from './role-page/roleOnTrack';
import { CloseToOfferPanel, NeedsAMovePanel, needsAMoveRows } from './entity';
import { resolvePlanTarget } from './on-track-plan/planTarget';
import { PLAN_STATUS_TONE, planHref } from './plan/PlanVerdict';
import { ROLE_PAGE_HELP, ROLE_PANEL_HELP } from '../../help/pageHelp/views';
import { buildRoleOutcome } from '../../services/roleOutcomeService';
import { InterviewDetailDrawer, type VisitLinks } from './interview-calendar/InterviewDetailDrawer';
import { historyNoteFor } from './interview-calendar/InterviewCalendarV2';
import { calendarAtsName } from './interview-calendar/calendarFormat';
import { entityBackTarget, type EntityPageFrom } from './entity/entityBack';
import { EntityBack, EntityLoading, EntityNoAccess, EntityNotFound, EntityPageShell } from './entity/EntityPageShell';

const OPEN_REQ_STATUS_PATH = '/open-req-status';
/**
 * One header fact: on a phone a 44px cell of the 2-column grid, its label
 * over its value; from md up a part of one wrapped line, label beside value
 * (the candidate page's).
 */
const FACT = 'flex min-h-11 min-w-0 flex-col justify-center md:min-h-0 md:flex-row md:items-center md:justify-start md:gap-1.5';
/** A fact's label: small over the value on a phone, the line's size beside it from md up. */
const FACT_LABEL = 'text-xs text-muted-foreground md:text-sm';
/** Pages next to this one, in the ⋯ menu (pageMeta nav ids). */
const RELATED = ['tab:open-req-status', 'diagnose:interview-calendar'] as const;
/** Where Back goes on a fresh tab with no opener named. */
const BACK_FALLBACK = { label: 'Back to Open req status', to: OPEN_REQ_STATUS_PATH };
const NO_CANDIDATES: Candidate[] = [];

/** Where the role page was opened from, when the opener said so: `from` is a pathname plus search. */
export type RolePageFrom = EntityPageFrom;

/**
 * The Back button: one step back in the history when there is one, named after
 * the page that opened this one when it named itself; on a fresh tab, to that
 * page's address, else Open Req Status (entity/entityBack).
 */
export function roleBackTarget(state: unknown, locationKey: string): { label: string; to: string | -1 } {
  return entityBackTarget(state, locationKey, BACK_FALLBACK);
}

/** The status the ATS gives the role, in the words Open Req Status uses. */
function statusOf(req: Requisition): { label: string; tone: 'neutral' | 'warning' } {
  if (req.raw_status?.toLowerCase() === 'draft') return { label: 'Draft', tone: 'neutral' };
  if (req.status === RequisitionStatus.Open) return { label: 'Open', tone: 'neutral' };
  if (req.status === RequisitionStatus.OnHold) return { label: 'On hold', tone: 'warning' };
  if (req.status === RequisitionStatus.Canceled) return { label: 'Canceled', tone: 'neutral' };
  return { label: 'Closed', tone: 'neutral' };
}

/**
 * The weeks of the role's history: from the week it opened to this week, or
 * for a closed role to its last recorded activity (a hire dated after the
 * close still lands inside). Unknown open date: the Funnel report's default.
 * `startOverride` (the role's first activity, when asked for) starts the span
 * there instead of at the open date.
 */
function historyWindow(req: Requisition, lastActivity: Date | null, now: Date, startOverride?: Date): { asOf: Date; weeks: number; openedKnown: boolean } {
  const open = req.status === RequisitionStatus.Open || req.status === RequisitionStatus.OnHold;
  const candidatesEnd = [req.closed_at, lastActivity].filter((date): date is Date => !!date);
  const closedEnd = candidatesEnd.length ? new Date(Math.max(...candidatesEnd.map(date => date.getTime()))) : now;
  const asOf = open || closedEnd > now ? now : closedEnd;
  if (!req.opened_at) return { asOf, weeks: PIPELINE_REVIEW_WEEKS, openedKnown: false };
  const start = startOverride ?? req.opened_at;
  const span = Math.floor(calendarDays(startOfWeek(asOf), startOfWeek(start)) / 7) + 1;
  return { asOf, weeks: Math.max(1, span), openedKnown: true };
}

/** How long the panels wait for the owed scorecards: the metrics pass's own safety net. */
const SCORECARDS_WAIT_MS = 30_000;

export default function OpenReqRolePage({ reqId, atsSynced = null }: { reqId: string; atsSynced?: boolean | null }) {
  const { state, storeWithReviewQueues, hiringDataStore, rawDataStore, interviewStages, bookedKits, dataCapabilities } = useDashboard();
  // The store Open Req Status reads: review queues kept, the source filter applied.
  const dataStore = storeWithReviewQueues ?? state.dataStore;
  const structure = useOrgStructure();
  const { mask } = useMask();
  const navigate = useNavigate();
  const { openEvidence } = useEvidence();
  const [now] = useState(() => new Date());
  // A phone (below 768): short labels on the history switch, and a shorter saved flash.
  const phone = useIsMobile();
  // A saved purpose says so in a moment's flash, at every width: a notice
  // above the detail would push the section tabs down under the pointer.
  const flash = useFlashStatus();

  const req = useMemo(() => dataStore.requisitions.find(item => item.req_id === reqId) ?? null, [dataStore.requisitions, reqId]);
  const users = useMemo(() => new Map(dataStore.users.map(user => [user.user_id, user.name])), [dataStore.users]);

  // The same worker build as Open Req Status: the role's row and its
  // pipeline evidence. Looked up in the whole inventory, not a filtered list.
  const clock = useAssessmentClock(dataStore.lastImportAt);
  const { build, cutoff } = useOpenReqStatusBuild(dataStore, dataStore.config, clock, rowsScopeKey(state.filters, state.datasetEpoch));
  const row = useMemo(() => build?.inventory.find(item => item.req.req_id === reqId) ?? null, [build, reqId]);
  const hiringReqs = useMemo(() => hiringRequisitions(dataStore.requisitions, dataStore.config), [dataStore.requisitions, dataStore.config]);
  const targets = useOpenReqTargets(build && row ? structure.orgId : undefined, row ? [reqId] : []);
  const target = !row || isReviewQueue(reqId, dataStore.config) ? undefined
    : !structure.orgId ? resolveReqTarget(row.req, dataStore.config, undefined)
    : targets.ready ? resolveReqTarget(row.req, dataStore.config, targets.values.get(reqId))
    : { date: null, source: targets.error ? 'Not loaded' as const : 'Loading' as const };
  // The section on screen lives in the address (?tab=openings; Overview is
  // the default and leaves it out), so a reload or a shared link opens the
  // same section. A switch replaces the entry rather than adding one, and
  // keeps the router state that names the Back button.
  const location = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();
  const view = detailViewOf(searchParams.get('tab'));
  const setView = (next: DetailSection) => setSearchParams(previous => {
    const params = new URLSearchParams(previous);
    if (next === 'overview') params.delete('tab'); else params.set('tab', next);
    return params;
  }, { replace: true, state: location.state });
  const [targetOpen, setTargetOpen] = useState(false);

  // The browser tab names the role, as the page heading does. The layout
  // titles the tab after its own effects run, which come after this page's,
  // so the role's title is applied once those have settled, and the title
  // that was there is put back when the page goes.
  const ownNumber = req ? ownReqNumber(req) : null;
  const pageTitle = req ? `${ownNumber ? `${ownNumber} · ` : ''}${req.req_title} · PlatoVue` : null;
  useEffect(() => {
    if (!pageTitle) return undefined;
    let previous: string | null = null;
    const timer = window.setTimeout(() => { previous = document.title; document.title = pageTitle; }, 0);
    return () => { window.clearTimeout(timer); if (previous !== null) document.title = previous; };
  }, [pageTitle]);

  const inFilters = useMemo(() => {
    if (row) return matchesOpenReqDimensions(row, state.filters);
    if (!req) return true;
    return reqMatchesFilters(req, { ...state.filters, dateRange: { startDate: new Date(0), endDate: new Date(8.64e15) } });
  }, [row, req, state.filters]);
  // A member an admin fixed filters for does not see a role outside them,
  // even by its link (member access).
  const memberAccess = useMemberAccess();
  const memberLock = memberAccess?.lockedFilters;
  const lockedOut = !inFilters && hasLockedFilters(memberLock);

  // ── Role history: the Funnel report's weekly table, this role only ──
  // The role's own rows, cut out once; the report's functions take a req-id
  // set and keep the same rows, so the counts are the Funnel report's.
  const reqIds = useMemo(() => new Set([reqId]), [reqId]);
  const roleRows = useMemo(() => ({
    candidates: dataStore.candidates.filter(candidate => candidate.req_id === reqId),
    events: dataStore.events.filter(event => event.req_id === reqId),
    requisitions: req ? [req] : [],
  }), [dataStore.candidates, dataStore.events, req, reqId]);
  // Accepted offers, openings filled and offers still out, over the role's whole life.
  const outcome = useMemo(() => (req ? buildRoleOutcome(req, roleRows.candidates, cutoff, now) : null), [req, roleRows.candidates, cutoff, now]);
  // At the Offer stage with nothing sent, listed apart from the offers out; longest there first (undated last), as the Offers page lists them.
  const notSent = useMemo(() => roleRows.candidates.filter(candidate => isInOfferStageNotSent(candidate, dataStore.config.stageMapping)).sort((a, b) => {
    const x = a.current_stage_entered_at;
    const y = b.current_stage_entered_at;
    return (x && y ? x.getTime() - y.getTime() : x ? -1 : y ? 1 : 0) || a.candidate_id.localeCompare(b.candidate_id);
  }), [roleRows.candidates, dataStore.config.stageMapping]);

  // Review queues are out of the hiring portfolio: no health, no forecast, no "what to do".
  const inReviewQueue = isReviewQueue(reqId, dataStore.config);
  // Health over this role's own rows (an open role only, as reqHealthService assesses), at the assessment clock.
  const healthSettings = useMemo(() => reqHealthSettingsFor(dataStore.config.thresholds.stalledReqDays), [dataStore.config.thresholds.stalledReqDays]);
  const health = useMemo(() => (req && !inReviewQueue && isHealthAssessed(req)
    ? assessReqHealth(req, roleRows.candidates, roleRows.events, healthSettings, cutoff)
    : null), [req, inReviewQueue, roleRows, healthSettings, cutoff]);
  const lookup = useMemo(() => evidenceLookup(dataStore.requisitions, dataStore.users), [dataStore.requisitions, dataStore.users]);

  // What to do on this role, from the build this page already holds.
  const brief = useEntityBrief({ kind: 'role', reqId }, { build: { build, cutoff } });
  const liveRole = !!req && req.status === RequisitionStatus.Open && req.raw_status?.toLowerCase() !== 'draft' && !inReviewQueue;
  const showBrief = liveRole && (!build || (!!row && row.condition !== 'Paused'));
  // The role and dataset this page last showed its panels for (see `showContent` below).
  const shownFor = useRef<string | null>(null);
  const shownKey = `${reqId}:${state.datasetEpoch}`;
  // A metrics pass that never answers is ended by its own 30s safety net
  // (useMetricsCalculation); the panels wait no longer than that either.
  const [waitedOut, setWaitedOut] = useState<string | null>(null);
  useEffect(() => {
    if (shownFor.current === shownKey) return undefined;
    const timer = window.setTimeout(() => setWaitedOut(shownKey), SCORECARDS_WAIT_MS);
    return () => window.clearTimeout(timer);
  }, [shownKey]);
  // At Offer with nothing sent, in the outcome callout: every one where the
  // panels are not shown; where they are, only those Needs a move does not
  // list. It lists them first, but leaves out one parked at Offer (30 days
  // or more with nothing booked: the brief keeps those apart), and that one
  // stays here, or nothing on the page would say it. None while the brief
  // is still coming, so a line never shows and then moves into the panel.
  const calloutNotSent = useMemo(() => {
    if (!showBrief) return notSent;
    if (!brief.brief) return NO_CANDIDATES;
    const listed = new Set(needsAMoveRows(brief.brief).filter(item => item.group === 'offer-not-sent').map(item => item.candidateId));
    return notSent.filter(candidate => !listed.has(candidate.candidate_id));
  }, [showBrief, brief.brief, notSent]);

  // On track, as the On-track plan grades it: the role's forecast from the
  // shared pass (the context's state, so the pass is the app's one), against
  // the plan's own target. Open hiring roles in the inventory only.
  const forecasting = useForecastingBenchmarks(state);
  const forecast = forecasting.reqForecasts[reqId];
  const forecastsSettled = forecasting.status === 'error' || forecasting.reqForecastStatus === 'ready' || forecasting.reqForecastStatus === 'error';
  // The link shows only where the sidebar offers the plan: flag on, the member may open it, and the data can feed it.
  const onTrackPlanOpen = !!dataStore.config.featureFlags?.onTrackPlanV1 && canOpenPage(memberAccess, 'plan:on-track') && !pageDataGap('plan:on-track', dataCapabilities ?? ALL_CAPABILITIES);
  const planTarget = row && !inReviewQueue && row.condition !== 'Paused'
    ? resolvePlanTarget(row.req, dataStore.config, { enabled: !!structure.orgId, ready: targets.ready, error: targets.error, override: targets.values.get(reqId) })
    : null;
  // Null when the plan does not grade this role: the header leaves the fact
  // out and the detail keeps its "Not yet assessed" line.
  const onTrackStatus = planTarget ? roleOnTrack({ forecast, forecastsSettled, target: planTarget }) : null;
  const lastActivity = useMemo(() => {
    let latest: number | null = null;
    for (const event of roleRows.events) if (event.event_at) latest = Math.max(latest ?? 0, event.event_at.getTime());
    for (const candidate of roleRows.candidates) if (candidate.hired_at) latest = Math.max(latest ?? 0, candidate.hired_at.getTime());
    return latest === null ? null : new Date(latest);
  }, [roleRows]);
  // Records dated before the week the role opened: the table leaves them out
  // unless asked to start at the first one.
  const preOpen = useMemo(() => {
    if (!req?.opened_at) return null;
    const openWeek = startOfWeek(req.opened_at).getTime();
    let count = 0;
    let first: number | null = null;
    for (const event of roleRows.events) {
      if (!event.event_at) continue;
      const at = event.event_at.getTime();
      if (at >= openWeek) continue;
      count += 1;
      first = first === null ? at : Math.min(first, at);
    }
    return count && first !== null ? { count, first: new Date(first) } : null;
  }, [req, roleRows]);
  const [fromFirst, setFromFirst] = useState(false);
  const span = useMemo(() => (req ? historyWindow(req, lastActivity, now, fromFirst && preOpen ? preOpen.first : undefined) : null), [req, lastActivity, now, fromFirst, preOpen]);
  const history = useMemo(() => (req && span
    ? {
      label: 'This role',
      weeks: buildPipelineReviewWeeks(reqIds, roleRows.candidates, roleRows.events, roleRows.requisitions, span.asOf, span.weeks, interviewStages, dataStore.config.countScorecardOnlyInterviews ?? true, dataStore.config.timezone, bookedKits, dataStore.config.interviewSteps),
      roles: [{ title: (req.req_title ?? '').trim() || 'Untitled role', count: 1 }],
    }
    : null), [req, span, reqIds, roleRows, interviewStages, dataStore.config.countScorecardOnlyInterviews, dataStore.config.timezone, dataStore.config.interviewSteps, bookedKits]);
  // The panel votes behind the Held cells: the same inputs, so the same loops.
  const heldVerdicts = useMemo(() => (req && span
    ? heldVerdictsByWeek(reqIds, roleRows.candidates, roleRows.events, roleRows.requisitions, span.asOf, span.weeks, interviewStages, dataStore.config.countScorecardOnlyInterviews ?? true, dataStore.config.timezone, bookedKits, dataStore.config.interviewSteps)
    : undefined), [req, span, reqIds, roleRows, interviewStages, dataStore.config.countScorecardOnlyInterviews, dataStore.config.timezone, dataStore.config.interviewSteps, bookedKits]);
  const openCell = (_group: number, week: PipelineReviewWeek, column: PipelineReviewColumn) => {
    const spec = PIPELINE_REVIEW_COLUMNS.find(item => item.key === column);
    if (!req || !span || !spec) return;
    const rows = pipelineReviewCellRows(reqIds, roleRows.candidates, roleRows.events, roleRows.requisitions, dataStore.users, span.asOf, week.weekStart, column, span.weeks, interviewStages, dataStore.config.countScorecardOnlyInterviews ?? true, dataStore.config.timezone, bookedKits, dataStore.config.interviewSteps);
    openEvidence({
      title: `${req.req_title} · ${spec.label}`,
      subtitle: `Week of ${format(week.weekStart, 'MMM d, yyyy')}`,
      // How a week is counted, said where its rows are: counted as on the Funnel report.
      description: `${spec.label} on this role in the week of ${format(week.weekStart, 'MMM d')}, Monday to Sunday.${isHeldInterviewColumn(column) ? ' Held: Greenhouse marked the interview complete, or a scorecard was filed for it.' : ''}`,
      sections: [isHeldInterviewColumn(column)
        ? evidenceSection(column, spec.label, rows, 'Held on', 'interview')
        : evidenceSection(column, spec.label, rows, column === 'hires' ? 'Hired on' : column === 'offers' ? 'Offer extended on' : column === 'applicants' ? 'Applied' : 'Entered on', column === 'offers' ? 'offer' : 'people')],
    });
  };

  // ── Interviews: the calendar's build, this role's visits ──
  const calendarStore = hiringDataStore ?? rawDataStore;
  const windowDays = state.dataStore.config.dataWindowDays;
  const historyCutoff = useMemo(() => dataWindowCutoff(windowDays), [windowDays]);
  // The org's switch for scorecard-only interviews, one object per value so the worker does not rebuild each render.
  const countScorecardOnly = state.dataStore.config.countScorecardOnlyInterviews ?? true;
  const orgTimezone = state.dataStore.config.timezone;
  const interviewSteps = state.dataStore.config.interviewSteps;
  const calendarConfig = useMemo(() => ({ countScorecardOnlyInterviews: countScorecardOnly, timezone: orgTimezone, interviewSteps }), [countScorecardOnly, orgTimezone, interviewSteps]);
  const noInterviewRecords = useMemo(() => lacksInterviewRecords(rawDataStore?.events), [rawDataStore?.events]);
  const calendar = useInterviewCalendar({
    requisitions: calendarStore.requisitions,
    candidates: calendarStore.candidates,
    events: calendarStore.events,
    users: calendarStore.users,
    config: calendarConfig,
    historyCutoff,
    // The kits ever booked, review queues included: every other surface's set.
    bookedKits,
  }, state.datasetEpoch);
  const interviews = useMemo(() => {
    if (!calendar.data) return [];
    // The master Source filter narrows the candidates, as on the calendar.
    const visible = state.dataStore.candidates !== calendarStore.candidates ? new Set(state.dataStore.candidates.map(candidate => candidate.candidate_id)) : null;
    const config = calendar.data.config;
    return calendar.data.interviews.filter(iv => iv.reqId === reqId && (!visible || visible.has(iv.candidateId))).map(iv => withLiveStatus(iv, now, config));
  }, [calendar.data, reqId, state.dataStore.candidates, calendarStore.candidates, now]);
  const visits = useMemo(() => groupVisits(interviews), [interviews]);
  const candidateIds = useMemo(() => [...new Set(interviews.map(iv => iv.candidateId))], [interviews]);
  // The section's counts: a hosted sitting (a lunch, a walk-out) is listed but
  // is no interview, and a candidate with only those is not counted.
  const interviewTotals = useMemo(() => {
    const counted = interviews.filter(iv => !iv.hosted);
    return { interviews: counted.length, candidates: new Set(counted.map(iv => iv.candidateId)).size };
  }, [interviews]);
  // Where each interviewed candidate stands now, from the store the calendar was built from.
  const calendarCandidateById = useMemo(() => new Map(calendarStore.candidates.filter(candidate => candidate.req_id === reqId).map(candidate => [candidate.candidate_id, candidate])), [calendarStore.candidates, reqId]);
  const [selected, setSelected] = useState<CalendarVisit | null>(null);
  const recruiterPageIds = useMemo(() => new Set((state.overview?.recruiterSummaries ?? []).map(summary => summary.recruiterId)), [state.overview?.recruiterSummaries]);
  const links: VisitLinks = {
    open: path => { setSelected(null); navigate(path); },
    showInterviewer: (id, visit) => { setSelected(null); navigate(calendarInterviewerPath(id, startOfWeek(visit.day))); },
    hasRecruiterPage: id => recruiterPageIds.has(id),
    currentReqId: reqId,
  };

  const back = <EntityBack fallback={BACK_FALLBACK} />;
  const loading = state.isLoading && !dataStore.requisitions.length;

  if (!req) {
    return <EntityPageShell back={back}>
      {loading
        ? <EntityLoading />
        : <EntityNotFound
          title="Role not found"
          description="No requisition with this id is in the loaded data. It may belong to another workspace, or the link may be incomplete."
          action={{ label: 'Go to Open req status', onClick: () => navigate(OPEN_REQ_STATUS_PATH) }}
        />}
    </EntityPageShell>;
  }

  const status = statusOf(req);
  // This page's name, for "Back to <role>" on the pages its names open.
  const fromLabel = (req.req_title ?? '').trim() || 'This role';
  const personLink = (id: string | null | undefined, kind: 'hm' | 'recruiter') => {
    const name = id ? users.get(id) : undefined;
    if (!name) return <span className="text-muted-foreground">{NA}</span>;
    return <EntityLink kind={kind} id={id} from={fromLabel}>{mask(name, 'name')}</EntityLink>;
  };
  // Why the detail is missing, or why it may not match the portfolio.
  const notInInventory = build && !row;
  const reason = status.label === 'Closed' ? 'This role is closed'
    : status.label === 'Canceled' ? 'This role is canceled'
    : status.label === 'Draft' ? 'This role is a draft'
    : null;
  const closedOn = status.label === 'Closed' ? (req.closed_at && Number.isFinite(req.closed_at.getTime()) ? ` Closed ${format(req.closed_at, 'MMM d, yyyy')}.` : ' Close date not recorded.') : '';
  const notice = reason
    ? `${reason}. Open req status covers open and on-hold roles only, so its detail is not shown; the history and interviews below still are.${closedOn}`
    : notInInventory ? 'This role is not in the Open req status inventory, so its detail is not shown; the history and interviews below still are.'
    : null;

  if (lockedOut) return <EntityPageShell back={back}><EntityNoAccess title="You don't have access to this role" /></EntityPageShell>;

  // Everything under the header waits, as one skeleton, until what sits above
  // the section tabs has its final size: the role's build, and on a live role
  // the brief with its owed scorecards, which come from the metrics pass
  // seconds after the build. Drawn sooner, Needs a move would grow under the
  // reader and push the tabs and every panel below them down. Once shown the
  // panels stay for that dataset: a later recompute (a sync refresh, a filter
  // change) never brings the skeleton back. A new dataset (an import, a new
  // organization) does: its scorecards are owed afresh, and the panels would
  // otherwise shrink under the reader and grow back.
  if ((!!build || !!reason) && (!showBrief || (!!brief.brief && brief.scorecardsSettled) || waitedOut === shownKey)) shownFor.current = shownKey;
  const showContent = shownFor.current === shownKey;

  // The On-track plan's status for this role, labeled as the plan's, in the
  // plan's colours: never the health badge beside it, which can also say
  // "At risk" by another rule. The status word only, no odds and no fill
  // date; it opens this role in the plan where the sidebar offers the plan.
  const onTrackFact = onTrackStatus && (
    <div className={FACT}>
      <dt className={FACT_LABEL}>On-track plan</dt>
      <dd className="inline-flex items-center">
        {onTrackStatus.kind === 'checking'
          ? <span className="text-muted-foreground">Checking</span>
          : onTrackPlanOpen
            ? <button
              type="button"
              onClick={() => navigate(planHref('/plan/on-track', { req: reqId }))}
              aria-label={`On-track plan: ${onTrackStatus.label}. Open this role in the On-track plan`}
              className="inline-flex min-h-[44px] items-center rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring/50 md:min-h-0"
            >
              <Badge tone={PLAN_STATUS_TONE[onTrackStatus.status]}>{onTrackStatus.label}</Badge>
            </button>
            : <Badge tone={PLAN_STATUS_TONE[onTrackStatus.status]}>{onTrackStatus.label}</Badge>}
        <HelpPopoverButton help={ROLE_PANEL_HELP.onTrack} label="How the on-track status is decided" />
      </dd>
    </div>
  );

  // The condition Open req status gives the role, when it is one to act on;
  // shown here, so the detail's Next step does not repeat it.
  const condition = row && (row.condition === 'Needs attention' || row.condition === 'Paused') ? row.condition : null;
  // Days open, in calendar days: to the assessment clock while the role is
  // open or on hold, to its close date once closed (reqHealthService's rule),
  // and a closed role shows both dates so it never reads as still open.
  // Nothing when either date is not recorded, never 0.
  const stillOpen = req.status === RequisitionStatus.Open || req.status === RequisitionStatus.OnHold;
  const daysOpen = calendarDaysOrNull(stillOpen ? cutoff : req.closed_at, req.opened_at);
  const dayLabel = (date: Date) => format(date, date.getFullYear() === cutoff.getFullYear() ? 'MMM d' : 'MMM d, yyyy');

  // The header's facts: one wrapped line from md up, in the candidate page's
  // order; on a phone a 2-column grid, each fact a 44px cell with its label
  // over its value, the badges on their own first line.
  const facts = (
    <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm md:flex md:flex-wrap md:items-center md:gap-x-5">
      <div className="col-span-2 flex min-h-11 items-center md:min-h-0">
        <dt className="sr-only">Status</dt>
        <dd className="flex flex-wrap items-center gap-2">
          <Badge tone={status.tone}>{status.label}</Badge>
          {condition && <Badge tone={condition === 'Needs attention' ? 'warning' : 'neutral'}>{condition}</Badge>}
          {health && <RoleHealthBadge req={req} assessment={health} candidates={roleRows.candidates} lookup={lookup} settings={healthSettings} />}
        </dd>
      </div>
      <div className={`${FACT} tabular-nums`}><dt className={`${FACT_LABEL} md:sr-only`}>Req</dt><dd><ReqNumberLink req={req} /></dd></div>
      {daysOpen !== null && req.opened_at && (
        <div className={FACT}>
          <dt className={`${FACT_LABEL} md:sr-only`}>Open</dt>
          {stillOpen || !req.closed_at
            ? <dd className="tabular-nums">{daysOpen.toLocaleString()} {daysOpen === 1 ? 'day' : 'days'}<span className="max-md:hidden"> open</span><span className="text-muted-foreground"> · since {dayLabel(req.opened_at)}</span></dd>
            : <dd className="tabular-nums"><span className="max-md:hidden">Open </span>{daysOpen.toLocaleString()} {daysOpen === 1 ? 'day' : 'days'}<span className="text-muted-foreground"> · {dayLabel(req.opened_at)} – {dayLabel(req.closed_at)}</span></dd>}
        </div>
      )}
      <div className={FACT}><dt className={FACT_LABEL}>Recruiter</dt><dd className="min-w-0 break-words">{personLink(req.recruiter_id, 'recruiter')}</dd></div>
      <div className={FACT}><dt className={FACT_LABEL}>Hiring manager</dt><dd className="min-w-0 break-words">{personLink(req.hiring_manager_id, 'hm')}</dd></div>
      {onTrackFact}
    </dl>
  );

  // The weeks the history covers, in its header: since the open date (or the
  // first activity, when asked for), to the last recorded activity of a
  // closed role. How a week counts is behind the panel's ?.
  const weeksText = (weeks: number) => `${weeks} ${weeks === 1 ? 'week' : 'weeks'}`;
  const historyScope = span && `${span.openedKnown && req.opened_at
    ? fromFirst && preOpen
      ? `Since first activity ${format(preOpen.first, 'MMM d, yyyy')} · ${weeksText(span.weeks)}`
      : `Since ${format(req.opened_at, 'MMM d, yyyy')} · ${weeksText(span.weeks)}`
    : `Open date not recorded · last ${weeksText(span.weeks)}`}${span.asOf < now ? ` · to ${dayLabel(span.asOf)}` : ''}`;
  // Records dated before the open date: one switch, in the same place in both
  // states. On a phone the labels are short so both fit the track at 360px.
  const historyStart = preOpen && req.opened_at ? (
    <Segmented
      ariaLabel="History start"
      value={fromFirst ? 'first' : 'open'}
      onChange={value => setFromFirst(value === 'first')}
      options={[
        { value: 'open', label: `${phone ? 'Open' : 'From open'} · ${format(req.opened_at, 'MMM d')}` },
        { value: 'first', label: `${phone ? 'First' : 'From first activity'} · ${format(preOpen.first, 'MMM d')} (+${preOpen.count})` },
      ]}
    />
  ) : undefined;
  // The interviews' counts, in their header: a hosted sitting is listed but
  // not counted. The calendar's first day only when it starts after the role
  // opened, so part of the role's life is not covered.
  const interviewsScope = calendar.data && interviews.length
    ? `${interviewTotals.interviews.toLocaleString()} ${interviewTotals.interviews === 1 ? 'interview' : 'interviews'} · ${interviewTotals.candidates.toLocaleString()} ${interviewTotals.candidates === 1 ? 'candidate' : 'candidates'}${req.opened_at && calendar.data.from > req.opened_at ? ` · since ${format(calendar.data.from, 'MMM d, yyyy')}` : ''}`
    : undefined;

  return <EntityPageShell back={back}>
    {/* The candidate and hiring manager pages' header: the title, the ? (the
        role page help drawer), the ⋯ (Related pages) and the facts. */}
    <header>
      <SubViewHeader
        title={req.req_title}
        titleOnPhone
        navId="entity:role"
        helpContent={ROLE_PAGE_HELP}
        // The guide is Open req status's article: a role's title never becomes an address.
        guideArticle="page-open-req-status"
        related={RELATED}
        notice={facts}
      />
    </header>

    {notice && <Notice compact role="none">{notice}</Notice>}
    {!inFilters && <Notice compact role="none">This role is outside your current filters.</Notice>}

    {!showContent ? (
      <section className="glass-panel p-4" aria-busy="true" aria-label="Loading the role"><TableSkeletonV2 rows={6} /></section>
    ) : <>
    {outcome && <RoleOutcomeCallout
      req={req}
      outcome={outcome}
      candidates={dataStore.candidates}
      requisitions={dataStore.requisitions}
      users={dataStore.users}
      stageMapping={dataStore.config.stageMapping}
      today={now}
      notSent={calloutNotSent}
    />}

    {showBrief && <>
      <NeedsAMovePanel brief={brief} from={fromLabel} showRole={false} groupScorecards showParked />
      <CloseToOfferPanel brief={brief} from={fromLabel} showRole={false} />
    </>}

    {row ? (
      <section aria-label="Role detail" className="glass-panel space-y-4 p-4 text-sm leading-relaxed">
        <OpenReqDetailBody
          view={view}
          onViewChange={setView}
          showSections
          selected={row}
          requisitions={hiringReqs}
          events={dataStore.events}
          cutoff={cutoff}
          evidence={build?.pipelineEvidence(row)}
          target={target}
          onEditTarget={structure.orgId && targets.ready && target ? () => setTargetOpen(true) : undefined}
          conditionInHeader={!!condition}
          onTrackInHeader={!!onTrackStatus}
          purposeEditor={<OpenReqPurposeEditor reqId={reqId} onSaved={reviewQueue => flash(!reviewQueue ? 'Saved as a hiring role' : phone ? 'Saved as a review queue' : 'Saved as a review queue. Restore it from Review queues on Open req status')} />}
        />
      </section>
    ) : null}
    {row && target && structure.orgId && <OpenReqTargetEditor key={reqId} open={targetOpen} title={req.req_title} target={target} automatic={resolveReqTarget(row.req, dataStore.config, undefined)} version={targets.values.get(reqId)} ready={targets.ready} loadError={targets.error} onReload={() => void targets.reload()} onSave={(revision, date) => targets.save(reqId, revision, date)} onClose={() => setTargetOpen(false)} />}

    {/* No interview records in the data: the section is not shown. */}
    {!noInterviewRecords && <section aria-label="Interviews for this role" className="glass-panel space-y-4 p-4">
      <SectionHeaderV2
        title="Interviews for this role"
        help={ROLE_PANEL_HELP.interviews}
        subtitle={interviewsScope} // caption-ok: figure and scope, the counts and the calendar's first day
      />
      {!calendar.data ? (
        calendar.building
          ? <div aria-busy="true"><TableSkeletonV2 rows={4} /></div>
          : <p className="text-sm text-muted-foreground">{calendar.error ?? 'No interview records in the loaded data.'}</p>
      ) : !interviews.length ? (
        <EmptyStateV2
          size="sm"
          icon={CalendarDays}
          title="No interviews on the calendar for this role"
          description={`The interview calendar keeps interviews from ${format(calendar.data.from, 'MMM d, yyyy')} on, and everything booked ahead.`}
        />
      ) : (
        <>
          <CandidateNamesScope candidateIds={candidateIds}>
            <RoleInterviewsByCandidate
              interviews={interviews}
              candidateById={calendarCandidateById}
              now={now}
              config={calendar.data.config}
              onOpenInterview={iv => setSelected(visits.find(visit => visit.interviews.some(item => item.eventId === iv.eventId)) ?? null)}
              caption="Interviews for this role"
              from={fromLabel}
            />
          </CandidateNamesScope>
          <InterviewDetailDrawer
            visit={selected}
            now={now}
            config={calendar.data.config}
            historyNote={selected ? historyNoteFor(calendar.data, startOfWeek(selected.day)) : null}
            onClose={() => setSelected(null)}
            links={links}
            atsName={calendarAtsName(atsSynced)}
          />
        </>
      )}
    </section>}

    <section aria-label="Role history" className="glass-panel space-y-4 p-4">
      <SectionHeaderV2
        title="Role history"
        help={ROLE_PANEL_HELP.history}
        helpLabel="How the role history counts"
        subtitle={historyScope} // caption-ok: scope, the weeks the table covers
        actions={historyStart}
      />
      {/* Weeks across, newest on the right; it opens scrolled to the latest. */}
      {history && <RoleHistoryGrid weeks={history.weeks} verdicts={heldVerdicts} onCell={(week, column) => openCell(0, week, column)} />}
    </section>

    {/* Where this role's pipeline came from, and how the role compares with its
        cohort (the stage-timing comparison's function × level group). */}
    <RoleSourcesPanel reqId={reqId} store={dataStore} asOf={cutoff} />
    <RolePeerComparison reqId={reqId} store={dataStore} asOf={cutoff} />
    </>}
    {/* Out of the flow, last, so it never moves the page. */}
    {flash.node}
  </EntityPageShell>;
}
