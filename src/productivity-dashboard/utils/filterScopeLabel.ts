import { UNSPECIFIED_FILTER_LABEL, UNSPECIFIED_FILTER_VALUE } from '../types/metrics';
import type { MetricFilters } from '../types/metrics';
import type { User } from '../types/entities';

const dimension = (value: string) => (value === UNSPECIFIED_FILTER_VALUE ? UNSPECIFIED_FILTER_LABEL : value);

/**
 * What the master filters narrow the numbers to, in the filter bar's own chip
 * words, for a panel title ("Hires · Odile Whitfield & team"). Null when nothing
 * narrows them. One or two filters are named; more name the first and count
 * the rest, so the title stays one line.
 */
export function filterScopeLabel(
  filters: Pick<MetricFilters, 'recruiterIds' | 'functions' | 'businessUnits' | 'sources' | 'costCenters' | 'jobFamilies' | 'levels' | 'regions'>,
  users: Pick<User, 'user_id' | 'name'>[],
  hiringManagerSummary: string | null,
): string | null {
  const parts = [
    ...(hiringManagerSummary ? [hiringManagerSummary] : []),
    ...(filters.recruiterIds || []).map(id => users.find(u => u.user_id === id)?.name || id),
    ...(filters.functions || []).map(dimension),
    ...(filters.businessUnits || []).map(dimension),
    ...(filters.sources || []),
    ...(filters.costCenters || []).map(dimension),
    ...(filters.jobFamilies || []).map(dimension),
    ...(filters.levels || []).map(dimension),
    ...(filters.regions || []).map(dimension),
  ];
  if (parts.length === 0) return null;
  if (parts.length <= 2) return parts.join(' · ');
  return `${parts[0]} + ${parts.length - 1} more`;
}
