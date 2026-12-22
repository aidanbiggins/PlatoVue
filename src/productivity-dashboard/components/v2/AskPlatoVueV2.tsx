'use client';

/**
 * `/ask` — the page shell around the assistant canvas.
 *
 * Its one job is the workspace fact pack: everything the pack reports is
 * computed over the dashboard's own filters, stage mapping and action queue,
 * so the assistant describes what the user is looking at rather than the whole
 * dataset. The conversation itself — turns, lanes, rendering — belongs to
 * `AssistantCanvas`, which shows the same thread the drawer does.
 */

import React, { useMemo, useState, useEffect, useSyncExternalStore } from 'react';
import { useDashboard } from '../../hooks/useDashboardContext';
import { useOutreach } from '../../hooks/useOutreach';
import { useEntityBrief, type EntityScope } from '../../hooks/useEntityBrief';
import { attentionRolesSection, withAttentionRolesSection } from '../../services/askAttentionRoles';
import { buildHMFactTables, storeHMInterviews } from '../../services/hmFactTables';
import { calculatePendingActions } from '../../services/hmMetricsEngine';
import { generateUnifiedActionQueue } from '../../services/actionQueueService';
import { getActionStatesVersion, subscribeActionStates } from '../../services/actionStateCache';
import { paceActions } from '../../services/paceService';
import { buildAnonymizationMaps, buildAskEvidenceLedger, buildSimpleBottlenecks, buildSimpleFactPack, withBlueprintSection, withBottleneckSection, withOutreachSection, type SimpleFactPackContext } from '../../services/askFactPackService';
import { useForecastingBenchmarks } from '../../hooks/useForecastingBenchmarks';
import { buildBlueprintSection } from '../../services/blueprint/blueprintSection';
import { createWorkspaceEvidence } from '../../services/assistantEvidence';
import { withCompanySection } from '../../services/askOutreachPack';
import { useCompanyOutreach } from '../../hooks/useCompanyOutreach';
import { hasLockedFilters, readAccess } from '../../services/memberAccessService';
import { outreachBlind } from '../../services/memberAccessRules';
import { packForModel, withMemberAccess } from '../../services/askAccess';
import { reqMatchesFilters } from '../../services/filterUtils';
import { ownerNamesForPack } from '../../services/assistantOwnerNames';
import { useDataMasking } from '../../contexts/DataMaskingContext';
import { DEFAULT_HM_RULES } from '../../config/hmRules';
import type { ActionItem } from '../../types/actionTypes';
import type { AskFactPack, BottleneckFactPack } from '../../types/askTypes';
import { AssistantCanvas } from './assistant/AssistantCanvas';
import { SubViewHeaderNoticeContext } from './SubViewHeader';
import { Button, Notice } from '../common/controls';
import { Download } from 'lucide-react';
import { buildPackExport, downloadPackExport } from '../../services/askPackExport';

/** Every open role in the master filters, as the phone's Today reads them. */
const WHOLE_WORKSPACE: EntityScope = { kind: 'all' };

interface AskPlatoVueV2Props {
  onNavigateToTab?: (tab: string, params?: Record<string, string>) => void;
}

