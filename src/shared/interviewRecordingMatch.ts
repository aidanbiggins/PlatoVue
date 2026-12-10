/**
 * Which Greenhouse interview a recorded call is: the one rule the
 * interview-recordings sync (Deno) and the tests (Jest) share.
 *
 * A recording tool (BrightHire, Metaview) knows the call's requisition
 * number, its start, its length and who interviewed; it does not carry
 * Greenhouse application or interview ids. So a call is matched by:
 *
 *   requisition number -> every PlatoVue requisition carrying it (a cloned or
 *      reopened job keeps its number)
 *   -> those requisitions' Greenhouse interview bookings whose slot holds the
 *      call's start: from the early-join margin before the booked start up to,
 *      not including, the booked end (a booking with no end: up to its start)
 *   -> narrowed to bookings with one of the call's interviewers on the panel
 *   -> live bookings first; a booking cancelled in Greenhouse is used only
 *      when no live one fits (a cancelled slot can still have been held)
 *
 * One application left is a match. When several are left:
 *   - the call's interviewers narrowed the bookings (at least one resolved
 *     to a PlatoVue user): the application whose booked start is nearest the
 *     call's start wins (back-to-back slots: a call at 10:59 belongs to the
 *     11:00 interview, not the 10:00 one), and the call is ambiguous when the
 *     two nearest applications' booked starts are within a minute of each
 *     other;
 *   - no interviewer resolved, so nothing narrowed the slot: the call is
 *     ambiguous (parallel interviews on one role cannot be told apart by
 *     time alone).
 * One application with several bookings in the slot (a rebooked interview)
 * takes its booking nearest the call's start. None left is "no booking".
 * Ambiguous and no-booking calls are kept and counted, never guessed.
 * Nothing here reads or returns a candidate's name.
 *
 * A recording can start a little before, or several minutes after, the booked start.
 */

/** A notetaker can start recording just before the booked start. */
export const RECORDING_EARLY_JOIN_MINUTES = 2;

/** Two applications whose booked starts sit this close are one slot: the call is ambiguous. */
export const RECORDING_SAME_SLOT_MS = 60_000;

export type RecordingMatchStatus = 'matched' | 'ambiguous' | 'no_booking' | 'no_req';

/** A recorded call as a provider adapter reads it: facts only, no candidate. */
export interface RecordedCall {
  recordingId: string;
  startedAt: Date;
  /** The recording's length; null while it is processing or when the tool does not say. */
  durationSeconds: number | null;
  stageLabel: string | null;
  /** The Greenhouse requisition number the tool carries (e.g. "JR900003"), or null. */
  reqNumber: string | null;
  callType: string | null;
  interviewerNames: string[];
  interviewerEmails: string[];
  recordingUrl: string | null;
}

/** A Greenhouse interview booking, as PlatoVue's events hold it. */
export interface InterviewBooking {
  eventId: string;
  candidateId: string;
  reqId: string;
  startedAt: Date;
  endedAt: Date | null;
  /** gh-hm-* ids on the panel. */
  interviewerIds: string[];
  /** Cancelled in Greenhouse: a match candidate only when no live booking fits. */
  cancelled?: boolean;
}

export interface MatchContext {
  /** req_number (trimmed) -> every req_id carrying it. */
  reqIdByNumber: Map<string, string[]>;
  /** Bookings by req_id. */
  bookingsByReq: Map<string, InterviewBooking[]>;
  users: { user_id: string; name: string | null; email: string | null }[];
}

/** The row the sync writes (interview_recordings, migration 132). */
export interface RecordingRow {
  recording_id: string;
  started_at: string;
  duration_seconds: number | null;
  stage_label: string | null;
  req_number: string | null;
  req_id: string | null;
  call_type: string | null;
  interviewer_user_ids: string[];
  interviewer_count: number;
  match_status: RecordingMatchStatus;
  matched_event_id: string | null;
  matched_candidate_id: string | null;
  booked_started_at: string | null;
  booked_ended_at: string | null;
  recording_url: string | null;
}

/** A person's name as two tools may spell it: case, spacing and "(C)"-style tags aside. */
export function personKey(name: string | null | undefined): string {
  return String(name ?? '').toLowerCase().replace(/\([^)]*\)/g, ' ').replace(/\s+/g, ' ').trim();
}

/** gh-recruiter-<id> and gh-hm-<id> are one Greenhouse user; panels carry the gh-hm form. */
const panelId = (userId: string) => userId.replace(/^gh-recruiter-/, 'gh-hm-');

/**
 * The people a lookup can name: by email (case-insensitive) or by name. A
 * name two different people share names nobody.
 */
export function buildPeopleIndex(users: MatchContext['users']): { byEmail: Map<string, string>; byName: Map<string, string> } {
  const byEmail = new Map<string, string>();
  const names = new Map<string, Set<string>>();
  for (const user of users) {
    const id = panelId(user.user_id);
    const email = user.email?.trim().toLowerCase();
    if (email && !byEmail.has(email)) byEmail.set(email, id);
    const key = personKey(user.name);
    if (key) (names.get(key) ?? names.set(key, new Set()).get(key)!).add(id);
  }
  const byName = new Map<string, string>();
  for (const [key, ids] of names) if (ids.size === 1) byName.set(key, [...ids][0]);
  return { byEmail, byName };
}

export function interviewerIdsOf(call: Pick<RecordedCall, 'interviewerNames' | 'interviewerEmails'>, people: ReturnType<typeof buildPeopleIndex>): string[] {
  const ids = new Set<string>();
  for (const email of call.interviewerEmails) { const id = people.byEmail.get(email.trim().toLowerCase()); if (id) ids.add(id); }
  for (const name of call.interviewerNames) { const id = people.byName.get(personKey(name)); if (id) ids.add(id); }
  return [...ids].sort();
}

