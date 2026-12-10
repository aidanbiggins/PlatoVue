// Shared filter utilities for contextual filtering across tabs
// Provides helpers to check filter matches and styling for greyed-out items

import { Requisition, Candidate, User } from '../types/entities';
import { MetricFilters, matchesDimensionFilter, UNSPECIFIED_FILTER_VALUE } from '../types';
import { candidateMatchesSources } from './sourceFilter';
import { openReqManagerIds } from './openReqStatusService';

/**
 * Check if a requisition matches the current filters
 */
export function reqMatchesFilters(
  req: Requisition,
  filters: MetricFilters
): boolean {
  // Check recruiter filter
  if (filters.recruiterIds && filters.recruiterIds.length > 0) {
    if (!req.recruiter_id || !filters.recruiterIds.includes(req.recruiter_id)) {
      return false;
    }
  }

  // Check hiring manager filter
  if (filters.hiringManagerIds && filters.hiringManagerIds.length > 0) {
    if (!openReqManagerIds(req).ids.some(managerId => filters.hiringManagerIds!.includes(managerId))) {
      return false;
    }
  }

  // Check function filter
  if (!matchesDimensionFilter(req.function as string | null, filters.functions)) {
    return false;
  }

  // Check business unit filter
  if (!matchesDimensionFilter(req.business_unit, filters.businessUnits)) {
    return false;
  }
  if (!matchesDimensionFilter(req.cost_center ?? null, filters.costCenters)) {
    return false;
  }

  // Check job family filter
  if (!matchesDimensionFilter(req.job_family, filters.jobFamilies)) {
    return false;
  }

  // Check level filter
  if (!matchesDimensionFilter(req.level, filters.levels)) {
    return false;
  }

  // Check region filter
  if (!matchesDimensionFilter(req.location_region, filters.regions)) {
    return false;
  }

  if (filters.locationTypes?.length && !filters.locationTypes.includes(req.location_type ?? '')) return false;

  return true;
}

/**
 * Check if a requisition matches filters by req_id lookup
 */
export function reqIdMatchesFilters(
  reqId: string,
  requisitions: Requisition[],
  filters: MetricFilters
): boolean {
  const req = requisitions.find(r => r.req_id === reqId);
  if (!req) return false;
  return reqMatchesFilters(req, filters);
}

/**
 * Check if a candidate matches filters (via their requisition)
 */
export function candidateMatchesFilters(
  candidate: Candidate,
  requisitions: Requisition[],
  filters: MetricFilters
): boolean {
  if (!candidateMatchesSources(candidate, filters.sources)) return false;
  return reqIdMatchesFilters(candidate.req_id, requisitions, filters);
}

/**
 * Check if a hiring manager matches filters
 */
export function hmMatchesFilters(
  hmUserId: string,
  filters: MetricFilters
): boolean {
  if (filters.hiringManagerIds && filters.hiringManagerIds.length > 0) {
    return filters.hiringManagerIds.includes(hmUserId);
  }
  return true;
}

/**
 * Check if a recruiter matches filters
 */
export function recruiterMatchesFilters(
  recruiterId: string,
  filters: MetricFilters
): boolean {
  if (filters.recruiterIds && filters.recruiterIds.length > 0) {
    return filters.recruiterIds.includes(recruiterId);
  }
  return true;
}

/**
 * Check if any dimensional filters are active (excluding date range)
 */
export function hasActiveDimensionalFilters(filters: MetricFilters): boolean {
  return Boolean(
    (filters.recruiterIds && filters.recruiterIds.length > 0) ||
    (filters.hiringManagerIds && filters.hiringManagerIds.length > 0) ||
    (filters.functions && filters.functions.length > 0) ||
    (filters.businessUnits && filters.businessUnits.length > 0) ||
    (filters.jobFamilies && filters.jobFamilies.length > 0) ||
    (filters.levels && filters.levels.length > 0) ||
    (filters.regions && filters.regions.length > 0) ||
    (filters.sources && filters.sources.length > 0)
  );
}

/**
 * Get a description of active filters for display
 */
