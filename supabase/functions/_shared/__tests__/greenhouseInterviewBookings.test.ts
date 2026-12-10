// Deno test suite for the cancelled-bookings sweep and rebook links.
//
// Run with:
//   deno test supabase/functions/_shared/__tests__/greenhouseInterviewBookings.test.ts
//
// The same file also runs under Jest (src/lib/__tests__/greenhouseInterviewBookings.test.ts
// maps Deno.test onto Jest's test), so it uses no Deno-only imports.

import {
  BOOKINGS_BATCH,
  BOOKINGS_CURSOR_PREFIX,
  BOOKINGS_GONE_CONFIRM_MS,
  BOOKINGS_INTERVAL_MS,
  REBOOK_PARALLEL_WINDOW_MS,
  bookingFactOf,
  bookingVerdict,
  bookingsSweepDue,
  cancelledMetadata,
  cardBackedBooking,
  interviewEventIds,
  lookupV3,
  planRebooks,
  rebookedMetadata,
  runBookingsStep,
  type BookingFact,
  type BookingsIO,
  type BookingsState,
  type DueBooking,
  type GhBooking,
  type RelatedEvent,
} from '../greenhouseInterviewBookings.ts';

declare const Deno: { test: (name: string, fn: () => void | Promise<void>) => void };

function assertEquals(actual: unknown, expected: unknown, msg = ''): void {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) throw new Error(`${msg}\n  expected: ${e}\n  actual:   ${a}`);
}

const DAY = 24 * 3600 * 1000;
const T0 = Date.parse('2026-09-14T15:00:00Z');
/** A booking fact: application 1, step 601, interviewer gh-hm-1, starting `day` days after T0 (one hour long). */
const fact = (over: Partial<BookingFact> & { eventId: string; ghId: number; day?: number }): BookingFact => {
  const { day = 0, ...rest } = over;
  return {
    appId: 1, stepId: '601', startMs: T0 + day * DAY, endMs: T0 + day * DAY + 3600000, interviewerIds: ['gh-hm-1'],
    held: false, cancelled: false, rescheduleCount: 0, rebookedFrom: null, inherited: 0, hadDecline: false, rebookedAfterDecline: false,
    ...rest,
  };
};

Deno.test('verdict: gone, cancelled statuses, held, booked, other', () => {
  assertEquals(bookingVerdict(null), 'gone');
  assertEquals(bookingVerdict({ status: 'skipped' }), 'cancelled');
  assertEquals(bookingVerdict({ status: 'to_be_scheduled' }), 'cancelled');
  assertEquals(bookingVerdict({ status: 'complete' }), 'held');
  assertEquals(bookingVerdict({ status: 'awaiting_feedback' }), 'held');
  assertEquals(bookingVerdict({ status: 'scheduled' }), 'booked');
  assertEquals(bookingVerdict({ status: 'collect_feedback' }), 'other');
  assertEquals(bookingVerdict({ status: null }), 'other');
});

Deno.test('interview event ids parse; anything else is null', () => {
  assertEquals(interviewEventIds('gh-evt-101-int-72'), { appId: 101, ghId: 72 });
  assertEquals(interviewEventIds('gh-evt-101-stage-SCREEN'), null);
  assertEquals(interviewEventIds('gh-evt-101-fb-9'), null);
});

Deno.test('the sweep is never due before it is armed; hourly after', () => {
  const now = Date.parse('2026-10-07T12:00:00Z');
  assertEquals(bookingsSweepDue(null, now), false);
  assertEquals(bookingsSweepDue({ status: 'paused', started_at: '2026-10-07T11:59:00Z' }, now), true);
  assertEquals(bookingsSweepDue({ status: 'completed', completed_at: new Date(now - BOOKINGS_INTERVAL_MS + 1000).toISOString() }, now), false);
  assertEquals(bookingsSweepDue({ status: 'completed', completed_at: new Date(now - BOOKINGS_INTERVAL_MS).toISOString() }, now), true);
  assertEquals(bookingsSweepDue({ status: 'stopped', started_at: '2026-10-07T00:00:00Z' }, now), false);
});

