'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Activity,
} from 'lucide-react';
import { useDashboard } from '../../hooks/useDashboardContext';
import { useMetricsReadiness } from '../../hooks/useMetricsReadiness';
import { loadManualActions, saveManualActions } from '../../services/actionQueueService';
import type { ActionItem } from '../../types/actionTypes';
import { EmptyStateV2 } from './EmptyStateV2';
import { ALL_CAPABILITIES } from '../../services/dataCapabilities';

// Import V2 tab components (fully migrated from legacy)
import { BottlenecksTabV2 } from './bottlenecks';
import { QualityTabV2 } from './QualityTabV2';
import { SourceEffectivenessTabV2 } from './SourceEffectivenessTabV2';
import { OffersTabV2 } from './OffersTabV2';
import { VelocityInsightsTabV2 } from './velocity-insights';
import { InterviewersTabV2 } from './interviewers';
import { InterviewCalendarV2 } from './interview-calendar/InterviewCalendarV2';
import { SourcersTabV2 } from './sourcers/SourcersTabV2';
import { CharacterSheetsTabV2 } from './character-sheets/CharacterSheetsTabV2';

// Import v2 tab components
import { OverviewTabV2 } from './OverviewTabV2';
import { RecruiterDetailTabV2 } from './RecruiterDetailTabV2';
import { ActivityTabV2 } from './activity';
import { HiringManagersTabV2 } from './HiringManagersTabV2';
import { HMFrictionTabV2 } from './HMFrictionTabV2';
import { FoldedViews, RouteFoldedViews, RouteFoldPicker } from './FoldedViews';
import { PAGE_FOLDS, foldPageOf, openFoldViews } from './pageFolds';
import { HMViewPicker } from './hmShared';
import { DataHealthTabV2 } from './DataHealthTabV2';

// Import services for computed data (lazy — only called when sub-view is active)
import { calculateSourceEffectiveness, calculateVelocityMetrics, normalizeEventStages } from '../../services';
import type { DiagnoseSubView } from '../../services/diagnosticsService';
export type { DiagnoseSubView } from '../../services/diagnosticsService';

interface DiagnoseTabV2Props {
  defaultSubView?: DiagnoseSubView;
  onSubViewChange?: (subView: DiagnoseSubView) => void;
  /** Whether the org syncs Greenhouse; null until checked. The calendar names its source by it. */
  atsSynced?: boolean | null;
  /** Whether this person may open a page (member access and the data it needs); a folded page's switch lists only those. */
  pageOpen?: (navId: string) => boolean;
}

const OPEN_TO_ALL = () => true;

// Empty state when no data is loaded
function EmptyState({ viewLabel }: { viewLabel: string }) {
  return (
    <EmptyStateV2
      className="glass-panel px-6"
      icon={Activity}
      title={viewLabel}
      description={`Import data to view ${viewLabel.toLowerCase()} analytics.`}
    />
  );
}

// Shown while the first load / metrics pass is still running. Telling a user
// with a loaded org to "import data" is the opposite of the truth, so the
// import prompt is reserved for datasets that have genuinely settled empty.
function LoadingState({ viewLabel, status }: { viewLabel: string; status: string | null }) {
  return (
    <div className="glass-panel p-8" role="status" aria-live="polite" aria-busy="true">
      <span className="sr-only">{status || `Loading ${viewLabel}…`}</span>
      <div className="animate-pulse space-y-4" aria-hidden="true">
        <div className="h-7 w-56 max-w-full rounded-xl bg-muted/40" />
        <div className="h-4 w-80 max-w-full rounded-xl bg-muted/40" />
        <div className="grid grid-cols-1 gap-4 pt-2 md:grid-cols-2">
          <div className="h-28 rounded-xl bg-muted/40" />
          <div className="h-28 rounded-xl bg-muted/40" />
        </div>
      </div>
    </div>
  );
}

