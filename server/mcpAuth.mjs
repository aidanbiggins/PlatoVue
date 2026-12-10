// Token checks and OAuth metadata for the PlatoVue MCP server
// (docs/mcp-server-plan-2026-10-08.md §4). Supabase Auth is the
// authorization server; this file is the resource-server half: it verifies
// the ES256 signature against the project's JWKS, refuses anything that is
// not a signed-in user, and describes itself to clients.
//
// No network except the JWKS fetch (cached by jose). No service-role key.

import { createRemoteJWKSet, jwtVerify } from 'jose';

export const DEFAULT_SERVER_URL = 'https://app.platovue.com/api/mcp';
export const SCOPES = ['openid', 'email', 'profile'];

export function supabaseUrl(env) {
  const url = env.SUPABASE_URL || env.REACT_APP_SUPABASE_URL;
  if (!url) throw new Error('SUPABASE_URL is not set');
  return url.replace(/\/+$/, '');
}

export function serverUrl(env) {
  return (env.MCP_SERVER_URL || DEFAULT_SERVER_URL).replace(/\/+$/, '');
}

export function metadataUrl(env) {
  return `${serverUrl(env)}/oauth-protected-resource`;
}

/** RFC 9728 document. `resource` must equal the URL users type into Claude, exactly. */
export function protectedResourceMetadata(env) {
  return {
    resource: serverUrl(env),
    authorization_servers: [`${supabaseUrl(env)}/auth/v1`],
    scopes_supported: SCOPES,
    bearer_methods_supported: ['header'],
    resource_name: 'PlatoVue',
    resource_documentation: 'https://www.platovue.com/privacy',
  };
}

/** The 401 that starts sign-in. Claude ignores WWW-Authenticate on anything but a 401. */
export function challenge(env, error = 'invalid_token', description = 'A PlatoVue sign-in is required') {
  const params = [`resource_metadata="${metadataUrl(env)}"`, `error="${error}"`, `error_description="${description}"`, `scope="${SCOPES.join(' ')}"`];
  return new Response(JSON.stringify({ error, error_description: description }), {
    status: 401,
    headers: { 'content-type': 'application/json', 'www-authenticate': `Bearer ${params.join(', ')}` },
  });
}

export function bearerToken(request) {
  const header = request.headers.get('authorization') || '';
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  return match ? match[1].trim() : null;
}

let cachedJwks = null;
let cachedFor = null;
function remoteJwks(env) {
  const url = `${supabaseUrl(env)}/auth/v1/.well-known/jwks.json`;
  if (!cachedJwks || cachedFor !== url) {
    cachedJwks = createRemoteJWKSet(new URL(url), { cooldownDuration: 30000, cacheMaxAge: 600000 });
    cachedFor = url;
  }
  return cachedJwks;
}

/**
 * Verifies a Supabase access token and returns what the server needs from
 * it. Only a signed-in user passes: the anon and service roles are refused,
 * as is any algorithm but ES256 (the project signs with it since 2026-01-09).
 * `jwks` is injectable for tests.
 */
export async function verifyAccessToken(token, env, { jwks } = {}) {
  const issuer = `${supabaseUrl(env)}/auth/v1`;
  const { payload } = await jwtVerify(token, jwks || remoteJwks(env), { issuer, algorithms: ['ES256'] });
  if (payload.role !== 'authenticated' || typeof payload.sub !== 'string') {
    throw new Error('not a signed-in user');
  }
  const scopes = typeof payload.scope === 'string' ? payload.scope.split(/\s+/).filter(Boolean) : [];
  return {
    token,
    clientId: typeof payload.client_id === 'string' && payload.client_id ? payload.client_id : 'session',
    scopes,
    expiresAt: typeof payload.exp === 'number' ? payload.exp : undefined,
    extra: { userId: payload.sub },
  };
}
