/**
 * ForecastingTabV2
 *
 * Role Planning and Health Tracking with Pre-Mortem Risk Analysis.
 * V2 version using SubViewHeader, glass-panel, and Tailwind tokens.
 */

import { format } from 'date-fns';
import { useAuth } from '../../../../contexts/AuthContext';
import { useOpenReqTargets } from '../../../hooks/useOpenReqTargets';
import { resolveReqTarget, type ReqTarget } from '../../../services/openReqTargets';
import { forecastRow, forecastSummary, type ForecastRow } from '../../../services/forecastRowsService';
import React, { useMemo } from 'react';
import {
  Calculator,
  AlertTriangle,
  Sparkles,
} from 'lucide-react';
import {
  Requisition,
  Candidate,
  Event as EntityEvent,
  User,
  HiringManagerFriction,
} from '../../../types';
import { DashboardConfig } from '../../../types/config';
import { calculateActiveRoleHealth, riskTTFBenchmarks } from '../../../services/forecastingService';
import { assessAllReqHealth } from '../../../services/reqHealthService';
import { ReqHealthStatus, type ReqHealthAssessment } from '../../../types/dataHygieneTypes';
import { HMPendingAction } from '../../../types/hmTypes';
import { runPreMortemBatch } from '../../../services/preMortemService';
import { SubViewHeader } from '../SubViewHeader';
import { ActionItem } from '../../../types/actionTypes';
import { FORECASTING_PAGE_HELP } from '../../../help/pageHelp';
import { RoleHealthDashboard } from './RoleHealthDashboard';
import { EmptyStateV2 } from '../EmptyStateV2';
import { useMetricsReadiness } from '../../../hooks/useMetricsReadiness';
import { useForecastingBenchmarks } from '../../../hooks/useForecastingBenchmarks';
import { ChartSkeletonV2, TableSkeletonV2 } from '../ChartSkeletonV2';
import { Button } from '../../common/controls';
import { LogoSpinner } from '../../common/LogoSpinner';
import { useDashboard } from '../../../hooks/useDashboardContext';
import { RiseIn } from '../RiseIn';
import { availableRelatedPages, PLAN_SCOPE_NOTE } from '../pageMeta';
import { SharedTargetsNotice } from '../common/SharedTargetsNotice';

interface ForecastingTabV2Props {
  requisitions: Requisition[];
  candidates: Candidate[];
  events: EntityEvent[];
  users: User[];
  hmFriction: HiringManagerFriction[];
  config: DashboardConfig;
  hmActions?: HMPendingAction[];
  onAddToActionQueue?: (actions: ActionItem[]) => void;
  /** Opens the Hiring Blueprint, where a new role is planned. */
  onPlanNewRole?: () => void;
}

