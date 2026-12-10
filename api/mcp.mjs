// Vercel function: the PlatoVue MCP server (docs/mcp-server-plan-2026-10-08.md).
//
//   POST https://app.platovue.com/api/mcp     Streamable HTTP, stateless
//     Authorization: Bearer <Supabase access token issued by Supabase Auth's OAuth 2.1 server>
//
// The resource-server half of OAuth: an unauthenticated call gets a 401 that
// points at /api/mcp/oauth-protected-resource; a verified token becomes a
// user-scoped Supabase client (anon key + the user's token), so every read
// runs under Row-Level Security as that person. The service-role key is not
// read here. Tools live in server/mcpTools.mjs; app code (the deterministic
// Ask intents, deep links) comes from server/assistant.bundle.mjs, built by
// `npm run server:bundle`.
//
// Env: SUPABASE_URL (or REACT_APP_SUPABASE_URL), REACT_APP_SUPABASE_ANON_KEY
// (or SUPABASE_ANON_KEY), optional MCP_SERVER_URL, APP_ORIGIN, MCP_BUILD_URL +
// GH_CRON_SECRET (to nudge the builder when a pack is missing), MCP_DISABLED=1.

import { createMcpHandler } from '@modelcontextprotocol/server';
import { bearerToken, challenge, verifyAccessToken, supabaseUrl } from '../server/mcpAuth.mjs';
import { buildServer } from '../server/mcpTools.mjs';

function json(status, body, headers = {}) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });
}

export function createHandler(deps = {}) {
  const env = deps.env || process.env;
  const createClient = deps.createClient || ((url, key, options) => import('@supabase/supabase-js').then(m => m.createClient(url, key, options)));
  const loadBundle = deps.loadBundle || (() => import('../server/assistant.bundle.mjs'));
  const log = deps.log || ((line) => console.log(`[mcp] ${line}`));
  const fetchImpl = deps.fetch || globalThis.fetch;

  const mcp = createMcpHandler(async (ctx) => {
    const { supabase, bundle } = ctx.authInfo.extra;
    return buildServer({
      supabase,
      bundle,
      authInfo: ctx.authInfo,
      env,
      log,
      deps: { fetch: fetchImpl, waitUntil: deps.waitUntil },
      requestBuild: env.MCP_BUILD_URL && env.GH_CRON_SECRET
        ? async (organizationId) => {
          try {
            // Fire and forget: the builder leases the organization itself.
            const pending = fetchImpl(env.MCP_BUILD_URL, {
              method: 'POST',
              headers: { 'content-type': 'application/json', 'x-gh-cron-secret': env.GH_CRON_SECRET },
              body: JSON.stringify({ organization_id: organizationId }),
            }).catch(() => undefined);
            if (deps.waitUntil) deps.waitUntil(pending);
          } catch { /* the cron tick will get it */ }
        }
        : undefined,
    });
  }, { onerror: (error) => log(`error ${error?.message || error}`) });

  return async function fetch(request) {
    if (env.MCP_DISABLED === '1') return json(503, { error: 'PlatoVue connections are paused' });
    if (request.method === 'GET' || request.method === 'DELETE') {
      // Stateless: no server-initiated stream to open, no session to end.
      return json(405, { error: 'method_not_allowed' }, { allow: 'POST' });
    }
    if (request.method !== 'POST') return json(405, { error: 'method_not_allowed' }, { allow: 'POST' });

    const token = bearerToken(request);
    if (!token) return challenge(env);

    let authInfo;
    try {
      authInfo = await verifyAccessToken(token, env, { jwks: deps.jwks });
    } catch (error) {
      log(`token refused: ${error?.code || error?.message || 'invalid'}`);
      return challenge(env, 'invalid_token', 'The sign-in has expired or is not valid');
    }

    const anonKey = env.REACT_APP_SUPABASE_ANON_KEY || env.SUPABASE_ANON_KEY;
    if (!anonKey) return json(500, { error: 'server_misconfigured' });
    const supabase = await createClient(supabaseUrl(env), anonKey, {
      global: { headers: { Authorization: `Bearer ${token}` } },
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    });
    const bundle = await loadBundle();
    authInfo.extra = { ...authInfo.extra, supabase, bundle };

    const started = Date.now();
    const response = await mcp.fetch(request, { authInfo });
    log(`client=${authInfo.clientId} status=${response.status} ms=${Date.now() - started}`);
    return response;
  };
}

const handler = createHandler();
export const POST = (request) => handler(request);
export const GET = (request) => handler(request);
export const DELETE = (request) => handler(request);
