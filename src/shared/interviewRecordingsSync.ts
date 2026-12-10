/**
 * Interview recordings connector (BrightHire or Metaview, migration 132):
 * what PlatoVue asks each tool's MCP server for, and how the answers become
 * recorded calls. Shared by the interview-recordings-integration Edge
 * Function (Deno) and the Jest suite, so it has no runtime imports (the
 * matcher is passed in; types only from interviewRecordingMatch).
 *
 * Privacy rule: a recorded call is read as its facts only (start, length,
 * stage, requisition number, call type, interviewers). PlatoVue never asks
 * for a candidate's name, transcript, notes or summary, and calls only the
 * read tools on the allow-list below: any other tool name throws before a
 * request leaves this module.
 *
 * Verified against BrightHire (2026-12-09): OAuth metadata, the `search`
 * and `lookup` arguments. Not yet verified: that `search` returns a call
 * `status` (an absent one reads as unknown and never skips a call), that
 * `lookup` caps its answer at 15 (LOOKUP_LIMIT), and that `search` replies
 * carry a `total` (searchTotal: with one, a window is whole only when its
 * rows add up to it; without one, a short page ends it). Metaview is written from its
 * docs and read defensively: unknown shapes skip the row and are counted,
 * never fail the whole sync. The Metaview guesses live in one place each
 * (metaviewSearchArgs, readMetaviewConversation, METAVIEW_FIELD_NAMES).
 *
 * Errors: nothing a tool says is ever kept, logged or shown. A failure is one
 * of the fixed categories below (SyncErrorCategory), never the tool's text.
 */
import type { InterviewBooking, MatchContext, RecordedCall, RecordingRow } from './interviewRecordingMatch';

export type RecordingProvider = 'brighthire' | 'metaview';

export interface AuthServerMetadata {
  issuer?: string;
  authorization_endpoint: string;
  token_endpoint: string;
  registration_endpoint: string;
  revocation_endpoint?: string | null;
}

export interface ProviderConfig {
  id: RecordingProvider;
  label: string;
  mcpUrl: string;
  /** RFC 8707 resource sent on authorize and token requests. */
  resource: string;
  scope: string;
  protectedResourceUrl: string;
  /** Hosts (and their subdomains) an OAuth endpoint may sit on. */
  trustedDomains: string[];
  /** Used when discovery fails. */
  knownAuth: AuthServerMetadata;
  allowedTools: readonly string[];
}

export const PROVIDERS: Record<RecordingProvider, ProviderConfig> = {
  brighthire: {
    id: 'brighthire',
    label: 'BrightHire',
    mcpUrl: 'https://app.brighthire.ai/mcp/v1',
    resource: 'https://app.brighthire.ai/mcp/v1',
    scope: 'mcp:read.all',
    protectedResourceUrl: 'https://app.brighthire.ai/.well-known/oauth-protected-resource',
    trustedDomains: ['brighthire.ai'],
    knownAuth: {
      issuer: 'https://app.brighthire.ai/mcp/v1',
      authorization_endpoint: 'https://app.brighthire.ai/mcp/v1/oauth/authorize',
      token_endpoint: 'https://app.brighthire.ai/mcp/v1/oauth/token',
      registration_endpoint: 'https://app.brighthire.ai/mcp/v1/oauth/register',
      revocation_endpoint: 'https://app.brighthire.ai/mcp/v1/oauth/revoke',
    },
    allowedTools: ['search', 'lookup'],
  },
  metaview: {
    id: 'metaview',
    label: 'Metaview',
    mcpUrl: 'https://mcp.metaview.ai/mcp',
    // Unverified: whether auth.metaview.ai accepts the resource parameter.
    resource: 'https://mcp.metaview.ai/mcp',
    // offline_access is what earns a refresh token.
    scope: 'openid email profile offline_access',
    protectedResourceUrl: 'https://mcp.metaview.ai/.well-known/oauth-protected-resource/mcp',
    trustedDomains: ['metaview.ai'],
    knownAuth: {
      issuer: 'https://auth.metaview.ai/',
      authorization_endpoint: 'https://auth.metaview.ai/authorize',
      token_endpoint: 'https://auth.metaview.ai/oauth/token',
      registration_endpoint: 'https://auth.metaview.ai/oauth2/register',
      revocation_endpoint: null,
    },
    allowedTools: ['get_user_context', 'list_fields', 'search_conversations'],
  },
};

export const isRecordingProvider = (value: unknown): value is RecordingProvider => value === 'brighthire' || value === 'metaview';

// ---- Sync range --------------------------------------------------------------

const DAY_MS = 86400000;
/** How far back a connection reads. */
export const HISTORY_DAYS = 180;
/** What every routine sync reads again (matches move as Greenhouse fills in); never more: older is history. */
export const ROUTINE_DAYS = 30;
/** One read window: small enough that no BrightHire filter passes its page cap. */
export const WINDOW_DAYS = 14;
/** BrightHire's documented request limit (x-ratelimit-limit 60); PlatoVue stays under it, the user's own use shares it. */
export const BRIGHTHIRE_REQUESTS_PER_MINUTE = 50;
export const METAVIEW_REQUESTS_PER_MINUTE = 50;
export const BRIGHTHIRE_PAGE_LIMIT = 100;
/** BrightHire pages are 0..100. */
export const BRIGHTHIRE_MAX_PAGE = 100;
export const METAVIEW_PAGE_LIMIT = 50;
/** Metaview pages read per window before the window counts as cut off. */
export const METAVIEW_MAX_PAGES = 100;
/** A window still at the page cap is split until it is this short. */
export const MIN_SPLIT_MS = 60 * 60 * 1000;

/** A read window, half-open: from <= started_at < to. */
export interface SyncWindow { from: Date; to: Date }

/** Windows covering [from, to), newest first, each at most WINDOW_DAYS long. */
export function windowsNewestFirst(from: Date, to: Date, days = WINDOW_DAYS): SyncWindow[] {
  const out: SyncWindow[] = [];
  let end = to.getTime();
  const start = from.getTime();
  while (end > start) {
    const begin = Math.max(start, end - days * DAY_MS);
    out.push({ from: new Date(begin), to: new Date(end) });
    end = begin;
  }
  return out;
}

export interface SyncPlan {
  /** Read first: the last ROUTINE_DAYS, through tomorrow. */
  recent: SyncWindow[];
  /** Then: older windows of the last HISTORY_DAYS not yet covered, newest first. */
  history: SyncWindow[];
  /**
   * Last: one already-covered history window read again (once all history is
   * covered, on the first sync of a UTC day), so a call the tool deleted or
   * anonymized in [HISTORY_DAYS, ROUTINE_DAYS) ago leaves PlatoVue too. The
   * windows rotate newest to oldest from history_cursor: about every 11 days
   * the whole 180 days has been read again.
   */
  rotation: SyncWindow | null;
  recentStart: Date;
  historyStart: Date;
  /** synced_from once `recent` is fully read and no history window is (never before historyStart). */
  baseSyncedFrom: Date;
}

const utcDay = (d: Date) => d.toISOString().slice(0, 10);

