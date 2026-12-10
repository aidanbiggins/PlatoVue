/**
 * The Command Center's view of the master filters, as pure functions, so the
 * page (useCommandCenterData) and the metrics Worker narrow rows the same
 * way. The Worker measures the hiring runway for a filtered view with them,
 * so the page never classifies the whole store's interviews on the main
 * thread (feedback_main_thread_budget).
 *
 *   reqs      every dimension filter (function, BU, cost center, job family,
 *             level, region, location type, hiring manager), then the recruiter filter on
 *             the req's owner
 *   candidates on a req inside the dimension filters, credited (per
 *             application, getCandidateRecruiterId) to a selected recruiter
 */

import { matchesDimensionFilter, type MetricFilters } from '../types/metrics';
import type { Candidate, Requisition } from '../types/entities';
import { getCandidateRecruiterId } from './enrichment/selectors';
import { openReqManagerIds } from './openReqStatusService';

export type CommandCenterScopeFilters = Pick<MetricFilters,
  'functions' | 'businessUnits' | 'costCenters' | 'jobFamilies' | 'levels' | 'regions' | 'locationTypes' | 'hiringManagerIds' | 'recruiterIds'>;

const some = (xs: readonly unknown[] | undefined | null): boolean => !!xs && xs.length > 0;

/** Requisitions inside every dimension filter, before the recruiter one. */
export function reqsInDimensionScope(reqs: Requisition[], filters: CommandCenterScopeFilters): Requisition[] {
  let out = reqs;
  if (some(filters.functions)) out = out.filter(r => matchesDimensionFilter(r.function as string | null, filters.functions));
  if (some(filters.businessUnits)) out = out.filter(r => matchesDimensionFilter(r.business_unit, filters.businessUnits));
  if (some(filters.costCenters)) out = out.filter(r => matchesDimensionFilter(r.cost_center ?? null, filters.costCenters));
  if (some(filters.jobFamilies)) out = out.filter(r => matchesDimensionFilter(r.job_family, filters.jobFamilies));
  if (some(filters.levels)) out = out.filter(r => matchesDimensionFilter(r.level, filters.levels));
  if (some(filters.regions)) out = out.filter(r => matchesDimensionFilter(r.location_region, filters.regions));
  // The rule the metrics engine and Open req status read (metricsEngine reqMatchesMetricFilters).
  if (some(filters.locationTypes)) out = out.filter(r => filters.locationTypes!.includes(r.location_type ?? ''));
  if (some(filters.hiringManagerIds)) out = out.filter(r => openReqManagerIds(r).ids.some(id => filters.hiringManagerIds!.includes(id)));
  return out;
}

/** The dimension-scoped requisitions owned by a selected recruiter (all of them with no recruiter filter). */
export function reqsOwnedBySelected(reqs: Requisition[], recruiterIds: readonly string[] | undefined): Requisition[] {
  if (!recruiterIds || recruiterIds.length === 0) return reqs;
  return reqs.filter(r => r.recruiter_id && recruiterIds.includes(r.recruiter_id));
}

/** Candidates on a dimension-scoped req, credited to a selected recruiter when the recruiter filter is set. */
export function candidatesInScope(list: Candidate[], scopeReqById: ReadonlyMap<string, Requisition>, recruiterIds: readonly string[] | undefined): Candidate[] {
  const byRecruiter = recruiterIds && recruiterIds.length > 0 ? new Set(recruiterIds) : null;
  const out: Candidate[] = [];
  for (const c of list) {
    const req = scopeReqById.get(c.req_id);
    if (!req) continue;
    if (byRecruiter) {
      const creditedTo = getCandidateRecruiterId(c, req);
      if (!creditedTo || !byRecruiter.has(creditedTo)) continue;
    }
    out.push(c);
  }
  return out;
}

/**
 * The filters that narrow the Command Center's rows, as a key: equal keys
 * mean the same view. Null when none is set.
 */
export function commandCenterScopeKey(filters: CommandCenterScopeFilters | null | undefined): string | null {
  if (!filters) return null;
  const parts: string[] = [];
  const add = (tag: string, xs: readonly unknown[] | undefined | null) => {
    if (some(xs)) parts.push(`${tag}:${[...(xs as unknown[])].map(String).sort().join(',')}`);
  };
  add('f', filters.functions);
  add('b', filters.businessUnits);
  add('c', filters.costCenters);
  add('j', filters.jobFamilies);
  add('l', filters.levels);
  add('g', filters.regions);
  add('t', filters.locationTypes);
  add('h', filters.hiringManagerIds);
  add('r', filters.recruiterIds);
  return parts.length > 0 ? parts.join('|') : null;
}

/**
 * The Command Center's rows under the filters: the requisitions it counts and
 * the candidates it credits. Null when no filter narrows the requisitions,
 * so the unfiltered measurement stands.
 */
export function commandCenterScopedRows(
  requisitions: Requisition[],
  candidates: Candidate[],
  filters: CommandCenterScopeFilters | null | undefined,
): { requisitions: Requisition[]; candidates: Candidate[] } | null {
  if (!filters || commandCenterScopeKey(filters) === null) return null;
  const dimension = reqsInDimensionScope(requisitions, filters);
  const owned = reqsOwnedBySelected(dimension, filters.recruiterIds);
  if (owned.length === requisitions.length) return null;
  const byId = new Map(dimension.map(r => [r.req_id, r]));
  return { requisitions: owned, candidates: candidatesInScope(candidates, byId, filters.recruiterIds) };
}
