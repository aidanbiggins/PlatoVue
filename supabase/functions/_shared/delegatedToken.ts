/**
 * Is this access token a connected app's (an OAuth token Supabase issued to,
 * say, Claude) rather than the app's own sign-in? A connected app's token
 * carries a `client_id` claim. Migration 119 limits such tokens in the
 * database; every Edge Function that acts for a signed-in user refuses them
 * outright, since none of them is something a connection may do (decrypt AI
 * keys, reveal candidate names, sync, clear data, call a model).
 *
 * Read only after the token has been verified (auth.getUser): this decodes
 * the payload, it does not check the signature.
 */
export function isDelegatedToken(jwt: string | null | undefined): boolean {
  if (!jwt) return false;
  const part = jwt.replace(/^Bearer\s+/i, '').trim().split('.')[1];
  if (!part) return false;
  try {
    const b64 = part.replace(/-/g, '+').replace(/_/g, '/');
    const padded = b64 + '='.repeat((4 - (b64.length % 4)) % 4);
    const payload = JSON.parse(atob(padded));
    return typeof payload?.client_id === 'string' && payload.client_id.trim() !== '';
  } catch {
    return false;
  }
}
