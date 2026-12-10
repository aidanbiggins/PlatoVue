import { useRef } from 'react';
import type { MetricFilters } from '../types/metrics';
import { sameSelection } from '../utils/filterValues';

/**
 * The background-refresh rule for the on-demand reports (interviewer load,
 * sourcers, interview calendar). A Greenhouse sync swaps in newer rows every
 * 10 minutes; the report on screen stays there, with no "measuring" state,
 * until the one built on the newer rows is ready. It stays only while it
 * answers the same question: `view` lists what the screen asked for (filters,
 * settings) and the dataset epoch, which an import, a snapshot paint or a
 * reset moves and a sync does not. Any change there drops it, so old numbers
 * never sit under new filters or under another org.
 */
export function sameView(kept: readonly unknown[] | undefined, view: readonly unknown[]): boolean {
  return !!kept && kept.length === view.length && kept.every((value, i) => Object.is(value, view[i]));
}

/**
 * The filters to put in a view: the ones the kept report was asked for while
 * the selection is the same (utils/filterValues#sameSelection), so the date
 * range rolling to a new day refreshes the report behind the one on screen
 * instead of dropping it. Any other change hands back the new filters.
 */
export function useViewFilters(filters: MetricFilters | undefined): MetricFilters | undefined {
  const kept = useRef(filters);
  if (kept.current !== filters && !(kept.current && filters && sameSelection(kept.current, filters))) kept.current = filters;
  return kept.current;
}
