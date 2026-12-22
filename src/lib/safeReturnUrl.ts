/**
 * Where sign-in may send a person afterwards: only a path on this site.
 *
 * A returnUrl rides through /login and /onboarding (and an emailed sign-in
 * link), so a crafted one must never send anyone off the site. Only a path
 * that starts with exactly one "/" is kept; anything else (a scheme, "//host",
 * a backslash, which browsers read as "/", whitespace or a control character,
 * or a bare word) is refused and sign-in goes to "/" instead.
 */

// A fixed origin: the check is "does this resolve on the same site", whatever site that is.
const BASE = 'https://returnurl.invalid';

export function safeReturnUrl(raw: string | null | undefined): string {
  if (typeof raw !== 'string' || raw.length === 0) return '/';
  if (raw[0] !== '/' || raw[1] === '/') return '/';
  // eslint-disable-next-line no-control-regex
  if (/[\\\s\u0000-\u001f\u007f]/.test(raw)) return '/';
  try {
    if (new URL(raw, BASE).origin !== BASE) return '/';
  } catch {
    return '/';
  }
  return raw;
}
