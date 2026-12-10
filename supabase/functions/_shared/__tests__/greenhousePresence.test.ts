// Deno test suite for the daily presence sweep (applications deleted in
// Greenhouse).
//
// Run with:
//   deno test supabase/functions/_shared/__tests__/greenhousePresence.test.ts
//
// The same file also runs under Jest (src/lib/__tests__/greenhousePresence.test.ts
// maps Deno.test onto Jest's test), so it uses no Deno-only imports.
//
// The fake below models Greenhouse (the ids it lists, page by page, and what
// GET /v1/applications/{id} answers) and the candidates table. Its pending()
// applies presenceMayMark, the rule gh_presence_pending (migration 097)
// implements in SQL; scripts/test-gh-removed-in-ats-db.js runs the SQL itself.

import {
  PRESENCE_CHECK_CURSOR,
  PRESENCE_INTERVAL_MS,
  ghApplicationIdOf,
  presenceMarkLimit,
  presenceMayMark,
  presenceSweepDue,
  runPresenceStep,
  type PresenceIO,
  type PresenceRow,
  type PresenceState,
} from '../greenhousePresence.ts';

function assertEquals(actual: unknown, expected: unknown, msg = ''): void {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) throw new Error(`${msg ? msg + ': ' : ''}expected ${e}, got ${a}`);
}

const T0 = Date.parse('2026-10-04T06:00:00.000Z');
const BEFORE = '2026-10-01T00:00:00.000Z';

interface World {
  /** Ids Greenhouse lists, in its page order. */
  listed: number[];
  /** Ids GET /v1/applications/{id} answers 200 for (defaults to listed). */
  exists?: Set<number>;
  rows: PresenceRow[];
  perPage?: number;
  /** Called after each page is served (to simulate changes during the walk). */
  onPage?: (pageNo: number, world: World) => void;
}

function harness(world: World) {
  const perPage = world.perPage ?? 2;
  const seen = new Map<string, Map<string, number[]>>(); // sweep -> chunk -> ids
  let state: PresenceState | null = null;
  let clock = T0;
  let budget = Infinity; // Harvest calls allowed before "out of time"
  const calls = { pages: 0, checks: 0, cleared: 0 };
  const io: PresenceIO = {
    async listPage(url) {
      budget--;
      const page = url === null ? 1 : Number(/page=(\d+)/.exec(url)?.[1]);
      calls.pages++;
      const ids = world.listed.slice((page - 1) * perPage, page * perPage);
      const more = world.listed.length > page * perPage;
      world.onPage?.(page, world);
      return { ids, nextUrl: more ? `https://harvest.greenhouse.io/v1/applications?page=${page + 1}&per_page=${perPage}` : null };
    },
    async applicationExists(id) {
      budget--;
      calls.checks++;
      return (world.exists ?? new Set(world.listed)).has(id);
    },
    async clearSeen() {
      calls.cleared++;
      seen.clear();
    },
    async recordSeen(sweep, chunk, ids) {
      if (!seen.has(sweep)) seen.set(sweep, new Map());
      seen.get(sweep)!.set(chunk, [...ids]);
    },
    async pending(sweep, limit) {
      const ids = new Set([...(seen.get(sweep)?.values() ?? [])].flat());
      const gh = world.rows.filter(r => ghApplicationIdOf(r.candidate_id) !== null);
      const missing = world.rows.filter(r => presenceMayMark(r, sweep, ids)).map(r => r.candidate_id).sort();
      return {
        total: gh.filter(r => r.removed_in_ats_at == null).length,
        pending: missing.length,
        marked: gh.filter(r => r.removed_in_ats_at != null && Date.parse(r.removed_in_ats_at) >= Date.parse(sweep)).length,
        ids: missing.slice(0, limit),
      };
    },
    async mark(candidateIds, at) {
      let n = 0;
      for (const row of world.rows) {
        if (candidateIds.includes(row.candidate_id) && row.removed_in_ats_at == null && ghApplicationIdOf(row.candidate_id) !== null) {
          row.removed_in_ats_at = at;
          row.synced_at = at;
          n++;
        }
      }
      return n;
    },
    async finish(sweep) {
      const ids = new Set([...(seen.get(sweep)?.values() ?? [])].flat());
      let n = 0;
      for (const row of world.rows) {
        const id = ghApplicationIdOf(row.candidate_id);
        if (id !== null && row.removed_in_ats_at != null && ids.has(id)) {
          row.removed_in_ats_at = null;
          row.synced_at = new Date(clock).toISOString();
          n++;
        }
      }
      seen.delete(sweep);
      return n;
    },
    async save(patch) {
      state = { ...(state ?? {}), ...patch };
    },
  };
  return {
    io,
    calls,
    seen,
    get state() { return state; },
    set state(s: PresenceState | null) { state = s; },
    advance(ms: number) { clock += ms; },
    /** Allow `n` Harvest calls in the next step, then report out of time. */
    step(n = Infinity) {
      budget = n;
      return runPresenceStep(io, state, { now: () => clock, outOfTime: () => budget <= 0 });
    },
  };
}

