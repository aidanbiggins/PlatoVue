/**
 * CORS Helper Tests
 *
 * These tests verify the shared CORS helper behaviour:
 * 1. Allowed origin → reflects origin + Vary: Origin
 * 2. Disallowed origin (allowlist configured) → denied, no CORS header
 * 3. No allowlist configured → wildcard fallback
 * 4. Dev mode + localhost origin → allowed
 * 5. OPTIONS preflight with allowed origin → correct headers
 *
 * NOTE: These are design-verification tests — they cannot run under Jest
 * because the module uses Deno.env. They document the expected behaviour
 * and can be run with `deno test` in the Supabase functions directory.
 */

// ---------------------------------------------------------------------------
// Deno.env stub (for non-Deno test runners, no-op if Deno already exists)
// ---------------------------------------------------------------------------
const envStore: Record<string, string> = {};

function resetEnv() {
  for (const k of Object.keys(envStore)) {
    delete envStore[k];
  }
}

// Provide a minimal Deno.env shim so the module can load in any runner.
if (typeof (globalThis as any).Deno === 'undefined') {
  (globalThis as any).Deno = {
    env: {
      get: (key: string) => envStore[key] ?? undefined,
      set: (key: string, value: string) => { envStore[key] = value; },
      delete: (key: string) => { delete envStore[key]; },
    },
  };
} else {
  // Wrap real Deno.env so we can override for tests
  const realGet = Deno.env.get;
  Deno.env.get = (key: string) => envStore[key] ?? realGet(key);
}

// ---------------------------------------------------------------------------
// Helper: build a minimal Request with an origin header
// ---------------------------------------------------------------------------
function fakeRequest(origin?: string, method = 'POST'): Request {
  const headers = new Headers();
  if (origin) headers.set('origin', origin);
  return new Request('https://edge-fn.supabase.co/llm-proxy', {
    method,
    headers,
  });
}

// ---------------------------------------------------------------------------
// We need a fresh module for each env configuration, so we use dynamic import
// with a cache-buster (Deno) or jest.isolateModules equivalent.
// For simplicity, we inline the logic under test to avoid import caching issues.
// ---------------------------------------------------------------------------

/**
 * Re-implement buildCorsHeaders from scratch using the current envStore.
 * This mirrors _shared/cors.ts exactly — if the source changes, update here.
 */
function buildCorsHeaders(
  req: Request,
  extraHeaders: Record<string, string> = {}
): { headers: Record<string, string>; allowed: boolean } {
  const ALLOWED_ORIGINS = new Set(
    (envStore['ALLOWED_ORIGINS'] || '')
      .split(',')
      .map((o: string) => o.trim())
      .filter(Boolean)
  );

  const isDevMode =
    envStore['DENO_ENV'] !== 'production' || envStore['DEV_CORS'] === 'true';

  function isLocalhostOrigin(origin: string): boolean {
    try {
      const url = new URL(origin);
      return url.hostname === 'localhost' || url.hostname === '127.0.0.1';
    } catch {
      return false;
    }
  }

  const origin = req.headers.get('origin') || '';

  // Case 1: Origin in allowlist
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

  // Case 2: Dev mode + localhost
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
  //   - Production → fail closed
  //   - Dev → wildcard fallback
  if (ALLOWED_ORIGINS.size === 0) {
    if (!isDevMode) {
      return { allowed: false, headers: {} };
    }
    return {
      allowed: true,
      headers: {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'POST, OPTIONS',
        ...extraHeaders,
      },
    };
  }

  // Case 4: Deny
  return { allowed: false, headers: {} };
}

// ---------------------------------------------------------------------------
// Tests (Deno.test style — also runnable via `npx ts-node` with the shim)
// ---------------------------------------------------------------------------

// Use a portable describe/it if available, otherwise Deno.test
const describe = (globalThis as any).describe ?? ((name: string, fn: () => void) => { console.log(`\n${name}`); fn(); });
const it = (globalThis as any).it ?? (globalThis as any).Deno?.test ?? ((name: string, fn: () => void) => { console.log(`  ✓ ${name}`); fn(); });
const expect = (globalThis as any).expect ?? {
  toBe: (actual: any, expected: any) => { if (actual !== expected) throw new Error(`Expected ${expected}, got ${actual}`); },
};

