/**
 * Moves into Offer that were undone.
 *
 * Greenhouse keeps every stage an application was put in, so one dragged to
 * Offer and back again still "reached" Offer in its history. When it was
 * moved back to an earlier stage and no offer was ever sent, it did not reach
 * Offer (owner decision 2026-12-21, the Offers rule: an offer counts once
 * Greenhouse has its sent date). Its Offer moves lose their destination stage
 * here, once, at the data boundary (the dashboard provider, prepareOrgRows
 * and the live leader link), so every count, rate and wait agrees. The record
 * stays, marked, so the application's own timeline still shows the move.
 *
 * Greenhouse stage history only: a CSV may simply not carry offer dates, so
 * there a missing offer proves nothing.
 */

import type { Candidate, Event } from '../types/entities';
import { CanonicalStage, EventType } from '../types/entities';

const HISTORY_PREFIX = 'gh-history-';
const BEFORE_OFFER = new Set<string>([
  CanonicalStage.LEAD, CanonicalStage.APPLIED, CanonicalStage.SCREEN, CanonicalStage.HM_SCREEN, CanonicalStage.ONSITE, CanonicalStage.FINAL,
]);

/** The marked records and the stage each one named. Weak: a dropped dataset drops its marks. */
const UNDONE = new WeakSet<Event>();

const applicationKey = (row: { candidate_id: string; req_id: string }) => `${row.req_id}|${row.candidate_id}`;
const isStageHistory = (e: Event) => e.event_type === EventType.STAGE_CHANGE && !!e.to_stage && e.event_id.startsWith(HISTORY_PREFIX);
const offerSent = (c: Candidate) => !!(c.offer_extended_at || c.offer_accepted_at || c.offer_declined_at || c.hired_at);

/** True for a move into Offer that was undone, as withoutUndoneOffers marked it. */
export function isUndoneOffer(event: Event): boolean {
  return UNDONE.has(event);
}

/** The events with each undone Offer move naming its stage again: for the application's own timeline only. */
export function withUndoneOffersShown(events: readonly Event[]): Event[] {
  return events.map(event => {
    if (!UNDONE.has(event)) return event;
    const shown = { ...event, to_stage: CanonicalStage.OFFER };
    UNDONE.add(shown);
    return shown;
  });
}

/**
 * The store with undone moves into Offer left out of every stage count.
 * Nothing undone: the same object comes back, so whatever is keyed on its
 * arrays is not rebuilt.
 */
export function withoutUndoneOffers<T extends { candidates: Candidate[]; events: Event[] }>(store: T): T {
  const suspects = new Set<string>();
  for (const e of store.events) if (e.to_stage === CanonicalStage.OFFER && isStageHistory(e)) suspects.add(applicationKey(e));
  if (suspects.size === 0) return store;
  const known = new Set<string>();
  for (const c of store.candidates) {
    const key = applicationKey(c);
    if (!suspects.has(key)) continue;
    known.add(key);
    if (offerSent(c) || c.current_stage === CanonicalStage.OFFER) suspects.delete(key);
  }
  // Where each one's stage history ends.
  const last = new Map<string, Event>();
  for (const e of store.events) {
    if (!isStageHistory(e)) {
      if (e.event_type === EventType.OFFER_EXTENDED || e.event_type === EventType.OFFER_ACCEPTED || e.event_type === EventType.OFFER_DECLINED) suspects.delete(applicationKey(e));
      continue;
    }
    const key = applicationKey(e);
    if (!suspects.has(key)) continue;
    const prior = last.get(key);
    const gap = prior ? e.event_at.getTime() - prior.event_at.getTime() : 1;
    if (gap > 0 || (gap === 0 && prior && e.event_id > prior.event_id)) last.set(key, e);
  }
  for (const key of suspects) {
    const end = last.get(key);
    if (!known.has(key) || !end || !BEFORE_OFFER.has(end.to_stage as string)) suspects.delete(key);
  }
  if (suspects.size === 0) return store;
  const events = store.events.map(e => {
    if (e.to_stage !== CanonicalStage.OFFER || !isStageHistory(e) || !suspects.has(applicationKey(e))) return e;
    const marked: Event = { ...e, to_stage: null };
    UNDONE.add(marked);
    return marked;
  });
  return { ...store, events };
}
