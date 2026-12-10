// Deno test suite for the shared Greenhouse helpers.
//
// Run with:
//   deno test --allow-env supabase/functions/_shared/__tests__/greenhouse.test.ts
//
// Covers: pagination Link parsing, HMAC-SHA256 webhook signature verify
// (positive, negative, timing-safe behavior), fingerprint determinism and
// the vault round-trip. The read-only guard on Harvest requests (GET only,
// host and path asserted) lives with the v3 client and its suite
// (src/lib/__tests__/greenhouseV3.test.ts).

import {
  mapStageName,
  parseNextLink,
  verifyWebhookSignature,
  fingerprintTenant,
  encryptForVault,
  decryptFromVault,
} from '../greenhouse.ts';

// ---- parseNextLink ----------------------------------------------------------

Deno.test('parseNextLink returns null on empty/undefined header', () => {
  if (parseNextLink(undefined) !== null) throw new Error('undefined → null');
  if (parseNextLink('') !== null) throw new Error('empty → null');
});

Deno.test('parseNextLink extracts rel="next" target', () => {
  const header =
    '<https://harvest.greenhouse.io/v1/candidates?page=2&per_page=500>; rel="next", ' +
    '<https://harvest.greenhouse.io/v1/candidates?page=43&per_page=500>; rel="last"';
  const got = parseNextLink(header);
  const want = 'https://harvest.greenhouse.io/v1/candidates?page=2&per_page=500';
  if (got !== want) throw new Error(`got ${got}, want ${want}`);
});

Deno.test('parseNextLink returns null when only rel="last" present (exhausted)', () => {
  const header =
    '<https://harvest.greenhouse.io/v1/candidates?page=43>; rel="last", ' +
    '<https://harvest.greenhouse.io/v1/candidates?page=1>; rel="first"';
  if (parseNextLink(header) !== null) throw new Error('expected null');
});

Deno.test('parseNextLink handles unquoted rel attribute', () => {
  const header = '<https://example.com/p?page=2>; rel=next';
  if (parseNextLink(header) !== 'https://example.com/p?page=2') throw new Error('unquoted rel failed');
});

// ---- verifyWebhookSignature ------------------------------------------------

async function sign(body: string, secret: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const buf = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(body));
  const bytes = new Uint8Array(buf);
  let hex = '';
  for (let i = 0; i < bytes.length; i++) hex += bytes[i].toString(16).padStart(2, '0');
  return `sha256 ${hex}`;
}

Deno.test('verifyWebhookSignature accepts a valid signature', async () => {
  const body = '{"action":"candidate_stage_change","payload":{}}';
  const secret = 'whsec_test';
  const sig = await sign(body, secret);
  if (!(await verifyWebhookSignature(body, sig, secret))) {
    throw new Error('valid signature was rejected');
  }
});

Deno.test('verifyWebhookSignature rejects a body that has been tampered', async () => {
  const body = '{"action":"candidate_stage_change","payload":{}}';
  const tampered = '{"action":"candidate_stage_change","payload":{"injected":true}}';
  const sig = await sign(body, 'whsec_test');
  if (await verifyWebhookSignature(tampered, sig, 'whsec_test')) {
    throw new Error('tampered body should not verify');
  }
});

Deno.test('verifyWebhookSignature rejects on wrong secret', async () => {
  const body = '{}';
  const sig = await sign(body, 'whsec_a');
  if (await verifyWebhookSignature(body, sig, 'whsec_b')) {
    throw new Error('mismatched secret should not verify');
  }
});

Deno.test('verifyWebhookSignature rejects missing or malformed header', async () => {
  const body = '{}';
  const secret = 'whsec_test';
  if (await verifyWebhookSignature(body, null, secret)) throw new Error('null header should fail');
  if (await verifyWebhookSignature(body, '', secret)) throw new Error('empty header should fail');
  if (await verifyWebhookSignature(body, 'sha256', secret)) throw new Error('missing hex should fail');
  if (await verifyWebhookSignature(body, 'md5 abc', secret)) throw new Error('wrong algo should fail');
});

// ---- fingerprintTenant -----------------------------------------------------

Deno.test('fingerprintTenant is deterministic regardless of key order', async () => {
  const a = await fingerprintTenant({ b: 2, a: 1, c: [3, 2, 1] });
  const b = await fingerprintTenant({ c: [3, 2, 1], a: 1, b: 2 });
  if (a !== b) throw new Error('same content, different key order → same hash expected');
});

Deno.test('fingerprintTenant changes when content changes', async () => {
  const a = await fingerprintTenant({ stages: [{ id: 1, name: 'Applied' }] });
  const b = await fingerprintTenant({ stages: [{ id: 1, name: 'Applied' }, { id: 2, name: 'Screen' }] });
  if (a === b) throw new Error('content drift should change hash');
});

Deno.test('fingerprintTenant preserves array order', async () => {
  // Stage taxonomy order matters — funnel direction. We must NOT sort arrays.
  const a = await fingerprintTenant({ stages: [{ id: 1 }, { id: 2 }] });
  const b = await fingerprintTenant({ stages: [{ id: 2 }, { id: 1 }] });
  if (a === b) throw new Error('array order should affect hash');
});

// ---- encrypt / decrypt round-trip ------------------------------------------

