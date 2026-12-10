// Vercel function: the talent market beside a Hiring Blueprint (server/talentMarket.mjs).
//
//   POST /api/talent-market
//     Authorization: Bearer <the signed-in user's Supabase access token>
//     { organization_id, title, office, area_code?, soc_code?, save? }
//
// Runs as the user (anon key + their token), so the cache and the saved picks
// stay under Row-Level Security; membership of the organization is checked
// by the reads themselves. PDL_API_KEY stays here and never reaches a
// browser. Env: SUPABASE_URL (or REACT_APP_SUPABASE_URL),
// REACT_APP_SUPABASE_ANON_KEY (or SUPABASE_ANON_KEY), optional PDL_API_KEY,
// BLS_API_KEY, ONET_DB_VERSION, TALENT_MARKET_DISABLED=1.

import { bearerToken, verifyAccessToken, supabaseUrl } from '../server/mcpAuth.mjs';
import { talentMarket } from '../server/talentMarket.mjs';

function json(status, body) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const text = (v, max) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);

export function createHandler(deps = {}) {
  const env = deps.env || process.env;
  const createClient = deps.createClient || ((url, key, options) => import('@supabase/supabase-js').then(m => m.createClient(url, key, options)));
  const fetchImpl = deps.fetch || globalThis.fetch;
  const log = deps.log || ((line) => console.log(`[talent-market] ${line}`));

  return async function handle(request) {
    if (env.TALENT_MARKET_DISABLED === '1') return json(503, { error: 'paused' });
    if (request.method !== 'POST') return json(405, { error: 'method_not_allowed' });
    const token = bearerToken(request);
    if (!token) return json(401, { error: 'sign_in_required' });
    let auth;
    try {
      auth = await verifyAccessToken(token, env, { jwks: deps.jwks });
    } catch {
      return json(401, { error: 'sign_in_required' });
    }
    let body;
    try { body = await request.json(); } catch { return json(400, { error: 'bad_request' }); }
    const organizationId = text(body?.organization_id, 64);
    const title = text(body?.title, 120);
    const office = text(body?.office, 120);
    const areaCode = /^\d{7}$/.test(body?.area_code ?? '') ? body.area_code : null;
    const soc = /^\d{6}$/.test(body?.soc_code ?? '') ? body.soc_code : null;
    if (!organizationId || !UUID.test(organizationId) || (!title && !soc)) return json(400, { error: 'bad_request' });

    const anonKey = env.REACT_APP_SUPABASE_ANON_KEY || env.SUPABASE_ANON_KEY;
    if (!anonKey) return json(500, { error: 'server_misconfigured' });
    const db = await createClient(supabaseUrl(env), anonKey, {
      global: { headers: { Authorization: `Bearer ${token}` } },
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    });
    // Members only: the organization row is readable only to its members.
    const { data: org } = await db.from('organizations').select('id').eq('id', organizationId).maybeSingle();
    if (!org) return json(403, { error: 'not_a_member' });

    try {
      const started = Date.now();
      const answer = await talentMarket({ db, fetch: fetchImpl, env, log }, { organizationId, userId: auth.extra.userId, title, office, areaCode, soc, save: body?.save === true });
      log(`ok ms=${Date.now() - started} bls=${answer.bls?.status} pdl=${answer.pdl?.status}`);
      return json(200, answer);
    } catch (error) {
      log(`failed ${error?.message || error}`);
      return json(502, { error: 'sources_unavailable' });
    }
  };
}

const handler = createHandler();
export const POST = (request) => handler(request);
