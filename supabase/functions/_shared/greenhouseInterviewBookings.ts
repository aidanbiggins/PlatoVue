// Interview bookings that Greenhouse cancelled, and the bookings that replaced them.
//
// Harvest has no cancellation feed. A coordinator who cancels an interview
// either deletes it (v1 /scheduled_interviews and v3 /interviews stop listing
// it) or, in v3, leaves it with a status that says it will not take place
// (`skipped`, or `to_be_scheduled` when it was taken off the calendar). A
// delta pass never sees either, so the booking used to stay
// INTERVIEW_SCHEDULED here for good, and read as "lapsed" (or as held, when a
// scorecard for a later sitting of the same step matched it).
//
// THE SWEEP (gh_sync_state resource 'interview_bookings'). Once an hour,
// after the normal resources, greenhouse-backfill asks Greenhouse about every
// interview still booked here (INTERVIEW_SCHEDULED, not already cancelled):
// the ones still ahead and the ones whose end passed with no completion. It
// reads /v3/interviews?ids=… (mapped to the v1 row shape by the adapter).
// Rows are walked in event_id order behind a cursor,
// so the sweep resumes across 25-second invocations.
//   - v3 did not return it → gone: Greenhouse deleted it (lookupV3). While v1
//     keys still worked, v1 answered 404 for every id v3 left out (a
//     sample of bookings checked, no disagreement), and /v3/interviewers
//     lists no panel for them either.
//   - Gone → seen gone ONCE: metadata.gone_seen_at, nothing else changes.
//     Only a later sweep that finds it gone again, at least
//     BOOKINGS_GONE_CONFIRM_MS after the first sighting, marks it cancelled
//     (gh_status 'deleted', cancelled_at = the first sighting). One transient
//     answer is never final.
//   - Its status is one that says it will not take place (BOOKING_CANCELLED_STATUSES)
//     → cancelled, gh_status = that status (Greenhouse said so; one look is enough).
//   - A gone or cancelled booking a scorecard says was held (cardBackedBooking:
//     an interviewer on its panel filed a card for its step after it started,
//     and no other sitting could own that card) is NOT marked: counted in
//     cardBacked and left booked.
//   - Anything else Greenhouse returns goes through persistScheduledInterviews
//     like any page: still booked (a moved start is counted), or completed
//     when Greenhouse marked it held.
// Cancelled = metadata.cancelled_at and metadata.gh_status on the same
// INTERVIEW_SCHEDULED event. The event type does not change, so every reader
// that ignored bookings still does; the interview calendar gives it the
// status 'cancelled' unless a scorecard later says it was held.
//
// The sweep is ARMED by an operator: it runs on its own only once
// gh_sync_state holds its row, which the first applied repair run creates
// (greenhouse-backfill body { interview_bookings: { dry_run: false, max_cancel } }).
// A dry run walks every booking and reports what it would change, writing
// nothing. max_cancel caps the marks (seen gone once + cancelled) one sweep
// may write; over it, the sweep stops before marking the batch.
//
// Safety stop (operational, not a metric threshold): a batch of
// BOOKINGS_SAFETY_MIN_BATCH or more bookings where more than
// BOOKINGS_SAFETY_MAX_GONE_SHARE come back gone or cancelled by status stops
// the sweep before marking that batch (a Greenhouse outage answering 404
// would otherwise flag real interviews). A smaller batch (the last one) is
// judged together with the batches before it in the same invocation. The
// warning is kept in gh_sync_state.last_error.
//
// REBOOKINGS (planRebooks). Within one application and one Greenhouse
// interview step (metadata.gh_interview_id: the job's interview kit, shared
// by every application on the job, so the application is part of the key), a
// live booking REPLACES an earlier booking (lower Greenhouse id = created
// earlier) when that one was cancelled and never held, starts at least
// REBOOK_PARALLEL_WINDOW_MS away from it (a slot within the window, or one
// that overlaps it, is a parallel slot of a split panel, not a replacement),
// and shares an interviewer with it. A cancelled booking is never itself a
// rebooking (no chains), and each cancelled booking is replaced at most once
// (by the latest earlier one that fits, for each live booking in id order).
// A rebooking gets metadata.rebooked_from (the earlier event) and
// reschedule_count = the earlier booking's moves + 1 + its own moves. Two
// sittings that were both held are separate sittings, never a reschedule.
// planRebooks recomputes a whole application × step from scratch, so it gives
// the same answer whichever of the cancellation or the new booking reaches us
// first, and it undoes a link when a cancellation is revoked. What it misses
// on purpose: a cancel-and-rebook within the window, or with an entirely new
// panel (an interviewer swap), reads as a new interview, never as a false
// reschedule.