Deno.test('cancelled metadata keeps the first observation and everything else', () => {
  const m = cancelledMetadata({ reschedule_count: 2, cancelled_at: '2026-10-01T00:00:00Z' }, '2026-10-07T00:00:00Z', 'deleted');
  assertEquals(m, { reschedule_count: 2, cancelled_at: '2026-10-01T00:00:00Z', gh_status: 'deleted' });
  assertEquals(cancelledMetadata(null, '2026-10-07T00:00:00Z', 'skipped'), { cancelled_at: '2026-10-07T00:00:00Z', gh_status: 'skipped' });
  // A booking first seen gone earlier is cancelled as of that first sighting.
  assertEquals(cancelledMetadata({ gone_seen_at: '2026-10-07T10:00:00Z' }, '2026-10-07T12:00:00Z', 'deleted'), { cancelled_at: '2026-10-07T10:00:00Z', gh_status: 'deleted' });
});

Deno.test('rebook: a booking after a cancelled one on the same step is counted once', () => {
  const rows = [
    fact({ eventId: 'gh-evt-1-int-10', ghId: 10, cancelled: true, rescheduleCount: 1 }),
    fact({ eventId: 'gh-evt-1-int-11', ghId: 11, day: 2 }),
  ];
  const plan = planRebooks(rows);
  assertEquals(plan, [{ eventId: 'gh-evt-1-int-11', rebookedFrom: 'gh-evt-1-int-10', inherited: 2, rescheduleCount: 2, rebookedAfterDecline: false }]);
  // Applied, a second run changes nothing: counted once.
  const applied = rows.map((r) => (r.eventId === 'gh-evt-1-int-11' ? { ...r, rebookedFrom: 'gh-evt-1-int-10', inherited: 2, rescheduleCount: 2 } : r));
  assertEquals(planRebooks(applied), []);
});

Deno.test('rebook: never across applications that share the job\'s interview step', () => {
  // The reviewer's reproduction: app 100's cancelled int-5000 and app 101's int-5001, both on step 900.
  const rows = [
    fact({ eventId: 'gh-evt-100-int-5000', appId: 100, ghId: 5000, stepId: '900', cancelled: true }),
    fact({ eventId: 'gh-evt-101-int-5001', appId: 101, ghId: 5001, stepId: '900', day: 2 }),
  ];
  assertEquals(planRebooks(rows), []);
  // And a stale cross-application link is undone.
  const stale = [rows[0], { ...rows[1], rebookedFrom: 'gh-evt-100-int-5000', inherited: 1, rescheduleCount: 1 }];
  assertEquals(planRebooks(stale), [{ eventId: 'gh-evt-101-int-5001', rebookedFrom: null, inherited: 0, rescheduleCount: 0, rebookedAfterDecline: false }]);
  // Each application still links its own rebooking, whatever else is in the call.
  const both = [...rows, fact({ eventId: 'gh-evt-100-int-5002', appId: 100, ghId: 5002, stepId: '900', day: 3 })];
  assertEquals(planRebooks(both).map((p) => [p.eventId, p.rebookedFrom]), [['gh-evt-100-int-5002', 'gh-evt-100-int-5000']]);
});

Deno.test('rebook: own moves on the new booking are kept beside the inherited count', () => {
  const rows = [
    fact({ eventId: 'a', ghId: 10, cancelled: true }),
    fact({ eventId: 'b', ghId: 11, rescheduleCount: 1, day: 2 }),
  ];
  assertEquals(planRebooks(rows)[0].rescheduleCount, 2);
});

Deno.test('rebook: two sittings both held are separate sittings, never a reschedule', () => {
  assertEquals(planRebooks([
    fact({ eventId: 'a', ghId: 10, held: true }),
    fact({ eventId: 'b', ghId: 11, held: true, day: 2 }),
  ]), []);
});

