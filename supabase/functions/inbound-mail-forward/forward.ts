// Pure parts of inbound-mail-forward: the Resend (Svix) signature check and
// the forwarded message. No network, no environment.

/** Resend signs webhooks the Svix way: HMAC-SHA256 over "id.timestamp.body" with the whsec_ secret. */
export async function verifySvixSignature(
  secret: string,
  headers: { id: string | null; timestamp: string | null; signature: string | null },
  body: string,
  nowSeconds: number,
  toleranceSeconds = 300,
): Promise<boolean> {
  const { id, timestamp, signature } = headers;
  if (!secret || !id || !timestamp || !signature) return false;
  const ts = Number(timestamp);
  if (!Number.isFinite(ts) || Math.abs(nowSeconds - ts) > toleranceSeconds) return false;
  const raw = secret.startsWith('whsec_') ? secret.slice(6) : secret;
  let keyBytes: Uint8Array;
  try {
    keyBytes = Uint8Array.from(atob(raw), c => c.charCodeAt(0));
  } catch {
    return false;
  }
  const key = await crypto.subtle.importKey('raw', keyBytes, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${id}.${timestamp}.${body}`));
  const expected = btoa(String.fromCharCode(...new Uint8Array(mac)));
  return signature.split(' ').some(part => {
    const [version, value] = part.split(',');
    if (version !== 'v1' || !value || value.length !== expected.length) return false;
    let diff = 0;
    for (let i = 0; i < value.length; i++) diff |= value.charCodeAt(i) ^ expected.charCodeAt(i);
    return diff === 0;
  });
}

const addressOf = (value: string): string => (value.match(/<([^>]+)>/)?.[1] ?? value).trim().toLowerCase();

/** The platovue.com addresses a message was sent to (to and cc). */
export function ourRecipients(to: unknown, cc: unknown, domain: string): string[] {
  const list = [...(Array.isArray(to) ? to : [to]), ...(Array.isArray(cc) ? cc : [cc])]
    .filter((v): v is string => typeof v === 'string' && v.length > 0)
    .map(addressOf);
  return [...new Set(list.filter(a => a.endsWith(`@${domain}`)))];
}

const escapeHtml = (text: string) =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export interface Received {
  from: string;
  to: string[];
  subject: string;
  text: string | null;
  html: string | null;
  attachments: string[];
  /** Why the body could not be read (e.g. "Resend answered 401"); null when it was. */
  bodyError?: string | null;
}

/** The copy sent on: same subject, a one-line header naming sender and address, then the original body. */
export function composeForward(msg: Received): { subject: string; text: string; html: string } {
  const subject = (msg.subject || '(no subject)').replace(/[\r\n]+/g, ' ').slice(0, 250);
  const head = `Sent to ${msg.to.join(', ')} by ${msg.from}`;
  const files = msg.attachments.length ? `\nAttachments not carried over: ${msg.attachments.join(', ')} (open the original in Resend).` : '';
  // A body we could not read is said out loud, never forwarded as an empty message.
  const missing = msg.bodyError ? `\nThe message body could not be read (${msg.bodyError}). Open the original in Resend: Emails, Receiving.` : '';
  const text = `${head}${files}${missing}\n\n${msg.text ?? (missing ? '' : '(this message has no plain-text part)')}`;
  const banner = `<p style="margin:0 0 12px;padding:8px 12px;background:#f3f4f6;border-radius:6px;font:13px -apple-system,Segoe UI,sans-serif;color:#374151">${escapeHtml(head)}${files ? `<br>${escapeHtml(files.trim())}` : ''}${missing ? `<br><strong>${escapeHtml(missing.trim())}</strong>` : ''}</p>`;
  const html = msg.html ? `${banner}${msg.html}` : `${banner}<pre style="white-space:pre-wrap;font:14px -apple-system,Segoe UI,sans-serif">${escapeHtml(msg.text ?? '')}</pre>`;
  return { subject, text, html };
}
