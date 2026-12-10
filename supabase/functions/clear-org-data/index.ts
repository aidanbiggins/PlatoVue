/**
 * clear-org-data Edge Function (v2 — chunked)
 *
 * Deletes ONE BATCH of rows from a single table for an organization.
 * The client calls this in a loop per table until remaining === 0.
 *
 * Request:  { org_id, table, batch_size? }
 * Response: { table, deleted, remaining }
 *
 * Auth: validates JWT, checks org admin membership.
 * Uses service_role key to bypass RLS and PostgREST limits.
 *
 * Supported tables (FK-safe order enforced by client):
 *   events → candidates → requisitions → users
 */

import { serve } from 'https://deno.land/std@0.177.0/http/server.ts';
import { buildCorsHeaders } from '../_shared/cors.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.39.3';
import { isDelegatedToken } from '../_shared/delegatedToken.ts';

const TABLE_PK: Record<string, string> = {
  events: 'event_id',
  candidates: 'candidate_id',
  requisitions: 'req_id',
  users: 'user_id',
};

const ALLOWED_TABLES = new Set(Object.keys(TABLE_PK));
const DEFAULT_BATCH_SIZE = 5000;
const MAX_BATCH_SIZE = 10000;
const SUB_BATCH_SIZE = 500;

serve(async (req: Request) => {
  // CORS preflight
  const cors = buildCorsHeaders(req, {
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  });
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: cors.headers });
  }
  if (!cors.allowed) {
    return new Response('Forbidden', { status: 403 });
  }

  const jsonHeaders = { ...cors.headers, 'Content-Type': 'application/json' };

  try {
    const body = await req.json();
    const { org_id, table, batch_size, user_token } = body;

    if (!org_id) {
      return new Response(JSON.stringify({ error: 'org_id is required' }), {
        status: 400, headers: jsonHeaders,
      });
    }
    if (!table || !ALLOWED_TABLES.has(table)) {
      return new Response(JSON.stringify({ error: `table must be one of: ${[...ALLOWED_TABLES].join(', ')}` }), {
        status: 400, headers: jsonHeaders,
      });
    }

    const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
    const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;

    const admin = createClient(supabaseUrl, serviceRoleKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    // Verify caller — token passed in body (gateway uses anon key for routing)
    const token = user_token
      || (req.headers.get('authorization') || '').replace('Bearer ', '');
    if (!token) {
      return new Response(JSON.stringify({ error: 'No token' }), {
        status: 401, headers: jsonHeaders,
      });
    }

    const { data: { user }, error: authErr } = await admin.auth.getUser(token);
    if (authErr || !user) {
      return new Response(JSON.stringify({ error: 'Invalid token' }), {
        status: 401, headers: jsonHeaders,
      });
    }
    // A connected app (OAuth token) never clears data.
    if (isDelegatedToken(token)) {
      return new Response(JSON.stringify({ error: 'Connected apps cannot do this' }), {
        status: 403, headers: jsonHeaders,
      });
    }

    // Check org admin membership
    const { data: membership } = await admin
      .from('organization_members')
      .select('role')
      .eq('organization_id', org_id)
      .eq('user_id', user.id)
      .single();

    if (!membership || membership.role !== 'admin') {
      return new Response(JSON.stringify({ error: 'Must be org admin' }), {
        status: 403, headers: jsonHeaders,
      });
    }

    const pk = TABLE_PK[table];
    const limit = Math.min(batch_size || DEFAULT_BATCH_SIZE, MAX_BATCH_SIZE);

    // Select one batch of PKs
    const { data: rows, error: selectErr } = await admin
      .from(table)
      .select(pk, { count: 'exact' })
      .eq('organization_id', org_id)
      .limit(limit);

    if (selectErr) {
      return new Response(JSON.stringify({ error: `Select failed: ${selectErr.message}` }), {
        status: 500, headers: jsonHeaders,
      });
    }

    if (!rows || rows.length === 0) {
      return new Response(JSON.stringify({ table, deleted: 0, remaining: 0 }), {
        headers: jsonHeaders,
      });
    }

    // Delete in sub-batches to stay under URL limits
    const ids = rows.map((r: Record<string, string>) => r[pk]);
    let deleted = 0;

    for (let i = 0; i < ids.length; i += SUB_BATCH_SIZE) {
      const chunk = ids.slice(i, i + SUB_BATCH_SIZE);
      // Scope by org as well as pk: ids like gh-app-<n> repeat across orgs.
      const { error } = await admin.from(table).delete().eq('organization_id', org_id).in(pk, chunk);
      if (error) {
        console.error(`[clear-org-data] ${table} sub-batch error: ${error.message}`);
      } else {
        deleted += chunk.length;
      }
    }

    // Count remaining (cheap count query)
    const { count: remaining } = await admin
      .from(table)
      .select(pk, { count: 'exact', head: true })
      .eq('organization_id', org_id);

    console.log(`[clear-org-data] ${table}: deleted ${deleted}, remaining ${remaining ?? '?'}`);

    return new Response(JSON.stringify({
      table,
      deleted,
      remaining: remaining ?? 0,
    }), { headers: jsonHeaders });

  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Unknown error';
    console.error('[clear-org-data] error:', message);
    return new Response(JSON.stringify({ error: message }), {
      status: 500, headers: { ...buildCorsHeaders(req).headers, 'Content-Type': 'application/json' },
    });
  }
});
