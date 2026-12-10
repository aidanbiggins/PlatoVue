/**
 * rescheduleReport — how often booked interviews move, and who books them.
 *
 * The unit is one interview: a booking, together with any earlier booking it
 * replaced. A rebooking (metadata.rebooked_from: the sync linked it to a
 * booking Greenhouse cancelled on the same application and interview step)
 * carries the earlier booking's moves plus one, so the cancelled booking is
 * folded into it and not counted again.
 *
 *   booked       interviews whose start falls in the week (any outcome:
 *                held, still booked, cancelled, did not happen)
 *   rescheduled  of those, the ones moved or rebooked (reschedule_count > 0)
 *   rate         rescheduled ÷ booked
 *   moves        the reschedule counts added up (one interview can move twice)
 *
 * Tracked since: the sync began counting moves on RESCHEDULE_MOVES_TRACKED_SINCE.
 * A week that starts before that has no reschedule count (unknown, never 0),
 * and the breakdowns read tracked weeks only. Rebookings are known from the
 * first time the sync's bookings sweep saw a cancellation (the earliest
 * metadata.cancelled_at); before it, a cancel-and-rebook reads as a new
 * interview.
 *
 * Scheduled by is the Greenhouse organizer of the booking (the event's
 * actor). "After an interviewer declined" is a recorded fact (an interviewer
 * on the booking had declined before it moved), never a cause: Greenhouse
 * does not say who asked for a move. The sync records it with each move
 * only since it began to (metadata.decline_tracked_moves); an interview with
 * a move counted before then has no answer, and a count over interviews that
 * include one is unknown (null), never 0.
 *
 * A cancelled booking a scorecard says was held (classifyInterviewSittings)
 * is an interview of its own: it is never folded into a rebooking.
 *
 * Pure: the interviewer load report calls it in the worker, over the
 * sittings it already classified for the master-filtered roles.
 */

import { addWeeks, startOfWeek } from 'date-fns';
import type { Requisition, User } from '../types';
import {
  CALENDAR_STAGE_LABEL,
  RESCHEDULE_MOVES_TRACKED_SINCE,
  isHeldStatus,
  type CalendarStage,
  type CalendarStatus,
  type ClassifiedSitting,
  type ClosedBefore,
} from './interviewCalendarService';

export interface RescheduleItem {
  eventId: string;
  candidateId: string;
  atsCandidateId: string | null;
  reqId: string;
  reqTitle: string | null;
  reqNumber: string | null;
  recruiterId: string | null;
  recruiterName: string | null;
  hiringManagerName: string | null;
  stage: CalendarStage;
  kit: string | null;
  startedAt: Date;
  endedAt: Date | null;
  /** The first start the sync saw for this interview (the cancelled booking's, for a rebooking); null when unknown. */
  originalStartedAt: Date | null;
  /** Moves of this interview, rebooking included. */
  moves: number;
  rebooked: boolean;
  /** A move or the rebooking came after an interviewer had declined; null when a move predates that record. */
  afterDecline: boolean | null;
  status: CalendarStatus;
  /** When the sync saw Greenhouse had cancelled it; null otherwise. */
  cancelledAt: Date | null;
  /** Set when status is closed: how and when the application closed. */
  closedBefore: ClosedBefore | null;
  scheduledById: string | null;
  scheduledByName: string | null;
  interviewers: Array<{ id: string; name: string | null }>;
}

export interface RescheduleBucket {
  key: string;
  label: string;
  booked: number;
  rescheduled: number;
  rate: number | null;
  moves: number;
  rebooked: number;
  /** Moved or rebooked after an interviewer declined; null when any moved interview here has no answer (see afterDeclineUnknown). */
  afterDecline: number | null;
  /** Moved or rebooked interviews whose decline answer was not recorded. */
  afterDeclineUnknown: number;
  /** The interviews counted in `booked`, as RescheduleItem event ids. */
  eventIds: string[];
}

export interface RescheduleWeek {
  weekStart: Date;
  /** False: the week starts before moves were tracked; its counts are unknown. */
  tracked: boolean;
  booked: number;
  rescheduled: number | null;
  rate: number | null;
  moves: number | null;
  rebooked: number | null;
  eventIds: string[];
}

export type RescheduleDimension = 'scheduler' | 'interviewer' | 'recruiter' | 'step' | 'role';

