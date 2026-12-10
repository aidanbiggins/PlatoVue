'use client';

// HiringManagersTabV2 - V0 Design Language
// Hiring Manager Scorecard with Overview, Req Scorecard, Actions, and Forecasts

import React, { useEffect, useRef, useState, useMemo } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { X } from 'lucide-react';
import { SubViewHeader } from './SubViewHeader';
import { Button, IconButton, ViewSwitch } from '../common/controls';
import { AnimatedEntry } from './AnimatedEntry';
import { useDashboard } from '../../hooks/useDashboardContext';
import { useMask } from '../../contexts/DataMaskingContext';
import { useSoWhatRegister } from '../../hooks/useSoWhat';
import type { PageFactPack } from '../../types/soWhatTypes';
import { collectKeyPaths } from '../../services/soWhatScrubber';
import {
  HMFactTables,
  HMReqRollup,
  HMRollup,
  HMPendingAction,
  HMActionType,
} from '../../types/hmTypes';
import { buildHMFactTables, storeHMInterviews, type HMFactInterviews } from '../../services/hmFactTables';
import { interviewRowsKey } from '../../services/dataVersion';
import { getCandidateRecruiterId } from '../../services/enrichment/selectors';
import { buildHMReqRollups, buildHMRollupsWithBenchmarks, calculatePendingActions } from '../../services/hmMetricsEngine';
import { DEFAULT_HM_RULES } from '../../config/hmRules';
import { TableSkeletonV2 } from './ChartSkeletonV2';
import { useMetricsReadiness } from '../../hooks/useMetricsReadiness';
import { HMOverviewV2 } from './HMOverviewV2';
import { HMScorecardV2 } from './HMScorecardV2';
import { HMActionQueueV2 } from './HMActionQueueV2';
import type { Candidate } from '../../types/entities';
import { evidenceLookup, type EvidenceLookup } from '../../services/evidenceRows';
import { relatedPages } from './pageMeta';
import { hiringManagerPath } from '../../routes/entityPaths';
import { HIRING_MANAGERS_PAGE_HELP } from '../../help/pageHelp';
import { lacksInterviewRecords } from '../../services/interviewCalendarService';
import { useIsMobile } from '../../hooks/useIsMobile';
import { useFoldedView } from './FoldedViews';
import { HMViewPicker } from './hmShared';
import { lockedKeys, readAccess } from '../../services/memberAccessService';
import { NO_HIRING_MANAGERS } from '../../services/hiringManagerTree';
import { matchesDimensionFilter } from '../../types/metrics';


type HMSubTab = 'overview' | 'scorecard' | 'actions';

/**
 * What this tab hands its sub-views so every number on them can open the
 * rows it was counted from (docs/evidence-drill-down.md). Built once here:
 * the candidate index, the req/user lookup, and the two windows the numbers
 * are measured in — the master date range (reqs open in it, latency measured
 * in it) and the as-of date (pending actions, active pipelines).
 */
export interface HMEvidenceContext {
  candidateById: Map<string, Candidate>;
  lookup: EvidenceLookup;
  /** "Aug 12 – Sep 11, 2026" */
  rangeLabel: string;
  /** "Sep 11, 2026" */
  asOfLabel: string;
}

const formatDay = (d: Date) => d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });

