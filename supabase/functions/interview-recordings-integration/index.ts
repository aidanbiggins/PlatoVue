// interview-recordings-integration
//
// Connects an organization's interview-recording tool (BrightHire or
// Metaview) through that tool's MCP server and pulls one row per recorded
// call into interview_recordings (migration 132). One function, six routes,
// the Juicebox connector's shape (juicebox-integration):
//
//   POST {action:'start', organization_id, provider, return_origin}  (org admin)
//        → finds the tool's OAuth endpoints (protected-resource metadata,
//          then RFC 8414; known endpoints when discovery fails), registers
//          PlatoVue once per (provider, callback URL), stores a single-use
//          sign-in state with an encrypted PKCE verifier, returns the
//          sign-in URL.
//   GET  /interview-recordings-integration/callback?code&state  (browser redirect)
//        → keeps the code (encrypted) and sends the browser back to
//          Settings with ?recordings=finish#irf=<one-time secret>.
//   POST {action:'finish', organization_id, finish}   (the admin who started)
//        → revokes the grant it replaces (when there is one), exchanges the
//          code, stores the tokens encrypted with the token and revocation
//          endpoints and the client id, and starts the first sync. Answers
//          {outcome, previous_grant_unrevoked}: true when an earlier grant
//          could not be revoked and stays live at the tool (kept on the row
//          as previous_grant_unrevoked_at until a disconnect).
//   POST {action:'status', organization_id}           (org member)
//   POST {action:'disconnect', organization_id}       (org admin) → deletes
//          the connection (waiting for a write in flight), deletes the
//          organization's recordings, then revokes its grant when the tool
//          names a revocation endpoint (ten seconds at most). Answers
//          {revoked, revocation_available}: revoked is true only when the
//          tool confirmed it.
//   POST {action:'sync', organization_id}             (org admin, or the
//          scheduler with x-gh-cron-secret)
//
// Deploy with --no-verify-jwt: the callback comes from a browser redirect
// with no session. Every other route checks the caller itself.
//
// Privacy: only the read tools on the provider's allow-list are callable
// (src/shared/interviewRecordingsSync.ts guardMcp); BrightHire is never
// asked for candidate names; Metaview never for candidate, transcript or
// summary fields. Rows hold a call's facts only. Logs, stored errors and
// answers carry counts and fixed categories (SyncErrorCategory), never a
// tool's text. Tokens never leave this function.
//
// Every write a sync makes (tokens, recordings, its end) is bound to the
// connection it started on (organization, provider, connected_at): after a
// disconnect or a new sign-in it writes nothing and stops.