/**
 * What a sync reads. The stored coverage is [synced_from, last sync]; a
 * routine sync re-reads the last ROUTINE_DAYS through tomorrow, then reads
 * back from synced_from to HISTORY_DAYS ago, then (coverage complete) one
 * rotation window. A first sync (no coverage) reads the last ROUTINE_DAYS
 * first and the rest as history. A lapse longer than ROUTINE_DAYS breaks
 * coverage: everything older than ROUTINE_DAYS is read again as history,
 * so the gap is filled without one recent read growing past what a sync
 * can finish.
 */
export function planSync(now: Date, state: { syncedFrom: Date | null; lastSyncedAt: Date | null; historyCursor?: Date | null }): SyncPlan {
  const end = new Date(now.getTime() + DAY_MS);
  const historyStart = now.getTime() - HISTORY_DAYS * DAY_MS;
  const recentStart = now.getTime() - ROUTINE_DAYS * DAY_MS;
  const covered = state.syncedFrom !== null && state.lastSyncedAt !== null;
  // Coverage reaches the recent range when the last sync is newer than a day before it.
  const lapsed = covered && state.lastSyncedAt!.getTime() - DAY_MS < recentStart;
  const base = covered && !lapsed ? Math.min(state.syncedFrom!.getTime(), recentStart) : recentStart;
  const history = base > historyStart ? windowsNewestFirst(new Date(historyStart), new Date(base)) : [];
  let rotation: SyncWindow | null = null;
  if (!history.length && covered && !lapsed && utcDay(state.lastSyncedAt!) !== utcDay(now)) {
    const stored = state.historyCursor?.getTime() ?? null;
    const cursor = stored !== null && stored > historyStart && stored <= recentStart ? stored : recentStart;
    rotation = { from: new Date(Math.max(historyStart, cursor - WINDOW_DAYS * DAY_MS)), to: new Date(cursor) };
  }
  return {
    recent: windowsNewestFirst(new Date(recentStart), end),
    history,
    rotation,
    recentStart: new Date(recentStart),
    historyStart: new Date(historyStart),
    baseSyncedFrom: new Date(Math.max(base, historyStart)),
  };
}

// ---- PKCE (RFC 7636) and sign-in --------------------------------------------

