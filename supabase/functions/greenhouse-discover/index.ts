// greenhouse-discover
//
// Auto-discover the shape of the connected Greenhouse tenant:
//   - Offices, departments, users (with role inference)
//   - Active + archived jobs (24mo window)
//   - Per-job stages
//   - Custom fields on candidate / application / job / offer
//   - Sources
//   - EEOC availability (gated; skipped unless eeoc_ingest_enabled)
//
// Reads Harvest v3 with the org's OAuth credential (Greenhouse turned Harvest
// v1 keys off in October 2026). The adapters return the object shapes v1 did
// (_shared/greenhouseDiscovery.ts lists every piece and its v3 source), so
// the response and the persisted fingerprint keep their shape; `api_version`
// and `notes` in the response say what v3 could not give.
//
// Output:
//   - Persists tenant fingerprint with schema_hash to gh_tenant_fingerprint
//   - Seeds gh_stage_mapping rows (per-job stages → unmapped, awaiting
//     clustering in Phase 4)
//   - Returns the discovered payload to the caller for UI display

import { serve } from 'https://deno.land/std@0.177.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { buildCorsHeaders } from '../_shared/cors.ts';
import { organizationRefusal } from '../_shared/greenhouseConnect.ts';
import { fingerprintTenant, HarvestError } from '../_shared/greenhouse.ts';
import { createV3Session, loadV3Credentials, type V3Credentials } from '../_shared/greenhouseV3.ts';
import { runDiscovery, v3DiscoverySource, type DiscoveryPayload, type DiscoverySource } from '../_shared/greenhouseDiscovery.ts';
import { isDelegatedToken } from '../_shared/delegatedToken.ts';

const ALLOW_HEADERS = 'authorization, x-client-info, apikey, content-type';