Deno.test('rebook: a different step, or no step, never links', () => {
  assertEquals(planRebooks([
    fact({ eventId: 'a', ghId: 10, cancelled: true, stepId: '601' }),
    fact({ eventId: 'b', ghId: 11, stepId: '602', day: 2 }),
    fact({ eventId: 'c', ghId: 12, stepId: null, day: 2 }),
  ]), []);
});

Deno.test('rebook: split-panel slots of one step on one day are parallel slots, never rebookings', () => {
  // Three back-to-back 30-minute slots of one step, each with its own interviewer, all cancelled.
  const slot = (id: number, minutes: number, who: string, cancelled = true) => fact({
    eventId: `gh-evt-1-int-${id}`, ghId: id, cancelled, interviewerIds: [who],
    startMs: T0 + minutes * 60000, endMs: T0 + (minutes + 30) * 60000,
  });
  assertEquals(planRebooks([slot(1, 0, 'gh-hm-1'), slot(2, 30, 'gh-hm-2'), slot(3, 60, 'gh-hm-3')]), []);
  // One slot removed (an interviewer swap) and the panel otherwise held: the next slot is not its rebooking.
  assertEquals(planRebooks([slot(1, 0, 'gh-hm-1'), slot(2, 30, 'gh-hm-2', false), slot(3, 60, 'gh-hm-3', false), slot(4, 0, 'gh-hm-4', false)]), []);
  // Even the same interviewer, within the window: a parallel slot.
  assertEquals(planRebooks([slot(1, 0, 'gh-hm-1'), slot(2, 60, 'gh-hm-1', false)]), []);
  // Just outside the window, same interviewer: a rebooking.
  const later = fact({ eventId: 'gh-evt-1-int-5', ghId: 5, startMs: T0 + REBOOK_PARALLEL_WINDOW_MS, endMs: T0 + REBOOK_PARALLEL_WINDOW_MS + 1800000 });
  assertEquals(planRebooks([slot(1, 0, 'gh-hm-1'), later]).map((p) => p.rebookedFrom), ['gh-evt-1-int-1']);
});

Deno.test('rebook: a new booking with none of the cancelled booking\'s interviewers is not its rebooking', () => {
  assertEquals(planRebooks([
    fact({ eventId: 'a', ghId: 10, cancelled: true, interviewerIds: ['gh-hm-1'] }),
    fact({ eventId: 'b', ghId: 11, day: 7, interviewerIds: ['gh-hm-2'] }),
  ]), []);
});

Deno.test('rebook: two cancelled bookings never chain; the live booking takes the latest one', () => {
  const rows = [
    fact({ eventId: 'c', ghId: 12, day: 4 }),
    fact({ eventId: 'a', ghId: 10, cancelled: true }),
    fact({ eventId: 'b', ghId: 11, cancelled: true, day: 2, rescheduleCount: 1 }),
  ];
  assertEquals(planRebooks(rows).map((p) => [p.eventId, p.rebookedFrom, p.rescheduleCount]), [['c', 'b', 2]]);
  // A stored chain link on a cancelled booking is undone.
  const stale = [rows[1], { ...rows[2], rebookedFrom: 'a', inherited: 1, rescheduleCount: 2 }];
  assertEquals(planRebooks(stale), [{ eventId: 'b', rebookedFrom: null, inherited: 0, rescheduleCount: 1, rebookedAfterDecline: false }]);
});

Deno.test('rebook: a cancelled booking is replaced at most once', () => {
  const plan = planRebooks([
    fact({ eventId: 'a', ghId: 10, cancelled: true }),
    fact({ eventId: 'b', ghId: 11, day: 2 }),
    fact({ eventId: 'c', ghId: 12, day: 5 }),
  ]);
  assertEquals(plan.map((p) => [p.eventId, p.rebookedFrom]), [['b', 'a']]);
});

Deno.test('rebook: an unknown start never links', () => {
  assertEquals(planRebooks([
    fact({ eventId: 'a', ghId: 10, cancelled: true, startMs: null }),
    fact({ eventId: 'b', ghId: 11, day: 2 }),
  ]), []);
});