export function ForecastingTabV2({
  requisitions,
  candidates,
  events,
  users,
  hmFriction,
  config,
  hmActions = [],
  onAddToActionQueue,
  onPlanNewRole,
}: ForecastingTabV2Props) {
  // One feature, one place: a new role is planned on the Hiring Blueprint
  // page. The forecast is role health only, with a way across to it.

  // Import/refresh in flight — the props below are a partial dataset until it lands.
  const { state } = useDashboard();
  // One readiness rule (see hooks/useMetricsReadiness): rows loading, or
  // loaded but the metrics pass has not settled.
  const { computing } = useMetricsReadiness(state);

  // Benchmarks are one shared pass per dataset, computed off the main thread
  // (hooks/useForecastingBenchmarks). This tab used to build its own second
  // copy inside a render-path `useMemo`, walking every candidate and event once
  // per cohort while the tab sat frozen.
  const { benchmarks: sharedBenchmarks, reqForecasts, reqForecastStatus, calibrationMetrics } = useForecastingBenchmarks(state);

  // "Today" is the data date, not the wall clock: a forecast read on Monday
  // about Friday's data counts from Friday (Plan Phase 2).
  const lastImportMs = state.dataStore.lastImportAt?.getTime() ?? null;
  const asOf = useMemo(() => (lastImportMs !== null ? new Date(lastImportMs) : new Date()), [lastImportMs]);

  // Benchmarks, role health and pre-mortems all come from one pass so a failure
  // in any of them surfaces as a single error state instead of a blank tab.
  const analysis = useMemo(() => {
    if (!sharedBenchmarks) return { ok: null };
    const benchmarks = sharedBenchmarks;
    try {
      const roleHealthMetrics = calculateActiveRoleHealth(requisitions, candidates, events, users, hmFriction, config, benchmarks, asOf);

      // Each role is held to its cohort's time to fill, else the global one,
      // from enough measured hires (never an assumed one); the same yardstick
      // Command Center's brief uses, and neither moves with the date picker.
      const riskTTF = riskTTFBenchmarks(requisitions, benchmarks);
      const preMortemResults = runPreMortemBatch(requisitions, candidates, events, hmActions, riskTTF.byReq, undefined, undefined, { stageMapping: config.stageMapping, fallbackTTF: riskTTF.fallbackTTF });
      const preMortemByReqId = new Map(preMortemResults.map((pm) => [pm.req_id, pm]));

      return {
        ok: true as const,
        benchmarks,
        roleHealthMetrics,
        preMortemByReqId,
      };
    } catch (e) {
      console.error('[ForecastingTabV2] Forecast computation failed:', e);
      return {
        ok: false as const,
        error: e instanceof Error && e.message ? e.message : 'An unexpected error occurred.',
      };
    }
  }, [sharedBenchmarks, requisitions, candidates, events, users, hmFriction, config, hmActions, asOf]);

  // The one target (Open Req Status's): your team's override, else the ATS
  // target, else the time-to-fill goal. Shared overrides load from the server.
  const { currentOrg } = useAuth();
  const forecastReqIds = useMemo(
    () => (analysis.ok ? analysis.roleHealthMetrics.map(r => r.reqId) : []),
    [analysis],
  );
  const sharedTargets = useOpenReqTargets(currentOrg?.id, forecastReqIds);
  const reqById = useMemo(() => new Map(requisitions.map(r => [r.req_id, r])), [requisitions]);
  const forecastRows = useMemo(() => {
    const rows = new Map<string, ForecastRow>();
    if (!analysis.ok) return rows;
    for (const health of analysis.roleHealthMetrics) {
      const req = reqById.get(health.reqId);
      if (!req) continue;
      // Still loading the shared overrides: no verdict on a target that may
      // change. A failed load falls back to the ATS / time-to-fill target.
      const target: ReqTarget = !sharedTargets.ready && !sharedTargets.error && currentOrg?.id
        ? { date: null, source: 'Loading' }
        : resolveReqTarget(req, config, sharedTargets.values.get(health.reqId));
      rows.set(health.reqId, forecastRow(health, reqForecasts[health.reqId], target));
    }
    return rows;
  }, [analysis, reqById, reqForecasts, sharedTargets.ready, sharedTargets.error, sharedTargets.values, config, currentOrg?.id]);
  const summary = useMemo(() => forecastSummary(Array.from(forecastRows.values())), [forecastRows]);

  // The calibration backtest, said once: how often the 75% date has held.
  const trust = calibrationMetrics && calibrationMetrics.sampleSize > 0
    ? `Our 75% date held on ${Math.round(calibrationMetrics.p75Coverage * 100)}% of ${calibrationMetrics.sampleSize} closed reqs.`
    : undefined;

  // Req health from the req health service (stalled / zombie), for the chip
  // beside an 'On track' badge (decision OD-05). The Worker's assessments
  // when it has them; otherwise only the reqs on this table are assessed.
  const workerReqHealth = state.ccWorkerData?.reqHealth as ReqHealthAssessment[] | undefined;
  const idleStatusByReqId = useMemo(() => {
    const out = new Map<string, ReqHealthStatus.STALLED | ReqHealthStatus.ZOMBIE>();
    if (!analysis.ok || analysis.roleHealthMetrics.length === 0) return out;
    const shown = new Set(analysis.roleHealthMetrics.map(r => r.reqId));
    const assessments = workerReqHealth?.length
      ? workerReqHealth
      : assessAllReqHealth(requisitions.filter(r => shown.has(r.req_id)), candidates, events);
    for (const a of assessments) {
      if (!shown.has(a.reqId)) continue;
      if (a.status === ReqHealthStatus.STALLED || a.status === ReqHealthStatus.ZOMBIE) out.set(a.reqId, a.status);
    }
    return out;
  }, [analysis, workerReqHealth, requisitions, candidates, events]);

  const header = (
    <SubViewHeader
      title="Forecasting"
      related={availableRelatedPages('plan:forecasting', { onTrackPlan: !!state.dataStore.config?.featureFlags?.onTrackPlanV1, funnelReport: false })}
      navId="plan:forecasting"
      // The track record is in the answer's trust line, so it is not said here too.
      notice={(
        <p className="text-xs text-muted-foreground">
          {PLAN_SCOPE_NOTE}
          {` · as of ${format(asOf, 'MMM d')}`}
          {sharedTargets.error ? ' · Shared targets could not be loaded; using Greenhouse targets and the time-to-fill goal.' : ''}
        </p>
      )}
      // A phone: the Plan scope line (PlanTabV2) says the scope, the answer
      // carries the as-of date and the track record, and only a failed
      // targets load is said here, with Retry.
      phoneNotice={sharedTargets.error ? (
        <SharedTargetsNotice onRetry={sharedTargets.reload} fallback="Using Greenhouse targets and the time-to-fill goal until they do." />
      ) : null}
      helpContent={FORECASTING_PAGE_HELP}
      actions={onPlanNewRole ? (
        <Button variant="secondary" icon={Sparkles} onClick={onPlanNewRole}>
          Plan a new role
        </Button>
      ) : undefined}
      // The answer's Next line and the strip both open the Hiring blueprint.
      phoneActions={null}
    />
  );

  // Loading — data is still being imported or refreshed, so the forecast inputs
  // are incomplete. Show the spinner rather than sub-tab chrome over nothing.
  // Only the first load blanks the tab; a background refetch keeps the forecast on screen.
  if (computing && requisitions.length === 0) {
    return (
      <div className="space-y-6">
        {header}
        <div className="glass-panel p-8 flex items-center justify-center">
          <LogoSpinner size={40} message="Loading forecast data..." layout="stacked" />
        </div>
      </div>
    );
  }

  // Error — the forecast could not be computed from the data that loaded.
  // `ok === null` is a different thing (still computing) and is handled below.
  if (analysis.ok === false) {
    return (
      <div className="space-y-6">
        {header}
        <EmptyStateV2
          className="glass-panel px-6"
          icon={AlertTriangle}
          tone="warning"
          title="The hiring forecast could not be computed"
          description={analysis.error}
        />
      </div>
    );
  }

  // Empty — nothing to forecast from and nothing to plan against.
  if (requisitions.length === 0) {
    return (
      <div className="space-y-6">
        {header}
        <EmptyStateV2
          className="glass-panel px-6"
          icon={Calculator}
          title="No requisitions loaded"
          description="Import a CSV or connect your ATS, and role health appears here."
        />
      </div>
    );
  }

  // Benchmarks are still being built. A forecast tab with no numbers on it is a
  // claim about the data ("nothing to forecast"); while the pass is running we
  // cannot make it, so the tab pulses and says what it is waiting for.
  if (analysis.ok === null) {
    return (
      <div className="space-y-6">
        {header}
        <p className="text-sm text-muted-foreground" role="status" aria-live="polite">
          Building the hiring benchmarks — usually a few seconds on large orgs.
        </p>
        <div className="glass-panel p-4">
          <ChartSkeletonV2 height={160} bars={4} />
        </div>
        <div className="glass-panel p-4">
          <TableSkeletonV2 rows={6} />
        </div>
      </div>
    );
  }

  const { benchmarks, roleHealthMetrics, preMortemByReqId } = analysis;

  return (
    <RiseIn className="space-y-6">
      {header}

      {(
        <RoleHealthDashboard
          roleHealthMetrics={roleHealthMetrics}
          idleStatusByReqId={idleStatusByReqId}
          preMortemByReqId={preMortemByReqId}
          forecastRows={forecastRows}
          forecastSummary={summary}
          forecastsComputing={reqForecastStatus === 'computing'}
          asOf={asOf}
          trust={trust}
          candidates={candidates}
          benchmarks={benchmarks}
          config={config}
          onAddToActionQueue={onAddToActionQueue}
        />
      )}
    </RiseIn>
  );
}

export default ForecastingTabV2;
