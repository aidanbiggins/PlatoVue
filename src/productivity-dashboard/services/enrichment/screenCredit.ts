// Screen credit.
//
// Who performed a screen. The ATS records two people on an interview: the
// organizer, who booked it (often a coordinator), and the interviewers, who
// sat it. `actor_user_id` on a screen is the organizer and stays that way;
// this decides only who is credited with a screen performed:
//
//   interviewer   every recorded interviewer is credited with it, and a total
//                 counts the sitting once however many sat it
//   organizer     no interviewer recorded: the organizer is credited, and the
//                 evidence says "organized, no interviewer recorded"
//   none          neither recorded: nobody is credited; the screen still
//                 counts for the org
//
// Whether a credited person gets a row of their own (a recruiter who owns a
// requisition and has not left) is the surface's row rule, applied after
// this one. An interviewer with no row — a hiring manager, a departed
// recruiter — is not replaced by the organizer: the interviewer is known.
//
// Used by Recruiter Activity, the recruiter rows (Screens, Screen yield) and
// the capacity screen load. One rule; no surface keeps its own. Sourcers'
// "Screens sat" reads the recorded interviewers the same way
// (`recordedInterviewerIds`), without the organizer fallback.

import type { Event } from '../../types/entities';
import { isPlaceholderRecruiterId } from './selectors';

export type ScreenCreditBasis = 'interviewer' | 'organizer' | 'none';

export interface ScreenCredit {
  /** Who is credited, as recruiter user ids, each once. Empty when nobody is. */
  performerIds: string[];
  basis: ScreenCreditBasis;
}

/** How an evidence row names the rule that credited its screen. */
export const SCREEN_CREDIT_REASON: Readonly<Record<ScreenCreditBasis, string>> = {
  interviewer: 'Recorded interviewer',
  organizer: 'Organized, no interviewer recorded',
  none: 'No interviewer or organizer recorded',
};

/**
 * Greenhouse writes every user twice, `gh-recruiter-<n>` and `gh-hm-<n>`, and
 * records interviewers in the HM form, while requisitions name their
 * recruiter in the recruiter form. Same person, so an interviewer is read in
 * the recruiter form. Other ids pass through.
 */
const GH_HM_PREFIX = 'gh-hm-';
export function recruiterFormOf(id: string): string {
  return id.startsWith(GH_HM_PREFIX) ? `gh-recruiter-${id.slice(GH_HM_PREFIX.length)}` : id;
}

/** A screen event is read by every surface above; parse its metadata once. */
const CREDIT_CACHE = new WeakMap<object, ScreenCredit>();

function interviewerIdsOf(metadataJson: string | null | undefined): string[] {
  if (!metadataJson) return [];
  let meta: unknown;
  try {
    meta = JSON.parse(metadataJson);
  } catch {
    return [];
  }
  const raw = meta && typeof meta === 'object' ? (meta as { interviewer_ids?: unknown }).interviewer_ids : null;
  if (!Array.isArray(raw)) return [];
  const ids: string[] = [];
  for (const value of raw) {
    if (typeof value !== 'string') continue;
    const id = recruiterFormOf(value.trim());
    if (isPlaceholderRecruiterId(id) || ids.includes(id)) continue;
    ids.push(id);
  }
  return ids;
}

/**
 * The interviewers recorded on a screen or interview, each once, in the
 * recruiter form (`gh-hm-<n>` read as `gh-recruiter-<n>`), placeholders out.
 * Empty when none is recorded; never the organizer.
 */
export function recordedInterviewerIds(e: Pick<Event, 'metadata_json'>): string[] {
  return interviewerIdsOf(e.metadata_json);
}

const NOBODY: ScreenCredit = Object.freeze({ performerIds: [], basis: 'none' }) as ScreenCredit;

function organizerCredit(actorId: string): ScreenCredit {
  return isPlaceholderRecruiterId(actorId) ? NOBODY : { performerIds: [actorId], basis: 'organizer' };
}

/** Who performed this screen, and by which rule. */
export function screenCreditOf(e: Pick<Event, 'actor_user_id' | 'metadata_json'>): ScreenCredit {
  // Nothing to parse: no interviewer recorded.
  if (!e.metadata_json) return organizerCredit(e.actor_user_id);
  const hit = CREDIT_CACHE.get(e);
  if (hit) return hit;
  const interviewers = interviewerIdsOf(e.metadata_json);
  const credit: ScreenCredit = interviewers.length > 0
    ? { performerIds: interviewers, basis: 'interviewer' }
    : organizerCredit(e.actor_user_id);
  CREDIT_CACHE.set(e, credit);
  return credit;
}

/**
 * Who performed a screen, for one classified sitting (interviewCalendarService
 * classifyInterviewSittings). A booking (completed or held) is credited by
 * screenCreditOf on its event. A screen recorded by scorecard only has no
 * panel on its event: the card's interviewer sat it, read in the recruiter
 * form, placeholders out, basis 'interviewer' (the rule Productivity uses).
 */
export function screenCreditOfSitting(s: {
  status: string;
  interviewerIds: readonly string[];
  event: Pick<Event, 'actor_user_id' | 'metadata_json'>;
}): ScreenCredit {
  if (s.status !== 'recorded') return screenCreditOf(s.event);
  const ids: string[] = [];
  for (const raw of s.interviewerIds) {
    const id = recruiterFormOf(raw.trim());
    if (!isPlaceholderRecruiterId(id) && !ids.includes(id)) ids.push(id);
  }
  return ids.length > 0 ? { performerIds: ids, basis: 'interviewer' } : NOBODY;
}
