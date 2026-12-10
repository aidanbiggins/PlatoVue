// OAuth 2.0 Protected Resource Metadata (RFC 9728) for the PlatoVue MCP
// server (docs/mcp-server-plan-2026-10-08.md §4). The 401 from /api/mcp
// points here; Claude reads it to find the authorization server (Supabase
// Auth) and the resource it must bind tokens to. Served from /api/...; vercel.json
// also rewrites the standard /.well-known/oauth-protected-resource(/...) here.
//
// Env: SUPABASE_URL (or REACT_APP_SUPABASE_URL), optional MCP_SERVER_URL.

import { protectedResourceMetadata } from '../../server/mcpAuth.mjs';

export function GET() {
  const body = protectedResourceMetadata(process.env);
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'content-type': 'application/json', 'cache-control': 'public, max-age=3600' },
  });
}