Deno.test('rebook: a revoked cancellation undoes the link', () => {
  const rows = [
    fact({ eventId: 'a', ghId: 10, cancelled: false }),
    fact({ eventId: 'b', ghId: 11, day: 2, rebookedFrom: 'a', inherited: 1, rescheduleCount: 1 }),
  ];
  assertEquals(planRebooks(rows), [{ eventId: 'b', rebookedFrom: null, inherited: 0, rescheduleCount: 0, rebookedAfterDecline: false }]);
  const m = rebookedMetadata({ rebooked_from: 'a', inherited_reschedules: 1, reschedule_count: 1, interview_name: 'Onsite' }, planRebooks(rows)[0]);
  assertEquals(m, { reschedule_count: 0, interview_name: 'Onsite' });
});

Deno.test('rebook: an earlier interviewer decline on the cancelled booking is recorded as a fact', () => {
  const plan = planRebooks([
    fact({ eventId: 'a', ghId: 10, cancelled: true, hadDecline: true }),
    fact({ eventId: 'b', ghId: 11, day: 2 }),
  ]);
  assertEquals(plan[0].rebookedAfterDecline, true);
});

Deno.test('booking facts read the stored event', () => {
  const f = bookingFactOf({ event_id: 'gh-evt-5-int-9', event_type: 'INTERVIEW_COMPLETED', metadata: { gh_interview_id: 601, reschedule_count: 3, inherited_reschedules: 1, rebooked_from: 'gh-evt-5-int-8', responses: { 'gh-hm-1': 'declined' }, interviewer_ids: ['gh-hm-1'], started_at: '2026-09-14T15:00:00Z', ended_at: '2026-09-14T16:00:00Z' } });
  assertEquals(f, { eventId: 'gh-evt-5-int-9', appId: 5, ghId: 9, stepId: '601', startMs: T0, endMs: T0 + 3600000, interviewerIds: ['gh-hm-1'], held: true, cancelled: false, rescheduleCount: 3, rebookedFrom: 'gh-evt-5-int-8', inherited: 1, hadDecline: true, rebookedAfterDecline: false });
  assertEquals(bookingFactOf({ event_id: 'gh-evt-5-stage-SCREEN', event_type: 'STAGE_CHANGE', metadata: null }), null);
});

// ----- Scorecards that say a gone booking was held ----------------------------

const due = (app: number, id: number, over: Record<string, unknown> = {}): DueBooking => ({
  event_id: `gh-evt-${app}-int-${id}`, candidate_id: `gh-app-${app}`,
  metadata: { gh_interview_id: 601, interviewer_ids: ['gh-hm-1'], started_at: '2026-09-24T17:00:00Z', ended_at: '2026-09-24T18:00:00Z', reschedule_count: 0, ...over },
});
const card = (app: number, id: number, filed: string, over: Record<string, unknown> = {}): RelatedEvent => ({
  event_id: `gh-evt-${app}-fb-${id}`, candidate_id: `gh-app-${app}`, event_type: 'FEEDBACK_SUBMITTED', event_at: filed,
  metadata: { gh_interview_id: 601, interviewer_id: 'gh-hm-1', ...over },
});
const NOW_MS = Date.parse('2026-10-07T12:00:00Z');

Deno.test('card-backed: the only sitting of its step, a panel card filed after it started', () => {
  const b = due(1, 10);
  assertEquals(cardBackedBooking(b, [card(1, 1, '2026-09-25T17:57:00Z')], NOW_MS), true);
  // Filed before it started, another step, someone off the panel, another application: not evidence.
  assertEquals(cardBackedBooking(b, [card(1, 1, '2026-09-24T16:00:00Z')], NOW_MS), false);
  assertEquals(cardBackedBooking(b, [card(1, 1, '2026-09-25T17:57:00Z', { gh_interview_id: 602 })], NOW_MS), false);
  assertEquals(cardBackedBooking(b, [card(1, 1, '2026-09-25T17:57:00Z', { interviewer_id: 'gh-hm-9' })], NOW_MS), false);
  assertEquals(cardBackedBooking(b, [card(2, 1, '2026-09-25T17:57:00Z')], NOW_MS), false);
  // A future booking cannot have been held.
  assertEquals(cardBackedBooking(due(1, 10, { started_at: '2026-10-09T17:00:00Z' }), [card(1, 1, '2026-10-08T17:57:00Z')], NOW_MS), false);
});