import { serve } from 'https://deno.land/std@0.177.0/http/server.ts';
import { createClient, type SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { buildCorsHeaders } from '../_shared/cors.ts';
import { decryptFromVault, encryptForVault, type EncryptedBlob } from '../_shared/greenhouse.ts';
import { isDelegatedToken } from '../_shared/delegatedToken.ts';
import {
  BRIGHTHIRE_REQUESTS_PER_MINUTE, ConnectionChanged, METAVIEW_REQUESTS_PER_MINUTE, McpRateLimited, McpUnauthorized, PROVIDERS, ReauthRequired,
  SyncTimeUp, ToolReplyError, syncFailure,
  accountLabelFromTokens, authorizeUrl, brightHireReader, buildMatchContext, discoverAuth, discoverMetaviewFields, endpointTrusted,
  errorCategory, guardMcp, isRecordingProvider, metaviewReader, parseMcpResponse, pkceChallenge, planSync, randomUrlToken, readMetaviewAccount,
  registrationBody, runRecordingSync, sha256Url, syncEndFields, syncNotes, throttleMcp,
  type AuthServerMetadata, type McpCaller, type PositionMisses, type ProviderConfig, type RecordingProvider, type RecordingReader, type SyncWindow,
} from '../../../src/shared/interviewRecordingsSync.ts';
import { BOOKING_EVENT_TYPES, bookingOf, matchRecording, type MatchContext } from '../../../src/shared/interviewRecordingMatch.ts';

const ALLOW_HEADERS = 'authorization, x-client-info, apikey, content-type';
const SETTINGS_PATH = '/settings/integrations/interview-recordings';
const STATE_TTL_MS = 10 * 60 * 1000;
/** A sync holds the organization this long; one that dies frees it after that. */
const SYNC_LEASE_MS = 5 * 60 * 1000;
/**
 * No new window starts after this; the rest waits for the next sync. Under
 * the scheduler's 120 s request timeout (migration 132), with room to match
 * and write.
 */
const READ_BUDGET_MS = 90 * 1000;
/** A wait (throttle or backoff) that would pass this gives the window up unwritten. */
const READ_HARD_STOP_MS = 105 * 1000;
const PAGE = 1000;
const ID_CHUNK = 150;
/** Booking events are read over the sync range with this margin (a held row is dated by its end or scorecard). */
const EVENT_MARGIN_BEFORE_MS = 2 * 86400000;
const EVENT_MARGIN_AFTER_MS = 7 * 86400000;
/** A revocation the tool has not answered in this long counts as failed. */
const REVOKE_TIMEOUT_MS = 10 * 1000;
const LOG = '[interview-recordings]';

interface TokenSet { access_token: string; refresh_token: string | null }

/** The connection a sync started on: every write it makes is bound to it. connectedAt is the stored string, as read. */
interface Connection { organizationId: string; provider: ProviderConfig; connectedAt: string }

/** A database write or read failed: our own message, logged; only 'internal_error' is stored or returned. */
class DbError extends Error {}

/**
 * The tool refused to register PlatoVue because the callback URL is not on
 * its allow-list (OAuth error code invalid_redirect_uri). BrightHire lets a
 * hosted web app register only after it adds that exact URL, so the admin is
 * told which address to send the tool's support. Our own words; the tool's
 * text is never passed on.
 */
class RedirectNotAllowed extends Error {}

serve(async (req: Request) => {
  const url = new URL(req.url);
  if (req.method === 'GET' && url.pathname.endsWith('/callback')) return handleCallback(url);

  const cors = buildCorsHeaders(req, { 'Access-Control-Allow-Headers': ALLOW_HEADERS });
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors.headers });
  if (req.method !== 'POST') return json(405, { error: 'POST required' }, cors.headers);

  let body: { action?: string; organization_id?: string; provider?: string; return_origin?: string; finish?: string; scheduled?: boolean };
  try { body = await req.json(); } catch { return json(400, { error: 'invalid JSON body' }, cors.headers); }
  const organizationId = (body.organization_id ?? '').trim();
  if (!organizationId) return json(400, { error: 'organization_id required' }, cors.headers);
  const admin = adminClient();

  // The scheduler calls sync with the shared cron secret and no session.
  if (body.action === 'sync' && isScheduledCall(req)) {
    try {
      return json(200, await syncOrganization(admin, organizationId), {});
    } catch (err) {
      logError('scheduled sync failed', err);
      return json(502, { ok: false, error: errorCategory(err) }, {});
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
        if (!isRecordingProvider(body.provider)) return json(400, { error: 'provider must be brighthire or metaview' }, cors.headers);
        const origin = (body.return_origin ?? '').trim();
        if (!returnOriginAllowed(origin)) return json(400, { error: 'return_origin not allowed' }, cors.headers);
        const authorize = await startSignIn(admin, organizationId, caller.userId, body.provider, origin);
        return json(200, { authorize_url: authorize }, cors.headers);
      }
      case 'finish':
        if (caller.role !== 'admin') return json(403, { error: 'org admin required' }, cors.headers);
        return json(200, await finishSignIn(admin, organizationId, caller.userId, String(body.finish ?? '')), cors.headers);
      case 'disconnect':
        if (caller.role !== 'admin') return json(403, { error: 'org admin required' }, cors.headers);
        return json(200, { ok: true, ...await disconnect(admin, organizationId) }, cors.headers);
      case 'sync':
        if (caller.role !== 'admin') return json(403, { error: 'org admin required' }, cors.headers);
        return json(200, await syncOrganization(admin, organizationId), cors.headers);
      default:
        return json(400, { error: 'unknown action' }, cors.headers);
    }
  } catch (err) {
    if (err instanceof RedirectNotAllowed) {
      console.warn(LOG, 'start refused: callback URL not allowlisted by', body.provider === 'metaview' ? 'metaview' : 'brighthire');
      const tool = body.provider === 'metaview' ? 'Metaview' : 'BrightHire';
      const support = body.provider === 'metaview' ? "Metaview's support" : 'support@brighthire.ai';
      return json(409, {
        error: `${tool} has to approve PlatoVue before it can connect. Ask ${support} to allowlist this redirect URI for PlatoVue: ${callbackUrl()}`,
        detail: 'redirect_not_allowed',
      }, cors.headers);
    }
    logError(`request failed (${String(body.action).slice(0, 20)})`, err);
    return json(502, { error: 'Interview recording tool request failed', detail: errorCategory(err) }, cors.headers);
  }
});

// ---- Sign-in ---------------------------------------------------------------

function callbackUrl(): string {
  return `${Deno.env.get('SUPABASE_URL')}/functions/v1/interview-recordings-integration/callback`;
}

const fetchJson = (input: string, init?: { method?: string; headers?: Record<string, string>; body?: string }) => fetch(input, init);

/** PlatoVue's client id at the provider for this callback URL, registered once. */
async function clientId(admin: SupabaseClient, provider: ProviderConfig, meta: AuthServerMetadata): Promise<string> {
  const redirectUri = callbackUrl();
  const { data } = await admin.from('interview_recording_oauth_clients').select('client_id')
    .eq('provider', provider.id).eq('redirect_uri', redirectUri).maybeSingle();
  if (data?.client_id) return data.client_id as string;
  const res = await fetch(meta.registration_endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify(registrationBody(provider, redirectUri)),
  });
  if (!res.ok) {
    // Only the OAuth error code is read (RFC 7591 §3.2.2), never its description.
    let code: unknown = null;
    try { code = ((await res.json()) as { error?: unknown }).error; } catch { /* not JSON */ }
    if (res.status === 400 && code === 'invalid_redirect_uri') throw new RedirectNotAllowed();
    throw new ToolReplyError(`http_${res.status}`);
  }
  let registered: { client_id?: string };
  try { registered = await res.json() as { client_id?: string }; } catch { throw new ToolReplyError('unreadable_reply'); }
  if (!registered.client_id) throw new ToolReplyError('unreadable_reply');
  await admin.from('interview_recording_oauth_clients').upsert({ provider: provider.id, redirect_uri: redirectUri, client_id: registered.client_id });
  return registered.client_id;
}

