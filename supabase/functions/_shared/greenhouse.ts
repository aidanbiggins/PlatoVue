// Shared Greenhouse helpers, used by validate-key, discover, backfill, webhook
// and the Juicebox integration. Harvest itself is read through Harvest v3
// (greenhouseV3.ts); Greenhouse turned Harvest v1 keys off in October 2026.
//
// ============================================================================
// READ-ONLY GUARANTEE
// ============================================================================
// This integration is read-only against the Greenhouse Harvest API. We never
// create, update, archive, delete, or trigger any action on Greenhouse data.
//
// Enforcement:
//   1. The Harvest v3 client (greenhouseV3.ts) only GETs
//      harvest.greenhouse.io/v3, and asserts the host and path of every URL
//      it fetches, including absolute URLs taken from Link: rel="next"
//      pagination headers. Its sole POST is the OAuth token request to
//      https://auth.greenhouse.io/token. The stage-history client reads
//      through it and allows only its two v3 resources.
//   2. We do not implement and have no code path that calls Harvest's
//      mutating endpoints. They are not even referenced.
//   3. The webhook receiver (`greenhouse-webhook`) ingests deliveries from
//      Greenhouse. It does not call Greenhouse outbound at all.
//
// If a future change ever needs to write to Greenhouse, it should land as a
// dedicated, gated function with explicit per-action authorization — never
// by relaxing these clients.
// ============================================================================
//
// Responsibilities:
//   - The page result and error types the v3 client returns
//   - Link: rel="next" parsing
//   - HMAC-SHA256 signature verify for webhook payloads (timing-safe compare)
//   - Vault encryption for stored credentials
//   - A typed list of Harvest resources the integration consumes
//
// Deno runtime. No Node APIs. crypto.subtle is the canonical primitive.

// Resources we backfill, ordered as the spec requires. EEOC is gated by
// the per-org feature flag and skipped here unless explicitly requested.
export type HarvestResource =
  | 'offices'
  | 'departments'
  | 'users'
  | 'jobs'
  | 'job_stages'
  | 'job_posts'
  | 'candidates'
  | 'applications'
  | 'application_stages'
  | 'application_stage_history'
  | 'activity_feed'
  | 'scorecards'
  | 'scheduled_interviews'
  | 'offers'
  | 'sources'
  | 'eeoc'
  | 'custom_fields';

export const BACKFILL_ORDER: HarvestResource[] = [
  'offices',
  'departments',
  'users',
  'jobs',
  'job_stages',
  'job_posts',
  'applications',
  'candidates',
  'activity_feed',
  'scorecards',
  'scheduled_interviews',
  'offers',
  'application_stages',
  'application_stage_history',
];

// ----- Page result ------------------------------------------------------------

export interface HarvestPageResult<T> {
  rows: T[];
  /** rel="next" URL parsed from the Link header, or null when exhausted. */
  nextUrl: string | null;
  /** Useful for sample-hash verification on backfill completion. */
  rateLimit: {
    limit: number | null;
    remaining: number | null;
    reset: number | null;
  };
  status: number;
  requestId: string | null;
  responseHeaders: Record<string, string>;
}

// ----- Webhook signature verification ----------------------------------------

/**
 * Verify a Greenhouse webhook signature.
 *
 * Greenhouse header: `Signature: sha256 <hex>`. The body must be the
 * byte-identical raw payload — do NOT re-serialize. The MAC is HMAC-SHA256
 * over the raw body keyed by the per-hook secret. Comparison must be
 * timing-safe.
 */
export async function verifyWebhookSignature(
  rawBody: string,
  signatureHeader: string | null,
  secret: string,
): Promise<boolean> {
  if (!signatureHeader || !secret) return false;

  // Expected shape: "sha256 <hex>"
  const match = /^sha256\s+([0-9a-f]+)$/i.exec(signatureHeader.trim());
  if (!match) return false;
  const providedHex = match[1].toLowerCase();

  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const macBuf = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(rawBody));
  const computedHex = bufToHex(macBuf);

  return timingSafeEqualHex(computedHex, providedHex);
}