Deno.test('card-backed: not when another sitting of the step could own the card', () => {
  const b = due(1, 10);
  const later: RelatedEvent = { event_id: 'gh-evt-1-int-11', candidate_id: 'gh-app-1', event_type: 'INTERVIEW_COMPLETED', event_at: '2026-09-26T18:00:00Z', metadata: { gh_interview_id: 601, interviewer_ids: ['gh-hm-1'], started_at: '2026-09-26T17:00:00Z' } };
  assertEquals(cardBackedBooking(b, [card(1, 1, '2026-09-26T19:00:00Z'), later], NOW_MS), false);
  // A cancelled other booking takes nothing.
  const cancelledOther: RelatedEvent = { ...later, event_type: 'INTERVIEW_SCHEDULED', metadata: { ...later.metadata, cancelled_at: '2026-09-27T00:00:00Z' } };
  assertEquals(cardBackedBooking(b, [card(1, 1, '2026-09-26T19:00:00Z'), cancelledOther], NOW_MS), true);
});

// ----- v3 lookups -------------------------------------------------------------

Deno.test('v3 lookup: what v3 returns is found; an id it did not return is gone', async () => {
  const v3 = async (ids: number[]) => new Map<number, GhBooking>(ids.filter((id) => id === 1).map((id) => [id, { status: 'scheduled', row: { id } }]));
  const out = await lookupV3([1, 2, 3], v3);
  assertEquals([...out.found.keys()], [1]);
  assertEquals([1, 2, 3].map((id) => bookingVerdict(out.found.get(id) ?? null)), ['booked', 'gone', 'gone']);
  // A failed request is never an answer: it throws, and nothing reads as gone.
  let threw = false;
  try { await lookupV3([1], async () => { throw new Error('HTTP 503'); }); } catch { threw = true; }
  assertEquals(threw, true);
});

// ----- The sweep, against a fake Greenhouse and events table -----------------

/**
 * A fake events table and Greenhouse. `greenhouse` holds what Greenhouse still
 * has; an id missing from it is gone.
 */
function fakeIO(rows: DueBooking[], greenhouse: Map<number, GhBooking>, extra: { related?: RelatedEvent[] } = {}) {
  const state: BookingsState = {};
  const table = new Map(rows.map((r) => [r.event_id, { ...r, metadata: { ...(r.metadata ?? {}) } as Record<string, unknown> }]));
  const writes: string[] = [];
  const persisted: unknown[] = [];
  const relinked: number[][] = [];
  const io: BookingsIO = {
    async listDue(after, limit) {
      return [...table.values()]
        .filter((d) => typeof d.metadata.cancelled_at !== 'string' && (!after || d.event_id > after))
        .sort((a, b) => (a.event_id < b.event_id ? -1 : 1)).slice(0, limit)
        .map((d) => ({ ...d, metadata: { ...d.metadata } }));
    },
    async lookup(ids) {
      const found = new Map<number, GhBooking>();
      for (const id of ids) { const g = greenhouse.get(id); if (g) found.set(id, g); }
      return { found };
    },
    async related(candidateIds) { return (extra.related ?? []).filter((r) => candidateIds.includes(r.candidate_id)); },
    async persistFound(found) { persisted.push(...found); },
    async writeMarks(marks) { for (const m of marks) { writes.push(m.eventId); table.get(m.eventId)!.metadata = { ...m.metadata }; } return marks.length; },
    async relink(appIds) { relinked.push(appIds); return appIds.length; },
    async save(patch) { Object.assign(state, patch); },
  };
  const meta = (eventId: string) => table.get(eventId)!.metadata;
  return { io, state, writes, persisted, relinked, meta };
}
const T_SWEEP = Date.parse('2026-10-07T12:00:00Z');
const clock = (outAfter = Infinity, at = T_SWEEP) => {
  let calls = 0;
  return { now: () => at, outOfTime: () => ++calls > outAfter };
};
const booking = (app: number, id: number, over: Record<string, unknown> = {}): DueBooking => ({ event_id: `gh-evt-${app}-int-${id}`, candidate_id: `gh-app-${app}`, metadata: { gh_interview_id: 601, reschedule_count: 0, ...over } });
const cancelledCount = (r: { cancelled: Record<string, number> }) => Object.values(r.cancelled).reduce((a, b) => a + b, 0);