export function AskPlatoVueV2({ onNavigateToTab }: AskPlatoVueV2Props) {
  const { state, isAiEnabled, hiringDataStore, bookedKits } = useDashboard();
  // Filters an admin fixed for this member (member access).
  const locked = hasLockedFilters(readAccess(state.memberAccess)?.lockedFilters);

  // Generate a stable dataset ID from import timestamp
  const datasetId = useMemo(() => {
    if (state.dataStore.dataVersion) return state.dataStore.dataVersion;
    if (state.dataStore.lastImportAt) {
      return `dataset_${state.dataStore.lastImportAt.getTime()}`;
    }
    return 'dataset_default';
  }, [state.dataStore.dataVersion, state.dataStore.lastImportAt]);

  // HM actions — use Worker-computed data when available. Null while they are
  // not known yet (the Worker is still running) or could not be worked out:
  // the pack then says the queue is not loaded, never "no open actions".
  const hmActions = useMemo(() => {
    // Worker already computes pendingActions in Phase 9 (cc-data)
    if (state.ccWorkerData?.pendingActions) {
      return state.ccWorkerData.pendingActions;
    }
    // In production, wait for Worker to finish before falling back to main thread
    if (process.env.NODE_ENV === 'production' && !state.workerCCDone) {
      return null;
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
      return null;
    }
  }, [state.ccWorkerData?.pendingActions, state.workerCCDone, state.dataStore, hiringDataStore, bookedKits]);

  // The queue Command Center shows (useCommandCenterData), so a count here is
  // its count and an empty queue is truly empty: HM actions, pace actions for
  // people no HM action covers, the actions created elsewhere (Diagnose →
  // scenarios), with this member's Mark done states applied. Undefined (not
  // loaded) until the HM actions are known.
  const actionStatesVersion = useSyncExternalStore(subscribeActionStates, getActionStatesVersion, getActionStatesVersion);
  const workerPace = state.ccWorkerData?.pendingActions ? state.ccWorkerData.pace : undefined;
  const existingActions = useMemo<ActionItem[] | undefined>(() => {
    if (!hmActions) return undefined;
    const { requisitions, users } = state.dataStore;
    const covered = new Set(hmActions.map(a => a.candidateId).filter((id): id is string => !!id));
    const all = generateUnifiedActionQueue({
      hmActions,
      explanations: new Map(),
      requisitions,
      users,
      datasetId,
      includeManualActions: true,
      paceActions: paceActions(workerPace, requisitions, users, covered),
    });
    // A member an admin fixed filters for: only actions on reqs inside them
    // (the worker's queue covers the whole organization).
    if (!locked) return all;
    const reqById = new Map(state.dataStore.requisitions.map(r => [r.req_id, r]));
    const anyTime = { ...state.filters, dateRange: { startDate: new Date(0), endDate: new Date(8.64e15) } };
    return all.filter(a => { const req = a.req_id ? reqById.get(a.req_id) : undefined; return !!req && reqMatchesFilters(req, anyTime); });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hmActions, workerPace, datasetId, actionStatesVersion, locked, state.dataStore.requisitions, state.dataStore.users, state.filters]);

  // The whole-dataset pass, without outreach: an outreach publish (a status
  // check, a sync) must not run it again. The bottleneck section (every stay
  // timed, the pack's heaviest part) is added just after first paint, below,
  // so the page opens on the rest.
  const packContext = useMemo<SimpleFactPackContext>(() => ({
      requisitions: state.dataStore.requisitions,
      candidates: state.dataStore.candidates,
      events: state.dataStore.events,
      users: state.dataStore.users,
      hmFriction: state.hmFriction,
      stageMapping: state.dataStore.config?.stageMapping,
      slaPolicies: state.dataStore.config?.slaPolicies,
      // The page's snapshots (demo workspaces), so bottlenecks take the
      // snapshot path where the Bottlenecks page does.
      snapshots: state.dataStore.snapshots ?? [],
      snapshotEvents: state.dataStore.snapshotEvents ?? [],
      actionQueue: existingActions,
      aiEnabled: isAiEnabled,
      dataHealthScore: state.dataStore.dataHealth.overallHealthScore,
      // Every master filter: a locked dimension (member access) must reach the pack.
      filters: state.filters,
  }), [state.dataStore, state.filters, state.hmFriction, existingActions, isAiEnabled]);
  const basePack = useMemo<AskFactPack>(() => buildSimpleFactPack({ ...packContext, deferBottlenecks: true }), [packContext]);
  const [bottlenecks, setBottlenecks] = useState<{ context: SimpleFactPackContext; section: BottleneckFactPack } | null>(null);
  useEffect(() => {
    const timer = setTimeout(() => setBottlenecks({ context: packContext, section: buildSimpleBottlenecks(packContext) }), 0);
    return () => clearTimeout(timer);
  }, [packContext]);
  // Only the section built for these inputs: a filter change shows "still being measured" until its own lands.
  const packWithBottlenecks = useMemo(
    () => withBottleneckSection(basePack, bottlenecks?.context === packContext ? bottlenecks.section : null),
    [basePack, bottlenecks, packContext],
  );

  // Hiring Blueprint: what the page measured per role, for "what would it take to hire 3 engineers by March".
  // Waits for the shared benchmarks pass (cached per dataset); the pack answers everything else meanwhile.
  const { benchmarks } = useForecastingBenchmarks(state);
  const blueprintSection = useMemo(() => {
    if (!benchmarks) return null;
    const at = state.dataStore.lastImportAt ?? new Date();
    return buildBlueprintSection(benchmarks, state.dataStore.config, new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate())));
  }, [benchmarks, state.dataStore.config, state.dataStore.lastImportAt]);
  const packWithBlueprint = useMemo(() => withBlueprintSection(packWithBottlenecks, blueprintSection), [packWithBottlenecks, blueprintSection]);

  // The open roles needing attention, the phone's Today list: read off the
  // brief the Open Req build worker answers, so no whole-dataset pass runs
  // here. Until it answers the section says "still being worked out".
  const { brief } = useEntityBrief(WHOLE_WORKSPACE);
  const attentionSection = useMemo(() => (brief ? attentionRolesSection(brief) : null), [brief]);
  const packWithAttention = useMemo(() => withAttentionRolesSection(packWithBlueprint, attentionSection), [packWithBlueprint, attentionSection]);

  // Juicebox outreach over the same date range, from the shared outreach
  // layer: the pack's outreach section is the summary every screen shows.
  // Merged on its own, labelled with the base pack's maps (rebuilt here from
  // the same users and requisitions: a sort of each, not a data pass).
  const outreach = useOutreach({ kind: 'range', dateRange: state.filters.dateRange });
  const anonMaps = useMemo(
    () => buildAnonymizationMaps(state.dataStore.users, state.dataStore.requisitions),
    [state.dataStore.users, state.dataStore.requisitions],
  );
  // Outreach by company rides in the outreach section; a question naming companies gets their numbers at ask time.
  // Outreach narrows to recruiters only: a member with any other filter fixed gets none (memberAccessRules).
  const outreachClosed = outreachBlind(readAccess(state.memberAccess)?.lockedFilters);
  const companies = useCompanyOutreach({ kind: 'range', dateRange: state.filters.dateRange }, { enabled: !outreachClosed });
  // Topics on pages this member cannot open are closed (askAccess): recorded here, applied by the assistant.
  const memberAccess = readAccess(state.memberAccess);
  const factPack = useMemo(
    () => withMemberAccess(outreachClosed ? packWithAttention : withCompanySection(withOutreachSection(packWithAttention, outreach, anonMaps), companies.summary), memberAccess),
    [packWithAttention, outreach, anonMaps, outreachClosed, companies.summary, memberAccess],
  );

  // What opens the rows behind the pack's numbers. The ids are worked out on
  // the first click (the same cohort pass the pack ran, kept client-side) and
  // checked against the pack's own numbers before any row is shown.
  const { requisitions: evReqs, candidates: evCandidates, events: evEvents, users: evUsers } = state.dataStore;
  const stageMapping = state.dataStore.config?.stageMapping;
  const dataHealthScore = state.dataStore.dataHealth.overallHealthScore;
  const evidence = useMemo(() => createWorkspaceEvidence({
    pack: factPack,
    getLedger: () => buildAskEvidenceLedger({
      requisitions: evReqs,
      candidates: evCandidates,
      events: evEvents,
      users: evUsers,
      hmFriction: state.hmFriction,
      stageMapping,
      aiEnabled: isAiEnabled,
      dataHealthScore,
      filters: state.filters,
      now: new Date(factPack.meta.generated_at),
    }),
    candidates: evCandidates,
    requisitions: evReqs,
    users: evUsers,
    outreach: outreachClosed ? null : outreach,
    // The attention roles' counts open the roles and applications of the brief they were read from.
    attentionBrief: brief,
  }), [factPack, evReqs, evCandidates, evEvents, evUsers, state.hmFriction, state.filters, stageMapping, isAiEnabled, dataHealthScore, outreach, outreachClosed, brief]);

  // The pack sends "Manager 342" to the model; the screen shows the person,
  // masked the same way as every other name when masking is on.
  const { mask } = useDataMasking();
  const ownerNames = useMemo(
    () => ownerNamesForPack(state.dataStore.users, state.dataStore.requisitions, (name) => mask(name, 'name')),
    [state.dataStore.users, state.dataStore.requisitions, mask],
  );

  const hasData = state.loadingState.hasOverviewMetrics && !!state.overview;

  const [exportError, setExportError] = useState<string | null>(null);
  const exportPack = () => {
    const result = buildPackExport(packForModel(factPack));
    if (!result.ok) { setExportError(result.error); return; }
    setExportError(null);
    downloadPackExport(result);
  };
  return (
    <div className="max-w-[1600px] mx-auto">
      {/* The title comes first, as on every page: Export sits with the
          header's actions (on a phone, in the ⋯, with what it holds as the
          item's second line). What the export holds is in the page's help;
          the line under the header carries only a failed export's notice. */}
      <SubViewHeaderNoticeContext.Provider
        value={exportError ? <Notice tone="danger">{exportError}</Notice> : null}
      >
        <AssistantCanvas
          pack={factPack}
          onOpenTab={onNavigateToTab}
          hasData={hasData}
          ownerNames={ownerNames}
          evidence={evidence}
          headerActions={<Button variant="secondary" size="sm" icon={Download} disabled={!hasData} onClick={exportPack}>Export data pack</Button>}
          // A download runs inside the tap (immediate): Safari drops one started later.
          moreItems={[{
            key: 'export',
            label: 'Export data pack',
            hint: 'Summary numbers only. People appear as Recruiter N and Manager N. No candidate names.',
            icon: <Download className="h-4 w-4" aria-hidden="true" />,
            onSelect: exportPack,
            disabled: !hasData,
            immediate: true,
          }]}
        />
      </SubViewHeaderNoticeContext.Provider>
    </div>
  );
}

export default AskPlatoVueV2;