export interface RescheduleReport {
  movesTrackedSince: Date;
  /** The first week whose moves are fully tracked. */
  firstTrackedWeek: Date;
  /** The earliest cancellation the sync recorded; null until the bookings sweep has run. */
  rebooksTrackedSince: Date | null;
  period: { start: Date; end: Date };
  /** Interviews in tracked weeks of the period, one per interview. */
  items: RescheduleItem[];
  totals: RescheduleBucket;
  weeks: RescheduleWeek[];
  by: Record<RescheduleDimension, RescheduleBucket[]>;
  /** Interviews in the period that start before tracking began (not counted anywhere above). */
  untracked: number;
}

export interface RescheduleInput {
  sittings: readonly ClassifiedSitting[];
  requisitions: readonly Requisition[];
  users: readonly User[];
  /** ats_candidate_id per candidate, for deep links only. */
  atsCandidateIdOf: (candidateId: string) => string | null;
  period: { start: Date; end: Date };
  now: Date;
  /** The earliest metadata.cancelled_at in the whole loaded data (not only the filtered roles). */
  rebooksTrackedSince: Date | null;
}

const UNKNOWN_ORGANIZER = 'gh-recruiter-unknown';
/** A person the ATS names by id only: shown as this, never masked into a pseudonym. */
export const NAME_NOT_RECORDED = 'Name not recorded';

function bucket(key: string, label: string, items: RescheduleItem[]): RescheduleBucket {
  const rescheduled = items.filter(i => i.moves > 0);
  const afterDeclineUnknown = rescheduled.filter(i => i.afterDecline === null).length;
  return {
    key,
    label,
    booked: items.length,
    rescheduled: rescheduled.length,
    rate: items.length > 0 ? rescheduled.length / items.length : null,
    moves: items.reduce((s, i) => s + i.moves, 0),
    rebooked: items.filter(i => i.rebooked).length,
    afterDecline: afterDeclineUnknown > 0 ? null : rescheduled.filter(i => i.afterDecline === true).length,
    afterDeclineUnknown,
    eventIds: items.map(i => i.eventId),
  };
}

/** Group items by one or more keys each; most rescheduled first, then most booked, then by name. */
function groupBy(items: RescheduleItem[], keysOf: (i: RescheduleItem) => Array<[string, string]>): RescheduleBucket[] {
  const groups = new Map<string, { label: string; items: RescheduleItem[] }>();
  for (const item of items) {
    for (const [key, label] of keysOf(item)) {
      const g = groups.get(key);
      if (g) g.items.push(item); else groups.set(key, { label, items: [item] });
    }
  }
  return [...groups.entries()]
    .map(([key, g]) => bucket(key, g.label, g.items))
    .sort((a, b) => b.rescheduled - a.rescheduled || b.booked - a.booked || a.label.localeCompare(b.label, undefined, { numeric: true }));
}