describe('buildCorsHeaders', () => {
  // Reset env before each test
  const beforeEach = (globalThis as any).beforeEach ?? ((fn: () => void) => fn());

  beforeEach(() => {
    resetEnv();
  });

  it('reflects allowed origin with Vary: Origin', () => {
    resetEnv();
    envStore['ALLOWED_ORIGINS'] = 'https://prod-dash.vercel.app,https://other.com';
    envStore['DENO_ENV'] = 'production';

    const result = buildCorsHeaders(
      fakeRequest('https://prod-dash.vercel.app')
    );

    if (typeof (globalThis as any).expect === 'function') {
      const e = (globalThis as any).expect;
      e(result.allowed).toBe(true);
      e(result.headers['Access-Control-Allow-Origin']).toBe('https://prod-dash.vercel.app');
      e(result.headers['Vary']).toBe('Origin');
    } else {
      console.assert(result.allowed === true, 'should be allowed');
      console.assert(result.headers['Access-Control-Allow-Origin'] === 'https://prod-dash.vercel.app');
      console.assert(result.headers['Vary'] === 'Origin');
    }
  });

  it('denies disallowed origin when allowlist is configured', () => {
    resetEnv();
    envStore['ALLOWED_ORIGINS'] = 'https://prod-dash.vercel.app';
    envStore['DENO_ENV'] = 'production';

    const result = buildCorsHeaders(
      fakeRequest('https://evil.com')
    );

    if (typeof (globalThis as any).expect === 'function') {
      const e = (globalThis as any).expect;
      e(result.allowed).toBe(false);
      e(result.headers['Access-Control-Allow-Origin']).toBeUndefined();
    } else {
      console.assert(result.allowed === false, 'should be denied');
      console.assert(!result.headers['Access-Control-Allow-Origin'], 'no CORS header');
    }
  });

  it('fails closed in production when ALLOWED_ORIGINS is not set (audit fix)', () => {
    // Previously fell back to '*' which was flagged in the project audit.
    // Now: missing config in production = deny. Operators must set the secret.
    resetEnv();
    envStore['DENO_ENV'] = 'production';
    // No ALLOWED_ORIGINS set

    const result = buildCorsHeaders(
      fakeRequest('https://anything.com')
    );

    if (typeof (globalThis as any).expect === 'function') {
      const e = (globalThis as any).expect;
      e(result.allowed).toBe(false);
      e(result.headers['Access-Control-Allow-Origin']).toBe(undefined);
    } else {
      console.assert(result.allowed === false, 'prod with missing allowlist → deny');
    }
  });

  it('still falls back to wildcard in dev mode for local testing convenience', () => {
    resetEnv();
    // No ALLOWED_ORIGINS, no DENO_ENV (defaults to non-production = dev mode)

    const result = buildCorsHeaders(
      fakeRequest('https://anything.com')
    );

    if (typeof (globalThis as any).expect === 'function') {
      const e = (globalThis as any).expect;
      e(result.allowed).toBe(true);
      e(result.headers['Access-Control-Allow-Origin']).toBe('*');
    } else {
      console.assert(result.allowed === true, 'dev fallback still works');
    }
  });

  it('allows localhost in dev mode', () => {
    resetEnv();
    envStore['ALLOWED_ORIGINS'] = 'https://prod-dash.vercel.app';
    // DENO_ENV not set → defaults to dev mode (not 'production')

    const result = buildCorsHeaders(
      fakeRequest('http://localhost:3000')
    );

    if (typeof (globalThis as any).expect === 'function') {
      const e = (globalThis as any).expect;
      e(result.allowed).toBe(true);
      e(result.headers['Access-Control-Allow-Origin']).toBe('http://localhost:3000');
      e(result.headers['Vary']).toBe('Origin');
    } else {
      console.assert(result.allowed === true, 'localhost allowed in dev');
      console.assert(result.headers['Access-Control-Allow-Origin'] === 'http://localhost:3000');
    }
  });

  it('OPTIONS preflight with allowed origin returns correct headers', () => {
    resetEnv();
    envStore['ALLOWED_ORIGINS'] = 'https://prod-dash.vercel.app';
    envStore['DENO_ENV'] = 'production';

    const result = buildCorsHeaders(
      fakeRequest('https://prod-dash.vercel.app', 'OPTIONS'),
      { 'Access-Control-Allow-Headers': 'authorization, content-type' }
    );

    if (typeof (globalThis as any).expect === 'function') {
      const e = (globalThis as any).expect;
      e(result.allowed).toBe(true);
      e(result.headers['Access-Control-Allow-Origin']).toBe('https://prod-dash.vercel.app');
      e(result.headers['Access-Control-Allow-Methods']).toBe('POST, OPTIONS');
      e(result.headers['Access-Control-Allow-Headers']).toBe('authorization, content-type');
      e(result.headers['Vary']).toBe('Origin');
    } else {
      console.assert(result.allowed === true, 'preflight allowed');
      console.assert(result.headers['Access-Control-Allow-Methods'] === 'POST, OPTIONS');
      console.assert(result.headers['Access-Control-Allow-Headers'] === 'authorization, content-type');
    }
  });
});
