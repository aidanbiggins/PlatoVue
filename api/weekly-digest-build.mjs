// Vercel function: the Monday email's builder (item 3, slice 4; migration 136).
// DRY RUN ONLY: it writes drafts to the weekly_digests ledger and never sends.
// Sending is the weekly-digest edge function's job, off until
// DIGEST_EMAILS_ENABLED=1.
//
//   POST /api/weekly-digest-build
//     header x-gh-cron-secret: <GH_CRON_SECRET>  (pg_cron hourly at :07 through
//                                                 weekly_digest_build_post and
//                                                 the vault secret digest_build_url)
//
//   Scheduled (any body without org_id): every organization where it is Monday
//   06:00-06:59 on its own clock (organization_settings.config.timezone; UTC
//   when unset or unknown, logged by id) and that has no ledger rows for the
//   week yet. Left out, with the reason in the response: deleted, example
//   data, staff or test organizations (133's adoption_excluded), no roles at
//   all, and data that did not change since last week's email (every member
//   gets a 'skipped' row saying so).
//
//   Manual (the operator): { org_id, force_week: 'YYYY-MM-DD' (a Monday),
//   dry_run: true } builds that organization's drafts for that week now,
//   whatever the clock says and whether or not its data changed; drafts and
//   skipped rows of that week are rebuilt, a row the sender has taken
//   (sending, sent, failed) is kept. Add preview: true to build without
//   writing anything.
//
// Every response carries ids and counts only (members, drafts, skipped by
// reason, the sections each draft has), never content. Super admins read the
// content through admin_weekly_digest_drafts (audited).
//
// For each member of the organization (organization_members; a super admin
// who is not a member gets nothing): their switch (weekly_digest_prefs, no
// row = on), what they may see (member_access; admins are never restricted;
// a failed read skips them), their sign-in email (to find their own ATS
// records), their own action states (user_action_states) and last week's
// ledger row (the streak). The content comes from the app's own code
// (weeklyDigestFor in server/assistant.bundle.mjs) over rows loaded once per
// organization with pay lifted off; content that fails its PII gate is never
// stored (the row is 'skipped', 'pii_gate', with the finding kinds and counts).
//
// Logs carry ids, counts and milliseconds only. Kill switch: DIGEST_DISABLED=1.
// Env: SUPABASE_URL (or REACT_APP_SUPABASE_URL), SUPABASE_SERVICE_ROLE_KEY,
// GH_CRON_SECRET, optional APP_ORIGIN, DIGEST_DISABLED.

import crypto from 'node:crypto';
import { accessFromRow } from '../server/mcpAccess.mjs';

const BUDGET_MS = 280000;
const MIN_REMAINING_MS = 70000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
/** Monday 06:00-06:59 on the organization's clock: an hour before the 07:00 send (plan item 3, slice 4). */
const BUILD_WEEKDAY = 'Mon';
const BUILD_HOUR = 6;
/** The manual build's clock: the Monday after the forced week, inside the build hour. */
const MANUAL_MINUTE = 30;
/** Rows the sender has taken; a rebuild never touches them. */
const SENDER_OWNED = new Set(['sending', 'sent', 'failed']);
const DATA_TABLES = ['requisitions', 'candidates', 'events', 'users'];

function isScheduledCall(request, secret) {
  const given = String(request.headers.get('x-gh-cron-secret') || '');
  if (!secret || !given) return false;
  const a = Buffer.from(secret);
  const b = Buffer.from(given);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function json(status, body) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

/** Whether Intl knows the zone (an unknown one would silently count in UTC). */
export function knownTimezone(tz) {
  if (typeof tz !== 'string' || !tz) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/** The weekday ('Mon'...) and hour (0-23) at `now` on the zone's clock. */
export function localClock(now, tz) {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: tz, weekday: 'short', hour: '2-digit', hourCycle: 'h23' }).formatToParts(now);
  const weekday = parts.find(p => p.type === 'weekday')?.value;
  const hour = Number(parts.find(p => p.type === 'hour')?.value);
  return { weekday, hour: hour === 24 ? 0 : hour };
}

export function inBuildWindow(now, tz) {
  const clock = localClock(now, tz);
  return clock.weekday === BUILD_WEEKDAY && clock.hour === BUILD_HOUR;
}

