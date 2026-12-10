import type { OpenReqRow } from './openReqStatusService';
import { isOperationalSignal } from './openReqStatusService';
import type { MetricFilters } from '../types';
import { reqMatchesFilters } from './filterUtils';

export function matchesOpenReqDimensions(row: OpenReqRow, filters: MetricFilters): boolean {
  if (!reqMatchesFilters(row.req, { ...filters, hiringManagerIds: undefined })) return false;
  if (filters.hiringManagerIds?.length && !row.managerIds.some(id => filters.hiringManagerIds?.includes(id))) return false;
  return !filters.locationTypes?.length || filters.locationTypes.includes(row.req.location_type ?? '');
}

export type OpenReqView = 'all' | 'attention' | 'data' | 'paused';
/**
 * How the portfolio is ordered. `stage:<key>` puts the roles with the most
 * applications currently at that pipeline stage first ("everyone at Offer");
 * `starts` puts the roles with the most accepted offers still waiting for
 * their start date first.
 */
export type OpenReqSort = 'priority' | 'title' | 'openings' | 'activity' | 'starts' | `stage:${string}`;

export function openReqView(value: string | null): OpenReqView {
  return value === 'attention' || value === 'data' || value === 'paused' ? value : 'all';
}

export function openReqSort(value: string | null): OpenReqSort {
  if (value === 'title' || value === 'openings' || value === 'activity' || value === 'starts') return value;
  if (value && /^stage:[A-Za-z_]+$/.test(value)) return value as OpenReqSort;
  return 'priority';
}

/** The sorts that need a count from the pipeline evidence. */
/**
 * The sort choices where the column headers are not on screen (the cards
 * below xl, and a phone's View options): the headers' sorts, in words.
 */
export function openReqSortChoices(live: boolean, stages: ReadonlyArray<{ key: string | null; label: string }>): Array<{ value: string; label: string }> {
  return [
    { value: 'priority', label: 'Needs attention first' },
    { value: 'title', label: 'Role name' },
    { value: 'openings', label: 'Most openings' },
    ...(live ? [{ value: 'starts', label: 'Most pending starts' }] : []),
    { value: 'activity', label: 'Latest activity' },
    ...(live ? stages.filter(stage => stage.key && stage.key !== 'Other').map(stage => ({ value: `stage:${stage.key}`, label: `Most at ${stage.label}` })) : []),
  ];
}

export function isCountSort(sort: OpenReqSort): boolean {
  return sort === 'starts' || sort.startsWith('stage:');
}

export function hasOpenReqDataGaps(row: OpenReqRow): boolean {
  return row.signals.some(signal => !isOperationalSignal(signal));
}

export function selectOpenReqRows(
  rows: OpenReqRow[],
  view: OpenReqView,
  includePaused: boolean,
  sort: OpenReqSort,
  /** For stage and pending-start sorts: the count the portfolio shows for this row. */
  countFor?: (row: OpenReqRow, sort: OpenReqSort) => number,
): OpenReqRow[] {
  const priority: Record<OpenReqRow['condition'], number> = { 'Needs attention': 0, 'Unable to assess': 1, 'No detected issues': 2, Paused: 3 };
  return rows.filter(row => {
    if (view === 'paused') return row.condition === 'Paused';
    if (row.condition === 'Paused' && !includePaused) return false;
    return view === 'attention' ? row.condition === 'Needs attention' : view === 'data' ? hasOpenReqDataGaps(row) : true;
  }).sort((first, second) => {
    const order = sort === 'priority' ? priority[first.condition] - priority[second.condition]
      : sort === 'openings' ? (second.remaining ?? -1) - (first.remaining ?? -1)
      : sort === 'activity' ? (second.lastActivity?.at.getTime() ?? -1) - (first.lastActivity?.at.getTime() ?? -1)
      : isCountSort(sort) && countFor ? (countFor(second, sort) - countFor(first, sort)) || priority[first.condition] - priority[second.condition] : 0;
    return order || first.req.req_title.localeCompare(second.req.req_title, undefined, { numeric: true }) || first.req.req_id.localeCompare(second.req.req_id, undefined, { numeric: true });
  });
}

export function openReqPrimarySignal(row: OpenReqRow): string {
  if (row.condition === 'Paused') return 'Paused in the source system';
  return row.signals.find(isOperationalSignal)?.title
    || row.signals.find(signal => signal.id === 'capacity-unresolved' || signal.id === 'ownership-unverified')?.title
    || (row.signals.length ? 'Some checks need more source data' : 'No issues found in the available checks');
}
