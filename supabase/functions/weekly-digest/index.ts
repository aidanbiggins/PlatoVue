// weekly-digest
//
// Sends the Monday email (plan item 3, slice 5): each member's draft, which
// the weekly builder stored in weekly_digests (migration 136) for the week
// it reports on (week_start = that week's Monday, lastCompleteWeek), goes
// out from 07:00 on the following Monday in the organization's timezone.
// And the off link in every email.
//
//   POST /functions/v1/weekly-digest
//     header x-gh-cron-secret: <GH_CRON_SECRET>   (pg_cron 'weekly-digest-send', hourly), or
//     Authorization: Bearer <a super admin's JWT>
//     body {} | { dry_run: true }                  the send sweep (a dry run also lists, per user id,
//                                                  the field paths of any draft it would refuse)
//        | { test_to_self: true, organization_id: uuid, user_id?: uuid }
//
//   GET or POST /functions/v1/weekly-digest?unsubscribe=<token>
//     No sign-in: the token is signed (compose.ts). Turns the member's
//     weekly_digest_prefs.enabled off and answers with a plain page. The
//     List-Unsubscribe header points here too, so a mail app's one-click
//     unsubscribe (a POST with "List-Unsubscribe=One-Click") works.
//
// The sweep, for each draft (status 'draft') reporting on last week, once
// this Monday 07:00 has passed: skipped if the organization is gone, the person is no longer a
// member, or they turned the email off since the draft was built; otherwise
// the row is claimed (draft -> sending, a conditional update, so only one
// call ever sends it), sent through Resend with Idempotency-Key
// org:user:week, then marked sent (resend_id, sent_at) or failed (an error
// code only, never the provider's text). A busy or failing provider (429,
// 5xx) puts the row back to draft for the next hour.
//
// Off until DIGEST_EMAILS_ENABLED=1: until then every sweep is a dry run.
// When on, DIGEST_ALLOWLIST (comma-separated user ids; unset = everyone)
// limits who is sent to; anyone else's draft is left untouched. dry_run
// answers with counts and user ids only and writes nothing. DIGEST_FIRST_WEEK
// (a Monday, YYYY-MM-DD) holds every draft reporting on an earlier week, so
// sends can be switched on ahead of the first Monday. Without
// DIGEST_UNSUB_SECRET nothing is sent: an email must carry a working off link.
//
// test_to_self (a super admin's JWT only; the scheduled secret is refused)
// renders one member's draft for last week (the caller's own unless user_id
// names another), or a made-up sample when there is none, and sends it to
// the CALLER's own address. It records nothing, and its off link is the
// caller's own. Not gated on DIGEST_EMAILS_ENABLED (the owner checks the
// wording before switching sends on).
//
// Logs carry counts, never addresses. Deploy with --no-verify-jwt.

import { serve } from 'https://deno.land/std@0.177.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { buildCorsHeaders } from '../_shared/cors.ts';
import { isDelegatedToken } from '../_shared/delegatedToken.ts';
import {
  BAD_LINK_PAGE,
  composeWeeklyDigest,
  digestContentProblems,
  parseAllowlist,
  parseFirstWeek,
  readDigestContent,
  reportWeekStart,
  safeTimezone,
  sampleDigestContent,
  sendDue,
  UNSUBSCRIBE_FAILED_PAGE,
  UNSUBSCRIBED_PAGE,
  unsubscribeToken,
  unsubscribeUrl,
  verifyUnsubscribeToken,
  type DigestContent,
  type DigestEmail,
} from './compose.ts';

const ALLOW_HEADERS = 'authorization, x-client-info, apikey, content-type, x-gh-cron-secret';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const FROM = 'PlatoVue <no-reply@platovue.com>';
/** Resend's default limit is 2 requests a second. */
const SEND_SPACING_MS = 500;
/** Stop claiming new rows well inside the function's wall clock; the rest go next hour. */
const SWEEP_BUDGET_MS = 100_000;
const MAX_DRAFTS = 500;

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

