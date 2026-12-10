// benchmark-snapshot
//
// The nightly cross-company benchmark job (docs/benchmarks-plan-2026-10-08.md,
// migration 111). One organization per invocation, under the lease in
// benchmark_runs:
//
//   POST /functions/v1/benchmark-snapshot
//     header x-gh-cron-secret: <GH_CRON_SECRET>      (pg_cron, migration 111), or
//     Authorization: Bearer <a super admin's JWT>    optional body { organization_id } runs that one now
//
// Flow: lease an organization (benchmark_next_org) -> read its rows with the
// shared loader (src/shared/orgRowsLoader.ts: the app's own data-window rules,
// paged by key, never by offset, under the benchmark column projection) ->
// compute the four measures with the app's own services (src/shared/benchmarkJob.ts,
// compiled into metrics.bundle.mjs by `npm run benchmark:bundle`) -> upsert
// aggregate rows into benchmark_snapshots -> release the lease (benchmark_finish).
// A failure releases the lease with a short message and answers 500 with a
// fixed code. The Vercel function (api/benchmark-snapshot.js) imports the same
// bundle, so both entry points read and count the same way, with one gap:
// the bundle counts days on the organization's dates by setting the process
// timezone, which Node honours and this Deno runtime may not, so this
// fallback can count on UTC dates. The schedule calls the Vercel function.
//
// Aggregates only leave this function: no candidate id, name or requisition
// title is written anywhere. candidate_names is never read. Logs carry ids
// and counts. Kill switch: BENCHMARKS_DISABLED=1 answers 200 {skipped:'disabled'}.
//
// Deploy with --no-verify-jwt (the scheduler sends a shared secret, not a JWT;
// this function does its own authorisation).

import { serve } from 'https://deno.land/std@0.177.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { buildCorsHeaders } from '../_shared/cors.ts';
// @ts-types="./metrics.bundle.d.mts"
import { measuresFromRawRows, loadOrgRows } from './metrics.bundle.mjs';
import { isDelegatedToken } from '../_shared/delegatedToken.ts';

const ALLOW_HEADERS = 'authorization, x-client-info, apikey, content-type, x-gh-cron-secret';

const BUDGET_MS = 280_000;
const LEASE_MINUTES = 30;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Admin = ReturnType<typeof createClient>;

// Compared in constant time; refused when the secret is unset.
function isScheduledCall(req: Request): boolean {
  const expected = Deno.env.get('GH_CRON_SECRET') ?? '';
  const given = req.headers.get('x-gh-cron-secret') ?? '';
  if (!expected || !given || expected.length !== given.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ given.charCodeAt(i);
  return diff === 0;
}

async function isSuperAdmin(req: Request, admin: Admin): Promise<boolean> {
  const auth = req.headers.get('authorization');
  if (!auth?.startsWith('Bearer ')) return false;
  const { data, error } = await admin.auth.getUser(auth.slice(7));
  if (error || !data?.user) return false;
  // A connected app (OAuth token) is never a super admin here.
  if (isDelegatedToken(auth)) return false;
  const { data: row } = await admin.from('super_admins').select('user_id').eq('user_id', data.user.id).maybeSingle();
  return !!row;
}

function json(status: number, body: unknown, headers: Record<string, string>): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...headers, 'Content-Type': 'application/json' } });
}

/** Lease an organization someone asked for by id, the way benchmark_next_org leases the next one. Null when it is held or gone. */
async function leaseSpecific(admin: Admin, organizationId: string): Promise<string | null> {
  const { data: org, error: orgError } = await admin.from('organizations').select('id').eq('id', organizationId).is('deleted_at', null).maybeSingle();
  if (orgError) throw new Error(`organization lookup failed: ${orgError.message}`);
  if (!org) return null;
  const { data: run, error: runError } = await admin.from('benchmark_runs').select('lease_until').eq('organization_id', organizationId).maybeSingle();
  if (runError) throw new Error(`lease lookup failed: ${runError.message}`);
  const until = (run as { lease_until?: string | null } | null)?.lease_until;
  if (until && Date.parse(until) > Date.now()) return null;
  const nowIso = new Date().toISOString();
  const { error } = await admin.from('benchmark_runs').upsert({
    organization_id: organizationId,
    lease_until: new Date(Date.now() + LEASE_MINUTES * 60000).toISOString(),
    last_started_at: nowIso,
    last_error: null,
  }, { onConflict: 'organization_id' });
  if (error) throw new Error(`lease failed: ${error.message}`);
  return organizationId;
}

