// URL State Serialization Utilities
// Enables shareable URLs with filter and tab state

import { endOfDay, format, parseISO, isValid, startOfDay } from 'date-fns';
import { MetricFilters } from '../types';

// Valid tab names (matches TabType in ProductivityDashboard)
export const VALID_TABS = [
  'overview',
  'recruiter',
  'activity',
  'hm-friction',
  'quality',
  'source-mix',
  'hiring-managers',
  'velocity'
] as const;

export type TabSlug = typeof VALID_TABS[number];

// Map filter keys to shorter URL param names
const PARAM_MAP: Record<string, string> = {
  recruiterIds: 'recruiters',
  functions: 'functions',
  businessUnits: 'businessUnits',
  costCenters: 'costCenters',
  jobFamilies: 'jobFamilies',
  levels: 'levels',
  regions: 'regions',
  locationTypes: 'locations',
  hiringManagerIds: 'hms',
  sources: 'sources'
};

// Reverse mapping for parsing
const PARAM_MAP_REVERSE: Record<string, string> = Object.fromEntries(
  Object.entries(PARAM_MAP).map(([key, param]) => [param, key])
);

/**
 * Serialize filters and tab to URL search params
 */
export function filtersToSearchParams(
  filters: MetricFilters,
  tab: string
): URLSearchParams {
  const params = new URLSearchParams();

  // Tab (omit if overview/default)
  if (tab && tab !== 'overview') {
    params.set('tab', tab);
  }

  // Dates - always include for clarity
  if (filters.dateRange?.startDate) {
    params.set('start', format(filters.dateRange.startDate, 'yyyy-MM-dd'));
  }
  if (filters.dateRange?.endDate) {
    params.set('end', format(filters.dateRange.endDate, 'yyyy-MM-dd'));
  }

  // Array filters - one repeated parameter per value. Values are ATS
  // labels and can contain commas ("San Francisco, CA"); a comma-joined
  // list split "San Francisco, CA" into two filters on every refresh.
  for (const [filterKey, paramName] of Object.entries(PARAM_MAP)) {
    const value = filters[filterKey as keyof MetricFilters] as string[] | undefined;
    if (value?.length) {
      for (const v of value) params.append(paramName, v);
    }
  }

  // Boolean flags - only include if true
  if (filters.useWeighted) {
    params.set('weighted', '1');
  }
  if (filters.normalizeByLoad) {
    params.set('normalize', '1');
  }

  return params;
}

/**
 * Parse URL search params to partial filter state
 */
export function searchParamsToFilters(
  params: URLSearchParams
): Partial<MetricFilters> {
  const filters: Partial<MetricFilters> = {};

  // Dates
  const startStr = params.get('start');
  const endStr = params.get('end');

  if (startStr && endStr) {
    // A date in the address names a whole day: the range runs from the start
    // of the first to the end of the last, so a hire at 3 pm on the end day
    // is inside it (read as midnight, it fell outside).
    const startDate = startOfDay(parseISO(startStr));
    const endDate = endOfDay(parseISO(endStr));

    if (isValid(startDate) && isValid(endDate)) {
      filters.dateRange = { startDate, endDate };
    }
  }

  // Array filters: every repeated parameter is one value, taken whole. A
  // value is never split on commas — "San Francisco, CA" is one region.
  for (const [paramName, filterKey] of Object.entries(PARAM_MAP_REVERSE)) {
    const values = params.getAll(paramName).map(v => v.trim()).filter(Boolean);
    if (values.length > 0) {
      (filters as any)[filterKey] = Array.from(new Set(values));
    }
  }

  // Boolean flags
  if (params.get('weighted') === '1') {
    filters.useWeighted = true;
  }
  if (params.get('normalize') === '1') {
    filters.normalizeByLoad = true;
  }

  return filters;
}

/**
 * Get tab from URL params
 */
export function getTabFromParams(params: URLSearchParams): TabSlug | null {
  const tabSlug = params.get('tab');
  if (tabSlug && VALID_TABS.includes(tabSlug as TabSlug)) {
    return tabSlug as TabSlug;
  }
  return null; // Use default
}

/**
 * Check if URL has any filter/tab params
 */
export function hasUrlState(params: URLSearchParams): boolean {
  return params.has('tab') ||
         params.has('start') ||
         params.has('end') ||
         Array.from(params.keys()).some(k => Object.values(PARAM_MAP).includes(k));
}

// ===== V2 shell: filters live in the query string, routes in the path =====

/** Every query key the filter bar owns. Anything else in the URL is left alone. */
export const FILTER_PARAM_KEYS: readonly string[] = ['start', 'end', 'weighted', 'normalize', ...Object.values(PARAM_MAP)];

const DEFAULT_RANGE_DAYS = 90;
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * True when the range is the app's default (the last 90 days ending today).
 * The default is not written to the URL: a bookmark should keep meaning
 * "the last 90 days", not the 90 days that ended on the day it was saved.
 * A range the user chose is written, so a shared link shows the same window.
 */
export function isDefaultDateRange(range: MetricFilters['dateRange'] | undefined, now: Date = new Date()): boolean {
  if (!range?.startDate || !range?.endDate) return true;
  const sameDay = (a: Date, b: Date) => format(a, 'yyyy-MM-dd') === format(b, 'yyyy-MM-dd');
  if (!sameDay(range.endDate, now)) return false;
  const days = Math.round((range.endDate.getTime() - range.startDate.getTime()) / DAY_MS);
  return Math.abs(days - DEFAULT_RANGE_DAYS) <= 1;
}

/**
 * Write the filters into an existing query string, replacing only the
 * filter keys and keeping every other parameter (lens, id, token…).
 * Returns the new query string without the leading "?", possibly empty.
 */
export function applyFiltersToSearch(search: string, filters: MetricFilters, now: Date = new Date()): string {
  const next = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search);
  for (const key of FILTER_PARAM_KEYS) next.delete(key);
  const own = filtersToSearchParams(filters, '');
  own.delete('tab');
  if (isDefaultDateRange(filters.dateRange, now)) {
    own.delete('start');
    own.delete('end');
  }
  // Repeated keys (one per filter value) must all survive: append, never set.
  own.forEach((value, key) => next.append(key, value));
  return next.toString();
}

/** The filters a shared link carries; empty when it carries none. */
export function readFiltersFromSearch(search: string): Partial<MetricFilters> {
  return searchParamsToFilters(new URLSearchParams(search.startsWith('?') ? search.slice(1) : search));
}