async function startSignIn(admin: SupabaseClient, organizationId: string, userId: string, providerId: RecordingProvider, returnOrigin: string): Promise<string> {
  const provider = PROVIDERS[providerId];
  const { meta } = await discoverAuth(provider, fetchJson);
  const id = await clientId(admin, provider, meta);
  const state = randomUrlToken(32);
  const verifier = randomUrlToken(48);
  // Old, unfinished sign-ins go first; a state is good for ten minutes.
  await admin.from('interview_recording_oauth_states').delete().lt('created_at', new Date(Date.now() - STATE_TTL_MS).toISOString());
  const { error } = await admin.from('interview_recording_oauth_states').insert({
    state, provider: provider.id, organization_id: organizationId, user_id: userId,
    encrypted_verifier: await encryptForVault(verifier), return_to: `${returnOrigin}${SETTINGS_PATH}`,
  });
  if (error) throw new DbError(`state insert failed: ${error.message}`);
  return authorizeUrl(provider, { authorizationEndpoint: meta.authorization_endpoint, clientId: id, redirectUri: callbackUrl(), state, codeChallenge: await pkceChallenge(verifier) });
}

/**
 * The tool sends the browser here with a code. The code is kept, encrypted,
 * and the browser goes back to Settings with a one-time secret in the URL
 * fragment (never sent to a server). Settings finishes with that secret and
 * the admin's session: see finishSignIn.
 */
async function handleCallback(url: URL): Promise<Response> {
  const admin = adminClient();
  const state = url.searchParams.get('state') ?? '';
  const code = url.searchParams.get('code') ?? '';
  const { data: pending } = state
    ? await admin.from('interview_recording_oauth_states').select('state, return_to, created_at, finish_hash').eq('state', state).maybeSingle()
    : { data: null };
  if (!pending) return redirect(null, 'expired');
  const returnTo = String(pending.return_to);
  const spend = () => admin.from('interview_recording_oauth_states').delete().eq('state', state);
  // Answered once: a replayed callback spends the state.
  if (pending.finish_hash) { await spend(); return redirect(returnTo, 'expired'); }
  if (Date.now() - new Date(pending.created_at as string).getTime() > STATE_TTL_MS) { await spend(); return redirect(returnTo, 'expired'); }
  if (url.searchParams.get('error')) { await spend(); return redirect(returnTo, url.searchParams.get('error') === 'access_denied' ? 'denied' : 'failed'); }
  if (!code) { await spend(); return redirect(returnTo, 'failed'); }
  try {
    const finish = randomUrlToken(32);
    // Claimed atomically, so two answers to one state cannot both be kept.
    const { data: kept, error } = await admin.from('interview_recording_oauth_states')
      .update({ finish_hash: await sha256Url(finish), encrypted_code: await encryptForVault(code) })
      .eq('state', state).is('finish_hash', null).select('state');
    if (error) throw new DbError(`state update failed: ${error.message}`);
    if (!kept?.length) return redirect(returnTo, 'expired');
    return redirect(returnTo, 'finish', finish);
  } catch (err) {
    logError('callback failed', err);
    await spend();
    return redirect(returnTo, 'failed');
  }
}

/**
 * Connects the account the tool signed in, for the admin who started the
 * sign-in, in the organization they started it from, within ten minutes.
 * Anyone else presenting the secret connects nothing and spends it.
 */