// ----- AES-GCM encrypt/decrypt (shared with ai-vault-crypto's blob shape) ----
//
// Same master key (AI_VAULT_MASTER_KEY) and same blob shape as
// supabase/functions/ai-vault-crypto/index.ts. Inlining here avoids an HTTP
// hop and the JWT-forwarding dance that ai-vault-crypto's auth check requires
// — Edge Functions that already have service-role access don't need to round
// trip a user session just to encrypt a credential they themselves fetched.

export interface EncryptedBlob {
  ciphertext: string;
  iv: string;
  version: number;
}

const IV_LENGTH = 12;
const CURRENT_VERSION = 1;

async function getMasterKey(): Promise<CryptoKey> {
  const b64 = Deno.env.get('AI_VAULT_MASTER_KEY');
  if (!b64) throw new Error('AI_VAULT_MASTER_KEY not configured');
  const bytes = base64ToBytes(b64);
  if (bytes.length !== 32) throw new Error('AI_VAULT_MASTER_KEY must be 32 bytes');
  return crypto.subtle.importKey('raw', bytes, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}

export async function encryptForVault(plaintext: string): Promise<EncryptedBlob> {
  const key = await getMasterKey();
  const iv = crypto.getRandomValues(new Uint8Array(IV_LENGTH));
  const ciphertext = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    new TextEncoder().encode(plaintext),
  );
  return {
    ciphertext: bytesToBase64(new Uint8Array(ciphertext)),
    iv: bytesToBase64(iv),
    version: CURRENT_VERSION,
  };
}

export async function decryptFromVault(blob: EncryptedBlob): Promise<string> {
  const key = await getMasterKey();
  const iv = base64ToBytes(blob.iv);
  const ciphertext = base64ToBytes(blob.ciphertext);
  const dec = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ciphertext);
  return new TextDecoder().decode(dec);
}

function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function bytesToBase64(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

// ----- Tenant fingerprint hashing -------------------------------------------

/**
 * Deterministic hash of a tenant's discoverable shape. Subsequent syncs
 * compare this against the persisted value to detect drift (custom field
 * additions, stage taxonomy changes, etc.).
 */
export async function fingerprintTenant(payload: unknown): Promise<string> {
  const canonical = canonicalize(payload);
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(canonical));
  return bufToHex(buf);
}

// ----- Helpers --------------------------------------------------------------

/**
 * Parse RFC 5988 Link header and return the rel="next" target or null.
 *
 *   Link: <https://harvest.greenhouse.io/v3/candidates?cursor=abc>; rel="next"
 */
export function parseNextLink(header: string | undefined): string | null {
  if (!header) return null;
  // Split on commas at the top level. Link entries don't embed commas inside
  // their URL portion (URLs are always wrapped in <>), so this is safe.
  const parts = header.split(/,\s*(?=<)/);
  for (const part of parts) {
    const m = /<([^>]+)>\s*;\s*rel\s*=\s*"?([^";]+)"?/i.exec(part.trim());
    if (m && m[2].toLowerCase() === 'next') return m[1];
  }
  return null;
}

