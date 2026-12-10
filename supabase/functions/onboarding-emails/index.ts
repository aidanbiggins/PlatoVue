// onboarding-emails
//
// The welcome email a new workspace's creator gets, and one reminder two days
// later if the workspace is still empty (compose.ts has the rules and words).
//
//   POST /functions/v1/onboarding-emails
//     header x-gh-cron-secret: <GH_CRON_SECRET>   (the insert trigger, the hourly sweep), or
//     Authorization: Bearer <a super admin's JWT>
//     body { kind: 'welcome', organization_id: uuid, dry_run?: boolean }
//        | { kind: 'nudge_sweep', dry_run?: boolean }
//        | { kind: 'welcome' | 'nudge', test_to_self: true, workspace_name?: string }
//
// The wording is the onboarding_email_templates row for the kind (migration
// 127; platform super admins edit it on the Organizations page). Without a
// row, or if reading it fails, compose.ts's built-in wording is sent. A row's
// reply_to goes to Resend as reply_to.
//
// test_to_self (a super admin's JWT only; a scheduled-secret call is refused)
// sends the stored template, filled with workspace_name, to the CALLER's own
// address and nobody else's. It never touches the onboarding_emails ledger and
// works whether or not ONBOARDING_EMAILS_ENABLED is set.
//
// Off until ONBOARDING_EMAILS_ENABLED=1: until then every call is a dry run
// (nothing claimed, nothing sent). The welcome fires only from the insert
// trigger, so switching it on welcomes workspaces created from then on; the
// hourly sweep then reminds any empty workspace 2 to 7 days old, including
// ones created before (they get the reminder without a welcome). dry_run
// answers with what would be sent; it writes nothing.
//
// Once only per workspace and kind: the onboarding_emails row is claimed
// (ON CONFLICT DO NOTHING) before the send; only the call that inserted it
// sends. Logs carry ids and counts, never addresses.
//
// Deploy with --no-verify-jwt (the trigger and cron send a shared secret).

import { serve } from 'https://deno.land/std@0.177.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { buildCorsHeaders } from '../_shared/cors.ts';
import { isDelegatedToken } from '../_shared/delegatedToken.ts';
import { composeOnboardingEmail, isDue, NUDGE_AFTER_HOURS, NUDGE_WINDOW_HOURS, type OnboardingKind, type OnboardingOrg, type OnboardingTemplate } from './compose.ts';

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

/** The calling super admin (id and own address), or null for anyone else. */
async function superAdminCaller(req: Request, admin: Admin): Promise<{ id: string; email: string | null } | null> {
  const auth = req.headers.get('authorization');
  if (!auth?.startsWith('Bearer ')) return null;
  const { data, error } = await admin.auth.getUser(auth.slice(7));
  if (error || !data?.user) return null;
  if (isDelegatedToken(auth)) return null;
  const { data: row } = await admin.from('super_admins').select('user_id').eq('user_id', data.user.id).maybeSingle();
  return row ? { id: data.user.id, email: data.user.email ?? null } : null;
}

type StoredTemplate = OnboardingTemplate & { reply_to: string | null };

/** The edited wording for a kind, or null (built-in wording) when there is no row or it cannot be read. */
async function loadTemplate(admin: Admin, kind: OnboardingKind): Promise<StoredTemplate | null> {
  try {
    const { data, error } = await admin.from('onboarding_email_templates')
      .select('subject, body, button_label, footer, reply_to').eq('kind', kind).maybeSingle();
    if (error || !data) return null;
    if (typeof data.subject !== 'string' || typeof data.body !== 'string' || typeof data.button_label !== 'string' || typeof data.footer !== 'string') return null;
    return { subject: data.subject, body: data.body, button_label: data.button_label, footer: data.footer, reply_to: typeof data.reply_to === 'string' && data.reply_to ? data.reply_to : null };
  } catch {
    return null;
  }
}

async function sendEmail(to: string, email: { subject: string; text: string; html: string }, idempotencyKey: string, replyTo: string | null = null): Promise<{ id: string | null; error: string | null }> {
  const key = Deno.env.get('RESEND_API_KEY');
  if (!key) return { id: null, error: 'no_resend_key' };
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', 'Idempotency-Key': idempotencyKey },
    body: JSON.stringify({ from: FROM, to: [to], subject: email.subject, text: email.text, html: email.html, ...(replyTo ? { reply_to: replyTo } : {}) }),
  });
  if (!res.ok) return { id: null, error: `resend_${res.status}` };
  const body = await res.json().catch(() => ({}));
  return { id: typeof body?.id === 'string' ? body.id : null, error: null };
}

interface Outcome { organization_id: string; kind: OnboardingKind; result: string }

