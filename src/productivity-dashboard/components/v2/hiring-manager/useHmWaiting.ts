// What is waiting on one hiring manager: the Hiring managers page's rollup
// for this person, and their HM friction row.
//
// The rollup is HiringManagersTabV2's, built the same way over this person's
// rows only (hmPageScope.waitingScopeReqs): the fact tables over their roles,
// candidates and events, then buildHMReqRollups and buildHMRollups (no peer
// benchmarks: a comparison across one person means nothing). Interviews held
// come from the metrics Worker's digest under the tab's own rules: only a
// digest for these rows (its key) that is still current at the page's clock;
// while a run brings one, the last rollup stays up; in production, nothing
// until the Worker has answered. Only when no digest is coming is anything
// classified here, and then only this person's rows (the held rule is per
// candidate, so their candidates read the same sittings they would alone).
// Scorecards are matched on every event of their roles whatever its date
// (matching is per application, so the answers are the store's).
//
// The friction row is the metrics Worker's (state.hmFriction), not rebuilt.

import { useEffect, useMemo, useRef } from 'react';
import { useDashboard } from '../../../hooks/useDashboardContext';
import { useMemberAccess } from '../../../hooks/dashboardContextObject';
import { useMetricsReadiness } from '../../../hooks/useMetricsReadiness';
import { buildHMFactTables, storeHMInterviews, type HMFactInterviews } from '../../../services/hmFactTables';
import { buildHMReqRollups, buildHMRollups } from '../../../services/hmMetricsEngine';
import { interviewRowsKey } from '../../../services/dataVersion';
import { DEFAULT_HM_RULES } from '../../../config/hmRules';
import type { HMFactTables, HMRollup } from '../../../types/hmTypes';
import type { Candidate } from '../../../types/entities';
import type { HiringManagerFriction } from '../../../types/metrics';
import { frictionOutsideLock, reqsManagedBy, reqsWithCreditedCandidates, waitingScopeReqs } from './hmPageScope';

export interface HmWaiting {
  /** Their rollup; null while it is built, or when no role in scope lists them as its hiring manager. */
  rollup: HMRollup | null;
  /** False until the tables are built (the digest has landed). */
  ready: boolean;
  /** How many roles in scope list them as the hiring manager: 0 says why there is no rollup. */
  scopeRoleCount: number;
  /** Their HM friction row, or null: none measured, or (see frictionHidden) not shown. */
  friction: HiringManagerFriction | null;
  /** A locked member with a measured role outside the lock: the friction readings are not shown. */
  frictionHidden: boolean;
  /** The metrics run has not answered yet: a missing friction row is not yet a fact. */
  frictionMeasuring: boolean;
  /** Every loaded application on any of their roles, by id: what the drawers read. */
  candidateById: Map<string, Candidate>;
  /** The page's clock: the last import, else now. */
  asOfDate: Date;
}

