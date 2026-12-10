// Harvest v3 client: OAuth client-credentials token, GET-only fetch, cursor
// pagination. Greenhouse turns Harvest v1/v2 API keys off after 2026-10-31;
// v3 authenticates with an OAuth client id + secret instead.
//
// ============================================================================
// READ-ONLY GUARANTEE (same rule as _shared/greenhouse.ts)
// ============================================================================
//   * Every Harvest call is a GET to https://harvest.greenhouse.io/v3/...
//     The method is hardcoded; there is no parameter for it.
//   * The ONE non-GET is the token request: POST https://auth.greenhouse.io/token
//     (a fixed URL, not a data endpoint). auth.greenhouse.io is allowed for
//     that call only; a Harvest GET to it is refused.
//   * Pagination URLs from Link rel="next" must stay on harvest.greenhouse.io,
//     on a /v3/ path, with no userinfo or fragment. Redirects are refused.
// ============================================================================
//
// Token: POST auth.greenhouse.io/token with HTTP Basic <client_id>:<client_secret>,
// form body grant_type=client_credentials (+ sub=<numeric user id> to act as one
// Greenhouse user). The reply is { token_type, access_token, expires_in }.
// There is no refresh token: the session caches the token until 60 s before
// it expires, and re-mints once when a GET answers 401.
//
// Rate limits: 429 waits Retry-After seconds; X-RateLimit-Remaining 0 makes
// the next request wait until X-RateLimit-Reset. 5xx retries with backoff.
// Waits longer than MAX_WAIT_MS fail the call instead, so a 25-second backfill
// chunk ends cleanly and the next tick resumes.
//
// Errors never carry a response body or a credential: only status, request id
// and a plain-words message.
//
// Deno runtime, but no Deno-only imports: Jest runs this file too
// (src/lib/__tests__/greenhouseV3.test.ts).

import { HarvestError, decryptFromVault, parseNextLink, type EncryptedBlob } from './greenhouse.ts';

export const V3_TOKEN_URL = 'https://auth.greenhouse.io/token';
export const V3_TOKEN_HOST = 'auth.greenhouse.io';
export const V3_API_HOST = 'harvest.greenhouse.io';
const V3_API_ORIGIN = `https://${V3_API_HOST}`;

/** Re-mint this long before the token's stated expiry. */
export const TOKEN_EXPIRY_SKEW_MS = 60_000;
/** Used when Greenhouse omits expires_in: short, so a wrong guess costs one extra mint. */
const FALLBACK_TOKEN_TTL_S = 300;
/** Longest single wait for a rate limit or backoff before giving up on the call. */
export const MAX_WAIT_MS = 30_000;
const REQUEST_TIMEOUT_MS = 15_000;
const USER_AGENT = 'PlatoVue-Greenhouse-Integration/1.0';

export interface V3Credentials {
  clientId: string;
  clientSecret: string;
  /** Numeric Greenhouse user id sent as `sub`; null = the Integration Service User. */
  subUserId: string | null;
}

type FetchLike = (input: string, init: RequestInit) => Promise<Response>;

export interface V3Session {
  readonly creds: V3Credentials;
  token: string | null;
  /** Epoch ms after which the cached token is not used. */
  tokenExpiresAt: number;
  /** Epoch ms before which no request is sent (X-RateLimit-Remaining hit 0). */
  pauseUntil: number;
  fetchImpl: FetchLike;
  sleep: (ms: number) => Promise<void>;
  now: () => number;
}

export interface V3SessionDeps {
  fetchImpl?: FetchLike;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}

/** One session per edge-function invocation: the token cache lives here. */
export function createV3Session(creds: V3Credentials, deps: V3SessionDeps = {}): V3Session {
  return {
    creds,
    token: null,
    tokenExpiresAt: 0,
    pauseUntil: 0,
    fetchImpl: deps.fetchImpl ?? ((input, init) => fetch(input, init)),
    sleep: deps.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms))),
    now: deps.now ?? (() => Date.now()),
  };
}

/** Thrown when a URL would leave the allowed hosts or paths. */
export class HarvestV3UrlViolation extends Error {
  constructor(reason: string) {
    super(`[READ-ONLY GUARD] Refused Harvest v3 URL: ${reason}`);
    this.name = 'HarvestV3UrlViolation';
  }
}

/** A stored pagination cursor Greenhouse no longer accepts (HTTP 422 on a cursor URL). */
export class HarvestV3CursorRejected extends HarvestError {
  constructor(args: ConstructorParameters<typeof HarvestError>[0]) {
    super(args);
    this.name = 'HarvestV3CursorRejected';
  }
}

// ----- Credentials ----------------------------------------------------------

