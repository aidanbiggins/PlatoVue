'use client';

/**
 * Data Health Tab V2 - Monitor data hygiene: zombie reqs, ghost candidates, and TTF accuracy
 *
 * V2 component that renders as a sub-view within SettingsTabV2.
 * Uses V2 design patterns: glass-panel, Tailwind tokens, lucide-react icons.
 */

import { relatedPages } from './pageMeta';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { DATA_HEALTH_TILE_HELP } from './kpiTileHelp';
import { Check, X } from 'lucide-react';
import { subDays } from 'date-fns';
import {
  Requisition,
  Candidate,
  Event,
  User,
  RequisitionStatus,
  MetricFilters,
  CanonicalStage,
} from '../../types';
import type { StageMappingConfig } from '../../types/config';
import { computeStageCoverage, FUNNEL_STAGE_ORDER } from './commandCenterHelpers';
import type { StageCoverageRow } from './commandCenterHelpers';
import {
  ReqHealthStatus,
  DataHygieneExclusions,
  DEFAULT_HYGIENE_SETTINGS,
  HYGIENE_SCORE_BANDS,
} from '../../types/dataHygieneTypes';
import { useSoWhatRegister } from '../../hooks/useSoWhat';
import { useDashboard } from '../../hooks/useDashboardContext';
import { useAuth } from '../../../contexts/AuthContext';
import { useJuiceboxDataHealth } from '../../hooks/useJuiceboxDataHealth';
import { juiceboxHealthPack } from '../../services/juiceboxDataHealth';
import { JuiceboxDataHealthPanel } from './outreach/JuiceboxDataHealthPanel';
import { InterviewRecordingsDataHealthPanel } from './InterviewRecordingsDataHealthPanel';
import { useMetricsReadiness } from '../../hooks/useMetricsReadiness';
import { useIsMobile } from '../../hooks/useIsMobile';
import { useInterviewCalendar } from '../../hooks/useInterviewCalendar';
import type { PageFactPack } from '../../types/soWhatTypes';
import { collectKeyPaths } from '../../services/soWhatScrubber';
import { AnimatedEntry } from './AnimatedEntry';
import { TinyLabel } from './HeadingsV2';
import { SectionHeaderV2 } from './SectionHeaderV2';
import { EmptyStateV2 } from './EmptyStateV2';
import { SubViewHeader } from './SubViewHeader';
import { KPICardV2 } from './KPICardV2';
import { MobileKpiGrid } from './MobileKpiGrid';
import { MobileSection } from './MobileSection';
import { Badge, Button, IconButton, InfoTip, ViewSwitch, CHECKBOX_BOX, CHECKBOX_BOX_CHECKED, CHECKBOX_BOX_IDLE, type ControlTone } from '../common/controls';
import { GreenhouseReqLink } from '../common/GreenhouseReqLink';
import { CandidateLabel, CandidateNamesScope } from './common/CandidateLabel';
import { NA, formatDate, formatDateRange } from './format';
import { useMask } from '../../contexts/DataMaskingContext';
import {
  assessAllReqHealth,
  detectGhostCandidates,
  calculateDataHygieneSummary,
  calculateTTFComparison,
  isHealthAssessed
} from '../../services/reqHealthService';
import { detectDateSequenceIssues } from '../../services/diagnosticsService';
import { dataWindowCutoff } from '../../services/dataWindowService';
import { CALENDAR_STAGE_LABEL, interviewStatusLabel, type CalendarInterview } from '../../services/interviewCalendarService';
import { reqMatchesFilters } from '../../services/filterUtils';
import { reqDisplayId } from '../../services/reqDisplay';
import { candidateRowLabel } from '../../services/atsLinks';
import { DataTableV2 } from './table';
import { useEvidence } from './evidence';
import { evidenceLookup, evidenceRowOf, evidenceRowsForIds, evidenceRowsForRefs, evidenceSection, requisitionEvidenceSection, scorecardEvidenceRow } from '../../services/evidenceRows';
import { hasLeftPipeline } from '../../services/enrichment/selectors';
import { TableSkeletonV2 } from './ChartSkeletonV2';
import type { SortDirection } from './table';
import type {
  DateSequenceIssue,
  DateSequenceRuleId,
  DateSequenceSample,
  GhostCandidateAssessment,
  ReqHealthAssessment,
} from '../../types/dataHygieneTypes';
import { StageMappingGapNotice } from './StageMappingGapNotice';
import { EntityLink } from './common/EntityLink';
import { DATA_HEALTH_PAGE_HELP, DATA_HEALTH_PANEL_HELP } from '../../help/pageHelp';
import type { StageMapping } from '../../types/config';
import { ALL_CAPABILITIES } from '../../services/dataCapabilities';

// Stable empties, so the mapping-gap notice's memo holds when a store lacks a list.
const NO_MAPPINGS: StageMapping[] = [];
const NO_CANDIDATES: Candidate[] = [];
const NO_EVENTS: Event[] = [];


interface DataHealthTabV2Props {
  requisitions: Requisition[];
  candidates: Candidate[];
  events: Event[];
  users: User[];
  filters: MetricFilters;
  stageMapping: StageMappingConfig;
  excludedReqIds: Set<string>;
  onToggleExclusion: (reqId: string) => void;
}

// Status tone — the same six tones every other Diagnose tab tints with.
const STATUS_TONE: Record<ReqHealthStatus, ControlTone> = {
  [ReqHealthStatus.ACTIVE]: 'success',
  [ReqHealthStatus.STALLED]: 'warning',
  [ReqHealthStatus.ZOMBIE]: 'destructive',
  [ReqHealthStatus.AT_RISK]: 'accent',
};

const STATUS_LABELS: Record<ReqHealthStatus, string> = {
  [ReqHealthStatus.ACTIVE]: 'Active',
  [ReqHealthStatus.STALLED]: 'Stalled',
  [ReqHealthStatus.ZOMBIE]: 'Zombie',
  [ReqHealthStatus.AT_RISK]: 'At risk'
};

/** What each status means, from reqHealthService's rules. Shown on the badge and the Status header. */
const STATUS_DEFINITIONS: Record<ReqHealthStatus, string> = {
  [ReqHealthStatus.ACTIVE]: 'Active: an open req that is not stalled, zombie or at risk.',
  [ReqHealthStatus.STALLED]: 'Stalled: no candidate activity in 14–30 days.',
  [ReqHealthStatus.ZOMBIE]: 'Zombie: no candidate activity in 30+ days. It inflates time to fill.',
  [ReqHealthStatus.AT_RISK]: 'At risk: open 120+ days with fewer than 5 candidates.',
};

/** The funnel's stage names, so a stuck candidate's stage reads like the coverage table's. */
const STAGE_NAME = new Map<string, string>(FUNNEL_STAGE_ORDER.map(s => [s.stage as string, s.label]));

/** Every canonical stage key, so only those are renamed for display. */
const CANONICAL_STAGE_KEYS = new Set<string>(Object.values(CanonicalStage));

/**
 * A candidate's current stage for display. Canonical keys ("HM_SCREEN") take
 * the funnel's name; the canonical keys outside the funnel read as a word
 * ("LEAD" is "Lead"); anything else is a raw ATS stage name and is shown as
 * the ATS spells it, capitals included ("HR" stays "HR").
 */
function stageName(stage: string): string {
  const named = STAGE_NAME.get(stage);
  if (named) return named;
  if (CANONICAL_STAGE_KEYS.has(stage)) {
    const words = stage.toLowerCase().replace(/_/g, ' ');
    return words.charAt(0).toUpperCase() + words.slice(1);
  }
  return stage;
}

/** Coverage bar: the percentage as a thin bar coloured by the 90/70 bands, the number beside it. */
function CoverageBar({ pct }: { pct: number }) {
  const band = pct >= 90 ? 'bg-success' : pct >= 70 ? 'bg-warning' : 'bg-destructive';
  return (
    <div className="flex items-center justify-end gap-2">
      <div className="h-1.5 w-20 md:w-28 rounded-full bg-muted overflow-hidden" aria-hidden="true">
        <div className={`h-full rounded-full ${band}`} style={{ width: `${Math.max(0, Math.min(100, pct))}%` }} />
      </div>
      <span className="w-10 text-right tabular-nums text-foreground">{pct}%</span>
    </div>
  );
}

// ===== TABLE ROW MODELS + SORT =====