Deno.test('sweep: a gone booking is flagged on the first sighting and cancelled only on a later sweep', async () => {
  const f = fakeIO([booking(1, 10)], new Map());
  const first = await runBookingsStep(f.io, null, clock(), { force: true });
  assertEquals([first.report.goneOnce, cancelledCount(first.report)], [1, 0]);
  assertEquals(f.meta('gh-evt-1-int-10'), { gh_interview_id: 601, reschedule_count: 0, gone_seen_at: '2026-10-07T12:00:00.000Z' });
  assertEquals(f.relinked, []);
  // Too soon: still only flagged, nothing rewritten.
  const soon = await runBookingsStep(f.io, null, clock(Infinity, T_SWEEP + BOOKINGS_GONE_CONFIRM_MS - 1000), { force: true });
  assertEquals([soon.report.goneOnce, cancelledCount(soon.report), f.writes.length], [1, 0, 1]);
  // A sweep later: cancelled as of the first sighting.
  const later = await runBookingsStep(f.io, null, clock(Infinity, T_SWEEP + BOOKINGS_GONE_CONFIRM_MS), { force: true });
  assertEquals(later.report.cancelled, { deleted: 1 });
  assertEquals(f.meta('gh-evt-1-int-10'), { gh_interview_id: 601, reschedule_count: 0, cancelled_at: '2026-10-07T12:00:00.000Z', gh_status: 'deleted' });
  assertEquals(f.relinked, [[1]]);
});

Deno.test('sweep: a flagged booking Greenhouse lists again loses the flag', async () => {
  const f = fakeIO([booking(1, 10, { gone_seen_at: '2026-10-07T09:00:00Z' }), booking(2, 20, { gone_seen_at: '2026-10-07T09:00:00Z' })], new Map([
    [10, { status: 'scheduled', row: { id: 10 } }],
    [20, { status: 'collect_feedback', row: { id: 20 } }],
  ]));
  await runBookingsStep(f.io, null, clock(), { force: true });
  assertEquals([f.meta('gh-evt-1-int-10').gone_seen_at, f.meta('gh-evt-2-int-20').gone_seen_at], [undefined, undefined]);
});

Deno.test('sweep: status cancellations are marked at once; held and booked go through persist', async () => {
  const rows = [booking(1, 11), booking(2, 20), booking(3, 30), booking(4, 40)];
  const gh = new Map<number, GhBooking>([
    [11, { status: 'skipped', row: null }],
    [20, { status: 'awaiting_feedback', row: { id: 20 } }],
    [30, { status: 'scheduled', row: { id: 30 } }],
    [40, { status: 'collect_feedback', row: { id: 40 } }],
  ]);
  const f = fakeIO(rows, gh);
  const result = await runBookingsStep(f.io, { status: 'completed', completed_at: '2026-10-07T10:00:00Z', started_at: '2026-10-07T09:00:00Z' }, clock());
  assertEquals(result.status, 'completed');
  assertEquals(f.writes, ['gh-evt-1-int-11']);
  assertEquals(result.report.cancelled, { skipped: 1 });
  assertEquals(result.report.heldInGreenhouse, 1);
  assertEquals(result.report.stillBooked, 1);
  assertEquals(result.report.otherStatus, { collect_feedback: 1 });
  assertEquals(f.persisted, [{ id: 20 }, { id: 30 }, { id: 40 }]);
  assertEquals(f.relinked, [[1]]);
  assertEquals(f.state.status, 'completed');
  assertEquals([f.state.rows_seen, f.state.rows_persisted], [4, 1]);
});