export function getActiveFilterDescription(filters: MetricFilters): string {
  const parts: string[] = [];

  if (filters.recruiterIds && filters.recruiterIds.length > 0) {
    parts.push(`${filters.recruiterIds.length} recruiter${filters.recruiterIds.length > 1 ? 's' : ''}`);
  }
  if (filters.hiringManagerIds && filters.hiringManagerIds.length > 0) {
    parts.push(`${filters.hiringManagerIds.length} HM${filters.hiringManagerIds.length > 1 ? 's' : ''}`);
  }
  if (filters.functions && filters.functions.length > 0) {
    parts.push(`${filters.functions.length} function${filters.functions.length > 1 ? 's' : ''}`);
  }
  if (filters.businessUnits && filters.businessUnits.length > 0) {
    parts.push(`${filters.businessUnits.length} business unit${filters.businessUnits.length > 1 ? 's' : ''}`);
  }
  if (filters.jobFamilies && filters.jobFamilies.length > 0) {
    parts.push(`${filters.jobFamilies.length} job family`);
  }
  if (filters.levels && filters.levels.length > 0) {
    parts.push(`${filters.levels.length} level${filters.levels.length > 1 ? 's' : ''}`);
  }
  if (filters.regions && filters.regions.length > 0) {
    parts.push(`${filters.regions.length} region${filters.regions.length > 1 ? 's' : ''}`);
  }

  return parts.length > 0 ? `Filtered by: ${parts.join(', ')}` : '';
}

/**
 * One-line scope description for a report header, e.g.
 * "HM Tilda Pham · Business unit ALPHA · 90d".
 *
 * Unlike getActiveFilterDescription (which counts selections for a chip row)
 * this names what was selected, because a reader of an exported brief has no
 * filter bar to look at. People are named only when one or two are selected —
 * beyond that the names stop being information — and every name is returned
 * in `personNames` so privacy mode can mask them.
 */
export function getScopeDescription(
  filters: MetricFilters,
  users: User[] = []
): { label: string; personNames: string[]; filtered: boolean } {
  const nameById = new Map(users.map(u => [u.user_id, u.name]));
  const parts: string[] = [];
  const personNames: string[] = [];

  const namePeople = (ids: string[], singular: string, plural: string) => {
    if (ids.length === 0) return;
    if (ids.length <= 2) {
      const names = ids.map(id => nameById.get(id) || id);
      personNames.push(...names);
      parts.push(`${ids.length === 1 ? singular : plural} ${names.join(' and ')}`);
    } else {
      parts.push(`${ids.length} ${plural.toLowerCase()}`);
    }
  };

  const nameValues = (values: string[], singular: string, plural: string) => {
    if (values.length === 0) return;
    const labels = values.map(v => (v === UNSPECIFIED_FILTER_VALUE ? 'Unspecified' : v));
    if (labels.length <= 2) {
      parts.push(`${labels.length === 1 ? singular : plural} ${labels.join(' and ')}`);
    } else {
      parts.push(`${labels.length} ${plural.toLowerCase()}`);
    }
  };

  namePeople(filters.hiringManagerIds ?? [], 'HM', 'HMs');
  namePeople(filters.recruiterIds ?? [], 'Recruiter', 'Recruiters');
  nameValues(filters.functions ?? [], 'Function', 'Functions');
  nameValues(filters.businessUnits ?? [], 'Business unit', 'Business units');
  nameValues(filters.jobFamilies ?? [], 'Job family', 'Job families');
  nameValues(filters.levels ?? [], 'Level', 'Levels');
  nameValues(filters.regions ?? [], 'Region', 'Regions');

  const filtered = parts.length > 0;

  // The date window is always part of the scope: every rate and count in a
  // brief is bounded by it, filtered or not.
  const days = windowDays(filters);
  if (days !== null) parts.push(`${days}d`);

  return { label: parts.join(' · '), personNames, filtered };
}

/** Length of the filter window in days, or null when the range is unusable. */
function windowDays(filters: MetricFilters): number | null {
  const start = filters.dateRange?.startDate;
  const end = filters.dateRange?.endDate;
  if (!(start instanceof Date) || !(end instanceof Date)) return null;
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return null;
  const days = Math.round((end.getTime() - start.getTime()) / 86_400_000);
  return days > 0 ? days : null;
}

// ===== STYLING CONSTANTS =====

/**
 * Styles for greyed-out items that don't match filters
 */
export const GREYED_OUT_STYLES = {
  opacity: 0.4,
  transition: 'opacity 0.2s ease',
  color: 'rgba(100, 116, 139, 0.8)',
  badgeBackground: 'rgba(100, 116, 139, 0.2)',
  badgeColor: 'rgba(100, 116, 139, 0.6)',
  indicatorColor: 'rgba(100, 116, 139, 0.5)',
};

/**
 * Get opacity style based on filter match
 */
export function getFilterOpacity(matchesFilter: boolean, hasActiveFilters: boolean): number {
  if (!hasActiveFilters) return 1;
  return matchesFilter ? 1 : GREYED_OUT_STYLES.opacity;
}
