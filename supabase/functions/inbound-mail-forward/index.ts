// inbound-mail-forward
//
// Mail sent to an @platovue.com address (hello@ and any other) lands in
// Resend (receiving is on for the domain; its MX points there) and Resend
// posts an `email.received` webhook here. This forwards the message to the
// owner's mailbox (MAIL_FORWARD_TO), with Reply going to the original sender.
//
//   POST /functions/v1/inbound-mail-forward   (Resend webhook, Svix-signed)
//
// Secrets: RESEND_API_KEY (sends the copy), RESEND_RECEIVING_API_KEY (reads
// the received body: Resend only lets a full-access key do that, so it is its
// own secret and the sending key stays send-only), RESEND_INBOUND_WEBHOOK_SECRET
// (the webhook's whsec_ signing secret), MAIL_FORWARD_TO. An unsigned or stale
// call is a 401. A body that cannot be read still forwards, saying so.
// Events for other domains on the same Resend account are acknowledged and
// ignored. Logs carry the Resend email id only, never addresses or content.
//
// Deploy with --no-verify-jwt (Resend signs; it sends no Supabase JWT).

import { serve } from 'https://deno.land/std@0.177.0/http/server.ts';
import { composeForward, ourRecipients, verifySvixSignature, type Received } from './forward.ts';

const DOMAIN = 'platovue.com';
const FROM = 'PlatoVue Inbox <inbox@platovue.com>';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

serve(async (req: Request) => {
  if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);
  const body = await req.text();
  const ok = await verifySvixSignature(
    Deno.env.get('RESEND_INBOUND_WEBHOOK_SECRET') ?? '',
    { id: req.headers.get('svix-id'), timestamp: req.headers.get('svix-timestamp'), signature: req.headers.get('svix-signature') },
    body,
    Math.floor(Date.now() / 1000),
  );
  if (!ok) return json({ error: 'unauthorized' }, 401);

  // deno-lint-ignore no-explicit-any
  let event: any;
  try { event = JSON.parse(body); } catch { return json({ error: 'bad_json' }, 400); }
  if (event?.type !== 'email.received') return json({ ignored: event?.type ?? 'unknown' });
  const data = event.data ?? {};
  const emailId: string | null = typeof data.email_id === 'string' ? data.email_id : null;
  const ours = ourRecipients(data.to, data.cc, DOMAIN);
  if (!emailId || ours.length === 0) return json({ ignored: 'not_our_domain' });

  const key = Deno.env.get('RESEND_API_KEY');
  const forwardTo = Deno.env.get('MAIL_FORWARD_TO');
  if (!key || !forwardTo) return json({ error: 'not_configured' }, 500);

  // The webhook carries headers only; the body comes from the receiving API.
  const readKey = Deno.env.get('RESEND_RECEIVING_API_KEY') || key;
  // deno-lint-ignore no-explicit-any
  let full: any = {};
  const got = await fetch(`https://api.resend.com/emails/receiving/${encodeURIComponent(emailId)}`, { headers: { Authorization: `Bearer ${readKey}` } });
  if (got.ok) full = await got.json().catch(() => ({}));
  else console.warn(`[inbound-mail-forward] email=${emailId} fetch_failed=${got.status}`);

  const from = String(full.from ?? data.from ?? 'unknown sender');
  const msg: Received = {
    from,
    to: ours,
    subject: String(full.subject ?? data.subject ?? ''),
    text: typeof full.text === 'string' ? full.text : null,
    html: typeof full.html === 'string' ? full.html : null,
    attachments: (Array.isArray(full.attachments) ? full.attachments : Array.isArray(data.attachments) ? data.attachments : [])
      // deno-lint-ignore no-explicit-any
      .map((a: any) => String(a?.filename ?? 'attachment')),
    bodyError: got.ok ? null : `Resend answered ${got.status}`,
  };
  const mail = composeForward(msg);
  const replyTo = from.match(/<([^>]+)>/)?.[1] ?? (from.includes('@') ? from : undefined);

  const sent = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', 'Idempotency-Key': `inbound-forward-${emailId}-${got.ok ? 'body' : 'nobody'}` },
    body: JSON.stringify({ from: FROM, to: [forwardTo], subject: mail.subject, text: mail.text, html: mail.html, ...(replyTo ? { reply_to: replyTo } : {}) }),
  });
  console.log(`[inbound-mail-forward] email=${emailId} forwarded=${sent.ok} status=${sent.status}`);
  // A failed send answers 502 so Resend retries the webhook; the idempotency key stops a double send,
  // and differs once the body is readable, so replaying a bodyless forward sends the full copy.
  return sent.ok ? json({ forwarded: true }) : json({ error: 'forward_failed' }, 502);
});