function bufToHex(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

function timingSafeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

/**
 * Canonicalize a JSON-ish value to a deterministic string. Object keys are
 * sorted; arrays preserve order; primitives stringify directly. Used for
 * fingerprint hashing.
 */
function canonicalize(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) {
    return '[' + value.map(canonicalize).join(',') + ']';
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  return '{' + keys.map((k) => JSON.stringify(k) + ':' + canonicalize(obj[k])).join(',') + '}';
}

// ----- Errors ---------------------------------------------------------------

export class HarvestError extends Error {
  status: number;
  requestId: string | null;
  responseHeaders: Record<string, string>;
  constructor(args: {
    status: number;
    message: string;
    requestId: string | null;
    responseHeaders: Record<string, string>;
  }) {
    super(args.message);
    this.name = 'HarvestError';
    this.status = args.status;
    this.requestId = args.requestId;
    this.responseHeaders = args.responseHeaders;
  }
}

// ============================================================================
// Shared entity mapping (greenhouse-backfill ⇄ greenhouse-webhook)
// ============================================================================
// The scheduled backfill (delta passes every 10 min) and the live webhook
// receiver write the SAME rows for the same Greenhouse objects. Every
// derivation that turns a Harvest payload into a candidates/events column
// lives here, so the two writers cannot drift: if they derived a field
// differently, the next delta pass would overwrite whatever the webhook
// wrote and the dashboard would flip between two truths on every sync.
//
// The backfill is the reference implementation. Changing anything below
// changes BOTH writers by construction — that is the point.

/** Actor we stamp when Greenhouse doesn't tell us who did it. */
export const GH_UNKNOWN_ACTOR = 'gh-recruiter-unknown';

/** Deterministic row ids. One PlatoVue candidate == one Greenhouse application. */
export function ghCandidateId(applicationId: number | string): string {
  return `gh-app-${applicationId}`;
}
export function ghReqId(jobId: number | string): string {
  return `gh-job-${jobId}`;
}

/**
 * Canonical stage from a Greenhouse stage NAME.
 *
 * Minimal subset; full clustering lives in the Node-side mapping module and
 * the Phase 4 review UI. Edge Functions only need the canonical names for
 * inline persistence; non-matching stages persist as raw text.
 */
export function mapStageName(name: string): string | null {
  const n = name.toLowerCase();
  if (/hired/.test(n)) return 'HIRED';
  if (/withdr/.test(n)) return 'WITHDREW';
  if (/rejected/.test(n)) return 'REJECTED';
  if (/debrief|final|executive\s*review/.test(n)) return 'FINAL';
  if (/offer/.test(n)) return 'OFFER';
  if (/onsite|on-site|panel|team\s*interview|technical|coding|take[\s-]*home/.test(n)) return 'ONSITE';
  // The hiring manager's résumé review is their first look: HM screen (owner decision 2026-10-05, reversing 2026-09-23).
  if (/\b(?:hiring\s*manager|hm)\s*(?:r[eé]sum[eé]\s*)?review\b/.test(n)) return 'HM_SCREEN';
  if (/hiring\s*manager|hm\s*screen|hm\s*phone/.test(n)) return 'HM_SCREEN';
  if (/phone\s*screen|recruiter\s*screen|initial\s*screen|prescreen/.test(n)) return 'SCREEN';
  if (/application\s*review|new\s*application|applied/.test(n)) return 'APPLIED';
  if (/lead|prospect|sourced|contacted/.test(n)) return 'LEAD';
  return null;
}

/**
 * Resolve an application's canonical stage exactly the way the backfill does:
 * the tenant's own stage mapping by stage id, then by stage name, then the
 * inline regex, then (for prospects/drafts with no stage at all but an
 * applied_at) APPLIED. Returns null when nothing matches — the caller keeps
 * the raw stage text rather than blanking the column.
 */
export function resolveCanonicalStage(opts: {
  stageId?: string | number | null;
  stageName?: string | null;
  appliedAt?: string | null;
  stageMap?: Map<string, string> | null;
  stageNameMap?: Map<string, string> | null;
}): string | null {
  const rawStageName = opts.stageName ?? '';
  const rawStageId = opts.stageId != null ? String(opts.stageId) : null;
  let canonical: string | null =
    (rawStageId ? opts.stageMap?.get(rawStageId) : undefined) ??
    (rawStageName ? opts.stageNameMap?.get(rawStageName.trim().toLowerCase()) : undefined) ??
    mapStageName(rawStageName) ??
    null;
  if (!canonical && !rawStageName && opts.appliedAt) canonical = 'APPLIED';
  return canonical;
}

export interface GhApplicationOutcomeInput {
  status?: string | null;
  rejected_at?: string | null;
  rejection_reason?: { name?: string | null; type?: { name?: string | null } | null } | null;
}

export interface GhApplicationOutcome {
  isHired: boolean;
  /** Greenhouse status is 'rejected' — covers company rejections, withdrawals AND transfers. */
  isRejectedStatus: boolean;
  /** Company rejected the candidate. */
  isRejected: boolean;
  /** Candidate withdrew. */
  isWithdrew: boolean;
  /** The application was closed because the person was moved to another req. Not a rejection. */
  isTransferred: boolean;
  /** Exactly the CandidateDisposition values ('Withdrawn', not 'Withdrew'). */
  disposition: 'Hired' | 'Rejected' | 'Withdrawn' | 'Transferred' | 'Active';
  rejectedAt: string | null;
  withdrawnAt: string | null;
  transferredAt: string | null;
  rejectionReason: string | null;
  rawStatus: string | null;
}

/**
 * Rejection reasons that mean "moved to another req", not "we said no".
 * Greenhouse closes the old application with a rejection when a recruiter
 * moves someone to a different job; the reason is the only record of it.
 * Tenants phrase it as "On another job", "another req/role/position" or
 * "moved to".
 */
export const GH_TRANSFER_REASON = /\banother (job|req|requisition|role|position|opening)\b|\bmoved to\b|\btransferred\b/i;

/**
 * Disposition + terminal timestamps + raw_status for one Greenhouse
 * application.
 *
 * Greenhouse uses rejected_at + rejection_reason for BOTH company-rejects and
 * candidate-withdrawals. rejection_reason.type.name is one of exactly
 * "We rejected them" (company rejected), "They rejected us" (candidate
 * withdrew), or "None Specified". A reason NAME mentioning withdrawal is
 * honoured too. "None Specified" and missing are treated as company
 * rejections: Greenhouse's reject action is company-initiated by default.
 *
 * raw_status is the ATS outcome string the client's hire classifier reads:
 * the Greenhouse application status, plus the rejection reason when the ATS
 * recorded one, as `"<status>: <reason>"` (e.g. "hired", "active",
 * "rejected: Position filled", "rejected: Candidate withdrew"). Reason names
 * are taxonomy labels, never personal data — no candidate name, email or
 * free text is ever written here.
 *
 * No timestamp is invented: hired_at is owned by the offers pass (the
 * offer's resolved_at, the acceptance; its start_date is planned_start_at),
 * and rejected_at / withdrawn_at both come from application.rejected_at.
 */
export function classifyApplicationOutcome(
  app: GhApplicationOutcomeInput,
  statusOverride?: string,
): GhApplicationOutcome {
  const status = (statusOverride ?? app.status ?? '').trim();
  const isHired = status.toLowerCase() === 'hired';
  const isRejectedStatus = status.toLowerCase() === 'rejected';
  const rejectionTypeName = (app.rejection_reason?.type?.name ?? '').trim().toLowerCase();
  const rejectionName = (app.rejection_reason?.name ?? '').trim().toLowerCase();
  const isTransferred = isRejectedStatus && GH_TRANSFER_REASON.test(rejectionName);
  const isWithdrew =
    isRejectedStatus && !isTransferred && (rejectionTypeName === 'they rejected us' || /withdr/.test(rejectionName));
  const isRejected = isRejectedStatus && !isWithdrew && !isTransferred;

  const reasonLabel = app.rejection_reason?.name?.trim() || null;
  const rawStatus = status ? (reasonLabel ? `${status}: ${reasonLabel}` : status) : null;

  return {
    isHired,
    isRejectedStatus,
    isRejected,
    isWithdrew,
    isTransferred,
    disposition: isHired ? 'Hired' : isTransferred ? 'Transferred' : isWithdrew ? 'Withdrawn' : isRejected ? 'Rejected' : 'Active',
    rejectedAt: isRejected ? app.rejected_at ?? null : null,
    withdrawnAt: isWithdrew ? app.rejected_at ?? null : null,
    transferredAt: isTransferred ? app.rejected_at ?? null : null,
    rejectionReason: isRejectedStatus ? reasonLabel : null,
    rawStatus,
  };
}

/**
 * One events row. The id is deterministic and org-scoped by the
 * (event_id, organization_id) conflict target, so the same Greenhouse fact
 * re-ingested by either writer updates one row instead of adding a second.
 */
export function ghEventRow(
  organizationId: string,
  candidateId: string,
  reqId: string,
  eventType: string,
  fromStage: string | null,
  toStage: string,
  ts: string,
  kind: string,
): Record<string, unknown> {
  const t = new Date(ts).getTime();
  return {
    organization_id: organizationId,
    event_id: `gh-evt-${candidateId.replace('gh-app-', '')}-${kind}-${t}`,
    candidate_id: candidateId,
    req_id: reqId,
    event_type: eventType,
    from_stage: fromStage,
    to_stage: toStage,
    actor_user_id: GH_UNKNOWN_ACTOR,
    event_at: ts,
    metadata_json: null,
  };
}

/**
 * Stage-entry event id: ONE row per (application, canonical stage), so the
 * interview pass and the webhook converge on the same row instead of
 * writing one stage entry per delivery.
 */
export function ghStageEventId(applicationId: number | string, canonicalStage: string): string {
  return `gh-evt-${applicationId}-stage-${canonicalStage}`;
}

/** Minimal structural type for the supabase-js client bits we use. */
export interface GhUpsertClient {
  from(table: string): {
    upsert(
      rows: Array<Record<string, unknown>>,
      opts: { onConflict: string; defaultToNull?: boolean },
    ): PromiseLike<{ error: { message: string } | null }>;
  };
}

/**
 * Rows grouped by their exact set of keys, in first-seen order.
 *
 * PostgREST upserts a batch over the UNION of its rows' keys, and with
 * defaultToNull: false a row that omits one of those keys gets the column's
 * default (null) on the update side. Measured 2026-10-19: a batch of
 * [{a, extended}, {b, extended, accepted}] cleared a's stored acceptance.
 * Upserting each shape on its own keeps the promise "a column the row does
 * not carry is left as stored".
 */
export function groupRowsByShape(rows: Array<Record<string, unknown>>): Array<Array<Record<string, unknown>>> {
  const groups = new Map<string, Array<Record<string, unknown>>>();
  for (const row of rows) {
    const shape = Object.keys(row).sort().join('\u0000');
    const group = groups.get(shape);
    if (group) group.push(row); else groups.set(shape, [row]);
  }
  return [...groups.values()];
}

/**
 * Upsert that survives schema drift: when PostgREST reports a missing column
 * (a migration hasn't landed in this tenant yet), drop the offending column
 * and retry. Mirrors the per-column logic at dbService.ts:469.
 *
 * With defaultToNull: false (write only the columns each row carries) rows of
 * different shapes go up as separate upserts (groupRowsByShape).
 */
export async function ghResilientUpsert(
  admin: GhUpsertClient,
  table: string,
  rows: Array<Record<string, unknown>>,
  opts: { onConflict: string; defaultToNull?: boolean },
  label: string,
): Promise<void> {
  if (opts.defaultToNull === false) {
    const groups = groupRowsByShape(rows);
    if (groups.length > 1) {
      // Each group is one shape, so the recursive call upserts it in one go.
      for (const group of groups) await ghResilientUpsert(admin, table, group, opts, label);
      return;
    }
  }
  let payload = rows;
  const maxStrips = 8; // safety bound; phantom columns should be few
  for (let attempt = 0; attempt <= maxStrips; attempt++) {
    const { error } = await admin.from(table).upsert(payload, opts);
    if (!error) return;
    const match = error.message.match(/Could not find the '([^']+)' column/);
    if (!match) {
      throw new Error(`${label}: ${error.message}`);
    }
    const missing = match[1];
    console.warn(
      `[${label}] '${missing}' column not found in '${table}' — stripping and retrying. ` +
        `Add the column via migration to persist this field.`,
    );
    payload = payload.map((row) => {
      const { [missing]: _drop, ...rest } = row;
      return rest;
    });
  }
  throw new Error(`${label}: exceeded ${maxStrips} column strips, schema drift is too large to recover`);
}