async function finishSignIn(admin: SupabaseClient, organizationId: string, userId: string, finish: string): Promise<{ outcome: string; previous_grant_unrevoked?: boolean }> {
  const outcome = (value: string) => ({ outcome: value });
  if (!finish) return outcome('expired');
  const hash = await sha256Url(finish);
  const { data: pending } = await admin.from('interview_recording_oauth_states').select('*').eq('finish_hash', hash).maybeSingle();
  if (!pending?.encrypted_code) return outcome('expired');
  // Single use from here on, whatever happens next.
  const { data: spent } = await admin.from('interview_recording_oauth_states').delete().eq('finish_hash', hash).select('state');
  if (!spent?.length) return outcome('expired');
  if (pending.user_id !== userId || pending.organization_id !== organizationId) return outcome('wrong_user');
  if (Date.now() - new Date(pending.created_at as string).getTime() > STATE_TTL_MS) return outcome('expired');
  const providerId: unknown = pending.provider;
  if (!isRecordingProvider(providerId)) return outcome('failed');
  const provider = PROVIDERS[providerId];

  // The connection this sign-in replaces, once its grant has been revoked:
  // if the sign-in then fails, it is marked reauth_required rather than left
  // 'connected' on spent tokens.
  let revokedConnection: Connection | null = null;
  let saved = false;
  const failed = async () => {
    if (revokedConnection && !saved) await markReauth(admin, revokedConnection);
    return outcome('failed');
  };
  try {
    const { meta } = await discoverAuth(provider, fetchJson);
    const id = await clientId(admin, provider, meta);
    const [verifier, code] = await Promise.all([
      decryptFromVault(pending.encrypted_verifier as EncryptedBlob),
      decryptFromVault(pending.encrypted_code as EncryptedBlob),
    ]);
    // The grant this sign-in replaces is revoked first, before the new code
    // is redeemed: a tool that revokes per (client, user) would otherwise
    // revoke the new grant too. Its tokens are overwritten below either way.
    const { data: previous } = await admin.from('interview_recording_integrations')
      .select('provider, encrypted_tokens, revocation_endpoint, client_id, connected_at, previous_grant_unrevoked_at').eq('organization_id', organizationId).maybeSingle();
    const previousRevoke = previous ? await revokeGrant(previous) : 'revoked';
    // 'failed' too: one of its two tokens may be spent already.
    if (previous && previousRevoke !== 'unavailable' && isRecordingProvider(previous.provider)) {
      revokedConnection = { organizationId, provider: PROVIDERS[previous.provider], connectedAt: String(previous.connected_at) };
    }
    const tokenRes = await fetch(meta.token_endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body: new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: callbackUrl(), client_id: id, code_verifier: verifier, resource: provider.resource }),
    });
    if (!tokenRes.ok) {
      await tokenRes.body?.cancel();
      console.error(LOG, 'token exchange', provider.id, `http_${tokenRes.status}`);
      return await failed();
    }
    let tokens: { access_token?: string; refresh_token?: string; expires_in?: number; scope?: string; id_token?: string; email?: string };
    // A parse error would quote the body, tokens and all: never passed on.
    try { tokens = await tokenRes.json(); } catch { throw new ToolReplyError('unreadable_reply'); }
    if (!tokens.access_token) return await failed();

    // Who signed in: what that account can see is what syncs.
    let account: { label: string | null; isAdmin: boolean | null } = { label: accountLabelFromTokens(tokens), isAdmin: null };
    if (provider.id === 'metaview') {
      try {
        const mcp = await openMcp(provider.mcpUrl, tokens.access_token);
        try {
          const read = await readMetaviewAccount(guardMcp(provider, mcp));
          account = { label: read.label ?? account.label, isAdmin: read.isAdmin };
        } finally { mcp.close(); }
      } catch (err) {
        console.warn(LOG, 'account read failed', errorCategory(err));
      }
    }

    const now = new Date();
    // Whether a disconnect can revoke this grant (status: revocation_available).
    const revocable = endpointTrusted(provider, meta.revocation_endpoint ?? null);
    // An earlier grant the tool could not revoke stays live there: kept on
    // the row (a sync never touches it) until a disconnect, and carried over
    // from an earlier sign-in that left one. Said, never claimed otherwise.
    const unrevokedAt = previous && previousRevoke !== 'revoked'
      ? now.toISOString()
      : (previous?.previous_grant_unrevoked_at as string | null | undefined) ?? null;
    const { error } = await admin.from('interview_recording_integrations').upsert({
      organization_id: organizationId,
      provider: provider.id,
      encrypted_tokens: await encryptForVault(JSON.stringify({ access_token: tokens.access_token, refresh_token: tokens.refresh_token ?? null })),
      access_expires_at: tokens.expires_in ? new Date(now.getTime() + tokens.expires_in * 1000).toISOString() : null,
      scopes: tokens.scope ?? provider.scope,
      token_endpoint: meta.token_endpoint,
      revocation_endpoint: revocable ? meta.revocation_endpoint : null,
      client_id: id,
      account_label: account.label,
      account_is_admin: account.isAdmin,
      status: 'connected',
      status_detail: null,
      previous_grant_unrevoked_at: unrevokedAt,
      connected_at: now.toISOString(),
      connected_by: userId,
      sync_enabled: true,
      // The first sync holds the lease from here, so Settings sees it running at once.
      last_sync_started_at: now.toISOString(),
      last_synced_at: null,
      last_sync_error: null,
      synced_from: null,
      history_cursor: null,
      updated_at: now.toISOString(),
    });
    if (error) throw new DbError(`integration upsert failed: ${error.message}`);
    saved = true;
    // A new sign-in starts fresh: every earlier row goes, whichever account or
    // tool wrote it. After the upsert, so a write of the old connection still
    // in flight (it holds the row's lock) has landed and goes too, and any
    // later one is refused (connection_changed).
    const { error: clearErr } = await admin.from('interview_recordings').delete().eq('organization_id', organizationId);
    if (clearErr) throw new DbError(`old recordings delete failed: ${clearErr.message}`);
    runInBackground(syncOrganization(admin, organizationId, { claimed: true }));
    return { outcome: 'connected', previous_grant_unrevoked: unrevokedAt !== null };
  } catch (err) {
    logError('finish failed', err);
    return await failed();
  }
}

/** Back to Settings with the outcome; a finishing secret rides in the fragment, which browsers never send. */
function redirect(returnTo: string | null, outcome: string, finish?: string): Response {
  const fallback = (Deno.env.get('ALLOWED_ORIGINS') ?? '').split(',').map(o => o.trim()).find(o => o.startsWith('https://')) ?? 'https://www.platovue.com';
  const target = new URL(returnTo ?? `${fallback}${SETTINGS_PATH}`);
  target.searchParams.set('recordings', outcome);
  if (finish) target.hash = `irf=${finish}`;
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
  const { data } = await admin.from('interview_recording_integrations')
    .select('provider, status, status_detail, account_label, account_is_admin, connected_at, connected_by, sync_enabled, last_sync_started_at, last_synced_at, last_sync_error, synced_from, revocation_endpoint, previous_grant_unrevoked_at')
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
    provider: data.provider, status: data.status, status_detail: data.status_detail,
    account_label: data.account_label, account_is_admin: data.account_is_admin,
    connected_at: data.connected_at, connected_by_email: connectedByEmail, sync_enabled: data.sync_enabled,
    last_sync_started_at: data.last_sync_started_at, last_synced_at: data.last_synced_at, last_sync_error: data.last_sync_error,
    synced_from: data.synced_from,
    // Whether a disconnect can ask the tool to revoke this grant (Metaview names no revocation endpoint).
    revocation_available: isRecordingProvider(data.provider) && endpointTrusted(PROVIDERS[data.provider], data.revocation_endpoint),
    // An earlier sign-in's grant the tool could not revoke: still live at the tool.
    previous_grant_unrevoked: !!data.previous_grant_unrevoked_at,
  };
}

