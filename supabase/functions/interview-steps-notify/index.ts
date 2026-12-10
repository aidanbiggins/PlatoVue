// interview-steps-notify
//
// Asks an organization's admins, by email, where interview steps that aren't
// cleanly mapped should count (docs/interview-steps-2026-10-11.md, S5;
// migration 116). Per connected organization:
//
//   1. fold events synced since the watermark (interview_steps_fold), until
//      caught up or out of time; nothing is emailed before the first catch-up;
//   2. read the steps that need an answer (interview_steps_needing_answer: the
//      org's data window, no answer in its mapping, never booked or most
//      scorecards with no stage);
//   3. for each admin of the org (organization_members, role admin; never a
//      platform super admin who is not a member), by their pacing
//      (interview_step_email_prefs: immediate by default, daily, weekly, off),
//      send one email listing the steps not yet sent to them, and log it.
//
//   POST /functions/v1/interview-steps-notify
//     header x-gh-cron-secret: <GH_CRON_SECRET>      (pg_cron, migration 117), or
//     Authorization: Bearer <a super admin's JWT>
//     body { organization_id?: uuid, dry_run?: boolean }
//   dry_run folds and reads, then answers with who would get which steps; it
//   sends nothing and logs nothing.
//
// The email carries step names, counts and dates only, never candidate data.
// Logs carry ids and counts. Without RESEND_API_KEY nothing is sent (the
// in-app question still works) and the run says so. Kill switch:
// INTERVIEW_STEP_EMAILS_DISABLED=1 folds and reads but never sends.
//
// Deploy with --no-verify-jwt (the scheduler sends a shared secret, not a JWT;
// this function does its own authorisation).

import { serve } from 'https://deno.land/std@0.177.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { buildCorsHeaders } from '../_shared/cors.ts';
import { composeEmail, type Step } from './compose.ts';
import { isDelegatedToken } from '../_shared/delegatedToken.ts';

const ALLOW_HEADERS = 'authorization, x-client-info, apikey, content-type, x-gh-cron-secret';
const BUDGET_MS = 50_000;
const FOLD_LIMIT = 30_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const FROM = 'PlatoVue <no-reply@platovue.com>';
const HOUR_MS = 3_600_000;
// The scheduler runs every ten minutes; a digest is due a little before the
// full period so a run that lands a minute early does not slip a whole cycle.
const PACING_MS: Record<string, number> = { immediate: 0, daily: 24 * HOUR_MS - 15 * 60_000, weekly: 7 * 24 * HOUR_MS - 15 * 60_000 };

// The client is untyped here (no generated schema types for these tables).
// deno-lint-ignore no-explicit-any
type Admin = any;


// Compared in constant time; refused when the secret is unset.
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

async function hashKey(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].slice(0, 16).map(b => b.toString(16).padStart(2, '0')).join('');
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

interface OrgResult {
  organization_id: string;
  folded: number;
  caught_up: boolean;
  steps: number;
  plans: { user_id: string; email?: string; pacing: string; due: boolean; kits: string[]; sent?: boolean; error?: string }[];
}

