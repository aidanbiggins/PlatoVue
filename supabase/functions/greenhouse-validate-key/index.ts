// greenhouse-validate-key
//
// Test a Harvest v3 (OAuth) credential and store it. Body { organization_id,
// v3: { client_id, client_secret, sub_user_id? } }; the caller must be an
// admin of the org. Greenhouse turned Harvest v1 keys off in October 2026, so
// a body with only a v1 `api_token` is refused with the way to connect.
//   1. An org with no integration row must hold no rows yet: Greenhouse
//      records beside sample or CSV rows would double every count (409
//      org_has_data, before Greenhouse is called).
//   2. Mint a token at auth.greenhouse.io/token (client credentials).
//   3. GET /v3/users?per_page=1. Failure here fails the test.
//   4. GET /v3/offers?per_page=1. Empty or refused only warns: Greenhouse
//      returns private data (offers, salary) EMPTY, not 403, when the acting
//      user lacks the private-data permission.
//   5. Encrypt the secret with the shared vault helper, then
//      (_shared/greenhouseConnect.ts#v3ConnectWrite):
//        * existing row: write only v3_client_id, the secret, v3_sub_user_id
//          and v3_validated_at (migration 098). sync_enabled and updated_at
//          stay as they are.
//        * no row: create one (migration 103 lets the retired v1 key column
//          be null) with the scheduled sync on. The client calls
//          greenhouse-discover next.
//      The secret is never echoed.

import { serve } from 'https://deno.land/std@0.177.0/http/server.ts';
import { createClient, type SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { buildCorsHeaders } from '../_shared/cors.ts';
import { HarvestError, encryptForVault } from '../_shared/greenhouse.ts';
import { createV3Session, getV3Token, harvestV3Fetch, normalizeSubUserId, v3CredentialProblem } from '../_shared/greenhouseV3.ts';
import { ORG_HAS_DATA_MESSAGE, V3_ONLY_NOT_READY_MESSAGE, organizationRefusal, v3ConnectWrite } from '../_shared/greenhouseConnect.ts';
import { isDelegatedToken } from '../_shared/delegatedToken.ts';

const ALLOW_HEADERS =
  'authorization, x-client-info, apikey, content-type';

serve(async (req: Request) => {
  const cors = buildCorsHeaders(req, { 'Access-Control-Allow-Headers': ALLOW_HEADERS });

  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: cors.headers });
  }
  if (!cors.allowed) return jsonResponse(403, { error: 'origin not allowed' }, cors.headers);
  if (req.method !== 'POST') return jsonResponse(405, { error: 'POST required' }, cors.headers);

  // -- 1. AuthN: require a logged-in user --
  const authHeader = req.headers.get('authorization');
  if (!authHeader?.startsWith('Bearer ')) {
    return jsonResponse(401, { error: 'missing bearer token' }, cors.headers);
  }
  const jwt = authHeader.slice('Bearer '.length);

  const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
  const admin = createClient(supabaseUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const { data: userResult, error: userErr } = await admin.auth.getUser(jwt);
  if (userErr || !userResult?.user) {
    return jsonResponse(401, { error: 'invalid session' }, cors.headers);
  }
  if (isDelegatedToken(jwt)) return jsonResponse(403, { error: 'connected apps cannot do this' }, cors.headers);
  const userId = userResult.user.id;

  // -- 2. Parse body --
  let body: { api_token?: string; organization_id?: string; v3?: { client_id?: unknown; client_secret?: unknown; sub_user_id?: unknown } };
  try {
    body = await req.json();
  } catch {
    return jsonResponse(400, { error: 'invalid JSON body' }, cors.headers);
  }
  const v3Input = body.v3 && typeof body.v3 === 'object' ? body.v3 : null;
  const organizationId = (body.organization_id ?? '').trim();
  if (!v3Input) {
    return jsonResponse(400, {
      ok: false,
      reason: body.api_token ? 'v1_retired' : 'invalid_input',
      message: 'Greenhouse turned Harvest v1 API keys off. Connect with a Harvest v3 (OAuth) credential.',
    }, cors.headers);
  }
  if (!organizationId) return jsonResponse(400, { error: 'organization_id required' }, cors.headers);

  // -- 3. AuthZ: caller must be an admin of the org --
  const { data: membership, error: memErr } = await admin
    .from('organization_members')
    .select('role')
    .eq('user_id', userId)
    .eq('organization_id', organizationId)
    .maybeSingle();
  if (memErr) {
    console.error('[validate-key] membership lookup failed', memErr);
    return jsonResponse(500, { error: 'membership lookup failed' }, cors.headers);
  }
  if (!membership || (membership.role !== 'admin' && !(await isSuperAdmin(admin, userId)))) {
    return jsonResponse(403, { error: 'org admin required' }, cors.headers);
  }

  // -- 3b. A deleted organization connects nothing (migration 108) --
  const { data: orgRow, error: orgErr } = await admin
    .from('organizations')
    .select('deleted_at')
    .eq('id', organizationId)
    .maybeSingle();
  if (orgErr) {
    console.error('[validate-key] organization lookup failed', orgErr);
    return jsonResponse(500, { error: 'organization lookup failed' }, cors.headers);
  }
  const orgRefusal = organizationRefusal(orgRow);
  if (orgRefusal) {
    return jsonResponse(orgRefusal.status, { ok: false, reason: orgRefusal.reason, message: orgRefusal.message, error: orgRefusal.message }, cors.headers);
  }

  return validateV3(admin, organizationId, userId, v3Input, cors.headers);
});

