// juicebox-integration
//
// Connects an organization's Juicebox account and pulls its weekly outreach
// totals. One function, six routes:
//
//   POST {action:'start', organization_id, return_origin}  (org admin)
//        → registers PlatoVue with Juicebox once (dynamic client
//          registration), stores a single-use sign-in state with an
//          encrypted PKCE verifier, and returns Juicebox's sign-in URL.
//   GET  /juicebox-integration/callback?code&state       (browser redirect)
//        → keeps the code (encrypted) against the state and sends the
//          browser back to Settings → Juicebox with a one-time secret in
//          the URL fragment. Nothing is connected yet.
//   POST {action:'finish', organization_id, finish}     (the org admin who
//        started the sign-in) → exchanges the code, stores the tokens
//        encrypted, reads the account (whoami) and starts the first sync.
//        It takes both the starter's session and the secret only the
//        browser that came back from Juicebox holds, so approving someone
//        else's sign-in link connects nothing.
//   POST {action:'status', organization_id}            (org member)
//   POST {action:'disconnect', organization_id}        (org admin)
//   POST {action:'sync', organization_id}              (org admin, or the
//        scheduler with x-gh-cron-secret)
//
// Deploy with --no-verify-jwt: the callback comes from a browser redirect
// with no session. Every other route checks the caller itself.
//
// PlatoVue asks Juicebox only for `analytics:read`, runs only aggregate
// queries, and stores only counts. Tokens never leave this function.
//
// Every week a sync reads gets a row in the week ledger
// (sourcing_activity_weeks, migration 092), quiet weeks included, so the
// app can tell a week with no outreach from a week never read. The ledger
// also decides how far back a sync reads (weeksToRead); an older week whose
// rows still have people in sequences is read again too (weeksToSync).
//
// A week's rows and its ledger row are replaced together, in one
// transaction (replace_sourcing_activity_week, migration 093): a sync that
// fails part way leaves each week as the last sync or this one wrote it,
// never a mix of the two. Before 093 is applied, the old three writes stand.