/**
 * Asks the tool to forget a stored grant (refresh token, then access
 * token), at the revocation endpoint stored with it, for the tool that
 * issued it. 'unavailable' when the tool names no trusted endpoint; 'failed'
 * when the tool refused either token or did not answer within
 * REVOKE_TIMEOUT_MS (both requests together).
 */
async function revokeGrant(row: { provider?: unknown; encrypted_tokens?: unknown; revocation_endpoint?: unknown; client_id?: unknown }): Promise<'revoked' | 'unavailable' | 'failed'> {
  if (!row.encrypted_tokens || !isRecordingProvider(row.provider)) return 'unavailable';
  const provider = PROVIDERS[row.provider];
  const endpoint = row.revocation_endpoint;
  if (!endpointTrusted(provider, endpoint)) return 'unavailable';
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REVOKE_TIMEOUT_MS);
  try {
    const tokens = JSON.parse(await decryptFromVault(row.encrypted_tokens as EncryptedBlob)) as TokenSet;
    let ok = true;
    for (const [token, hint] of [[tokens.refresh_token, 'refresh_token'], [tokens.access_token, 'access_token']] as const) {
      if (!token) continue;
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ token, token_type_hint: hint, client_id: String(row.client_id ?? '') }),
        signal: controller.signal,
      });
      await res.body?.cancel();
      if (!res.ok) ok = false;
    }
    return ok ? 'revoked' : 'failed';
  } catch (err) {
    console.warn(LOG, 'revoke failed', controller.signal.aborted ? 'timeout' : errorCategory(err));
    return 'failed';
  } finally {
    clearTimeout(timer);
  }
}

/**
 * The connection goes first: deleting its row waits for any recordings
 * write in flight (the write locks the row), and every later write is
 * refused. Then the recordings, which came from that account's view, go,
 * before anything waits on the tool: a slow revocation can never leave rows
 * behind with no connection left to remove them. Last, the grant is revoked
 * (best effort, ten seconds at most). revoked is true only when the tool
 * confirmed it.
 */
async function disconnect(admin: SupabaseClient, organizationId: string): Promise<{ revoked: boolean; revocation_available: boolean }> {
  const { data: removed, error } = await admin.from('interview_recording_integrations').delete().eq('organization_id', organizationId)
    .select('provider, encrypted_tokens, revocation_endpoint, client_id');
  if (error) throw new DbError(`disconnect failed: ${error.message}`);
  const { error: rowsErr } = await admin.from('interview_recordings').delete().eq('organization_id', organizationId);
  if (rowsErr) throw new DbError(`recordings delete failed: ${rowsErr.message}`);
  const row = removed?.[0] ?? null;
  const revoke = row ? await revokeGrant(row) : 'unavailable';
  return { revoked: revoke === 'revoked', revocation_available: revoke !== 'unavailable' };
}

// ---- Tokens ----------------------------------------------------------------

/** The connection's integration row, filtered to exactly that connection. */
function connectionRow(admin: SupabaseClient, conn: Connection, columns: string) {
  return admin.from('interview_recording_integrations').select(columns)
    .eq('organization_id', conn.organizationId).eq('provider', conn.provider.id).eq('connected_at', conn.connectedAt).maybeSingle<Record<string, unknown>>();
}

async function accessToken(admin: SupabaseClient, conn: Connection, forceRefresh = false): Promise<string> {
  const { data, error: readErr } = await connectionRow(admin, conn, 'encrypted_tokens, access_expires_at, token_endpoint, client_id');
  if (readErr) throw new DbError(`token read failed: ${readErr.message}`);
  // Gone, or another connection now: this sync's tokens are not its to use.
  if (!data) throw new ConnectionChanged();
  const provider = conn.provider;
  const tokens = JSON.parse(await decryptFromVault(data.encrypted_tokens as EncryptedBlob)) as TokenSet;
  const expiresAt = data.access_expires_at ? new Date(data.access_expires_at as string).getTime() : null;
  const fresh = expiresAt === null || expiresAt - Date.now() > 2 * 60 * 1000;
  if (fresh && !forceRefresh) return tokens.access_token;
  if (!tokens.refresh_token) throw new ReauthRequired('no refresh token');
  const tokenEndpoint = data.token_endpoint as string;
  // The refresh token goes only to an https endpoint on the provider's own domain.
  if (!endpointTrusted(provider, tokenEndpoint)) throw new ReauthRequired('token endpoint not trusted');
  const res = await fetch(tokenEndpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: tokens.refresh_token, client_id: String(data.client_id), resource: provider.resource }),
  });
  if (res.status === 400 || res.status === 401) {
    await res.body?.cancel();
    // A rotated refresh token: if another request has just rotated this
    // connection's pair, the refusal is ours alone, and the stored pair is good.
    const { data: latest } = await connectionRow(admin, conn, 'encrypted_tokens');
    if (!latest) throw new ConnectionChanged();
    const latestBlob = latest.encrypted_tokens as EncryptedBlob | null;
    if (latestBlob && latestBlob.iv !== (data.encrypted_tokens as EncryptedBlob).iv) {
      return (JSON.parse(await decryptFromVault(latestBlob)) as TokenSet).access_token;
    }
    throw new ReauthRequired('refresh refused');
  }
  if (!res.ok) { await res.body?.cancel(); throw new ToolReplyError(`http_${res.status}`); }
  let next: { access_token?: string; refresh_token?: string; expires_in?: number };
  // A parse error would quote the body, tokens and all: never passed on.
  try { next = await res.json(); } catch { throw new ToolReplyError('unreadable_reply'); }
  if (!next.access_token) throw new ReauthRequired('refresh returned no token');
  // Compare-and-swap on the pair this refresh redeemed (its iv is unique per
  // encryption): saved only onto this connection, only if nothing replaced
  // the pair meanwhile. The old refresh token may be spent now, so a failed
  // request is tried twice; a pair or connection that changed stops the sync.
  const saved = {
    encrypted_tokens: await encryptForVault(JSON.stringify({ access_token: next.access_token, refresh_token: next.refresh_token ?? tokens.refresh_token })),
    access_expires_at: next.expires_in ? new Date(Date.now() + next.expires_in * 1000).toISOString() : null,
    updated_at: new Date().toISOString(),
  };
  const save = () => admin.from('interview_recording_integrations').update(saved)
    .eq('organization_id', conn.organizationId).eq('provider', provider.id).eq('connected_at', conn.connectedAt)
    .eq('encrypted_tokens->>iv', (data.encrypted_tokens as EncryptedBlob).iv)
    .select('organization_id');
  let { data: swapped, error } = await save();
  if (error) ({ data: swapped, error } = await save());
  if (error) throw new DbError(`token save failed: ${error.message}`);
  if (!swapped?.length) throw new ConnectionChanged();
  return next.access_token;
}