/** Plain checks before anything is sent. Returns a plain-words problem, or null. */
export function v3CredentialProblem(input: { clientId?: unknown; clientSecret?: unknown; subUserId?: unknown }): string | null {
  const clientId = typeof input.clientId === 'string' ? input.clientId.trim() : '';
  const clientSecret = typeof input.clientSecret === 'string' ? input.clientSecret.trim() : '';
  const sub = input.subUserId;
  if (!clientId) return 'Client ID is required.';
  if (clientId.length > 200 || /[\s:]/.test(clientId) || !isPrintableAscii(clientId)) return 'That Client ID does not look right. Copy it again from Greenhouse.';
  if (!clientSecret) return 'Client secret is required.';
  if (clientSecret.length > 500 || /\s/.test(clientSecret) || !isPrintableAscii(clientSecret)) return 'That client secret does not look right. Copy it again from Greenhouse.';
  if (sub !== undefined && sub !== null && sub !== '') {
    if (typeof sub !== 'string' && typeof sub !== 'number') return 'The Greenhouse user ID must be a number.';
    if (!/^[0-9]{1,20}$/.test(String(sub).trim())) return 'The Greenhouse user ID must be a number.';
  }
  return null;
}

/** Normalizes a user-entered sub: digits or null. Assumes v3CredentialProblem passed. */
export function normalizeSubUserId(sub: unknown): string | null {
  if (sub === undefined || sub === null) return null;
  const text = String(sub).trim();
  return text ? text : null;
}

interface AdminLike {
  from: (table: string) => any; // eslint-disable-line @typescript-eslint/no-explicit-any
}

/**
 * The org's v3 credential, decrypted, or null when none is stored. Also null
 * (with a log line, never the secret) when the row cannot be read, e.g.
 * before migration 098 is applied, so callers fall back to the v1 key.
 */
export async function loadV3Credentials(
  admin: AdminLike,
  organizationId: string,
  decrypt: (blob: EncryptedBlob) => Promise<string> = decryptFromVault,
): Promise<V3Credentials | null> {
  const { data, error } = await admin
    .from('gh_integrations')
    .select('v3_client_id, encrypted_v3_client_secret, v3_sub_user_id')
    .eq('organization_id', organizationId)
    .maybeSingle();
  if (error) {
    console.warn('[greenhouseV3] v3 credentials unavailable', { code: error.code ?? null });
    return null;
  }
  const row = data as { v3_client_id?: string | null; encrypted_v3_client_secret?: EncryptedBlob | null; v3_sub_user_id?: string | null } | null;
  if (!row?.v3_client_id || !row.encrypted_v3_client_secret) return null;
  const clientSecret = await decrypt(row.encrypted_v3_client_secret);
  return { clientId: row.v3_client_id, clientSecret, subUserId: row.v3_sub_user_id || null };
}

// ----- Token ----------------------------------------------------------------

/**
 * A bearer token for the session's credential, cached until 60 s before
 * expiry. `force` discards the cache (after a 401).
 */
export async function getV3Token(session: V3Session, opts: { force?: boolean } = {}): Promise<string> {
  if (!opts.force && session.token && session.now() < session.tokenExpiresAt) return session.token;
  session.token = null;

  const { clientId, clientSecret, subUserId } = session.creds;
  const body = new URLSearchParams({ grant_type: 'client_credentials' });
  if (subUserId) body.set('sub', subUserId);
  let basic: string;
  try {
    basic = `Basic ${btoa(`${clientId}:${clientSecret}`)}`;
  } catch {
    throw new HarvestError({ status: 0, message: 'The Greenhouse client ID or secret contains characters that cannot be sent.', requestId: null, responseHeaders: {} });
  }

  assertTokenUrl(V3_TOKEN_URL);
  for (let attempt = 0; ; attempt++) {
    await waitForPause(session);
    // The token request is the only non-GET this module sends.
    const res = await session.fetchImpl(V3_TOKEN_URL, {
      method: 'POST',
      redirect: 'error',
      signal: timeoutSignal(),
      headers: {
        Authorization: basic,
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
        'User-Agent': USER_AGENT,
      },
      body: body.toString(),
    });
    const headers = lowerHeaders(res);
    const requestId = pickRequestId(headers);
    if (res.status === 429 || res.status >= 500) {
      const wait = retryWaitMs(res.status, headers, attempt);
      if (attempt >= 2 || wait > MAX_WAIT_MS) {
        await discard(res);
        throw new HarvestError({ status: res.status, message: `Greenhouse token request failed (HTTP ${res.status}). Try again shortly.`, requestId, responseHeaders: headers });
      }
      await discard(res);
      await session.sleep(wait);
      continue;
    }
    if (!res.ok) {
      await discard(res);
      const message = res.status === 400 || res.status === 401 || res.status === 403
        ? 'Greenhouse did not accept the client ID and secret.'
        : `Greenhouse token request failed (HTTP ${res.status}).`;
      throw new HarvestError({ status: res.status, message, requestId, responseHeaders: headers });
    }
    let parsed: { access_token?: unknown; expires_in?: unknown; token_type?: unknown };
    try {
      parsed = await res.json();
    } catch {
      throw new HarvestError({ status: res.status, message: 'Greenhouse returned an unreadable token response.', requestId, responseHeaders: headers });
    }
    if (typeof parsed.access_token !== 'string' || !parsed.access_token) {
      throw new HarvestError({ status: res.status, message: 'Greenhouse did not return an access token.', requestId, responseHeaders: headers });
    }
    if (typeof parsed.token_type === 'string' && parsed.token_type.toLowerCase() !== 'bearer') {
      throw new HarvestError({ status: res.status, message: 'Greenhouse returned a token that is not a bearer token.', requestId, responseHeaders: headers });
    }
    const ttlS = typeof parsed.expires_in === 'number' && Number.isFinite(parsed.expires_in) && parsed.expires_in > 0
      ? parsed.expires_in
      : FALLBACK_TOKEN_TTL_S;
    session.token = parsed.access_token;
    session.tokenExpiresAt = session.now() + ttlS * 1000 - TOKEN_EXPIRY_SKEW_MS;
    return parsed.access_token;
  }
}

