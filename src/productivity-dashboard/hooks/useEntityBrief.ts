// "What to do" for one thing: a role, a recruiter, a hiring manager, a set of
// roles, or the whole workspace. One engine for every page of one thing and
// for the phone: the Open Req build (its own worker in production, as Open
// Req Status runs it), narrowed to the scope, then services/phoneBriefService
// over the rows left (close to offer, stuck after a yes, waiting with whose
// move it is, parked, people and roles, by the rules that service states).
//
// Scope and the master filters: every scope reads the master dimension
// filters except the dimension it names itself.
// - all: every open role in the master filters.
// - recruiter: the roles they own (the requisition's recruiter), in the
//   master filters other than Recruiters.
// - hm: the roles where they are a hiring manager (a role can have several,
//   row.managerIds, which the Hiring managers filter matches on too), in the
//   master filters other than Hiring managers.
// - role: that one role, found in the whole inventory as the role page does.
// - reqs: exactly those roles, as the caller already scoped them.
// A member's locked filters always apply on top, whatever the scope: a scope
// that sets a dimension aside never sets aside what an admin fixed (the
// source lock is applied where the store is loaded). The page still says
// "You don't have access" itself; this keeps a page that forgets from
// showing a locked member anything outside their lock.
//
// A page that already holds the build (the role page) passes it in, and the
// hook's own build then runs over no rows: the inventory is never built twice.
// A page that builds over its own row store (Leader View, whose pack is built
// over the store without review queues) passes that store, so both builds
// send the worker the same rows and neither knocks the other out.
//
// Scorecards owed come from the follow-ups' list on every requisition
// (owedRowsAllReqs), before the master filters cut the reqs, and the brief
// keeps only those on the scope's roles: a filter the scope sets aside never
// hides a card owed on its roles, and the lock holds through the rows.

import { useMemo } from 'react';
import { useDashboard } from './useDashboardContext';
import { useMemberAccess } from './dashboardContextObject';
import { useAssessmentClock } from './useAssessmentClock';
import { useOpenReqStatusBuild } from './useOpenReqBuild';
import { rowsScopeKey } from '../services/sourceFilter';
import { useMetricsReadiness } from './useMetricsReadiness';
import { matchesOpenReqDimensions } from '../services/openReqPresentation';
import { applyFilterLock } from '../services/memberAccessService';
import { hasLockedFilters, type LockedFilters } from '../services/memberAccessRules';
import { buildPhoneBrief, type PhoneBrief } from '../services/phoneBriefService';
import type { OpenReqRows, OpenReqStatusBuild } from '../services/openReqBuild';
import type { OpenReqRow } from '../services/openReqStatusService';
import type { MetricFilters } from '../types/metrics';
import type { DashboardState } from '../types';
import { productivityReportOf } from '../types/recruiterProductivityTypes';

export type EntityScope =
  | { kind: 'role'; reqId: string }
  | { kind: 'recruiter'; id: string }
  | { kind: 'hm'; id: string }
  | { kind: 'reqs'; reqIds: string[] }
  | { kind: 'all' };

/** A build a page already holds, as useOpenReqStatusBuild returns it. */
export interface HeldOpenReqBuild {
  build: OpenReqStatusBuild | null;
  cutoff: Date;
}

export interface EntityBriefOptions {
  /** The page's own Open Req build: used as is, and no second build runs. */
  build?: HeldOpenReqBuild;
  /**
   * The row store to build over, when the page builds over its own (its
   * arrays, config and clock); omitted, the store Open Req Status reads.
   */
  store?: DashboardState['dataStore'];
}

export interface EntityBrief {
  /** Null until the Open Req build has answered. */
  brief: PhoneBrief | null;
  /** The in-scope Open Req rows (review queues and paused roles included; the brief leaves them out where it should). */
  rows: OpenReqRow[] | null;
  build: OpenReqStatusBuild | null;
  /** The clock the build used. */
  cutoff: Date;
  /** True once the metrics worker has answered, so "no scorecards owed" is a claim the data can make. */
  scorecardsReady: boolean;
  /**
   * True once no more owed scorecards are coming for this brief: a list is in,
   * or the metrics pass has finished without one (an org with no productivity
   * report). A page that must not grow after it paints waits for this.
   */
  scorecardsSettled: boolean;
}