serve(async (req: Request) => {
  const cors = buildCorsHeaders(req, { 'Access-Control-Allow-Headers': ALLOW_HEADERS });
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors.headers });
  if (!cors.allowed) return json(403, { error: 'origin not allowed' }, cors.headers);
  if (req.method !== 'POST') return json(405, { error: 'POST required' }, cors.headers);

  const authHeader = req.headers.get('authorization');
  if (!authHeader?.startsWith('Bearer ')) {
    return json(401, { error: 'missing bearer token' }, cors.headers);
  }
  const jwt = authHeader.slice(7);

  const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
  const admin = createClient(supabaseUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const { data: userResult, error: userErr } = await admin.auth.getUser(jwt);
  if (userErr || !userResult?.user) return json(401, { error: 'invalid session' }, cors.headers);
  if (isDelegatedToken(jwt)) return json(403, { error: 'connected apps cannot do this' }, cors.headers);
  const userId = userResult.user.id;

  let body: { organization_id?: string };
  try {
    body = await req.json();
  } catch {
    return json(400, { error: 'invalid JSON body' }, cors.headers);
  }
  const organizationId = (body.organization_id ?? '').trim();
  if (!organizationId) return json(400, { error: 'organization_id required' }, cors.headers);

  // Membership check
  const { data: membership } = await admin
    .from('organization_members')
    .select('role')
    .eq('user_id', userId)
    .eq('organization_id', organizationId)
    .maybeSingle();
  if (!membership) return json(403, { error: 'not a member of org' }, cors.headers);

  // A deleted organization discovers nothing (migration 108).
  const { data: orgRow, error: orgErr } = await admin
    .from('organizations')
    .select('deleted_at')
    .eq('id', organizationId)
    .maybeSingle();
  if (orgErr) return json(500, { error: 'organization lookup failed' }, cors.headers);
  const orgRefusal = organizationRefusal(orgRow);
  if (orgRefusal) return json(orgRefusal.status, { error: orgRefusal.message, reason: orgRefusal.reason }, cors.headers);

  // Load integration.
  const { data: integration, error: integErr } = await admin
    .from('gh_integrations')
    .select('eeoc_ingest_enabled')
    .eq('organization_id', organizationId)
    .maybeSingle();
  if (integErr || !integration) {
    return json(404, { error: 'integration not found — validate key first' }, cors.headers);
  }

  // Harvest v3 with the org's OAuth credential.
  let v3Creds: V3Credentials | null = null;
  try {
    v3Creds = await loadV3Credentials(admin, organizationId);
  } catch (err) {
    console.error('[discover] the Harvest v3 credential could not be opened', { error: err instanceof Error ? err.name : 'unknown' });
    return json(500, { error: 'the stored Harvest v3 credential could not be opened' }, cors.headers);
  }
  if (!v3Creds) {
    return json(409, { ok: false, reason: 'no_credential', message: 'Store the Harvest v3 credential first.' }, cors.headers);
  }
  const source: DiscoverySource = v3DiscoverySource(createV3Session(v3Creds));
  const notes: string[] = [
    'Read from Harvest v3.',
    'Users: v3 does not list Greenhouse service accounts, so the user count can be lower than the user list in Greenhouse.',
    'Custom fields: per-office / per-department visibility is not read from v3, so those lists are omitted.',
  ];

  // ---- Discovery (all small; OK to do serially under the rate limit) ----

  let discovery: DiscoveryPayload;
  try {
    discovery = await runDiscovery(source, { eeocEnabled: !!integration.eeoc_ingest_enabled });
  } catch (err) {
    console.error('[discover] discovery failed', err instanceof Error ? err.message : String(err));
    if (err instanceof HarvestError && err.status === 401) {
      return json(400, { ok: false, reason: 'unauthorized', message: 'Greenhouse refused the Harvest v3 credential' }, cors.headers);
    }
    return json(502, { ok: false, error: String(err) }, cors.headers);
  }

  // ---- Persist fingerprint ----

  const schemaHash = await fingerprintTenant({
    stage_taxonomy: discovery.stage_taxonomy.map((t) => ({
      job_id: t.job_id,
      stages: (t.stages as Array<{ id: number; name: string }>).map((s) => ({
        id: s.id,
        name: s.name,
      })),
    })),
    custom_fields: Object.fromEntries(
      Object.entries(discovery.custom_fields).map(([k, v]) => [
        k,
        (v as Array<{ id: number; name: string; field_type?: string }>).map((cf) => ({
          id: cf.id,
          name: cf.name,
          field_type: cf.field_type,
        })),
      ]),
    ),
    sources: (discovery.sources as Array<{ id: number; name: string; source_type?: { id: number } }>).map((s) => ({
      id: s.id,
      name: s.name,
      source_type_id: s.source_type?.id,
    })),
  });

  const { error: fpErr } = await admin
    .from('gh_tenant_fingerprint')
    .upsert(
      {
        organization_id: organizationId,
        schema_hash: schemaHash,
        offices_count: discovery.offices.length,
        departments_count: discovery.departments.length,
        users_count: discovery.users.length,
        active_jobs_count: discovery.active_jobs.length,
        archived_jobs_count: discovery.archived_jobs.length,
        discovered_payload: {
          stage_taxonomy: discovery.stage_taxonomy,
          custom_fields: discovery.custom_fields,
          sources: discovery.sources,
          eeoc_available: discovery.eeoc_available,
          rate_limit: discovery.rate_limit,
        },
        discovered_at: new Date().toISOString(),
      },
      { onConflict: 'organization_id' },
    );
  if (fpErr) {
    console.error('[discover] fingerprint persist failed', fpErr);
    return json(500, { error: 'persist failed' }, cors.headers);
  }

  // ---- Seed stage_mapping rows + run inline clustering ----
  //
  // For each discovered job_stage we apply the same regex-driven classifier
  // as the Mega Report parser. canonical_stage / confidence are persisted so
  // downstream code can read straight from gh_stage_mapping without
  // re-running the classifier. Rows below 'high' confidence are exactly
  // what the Mapping Confidence UI surfaces for admin review (Phase 4
  // follow-on). Auto-mapping never blocks ingest — confidence='unmapped'
  // rows still get a row, just with canonical_stage=null.

  const stageRows: Array<{
    organization_id: string;
    job_id: string;
    gh_stage_id: string;
    gh_stage_name: string;
    canonical_stage: string | null;
    confidence: string;
    source: string;
  }> = [];
  for (const tax of discovery.stage_taxonomy) {
    for (const stage of tax.stages as Array<{ id: number; name: string }>) {
      const cluster = inlineCluster(stage.name);
      stageRows.push({
        organization_id: organizationId,
        job_id: tax.job_id,
        gh_stage_id: String(stage.id),
        gh_stage_name: stage.name,
        canonical_stage: cluster.canonical,
        confidence: cluster.confidence,
        source: 'auto',
      });
    }
  }
  // Never clobber rows an admin set by hand (source='manual').
  const { data: manualRows } = await admin
    .from('gh_stage_mapping')
    .select('gh_stage_id')
    .eq('organization_id', organizationId)
    .eq('source', 'manual');
  const manualIds = new Set(((manualRows ?? []) as Array<{ gh_stage_id: string }>).map((r) => r.gh_stage_id));
  const autoRows = stageRows.filter((r) => !manualIds.has(r.gh_stage_id));

  if (autoRows.length > 0) {
    const { error: mapErr } = await admin
      .from('gh_stage_mapping')
      .upsert(autoRows, { onConflict: 'organization_id,gh_stage_id' });
    if (mapErr) {
      console.warn('[discover] stage mapping seed had errors', mapErr);
    }
  }

  // Compute counts per confidence band for the response summary — useful
  // to drive the post-onboarding "review N stages" CTA in the UI.
  const confidenceCounts = stageRows.reduce<Record<string, number>>((acc, r) => {
    acc[r.confidence] = (acc[r.confidence] ?? 0) + 1;
    return acc;
  }, {});

  return json(
    200,
    {
      ok: true,
      schema_hash: schemaHash,
      summary: {
        offices: discovery.offices.length,
        departments: discovery.departments.length,
        users: discovery.users.length,
        active_jobs: discovery.active_jobs.length,
        archived_jobs: discovery.archived_jobs.length,
        stages_sampled: stageRows.length,
        stage_clustering: confidenceCounts,
        custom_fields: {
          candidate: discovery.custom_fields.candidate.length,
          application: discovery.custom_fields.application.length,
          job: discovery.custom_fields.job.length,
          offer: discovery.custom_fields.offer.length,
        },
        sources: discovery.sources.length,
        eeoc_available: discovery.eeoc_available,
      },
      next_step: 'call greenhouse-backfill',
      api_version: source.version,
      notes,
    },
    cors.headers,
  );
});