Deno.test('sweep: a gone or skipped booking a scorecard says was held is left booked and counted', async () => {
  const rows = [
    { ...due(1, 10), metadata: { ...due(1, 10).metadata, gone_seen_at: '2026-10-06T00:00:00Z' } },
    due(2, 20),
  ];
  const f = fakeIO(rows, new Map([[20, { status: 'skipped', row: null }]]), { related: [card(1, 1, '2026-09-25T17:57:00Z'), card(2, 2, '2026-09-25T17:57:00Z')] });
  const result = await runBookingsStep(f.io, null, clock(), { force: true });
  assertEquals(result.report.cardBacked, { deleted: 1, skipped: 1 });
  assertEquals([result.report.goneOnce, cancelledCount(result.report)], [0, 0]);
  assertEquals(typeof f.meta('gh-evt-1-int-10').cancelled_at, 'undefined');
  assertEquals(typeof f.meta('gh-evt-1-int-10').gone_seen_at, 'undefined');
  assertEquals(typeof f.meta('gh-evt-2-int-20').cancelled_at, 'undefined');
});

Deno.test('sweep: a dry run reports and writes nothing', async () => {
  const f = fakeIO([booking(1, 10), booking(2, 20)], new Map([[20, { status: 'scheduled', row: { id: 20 } }]]));
  const result = await runBookingsStep(f.io, null, clock(), { dryRun: true });
  assertEquals(result.report.goneOnce, 1);
  assertEquals([f.writes.length, f.persisted.length, f.relinked.length, Object.keys(f.state).length], [0, 0, 0, 0]);
});

Deno.test('sweep: never runs unarmed; an operator run arms it', async () => {
  const f = fakeIO([booking(1, 10)], new Map());
  assertEquals((await runBookingsStep(f.io, null, clock())).status, 'not_due');
  assertEquals(f.writes, []);
  assertEquals((await runBookingsStep(f.io, null, clock(), { force: true })).status, 'completed');
  assertEquals(f.writes, ['gh-evt-1-int-10']);
});

Deno.test('sweep: safety stop when a batch is mostly gone (a Greenhouse outage answering 404); the batch is not in the report', async () => {
  const rows = Array.from({ length: 12 }, (_, i) => booking(1, 100 + i));
  const f = fakeIO(rows, new Map([[100, { status: 'scheduled', row: { id: 100 } }]]));
  const result = await runBookingsStep(f.io, null, clock(), { force: true });
  assertEquals([result.status, result.stopReason], ['stopped', 'safety']);
  assertEquals(f.writes, []);
  assertEquals(f.state.status, 'stopped');
  assertEquals([result.report.checked, result.report.goneOnce], [0, 0]);
});

Deno.test('sweep: status cancellations count toward the safety stop', async () => {
  const rows = Array.from({ length: 12 }, (_, i) => booking(1, 100 + i));
  const gh = new Map<number, GhBooking>(rows.map((r, i) => [100 + i, { status: i < 11 ? 'to_be_scheduled' : 'scheduled', row: null }]));
  const f = fakeIO(rows, gh);
  const result = await runBookingsStep(f.io, null, clock(), { force: true });
  assertEquals(result.status, 'stopped');
  assertEquals(f.writes, []);
});