import { serve } from 'https://deno.land/std@0.177.0/http/server.ts';
import { createClient, type SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { buildCorsHeaders } from '../_shared/cors.ts';
import { decryptFromVault, encryptForVault, type EncryptedBlob } from '../_shared/greenhouse.ts';
import {
  FIRST_SYNC_WEEKS, JUICEBOX_AUTH_METADATA_URL, JUICEBOX_MCP_URL, JUICEBOX_REAUTH_DAYS, JUICEBOX_SCOPE, OUTREACH_STATUS_GROUPS, ROUTINE_SYNC_WEEKS, TEAM_QUERY,
  activityQuery, authorizeUrl, buildCompanyWeekRows, buildWeekRows, companyWeeksToRead, dataRows, limited, readCompanyWeek, olderSyncWeeks, outreachQuery, parseMcpResponse, pkceChallenge, randomUrlToken, searchQuery, sha256Url, syncWeeks,
  teamOf, toolPayload, weeksToRead, weeksToSync,
} from '../../../src/shared/juiceboxSync.ts';
import { isDelegatedToken } from '../_shared/delegatedToken.ts';

const ALLOW_HEADERS = 'authorization, x-client-info, apikey, content-type';
const SETTINGS_PATH = '/settings/integrations/juicebox';
const STATE_TTL_MS = 10 * 60 * 1000;
/** A sync holds the organization this long; one that dies frees it after that. */
const SYNC_LEASE_MS = 5 * 60 * 1000;
const SOURCE = 'juicebox';
const WEEK_KEY = 'organization_id,source,week_start,recruiter_key,enrolled_by';
const LEDGER_KEY = 'organization_id,source,week_start';
/**
 * The company pass (124) starts no new week once the sync has run this
 * long: a week takes dozens of reads, so a backfill spreads over runs and
 * the lease (SYNC_LEASE_MS) is never outlived.
 */
const COMPANY_BUDGET_MS = 120 * 1000;
/**
 * A company week still being read is given up past this (its rows are
 * not written; the weeks before it are), so the sync ends inside its lease.
 */
const COMPANY_HARD_STOP_MS = SYNC_LEASE_MS - 30 * 1000;
/**
 * Company reads in flight at once. Juicebox allows about 120 tool calls a
 * minute per user and organization, shared with that person's own use of
 * Juicebox, so the pass reads gently and waits when told to.
 */
const COMPANY_READS_AT_ONCE = 2;

class CompanyTimeUp extends Error {}

/** Juicebox's rate-limit answer, with the wait it asks for (seconds), or null for any other error. */
function rateLimitWait(err: unknown): number | null {
  const text = errorText(err);
  if (!text.includes('rate_limit_exceeded')) return null;
  const match = text.match(/"retryAfterSeconds"\s*:\s*(\d+)/);
  return match ? Number(match[1]) : 30;
}
/** Postgres 42P01 / PostgREST PGRST205: the table is not there yet (migration 092 not applied). */
const missingTable = (error: { code?: string } | null) => error?.code === '42P01' || error?.code === 'PGRST205';
/** Postgres 42883 / PostgREST PGRST202: the function is not there yet (migration 093 not applied). */
const missingFunction = (error: { code?: string } | null) => error?.code === '42883' || error?.code === 'PGRST202';

interface AuthServerMetadata {
  authorization_endpoint: string;
  token_endpoint: string;
  registration_endpoint: string;
  revocation_endpoint?: string;
}

interface TokenSet { access_token: string; refresh_token: string | null }

class ReauthRequired extends Error {}

serve(async (req: Request) => {
  const url = new URL(req.url);
  if (req.method === 'GET' && url.pathname.endsWith('/callback')) return handleCallback(url);

  const cors = buildCorsHeaders(req, { 'Access-Control-Allow-Headers': ALLOW_HEADERS });
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors.headers });
  if (req.method !== 'POST') return json(405, { error: 'POST required' }, cors.headers);

  let body: { action?: string; organization_id?: string; return_origin?: string; finish?: string; scheduled?: boolean; wait_companies?: boolean };
  try { body = await req.json(); } catch { return json(400, { error: 'invalid JSON body' }, cors.headers); }
  const organizationId = (body.organization_id ?? '').trim();
  if (!organizationId) return json(400, { error: 'organization_id required' }, cors.headers);
  const admin = adminClient();

  // The scheduler calls sync with the shared cron secret and no session.
  if (body.action === 'sync' && isScheduledCall(req)) {
    try {
      // An operator run may wait for the company pass and see its result.
      return json(200, await syncOrganization(admin, organizationId, { companiesInBackground: body.wait_companies !== true }), {});
    } catch (err) {
      console.error('[juicebox] scheduled sync failed', errorText(err));
      return json(502, { ok: false, error: errorText(err) }, {});
    }
  }

  if (!cors.allowed) return json(403, { error: 'origin not allowed' }, cors.headers);
  const caller = await callerRole(req, admin, organizationId);
  if (!caller) return json(401, { error: 'sign in required' }, cors.headers);

  try {
    switch (body.action) {
      case 'status':
        if (caller.role === 'none') return json(403, { error: 'not a member of this organization' }, cors.headers);
        return json(200, await statusOf(admin, organizationId), cors.headers);
      case 'start': {
        if (caller.role !== 'admin') return json(403, { error: 'org admin required' }, cors.headers);
        const origin = (body.return_origin ?? '').trim();
        if (!returnOriginAllowed(origin)) return json(400, { error: 'return_origin not allowed' }, cors.headers);
        const authorize = await startSignIn(admin, organizationId, caller.userId, origin);
        return json(200, { authorize_url: authorize }, cors.headers);
      }
      case 'finish':
        if (caller.role !== 'admin') return json(403, { error: 'org admin required' }, cors.headers);
        return json(200, { outcome: await finishSignIn(admin, organizationId, caller.userId, String(body.finish ?? '')) }, cors.headers);
      case 'disconnect':
        if (caller.role !== 'admin') return json(403, { error: 'org admin required' }, cors.headers);
        await disconnect(admin, organizationId);
        return json(200, { ok: true }, cors.headers);
      case 'sync':
        if (caller.role !== 'admin') return json(403, { error: 'org admin required' }, cors.headers);
        return json(200, await syncOrganization(admin, organizationId, { companiesInBackground: true }), cors.headers);
      default:
        return json(400, { error: 'unknown action' }, cors.headers);
    }
  } catch (err) {
    console.error('[juicebox] request failed', body.action, errorText(err));
    return json(502, { error: 'Juicebox request failed', detail: errorText(err) }, cors.headers);
  }
});

// ---- Sign-in ---------------------------------------------------------------

function callbackUrl(): string {
  return `${Deno.env.get('SUPABASE_URL')}/functions/v1/juicebox-integration/callback`;
}

async function authMetadata(): Promise<AuthServerMetadata> {
  const res = await fetch(JUICEBOX_AUTH_METADATA_URL, { headers: { Accept: 'application/json' } });
  if (!res.ok) throw new Error(`juicebox metadata ${res.status}`);
  return await res.json() as AuthServerMetadata;
}