/** gh_sync_state.resource of the sweep. Not a Harvest resource. */
export const BOOKINGS_RESOURCE = 'interview_bookings';

/** A sweep starts at most once per this long after the last one finished. */
export const BOOKINGS_INTERVAL_MS = 60 * 60 * 1000;

/** A booking seen gone is marked cancelled only when seen gone again at least this long after the first sighting (the next hourly sweep). */
export const BOOKINGS_GONE_CONFIRM_MS = BOOKINGS_INTERVAL_MS;

/** Bookings asked about per database round trip (and per Greenhouse batch on v3). */
export const BOOKINGS_BATCH = 50;

/** next_url while a sweep is under way: the last event_id it finished. */
export const BOOKINGS_CURSOR_PREFIX = 'bookings:after:';

/** Safety stop: only batches (or running totals) at least this large are judged... */
export const BOOKINGS_SAFETY_MIN_BATCH = 10;
/** ...and stop the sweep when more than this share comes back gone or cancelled. */
export const BOOKINGS_SAFETY_MAX_GONE_SHARE = 0.8;

/**
 * Two bookings of one application and step that start less than this far
 * apart are parallel slots (a split panel: back-to-back slots, one
 * interviewer each), never a cancellation and its rebooking. Half a day, so
 * any two slots on one calendar day fall inside it in every time zone.
 */
export const REBOOK_PARALLEL_WINDOW_MS = 12 * 60 * 60 * 1000;

/** Greenhouse statuses that say the interview took place (persist turns these into completions). */
export const BOOKING_HELD_STATUSES: ReadonlySet<string> = new Set(['complete', 'awaiting_feedback']);
/** The status of an interview still on the calendar. */
export const BOOKING_BOOKED_STATUSES: ReadonlySet<string> = new Set(['scheduled']);
/** Statuses that say the booking will not take place (v3; v1 deletes instead). */
export const BOOKING_CANCELLED_STATUSES: ReadonlySet<string> = new Set(['skipped', 'to_be_scheduled', 'cancelled', 'canceled']);
/** gh_status recorded when Greenhouse no longer has the interview at all. */
export const GH_STATUS_DELETED = 'deleted';

export type BookingVerdict = 'gone' | 'cancelled' | 'booked' | 'held' | 'other';

/** What Greenhouse says about one booking: null = it no longer has it. */
export function bookingVerdict(found: { status?: string | null } | null): BookingVerdict {
  if (!found) return 'gone';
  const status = (found.status ?? '').trim().toLowerCase();
  if (BOOKING_CANCELLED_STATUSES.has(status)) return 'cancelled';
  if (BOOKING_HELD_STATUSES.has(status)) return 'held';
  if (BOOKING_BOOKED_STATUSES.has(status)) return 'booked';
  return 'other';
}

/** Application and Greenhouse interview (occurrence) id of an interview event, or null. */
export function interviewEventIds(eventId: string): { appId: number; ghId: number } | null {
  const m = /^gh-evt-([0-9]{1,15})-int-([0-9]{1,15})$/.exec(eventId);
  return m ? { appId: Number(m[1]), ghId: Number(m[2]) } : null;
}

/** The gh_sync_state columns the sweep reads and writes. */
export interface BookingsState {
  status?: string | null;
  started_at?: string | null;
  completed_at?: string | null;
  next_url?: string | null;
  /** Bookings checked in this sweep. */
  rows_seen?: number | null;
  /** Bookings flagged (seen gone once) or marked cancelled in this sweep: what max_cancel caps. */
  rows_persisted?: number | null;
  last_error?: string | null;
}

/**
 * Due when armed (a state row exists) and either a sweep is unfinished or the
 * last one finished BOOKINGS_INTERVAL_MS ago. Never due before an operator
 * armed it.
 */
