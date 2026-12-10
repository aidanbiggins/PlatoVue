'use client';

import React, { useContext, useEffect, useMemo, useState } from 'react';
import { Users } from 'lucide-react';
import { useDashboard } from '../../hooks/useDashboardContext';
import { useIsMobile } from '../../hooks/useIsMobile';
import { SubViewHeaderNoticeContext } from './SubViewHeader';

// Import V2 tab components
import { CapacityTabV2 } from './capacity';
import { ForecastingTabV2 } from './forecasting';
import { HiringBlueprintPage } from './blueprint/HiringBlueprintPage';
import { ScenarioLibraryTabV2 } from './scenarios';

// Types
import { ActionItem } from '../../types/actionTypes';
import { buildHMFactTables, storeHMInterviews } from '../../services/hmFactTables';
import { calculatePendingActions } from '../../services/hmMetricsEngine';
import { DEFAULT_HM_RULES } from '../../config/hmRules';
import { EmptyStateV2 } from './EmptyStateV2';
import { TableSkeletonV2 } from './ChartSkeletonV2';
import { useMetricsReadiness } from '../../hooks/useMetricsReadiness';
import { lazyWithRetry } from '../../utils/lazyWithRetry';

const OnTrackPlanTabV2 = lazyWithRetry(() => import('./on-track-plan'), 'plan.on-track');

/** Shaped like the plan it replaces, so the layout does not jump on arrival. */
function PlanLoadingSkeleton() {
  return (
    <div className="glass-panel p-4" role="status" aria-label="Loading plan">
      <div className="animate-pulse space-y-3">
        <div className="h-5 w-1/3 rounded bg-muted" />
        <div className="h-24 w-full rounded bg-muted" />
        <div className="h-4 w-2/3 rounded bg-muted" />
        <div className="h-4 w-1/2 rounded bg-muted" />
      </div>
    </div>
  );
}

// Sub-view types for Plan tab
export type PlanSubView = 'hiring-blueprint' | 'capacity' | 'forecasting' | 'scenarios' | 'on-track';

interface PlanTabV2Props {
  defaultSubView?: PlanSubView;
  onSubViewChange?: (subView: PlanSubView) => void;
  onAddToActionQueue?: (actions: ActionItem[]) => void;
  initialReqId?: string;
}

export function PlanTabV2({
  defaultSubView = 'capacity',
  onSubViewChange,
  onAddToActionQueue,
  initialReqId,
}: PlanTabV2Props) {
  const [activeSubView, setActiveSubView] = useState<PlanSubView>(defaultSubView);
  const { state, hiringDataStore, bookedKits } = useDashboard();
  const { computing } = useMetricsReadiness(state);

  // The shell's line under every Plan title says the master filters do not
  // apply, but only while some are set. A phone says it once on every Plan
  // page that ignores them (all but On-track), in place of each page's own
  // copy: the shell's line when it shows, else this one. Only a Source
  // filter (which does apply) leaves the shell with its sources line alone,
  // so the line says that one applies. Wider screens keep the shell's line.
  const shellNotice = useContext(SubViewHeaderNoticeContext);
  const phone = useIsMobile();
  // The shell's own count of the filters a Plan page ignores (AppLayoutV2).
  const ignoredFilterCount = (['recruiterIds', 'functions', 'businessUnits', 'costCenters', 'jobFamilies', 'levels', 'regions'] as const)
    .reduce((sum, key) => sum + (state.filters[key]?.length ?? 0), 0)
    + (state.filters.hiringManagerIds?.length ? 1 : 0);
  const sourcesOnly = ignoredFilterCount === 0 && (state.filters.sources?.length ?? 0) > 0;
  const planNotice = !phone || activeSubView === 'on-track'
    ? shellNotice
    : !shellNotice
      ? <p className="text-xs text-muted-foreground">Master filters don&apos;t apply here</p>
      : sourcesOnly
        ? <><p className="text-xs text-muted-foreground">Only the Source filter applies here</p>{shellNotice}</>
        : shellNotice;

  // Keep internal state in sync with URL-driven parent (deep-link/back-forward support).
  useEffect(() => {
    setActiveSubView(defaultSubView);
  }, [defaultSubView]);

  // HM actions for forecasting tab — use Worker-computed data when available
  const hmActions = useMemo(() => {
    // Worker already computes pendingActions in Phase 9 (cc-data)
    if (state.ccWorkerData?.pendingActions) {
      return state.ccWorkerData.pendingActions;
    }
    // In production, wait for Worker to finish before falling back to main thread
    if (process.env.NODE_ENV === 'production' && !state.workerCCDone) {
      return [];
    }
    // Dev mode or Worker completed without cc-data — fallback to main thread
    if (!state.dataStore.requisitions.length) return [];
    try {
      const asOf = state.dataStore.lastImportAt || new Date();
      const factTables = buildHMFactTables(
        state.dataStore.requisitions,
        state.dataStore.candidates,
        state.dataStore.events,
        state.dataStore.users,
        state.dataStore.config.stageMapping,
        asOf,
        state.dataStore.events,
        state.dataStore.events,
        // The store's classification under the org's held rule, as worker 9b reads it.
        storeHMInterviews(hiringDataStore ?? state.dataStore, state.dataStore.config, bookedKits, asOf)
      );
      return calculatePendingActions(factTables, state.dataStore.users, DEFAULT_HM_RULES);
    } catch {
      return [];
    }
  }, [state.ccWorkerData?.pendingActions, state.workerCCDone, state.dataStore, hiringDataStore, bookedKits]);

  const renderContent = () => {
    // Rows still loading, or loaded with the metrics pass in flight: pulse.
    // "No Data Loaded" over a loaded org is the opposite of the truth.
    if (!state.dataStore.requisitions.length && computing) {
      return (
        <div className="glass-panel p-4">
          <TableSkeletonV2 rows={6} />
        </div>
      );
    }

    // No data state
    if (!state.dataStore.requisitions.length) {
      return (
        <EmptyStateV2
          className="glass-panel px-6"
          icon={Users}
          title="No data loaded"
          description="Import your recruiting data to view capacity planning, forecasting, and scenario analysis."
        />
      );
    }

    switch (activeSubView) {
      case 'capacity':
        return <CapacityTabV2 />;
      case 'hiring-blueprint':
        return <HiringBlueprintPage />;
      case 'forecasting':
        return (
          <ForecastingTabV2
            key={activeSubView}
            requisitions={state.dataStore.requisitions}
            candidates={state.dataStore.candidates}
            events={state.dataStore.events}
            users={state.dataStore.users}
            hmFriction={state.hmFriction || []}
            config={state.dataStore.config}
            hmActions={hmActions}
            onAddToActionQueue={onAddToActionQueue}
            onPlanNewRole={() => onSubViewChange?.('hiring-blueprint')}
          />
        );
      case 'scenarios':
        return <ScenarioLibraryTabV2 />;
      case 'on-track':
        return (
          <React.Suspense fallback={<PlanLoadingSkeleton />}>
            <OnTrackPlanTabV2 initialReqId={initialReqId} />
          </React.Suspense>
        );
      default:
        return <CapacityTabV2 />;
    }
  };

  return (
    <div className="max-w-[1600px] mx-auto">
      <SubViewHeaderNoticeContext.Provider value={planNotice}>
        {renderContent()}
      </SubViewHeaderNoticeContext.Provider>
    </div>
  );
}

export default PlanTabV2;
