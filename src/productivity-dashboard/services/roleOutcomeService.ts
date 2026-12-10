/**
 * roleOutcomeService — what has been decided on one role, for the role page.
 *
 *   accepted  every effective hire on the role (`isEffectiveHire`), dated by
 *             `hired_at` (on Greenhouse rows, when they were marked hired) and
 *             its start date read by calendar day (`startDayOf`; a bare
 *             Greenhouse date never shows a day early west of UTC). A start
 *             date the ATS did not record stays null.
 *   pending   offers still waiting on the candidate (`isOutstandingOffer`, the
 *             Pending Offers definition), dated by when the offer went out.
 *   openings  the role's openings as Open Req Status settles them
 *             (`retainedOpenings` and its capacity rule). Null when the ATS
 *             data does not settle them: unknown is not zero.
 *
 * Nothing here is computed for a period: the role page covers the role's
 * whole life, so the master date range does not cut these lists.
 */

import type { Candidate, Requisition } from '../types/entities';
import { isEffectiveHire } from './enrichment/selectors';
import { isGreenhouseApplicationId } from './atsLinks';
import { isOutstandingOffer } from './outstandingOffersService';
import { retainedOpenings } from './openReqStatusService';
import { startDayOf, startsAfterToday } from './startDay';

export interface RoleAcceptedOffer {
  candidate: Candidate;
  /** When they were marked hired (Greenhouse) or the hire date the import carried; null when none was recorded. */
  hiredAt: Date | null;
  /** The start date as a calendar day (local noon); null when the ATS recorded none. */
  startDay: Date | null;
  /** The start day is still ahead of today. */
  startsLater: boolean;
  /** A Greenhouse application: the hire is the offer acceptance, dated by when it was marked hired. */
  greenhouse: boolean;
}

export interface RolePendingOffer {
  candidate: Candidate;
  extendedAt: Date | null;
}

export interface RoleOpenings {
  total: number;
  /** Openings Greenhouse tied to an application (the opening was filled). */
  filled: number;
  /** Openings still open with no application on them. */
  open: number;
  /** Openings closed with no application on them. */
  closedUnfilled: number;
  /** The applications the filled openings name, as candidate ids (`gh-app-<id>`). */
  filledCandidateIds: string[];
}

export interface RoleOutcome {
  accepted: RoleAcceptedOffer[];
  pending: RolePendingOffer[];
  openings: RoleOpenings | null;
}

const time = (d: Date | null) => (d ? d.getTime() : -Infinity);

/**
 * The role's openings, or null when the data does not settle them. The same
 * rule Open Req Status applies before it reports openings to fill: the
 * retained opening records, every one with a known state, and as many as the
 * Greenhouse record count when there is one.
 */
export function roleOpeningsOf(req: Requisition, cutoff: Date): RoleOpenings | null {
  const retained = retainedOpenings(req, cutoff);
  if (!retained) return null;
  const countMatches = !req.req_id.startsWith('gh-job-') || req.openings_count == null || req.openings_count === retained.length;
  if (!countMatches || retained.some(opening => opening.state === 'unknown')) return null;
  const filled = retained.filter(opening => opening.state === 'assigned');
  return {
    total: retained.length,
    filled: filled.length,
    open: retained.filter(opening => opening.state === 'open').length,
    closedUnfilled: retained.filter(opening => opening.state === 'closed').length,
    filledCandidateIds: filled.map(opening => `gh-app-${opening.applicationId}`),
  };
}

/** The role's accepted offers (latest hire first), its pending offers (latest out first) and its openings. */
export function buildRoleOutcome(req: Requisition, candidates: readonly Candidate[], cutoff: Date, today: Date): RoleOutcome {
  const accepted: RoleAcceptedOffer[] = [];
  const pending: RolePendingOffer[] = [];
  for (const c of candidates) {
    if (c.req_id !== req.req_id) continue;
    if (isEffectiveHire(c)) {
      accepted.push({
        candidate: c,
        hiredAt: c.hired_at ?? null,
        startDay: startDayOf(c.planned_start_at),
        startsLater: startsAfterToday(c.planned_start_at, today),
        greenhouse: isGreenhouseApplicationId(c.candidate_id),
      });
    } else if (isOutstandingOffer(c)) {
      pending.push({ candidate: c, extendedAt: c.offer_extended_at ?? null });
    }
  }
  accepted.sort((a, b) => time(b.hiredAt) - time(a.hiredAt));
  pending.sort((a, b) => time(b.extendedAt) - time(a.extendedAt));
  return { accepted, pending, openings: roleOpeningsOf(req, cutoff) };
}