export function bookingsSweepDue(state: BookingsState | null, nowMs: number): boolean {
  if (!state) return false;
  if (state.status === 'stopped') return false;
  if (state.status !== 'completed' || !state.completed_at) return true;
  const finished = Date.parse(state.completed_at);
  return !Number.isFinite(finished) || nowMs - finished >= BOOKINGS_INTERVAL_MS;
}

/** A booking the sweep asks about: the event and the metadata it holds now. */
export interface DueBooking {
  event_id: string;
  candidate_id: string;
  metadata: Record<string, unknown> | null;
}

/** What Greenhouse answered for one interview id. `row` is the v1-shaped interview, fed to persist. */
export interface GhBooking {
  status: string | null;
  row: unknown;
}

/** Greenhouse's answers for a batch of interview ids. */
export interface BookingsLookup {
  /** Every id Greenhouse still has, with its answer. An id not in it is gone. */
  found: Map<number, GhBooking>;
}

/** A stored event of the same application, read to judge whether a scorecard says a gone booking was held. */
export interface RelatedEvent {
  event_id: string;
  candidate_id: string;
  event_type: string;
  event_at: string;
  metadata: Record<string, unknown> | null;
}

export interface BookingsIO {
  /** Up to `limit` still-booked interview events (INTERVIEW_SCHEDULED, no cancelled_at) after `afterEventId`, in event_id order. */
  listDue(afterEventId: string | null, limit: number): Promise<DueBooking[]>;
  /** Greenhouse's answer per interview id. Any failure other than "not found" throws. */
  lookup(ghIds: number[]): Promise<BookingsLookup>;
  /** Scorecards and interview events of these applications (candidate ids), for cardBackedBooking. */
  related(candidateIds: string[]): Promise<RelatedEvent[]>;
  /** Persist Greenhouse's current rows (v1 shape) the way a scheduled_interviews page is persisted. */
  persistFound(rows: unknown[]): Promise<void>;
  /** Write these events' metadata (gone_seen_at, cancelled_at / gh_status), on still-booked rows only. Returns rows changed. */
  writeMarks(marks: Array<{ eventId: string; metadata: Record<string, unknown> }>): Promise<number>;
  /** Recompute rebook links for these applications (planRebooks). Returns rows changed. */
  relink(appIds: number[]): Promise<number>;
  /** Persist a patch of the sweep's state row. */
  save(patch: BookingsState): Promise<void>;
}

export interface BookingsClock {
  now(): number;
  outOfTime(): boolean;
}

export interface BookingsReport {
  checked: number;
  stillBooked: number;
  heldInGreenhouse: number;
  /** Marked cancelled, keyed by gh_status ('deleted' on the second sighting; 'skipped', 'to_be_scheduled'…). */
  cancelled: Record<string, number>;
  /** Seen gone, and not yet confirmed by a later sweep: flagged (gone_seen_at) only. */
  goneOnce: number;
  /** Gone or cancelled by status, but a scorecard says it was held: left booked. Keyed like `cancelled`. */
  cardBacked: Record<string, number>;
  otherStatus: Record<string, number>;
  relinked: number;
}

export interface BookingsStepResult {
  status: 'not_due' | 'paused' | 'completed' | 'stopped';
  /** What this invocation did; a stopped batch is not in it (nothing in it was written). */
  report: BookingsReport;
  /** Where a dry run stopped (out of time, or stopped): pass it back as `after` to continue. */
  nextAfter?: string | null;
  warning?: string;
  /** Why the sweep stopped. */
  stopReason?: 'safety' | 'max_cancel';
}

export interface BookingsOptions {
  /** Walk and report only: no Greenhouse rows persisted, nothing marked, no state written. */
  dryRun?: boolean;
  /** Start a sweep now even when not due or not armed (the operator's repair run). */
  force?: boolean;
  /** Dry run only: resume after this event_id. */
  after?: string | null;
  /** Stop before a batch would take this sweep's marks (seen gone once + cancelled) past this many. Null = no cap (the hourly sweep). */
  maxMarks?: number | null;
}

export function emptyBookingsReport(): BookingsReport {
  return { checked: 0, stillBooked: 0, heldInGreenhouse: 0, cancelled: {}, goneOnce: 0, cardBacked: {}, otherStatus: {}, relinked: 0 };
}

