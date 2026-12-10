/**
 * ScenarioLibraryTabV2
 *
 * Main container for the "What If" scenario planning feature.
 * Allows users to configure and run recruiting scenarios to understand
 * impact before making decisions.
 *
 * V2 version using SubViewHeader, glass-panel, and Tailwind tokens.
 */

import React, { useState, useCallback, useContext, useMemo, useRef } from 'react';
import { useSearchParams } from 'react-router-dom';
import type { LucideIcon } from 'lucide-react';
import { ArrowLeft, Users, PauseCircle, UserMinus, Database, Sparkles, Quote } from 'lucide-react';
import { useIsMobile } from '../../../hooks/useIsMobile';
import type { PageMoreItem } from '../common/PageMoreMenu';
import { useExplainForExecs } from './actions/ExplainForExecsButtonV2';
import { AiContext } from '../../../contexts/AiContext';
import { SubViewHeader } from '../SubViewHeader';
import { MobileSection } from '../MobileSection';
import { useDashboard } from '../../../hooks/useDashboardContext';
import { ScenarioSelectorV2 } from './ScenarioSelectorV2';
import { SpinUpTeamFormV2 } from './parameters/SpinUpTeamFormV2';
import { HiringFreezeFormV2, type ScopeOption } from './parameters/HiringFreezeFormV2';
import { RecruiterLeavesFormV2 } from './parameters/RecruiterLeavesFormV2';
import { ScenarioOutputPanelV2 } from './output/ScenarioOutputPanelV2';
import { runScenario } from '../../../services/scenarioEngine';
import { buildScenarioContext } from '../../../services/scenarioContextBuilder';
import {
  ScenarioId,
  ScenarioInput,
  ScenarioOutput,
  ScenarioParameters,
  SpinUpTeamParams,
  HiringFreezeParams,
  RecruiterLeavesParams,
} from '../../../types/scenarioTypes';
import { SCENARIOS_PAGE_HELP } from '../../../help/pageHelp';
import { SectionTitle } from '../HeadingsV2';
import { EmptyStateV2 } from '../EmptyStateV2';
import { TableSkeletonV2 } from '../ChartSkeletonV2';
import { useMetricsReadiness } from '../../../hooks/useMetricsReadiness';
import { useForecastingBenchmarks } from '../../../hooks/useForecastingBenchmarks';
import { Button, Notice } from '../../common/controls';
import { RiseIn } from '../RiseIn';
import { relatedPages } from '../pageMeta';

interface ScenarioLibraryTabV2Props {
  className?: string;
}

// What each scenario models and what you set for it are in the page's help.
const SCENARIO_METADATA: Record<ScenarioId, { title: string; icon: LucideIcon }> = {
  spin_up_team: { title: 'Spin up a team', icon: Users },
  hiring_freeze: { title: 'Hiring freeze', icon: PauseCircle },
  recruiter_leaves: { title: 'Recruiter departs', icon: UserMinus },
};