const row = (id: number | string, over: Partial<PresenceRow> = {}): PresenceRow => ({
  candidate_id: typeof id === 'number' ? `gh-app-${id}` : id,
  removed_in_ats_at: null,
  synced_at: BEFORE,
  applied_at: BEFORE,
  ...over,
});
const removedIds = (rows: PresenceRow[]) => rows.filter(r => r.removed_in_ats_at != null).map(r => r.candidate_id).sort();

/** Many present applications, so the 2% safety stop allows a few marks. */
function bigWorld(extra: PresenceRow[] = [], listedExtra: number[] = []): World {
  const present = Array.from({ length: 200 }, (_, i) => 1000 + i);
  return { listed: [...present, ...listedExtra], rows: [...present.map(id => row(id)), ...extra], perPage: 50 };
}

Deno.test('a complete walk marks only the applications Greenhouse no longer has', async () => {
  const world = bigWorld([row(900000094004)]);
  const h = harness(world);
  const result = await h.step();
  assertEquals(result.status, 'completed');
  assertEquals(result.marked, 1);
  assertEquals(removedIds(world.rows), ['gh-app-900000094004']);
  assertEquals(h.state?.status, 'completed');
  assertEquals(h.state?.last_error, null);
  assertEquals(h.state?.rows_seen, 200);
  // The sweep's seen ids are gone once it finishes.
  assertEquals(h.seen.size, 0);
});

Deno.test('an application the walk missed but Greenhouse still has is never marked', async () => {
  // Page-number paging: a deletion during the walk shifts a later row onto a
  // page already read. The per-application check finds it present.
  const world = bigWorld([row(5000), row(5001)], [5000, 5001]);
  world.onPage = (page, w) => { if (page === 1) w.listed = w.listed.filter(id => id !== 1000); };
  world.exists = new Set([...world.listed, 1000]);
  const h = harness(world);
  const result = await h.step();
  assertEquals(result.status, 'completed');
  assertEquals(removedIds(world.rows), []);
  assertEquals(h.calls.checks > 0, true, 'the missed row was asked about');
});

Deno.test('an application that reappears in Greenhouse is unmarked', async () => {
  const world = bigWorld([row(1100, { removed_in_ats_at: BEFORE })]);
  world.listed.push(1100);
  const h = harness(world);
  const result = await h.step();
  assertEquals(result.status, 'completed');
  assertEquals(result.unmarked, 1);
  assertEquals(removedIds(world.rows), []);
});

Deno.test('rows written after the sweep began are never marked', async () => {
  const world = bigWorld();
  const h = harness(world);
  // The walk pauses after one page; then a new application lands (and is
  // deleted again) on a page the walk has already passed.
  assertEquals((await h.step(1)).status, 'paused');
  const during = new Date(T0 + 60_000).toISOString();
  world.rows.push(row(999, { synced_at: during, applied_at: during }));
  world.rows.push(row(998, { synced_at: during, applied_at: BEFORE })); // an old application re-synced during the sweep
  world.rows.push(row(997, { synced_at: BEFORE, applied_at: during }));
  h.advance(120_000);
  const result = await h.step();
  assertEquals(result.status, 'completed');
  assertEquals(removedIds(world.rows), []);
});

Deno.test('rows that are not Greenhouse applications are never touched', async () => {
  const world = bigWorld([
    row('csv-cand-1'), row('demo_cand_7'), row('gh-app-abc'), row('gh-app-'), row('gh-app-1234567890123456'), row(' gh-app-77'),
  ]);
  const h = harness(world);
  const result = await h.step();
  assertEquals(result.status, 'completed');
  assertEquals(removedIds(world.rows), []);
  assertEquals(h.calls.checks, 0, 'no Greenhouse lookups for rows that are not Greenhouse applications');
});

Deno.test('safety stop: more than 2% unlisted marks nothing and records a warning', async () => {
  // 200 present + 5 gone = 205 applications: 2% is 4, five would be marked.
  const gone = [1, 2, 3, 4, 5].map(id => row(id));
  const world = bigWorld(gone);
  const h = harness(world);
  const result = await h.step();
  assertEquals(result.status, 'stopped');
  assertEquals(removedIds(world.rows), []);
  assertEquals(h.calls.checks, 0, 'the stop comes before any lookup');
  assertEquals(h.state?.status, 'completed');
  assertEquals(typeof h.state?.last_error === 'string' && h.state.last_error.startsWith('Safety stop'), true);
  // ...and the next sweep waits the normal day.
  assertEquals(presenceSweepDue(h.state, T0 + 60_000), false);
});

