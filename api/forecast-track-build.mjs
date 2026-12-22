// Vercel function: how past Open Req fill odds turned out (migration 137).
//
//   POST /api/forecast-track-build
//     header x-gh-cron-secret: <GH_CRON_SECRET>   (pg_cron hourly at :22 through
//                                                  the vault secret forecast_track_url)
//     optional body { organization_id } builds that organization now
//
// Leases one organization a call (forecast_track_next_org: each is due once a
// week), loads its rows with the shared server loader, replays past days with
// the page's own code (buildStoredOddsTrackRecord in server/assistant.bundle.mjs)
// on the organization's dates, and stores the result. The payload holds
// requisition ids and odds, never a candidate or person. Logs and responses
// carry ids, counts and milliseconds only. Kill switch: FORECAST_TRACK_DISABLED=1.
//
// Env: SUPABASE_URL (or REACT_APP_SUPABASE_URL), SUPABASE_SERVICE_ROLE_KEY, GH_CRON_SECRET.

import crypto from 'node:crypto';

const BUDGET_MS = 280000;
/** Left for the replay after the rows are loaded. */
const REPLAY_BUDGET_MS = 100000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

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

const short = (error) => String(error?.message || error).slice(0, 200);

export function createHandler(deps = {}) {
  const env = deps.env || process.env;
  const createClient = deps.createClient || ((url, key, options) => import('@supabase/supabase-js').then(m => m.createClient(url, key, options)));
  const loadBundle = deps.loadBundle || (() => import('../server/assistant.bundle.mjs'));
  const log = deps.log || ((line) => console.log(`[forecast-track-build] ${line}`));
  const clock = deps.now || (() => new Date());

  async function build(admin, bundle, organizationId, deadline) {
    const started = Date.now();
    const loaded = await bundle.loadOrgRows(admin, {
      organizationId,
      purpose: 'assistant',
      budgetMs: Math.max(10000, deadline - Date.now() - REPLAY_BUDGET_MS - 15000),
      log: (line) => log(`${organizationId} ${line}`),
    });
    const loadMs = Date.now() - started;
    const replayStarted = Date.now();
    const rows = bundle.prepareOrgRows(loaded.raw, loaded.config ?? null);
    const payload = bundle.withTimezone(bundle.orgTimezone(loaded.config), () => bundle.buildStoredOddsTrackRecord(rows, rows.config, clock(), REPLAY_BUDGET_MS));
    log(`${organizationId} days=${payload.days.length} skipped_days=${payload.skipped_days} roles=${payload.role.past.length} stages=${payload.stage.past.length} load_ms=${loadMs} replay_ms=${Date.now() - replayStarted}`);
    return payload;
  }

  return async function fetch(request) {
    if (request.method !== 'POST') return json(405, { error: 'method_not_allowed' });
    if (env.FORECAST_TRACK_DISABLED === '1') return json(503, { skipped: 'disabled' });
    if (!isScheduledCall(request, env.GH_CRON_SECRET)) return json(401, { error: 'unauthorized' });
    const url = env.SUPABASE_URL || env.REACT_APP_SUPABASE_URL;
    const key = env.SUPABASE_SERVICE_ROLE_KEY;
    if (!url || !key) return json(500, { error: 'server_misconfigured' });

    let body = {};
    try { body = await request.json(); } catch { body = {}; }
    if (body?.organization_id !== undefined && !UUID.test(String(body.organization_id))) return json(400, { error: 'bad_organization_id' });

    const deadline = Date.now() + BUDGET_MS;
    const admin = await createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data: organizationId, error } = await admin.rpc('forecast_track_next_org', { p_org: body?.organization_id ?? null });
    if (error) { log(`lease failed: ${short(error)}`); return json(500, { error: 'lease_failed' }); }
    if (!organizationId) return json(200, { result: 'nothing_due' });

    let payload = null;
    let failure = null;
    try {
      payload = await build(admin, await loadBundle(), organizationId, deadline);
    } catch (buildError) {
      failure = short(buildError);
      log(`${organizationId} failed: ${failure}`);
    }
    const { error: finishError } = await admin.rpc('forecast_track_finish', { p_org: organizationId, p_payload: payload, p_error: failure });
    if (finishError) { log(`${organizationId} not stored: ${short(finishError)}`); return json(500, { organization_id: organizationId, result: 'not_stored' }); }
    if (failure) return json(200, { organization_id: organizationId, result: 'failed' });
    return json(200, { organization_id: organizationId, result: 'built', days: payload.days.length, skipped_days: payload.skipped_days, roles: payload.role.past.length, stages: payload.stage.past.length });
  };
}

const handler = createHandler();
export const POST = (request) => handler(request);
export const config = { maxDuration: 300 };