/**
 * Inline stage clustering. Mirrors src/productivity-dashboard/services/
 * greenhouseMapping.ts::clusterStage exactly. Edge Functions can't import
 * the Node module, so we keep them in sync by convention — covered by a
 * cross-module consistency check we can add as a follow-on lint.
 */
function inlineCluster(name: string): { canonical: string | null; confidence: string } {
  if (!name) return { canonical: null, confidence: 'unmapped' };
  const n = name.toLowerCase();
  const map: Array<[RegExp, string, 'high' | 'medium']> = [
    [/\bhired\b/i, 'HIRED', 'high'],
    [/\bwithdr/i, 'WITHDREW', 'high'],
    [/\brejected\b/i, 'REJECTED', 'high'],
    [/\bdebrief\b|\bfinal\b|\bexecutive\s*review\b/i, 'FINAL', 'medium'],
    [/\boffer\b/i, 'OFFER', 'high'],
    [/\bonsite\b|\bon-site\b|\bpanel\b|\bteam\s*interview\b|\btechnical\s*(interview|screen)\b|\bcoding?\s*(interview|screen|challenge)\b|\btake[\s-]*home\b/i, 'ONSITE', 'high'],
    // The hiring manager's résumé review is their first look: HM screen (owner decision 2026-10-05, reversing 2026-09-23).
    [/\b(?:hiring\s*manager|hm)\s*(?:r[eé]sum[eé]\s*)?review\b/i, 'HM_SCREEN', 'medium'],
    [/\bhiring\s*manager\b|\bhm\s*screen\b|\bhm\s*phone\b/i, 'HM_SCREEN', 'medium'],
    [/\bphone\s*screen\b|\brecruiter\s*screen\b|\binitial\s*screen\b|\bprescreen\b/i, 'SCREEN', 'medium'],
    [/\bapplication\s*review\b|\bnew\s*application\b|\bapplied\b/i, 'APPLIED', 'medium'],
    [/\blead\b|\bprospect\b|\bsourced\b|\bcontacted\b/i, 'LEAD', 'medium'],
  ];
  for (const [pattern, canonical, confidence] of map) {
    if (pattern.test(n)) return { canonical, confidence };
  }
  return { canonical: null, confidence: 'unmapped' };
}

function json(status: number, body: unknown, corsHeaders: Record<string, string>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...corsHeaders },
  });
}
