// org-created-notify
//
// Emails every platform super admin when a new organization is created
// (migration 118: an AFTER INSERT trigger on organizations calls this through
// pg_net).
//
//   POST /functions/v1/org-created-notify
//     header x-gh-cron-secret: <GH_CRON_SECRET>      (the trigger), or
//     Authorization: Bearer <a super admin's JWT>
//     body { organization_id: uuid, dry_run?: boolean }
//   dry_run answers with the recipients and the composed email; it sends
//   nothing and writes nothing.
//
// Once only: the org_created_notices row is claimed (ON CONFLICT DO NOTHING)
// before any send, and only the call that inserted it sends. Resend ids or the
// error are recorded after. Logs carry ids and counts, never addresses.
// Without RESEND_API_KEY nothing is sent and the notice records no_resend_key.
//
// Deploy with --no-verify-jwt (the trigger sends a shared secret, not a JWT;
// this function does its own authorisation).

import { serve } from 'https://deno.land/std@0.177.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { buildCorsHeaders } from '../_shared/cors.ts';
import { composeEmail } from './compose.ts';
import { isDelegatedToken } from '../_shared/delegatedToken.ts';

const ALLOW_HEADERS = 'authorization, x-client-info, apikey, content-type, x-gh-cron-secret';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const FROM = 'PlatoVue <no-reply@platovue.com>';

// deno-lint-ignore no-explicit-any
type Admin = any;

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

async function sendEmail(to: string, email: { subject: string; text: string; html: string }, idempotencyKey: string): Promise<{ id: string | null; error: string | null }> {
  const key = Deno.env.get('RESEND_API_KEY');
  if (!key) return { id: null, error: 'no_resend_key' };
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', 'Idempotency-Key': idempotencyKey },
    body: JSON.stringify({ from: FROM, to: [to], subject: email.subject, text: email.text, html: email.html }),
  });
  if (!res.ok) return { id: null, error: `resend_${res.status}` };
  const body = await res.json().catch(() => ({}));
  return { id: typeof body?.id === 'string' ? body.id : null, error: null };
}

serve(async (req: Request) => {
  const cors = buildCorsHeaders(req, { 'Access-Control-Allow-Headers': ALLOW_HEADERS, 'Access-Control-Allow-Methods': 'POST, OPTIONS' });
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors.headers });
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors.headers, 'Content-Type': 'application/json' } });
  if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);

  const url = Deno.env.get('SUPABASE_URL');
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!url || !serviceKey) return json({ error: 'not_configured' }, 500);
  const admin: Admin = createClient(url, serviceKey, { auth: { persistSession: false } });
  if (!isScheduledCall(req)) {
    if (!cors.allowed) return json({ error: 'forbidden' }, 403);
    if (!(await isSuperAdmin(req, admin))) return json({ error: 'forbidden' }, 403);
  }

  const body = await req.json().catch(() => ({}));
  const dryRun = body?.dry_run === true;
  const orgId = typeof body?.organization_id === 'string' && UUID.test(body.organization_id) ? body.organization_id : null;
  if (!orgId) return json({ error: 'organization_id_required' }, 400);

  const { data: org, error: orgError } = await admin.from('organizations').select('id, name, slug, created_at, created_by').eq('id', orgId).maybeSingle();
  if (orgError) return json({ error: 'org_failed' }, 500);
  if (!org) return json({ error: 'not_found' }, 404);

  let createdByEmail: string | null = null;
  if (org.created_by) {
    const { data: creator } = await admin.auth.admin.getUserById(org.created_by);
    createdByEmail = creator?.user?.email ?? null;
  }

  const { data: supers, error: superError } = await admin.from('super_admins').select('user_id');
  if (superError) return json({ error: 'super_admins_failed' }, 500);
  const recipients: string[] = [];
  for (const s of (supers ?? []) as { user_id: string }[]) {
    const { data: u } = await admin.auth.admin.getUserById(s.user_id);
    const email = u?.user?.email;
    if (email && !recipients.includes(email)) recipients.push(email);
  }

  const email = composeEmail(
    { name: org.name, slug: org.slug ?? null, created_at: org.created_at, created_by_email: createdByEmail },
    Deno.env.get('APP_URL') ?? 'https://app.platovue.com',
  );

  if (dryRun) return json({ dry_run: true, resend_configured: !!Deno.env.get('RESEND_API_KEY'), organization_id: orgId, recipients, subject: email.subject, text: email.text });

  // Claim the notice; only the call that inserted the row sends.
  const { data: claimed, error: claimError } = await admin.from('org_created_notices')
    .upsert({ organization_id: orgId }, { onConflict: 'organization_id', ignoreDuplicates: true })
    .select('organization_id');
  if (claimError) {
    console.error(`[org-created-notify] org=${orgId} claim_failed: ${claimError.code ?? ''}`);
    return json({ error: 'claim_failed' }, 500);
  }
  if (!claimed || claimed.length === 0) return json({ organization_id: orgId, skipped: 'already_notified' });

  const ids: string[] = [];
  const errors: string[] = [];
  if (Deno.env.get('ORG_CREATED_EMAILS_DISABLED') === '1') errors.push('disabled');
  else if (recipients.length === 0) errors.push('no_recipients');
  else {
    for (const to of recipients) {
      try {
        const sent = await sendEmail(to, email, `org-created-${orgId}-${await sha(to)}`);
        if (sent.id) ids.push(sent.id);
        if (sent.error) errors.push(sent.error);
      } catch (err) {
        errors.push(`send_threw_${(err as Error).name}`);
      }
    }
  }
  await admin.from('org_created_notices').update({ resend_ids: ids, error: errors.length ? errors.join(',') : null }).eq('organization_id', orgId);
  console.log(`[org-created-notify] org=${orgId} recipients=${recipients.length} sent=${ids.length} errors=${errors.length}`);
  return json({ organization_id: orgId, recipients: recipients.length, sent: ids.length, errors });
});

async function sha(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].slice(0, 8).map(b => b.toString(16).padStart(2, '0')).join('');
}