const NO_ROWS: OpenReqRows = { requisitions: [], candidates: [], events: [], users: [] };
const ALL_TIME: MetricFilters = { dateRange: { startDate: new Date(0), endDate: new Date(8.64e15) }, useWeighted: false, normalizeByLoad: false };

/** One string per scope, the same for the same scope however it was written (the ids of `reqs` in any order). */
export function entityScopeKey(scope: EntityScope): string {
  switch (scope.kind) {
    case 'role': return JSON.stringify({ kind: 'role', reqId: scope.reqId });
    case 'recruiter': return JSON.stringify({ kind: 'recruiter', id: scope.id });
    case 'hm': return JSON.stringify({ kind: 'hm', id: scope.id });
    case 'reqs': return JSON.stringify({ kind: 'reqs', reqIds: [...new Set(scope.reqIds)].sort() });
    default: return JSON.stringify({ kind: 'all' });
  }
}

/**
 * The inventory rows a scope covers, under the master filters as the scope
 * reads them, and always inside the member's locked filters (see the header).
 */
export function scopeEntityRows(inventory: OpenReqRow[], filters: MetricFilters, scope: EntityScope, lock?: LockedFilters | null): OpenReqRow[] {
  const scoped = scopeRows(inventory, filters, scope);
  if (!hasLockedFilters(lock)) return scoped;
  const locked = applyFilterLock(ALL_TIME, lock);
  return scoped.filter(row => matchesOpenReqDimensions(row, locked));
}

function scopeRows(inventory: OpenReqRow[], filters: MetricFilters, scope: EntityScope): OpenReqRow[] {
  switch (scope.kind) {
    case 'role':
      return inventory.filter(row => row.req.req_id === scope.reqId);
    case 'recruiter': {
      const others: MetricFilters = { ...filters, recruiterIds: undefined };
      return inventory.filter(row => row.req.recruiter_id === scope.id && matchesOpenReqDimensions(row, others));
    }
    case 'hm': {
      const others: MetricFilters = { ...filters, hiringManagerIds: undefined };
      return inventory.filter(row => row.managerIds.includes(scope.id) && matchesOpenReqDimensions(row, others));
    }
    case 'reqs': {
      const ids = new Set(scope.reqIds);
      return inventory.filter(row => ids.has(row.req.req_id));
    }
    default:
      return inventory.filter(row => matchesOpenReqDimensions(row, filters));
  }
}

export function useEntityBrief(scope: EntityScope, opts: EntityBriefOptions = {}): EntityBrief {
  const { state, storeWithReviewQueues } = useDashboard();
  // The caller's store, else the one Open Req Status reads: review queues kept, the source filter applied.
  const store = opts.store ?? storeWithReviewQueues ?? state.dataStore;
  const { filters } = state;
  const held = opts.build;

  const clock = useAssessmentClock(store.lastImportAt);
  const own = useOpenReqStatusBuild(held ? NO_ROWS : store, store.config, clock, rowsScopeKey(filters, state.datasetEpoch));
  const build = held ? held.build : own.build;
  const cutoff = held ? held.cutoff : own.cutoff;

  // Callers write the scope inline; the key keeps the work below to real changes.
  const key = entityScopeKey(scope);
  const stableScope = useMemo(() => JSON.parse(key) as EntityScope, [key]);
  const lock = useMemberAccess()?.lockedFilters ?? null;
  const rows = useMemo(() => (build ? scopeEntityRows(build.inventory, filters, stableScope, lock) : null), [build, filters, stableScope, lock]);

  // The follow-ups come from the metrics worker, or the main-thread run when
  // there is no worker; a report stored before owedRowsAllReqs has only the filtered list.
  const scorecards = productivityReportOf(state)?.followUps?.scorecards;
  const owed = scorecards?.owedRowsAllReqs ?? scorecards?.owedRows ?? null;
  const readiness = useMetricsReadiness(state);
  const brief = useMemo(() => (build && rows ? buildPhoneBrief({
    rows, evidenceFor: build.pipelineEvidence, config: store.config, requisitions: store.requisitions, users: store.users, owedScorecards: owed,
  }) : null), [build, rows, store.config, store.requisitions, store.users, owed]);

  return { brief, rows, build, cutoff, scorecardsReady: readiness.ready && owed !== null, scorecardsSettled: owed !== null || readiness.ready };
}