// ----- GET ------------------------------------------------------------------

export interface HarvestV3FetchOptions {
  /** '/v3/<resource>' path, or an absolute rel="next" URL on harvest.greenhouse.io. */
  pathOrUrl: string;
  /** Query params for a path (first page only; ignored for an absolute URL). */
  query?: Record<string, string | number | boolean | undefined | null>;
  /** Retries for 429 / 5xx. Default 4. */
  maxRetries?: number;
}

export interface HarvestV3Page<T> {
  rows: T[];
  nextUrl: string | null;
  rateLimit: { limit: number | null; remaining: number | null; reset: number | null };
  status: number;
  requestId: string | null;
}

/** Resolves and checks a v3 GET URL. Exported for the pagination guards and tests. */
export function resolveV3Url(pathOrUrl: string, query?: HarvestV3FetchOptions['query']): URL {
  const absolute = /^https?:\/\//i.test(pathOrUrl);
  let url: URL;
  try {
    url = absolute ? new URL(pathOrUrl) : new URL(pathOrUrl, V3_API_ORIGIN);
  } catch {
    throw new HarvestV3UrlViolation('unparseable URL');
  }
  if (url.protocol !== 'https:' || url.hostname !== V3_API_HOST || url.port !== '') throw new HarvestV3UrlViolation(`host ${url.host}`);
  if (url.username || url.password || url.hash) throw new HarvestV3UrlViolation('userinfo or fragment');
  if (!url.pathname.startsWith('/v3/') || url.pathname.includes('..')) throw new HarvestV3UrlViolation(`path ${url.pathname}`);
  if (!absolute && query) {
    for (const [key, value] of Object.entries(query)) {
      if (value === undefined || value === null) continue;
      url.searchParams.set(key, String(value));
    }
  }
  return url;
}

/** One GET page. Re-mints the token once on 401; honours rate limits. */
export async function harvestV3Fetch<T = unknown>(session: V3Session, opts: HarvestV3FetchOptions): Promise<HarvestV3Page<T>> {
  const url = resolveV3Url(opts.pathOrUrl, opts.query).toString();
  const maxRetries = opts.maxRetries ?? 4;
  let reminted = false;
  for (let attempt = 0; ; attempt++) {
    const token = await getV3Token(session);
    await waitForPause(session);
    // READ-ONLY GUARANTEE: method is hardcoded 'GET'. Do not parameterize.
    const res = await session.fetchImpl(url, {
      method: 'GET',
      redirect: 'error',
      signal: timeoutSignal(),
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json', 'User-Agent': USER_AGENT },
    });
    const headers = lowerHeaders(res);
    const requestId = pickRequestId(headers);
    const rateLimit = {
      limit: intOrNull(headers['x-ratelimit-limit']),
      remaining: intOrNull(headers['x-ratelimit-remaining']),
      reset: intOrNull(headers['x-ratelimit-reset']),
    };
    noteRateLimit(session, rateLimit);

    if (res.status === 401 && !reminted) {
      await discard(res);
      reminted = true;
      await getV3Token(session, { force: true });
      continue;
    }
    if (res.status === 429 || (res.status >= 500 && res.status < 600)) {
      const wait = retryWaitMs(res.status, headers, attempt);
      await discard(res);
      if (attempt >= maxRetries || wait > MAX_WAIT_MS) {
        throw new HarvestError({
          status: res.status,
          message: res.status === 429 ? 'Greenhouse rate limit reached; the next sync continues from here.' : `Greenhouse returned HTTP ${res.status}.`,
          requestId,
          responseHeaders: headers,
        });
      }
      await session.sleep(wait);
      continue;
    }
    if (!res.ok) {
      await discard(res);
      const args = { status: res.status, requestId, responseHeaders: headers };
      if (res.status === 422 && new URL(url).searchParams.has('cursor')) {
        throw new HarvestV3CursorRejected({ ...args, message: 'Greenhouse no longer accepts this page cursor; restart the pass.' });
      }
      const hint = res.status === 401 || res.status === 403 ? ': check the Harvest v3 credential and its scopes' : '';
      throw new HarvestError({ ...args, message: `Harvest v3 ${new URL(url).pathname} returned HTTP ${res.status}${hint}` });
    }
    let rows: unknown;
    try {
      rows = await res.json();
    } catch {
      throw new HarvestError({ status: res.status, message: 'Greenhouse returned an unreadable response.', requestId, responseHeaders: headers });
    }
    if (!Array.isArray(rows)) {
      throw new HarvestError({ status: res.status, message: 'Greenhouse returned an unexpected response shape.', requestId, responseHeaders: headers });
    }
    const nextUrl = parseNextLink(headers['link']);
    if (nextUrl) {
      // A poisoned Link header cannot move us off host or onto another resource.
      const next = resolveV3Url(nextUrl);
      if (next.pathname !== new URL(url).pathname) throw new HarvestV3UrlViolation('pagination changed resource');
    }
    return { rows: rows as T[], nextUrl, rateLimit, status: res.status, requestId };
  }
}