Deno.test('safety stop: exactly at the limit still marks', async () => {
  const gone = [1, 2, 3, 4].map(id => row(id));
  const world = bigWorld(gone);
  const h = harness(world);
  const result = await h.step();
  assertEquals(result.status, 'completed');
  assertEquals(removedIds(world.rows).length, 4);
});

Deno.test('safety stop: never more than 500, whatever 2% allows', () => {
  assertEquals(presenceMarkLimit(206_789), 500);
  assertEquals(presenceMarkLimit(10_000), 200);
  assertEquals(presenceMarkLimit(49), 0);
  assertEquals(presenceMarkLimit(0), 0);
  assertEquals(presenceMarkLimit(Number.NaN), 0);
});

Deno.test('resumable: one page per invocation walks the whole list, then checks', async () => {
  const world = bigWorld([row(4242)]);
  const h = harness(world);
  const started = (await h.step(1), h.state?.started_at);
  let steps = 1;
  while (h.state?.status !== 'completed' && steps < 50) {
    h.advance(10 * 60_000);
    const result = await h.step(1);
    steps++;
    // A resumed step never restarts the sweep.
    assertEquals(h.state?.started_at, started);
    if (result.status === 'completed') break;
  }
  assertEquals(h.state?.status, 'completed');
  assertEquals(h.calls.pages, 4, 'each of the four pages fetched exactly once');
  assertEquals(h.calls.cleared, 1, 'seen ids cleared once, at the start of the sweep');
  assertEquals(removedIds(world.rows), ['gh-app-4242']);
});

Deno.test('a page fetched again after an interrupted invocation is harmless', async () => {
  const world = bigWorld([row(4242)]);
  const h = harness(world);
  await h.step(1);
  // The invocation died after recording page 2 but before saving the cursor.
  const before = h.state;
  await h.step(1);
  h.state = before;
  const result = await h.step();
  assertEquals(result.status, 'completed');
  assertEquals(removedIds(world.rows), ['gh-app-4242']);
});

Deno.test('the walk is complete only when Harvest has no next page', async () => {
  const world = bigWorld([row(4242)]);
  const h = harness(world);
  await h.step(2);
  assertEquals(h.state?.next_url !== PRESENCE_CHECK_CURSOR, true);
  assertEquals(removedIds(world.rows), [], 'nothing is marked mid-walk');
});

Deno.test('a sweep runs at most once a day', async () => {
  assertEquals(presenceSweepDue(null, T0), true);
  assertEquals(presenceSweepDue({ status: 'completed', started_at: BEFORE, completed_at: new Date(T0 - PRESENCE_INTERVAL_MS + 1000).toISOString() }, T0), false);
  assertEquals(presenceSweepDue({ status: 'completed', started_at: BEFORE, completed_at: new Date(T0 - PRESENCE_INTERVAL_MS).toISOString() }, T0), true);
  // An unfinished or failed sweep resumes.
  assertEquals(presenceSweepDue({ status: 'paused', started_at: BEFORE, completed_at: null }, T0), true);
  assertEquals(presenceSweepDue({ status: 'failed', started_at: BEFORE, completed_at: null }, T0), true);

  const world = bigWorld();
  const h = harness(world);
  assertEquals((await h.step()).status, 'completed');
  h.advance(60 * 60_000);
  assertEquals((await h.step()).status, 'not_due');
  assertEquals(h.calls.pages, 4);
});

Deno.test('a Greenhouse error during the check is not taken as a deletion', async () => {
  const world = bigWorld([row(4242)]);
  const h = harness(world);
  h.io.applicationExists = async () => { throw new Error('Harvest 500'); };
  let threw = false;
  try { await h.step(); } catch { threw = true; }
  assertEquals(threw, true);
  assertEquals(removedIds(world.rows), []);
});

Deno.test('ghApplicationIdOf accepts only gh-app-<digits>', () => {
  assertEquals(ghApplicationIdOf('gh-app-900000094004'), 900000094004);
  assertEquals(ghApplicationIdOf('gh-app-12a'), null);
  assertEquals(ghApplicationIdOf('csv-1'), null);
  assertEquals(ghApplicationIdOf('gh-app-1234567890123456'), null);
});

Deno.test('presenceMayMark is the documented rule', () => {
  const sweep = new Date(T0).toISOString();
  const none = new Set<number>();
  assertEquals(presenceMayMark(row(1), sweep, none), true);
  assertEquals(presenceMayMark(row(1), sweep, new Set([1])), false);
  assertEquals(presenceMayMark(row(1, { removed_in_ats_at: BEFORE }), sweep, none), false);
  assertEquals(presenceMayMark(row(1, { synced_at: sweep }), sweep, none), false);
  assertEquals(presenceMayMark(row(1, { applied_at: sweep }), sweep, none), false);
  assertEquals(presenceMayMark(row(1, { applied_at: null }), sweep, none), true);
  assertEquals(presenceMayMark(row('csv-1'), sweep, none), false);
});