/** Marks a report counts against max_cancel: bookings flagged gone once plus bookings marked cancelled. */
export function reportMarks(r: Pick<BookingsReport, 'goneOnce' | 'cancelled'>): number {
  return r.goneOnce + Object.values(r.cancelled).reduce((s, n) => s + n, 0);
}

function addCounts(into: Record<string, number>, from: Record<string, number>): void {
  for (const [k, n] of Object.entries(from)) into[k] = (into[k] ?? 0) + n;
}

/** Add one report's counts into another. */
export function mergeBookingsReport(into: BookingsReport, from: BookingsReport): void {
  into.checked += from.checked;
  into.stillBooked += from.stillBooked;
  into.heldInGreenhouse += from.heldInGreenhouse;
  into.goneOnce += from.goneOnce;
  into.relinked += from.relinked;
  addCounts(into.cancelled, from.cancelled);
  addCounts(into.cardBacked, from.cardBacked);
  addCounts(into.otherStatus, from.otherStatus);
}

/** The metadata a cancelled booking carries: everything it had, plus when the sweep first saw it gone (or cancelled) and Greenhouse's status. */
export function cancelledMetadata(metadata: Record<string, unknown> | null, observedAt: string, ghStatus: string): Record<string, unknown> {
  const m = { ...(metadata ?? {}) };
  if (typeof m.cancelled_at !== 'string') m.cancelled_at = typeof m.gone_seen_at === 'string' ? m.gone_seen_at : observedAt;
  delete m.gone_seen_at;
  m.gh_status = ghStatus;
  return m;
}

const isoMs = (v: unknown): number | null => {
  if (typeof v !== 'string' || !v) return null;
  const t = Date.parse(v);
  return Number.isFinite(t) ? t : null;
};
const stepOf = (m: Record<string, unknown> | null): string | null => (m && m.gh_interview_id != null && m.gh_interview_id !== '' ? String(m.gh_interview_id) : null);
const panelOf = (m: Record<string, unknown> | null): string[] => (m && Array.isArray(m.interviewer_ids) ? (m.interviewer_ids as unknown[]).filter((x): x is string => typeof x === 'string') : []);
const INTERVIEW_EVENT_TYPES: ReadonlySet<string> = new Set(['INTERVIEW_SCHEDULED', 'INTERVIEW_COMPLETED', 'SCREEN_COMPLETED']);

/**
 * True when a scorecard says this booking was held: an interviewer on its
 * panel filed a card for its interview step at or after its start, and no
 * other sitting of the application (not cancelled, that interviewer on its
 * panel, the same step or none recorded, started by the time the card was
 * filed) could own that card. Then Greenhouse's "gone" or "cancelled" is not
 * taken: the booking stays booked, and the calendar pairs the card with it.
 */
export function cardBackedBooking(booking: DueBooking, related: readonly RelatedEvent[], nowMs: number): boolean {
  const m = booking.metadata ?? {};
  const start = isoMs(m.started_at);
  const step = stepOf(m);
  const panel = panelOf(m);
  if (start === null || start > nowMs || !step || panel.length === 0) return false;
  const others = related.filter((r) => r.candidate_id === booking.candidate_id && r.event_id !== booking.event_id
    && INTERVIEW_EVENT_TYPES.has(r.event_type)
    && !(r.event_type === 'INTERVIEW_SCHEDULED' && typeof r.metadata?.cancelled_at === 'string' && r.metadata.cancelled_at !== ''));
  for (const card of related) {
    if (card.event_type !== 'FEEDBACK_SUBMITTED' || card.candidate_id !== booking.candidate_id) continue;
    const who = typeof card.metadata?.interviewer_id === 'string' ? card.metadata.interviewer_id : null;
    const filed = isoMs(card.event_at);
    if (!who || !panel.includes(who) || stepOf(card.metadata) !== step || filed === null || filed < start) continue;
    const taken = others.some((o) => {
      const os = isoMs(o.metadata?.started_at) ?? isoMs(o.event_at);
      const ostep = stepOf(o.metadata);
      return panelOf(o.metadata).includes(who) && (!ostep || ostep === step) && os !== null && os <= filed;
    });
    if (!taken) return true;
  }
  return false;
}

