'use client';

// BottlenecksTabV2.tsx
// Main tab component for Bottlenecks: stage dwell and SLA breaches (V2 version)

import React, { useState, useMemo, useCallback } from 'react';
import { useDashboard } from '../../../hooks/useDashboardContext';
import { SubViewHeader } from '../SubViewHeader';
import { CoverageBannerV2 } from './CoverageBannerV2';
import { BottleneckStagesPanelV2 } from './BottleneckStagesPanelV2';
import { BreachTableV2 } from './BreachTableV2';
import { OwnerLeaderboardV2 } from './OwnerLeaderboardV2';
import { MobileSection } from '../MobileSection';
import { OwnerDetailDrawerV2 } from './OwnerDetailDrawerV2';
import { ReqDrilldownDrawerV2 } from './ReqDrilldownDrawerV2';
import { BOTTLENECKS_PAGE_HELP } from '../../../help/pageHelp';
import { reqOpenDuringWindow } from '../../../services/slaAttributionService';
import { measureBottleneckDwell } from '../../../services/bottleneckDwell';
import { generateSlaBreachActions } from '../../../services/slaActionService';
import { reqMatchesMetricFilters } from '../../../services/metricsEngine';
import { arrayToCSV, downloadCSV } from '../../../services/exportService';
import {
  OwnerBreachSummary,
  SLA_THRESHOLDS,
  SnapshotCoverage,
} from '../../../types/slaTypes';
import { getSlaPolicies } from '../SlaSettingsTabV2';
import { useAuth } from '../../../../contexts/AuthContext';
import { DataSnapshot, SnapshotEvent } from '../../../types/snapshotTypes';
import { Requisition, User } from '../../../types/entities';
import { useSoWhatRegister } from '../../../hooks/useSoWhat';
import type { PageFactPack } from '../../../types/soWhatTypes';
import { collectKeyPaths } from '../../../services/soWhatScrubber';
import { AnimatedEntry } from '../AnimatedEntry';
import { EmptyStateV2 } from '../EmptyStateV2';
import { TableSkeletonV2 } from '../ChartSkeletonV2';
import { useMetricsReadiness } from '../../../hooks/useMetricsReadiness';
import { Button, InfoTip } from '../../common/controls';
import { eventCoverageIds, useDwellEvidence } from './dwellEvidence';
import { bottlenecksView, canOfferDemoSnapshots, untimedDescription } from './bottlenecksState';
import type { CoverageSource } from './CoverageBannerV2';
import { InAppLink } from '../common/InAppLink';
import { Database, PlusCircle, CheckCircle, ArrowRight, Download, AlertTriangle as AlertTriangleIcon } from 'lucide-react';
import { relatedPages } from '../pageMeta';
import { hiringManagerPath, recruiterPath } from '../../../routes/entityPaths';
import { useIsMobile } from '../../../hooks/useIsMobile';
import type { PageMoreItem } from '../common/PageMoreMenu';
import { useFlashStatus } from '../common/FlashStatus';

interface BottlenecksTabV2Props {
  onNavigate?: (path: string) => void;
  /**
   * Persists the generated SLA breach actions. Returns how many were actually
   * added (duplicates already in the queue are skipped) so the confirmation
   * message reflects what really happened.
   */
  onCreateActions?: (actions: ReturnType<typeof generateSlaBreachActions>) => number | void;
}