Deno.test('sweep: a small last batch is judged with the batches before it', async () => {
  // A full healthy batch, then 5 of 5 gone: 5 of 55 is no outage.
  const healthy = Array.from({ length: BOOKINGS_BATCH }, (_, i) => booking(1, 1000 + i));
  const tail = Array.from({ length: 5 }, (_, i) => booking(2, 2000 + i));
  const gh = new Map<number, GhBooking>(healthy.map((_, i) => [1000 + i, { status: 'scheduled', row: {} }]));
  const ok = await runBookingsStep(fakeIO([...healthy, ...tail], gh).io, null, clock(), { force: true });
  assertEquals([ok.status, ok.report.goneOnce], ['completed', 5]);
  // 40 of 50 gone is not over the share; 5 of 5 more takes the run to 45 of 55, which is.
  const gh2 = new Map<number, GhBooking>(healthy.map((_, i) => [1000 + i, { status: 'scheduled', row: {} }]));
  for (let i = 0; i < 40; i++) gh2.delete(1000 + i);
  const f2 = fakeIO([...healthy, ...tail], gh2);
  const stopped = await runBookingsStep(f2.io, null, clock(), { force: true });
  assertEquals([stopped.status, stopped.report.goneOnce, f2.writes.length], ['stopped', 40, 40]);
  // A whole sweep under the minimum is too small to tell an outage from cancellations: not judged.
  const small = Array.from({ length: 9 }, (_, i) => booking(3, 3000 + i));
  const f = fakeIO(small, new Map());
  assertEquals((await runBookingsStep(f.io, null, clock(), { force: true })).status, 'completed');
  assertEquals(f.writes.length, 9);
});

Deno.test('sweep: max_cancel stops before a batch would take the sweep past it, across invocations', async () => {
  const rows = Array.from({ length: BOOKINGS_BATCH + 5 }, (_, i) => booking(1, 1000 + i));
  // 5 gone in each half: the first batch (50) has 5 gone, the second (5) is all gone.
  const gh = new Map<number, GhBooking>(rows.map((_, i) => [1000 + i, { status: 'scheduled', row: {} }]));
  for (const i of [0, 1, 2, 3, 4, 50, 51, 52, 53, 54]) gh.delete(1000 + i);
  const f = fakeIO(rows, gh);
  const first = await runBookingsStep(f.io, null, clock(1), { force: true, maxMarks: 9 });
  assertEquals([first.status, first.report.goneOnce, f.state.rows_persisted], ['paused', 5, 5]);
  const second = await runBookingsStep(f.io, { ...f.state }, clock(), { force: true, maxMarks: 9 });
  assertEquals([second.status, second.stopReason, second.report.goneOnce], ['stopped', 'max_cancel', 0]);
  assertEquals(f.writes.length, 5);
  assertEquals(f.state.status, 'stopped');
  // Within the cap, it completes.
  const g = fakeIO(rows, gh);
  assertEquals((await runBookingsStep(g.io, null, clock(), { force: true, maxMarks: 10 })).status, 'completed');
});

Deno.test('sweep: resumes behind its cursor across invocations; a new sweep counts from zero', async () => {
  const rows = Array.from({ length: BOOKINGS_BATCH + 5 }, (_, i) => booking(1, 1000 + i));
  const gh = new Map<number, GhBooking>(rows.map((d) => [interviewEventIds(d.event_id)!.ghId, { status: 'scheduled', row: {} }]));
  const f = fakeIO(rows, gh);
  const first = await runBookingsStep(f.io, null, clock(1), { force: true });
  assertEquals(first.status, 'paused');
  assertEquals(f.state.next_url, `${BOOKINGS_CURSOR_PREFIX}${rows[BOOKINGS_BATCH - 1].event_id}`);
  const second = await runBookingsStep(f.io, { ...f.state }, clock());
  assertEquals(second.status, 'completed');
  assertEquals(second.report.checked, 5);
  assertEquals(f.state.rows_seen, BOOKINGS_BATCH + 5);
  // The next sweep starts its counts again.
  await runBookingsStep(f.io, { ...f.state }, clock(Infinity, T_SWEEP + BOOKINGS_INTERVAL_MS));
  assertEquals(f.state.rows_seen, BOOKINGS_BATCH + 5);
});