/** Event types of an interview recorded as held. */
export const HELD_INTERVIEW_EVENT_TYPES: ReadonlySet<string> = new Set(['INTERVIEW_COMPLETED', 'SCREEN_COMPLETED']);

/**
 * A held interview Greenhouse now says did not take place.
 *
 * The sweep above only asks about bookings. A sitting recorded as held
 * (INTERVIEW_COMPLETED / SCREEN_COMPLETED) that Greenhouse later skipped or
 * sent back to be scheduled stayed held here: persist never downgrades a
 * completion, and v1 never listed those statuses. When Greenhouse lists it
 * with a status in BOOKING_CANCELLED_STATUSES, the row becomes the cancelled
 * booking it is: INTERVIEW_SCHEDULED dated by its start, with cancelled_at and
 * gh_status (cancelledMetadata), so every reader that leaves cancelled
 * bookings out leaves it out too. A scorecard that says it was held
 * (cardBackedBooking) wins: the row is left as it is. Null = no change.
 */
export function cancelledHeldPatch(
  held: RelatedEvent,
  ghStatus: string | null | undefined,
  related: readonly RelatedEvent[],
  nowMs: number,
): { event_type: 'INTERVIEW_SCHEDULED'; event_at: string; metadata: Record<string, unknown> } | null {
  const status = (ghStatus ?? '').trim().toLowerCase();
  if (!BOOKING_CANCELLED_STATUSES.has(status) || !HELD_INTERVIEW_EVENT_TYPES.has(held.event_type)) return null;
  if (cardBackedBooking(held, related, nowMs)) return null;
  const metadata = cancelledMetadata(held.metadata, new Date(nowMs).toISOString(), status);
  // A booking carries no scorecard headcount.
  delete metadata.scorecards_due;
  const startedAt = typeof metadata.started_at === 'string' && metadata.started_at ? metadata.started_at : held.event_at;
  return { event_type: 'INTERVIEW_SCHEDULED', event_at: startedAt, metadata };
}

/**
 * The v3 lookup: what /v3/interviews?ids= returns is found; an id it did not
 * return is gone (Greenhouse deleted it). A failed request throws, so an
 * outage never reads as gone; the safety stop and the second sighting guard
 * the rest.
 */
export async function lookupV3(
  ghIds: number[],
  fetchV3: (ids: number[]) => Promise<Map<number, GhBooking>>,
): Promise<BookingsLookup> {
  return { found: await fetchV3(ghIds) };
}

/**
 * Advance the sweep as far as the time budget allows. Resumable from the
 * state row (started_at, next_url). A dry run never touches the state row.
 */