function base64Url(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function randomUrlToken(bytes = 32): string {
  return base64Url(crypto.getRandomValues(new Uint8Array(bytes)));
}

/** SHA-256 of a string, URL-safe base64: the PKCE challenge, and how a one-time secret is stored. */
export async function sha256Url(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return base64Url(new Uint8Array(digest));
}

export const pkceChallenge = (verifier: string): Promise<string> => sha256Url(verifier);

export function authorizeUrl(provider: ProviderConfig, params: {
  authorizationEndpoint: string;
  clientId: string;
  redirectUri: string;
  state: string;
  codeChallenge: string;
}): string {
  const url = new URL(params.authorizationEndpoint);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('client_id', params.clientId);
  url.searchParams.set('redirect_uri', params.redirectUri);
  url.searchParams.set('scope', provider.scope);
  url.searchParams.set('state', params.state);
  url.searchParams.set('code_challenge', params.codeChallenge);
  url.searchParams.set('code_challenge_method', 'S256');
  url.searchParams.set('resource', provider.resource);
  return url.toString();
}

/** The dynamic client registration body (public client, PKCE). */
export function registrationBody(provider: ProviderConfig, redirectUri: string) {
  return {
    client_name: 'PlatoVue',
    client_uri: 'https://www.platovue.com',
    redirect_uris: [redirectUri],
    grant_types: ['authorization_code', 'refresh_token'],
    response_types: ['code'],
    token_endpoint_auth_method: 'none',
    scope: provider.scope,
  };
}

/** An https URL on one of the provider's own domains; anything else is refused. */
export function endpointTrusted(provider: ProviderConfig, value: unknown): value is string {
  if (typeof value !== 'string' || !value) return false;
  let url: URL;
  try { url = new URL(value); } catch { return false; }
  if (url.protocol !== 'https:') return false;
  const host = url.hostname.toLowerCase();
  return provider.trustedDomains.some(domain => host === domain || host.endsWith(`.${domain}`));
}

/** RFC 8414 metadata URLs for an issuer: the path-inserted form first, then the appended form. */
export function authMetadataUrls(issuer: string): string[] {
  const url = new URL(issuer);
  const path = url.pathname.replace(/\/+$/, '');
  const urls = path
    ? [`${url.origin}/.well-known/oauth-authorization-server${path}`, `${url.origin}${path}/.well-known/oauth-authorization-server`]
    : [`${url.origin}/.well-known/oauth-authorization-server`];
  urls.push(`${url.origin}/.well-known/openid-configuration`);
  return [...new Set(urls)];
}

export type FetchLike = (input: string, init?: { method?: string; headers?: Record<string, string>; body?: string }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

/**
 * The provider's OAuth endpoints: its protected-resource metadata names the
 * authorization server, whose RFC 8414 metadata names the endpoints. Every
 * endpoint must be https on the provider's own domain. Any failure falls back
 * to the endpoints known for that provider.
 */
export async function discoverAuth(provider: ProviderConfig, fetchFn: FetchLike): Promise<{ meta: AuthServerMetadata; discovered: boolean }> {
  const getJson = async (url: string): Promise<Record<string, unknown> | null> => {
    try {
      const res = await fetchFn(url, { headers: { Accept: 'application/json' } });
      if (!res.ok) return null;
      const body = await res.json();
      return body && typeof body === 'object' ? body as Record<string, unknown> : null;
    } catch { return null; }
  };
  const resource = await getJson(provider.protectedResourceUrl);
  const servers = Array.isArray(resource?.authorization_servers) ? (resource!.authorization_servers as unknown[]) : [];
  const issuer = servers.find(server => endpointTrusted(provider, server)) as string | undefined;
  if (issuer) {
    for (const url of authMetadataUrls(issuer)) {
      const meta = await getJson(url);
      if (!meta || !endpointTrusted(provider, meta.authorization_endpoint) || !endpointTrusted(provider, meta.token_endpoint)) continue;
      const registration = endpointTrusted(provider, meta.registration_endpoint) ? meta.registration_endpoint as string : provider.knownAuth.registration_endpoint;
      const revocation = endpointTrusted(provider, meta.revocation_endpoint) ? meta.revocation_endpoint as string : null;
      return {
        meta: {
          issuer: typeof meta.issuer === 'string' ? meta.issuer : issuer,
          authorization_endpoint: meta.authorization_endpoint as string,
          token_endpoint: meta.token_endpoint as string,
          registration_endpoint: registration,
          revocation_endpoint: revocation,
        },
        discovered: true,
      };
    }
  }
  return { meta: { ...provider.knownAuth }, discovered: false };
}

/**
 * The signed-in account's email from an OpenID id_token, as a label only
 * (the token is not verified here; it is never trusted for access).
 */
export function accountLabelFromTokens(tokens: { id_token?: unknown; email?: unknown }): string | null {
  if (typeof tokens.email === 'string' && tokens.email.includes('@')) return tokens.email;
  if (typeof tokens.id_token !== 'string') return null;
  const part = tokens.id_token.split('.')[1];
  if (!part) return null;
  try {
    const padded = part.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(part.length / 4) * 4, '=');
    const claims = JSON.parse(atob(padded)) as Record<string, unknown>;
    return typeof claims.email === 'string' && claims.email ? claims.email : null;
  } catch { return null; }
}

// ---- Errors -------------------------------------------------------------------

/**
 * Every way a sync can fail, as stored (status_detail, last_sync_error),
 * returned and logged. Fixed words only: a tool's own text never travels.
 */
export type SyncErrorCategory =
  | 'tool_error'          // the tool answered a call with an error
  | 'unreadable_reply'    // a reply PlatoVue could not read
  | `http_${number}`      // the tool's server answered with this HTTP status
  | 'network_error'       // the tool's server could not be reached
  | 'rate_limited'        // still rate limited after every backoff
  | 'timeout'             // the sync's time ran out
  | 'connection_changed'  // the connection was removed or replaced mid-sync
  | 'lookup_failed'       // a requisition lookup failed (counted per position, never stops a sync)
  | 'reauth_required'
  | 'tool_not_allowed'
  | 'internal_error';

/** A tool call that failed in a known way; the message is the category, never the tool's text. */
export class ToolReplyError extends Error {
  constructor(public category: SyncErrorCategory) { super(category); }
}
/** The connection was removed or replaced while a sync ran: stop, write nothing more. */
export class ConnectionChanged extends Error {
  constructor() { super('connection_changed'); }
}
/** The stored grant is spent or refused: the admin must sign in again. */
export class ReauthRequired extends Error {}

// ---- MCP over HTTP ----------------------------------------------------------

export interface JsonRpcMessage {
  jsonrpc: '2.0';
  id?: number | string | null;
  result?: unknown;
  error?: { code: number; message: string; data?: unknown };
}

/** The JSON-RPC reply with `id` from an MCP HTTP response: plain JSON or a server-sent event stream. */
export function parseMcpResponse(contentType: string | null, body: string, id: number): JsonRpcMessage | null {
  const messages: JsonRpcMessage[] = [];
  if ((contentType ?? '').includes('text/event-stream')) {
    for (const event of body.split(/\r?\n\r?\n/)) {
      const data = event.split(/\r?\n/).filter(line => line.startsWith('data:')).map(line => line.slice(5).trimStart()).join('\n');
      if (!data) continue;
      try { messages.push(JSON.parse(data)); } catch { /* keep-alive or partial event */ }
    }
  } else if (body.trim()) {
    let parsed: unknown;
    // A parse error's message quotes the body: it is replaced, never passed on.
    try { parsed = JSON.parse(body); } catch { throw new ToolReplyError('unreadable_reply'); }
    if (Array.isArray(parsed)) messages.push(...parsed); else messages.push(parsed as JsonRpcMessage);
  }
  return messages.find(message => message && message.id === id) ?? null;
}

const RATE_LIMIT_TEXT = /rate.?limit|\b429\b|too many requests/i;

/**
 * A tool reply that is a rate-limit error, as the wait it names in seconds
 * (null when it names none); undefined for any other reply.
 */
export function toolRateLimit(result: unknown): number | null | undefined {
  const r = (result ?? {}) as { isError?: boolean; content?: Array<{ type?: string; text?: string }> };
  if (!r.isError) return undefined;
  const text = r.content?.find(block => block.type === 'text' && typeof block.text === 'string')?.text ?? '';
  if (!RATE_LIMIT_TEXT.test(text)) return undefined;
  const wait = text.match(/retry[_\s-]?after[_\s-]?(?:seconds)?["'\s:=]+(\d+)/i);
  return wait ? Math.min(Number(wait[1]), 120) : null;
}

/** A tool call's JSON payload: structured content when the server sends it, else the text block. */
export function toolPayload(result: unknown): unknown {
  const r = (result ?? {}) as { isError?: boolean; structuredContent?: unknown; content?: Array<{ type?: string; text?: string }> };
  const text = r.content?.find(block => block.type === 'text' && typeof block.text === 'string')?.text;
  if (r.isError) {
    if (RATE_LIMIT_TEXT.test((text ?? '').slice(0, 200))) throw new McpRateLimited('tool rate limited', null);
    // The tool's text can echo what it read: only the category leaves.
    throw new ToolReplyError('tool_error');
  }
  if (r.structuredContent && typeof r.structuredContent === 'object') return r.structuredContent;
  if (!text) return {};
  try { return JSON.parse(text); } catch { return { text }; }
}

/** The server answered 401: the token is spent. */
export class McpUnauthorized extends Error {}
/** The server answered 429 (or said so in a tool error); retryAfterSeconds when it named a wait. */
export class McpRateLimited extends Error {
  constructor(message: string, public retryAfterSeconds: number | null) { super(message); }
}
/** A tool outside the provider's allow-list, or a field PlatoVue never asks for. Thrown before any request. */
export class ToolNotAllowed extends Error {}
/** The sync's time is up: the window being read is incomplete and must not be written. */
export class SyncTimeUp extends Error {}

/** The fixed category for any error. */
export function errorCategory(err: unknown): SyncErrorCategory {
  if (err instanceof ToolReplyError) return err.category;
  if (err instanceof McpRateLimited) return 'rate_limited';
  if (err instanceof SyncTimeUp) return 'timeout';
  if (err instanceof ConnectionChanged) return 'connection_changed';
  if (err instanceof ReauthRequired || err instanceof McpUnauthorized) return 'reauth_required';
  if (err instanceof ToolNotAllowed) return 'tool_not_allowed';
  return 'internal_error';
}

export interface McpCaller {
  call(name: string, args: Record<string, unknown>): Promise<unknown>;
}

/** A Metaview field PlatoVue never requests: candidate, transcript, summary, or any AI-written field. */
export const metaviewFieldForbidden = (field: unknown): boolean =>
  typeof field !== 'string' || (METAVIEW_FORBIDDEN_FIELDS as readonly string[]).includes(field) || /^ai:/i.test(field);

/**
 * A field Metaview's search_conversations may be asked for: the start, the
 * interviewers, or an ATS property (OSPT:*, found by exact name in
 * discoverMetaviewFields); never a forbidden one.
 */
export const metaviewSearchFieldAllowed = (field: unknown): boolean =>
  !metaviewFieldForbidden(field) && ((METAVIEW_SEARCH_FIELDS as readonly unknown[]).includes(field) || /^OSPT:/.test(field as string));

/**
 * The only way a sync reaches a provider: a tool outside the allow-list, a
 * Metaview call without a rationale, a search without an explicit field list
 * (which would return the tool's defaults, candidate data included), a
 * BrightHire search for a field off BRIGHTHIRE_FIELDS, a Metaview search for
 * a field off metaviewSearchFieldAllowed, or any Metaview request for a
 * forbidden field throws before the wrapped caller is touched.
 */
export function guardMcp(provider: ProviderConfig, inner: McpCaller): McpCaller {
  const allowed = new Set(provider.allowedTools);
  return {
    async call(name, args) {
      if (!allowed.has(name)) throw new ToolNotAllowed(`${provider.id}: tool "${name}" is not allowed`);
      if (provider.id === 'metaview' && (typeof args.rationale !== 'string' || !args.rationale.trim())) {
        throw new ToolNotAllowed(`metaview: "${name}" needs a rationale`);
      }
      if (provider.id === 'brighthire' && name === 'search') {
        const fields = args.fields;
        if (!Array.isArray(fields) || fields.some(field => !(BRIGHTHIRE_FIELDS as readonly unknown[]).includes(field))) {
          throw new ToolNotAllowed('brighthire: search asks for a field off the list');
        }
      }
      if (provider.id === 'metaview' && name === 'search_conversations') {
        const fields = args.fields;
        if (!Array.isArray(fields) || !fields.length || !fields.every(metaviewSearchFieldAllowed)) {
          throw new ToolNotAllowed('metaview: search_conversations needs an explicit list of allowed fields');
        }
      }
      if (provider.id === 'metaview' && args.fields !== undefined) {
        if (!Array.isArray(args.fields) || args.fields.some(metaviewFieldForbidden)) throw new ToolNotAllowed(`metaview: "${name}" asks for a forbidden field`);
      }
      return inner.call(name, args);
    },
  };
}

export interface Clock { now(): number; sleep(ms: number): Promise<void> }

export const realClock: Clock = { now: () => Date.now(), sleep: ms => new Promise(resolve => setTimeout(resolve, ms)) };

/**
 * At most `perMinute` calls in any sixty seconds, and a backoff on a rate
 * limit, whether the server answers 429 or replies with a rate-limit tool
 * error (the wait it names, else 5 s, 10 s, 20 s, 40 s). A wait that would
 * pass `deadline` throws SyncTimeUp instead of sleeping.
 */
export function throttleMcp(inner: McpCaller, opts: { perMinute: number; clock?: Clock; deadline?: number; maxRetries?: number }): McpCaller {
  const clock = opts.clock ?? realClock;
  const maxRetries = opts.maxRetries ?? 4; // fallback-ok: retry policy default, not data
  const sent: number[] = [];
  const wait = async (ms: number) => {
    if (ms <= 0) return;
    if (opts.deadline !== undefined && clock.now() + ms > opts.deadline) throw new SyncTimeUp('time up');
    await clock.sleep(ms);
  };
  return {
    async call(name, args) {
      for (let attempt = 0; ; attempt++) {
        while (sent.length && clock.now() - sent[0] >= 60_000) sent.shift();
        if (sent.length >= opts.perMinute) await wait(sent[0] + 60_000 - clock.now());
        while (sent.length && clock.now() - sent[0] >= 60_000) sent.shift();
        if (opts.deadline !== undefined && clock.now() > opts.deadline) throw new SyncTimeUp('time up');
        sent.push(clock.now());
        let limited: McpRateLimited;
        try {
          const result = await inner.call(name, args);
          const named = toolRateLimit(result);
          if (named === undefined) return result;
          limited = new McpRateLimited('tool rate limited', named);
        } catch (err) {
          if (!(err instanceof McpRateLimited)) throw err;
          limited = err;
        }
        if (attempt >= maxRetries) throw limited;
        await wait((limited.retryAfterSeconds ?? 5 * 2 ** attempt) * 1000); // fallback-ok: backoff when the server names no wait
      }
    },
  };
}

// ---- Shapes ------------------------------------------------------------------

type Row = Record<string, unknown>;
const isRow = (v: unknown): v is Row => !!v && typeof v === 'object' && !Array.isArray(v);
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : typeof v === 'number' && Number.isFinite(v) ? String(v) : null);
/** Longest label kept from a tool (stage, call type, requisition number): longer free text is cut, never stored whole. */
export const MAX_LABEL_CHARS = 120;
const label = (v: string | null): string | null => (v && v.length > MAX_LABEL_CHARS ? v.slice(0, MAX_LABEL_CHARS) : v);
const num = (v: unknown): number | null => {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() ? Number(v) : NaN;
  return Number.isFinite(n) ? n : null;
};

/** The list a payload carries under the first of `keys` (or the payload itself when it is a list), looking one level into `data`/`result`. */
export function listIn(payload: unknown, keys: string[]): unknown[] | null {
  if (Array.isArray(payload)) return payload;
  if (!isRow(payload)) return null;
  for (const key of keys) if (Array.isArray(payload[key])) return payload[key] as unknown[];
  for (const wrap of ['data', 'result']) {
    const inner = payload[wrap];
    if (Array.isArray(inner)) return inner;
    if (isRow(inner)) for (const key of keys) if (Array.isArray(inner[key])) return inner[key] as unknown[];
  }
  return null;
}

/** Names as a list, whether the tool sends an array or one comma-separated string. */
export function namesOf(value: unknown): string[] {
  const parts = Array.isArray(value)
    ? value.flatMap(v => (typeof v === 'string' ? [v] : isRow(v) ? [str(v.name) ?? str(v.display_name) ?? ''] : []))
    : typeof value === 'string' ? value.split(/[,;]/) : [];
  return parts.map(p => p.trim()).filter(Boolean);
}

export function emailsOf(value: unknown): string[] {
  const parts = Array.isArray(value)
    ? value.flatMap(v => (typeof v === 'string' ? [v] : isRow(v) ? [str(v.email) ?? ''] : []))
    : typeof value === 'string' ? value.split(/[,;\s]/) : [];
  return parts.map(p => p.trim().toLowerCase()).filter(p => p.includes('@'));
}

const inWindow = (window: SyncWindow, at: Date) => at.getTime() >= window.from.getTime() && at.getTime() < window.to.getTime();

/** A window's calls as read, or why it was not read whole. */
export interface WindowRead {
  calls: RecordedCall[];
  /** Rows of a shape PlatoVue could not read (kept out, counted). */
  skipped: number;
  /**
   * True when the window was not read whole: a piece stayed at the page cap
   * after the smallest split, or the rows read do not add up to the total the
   * tool reports. The window must not be written.
   */
  truncated: boolean;
  /**
   * Calls whose requisition lookup failed (a tool error or unreadable reply).
   * More than none: the window must not be written either, since its calls
   * would replace matched rows with no_req; the next sync tries again.
   */
  lookupFailed?: number;
  requests: number;
  /** Calls the tool says failed to record (kept out, counted). */
  failed?: number;
}

export interface RecordingReader {
  readWindow(window: SyncWindow): Promise<WindowRead>;
}

// ---- BrightHire ----------------------------------------------------------------

/** The only fields PlatoVue asks BrightHire for. Never candidate_name. `status` is unverified (see the header). */
export const BRIGHTHIRE_FIELDS = ['call_id', 'position_id', 'position_title', 'call_timestamp_seconds', 'call_duration_seconds', 'stage', 'type', 'interviewer_names', 'status'] as const;

/** One page of BrightHire's `search`, over [from, to). */
export function brightHireSearchArgs(window: SyncWindow, page: number) {
  return {
    fields: [...BRIGHTHIRE_FIELDS],
    // The default (COMPLETED) silently drops calls still processing or failed.
    allowed_transcript_status: [],
    my: false,
    // Full UTC instants: a date-only value would be read in the account's timezone.
    min_date: window.from.toISOString(),
    max_date: window.to.toISOString(),
    limit: BRIGHTHIRE_PAGE_LIMIT,
    page,
  };
}

export const brightHireRecordingUrl = (callId: string) => `https://app.brighthire.ai/interview/${encodeURIComponent(callId)}`;

interface BrightHireCall {
  callId: string;
  positionId: string | null;
  positionTitle: string | null;
  startedAt: Date;
  durationSeconds: number | null;
  stage: string | null;
  type: string | null;
  interviewerNames: string[];
  /** The call's status as the tool names it, upper case (COMPLETED, FAILED, ...); null when absent. */
  status: string | null;
}

/** One search result, by whitelist; null when it has no call id or no valid start. */
export function readBrightHireCall(raw: unknown): BrightHireCall | null {
  if (!isRow(raw)) return null;
  const row = isRow(raw.fields) ? { ...raw.fields, call_id: raw.fields.call_id ?? raw.call_id } as Row : raw;
  const callId = str(row.call_id) ?? str(row.id);
  const seconds = num(row.call_timestamp_seconds);
  if (!callId || seconds === null) return null;
  const startedAt = new Date(seconds * 1000);
  if (!Number.isFinite(startedAt.getTime())) return null;
  const duration = num(row.call_duration_seconds);
  const status = str(row.status)?.toUpperCase() ?? null;
  // A 0 s length on a call not yet COMPLETED (processing, or status unknown) is not a known length.
  const unknownLength = duration === null || duration < 0 || (duration === 0 && status !== 'COMPLETED');
  return {
    callId,
    positionId: str(row.position_id),
    positionTitle: str(row.position_title),
    startedAt,
    durationSeconds: unknownLength ? null : Math.round(duration!),
    stage: label(str(row.stage)),
    type: label(str(row.type)),
    interviewerNames: namesOf(row.interviewer_names),
    status,
  };
}

/** A call the tool says failed to record: no recording exists, so it is not stored. */
export const brightHireCallFailed = (call: { status: string | null }) => call.status === 'FAILED';

/** BrightHire's `lookup` returns at most this many positions (unverified; see the header). */
export const LOOKUP_LIMIT = 15;

/**
 * How a position lookup ended: a requisition number, a position with none, a
 * position not in the answer (`capped` when the answer was full, so the
 * position may sit past the cap), or an answer with no positions list.
 */
export type PositionLookup =
  | { outcome: 'found'; reqNumber: string }
  | { outcome: 'no_requisition' | 'not_found' | 'capped' | 'no_list' | 'no_title'; reqNumber: null };

/**
 * A BrightHire position's Greenhouse requisition number: `lookup` by its
 * title, then ONLY the position whose id is this one (never a title guess).
 *
 * The lookup's candidate list is never read. BrightHire's `lookup` takes
 * only `query` and `limit` (checked 2026-12-09): no argument asks for
 * positions alone, so the reply carries a `candidates` array too. It is
 * dropped unread with the payload: only `positions` is looked at, and no
 * part of the reply is stored or logged.
 *
 * `lookup` answers at most LOOKUP_LIMIT positions. A common title can match
 * more; when a full answer does not hold the id the outcome is `capped`
 * (counted apart from `not_found`); the calls still store as no_req.
 */
export async function lookupBrightHirePosition(mcp: McpCaller, positionId: string, positionTitle: string | null): Promise<PositionLookup> {
  if (!positionTitle) return { outcome: 'no_title', reqNumber: null };
  const payload = toolPayload(await mcp.call('lookup', { query: positionTitle, limit: LOOKUP_LIMIT }));
  // Positions only; the candidates array is never touched.
  const positions = listIn(payload, ['positions']);
  if (!positions) return { outcome: 'no_list', reqNumber: null };
  const hit = positions.find(p => isRow(p) && str(p.id) === positionId) as Row | undefined;
  if (!hit) return { outcome: positions.length >= LOOKUP_LIMIT ? 'capped' : 'not_found', reqNumber: null };
  const reqNumber = str(hit.requisition_id) ?? str(hit.requisitionId) ?? str(hit.req_id);
  return reqNumber ? { outcome: 'found', reqNumber } : { outcome: 'no_requisition', reqNumber: null };
}

/** The requisition number alone; null for every way a lookup can miss. */
export async function resolveBrightHirePosition(mcp: McpCaller, positionId: string, positionTitle: string | null): Promise<string | null> {
  return (await lookupBrightHirePosition(mcp, positionId, positionTitle)).reqNumber;
}

export interface PositionMisses {
  /** Positions the title lookup did not return (stored as no_req). */
  notFound: number;
  /** Positions missing from a lookup answer that was full (LOOKUP_LIMIT): possibly past the cap (stored as no_req). */
  capped: number;
  /** Lookup replies with no positions list at all: a reply shape PlatoVue does not know. */
  noList: number;
  /** Lookups that failed (a tool error or unreadable reply): a miss for this sync, never a stopped sync. */
  failed: number;
}

/**
 * The total a BrightHire search reply says the query matches, when it says
 * one (unverified: read defensively, top level or one level into
 * `data`/`result`, numbers only); null otherwise.
 */
export function searchTotal(payload: unknown): number | null {
  const holders = isRow(payload) ? [payload, payload.data, payload.result].filter(isRow) : [];
  for (const holder of holders) {
    const total = holder.total;
    if (typeof total === 'number' && Number.isInteger(total) && total >= 0) return total;
  }
  return null;
}

/**
 * Lookups are cached per sync only when they answer: a failed lookup is
 * tried again in the next window (once per window), and the window that
 * holds a call whose lookup failed reports it (lookupFailed) so it is not
 * written.
 */
export function brightHireReader(mcp: McpCaller): RecordingReader & { positions: Map<string, string | null>; misses: PositionMisses } {
  const positions = new Map<string, string | null>();
  const misses: PositionMisses = { notFound: 0, capped: 0, noList: 0, failed: 0 };
  /** null with `failed` when this position's lookup failed in this window. */
  const reqNumberOf = async (call: BrightHireCall, counter: { requests: number }, failedHere: Set<string>): Promise<{ reqNumber: string | null; failed: boolean }> => {
    if (!call.positionId) return { reqNumber: null, failed: false };
    if (failedHere.has(call.positionId)) return { reqNumber: null, failed: true };
    if (!positions.has(call.positionId)) {
      if (call.positionTitle) counter.requests++;
      let found: PositionLookup;
      try {
        found = await lookupBrightHirePosition(mcp, call.positionId, call.positionTitle);
      } catch (err) {
        // One position's failed lookup holds back this window only; anything
        // else (time up, rate limit, sign-in, a changed connection) still stops the read.
        if (!(err instanceof ToolReplyError)) throw err;
        misses.failed++;
        // The tool answered and refused this position (an error reply): it
        // would refuse it on every sync, so it is a miss like an unknown
        // position (its calls read "no requisition") and the sync moves on.
        // Holding the window back for it would stall the sync for good.
        if (err.category === 'tool_error') {
          positions.set(call.positionId, null);
          return { reqNumber: null, failed: false };
        }
        // A reply that never arrived whole (network, HTTP, unreadable): never
        // cached, the next window asks again, and this window is held back.
        failedHere.add(call.positionId);
        return { reqNumber: null, failed: true };
      }
      if (found.outcome === 'not_found') misses.notFound++;
      if (found.outcome === 'capped') misses.capped++;
      if (found.outcome === 'no_list') misses.noList++;
      positions.set(call.positionId, found.reqNumber);
    }
    return { reqNumber: positions.get(call.positionId) ?? null, failed: false };
  };
  const readPiece = async (window: SyncWindow, counter: { requests: number; skipped: number }): Promise<{ calls: BrightHireCall[]; truncated: boolean }> => {
    const calls: BrightHireCall[] = [];
    // Rows the pages returned (unreadable ones too) against the total the tool reports.
    let collected = 0;
    let total: number | null = null;
    for (let page = 0; page <= BRIGHTHIRE_MAX_PAGE; page++) {
      counter.requests++;
      const payload = toolPayload(await mcp.call('search', brightHireSearchArgs(window, page)));
      const results = listIn(payload, ['results', 'calls', 'interviews', 'items']);
      if (!results) throw new ToolReplyError('unreadable_reply');
      total = searchTotal(payload) ?? total;
      collected += results.length;
      for (const raw of results) {
        const call = readBrightHireCall(raw);
        if (call) calls.push(call); else counter.skipped++;
      }
      // With a total, page until it is reached or a page is empty (a tool
      // that quietly caps the page size below the limit still reads whole);
      // the piece is whole only when the rows add up to it. Without one, a
      // short page is the end.
      if (total !== null ? collected >= total || !results.length : results.length < BRIGHTHIRE_PAGE_LIMIT) {
        return { calls, truncated: total !== null && collected !== total };
      }
    }
    // Every page full: halve the window and read each half, down to an hour.
    const span = window.to.getTime() - window.from.getTime();
    if (span <= MIN_SPLIT_MS) return { calls, truncated: true };
    const mid = new Date(window.from.getTime() + Math.floor(span / 2));
    const older = await readPiece({ from: window.from, to: mid }, counter);
    const newer = await readPiece({ from: mid, to: window.to }, counter);
    return { calls: [...older.calls, ...newer.calls], truncated: older.truncated || newer.truncated };
  };
  return {
    positions,
    misses,
    async readWindow(window) {
      const counter = { requests: 0, skipped: 0 };
      const piece = await readPiece(window, counter);
      const seen = new Set<string>();
      const calls: RecordedCall[] = [];
      const failedHere = new Set<string>();
      let failed = 0;
      let lookupFailed = 0;
      for (const call of piece.calls) {
        // Each call belongs to the window holding its own start.
        if (!inWindow(window, call.startedAt) || seen.has(call.callId)) continue;
        seen.add(call.callId);
        if (brightHireCallFailed(call)) { failed++; continue; }
        const position = await reqNumberOf(call, counter, failedHere);
        if (position.failed) lookupFailed++;
        calls.push({
          recordingId: call.callId,
          startedAt: call.startedAt,
          durationSeconds: call.durationSeconds,
          stageLabel: call.stage,
          reqNumber: position.reqNumber,
          callType: call.type,
          interviewerNames: call.interviewerNames,
          interviewerEmails: [],
          recordingUrl: brightHireRecordingUrl(call.callId),
        });
      }
      return { calls, skipped: counter.skipped, truncated: piece.truncated, requests: counter.requests, failed, lookupFailed };
    },
  };
}

// ---- Metaview (unverified: read defensively) -------------------------------------

export const METAVIEW_RATIONALE = 'PlatoVue reads interview start times, interviewers, stage and requisition to confirm which booked interviews were held. No candidate names, transcripts or notes.';

export interface MetaviewFieldIds {
  stage: string | null;
  reqNumber: string | null;
  jobTitle: string | null;
}

/**
 * The ATS property names PlatoVue reads, compared whole after normalizing
 * (lower case, punctuation as spaces). Exact names only: a free-text field
 * such as "Stage notes" is never requested.
 */
export const METAVIEW_FIELD_NAMES: Record<keyof MetaviewFieldIds, readonly string[]> = {
  stage: ['interview stage', 'stage'],
  reqNumber: ['requisition id', 'req id', 'job requisition id', 'requisition number'],
  jobTitle: ['job title'],
};

export const normalizeFieldName = (name: string): string => name.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/** The default fields search_conversations asks for, beside the OSPT:* ATS properties found by name. */
export const METAVIEW_SEARCH_FIELDS = ['default:start_time', 'default:interviewer'] as const;

/** Fields never requested from Metaview (and any AI:* field): guardMcp refuses them. */
export const METAVIEW_FORBIDDEN_FIELDS = ['default:candidate', 'default:transcript', 'default:summary'] as const;

export async function readMetaviewAccount(mcp: McpCaller): Promise<{ label: string | null; isAdmin: boolean | null }> {
  const payload = toolPayload(await mcp.call('get_user_context', { rationale: METAVIEW_RATIONALE }));
  const root = isRow(payload) ? (isRow(payload.user) ? { ...payload, ...payload.user } : payload) : {};
  const label = str(root.email) ?? str(root.account) ?? str(root.organization_name) ?? null;
  const admin = root.is_admin ?? root.isAdmin ?? root.admin;
  return { label, isAdmin: typeof admin === 'boolean' ? admin : null };
}

/** The OSPT:* field ids for stage, requisition and job title, matched by exact (normalized) name. */
export async function discoverMetaviewFields(mcp: McpCaller): Promise<MetaviewFieldIds> {
  const payload = toolPayload(await mcp.call('list_fields', { rationale: METAVIEW_RATIONALE }));
  const fields = listIn(payload, ['fields', 'items', 'results']) ?? [];
  const found: MetaviewFieldIds = { stage: null, reqNumber: null, jobTitle: null };
  for (const field of fields) {
    if (!isRow(field)) continue;
    const id = str(field.id) ?? str(field.field_id) ?? str(field.key);
    const name = str(field.name) ?? str(field.label) ?? str(field.display_name) ?? '';
    if (!id || !id.startsWith('OSPT:')) continue;
    const normalized = normalizeFieldName(name);
    for (const key of ['reqNumber', 'jobTitle', 'stage'] as const) {
      if (!found[key] && METAVIEW_FIELD_NAMES[key].includes(normalized)) { found[key] = id; break; }
    }
  }
  return found;
}

/** One page of Metaview's search_conversations. The date filter's argument shape is unverified. */
export function metaviewSearchArgs(window: SyncWindow, fields: MetaviewFieldIds, offset: number) {
  return {
    rationale: METAVIEW_RATIONALE,
    only_show_recorded_conversations: true,
    fields: [...METAVIEW_SEARCH_FIELDS, ...[fields.stage, fields.reqNumber, fields.jobTitle].filter((f): f is string => !!f)],
    date_filter: { type: 'absolute', start: window.from.toISOString(), end: window.to.toISOString() },
    limit: METAVIEW_PAGE_LIMIT,
    offset,
  };
}

/** A field's value, whether the conversation carries fields flat, under `fields`/`properties`, or as [{id, value}]. */
function fieldValue(conversation: Row, id: string): unknown {
  if (id in conversation) return conversation[id];
  for (const key of ['fields', 'properties', 'values']) {
    const holder = conversation[key];
    if (isRow(holder) && id in holder) return holder[id];
    if (Array.isArray(holder)) {
      const entry = holder.find(e => isRow(e) && (e.id === id || e.field_id === id || e.key === id));
      if (isRow(entry)) return entry.value ?? entry.values;
    }
  }
  return undefined;
}

const scalar = (v: unknown): string | null => (Array.isArray(v) ? str(v[0]) : isRow(v) ? str(v.name) ?? str(v.value) ?? str(v.label) : str(v));

/** One conversation, by whitelist; null when it has no id or no valid start. */
export function readMetaviewConversation(raw: unknown, fields: MetaviewFieldIds): RecordedCall | null {
  if (!isRow(raw)) return null;
  const id = str(raw.id) ?? str(raw.conversation_id) ?? str(raw.conversationId);
  const startRaw = fieldValue(raw, 'default:start_time') ?? raw.start_time ?? raw.startTime;
  const startNum = num(startRaw);
  const startedAt = typeof startRaw === 'string' && startNum === null ? new Date(startRaw)
    : startNum !== null ? new Date(startNum < 1e12 ? startNum * 1000 : startNum) : null;
  if (!id || !startedAt || !Number.isFinite(startedAt.getTime())) return null;
  const interviewers = fieldValue(raw, 'default:interviewer') ?? raw.interviewers ?? raw.interviewer;
  // Only a field that says it is seconds is a duration; anything else stays unknown.
  const duration = num(raw.duration_seconds ?? raw.durationSeconds);
  const url = str(raw.url) ?? str(raw.link) ?? str(raw.conversation_url);
  return {
    recordingId: id,
    startedAt,
    durationSeconds: duration === null || duration < 0 ? null : Math.round(duration),
    stageLabel: fields.stage ? label(scalar(fieldValue(raw, fields.stage))) : null,
    reqNumber: fields.reqNumber ? label(scalar(fieldValue(raw, fields.reqNumber))) : null,
    callType: null,
    interviewerNames: namesOf(interviewers),
    interviewerEmails: emailsOf(interviewers),
    recordingUrl: url && /^https:\/\/([a-z0-9-]+\.)*metaview\.ai\//i.test(url) ? url : null,
  };
}

export function metaviewReader(mcp: McpCaller, fields: MetaviewFieldIds): RecordingReader {
  return {
    async readWindow(window) {
      const calls: RecordedCall[] = [];
      const seen = new Set<string>();
      let skipped = 0;
      let requests = 0;
      for (let page = 0; page < METAVIEW_MAX_PAGES; page++) {
        requests++;
        const payload = toolPayload(await mcp.call('search_conversations', metaviewSearchArgs(window, fields, page * METAVIEW_PAGE_LIMIT)));
        const results = listIn(payload, ['conversations', 'results', 'items']);
        if (!results) throw new ToolReplyError('unreadable_reply');
        for (const raw of results) {
          const call = readMetaviewConversation(raw, fields);
          if (!call) { skipped++; continue; }
          if (!inWindow(window, call.startedAt) || seen.has(call.recordingId)) continue;
          seen.add(call.recordingId);
          calls.push(call);
        }
        if (results.length < METAVIEW_PAGE_LIMIT) return { calls, skipped, truncated: false, requests };
      }
      return { calls, skipped, truncated: true, requests };
    },
  };
}

// ---- Matching context --------------------------------------------------------

/**
 * The req_number -> req_ids map, keys trimmed (the matcher trims the call's
 * number). A number can name several requisitions (a cloned or reopened
 * Greenhouse job keeps it): all of them, sorted, so their bookings pool.
 */
export function reqIdByNumberOf(reqs: Array<{ req_id: string; req_number: string | null }>): Map<string, string[]> {
  const map = new Map<string, Set<string>>();
  for (const req of reqs) {
    const key = (req.req_number ?? '').trim();
    if (key) (map.get(key) ?? map.set(key, new Set()).get(key)!).add(req.req_id);
  }
  return new Map([...map].map(([key, ids]) => [key, [...ids].sort()]));
}

/**
 * The matcher's context from server rows. A booking's requisition is its
 * application's (candidates.req_id), else the event's own req_id.
 */
export function buildMatchContext(
  rows: {
    reqs: Array<{ req_id: string; req_number: string | null }>;
    candidates: Array<{ candidate_id: string; req_id: string | null }>;
    events: Array<{ event_id: string; candidate_id: string; req_id?: string | null; event_type: string; metadata: Record<string, unknown> | null }>;
    users: MatchContext['users'];
  },
  bookingOf: (event: { event_id: string; candidate_id: string; event_type: string; metadata: Record<string, unknown> | null }, reqId: string) => InterviewBooking | null,
): MatchContext {
  const reqOfCandidate = new Map(rows.candidates.filter(c => c.req_id).map(c => [c.candidate_id, c.req_id as string]));
  const bookingsByReq = new Map<string, InterviewBooking[]>();
  for (const event of rows.events) {
    const reqId = reqOfCandidate.get(event.candidate_id) ?? event.req_id ?? null;
    if (!reqId) continue;
    const booking = bookingOf(event, reqId);
    if (!booking) continue;
    (bookingsByReq.get(reqId) ?? bookingsByReq.set(reqId, []).get(reqId)!).push(booking);
  }
  return { reqIdByNumber: reqIdByNumberOf(rows.reqs), bookingsByReq, users: rows.users };
}

// ---- One sync ------------------------------------------------------------------

export type MatchFn = (call: RecordedCall, context: MatchContext) => RecordingRow;

export interface SyncDeps {
  reader: RecordingReader;
  /** The matcher's context for the requisition numbers the calls carry, over the read range. */
  loadContext(reqNumbers: string[], range: SyncWindow): Promise<MatchContext>;
  match: MatchFn;
  /** Replace the window's rows (replace_interview_recordings_window). */
  writeWindow(window: SyncWindow, rows: RecordingRow[]): Promise<void>;
  /** False once no new window should start. */
  hasTime(): boolean;
}

export interface SyncResult {
  /** Every recent window read and written: last_synced_at may move. */
  recentComplete: boolean;
  /** The new synced_from, or null when coverage must not change. */
  syncedFrom: Date | null;
  /** The next history_cursor: a Date or null (start over) once the rotation window was written; undefined leaves it. */
  historyCursor?: Date | null;
  windowsWritten: number;
  /** Windows read but not written because they were not read whole (page cap, or rows short of the tool's total). */
  windowsTruncated: number;
  /** Windows read but not written because a call's requisition lookup failed (the next sync tries again). */
  windowsLookupFailed: number;
  /** Windows left for a later sync (time up, or a read that failed). */
  windowsLeft: number;
  calls: number;
  skipped: number;
  /** Calls the tool says failed to record (not stored). */
  failedCalls: number;
  requests: number;
  byStatus: Record<RecordingRow['match_status'], number>;
  /** Why reading stopped early, other than time: the category, and the error itself for the caller to act on. */
  stopCategory: SyncErrorCategory | null;
  stopError: unknown;
}

/**
 * Reads the plan's windows (recent first, then history, newest first, then
 * the rotation window) until time runs out or a read fails, matches every
 * call, and writes each window that was read whole. A window cut short,
 * still at the page cap, short of the tool's total, holding a call whose
 * requisition lookup failed, or whose read failed is never written: the
 * write replaces everything in the window, so a partial read would delete
 * recordings that are still there (or turn matched rows into no_req). A
 * failed read stops reading (the next window would likely fail the same
 * way) but the windows already read are written; the failure comes back as
 * stopCategory. A changed connection stops everything: nothing more is
 * written.
 */
export async function runRecordingSync(plan: SyncPlan, deps: SyncDeps): Promise<SyncResult> {
  const read: Array<{ window: SyncWindow; calls: RecordedCall[]; part: 'recent' | 'history' | 'rotation' }> = [];
  let truncated = 0;
  let lookupHeld = 0;
  let skipped = 0;
  let failedCalls = 0;
  let requests = 0;
  let stopped = false;
  let stopError: unknown = null;
  let recentOk = true;
  let historyContiguous = 0;
  let historyBroken = false;
  let rotationRead = false;
  const all = [
    ...plan.recent.map(w => ({ w, part: 'recent' as const })),
    ...plan.history.map(w => ({ w, part: 'history' as const })),
    ...(plan.rotation ? [{ w: plan.rotation, part: 'rotation' as const }] : []),
  ];
  let index = 0;
  for (; index < all.length; index++) {
    const { w, part } = all[index];
    if (part !== 'recent' && !recentOk) break;
    if (!deps.hasTime()) { stopped = true; break; }
    let res: WindowRead;
    try {
      res = await deps.reader.readWindow(w);
    } catch (err) {
      if (err instanceof ConnectionChanged) throw err;
      stopped = true;
      if (!(err instanceof SyncTimeUp)) stopError = err;
      break;
    }
    skipped += res.skipped;
    requests += res.requests;
    failedCalls += res.failed ?? 0; // fallback-ok: a reader that never sees failed calls reports none
    const heldForLookup = (res.lookupFailed ?? 0) > 0; // fallback-ok: a reader with no lookups (Metaview) reports none
    if (res.truncated || heldForLookup) {
      if (res.truncated) truncated++; else lookupHeld++;
      if (part === 'recent') recentOk = false; else if (part === 'history') historyBroken = true;
      continue;
    }
    read.push({ window: w, calls: res.calls, part });
    if (part === 'history' && !historyBroken) historyContiguous++;
    if (part === 'rotation') rotationRead = true;
  }
  const windowsLeft = all.length - index;
  if (stopped && index < plan.recent.length) recentOk = false;

  const byStatus: SyncResult['byStatus'] = { matched: 0, ambiguous: 0, no_booking: 0, no_req: 0 };
  let calls = 0;
  if (read.length) {
    const reqNumbers = [...new Set(read.flatMap(r => r.calls.map(c => c.reqNumber?.trim()).filter((n): n is string => !!n)))];
    const range = {
      from: new Date(Math.min(...read.map(r => r.window.from.getTime()))),
      to: new Date(Math.max(...read.map(r => r.window.to.getTime()))),
    };
    const context = await deps.loadContext(reqNumbers, range);
    for (const r of read) {
      const rows = r.calls.map(call => deps.match(call, context));
      for (const row of rows) byStatus[row.match_status]++;
      calls += rows.length;
      await deps.writeWindow(r.window, rows);
    }
  }
  const syncedFrom = recentOk
    ? (historyContiguous > 0 ? plan.history[historyContiguous - 1].from : plan.baseSyncedFrom)
    : null;
  const result: SyncResult = {
    recentComplete: recentOk, syncedFrom, windowsWritten: read.length, windowsTruncated: truncated, windowsLookupFailed: lookupHeld, windowsLeft,
    calls, skipped, failedCalls, requests, byStatus,
    stopCategory: stopError === null ? null : errorCategory(stopError), stopError,
  };
  // The rotation moves on (older) once its window is written; past the oldest it starts over.
  if (rotationRead && plan.rotation) result.historyCursor = plan.rotation.from.getTime() <= plan.historyStart.getTime() ? null : plan.rotation.from;
  return result;
}

/**
 * Why a sync counts as failed, as a fixed category: the error that stopped
 * reading, else 'lookup_failed' when a window was held back because a
 * requisition lookup failed; null for a sync that did not fail.
 */
export function syncFailure(result: SyncResult): SyncErrorCategory | null {
  return result.stopCategory ?? (result.windowsLookupFailed ? 'lookup_failed' : null);
}

/** The counts a sync reports beside its result, in fixed words (status_detail when the sync is healthy). */
export function syncNotes(result: SyncResult, providerLabel: string, misses: PositionMisses | null): string[] {
  const notes: string[] = [];
  if (result.windowsTruncated) notes.push(`${result.windowsTruncated} date range(s) could not be read whole from ${providerLabel} and were not updated.`);
  if (result.windowsLookupFailed) notes.push(`${result.windowsLookupFailed} date range(s) held a ${providerLabel} role whose lookup failed and were not updated.`);
  if (result.skipped) notes.push(`${result.skipped} call(s) came back in a shape PlatoVue could not read.`);
  if (result.failedCalls) notes.push(`${result.failedCalls} call(s) failed to record in ${providerLabel} and were left out.`);
  if (misses?.notFound) notes.push(`${misses.notFound} ${providerLabel} role(s) could not be matched to a requisition.`);
  if (misses?.capped) notes.push(`${misses.capped} ${providerLabel} role(s) share a title with too many others to find their requisition.`);
  if (misses?.noList) notes.push(`${misses.noList} ${providerLabel} role lookup(s) came back in a shape PlatoVue could not read.`);
  if (misses?.failed) notes.push(`${misses.failed} ${providerLabel} role lookup(s) failed (lookup_failed).`);
  return notes;
}

/**
 * The integration row's fields when a sync ends (the lease is freed beside
 * them). Coverage moves only when the recent range was written whole. A
 * read that failed, or a window held back by a failed lookup, sets status
 * 'error' with its category (syncFailure; the tokens stay: the scheduler
 * keeps trying); a complete sync sets 'connected' and clears the error, its
 * notes going to status_detail only. A sync that ran out of time without
 * failing leaves the status as it was.
 */
export function syncEndFields(result: SyncResult, notes: string[], nowIso: string): Record<string, unknown> {
  const fields: Record<string, unknown> = {};
  if (result.recentComplete) {
    fields.last_synced_at = nowIso;
    fields.synced_from = result.syncedFrom?.toISOString() ?? null;
  }
  if (result.historyCursor !== undefined) fields.history_cursor = result.historyCursor?.toISOString() ?? null;
  const failure = syncFailure(result);
  if (failure) {
    fields.status = 'error';
    fields.status_detail = failure;
    fields.last_sync_error = failure;
  } else if (result.recentComplete) {
    fields.status = 'connected';
    fields.status_detail = notes.length ? notes.join(' ') : null;
    fields.last_sync_error = null;
  }
  return fields;
}