export function ScenarioLibraryTabV2({ className = '' }: ScenarioLibraryTabV2Props) {
  const [searchParams, setSearchParams] = useSearchParams();
  const { state: dashboardState, hiringDataStore, bookedKits } = useDashboard();
  const { computing } = useMetricsReadiness(dashboardState);
  // Spin up team predicts time to fill with the shared forecasting engine,
  // which needs these benchmarks. Until they are ready it does not run.
  const { benchmarks: forecastingBenchmarks, status: benchmarksStatus } = useForecastingBenchmarks(dashboardState);

  // Selected scenario from URL or null
  const requestedScenarioId = searchParams.get('scenario');
  const selectedScenarioId = requestedScenarioId && Object.prototype.hasOwnProperty.call(SCENARIO_METADATA, requestedScenarioId)
    ? requestedScenarioId as ScenarioId : null;
  const prefilledRecruiterId = searchParams.get('recruiter_id') || undefined;
  const prefilledFunction = searchParams.get('function') || undefined;
  const prefilledLevel = searchParams.get('level') || undefined;

  // Scenario execution state
  const [scenarioOutput, setScenarioOutput] = useState<ScenarioOutput | null>(null);
  const [isRunning, setIsRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ttfBenchmarksReady = benchmarksStatus === 'ready' && forecastingBenchmarks !== null;
  const ttfPending = selectedScenarioId === 'spin_up_team' && !ttfBenchmarksReady;

  // A phone keeps the result's occasional tools (Explain for execs, View
  // citations) in the header's ⋯ menu; their drawers hand focus back to it.
  const phone = useIsMobile();
  const moreRef = useRef<HTMLButtonElement | null>(null);
  const focusMore = useCallback(() => moreRef.current?.focus(), []);
  const [citationsOpen, setCitationsOpen] = useState(false);
  // Read without requiring the provider: the page renders before any result
  // (and in tests) without one; the summary only runs with a result on screen.
  const aiConfig = useContext(AiContext)?.aiConfig ?? null;
  const explain = useExplainForExecs(scenarioOutput, aiConfig, focusMore);

  // Handle scenario selection
  const handleSelectScenario = useCallback(
    (scenarioId: ScenarioId) => {
      const params = new URLSearchParams(searchParams);
      params.set('scenario', scenarioId);
      setSearchParams(params);
      setScenarioOutput(null);
      setCitationsOpen(false);
      setError(null);
    },
    [searchParams, setSearchParams]
  );

  // Handle back to selector
  const handleBack = useCallback(() => {
    const params = new URLSearchParams();
    setSearchParams(params);
    setScenarioOutput(null);
    setCitationsOpen(false);
    setError(null);
  }, [setSearchParams]);

  // Build scenario context from the data store plus the Worker's workload
  // analysis (the capacity model the Capacity tab shows). Filters and metric
  // recomputes are deliberately not dependencies.
  const dataStore = dashboardState.dataStore;
  const workloadAnalysis = dashboardState.ccWorkerData?.workloadAnalysis;
  // The store before the source filter and its booked kits: a workload
  // fallback reads held screens from the store, as the Capacity tab does.
  const scenarioContext = useMemo(() => {
    if (!dataStore.requisitions.length) return null;
    return buildScenarioContext(dashboardState, hiringDataStore ? { store: hiringDataStore, bookedKits } : undefined);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dataStore, workloadAnalysis, hiringDataStore, bookedKits]);

  // Scope options come from the data, not a hard-coded list of role names.
  // A freeze filters OPEN reqs by job family or level, so its lists are the
  // job families and levels on open reqs.
  const { jobFamilyOptions, levelOptions } = useMemo(() => {
    const families = new Map<string, number>();
    const levels = new Map<string, number>();
    for (const req of scenarioContext?.requisitions ?? []) {
      if (!isOpenReq(req)) continue;
      if (req.job_family) families.set(req.job_family, (families.get(req.job_family) || 0) + 1);
      if (req.level) levels.set(req.level, (levels.get(req.level) || 0) + 1);
    }
    return { jobFamilyOptions: toScopeOptions(families), levelOptions: toScopeOptions(levels) };
  }, [scenarioContext]);

  // A new team's time to fill comes from past hires matched on function,
  // then level: the cohorts Hiring blueprint plans from. So its lists are
  // req.function and req.level on every req, the reqs Blueprint's own lists
  // come from (a role with no open req today can still be spun up); each
  // option still says how many of its reqs are open.
  const { spinUpFunctionOptions, spinUpLevelOptions } = useMemo(() => {
    const functions = new Map<string, number>();
    const levels = new Map<string, number>();
    for (const req of dataStore.requisitions) {
      const open = isOpenReq(req) ? 1 : 0;
      if (req.function) functions.set(req.function, (functions.get(req.function) || 0) + open);
      if (req.level) levels.set(req.level, (levels.get(req.level) || 0) + open);
    }
    return { spinUpFunctionOptions: toScopeOptions(functions), spinUpLevelOptions: toScopeOptions(levels) };
  }, [dataStore]);

  // Run scenario with given parameters
  const handleRunScenario = useCallback(
    (params: ScenarioParameters) => {
      if (!selectedScenarioId || !scenarioContext) return;
      // Never run spin-up without the benchmarks, and never fall back to a
      // different time-to-fill model.
      if (selectedScenarioId === 'spin_up_team' && !(ttfBenchmarksReady && forecastingBenchmarks)) return;

      setIsRunning(true);
      setError(null);

      try {
        const input: ScenarioInput = {
          scenario_id: selectedScenarioId,
          date_range: {
            start_date: new Date(),
            end_date: getEndDate(selectedScenarioId, params),
          },
          parameters: params,
          context: {
            org_id: 'default',
            dataset_id: 'default',
            current_filters: dashboardState.filters,
          },
        };

        const context = selectedScenarioId === 'spin_up_team' && forecastingBenchmarks
          ? {
              ...scenarioContext,
              forecasting: {
                benchmarks: forecastingBenchmarks,
                hmFriction: dashboardState.hmFriction ?? [],
                config: dashboardState.dataStore.config,
              },
            }
          : scenarioContext;
        const output = runScenario(input, context);
        setScenarioOutput(output);
        setCitationsOpen(false);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to run scenario');
      } finally {
        setIsRunning(false);
      }
    },
    [selectedScenarioId, scenarioContext, dashboardState.filters, dashboardState.hmFriction, dashboardState.dataStore.config, ttfBenchmarksReady, forecastingBenchmarks]
  );

  // Render appropriate form based on selected scenario
  const renderParameterForm = () => {
    if (!selectedScenarioId) return null;

    switch (selectedScenarioId) {
      case 'spin_up_team':
        return (
          <SpinUpTeamFormV2
            recruiters={scenarioContext?.recruiters || []}
            hiringManagers={scenarioContext?.hiringManagers || []}
            functions={spinUpFunctionOptions}
            levels={spinUpLevelOptions}
            defaultFunction={prefilledFunction}
            defaultLevel={prefilledLevel}
            onSubmit={(params: SpinUpTeamParams) => handleRunScenario(params)}
            isRunning={isRunning || ttfPending}
          />
        );
      case 'hiring_freeze':
        return (
          <HiringFreezeFormV2
            jobFamilies={jobFamilyOptions}
            levels={levelOptions}
            onSubmit={(params: HiringFreezeParams) => handleRunScenario(params)}
            isRunning={isRunning}
          />
        );
      case 'recruiter_leaves':
        return (
          <RecruiterLeavesFormV2
            recruiters={scenarioContext?.recruiters || []}
            defaultRecruiterId={prefilledRecruiterId}
            onSubmit={(params: RecruiterLeavesParams) => handleRunScenario(params)}
            isRunning={isRunning}
          />
        );
      default:
        return null;
    }
  };

  // Check if dashboard has data
  const hasData = dashboardState.dataStore.requisitions.length > 0;

  // Get the icon component for the selected scenario
  const ScenarioIcon = selectedScenarioId ? SCENARIO_METADATA[selectedScenarioId].icon : null;

  // The ⋯ menu's items (SubViewHeader shows them on a phone only), while a
  // result is on screen. Add to action queue stays in the result card: it is
  // the result's one action.
  const resultShown = !!selectedScenarioId && !!scenarioOutput && !scenarioOutput.blocked;
  const moreItems: PageMoreItem[] | undefined = resultShown && scenarioOutput ? [
    {
      label: 'Explain for execs',
      icon: <Sparkles className="h-4 w-4" aria-hidden="true" />,
      // The button's "Deterministic" badge, said where the tool now sits.
      hint: explain.aiAvailable ? undefined : 'Written from your numbers, without AI',
      onSelect: explain.open,
    },
    {
      label: `View citations (${scenarioOutput.citations.length.toLocaleString()})`,
      icon: <Quote className="h-4 w-4" aria-hidden="true" />,
      onSelect: () => setCitationsOpen(true),
    },
  ] : undefined;

  return (
    <RiseIn className={`space-y-4 ${className}`} deps={[selectedScenarioId]}>
      <SubViewHeader
        title="Scenarios"
        related={relatedPages('plan:scenarios')}
        navId="plan:scenarios"
        helpContent={SCENARIOS_PAGE_HELP}
        moreItems={moreItems}
        moreRef={moreRef}
      />

      {!hasData && computing ? (
        <div className="glass-panel p-4">
          <TableSkeletonV2 rows={5} />
        </div>
      ) : !hasData ? (
        <EmptyStateV2
          className="glass-panel px-6"
          icon={Database}
          title="No data available"
          description="Import recruiting data to start modeling scenarios."
        />
      ) : !selectedScenarioId ? (
        <ScenarioSelectorV2 scenarios={SCENARIO_METADATA} onSelect={handleSelectScenario} />
      ) : (
        <div className="space-y-4">
          {/* Scenario header: the way back and the scenario's name (a phone
              puts them on one row). What it models is in the page's help. */}
          {phone ? (
            <div className="flex flex-wrap items-center gap-x-2">
              <Button variant="ghost" icon={ArrowLeft} onClick={handleBack} className="-ml-4" aria-label="Back to all scenarios">
                All scenarios
              </Button>
              <SectionTitle className="min-w-0">{SCENARIO_METADATA[selectedScenarioId].title}</SectionTitle>
            </div>
          ) : (
          <div>
            <Button variant="ghost" icon={ArrowLeft} onClick={handleBack} className="mb-3 -ml-4">
              Back to scenarios
            </Button>
            <div className="flex items-center gap-3">
              {ScenarioIcon && (
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-muted ring-1 ring-border">
                  <ScenarioIcon className="h-5 w-5 text-foreground" aria-hidden="true" />
                </span>
              )}
              <SectionTitle className="min-w-0">{SCENARIO_METADATA[selectedScenarioId].title}</SectionTitle>
            </div>
          </div>
          )}

          {/* Parameter form. Before a run it is the whole screen; after one the
              result is what the reader came for, so on a phone the form folds:
              a bare row, as on Overview and Offers, and what it opens is the card. */}
          <div className={phone ? 'min-w-0' : 'glass-panel p-4'}>
            <MobileSection
              id="scenario-configure"
              title="Configure scenario"
              summary={scenarioOutput ? 'Tap to change and re-run' : undefined}
              defaultOpenMobile={!scenarioOutput}
              desktopHeader
            >
              {phone ? <div className="glass-panel p-4">{renderParameterForm()}</div> : renderParameterForm()}
            </MobileSection>
          </div>

          {/* Spin up needs the time-to-fill benchmarks; say so instead of running without them */}
          {ttfPending && (
            <Notice
              tone={benchmarksStatus === 'error' ? 'danger' : 'info'}
              title={benchmarksStatus === 'error' ? 'Time to fill could not be computed' : 'Time to fill is still being computed'}
            >
              {benchmarksStatus === 'error'
                ? 'The time-to-fill benchmarks failed to build, so this scenario cannot run. Reload the page to try again.'
                : 'This scenario predicts time to fill from your closed hires. It can run as soon as that finishes.'}
            </Notice>
          )}

          {/* Error display */}
          {error && (
            <Notice tone="danger" title="The scenario could not run">
              {error}
            </Notice>
          )}

          {/* Output panel */}
          {scenarioOutput && (
            <ScenarioOutputPanelV2
              output={scenarioOutput}
              scenarioMeta={SCENARIO_METADATA[selectedScenarioId]}
              datasetId="default"
              {...(phone ? {
                hideHeaderTools: true,
                citationsOpen,
                onCitationsOpenChange: setCitationsOpen,
                onCitationsAfterClose: focusMore,
              } : {})}
            />
          )}
          {/* The executive summary opened from the ⋯ menu. */}
          {phone && explain.panel}
        </div>
      )}
    </RiseIn>
  );
}

/** A req still being worked: no close date, and not closed or filled. */
function isOpenReq(req: { closed_at: Date | null; status: string }): boolean {
  if (req.closed_at) return false;
  const status = (req.status || '').toLowerCase();
  return !status.includes('closed') && status !== 'filled';
}

/** A list's values A to Z, each with how many open reqs carry it. */
function toScopeOptions(counts: Map<string, number>): ScopeOption[] {
  return Array.from(counts.entries())
    .map(([value, openReqCount]) => ({ value, openReqCount }))
    .sort((a, b) => a.value.localeCompare(b.value));
}

/**
 * Calculate end date based on scenario type and parameters
 */
function getEndDate(scenarioId: ScenarioId, params: ScenarioParameters): Date {
  const now = new Date();

  switch (scenarioId) {
    case 'spin_up_team':
      return new Date(
        now.getTime() + (params as SpinUpTeamParams).target_days * 24 * 60 * 60 * 1000
      );
    case 'hiring_freeze':
      return new Date(
        now.getTime() + (params as HiringFreezeParams).freeze_weeks * 7 * 24 * 60 * 60 * 1000
      );
    case 'recruiter_leaves':
      return (params as RecruiterLeavesParams).departure_date;
    default:
      return new Date(now.getTime() + 60 * 24 * 60 * 60 * 1000); // Default 60 days
  }
}

export default ScenarioLibraryTabV2;