export function useHmWaiting(hmId: string): HmWaiting {
  const { state, bookedKits, hiringDataStore } = useDashboard();
  const lock = useMemberAccess()?.lockedFilters ?? null;
  const { dataStore, filters } = state;
  const { candidates, requisitions, users, events, config } = dataStore;

  const lastImportAt = dataStore.lastImportAt;
  const asOfDate = useMemo(() => (lastImportAt ? new Date(lastImportAt) : new Date()), [lastImportAt]);
  const stageMapping = useMemo(() => config?.stageMapping || { mappings: [], unmappedStages: [] }, [config?.stageMapping]);

  // Their roles where they are the listed hiring manager, before any filter,
  // and the candidates on them: every later pass reads these, never the store.
  const primary = useMemo(() => requisitions.filter(req => req.hiring_manager_id === hmId), [requisitions, hmId]);
  const primaryIds = useMemo(() => new Set(primary.map(req => req.req_id)), [primary]);
  const primaryCandidates = useMemo(() => candidates.filter(c => primaryIds.has(c.req_id)), [candidates, primaryIds]);

  const credited = useMemo(
    () => reqsWithCreditedCandidates(primaryCandidates, primary, filters?.recruiterIds),
    [primaryCandidates, primary, filters?.recruiterIds],
  );
  const scopeReqs = useMemo(
    () => waitingScopeReqs(primary, hmId, filters, credited, lock),
    [primary, hmId, filters, credited, lock],
  );
  const scopeIds = useMemo(() => new Set(scopeReqs.map(req => req.req_id)), [scopeReqs]);
  const scopeCandidates = useMemo(() => primaryCandidates.filter(c => scopeIds.has(c.req_id)), [primaryCandidates, scopeIds]);
  // Every event of their roles, whatever its date: stage entry and the scorecard match read these.
  const scopeEvents = useMemo(() => events.filter(e => scopeIds.has(e.req_id)), [events, scopeIds]);
  const dateRange = filters?.dateRange;
  // Latency is measured inside the range.
  const windowedEvents = useMemo(() => {
    if (!dateRange) return scopeEvents;
    const { startDate, endDate } = dateRange;
    return scopeEvents.filter(e => {
      const at = new Date(e.event_at);
      return at >= startDate && at <= endDate;
    });
  }, [scopeEvents, dateRange]);

  // The tab's digest rules, word for word (HiringManagersTabV2).
  const workerDigest = state.ccWorkerData?.hmInterviews;
  const workerDigestKey = state.ccWorkerData?.hmInterviewsKey;
  const workerDigestUntil = state.ccWorkerData?.hmInterviewsUntil;
  const workerCCDone = state.workerCCDone;
  const runInFlight = Boolean(state.isLoading) || Boolean(state.refreshing);
  const sources = filters?.sources;
  const rowsKey = useMemo(
    () => interviewRowsKey({ dataVersion: dataStore.dataVersion, lastImportAt: dataStore.lastImportAt, config }, sources),
    [dataStore.dataVersion, dataStore.lastImportAt, config, sources],
  );
  const digestForRows = !!workerDigest && workerDigestKey === rowsKey;
  const digestCurrent = workerDigestUntil === null || (typeof workerDigestUntil === 'number' && asOfDate.getTime() < workerDigestUntil);
  const digestCovers = digestForRows && digestCurrent;
  const shownRollupRef = useRef<{ rollup: HMRollup | null } | null>(null);
  const awaitingDigest = !!workerDigest && !digestForRows && (runInFlight || shownRollupRef.current !== null);

  // No digest coming: their rows only, before the source filter, as the tab classifies the store.
  const hiringEvents = hiringDataStore?.events ?? events;
  const hiringCandidates = hiringDataStore?.candidates ?? candidates;
  const countScorecardOnly = config.countScorecardOnlyInterviews;
  const timezone = config.timezone;
  const interviewSteps = config.interviewSteps;
  const interviewRules = useMemo((): HMFactInterviews | null => {
    // The mapping crosses beside the digest: ignored steps owe no scorecard.
    if (digestCovers) return { digest: workerDigest!, rules: { interviewSteps } };
    if (awaitingDigest) return null;
    if (process.env.NODE_ENV === 'production' && !workerCCDone) return null;
    const theirs = {
      events: hiringEvents.filter(e => scopeIds.has(e.req_id)),
      candidates: hiringCandidates.filter(c => scopeIds.has(c.req_id)),
    };
    return storeHMInterviews(theirs, { countScorecardOnlyInterviews: countScorecardOnly, timezone, interviewSteps }, bookedKits, asOfDate);
  }, [digestCovers, workerDigest, awaitingDigest, workerCCDone, hiringEvents, hiringCandidates, scopeIds, countScorecardOnly, timezone, interviewSteps, bookedKits, asOfDate]);

  const tables: HMFactTables | null = useMemo(() => {
    if (!interviewRules) return null;
    return buildHMFactTables(scopeReqs, scopeCandidates, windowedEvents, users, stageMapping, asOfDate, scopeEvents, scopeEvents, interviewRules);
  }, [scopeReqs, scopeCandidates, windowedEvents, users, stageMapping, asOfDate, scopeEvents, interviewRules]);

  const built = useMemo(() => {
    if (!tables) return null;
    const reqRollups = buildHMReqRollups(tables, users, DEFAULT_HM_RULES);
    return { rollup: buildHMRollups(tables, users, reqRollups, DEFAULT_HM_RULES).find(r => r.hmUserId === hmId) ?? null };
  }, [tables, users, hmId]);
  useEffect(() => {
    if (built) shownRollupRef.current = built;
  }, [built]);
  const shown = built ?? (awaitingDigest ? shownRollupRef.current : null);

  const frictionHidden = useMemo(() => frictionOutsideLock(requisitions, hmId, dateRange, lock), [requisitions, hmId, dateRange, lock]);
  const { ready: metricsReady } = useMetricsReadiness(state);
  const friction = useMemo(
    () => (frictionHidden ? null : state.hmFriction?.find(f => f.hmId === hmId) ?? null),
    [frictionHidden, state.hmFriction, hmId],
  );

  // Any of their roles, any manager on it: pending actions and friction waits are all on these.
  const managedIds = useMemo(() => new Set(reqsManagedBy(requisitions, hmId).map(req => req.req_id)), [requisitions, hmId]);
  const candidateById = useMemo(
    () => new Map(candidates.filter(c => managedIds.has(c.req_id)).map(c => [c.candidate_id, c])),
    [candidates, managedIds],
  );

  return { rollup: shown?.rollup ?? null, ready: shown !== null, scopeRoleCount: scopeReqs.length, friction, frictionHidden, frictionMeasuring: !metricsReady, candidateById, asOfDate };
}