Deno.test('encrypt/decrypt round-trip with a master key', async () => {
  // Provide a deterministic 32-byte master key for the test process.
  const key = new Uint8Array(32);
  for (let i = 0; i < 32; i++) key[i] = i + 1;
  let bin = '';
  for (let i = 0; i < key.length; i++) bin += String.fromCharCode(key[i]);
  Deno.env.set('AI_VAULT_MASTER_KEY', btoa(bin));

  const plaintext = 'ghs_REDACTED_aBcDeFgH1234567890';
  const blob = await encryptForVault(plaintext);
  if (!blob.ciphertext || !blob.iv || blob.version !== 1) {
    throw new Error('encrypted blob shape wrong');
  }
  const decrypted = await decryptFromVault(blob);
  if (decrypted !== plaintext) {
    throw new Error(`round-trip mismatch: ${decrypted} !== ${plaintext}`);
  }
});

Deno.test('encrypt produces different ciphertext each call (random IV)', async () => {
  const key = new Uint8Array(32);
  for (let i = 0; i < 32; i++) key[i] = i + 1;
  let bin = '';
  for (let i = 0; i < key.length; i++) bin += String.fromCharCode(key[i]);
  Deno.env.set('AI_VAULT_MASTER_KEY', btoa(bin));

  const a = await encryptForVault('hello');
  const b = await encryptForVault('hello');
  if (a.iv === b.iv) throw new Error('IVs must be random per call');
  if (a.ciphertext === b.ciphertext) throw new Error('ciphertexts must differ per call');
});

// ---- classifyApplicationOutcome: rejections, withdrawals, transfers ----
import { classifyApplicationOutcome } from '../greenhouse.ts';

Deno.test('classifyApplicationOutcome: a company rejection', () => {
  const o = classifyApplicationOutcome({ status: 'rejected', rejected_at: '2026-08-12T20:43:25Z', rejection_reason: { name: 'Lacking skill(s)', type: { name: 'We rejected them' } } });
  if (o.disposition !== 'Rejected' || !o.isRejected || o.isWithdrew || o.isTransferred) throw new Error(JSON.stringify(o));
  if (o.rejectedAt !== '2026-08-12T20:43:25Z' || o.withdrawnAt !== null || o.transferredAt !== null) throw new Error(JSON.stringify(o));
  if (o.rawStatus !== 'rejected: Lacking skill(s)') throw new Error(o.rawStatus ?? 'null');
});

Deno.test('classifyApplicationOutcome: the candidate withdrew', () => {
  const o = classifyApplicationOutcome({ status: 'rejected', rejected_at: '2026-08-12T20:43:25Z', rejection_reason: { name: 'Timing', type: { name: 'They rejected us' } } });
  if (o.disposition !== 'Withdrawn' || !o.isWithdrew || o.isRejected || o.isTransferred) throw new Error(JSON.stringify(o));
  if (o.withdrawnAt !== '2026-08-12T20:43:25Z' || o.rejectedAt !== null) throw new Error(JSON.stringify(o));
});

Deno.test('classifyApplicationOutcome: "On another job" is a transfer, not a rejection or a withdrawal', () => {
  for (const name of ['On another job', 'Hired on another job', 'Moved to another req', 'Transferred to another position']) {
    const o = classifyApplicationOutcome({ status: 'rejected', rejected_at: '2026-08-12T20:43:25Z', rejection_reason: { name, type: { name: 'We rejected them' } } });
    if (o.disposition !== 'Transferred' || !o.isTransferred || o.isRejected || o.isWithdrew) throw new Error(`${name}: ${JSON.stringify(o)}`);
    if (o.transferredAt !== '2026-08-12T20:43:25Z' || o.rejectedAt !== null || o.withdrawnAt !== null) throw new Error(`${name}: ${JSON.stringify(o)}`);
    // The ATS's own words are kept.
    if (o.rawStatus !== `rejected: ${name}` || o.rejectionReason !== name) throw new Error(o.rawStatus ?? 'null');
  }
  // A transfer labelled as candidate-side is still a transfer.
  const o = classifyApplicationOutcome({ status: 'rejected', rejected_at: '2026-08-12T20:43:25Z', rejection_reason: { name: 'On another job', type: { name: 'They rejected us' } } });
  if (o.disposition !== 'Transferred') throw new Error(JSON.stringify(o));
});

Deno.test('classifyApplicationOutcome: hired and active', () => {
  if (classifyApplicationOutcome({ status: 'hired' }).disposition !== 'Hired') throw new Error('hired');
  if (classifyApplicationOutcome({ status: 'active' }).disposition !== 'Active') throw new Error('active');
  const none = classifyApplicationOutcome({});
  if (none.disposition !== 'Active' || none.rawStatus !== null) throw new Error(JSON.stringify(none));
});

Deno.test('mapStageName: a hiring manager résumé review is the HM screen, like an HM conversation (owner decision 2026-10-05)', () => {
  if (mapStageName('Hiring Manager Review') !== 'HM_SCREEN') throw new Error('HM review should be HM_SCREEN');
  if (mapStageName('HM Resume Review') !== 'HM_SCREEN') throw new Error('HM resume review should be HM_SCREEN');
  if (mapStageName('Hiring Manager Interview') !== 'HM_SCREEN') throw new Error('HM interview should be HM_SCREEN');
  if (mapStageName('Hiring Manager Phone Screen') !== 'HM_SCREEN') throw new Error('HM phone screen should be HM_SCREEN');
});
