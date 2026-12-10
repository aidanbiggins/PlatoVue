/**
 * @jest-environment node
 */
// Reschedules and cancelled bookings through the REAL persist code of
// greenhouse-backfill/index.ts (lifted out by name, the scripts/test-greenhouse-*
// pattern), against an in-memory events table. Every scenario runs twice:
// once on v1 /scheduled_interviews rows and once on v3 /interviews rows
// mapped by the adapter (interviewToV1), since scheduled_interviews is still
// on v1 and moves to v3 at the cutover.
import * as fs from 'fs';
import * as path from 'path';
import * as vm from 'vm';
import * as ts from 'typescript';
import { resolveInterviewStage, scheduledInterviewStep } from '../../../supabase/functions/_shared/greenhouseInterviewStage';
import { groupInterviewers, interviewToV1, type InterviewLookups, type V3Interview } from '../../../supabase/functions/_shared/greenhouseV3Adapters/interviews';
import {
  BOOKINGS_GONE_CONFIRM_MS,
  GH_STATUS_DELETED,
  bookingFactOf,
  planRebooks,
  rebookedMetadata,
  runBookingsStep,
  type BookingsIO,
  type GhBooking,
  type RelatedEvent,
} from '../../../supabase/functions/_shared/greenhouseInterviewBookings';