const iso = (d: Date | null) => (d ? d.toISOString() : null);

/** The bookings whose slot holds `start` and, when the call's interviewers are known, have one of them on the panel. */
function fitting(bookings: InterviewBooking[], start: number, interviewerIds: string[]): InterviewBooking[] {
  const early = RECORDING_EARLY_JOIN_MINUTES * 60_000;
  const inSlot = bookings.filter(booking => {
    const from = booking.startedAt.getTime() - early;
    // The end is exclusive: a call at 11:00 belongs to the 11:00 slot, not the one ending then.
    return booking.endedAt ? start >= from && start < booking.endedAt.getTime() : start >= from && start <= booking.startedAt.getTime();
  });
  return interviewerIds.length
    ? inSlot.filter(booking => booking.interviewerIds.some(id => interviewerIds.includes(panelId(id))))
    : inSlot;
}

/**
 * The booking a call is, among bookings that all fit it: per application its
 * booking nearest the call's start, then (only when the call's interviewers
 * narrowed the bookings) the nearest application. Null (ambiguous) when
 * several applications fit and nothing narrowed them, or when the two
 * nearest applications' booked starts are within a minute (one slot, two
 * candidates).
 */
function pick(bookings: InterviewBooking[], start: number, narrowed: boolean): InterviewBooking | null {
  const distance = (b: InterviewBooking) => Math.abs(b.startedAt.getTime() - start);
  // Nearest first; ties by earlier start, then event id, so the pick never depends on input order.
  const order = (a: InterviewBooking, b: InterviewBooking) => distance(a) - distance(b)
    || a.startedAt.getTime() - b.startedAt.getTime() || (a.eventId < b.eventId ? -1 : a.eventId > b.eventId ? 1 : 0);
  const best = new Map<string, InterviewBooking>();
  for (const booking of [...bookings].sort(order)) if (!best.has(booking.candidateId)) best.set(booking.candidateId, booking);
  const [first, second] = [...best.values()];
  if (second && !narrowed) return null;
  if (second && Math.abs(first.startedAt.getTime() - second.startedAt.getTime()) <= RECORDING_SAME_SLOT_MS) return null;
  return first;
}

export function matchRecording(call: RecordedCall, context: MatchContext, people = buildPeopleIndex(context.users)): RecordingRow {
  const interviewerIds = interviewerIdsOf(call, people);
  const base: RecordingRow = {
    recording_id: call.recordingId,
    started_at: call.startedAt.toISOString(),
    duration_seconds: call.durationSeconds,
    stage_label: call.stageLabel,
    req_number: call.reqNumber,
    req_id: null,
    call_type: call.callType,
    interviewer_user_ids: interviewerIds,
    interviewer_count: Math.max(call.interviewerNames.length, call.interviewerEmails.length),
    match_status: 'no_req',
    matched_event_id: null,
    matched_candidate_id: null,
    booked_started_at: null,
    booked_ended_at: null,
    recording_url: call.recordingUrl,
  };
  const reqIds = call.reqNumber ? context.reqIdByNumber.get(call.reqNumber.trim()) ?? [] : [];
  if (!reqIds.length) return base;
  // Unmatched: the requisition when the number names one, else none (it names several).
  const unmatchedReq = reqIds.length === 1 ? reqIds[0] : null;
  const start = call.startedAt.getTime();
  const pool = reqIds.flatMap(reqId => context.bookingsByReq.get(reqId) ?? []);
  const live = fitting(pool.filter(b => !b.cancelled), start, interviewerIds);
  // A cancelled booking is a candidate only when no live booking fits.
  const candidates = live.length ? live : fitting(pool.filter(b => b.cancelled), start, interviewerIds);
  if (!candidates.length) return { ...base, req_id: unmatchedReq, match_status: 'no_booking' };
  const booking = pick(candidates, start, interviewerIds.length > 0);
  if (!booking) return { ...base, req_id: unmatchedReq, match_status: 'ambiguous' };
  return {
    ...base,
    req_id: booking.reqId,
    match_status: 'matched',
    matched_event_id: booking.eventId,
    matched_candidate_id: booking.candidateId,
    booked_started_at: iso(booking.startedAt),
    booked_ended_at: iso(booking.endedAt),
  };
}

/** Event types that are Greenhouse interview bookings (booked, held, held screen). */
export const BOOKING_EVENT_TYPES = new Set(['INTERVIEW_SCHEDULED', 'INTERVIEW_COMPLETED', 'SCREEN_COMPLETED']);

/**
 * A booking from an events row: its metadata's started_at / ended_at (an
 * event's own time is the end on a held row) and panel, flagged when it was
 * cancelled. Null when the row carries no start.
 */
export function bookingOf(
  event: { event_id: string; candidate_id: string; event_type: string; metadata: Record<string, unknown> | null },
  reqId: string,
): InterviewBooking | null {
  if (!BOOKING_EVENT_TYPES.has(event.event_type)) return null;
  const meta = event.metadata ?? {};
  const startedAt = typeof meta.started_at === 'string' ? new Date(meta.started_at) : null;
  if (!startedAt || !Number.isFinite(startedAt.getTime())) return null;
  const end = typeof meta.ended_at === 'string' ? new Date(meta.ended_at) : null;
  const ids = Array.isArray(meta.interviewer_ids) ? meta.interviewer_ids.filter((id): id is string => typeof id === 'string') : [];
  const booking: InterviewBooking = { eventId: event.event_id, candidateId: event.candidate_id, reqId, startedAt, endedAt: end && Number.isFinite(end.getTime()) ? end : null, interviewerIds: ids };
  if (meta.cancelled_at) booking.cancelled = true;
  return booking;
}
