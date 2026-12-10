/**
 * The candidate-source master filter.
 *
 * Every other master filter is a requisition attribute, so the app filters
 * reqs and takes their candidates. Source is a candidate attribute: the
 * channel a person came through (Sourced, Referral, Applied (Career Site),
 * Agency, Internal, …). It is applied once, at the data boundary — the
 * dashboard hands every consumer a view of the store holding only the
 * candidates whose channel is selected, plus the events on them — so every
 * report, pack and drill-down agrees without each one re-implementing it.
 *
 * The channel is `getNormalizedSource`: enrichment's normalized category,
 * else the raw source, else "Unknown". Never guessed.
 */

import type { Candidate, Event } from '../types/entities';
import { getNormalizedSource } from './enrichment/selectors';

export interface SourceChannelOption {
  value: string;
  count: number;
}

/** The channel the filter reads for a candidate. */
export function sourceChannelOf(c: Candidate): string {
  return getNormalizedSource(c);
}

export function candidateMatchesSources(c: Candidate, sources: string[] | undefined): boolean {
  if (!sources || sources.length === 0) return true;
  return sources.includes(sourceChannelOf(c));
}

/** Channels present in the data, largest first. */
export function sourceChannelOptions(candidates: Candidate[]): SourceChannelOption[] {
  const counts = new Map<string, number>();
  for (const c of candidates) {
    const ch = sourceChannelOf(c);
    counts.set(ch, (counts.get(ch) ?? 0) + 1);
  }
  return Array.from(counts, ([value, count]) => ({ value, count }))
    .sort((a, b) => b.count - a.count || a.value.localeCompare(b.value));
}

/**
 * The store as the selected channels see it: candidates on those channels
 * and the events on them. Events with no candidate (req-level) stay.
 * Returns the same arrays when the filter is empty, so nothing recomputes.
 */
export function applySourceFilter<T extends { candidates: Candidate[]; events: Event[] }>(
  store: T,
  sources: string[] | undefined
): T {
  if (!sources || sources.length === 0) return store;
  const candidates = store.candidates.filter(c => candidateMatchesSources(c, sources));
  if (candidates.length === store.candidates.length) return store;
  const kept = new Set(candidates.map(c => c.candidate_id));
  const events = store.events.filter(e => !e.candidate_id || kept.has(e.candidate_id));
  return { ...store, candidates, events };
}

/**
 * What decides the rows a whole-dataset build reads, as a value: the dataset
 * (its epoch moves on an import, a snapshot paint or a reset, not on a sync)
 * and the source filter. Every other filter is applied to the build's
 * inventory by the page, so the same selection made again, or another
 * filter, is the same scope and the last build may stand in.
 */
export const rowsScopeKey = (filters: { sources?: string[] }, datasetEpoch: number): string =>
  JSON.stringify([datasetEpoch, [...(filters.sources ?? [])].sort()]);