type SortState = { column: string; direction: SortDirection };
type LoggingRow = StageCoverageRow;
type HealthRow = { a: ReqHealthAssessment; req: Requisition; recruiterName: string; hmName: string };
/** One interviewer's scorecard-only interviews in the window, with the cards they were counted from. */
type RecordedRow = { interviewerId: string; name: string; interviews: number; datedByFiling: number; lastRecorded: Date; cards: CalendarInterview[] };
/** Interviews recorded by scorecard only are read over the last 30 days from today, whatever the date range. */
const RECORDED_WINDOW_DAYS = 30;
// Two paged tables share the page: 25 compact rows each keeps the diagnostics below within reach.
const PAGE_SIZE = 25;

/**
 * Compact rows keep the card's 16px gutter on the outer columns, so the table
 * lines up with the header above it instead of sitting 8px to the left.
 */
const COMPACT_TABLE_EDGES = '[&_th:first-child]:pl-4 [&_td:first-child]:pl-4 [&_th:last-child]:pr-4 [&_td:last-child]:pr-4';

/**
 * The reason for a dash in Date sequence issues, shown only when a rule has
 * one. How each section counts, and how to open its rows, is in the page's
 * help (DATA_HEALTH_PAGE_HELP), not under the section titles.
 */
const DATE_SEQUENCE_DASH = 'A dash means no record carried both dates to check.';

/** Row clicks open evidence; a click on the Greenhouse link inside a cell must not also. */
const stopIfLink = (e: React.MouseEvent) => {
  if ((e.target as HTMLElement).closest('a')) e.stopPropagation();
};
const STATUS_RANK: Record<ReqHealthStatus, number> = {
  [ReqHealthStatus.ZOMBIE]: 0, [ReqHealthStatus.STALLED]: 1, [ReqHealthStatus.AT_RISK]: 2, [ReqHealthStatus.ACTIVE]: 3,
};

function sortRows<T>(
  rows: T[],
  sort: SortState | null,
  getters: Record<string, (r: T) => string | number | null | undefined>
): T[] {
  if (!sort) return rows;
  const get = getters[sort.column];
  if (!get) return rows;
  const dir = sort.direction === 'asc' ? 1 : -1;
  return [...rows].sort((x, y) => {
    const a = get(x); const b = get(y);
    if (a == null && b == null) return 0;
    if (a == null) return 1;
    if (b == null) return -1;
    if (typeof a === 'number' && typeof b === 'number') return (a - b) * dir;
    return String(a).localeCompare(String(b)) * dir;
  });
}

/**
 * The "exclude from TTF" control in the req-health table.
 *
 * The shared `Checkbox` draws a 20px box and is the whole hit area, which a
 * finger cannot land on — and it carried no accessible name, so a screen
 * reader announced fifty identical "checkbox" rows. This draws the controls-kit
 * check box (the same one `Checkbox` draws) inside a 44px hit area, with the
 * req it belongs to as its name.
 */
function ExcludeToggle({
  checked,
  label,
  onToggle,
}: {
  checked: boolean;
  label: string;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={checked}
      aria-label={label}
      onClick={onToggle}
      className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
    >
      <span className={`${CHECKBOX_BOX} ${checked ? CHECKBOX_BOX_CHECKED : CHECKBOX_BOX_IDLE}`}>
        {checked && <Check className="size-3" aria-hidden="true" />}
      </span>
    </button>
  );
}

