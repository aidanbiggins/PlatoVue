/**
 * isDelegatedToken: a connected app's OAuth token (a client_id claim) is told
 * apart from the app's own sign-in token. Run with
 * `deno test supabase/functions/_shared/__tests__/delegatedToken.test.ts`.
 */
import assert from 'node:assert/strict';
import { isDelegatedToken } from '../delegatedToken.ts';

const b64url = (o: object) => btoa(JSON.stringify(o)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const token = (claims: object) => `${b64url({ alg: 'ES256' })}.${b64url(claims)}.sig`;

Deno.test('a token with a client_id claim is a connected app, with or without Bearer', () => {
  const t = token({ sub: 'u1', role: 'authenticated', client_id: 'claude-ai' });
  assert.equal(isDelegatedToken(t), true);
  assert.equal(isDelegatedToken(`Bearer ${t}`), true);
});

Deno.test('the app sign-in, a blank client_id, or anything unreadable is not', () => {
  assert.equal(isDelegatedToken(token({ sub: 'u1', role: 'authenticated', session_id: 's' })), false);
  assert.equal(isDelegatedToken(token({ sub: 'u1', client_id: '  ' })), false);
  assert.equal(isDelegatedToken('not-a-jwt'), false);
  assert.equal(isDelegatedToken('a.%%%.c'), false);
  assert.equal(isDelegatedToken(''), false);
  assert.equal(isDelegatedToken(null), false);
});
