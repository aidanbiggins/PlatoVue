// greenhouse-webhook
//
// Receives Greenhouse Harvest webhook deliveries. Verifies HMAC-SHA256 of
// the raw body against the per-org webhook secret, dedupes by
// `Greenhouse-Event-ID`, persists to gh_webhook_deliveries, and applies the
// event to the funnel state (only the funnel-critical event types in v1;
// others are logged for follow-on processing).
//
// Routing: Greenhouse delivers to a single URL per webhook subscription. We
// expect the org admin to configure the URL with a `?org=<organization_id>`
// query param when they create the webhook subscription in Greenhouse Dev
// Center (see the runbook). The receiver pulls the secret for that org and
// verifies. If the URL has no org param we 400.
//
// We deliberately return 200 even for duplicates (dedupe-on-delivery-id is
// our idempotency guarantee — re-deliveries from Greenhouse's 7-attempt
// retry policy should NOT 4xx, that just triggers more retries).

import { serve } from 'https://deno.land/std@0.177.0/http/server.ts';
import { processWebhookDelivery } from '../_shared/webhookDelivery.ts';
import { createClient, SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2';
import {
  verifyWebhookSignature,
  decryptFromVault,
  // Row shaping is shared with greenhouse-backfill. The backfill is the
  // reference writer: every 10 minutes a delta pass rewrites the same rows,
  // so anything this receiver derives differently would be overwritten and
  // the dashboard would flip between two truths between syncs.
  ghCandidateId,
  ghReqId,
  ghEventRow,
  ghStageEventId,
  ghResilientUpsert,
  GH_UNKNOWN_ACTOR,
  resolveCanonicalStage,
  classifyApplicationOutcome,
} from '../_shared/greenhouse.ts';
import { normalizeName } from '../_shared/candidateNames.ts';
import { recordNameAccess, storeCandidateNames, tombstoneCandidateNames } from '../_shared/candidateNamesStore.ts';

// Greenhouse webhooks come from a known set of IP ranges. CORS doesn't
// apply (server-to-server), so we skip the shared CORS helper.

serve(async (req: Request) => {
  if (req.method !== 'POST') {
    return new Response('POST required', { status: 405 });
  }

  const url = new URL(req.url);
  const organizationId = url.searchParams.get('org');
  if (!organizationId) {
    return new Response(JSON.stringify({ error: 'org query param required' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  // CRITICAL: capture the raw byte-identical body before any parsing.
  // The HMAC is over the exact bytes Greenhouse sent. JSON.parse → JSON
  // .stringify round-trip will mutate whitespace and break verification.
  const rawBody = await req.text();
  const signatureHeader = req.headers.get('signature') ?? req.headers.get('Signature');
  const deliveryId =
    req.headers.get('greenhouse-event-id') ??
    req.headers.get('Greenhouse-Event-ID') ??
    null;

  if (!deliveryId) {
    return new Response(JSON.stringify({ error: 'Greenhouse-Event-ID header missing' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
  const admin = createClient(supabaseUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  // Load encrypted webhook secret for this org
  const { data: integ } = await admin
    .from('gh_integrations')
    .select('encrypted_webhook_secret, names_ingest_enabled')
    .eq('organization_id', organizationId)
    .maybeSingle();

  if (!integ?.encrypted_webhook_secret) {
    // Nothing can be verified, so nothing is stored: an unauthenticated
    // caller must not be able to fill the delivery log, and the response
    // must not reveal whether the org has a webhook configured.
    console.warn('[webhook] delivery for org without a webhook secret rejected');
    return new Response(JSON.stringify({ error: 'unauthorized' }), {
      status: 401,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  let webhookSecret: string;
  try {
    webhookSecret = await decryptFromVault(integ.encrypted_webhook_secret);
  } catch (err) {
    console.error('[webhook] decrypt failed', err);
    return new Response(JSON.stringify({ error: 'decrypt failed' }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  // Verify signature
  const sigOk = await verifyWebhookSignature(rawBody, signatureHeader, webhookSecret);
  if (!sigOk) {
    await recordDelivery(admin, organizationId, deliveryId, rawBody, signatureHeader, false, 'invalid_signature', null);
    return new Response(JSON.stringify({ error: 'unauthorized' }), {
      status: 401,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  // Parse payload AFTER signature verify
  let payload: { action?: string; payload?: Record<string, unknown> };
  try {
    payload = JSON.parse(rawBody);
  } catch {
    await recordDelivery(admin, organizationId, deliveryId, rawBody, signatureHeader, true, 'failed', 'invalid JSON');
    return new Response(JSON.stringify({ error: 'invalid JSON' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json' },
    });
  }
  const action = payload.action ?? 'unknown';

  const result = await processWebhookDelivery(
    admin,
    organizationId,
    deliveryId,
    action,
    redactPii(payload),
    signatureHeader,
    () => applyWebhookEvent(admin, organizationId, action, payload.payload ?? {}, (integ as { names_ingest_enabled?: boolean | null }).names_ingest_enabled === true),
  );

  return new Response(JSON.stringify(result.body), {
    status: result.status,
    headers: {
      'Content-Type': 'application/json',
      ...(result.status === 503 ? { 'Retry-After': '5' } : {}),
    },
  });
});

async function recordDelivery(
  admin: SupabaseClient,
  organizationId: string,
  deliveryId: string,
  rawBody: string,
  signature: string | null,
  signatureOk: boolean,
  status: string,
  error: string | null,
): Promise<void> {
  await admin.from('gh_webhook_deliveries').insert({
    organization_id: organizationId,
    delivery_id: deliveryId,
    event_action: 'unverified',
    signature_ok: signatureOk,
    signature_received: signature,
    // An unverified or unparsable body is stored as its size only.
    payload: safeRedactedPayload(rawBody),
    status,
    error,
  });
}

/**
 * An unverified body is stored as its size only: nothing an attacker or a
 * misrouted sender wrote is kept.
 */
function safeRedactedPayload(rawBody: string): unknown {
  return { unverified: true, bytes: rawBody.length };
}

/**
 * What a stored delivery keeps: ids, statuses and timestamps, enough to see
 * which object an event touched and retry it. Everything else is dropped,
 * including any field this list has never heard of, so a new free-text field
 * in Greenhouse's payload (a headline, a note, a custom field) cannot turn
 * the delivery log into a second copy of people's names.
 */
const DELIVERY_CONTAINERS = new Set([
  'payload', 'application', 'applications', 'candidate', 'person', 'offer', 'job', 'jobs',
  'current_stage', 'previous_stage', 'stage', 'interview', 'scheduled_interview', 'prospect_detail',
]);
/** Greenhouse ids are numbers; a string id is kept only when it is one. */
const DELIVERY_ID = /^\d{1,20}$/;
const DELIVERY_STATUS = /^[A-Za-z_ ]{1,40}$/;
const DELIVERY_TIME = /^\d{4}-\d{2}-\d{2}(?:[T ][0-9:.]+(?:Z|[+-]\d{2}:?\d{2})?)?$/;

function keepDeliveryValue(key: string, value: unknown): unknown {
  const idLike = key === 'id' || key.endsWith('_id');
  const idsLike = key.endsWith('_ids');
  if (idLike) {
    if (typeof value === 'number' && Number.isFinite(value)) return value;
    if (typeof value === 'string' && DELIVERY_ID.test(value)) return value;
    return undefined;
  }
  if (idsLike && Array.isArray(value)) {
    return value.filter((v) => (typeof v === 'number' && Number.isFinite(v)) || (typeof v === 'string' && DELIVERY_ID.test(v)));
  }
  if ((key === 'status' || key === 'action') && typeof value === 'string' && DELIVERY_STATUS.test(value)) return value;
  if ((key.endsWith('_at') || key.endsWith('_date')) && typeof value === 'string' && DELIVERY_TIME.test(value)) return value;
  if (typeof value === 'boolean' && (key === 'prospect' || key.startsWith('is_'))) return value;
  return undefined;
}

function redactPii(obj: unknown): unknown {
  if (Array.isArray(obj)) {
    return obj.map((item) => redactPii(item)).filter((item) => item !== undefined);
  }
  if (obj === null || typeof obj !== 'object') return undefined;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
    const kept = DELIVERY_CONTAINERS.has(k) && v !== null && typeof v === 'object'
      ? redactPii(v)
      : keepDeliveryValue(k, v);
    if (kept !== undefined) out[k] = kept;
  }
  return out;
}


// ---------------------------------------------------------------------------
// Applying a delivery to the funnel
// ---------------------------------------------------------------------------
//
// greenhouse-backfill runs a delta pass over /applications, /offers and
// /scheduled_interviews every ~10 minutes and rewrites the same rows this
// receiver writes. So this file may only ever write what the backfill would
// write for the same Greenhouse object: same canonical stage resolution,
// same disposition split, same terminal timestamps, same deterministic event
// ids. Anything else shows up as a value that changes back on the next sync.
//
// Two rules follow from that:
//   1. Derivations live in _shared/greenhouse.ts and are called by both.
//   2. We only write a column when the delivery actually carries the field
//      behind it. A webhook payload that omits `source` must not blank the
//      source the backfill resolved from /sources.
//
// Timestamps come from the payload, never from the clock: a delivery is not
// evidence of when something happened in Greenhouse.

interface GhWebhookApplication {
  id?: number | string;
  /**
   * Greenhouse's person id for this application. Some payloads carry it flat
   * as `candidate_id`, others nest it under `candidate.id`; both are read.
   * Used only to deep-link back to Greenhouse — never a PII field.
   */
  candidate_id?: number | string | null;
  candidate?: { id?: number | string | null; first_name?: string | null; last_name?: string | null } | null;
  status?: string | null;
  applied_at?: string | null;
  last_activity_at?: string | null;
  rejected_at?: string | null;
  current_stage?: { id?: number | string; name?: string } | null;
  rejection_reason?: { name?: string | null; type?: { name?: string | null } | null } | null;
  jobs?: Array<{ id?: number | string }>;
  credited_to?: { id?: number | string | null } | null;
  prospect?: boolean | null;
  source?: { public_name?: string | null; source_type?: { name?: string | null } | null } | null;
}

interface GhWebhookOffer {
  status?: string | null;
  sent_at?: string | null;
  resolved_at?: string | null;
  start_date?: string | null;
  /** Some Greenhouse offer payloads spell the start date `starts_at`. */
  starts_at?: string | null;
}

/**
 * Apply a single webhook event.
 *
 * Funnel-critical actions we fan out:
 *   - candidate_stage_change   → candidate row + one stage-entry event
 *   - hire_candidate           → candidate row (disposition Hired) + offer facts
 *   - reject_candidate         → candidate row (Rejected / Withdrawn) + event
 *   - unreject_candidate       → candidate row back to Active, terminals cleared
 *   - offer_created / offer_updated / offer_approved → offer facts + events
 *
 * Other actions are recorded in gh_webhook_deliveries for audit but not
 * applied to entities.
 */
/**
 * Greenhouse's privacy events, in the shapes its webhook contract documents
 * (https://docs.greenhouse.io/webhooks.html#candidate-events):
 *   candidate_anonymized  payload.candidate_id
 *   delete_candidate      payload.person.id
 *   merge_candidate       payload.person.id merged into payload.person.new_candidate_id
 * The older guesses (merge_candidates, candidate.id, a flat id) are still
 * read so a replayed delivery from before this fix is handled the same way.
 */
const FORGET_ACTIONS = new Set(['candidate_anonymized', 'delete_candidate', 'merge_candidate', 'merge_candidates']);

/**
 * Greenhouse forgot a person: forget the name here too. Always applied,
 * whether or not name ingestion is on, because a tombstone must exist before
 * any later ingest could bring the name back. Application rows are kept
 * (the funnel is not personal data); only the name store changes.
 *
 * A privacy event this function cannot act on throws, so the delivery is
 * recorded as failed (and Greenhouse retries it) rather than as processed.
 */
async function forgetPerson(
  admin: SupabaseClient,
  organizationId: string,
  action: string,
  payload: Record<string, unknown>,
): Promise<void> {
  const idOf = (value: unknown): string => {
    const id = value == null ? '' : String(value).trim();
    return /^\d{1,20}$/.test(id) ? id : '';
  };
  const p = payload as {
    id?: unknown; candidate_id?: unknown; candidate?: { id?: unknown } | null;
    person?: { id?: unknown; new_candidate_id?: unknown } | null;
    primary?: { id?: unknown } | null; primary_candidate_id?: unknown;
    duplicate?: { id?: unknown } | null; duplicate_candidate?: { id?: unknown } | null; duplicate_candidate_id?: unknown;
  };
  if (action === 'merge_candidate' || action === 'merge_candidates') {
    const merged = idOf(p.person?.id ?? p.duplicate?.id ?? p.duplicate_candidate?.id ?? p.duplicate_candidate_id);
    const kept = idOf(p.person?.new_candidate_id ?? p.candidate?.id ?? p.primary?.id ?? p.primary_candidate_id);
    if (!merged || !kept || merged === kept) throw new Error(`${action}: payload without both person ids`);
    await tombstoneCandidateNames(admin, organizationId, [`gh:${merged}`]);
    // The merged person's applications now belong to the person kept.
    const { error } = await admin.from('candidates').update({ ats_candidate_id: kept }).eq('organization_id', organizationId).eq('ats_candidate_id', merged);
    if (error) throw new Error(`${action}: could not move applications to the kept person`);
    await recordNameAccess(admin, organizationId, null, 'anonymize', { personKeys: [`gh:${merged}`], reason: action });
    return;
  }
  const id = idOf(p.person?.id ?? p.candidate_id ?? p.candidate?.id ?? p.id);
  if (!id) throw new Error(`${action}: payload without a person id`);
  await tombstoneCandidateNames(admin, organizationId, [`gh:${id}`]);
  await recordNameAccess(admin, organizationId, null, 'anonymize', { personKeys: [`gh:${id}`], reason: action });
}

async function applyWebhookEvent(
  admin: SupabaseClient,
  organizationId: string,
  action: string,
  payload: Record<string, unknown>,
  namesIngestEnabled = false,
): Promise<void> {
  if (FORGET_ACTIONS.has(action)) {
    await forgetPerson(admin, organizationId, action, payload);
    return;
  }
  const HANDLED = new Set([
    'candidate_stage_change',
    'hire_candidate',
    'reject_candidate',
    'unreject_candidate',
    'offer_created',
    'offer_updated',
    'offer_approved',
  ]);
  if (!HANDLED.has(action)) return;

  const application = (payload as { application?: GhWebhookApplication }).application;
  if (!application) return;
  const appId = application.id;
  if (appId == null) return;
  const jobId = application.jobs?.[0]?.id;
  if (jobId == null) return;
  const candidateId = ghCandidateId(appId);
  const reqId = ghReqId(jobId);

  // Same tenant stage taxonomy the backfill uses, so a custom stage name
  // ("VP Approved (Salary)") clusters identically in both writers.
  const { stageMap, stageNameMap } = await loadStageMaps(admin, organizationId);
  const rawStageName = application.current_stage?.name ?? '';
  const canonical = resolveCanonicalStage({
    stageId: application.current_stage?.id ?? null,
    stageName: rawStageName,
    appliedAt: application.applied_at ?? null,
    stageMap,
    stageNameMap,
  });

  // The action tells us the outcome when the payload's own status field is
  // absent; when it is present we trust it, exactly like the backfill.
  const statusOverride = statusOverrideFor(action, application.status);
  const outcome = classifyApplicationOutcome(application, statusOverride);
  const hasStatus = outcome.rawStatus != null;

  const candidateRow: Record<string, unknown> = {
    organization_id: organizationId,
    candidate_id: candidateId,
    req_id: reqId,
  };
  // Greenhouse person id, when the delivery carried one. Written only when
  // present so a payload without it cannot blank a value the backfill set.
  const atsCandidateId = application.candidate_id ?? application.candidate?.id ?? null;
  if (atsCandidateId != null) candidateRow.ats_candidate_id = String(atsCandidateId);
  const stageValue = canonical ?? rawStageName;
  if (stageValue) candidateRow.current_stage = stageValue;
  candidateRow.current_stage_entered_at = null;
  if (application.applied_at) candidateRow.applied_at = application.applied_at;
  // credited_to is Greenhouse's SOURCE credit (sourcer / referrer), not the
  // recruiter; outcomes belong to the req's responsible recruiter.
  if (application.credited_to?.id != null) {
    candidateRow.sourced_by_id = `gh-recruiter-${application.credited_to.id}`;
    candidateRow.credited_to_id = null;
  }
  if (typeof application.prospect === 'boolean') candidateRow.is_prospect = application.prospect;
  const sourceName = application.source?.public_name ?? application.source?.source_type?.name ?? null;
  if (sourceName) {
    candidateRow.source = sourceName;
    candidateRow.raw_source = sourceName;
  }
  if (hasStatus) {
    // Disposition and the terminal timestamps are one decision: writing them
    // apart would leave, say, disposition=Rejected with a stale withdrawn_at.
    candidateRow.disposition = outcome.disposition;
    candidateRow.rejected_at = outcome.rejectedAt;
    candidateRow.withdrawn_at = outcome.withdrawnAt;
    candidateRow.transferred_at = outcome.transferredAt;
    candidateRow.rejection_reason = outcome.rejectionReason;
    // "<status>: <rejection reason>" when the ATS recorded one, else the bare
    // status. Reason names are taxonomy labels, never personal data.
    candidateRow.raw_status = outcome.rawStatus;
  }

  // defaultToNull: false — only the columns above are written, so hired_at,
  // offer_* and source_type resolved by the backfill survive this upsert.
  await ghResilientUpsert(
    admin,
    'candidates',
    [candidateRow],
    { onConflict: 'candidate_id,organization_id', defaultToNull: false },
    'webhook candidate upsert failed',
  );

  // The person's name, only behind the org's switch, only into the store.
  if (namesIngestEnabled && atsCandidateId != null) {
    const name = normalizeName(`${application.candidate?.first_name ?? ''} ${application.candidate?.last_name ?? ''}`);
    if (name) {
      try {
        await storeCandidateNames(admin, organizationId, [{ personKey: `gh:${String(atsCandidateId)}`, name }]);
      } catch (err) {
        console.error('[webhook] name store failed', err instanceof Error ? err.message : 'error');
      }
    }
  }

  if (action === 'candidate_stage_change') {
    await writeStageEntryEvent(
      admin,
      organizationId,
      appId,
      candidateId,
      reqId,
      canonical,
      application.applied_at ?? null,
      application.last_activity_at ?? null,
    );
    return;
  }

  if (action === 'reject_candidate') {
    // Terminal event, timestamped from the application. No rejected_at means
    // no event: the delta pass will emit it once Greenhouse fills the field.
    const at = application.rejected_at ?? null;
    if (!at) return;
    if (outcome.isWithdrew) {
      await upsertEvents(admin, [
        ghEventRow(organizationId, candidateId, reqId, 'CANDIDATE_WITHDREW', canonical, 'WITHDREW', at, 'withdrew'),
      ]);
    } else if (outcome.isRejected) {
      await upsertEvents(admin, [
        ghEventRow(organizationId, candidateId, reqId, 'REJECTION_SENT', canonical, 'REJECTED', at, 'rejected'),
      ]);
    }
    // A transfer (moved to another req) is not a rejection: no terminal event.
    return;
  }

  // hire_candidate and the offer_* actions carry the offer object; both are
  // handled by the same offer mapper the backfill's /offers pass implements.
  const offer = (payload as { offer?: GhWebhookOffer }).offer;
  if (offer) {
    // A hire delivery IS the acceptance, so an offer object that arrives
    // without an explicit status still counts as accepted — Harvest will
    // report the same offer as accepted on the next /offers pass.
    await applyOfferFacts(admin, organizationId, candidateId, reqId, offer, action === 'hire_candidate');
  }
}

/**
 * The action names the outcome; use it only when the payload didn't carry a
 * status of its own (Greenhouse normally sends one).
 */
function statusOverrideFor(action: string, status: string | null | undefined): string | undefined {
  if ((status ?? '').trim()) return undefined;
  if (action === 'hire_candidate') return 'hired';
  if (action === 'reject_candidate') return 'rejected';
  if (action === 'unreject_candidate') return 'active';
  return undefined;
}

/**
 * Stages the backfill's /scheduled_interviews pass writes stage-entry events
 * for. Staying inside this set is what keeps the two writers on ONE row per
 * stage entry: outside it the backfill derives its events from the
 * application (APPLIED, rejections) or from /offers (OFFER, HIRED), so a
 * stage-shaped event here would be a row the delta pass never reconciles.
 */
const INTERVIEW_STAGES = new Set(['SCREEN', 'HM_SCREEN', 'ONSITE', 'FINAL']);

/**
 * One stage-entry event per (application, canonical stage) — the same id the
 * backfill's interview pass writes, and the same earliest-wins rule, so a
 * live delivery and a later delta pass converge on one row instead of
 * double-counting the stage entry.
 *
 * A stage we cannot canonicalise produces no event: an event with a null
 * to_stage is invisible to the stage-entry helpers anyway.
 */
async function writeStageEntryEvent(
  admin: SupabaseClient,
  organizationId: string,
  appId: number | string,
  candidateId: string,
  reqId: string,
  canonical: string | null,
  appliedAt: string | null,
  eventAt: string | null,
): Promise<void> {
  if (!canonical) return;

  // The application pass owns the APPLIED entry, keyed by applied_at. Use its
  // id and its timestamp so a stage change into Application Review does not
  // add a second APPLIED event.
  if (canonical === 'APPLIED') {
    if (!appliedAt) return;
    await upsertEvents(admin, [
      ghEventRow(organizationId, candidateId, reqId, 'STAGE_CHANGE', null, 'APPLIED', appliedAt, 'applied'),
    ]);
    return;
  }
  if (!INTERVIEW_STAGES.has(canonical)) return;

  // No ATS timestamp for the move: recording the delivery time would invent
  // a stage-entry date. Skip; the backfill supplies it from the interview or
  // application record.
  if (!eventAt) return;

  const eventId = ghStageEventId(appId, canonical);
  const { data } = await admin
    .from('events')
    .select('event_at')
    .eq('organization_id', organizationId)
    .eq('event_id', eventId)
    .maybeSingle();
  const prior = (data as { event_at?: string } | null)?.event_at ?? null;
  if (prior && new Date(prior) <= new Date(eventAt)) return;

  await upsertEvents(admin, [
    {
      organization_id: organizationId,
      event_id: eventId,
      candidate_id: candidateId,
      req_id: reqId,
      event_type: 'STAGE_CHANGE',
      from_stage: null,
      to_stage: canonical,
      actor_user_id: GH_UNKNOWN_ACTOR,
      event_at: eventAt,
    },
  ]);
}

/**
 * Offer columns and OFFER_* events, mapped exactly as the backfill's /offers
 * pass maps them:
 *   - offer_extended_at  = the EARLIEST sent_at across the offer's versions
 *   - offer_accepted_at  = resolved_at when status is accepted
 *   - hired_at           = resolved_at when accepted (the acceptance is the hire event)
 *   - planned_start_at   = start_date when accepted, null when the offer carries none
 *   - offer_rejected_at  = resolved_at when the candidate declined
 * and events OFFER_EXTENDED / OFFER_ACCEPTED / OFFER_DECLINED on the same
 * deterministic ids, so neither writer can create a second copy.
 */
async function applyOfferFacts(
  admin: SupabaseClient,
  organizationId: string,
  candidateId: string,
  reqId: string,
  offer: GhWebhookOffer,
  acceptedByAction = false,
): Promise<void> {
  const status = (offer.status ?? '').trim().toLowerCase();
  const sentAt = offer.sent_at ?? null;
  const resolvedAt = offer.resolved_at ?? null;
  const accepted = (status === 'accepted' || (acceptedByAction && !status)) && !!resolvedAt;
  const resolvedUnaccepted = (status === 'rejected' || status === 'declined') && !!resolvedAt;

  // A later version of an offer carries a later sent_at; the backfill keeps
  // the earliest, so read what is stored and only move the value backwards.
  // The stored disposition decides whether a rejected offer is a decline.
  const { data: stored } = await admin
    .from('candidates')
    .select('offer_extended_at, disposition')
    .eq('organization_id', organizationId)
    .eq('candidate_id', candidateId)
    .maybeSingle();
  const prior = (stored as { offer_extended_at?: string | null; disposition?: string | null } | null) ?? null;
  const writeExtended = !!sentAt && (!prior?.offer_extended_at || new Date(sentAt) < new Date(prior.offer_extended_at));
  // Greenhouse resolves an offer as `rejected` whenever it is closed without
  // acceptance — including when the COMPANY rejects the application (or moves
  // the person to another req) with an offer on it, and even when the offer
  // was never sent. Only a sent offer on an application the company did not
  // close is the candidate saying no. Same rule as the backfill.
  const disposition = prior?.disposition ?? null;
  const declined = resolvedUnaccepted && !!(sentAt ?? prior?.offer_extended_at) && disposition !== 'Rejected' && disposition !== 'Transferred';

  const update: Record<string, unknown> = {
    organization_id: organizationId,
    candidate_id: candidateId,
  };
  if (writeExtended && sentAt) update.offer_extended_at = sentAt;
  if (accepted && resolvedAt) {
    update.offer_accepted_at = resolvedAt;
    // The accepted offer is the hire event, exactly as the backfill maps it:
    // hired_at is the acceptance timestamp; the start date the offer carries
    // is its own column, null when Greenhouse recorded none.
    update.hired_at = resolvedAt;
    update.planned_start_at = offer.start_date ?? offer.starts_at ?? null;
  }
  if (declined && resolvedAt) update.offer_rejected_at = resolvedAt;

  if (Object.keys(update).length > 2) {
    await ghResilientUpsert(
      admin,
      'candidates',
      [update],
      { onConflict: 'candidate_id,organization_id', defaultToNull: false },
      'webhook offer merge failed',
    );
  }

  const eventRows: Array<Record<string, unknown>> = [];
  if (writeExtended && sentAt) {
    eventRows.push(ghEventRow(organizationId, candidateId, reqId, 'OFFER_EXTENDED', null, 'OFFER', sentAt, 'offer_extended'));
  }
  if (accepted && resolvedAt) {
    eventRows.push(ghEventRow(organizationId, candidateId, reqId, 'OFFER_ACCEPTED', 'OFFER', 'HIRED', resolvedAt, 'offer_accepted'));
  }
  if (declined && resolvedAt) {
    // The candidate declined the offer (Greenhouse offer status
    // rejected/declined) — a candidate-side exit, not a company rejection.
    eventRows.push(ghEventRow(organizationId, candidateId, reqId, 'OFFER_DECLINED', 'OFFER', 'WITHDREW', resolvedAt, 'offer_declined'));
  }
  if (eventRows.length > 0) await upsertEvents(admin, eventRows);
}

async function upsertEvents(admin: SupabaseClient, rows: Array<Record<string, unknown>>): Promise<void> {
  await ghResilientUpsert(
    admin,
    'events',
    rows,
    { onConflict: 'event_id,organization_id' },
    'webhook events upsert failed',
  );
}

/**
 * The tenant's Greenhouse stage taxonomy, by stage id and by lower-cased
 * stage name. Same table and same majority-vote rule the backfill uses
 * (loadStageMapping / loadStageNameMapping); a failure falls back to the
 * shared regex rather than blocking the delivery.
 */
async function loadStageMaps(
  admin: SupabaseClient,
  organizationId: string,
): Promise<{ stageMap: Map<string, string>; stageNameMap: Map<string, string> }> {
  const stageMap = new Map<string, string>();
  const stageNameMap = new Map<string, string>();
  const { data, error } = await admin
    .from('gh_stage_mapping')
    .select('gh_stage_id, gh_stage_name, canonical_stage')
    .eq('organization_id', organizationId)
    .not('canonical_stage', 'is', null);
  if (error) {
    console.warn('[webhook] stage mapping load failed; regex only:', error.message);
    return { stageMap, stageNameMap };
  }
  const votes = new Map<string, Map<string, number>>();
  for (const row of (data ?? []) as Array<{
    gh_stage_id: string | null;
    gh_stage_name: string | null;
    canonical_stage: string | null;
  }>) {
    if (!row.canonical_stage) continue;
    if (row.gh_stage_id != null) stageMap.set(String(row.gh_stage_id), row.canonical_stage);
    if (row.gh_stage_name) {
      const key = row.gh_stage_name.trim().toLowerCase();
      const perName = votes.get(key) ?? new Map<string, number>();
      perName.set(row.canonical_stage, (perName.get(row.canonical_stage) ?? 0) + 1);
      votes.set(key, perName);
    }
  }
  for (const [name, perName] of votes) {
    let best: string | null = null;
    let bestN = 0;
    for (const [canon, n] of perName) if (n > bestN) { best = canon; bestN = n; }
    if (best) stageNameMap.set(name, best);
  }
  return { stageMap, stageNameMap };
}