export function buildRescheduleReport(input: RescheduleInput): RescheduleReport {
  const nameById = new Map(input.users.map(u => [u.user_id, u.name]));
  const nameOf = (id: string | null | undefined) => (id ? nameById.get(id) ?? null : null);
  const reqById = new Map(input.requisitions.map(r => [r.req_id, r]));
  const trackedSince = RESCHEDULE_MOVES_TRACKED_SINCE;
  const sinceWeek = startOfWeek(trackedSince);
  const firstTrackedWeek = sinceWeek.getTime() === trackedSince.getTime() ? sinceWeek : addWeeks(sinceWeek, 1);

  // A cancelled booking that was rebooked is folded into its rebooking,
  // unless a scorecard says it was held after all.
  const byEvent = new Map(input.sittings.map(s => [s.event.event_id, s]));
  const superseded = new Set<string>();
  for (const s of input.sittings) {
    const from = s.reschedule.rebookedFrom;
    if (from && !isHeldStatus(byEvent.get(from)?.status ?? 'cancelled')) superseded.add(from);
  }

  const end = input.period.end < input.now ? input.period.end : input.now;
  const items: RescheduleItem[] = [];
  let untracked = 0;
  const weekItems = new Map<number, RescheduleItem[]>();
  for (const s of input.sittings) {
    if (superseded.has(s.event.event_id)) continue;
    if (s.startedAt < input.period.start || s.startedAt > end) continue;
    if (s.startedAt < firstTrackedWeek) { untracked++; continue; }
    const req = reqById.get(s.reqId);
    // The first start of the chain: the earliest booking's first start, when the sync saw it.
    let first: ClassifiedSitting | undefined = s;
    let original: Date | null = s.reschedule.firstStartedAt;
    for (let guard = 0; first?.reschedule.rebookedFrom && guard < 20; guard++) {
      const prev = byEvent.get(first.reschedule.rebookedFrom);
      if (!prev) { original = null; break; }
      first = prev;
      original = prev.reschedule.firstStartedAt ?? prev.startedAt;
    }
    // After a decline: this booking's own moves and rebooking, and the moves
    // it inherited from the booking it replaced (that booking's answer).
    let afterDecline = s.reschedule.afterDecline;
    if (s.reschedule.rebookedFrom && s.reschedule.inherited > 1 && afterDecline !== true) {
      const prev = byEvent.get(s.reschedule.rebookedFrom);
      const inheritedAnswer = prev ? prev.reschedule.afterDecline : null;
      afterDecline = inheritedAnswer === true ? true : afterDecline === null || inheritedAnswer === null ? null : false;
    }
    const organizer = s.event.actor_user_id && s.event.actor_user_id !== UNKNOWN_ORGANIZER ? s.event.actor_user_id : null;
    const item: RescheduleItem = {
      eventId: s.event.event_id,
      candidateId: s.candidateId,
      atsCandidateId: input.atsCandidateIdOf(s.candidateId),
      reqId: s.reqId,
      reqTitle: req?.req_title ?? null,
      reqNumber: req?.req_number ?? null,
      recruiterId: req?.recruiter_id || null,
      recruiterName: nameOf(req?.recruiter_id),
      hiringManagerName: nameOf(req?.hiring_manager_id),
      stage: s.stage,
      kit: s.kit,
      startedAt: s.startedAt,
      endedAt: s.endedAt,
      originalStartedAt: original,
      moves: s.reschedule.count,
      rebooked: !!s.reschedule.rebookedFrom,
      afterDecline,
      status: s.status,
      cancelledAt: s.cancelledAt,
      closedBefore: s.closedBefore,
      scheduledById: organizer,
      scheduledByName: nameOf(organizer),
      interviewers: s.interviewerIds.map(id => ({ id, name: nameOf(id) })),
    };
    items.push(item);
    const wk = startOfWeek(s.startedAt).getTime();
    const list = weekItems.get(wk);
    if (list) list.push(item); else weekItems.set(wk, [item]);
  }
  items.sort((a, b) => a.startedAt.getTime() - b.startedAt.getTime() || a.eventId.localeCompare(b.eventId));

  // Every week of the period, oldest first; a week before tracking began has no counts.
  const weeks: RescheduleWeek[] = [];
  for (let wk = startOfWeek(input.period.start); wk <= end; wk = addWeeks(wk, 1)) {
    const tracked = wk >= firstTrackedWeek;
    const list = weekItems.get(wk.getTime()) ?? [];
    const b = bucket(String(wk.getTime()), '', list);
    weeks.push({
      weekStart: wk,
      tracked,
      booked: b.booked,
      rescheduled: tracked ? b.rescheduled : null,
      rate: tracked ? b.rate : null,
      moves: tracked ? b.moves : null,
      rebooked: tracked ? b.rebooked : null,
      eventIds: b.eventIds,
    });
  }

  const person = (id: string | null, fallback: string): [string, string] => [id ?? '', id ? nameOf(id) ?? NAME_NOT_RECORDED : fallback];
  return {
    movesTrackedSince: trackedSince,
    firstTrackedWeek,
    rebooksTrackedSince: input.rebooksTrackedSince,
    period: { start: input.period.start, end },
    items,
    totals: bucket('all', 'All interviews', items),
    weeks,
    by: {
      scheduler: groupBy(items, i => [person(i.scheduledById, 'Not recorded')]),
      interviewer: groupBy(items, i => (i.interviewers.length ? i.interviewers.map(p => person(p.id, 'No interviewer recorded')) : [['', 'No interviewer recorded']])),
      recruiter: groupBy(items, i => [person(i.recruiterId, 'No recruiter recorded')]),
      step: groupBy(items, i => {
        const label = i.kit ?? CALENDAR_STAGE_LABEL[i.stage];
        return [[label.toLowerCase(), label]];
      }),
      role: groupBy(items, i => [[i.reqId, i.reqTitle ?? i.reqNumber ?? i.reqId]]),
    },
    untracked,
  };
}

/** The earliest cancellation the sync recorded among these sittings; null when none. */
export function earliestCancellation(sittings: readonly ClassifiedSitting[]): Date | null {
  let out: Date | null = null;
  for (const s of sittings) if (s.cancelledAt && (!out || s.cancelledAt < out)) out = s.cancelledAt;
  return out;
}