/** A failure short enough to store and free of row contents: our own words plus the database's message, never its details. */
function failureText(err: unknown): string {
  const raw = (err as { message?: unknown } | null)?.message;
  const message = typeof raw === 'string' ? raw : String(err);
  return message.replace(/\s+/g, ' ').slice(0, 200);
}

serve(async (req: Request) => {
  const cors = buildCorsHeaders(req, { 'Access-Control-Allow-Headers': ALLOW_HEADERS, 'Access-Control-Allow-Methods': 'POST, OPTIONS' });
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors.headers });
  if (req.method !== 'POST') return json(405, { error: 'POST required' }, cors.headers);

  const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { autoRefreshToken: false, persistSession: false } });

  // The scheduler's shared secret is the whole credential for a server call; a browser call must be a super admin.
  if (!isScheduledCall(req)) {
    if (!cors.allowed) return json(403, { error: 'forbidden' }, cors.headers);
    if (!await isSuperAdmin(req, admin)) return json(403, { error: 'forbidden' }, cors.headers);
  }

  if ((Deno.env.get('BENCHMARKS_DISABLED') ?? '') === '1') return json(200, { skipped: 'disabled' }, cors.headers);

  let body: { organization_id?: unknown } = {};
  try { body = await req.json(); } catch { /* the scheduler posts {scheduled:true}; an empty body is fine */ }
  const requested = typeof body.organization_id === 'string' ? body.organization_id.trim() : '';
  if (requested && !UUID.test(requested)) return json(400, { error: 'organization_id must be a uuid' }, cors.headers);

  let organizationId: string | null = null;
  try {
    if (requested) {
      organizationId = await leaseSpecific(admin, requested);
      if (!organizationId) return json(200, { skipped: 'unavailable' }, cors.headers);
    } else {
      const { data, error } = await admin.rpc('benchmark_next_org');
      if (error) throw new Error(`benchmark_next_org failed: ${error.message}`);
      organizationId = typeof data === 'string' ? data : null;
      if (!organizationId) return json(200, { skipped: 'nothing_due' }, cors.headers);
    }
  } catch (err) {
    console.error('[benchmark-snapshot] lease failed', failureText(err));
    return json(500, { error: 'benchmark_failed' }, cors.headers);
  }

  const started = Date.now();
  const controller = new AbortController();
  const deadline = setTimeout(() => controller.abort(), BUDGET_MS);
  let error: string | null = null;
  try {
    const bounded = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
      auth: { autoRefreshToken: false, persistSession: false },
      global: { fetch: (input: RequestInfo | URL, init?: RequestInit) => fetch(input, { ...init, signal: controller.signal }) },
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
    console.log(`[benchmark-snapshot] org=${organizationId} rows=${rows.length} reqs=${counts.requisitions} candidates=${counts.candidates} events=${counts.events} ms=${Date.now() - started}`);
  } catch (err) {
    error = failureText(err);
    console.error(`[benchmark-snapshot] org=${organizationId} failed: ${error}`);
  } finally {
    clearTimeout(deadline);
  }

  // Free the lease whatever happened; a failed finish is logged and leaves the 30-minute lease to expire.
  const { error: finishError } = await admin.rpc('benchmark_finish', { p_org: organizationId, p_error: error });
  if (finishError) console.error(`[benchmark-snapshot] org=${organizationId} finish failed: ${failureText(finishError.message)}`);
  if (error) return json(500, { error: 'benchmark_failed' }, cors.headers);
  return json(200, { ok: true, organization_id: organizationId }, cors.headers);
});
