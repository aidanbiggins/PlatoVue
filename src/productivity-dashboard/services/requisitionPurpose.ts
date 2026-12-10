/**
 * Requisition purpose: a hiring role, or a talent pool / review queue.
 *
 * A review queue is a parallel requisition where candidates are placed for
 * someone to review (for example a "Director Review Pool": approval steps mapped to
 * Offer, with no offer extended). Hiring continues on the real requisition,
 * so a review queue is no hiring at all. The org marks one per requisition
 * (`config.requisitionPurposes`, from Open Req Status); never by title or by
 * unusual stages.
 *
 * The mark is applied once, at the data boundary (`withoutReviewQueues` in
 * the dashboard provider): every report, pack, worker and drill-down reads a
 * view without the queue's requisition, applications and events. Only the
 * screens that list and restore queues (Open Req Status) see them.
 */

import type { DashboardConfig } from '../types/config';
import type { Candidate, Event, Requisition } from '../types/entities';
import type { SnapshotEvent } from '../types/snapshotTypes';

export function isReviewQueue(reqId: string, config: DashboardConfig): boolean {
  return Object.prototype.hasOwnProperty.call(config.requisitionPurposes || {}, reqId) && config.requisitionPurposes?.[reqId] === 'review_queue';
}

export function hiringRequisitions(requisitions: Requisition[], config: DashboardConfig): Requisition[] {
  return requisitions.filter(req => !isReviewQueue(req.req_id, config));
}

/** The requisitions marked as review queues, sorted, so equal marks compare equal. */
export function reviewQueueIds(config: Pick<DashboardConfig, 'requisitionPurposes'> | null | undefined): string[] {
  const purposes = config?.requisitionPurposes;
  if (!purposes) return [];
  return Object.keys(purposes).filter(reqId => purposes[reqId] === 'review_queue').sort();
}

/** The rows a review queue is dropped from. */
export interface ReviewQueueRows {
  requisitions: Requisition[];
  candidates: Candidate[];
  events: Event[];
  snapshotEvents?: SnapshotEvent[];
}

/**
 * The store without the review-queue requisitions, every application on them
 * and every event on them (by requisition, or by a dropped application).
 * Users, config and the rest are untouched.
 *
 * Nothing marked, or nothing to drop: the same object comes back. An array
 * with nothing dropped keeps its identity, so whatever is keyed on it (the
 * metrics Worker's retained rows, memoised indexes) is not rebuilt.
 */
export function withoutReviewQueues<T extends ReviewQueueRows>(store: T, queueIds: readonly string[]): T {
  if (queueIds.length === 0) return store;
  const queues = new Set(queueIds);
  const requisitions = store.requisitions.some(req => queues.has(req.req_id))
    ? store.requisitions.filter(req => !queues.has(req.req_id))
    : store.requisitions;
  // An event is on a dropped application by its requisition; one with no
  // requisition of its own goes with its application, unless that id is also
  // an application kept on a hiring role (a CSV can reuse a person's id).
  const dropped = new Set<string>();
  const kept = new Set<string>();
  for (const c of store.candidates) (queues.has(c.req_id) ? dropped : kept).add(c.candidate_id);
  const candidates = dropped.size > 0 ? store.candidates.filter(c => !queues.has(c.req_id)) : store.candidates;
  kept.forEach(id => dropped.delete(id));
  const onQueue = (e: { req_id: string | null; candidate_id: string | null }) =>
    e.req_id ? queues.has(e.req_id) : (e.candidate_id != null && dropped.has(e.candidate_id));
  const events = store.events.some(onQueue) ? store.events.filter(e => !onQueue(e)) : store.events;
  const snapshotEvents = store.snapshotEvents?.some(onQueue) ? store.snapshotEvents.filter(e => !onQueue(e)) : store.snapshotEvents;
  if (requisitions === store.requisitions && candidates === store.candidates && events === store.events && snapshotEvents === store.snapshotEvents) {
    return store;
  }
  return { ...store, requisitions, candidates, events, ...(store.snapshotEvents ? { snapshotEvents } : {}) };
}
