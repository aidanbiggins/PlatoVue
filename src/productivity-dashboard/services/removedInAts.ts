/**
 * Applications deleted in the ATS.
 *
 * Greenhouse has no deletion feed, so greenhouse-backfill sweeps once a day:
 * it lists every application id Greenhouse still has and marks each PlatoVue
 * application Greenhouse answers 404 for with `removed_in_ats_at` (migration
 * 097, supabase/functions/_shared/greenhousePresence.ts). The mark is soft;
 * the row stays in the table and a later sweep clears it if the application
 * comes back.
 *
 * A removed application is no application at all: not a candidate, not an
 * offer, not an interview, not a hire. It leaves the store once, at the data
 * boundary in the dashboard provider (before review queues and the source
 * filter), with every event of its own, so no report, worker, drawer or
 * share counts it.
 */

import type { Candidate, Event } from '../types/entities';
import type { SnapshotEvent } from '../types/snapshotTypes';

/** The rows a removed application is dropped from. */
export interface RemovedInAtsRows {
  candidates: Candidate[];
  events: Event[];
  snapshotEvents?: SnapshotEvent[];
}

/** True when a presence sweep found this application deleted in the ATS. */
export function isRemovedInAts(candidate: Pick<Candidate, 'removed_in_ats_at'>): boolean {
  return candidate.removed_in_ats_at != null;
}

/**
 * The store without applications removed in the ATS and without any event of
 * theirs. Requisitions, users and config are untouched.
 *
 * Nothing removed: the same object comes back, and an array with nothing
 * dropped keeps its identity, so whatever is keyed on it (the metrics
 * Worker's retained rows, memoised indexes) is not rebuilt.
 */
export function withoutRemovedApplications<T extends RemovedInAtsRows>(store: T): T {
  let removed: Set<string> | null = null;
  for (const c of store.candidates) {
    if (isRemovedInAts(c)) (removed ??= new Set()).add(c.candidate_id);
  }
  if (!removed) return store;
  const gone = removed;
  // A CSV can reuse an id across requisitions; an id is dropped only when no
  // application kept under it remains.
  const candidates = store.candidates.filter(c => !isRemovedInAts(c));
  for (const c of candidates) gone.delete(c.candidate_id);
  const onRemoved = (e: { candidate_id: string | null }) => e.candidate_id != null && gone.has(e.candidate_id);
  const events = gone.size > 0 && store.events.some(onRemoved) ? store.events.filter(e => !onRemoved(e)) : store.events;
  const snapshotEvents = gone.size > 0 && store.snapshotEvents?.some(onRemoved) ? store.snapshotEvents.filter(e => !onRemoved(e)) : store.snapshotEvents;
  return { ...store, candidates, events, ...(store.snapshotEvents ? { snapshotEvents } : {}) };
}
