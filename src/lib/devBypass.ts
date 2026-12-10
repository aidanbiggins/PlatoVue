/**
 * Dev Auth Bypass Utility
 *
 * Security: Dev bypass is ONLY allowed when BOTH conditions are met:
 * 1. Running on localhost (127.0.0.1 or localhost)
 * 2. REACT_APP_DEV_BYPASS_AUTH env variable is 'true'
 *
 * This prevents accidental or malicious bypass in production environments.
 */

/** Hostnames the bypass and the perf harness are allowed to run on. */
const LOCAL_HOSTNAMES = ['localhost', '127.0.0.1'];

function hostnameIsLocal(hostname: string): boolean {
  return LOCAL_HOSTNAMES.includes(hostname);
}

/**
 * The perf/mobile e2e harness serves a *production* build on localhost:3099 so
 * Playwright can measure the real bundle. That build needs the auth bypass, so
 * the tripwire below tolerates the bypass flag when REACT_APP_PERF_HARNESS is
 * ALSO set — and only then.
 *
 * The harness flag is itself refused on any non-local hostname, so a
 * mis-configured production environment (both flags set on a real domain) still
 * hits the tripwire and the bundle refuses to start.
 */
export function isPerfHarnessAllowed(): boolean {
  if (process.env.REACT_APP_PERF_HARNESS !== 'true') return false;
  if (typeof window === 'undefined' || !window.location) return false;
  return hostnameIsLocal(window.location.hostname);
}

// ═══════════════════════════════════════════════════════════════
// SECURITY TRIPWIRE: Hard-fail if bypass flag leaks into prod build.
// CRA inlines process.env at build time, so this becomes dead code
// in dev but a live throw in prod if the flag was accidentally set.
// The one exception is the local perf harness (see isPerfHarnessAllowed).
// ═══════════════════════════════════════════════════════════════
if (
  process.env.NODE_ENV === 'production' &&
  process.env.REACT_APP_DEV_BYPASS_AUTH === 'true' &&
  !isPerfHarnessAllowed()
) {
  throw new Error(
    '[SECURITY] REACT_APP_DEV_BYPASS_AUTH=true in a production build. ' +
    'Remove this variable from your production environment. ' +
    '(The local perf harness must set REACT_APP_PERF_HARNESS=true and run on localhost.)'
  );
}

const DEV_BYPASS_STORAGE_KEY = 'dev-auth-bypass';

/**
 * Check if the current hostname is localhost
 */
export function isLocalhost(): boolean {
  if (typeof window === 'undefined') return false;
  return hostnameIsLocal(window.location.hostname);
}

/**
 * Check if the dev bypass env flag is enabled
 */
export function isDevBypassEnvEnabled(): boolean {
  return process.env.REACT_APP_DEV_BYPASS_AUTH === 'true';
}

/**
 * Check if dev bypass is allowed (BOTH conditions must be true)
 */
export function isDevBypassAllowed(): boolean {
  return isLocalhost() && isDevBypassEnvEnabled();
}

/**
 * Get the stored dev bypass session, but ONLY if bypass is allowed
 * Returns null if bypass is not allowed or no session exists
 */
export function getDevBypassSession(): object | null {
  if (!isDevBypassAllowed()) {
    // Security: Clear any existing bypass data if we're not on localhost
    // This prevents bypass tokens from persisting to production
    if (typeof window !== 'undefined' && !isLocalhost()) {
      clearDevBypassSession();
    }
    return null;
  }

  try {
    const stored = localStorage.getItem(DEV_BYPASS_STORAGE_KEY);
    if (stored) {
      return JSON.parse(stored);
    }
  } catch {
    // Invalid JSON, clear it
    clearDevBypassSession();
  }
  return null;
}

/**
 * Set the dev bypass session, but ONLY if bypass is allowed
 * Returns true if successful, false if not allowed
 */
export function setDevBypassSession(session: object): boolean {
  if (!isDevBypassAllowed()) {
    console.warn('[DevBypass] Attempted to set bypass session but bypass is not allowed');
    return false;
  }

  try {
    localStorage.setItem(DEV_BYPASS_STORAGE_KEY, JSON.stringify(session));
    return true;
  } catch {
    return false;
  }
}

/**
 * Clear the dev bypass session
 */
export function clearDevBypassSession(): void {
  try {
    localStorage.removeItem(DEV_BYPASS_STORAGE_KEY);
  } catch {
    // Ignore errors
  }
}

/**
 * Create a mock dev bypass session
 */
export function createDevBypassSession(): object {
  return {
    access_token: 'dev-bypass-token',
    token_type: 'bearer',
    expires_in: 86400,
    expires_at: Math.floor(Date.now() / 1000) + 86400,
    user: {
      id: 'dev-admin-001',
      email: 'dev@localhost',
      role: 'admin',
      user_metadata: { name: 'Dev Admin' }
    }
  };
}

/**
 * Sanitize redirect URL to prevent open redirect attacks
 * Only allows relative paths starting with /
 */
function sanitizeRedirectUrl(url: string): string {
  if (!url) return '/';
  // Block absolute URLs, protocol-relative URLs, and special protocols
  if (
    url.startsWith('//') ||
    url.startsWith('http:') ||
    url.startsWith('https:') ||
    url.includes('://') ||
    // eslint-disable-next-line no-script-url
    url.startsWith('javascript:') ||
    url.startsWith('data:')
  ) {
    console.warn('[DevBypass] Blocked potentially malicious redirect URL:', url);
    return '/';
  }
  // Ensure it starts with /
  if (!url.startsWith('/')) {
    return '/' + url;
  }
  return url;
}

/**
 * Activate dev bypass - creates and stores session, then redirects
 * Returns true if successful, false if not allowed
 */
export function activateDevBypass(redirectUrl: string = '/'): boolean {
  if (!isDevBypassAllowed()) {
    console.warn('[DevBypass] Cannot activate - bypass not allowed');
    return false;
  }

  const session = createDevBypassSession();
  if (setDevBypassSession(session)) {
    const safeUrl = sanitizeRedirectUrl(redirectUrl);
    console.log('[DevBypass] Activated, redirecting to:', safeUrl);
    window.location.href = safeUrl;
    return true;
  }
  return false;
}