async function sendEmail(to: string, email: DigestEmail, idempotencyKey: string): Promise<{ id: string | null; error: string | null; retry: boolean }> {
  const key = Deno.env.get('RESEND_API_KEY');
  if (!key) return { id: null, error: 'no_resend_key', retry: true };
  let res: Response;
  try {
    res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', 'Idempotency-Key': idempotencyKey },
      body: JSON.stringify({ from: FROM, to: [to], subject: email.subject, text: email.text, html: email.html, headers: email.headers }),
    });
  } catch (err) {
    return { id: null, error: `send_threw_${(err as Error).name}`, retry: true };
  }
  if (!res.ok) return { id: null, error: `resend_${res.status}`, retry: res.status === 429 || res.status >= 500 };
  const body = await res.json().catch(() => ({}));
  return { id: typeof body?.id === 'string' ? body.id : null, error: null, retry: false };
}

const plain = (text: string, status: number) =>
  new Response(`${text}\n`, { status, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' } });

/** The off link: no sign-in, the signed token says whose setting it is. Same answer however often it is used. */
async function handleUnsubscribe(req: Request, token: string | null): Promise<Response> {
  if (req.method !== 'GET' && req.method !== 'POST') return plain(BAD_LINK_PAGE, 405);
  const secret = Deno.env.get('DIGEST_UNSUB_SECRET') ?? '';
  const url = Deno.env.get('SUPABASE_URL');
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!secret || !url || !serviceKey) return plain(UNSUBSCRIBE_FAILED_PAGE, 503);
  const who = await verifyUnsubscribeToken(secret, token);
  if (!who) return plain(BAD_LINK_PAGE, 400);
  const admin: Admin = createClient(url, serviceKey, { auth: { persistSession: false } });
  const { error } = await admin.from('weekly_digest_prefs').upsert(
    { user_id: who.userId, organization_id: who.organizationId, enabled: false, updated_at: new Date().toISOString() },
    { onConflict: 'user_id,organization_id' },
  );
  if (error) {
    console.log(`[weekly-digest] unsubscribe save_failed code=${String(error.code ?? 'unknown')}`);
    return plain(UNSUBSCRIBE_FAILED_PAGE, 500);
  }
  const { data: org } = await admin.from('organizations').select('name').eq('id', who.organizationId).maybeSingle();
  console.log('[weekly-digest] unsubscribe ok');
  return plain(UNSUBSCRIBED_PAGE(typeof org?.name === 'string' ? org.name : ''), 200);
}

interface DraftRow { organization_id: string; user_id: string; week_start: string; content: unknown }
interface OrgFacts { name: string; deleted: boolean; timezone: string }

serve(async (req: Request) => {
  // The off link comes first: a mail app's one-click POST has no Origin, no
  // JSON body and no sign-in.
  const requestUrl = new URL(req.url);
  if (requestUrl.searchParams.has('unsubscribe')) return handleUnsubscribe(req, requestUrl.searchParams.get('unsubscribe'));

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
  const enabled = Deno.env.get('DIGEST_EMAILS_ENABLED') === '1';
  const dryRun = body?.dry_run === true || !enabled;
  const allowlist = parseAllowlist(Deno.env.get('DIGEST_ALLOWLIST'));
  const firstWeek = parseFirstWeek(Deno.env.get('DIGEST_FIRST_WEEK'));
  const secret = Deno.env.get('DIGEST_UNSUB_SECRET') ?? '';
  const appUrl = Deno.env.get('APP_URL') ?? 'https://app.platovue.com';
  const now = new Date();

  async function orgFacts(organizationId: string): Promise<OrgFacts | null> {
    const { data: org, error } = await admin.from('organizations').select('id, name, deleted_at').eq('id', organizationId).maybeSingle();
    if (error) return null;
    if (!org) return { name: '', deleted: true, timezone: 'UTC' };
    // A failed settings read is not "no timezone": guessing UTC could send at the wrong hour.
    const { data: settings, error: settingsError } = await admin.from('organization_settings').select('config').eq('organization_id', organizationId).maybeSingle();
    if (settingsError) return null;
    return { name: typeof org.name === 'string' ? org.name : '', deleted: !!org.deleted_at, timezone: safeTimezone(settings?.config?.timezone) };
  }

  async function render(content: DigestContent, workspace: string, userId: string, organizationId: string): Promise<DigestEmail> {
    const token = await unsubscribeToken(secret, userId, organizationId);
    return composeWeeklyDigest(content, { workspace, appUrl, unsubscribeUrl: unsubscribeUrl(url!, token) });
  }

  // A super admin's preview: to their own address only, nothing recorded.
  if (body?.test_to_self === true) {
    if (scheduled || !caller) return json({ error: 'forbidden' }, 403);
    if (!caller.email) return json({ error: 'no_caller_email' }, 400);
    if (!secret) return json({ error: 'no_unsub_secret' }, 500);
    const organizationId = typeof body?.organization_id === 'string' && UUID.test(body.organization_id) ? body.organization_id : null;
    if (!organizationId) return json({ error: 'organization_id_required' }, 400);
    const memberId = typeof body?.user_id === 'string' && UUID.test(body.user_id) ? body.user_id : caller.id;
    const org = await orgFacts(organizationId);
    if (!org) return json({ error: 'org_failed' }, 500);
    const weekStart = reportWeekStart(now, org.timezone);
    const { data: draft } = await admin.from('weekly_digests').select('content')
      .eq('organization_id', organizationId).eq('user_id', memberId).eq('week_start', weekStart).maybeSingle();
    let content: DigestContent = sampleDigestContent(weekStart, appUrl);
    let sample = true;
    if (draft?.content) {
      if (digestContentProblems(draft.content, weekStart, appUrl).length > 0) return json({ error: 'content_refused' }, 422);
      content = readDigestContent(draft.content, weekStart, appUrl)!;
      sample = false;
    }
    // The off link in a preview is the caller's own, never the member's.
    const email = await render(content, org.name, caller.id, organizationId);
    const sent = await sendEmail(caller.email, email, `weekly-digest-test-${crypto.randomUUID()}`);
    console.log(`[weekly-digest] test_to_self sample=${sample} ok=${!!sent.id}`);
    if (!sent.id) return json({ ok: false, error: sent.error ?? 'send_failed' }, 502);
    return json({ ok: true, sent_to: 'self', sample });
  }

  // The send sweep.
  if (!dryRun && !secret) {
    console.log('[weekly-digest] no DIGEST_UNSUB_SECRET: nothing sent');
    return json({ error: 'no_unsub_secret' }, 500);
  }
  if (firstWeek === 'invalid') {
    console.log('[weekly-digest] DIGEST_FIRST_WEEK is not a Monday: nothing sent');
    return json({ error: 'bad_first_week' }, 500);
  }
  // Drafts reporting on a week that began in the last 15 days by UTC date (last
  // week's Monday is up to 13 days back on a Sunday); each organization's own
  // week is checked below.
  const since = new Date(now.getTime() - 15 * 86_400_000).toISOString().slice(0, 10);
  const { data: drafts, error: draftsError } = await admin.from('weekly_digests')
    .select('organization_id, user_id, week_start, content').eq('status', 'draft').gte('week_start', since).order('week_start', { ascending: false }).limit(MAX_DRAFTS);
  if (draftsError) return json({ error: 'drafts_failed' }, 500);

  const started = Date.now();
  const counts: Record<string, number> = {};
  const userIds: Record<string, string[]> = {};
  // Field paths only (no values), so a dry run shows a draft built to another shape.
  const contentProblems: Record<string, string[]> = {};
  const note = (result: string, userId: string) => {
    counts[result] = (counts[result] ?? 0) + 1;
    (userIds[result] ??= []).push(userId);
  };
  const keyOf = (d: DraftRow) => ({ organization_id: d.organization_id, user_id: d.user_id, week_start: d.week_start });

  /** A conditional write on a row still in draft; nothing in a dry run. */
  async function skip(d: DraftRow, reason: string) {
    note(dryRun ? `would_skip_${reason}` : `skipped_${reason}`, d.user_id);
    if (dryRun) return;
    const k = keyOf(d);
    // Never sent, so it holds the streak (the draft's count) but carries no
    // actions: next week must not check actions this member never received.
    await admin.from('weekly_digests').update({ status: 'skipped', skip_reason: reason, sent_action_ids: [] })
      .eq('organization_id', k.organization_id).eq('user_id', k.user_id).eq('week_start', k.week_start).eq('status', 'draft');
  }

  const orgCache = new Map<string, OrgFacts | null>();
  let sentSoFar = 0;
  for (const d of (drafts ?? []) as DraftRow[]) {
    if (!orgCache.has(d.organization_id)) orgCache.set(d.organization_id, await orgFacts(d.organization_id));
    const org = orgCache.get(d.organization_id)!;
    if (!org) { note('org_failed', d.user_id); continue; }
    const due = sendDue(d.week_start, now, org.timezone);
    if (due !== 'due') { note(due, d.user_id); continue; }
    if (firstWeek && d.week_start < firstWeek) { note('before_first_week', d.user_id); continue; }
    // While sends are limited to a list, everyone else's draft stays as it is.
    if (allowlist && !allowlist.has(d.user_id.toLowerCase())) { note('not_allowlisted', d.user_id); continue; }
    if (!dryRun && Date.now() - started > SWEEP_BUDGET_MS) { note('next_run', d.user_id); continue; }
    if (org.deleted) { await skip(d, 'org_gone'); continue; }
    const { data: member, error: memberError } = await admin.from('organization_members').select('user_id')
      .eq('organization_id', d.organization_id).eq('user_id', d.user_id).maybeSingle();
    if (memberError) { note('member_failed', d.user_id); continue; }
    if (!member) { await skip(d, 'not_member'); continue; }
    const { data: pref, error: prefError } = await admin.from('weekly_digest_prefs').select('enabled')
      .eq('user_id', d.user_id).eq('organization_id', d.organization_id).maybeSingle();
    if (prefError) { note('prefs_failed', d.user_id); continue; }
    if (pref && pref.enabled === false) { await skip(d, 'unsubscribed'); continue; }
    const problems = digestContentProblems(d.content, d.week_start, appUrl);
    if (problems.length > 0) {
      note(dryRun ? 'would_refuse_content' : 'content_refused', d.user_id);
      contentProblems[d.user_id] = problems;
      if (!dryRun) {
        await admin.from('weekly_digests').update({ status: 'failed', error: 'content_refused' })
          .eq('organization_id', d.organization_id).eq('user_id', d.user_id).eq('week_start', d.week_start).eq('status', 'draft');
      }
      continue;
    }
    const { data: person } = await admin.auth.admin.getUserById(d.user_id);
    const to = typeof person?.user?.email === 'string' ? person.user.email : null;
    if (!to) { await skip(d, 'no_email'); continue; }
    if (dryRun) { note('would_send', d.user_id); continue; }

    // Claim: only the call whose update moved the row out of draft sends it.
    const { data: claimed, error: claimError } = await admin.from('weekly_digests')
      .update({ status: 'sending' })
      .eq('organization_id', d.organization_id).eq('user_id', d.user_id).eq('week_start', d.week_start).eq('status', 'draft')
      .select('user_id');
    if (claimError) { note('claim_failed', d.user_id); continue; }
    if (!claimed || claimed.length === 0) { note('already_claimed', d.user_id); continue; }

    if (sentSoFar > 0) await new Promise(resolve => setTimeout(resolve, SEND_SPACING_MS));
    sentSoFar++;
    const email = await render(readDigestContent(d.content, d.week_start, appUrl)!, org.name, d.user_id, d.organization_id);
    const sent = await sendEmail(to, email, `${d.organization_id}:${d.user_id}:${d.week_start}`);
    const at = new Date().toISOString();
    const outcome = sent.id
      ? { status: 'sent', resend_id: sent.id, sent_at: at, error: null }
      : sent.retry
        ? { status: 'draft', error: sent.error }
        : { status: 'failed', error: sent.error ?? 'send_failed' };
    await admin.from('weekly_digests').update(outcome)
      .eq('organization_id', d.organization_id).eq('user_id', d.user_id).eq('week_start', d.week_start).eq('status', 'sending');
    note(sent.id ? 'sent' : sent.retry ? 'retry_next_run' : 'failed', d.user_id);
  }

  console.log(`[weekly-digest] enabled=${enabled} dry_run=${dryRun} allowlist=${allowlist ? allowlist.size : 'none'} ${JSON.stringify(counts)}`);
  return json({ enabled, dry_run: dryRun, counts, ...(dryRun ? { user_ids: userIds, content_problems: contentProblems } : {}) });
});