// Main Component
export function HiringManagersTabV2() {
  const { state, bookedKits, hiringDataStore, rawDataStore, updateFilters } = useDashboard();
  const noInterviewRecords = useMemo(() => lacksInterviewRecords(rawDataStore?.events), [rawDataStore?.events]);
  const { mask } = useMask();
  // Rows still loading (or a metrics pass in flight): the rollups below are a
  // gap, not "no hiring managers".
  const { computing } = useMetricsReadiness(state);
  const { dataStore, filters } = state;
  const { candidates, requisitions, users, events, config } = dataStore;

  const [activeSubTab, setActiveSubTab] = useState<HMSubTab>('overview');
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const isMobile = useIsMobile();
  // On a phone the page's views (and HM friction, folded in) are one picker
  // under the header row; null from 768px up.
  const folded = useFoldedView();

  const stageMappingConfig = useMemo(() => config?.stageMapping || { mappings: [], unmappedStages: [] }, [config?.stageMapping]);
  const lastImportAt = useMemo(() => state.dataStore.lastImportAt ? new Date(state.dataStore.lastImportAt) : null, [state.dataStore.lastImportAt]);
  const asOfDate = useMemo(() => lastImportAt ?? new Date(), [lastImportAt]);

  // Reqs whose candidates are credited to one of the filtered recruiters.
  // Outcomes follow getCandidateRecruiterId, so a req that has been reassigned
  // still belongs in the filtered set for the recruiter who worked it.
  const reqIdsWithCreditedCandidates = useMemo(() => {
    const recruiterIds = filters?.recruiterIds;
    if (!recruiterIds || recruiterIds.length === 0) return null;
    const wanted = new Set(recruiterIds);
    const reqById = new Map(requisitions.map(r => [r.req_id, r]));
    const reqIds = new Set<string>();
    for (const c of candidates) {
      if (reqIds.has(c.req_id)) continue;
      const credited = getCandidateRecruiterId(c, reqById.get(c.req_id));
      if (credited && wanted.has(credited)) reqIds.add(c.req_id);
    }
    return reqIds;
  }, [candidates, requisitions, filters?.recruiterIds]);

  // The leaderboard's pick is the master Hiring managers filter: one way to
  // narrow, and it carries to every page. The page itself lists every
  // manager in the other filters, so a pick never hides the rows a second
  // pick is made from; the tiles, Req scorecard and Pending actions narrow
  // to the picked set below. A member whose Hiring managers filter an admin
  // locked (one list or a leader's team) sees only those managers and picks
  // nothing: the lock overwrites any pick (applyFilterLock). The filter bar
  // leaves NO_HIRING_MANAGERS when every manager is unchecked: the filter is
  // on and matches no one, here as on every other page, until a pick or a
  // Clear replaces it.
  const hmLocked = lockedKeys(readAccess(state.memberAccess)?.lockedFilters).includes('hiringManagerIds');
  const pickedHmIds = filters?.hiringManagerIds;
  const scopeHmIds = hmLocked ? pickedHmIds : undefined;
  const selectedHmUserIds = useMemo(
    () => new Set(hmLocked ? [] : pickedHmIds ?? []),
    [hmLocked, pickedHmIds]
  );

  // Filter requisitions based on global filters (the Hiring managers filter
  // only when it is locked; see above). Read field by field, so a pick does
  // not rebuild the fact tables.
  const dateRange = filters?.dateRange;
  const functions = filters?.functions;
  const businessUnits = filters?.businessUnits;
  const costCenters = filters?.costCenters;
  const jobFamilies = filters?.jobFamilies;
  const levels = filters?.levels;
  const regions = filters?.regions;
  const recruiterIds = filters?.recruiterIds;
  const filteredGlobalReqs = useMemo(() => {
    if (!dateRange) return requisitions;

    return requisitions.filter(req => {
      // Reqs with no opened_at can't be placed in time. Keep them (same as
      // DataHealthTabV2) so the tab uses one population with or without
      // filters — dropping them silently changed the denominator.
      const openedAt = req.opened_at ? new Date(req.opened_at) : null;
      if (openedAt) {
        const closedAt = req.closed_at ? new Date(req.closed_at) : null;
        const isOpenInRange = openedAt <= dateRange.endDate && (!closedAt || closedAt >= dateRange.startDate);
        if (!isOpenInRange) return false;
      }

      // The dimension filters read as on every other page (Unspecified included).
      if (!matchesDimensionFilter(req.function as string | null, functions)) return false;
      if (!matchesDimensionFilter(req.business_unit, businessUnits)) return false;
      if (!matchesDimensionFilter(req.cost_center ?? null, costCenters)) return false;
      if (!matchesDimensionFilter(req.job_family, jobFamilies)) return false;
      if (!matchesDimensionFilter(req.level, levels)) return false;
      if (!matchesDimensionFilter(req.location_region, regions)) return false;
      if (recruiterIds && recruiterIds.length > 0
        && !recruiterIds.includes(req.recruiter_id)
        && !reqIdsWithCreditedCandidates?.has(req.req_id)) return false;
      if (scopeHmIds && scopeHmIds.length > 0 && !scopeHmIds.includes(req.hiring_manager_id)) return false;

      return true;
    });
  }, [requisitions, dateRange, functions, businessUnits, costCenters, jobFamilies, levels, regions, recruiterIds, scopeHmIds, reqIdsWithCreditedCandidates]);

  // Filter candidates
  const filteredCandidates = useMemo(() => {
    const filteredReqIds = new Set(filteredGlobalReqs.map(r => r.req_id));
    return candidates.filter(c => filteredReqIds.has(c.req_id));
  }, [candidates, filteredGlobalReqs]);

  // Filter events
  const filteredEvents = useMemo(() => {
    if (!filters?.dateRange) return events;
    const { startDate, endDate } = filters.dateRange;
    const filteredReqIds = new Set(filteredGlobalReqs.map(r => r.req_id));

    return events.filter(e => {
      if (!filteredReqIds.has(e.req_id)) return false;
      const eventDate = new Date(e.event_at);
      return eventDate >= startDate && eventDate <= endDate;
    });
  }, [events, filters?.dateRange, filteredGlobalReqs]);

  // Every event belonging to the in-scope reqs, whatever its date. Stage entry
  // must be dated from the full history: a candidate who entered HM_SCREEN
  // before the window has no entry event inside it, so windowing left their
  // stage age null and the pending review/decision queues silently dropped the
  // people who have waited longest. Latency measurements stay windowed.
  const reqScopedEvents = useMemo(() => {
    const filteredReqIds = new Set(filteredGlobalReqs.map(r => r.req_id));
    return events.filter(e => filteredReqIds.has(e.req_id));
  }, [events, filteredGlobalReqs]);

  // Interviews held come from the metrics Worker: its run classified them
  // under the org's held rule and posted the digest the fact tables read
  // (ccWorkerData.hmInterviews), so this tab never classifies the store on
  // the main thread (feedback_main_thread_budget). The digest covers the rows
  // of the run that built it (hmInterviewsKey): after a sync or a source
  // filter change it is for other rows, and is never mixed with these. The
  // tab then keeps what it last showed until the next run's digest lands,
  // and waits (the skeleton) when it has shown nothing yet. Only when no
  // Worker digest is coming (the Worker failed, or a dev run) is the store
  // classified here: hiringDataStore (before the source filter) at the tab's
  // clock, with the org's held rule, through the shared cache. The rule
  // works per candidate, so the view's candidates read the same sittings
  // they would alone (R7).
  const workerDigest = state.ccWorkerData?.hmInterviews;
  const workerDigestKey = state.ccWorkerData?.hmInterviewsKey;
  const workerCCDone = state.workerCCDone;
  const runInFlight = Boolean(state.isLoading) || Boolean(state.refreshing);
  const sources = filters?.sources;
  const rowsKey = useMemo(
    () => interviewRowsKey({ dataVersion: state.dataStore.dataVersion, lastImportAt: state.dataStore.lastImportAt, config }, sources),
    [state.dataStore.dataVersion, state.dataStore.lastImportAt, config, sources]
  );
  const workerDigestUntil = state.ccWorkerData?.hmInterviewsUntil;
  // For these rows (the run's key) and still true at the tab's clock: a
  // digest painted from yesterday's snapshot says nothing of bookings that
  // ended since, so past its heldUntil the tab classifies for itself.
  const digestForRows = !!workerDigest && workerDigestKey === rowsKey;
  const digestCurrent = workerDigestUntil === null || (typeof workerDigestUntil === 'number' && asOfDate.getTime() < workerDigestUntil);
  const digestCovers = digestForRows && digestCurrent;
  const storeEvents = hiringDataStore?.events ?? events;
  const storeCandidates = hiringDataStore?.candidates ?? candidates;
  const countScorecardOnly = config.countScorecardOnlyInterviews;
  const timezone = config.timezone;
  const interviewSteps = config.interviewSteps;
  // The last tables this tab built, shown while a run brings the digest for
  // the rows it shows now.
  const shownTablesRef = useRef<HMFactTables | null>(null);
  // Waiting is only for a digest that is coming: one for other rows, while a
  // run is on its way (a fallback run drops the digest, DROP_CC_HM_INTERVIEWS,
  // so a failed Worker never leaves the tab frozen on older tables). A digest
  // for these rows that has expired is not replaced by any run: classify.
  const awaitingDigest = !!workerDigest && !digestForRows && (runInFlight || shownTablesRef.current !== null);
  const interviewRules = useMemo((): HMFactInterviews | null => {
    // The mapping crosses beside the digest: ignored steps owe no scorecard.
    if (digestCovers) return { digest: workerDigest!, rules: { interviewSteps } };
    if (awaitingDigest) return null;
    if (process.env.NODE_ENV === 'production' && !workerCCDone) return null;
    return storeHMInterviews({ events: storeEvents, candidates: storeCandidates }, { countScorecardOnlyInterviews: countScorecardOnly, timezone, interviewSteps }, bookedKits, asOfDate);
  }, [digestCovers, workerDigest, awaitingDigest, workerCCDone, storeEvents, storeCandidates, countScorecardOnly, timezone, interviewSteps, bookedKits, asOfDate]);

  // Build fact tables. Scorecards are matched on every event, whatever its
  // date: a sitting just before the range start still competes for its
  // cards, so an interview in the range is owed or answered here as it is on
  // every other page. The range then picks which interviews are listed and
  // measured. The store's own array, not reqScopedEvents, so the match does
  // not change with the range and a shared assignment of it is reused.
  const builtTables: HMFactTables | null = useMemo(() => {
    if (!interviewRules) return null;
    return buildHMFactTables(filteredGlobalReqs, filteredCandidates, filteredEvents, users, stageMappingConfig, asOfDate, reqScopedEvents, events, interviewRules);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filteredGlobalReqs, filteredCandidates, filteredEvents, users, stageMappingConfig, asOfDate, reqScopedEvents, events, interviewRules]);
  const factTables = builtTables ?? (awaitingDigest ? shownTablesRef.current : null);
  useEffect(() => {
    if (builtTables) shownTablesRef.current = builtTables;
  }, [builtTables]);

  const reqRollups: HMReqRollup[] = useMemo(() => {
    return factTables ? buildHMReqRollups(factTables, users, DEFAULT_HM_RULES) : [];
  }, [factTables, users]);

  const hmRollups: HMRollup[] = useMemo(() => {
    return factTables ? buildHMRollupsWithBenchmarks(factTables, users, reqRollups, DEFAULT_HM_RULES) : [];
  }, [factTables, users, reqRollups]);

  const pendingActions: HMPendingAction[] = useMemo(() => {
    return factTables ? calculatePendingActions(factTables, users, DEFAULT_HM_RULES) : [];
  }, [factTables, users]);

  // Narrowed to the picked hiring managers (the Hiring managers filter).
  const pickedHmRollups = useMemo(() => {
    if (selectedHmUserIds.size === 0) return hmRollups;
    return hmRollups.filter(h => selectedHmUserIds.has(h.hmUserId));
  }, [hmRollups, selectedHmUserIds]);

  const filteredReqRollups = useMemo(() => {
    if (selectedHmUserIds.size === 0) return reqRollups;
    return reqRollups.filter(r => selectedHmUserIds.has(r.hmUserId));
  }, [reqRollups, selectedHmUserIds]);

  const filteredActions = useMemo(() => {
    if (selectedHmUserIds.size === 0) return pendingActions;
    return pendingActions.filter(a => selectedHmUserIds.has(a.hmUserId));
  }, [pendingActions, selectedHmUserIds]);

  // "So what?" copilot — register fact pack for this page: the hiring
  // managers the tiles show (the picked ones, when the filter is on).
  const soWhatFactPack = useMemo<PageFactPack | null>(() => {
    if (pickedHmRollups.length === 0) return null;
    const data = {
      summary: {
        total_hms: pickedHmRollups.length,
        total_open_reqs: pickedHmRollups.reduce((s, h) => s + h.totalOpenReqs, 0),
        total_pending_actions: filteredActions.length,
        hms_with_risk: pickedHmRollups.filter(h => h.reqsWithRiskFlags > 0).length,
      },
      action_counts: {
        feedback_due: filteredActions.filter(a => a.actionType === HMActionType.FEEDBACK_DUE).length,
        review_due: filteredActions.filter(a => a.actionType === HMActionType.REVIEW_DUE).length,
        decision_due: filteredActions.filter(a => a.actionType === HMActionType.DECISION_DUE).length,
      },
      top_action_hms: pickedHmRollups
        .filter(h => h.pendingActionsCount > 0)
        .sort((a, b) => b.pendingActionsCount - a.pendingActionsCount)
        .slice(0, 5)
        .map(h => ({ name: h.hmName, pending_actions: h.pendingActionsCount, open_reqs: h.totalOpenReqs })),
    };
    return {
      page_id: 'diagnose-hiring-managers',
      page_label: 'Hiring managers',
      generated_at: new Date().toISOString(),
      data,
      valid_key_paths: collectKeyPaths(data),
      filter_context: {
        recruiters: filters?.recruiterIds,
        functions: filters?.functions,
        hiring_managers: filters?.hiringManagerIds,
      },
      data_quality: pickedHmRollups.length > 5 ? 'HIGH' : 'MEDIUM',
      sample_sizes: { hiring_managers: pickedHmRollups.length, pending_actions: filteredActions.length },
    };
  }, [pickedHmRollups, filteredActions, filters]);
  useSoWhatRegister(soWhatFactPack);

  // An old link, /diagnose/hiring-managers?hm=<id> (with or without &tab=):
  // that hiring manager has their own page now (routes/entityPaths
  // hiringManagerPath), so the link goes there in place of this entry
  // (replace), with the address's other parameters kept. It never writes the
  // master Hiring managers filter, and an id with no req here still lands on
  // that page, which says so.
  const hmParam = searchParams.get('hm');
  const tabParam = searchParams.get('tab');
  // Marked by a phone's picker, so the ?tab= effect below does not take the
  // view it wrote for a fresh link.
  const appliedTabParam = useRef<string | null>(null);
  useEffect(() => {
    if (!hmParam) return;
    const rest = new URLSearchParams(searchParams);
    for (const key of ['hm', 'tab', 'view']) rest.delete(key);
    const query = rest.toString();
    navigate(`${hiringManagerPath(hmParam)}${query ? `?${query}` : ''}`, { replace: true });
  }, [hmParam, searchParams, navigate]);
  // ?tab= on its own (the Where to start card's Pending actions link) opens
  // that view for everyone, once per distinct value.
  useEffect(() => {
    if (hmParam || !tabParam || appliedTabParam.current === tabParam) return;
    if (tabParam !== 'overview' && tabParam !== 'actions' && tabParam !== 'scorecard') return;
    appliedTabParam.current = tabParam;
    setActiveSubTab(tabParam);
  }, [hmParam, tabParam]);

  // A pick writes the master Hiring managers filter through the filter bar's
  // own setter, so the member's locks apply and the address follows it
  // (?hms=, AppLayoutV2). Managers picked elsewhere who have no req here stay
  // in the filter; the filter bar's no-one marker does not. Picking the last
  // one off clears the filter.
  const toggleHmSelection = (hmUserId: string) => {
    if (hmLocked) return;
    const next = new Set(selectedHmUserIds);
    next.delete(NO_HIRING_MANAGERS);
    if (next.has(hmUserId)) {
      next.delete(hmUserId);
    } else {
      next.add(hmUserId);
    }
    updateFilters({ hiringManagerIds: next.size > 0 ? [...next] : undefined });
  };

  const clearSelection = () => {
    if (hmLocked) return;
    updateFilters({ hiringManagerIds: undefined });
  };

  // A phone picks a sub-view from one picker that also leaves for HM friction,
  // so the address carries the sub-view (?tab=, replace): a reload or a
  // return from HM friction opens the same one. Marked as applied first, so
  // the ?tab= effect above does not take it for a fresh link.
  const pickSubTab = (next: HMSubTab) => {
    setActiveSubTab(next);
    if (searchParams.get('tab') === next) return;
    appliedTabParam.current = next;
    setSearchParams(prev => {
      const params = new URLSearchParams(prev);
      params.set('tab', next);
      return params;
    }, { replace: true });
  };

  // Who the pick shows here: the picked managers with a req in these
  // filters, the rows the leaderboard marks. A manager picked on another page
  // may have none here, so the count can be below the filter's.
  const selectedHmNames = useMemo(() => {
    return selectedHmUserIds.size === 0 ? [] : pickedHmRollups.map(h => mask(h.hmName, 'name'));
  }, [pickedHmRollups, selectedHmUserIds, mask]);
  const pickedCount = selectedHmNames.length;

  const subTabCounts = {
    overview: hmRollups.length,
    scorecard: selectedHmUserIds.size > 0 ? filteredReqRollups.length : reqRollups.length,
    actions: filteredActions.length,
  };

  const evidence = useMemo<HMEvidenceContext>(() => ({
    candidateById: new Map(candidates.map(c => [c.candidate_id, c])),
    lookup: evidenceLookup(requisitions, users),
    rangeLabel: filters?.dateRange
      ? `${formatDay(filters.dateRange.startDate)} – ${formatDay(filters.dateRange.endDate)}`
      : 'the selected range',
    asOfLabel: formatDay(asOfDate),
  }), [candidates, requisitions, users, filters?.dateRange, asOfDate]);

  return (
    <div className="space-y-4">
      <SubViewHeader
        title="Hiring managers"
        related={relatedPages('diagnose:hiring-managers')}
        navId="diagnose:hiring-managers"
        helpContent={HIRING_MANAGERS_PAGE_HELP}
      />

      {/* Sub-navigation: the app's one view switch (Segmented), counts in the
          labels. On a phone it is one picker (with HM friction, when the page
          folds it in), and who is shown is the floating bar below. */}
      {folded ? (
        <HMViewPicker subView={activeSubTab} counts={subTabCounts} onSubView={pickSubTab} />
      ) : (
      <div className="flex flex-col-reverse md:flex-row md:justify-between md:items-center gap-3">
        <ViewSwitch
          ariaLabel="Hiring manager views"
          label="View"
          value={activeSubTab}
          onChange={isMobile ? pickSubTab : setActiveSubTab}
          options={[
            { value: 'overview' as HMSubTab, label: `Overview · ${subTabCounts.overview.toLocaleString()}` },
            { value: 'scorecard' as HMSubTab, label: `Req scorecard · ${subTabCounts.scorecard.toLocaleString()}` },
            { value: 'actions' as HMSubTab, label: `Pending actions · ${subTabCounts.actions.toLocaleString()}` },
          ]}
        />

        {/* Selected HMs Indicator: the Hiring managers filter, as this page reads it */}
        {!isMobile && selectedHmUserIds.size > 0 && (
          <div className="glass-panel pl-3 pr-1 py-0.5 flex items-center gap-2 self-start md:self-auto">
            {pickedCount === 0 ? (
              <span className="text-sm text-muted-foreground">No reqs for the selected HMs</span>
            ) : (
              <>
                <span className="text-sm text-muted-foreground">{pickedCount === 1 ? 'Showing:' : 'Comparing:'}</span>
                <span className="text-sm font-semibold text-foreground">
                  {pickedCount === 1 ? selectedHmNames[0] : `${pickedCount} HMs`}
                </span>
              </>
            )}
            <IconButton aria-label="Clear selection" onClick={clearSelection}>
              <X className="w-5 h-5" />
            </IconButton>
          </div>
        )}
      </div>
      )}

      {/* Tab Content */}
      {(computing || !factTables) && hmRollups.length === 0 ? (
        <div className="glass-panel p-4">
          <TableSkeletonV2 rows={8} />
        </div>
      ) : (
      <AnimatedEntry key={activeSubTab}>
        {activeSubTab === 'overview' && (
          <HMOverviewV2
            computing={computing}
            hmRollups={hmRollups}
            onToggleHM={toggleHmSelection}
            selectedHmUserIds={selectedHmUserIds}
            onClearSelection={clearSelection}
            canPick={!hmLocked}
            evidence={evidence}
          />
        )}

        {activeSubTab === 'scorecard' && (
          <HMScorecardV2
            reqRollups={filteredReqRollups}
            selectedHmUserIds={selectedHmUserIds}
            evidence={evidence}
          />
        )}

        {activeSubTab === 'actions' && (
          <HMActionQueueV2
            actions={filteredActions}
            selectedHmUserIds={selectedHmUserIds}
            evidence={evidence}
            noInterviewRecords={noInterviewRecords}
          />
        )}
      </AnimatedEntry>
      )}

      {/* Phones: who the page now shows, on every view the pick (the Hiring
          managers filter) narrows, kept in view above the tab bar. The phone's
          filter chip only counts filters, so this names them and clears
          them. Opaque (bg-card): the glass surface lets the content
          behind show through. Last in the page, so at the bottom it sits
          under the last row rather than over it. */}
      {isMobile && selectedHmUserIds.size > 0 && (
        <div
          role="status"
          className="sticky bottom-[calc(4.5rem+env(safe-area-inset-bottom))] z-20 rounded-[var(--radius)] border border-border bg-card shadow-md flex items-center justify-between gap-2 py-1 pl-3 pr-1"
        >
          <span className="min-w-0 truncate text-sm text-foreground">
            {pickedCount === 0
              ? 'No reqs for the selected hiring managers'
              : pickedCount === 1
                ? <>Showing <span className="font-semibold">{selectedHmNames[0]}</span></>
                : <>Showing <span className="font-semibold tabular-nums">{pickedCount.toLocaleString()}</span> hiring managers</>}
          </span>
          <Button variant="ghost" className="shrink-0" onClick={clearSelection}>Clear</Button>
        </div>
      )}
    </div>
  );
}

export default HiringManagersTabV2;