export async function runBookingsStep(
  io: BookingsIO,
  initial: BookingsState | null,
  clock: BookingsClock,
  options: BookingsOptions = {},
): Promise<BookingsStepResult> {
  const report = emptyBookingsReport();
  const dryRun = options.dryRun === true;
  const maxMarks = typeof options.maxMarks === 'number' && Number.isFinite(options.maxMarks) && options.maxMarks >= 0 ? Math.floor(options.maxMarks) : null;
  // This sweep's totals from earlier invocations (zero for a sweep starting now).
  let baseSeen = 0;
  let baseMarks = 0;
  let after: string | null;
  if (dryRun) {
    after = options.after ?? null;
  } else {
    let state: BookingsState = { ...(initial ?? {}) };
    const fresh = state.status === 'completed' || state.status === 'stopped' || !state.started_at;
    if (fresh) {
      if (!options.force && !bookingsSweepDue(initial, clock.now())) return { status: 'not_due', report };
      state = { status: 'running', started_at: new Date(clock.now()).toISOString(), completed_at: null, next_url: null, rows_seen: 0, rows_persisted: 0, last_error: null };
      await io.save(state);
    } else {
      baseSeen = state.rows_seen ?? 0;
      baseMarks = state.rows_persisted ?? 0;
      await io.save({ status: 'running' });
    }
    after = state.next_url?.startsWith(BOOKINGS_CURSOR_PREFIX) ? state.next_url.slice(BOOKINGS_CURSOR_PREFIX.length) : null;
  }
  // Gone or cancelled answers seen by this invocation so far: a batch too
  // small to judge on its own is judged with them.
  let removedSoFar = 0;
  const stop = async (reason: 'safety' | 'max_cancel', warning: string): Promise<BookingsStepResult> => {
    if (!dryRun) await io.save({ status: 'stopped', last_error: warning });
    return { status: 'stopped', report, warning, nextAfter: after, stopReason: reason };
  };

  for (;;) {
    if (clock.outOfTime()) {
      if (!dryRun) await io.save({ status: 'paused', next_url: after ? `${BOOKINGS_CURSOR_PREFIX}${after}` : null });
      return { status: 'paused', report, nextAfter: after };
    }
    const due = await io.listDue(after, BOOKINGS_BATCH);
    if (due.length === 0) break;
    const parsed = due.map((d) => ({ due: d, ids: interviewEventIds(d.event_id) })).filter((x) => x.ids !== null) as Array<{ due: DueBooking; ids: { appId: number; ghId: number } }>;
    const lookup = await io.lookup(parsed.map((p) => p.ids.ghId));
    const nowMs = clock.now();
    const observedAt = new Date(nowMs).toISOString();
    const batch = emptyBookingsReport();
    const marks: Array<{ eventId: string; metadata: Record<string, unknown> }> = [];
    const found: unknown[] = [];
    const cancelledApps = new Set<number>();
    const removals: Array<{ due: DueBooking; appId: number; ghStatus: string; gone: boolean }> = [];
    /** The booking's metadata without an earlier "seen gone" flag, or null when it carries none. */
    const unflagged = (d: DueBooking): Record<string, unknown> | null => {
      if (typeof d.metadata?.gone_seen_at !== 'string') return null;
      const m = { ...d.metadata };
      delete m.gone_seen_at;
      return m;
    };
    for (const p of parsed) {
      batch.checked++;
      const answer = lookup.found.get(p.ids.ghId) ?? null;
      const verdict = bookingVerdict(answer);
      if (verdict === 'gone' || verdict === 'cancelled') {
        removals.push({ due: p.due, appId: p.ids.appId, gone: verdict === 'gone', ghStatus: verdict === 'gone' ? GH_STATUS_DELETED : (answer?.status ?? '').trim().toLowerCase() });
        continue;
      }
      // Greenhouse has it: a "seen gone" flag from an earlier sweep no longer holds.
      const cleared = unflagged(p.due);
      if (cleared) marks.push({ eventId: p.due.event_id, metadata: cleared });
      if (verdict === 'held') batch.heldInGreenhouse++;
      else if (verdict === 'booked') batch.stillBooked++;
      else {
        const status = (answer?.status ?? '').trim().toLowerCase() || 'none';
        batch.otherStatus[status] = (batch.otherStatus[status] ?? 0) + 1;
      }
      if (answer?.row) found.push(answer.row);
    }

    // Safety stop: Greenhouse answering "gone" or "cancelled" for most of a
    // batch is an outage or a broken filter, not a day's cancellations.
    const judged = batch.checked >= BOOKINGS_SAFETY_MIN_BATCH ? { checked: batch.checked, removed: removals.length } : { checked: report.checked + batch.checked, removed: removedSoFar + removals.length };
    if (judged.checked >= BOOKINGS_SAFETY_MIN_BATCH && judged.removed > judged.checked * BOOKINGS_SAFETY_MAX_GONE_SHARE) {
      return stop('safety', `safety stop: ${removals.length} of ${batch.checked} bookings in one batch are gone or cancelled in Greenhouse (${judged.removed} of ${judged.checked} counted with this run's earlier batches); nothing in the batch was marked`);
    }

    // A scorecard that says a gone or cancelled booking was held wins: it stays booked.
    if (removals.length > 0) {
      const related = await io.related([...new Set(removals.map((x) => x.due.candidate_id))]);
      for (const x of removals) {
        if (cardBackedBooking(x.due, related, nowMs)) {
          batch.cardBacked[x.ghStatus] = (batch.cardBacked[x.ghStatus] ?? 0) + 1;
          const cleared = unflagged(x.due);
          if (cleared) marks.push({ eventId: x.due.event_id, metadata: cleared });
          continue;
        }
        if (x.gone) {
          // A deletion is believed on the second sighting, a sweep later.
          const firstSeen = isoMs(x.due.metadata?.gone_seen_at);
          if (firstSeen === null || nowMs - firstSeen < BOOKINGS_GONE_CONFIRM_MS) {
            batch.goneOnce++;
            if (firstSeen === null) marks.push({ eventId: x.due.event_id, metadata: { ...(x.due.metadata ?? {}), gone_seen_at: observedAt } });
            continue;
          }
        }
        batch.cancelled[x.ghStatus] = (batch.cancelled[x.ghStatus] ?? 0) + 1;
        marks.push({ eventId: x.due.event_id, metadata: cancelledMetadata(x.due.metadata, observedAt, x.ghStatus) });
        cancelledApps.add(x.appId);
      }
    }

    // The operator's cap on one sweep's marks (flagged gone once + cancelled).
    if (maxMarks !== null && baseMarks + reportMarks(report) + reportMarks(batch) > maxMarks) {
      return stop('max_cancel', `stopped at max_cancel ${maxMarks}: this batch would take the sweep to ${baseMarks + reportMarks(report) + reportMarks(batch)} marked bookings; nothing in the batch was marked`);
    }

    if (!dryRun) {
      if (marks.length) await io.writeMarks(marks);
      if (found.length) await io.persistFound(found);
      if (cancelledApps.size) batch.relinked += await io.relink([...cancelledApps]);
    }
    removedSoFar += removals.length;
    mergeBookingsReport(report, batch);
    after = due[due.length - 1].event_id;
    if (!dryRun) {
      await io.save({
        next_url: `${BOOKINGS_CURSOR_PREFIX}${after}`,
        rows_seen: baseSeen + report.checked,
        rows_persisted: baseMarks + reportMarks(report),
      });
    }
  }
  if (!dryRun) await io.save({ status: 'completed', completed_at: new Date(clock.now()).toISOString(), next_url: null, last_error: null });
  return { status: 'completed', report, nextAfter: null };
}

