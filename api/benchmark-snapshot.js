// Vercel serverless function: the nightly cross-company benchmark job
// (docs/benchmarks-plan-2026-10-08.md, migration 111). It does what
// supabase/functions/benchmark-snapshot does, but without the edge runtime's
// CPU and memory caps, which a full-size organization exceeds.
//
//   POST /api/benchmark-snapshot
//     header x-gh-cron-secret: <GH_CRON_SECRET>   (pg_cron, via the vault secret benchmark_snapshot_url)
//     optional body { organization_id } runs that one organization now
//
// The Supabase schedule and the lease in benchmark_runs are unchanged: this
// function leases one organization (benchmark_next_org), reads its rows with
// the shared loader (src/shared/orgRowsLoader.ts: the app's own data-window
// rules and the benchmark column projection, never `*`), computes the four
// measures with the app's own services (metrics.bundle.mjs, built by
// `npm run benchmark:bundle`), upserts aggregate rows into benchmark_snapshots
// and releases the lease (benchmark_finish). The Deno function imports the
// same bundle, so there is one loader and one boundary for both.
//
// Aggregates only leave this function. candidate_names is never read. Logs
// carry ids, counts and milliseconds. Kill switch: BENCHMARKS_DISABLED=1.
//
// Env: SUPABASE_URL (or REACT_APP_SUPABASE_URL), SUPABASE_SERVICE_ROLE_KEY,
// GH_CRON_SECRET, optional BENCHMARKS_DISABLED.

const crypto = require('node:crypto');

