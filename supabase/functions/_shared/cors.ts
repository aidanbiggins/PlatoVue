/**
 * Shared CORS helper for Supabase Edge Functions.
 *
 * Set ALLOWED_ORIGINS as a comma-separated list in Supabase secrets:
 *   supabase secrets set ALLOWED_ORIGINS="https://app.platovue.com,http://localhost:3000"
 *
 * Behavior:
 * - Origin in allowlist → reflect origin + Vary: Origin
 * - Origin NOT in allowlist (list configured) → denied (403, no CORS header)
 * - Dev mode (DENO_ENV !== 'production' or DEV_CORS=true) → allow localhost origins
 * - Production with no allowlist → denied (fail-closed). A missing env var
 *   is an operator error, not an excuse to open the door. Previously
 *   fell back to wildcard which was flagged in the project audit.
 * - Non-production with no allowlist → wildcard fallback for convenience
 *   during local testing, with a console.warn.
 */

const ALLOWED_ORIGINS: Set<string> = new Set(
  (Deno.env.get('ALLOWED_ORIGINS') || '')
    .split(',')
    .map((o: string) => o.trim())
    .filter(Boolean)
);

// Fail closed: dev conveniences (localhost origins, wildcard fallback) are
// on only when explicitly asked for, never because an env var is unset.
const isDevMode =
  Deno.env.get('DENO_ENV') === 'development' ||
  Deno.env.get('DEV_CORS') === 'true';

function isLocalhostOrigin(origin: string): boolean {
  try {
    const url = new URL(origin);
    return url.hostname === 'localhost' || url.hostname === '127.0.0.1';
  } catch {
    return false;
  }
}

export interface CorsResult {
  /** Headers to spread into every response */
  headers: Record<string, string>;
  /** Whether the origin is allowed. If false, return 403 immediately. */
  allowed: boolean;
}

/**
 * Build CORS headers for an incoming request.
 *
 * @param req The incoming Request
 * @param extraHeaders Function-specific headers (e.g. Access-Control-Allow-Headers)
 * @returns { headers, allowed }
 */
export function buildCorsHeaders(
  req: Request,
  extraHeaders: Record<string, string> = {}
): CorsResult {
  const origin = req.headers.get('origin') || '';

  // Case 1: Origin is in the explicit allowlist
  if (ALLOWED_ORIGINS.has(origin)) {
    return {
      allowed: true,
      headers: {
        'Access-Control-Allow-Origin': origin,
        'Access-Control-Allow-Methods': 'POST, OPTIONS',
        'Vary': 'Origin',
        ...extraHeaders,
      },
    };
  }

  // Case 2: Dev mode — allow localhost origins
  if (isDevMode && origin && isLocalhostOrigin(origin)) {
    return {
      allowed: true,
      headers: {
        'Access-Control-Allow-Origin': origin,
        'Access-Control-Allow-Methods': 'POST, OPTIONS',
        'Vary': 'Origin',
        ...extraHeaders,
      },
    };
  }

  // Case 3: No allowlist configured.
  //   - In production: fail closed. An unset ALLOWED_ORIGINS is an
  //     operator configuration error; silently opening the door to * is
  //     the exact hole the project audit flagged.
  //   - In dev: keep the wildcard fallback for convenience (the caller
  //     may not have set up secrets locally), with a loud warning.
  if (ALLOWED_ORIGINS.size === 0) {
    if (!isDevMode) {
      console.error('[CORS] ALLOWED_ORIGINS is not set in production — denying request. Run: supabase secrets set ALLOWED_ORIGINS="https://app.platovue.com,..."');
      return {
        allowed: false,
        headers: {},
      };
    }
    console.warn('[CORS] No ALLOWED_ORIGINS configured — using wildcard fallback (dev mode only)');
    return {
      allowed: true,
      headers: {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'POST, OPTIONS',
        ...extraHeaders,
      },
    };
  }

  // Case 4: Allowlist configured but origin not in it — deny
  return {
    allowed: false,
    headers: {},
  };
}