async function runOrg(admin: Admin, orgId: string, dryRun: boolean, deadline: number): Promise<OrgResult> {
  const result: OrgResult = { organization_id: orgId, folded: 0, caught_up: false, steps: 0, plans: [] };
  // 1. Fold what synced since the last run.
  while (Date.now() < deadline) {
    const { data, error } = await admin.rpc('interview_steps_fold', { p_org: orgId, p_limit: FOLD_LIMIT });
    if (error) throw new Error(`fold_failed: ${error.code ?? ''}`);
    result.folded += Number(data) || 0;
    if ((Number(data) || 0) < FOLD_LIMIT) break;
  }
  const { data: state } = await admin.from('interview_step_ledger_state').select('caught_up_at').eq('organization_id', orgId).maybeSingle();
  result.caught_up = !!state?.caught_up_at;
  if (!result.caught_up) return result;

  // 2. The steps that need an answer.
  const { data: stepRows, error: stepError } = await admin.rpc('interview_steps_needing_answer', { p_org: orgId });
  if (stepError) throw new Error(`needs_failed: ${stepError.code ?? ''}`);
  const steps = (stepRows ?? []) as Step[];
  result.steps = steps.length;
  if (steps.length === 0) return result;

  // 3. Each admin, by their pacing, gets the steps not yet sent to them.
  const [{ data: members }, { data: prefs }, { data: emailed }, { data: sends }, { data: org }] = await Promise.all([
    admin.from('organization_members').select('user_id').eq('organization_id', orgId).eq('role', 'admin'),
    admin.from('interview_step_email_prefs').select('user_id, pacing').eq('organization_id', orgId),
    admin.from('interview_step_emailed').select('user_id, kit').eq('organization_id', orgId),
    admin.from('interview_step_emails').select('user_id, sent_at').eq('organization_id', orgId).order('sent_at', { ascending: false }),
    admin.from('organizations').select('name').eq('id', orgId).maybeSingle(),
  ]);
  const pacingOf = new Map<string, string>((prefs ?? []).map((p: { user_id: string; pacing: string }) => [p.user_id, p.pacing]));
  const sentKits = new Set<string>((emailed ?? []).map((r: { user_id: string; kit: string }) => `${r.user_id}|${r.kit}`));
  const lastSent = new Map<string, number>();
  for (const s of (sends ?? []) as { user_id: string; sent_at: string }[]) if (!lastSent.has(s.user_id)) lastSent.set(s.user_id, new Date(s.sent_at).getTime());
  const orgName = (org?.name as string | undefined) ?? 'your organization';
  const sendingOff = Deno.env.get('INTERVIEW_STEP_EMAILS_DISABLED') === '1';

  for (const m of (members ?? []) as { user_id: string }[]) {
    const pacing = pacingOf.get(m.user_id) ?? 'immediate';
    const fresh = steps.filter(s => !sentKits.has(`${m.user_id}|${s.kit}`));
    const last = lastSent.get(m.user_id);
    const due = pacing !== 'off' && (last === undefined || Date.now() - last >= PACING_MS[pacing]);
    const plan: OrgResult['plans'][number] = { user_id: m.user_id, pacing, due, kits: fresh.map(s => s.kit) };
    result.plans.push(plan);
    if (!due || fresh.length === 0) continue;
    const { data: user } = await admin.auth.admin.getUserById(m.user_id);
    const to = user?.user?.email;
    if (dryRun) { plan.email = to ?? undefined; continue; }
    if (!to) { plan.error = 'no_email'; continue; }
    if (sendingOff) { plan.error = 'disabled'; continue; }
    const email = composeEmail(orgName, fresh, Deno.env.get('APP_URL') ?? 'https://app.platovue.com');
    const idempotencyKey = `interview-steps-${await hashKey(`${orgId}|${m.user_id}|${fresh.map(s => s.kit).sort().join('|')}`)}`;
    const sent = await sendEmail(to, email, idempotencyKey);
    if (sent.error) { plan.error = sent.error; continue; }
    const { data: logged, error: logError } = await admin.from('interview_step_emails')
      .insert({ organization_id: orgId, user_id: m.user_id, kits: fresh.map(s => s.kit), resend_id: sent.id })
      .select('id').single();
    if (logError || !logged) { plan.error = 'log_failed'; continue; }
    await admin.from('interview_step_emailed').upsert(
      fresh.map(s => ({ organization_id: orgId, user_id: m.user_id, kit: s.kit, email_id: logged.id })),
      { onConflict: 'organization_id,user_id,kit' },
    );
    plan.sent = true;
  }
  return result;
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
  const only = typeof body?.organization_id === 'string' && UUID.test(body.organization_id) ? body.organization_id : null;
  const deadline = Date.now() + BUDGET_MS;

  let orgIds: string[];
  if (only) orgIds = [only];
  else {
    const { data, error } = await admin.from('gh_integrations').select('organization_id').eq('sync_enabled', true);
    if (error) return json({ error: 'orgs_failed' }, 500);
    orgIds = (data ?? []).map((r: { organization_id: string }) => r.organization_id);
  }

  const results: OrgResult[] = [];
  for (const orgId of orgIds) {
    if (Date.now() >= deadline) break;
    try {
      const r = await runOrg(admin, orgId, dryRun, deadline);
      results.push(r);
      console.log(`[interview-steps-notify] org=${orgId} folded=${r.folded} caught_up=${r.caught_up} steps=${r.steps} sent=${r.plans.filter(p => p.sent).length}${dryRun ? ' dry_run' : ''}`);
    } catch (err) {
      console.error(`[interview-steps-notify] org=${orgId} failed: ${(err as Error).message}`);
      results.push({ organization_id: orgId, folded: 0, caught_up: false, steps: 0, plans: [{ user_id: '', pacing: '', due: false, kits: [], error: (err as Error).message }] });
    }
  }
  return json({ dry_run: dryRun, resend_configured: !!Deno.env.get('RESEND_API_KEY'), results });
});