export function DataHealthTabV2({
  requisitions,
  candidates,
  events,
  users,
  filters,
  stageMapping,
  excludedReqIds,
  onToggleExclusion
}: DataHealthTabV2Props) {
  const [activeFilter, setActiveFilter] = useState<ReqHealthStatus | 'ALL'>('ALL');

  // "No ghost candidates" / "No requisitions" are claims about the data. While
  // rows are still landing or the metrics pass has not finished, the tables
  // below are empty for a reason that has nothing to do with the tenant, so
  // they pulse instead. One rule for every screen: hooks/useMetricsReadiness.
  const { state, bookedKits, dataCapabilities } = useDashboard();
  const capabilities = dataCapabilities ?? ALL_CAPABILITIES;
  const { computing } = useMetricsReadiness(state);
  // One status filter on the page: in the card header on a desktop, inside the folded section on a phone.
  const isMobile = useIsMobile();

  // Juicebox outreach: every week PlatoVue holds, whatever the filters say.
  const { canManageMembers: isAdmin } = useAuth();
  const juicebox = useJuiceboxDataHealth();
  const juiceboxPack = useMemo(() => juiceboxHealthPack(juicebox.summary, juicebox.facts, filters), [juicebox.summary, juicebox.facts, filters]);

  const filteredRequisitions = useMemo(() => {
    return requisitions.filter(req => {
      if (!reqMatchesFilters(req, filters)) return false;

      const openedAt = req.opened_at ? new Date(req.opened_at) : null;
      const closedAt = req.closed_at ? new Date(req.closed_at) : null;

      // Mirror the requisition-overlap semantics used elsewhere in Diagnose:
      // show reqs that were active at any point in the selected range.
      if (!openedAt) return true;
      return openedAt <= filters.dateRange.endDate &&
        (!closedAt || closedAt >= filters.dateRange.startDate);
    });
  }, [requisitions, filters]);

  const filteredReqIds = useMemo(
    () => new Set(filteredRequisitions.map(r => r.req_id)),
    [filteredRequisitions]
  );

  const filteredCandidates = useMemo(
    () => candidates.filter(c => filteredReqIds.has(c.req_id)),
    [candidates, filteredReqIds]
  );

  // Every event belonging to the in-scope reqs, whatever its date. The date
  // range picks the reqs; it does not pick their activity.
  // - Req health and ghost candidates are as of today (the service clocks at
  //   now). Windowing the events hid activity after the range end or before
  //   its start, so reqs aged into stalled or zombie as the picker moved, and
  //   the counts disagreed with Overview, Command Center and On-Track.
  // - Stage coverage compares these against the same candidates the reqs
  //   bring in: windowing the events but not the candidates counted a stage
  //   entry only when it landed inside the range while the denominator kept
  //   the whole history, which is what produced "Logged 0 / Expected N".
  const reqScopedEvents = useMemo(
    () => events.filter(e => filteredReqIds.has(e.req_id)),
    [events, filteredReqIds]
  );

  const filteredUsers = useMemo(() => {
    const relevantUserIds = new Set<string>();
    filteredRequisitions.forEach(req => {
      if (req.recruiter_id) relevantUserIds.add(req.recruiter_id);
      if (req.hiring_manager_id) relevantUserIds.add(req.hiring_manager_id);
    });
    return users.filter(user => relevantUserIds.has(user.user_id));
  }, [users, filteredRequisitions]);

  // Build settings with current exclusions
  const settings: DataHygieneExclusions = useMemo(() => ({
    ...DEFAULT_HYGIENE_SETTINGS,
    excludedReqIds
  }), [excludedReqIds]);

  // Calculate all assessments
  const reqAssessments = useMemo(() =>
    assessAllReqHealth(filteredRequisitions, filteredCandidates, reqScopedEvents, settings),
    [filteredRequisitions, filteredCandidates, reqScopedEvents, settings]
  );

  // The requisitions the health table and its pills are about: in scope and
  // open, the only reqs reqHealthService assesses (isHealthAssessed). "All"
  // and every status pill count this one population, so the pills add up to
  // All and each shows the rows it filters. The hygiene summary counts the
  // same population, so the Zombie tile and its drawer agree.
  const healthBase = useMemo(() => {
    const inScope = new Map(filteredRequisitions.map(r => [r.req_id, r]));
    return reqAssessments.filter(a => {
      const req = inScope.get(a.reqId);
      return !!req && isHealthAssessed(req);
    });
  }, [reqAssessments, filteredRequisitions]);

  // On-hold reqs in scope: never assessed, so never Active. Listed apart.
  const onHoldReqIds = useMemo(
    () => filteredRequisitions.filter(r => r.status === RequisitionStatus.OnHold).map(r => r.req_id),
    [filteredRequisitions]
  );

  const ghostCandidates = useMemo(() =>
    detectGhostCandidates(filteredCandidates, filteredRequisitions, reqScopedEvents, filteredUsers, settings),
    [filteredCandidates, filteredRequisitions, reqScopedEvents, filteredUsers, settings]
  );

  // The raw vs true median TTF reads the hires dated in the master date
  // range, the sample the Command Center's median TTF reads. The reqs in
  // scope carry hires from any date, and the rest of the summary is about
  // those reqs, so only the TTF pair is re-run on the bounded sample.
  const summary = useMemo(() => {
    const base = calculateDataHygieneSummary(filteredRequisitions, filteredCandidates, reqScopedEvents, filteredUsers, settings);
    const ttf = calculateTTFComparison(filteredRequisitions, filteredCandidates, reqAssessments, settings, filters.dateRange);
    return { ...base, ...ttf };
  }, [filteredRequisitions, filteredCandidates, reqScopedEvents, filteredUsers, settings, reqAssessments, filters.dateRange]);
  const ttfRangeLabel = formatDateRange(filters.dateRange.startDate, filters.dateRange.endDate);

  // Source timestamps that contradict each other. Metrics already drop these
  // records; this makes the exclusion visible and names the records.
  const dateSequenceIssues = useMemo(
    () => detectDateSequenceIssues(filteredRequisitions, filteredCandidates),
    [filteredRequisitions, filteredCandidates]
  );

  // null when no rule could be evaluated (no dates to compare): the badge must
  // not read "0" and look clean.
  const dateSequenceTotal = useMemo<number | null>(
    () => dateSequenceIssues.every(issue => issue.count === null)
      ? null
      : dateSequenceIssues.reduce((sum, issue) => sum + (issue.count ?? 0), 0),
    [dateSequenceIssues]
  );

  // Interviews recorded by scorecard only: scorecards filed with no booking
  // in Greenhouse's scheduler. A data-quality signal about who schedules
  // outside Greenhouse, so the calendar is built with the rule on whatever
  // the org switch says; the switch only changes the note on the panel. The
  // build is the calendar's own (one held rule, off the main thread in
  // production); only arithmetic over its interviews runs here.
  const windowDays = state.dataStore.config?.dataWindowDays;
  const historyCutoff = useMemo(() => dataWindowCutoff(windowDays), [windowDays]);
  const orgTimezone = state.dataStore.config?.timezone;
  const orgInterviewSteps = state.dataStore.config?.interviewSteps;
  const recordedCalendarConfig = useMemo(() => ({ countScorecardOnlyInterviews: true, timezone: orgTimezone, interviewSteps: orgInterviewSteps }), [orgTimezone, orgInterviewSteps]);
  const recordedCalendar = useInterviewCalendar({ requisitions, candidates, events, users, historyCutoff, config: recordedCalendarConfig, bookedKits }, state.datasetEpoch);
  const countsRecordedAsHeld = state.dataStore.config?.countScorecardOnlyInterviews !== false;
  // null while the calendar builds: unknown is never 0. A card is in the
  // window by the day it names (its filing when it names none), on a req in
  // the page's master-filter scope.
  const recordedCards = useMemo<CalendarInterview[] | null>(() => {
    const interviews = recordedCalendar.data?.interviews;
    if (!interviews) return null;
    const since = subDays(new Date(), RECORDED_WINDOW_DAYS);
    return interviews.filter(iv => iv.status === 'recorded' && iv.startedAt >= since && filteredReqIds.has(iv.reqId));
  }, [recordedCalendar.data, filteredReqIds]);
  const recordedByInterviewer = useMemo(() => {
    const counts = new Map<string, number>();
    for (const iv of recordedCards ?? []) {
      const id = iv.interviewers[0]?.id ?? '';
      counts.set(id, (counts.get(id) ?? 0) + 1);
    }
    return counts;
  }, [recordedCards]);

  // "So what?" copilot — register fact pack for this page
  const soWhatFactPack = useMemo<PageFactPack | null>(() => {
    if (!summary) return null;
    const data = {
      // Null when no open req is in scope: unknown is never 0.
      hygiene_score: summary.hygieneScore,
      ttf_comparison: {
        raw_median_ttf: summary.rawMedianTTF,
        adjusted_median_ttf: summary.trueMedianTTF,
      },
      // The table's population: open reqs in scope. On-hold reqs are not assessed.
      req_health: {
        active: healthBase.filter(a => a.status === ReqHealthStatus.ACTIVE).length,
        stalled: healthBase.filter(a => a.status === ReqHealthStatus.STALLED).length,
        zombie: healthBase.filter(a => a.status === ReqHealthStatus.ZOMBIE).length,
        at_risk: healthBase.filter(a => a.status === ReqHealthStatus.AT_RISK).length,
        on_hold_not_assessed: onHoldReqIds.length,
      },
      ghost_candidates: {
        stagnant: summary.stagnantCandidateCount,
        abandoned: summary.abandonedCandidateCount,
      },
      top_zombie_reqs: healthBase
        .filter(a => a.status === ReqHealthStatus.ZOMBIE)
        .sort((a, b) => (b.daysSinceLastActivity ?? 0) - (a.daysSinceLastActivity ?? 0))
        .slice(0, 5)
        .map(a => ({ req_id: a.reqId, days_since_activity: a.daysSinceLastActivity })),
      date_sequence_issues: {
        total: dateSequenceTotal,
        // count is null when the rule had nothing to evaluate — never 0.
        by_rule: Object.fromEntries(
          dateSequenceIssues.map(issue => [
            issue.ruleId.toLowerCase(),
            { count: issue.count, evaluated: issue.evaluated, effect: issue.effect },
          ])
        ),
      },
      total_reqs: filteredRequisitions.length,
      total_candidates: filteredCandidates.length,
      // Counts by interviewer id only, never names. Null while the calendar builds.
      scorecard_only_interviews: {
        window_days: RECORDED_WINDOW_DAYS,
        counted_as_held: countsRecordedAsHeld,
        total: recordedCards ? recordedCards.length : null,
        by_interviewer: recordedCards
          ? [...recordedByInterviewer.entries()].sort((a, b) => b[1] - a[1]).map(([interviewer_id, interviews]) => ({ interviewer_id, interviews }))
          : null,
      },
      // Counts only: no names, no emails. Not part of the hygiene score.
      ...(juiceboxPack ? { juicebox: juiceboxPack } : {}),
    };
    return {
      page_id: 'data-health',
      page_label: 'Data health',
      generated_at: new Date().toISOString(),
      data,
      valid_key_paths: collectKeyPaths(data),
      filter_context: {
        recruiters: filters.recruiterIds,
        functions: filters.functions,
        business_units: filters.businessUnits,
        cost_centers: filters.costCenters,
        job_families: filters.jobFamilies,
        levels: filters.levels,
        regions: filters.regions,
        hiring_managers: filters.hiringManagerIds,
        date_range_start: filters.dateRange.startDate.toISOString(),
        date_range_end: filters.dateRange.endDate.toISOString(),
      },
      sample_sizes: { requisitions: filteredRequisitions.length, candidates: filteredCandidates.length },
      // Nothing in scope has no quality to rate: insufficient, never 'LOW'.
      data_quality: summary.hygieneScore === null ? 'INSUFFICIENT' : summary.hygieneScore >= HYGIENE_SCORE_BANDS.good ? 'HIGH' : summary.hygieneScore >= HYGIENE_SCORE_BANDS.fair ? 'MEDIUM' : 'LOW',
    };
  }, [summary, healthBase, onHoldReqIds.length, dateSequenceIssues, dateSequenceTotal, filteredRequisitions.length, filteredCandidates.length, filters, juiceboxPack, countsRecordedAsHeld, recordedCards, recordedByInterviewer]);
  useSoWhatRegister(soWhatFactPack);

  // Stage history coverage — recorded stage entries vs entries we only
  // inferred by forward-filling from a later stage. An entry event of any
  // type counts as recorded (ATS pulls log screens, interviews, offers and
  // hires as their own event types, never as STAGE_CHANGE).
  // Every reached stage is listed; the fully recorded ones in muted text,
  // gaps first, so the table never shows one stage at 0% and leaves the
  // reader to wonder where the others went. The panel renders only while
  // some stage has a gap to close.
  const stageCoverage = useMemo(
    () => computeStageCoverage(filteredCandidates, reqScopedEvents, stageMapping),
    [filteredCandidates, reqScopedEvents, stageMapping]
  );
  const loggingCompliance = useMemo(
    () => (stageCoverage.some(r => r.inferred > 0) ? stageCoverage : []),
    [stageCoverage]
  );
  // Arriving at #stage-history-coverage (a role's stage-movement data check
  // links here): bring that panel up once, when it is first drawn, and keep
  // it there while the panels above it finish drawing, until the reader
  // scrolls, taps or types (or for 10 seconds at most).
  const coverageRef = useRef<HTMLDivElement>(null);
  const coverageShown = loggingCompliance.length > 0;
  const arrivedAtCoverage = useRef(false);
  useEffect(() => {
    const panel = coverageRef.current;
    if (arrivedAtCoverage.current || !coverageShown || !panel || window.location.hash !== '#stage-history-coverage') return undefined;
    arrivedAtCoverage.current = true;
    const bring = () => panel.scrollIntoView?.({ block: 'start' });
    bring();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(bring);
    const input = ['wheel', 'touchstart', 'pointerdown', 'keydown'] as const;
    const stop = () => {
      observer.disconnect();
      window.clearTimeout(timer);
      for (const type of input) window.removeEventListener(type, stop, true);
    };
    const timer = window.setTimeout(stop, 10_000);
    for (const type of input) window.addEventListener(type, stop, true);
    observer.observe(document.body);
    return stop;
  }, [coverageShown]);

  // Filter assessments for display
  const displayAssessments = useMemo(() => {
    const filtered = activeFilter === 'ALL' ? [...healthBase] : healthBase.filter(a => a.status === activeFilter);

    // Sort: Zombies first, then by days since activity
    return filtered.sort((a, b) => {
      const statusOrder = { ZOMBIE: 0, STALLED: 1, AT_RISK: 2, ACTIVE: 3 };
      const statusDiff = statusOrder[a.status] - statusOrder[b.status];
      if (statusDiff !== 0) return statusDiff;
      return (b.daysSinceLastActivity || 0) - (a.daysSinceLastActivity || 0);
    });
  }, [healthBase, activeFilter]);

  const statusCounts = useMemo(() => {
    const counts = new Map<ReqHealthStatus, number>();
    for (const a of healthBase) counts.set(a.status as ReqHealthStatus, (counts.get(a.status as ReqHealthStatus) ?? 0) + 1);
    return counts;
  }, [healthBase]);

  // Maps for display
  const reqMap = useMemo(() =>
    new Map(filteredRequisitions.map(r => [r.req_id, r])),
    [filteredRequisitions]
  );

  const userMap = useMemo(() =>
    new Map(filteredUsers.map(u => [u.user_id, u])),
    [filteredUsers]
  );

  // Person names printed on this tab go through the masking provider, like
  // every other surface that prints a person.
  const { mask } = useMask();
  const maskName = useCallback(
    (value: string | undefined | null) => (value ? mask(value, 'name') : NA),
    [mask],
  );

  // Sortable, paged tables (standard DataTableV2 contract)
  const [loggingSort, setLoggingSort] = useState<SortState | null>(null);
  // Rules with hits first; a rule with nothing to check (null) sorts last.
  const [dateSeqSort, setDateSeqSort] = useState<SortState | null>({ column: 'count', direction: 'desc' });
  const [openDateSeqRule, setOpenDateSeqRule] = useState<DateSequenceRuleId | null>(null);
  const [ghostSort, setGhostSort] = useState<SortState>({ column: 'days', direction: 'desc' });
  const [ghostPage, setGhostPage] = useState(0);
  const [healthSort, setHealthSort] = useState<SortState | null>(null); // null = worst first (service order)
  const [recordedSort, setRecordedSort] = useState<SortState>({ column: 'interviews', direction: 'desc' });
  const [healthPage, setHealthPage] = useState(0);

  const allReqById = useMemo(() => new Map(requisitions.map(r => [r.req_id, r])), [requisitions]);

  // ---- Evidence: every number on this screen opens its rows ----
  const { openEvidence } = useEvidence();
  const evidenceLookupIdx = useMemo(() => evidenceLookup(state.dataStore.requisitions, state.dataStore.users), [state.dataStore.requisitions, state.dataStore.users]);
  const candidateById = useMemo(() => new Map(state.dataStore.candidates.map(c => [c.candidate_id, c])), [state.dataStore.candidates]);
  const openTtf = () => openEvidence({
    title: 'True time to fill vs raw',
    subtitle: 'Data health',
    description: `The hires behind each median: hires dated ${ttfRangeLabel}. Raw counts every one; true leaves out hires on zombie reqs and reqs you excluded. A hire whose start could not be measured is listed but not in the median.`,
    sections: [
      evidenceSection('true', `True (${summary.trueMedianTTF !== null ? `${summary.trueMedianTTF}d` : NA})`, evidenceRowsForIds(summary.trueHireIds, candidateById, evidenceLookupIdx, c => c.hired_at ?? null), 'Hired on'),
      evidenceSection('raw', `Raw (${summary.rawMedianTTF !== null ? `${summary.rawMedianTTF}d` : NA})`, evidenceRowsForIds(summary.rawHireIds, candidateById, evidenceLookupIdx, c => c.hired_at ?? null), 'Hired on'),
    ],
  });
  const openCoverageRow = (r: LoggingRow) => openEvidence({
    title: `${r.name} · stage history coverage`,
    subtitle: 'Data health',
    description: `Candidates who reached ${r.name}: those with an event recording the entry, and those whose entry was inferred from a later stage (no timestamp, so no duration).`,
    sections: [
      evidenceSection('recorded', 'Recorded', evidenceRowsForRefs(r.explicitRefs, candidateById, evidenceLookupIdx, { stage: r.name }), 'Entered on'),
      evidenceSection('inferred', 'Inferred', evidenceRowsForIds(r.inferredIds, candidateById, evidenceLookupIdx, undefined, { stage: r.name }), 'Entered on'),
    ],
  });
  const openDateSeqSample = (issue: DateSequenceIssue, sample: DateSequenceSample) => {
    if (sample.candidateId) {
      const c = candidateById.get(sample.candidateId);
      openEvidence({
        title: issue.label,
        subtitle: 'Data health',
        description: `${issue.effect} This record carries the contradicting timestamps.`,
        sections: [evidenceSection('record', 'Record', c ? [evidenceRowOf(c, evidenceLookupIdx, { reason: issue.label })] : [], 'Applied on', 'reason')],
      });
      return;
    }
    const req = state.dataStore.requisitions.find(q => reqDisplayId(q) === sample.reqLabel || q.req_id === sample.reqLabel);
    const onReq = req ? state.dataStore.candidates.filter(c => c.req_id === req.req_id).map(c => evidenceRowOf(c, evidenceLookupIdx, { at: c.applied_at ?? null, reason: issue.label })) : [];
    openEvidence({
      title: `${issue.label} · ${sample.reqLabel}`,
      subtitle: 'Data health',
      description: `${issue.effect} The contradiction is on the requisition; these are its candidates.`,
      sections: [evidenceSection('candidates', 'Candidates on the req', onReq, 'Applied on', 'reqSummary')],
    });
  };
  const openGhost = (g: GhostCandidateAssessment) => {
    const c = candidateById.get(g.candidateId);
    openEvidence({
      title: `${g.status === 'ABANDONED' ? 'Abandoned' : 'Stagnant'} · ${g.reqTitle}`,
      subtitle: 'Data health',
      description: `${g.daysInCurrentStage} days in ${stageName(g.currentStage)} with no recorded action since ${g.lastActionDate ? formatDate(g.lastActionDate) : 'the stage was entered'}.`,
      sections: [evidenceSection('candidate', 'Candidate', c ? [evidenceRowOf(c, evidenceLookupIdx, { at: g.lastActionDate, stage: g.currentStage })] : [], 'Last action on')],
    });
  };
  const openHealthRow = (r: HealthRow) => {
    const active = state.dataStore.candidates
      .filter(c => c.req_id === r.req.req_id && !c.hired_at && !hasLeftPipeline(c))
      .map(c => evidenceRowOf(c, evidenceLookupIdx, { at: c.current_stage_entered_at ?? null }));
    openEvidence({
      title: r.req.req_title,
      subtitle: 'Data health',
      description: `${STATUS_LABELS[r.a.status as ReqHealthStatus]}: ${r.a.daysOpen} days open, ${r.a.daysSinceLastActivity ?? NA} days since the last candidate activity. These are the candidates still in play on the req.`,
      sections: [evidenceSection('active', 'Active candidates', active, 'In stage since')],
    });
  };
  // The Zombie and Ghost tiles open their rows, like every other tile; the
  // table's status filter is the one place that narrows the table.
  const openZombies = () => {
    const zombieReqIds = healthBase.filter(a => a.status === ReqHealthStatus.ZOMBIE).map(a => a.reqId);
    const ids = new Set(zombieReqIds);
    const inPlay = state.dataStore.candidates
      .filter(c => ids.has(c.req_id) && !c.hired_at && !hasLeftPipeline(c))
      .map(c => evidenceRowOf(c, evidenceLookupIdx, { at: c.current_stage_entered_at ?? null }));
    openEvidence({
      title: 'Zombie reqs',
      subtitle: 'Data health',
      description: 'Open requisitions with no candidate activity in 30+ days, and the candidates still in play on them.',
      sections: [requisitionEvidenceSection('zombie', 'Zombie reqs', zombieReqIds, evidenceLookupIdx, inPlay)],
      note: 'Exclude a zombie req from time to fill in the requisition health table below.',
    });
  };
  const openOnHold = () => {
    const ids = new Set(onHoldReqIds);
    const inPlay = state.dataStore.candidates
      .filter(c => ids.has(c.req_id) && !c.hired_at && !hasLeftPipeline(c))
      .map(c => evidenceRowOf(c, evidenceLookupIdx, { at: c.current_stage_entered_at ?? null }));
    openEvidence({
      title: 'On-hold reqs',
      subtitle: 'Data health',
      description: 'On-hold requisitions in scope, and the candidates still in play on them. Health is assessed on open reqs only, so these carry no status and are left out of the requisition health counts; neither they nor the candidates on them count toward the hygiene score.',
      sections: [requisitionEvidenceSection('on-hold', 'On hold · not assessed', onHoldReqIds, evidenceLookupIdx, inPlay)],
    });
  };
  const openGhosts = () => {
    const rowsOf = (list: GhostCandidateAssessment[]) => list.flatMap(g => {
      const c = candidateById.get(g.candidateId);
      return c ? [evidenceRowOf(c, evidenceLookupIdx, { at: g.lastActionDate, stage: g.currentStage })] : [];
    });
    openEvidence({
      title: 'Ghost candidates',
      subtitle: 'Data health',
      description: 'Active candidates stuck 10 or more days in a stage on a req that is still open.',
      sections: [
        evidenceSection('abandoned', 'Abandoned · 30+ days', rowsOf(ghostCandidates.filter(g => g.status === 'ABANDONED')), 'Last action on'),
        evidenceSection('stagnant', 'Stagnant · 10–29 days', rowsOf(ghostCandidates.filter(g => g.status !== 'ABANDONED')), 'Last action on'),
      ],
    });
  };
  const ghostReqLabel = (g: GhostCandidateAssessment) => { const r = allReqById.get(g.reqId); return r ? reqDisplayId(r) : g.reqId; };

  // Unsorted, the gaps come first and the fully recorded stages after them.
  const sortedLogging = useMemo(() => {
    if (!loggingSort) return [...loggingCompliance].sort((a, b) => Number(a.inferred === 0) - Number(b.inferred === 0));
    return sortRows(loggingCompliance, loggingSort, {
      name: r => r.name, explicit: r => r.explicit, inferred: r => r.inferred,
      reached: r => r.reached, coverage: r => r.coveragePct,
    });
  }, [loggingCompliance, loggingSort]);

  const sortedDateSeq = useMemo(() => sortRows(dateSequenceIssues, dateSeqSort, {
    rule: (i) => i.label,
    count: (i) => i.count,
    effect: (i) => i.effect,
  }), [dateSequenceIssues, dateSeqSort]);

  const openDateSeqIssue = useMemo<DateSequenceIssue | null>(
    () => dateSequenceIssues.find(i => i.ruleId === openDateSeqRule) ?? null,
    [dateSequenceIssues, openDateSeqRule]
  );

  const sortedGhosts = useMemo(() => sortRows(ghostCandidates, ghostSort, {
    candidate: g => candidateRowLabel(null, g.candidateId),
    req: g => ghostReqLabel(g),
    stage: g => stageName(g.currentStage),
    days: g => g.daysInCurrentStage,
    recruiter: g => g.recruiterName,
    status: g => g.status,
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [ghostCandidates, ghostSort, allReqById]);
  // Names resolve for the page on screen, never for every row.
  const visibleGhosts = useMemo(
    () => sortedGhosts.slice(ghostPage * PAGE_SIZE, (ghostPage + 1) * PAGE_SIZE),
    [sortedGhosts, ghostPage]
  );
  const visibleGhostIds = useMemo(() => visibleGhosts.map(g => g.candidateId), [visibleGhosts]);
  const dateSeqSampleIds = useMemo(
    () => (openDateSeqIssue?.samples ?? []).flatMap(s => (s.candidateId ? [s.candidateId] : [])),
    [openDateSeqIssue]
  );

  const healthRows = useMemo<HealthRow[]>(() => displayAssessments.flatMap(a => {
    const req = reqMap.get(a.reqId);
    if (!req) return [];
    return [{
      a,
      req,
      recruiterName: maskName(userMap.get(req.recruiter_id)?.name),
      hmName: maskName(userMap.get(req.hiring_manager_id)?.name),
    }];
  }), [displayAssessments, reqMap, userMap, maskName]);

  const sortedHealth = useMemo(() => sortRows(healthRows, healthSort, {
    status: r => STATUS_RANK[r.a.status as ReqHealthStatus],
    req: r => reqDisplayId(r.req),
    recruiter: r => r.recruiterName,
    hm: r => r.hmName,
    daysOpen: r => r.a.daysOpen,
    lastActivity: r => r.a.daysSinceLastActivity,
    candidates: r => r.a.activeCandidateCount,
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [healthRows, healthSort]);

  // One row per interviewer who filed a scorecard-only card in the window.
  // The name goes through the mask like every person on the page; an
  // interviewer the users table does not know shows their ATS id.
  const recordedRows = useMemo<RecordedRow[]>(() => {
    const byInterviewer = new Map<string, RecordedRow>();
    for (const iv of recordedCards ?? []) {
      const who = iv.interviewers[0];
      const id = who?.id ?? '';
      const row = byInterviewer.get(id) ?? { interviewerId: id, name: who?.name ? maskName(who.name) : (id || NA), interviews: 0, datedByFiling: 0, lastRecorded: iv.startedAt, cards: [] };
      row.interviews += 1;
      if (iv.datedBy === 'submission') row.datedByFiling += 1;
      if (iv.startedAt > row.lastRecorded) row.lastRecorded = iv.startedAt;
      row.cards.push(iv);
      byInterviewer.set(id, row);
    }
    return [...byInterviewer.values()];
  }, [recordedCards, maskName]);
  const sortedRecorded = useMemo(() => sortRows(recordedRows, recordedSort, {
    interviewer: r => r.name,
    interviews: r => r.interviews,
    datedByFiling: r => r.datedByFiling,
    lastRecorded: r => r.lastRecorded.getTime(),
  }), [recordedRows, recordedSort]);
  const recordedTotal = recordedCards?.length ?? 0;
  // One scorecard-shaped row per card, listed under the day the card names
  // (never a clock time: Greenhouse stores that day at a placeholder noon).
  const recordedEvidenceRows = (cards: CalendarInterview[]) => {
    const now = new Date();
    return cards.map(iv => {
      const who = iv.interviewers[0];
      return scorecardEvidenceRow({
        candidateId: iv.candidateId,
        atsCandidateId: iv.atsCandidateId,
        reqId: iv.reqId,
        reqNumber: iv.reqNumber,
        reqTitle: iv.reqTitle,
        recruiterName: iv.recruiterName,
        hiringManagerName: iv.hiringManagerName,
        stageLabel: CALENDAR_STAGE_LABEL[iv.stage],
        kit: iv.kit,
        startedAt: iv.startedAt,
        endedAt: null,
        statusLabel: interviewStatusLabel(iv, now),
        interviewerName: who?.name ?? null,
        submittedAt: who?.scorecard?.submittedAt ?? iv.startedAt,
        recommendation: who?.scorecard?.recommendation ?? null,
        at: iv.startedAt,
        dateOnly: true,
      });
    });
  };
  const recordedDescription = `Interviews in the last ${RECORDED_WINDOW_DAYS} days, by the day the scorecard names (or its filing when the card names no day), that were never booked in Greenhouse's scheduler. Each is listed under that day; a card dated by its filing says so.`;
  const openRecordedRow = (r: RecordedRow) => openEvidence({
    title: `${r.name}: recorded by scorecard only`,
    subtitle: 'Data health',
    description: recordedDescription,
    sections: [evidenceSection(`recorded:${r.interviewerId}`, 'Scorecards', recordedEvidenceRows(r.cards), 'Interviewed on', 'scorecard')],
  });
  const openRecordedAll = () => openEvidence({
    title: 'Interviews recorded by scorecard only',
    subtitle: 'Data health',
    description: recordedDescription,
    sections: [evidenceSection('recorded', 'Scorecards', recordedEvidenceRows(recordedCards ?? []), 'Interviewed on', 'scorecard')],
  });

  // The status filter lives in the requisition health card's header (on a
  // phone, at the top of the folded section, one "Show" picker with the same
  // counts, since the track of statuses hid most of them past the edge): it
  // filters that table only.
  const statusFilter = (
    <ViewSwitch
      ariaLabel="Requisition health filter"
      label="Show"
      // Always the picker on a phone: counts in the labels would flip it
      // between a track and a picker as they grow past two digits.
      phoneAs="select"
      value={activeFilter as string}
      onChange={(v: string) => { setActiveFilter(v as ReqHealthStatus | 'ALL'); setHealthPage(0); }}
      options={[
        { value: 'ALL', label: `All open (${healthBase.length.toLocaleString()})`, title: 'Every open requisition in scope. On-hold reqs are not assessed and are listed apart.' },
        ...(Object.entries(STATUS_LABELS) as Array<[ReqHealthStatus, string]>)
          .map(([status, label]) => ({ value: status, label: `${label} (${(statusCounts.get(status) ?? 0).toLocaleString()})`, title: STATUS_DEFINITIONS[status], count: statusCounts.get(status) ?? 0 }))
          .filter(o => o.count > 0 || o.value === activeFilter)
          .map(({ value, label, title }) => ({ value, label, title })),
      ]}
    />
  );

  // On-hold reqs sit outside the pills: not assessed, so no status to filter by.
  const onHoldNote = onHoldReqIds.length > 0 ? (
    <Button variant="link" size="sm" className="px-0 underline underline-offset-4" onClick={openOnHold}>
      {onHoldReqIds.length.toLocaleString()} on hold, not assessed
    </Button>
  ) : null;

  // On a phone a fold is a bare row, as on Overview and Offers, and what it
  // opens is the card; wider screens keep the panel around the section.
  const panelClass = (desktop: string) => (isMobile ? 'min-w-0' : desktop);
  const foldCard = (body: React.ReactNode) => (isMobile ? <div className="glass-panel px-4 py-3">{body}</div> : body);

  return (
    <div className="space-y-4">
      <SubViewHeader
        title="Data health"
        navId="diagnose:data-health"
        related={relatedPages('diagnose:data-health')}
        helpContent={DATA_HEALTH_PAGE_HELP}
      />

      {/* A funnel stage with no ATS stage mapped to it (Stage mapping's own rule). */}
      <StageMappingGapNotice savedMappings={state.dataStore.config?.stageMapping?.mappings ?? NO_MAPPINGS} candidates={state.dataStore.candidates ?? NO_CANDIDATES} events={state.dataStore.events ?? NO_EVENTS} />

      {/* Summary Cards: each opens its rows (the score says why it has none). */}
      <MobileKpiGrid mobileVisible={4} desktopCols="sm:grid-cols-2 lg:grid-cols-4 sm:gap-3">
        <KPICardV2
          label="Data hygiene score"
          helpText={DATA_HEALTH_TILE_HELP.hygieneScore}
          value={summary.hygieneScore ?? NA}
          accent={summary.hygieneScore === null ? 'info' : summary.hygieneScore >= HYGIENE_SCORE_BANDS.good ? 'success' : summary.hygieneScore >= HYGIENE_SCORE_BANDS.fair ? 'warning' : 'destructive'}
          // How the score is weighed is in the tile's help; the line stays only to say why it is "—".
          subtitle={summary.hygieneScore === null ? 'No open requisitions in scope' : undefined}
          noEvidence="A score, not a count: it is composed from the requisition and candidate flags in the tables below, each of which opens its rows. On-hold and closed reqs are not assessed, and neither they nor the candidates on them count toward it."
        />
        <KPICardV2
          label="True time to fill"
          helpText={DATA_HEALTH_TILE_HELP.trueTimeToFill}
          value={summary.trueMedianTTF !== null ? `${summary.trueMedianTTF}d` : NA}
          accent="info"
          onClick={openTtf}
          // The raw median beside it, the hires it reads (the date range,
          // where the req tiles are as of today), and X of Y measured (why the
          // rest are out is in the drawer). What "true" leaves out is in the tile's help.
          subtitle={[
            summary.rawMedianTTF !== null ? `${summary.rawMedianTTF}d raw` : null,
            'hires in range',
            summary.trueMeasured < summary.trueHireIds.length
              ? `${summary.trueMeasured.toLocaleString()} of ${summary.trueHireIds.length.toLocaleString()} measured`
              : null,
          ].filter(Boolean).join(' · ')}
        />
        <KPICardV2
          label="Zombie reqs"
          helpText={DATA_HEALTH_TILE_HELP.zombieReqs}
          value={summary.zombieReqCount}
          accent={summary.zombieReqCount > 0 ? 'destructive' : 'info'}
          onClick={openZombies}
        />
        <KPICardV2
          label="Ghost candidates"
          helpText={DATA_HEALTH_TILE_HELP.ghostCandidates}
          value={summary.stagnantCandidateCount + summary.abandonedCandidateCount}
          accent={summary.stagnantCandidateCount + summary.abandonedCandidateCount > 0 ? 'warning' : 'info'}
          onClick={openGhosts}
        />
      </MobileKpiGrid>

      {/* Requisition Health Table: title, count and filter in one header. */}
      <AnimatedEntry>
      <div className={panelClass('glass-panel')}>
        <div className="hidden md:block px-4 pt-3">
          <SectionHeaderV2
            title="Requisition health"
            badge={<Badge>{healthRows.length.toLocaleString()} reqs</Badge>}
            help={DATA_HEALTH_PANEL_HELP.requisitionHealth}
            // The on-hold reqs are a control and a count, so they stay; how the table is read is in the page's help.
            subtitle={onHoldNote ?? undefined}
            actions={!isMobile ? statusFilter : undefined}
          />
        </div>
        <div className={isMobile ? undefined : 'px-4 md:px-0'}>
        <MobileSection
          id="data-health-req-status"
          title="Requisition health"
          summary={`${healthRows.length.toLocaleString()} reqs`}
          // On a phone the fold is the header: its "?" carries the same help.
          headerExtra={<InfoTip label="About Requisition health" content={<div className="text-xs">{DATA_HEALTH_PANEL_HELP.requisitionHealth}</div>} />}
        >
        {foldCard(<>
        {isMobile && <div className="pb-3">{statusFilter}</div>}
        {isMobile && onHoldNote && <div className="pb-3">{onHoldNote}</div>}
        <DataTableV2<HealthRow>
          columns={[
            { key: 'status', header: 'Status', sortable: true, width: '110px', title: Object.values(STATUS_DEFINITIONS).join(' '), render: (r) => (
              <Badge tone={STATUS_TONE[r.a.status as ReqHealthStatus]} title={STATUS_DEFINITIONS[r.a.status as ReqHealthStatus]}>
                {STATUS_LABELS[r.a.status as ReqHealthStatus]}
              </Badge>
            ) },
            // The title takes the room the table has; recruiter and HM truncate first.
            { key: 'req', header: 'Requisition', sortable: true, cellClass: 'min-w-[14rem]', render: (r) => (
              <div className="min-w-0">
                {/* The title opens the role page; the req number under it opens the job in Greenhouse. */}
                <EntityLink kind="role" id={r.req.req_id} from="Data health" className="max-w-full text-sm font-medium text-foreground"><span className="block min-w-0 truncate" title={r.req.req_title}>{r.req.req_title}</span></EntityLink>
                <GreenhouseReqLink reqId={r.req.req_id} reqNumber={r.req.req_number} label={reqDisplayId(r.req)} className="block whitespace-nowrap text-xs text-muted-foreground" />
              </div>
            ) },
            { key: 'recruiter', header: 'Recruiter', sortable: true, width: '150px', render: (r) => (
              <span className="text-muted-foreground block truncate" title={r.recruiterName}>{r.recruiterName === NA ? NA : <EntityLink kind="recruiter" id={r.req.recruiter_id} from="Data health" className="max-w-full text-muted-foreground"><span className="block min-w-0 truncate">{r.recruiterName}</span></EntityLink>}</span>
            ) },
            { key: 'hm', header: 'HM', sortable: true, width: '150px', render: (r) => (
              <span className="text-muted-foreground block truncate" title={r.hmName}>{r.hmName === NA ? NA : <EntityLink kind="hm" id={r.req.hiring_manager_id} from="Data health" className="max-w-full text-muted-foreground"><span className="block min-w-0 truncate">{r.hmName}</span></EntityLink>}</span>
            ) },
            { key: 'daysOpen', header: 'Days open', sortable: true, align: 'right', width: '100px', render: (r) => (
              <span className="tabular-nums text-foreground">{r.a.daysOpen !== null ? `${r.a.daysOpen}d` : NA}</span>
            ) },
            { key: 'lastActivity', header: 'Last activity', sortable: true, align: 'right', width: '120px', render: (r) => (
              r.a.daysSinceLastActivity !== null ? (
                <span className={`tabular-nums ${r.a.daysSinceLastActivity >= 30 ? 'text-destructive' : r.a.daysSinceLastActivity >= 14 ? 'text-warning' : 'text-muted-foreground'}`}>
                  {/* Activity today reads "today", not "0d ago", which looks like a missing value beside "1d ago". */}
                  {r.a.daysSinceLastActivity === 0 ? 'today' : `${r.a.daysSinceLastActivity}d ago`}
                </span>
              ) : <span className="text-muted-foreground">{NA}</span>
            ) },
            { key: 'candidates', header: 'Active candidates', sortable: true, align: 'right', width: '140px', render: (r) => (
              <span className="tabular-nums text-foreground">{r.a.activeCandidateCount}</span>
            ) },
            { key: 'exclude', header: 'Exclude from TTF', align: 'center', width: '130px', title: 'Leave this req out of true time to fill. That changes the metric everywhere it is shown.', render: (r) => (
              <ExcludeToggle
                checked={excludedReqIds.has(r.a.reqId)}
                label={`Exclude ${reqDisplayId(r.req)} from time to fill`}
                onToggle={() => onToggleExclusion(r.a.reqId)}
              />
            ) },
          ]}
          data={sortedHealth.slice(healthPage * PAGE_SIZE, (healthPage + 1) * PAGE_SIZE)}
          keyExtractor={(r) => r.a.reqId}
          onRowClick={openHealthRow}
          rowLabel={(r) => r.req.req_title}
          sortColumn={healthSort?.column}
          sortDirection={healthSort?.direction}
          onSort={(col, dir) => { setHealthSort({ column: col, direction: dir }); setHealthPage(0); }}
          pagination={{ page: healthPage, pageSize: PAGE_SIZE, totalItems: sortedHealth.length, onPageChange: setHealthPage }}
          density="compact"
          className={COMPACT_TABLE_EDGES}
          emptyState={computing ? (
            <TableSkeletonV2 rows={6} />
          ) : (
            <EmptyStateV2
              size="sm"
              title="No requisitions"
              description="No requisition matches the current health filter."
            />
          )}
          mobileCards={{
            titleKey: 'req',
            badgeKey: 'status',
            primaryKeys: ['daysOpen', 'lastActivity', 'candidates'],
            // Unsorted, the list is the service's order: worst first.
            defaultSortLabel: 'Worst first',
          }}
          // 870px of fixed columns: 1100px leaves the title about 230px at
          // 1280, so the table scrolls instead of cutting it to "Rol…".
          minWidth="1100px"
          caption="Requisition health"
        />
        </>)}
        </MobileSection>
        </div>
      </div>
      </AnimatedEntry>

      {/* Ghost candidates: its own card, always there, under the reqs they sit on. */}
      <AnimatedEntry>
      <div className={panelClass('glass-panel')}>
        <div className="hidden md:block px-4 pt-3">
          <SectionHeaderV2
            title="Ghost candidates"
            badge={<Badge>{ghostCandidates.length.toLocaleString()}</Badge>}
            help={DATA_HEALTH_PANEL_HELP.ghostCandidates}
          />
        </div>
        <div className={isMobile ? undefined : 'px-4 md:px-0'}>
        <MobileSection
          id="data-health-ghosts"
          title="Ghost candidates"
          summary={`${ghostCandidates.length.toLocaleString()} stuck`}
          // On a phone the fold is the header: its "?" carries the same help.
          headerExtra={<InfoTip label="About Ghost candidates" content={<div className="text-xs">{DATA_HEALTH_PANEL_HELP.ghostCandidates}</div>} />}
        >
        {foldCard(<div className="[&>p]:px-4 [&>p]:py-2">
        <CandidateNamesScope candidateIds={visibleGhostIds}>
        <DataTableV2<GhostCandidateAssessment>
          columns={[
            { key: 'candidate', header: 'Candidate', sortable: true, width: '170px', render: (g) => (
              <span className="block max-w-[160px]" onClick={stopIfLink}>
                <CandidateLabel candidateId={g.candidateId} atsCandidateId={candidateById.get(g.candidateId)?.ats_candidate_id ?? null} className="text-sm font-medium" />
              </span>
            ) },
            { key: 'req', header: 'Requisition', sortable: true, render: (g) => (
              <div className="flex min-w-0 items-baseline gap-2">
                <EntityLink kind="role" id={g.reqId} from="Data health" className="min-w-0"><span className="block min-w-0 truncate" title={g.reqTitle}>{g.reqTitle}</span></EntityLink>
                <span className="shrink-0 whitespace-nowrap text-xs text-muted-foreground">{ghostReqLabel(g)}</span>
              </div>
            ) },
            { key: 'stage', header: 'Stage', sortable: true, width: '130px', render: (g) => <span className="text-foreground">{stageName(g.currentStage)}</span> },
            { key: 'days', header: 'Days stuck', sortable: true, align: 'right', width: '110px', render: (g) => (
              <span className={`tabular-nums ${g.daysInCurrentStage >= 30 ? 'text-destructive' : 'text-warning'}`}>{g.daysInCurrentStage}d</span>
            ) },
            { key: 'recruiter', header: 'Recruiter', sortable: true, width: '160px', render: (g) => {
              // Resolved from the req owner, like the req-health rows above,
              // so an unowned req shows NA instead of a placeholder word.
              const ownerId = reqMap.get(g.reqId)?.recruiter_id;
              const owner = userMap.get(ownerId ?? '')?.name;
              return (
                <span className="text-muted-foreground block truncate">
                  {owner ? <EntityLink kind="recruiter" id={ownerId} from="Data health" className="max-w-full text-muted-foreground"><span className="block min-w-0 truncate">{maskName(owner)}</span></EntityLink> : maskName(owner)}
                </span>
              );
            } },
            { key: 'status', header: 'Status', sortable: true, width: '120px', title: 'Stagnant: stuck 10+ days. Abandoned: stuck 30+ days.', render: (g) => (
              <Badge tone={g.status === 'ABANDONED' ? 'destructive' : 'warning'}>
                {g.status === 'ABANDONED' ? 'Abandoned' : 'Stagnant'}
              </Badge>
            ) },
          ]}
          data={visibleGhosts}
          keyExtractor={(g) => `${g.candidateId}:${g.reqId}`}
          onRowClick={openGhost}
          rowLabel={(g) => `${candidateRowLabel(null, g.candidateId)} on ${g.reqTitle}`}
          sortColumn={ghostSort.column}
          sortDirection={ghostSort.direction}
          onSort={(col, dir) => { setGhostSort({ column: col, direction: dir }); setGhostPage(0); }}
          pagination={{ page: ghostPage, pageSize: PAGE_SIZE, totalItems: sortedGhosts.length, onPageChange: setGhostPage }}
          density="compact"
          className={COMPACT_TABLE_EDGES}
          emptyState={computing ? (
            <TableSkeletonV2 rows={5} />
          ) : (
            <EmptyStateV2
              size="sm"
              title="No ghost candidates"
              description="No active candidate has been stuck 10 or more days on an open req."
            />
          )}
          mobileCards={{
            titleKey: 'candidate',
            subtitleKey: 'req',
            badgeKey: 'status',
            primaryKeys: ['stage', 'days', 'recruiter'],
          }}
          minWidth="920px"
          caption="Ghost candidates"
        />
        </CandidateNamesScope>
        </div>)}
        </MobileSection>
        </div>
      </div>
      </AnimatedEntry>

      {/* Stage History Coverage */}
      {loggingCompliance.length > 0 && (
        <AnimatedEntry>
        {/* A role's stage-movement data check links here by this id. */}
        <div id="stage-history-coverage" ref={coverageRef} className="glass-panel scroll-mt-4">
          <div className="px-4 pt-3">
            {/* What recorded and inferred mean, and the gaps-first order, are in the page's help. */}
            <SectionHeaderV2 title="Stage history coverage" help={DATA_HEALTH_PANEL_HELP.stageHistoryCoverage} />
          </div>
          <DataTableV2<LoggingRow>
            columns={[
              { key: 'name', header: 'Stage', sortable: true, render: (r) => <span className={`text-sm font-medium ${r.inferred === 0 ? 'text-muted-foreground' : 'text-foreground'}`}>{r.name}</span> },
              { key: 'explicit', header: 'Recorded', sortable: true, align: 'right', render: (r) => <span className={`tabular-nums ${r.inferred === 0 ? 'text-muted-foreground' : 'text-foreground'}`}>{r.explicit}</span> },
              { key: 'inferred', header: 'Inferred', sortable: true, align: 'right', render: (r) => <span className="tabular-nums text-muted-foreground">{r.inferred}</span> },
              { key: 'reached', header: 'Reached', sortable: true, align: 'right', render: (r) => <span className="tabular-nums text-muted-foreground">{r.reached}</span> },
              { key: 'coverage', header: 'Coverage', sortable: true, align: 'right', title: 'Recorded over reached. Green at 90% or more, amber at 70% or more.', render: (r) => <CoverageBar pct={r.coveragePct} /> },
            ]}
            data={sortedLogging}
            keyExtractor={(r) => r.name}
            onRowClick={openCoverageRow}
            rowLabel={(r) => `${r.name}: ${r.explicit} recorded, ${r.inferred} inferred`}
            sortColumn={loggingSort?.column}
            sortDirection={loggingSort?.direction}
            onSort={(col, dir) => setLoggingSort({ column: col, direction: dir })}
            density="compact"
            className={COMPACT_TABLE_EDGES}
            // Unsorted, stages with a gap come first.
            mobileCards={{ titleKey: 'name', badgeKey: 'coverage', primaryKeys: ['explicit', 'inferred'], defaultSortLabel: 'Gaps first' }}
            minWidth="560px"
            caption="Stage history coverage"
          />
        </div>
        </AnimatedEntry>
      )}

      {/* Interviews recorded by scorecard only: who schedules outside Greenhouse.
          Not shown when the data holds no interviews at all (dataCapabilities). */}
      {capabilities.interviews && <AnimatedEntry>
      <div className="glass-panel">
        <div className="px-4 pt-3">
          <SectionHeaderV2
            title="Interviews recorded by scorecard only"
            help={DATA_HEALTH_PANEL_HELP.recordedByScorecard}
            badge={(
            /* A 44px square at least: the badge alone was 24px wide, a quarter of a fingertip. */
            <button
              type="button"
              onClick={openRecordedAll}
              disabled={!recordedCards}
              aria-label={`${recordedCards ? recordedTotal.toLocaleString() : 'Counting'} interviews recorded by scorecard only: see the scorecards`}
              className="-my-2 -mx-2 inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full px-2 outline-none hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring/50"
            >
              <Badge>{recordedCards ? recordedTotal.toLocaleString() : NA}</Badge>
            </button>
            )}
            // The window is not the date range, so it stays (the empty state
            // says it when there are none); what counts is in the page's help.
            subtitle={(recordedCards && recordedTotal > 0) || !countsRecordedAsHeld ? <>
              {recordedCards && recordedTotal > 0 && <span className="block">Last {RECORDED_WINDOW_DAYS} days</span>}
              {!countsRecordedAsHeld && (
                <span className="block text-warning">Not counted as held: the switch is off in Settings › Counting rules.</span>
              )}
            </> : undefined}
          />
        </div>
        <DataTableV2<RecordedRow>
          columns={[
            { key: 'interviewer', header: 'Interviewer', sortable: true, render: (r) => <span className="text-sm font-medium text-foreground"><EntityLink kind="interviewer" id={r.interviewerId} from="Data health">{r.name}</EntityLink></span> },
            { key: 'interviews', header: 'Interviews', sortable: true, align: 'right', width: '120px', render: (r) => <span className="tabular-nums text-foreground">{r.interviews.toLocaleString()}</span> },
            { key: 'datedByFiling', header: 'Dated by filing', sortable: true, align: 'right', width: '140px', title: 'Scorecards that name no interview day, so the interview is dated by when the card was filed.', render: (r) => (
              r.datedByFiling > 0
                ? <span className="tabular-nums text-warning">{r.datedByFiling.toLocaleString()}</span>
                : <span className="text-muted-foreground">{NA}</span>
            ) },
            { key: 'lastRecorded', header: 'Last recorded', sortable: true, align: 'right', width: '140px', render: (r) => <span className="tabular-nums text-muted-foreground">{formatDate(r.lastRecorded)}</span> },
          ]}
          data={sortedRecorded}
          keyExtractor={(r) => r.interviewerId || 'unknown'}
          onRowClick={openRecordedRow}
          rowLabel={(r) => `${r.name}: ${r.interviews} recorded by scorecard only`}
          sortColumn={recordedSort.column}
          sortDirection={recordedSort.direction}
          onSort={(col, dir) => setRecordedSort({ column: col, direction: dir })}
          density="compact"
          className={COMPACT_TABLE_EDGES}
          emptyState={!recordedCards ? (
            <TableSkeletonV2 rows={3} />
          ) : (
            <EmptyStateV2 size="sm" tone="success" title="None in the last 30 days." />
          )}
          mobileCards={{ titleKey: 'interviewer', badgeKey: 'interviews', primaryKeys: ['datedByFiling', 'lastRecorded'] }}
          minWidth="560px"
          caption="Interviews recorded by scorecard only"
        />
      </div>
      </AnimatedEntry>}

      {/* Date Sequence Issues */}
      <AnimatedEntry>
      <div className="glass-panel">
        <div className="px-4 pt-3">
          <SectionHeaderV2
            title="Date sequence issues"
            badge={<Badge>{dateSequenceTotal === null ? NA : dateSequenceTotal.toLocaleString()}</Badge>}
            help={DATA_HEALTH_PANEL_HELP.dateSequence}
            // A dash keeps its reason beside it; what the rules are is in the page's help.
            subtitle={dateSequenceIssues.some(i => i.count === null) ? DATE_SEQUENCE_DASH : undefined}
          />
        </div>
        <DataTableV2<DateSequenceIssue>
          columns={[
            // A rule with no hits (0) or nothing to check (—) steps back; the ones with records lead.
            { key: 'rule', header: 'Rule', sortable: true, render: (i) => (
              <span className={i.count ? 'text-sm font-medium text-foreground' : 'text-sm text-muted-foreground'}>{i.label}</span>
            ) },
            { key: 'count', header: 'Records', sortable: true, align: 'right', render: (i) => (
              i.count === null
                ? <span className="text-muted-foreground">{NA}</span>
                : <span className={`tabular-nums ${i.count > 0 ? 'text-destructive font-medium' : 'text-muted-foreground'}`}>{i.count.toLocaleString()}</span>
            ) },
            { key: 'effect', header: 'Effect', sortable: true, render: (i) => (
              <span className="text-muted-foreground">{i.effect}</span>
            ) },
          ]}
          data={sortedDateSeq}
          keyExtractor={(i) => i.ruleId}
          sortColumn={dateSeqSort?.column}
          sortDirection={dateSeqSort?.direction}
          onSort={(col, dir) => setDateSeqSort({ column: col, direction: dir })}
          onRowClick={(i) => {
            if (!i.count) return; // nothing to drill into
            setOpenDateSeqRule(openDateSeqRule === i.ruleId ? null : i.ruleId);
          }}
          density="compact"
          className={COMPACT_TABLE_EDGES}
          mobileCards={{ titleKey: 'rule', badgeKey: 'count', subtitleKey: 'effect', primaryKeys: [] }}
          minWidth="560px"
          caption="Date sequence issues"
        />
        {openDateSeqIssue && openDateSeqIssue.samples.length > 0 && (
          <div className="border-t border-border">
            <div className="flex justify-between items-center px-4 py-3">
              <div>
                <TinyLabel>{openDateSeqIssue.label}</TinyLabel>
                <div className="text-xs text-muted-foreground mt-1">
                  {openDateSeqIssue.samples.length} of {openDateSeqIssue.count} shown
                </div>
              </div>
              <IconButton onClick={() => setOpenDateSeqRule(null)} aria-label="Close">
                <X className="w-4 h-4" />
              </IconButton>
            </div>
            <div className="[&>p]:px-4 [&>p]:pb-2">
            <CandidateNamesScope candidateIds={dateSeqSampleIds}>
            <DataTableV2<DateSequenceSample>
              columns={[
                { key: 'req', header: 'Requisition', render: (s) => (
                  <span className="tabular-nums text-foreground">{s.reqLabel}</span>
                ) },
                { key: 'candidate', header: 'Candidate', render: (s) => (
                  s.candidateId
                    ? <span onClick={stopIfLink}><CandidateLabel candidateId={s.candidateId} atsCandidateId={candidateById.get(s.candidateId)?.ats_candidate_id ?? null} /></span>
                    : <span className="text-muted-foreground">{NA}</span>
                ) },
              ]}
              data={openDateSeqIssue.samples}
              keyExtractor={(s) => `${s.reqLabel}:${s.candidateId ?? 'req'}`}
              onRowClick={(sample) => openDateSeqSample(openDateSeqIssue, sample)}
              rowLabel={(sample) => `${sample.reqLabel} ${sample.candidateId ?? ''}`.trim()}
              minWidth="400px"
              caption={`${openDateSeqIssue.label} records`}
            />
            </CandidateNamesScope>
            </div>
          </div>
        )}
      </div>
      </AnimatedEntry>

      {/* Juicebox outreach data: current or not, weeks held, users no one matches.
          A connector's state, not a hygiene finding, so it follows the diagnostics. */}
      <JuiceboxDataHealthPanel summary={juicebox.summary} facts={juicebox.facts} isAdmin={isAdmin} onRetry={juicebox.reload} />
      {/* Interview recordings: the tool, last sync, calls held and how they matched Greenhouse. */}
      <InterviewRecordingsDataHealthPanel isAdmin={isAdmin} />
    </div>
  );
}

export default DataHealthTabV2;
