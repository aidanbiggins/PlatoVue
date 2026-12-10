// inbound-mail-forward/forward.ts: only Resend-signed calls pass, only
// platovue.com mail is forwarded, and the forwarded copy escapes what it adds.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const crypto = require('node:crypto');
const ts = require('typescript');

const source = fs.readFileSync(path.join(__dirname, '../supabase/functions/inbound-mail-forward/forward.ts'), 'utf8');
const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
const mod = { exports: {} };
vm.runInNewContext(js, { module: mod, exports: mod.exports, crypto: crypto.webcrypto, atob, btoa, TextEncoder, Uint8Array, String, Number, Math, Set });
const { verifySvixSignature, ourRecipients, composeForward } = mod.exports;

const secretBytes = crypto.randomBytes(24);
const secret = `whsec_${secretBytes.toString('base64')}`;
const sign = (id, ts, body) => `v1,${crypto.createHmac('sha256', secretBytes).update(`${id}.${ts}.${body}`).digest('base64')}`;

test('a correctly signed, fresh webhook passes', async () => {
  const body = '{"type":"email.received"}';
  assert.equal(await verifySvixSignature(secret, { id: 'msg_1', timestamp: '1000', signature: `v1,bogus ${sign('msg_1', '1000', body)}` }, body, 1100), true);
});

test('a wrong signature, a changed body, a stale timestamp or a missing header fails', async () => {
  const body = '{"type":"email.received"}';
  const good = sign('msg_1', '1000', body);
  assert.equal(await verifySvixSignature(secret, { id: 'msg_1', timestamp: '1000', signature: good }, body + ' ', 1100), false);
  assert.equal(await verifySvixSignature(secret, { id: 'msg_2', timestamp: '1000', signature: good }, body, 1100), false);
  assert.equal(await verifySvixSignature(secret, { id: 'msg_1', timestamp: '1000', signature: good }, body, 1000 + 301), false);
  assert.equal(await verifySvixSignature(secret, { id: 'msg_1', timestamp: '1000', signature: null }, body, 1100), false);
  assert.equal(await verifySvixSignature('', { id: 'msg_1', timestamp: '1000', signature: good }, body, 1100), false);
});

test('only platovue.com recipients count, from to and cc, de-duplicated', () => {
  assert.deepEqual([...ourRecipients(['Hello <HELLO@platovue.com>', 'x@queuel.io'], ['hello@platovue.com'], 'platovue.com')], ['hello@platovue.com']);
  assert.deepEqual([...ourRecipients(['someone@queuel.io'], undefined, 'platovue.com')], []);
  assert.deepEqual([...ourRecipients('a@notplatovue.com', null, 'platovue.com')], []);
});

test('the forward keeps the subject on one line, names sender and address, and escapes its own banner', () => {
  const f = composeForward({ from: 'Partners <p@greenhouse.io>', to: ['hello@platovue.com'], subject: 'Hi\r\nBcc: x', text: 'Body', html: null, attachments: ['a<b>.pdf'] });
  assert.equal(f.subject, 'Hi Bcc: x');
  assert.match(f.text, /^Sent to hello@platovue\.com by Partners <p@greenhouse\.io>/);
  assert.match(f.text, /Attachments not carried over: a<b>\.pdf/);
  assert.match(f.html, /Partners &lt;p@greenhouse\.io&gt;/);
  assert.match(f.html, /a&lt;b&gt;\.pdf/);
  assert.equal(composeForward({ from: 'x', to: ['hello@platovue.com'], subject: '', text: null, html: null, attachments: [] }).subject, '(no subject)');
});

test('a body that could not be read is said out loud, not forwarded blank', () => {
  const f = composeForward({ from: 'p@greenhouse.io', to: ['hello@platovue.com'], subject: 'Sign', text: null, html: null, attachments: [], bodyError: 'Resend answered 401' });
  assert.match(f.text, /The message body could not be read \(Resend answered 401\)\. Open the original in Resend/);
  assert.doesNotMatch(f.text, /no plain-text part/);
  assert.match(f.html, /<strong>The message body could not be read \(Resend answered 401\)/);
  assert.doesNotMatch(composeForward({ from: 'x', to: ['hello@platovue.com'], subject: 's', text: 'Body', html: null, attachments: [] }).text, /could not be read/);
});