async function tokenOrReauth(admin: SupabaseClient, conn: Connection, forceRefresh = false): Promise<string | null> {
  try {
    return await accessToken(admin, conn, forceRefresh);
  } catch (err) {
    if (err instanceof ReauthRequired) { await markReauth(admin, conn); return null; }
    throw err;
  }
}

/** Only this connection: a newer one, or none, is left as it is. */
async function markReauth(admin: SupabaseClient, conn: Connection, fields: Record<string, unknown> = {}): Promise<void> {
  await admin.from('interview_recording_integrations').update({
    ...fields,
    status: 'reauth_required', status_detail: `${conn.provider.label} needs a fresh sign-in.`, last_sync_started_at: null, updated_at: new Date().toISOString(),
  }).eq('organization_id', conn.organizationId).eq('provider', conn.provider.id).eq('connected_at', conn.connectedAt);
}

// ---- MCP -------------------------------------------------------------------

interface McpSession extends McpCaller {
  close(): void;
}

/** An MCP session over Streamable HTTP: initialize once, then any number of tool calls. Only guardMcp ever sees it. */
async function openMcp(mcpUrl: string, token: string): Promise<McpSession> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
    'Content-Type': 'application/json',
    Accept: 'application/json, text/event-stream',
  };
  const init = await post(mcpUrl, {
    method: 'POST', headers,
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'PlatoVue', version: '1.0' } } }),
  });
  if (init.status === 401) { await init.body?.cancel(); throw new McpUnauthorized('unauthorized'); }
  if (init.status === 429) { await init.body?.cancel(); throw new McpRateLimited('rate limited', retryAfter(init)); }
  if (!init.ok) { await init.body?.cancel(); throw new ToolReplyError(`http_${init.status}`); }
  const initReply = parseMcpResponse(init.headers.get('content-type'), await init.text(), 1);
  if (initReply?.error) throw new ToolReplyError('tool_error');
  const session = init.headers.get('mcp-session-id');
  const protocol = (initReply?.result as { protocolVersion?: string } | undefined)?.protocolVersion ?? '2025-06-18';
  const sessionHeaders: Record<string, string> = { ...headers, 'MCP-Protocol-Version': protocol, ...(session ? { 'Mcp-Session-Id': session } : {}) };
  await post(mcpUrl, { method: 'POST', headers: sessionHeaders, body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) })
    .then(r => r.body?.cancel());
  let nextId = 2;
  return {
    async call(name, args) {
      const id = nextId++;
      const res = await post(mcpUrl, {
        method: 'POST', headers: sessionHeaders,
        body: JSON.stringify({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } }),
      });
      if (res.status === 401) { await res.body?.cancel(); throw new McpUnauthorized('unauthorized'); }
      if (res.status === 429) { await res.body?.cancel(); throw new McpRateLimited('rate limited', retryAfter(res)); }
      if (!res.ok) { await res.body?.cancel(); throw new ToolReplyError(`http_${res.status}`); }
      const reply = parseMcpResponse(res.headers.get('content-type'), await res.text(), id);
      if (!reply) throw new ToolReplyError('unreadable_reply');
      // The error's message can echo what the tool read: only the category leaves.
      if (reply.error) throw new ToolReplyError('tool_error');
      return reply.result;
    },
    close() {
      if (session) fetch(mcpUrl, { method: 'DELETE', headers: sessionHeaders }).then(r => r.body?.cancel()).catch(() => undefined);
    },
  };
}

/** A request to the tool's server; one that cannot reach it is network_error, never the runtime's own text. */
async function post(url: string, init: RequestInit): Promise<Response> {
  try { return await fetch(url, init); } catch { throw new ToolReplyError('network_error'); }
}

function retryAfter(res: Response): number | null {
  const value = Number(res.headers.get('retry-after'));
  return Number.isFinite(value) && value > 0 ? Math.min(value, 120) : null;
}

// ---- Sync ------------------------------------------------------------------