/** PlatoVue's client id at Juicebox for this callback URL, registered once. */
async function clientId(admin: SupabaseClient, meta: AuthServerMetadata): Promise<string> {
  const redirectUri = callbackUrl();
  const { data } = await admin.from('juicebox_oauth_clients').select('client_id').eq('redirect_uri', redirectUri).maybeSingle();
  if (data?.client_id) return data.client_id as string;
  const res = await fetch(meta.registration_endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({
      client_name: 'PlatoVue',
      client_uri: 'https://www.platovue.com',
      redirect_uris: [redirectUri],
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      token_endpoint_auth_method: 'none',
      scope: JUICEBOX_SCOPE,
    }),
  });
  if (!res.ok) throw new Error(`juicebox client registration ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const registered = await res.json() as { client_id?: string };
  if (!registered.client_id) throw new Error('juicebox client registration returned no client_id');
  await admin.from('juicebox_oauth_clients').upsert({ redirect_uri: redirectUri, client_id: registered.client_id });
  return registered.client_id;
}

async function startSignIn(admin: SupabaseClient, organizationId: string, userId: string, returnOrigin: string): Promise<string> {
  const meta = await authMetadata();
  const id = await clientId(admin, meta);
  const state = randomUrlToken(32);
  const verifier = randomUrlToken(48);
  // Old, unfinished sign-ins go first; a state is good for ten minutes.
  await admin.from('juicebox_oauth_states').delete().lt('created_at', new Date(Date.now() - STATE_TTL_MS).toISOString());
  const { error } = await admin.from('juicebox_oauth_states').insert({
    state, organization_id: organizationId, user_id: userId,
    encrypted_verifier: await encryptForVault(verifier), return_to: `${returnOrigin}${SETTINGS_PATH}`,
  });
  if (error) throw new Error(`state insert failed: ${error.message}`);
  return authorizeUrl({ authorizationEndpoint: meta.authorization_endpoint, clientId: id, redirectUri: callbackUrl(), state, codeChallenge: await pkceChallenge(verifier) });
}

/**
 * Juicebox sends the browser here with a code. The code is kept, encrypted,
 * and the browser goes back to Settings with a one-time secret in the URL
 * fragment (never sent to a server). Settings finishes with that secret and
 * the admin's session: see finishSignIn.
 */
async function handleCallback(url: URL): Promise<Response> {
  const admin = adminClient();
  const state = url.searchParams.get('state') ?? '';
  const code = url.searchParams.get('code') ?? '';
  const { data: pending } = state
    ? await admin.from('juicebox_oauth_states').select('state, return_to, created_at, finish_hash').eq('state', state).maybeSingle()
    : { data: null };
  if (!pending) return redirect(null, 'expired');
  const returnTo = String(pending.return_to);
  const spend = () => admin.from('juicebox_oauth_states').delete().eq('state', state);
  // Answered once: a replayed callback spends the state.
  if (pending.finish_hash) { await spend(); return redirect(returnTo, 'expired'); }
  if (Date.now() - new Date(pending.created_at as string).getTime() > STATE_TTL_MS) { await spend(); return redirect(returnTo, 'expired'); }
  if (url.searchParams.get('error')) { await spend(); return redirect(returnTo, url.searchParams.get('error') === 'access_denied' ? 'denied' : 'failed'); }
  if (!code) { await spend(); return redirect(returnTo, 'failed'); }
  try {
    const finish = randomUrlToken(32);
    // Claimed atomically, so two answers to one state cannot both be kept.
    const { data: kept, error } = await admin.from('juicebox_oauth_states')
      .update({ finish_hash: await sha256Url(finish), encrypted_code: await encryptForVault(code) })
      .eq('state', state).is('finish_hash', null).select('state');
    if (error) throw new Error(`state update failed: ${error.message}`);
    if (!kept?.length) return redirect(returnTo, 'expired');
    return redirect(returnTo, 'finish', finish);
  } catch (err) {
    console.error('[juicebox] callback failed', errorText(err));
    await spend();
    return redirect(returnTo, 'failed');
  }
}

/**
 * Connects the account Juicebox signed in, for the admin who started the
 * sign-in, in the organization they started it from, within ten minutes.
 * Anyone else presenting the secret connects nothing and spends it.
 */
async function finishSignIn(admin: SupabaseClient, organizationId: string, userId: string, finish: string): Promise<string> {
  if (!finish) return 'expired';
  const hash = await sha256Url(finish);
  const { data: pending } = await admin.from('juicebox_oauth_states').select('*').eq('finish_hash', hash).maybeSingle();
  if (!pending?.encrypted_code) return 'expired';
  // Single use from here on, whatever happens next.
  const { data: spent } = await admin.from('juicebox_oauth_states').delete().eq('finish_hash', hash).select('state');
  if (!spent?.length) return 'expired';
  if (pending.user_id !== userId || pending.organization_id !== organizationId) return 'wrong_user';
  if (Date.now() - new Date(pending.created_at as string).getTime() > STATE_TTL_MS) return 'expired';

  try {
    const meta = await authMetadata();
    const id = await clientId(admin, meta);
    const [verifier, code] = await Promise.all([
      decryptFromVault(pending.encrypted_verifier as EncryptedBlob),
      decryptFromVault(pending.encrypted_code as EncryptedBlob),
    ]);
    const tokenRes = await fetch(meta.token_endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body: new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: callbackUrl(), client_id: id, code_verifier: verifier, resource: JUICEBOX_MCP_URL }),
    });
    if (!tokenRes.ok) {
      console.error('[juicebox] token exchange', tokenRes.status, (await tokenRes.text()).slice(0, 200));
      return 'failed';
    }
    const tokens = await tokenRes.json() as { access_token?: string; refresh_token?: string; expires_in?: number; scope?: string };
    if (!tokens.access_token) return 'failed';
    const who = toolPayload(await mcpCall(tokens.access_token, 'whoami', {}));
    const analytics = who.analyticsEnabled === true;
    const now = new Date();
    const { error } = await admin.from('juicebox_integrations').upsert({
      organization_id: organizationId,
      encrypted_tokens: await encryptForVault(JSON.stringify({ access_token: tokens.access_token, refresh_token: tokens.refresh_token ?? null })),
      access_expires_at: tokens.expires_in ? new Date(now.getTime() + tokens.expires_in * 1000).toISOString() : null,
      scopes: tokens.scope ?? (Array.isArray(who.scopes) ? (who.scopes as string[]).join(' ') : null),
      juicebox_email: typeof who.email === 'string' ? who.email : null,
      juicebox_plan: typeof who.plan === 'string' ? who.plan : null,
      analytics_enabled: analytics,
      status: analytics ? 'connected' : 'no_analytics',
      status_detail: analytics ? null : 'This Juicebox account cannot read analytics.',
      connected_at: now.toISOString(),
      connected_by: userId,
      reauth_due_at: new Date(now.getTime() + JUICEBOX_REAUTH_DAYS * 86400000).toISOString(),
      // The first sync holds the lease from here, so Settings sees it running at once.
      last_sync_started_at: analytics ? now.toISOString() : null,
      last_synced_at: null,
      last_sync_error: null,
      updated_at: now.toISOString(),
    });
    if (error) throw new Error(`integration upsert failed: ${error.message}`);
    if (analytics) runInBackground(syncOrganization(admin, organizationId, { claimed: true }));
    return analytics ? 'connected' : 'no_analytics';
  } catch (err) {
    console.error('[juicebox] finish failed', errorText(err));
    return 'failed';
  }
}

/** Back to Settings with the outcome; a finishing secret rides in the fragment, which browsers never send. */
function redirect(returnTo: string | null, outcome: string, finish?: string): Response {
  const fallback = (Deno.env.get('ALLOWED_ORIGINS') ?? '').split(',').map(o => o.trim()).find(o => o.startsWith('https://')) ?? 'https://www.platovue.com';
  const target = new URL(returnTo ?? `${fallback}${SETTINGS_PATH}`);
  target.searchParams.set('juicebox', outcome);
  if (finish) target.hash = `jbf=${finish}`;
  return new Response(null, { status: 302, headers: { Location: target.toString(), 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' } });
}

/** Only an origin the app is served from may receive the browser back. */
function returnOriginAllowed(origin: string): boolean {
  let parsed: URL;
  try { parsed = new URL(origin); } catch { return false; }
  if (parsed.origin !== origin) return false;
  const allowed = new Set((Deno.env.get('ALLOWED_ORIGINS') ?? '').split(',').map(o => o.trim()).filter(Boolean));
  if (allowed.has(origin)) return true;
  const dev = Deno.env.get('DENO_ENV') === 'development' || Deno.env.get('DEV_CORS') === 'true';
  return dev && (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1');
}

// ---- Status / disconnect ---------------------------------------------------

async function statusOf(admin: SupabaseClient, organizationId: string) {
  const { data } = await admin.from('juicebox_integrations')
    .select('status, status_detail, juicebox_email, juicebox_plan, analytics_enabled, connected_at, connected_by, reauth_due_at, sync_enabled, last_sync_started_at, last_synced_at, last_sync_error')
    .eq('organization_id', organizationId).maybeSingle();
  if (!data) return { connected: false };
  let connectedByEmail: string | null = null;
  if (data.connected_by) {
    const { data: user } = await admin.auth.admin.getUserById(data.connected_by as string);
    connectedByEmail = user?.user?.email ?? null;
  }
  // Named fields only: whatever else the row holds (the tokens) never leaves.
  return {
    connected: true,
    status: data.status, status_detail: data.status_detail, juicebox_email: data.juicebox_email, juicebox_plan: data.juicebox_plan,
    analytics_enabled: data.analytics_enabled, connected_at: data.connected_at, connected_by_email: connectedByEmail,
    reauth_due_at: data.reauth_due_at, sync_enabled: data.sync_enabled, last_sync_started_at: data.last_sync_started_at,
    last_synced_at: data.last_synced_at, last_sync_error: data.last_sync_error,
  };
}

async function disconnect(admin: SupabaseClient, organizationId: string): Promise<void> {
  const { data } = await admin.from('juicebox_integrations').select('encrypted_tokens').eq('organization_id', organizationId).maybeSingle();
  if (data?.encrypted_tokens) {
    // Best effort: tell Juicebox to forget the grant. The row goes either way.
    try {
      const tokens = JSON.parse(await decryptFromVault(data.encrypted_tokens as EncryptedBlob)) as TokenSet;
      const meta = await authMetadata();
      const id = await clientId(admin, meta);
      if (meta.revocation_endpoint) {
        for (const [token, hint] of [[tokens.refresh_token, 'refresh_token'], [tokens.access_token, 'access_token']] as const) {
          if (!token) continue;
          await fetch(meta.revocation_endpoint, {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: new URLSearchParams({ token, token_type_hint: hint, client_id: id }),
          });
        }
      }
    } catch (err) {
      console.warn('[juicebox] revoke failed', errorText(err));
    }
  }
  await admin.from('juicebox_integrations').delete().eq('organization_id', organizationId);
}

// ---- Tokens ----------------------------------------------------------------

async function accessToken(admin: SupabaseClient, organizationId: string, forceRefresh = false): Promise<string> {
  const { data } = await admin.from('juicebox_integrations').select('encrypted_tokens, access_expires_at').eq('organization_id', organizationId).maybeSingle();
  if (!data) throw new ReauthRequired('not connected');
  const tokens = JSON.parse(await decryptFromVault(data.encrypted_tokens as EncryptedBlob)) as TokenSet;
  const expiresAt = data.access_expires_at ? new Date(data.access_expires_at as string).getTime() : null;
  const fresh = expiresAt === null || expiresAt - Date.now() > 2 * 60 * 1000;
  if (fresh && !forceRefresh) return tokens.access_token;
  if (!tokens.refresh_token) throw new ReauthRequired('no refresh token');
  const meta = await authMetadata();
  const id = await clientId(admin, meta);
  const res = await fetch(meta.token_endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: tokens.refresh_token, client_id: id, resource: JUICEBOX_MCP_URL }),
  });
  if (res.status === 400 || res.status === 401) {
    // Juicebox rotates refresh tokens: if another request has just rotated
    // this pair, the refusal is ours alone, and the stored pair is good.
    const { data: latest } = await admin.from('juicebox_integrations').select('encrypted_tokens').eq('organization_id', organizationId).maybeSingle();
    if (latest?.encrypted_tokens && JSON.stringify(latest.encrypted_tokens) !== JSON.stringify(data.encrypted_tokens)) {
      return (JSON.parse(await decryptFromVault(latest.encrypted_tokens as EncryptedBlob)) as TokenSet).access_token;
    }
    throw new ReauthRequired(`refresh refused (${res.status})`);
  }
  if (!res.ok) throw new Error(`token refresh ${res.status}`);
  const next = await res.json() as { access_token?: string; refresh_token?: string; expires_in?: number };
  if (!next.access_token) throw new ReauthRequired('refresh returned no token');
  // The old refresh token is spent now: losing the new pair would force a
  // fresh sign-in, so the save is checked and tried twice.
  const saved = {
    encrypted_tokens: await encryptForVault(JSON.stringify({ access_token: next.access_token, refresh_token: next.refresh_token ?? tokens.refresh_token })),
    access_expires_at: next.expires_in ? new Date(Date.now() + next.expires_in * 1000).toISOString() : null,
    updated_at: new Date().toISOString(),
  };
  let { error } = await admin.from('juicebox_integrations').update(saved).eq('organization_id', organizationId);
  if (error) ({ error } = await admin.from('juicebox_integrations').update(saved).eq('organization_id', organizationId));
  if (error) throw new Error(`juicebox token save failed: ${error.message}`);
  return next.access_token;
}

// ---- MCP -------------------------------------------------------------------

class McpUnauthorized extends Error {}

interface McpSession {
  call(name: string, args: Record<string, unknown>): Promise<unknown>;
  close(): void;
}

/** An MCP session over HTTP: initialize once, then any number of tool calls. */
async function openMcp(token: string): Promise<McpSession> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
    'Content-Type': 'application/json',
    Accept: 'application/json, text/event-stream',
  };
  const init = await fetch(JUICEBOX_MCP_URL, {
    method: 'POST', headers,
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'PlatoVue', version: '1.0' } } }),
  });
  if (init.status === 401) throw new McpUnauthorized('unauthorized');
  if (!init.ok) throw new Error(`mcp initialize ${init.status}`);
  const initReply = parseMcpResponse(init.headers.get('content-type'), await init.text(), 1);
  if (initReply?.error) throw new Error(`mcp initialize: ${initReply.error.message}`);
  const session = init.headers.get('mcp-session-id');
  const protocol = (initReply?.result as { protocolVersion?: string } | undefined)?.protocolVersion ?? '2025-06-18';
  const sessionHeaders: Record<string, string> = { ...headers, 'MCP-Protocol-Version': protocol, ...(session ? { 'Mcp-Session-Id': session } : {}) };
  await fetch(JUICEBOX_MCP_URL, { method: 'POST', headers: sessionHeaders, body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) })
    .then(r => r.body?.cancel());
  let nextId = 2;
  return {
    async call(name, args) {
      const id = nextId++;
      const res = await fetch(JUICEBOX_MCP_URL, {
        method: 'POST', headers: sessionHeaders,
        body: JSON.stringify({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } }),
      });
      if (res.status === 401) throw new McpUnauthorized('unauthorized');
      if (!res.ok) throw new Error(`mcp tools/call ${name} ${res.status}`);
      const reply = parseMcpResponse(res.headers.get('content-type'), await res.text(), id);
      if (!reply) throw new Error(`mcp tools/call ${name}: no reply`);
      if (reply.error) throw new Error(`mcp tools/call ${name}: ${reply.error.message}`);
      return reply.result;
    },
    close() {
      // Juicebox may keep no session; a failure to end one is harmless.
      if (session) fetch(JUICEBOX_MCP_URL, { method: 'DELETE', headers: sessionHeaders }).then(r => r.body?.cancel()).catch(() => undefined);
    },
  };
}

async function mcpCall(token: string, name: string, args: Record<string, unknown>): Promise<unknown> {
  const mcp = await openMcp(token);
  try { return await mcp.call(name, args); } finally { mcp.close(); }
}

// ---- Sync ------------------------------------------------------------------

async function syncOrganization(admin: SupabaseClient, organizationId: string, opts: { claimed?: boolean; companiesInBackground?: boolean } = {}): Promise<Record<string, unknown>> {
  const startedAt = Date.now();
  const { data: integration } = await admin.from('juicebox_integrations')
    .select('status, sync_enabled, last_synced_at').eq('organization_id', organizationId).maybeSingle();
  if (!integration) return { ok: false, skipped: 'not_connected' };
  if (integration.status !== 'connected' || !integration.sync_enabled) return { ok: false, skipped: integration.status };
  if (!opts.claimed) {
    // One sync per organization at a time, claimed in a single write: two
    // at once would both redeem the same refresh token.
    const cutoff = new Date(Date.now() - SYNC_LEASE_MS).toISOString();
    const { data: claimed, error } = await admin.from('juicebox_integrations')
      .update({ last_sync_started_at: new Date().toISOString() })
      .eq('organization_id', organizationId)
      .or(`last_sync_started_at.is.null,last_sync_started_at.lt."${cutoff}"`)
      .select('organization_id');
    if (error) throw new Error(`sync claim failed: ${error.message}`);
    if (!claimed?.length) return { ok: false, skipped: 'in_progress' };
  }
  // Every way out frees the lease.
  const end = (fields: Record<string, unknown>) => admin.from('juicebox_integrations')
    .update({ ...fields, last_sync_started_at: null, updated_at: new Date().toISOString() }).eq('organization_id', organizationId);

  let mcp: McpSession | null = null;
  // Once the company pass has the session and the lease, it frees both.
  let handedOff = false;
  try {
    const token = await tokenOrReauth(admin, organizationId);
    if (!token) return { ok: false, status: 'reauth_required' };
    let retried = false;
    const query = async (args: Record<string, unknown>) => {
      for (;;) {
        try {
          if (!mcp) mcp = await openMcp(retried ? (await tokenOrReauth(admin, organizationId, true)) ?? '' : token);
          return dataRows(toolPayload(await mcp.call('get_data', args)));
        } catch (err) {
          // One retry with a refreshed token when Juicebox says the old one is done.
          if (err instanceof McpUnauthorized && !retried) {
            retried = true;
            mcp?.close();
            mcp = null;
            const { data } = await admin.from('juicebox_integrations').select('status').eq('organization_id', organizationId).maybeSingle();
            if (data?.status === 'reauth_required') throw new ReauthRequired('unauthorized');
            continue;
          }
          if (err instanceof McpUnauthorized) throw new ReauthRequired('unauthorized');
          throw err;
        }
      }
    };

    const teamRes = await query(TEAM_QUERY);
    const team = teamOf(teamRes.rows);
    // A first sync (a new connection, or a reconnect, which clears
    // last_synced_at) reads all 13 weeks, so none keeps an earlier
    // connection's rows. After that the weeks already read decide: a gap in
    // the last 13 re-reads all 13. Before migration 092 there is no ledger,
    // and 5 weeks after the first sync.
    const now = new Date();
    const { data: ledger, error: ledgerErr } = await admin.from('sourcing_activity_weeks').select('week_start')
      .eq('organization_id', organizationId).eq('source', SOURCE).gte('week_start', syncWeeks(now, FIRST_SYNC_WEEKS)[0].weekStart);
    if (ledgerErr && !missingTable(ledgerErr)) throw new Error(`week ledger read failed: ${ledgerErr.message}`);
    const hasLedger = !ledgerErr;
    const count = !integration.last_synced_at
      ? FIRST_SYNC_WEEKS
      : hasLedger ? weeksToRead(now, (ledger ?? []).map(row => String(row.week_start))) : ROUTINE_SYNC_WEEKS;
    // A routine sync also re-reads an older week of the last 13 while its
    // stored rows still have people in sequences, so its replies and
    // meetings keep landing (at most 8 more weeks: weeksToSync).
    const unsettled: string[] = [];
    if (count < FIRST_SYNC_WEEKS) {
      const reads = await Promise.all(olderSyncWeeks(now).map(weekStart => admin.from('sourcing_activity_weekly').select('week_start')
        .eq('organization_id', organizationId).eq('source', SOURCE).eq('week_start', weekStart).gt('still_running', 0).limit(1)));
      for (const { data, error } of reads) {
        if (error) throw new Error(`still-running read failed: ${error.message}`);
        if (data?.length) unsettled.push(String(data[0].week_start));
      }
    }
    const weeks = weeksToSync(now, count, unsettled);
    // Replace each week in one transaction (093); before it, the old writes.
    let atomic = hasLedger;
    let written = 0;
    let truncatedWeeks = 0;
    // Newest first: a sync cut short still lands the weeks people look at.
    for (const week of [...weeks].reverse()) {
      // Any read of this week that hit Juicebox's 100-row cap leaves the week possibly incomplete.
      let truncated = false;
      let outreach = await query(outreachQuery(week));
      if (outreach.truncated) {
        // Past Juicebox's 100-row cap: read the week one status group at a time.
        const parts = [];
        for (const group of OUTREACH_STATUS_GROUPS) {
          const part = await query(outreachQuery(week, group));
          if (part.truncated) truncated = true;
          parts.push(...part.rows);
        }
        outreach = { rows: parts, truncated: false };
      }
      const [activity, searches] = [await query(activityQuery(week)), await query(searchQuery(week))];
      if (activity.truncated || searches.truncated) truncated = true;
      if (truncated) truncatedWeeks++;
      const rows = buildWeekRows(week, outreach.rows, activity.rows, searches.rows, team);
      const syncedAt = new Date().toISOString();
      if (atomic) {
        // The week's rows (none for a quiet week) and its ledger row, in one
        // transaction: a failure leaves the week exactly as it was.
        const { error: replaceErr } = await admin.rpc('replace_sourcing_activity_week', {
          p_organization_id: organizationId, p_source: SOURCE, p_week_start: week.weekStart, p_synced_at: syncedAt, p_truncated: truncated, p_rows: rows,
        });
        if (!replaceErr) { written += rows.length; continue; }
        if (!missingFunction(replaceErr)) throw new Error(`week write failed: ${replaceErr.message}`);
        atomic = false;
      }
      // Before 093: write the week's groups over the old ones, then drop
      // groups that are gone. A failure part way leaves the last numbers,
      // never an empty week, but it can leave old and new groups together.
      if (rows.length) {
        const { error: upErr } = await admin.from('sourcing_activity_weekly')
          .upsert(rows.map(row => ({ ...row, organization_id: organizationId, source: SOURCE, synced_at: syncedAt })), { onConflict: WEEK_KEY });
        if (upErr) throw new Error(`week write failed: ${upErr.message}`);
        written += rows.length;
      }
      const { error: pruneErr } = await admin.from('sourcing_activity_weekly').delete()
        .eq('organization_id', organizationId).eq('source', SOURCE).eq('week_start', week.weekStart).lt('synced_at', syncedAt);
      if (pruneErr) throw new Error(`week prune failed: ${pruneErr.message}`);
      // The week is read, and says so even when it held nothing: a quiet
      // week is 0, not "not synced". Written only once its totals landed.
      if (hasLedger) {
        const { error: ledgerWriteErr } = await admin.from('sourcing_activity_weeks')
          .upsert({ organization_id: organizationId, source: SOURCE, week_start: week.weekStart, synced_at: syncedAt, truncated }, { onConflict: LEDGER_KEY });
        if (ledgerWriteErr) throw new Error(`week ledger write failed: ${ledgerWriteErr.message}`);
      }
    }
    // A capped week is marked in the ledger. The team list's cap affects
    // names, not counts, so it is said on the connection; without the
    // ledger, a capped week is said there too. The weekly totals are in, so
    // the connection says so now; the lease stays held for the company pass.
    const { error: syncedErr } = await admin.from('juicebox_integrations').update({
      last_synced_at: new Date().toISOString(),
      last_sync_error: !hasLedger && truncatedWeeks > 0
        ? 'Some of Juicebox\'s answers passed its 100-row limit, so some weeks or names may be incomplete.'
        : teamRes.truncated ? 'Juicebox\'s team list passed its 100-row limit, so some names may be missing.' : null,
      updated_at: new Date().toISOString(),
    }).eq('organization_id', organizationId);
    if (syncedErr) throw new Error(`sync stamp failed: ${syncedErr.message}`);
    const weekly = { ok: true, weeks: weeks.length, rows: written, partial: teamRes.truncated || truncatedWeeks > 0, truncated_weeks: truncatedWeeks };
    // Outreach by company: its own pass and ledger. A failure there leaves
    // the weekly totals standing and is logged; the company ledger says
    // how old each company week is.
    const companyPass = (async (): Promise<Record<string, unknown>> => {
      try {
        return await syncCompanyWeeks(admin, organizationId, query, team, startedAt);
      } catch (err) {
        if (err instanceof ReauthRequired) { await markReauth(admin, organizationId); return { status: 'reauth_required' }; }
        console.error('[juicebox] company pass failed', errorText(err));
        return { error: errorText(err) };
      } finally {
        (mcp as McpSession | null)?.close();
        await end({});
      }
    })();
    handedOff = true;
    if (opts.companiesInBackground) {
      runInBackground(companyPass);
      return { ...weekly, companies: 'running' };
    }
    return { ...weekly, companies: await companyPass };
  } catch (err) {
    if (err instanceof ReauthRequired) {
      await markReauth(admin, organizationId);
      return { ok: false, status: 'reauth_required' };
    }
    await end({ last_sync_error: errorText(err).slice(0, 300) });
    return { ok: false, error: errorText(err) };
  } finally {
    if (!handedOff) (mcp as McpSession | null)?.close();
  }
}

/**
 * Outreach by company (124): this week and last week every run, then weeks
 * never read, then older weeks still settling, newest first, until the
 * time budget runs out. Each week is replaced in one transaction with its
 * ledger row. Before 124 is applied, it does nothing.
 */
async function syncCompanyWeeks(
  admin: SupabaseClient,
  organizationId: string,
  query: (args: Record<string, unknown>) => Promise<{ rows: Record<string, unknown>[]; truncated: boolean }>,
  team: Map<string, { email: string | null; name: string | null }>,
  startedAt: number,
): Promise<Record<string, unknown>> {
  const { data: ledger, error: ledgerErr } = await admin.from('sourcing_outreach_company_weeks').select('week_start, synced_at')
    .eq('organization_id', organizationId).eq('source', SOURCE);
  if (ledgerErr) {
    if (missingTable(ledgerErr)) return { skipped: 'not_installed' };
    throw new Error(`company ledger read failed: ${ledgerErr.message}`);
  }
  const { data: running, error: runningErr } = await admin.from('sourcing_outreach_company_weekly').select('week_start')
    .eq('organization_id', organizationId).eq('source', SOURCE).gt('still_running', 0);
  if (runningErr) throw new Error(`company still-running read failed: ${runningErr.message}`);
  const plan = companyWeeksToRead(new Date(), (ledger ?? []).map(w => ({ week_start: String(w.week_start), synced_at: String(w.synced_at) })),
    new Set((running ?? []).map(r => String(r.week_start))));
  const run = limited(COMPANY_READS_AT_ONCE);
  // Waits out Juicebox's rate limit, and gives the week up when the sync's time is gone.
  const politeQuery = async (args: Record<string, unknown>) => {
    for (;;) {
      if (Date.now() - startedAt > COMPANY_HARD_STOP_MS) throw new CompanyTimeUp('time up');
      try {
        return await query(args);
      } catch (err) {
        const wait = rateLimitWait(err);
        if (wait === null) throw err;
        if (Date.now() - startedAt + wait * 1000 > COMPANY_HARD_STOP_MS) throw new CompanyTimeUp('time up');
        await new Promise(resolve => setTimeout(resolve, wait * 1000));
      }
    }
  };
  let weeksRead = 0;
  let reads = 0;
  let truncatedWeeks = 0;
  let timeUp = false;
  for (const week of plan) {
    if (Date.now() - startedAt > COMPANY_BUDGET_MS) break;
    let res;
    try {
      res = await readCompanyWeek(week, politeQuery, run);
    } catch (err) {
      if (err instanceof CompanyTimeUp) { timeUp = true; break; }
      throw err;
    }
    reads += res.reads;
    if (res.truncated) truncatedWeeks++;
    const rows = buildCompanyWeekRows(week, res.rows, team);
    const { error } = await admin.rpc('replace_sourcing_company_week', {
      p_organization_id: organizationId, p_source: SOURCE, p_week_start: week.weekStart, p_synced_at: new Date().toISOString(), p_truncated: res.truncated, p_rows: rows,
    });
    if (error) throw new Error(`company week write failed: ${error.message}`);
    weeksRead++;
  }
  return { weeks: weeksRead, left: plan.length - weeksRead, reads, truncated_weeks: truncatedWeeks, ...(timeUp ? { stopped: 'time_up' } : {}) };
}

async function tokenOrReauth(admin: SupabaseClient, organizationId: string, forceRefresh = false): Promise<string | null> {
  try {
    return await accessToken(admin, organizationId, forceRefresh);
  } catch (err) {
    if (err instanceof ReauthRequired) { await markReauth(admin, organizationId); return null; }
    throw err;
  }
}

async function markReauth(admin: SupabaseClient, organizationId: string): Promise<void> {
  await admin.from('juicebox_integrations').update({
    status: 'reauth_required', status_detail: 'Juicebox needs a fresh sign-in.', last_sync_started_at: null, updated_at: new Date().toISOString(),
  }).eq('organization_id', organizationId);
}

// ---- Helpers ---------------------------------------------------------------

function adminClient(): SupabaseClient {
  return createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { autoRefreshToken: false, persistSession: false } });
}

function isScheduledCall(req: Request): boolean {
  const expected = Deno.env.get('GH_CRON_SECRET') ?? '';
  const given = req.headers.get('x-gh-cron-secret') ?? '';
  if (!expected || !given || expected.length !== given.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ given.charCodeAt(i);
  return diff === 0;
}

/** The caller's standing in the organization: admin (org admin or platform super admin), member, or none; null without a session. */
async function callerRole(req: Request, admin: SupabaseClient, organizationId: string): Promise<{ userId: string; role: 'admin' | 'member' | 'none' } | null> {
  const auth = req.headers.get('authorization');
  if (!auth?.startsWith('Bearer ')) return null;
  const { data, error } = await admin.auth.getUser(auth.slice(7));
  if (error || !data?.user) return null;
  // A connected app (OAuth token) has no standing here.
  if (isDelegatedToken(auth)) return null;
  const userId = data.user.id;
  const [{ data: membership }, { data: superAdmin }] = await Promise.all([
    admin.from('organization_members').select('role').eq('user_id', userId).eq('organization_id', organizationId).maybeSingle(),
    admin.from('super_admins').select('user_id').eq('user_id', userId).maybeSingle(),
  ]);
  if (superAdmin || membership?.role === 'admin') return { userId, role: 'admin' };
  return { userId, role: membership ? 'member' : 'none' };
}

function runInBackground(work: Promise<unknown>): void {
  const runtime = (globalThis as { EdgeRuntime?: { waitUntil?: (p: Promise<unknown>) => void } }).EdgeRuntime;
  const guarded = work.catch(err => console.error('[juicebox] background sync failed', errorText(err)));
  if (runtime?.waitUntil) runtime.waitUntil(guarded);
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function json(status: number, body: unknown, headers: Record<string, string>): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...headers, 'Content-Type': 'application/json' } });
}