// ---- Harvest v3 (OAuth) ------------------------------------------------------

async function validateV3(
  admin: SupabaseClient,
  organizationId: string,
  userId: string,
  input: { client_id?: unknown; client_secret?: unknown; sub_user_id?: unknown },
  headers: Record<string, string>,
): Promise<Response> {
  const problem = v3CredentialProblem({ clientId: input.client_id, clientSecret: input.client_secret, subUserId: input.sub_user_id });
  if (problem) return jsonResponse(400, { ok: false, reason: 'invalid_input', message: problem }, headers);
  const clientId = String(input.client_id).trim();
  const clientSecret = String(input.client_secret).trim();
  const subUserId = normalizeSubUserId(input.sub_user_id);

  const { data: existing, error: existingErr } = await admin
    .from('gh_integrations')
    .select('id')
    .eq('organization_id', organizationId)
    .maybeSingle();
  if (existingErr) {
    console.error('[validate-key:v3] integration lookup failed', { code: existingErr.code ?? null });
    return jsonResponse(500, { error: 'integration lookup failed' }, headers);
  }

  // A new connection starts from an empty workspace (see the header).
  if (!existing) {
    const { data: rows, error: rowsErr } = await admin
      .from('requisitions')
      .select('req_id')
      .eq('organization_id', organizationId)
      .limit(1);
    if (rowsErr || !Array.isArray(rows)) {
      console.error('[validate-key:v3] existing data check failed', { code: rowsErr?.code ?? null });
      return jsonResponse(500, { ok: false, reason: 'data_check_failed', message: 'Could not check this workspace for existing data. Try again.' }, headers);
    }
    if (rows.length > 0) {
      return jsonResponse(409, { ok: false, reason: 'org_has_data', message: ORG_HAS_DATA_MESSAGE }, headers);
    }
  }

  const session = createV3Session({ clientId, clientSecret, subUserId });
  try {
    await getV3Token(session);
  } catch (err) {
    return v3Failure(err, 'token', headers);
  }
  try {
    await harvestV3Fetch(session, { pathOrUrl: '/v3/users', query: { per_page: 1 }, maxRetries: 1 });
  } catch (err) {
    return v3Failure(err, 'users', headers);
  }

  // Offers come back EMPTY (not 403) when the acting user lacks the
  // private-data permission, so an empty list is a warning, not a failure.
  let offersVisible = false;
  let warning: string | null = null;
  try {
    const offers = await harvestV3Fetch(session, { pathOrUrl: '/v3/offers', query: { per_page: 1 }, maxRetries: 1 });
    offersVisible = offers.rows.length > 0;
    if (!offersVisible) {
      warning = subUserId
        ? 'Connected, but Greenhouse returned no offers. The Greenhouse user this credential acts as probably lacks the permission to see private fields, salary and offers. Hires, offers and accept rate need it.'
        : 'Connected, but Greenhouse returned no offers. If your account has offers, check that the credential can read offers. Hires, offers and accept rate need it.';
    }
  } catch (err) {
    const status = err instanceof HarvestError ? err.status : 0;
    warning = status === 403
      ? 'Connected, but this credential is not allowed to read offers. Add the offers read scope in Greenhouse. Hires, offers and accept rate need it.'
      : 'Connected, but the offers check did not finish. Try again shortly.';
  }

  let encryptedSecret;
  try {
    encryptedSecret = await encryptForVault(clientSecret);
  } catch (err) {
    console.error('[validate-key:v3] encrypt failed', err instanceof Error ? err.name : 'unknown');
    return jsonResponse(500, { error: 'encryption failed' }, headers);
  }
  const validatedAt = new Date().toISOString();
  const write = v3ConnectWrite({
    exists: !!existing,
    organizationId,
    userId,
    clientId,
    encryptedSecret,
    subUserId,
    validatedAt,
  });

  let created = false;
  let persistErr: { code?: string } | null = null;
  if (write.kind === 'insert') {
    const { error: insertErr } = await admin.from('gh_integrations').insert(write.row);
    if (!insertErr) {
      created = true;
    } else if (insertErr.code === '23505') {
      // Another admin connected this org a moment ago: store the credential on their row.
      const { error: updateErr } = await admin
        .from('gh_integrations')
        .update(write.patchOnConflict)
        .eq('organization_id', organizationId);
      persistErr = updateErr;
    } else {
      // 23502 (not-null): migration 103 not applied yet.
      persistErr = insertErr;
    }
  } else {
    // updated_at / updated_by are left alone on purpose: the backfill treats a
    // newer gh_integrations.updated_at as a settings change and re-pulls every
    // job. Adding a credential changes no mapping.
    const { error: updateErr } = await admin
      .from('gh_integrations')
      .update(write.patch)
      .eq('organization_id', organizationId);
    persistErr = updateErr;
  }
  if (persistErr) {
    // 42703: migration 098 not applied yet.
    console.error('[validate-key:v3] persist failed', { code: persistErr.code ?? null });
    if (persistErr.code === '23502') {
      return jsonResponse(503, { ok: false, reason: 'not_ready', message: V3_ONLY_NOT_READY_MESSAGE }, headers);
    }
    return jsonResponse(500, { error: 'persist failed' }, headers);
  }

  return jsonResponse(
    200,
    {
      ok: true,
      version: 'v3',
      created,
      v3_validated_at: validatedAt,
      offers_visible: offersVisible,
      warning,
      next_step: created ? 'call greenhouse-discover' : null,
    },
    headers,
  );
}