async function syncOrganization(admin: SupabaseClient, organizationId: string, opts: { claimed?: boolean } = {}): Promise<Record<string, unknown>> {
  const startedAt = Date.now();
  const { data: integration } = await admin.from('interview_recording_integrations')
    .select('provider, status, sync_enabled, last_synced_at, synced_from, history_cursor, connected_at').eq('organization_id', organizationId).maybeSingle();
  if (!integration) return { ok: false, skipped: 'not_connected' };
  // A failed sync ('error') is tried again; a spent sign-in waits for the admin.
  if ((integration.status !== 'connected' && integration.status !== 'error') || !integration.sync_enabled) return { ok: false, skipped: integration.status };
  if (!isRecordingProvider(integration.provider)) return { ok: false, skipped: 'unknown_provider' };
  const provider = PROVIDERS[integration.provider];
  // Every write below is bound to this connection, by the string as stored.
  const conn: Connection = { organizationId, provider, connectedAt: String(integration.connected_at) };
  const bound = <Q extends { eq(column: string, value: unknown): Q }>(query: Q): Q =>
    query.eq('organization_id', organizationId).eq('provider', provider.id).eq('connected_at', conn.connectedAt);
  if (!opts.claimed) {
    // One sync per organization at a time, claimed in a single write: two
    // at once would both redeem the same refresh token.
    const cutoff = new Date(Date.now() - SYNC_LEASE_MS).toISOString();
    const { data: claimed, error } = await bound(admin.from('interview_recording_integrations')
      .update({ last_sync_started_at: new Date().toISOString() }))
      .or(`last_sync_started_at.is.null,last_sync_started_at.lt."${cutoff}"`)
      .select('organization_id');
    if (error) throw new DbError(`sync claim failed: ${error.message}`);
    if (!claimed?.length) return { ok: false, skipped: 'in_progress' };
  }
  // Every way out frees the lease, on this connection only.
  const end = (fields: Record<string, unknown>) => bound(admin.from('interview_recording_integrations')
    .update({ ...fields, last_sync_started_at: null, updated_at: new Date().toISOString() }));
  const failed = async (err: unknown) => {
    const category = errorCategory(err);
    // The tokens stay: the scheduler tries an 'error' connection again.
    await end({ status: 'error', status_detail: category, last_sync_error: category });
    return { ok: false, provider: provider.id, status: 'error', status_detail: category, error: category };
  };

  let session: McpSession | null = null;
  try {
    const token = await tokenOrReauth(admin, conn);
    if (!token) return { ok: false, status: 'reauth_required' };
    let current = token;
    let retried = false;
    // The raw caller: one retry with a refreshed token when the tool says the old one is done.
    const raw: McpCaller = {
      async call(name, args) {
        for (;;) {
          try {
            if (!session) session = await openMcp(provider.mcpUrl, current);
            return await session.call(name, args);
          } catch (err) {
            if (err instanceof McpUnauthorized && !retried) {
              retried = true;
              session?.close();
              session = null;
              const refreshed = await tokenOrReauth(admin, conn, true);
              if (!refreshed) throw new ReauthRequired('unauthorized');
              current = refreshed;
              continue;
            }
            if (err instanceof McpUnauthorized) throw new ReauthRequired('unauthorized');
            throw err;
          }
        }
      },
    };
    // Guard outermost: a tool off the allow-list never reaches the throttle or the network.
    const mcp = guardMcp(provider, throttleMcp(raw, {
      perMinute: provider.id === 'brighthire' ? BRIGHTHIRE_REQUESTS_PER_MINUTE : METAVIEW_REQUESTS_PER_MINUTE,
      deadline: startedAt + READ_HARD_STOP_MS,
    }));
    let reader: RecordingReader;
    let misses: PositionMisses | null = null;
    if (provider.id === 'brighthire') {
      const bh = brightHireReader(mcp);
      misses = bh.misses;
      reader = bh;
    } else {
      reader = metaviewReader(mcp, await discoverMetaviewFields(mcp));
    }

    const now = new Date();
    const plan = planSync(now, {
      syncedFrom: integration.synced_from ? new Date(integration.synced_from as string) : null,
      lastSyncedAt: integration.last_synced_at ? new Date(integration.last_synced_at as string) : null,
      historyCursor: integration.history_cursor ? new Date(integration.history_cursor as string) : null,
    });
    const syncedAt = new Date().toISOString();
    const result = await runRecordingSync(plan, {
      reader,
      loadContext: (reqNumbers, range) => loadMatchContext(admin, organizationId, reqNumbers, range),
      match: (call, context) => matchRecording(call, context),
      // The write checks the connection under its lock (migration 132): after
      // a disconnect or a new sign-in it raises connection_changed and writes nothing.
      writeWindow: async (window, rows) => {
        const { error } = await admin.rpc('replace_interview_recordings_window', {
          p_organization_id: organizationId, p_provider: provider.id, p_connected_at: conn.connectedAt,
          p_from: window.from.toISOString(), p_to: window.to.toISOString(), p_synced_at: syncedAt, p_rows: rows,
        });
        if (error && /connection_changed/.test(error.message ?? '')) throw new ConnectionChanged();
        if (error) throw new DbError(`recordings write failed: ${error.message}`);
      },
      hasTime: () => Date.now() - startedAt < READ_BUDGET_MS,
    });
    const notes = syncNotes(result, provider.label, misses);
    const fields = syncEndFields(result, notes, new Date().toISOString());
    // Counts and categories only: never a payload.
    const lookupMisses = misses
      ? { positions_not_found: misses.notFound, positions_capped: misses.capped, lookups_unreadable: misses.noList, lookups_failed: misses.failed }
      : {};
    const counts = {
      provider: provider.id, recent_complete: result.recentComplete, windows: result.windowsWritten, windows_left: result.windowsLeft,
      truncated_windows: result.windowsTruncated, lookup_failed_windows: result.windowsLookupFailed, calls: result.calls, skipped: result.skipped, failed_calls: result.failedCalls,
      requests: result.requests, by_status: result.byStatus, ...lookupMisses,
    };
    console.log(LOG, 'sync', provider.id, JSON.stringify({ ...counts, stopped: result.stopCategory }));
    if (result.stopError instanceof ReauthRequired) {
      // What was read whole is written; the grant is spent.
      await markReauth(admin, conn, fields);
      return { ok: false, ...counts, status: 'reauth_required' };
    }
    await end(fields);
    const failure = syncFailure(result);
    if (failure) return { ok: false, ...counts, status: 'error', status_detail: failure, error: failure };
    return { ok: true, ...counts };
  } catch (err) {
    if (err instanceof ReauthRequired) {
      await markReauth(admin, conn);
      return { ok: false, status: 'reauth_required' };
    }
    if (err instanceof ConnectionChanged) {
      // The row is gone or belongs to a newer connection: leave it as it is.
      console.log(LOG, 'sync stopped: connection changed', provider.id);
      return { ok: false, skipped: 'connection_changed' };
    }
    if (err instanceof SyncTimeUp) {
      await end({});
      return { ok: false, error: 'timeout' };
    }
    logError('sync failed', err);
    return await failed(err);
  } finally {
    (session as McpSession | null)?.close();
  }
}