const BUDGET_MS = 280000;
const LEASE_MINUTES = 30;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Compared in constant time; refused when the secret is unset.
function isScheduledCall(req, secret) {
  const given = String(req.headers['x-gh-cron-secret'] || '');
  if (!secret || !given) return false;
  const a = Buffer.from(secret);
  const b = Buffer.from(given);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/** Lease an organization someone asked for by id, the way benchmark_next_org leases the next one. Null when it is held or gone. */
async function leaseSpecific(admin, organizationId) {
  const { data: org, error: orgError } = await admin.from('organizations').select('id').eq('id', organizationId).is('deleted_at', null).maybeSingle();
  if (orgError) throw new Error(`organization lookup failed: ${orgError.message}`);
  if (!org) return null;
  const { data: run, error: runError } = await admin.from('benchmark_runs').select('lease_until').eq('organization_id', organizationId).maybeSingle();
  if (runError) throw new Error(`lease lookup failed: ${runError.message}`);
  const until = run && run.lease_until;
  if (until && Date.parse(until) > Date.now()) return null;
  const { error } = await admin.from('benchmark_runs').upsert({
    organization_id: organizationId,
    lease_until: new Date(Date.now() + LEASE_MINUTES * 60000).toISOString(),
    last_started_at: new Date().toISOString(),
    last_error: null,
  }, { onConflict: 'organization_id' });
  if (error) throw new Error(`lease failed: ${error.message}`);
  return organizationId;
}

/** A failure short enough to store and free of row contents: our own words plus the database's message, never its details. */
function failureText(err) {
  const raw = err && err.message;
  const message = typeof raw === 'string' ? raw : String(err);
  return message.replace(/\s+/g, ' ').slice(0, 200);
}

function readBody(req) {
  const body = req.body;
  if (body && typeof body === 'object' && !Buffer.isBuffer(body)) return body;
  if (typeof body === 'string' || Buffer.isBuffer(body)) {
    try { return JSON.parse(String(body)) || {}; } catch { return {}; }
  }
  return {};
}

const realDeps = {
  env: process.env,
  createClient: (url, key, options) => require('@supabase/supabase-js').createClient(url, key, options),
  loadBundle: () => import('../supabase/functions/benchmark-snapshot/metrics.bundle.mjs'),
};

function createHandler(deps = realDeps) {
  return async function handler(req, res) {
    const send = (status, body) => res.status(status).json(body);
    if (req.method !== 'POST') return send(405, { error: 'POST required' });

    const env = deps.env;
    if (!isScheduledCall(req, env.GH_CRON_SECRET || '')) return send(403, { error: 'forbidden' });
    if ((env.BENCHMARKS_DISABLED || '') === '1') return send(200, { skipped: 'disabled' });

    const url = env.SUPABASE_URL || env.REACT_APP_SUPABASE_URL;
    const key = env.SUPABASE_SERVICE_ROLE_KEY;
    if (!url || !key) {
      console.error('[benchmark-snapshot] missing Supabase environment');
      return send(500, { error: 'benchmark_failed' });
    }
    const clientOptions = { auth: { autoRefreshToken: false, persistSession: false } };
    const admin = deps.createClient(url, key, clientOptions);

    const body = readBody(req);
    const requested = typeof body.organization_id === 'string' ? body.organization_id.trim() : '';
    if (requested && !UUID.test(requested)) return send(400, { error: 'organization_id must be a uuid' });

    let organizationId = null;
    try {
      if (requested) {
        organizationId = await leaseSpecific(admin, requested);
        if (!organizationId) return send(200, { skipped: 'unavailable' });
      } else {
        const { data, error } = await admin.rpc('benchmark_next_org');
        if (error) throw new Error(`benchmark_next_org failed: ${error.message}`);
        organizationId = typeof data === 'string' ? data : null;
        if (!organizationId) return send(200, { skipped: 'nothing_due' });
      }
    } catch (err) {
      console.error('[benchmark-snapshot] lease failed', failureText(err));
      return send(500, { error: 'benchmark_failed' });
    }

    const started = Date.now();
    const controller = new AbortController();
    const deadline = setTimeout(() => controller.abort(), BUDGET_MS);
    let error = null;
    let rowCount = 0;
    try {
      const { measuresFromRawRows, loadOrgRows } = await deps.loadBundle();
      const bounded = deps.createClient(url, key, {
        ...clientOptions,
        global: { fetch: (input, init) => fetch(input, { ...init, signal: controller.signal }) },
      });
      const now = new Date();
      const { raw, config, counts } = await loadOrgRows(bounded, {
        organizationId,
        purpose: 'benchmark',
        now,
        budgetMs: BUDGET_MS,
        signal: controller.signal,
        log: (message) => console.log(`[benchmark-snapshot] ${message}`),
      });
      if (controller.signal.aborted) throw new Error('timed out reading rows');
      const measures = measuresFromRawRows(raw, config, now);
      const rows = measures.map((m) => ({
        organization_id: organizationId,
        metric_key: m.metric_key,
        period: m.period,
        value: m.value,
        sample_size: m.sample_size,
        computed_at: now.toISOString(),
        computed_on: now.toISOString().slice(0, 10),
      }));
      const { error: writeError } = await admin.from('benchmark_snapshots').upsert(rows, { onConflict: 'organization_id,metric_key,period,computed_on' });
      if (writeError) throw new Error(`snapshot write failed: ${writeError.message}`);
      rowCount = rows.length;
      console.log(`[benchmark-snapshot] org=${organizationId} rows=${rows.length} reqs=${counts.requisitions} candidates=${counts.candidates} events=${counts.events} ms=${Date.now() - started}`);
    } catch (err) {
      error = failureText(err);
      console.error(`[benchmark-snapshot] org=${organizationId} failed: ${error}`);
    } finally {
      clearTimeout(deadline);
    }

    // Free the lease whatever happened; a failed finish is logged and leaves the 30-minute lease to expire.
    const { error: finishError } = await admin.rpc('benchmark_finish', { p_org: organizationId, p_error: error });
    if (finishError) console.error(`[benchmark-snapshot] org=${organizationId} finish failed: ${failureText(finishError)}`);
    if (error) return send(500, { error: 'benchmark_failed' });
    return send(200, { organization_id: organizationId, rows: rowCount, ms: Date.now() - started });
  };
}

module.exports = createHandler();
module.exports.createHandler = createHandler;
module.exports.config = { maxDuration: 300 };