const BACKFILL = path.join(__dirname, '../../../supabase/functions/greenhouse-backfill/index.ts');
const backfill = ts.createSourceFile('backfill.ts', fs.readFileSync(BACKFILL, 'utf8'), ts.ScriptTarget.Latest, true);
function lift(names: string[]): string {
  const found = new Set<string>();
  const statements = backfill.statements.filter((s) => {
    if (ts.isFunctionDeclaration(s) && s.name && names.includes(s.name.text)) { found.add(s.name.text); return true; }
    return false;
  });
  const missing = names.filter((n) => !found.has(n));
  if (missing.length) throw new Error(`backfill no longer defines: ${missing.join(', ')}`);
  return ts.transpileModule(statements.map((s) => s.getText(backfill)).join('\n'), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText;
}

type Row = { organization_id: string; event_id: string; candidate_id: string; event_type: string; metadata: Record<string, any> | null; [k: string]: any }; // eslint-disable-line @typescript-eslint/no-explicit-any
const ORG = 'org-1';

/** A tiny PostgREST stand-in: select/update with eq / in / like / is / gt / order / limit. */
function fakeAdmin(store: Map<string, Row>) {
  const like = (pattern: string) => new RegExp(`^${pattern.split('%').map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`);
  return {
    from: () => {
      const filters: Array<(r: Row) => boolean> = [];
      let patch: Record<string, unknown> | null = null;
      let limit = Infinity;
      const builder: any = { // eslint-disable-line @typescript-eslint/no-explicit-any
        select: () => builder,
        update: (p: Record<string, unknown>) => { patch = p; return builder; },
        eq: (col: string, v: unknown) => { filters.push((r) => r[col] === v); return builder; },
        in: (col: string, vs: unknown[]) => { filters.push((r) => vs.includes(r[col])); return builder; },
        like: (col: string, p: string) => { const re = like(p); filters.push((r) => re.test(String(r[col]))); return builder; },
        is: (col: string, v: null) => { const key = col.split('->>')[1]; filters.push((r) => (key ? r.metadata?.[key] ?? null : r[col]) === v); return builder; },
        gt: (col: string, v: string) => { filters.push((r) => String(r[col]) > v); return builder; },
        order: () => builder,
        limit: (n: number) => { limit = n; return builder; },
        then: (resolve: (v: unknown) => void) => {
          const rows = [...store.values()].filter((r) => filters.every((f) => f(r))).sort((a, b) => (a.event_id < b.event_id ? -1 : 1)).slice(0, limit);
          if (patch) for (const r of rows) Object.assign(r, JSON.parse(JSON.stringify(patch)));
          resolve({ data: JSON.parse(JSON.stringify(rows)), error: null });
        },
      };
      return builder;
    },
  };
}

const CODE = lift(['persistScheduledInterviews', 'interviewerUserId', 'lookupInterviewMeta', 'carriedBookingFields', 'movedFields', 'relinkRebooks']);
function persister(store: Map<string, Row>) {
  const admin = fakeAdmin(store);
  const ctx: Record<string, unknown> = {
    console,
    scheduledInterviewStep,
    resolveInterviewStage,
    bookingFactOf,
    planRebooks,
    rebookedMetadata,
    GH_STATUS_DELETED,
    primeInterviewSteps: async () => undefined,
    recordInterviewNames: async () => undefined,
    lookupEventTimes: async () => new Map(),
    lookupReqIds: async (_a: unknown, _o: string, ids: string[]) => new Map(ids.map((id) => [id, 'gh-job-7'])),
    resilientUpsert: async (_admin: unknown, _table: string, values: Row[]) => {
      for (const v of JSON.parse(JSON.stringify(values)) as Row[]) store.set(v.event_id, { ...(store.get(v.event_id) ?? {}), ...v });
    },
  };
  vm.createContext(ctx);
  vm.runInContext(CODE, ctx);
  const persist = ctx.persistScheduledInterviews as (...a: unknown[]) => Promise<number>;
  const relink = ctx.relinkRebooks as (...a: unknown[]) => Promise<number>;
  return {
    admin,
    persist: (rows: unknown[]) => persist(admin, ORG, { rows }, new Map(), new Map(), { stepStages: new Map() }),
    relink: (appIds: number[]) => relink(admin, ORG, appIds),
  };
}

const SWEEP_AT = Date.parse('2026-10-07T12:00:00Z');

/** The bookings sweep wired to the fake table, with Greenhouse answering from `gh` (an id missing from it is gone). */
async function sweep(store: Map<string, Row>, gh: Map<number, GhBooking>, at = SWEEP_AT) {
  const p = persister(store);
  const io: BookingsIO = {
    async listDue(after, limit) {
      return [...store.values()]
        .filter((r) => r.event_type === 'INTERVIEW_SCHEDULED' && /-int-/.test(r.event_id) && !r.metadata?.cancelled_at && (!after || r.event_id > after))
        .sort((a, b) => (a.event_id < b.event_id ? -1 : 1)).slice(0, limit)
        .map((r) => ({ event_id: r.event_id, candidate_id: r.candidate_id, metadata: r.metadata }));
    },
    async lookup(ids) { const found = new Map<number, GhBooking>(); for (const id of ids) { const g = gh.get(id); if (g) found.set(id, g); } return { found }; },
    async related(candidateIds) {
      return [...store.values()].filter((r) => candidateIds.includes(r.candidate_id)).map((r) => ({ event_id: r.event_id, candidate_id: r.candidate_id, event_type: r.event_type, event_at: String(r.event_at), metadata: r.metadata } as RelatedEvent));
    },
    async persistFound(rows) { await p.persist(rows); },
    async writeMarks(marks) { for (const m of marks) store.get(m.eventId)!.metadata = m.metadata; return marks.length; },
    relink: (appIds) => p.relink(appIds),
    async save() { /* state row not under test here */ },
  };
  return runBookingsStep(io, null, { now: () => at, outOfTime: () => false }, { force: true });
}
/** Two sweeps a confirmation apart: a booking gone from Greenhouse in both is cancelled (as of the first). */
async function sweepTwice(store: Map<string, Row>, gh: Map<number, GhBooking>) {
  await sweep(store, gh);
  return sweep(store, gh, SWEEP_AT + BOOKINGS_GONE_CONFIRM_MS);
}

// ----- Fixtures in both shapes ---------------------------------------------

interface Booking { id: number; app: number; step: 601 | 602; status: string; start: string; end: string; responses?: Record<number, string> }
const STEP_NAME: Record<number, string> = { 601: 'Recruiter Phone Screen', 602: 'Onsite Panel' };
const v1Row = (b: Booking) => ({
  id: b.id, application_id: b.app, status: b.status,
  start: { date_time: b.start }, end: { date_time: b.end },
  interview: { id: b.step, name: STEP_NAME[b.step] },
  organizer: { id: 400 },
  interviewers: Object.entries(b.responses ?? { 301: 'accepted' }).map(([id, r]) => ({ id: Number(id), response_status: r })),
});
const v3Row = (b: Booking) => {
  const lookups: InterviewLookups = {
    jobInterviews: new Map([[601, { id: 601, name: STEP_NAME[601] }], [602, { id: 602, name: STEP_NAME[602] }]]),
    interviewersByInterview: groupInterviewers(Object.entries(b.responses ?? { 301: 'accepted' }).map(([id, r], i) => ({ id: b.id * 10 + i, interview_id: b.id, user_id: Number(id), response_status: r }))),
  };
  const iv: V3Interview = { id: b.id, application_id: b.app, job_interview_id: b.step, status: b.status, starts_at: b.start, ends_at: b.end, organizer_id: 400 };
  return interviewToV1(iv, lookups);
};

const T1 = '2026-10-10T15:00:00.000Z';
const T1E = '2026-10-10T16:00:00.000Z';
const T2 = '2026-10-12T15:00:00.000Z';
const T2E = '2026-10-12T16:00:00.000Z';

describe.each([['v1', v1Row], ['v3', v3Row]] as const)('interview bookings on %s rows', (_label, shape) => {
  const row = (b: Booking) => shape(b);

  it('counts a move of a booked interview, and remembers the start it moved from', async () => {
    const store = new Map<string, Row>();
    const p = persister(store);
    await p.persist([row({ id: 10, app: 1, step: 602, status: 'scheduled', start: T1, end: T1E })]);
    await p.persist([row({ id: 10, app: 1, step: 602, status: 'scheduled', start: T2, end: T2E })]);
    const m = store.get('gh-evt-1-int-10')!.metadata!;
    expect(m).toMatchObject({ reschedule_count: 1, first_started_at: T1, previous_started_at: T1, started_at: T2, gh_status: 'scheduled' });
    expect(m.moved_after_decline).toBeUndefined();
  });

  it('records that a move followed an interviewer decline, as a fact only', async () => {
    const store = new Map<string, Row>();
    const p = persister(store);
    await p.persist([row({ id: 10, app: 1, step: 602, status: 'scheduled', start: T1, end: T1E, responses: { 301: 'declined' } })]);
    await p.persist([row({ id: 10, app: 1, step: 602, status: 'scheduled', start: T2, end: T2E, responses: { 301: 'accepted' } })]);
    expect(store.get('gh-evt-1-int-10')!.metadata).toMatchObject({ reschedule_count: 1, moved_after_decline: true });
  });

  it('counts a delete-then-rebook once, whichever reaches us first', async () => {
    // Cancellation seen first, then the new booking.
    const a = new Map<string, Row>();
    const pa = persister(a);
    await pa.persist([row({ id: 10, app: 1, step: 602, status: 'scheduled', start: T1, end: T1E })]);
    await sweep(a, new Map()); // Greenhouse no longer has 10: seen gone once, only flagged
    expect(a.get('gh-evt-1-int-10')!.metadata).toMatchObject({ gone_seen_at: '2026-10-07T12:00:00.000Z' });
    expect(a.get('gh-evt-1-int-10')!.metadata!.cancelled_at).toBeUndefined();
    await sweep(a, new Map(), SWEEP_AT + BOOKINGS_GONE_CONFIRM_MS); // still gone a sweep later
    expect(a.get('gh-evt-1-int-10')!.metadata).toMatchObject({ cancelled_at: '2026-10-07T12:00:00.000Z', gh_status: 'deleted' });
    expect(a.get('gh-evt-1-int-10')!.metadata!.gone_seen_at).toBeUndefined();
    await pa.persist([row({ id: 11, app: 1, step: 602, status: 'scheduled', start: T2, end: T2E })]);
    await pa.persist([row({ id: 11, app: 1, step: 602, status: 'scheduled', start: T2, end: T2E })]); // a re-pull
    expect(a.get('gh-evt-1-int-11')!.metadata).toMatchObject({ reschedule_count: 1, rebooked_from: 'gh-evt-1-int-10', inherited_reschedules: 1 });

    // New booking seen first, then the cancellation.
    const b = new Map<string, Row>();
    const pb = persister(b);
    await pb.persist([row({ id: 10, app: 1, step: 602, status: 'scheduled', start: T1, end: T1E })]);
    await pb.persist([row({ id: 11, app: 1, step: 602, status: 'scheduled', start: T2, end: T2E })]);
    expect(b.get('gh-evt-1-int-11')!.metadata!.rebooked_from).toBeUndefined();
    await sweepTwice(b, new Map([[11, { status: 'scheduled', row: row({ id: 11, app: 1, step: 602, status: 'scheduled', start: T2, end: T2E }) }]]));
    expect(b.get('gh-evt-1-int-11')!.metadata).toMatchObject({ reschedule_count: 1, rebooked_from: 'gh-evt-1-int-10' });
    await sweep(b, new Map([[11, { status: 'scheduled', row: row({ id: 11, app: 1, step: 602, status: 'scheduled', start: T2, end: T2E }) }]]), SWEEP_AT + 2 * BOOKINGS_GONE_CONFIRM_MS);
    expect(b.get('gh-evt-1-int-11')!.metadata!.reschedule_count).toBe(1);

    // When the rebooking is held, the completion keeps the count and the link.
    await pb.persist([row({ id: 11, app: 1, step: 602, status: 'complete', start: T2, end: T2E })]);
    expect(b.get('gh-evt-1-int-11')).toMatchObject({ event_type: 'INTERVIEW_COMPLETED' });
    expect(b.get('gh-evt-1-int-11')!.metadata).toMatchObject({ reschedule_count: 1, rebooked_from: 'gh-evt-1-int-10', first_started_at: T2 });
  });

  it('never counts two held sittings of one step as a reschedule', async () => {
    const store = new Map<string, Row>();
    const p = persister(store);
    await p.persist([
      row({ id: 10, app: 1, step: 602, status: 'complete', start: T1, end: T1E }),
      row({ id: 11, app: 1, step: 602, status: 'complete', start: T2, end: T2E }),
    ]);
    for (const id of ['gh-evt-1-int-10', 'gh-evt-1-int-11']) {
      expect(store.get(id)).toMatchObject({ event_type: 'INTERVIEW_COMPLETED' });
      expect(store.get(id)!.metadata).toMatchObject({ reschedule_count: 0 });
      expect(store.get(id)!.metadata!.rebooked_from).toBeUndefined();
    }
  });

  it('never turns a cancelled booking into a completion on Greenhouse\'s clock', async () => {
    const store = new Map<string, Row>();
    const p = persister(store);
    await p.persist([row({ id: 10, app: 1, step: 602, status: 'scheduled', start: T1, end: T1E })]);
    await sweep(store, new Map([[10, { status: 'skipped', row: null }]]));
    await p.persist([row({ id: 10, app: 1, step: 602, status: 'awaiting_feedback', start: T1, end: T1E })]);
    expect(store.get('gh-evt-1-int-10')).toMatchObject({ event_type: 'INTERVIEW_SCHEDULED' });
    expect(store.get('gh-evt-1-int-10')!.metadata).toMatchObject({ cancelled_at: '2026-10-07T12:00:00.000Z', gh_status: 'skipped' });
  });

  it('still completes an interview Greenhouse marked held, cancelled earlier or not', async () => {
    const store = new Map<string, Row>();
    const p = persister(store);
    await p.persist([
      row({ id: 10, app: 1, step: 602, status: 'scheduled', start: T1, end: T1E }),
      row({ id: 20, app: 2, step: 601, status: 'scheduled', start: T1, end: T1E }),
    ]);
    await p.persist([row({ id: 20, app: 2, step: 601, status: 'awaiting_feedback', start: T1, end: T1E })]);
    expect(store.get('gh-evt-2-int-20')).toMatchObject({ event_type: 'SCREEN_COMPLETED' });
    await sweep(store, new Map([[10, { status: 'skipped', row: null }]]));
    await p.persist([row({ id: 10, app: 1, step: 602, status: 'complete', start: T1, end: T1E })]);
    expect(store.get('gh-evt-1-int-10')).toMatchObject({ event_type: 'INTERVIEW_COMPLETED' });
    expect(store.get('gh-evt-1-int-10')!.metadata!.cancelled_at).toBeUndefined();
  });

  it('revives a booking recorded deleted when Greenhouse lists it again, on any held status', async () => {
    const store = new Map<string, Row>();
    const p = persister(store);
    await p.persist([row({ id: 10, app: 1, step: 602, status: 'scheduled', start: T1, end: T1E })]);
    await sweepTwice(store, new Map());
    expect(store.get('gh-evt-1-int-10')!.metadata).toMatchObject({ gh_status: 'deleted' });
    // A deletion cannot be undone in Greenhouse: listed again, the 'gone' was wrong.
    await p.persist([row({ id: 10, app: 1, step: 602, status: 'awaiting_feedback', start: T1, end: T1E })]);
    expect(store.get('gh-evt-1-int-10')).toMatchObject({ event_type: 'INTERVIEW_COMPLETED' });
    expect(store.get('gh-evt-1-int-10')!.metadata!.cancelled_at).toBeUndefined();
  });

  it('never links one candidate\'s booking to another candidate\'s cancelled booking on the same step', async () => {
    const store = new Map<string, Row>();
    const p = persister(store);
    await p.persist([row({ id: 5000, app: 100, step: 602, status: 'scheduled', start: T1, end: T1E })]);
    await sweepTwice(store, new Map());
    expect(store.get('gh-evt-100-int-5000')!.metadata).toMatchObject({ gh_status: 'deleted' });
    // Another application on the same job (same step), booked later, arriving with app 100's own rebooking.
    await p.persist([
      row({ id: 5001, app: 101, step: 602, status: 'scheduled', start: T2, end: T2E }),
      row({ id: 5002, app: 100, step: 602, status: 'scheduled', start: T2, end: T2E }),
    ]);
    expect(store.get('gh-evt-101-int-5001')!.metadata!.rebooked_from).toBeUndefined();
    expect(store.get('gh-evt-101-int-5001')!.metadata).toMatchObject({ reschedule_count: 0 });
    expect(store.get('gh-evt-100-int-5002')!.metadata).toMatchObject({ rebooked_from: 'gh-evt-100-int-5000', reschedule_count: 1 });
  });

  it('leaves booked a gone booking a panel scorecard says was held', async () => {
    const store = new Map<string, Row>();
    const p = persister(store);
    await p.persist([row({ id: 10, app: 1, step: 602, status: 'scheduled', start: T1, end: T1E })]);
    store.set('gh-evt-1-fb-77', {
      organization_id: ORG, event_id: 'gh-evt-1-fb-77', candidate_id: 'gh-app-1', req_id: 'gh-job-7', event_type: 'FEEDBACK_SUBMITTED',
      event_at: '2026-10-11T09:00:00.000Z', metadata: { gh_interview_id: 602, interviewer_id: 'gh-hm-301', scorecard_id: 77 },
    });
    const result = await sweep(store, new Map(), Date.parse('2026-10-12T12:00:00Z'));
    expect(result.report.cardBacked).toEqual({ deleted: 1 });
    expect(store.get('gh-evt-1-int-10')!.metadata!.gone_seen_at).toBeUndefined();
    expect(store.get('gh-evt-1-int-10')!.metadata!.cancelled_at).toBeUndefined();
  });

  it('records each move with its decline answer, so a reader knows which moves have one', async () => {
    const store = new Map<string, Row>();
    const p = persister(store);
    await p.persist([row({ id: 10, app: 1, step: 602, status: 'scheduled', start: T1, end: T1E })]);
    await p.persist([row({ id: 10, app: 1, step: 602, status: 'scheduled', start: T2, end: T2E })]);
    expect(store.get('gh-evt-1-int-10')!.metadata).toMatchObject({ reschedule_count: 1, decline_tracked_moves: 1 });
    await p.persist([row({ id: 10, app: 1, step: 602, status: 'complete', start: T2, end: T2E })]);
    expect(store.get('gh-evt-1-int-10')!.metadata).toMatchObject({ reschedule_count: 1, decline_tracked_moves: 1 });
  });

  it('the sweep persists what Greenhouse still holds: a held interview completes, a booked one stays', async () => {
    const store = new Map<string, Row>();
    const p = persister(store);
    await p.persist([
      row({ id: 10, app: 1, step: 602, status: 'scheduled', start: T1, end: T1E }),
      row({ id: 30, app: 3, step: 602, status: 'scheduled', start: T2, end: T2E }),
    ]);
    const result = await sweep(store, new Map([
      [10, { status: 'complete', row: row({ id: 10, app: 1, step: 602, status: 'complete', start: T1, end: T1E }) }],
      [30, { status: 'scheduled', row: row({ id: 30, app: 3, step: 602, status: 'scheduled', start: T2, end: T2E }) }],
    ]));
    expect(result.report).toMatchObject({ checked: 2, heldInGreenhouse: 1, stillBooked: 1, cancelled: {} });
    expect(store.get('gh-evt-1-int-10')).toMatchObject({ event_type: 'INTERVIEW_COMPLETED' });
    expect(store.get('gh-evt-3-int-30')).toMatchObject({ event_type: 'INTERVIEW_SCHEDULED' });
  });
});