// ----- Rebookings ------------------------------------------------------------

/** One interview event of an application, as planRebooks reads it. */
export interface BookingFact {
  eventId: string;
  /** Greenhouse application id: the step id is the job's interview kit, shared across applications. */
  appId: number;
  /** Greenhouse interview (occurrence) id: creation order within the application. */
  ghId: number;
  /** Greenhouse interview step (metadata.gh_interview_id); null rows are never linked. */
  stepId: string | null;
  /** metadata.started_at / ended_at (epoch ms); null when not recorded (never linked). */
  startMs: number | null;
  endMs: number | null;
  /** metadata.interviewer_ids. */
  interviewerIds: string[];
  /** A completion (Greenhouse marked it held). */
  held: boolean;
  /** metadata.cancelled_at is set. */
  cancelled: boolean;
  /** metadata.reschedule_count as stored (own moves plus anything inherited). */
  rescheduleCount: number;
  /** metadata.rebooked_from as stored. */
  rebookedFrom: string | null;
  /** metadata.inherited_reschedules as stored: the part of rescheduleCount a rebook link added. */
  inherited: number;
  /** An interviewer on this booking had declined (metadata.responses), as last recorded. */
  hadDecline: boolean;
  /** metadata.rebooked_after_decline as stored. */
  rebookedAfterDecline: boolean;
}

/** What one event's rebook fields should be. */
export interface RebookPlan {
  eventId: string;
  rebookedFrom: string | null;
  inherited: number;
  rescheduleCount: number;
  rebookedAfterDecline: boolean;
}

/**
 * Whether `next` replaced `prev` (both of one application and step, `prev`
 * created first): `prev` was cancelled and never held, `next` is not itself
 * cancelled, they are not parallel slots (starts at least
 * REBOOK_PARALLEL_WINDOW_MS apart and slots not overlapping), and they share
 * an interviewer. Unknown starts never link.
 */
export function rebookReplaces(prev: BookingFact, next: BookingFact): boolean {
  if (!prev.cancelled || prev.held || next.cancelled) return false;
  if (prev.startMs === null || next.startMs === null) return false;
  if (Math.abs(next.startMs - prev.startMs) < REBOOK_PARALLEL_WINDOW_MS) return false;
  const prevEnd = prev.endMs ?? prev.startMs;
  const nextEnd = next.endMs ?? next.startMs;
  if (next.startMs < prevEnd && prev.startMs < nextEnd) return false;
  return prev.interviewerIds.some((id) => next.interviewerIds.includes(id));
}