serve(async (req: Request) => {
  const cors = buildCorsHeaders(req, { 'Access-Control-Allow-Headers': ALLOW_HEADERS, 'Access-Control-Allow-Methods': 'POST, OPTIONS' });
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors.headers });
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors.headers, 'Content-Type': 'application/json' } });
  if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);

  const url = Deno.env.get('SUPABASE_URL');
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!url || !serviceKey) return json({ error: 'not_configured' }, 500);
  const admin: Admin = createClient(url, serviceKey, { auth: { persistSession: false } });
  const scheduled = isScheduledCall(req);
  let caller: { id: string; email: string | null } | null = null;
  if (!scheduled) {
    if (!cors.allowed) return json({ error: 'forbidden' }, 403);
    caller = await superAdminCaller(req, admin);
    if (!caller) return json({ error: 'forbidden' }, 403);
  }

  const body = await req.json().catch(() => ({}));
  const enabled = Deno.env.get('ONBOARDING_EMAILS_ENABLED') === '1';
  const dryRun = body?.dry_run === true || !enabled;
  const appUrl = Deno.env.get('APP_URL') ?? 'https://app.platovue.com';
  const now = new Date();

  // A super admin's test send: the stored wording, to their own address only.
  // No ledger row, no workspace, and not gated on ONBOARDING_EMAILS_ENABLED.
  if (body?.test_to_self === true) {
    if (scheduled || !caller) return json({ error: 'forbidden' }, 403);
    if (body?.kind !== 'welcome' && body?.kind !== 'nudge') return json({ error: 'kind_required' }, 400);
    if (!caller.email) return json({ error: 'no_caller_email' }, 400);
    const kind: OnboardingKind = body.kind;
    const given = typeof body?.workspace_name === 'string' ? body.workspace_name.replace(/\s+/g, ' ').trim().slice(0, 100) : '';
    const stored = await loadTemplate(admin, kind);
    const email = composeOnboardingEmail(kind, { name: given || 'Your workspace' }, appUrl, stored);
    let sent: { id: string | null; error: string | null };
    try { sent = await sendEmail(caller.email, email, `onboarding-test-${crypto.randomUUID()}`, stored?.reply_to ?? null); } catch (err) { sent = { id: null, error: `send_threw_${(err as Error).name}` }; }
    console.log(`[onboarding-emails] test_to_self kind=${kind} ok=${!!sent.id}`);
    if (!sent.id) return json({ ok: false, error: sent.error ?? 'send_failed' }, 502);
    return json({ ok: true, sent_to: 'self' });
  }

  const { data: supers } = await admin.from('super_admins').select('user_id');
  const superIds = new Set(((supers ?? []) as { user_id: string }[]).map(s => s.user_id));

  async function handle(kind: OnboardingKind, org: OnboardingOrg): Promise<Outcome & { preview?: unknown }> {
    let hasData = false;
    if (kind === 'nudge') {
      const { data: anyReq, error } = await admin.from('requisitions').select('req_id').eq('organization_id', org.id).limit(1);
      if (error) return { organization_id: org.id, kind, result: 'reqs_failed' };
      hasData = (anyReq ?? []).length > 0;
    }
    if (!isDue(kind, org, { now, creatorIsSuperAdmin: !!org.created_by && superIds.has(org.created_by), hasData })) {
      return { organization_id: org.id, kind, result: 'not_due' };
    }
    const { data: creator } = await admin.auth.admin.getUserById(org.created_by);
    const to = creator?.user?.email ?? null;
    if (!to) return { organization_id: org.id, kind, result: 'no_creator_email' };
    const template = await loadTemplate(admin, kind);
    const email = composeOnboardingEmail(kind, org, appUrl, template);
    if (dryRun) {
      const { data: sent } = await admin.from('onboarding_emails').select('kind').eq('organization_id', org.id).eq('kind', kind).maybeSingle();
      return { organization_id: org.id, kind, result: sent ? 'already_sent' : 'would_send', preview: scheduled ? undefined : { to, subject: email.subject, text: email.text } };
    }
    const { data: claimed, error: claimError } = await admin.from('onboarding_emails')
      .upsert({ organization_id: org.id, kind }, { onConflict: 'organization_id,kind', ignoreDuplicates: true })
      .select('organization_id');
    if (claimError) return { organization_id: org.id, kind, result: 'claim_failed' };
    if (!claimed || claimed.length === 0) return { organization_id: org.id, kind, result: 'already_sent' };
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${org.id}:${kind}`));
    const key = `onboarding-${kind}-${[...new Uint8Array(digest)].slice(0, 8).map(b => b.toString(16).padStart(2, '0')).join('')}`;
    let sent: { id: string | null; error: string | null };
    try { sent = await sendEmail(to, email, key, template?.reply_to ?? null); } catch (err) { sent = { id: null, error: `send_threw_${(err as Error).name}` }; }
    await admin.from('onboarding_emails').update({ resend_id: sent.id, error: sent.error }).eq('organization_id', org.id).eq('kind', kind);
    return { organization_id: org.id, kind, result: sent.id ? 'sent' : (sent.error ?? 'send_failed') };
  }

  const outcomes: Outcome[] = [];
  if (body?.kind === 'welcome') {
    const orgId = typeof body?.organization_id === 'string' && UUID.test(body.organization_id) ? body.organization_id : null;
    if (!orgId) return json({ error: 'organization_id_required' }, 400);
    const { data: org, error } = await admin.from('organizations').select('id, name, created_at, created_by, deleted_at').eq('id', orgId).maybeSingle();
    if (error) return json({ error: 'org_failed' }, 500);
    if (!org) return json({ error: 'not_found' }, 404);
    outcomes.push(await handle('welcome', org));
  } else if (body?.kind === 'nudge_sweep') {
    const from = new Date(now.getTime() - NUDGE_WINDOW_HOURS * 3_600_000).toISOString();
    const to = new Date(now.getTime() - NUDGE_AFTER_HOURS * 3_600_000).toISOString();
    const { data: orgs, error } = await admin.from('organizations').select('id, name, created_at, created_by, deleted_at')
      .gte('created_at', from).lte('created_at', to).is('deleted_at', null).limit(200);
    if (error) return json({ error: 'orgs_failed' }, 500);
    for (const org of (orgs ?? []) as OnboardingOrg[]) outcomes.push(await handle('nudge', org));
  } else {
    return json({ error: 'kind_required' }, 400);
  }

  const counts = outcomes.reduce<Record<string, number>>((acc, o) => { acc[o.result] = (acc[o.result] ?? 0) + 1; return acc; }, {});
  console.log(`[onboarding-emails] kind=${body.kind} enabled=${enabled} dry_run=${dryRun} ${JSON.stringify(counts)}`);
  return json({ enabled, dry_run: dryRun, outcomes });
});