/**
 * Walks Link rel="next" until exhaustion. Filters and per_page go on the
 * first request only: v3 cursors must be followed exactly as given.
 */
export async function* paginateV3<T = unknown>(session: V3Session, opts: HarvestV3FetchOptions): AsyncGenerator<HarvestV3Page<T>> {
  let pathOrUrl = opts.pathOrUrl;
  let query = opts.query;
  while (true) {
    const page = await harvestV3Fetch<T>(session, { ...opts, pathOrUrl, query });
    yield page;
    if (!page.nextUrl) return;
    pathOrUrl = page.nextUrl;
    query = undefined;
  }
}

// ----- Helpers --------------------------------------------------------------

function assertTokenUrl(raw: string): void {
  const url = new URL(raw);
  if (url.protocol !== 'https:' || url.hostname !== V3_TOKEN_HOST || url.pathname !== '/token') {
    throw new HarvestV3UrlViolation(`token URL ${url.host}${url.pathname}`);
  }
}

function retryWaitMs(status: number, headers: Record<string, string>, attempt: number): number {
  if (status === 429) {
    const retryAfter = intOrNull(headers['retry-after']);
    return (retryAfter ?? 10) * 1000;
  }
  return Math.min(2 ** attempt * 1000, MAX_WAIT_MS) + Math.floor(Math.random() * 250);
}

function noteRateLimit(session: V3Session, rateLimit: { remaining: number | null; reset: number | null }): void {
  if (rateLimit.remaining === 0 && rateLimit.reset !== null) {
    // X-RateLimit-Reset is UTC epoch seconds.
    session.pauseUntil = Math.max(session.pauseUntil, rateLimit.reset * 1000);
  }
}

async function waitForPause(session: V3Session): Promise<void> {
  const wait = session.pauseUntil - session.now();
  if (wait <= 0) return;
  if (wait > MAX_WAIT_MS) {
    throw new HarvestError({ status: 429, message: 'Greenhouse rate limit reached; the next sync continues from here.', requestId: null, responseHeaders: {} });
  }
  await session.sleep(wait);
}

function timeoutSignal(): AbortSignal | undefined {
  const factory = (AbortSignal as unknown as { timeout?: (ms: number) => AbortSignal }).timeout;
  return typeof factory === 'function' ? factory.call(AbortSignal, REQUEST_TIMEOUT_MS) : undefined;
}

function lowerHeaders(res: Response): Record<string, string> {
  const out: Record<string, string> = {};
  res.headers.forEach((value, key) => { out[key.toLowerCase()] = value; });
  return out;
}

function pickRequestId(headers: Record<string, string>): string | null {
  return headers['x-request-id'] ?? headers['x-greenhouse-request-id'] ?? headers['request-id'] ?? null;
}

function intOrNull(value: string | undefined): number | null {
  if (value == null) return null;
  const n = parseInt(value, 10);
  return Number.isFinite(n) ? n : null;
}

async function discard(res: Response): Promise<void> {
  try { await res.body?.cancel(); } catch { /* already consumed */ }
}

function isPrintableAscii(text: string): boolean {
  return /^[\x20-\x7e]*$/.test(text);
}