export function DiagnoseTabV2({ defaultSubView = 'overview', onSubViewChange, atsSynced = null, pageOpen = OPEN_TO_ALL }: DiagnoseTabV2Props) {
  const { state, selectRecruiter, updateConfig, aiConfig, bookedKits, dataCapabilities } = useDashboard();
  const capabilities = dataCapabilities ?? ALL_CAPABILITIES;
  const navigate = useNavigate();
  const [activeSubView, setActiveSubView] = useState<DiagnoseSubView>(defaultSubView);

  // Same dataset key the Command Center action queue reads
  // (useCommandCenterData -> generateUnifiedActionQueue -> loadManualActions).
  const datasetId = useMemo(() => {
    if (state.dataStore.dataVersion) return state.dataStore.dataVersion;
    const lastImportAt = state.dataStore.lastImportAt;
    return lastImportAt ? `dataset_${lastImportAt.getTime()}` : 'dataset_default';
  }, [state.dataStore.dataVersion, state.dataStore.lastImportAt]);

  // Bottlenecks CTAs emit canonical app paths (see routes/routes.tsx).
  const handleBottlenecksNavigate = useCallback((path: string) => {
    navigate(path);
  }, [navigate]);

  // Persist SLA breach actions into the shared manual-action store so they
  // show up in the Command Center action queue.
  const handleBottlenecksCreateActions = useCallback((actions: ActionItem[]): number => {
    if (actions.length === 0) return 0;
    const existingIds = new Set(loadManualActions(datasetId).map((a) => a.action_id));
    const newActions = actions.filter((a) => !existingIds.has(a.action_id));
    if (newActions.length > 0) {
      saveManualActions(datasetId, newActions);
    }
    return newActions.length;
  }, [datasetId]);

  // State for DataHealth exclusions (moved from SettingsTabV2)
  const [excludedReqIds, setExcludedReqIds] = useState<Set<string>>(new Set());
  const handleToggleExclusion = useCallback((reqId: string) => {
    setExcludedReqIds(prev => {
      const next = new Set(prev);
      if (next.has(reqId)) {
        next.delete(reqId);
      } else {
        next.add(reqId);
      }
      return next;
    });
  }, []);

  // Keep internal state in sync with URL-driven parent (deep-link/back-forward support).
  useEffect(() => {
    setActiveSubView(defaultSubView);
  }, [defaultSubView]);

  const handleSubViewChange = (subView: DiagnoseSubView) => {
    setActiveSubView(subView);
    onSubViewChange?.(subView);
  };

  // --- PERF: Heavy computations are gated by activeSubView ---
  // Only compute when the consuming sub-view is actually active.
  // This eliminates 2-5s of main-thread blocking on initial render.

  // Source effectiveness — only for 'source-mix' sub-view
  const sourceEffectiveness = useMemo(() => {
    if (activeSubView !== 'source-mix') return null;
    if (!state.dataStore.candidates.length) return null;
    const normalizedEvents = normalizeEventStages(
      state.dataStore.events,
      state.dataStore.config.stageMapping
    );
    return {
      byCategory: calculateSourceEffectiveness(
        state.dataStore.candidates,
        state.dataStore.requisitions,
        normalizedEvents,
        state.filters,
        'category'
      ),
      bySource: calculateSourceEffectiveness(
        state.dataStore.candidates,
        state.dataStore.requisitions,
        normalizedEvents,
        state.filters,
        'source'
      ),
    };
  }, [activeSubView, state.dataStore.candidates, state.dataStore.requisitions, state.dataStore.events, state.dataStore.config.stageMapping, state.filters]);

  // Velocity metrics — only for 'velocity' sub-view
  const velocityMetrics = useMemo(() => {
    if (activeSubView !== 'velocity') return null;
    if (!state.dataStore.requisitions.length) return null;
    return calculateVelocityMetrics(
      state.dataStore.candidates,
      state.dataStore.requisitions,
      state.dataStore.events,
      state.dataStore.users,
      state.filters,
      state.dataStore.config.stageMapping,
      { countScorecardOnly: state.dataStore.config.countScorecardOnlyInterviews ?? true, timezone: state.dataStore.config.timezone, interviewSteps: state.dataStore.config.interviewSteps, bookedKits }
    );
  }, [activeSubView, state.dataStore.requisitions, state.dataStore.candidates, state.dataStore.events, state.dataStore.users, state.filters, state.dataStore.config.stageMapping, state.dataStore.config.countScorecardOnlyInterviews, state.dataStore.config.timezone, state.dataStore.config.interviewSteps, bookedKits]);

  // The first load / metrics pass has not settled yet: either a load is in
  // flight, or base data is present but the derived metrics haven't landed.
  // Every sub-view below routes its "nothing to show" case through
  // `placeholder`, which picks the spinner over the import prompt while this
  // is true — the import prompt used to flash on every tab during load.
  // `isFullyReady` needs every flag including hasEvents, which an events-free
  // CSV org never sets, so the shared rule in hooks/useMetricsReadiness gates
  // on the load + the CC/worker phase instead.
  const { computing: isSettling } = useMetricsReadiness(state);

  // A folded page's view still loading keeps the phone's picker above it, so a phone can always leave it.
  const placeholder = (viewLabel: string) => (
    <>
      <RouteFoldPicker />
      {isSettling
        ? <LoadingState viewLabel={viewLabel} status={state.loadingStatus} />
        : <EmptyState viewLabel={viewLabel} />}
    </>
  );

  // Render the appropriate sub-view content
  const renderContent = () => {
    const hasData = state.loadingState.hasOverviewMetrics && state.overview;

    switch (activeSubView) {
      case 'overview':
        if (!hasData) {
          return placeholder('Overview');
        }
        return <OverviewTabV2 onNavigateToView={(view) => handleSubViewChange(view as DiagnoseSubView)} />;

      case 'recruiter':
        if (!state.loadingState.hasRecruiterMetrics || !state.overview) {
          return placeholder('Recruiter Detail');
        }
        return (
          <RecruiterDetailTabV2
            onSelectRecruiter={(id) => {
              selectRecruiter(id || '');
            }}
          />
        );

      case 'activity':
        // Productivity reads the worker's report and shows its own skeleton
        // until it lands, so it gates on rows here, not on the metrics flags.
        if (!state.dataStore.requisitions.length) {
          return placeholder('Productivity');
        }
        return <ActivityTabV2 />;

      // HM friction is a view of Hiring managers (?view=friction); each view
      // keeps the gate it had as a page of its own. On a phone each view
      // draws one picker for all of them under its question (phonePicker);
      // a view still loading draws it above its placeholder, so a phone can
      // always leave it.
      case 'hm-friction':
      case 'hiring-managers':
        return (
          <FoldedViews
            ariaLabel="Hiring managers view"
            // HM friction is feedback and decision waits after interviews: without interview records it is not offered.
            views={capabilities.interviews ? [{ value: 'managers', label: 'Hiring managers' }, { value: 'friction', label: 'HM friction' }] : [{ value: 'managers', label: 'Hiring managers' }]}
            initial={activeSubView === 'hm-friction' && capabilities.interviews ? 'friction' : undefined}
            phonePicker
          >
            {view => {
              if (view === 'friction') {
                return state.loadingState.hasHMMetrics ? <HMFrictionTabV2 title="Hiring managers" /> : <><HMViewPicker />{placeholder('HM friction')}</>;
              }
              return state.dataStore.requisitions.length ? <HiringManagersTabV2 /> : <><HMViewPicker />{placeholder('Hiring managers')}</>;
            }}
          </FoldedViews>
        );

      case 'bottlenecks':
        if (!state.dataStore.requisitions.length) {
          return placeholder('Bottlenecks');
        }
        return (
          <BottlenecksTabV2
            onNavigate={handleBottlenecksNavigate}
            onCreateActions={handleBottlenecksCreateActions}
          />
        );

      case 'quality':
        if (!state.dataStore.candidates.length && !state.dataStore.requisitions.length) {
          return placeholder('Quality');
        }
        return <QualityTabV2 />;

      case 'offers':
        return <OffersTabV2 />;

      case 'source-mix':
        if (!sourceEffectiveness) {
          return placeholder('Source mix');
        }
        return <SourceEffectivenessTabV2 data={sourceEffectiveness.byCategory} dataBySource={sourceEffectiveness.bySource} />;

      case 'interviewers':
        return <InterviewersTabV2 />;

      case 'interview-calendar':
        return <InterviewCalendarV2 atsSynced={atsSynced} />;

      case 'sourcers':
        return <SourcersTabV2 />;

      case 'character-sheets':
        return <CharacterSheetsTabV2 />;

      case 'velocity':
        if (!velocityMetrics) {
          return placeholder('Velocity');
        }
        return (
          <VelocityInsightsTabV2
            computing={isSettling}
            metrics={velocityMetrics}
            requisitions={state.dataStore.requisitions}
            candidates={state.dataStore.candidates}
            events={state.dataStore.events}
            users={state.dataStore.users}
            hmFriction={state.hmFriction}
            config={state.dataStore.config}
            filters={state.filters}
            onUpdateConfig={updateConfig}
            aiConfig={aiConfig}
          />
        );

      case 'data-health':
        if (!state.dataStore.requisitions.length) {
          return placeholder('Data health');
        }
        return (
          <DataHealthTabV2
            requisitions={state.dataStore.requisitions}
            candidates={state.dataStore.candidates}
            events={state.dataStore.events}
            users={state.dataStore.users}
            filters={state.filters}
            stageMapping={state.dataStore.config.stageMapping}
            excludedReqIds={excludedReqIds}
            onToggleExclusion={handleToggleExclusion}
          />
        );

      default:
        return placeholder('Overview');
    }
  };

  // Pages folded into one (pageFolds.ts): a switch over the views this person may open.
  const foldPage = foldPageOf(`diagnose:${activeSubView}`);
  const foldViews = PAGE_FOLDS[foldPage] ? openFoldViews(foldPage, pageOpen).map(v => ({ value: v.navId.slice('diagnose:'.length), label: v.label })) : [];

  return (
    <div className="relative max-w-[1600px] mx-auto">
      {foldViews.length > 0 ? (
        <RouteFoldedViews
          ariaLabel={`${foldViews[0].label} view`}
          views={foldViews}
          view={activeSubView}
          onChange={next => handleSubViewChange(next as DiagnoseSubView)}
        >
          {renderContent()}
        </RouteFoldedViews>
      ) : renderContent()}
    </div>
  );
}

export default DiagnoseTabV2;