function v3Failure(err: unknown, step: 'token' | 'users', headers: Record<string, string>): Response {
  const status = err instanceof HarvestError ? err.status : 0;
  if (step === 'token' && (status === 400 || status === 401 || status === 403)) {
    return jsonResponse(400, { ok: false, reason: 'unauthorized', message: 'Greenhouse did not accept this Client ID and secret. Check both and try again.' }, headers);
  }
  if (step === 'users' && (status === 401 || status === 403)) {
    return jsonResponse(400, { ok: false, reason: 'forbidden', message: 'Greenhouse accepted the credential but refused to list users. Grant the read scopes PlatoVue needs, including users.' }, headers);
  }
  if (status === 429) {
    return jsonResponse(502, { ok: false, reason: 'rate_limited', message: 'Greenhouse is rate limiting requests. Try again in a minute.' }, headers);
  }
  // Messages from greenhouseV3 carry no response body and no credential.
  const detail = err instanceof HarvestError ? err.message : 'Greenhouse could not be reached.';
  console.error('[validate-key:v3] probe failed', { step, status });
  return jsonResponse(502, { ok: false, reason: 'upstream_error', message: detail }, headers);
}

async function isSuperAdmin(
  admin: ReturnType<typeof createClient>,
  userId: string,
): Promise<boolean> {
  const { data } = await admin
    .from('super_admins')
    .select('user_id')
    .eq('user_id', userId)
    .maybeSingle();
  return !!data;
}

async function safeText(res: Response): Promise<string> {
  try {
    return await res.text();
  } catch {
    return '';
  }
}

function jsonResponse(
  status: number,
  body: unknown,
  corsHeaders: Record<string, string>,
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...corsHeaders },
  });
}
