// Vercel function: the PlatoVue MCP pack builder
// (docs/mcp-server-plan-2026-10-08.md §5, migration 112).
//
//   POST /api/mcp-build
//     header x-gh-cron-secret: <GH_CRON_SECRET>   (pg_cron every 10 min via the vault secret mcp_build_url,
//                                                  or the MCP server nudging it for a missing pack)
//     optional body { organization_id } asks for that organization first
//
// Leases organizations through mcp_pack_next_org (active in the last 7 days
// and stale, or explicitly requested), loads their rows with the shared
// server loader, builds one scrubbed AskFactPack per period with the app's
// own code (server/assistant.bundle.mjs) and upserts them into
// mcp_pack_cache. A pack that fails the PII gate is never written. Logs
// carry ids, counts and milliseconds only. Kill switch: MCP_DISABLED=1.
//
// Env: SUPABASE_URL (or REACT_APP_SUPABASE_URL), SUPABASE_SERVICE_ROLE_KEY,
// GH_CRON_SECRET, optional MCP_DISABLED.

import crypto from 'node:crypto';

const BUDGET_MS = 280000;
const MIN_REMAINING_MS = 70000;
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

export function createHandler(deps = {}) {
  const env = deps.env || process.env;
  const createClient = deps.createClient || ((url, key, options) => import('@supabase/supabase-js').then(m => m.createClient(url, key, options)));
  const loadBundle = deps.loadBundle || (() => import('../server/assistant.bundle.mjs'));
  const log = deps.log || ((line) => console.log(`[mcp-build] ${line}`));
  const clock = deps.now || (() => new Date());

  async function buildOne(admin, bundle, organizationId, deadline) {
    const started = Date.now();
    const { data: org, error: orgError } = await admin.from('organizations').select('id, name, deleted_at').eq('id', organizationId).maybeSingle();
    if (orgError || !org || org.deleted_at) throw new Error(orgError?.message || 'organization not found');
    // The shared loader reads the organization's config and applies its own
    // data window (windowDays undefined = the app's rule), so the pack rests
    // on the same row set the dashboard loads.
    const loaded = await bundle.loadOrgRows(admin, {
      organizationId,
      // 'connector' = the assistant's columns plus pay (owner decision 2026-10-18).
      // The pay is lifted off the rows below, before any pack reads them.
      purpose: 'connector',
      budgetMs: Math.max(10000, deadline - Date.now() - 15000),
      log: (line) => log(`${organizationId} ${line}`),
    });
    const loadMs = Date.now() - started;
    const raw = loaded.raw;
    // Pay leaves the rows here: the packs (readable by every member) and the
    // snapshot's requisitions and candidates streams never carry it. It is
    // written as the snapshot's own `pay` stream, whose chunks migration 128
    // shows only to someone who may see pay. Apply 128 before deploying this.
    const payLines = bundle.splitPay(raw);
    const storedConfig = loaded.config ?? null;
    const windowDays = loaded.window?.days ?? null;
    const now = clock();
    const packsStarted = Date.now();
    // Packs count days and weeks on the organization's dates, as its staff's browsers do.
    const timezone = typeof storedConfig?.timezone === 'string' && storedConfig.timezone ? storedConfig.timezone : 'UTC';
    const rows = [];
    for (const scope of bundle.PACK_SCOPES) {
      const built = bundle.withTimezone(timezone, () => bundle.buildAssistantPack({ raw, storedConfig, orgId: organizationId, orgName: org.name, scope, now }));
      if (built.violations.length > 0) {
        throw new Error(`pii_gate: ${built.violations.length} violation(s) in scope ${scope}`);
      }
      rows.push({
        organization_id: organizationId,
        scope_key: scope,
        pack: built.pack,
        as_of: now.toISOString(),
        built_at: now.toISOString(),
        data_window_days: windowDays,
        timezone,
        builder_version: bundle.BUILDER_VERSION,
        bytes: built.bytes,
      });
    }
    const { error: writeError } = await admin.from('mcp_pack_cache').upsert(rows, { onConflict: 'organization_id,scope_key' });
    if (writeError) throw new Error(`write failed: ${writeError.message.slice(0, 120)}`);
    const packsMs = Date.now() - packsStarted;
    log(`${organizationId} built ${rows.length} packs reqs=${raw.requisitions?.length ?? '?'} cands=${raw.candidates?.length ?? '?'} events=${raw.events?.length ?? '?'} load_ms=${loadMs} packs_ms=${packsMs}`);

    // The row snapshot (migration 113, plan section 2) only when the rows
    // changed or someone asked (F3): a completed Greenhouse applications sync
    // newer than the current snapshot, no snapshot yet, or an explicit request.
    const { data: needsSnapshot, error: needError } = await admin.rpc('mcp_snapshot_needs_build', { p_org: organizationId });
    if (needError) throw new Error(`snapshot check failed: ${needError.message.slice(0, 120)}`);
    if (needsSnapshot === true) {
      const prepareStarted = Date.now();
      const prepared = bundle.prepareOrgRows(raw, storedConfig);
      const prepareMs = Date.now() - prepareStarted;
      const serializeStarted = Date.now();
      const serialized = bundle.serializeSnapshot(prepared, { asOf: now, builtAt: now, builderVersion: bundle.BUILDER_VERSION, timezone, pay: payLines });
      const serializeMs = Date.now() - serializeStarted;
      const writeStarted = Date.now();
      await bundle.writeSnapshot(admin, organizationId, serialized);
      const compressed = serialized.chunks.reduce((n, c) => n + c.bytes, 0);
      log(`${organizationId} snapshot ${serialized.head.snapshot_id} chunks=${serialized.chunks.length} compressed_bytes=${compressed} tz=${timezone} prepare_ms=${prepareMs} serialize_ms=${serializeMs} write_ms=${Date.now() - writeStarted}`);
    } else {
      log(`${organizationId} snapshot current`);
    }
    log(`${organizationId} done total_ms=${Date.now() - started}`);
  }

  return async function fetch(request) {
    if (request.method !== 'POST') return json(405, { error: 'method_not_allowed' });
    if (env.MCP_DISABLED === '1') return json(503, { skipped: 'disabled' });
    if (!isScheduledCall(request, env.GH_CRON_SECRET)) return json(401, { error: 'unauthorized' });

    const url = env.SUPABASE_URL || env.REACT_APP_SUPABASE_URL;
    const key = env.SUPABASE_SERVICE_ROLE_KEY;
    if (!url || !key) return json(500, { error: 'server_misconfigured' });

    let body = {};
    try { body = await request.json(); } catch { body = {}; }
    const requested = typeof body?.organization_id === 'string' && UUID.test(body.organization_id) ? body.organization_id.toLowerCase() : null;

    const admin = await createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
    const bundle = await loadBundle();
    const deadline = Date.now() + BUDGET_MS;
    const results = [];

    if (requested) {
      const { error } = await admin.rpc('mcp_pack_request', { p_org: requested });
      if (error) log(`request ${requested} failed: ${error.message.slice(0, 120)}`);
    }

    while (deadline - Date.now() > MIN_REMAINING_MS) {
      const { data: organizationId, error } = await admin.rpc('mcp_pack_next_org');
      if (error) { results.push({ error: error.message.slice(0, 120) }); break; }
      if (!organizationId) break;
      try {
        await buildOne(admin, bundle, organizationId, deadline);
        await admin.rpc('mcp_pack_finish', { p_org: organizationId, p_error: null });
        results.push({ organization_id: organizationId, ok: true });
      } catch (error) {
        const message = String(error?.message || error).slice(0, 200);
        log(`${organizationId} failed: ${message}`);
        await admin.rpc('mcp_pack_finish', { p_org: organizationId, p_error: message });
        results.push({ organization_id: organizationId, ok: false, error: message });
      }
      if (results.length >= 5) break;
    }
    return json(200, { built: results });
  };
}

const handler = createHandler();
export const POST = (request) => handler(request);
export const config = { maxDuration: 300 };