/**
 * The matcher's context, read with the service role and scoped to the
 * organization: the requisitions the calls name (by trimmed req_number),
 * their applications, their interview bookings over the read range (with a
 * margin), and the organization's people. Every table is paged by key.
 */
async function loadMatchContext(admin: SupabaseClient, organizationId: string, reqNumbers: string[], range: SyncWindow): Promise<MatchContext> {
  const wanted = new Set(reqNumbers.map(n => n.trim()).filter(Boolean));
  const users = await pageAll<{ user_id: string; name: string | null; email: string | null }>('user_id', cursor => {
    const query = admin.from('users').select('user_id, name, email').eq('organization_id', organizationId).order('user_id', { ascending: true });
    return (cursor === null ? query : query.gt('user_id', cursor)).limit(PAGE);
  });
  if (!wanted.size) return buildMatchContext({ reqs: [], candidates: [], events: [], users }, bookingOf);
  // All of the organization's numbers, trimmed here: a filter on the column would miss a stored value with stray spaces.
  const allReqs = await pageAll<{ req_id: string; req_number: string | null }>('req_id', cursor => {
    const query = admin.from('requisitions').select('req_id, req_number').eq('organization_id', organizationId).not('req_number', 'is', null).order('req_id', { ascending: true });
    return (cursor === null ? query : query.gt('req_id', cursor)).limit(PAGE);
  });
  const reqs = allReqs.filter(r => wanted.has((r.req_number ?? '').trim()));
  const reqIds = reqs.map(r => r.req_id);
  const from = new Date(range.from.getTime() - EVENT_MARGIN_BEFORE_MS).toISOString();
  const to = new Date(range.to.getTime() + EVENT_MARGIN_AFTER_MS).toISOString();
  const candidates: Array<{ candidate_id: string; req_id: string | null }> = [];
  const events: Array<{ event_id: string; candidate_id: string; req_id: string | null; event_type: string; metadata: Record<string, unknown> | null }> = [];
  for (const chunk of chunks(reqIds, ID_CHUNK)) {
    candidates.push(...await pageAll<{ candidate_id: string; req_id: string | null }>('candidate_id', cursor => {
      const query = admin.from('candidates').select('candidate_id, req_id').eq('organization_id', organizationId).in('req_id', chunk).order('candidate_id', { ascending: true });
      return (cursor === null ? query : query.gt('candidate_id', cursor)).limit(PAGE);
    }));
    events.push(...await pageAll<{ event_id: string; candidate_id: string; req_id: string | null; event_type: string; metadata: Record<string, unknown> | null }>('event_id', cursor => {
      const query = admin.from('events').select('event_id, candidate_id, req_id, event_type, metadata')
        .eq('organization_id', organizationId).in('req_id', chunk).in('event_type', [...BOOKING_EVENT_TYPES])
        .gte('event_at', from).lte('event_at', to).order('event_id', { ascending: true });
      return (cursor === null ? query : query.gt('event_id', cursor)).limit(PAGE);
    }));
  }
  return buildMatchContext({ reqs, candidates, events, users }, bookingOf);
}

/** Keyset paging (never OFFSET, never an exact count). */
async function pageAll<T extends Record<string, unknown>>(key: string, query: (cursor: string | null) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>): Promise<T[]> {
  const rows: T[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < 100000; page++) {
    const { data, error } = await query(cursor);
    if (error) throw new Error(error.message);
    if (!data?.length) return rows;
    for (const row of data) {
      const next = row[key];
      if (typeof next !== 'string' || next === cursor) throw new Error('pagination did not advance');
      cursor = next;
      rows.push(row);
    }
  }
  throw new Error('pagination exceeded safety limit');
}

function chunks<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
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
  const guarded = work.catch(err => logError('background sync failed', err));
  if (runtime?.waitUntil) runtime.waitUntil(guarded);
}

/**
 * Logs a failure as its fixed category. Only our own database messages are
 * logged beside it; an error that could carry a tool's text (or a token
 * response a parse error quotes) never is.
 */
function logError(what: string, err: unknown): void {
  console.error(LOG, what, errorCategory(err), err instanceof DbError ? err.message : '');
}

function json(status: number, body: unknown, headers: Record<string, string>): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...headers, 'Content-Type': 'application/json' } });
}