export function BottlenecksTabV2({ onNavigate, onCreateActions }: BottlenecksTabV2Props) {
  const { state, regenerateDemoSnapshots } = useDashboard();
  const { computing } = useMetricsReadiness(state);
  const [selectedReqId, setSelectedReqId] = useState<string | null>(null);
  const [selectedOwner, setSelectedOwner] = useState<OwnerBreachSummary | null>(null);
  const [actionFeedback, setActionFeedback] = useState<{ count: number; show: boolean } | null>(null);
  const isMobile = useIsMobile();
  // On a phone, "N actions created" is a floating status, not a bar that
  // drops in above the stages.
  const flash = useFlashStatus();

  // Check if in demo mode
  const isDemo = state.dataStore.importSource === 'demo';

  // Get filters from dashboard state
  const { filters } = state;

  // Filter requisitions based on dashboard filters
  const filteredRequisitions = useMemo(() => {
    return state.dataStore.requisitions.filter((req) => {
      // Date range: a req is in scope when it was open at any point inside the
      // window, the same overlap rule Data Health uses. Windowing on opened_at
      // alone hid every req that opened before the window and is breaching
      // today (about half the in-scope reqs).
      if (
        !reqOpenDuringWindow(req, {
          start: filters.dateRange?.startDate,
          end: filters.dateRange?.endDate,
        })
      ) {
        return false;
      }

      // The master filters as every other page reads them (metricsEngine):
      // any assigned hiring manager, not only the first, and the location
      // type a link can carry. This page read the first hiring manager only
      // and ignored location type, so one selection gave it other reqs.
      return reqMatchesMetricFilters(req, filters);
    });
  }, [state.dataStore.requisitions, filters]);

  // Get filtered req IDs for event filtering
  const filteredReqIds = useMemo(() => {
    return new Set(filteredRequisitions.map((r) => r.req_id));
  }, [filteredRequisitions]);

  // Build maps for quick lookup (using filtered requisitions)
  const requisitionMap = useMemo(() => {
    const map = new Map<string, Requisition>();
    filteredRequisitions.forEach((req) => map.set(req.req_id, req));
    return map;
  }, [filteredRequisitions]);

  const userMap = useMemo(() => {
    const map = new Map<string, User>();
    state.dataStore.users.forEach((user) => map.set(user.user_id, user));
    return map;
  }, [state.dataStore.users]);

  // Candidates on the visible reqs — the cohort event coverage is measured over.
  const filteredCandidates = useMemo(
    () => state.dataStore.candidates.filter((c) => filteredReqIds.has(c.req_id)),
    [state.dataStore.candidates, filteredReqIds]
  );

  // Get snapshot data if available (populated in demo mode for SLA tracking)
  const snapshots: DataSnapshot[] = useMemo(() => {
    return state.dataStore.snapshots ?? [];
  }, [state.dataStore.snapshots]);

  // Filter snapshot events to only include events for filtered requisitions
  const snapshotEvents: SnapshotEvent[] = useMemo(() => {
    const allEvents = state.dataStore.snapshotEvents ?? [];
    // If no filters applied, return all events
    if (filteredReqIds.size === state.dataStore.requisitions.length) {
      return allEvents;
    }
    // Filter events to only those for filtered requisitions
    return allEvents.filter((event) => event.req_id && filteredReqIds.has(event.req_id));
  }, [state.dataStore.snapshotEvents, filteredReqIds, state.dataStore.requisitions.length]);

  // Breach window = the global date range, the same window filteredRequisitions
  // above is scoped to. A fixed 30-day window measured breaches over a period
  // the visible reqs did not cover: pick "last 12 months" and the req list
  // changed while every breach number stayed on the last 30 days.
  const dateRange = useMemo(() => {
    const end = filters.dateRange?.endDate ?? new Date();
    const start = filters.dateRange?.startDate
      ?? new Date(end.getTime() - 30 * 24 * 60 * 60 * 1000);
    return { start, end };
  }, [filters.dateRange?.startDate, filters.dateRange?.endDate]);

  const { currentOrg } = useAuth();
  const slaOrgId = currentOrg?.id ?? null;
  // Policies are stored per org; read the displayed org's, not a cached id.
  const slaPolicies = useMemo(() => getSlaPolicies(slaOrgId, state.dataStore.config.slaPolicies), [slaOrgId, state.dataStore.config.slaPolicies]);

  // Snapshots only exist for repeated CSV uploads; an ATS-integrated org has
  // none, and every SLA number used to read an empty array. When there are no
  // snapshot diffs, dwell comes from the event stream instead.
  const hasSnapshotData = snapshots.length > 0 && snapshotEvents.length > 0;
  const stageMapping = state.dataStore.config.stageMapping;

  // One clock for coverage, dwell and the summary so they cannot disagree.
  const asOfDate = useMemo(() => new Date(), []);

  // Which stays the numbers time, and over what coverage: the one rule Ask
  // and Explain read too (measureBottleneckDwell). Snapshot path first:
  // coverage by cadence, dwell by diffing; when the snapshots time no stay in
  // this range the event stream is tried before the page gives up, the same
  // dwell the Overview's Pipeline health reads.
  const measured = useMemo(() => measureBottleneckDwell({
    snapshots,
    snapshotEvents,
    events: state.dataStore.events,
    candidates: filteredCandidates,
    reqIds: filteredReqIds,
    stageMapping,
    requisitionMap,
    userMap,
    slaPolicies,
    asOfDate,
    dateRange,
  }), [snapshots, snapshotEvents, state.dataStore.events, filteredCandidates, filteredReqIds, stageMapping, requisitionMap, userMap, slaPolicies, asOfDate, dateRange]);
  const { coverage, dwell: dwellMetrics, summary: bottleneckSummary } = measured;
  const usingSnapshots = measured.source === 'snapshots';

  // Which of the page's three states renders. One rule decides the coverage
  // banner and the empty states, so the page never says tracking is enabled
  // above a notice that it is not.
  const view = bottlenecksView(coverage.is_sufficient, bottleneckSummary !== null);
  const coverageSource: CoverageSource = usingSnapshots ? 'snapshots' : 'events';
  const offerSnapshots = canOfferDemoSnapshots({
    isDemo,
    hasCandidates: state.dataStore.candidates.length > 0,
    hasSnapshotData,
    view,
  });

  // "So what?" copilot — register fact pack for this page
  const soWhatFactPack = useMemo<PageFactPack | null>(() => {
    if (!bottleneckSummary) return null;
    const data = {
      coverage: {
        is_sufficient: coverage.is_sufficient,
        source: usingSnapshots ? 'snapshots' : 'events',
        snapshot_count: snapshots.length,
        coverage_percent: Math.round(coverage.coverage_percent),
      },
      stage_breaches: bottleneckSummary.top_stages.map(s => ({
        stage: s.stage_key,
        breach_count: s.breach_count,
        median_dwell_hours: s.median_dwell_hours,
        p90_dwell_hours: s.p90_dwell_hours,
      })),
      top_breaching_owners: bottleneckSummary.top_owners.slice(0, 5).map(o => ({
        name: o.owner_name,
        type: o.owner_type,
        breach_count: o.breach_count,
        total_breach_hours: o.total_breach_hours,
      })),
      breach_by_owner_type: bottleneckSummary.breach_by_owner_type,
      top_reqs_count: bottleneckSummary.top_reqs.length,
    };
    return {
      page_id: 'diagnose-bottlenecks',
      page_label: 'Bottlenecks',
      generated_at: new Date().toISOString(),
      data,
      valid_key_paths: collectKeyPaths(data),
      filter_context: {
        recruiters: filters.recruiterIds,
        functions: filters.functions,
      },
      data_quality: bottleneckSummary.top_reqs.length > 3 ? 'HIGH' : 'MEDIUM',
      sample_sizes: {
        requisitions: filteredRequisitions.length,
        dwell_records: dwellMetrics.length,
      },
    };
  }, [bottleneckSummary, coverage, usingSnapshots, snapshots.length, filters, filteredRequisitions.length, dwellMetrics.length]);
  useSoWhatRegister(soWhatFactPack);

  // Get metrics for selected req
  const selectedReqMetrics = useMemo(() => {
    if (!selectedReqId) return [];
    return dwellMetrics.filter((m) => m.req_id === selectedReqId);
  }, [selectedReqId, dwellMetrics]);

  const selectedReq = selectedReqId ? requisitionMap.get(selectedReqId) : null;
  const selectedReqBreach = bottleneckSummary?.top_reqs.find((r) => r.req_id === selectedReqId);

  // Handlers
  const handleReqClick = useCallback((reqId: string) => {
    setSelectedReqId(reqId);
  }, []);

  const handleCloseDrawer = useCallback(() => {
    setSelectedReqId(null);
  }, []);

  const handleCreateActions = useCallback(() => {
    if (!bottleneckSummary || !onCreateActions) return;
    const actions = generateSlaBreachActions(bottleneckSummary);
    const created = onCreateActions(actions);
    const count = typeof created === 'number' ? created : actions.length;

    // Show feedback
    if (isMobile) {
      flash(count > 0
        ? `${count.toLocaleString()} action${count !== 1 ? 's' : ''} added to Command Center`
        : 'These actions are already in the queue');
      return;
    }
    setActionFeedback({ count, show: true });
    setTimeout(() => setActionFeedback(null), 5000);
  }, [bottleneckSummary, onCreateActions, isMobile, flash]);

  const handleViewHMScorecard = useCallback(
    (hmId: string) => {
      if (onNavigate) {
        onNavigate(hiringManagerPath(hmId));
      }
    },
    [onNavigate]
  );

  const handleExport = useCallback(() => {
    if (!bottleneckSummary) return;

    // Only the title was quoted before, so a hiring manager stored as
    // "Nguyen, Mai" or a stage name containing a comma shifted every later
    // column one cell to the right. arrayToCSV quotes every cell that needs it.
    const headers = ['Req ID', 'Title', 'Worst Stage', 'Breach Hours', 'Owner', 'Days Open'];
    const rows = bottleneckSummary.top_reqs.map((req) => [
      req.req_id,
      req.req_title,
      req.worst_stage,
      req.worst_breach_hours.toFixed(1),
      // An unknown owner stays an empty cell, the same rule the open date below follows.
      req.hiring_manager_name ?? req.recruiter_name ?? '',
      // Unknown open date stays an empty cell — never 0.
      req.days_open === null ? '' : req.days_open.toString(),
    ]);

    downloadCSV(
      arrayToCSV(headers, rows),
      `sla-breaches-${new Date().toISOString().split('T')[0]}.csv`
    );
  }, [bottleneckSummary]);

  // If no data at all, show empty state
  const hasNoData = state.dataStore.requisitions.length === 0 && state.dataStore.candidates.length === 0;

  if (hasNoData && computing) {
    return (
      <div className="bottlenecks-tab">
        <SubViewHeader
          title="Bottlenecks"
          related={relatedPages('diagnose:bottlenecks')}
          navId="diagnose:bottlenecks"
          helpContent={BOTTLENECKS_PAGE_HELP}
        />
        <div className="glass-panel p-4">
          <TableSkeletonV2 rows={8} />
        </div>
      </div>
    );
  }

  if (hasNoData) {
    return (
      <div className="bottlenecks-tab">
        <SubViewHeader
          title="Bottlenecks"
          related={relatedPages('diagnose:bottlenecks')}
          navId="diagnose:bottlenecks"
          helpContent={BOTTLENECKS_PAGE_HELP}
        />
        <div className="glass-panel p-4">
          <EmptyStateV2
            icon={Database}
            title="No data available"
            description="Import data to start tracking bottlenecks and SLA compliance."
          />
        </div>
      </div>
    );
  }

  // On a phone the page's two occasional tools are ⋯ items: Create actions,
  // and the breach list's export (built inside the tap, as Safari needs for a
  // download). From md up they stay under the question and on the list.
  const moreItems: PageMoreItem[] = [
    ...(bottleneckSummary && onCreateActions
      ? [{ label: 'Create actions', icon: <PlusCircle className="h-4 w-4" aria-hidden="true" />, onSelect: handleCreateActions }]
      : []),
    ...(view === 'tracked' && bottleneckSummary && bottleneckSummary.top_reqs.length > 0
      ? [{ label: 'Export SLA breaches (CSV)', icon: <Download className="h-4 w-4" aria-hidden="true" />, onSelect: handleExport, immediate: true }]
      : []),
  ];

  return (
    <div className="bottlenecks-tab">
      <SubViewHeader
        title="Bottlenecks"
        related={relatedPages('diagnose:bottlenecks')}
        navId="diagnose:bottlenecks"
        helpContent={BOTTLENECKS_PAGE_HELP}
        moreItems={moreItems}
        phoneActions={null}
        actions={
          bottleneckSummary && onCreateActions && (
            <Button variant="primary" size="sm" icon={PlusCircle} onClick={handleCreateActions} fullWidthOnMobile>
              Create actions
            </Button>
          )
        }
      />

      {/* Action Creation Feedback */}
      {actionFeedback?.show && (
        <div
          role="status"
          className="flex flex-col md:flex-row md:items-center md:justify-between gap-3 p-3 mb-3 rounded-lg bg-muted/30 border border-border/50"
          style={{ borderLeftWidth: '4px', borderLeftColor: 'hsl(var(--success))' }}
        >
          <span className="flex items-center gap-2 text-sm text-foreground">
            <CheckCircle className="w-4 h-4 text-success" aria-hidden="true" />
            {actionFeedback.count > 0
              ? `${actionFeedback.count.toLocaleString()} action${actionFeedback.count !== 1 ? 's' : ''} created`
              : 'These actions are already in the queue'}
          </span>
          <Button variant="secondary" size="sm" onClick={() => onNavigate?.('/')} fullWidthOnMobile>
            View in Command Center
            <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
          </Button>
        </div>
      )}

      {/* Main Content */}
      <AnimatedEntry>
        {view === 'tracked' && bottleneckSummary ? (
          <>
            {/* Coverage Banner — only while SLAs are being tracked. The two
                other states say what is true once, in their own words. */}
            <AnimatedEntry animation="fade-in">
              <CoverageBannerV2
                coverage={coverage}
                source={coverageSource}
                onImportClick={() => onNavigate?.('/diagnose/data-health')}
                onGenerateDemoSnapshots={regenerateDemoSnapshots}
                isDemo={isDemo}
                hasCandidateData={state.dataStore.candidates.length > 0}
                // A phone keeps the one fact above the stages; the rest is their footnote.
                compact={isMobile ? 'line' : undefined}
              />
            </AnimatedEntry>

            {/* Top Row: Stages + Summary */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-4">
              {/* Stage rows expand in place (BottleneckStagesPanelV2 owns that
                  drill-down); no extra click handler is wired here. The stages
                  panel is what this screen leads with, so it stays open on a
                  phone; the summary beside it folds away. */}
              <div className="min-w-0">
                <BottleneckStagesPanelV2 stages={bottleneckSummary.top_stages} />
                {/* A phone's footnote to the stages: how their stays were timed. */}
                {isMobile && <CoverageBannerV2 coverage={coverage} source={coverageSource} compact="details" />}
              </div>
              <div className="min-w-0">
                <MobileSection
                  id="bottlenecks-owners"
                  title="SLA breach summary"
                  summary={`${(
                    bottleneckSummary.breach_by_owner_type.HM +
                    bottleneckSummary.breach_by_owner_type.RECRUITER +
                    bottleneckSummary.breach_by_owner_type.OPS
                  ).toLocaleString()} breaches by owner`}
                >
                  <OwnerLeaderboardV2
                    owners={bottleneckSummary.top_owners}
                    breachByOwnerType={bottleneckSummary.breach_by_owner_type}
                    breachRecordsByOwnerType={bottleneckSummary.breach_records_by_owner_type}
                    onOwnerClick={(ownerId, ownerType) => {
                      // Find the full owner object and open the drawer
                      const owner = bottleneckSummary.top_owners.find(
                        (o) => o.owner_id === ownerId && o.owner_type === ownerType
                      );
                      if (owner) {
                        setSelectedOwner(owner);
                      }
                    }}
                  />
                </MobileSection>
              </div>
            </div>

            {/* Breach Table */}
            <MobileSection
              id="bottlenecks-breaches"
              title="SLA breaches by requisition"
              summary={`${bottleneckSummary.top_reqs.length.toLocaleString()} reqs over SLA`}
            >
              <BreachTableV2
                breaches={bottleneckSummary.top_reqs}
                onReqClick={handleReqClick}
                onExport={isMobile ? undefined : handleExport}
              />
            </MobileSection>

            {/* Req Drilldown Drawer */}
            <ReqDrilldownDrawerV2
              isOpen={selectedReqId !== null}
              onClose={handleCloseDrawer}
              reqId={selectedReqId ?? ''}
              reqNumber={selectedReq?.req_number ?? null}
              reqTitle={selectedReq?.req_title ?? selectedReqBreach?.req_title ?? ''}
              recruiterName={
                selectedReq?.recruiter_id
                  ? userMap.get(selectedReq.recruiter_id)?.name ?? null
                  : selectedReqBreach?.recruiter_name ?? null
              }
              hiringManagerName={
                selectedReq?.hiring_manager_id
                  ? userMap.get(selectedReq.hiring_manager_id)?.name ?? null
                  : selectedReqBreach?.hiring_manager_name ?? null
              }
              recruiterId={selectedReq?.recruiter_id || selectedReqBreach?.recruiter_id || null}
              hiringManagerId={selectedReq?.hiring_manager_id || selectedReqBreach?.hiring_manager_id || null}
              daysOpen={selectedReqBreach?.days_open ?? null}
              dwellMetrics={selectedReqMetrics}
              onViewHMScorecard={handleViewHMScorecard}
              onCreateAction={(reqId) => {
                // Create action for specific req
                const reqBreach = bottleneckSummary.top_reqs.find((r) => r.req_id === reqId);
                if (reqBreach && onCreateActions) {
                  const actions = generateSlaBreachActions({
                    ...bottleneckSummary,
                    top_reqs: [reqBreach],
                  });
                  onCreateActions(actions);
                }
              }}
            />

            {/* Owner Detail Drawer */}
            <OwnerDetailDrawerV2
              isOpen={selectedOwner !== null}
              onClose={() => setSelectedOwner(null)}
              owner={selectedOwner}
              dwellMetrics={dwellMetrics}
              requisitions={requisitionMap}
              onReqClick={(reqId) => {
                setSelectedOwner(null);
                setSelectedReqId(reqId);
              }}
              onViewProfile={(ownerId, ownerType) => {
                if (ownerType === 'HM') {
                  setSelectedOwner(null);
                  handleViewHMScorecard(ownerId);
                } else if (ownerType === 'RECRUITER') {
                  setSelectedOwner(null);
                  onNavigate?.(recruiterPath(ownerId));
                }
              }}
            />
          </>
        ) : view === 'untimed' ? (
          <NoStaysToTime
            coverage={coverage}
            source={coverageSource}
            canGenerateSnapshots={offerSnapshots}
            onGenerateSnapshots={regenerateDemoSnapshots}
            onCheckStageHistory={() => onNavigate?.('/diagnose/overview')}
            onViewStageMedians={undefined}
          />
        ) : (
          <CannotTrackSlas
            coverage={coverage}
            hasSnapshotData={usingSnapshots}
            canGenerateSnapshots={offerSnapshots}
            onGenerateSnapshots={regenerateDemoSnapshots}
            onCheckStageHistory={() => onNavigate?.('/diagnose/data-health')}
            onViewStageMedians={onNavigate ? () => onNavigate('/diagnose/overview') : undefined}
          />
        )}
      </AnimatedEntry>
      {isMobile && flash.node}
    </div>
  );
}

/**
 * Coverage passed, but no stay could be timed: the page names that, with the
 * coverage facts the banner would have carried, instead of a green banner
 * over a warning that tracking needs more snapshots.
 */
function NoStaysToTime({
  coverage,
  source,
  canGenerateSnapshots,
  onGenerateSnapshots,
  onCheckStageHistory,
  onViewStageMedians,
}: {
  coverage: SnapshotCoverage;
  source: CoverageSource;
  canGenerateSnapshots: boolean;
  onGenerateSnapshots: () => void;
  onCheckStageHistory: () => void;
  onViewStageMedians?: () => void;
}) {
  const { openCoverage } = useDwellEvidence();
  // Event coverage carries the candidates it counted, so its share opens them;
  // snapshot coverage counts uploads, not people, and has no rows to open.
  const ids = source === 'events' ? eventCoverageIds(coverage) : null;
  const pct = coverage.coverage_percent.toFixed(0);
  return (
    <div className="glass-panel px-6">
      <EmptyStateV2
        icon={Database}
        title="No stage stays to time in this range"
        description={(
          <>
            {untimedDescription(coverage, source, ids !== null)}
            {ids && (
              <button
                type="button"
                onClick={() => openCoverage(coverage)}
                aria-label={`Open the ${ids.withEntry.length.toLocaleString()} of ${ids.active.length.toLocaleString()} active candidates with a stage-entry event`}
                className="mx-auto mt-3 flex w-fit min-h-[44px] items-center rounded-md px-1 text-xs text-muted-foreground underline-offset-2 hover:underline hover:text-foreground transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
              >
                <span className="tabular-nums text-foreground">{ids.withEntry.length.toLocaleString()}</span>
                <span className="mx-1">of</span>
                <span className="tabular-nums text-foreground">{ids.active.length.toLocaleString()}</span>
                <span className="ml-1">active candidates have a stage-entry event</span>
                <span className="ml-1 tabular-nums">({pct}%)</span>
              </button>
            )}
            {onViewStageMedians && (
              <span className="mt-3 block">
                Stage medians are on{' '}
                <InAppLink onClick={onViewStageMedians}>Overview · Pipeline health</InAppLink>.
              </span>
            )}
          </>
        )}
        actions={(
          <>
            <Button variant="primary" onClick={onCheckStageHistory}>Open Pipeline health</Button>
            {canGenerateSnapshots && (
              <span className="inline-flex items-center">
                <Button variant="secondary" onClick={onGenerateSnapshots}>Generate snapshots</Button>
                <InfoTip
                  label="What generating snapshots does"
                  content="Demo data only: builds a run of snapshots from the loaded demo candidates and their events, so this page can time how long each one stays in a stage."
                />
              </span>
            )}
          </>
        )}
      />
    </div>
  );
}

/**
 * The page when stays cannot be timed. In reading order: what is wrong, how
 * far off the data is (a meter that opens the candidates it counts), then
 * what to do. The buttons come last and say what they do: the main one opens
 * Data Health to check the stage history, it imports nothing.
 */
function CannotTrackSlas({
  coverage,
  hasSnapshotData,
  canGenerateSnapshots,
  onGenerateSnapshots,
  onCheckStageHistory,
  onViewStageMedians,
}: {
  coverage: SnapshotCoverage;
  hasSnapshotData: boolean;
  canGenerateSnapshots: boolean;
  onGenerateSnapshots: () => void;
  onCheckStageHistory: () => void;
  /** Overview's Pipeline health: the stage medians the recorded events do carry. */
  onViewStageMedians?: () => void;
}) {
  const { openCoverage } = useDwellEvidence();
  const ids = hasSnapshotData ? null : eventCoverageIds(coverage);
  const needed = SLA_THRESHOLDS.MIN_COVERAGE_PERCENT;
  const share = ids && ids.active.length > 0 ? (ids.withEntry.length / ids.active.length) * 100 : null;
  // One sentence for what is missing; how to fix it is in the page's help.
  const description = hasSnapshotData
    ? 'SLA tracking needs a data snapshot at least every 3 days.'
    : "SLA tracking needs a stage-entry event for each candidate's current stage.";
  return (
    <div className="glass-panel px-6">
      <EmptyStateV2
        icon={AlertTriangleIcon}
        tone="warning"
        title="Cannot track SLAs yet"
        description={(
          <>
            {description}
            {ids && share !== null ? (
              <button
                type="button"
                onClick={() => openCoverage(coverage)}
                aria-label={`${ids.withEntry.length.toLocaleString()} of ${ids.active.length.toLocaleString()} active candidates have a stage-entry event; ${needed}% needed. Open them.`}
                className="mt-5 block w-full min-h-[44px] rounded-lg px-3 py-2 text-left hover:bg-muted/40 focus-visible:ring-2 focus-visible:ring-ring/50 outline-none transition-colors"
              >
                <span className="flex flex-wrap items-baseline justify-between gap-x-3 text-xs text-muted-foreground">
                  <span>
                    <span className="text-xs tabular-nums font-medium text-foreground">{ids.withEntry.length.toLocaleString()}</span>
                    {' of '}
                    <span className="text-xs tabular-nums font-medium text-foreground">{ids.active.length.toLocaleString()}</span>
                    {' active candidates have a stage-entry event'}
                  </span>
                  <span className="tabular-nums">{needed}% needed</span>
                </span>
                {/* The share against the requirement: the fill is what the data covers, the tick is what tracking needs. */}
                <span className="relative mt-2 block h-2 rounded-full bg-muted" aria-hidden="true">
                  <span className="absolute inset-y-0 left-0 rounded-full bg-warning" style={{ width: `${Math.min(100, share)}%` }} />
                  <span className="absolute -inset-y-1 w-0.5 rounded-full bg-foreground/70" style={{ left: `${needed}%` }} />
                </span>
              </button>
            ) : coverage.insufficiency_reasons.length > 0 ? (
              <span className="mt-3 block">{coverage.insufficiency_reasons.join('. ')}.</span>
            ) : null}
            {onViewStageMedians && (
              <span className="mt-3 block">
                Stage medians are on{' '}
                <InAppLink onClick={onViewStageMedians}>Overview · Pipeline health</InAppLink>.
              </span>
            )}
          </>
        )}
        actions={(
          <>
            <Button variant="primary" onClick={onCheckStageHistory}>Check stage history</Button>
            {canGenerateSnapshots && (
              <span className="inline-flex items-center">
                <Button variant="secondary" onClick={onGenerateSnapshots}>Generate snapshots</Button>
                <InfoTip
                  label="What generating snapshots does"
                  content="Demo data only: builds a run of snapshots from the loaded demo candidates and their events, so this page can time how long each one stays in a stage."
                />
              </span>
            )}
          </>
        )}
      />
    </div>
  );
}

export default BottlenecksTabV2;
