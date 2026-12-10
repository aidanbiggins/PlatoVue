import type { MetricFilters } from '../types';
import { applyFiltersToSearch, readFiltersFromSearch } from './urlState';

const dimensions = ['recruiterIds', 'functions', 'businessUnits', 'costCenters', 'jobFamilies', 'levels', 'regions', 'locationTypes', 'hiringManagerIds'] as const;

export function readOpenReqSharedFilters(search: string, orgId: string | undefined): Partial<MetricFilters> | null {
  const params = new URLSearchParams(search);
  if (params.get('reqView') !== '1' || !orgId || params.get('workspace') !== orgId) return null;
  const parsed = readFiltersFromSearch(search);
  return Object.fromEntries(dimensions.map(key => [key, parsed[key] || []]));
}

export function openReqDimensionsEqual(current: MetricFilters, incoming: Partial<MetricFilters>): boolean {
  return dimensions.every(key => JSON.stringify(current[key] || []) === JSON.stringify(incoming[key] || []));
}

export function createOpenReqViewSearch(search: string, filters: MetricFilters, orgId: string): string {
  if (!orgId) throw new Error('Choose a workspace before sharing this view.');
  const original = new URLSearchParams(search);
  const scope = new URLSearchParams();
  for (const key of ['orgRoot', 'orgDepth', 'reqSearch', 'paused', 'view', 'sort', 'pipeline', 'group', 'reviewQueues']) {
    const value = original.get(key);
    if (value !== null) scope.set(key, value);
  }
  const params = new URLSearchParams(applyFiltersToSearch(scope.toString(), filters));
  params.set('reqView', '1');
  params.set('workspace', orgId);
  return params.toString();
}