function addDays(day, n) {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** A real calendar date that is a Monday. */
export function isMonday(day) {
  if (typeof day !== 'string' || !DAY.test(day)) return false;
  const d = new Date(`${day}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === day && d.getUTCDay() === 1;
}

const short = (error) => String(error?.message || error).slice(0, 200);

/** The server returns at most this many rows per read; the app pages action states by it too (actionStateStore). */
const STATES_PAGE = 1000;

/**
 * A member's action states, every page (keyset on action_id, as the app reads
 * them): a capped read would drop Mark done states, so done actions would be
 * sent again and the streak would reset. Null when any page fails.
 */
async function readActionStates(admin, organizationId, userId) {
  const states = {};
  let after = null;
  for (;;) {
    let query = admin.from('user_action_states').select('action_id, status')
      .eq('organization_id', organizationId).eq('user_id', userId)
      .order('action_id', { ascending: true }).limit(STATES_PAGE);
    if (after !== null) query = query.gt('action_id', after);
    const { data, error } = await query;
    if (error) return null;
    const page = data || [];
    for (const s of page) states[s.action_id] = s.status;
    if (page.length < STATES_PAGE) return states;
    after = page[page.length - 1].action_id;
  }
}

export function createHandler(deps = {}) {
  const env = deps.env || process.env;
  const createClient = deps.createClient || ((url, key, options) => import('@supabase/supabase-js').then(m => m.createClient(url, key, options)));
  const loadBundle = deps.loadBundle || (() => import('../server/assistant.bundle.mjs'));
  const log = deps.log || ((line) => console.log(`[weekly-digest-build] ${line}`));
  const clock = deps.now || (() => new Date());

  /** The organizations' timezones, as the builder counts them: unset or unknown is UTC (logged by id). */
  async function timezones(admin) {
    const { data, error } = await admin.from('organization_settings').select('organization_id, timezone:config->>timezone');
    if (error) throw new Error(`settings unreadable: ${short(error)}`);
    const out = new Map();
    for (const row of data || []) out.set(row.organization_id, row.timezone ?? null);
    return out;
  }

  function zoneFor(organizationId, stored) {
    if (knownTimezone(stored)) return stored;
    log(`${organizationId} timezone ${stored ? 'unknown' : 'unset'}, counting in UTC`);
    return 'UTC';
  }

  /** Any row of the organization's data written or removed after `since`. */
  async function dataChangedSince(admin, organizationId, since) {
    for (const table of DATA_TABLES) {
      const { data, error } = await admin.from(table).select('synced_at').eq('organization_id', organizationId).gt('synced_at', since).limit(1);
      if (error) throw new Error(`${table} change check failed: ${short(error)}`);
      if ((data || []).length > 0) return true;
    }
    const { data, error } = await admin.from('sync_tombstones').select('deleted_at').eq('organization_id', organizationId).gt('deleted_at', since).limit(1);
    if (error) throw new Error(`removals check failed: ${short(error)}`);
    return (data || []).length > 0;
  }

  /** Writes the week's rows: new ones only, plus (manual) rebuilt drafts and skips; a sender's row is kept. */
  async function writeRows(admin, rows, existing, rebuild) {
    const now = clock().toISOString();
    const fresh = [];
    let kept = 0;
    for (const row of rows) {
      const stamped = { ...row, updated_at: now };
      const had = existing.get(row.user_id);
      if (!had) { fresh.push(stamped); continue; }
      if (!rebuild || SENDER_OWNED.has(had)) { kept++; continue; }
      const { error } = await admin.from('weekly_digests')
        .update({ content: stamped.content, sent_action_ids: stamped.sent_action_ids, status: stamped.status, skip_reason: stamped.skip_reason, error: stamped.error, updated_at: now })
        .eq('organization_id', row.organization_id).eq('user_id', row.user_id).eq('week_start', row.week_start)
        .in('status', ['draft', 'skipped']);
      if (error) throw new Error(`ledger update failed: ${short(error)}`);
    }
    if (fresh.length > 0) {
      const { error } = await admin.from('weekly_digests').upsert(fresh, { onConflict: 'organization_id,user_id,week_start', ignoreDuplicates: true });
      if (error) throw new Error(`ledger write failed: ${short(error)}`);
    }
    return kept;
  }

  function summarize(organizationId, rows, extra = {}) {
    const skipped = {};
    const sections = [];
    for (const row of rows) {
      if (row.status === 'skipped') { skipped[row.skip_reason] = (skipped[row.skip_reason] || 0) + 1; continue; }
      const c = row.content;
      sections.push({
        user_id: row.user_id,
        what_changed: c.what_changed.length,
        roles: c.roles ? c.roles.items.length : null,
        actions: c.actions ? c.actions.items.length : null,
        actions_basis: c.actions ? c.actions.basis : null,
        streak_line: !!c.streak?.line,
      });
    }
    return { organization_id: organizationId, result: 'built', members: rows.length, drafts: sections.length, skipped, sections, ...extra };
  }

  /**
   * One organization's week. `plan`: { weekStart, asOf, tz, manual, preview }.
   * Returns the summary (ids and counts only).
   */
  async function buildOrg(admin, bundle, organizationId, plan, deadline) {
    const started = Date.now();
    const { weekStart, asOf, tz, manual, preview } = plan;
    const skip = (reason) => ({ organization_id: organizationId, result: 'skipped', reason });

    const { data: excluded, error: exclusionError } = await admin.rpc('adoption_excluded', { p_org: organizationId, p_user: null, p_props: null });
    if (exclusionError) return skip('exclusion_unreadable');
    if (excluded === true) return skip('staff_or_test');

    const { data: anyReq, error: reqError } = await admin.from('requisitions').select('req_id').eq('organization_id', organizationId).limit(1);
    if (reqError) throw new Error(`roles check failed: ${short(reqError)}`);
    if ((anyReq || []).length === 0) return skip('empty');

    const { data: memberRows, error: membersError } = await admin.from('organization_members').select('user_id, role').eq('organization_id', organizationId);
    if (membersError) throw new Error(`members unreadable: ${short(membersError)}`);
    const members = memberRows || [];

    const previousWeek = addDays(weekStart, -7);
    const { data: priorRows, error: priorError } = await admin.from('weekly_digests')
      .select('user_id, week_start, status, sent_action_ids, content, created_at')
      .eq('organization_id', organizationId).eq('week_start', previousWeek);
    if (priorError) throw new Error(`last week's rows unreadable: ${short(priorError)}`);
    const prior = priorRows || [];

    const { data: thisWeek, error: thisWeekError } = await admin.from('weekly_digests').select('user_id, status')
      .eq('organization_id', organizationId).eq('week_start', weekStart);
    if (thisWeekError) throw new Error(`this week's rows unreadable: ${short(thisWeekError)}`);
    const existing = new Map((thisWeek || []).map(r => [r.user_id, r.status]));

    const base = (userId) => ({ organization_id: organizationId, user_id: userId, week_start: weekStart, sent_action_ids: [], error: null });
    const priorStatuses = manual ? ['sent', 'draft'] : ['sent'];
    // A skipped week sends nothing, so it carries last week's streak and the
    // actions that email sent: the streak neither grows nor breaks.
    const skippedRow = (userId, reason, error = null) => {
      const carried = bundle.carryStreak(prior.find(r => r.user_id === userId), priorStatuses);
      return { ...base(userId), content: carried.content, sent_action_ids: carried.sent_action_ids, status: 'skipped', skip_reason: reason, error };
    };

    // Nothing changed since last week's email: say so for every member, load nothing.
    if (!manual && prior.length > 0) {
      const since = prior.map(r => r.created_at).filter(Boolean).sort().pop();
      if (since && !(await dataChangedSince(admin, organizationId, since))) {
        const rows = members.map(m => skippedRow(m.user_id, 'data_unchanged'));
        const kept = preview ? 0 : await writeRows(admin, rows, existing, false);
        log(`${organizationId} week=${weekStart} data unchanged members=${rows.length} total_ms=${Date.now() - started}`);
        return { ...summarize(organizationId, rows, { kept }), result: 'skipped', reason: 'data_unchanged' };
      }
    }

    const { data: prefRows, error: prefsError } = await admin.from('weekly_digest_prefs').select('user_id, enabled').eq('organization_id', organizationId);
    const enabled = new Map((prefRows || []).map(r => [r.user_id, r.enabled !== false]));

    const loadStarted = Date.now();
    const loaded = await bundle.loadOrgRows(admin, {
      organizationId,
      // 'connector' = the assistant's columns (users.email included, to find a
      // member's own ATS records) plus pay; the pay is lifted off just below.
      purpose: 'connector',
      // The data window is cut from the build's own clock: a manual backfill of
      // a past week loads that week's window, as the digest counts it.
      now: asOf,
      budgetMs: Math.max(10000, deadline - Date.now() - 15000),
      log: (line) => log(`${organizationId} ${line}`),
    });
    const loadMs = Date.now() - loadStarted;
    const raw = loaded.raw;
    bundle.splitPay(raw);
    const storedConfig = loaded.config ?? null;
    // prepareOrgRows counts days on the organization's dates; weeklyDigestFor sets its own zone.
    const prepared = bundle.withTimezone(tz, () => bundle.prepareOrgRows(raw, storedConfig));
    const baseUrl = (env.APP_ORIGIN || 'https://app.platovue.com').replace(/\/+$/, '');

    const rows = [];
    const buildStarted = Date.now();
    for (const member of members) {
      const userId = member.user_id;
      if (prefsError) { rows.push(skippedRow(userId, 'prefs_unreadable')); continue; }
      if (enabled.get(userId) === false) { rows.push(skippedRow(userId, 'opted_out')); continue; }

      let access = null;
      if (member.role !== 'admin') {
        const { data, error } = await admin.from('member_access').select('pages, locked_filters, hide_offer_pay')
          .eq('organization_id', organizationId).eq('user_id', userId).maybeSingle();
        if (error) { rows.push(skippedRow(userId, 'access_unreadable')); continue; }
        access = accessFromRow(data);
      }

      let email = null;
      try {
        const { data, error } = await admin.auth.admin.getUserById(userId);
        if (error || !data?.user) { rows.push(skippedRow(userId, 'account_unreadable')); continue; }
        email = data.user.email ?? null;
      } catch {
        rows.push(skippedRow(userId, 'account_unreadable'));
        continue;
      }

      const states = await readActionStates(admin, organizationId, userId);
      if (!states) { rows.push(skippedRow(userId, 'states_unreadable')); continue; }

      const priorDigests = prior.filter(r => r.user_id === userId)
        .map(r => ({ week_start: r.week_start, status: r.status, sent_action_ids: r.sent_action_ids || [], content: r.content }));

      let result;
      try {
        result = bundle.weeklyDigestFor({ user_id: userId, email }, prepared, access, states, priorDigests, asOf, { baseUrl, priorStatuses, workspace: organizationId });
      } catch (error) {
        // The error's kind only: a message could quote a row.
        rows.push(skippedRow(userId, 'build_error', String(error?.name || 'Error').slice(0, 60)));
        continue;
      }
      if (result.week_start !== weekStart) { rows.push(skippedRow(userId, 'week_mismatch')); continue; }
      // The gate's findings are kinds and counts, never the values caught.
      if (result.violations.length > 0) { rows.push(skippedRow(userId, 'pii_gate', result.violations.join('; ').slice(0, 500))); continue; }
      rows.push({ ...base(userId), content: result.content, sent_action_ids: result.sent_action_ids, status: 'draft', skip_reason: null });
    }
    const buildMs = Date.now() - buildStarted;

    const kept = preview ? 0 : await writeRows(admin, rows, existing, manual);
    const summary = summarize(organizationId, rows, { kept, preview: !!preview });
    log(`${organizationId} week=${weekStart} tz=${tz} members=${rows.length} drafts=${summary.drafts} skipped=${rows.length - summary.drafts} kept=${kept} preview=${!!preview} reqs=${raw.requisitions?.length ?? '?'} cands=${raw.candidates?.length ?? '?'} events=${raw.events?.length ?? '?'} load_ms=${loadMs} build_ms=${buildMs} total_ms=${Date.now() - started}`);
    return summary;
  }

  async function withLease(admin, organizationId, weekStart, run) {
    const { data: claimed, error } = await admin.rpc('weekly_digest_claim', { p_org: organizationId, p_week: weekStart });
    if (error) throw new Error(`lease failed: ${short(error)}`);
    if (claimed !== true) return { organization_id: organizationId, result: 'skipped', reason: 'busy' };
    try {
      const out = await run();
      await admin.rpc('weekly_digest_finish', { p_org: organizationId, p_week: weekStart, p_error: null });
      return out;
    } catch (error) {
      const message = short(error);
      log(`${organizationId} failed: ${message}`);
      await admin.rpc('weekly_digest_finish', { p_org: organizationId, p_week: weekStart, p_error: message });
      return { organization_id: organizationId, result: 'failed', error: message };
    }
  }

  async function manualRun(admin, bundle, body, deadline) {
    const organizationId = body.org_id.toLowerCase();
    const { data: org, error } = await admin.from('organizations').select('id, deleted_at, example_data_at').eq('id', organizationId).maybeSingle();
    if (error) return json(500, { error: 'organization_unreadable' });
    if (!org) return json(404, { error: 'organization_not_found' });
    const base = { mode: 'manual', dry_run: true, preview: body.preview === true, week_start: body.force_week };
    if (org.deleted_at) return json(200, { ...base, organizations: [{ organization_id: organizationId, result: 'skipped', reason: 'deleted' }] });
    if (org.example_data_at) return json(200, { ...base, organizations: [{ organization_id: organizationId, result: 'skipped', reason: 'example_data' }] });

    const zones = await timezones(admin);
    const tz = zoneFor(organizationId, zones.get(organizationId));
    // The Monday after the forced week, in the build hour, on the organization's clock.
    const [y, m, d] = body.force_week.split('-').map(Number);
    const asOf = bundle.withTimezone(tz, () => new Date(y, m - 1, d + 7, BUILD_HOUR, MANUAL_MINUTE, 0, 0));
    if (asOf.getTime() > clock().getTime()) return json(400, { error: 'week_not_complete' });
    if (bundle.digestWeekStart(asOf, tz) !== body.force_week) return json(400, { error: 'week_mismatch' });

    const plan = { weekStart: body.force_week, asOf, tz, manual: true, preview: body.preview === true };
    const result = await withLease(admin, organizationId, body.force_week, () => buildOrg(admin, bundle, organizationId, plan, deadline));
    return json(200, { ...base, timezone: tz, organizations: [result] });
  }

  async function scheduledRun(admin, bundle, deadline) {
    const now = clock();
    const { data: orgs, error } = await admin.from('organizations').select('id, deleted_at, example_data_at');
    if (error) return json(500, { error: 'organizations_unreadable' });
    const zones = await timezones(admin);
    const results = [];
    let outsideWindow = 0;
    for (const org of orgs || []) {
      const stored = zones.get(org.id) ?? null;
      const tz = knownTimezone(stored) ? stored : 'UTC';
      if (!inBuildWindow(now, tz)) { outsideWindow++; continue; }
      if (tz !== stored) zoneFor(org.id, stored); // logs the UTC fallback by id, only for an organization being built
      if (org.deleted_at) { results.push({ organization_id: org.id, result: 'skipped', reason: 'deleted' }); continue; }
      if (org.example_data_at) { results.push({ organization_id: org.id, result: 'skipped', reason: 'example_data' }); continue; }
      const weekStart = bundle.digestWeekStart(now, tz);
      const { data: done, error: doneError } = await admin.from('weekly_digests').select('user_id').eq('organization_id', org.id).eq('week_start', weekStart).limit(1);
      if (doneError) { results.push({ organization_id: org.id, result: 'failed', error: short(doneError) }); continue; }
      if ((done || []).length > 0) { results.push({ organization_id: org.id, result: 'skipped', reason: 'already_built' }); continue; }
      if (deadline - Date.now() < MIN_REMAINING_MS) { results.push({ organization_id: org.id, result: 'skipped', reason: 'out_of_time' }); continue; }
      const plan = { weekStart, asOf: now, tz, manual: false, preview: false };
      results.push(await withLease(admin, org.id, weekStart, () => buildOrg(admin, bundle, org.id, plan, deadline)));
    }
    return json(200, { mode: 'scheduled', outside_window: outsideWindow, organizations: results });
  }

  return async function fetch(request) {
    if (request.method !== 'POST') return json(405, { error: 'method_not_allowed' });
    if (env.DIGEST_DISABLED === '1') return json(503, { skipped: 'disabled' });
    if (!isScheduledCall(request, env.GH_CRON_SECRET)) return json(401, { error: 'unauthorized' });

    const url = env.SUPABASE_URL || env.REACT_APP_SUPABASE_URL;
    const key = env.SUPABASE_SERVICE_ROLE_KEY;
    if (!url || !key) return json(500, { error: 'server_misconfigured' });

    let body = {};
    try { body = await request.json(); } catch { body = {}; }
    const manual = body && typeof body === 'object' && (body.org_id !== undefined || body.force_week !== undefined || body.preview !== undefined);
    if (manual) {
      if (typeof body.org_id !== 'string' || !UUID.test(body.org_id)) return json(400, { error: 'org_id_required' });
      if (!isMonday(body.force_week)) return json(400, { error: 'force_week_must_be_a_monday' });
      // The builder never sends; the operator says so out loud.
      if (body.dry_run !== true) return json(400, { error: 'dry_run_required' });
    }

    const admin = await createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
    const bundle = await loadBundle();
    const deadline = Date.now() + BUDGET_MS;
    try {
      return manual ? await manualRun(admin, bundle, body, deadline) : await scheduledRun(admin, bundle, deadline);
    } catch (error) {
      log(`run failed: ${short(error)}`);
      return json(500, { error: 'run_failed' });
    }
  };
}

const handler = createHandler();
export const POST = (request) => handler(request);
export const config = { maxDuration: 300 };
