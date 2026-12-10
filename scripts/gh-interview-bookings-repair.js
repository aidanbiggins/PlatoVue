#!/usr/bin/env node
/**
 * Operator: the one-off repair of interview bookings Greenhouse cancelled.
 *
 * Asks greenhouse-backfill to run the bookings sweep
 * (supabase/functions/_shared/greenhouseInterviewBookings.ts) for one org.
 *
 *   node scripts/gh-interview-bookings-repair.js <org uuid>
 *       Dry run (the default): walks every booked interview, asks Greenhouse
 *       about each, prints what it would mark. Writes nothing.
 *
 *   node scripts/gh-interview-bookings-repair.js <org uuid> --apply --max-cancel <n>
 *       Runs the dry run first, then applies only when it would mark <n>
 *       bookings or fewer and did not hit the safety stop. The applied walk
 *       carries the cap to the server, which stops before marking past it
 *       (Greenhouse can change between the two walks). Applying flags the
 *       bookings Greenhouse no longer has (confirmed as cancelled by the
 *       hourly sweep an hour or more later, when they are still gone), marks
 *       the ones Greenhouse cancelled by status, links rebookings, and arms
 *       the hourly sweep.
 *
 * Needs SUPABASE_URL (or REACT_APP_SUPABASE_URL) and SUPABASE_SERVICE_ROLE_KEY
 * in the environment (the service-role key may drive only this repair and a
 * shadow run). Prints counts only, never candidate data.
 */
const args = process.argv.slice(2);
const org = args.find((a) => /^[0-9a-f-]{36}$/i.test(a));
const apply = args.includes('--apply');
const maxIndex = args.indexOf('--max-cancel');
const maxCancel = maxIndex >= 0 ? Number(args[maxIndex + 1]) : null;
const url = process.env.SUPABASE_URL || process.env.REACT_APP_SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;

if (!org || !url || !key || (apply && !(Number.isInteger(maxCancel) && maxCancel >= 0))) {
  console.error('usage: node scripts/gh-interview-bookings-repair.js <org uuid> [--apply --max-cancel <n>]  (SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY set)');
  process.exit(2);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function call(bookings) {
  for (let attempt = 0; attempt < 30; attempt++) {
    const res = await fetch(`${url}/functions/v1/greenhouse-backfill`, {
      method: 'POST',
      // The function checks the caller's origin (CORS allow-list) before anything else.
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', Origin: process.env.PLATOVUE_ORIGIN || 'https://www.platovue.com' },
      body: JSON.stringify({ organization_id: org, interview_bookings: bookings }),
    });
    const body = await res.json().catch(() => ({}));
    if (body.skipped === 'in_progress') { await sleep(20000); continue; }
    if (!res.ok || !body.interview_bookings) throw new Error(`greenhouse-backfill ${res.status}: ${JSON.stringify(body).slice(0, 400)}`);
    return body.interview_bookings;
  }
  throw new Error('a sync chunk stayed in progress for 10 minutes; try again later');
}

const empty = () => ({ checked: 0, stillBooked: 0, heldInGreenhouse: 0, cancelled: {}, goneOnce: 0, cardBacked: {}, otherStatus: {}, relinked: 0 });
function add(total, report) {
  for (const k of ['checked', 'stillBooked', 'heldInGreenhouse', 'goneOnce', 'relinked']) total[k] += report[k] || 0;
  for (const k of ['cancelled', 'cardBacked', 'otherStatus']) {
    for (const [s, n] of Object.entries(report[k] || {})) total[k][s] = (total[k][s] || 0) + n;
  }
}
const sum = (o) => Object.values(o).reduce((s, n) => s + n, 0);
/** What max_cancel counts: bookings flagged gone once plus bookings marked cancelled (the server's reportMarks). */
const marks = (r) => r.goneOnce + sum(r.cancelled);

function describe(label, r) {
  console.log(`${label}:`, JSON.stringify(r));
  console.log(`  checked ${r.checked}: still booked ${r.stillBooked}, held in Greenhouse ${r.heldInGreenhouse}`);
  console.log(`  gone from Greenhouse, flagged (cancelled when a later sweep finds it gone again): ${r.goneOnce}`);
  console.log(`  cancelled: ${JSON.stringify(r.cancelled)}`);
  console.log(`  kept booked, a scorecard says it was held: ${JSON.stringify(r.cardBacked)}`);
}

(async () => {
  const dry = empty();
  let after = null;
  let stopped = null;
  for (;;) {
    const result = await call({ dry_run: true, after });
    if (result.status === 'failed') throw new Error(result.error);
    add(dry, result.report);
    if (result.status === 'stopped') { stopped = result.warning; break; }
    if (result.status === 'completed') break;
    after = result.next_after;
  }
  describe('dry run', dry);
  if (stopped) console.log('dry run: safety stop:', stopped);
  console.log(`would mark ${marks(dry)} of ${dry.checked} booked interviews${stopped ? ' before the safety stop' : ''}`);
  if (!apply) return;
  if (stopped) {
    console.error('not applied: the dry run hit the safety stop, so its counts are incomplete. Find out why Greenhouse answers that way first.');
    process.exit(1);
  }
  if (marks(dry) > maxCancel) {
    console.error(`not applied: the dry run would mark ${marks(dry)}, above --max-cancel ${maxCancel}`);
    process.exit(1);
  }
  const done = empty();
  for (;;) {
    const result = await call({ dry_run: false, max_cancel: maxCancel });
    if (result.status === 'failed') throw new Error(result.error);
    add(done, result.report);
    if (result.status === 'stopped') {
      describe('applied (stopped)', done);
      console.error(`applied run stopped (${result.stop_reason || 'safety'}): ${result.warning}`);
      process.exit(1);
    }
    if (result.status === 'completed') break;
  }
  describe('applied', done);
})().catch((err) => { console.error(err.message || err); process.exit(1); });