/**
 * The rebook fields every event should hold, returning only the events whose
 * stored values differ. Groups by application × step; within a group, in
 * Greenhouse id order, each booking takes as its predecessor the latest
 * earlier booking it replaces (rebookReplaces) that no other booking took. It
 * inherits that booking's moves plus one. Own moves (rescheduleCount −
 * inherited) are kept. A cancelled booking never has a predecessor, so there
 * are no chains.
 */
export function planRebooks(rows: BookingFact[]): RebookPlan[] {
  const groups = new Map<string, BookingFact[]>();
  for (const r of rows) {
    if (!r.stepId) continue;
    const key = `${r.appId}|${r.stepId}`;
    const list = groups.get(key);
    if (list) list.push(r); else groups.set(key, [r]);
  }
  const changes: RebookPlan[] = [];
  for (const list of groups.values()) {
    list.sort((a, b) => a.ghId - b.ghId);
    const total = new Map<string, number>();
    const claimed = new Set<string>();
    for (let i = 0; i < list.length; i++) {
      const r = list[i];
      const own = Math.max(0, r.rescheduleCount - Math.max(0, r.inherited));
      let link: BookingFact | null = null;
      for (let j = i - 1; j >= 0 && !link; j--) {
        if (!claimed.has(list[j].eventId) && rebookReplaces(list[j], r)) link = list[j];
      }
      if (link) claimed.add(link.eventId);
      const inherited = link ? (total.get(link.eventId) ?? 0) + 1 : 0;
      const count = own + inherited;
      total.set(r.eventId, count);
      const plan: RebookPlan = {
        eventId: r.eventId,
        rebookedFrom: link ? link.eventId : null,
        inherited,
        rescheduleCount: count,
        rebookedAfterDecline: link ? link.hadDecline : false,
      };
      if (plan.rebookedFrom !== r.rebookedFrom || plan.inherited !== Math.max(0, r.inherited) || plan.rescheduleCount !== r.rescheduleCount || plan.rebookedAfterDecline !== r.rebookedAfterDecline) {
        changes.push(plan);
      }
    }
  }
  return changes;
}

/** A BookingFact from a stored interview event; null for events that are not Greenhouse interviews. */
export function bookingFactOf(row: { event_id: string; event_type: string; metadata: Record<string, unknown> | null }): BookingFact | null {
  const ids = interviewEventIds(row.event_id);
  if (!ids) return null;
  const m = row.metadata ?? {};
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
  const responses = m.responses && typeof m.responses === 'object' ? Object.values(m.responses as Record<string, unknown>) : [];
  return {
    eventId: row.event_id,
    appId: ids.appId,
    ghId: ids.ghId,
    stepId: stepOf(m),
    startMs: isoMs(m.started_at),
    endMs: isoMs(m.ended_at),
    interviewerIds: panelOf(m),
    held: row.event_type !== 'INTERVIEW_SCHEDULED',
    cancelled: typeof m.cancelled_at === 'string' && m.cancelled_at !== '',
    rescheduleCount: num(m.reschedule_count),
    rebookedFrom: typeof m.rebooked_from === 'string' ? m.rebooked_from : null,
    inherited: num(m.inherited_reschedules),
    hadDecline: responses.includes('declined'),
    rebookedAfterDecline: m.rebooked_after_decline === true,
  };
}

/** The metadata after applying a plan. Absent link fields are removed, not set to null. */
export function rebookedMetadata(metadata: Record<string, unknown> | null, plan: RebookPlan): Record<string, unknown> {
  const m = { ...(metadata ?? {}) };
  m.reschedule_count = plan.rescheduleCount;
  if (plan.rebookedFrom) {
    m.rebooked_from = plan.rebookedFrom;
    m.inherited_reschedules = plan.inherited;
  } else {
    delete m.rebooked_from;
    delete m.inherited_reschedules;
  }
  if (plan.rebookedAfterDecline) m.rebooked_after_decline = true; else delete m.rebooked_after_decline;
  return m;
}
