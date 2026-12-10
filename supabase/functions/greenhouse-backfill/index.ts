// greenhouse-backfill
//
// Chunked, resumable backfill of a Greenhouse tenant into ProdDash's flat
// requisitions / candidates / events / users tables.
//
// One invocation runs until either: (a) all resources in the cycle finish,
// (b) the per-invocation budget is hit (default 25 seconds of wall clock so
// we stay well under the Edge Function ceiling), or (c) Harvest issues a
// 429 with a long Retry-After.
//
// State lives in gh_sync_state, one row per (organization_id, resource):
//   - next_page / next_url   pagination cursor
//   - last_activity_after    delta cursor
//   - rows_seen / rows_persisted   progress
//   - status                 'pending' | 'running' | 'completed' | 'failed' | 'paused'
//
// Full vs delta passes. The first invocation for an org runs a FULL pass per
// resource. Once a resource is 'completed', every later invocation runs a
// DELTA pass instead of short-circuiting: applications are re-fetched with
// `last_activity_after` (the only delta cursor Harvest exposes on the
// high-volume endpoint), while users / jobs / offers are small enough to be
// re-paginated in full each time. All writes are idempotent upserts, so
// overlapping windows are harmless. `force_full_resync` wipes the state and
// starts over.
//
// Delta passes are grouped into a CYCLE: one delta pass per resource, in
// BACKFILL_ORDER, resumed across invocations. A resource that already ran in
// the current cycle (cycle_started_at matches) is skipped until the cycle
// finishes, so users/jobs don't re-pull on every 25s chunk while applications
// is still paging. A new cycle starts on the first invocation after all
// delta resources are completed.
//
// Applications deleted in Greenhouse: Harvest has no deletion feed, so once a
// day, after the resources above, a presence sweep (gh_sync_state resource
// 'application_presence') lists every application id Greenhouse still has
// and marks candidates.removed_in_ats_at on the ones it answers 404 for.
// See _shared/greenhousePresence.ts and migration 097.
//
// Harvest v3: every resource reads v3 with the org's OAuth credential
// (migration 098). Greenhouse turned Harvest v1 keys off in October 2026.
// v3 pages come from _shared/greenhouseV3Adapters in the v1 row shape the
// persist code below reads (and wrote before the move), so row and event ids
// are unchanged. body.shadow runs the same code into gh_shadow_* tables for the parity
// report (migration 099; runShadow below; docs/integrations/greenhouse.md).
// body.shadow.sample is a read-only, redacted look at a few v3 rows the
// parity report flagged (_shared/greenhouseV3Adapters/sample.ts).
//
// Resources processed in this commit: jobs, candidates, applications,
// activity_feed (sampled per candidate, with a per-invocation cap). Other
// resources (offers, scorecards, scheduled_interviews) are scaffolded as
// no-ops awaiting the same plumbing.

import { serve } from 'https://deno.land/std@0.177.0/http/server.ts';
import { createClient, SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { buildCorsHeaders } from '../_shared/cors.ts';
import { organizationRefusal } from '../_shared/greenhouseConnect.ts';
import { normalizeName } from '../_shared/candidateNames.ts';
import { knownAtsCandidateIds, recordNameAccess, storeCandidateNames } from '../_shared/candidateNamesStore.ts';
import { greenhouseJobEvidence, greenhouseJobEvidenceFingerprint } from '../_shared/greenhouseJobEvidence.ts';
import { createStageHistoryClient, stageHistoryEvent, type GhApplicationStage, type GhInterviewStage } from '../_shared/greenhouseStageHistory.ts';
import { HarvestV3CursorRejected, createV3Session, loadV3Credentials, type V3Session } from '../_shared/greenhouseV3.ts';
import {
  fetchV3ApplicationPagesV1,
  fetchV3CandidateNamePages,
  fetchV3InterviewPagesV1,
  fetchV3InterviewsByIdV1,
  fetchV3JobIdsWithChildChanges,
  fetchV3JobLookups,
  fetchV3JobPages,
  fetchV3JobPagesByIds,
  fetchV3JobStagePages,
  fetchV3JobStagesForJob,
  fetchV3LiveJobPostPages,
  fetchV3OfferPagesV1,
  fetchV3OffersForApplicationsV1,
  interviewStatusSightings,
  type InterviewStatusSighting,
  fetchV3ScorecardPagesV1,
  fetchV3UserPages,
  newInterviewLookups,
  newScorecardLookups,
  startV3ApplicationPass,
} from '../_shared/greenhouseV3Adapters/index.ts';
import { isDelegatedToken } from '../_shared/delegatedToken.ts';
import { exactAcceptance, staleOfferEventIds, type ExactAcceptance } from '../_shared/greenhouseOfferExact.ts';
import { runShadowSample } from '../_shared/greenhouseV3Adapters/sample.ts';
import { v3PresenceGreenhouse } from '../_shared/greenhouseV3Adapters/presence.ts';
import {
  SHADOW_RUN_RESOURCE,
  SHADOW_SYNC_TABLES,
  ZERO_OFFERS_ON_FULL_PASS,
  parseShadowRequest,
  shadowFetchSince,
  shadowStateResource,
  zeroOffersOnFullPass,
  type ShadowRequest,
  type SyncTables,
} from '../_shared/greenhouseV3Dispatch.ts';
import {
  interviewStepRows,
  jobIdFromReqId,
  resolveInterviewStage,
  scheduledInterviewStep,
  scorecardStep,
  type GhInterviewStepRow,
  type GhJobStageWithInterviews,
  type InterviewStageMaps,
  type InterviewStep,
} from '../_shared/greenhouseInterviewStage.ts';
import {
  PRESENCE_RESOURCE,
  ghApplicationIdOf,
  presenceSweepDue,
  runPresenceStep,
  type PresenceIO,
  type PresencePending,
  type PresenceState,
} from '../_shared/greenhousePresence.ts';
import {
  BOOKINGS_RESOURCE,
  BOOKING_CANCELLED_STATUSES,
  GH_STATUS_DELETED,
  HELD_INTERVIEW_EVENT_TYPES,
  bookingFactOf,
  cancelledHeldPatch,
  lookupV3,
  planRebooks,
  rebookedMetadata,
  reportMarks,
  runBookingsStep,
  type BookingFact,
  type BookingsIO,
  type BookingsOptions,
  type BookingsState,
  type GhBooking,
  type RelatedEvent,
} from '../_shared/greenhouseInterviewBookings.ts';
import {
  BACKFILL_ORDER,
  HarvestError,
  HarvestResource,
  type HarvestPageResult,
  // Shared with greenhouse-webhook so the live receiver and the scheduled
  // delta pass write byte-identical rows for the same Greenhouse object.
  mapStageName,
  resolveCanonicalStage,
  classifyApplicationOutcome,
  ghEventRow,
  ghResilientUpsert,
} from '../_shared/greenhouse.ts';

// Local names kept for the existing call sites; the implementations are
// shared with greenhouse-webhook (see _shared/greenhouse.ts).
const mapStage = mapStageName;
const eventRow = ghEventRow;
const resilientUpsert = ghResilientUpsert;

const ALLOW_HEADERS = 'authorization, x-client-info, apikey, content-type';
const PER_INVOCATION_BUDGET_MS = 25_000;

// Resources we actively process in this commit. Others are seen by
// BACKFILL_ORDER but marked 'completed' immediately as no-ops so the
// orchestrator keeps moving.
const ACTIVE_RESOURCES: HarvestResource[] = ['users', 'jobs', 'job_stages', 'job_posts', 'candidates', 'applications', 'application_stages', 'application_stage_history', 'scheduled_interviews', 'scorecards', 'offers', 'activity_feed'];

// Resources that get a delta pass on re-invocation after completing. The
// others in ACTIVE_RESOURCES are no-ops today and stay 'already_completed'.
const DELTA_RESOURCES: HarvestResource[] = ['users', 'jobs', 'job_stages', 'job_posts', 'candidates', 'applications', 'application_stages', 'scheduled_interviews', 'scorecards', 'offers'];

// Harvest delta-cursor query param per resource. The cursor value itself is
// stored in gh_sync_state.last_activity_after for every resource that has one.
const DELTA_CURSOR_PARAM: Partial<Record<HarvestResource, string>> = {
  candidates: 'updated_after',
  applications: 'last_activity_after',
  scheduled_interviews: 'updated_after',
  scorecards: 'updated_after',
  users: 'updated_after',
  jobs: 'updated_after',
  job_stages: 'updated_after',
  offers: 'updated_after',
};

// The delta cursor is set to (pass start - overlap), not pass end, so rows
// that changed while a pass was running are picked up next time. The overlap
// absorbs clock skew between us and Harvest.
const DELTA_OVERLAP_MS = 15 * 60 * 1000;

// Scheduled (server-to-server) invocations: pg_cron -> pg_net posts one
// request per connected org every few minutes with this header. No browser
// origin, no user session; the shared secret is the whole credential, so it
// is compared in constant time and the request is refused when it is unset.
function isScheduledCall(req: Request): boolean {
  const expected = Deno.env.get('GH_CRON_SECRET') ?? '';
  const given = req.headers.get('x-gh-cron-secret') ?? '';
  if (!expected || !given || expected.length !== given.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ given.charCodeAt(i);
  return diff === 0;
}

/** Constant-time string equality (the operator's service-role bearer check). */
function sameSecret(expected: string, given: string): boolean {
  if (!expected || !given || expected.length !== given.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ given.charCodeAt(i);
  return diff === 0;
}

serve(async (req: Request) => {
  const scheduled = isScheduledCall(req);
  const cors = scheduled
    ? { allowed: true, headers: {} as Record<string, string> }
    : buildCorsHeaders(req, { 'Access-Control-Allow-Headers': ALLOW_HEADERS });
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors.headers });
  if (!cors.allowed) return json(403, { error: 'origin not allowed' }, cors.headers);
  if (req.method !== 'POST') return json(405, { error: 'POST required' }, cors.headers);

  const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
  const admin = createClient(supabaseUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  let body: { organization_id?: string; force_full_resync?: boolean; rebuild_interviews?: boolean; relearn_interview_stages?: boolean; scheduled?: boolean; shadow?: unknown; interview_bookings?: unknown };
  try {
    body = await req.json();
  } catch {
    return json(400, { error: 'invalid JSON body' }, cors.headers);
  }
  const organizationId = (body.organization_id ?? '').trim();
  if (!organizationId) return json(400, { error: 'organization_id required' }, cors.headers);

  // Harvest v3 shadow run (body.shadow): pulls v3 into gh_shadow_* tables
  // only, for the parity report (migration 099). Never started by the cron.
  let shadowRequest: ShadowRequest | null = null;
  if (body.shadow !== undefined) {
    if (scheduled) return json(403, { error: 'a shadow run is never started by the scheduled sync' }, cors.headers);
    if (body.force_full_resync || body.rebuild_interviews || body.relearn_interview_stages) {
      return json(400, { error: 'a shadow run cannot be combined with a resync or an interview rebuild' }, cors.headers);
    }
    const parsed = parseShadowRequest(body.shadow, Date.now());
    if (!parsed.ok) return json(400, { error: parsed.error }, cors.headers);
    shadowRequest = parsed.request;
  }

  // The cancelled-bookings repair (body.interview_bookings): an operator or
  // admin run of the bookings sweep, a dry run unless dry_run is false.
  // Never started by the cron; the cron only continues an armed sweep.
  let bookingsRequest: BookingsOptions | null = null;
  if (body.interview_bookings !== undefined) {
    if (scheduled) return json(403, { error: 'a bookings repair is never started by the scheduled sync' }, cors.headers);
    if (shadowRequest || body.force_full_resync || body.rebuild_interviews || body.relearn_interview_stages) {
      return json(400, { error: 'a bookings repair runs on its own' }, cors.headers);
    }
    const raw = (body.interview_bookings && typeof body.interview_bookings === 'object' ? body.interview_bookings : {}) as { dry_run?: unknown; after?: unknown; max_cancel?: unknown };
    const dryRun = raw.dry_run !== false;
    const maxCancel = typeof raw.max_cancel === 'number' && Number.isInteger(raw.max_cancel) && raw.max_cancel >= 0 ? raw.max_cancel : null;
    // An applied repair always carries the operator's cap: the server stops
    // before marking past it, whatever changed since the dry run.
    if (!dryRun && maxCancel === null) return json(400, { error: 'an applied bookings repair needs max_cancel (a whole number, 0 or more)' }, cors.headers);
    bookingsRequest = {
      dryRun,
      force: true,
      after: typeof raw.after === 'string' && /^gh-evt-[0-9]+-int-[0-9]+$/.test(raw.after) ? raw.after : null,
      maxMarks: maxCancel,
    };
  }

  let memberRole: string | null = null;
  if (scheduled) {
    // A scheduled pass never resets state or rebuilds; it only continues or
    // starts a delta cycle.
    body.force_full_resync = false;
    body.rebuild_interviews = false;
    body.relearn_interview_stages = false;
  } else {
    const authHeader = req.headers.get('authorization');
    if (!authHeader?.startsWith('Bearer ')) return json(401, { error: 'missing bearer token' }, cors.headers);
    const jwt = authHeader.slice(7);
    // An operator holding the service-role key may drive a shadow run or a
    // bookings repair (and nothing else) for any org; every other call is a
    // signed-in member.
    const operatorCall = (shadowRequest !== null || bookingsRequest !== null) && sameSecret(serviceRoleKey, jwt);
    const { data: userResult, error: userErr } = operatorCall ? { data: null, error: null } : await admin.auth.getUser(jwt);
    if (operatorCall) {
      memberRole = 'operator';
    } else {
      if (userErr || !userResult?.user) return json(401, { error: 'invalid session' }, cors.headers);
      if (isDelegatedToken(jwt)) return json(403, { error: 'connected apps cannot do this' }, cors.headers);

      const { data: membership } = await admin
        .from('organization_members')
        .select('role')
        .eq('user_id', userResult.user.id)
        .eq('organization_id', organizationId)
        .maybeSingle();
      if (!membership) return json(403, { error: 'not a member of org' }, cors.headers);
      memberRole = membership.role ?? null;
    }
  }
  if (shadowRequest && memberRole !== 'admin' && memberRole !== 'owner' && memberRole !== 'operator') {
    return json(403, { error: 'admin role required for a Harvest v3 shadow run' }, cors.headers);
  }
  if (bookingsRequest && memberRole !== 'admin' && memberRole !== 'owner' && memberRole !== 'operator') {
    return json(403, { error: 'admin role required for a bookings repair' }, cors.headers);
  }

  // A deleted organization syncs nothing (migration 108): the scheduler skips
  // it, and a member's or operator's call is refused here.
  const { data: orgRow, error: orgErr } = await admin
    .from('organizations')
    .select('deleted_at')
    .eq('id', organizationId)
    .maybeSingle();
  if (orgErr) return json(500, { error: 'organization lookup failed' }, cors.headers);
  const orgRefusal = organizationRefusal(orgRow);
  if (orgRefusal) return json(orgRefusal.status, { error: orgRefusal.message, reason: orgRefusal.reason }, cors.headers);

  // Diagnostic: a few v3 rows, redacted, straight back to the caller. Reads
  // Greenhouse only; writes nothing, so it never waits on a sync in flight.
  if (shadowRequest?.sample) {
    const session = await openV3Session(admin, organizationId);
    if (session === 'none') return json(409, { error: 'no Harvest v3 credential is stored for this organization' }, cors.headers);
    if (session === 'unreadable') return json(500, { error: 'the stored Harvest v3 credential could not be opened' }, cors.headers);
    try {
      const sample = await runShadowSample(session, shadowRequest.sample);
      return json(200, { ok: true, organization_id: organizationId, shadow: true, sample }, cors.headers);
    } catch (err) {
      return json(502, { error: `shadow sample failed: ${err instanceof Error ? err.message : String(err)}` }, cors.headers);
    }
  }

  // Resetting all sync state or purging interview events is destructive and
  // reserved for org admins; any member may continue a sync.
  if ((body.force_full_resync || body.rebuild_interviews || body.relearn_interview_stages) && !scheduled && memberRole !== 'admin' && memberRole !== 'owner') {
    return json(403, { error: 'admin role required for a full resync or interview rebuild' }, cors.headers);
  }

  // Someone else (a browser, an operator loop, or the scheduled tick) is
  // mid-chunk on this org: two drivers would fetch the same pages and race
  // on the page counters. Callers treat 'in_progress' as "still working".
  const { data: inFlight } = await admin
    .from('gh_sync_state')
    .select('resource')
    .eq('organization_id', organizationId)
    .eq('status', 'running')
    .gte('updated_at', new Date(Date.now() - 2 * 60 * 1000).toISOString())
    .limit(1);
  if (inFlight && inFlight.length > 0) {
    return json(200, { ok: true, organization_id: organizationId, skipped: 'in_progress' }, cors.headers);
  }

  // Load integration, decrypt token
  const { data: integration, error: integErr } = await admin
    .from('gh_integrations')
    .select('sync_enabled, req_number_source, field_mapping, updated_at, names_ingest_enabled')
    .eq('organization_id', organizationId)
    .maybeSingle();
  if (integErr || !integration) return json(404, { error: 'integration not found' }, cors.headers);
  const reqNumberSource: string = (integration as { req_number_source?: string | null }).req_number_source ?? 'auto';
  const fieldMapping: GhFieldMapping = ((integration as { field_mapping?: GhFieldMapping | null }).field_mapping) ?? {};
  if (!integration.sync_enabled) return json(409, { error: 'sync_enabled is false' }, cors.headers);

  // Every resource reads Harvest v3 with the org's OAuth credential.
  const opened = await openV3Session(admin, organizationId);
  if (opened === 'none') return json(409, { error: 'no Greenhouse credential: store the Harvest v3 credential' }, cors.headers);
  if (opened === 'unreadable') return json(500, { error: 'the stored Harvest v3 credential could not be opened' }, cors.headers);
  const v3Session = opened;

  if (shadowRequest) {
    // Writes gh_shadow_* and 'shadow:*' sync-state rows only; the live sync,
    // its cursors and the delta cycle are untouched.
    const shadow = await runShadow(admin, v3Session, organizationId, shadowRequest, { reqNumberSource, fieldMapping }, Date.now());
    return json(shadow.httpStatus, shadow.body, cors.headers);
  }

  // The bookings repair, alone: a dry run writes nothing; an applied run
  // marks, relinks and arms the hourly sweep. Same reads as the hourly sweep.
  if (bookingsRequest) {
    const result = await processInterviewBookings(admin, organizationId, Date.now(), v3Session, bookingsRequest);
    return json(result.status === 'failed' ? 502 : 200, { ok: result.status !== 'failed', organization_id: organizationId, dry_run: bookingsRequest.dryRun, api_version: 'v3', [BOOKINGS_RESOURCE]: result }, cors.headers);
  }

  if (body.force_full_resync) {
    await admin.from('gh_sync_state').delete().eq('organization_id', organizationId);
  }
  if (body.rebuild_interviews && !body.force_full_resync) {
    // An admin changed where interview names map. Interview-derived events
    // carry the stage in their id, so the old ones must go before a full
    // re-pull of /scheduled_interviews rebuilds them under the new mapping.
    try {
      await purgeInterviewEvents(admin, organizationId);
    } catch (err) {
      console.error('[backfill] purgeInterviewEvents failed', err);
      return json(500, { error: 'Could not clear the old interview events. Try again in a minute.' }, cors.headers);
    }
    // Scorecards resolve their stage by the same rule, so they are re-pulled
    // too. Their event ids carry no stage (gh-evt-<app>-fb-<scorecard>): the
    // full pass upserts to_stage in place and needs no purge.
    await admin.from('gh_sync_state').delete().eq('organization_id', organizationId).in('resource', ['scheduled_interviews', 'scorecards']);
  }
  if (body.relearn_interview_stages && !body.force_full_resync) {
    // Non-destructive re-stage: walk every job stage again (learning which
    // stage each interview step sits in), then re-pull every scheduled
    // interview and scorecard in full. BACKFILL_ORDER runs job_stages before
    // scorecards and scheduled_interviews, and a paused resource is resumed
    // before the next one starts, so the steps are known before the
    // interviews are read. Nothing is deleted from events: interview and
    // scorecard events are upserted under their existing ids.
    await admin.from('gh_sync_state').delete().eq('organization_id', organizationId).in('resource', ['job_stages', 'scheduled_interviews', 'scorecards']);
  }

  const start = Date.now();
  const report: Record<string, { rows_persisted: number; status: string; mode?: SyncMode; error?: string }> = {};

  // Identify the delta cycle in flight (if any) from resources still paging.
  // null means: no cycle in flight; the first completed delta resource we
  // meet starts a new one.
  let cycleStart: string | null = body.force_full_resync ? null : await findCycleInFlight(admin, organizationId);

  for (const resource of BACKFILL_ORDER) {
    if (Date.now() - start > PER_INVOCATION_BUDGET_MS) {
      report['_budget'] = { rows_persisted: 0, status: 'budget_exhausted' };
      break;
    }

    if (!ACTIVE_RESOURCES.includes(resource)) {
      // No-op for resources not yet implemented; mark completed so the
      // orchestrator doesn't get stuck. Follow-on work lights these up.
      await upsertSyncState(admin, organizationId, resource, {
        status: 'completed',
        completed_at: new Date().toISOString(),
      });
      report[resource] = { rows_persisted: 0, status: 'noop' };
      continue;
    }

    let stateRow = await loadSyncState(admin, organizationId, resource);
    let mode: SyncMode = stateRow?.sync_mode === 'delta' ? 'delta' : 'full';
    if (stateRow?.status === 'completed' && !body.force_full_resync) {
      if (!DELTA_RESOURCES.includes(resource)) {
        report[resource] = { rows_persisted: stateRow.rows_persisted ?? 0, status: 'already_completed' };
        continue;
      }
      if (cycleStart && stateRow.cycle_started_at && stateRow.cycle_started_at >= cycleStart) {
        // Already ran in the cycle that is still in flight; wait for it to end.
        report[resource] = { rows_persisted: stateRow.rows_persisted ?? 0, status: 'already_completed', mode: 'delta' };
        continue;
      }
      // Previous pass finished: start a delta pass from where it left off.
      if (!cycleStart) cycleStart = new Date().toISOString();
      const prevCompletedAt = stateRow.completed_at ?? null;
      stateRow = beginDeltaPass(stateRow, cycleStart);
      mode = 'delta';
      // Req numbering or field mapping changed since the last jobs pass: the
      // settings apply to every job, so re-pull all of them this cycle.
      const settingsChangedAt = (integration as { updated_at?: string | null }).updated_at ?? null;
      if (resource === 'jobs' && settingsChangedAt && prevCompletedAt && settingsChangedAt > prevCompletedAt) {
        stateRow = { ...stateRow, last_activity_after: null };
      }
      await upsertSyncState(admin, organizationId, resource, stateRow);
    }

    // A full or resumed pass that predates cycle tracking (or a fresh row)
    // joins the current cycle, so once it completes it is not immediately
    // re-run as a delta on the next chunk.
    if (DELTA_RESOURCES.includes(resource) && !stateRow?.cycle_started_at && !body.force_full_resync) {
      if (!cycleStart) cycleStart = new Date().toISOString();
      await upsertSyncState(admin, organizationId, resource, { cycle_started_at: cycleStart });
      stateRow = { ...(stateRow ?? { organization_id: organizationId, resource }), cycle_started_at: cycleStart };
    }

    try {
      const result = await processResource(
        admin,
        organizationId,
        resource,
        stateRow,
        start,
        { reqNumberSource, fieldMapping, namesIngestEnabled: (integration as { names_ingest_enabled?: boolean | null }).names_ingest_enabled === true },
        { v3: v3Session },
      );
      report[resource] = { rows_persisted: result.rows_persisted, status: result.status, mode };
      if (result.status === 'paused') {
        // Persist the pause so status readers (sidebar, onboarding, the
        // scheduled tick's lock) do not see a stale 'running' row between chunks.
        await upsertSyncState(admin, organizationId, resource, { status: 'paused', updated_at: new Date().toISOString() });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const reqId = err instanceof HarvestError ? err.requestId : null;
      if (err instanceof HarvestV3CursorRejected) {
        // Greenhouse no longer accepts the stored v3 cursor: drop it; the
        // next chunk re-reads this pass's window from its delta cursor.
        await upsertSyncState(admin, organizationId, resource, {
          next_url: null,
          next_page: null,
          pages_fetched: 0,
          status: 'paused',
          last_error: msg,
          last_request_id: reqId,
          updated_at: new Date().toISOString(),
        });
        report[resource] = { rows_persisted: 0, status: 'cursor_restarted', mode, error: msg };
        continue;
      }
      await upsertSyncState(admin, organizationId, resource, {
        status: 'failed',
        last_error: msg,
        last_request_id: reqId,
        updated_at: new Date().toISOString(),
      });
      report[resource] = { rows_persisted: 0, status: 'failed', error: msg };
      // Don't break the loop on one resource failure; subsequent resources
      // may still succeed and a re-invocation will retry the failed one.
    }
  }

  // Applications deleted in Greenhouse: once a day, after the normal
  // resources, in whatever budget they left (see _shared/greenhousePresence.ts).
  if (Date.now() - start <= PER_INVOCATION_BUDGET_MS) {
    report[PRESENCE_RESOURCE] = await processApplicationPresence(admin, organizationId, start, v3Session);
  }

  // Cancelled interview bookings: hourly once an operator armed the sweep,
  // in whatever budget is left (see _shared/greenhouseInterviewBookings.ts).
  if (Date.now() - start <= PER_INVOCATION_BUDGET_MS) {
    const bookings = await processInterviewBookings(admin, organizationId, start, v3Session);
    report[BOOKINGS_RESOURCE] = { rows_persisted: bookings.rows_persisted, status: bookings.status, ...(bookings.error ? { error: bookings.error } : {}) };
  }

  return json(200, { ok: true, organization_id: organizationId, report }, cors.headers);
});

// ---- per-resource processors ----------------------------------------------

interface ProcessResult {
  rows_persisted: number;
  status: string;
}

/**
 * How one resource pass reads and writes: Harvest v3 with the org's session,
 * into the live tables under the resource's own gh_sync_state row unless a
 * shadow run says otherwise.
 */
interface RunContext {
  v3: V3Session;
  /** Where persist code writes (and reads its own rows back). Undefined = the live tables. */
  tables?: SyncTables;
  /** gh_sync_state.resource for this pass ('shadow:<resource>' in a shadow run). */
  stateResource?: string;
  /** Shadow run: never learns interview steps from Greenhouse (that writes live config). */
  shadow?: boolean;
}

async function processResource(
  admin: SupabaseClient,
  organizationId: string,
  resource: HarvestResource,
  state: SyncStateRow | null,
  startTime: number,
  opts: JobIngestOptions,
  run: RunContext,
): Promise<ProcessResult> {
  const startedAt = state?.started_at ?? new Date().toISOString();
  await upsertSyncState(admin, organizationId, run.stateResource ?? resource, {
    status: 'running',
    started_at: startedAt,
    updated_at: new Date().toISOString(),
    api_version: 'v3',
  });
  // Processors read started_at to stamp the delta cursor on completion.
  state = { ...(state ?? { organization_id: organizationId, resource }), started_at: startedAt };

  if (resource === 'users') return processUsers(admin, organizationId, state, startTime, run);
  if (resource === 'jobs') return processJobs(admin, organizationId, state, startTime, opts, run);
  if (resource === 'job_stages') return processJobStages(admin, organizationId, state, startTime, run);
  if (resource === 'job_posts') return processJobPosts(admin, organizationId, state, run);
  if (resource === 'candidates') return processCandidates(admin, organizationId, state, startTime, opts, run);
  if (resource === 'applications') return processApplications(admin, organizationId, state, startTime, run);
  if (resource === 'application_stages' || resource === 'application_stage_history') return processApplicationStages(admin, organizationId, state, startTime, run);
  if (resource === 'offers') return processOffers(admin, organizationId, state, startTime, opts.fieldMapping, run);
  if (resource === 'scheduled_interviews') return processScheduledInterviews(admin, organizationId, state, startTime, run);
  if (resource === 'scorecards') return processScorecards(admin, organizationId, state, startTime, run);
  if (resource === 'activity_feed') return processActivityFeed(admin, organizationId);
  return { rows_persisted: 0, status: 'noop' };
}

async function processApplicationStages(admin: SupabaseClient, organizationId: string, state: SyncStateRow | null, startTime: number, run: RunContext): Promise<ProcessResult> {
  const read = createStageHistoryClient(run.v3);
  const stageMap = await loadStageMapping(admin, organizationId);
  const stageNameMap = await loadStageNameMapping(admin, organizationId);
  const definitions = new Map<number, GhInterviewStage>();
  const resource = state?.resource === 'application_stage_history' ? 'application_stage_history' : 'application_stages';
  const currentFirst = resource === 'application_stages' && state?.sync_mode !== 'delta';
  const params = new URLSearchParams({ per_page: '100' });
  if (currentFirst) params.set('current', 'true');
  if (state?.sync_mode === 'delta' && state.last_activity_after) params.set('updated_at', `gte|${state.last_activity_after}`);
  let url: string | null = state?.next_url || `/v3/application_stages?${params}`;
  let persisted = 0;
  let seen = state?.rows_seen || 0;
  let pages = state?.pages_fetched || 0;
  while (url) {
    const page: { rows: GhApplicationStage[]; nextUrl: string | null } = await read<GhApplicationStage>(url);
    const ids = [...new Set(page.rows.map(row => `gh-app-${row.application_id}`))];
    const reqs = new Map<string, string>();
    for (let offset = 0; offset < ids.length; offset += 100) {
      const { data, error } = await admin.from('candidates').select('candidate_id,req_id').eq('organization_id', organizationId).in('candidate_id', ids.slice(offset, offset + 100));
      if (error) throw new Error('Could not match stage history to retained applications');
      for (const candidate of data || []) reqs.set(candidate.candidate_id, candidate.req_id);
    }
    const retained = page.rows.filter(row => reqs.has(`gh-app-${row.application_id}`));
    const missing = [...new Set(retained.map(row => row.job_interview_stage_id).filter(id => Number.isSafeInteger(id) && !definitions.has(id)))];
    for (let offset = 0; offset < missing.length; offset += 50) {
      let stageUrl: string | null = `/v3/job_interview_stages?ids=${missing.slice(offset, offset + 50).join(',')}&per_page=500`;
      while (stageUrl) {
        const result: { rows: GhInterviewStage[]; nextUrl: string | null } = await read<GhInterviewStage>(stageUrl);
        for (const definition of result.rows) definitions.set(definition.id, definition);
        stageUrl = result.nextUrl;
      }
    }
    const events = page.rows.flatMap(row => {
      const definition = definitions.get(row.job_interview_stage_id);
      const reqId = reqs.get(`gh-app-${row.application_id}`);
      const event = definition && reqId ? stageHistoryEvent(organizationId, row, definition, reqId, stageMap, stageNameMap) : null;
      return event ? [event] : [];
    });
    if (events.length) await resilientUpsert(admin, 'events', events, { onConflict: 'event_id,organization_id' }, 'Verified stage-history upsert failed');
    const cleared = page.rows.filter(row => Number.isSafeInteger(row.id) && row.entered_at === null && reqs.get(`gh-app-${row.application_id}`) === `gh-job-${definitions.get(row.job_interview_stage_id)?.job_id}`).map(row => `gh-history-${row.id}`);
    if (cleared.length) {
      const { error } = await admin.from('events').update({ to_stage: null, metadata: { source: 'greenhouse_application_stages', invalidated: true } }).eq('organization_id', organizationId).in('event_id', cleared);
      if (error) throw new Error('Could not invalidate corrected Greenhouse stage history');
    }
    persisted += events.length; seen += page.rows.length; pages++;
    url = page.nextUrl;
    await upsertSyncState(admin, organizationId, resource, { next_url: url, rows_seen: seen, rows_persisted: (state?.rows_persisted || 0) + persisted, pages_fetched: pages, updated_at: new Date().toISOString() });
    if (!url) {
      await upsertSyncState(admin, organizationId, resource, { status: 'completed', completed_at: new Date().toISOString(), last_activity_after: deltaCursorFrom(state?.started_at ?? null) });
      return { rows_persisted: persisted, status: 'completed' };
    }
    if (Date.now() - startTime > PER_INVOCATION_BUDGET_MS) return { rows_persisted: persisted, status: 'paused' };
  }
  return { rows_persisted: persisted, status: 'completed' };
}

async function processUsers(
  admin: SupabaseClient,
  organizationId: string,
  state: SyncStateRow | null,
  startTime: number,
  run: RunContext,
): Promise<ProcessResult> {
  const stateKey = run.stateResource ?? 'users';
  let totalPersisted = 0;
  let pages = state?.pages_fetched ?? 0;
  // Delta passes only ask for rows changed since the last pass.
  const cursor = state?.last_activity_after ?? undefined;
  const source: AsyncIterable<HarvestPageResult<unknown>> = fetchV3UserPages(run.v3, { nextUrl: state?.next_url, updatedSince: cursor });

  for await (const page of source) {
    pages++;
    const persisted = await persistUsers(admin, organizationId, page, run?.tables);
    totalPersisted += persisted;

    await upsertSyncState(admin, organizationId, stateKey, {
      next_url: page.nextUrl ?? null,
      pages_fetched: pages,
      rows_seen: (state?.rows_seen ?? 0) + page.rows.length,
      rows_persisted: (state?.rows_persisted ?? 0) + totalPersisted,
      last_request_id: page.requestId,
      updated_at: new Date().toISOString(),
    });

    if (!page.nextUrl) {
      await upsertSyncState(admin, organizationId, stateKey, {
        status: 'completed',
        completed_at: new Date().toISOString(),
        last_activity_after: deltaCursorFrom(state?.started_at ?? null),
      });
      return { rows_persisted: totalPersisted, status: 'completed' };
    }
    if (Date.now() - startTime > PER_INVOCATION_BUDGET_MS) {
      return { rows_persisted: totalPersisted, status: 'paused' };
    }
  }
  return { rows_persisted: totalPersisted, status: 'completed' };
}

/**
 * Every job's interview stages, so gh_stage_mapping knows each stage id an
 * application or stage event can carry (discovery only seeded the jobs open
 * at connect time). Only stage ids the table has never seen are added. A new
 * stage is filed the way the org already files that stage name (an admin's
 * manual choice first, then the most common mapping), and by the name rule
 * only when the name is new; a row already there, auto or manual, is never
 * overwritten here.
 *
 * Each stage also lists its interview steps (`interviews[].id`, the id a
 * scheduled interview carries as `interview.id` and a scorecard as
 * `interview_step.id`). Those go to gh_interview_steps so an interview is
 * staged by the job stage it sits in, whatever it is called (see
 * _shared/greenhouseInterviewStage.ts). A delta pass only returns stages
 * updated since the last pass, so while the org has no steps recorded the
 * pass ignores its cursor and walks every stage once.
 */
async function processJobStages(
  admin: SupabaseClient,
  organizationId: string,
  state: SyncStateRow | null,
  startTime: number,
  run: RunContext,
): Promise<ProcessResult> {
  type JobStage = GhJobStageWithInterviews & { id: number; name?: string | null; job_id?: number | null };
  const stateKey = run?.stateResource ?? 'job_stages';
  // Written here; the org's existing stage filing (byName below) is always
  // read from the live mapping, so a shadow pass files stages the same way.
  const mappingTable = run?.tables?.gh_stage_mapping ?? 'gh_stage_mapping';
  const stepsTable = run?.tables?.gh_interview_steps ?? 'gh_interview_steps';
  let totalPersisted = 0;
  let pages = state?.pages_fetched ?? 0;
  let cursor = state?.last_activity_after ?? undefined;
  // False once gh_interview_steps is found missing (migration 096 not applied):
  // the stage mapping work carries on and interviews keep resolving by name.
  let stepsWritable = true;
  if (!state?.next_url && cursor) {
    const { data, error } = await admin
      .from(stepsTable)
      .select('gh_interview_id')
      .eq('organization_id', organizationId)
      .limit(1);
    if (error) {
      console.warn('[job_stages] gh_interview_steps unreadable (apply migration 096); stages only:', error.message);
      stepsWritable = false;
    } else if (!data || data.length === 0) {
      console.log('[job_stages] no interview steps recorded yet; walking every job stage once');
      cursor = undefined;
    }
  }
  const HIGH = new Set(['HIRED', 'REJECTED', 'WITHDREW', 'OFFER', 'ONSITE']);

  // How this org already files each stage name.
  const byName = new Map<string, { canonical: string; manual: boolean; votes: number }>();
  {
    const tally = new Map<string, Map<string, { manual: boolean; votes: number }>>();
    for (let from = 0; ; from += 1000) {
      const { data, error } = await admin
        .from('gh_stage_mapping')
        .select('gh_stage_id, gh_stage_name, canonical_stage, source')
        .eq('organization_id', organizationId)
        .not('canonical_stage', 'is', null)
        .order('gh_stage_id', { ascending: true })
        .range(from, from + 999);
      if (error) throw new Error(`job_stages: mapping read failed: ${error.message}`);
      for (const row of (data ?? []) as Array<{ gh_stage_name: string | null; canonical_stage: string; source: string }>) {
        if (!row.gh_stage_name) continue;
        const key = row.gh_stage_name.trim().toLowerCase();
        const perName = tally.get(key) ?? new Map<string, { manual: boolean; votes: number }>();
        const entry = perName.get(row.canonical_stage) ?? { manual: false, votes: 0 };
        entry.votes += 1;
        entry.manual = entry.manual || row.source === 'manual';
        perName.set(row.canonical_stage, entry);
        tally.set(key, perName);
      }
      if (!data || data.length < 1000) break;
    }
    for (const [name, perName] of tally) {
      let best: { canonical: string; manual: boolean; votes: number } | null = null;
      for (const [canonical, entry] of perName) {
        const better = !best
          || (entry.manual && !best.manual)
          || (entry.manual === best.manual && entry.votes > best.votes);
        if (better) best = { canonical, ...entry };
      }
      if (best) byName.set(name, best);
    }
  }

  const source: AsyncIterable<HarvestPageResult<JobStage>> = fetchV3JobStagePages(run.v3, { nextUrl: state?.next_url, updatedSince: cursor });
  for await (const page of source) {
    pages++;
    const rows = page.rows
      .filter((stage) => stage.id != null && stage.job_id != null && stage.name)
      .map((stage) => {
        const known = byName.get(String(stage.name).trim().toLowerCase());
        const canonical = known?.canonical ?? mapStage(String(stage.name));
        return {
          organization_id: organizationId,
          job_id: String(stage.job_id),
          gh_stage_id: String(stage.id),
          gh_stage_name: String(stage.name),
          canonical_stage: canonical,
          confidence: canonical ? (HIGH.has(canonical) ? 'high' : 'medium') : 'unmapped',
          source: 'auto',
        };
      });
    if (rows.length) {
      const { data, error } = await admin
        .from(mappingTable)
        .upsert(rows, { onConflict: 'organization_id,gh_stage_id', ignoreDuplicates: true })
        .select('gh_stage_id');
      if (error) throw new Error(`job_stages: mapping insert failed: ${error.message}`);
      totalPersisted += Array.isArray(data) ? data.length : 0;
    }
    if (stepsWritable) {
      stepsWritable = await upsertInterviewSteps(admin, interviewStepRows(organizationId, page.rows, new Date().toISOString()), stepsTable);
    }

    await upsertSyncState(admin, organizationId, stateKey, {
      next_url: page.nextUrl ?? null,
      pages_fetched: pages,
      rows_seen: (state?.rows_seen ?? 0) + page.rows.length,
      rows_persisted: (state?.rows_persisted ?? 0) + totalPersisted,
      last_request_id: page.requestId,
      updated_at: new Date().toISOString(),
    });

    if (!page.nextUrl) {
      await upsertSyncState(admin, organizationId, stateKey, {
        status: 'completed',
        completed_at: new Date().toISOString(),
        last_activity_after: deltaCursorFrom(state?.started_at ?? null),
      });
      return { rows_persisted: totalPersisted, status: 'completed' };
    }
    if (Date.now() - startTime > PER_INVOCATION_BUDGET_MS) {
      return { rows_persisted: totalPersisted, status: 'paused' };
    }
  }
  return { rows_persisted: totalPersisted, status: 'completed' };
}

/** Upsert gh_interview_steps rows in chunks. False when the table is not there (or the write failed). */
async function upsertInterviewSteps(admin: SupabaseClient, rows: GhInterviewStepRow[], table = 'gh_interview_steps'): Promise<boolean> {
  for (let i = 0; i < rows.length; i += 500) {
    const { error } = await admin
      .from(table)
      .upsert(rows.slice(i, i + 500), { onConflict: 'organization_id,gh_interview_id' });
    if (error) {
      console.warn('[interview steps] gh_interview_steps upsert failed (apply migration 096):', error.message);
      return false;
    }
  }
  return true;
}

async function persistUsers(
  admin: SupabaseClient,
  organizationId: string,
  page: HarvestPageResult<unknown>,
  tables?: SyncTables,
): Promise<number> {
  const rows = page.rows as Array<{
    id: number;
    name?: string | null;
    first_name?: string | null;
    last_name?: string | null;
    primary_email_address?: string | null;
    disabled?: boolean;
    updated_at?: string | null;
    created_at?: string | null;
  }>;

  // The same Greenhouse user can be a Recruiter on one job and a Hiring
  // Manager on another. requisitions.recruiter_id and hiring_manager_id are
  // written with different prefixes (gh-recruiter-* vs gh-hm-*). Emit one
  // row per role-prefix so either join path resolves to the same person.
  //
  // Disabled users (people who left the company) are persisted with
  // recruiter_status='disabled' rather than skipped — reqs they owned still
  // need their names for historical dashboards. Capacity-planning views
  // should filter by recruiter_status='active' explicitly.
  const userRows: Array<Record<string, unknown>> = [];
  for (const u of rows) {
    if (u.id == null) continue;
    // Greenhouse creates a pseudo-user per Harvest API key, named
    // "[HARVEST][API_KEY][…] <key name> Service Account". They never own reqs
    // and are not people; keep them out of the recruiter / HM lists.
    if (isHarvestServiceAccount(u.name)) continue;
    const displayName =
      (u.name && u.name.trim()) ||
      [u.first_name, u.last_name].filter(Boolean).join(' ').trim() ||
      `User ${u.id}`;
    const email = u.primary_email_address ?? null;
    const updatedAt = u.updated_at ?? null;
    // When the person was created in Greenhouse: bounds outcome attribution
    // (nobody is credited with a hire that predates their account).
    const createdAt = u.created_at ?? null;
    const status = u.disabled ? 'disabled' : 'active';

    userRows.push({
      organization_id: organizationId,
      user_id: `gh-recruiter-${u.id}`,
      name: displayName,
      role: 'Recruiter',
      email,
      recruiter_status: status,
      updated_at: updatedAt,
      ats_created_at: createdAt,
    });
    userRows.push({
      organization_id: organizationId,
      user_id: `gh-hm-${u.id}`,
      name: displayName,
      role: 'HiringManager',
      email,
      recruiter_status: status,
      updated_at: updatedAt,
      ats_created_at: createdAt,
    });
  }

  // Synthetic "Unassigned" placeholders for the unknown-recruiter and
  // unknown-HM IDs that persistJobs writes when a Greenhouse job has nobody
  // in its hiring_team. Without these the UI falls through to its
  // title-case formatter and renders "Gh-Hm-Unknown" / "Gh-Recruiter-Unknown".
  userRows.push({
    organization_id: organizationId,
    user_id: 'gh-recruiter-unknown',
    name: 'Unassigned',
    role: 'Recruiter',
    email: null,
    recruiter_status: 'placeholder',
  });
  userRows.push({
    organization_id: organizationId,
    user_id: 'gh-hm-unknown',
    name: 'Unassigned',
    role: 'HiringManager',
    email: null,
    recruiter_status: 'placeholder',
  });

  await resilientUpsert(
    admin,
    tables?.users ?? 'users',
    userRows,
    { onConflict: 'user_id,organization_id', defaultToNull: false },
    'users upsert failed',
  );
  return userRows.length;
}

async function processJobs(
  admin: SupabaseClient,
  organizationId: string,
  state: SyncStateRow | null,
  startTime: number,
  opts: JobIngestOptions,
  run: RunContext,
): Promise<ProcessResult> {
  const stateKey = run?.stateResource ?? 'jobs';
  let rows = 0; // requisitions whose visible fields changed
  let seen = 0; // jobs returned by Harvest (templates included)
  let pages = state?.pages_fetched ?? 0;
  // Delta passes only ask for rows changed since the last pass.
  const cursor = state?.last_activity_after ?? undefined;
  // v3 rebuilds each job from /v3/jobs + owners, hiring managers, openings;
  // departments, offices and close reasons are read once per invocation.
  const v3JobLookups = await fetchV3JobLookups(run.v3);
  const source: AsyncIterable<HarvestPageResult<unknown>> = fetchV3JobPages(run.v3, { nextUrl: state?.next_url, updatedSince: cursor }, { lookups: v3JobLookups });

  for await (const page of source) {
    pages++;
    // Count what was persisted (templates are filtered out and deleted).
    const written = await persistJobs(admin, organizationId, page, opts, run?.tables);
    rows += written;
    seen += page.rows.length;

    if (!page.nextUrl && cursor) {
      // v3 does not say whether a hiring-team or opening edit bumps the
      // job's updated_at, so a delta pass also re-pulls every job whose
      // owners, hiring managers or openings changed since the cursor.
      const childChanged = await fetchV3JobIdsWithChildChanges(run.v3, cursor);
      for await (const extra of fetchV3JobPagesByIds(run.v3, childChanged, { lookups: v3JobLookups })) {
        rows += await persistJobs(admin, organizationId, extra, opts, run.tables);
        seen += extra.rows.length;
      }
    }

    await upsertSyncState(admin, organizationId, stateKey, {
      next_url: page.nextUrl ?? null,
      pages_fetched: pages,
      rows_seen: (state?.rows_seen ?? 0) + seen,
      rows_persisted: (state?.rows_persisted ?? 0) + rows,
      last_request_id: page.requestId,
      updated_at: new Date().toISOString(),
    });

    if (!page.nextUrl) {
      await upsertSyncState(admin, organizationId, stateKey, {
        status: 'completed',
        completed_at: new Date().toISOString(),
        last_activity_after: deltaCursorFrom(state?.started_at ?? null),
      });
      return { rows_persisted: rows, status: 'completed' };
    }
    if (Date.now() - startTime > PER_INVOCATION_BUDGET_MS) {
      return { rows_persisted: rows, status: 'paused' };
    }
  }
  return { rows_persisted: rows, status: 'completed' };
}

// ---- Job posts: where each requisition is posted -----------------------------
//
// Harvest /job_posts?live=true is the set of posts a candidate can see right
// now: external ones on the company careers page, internal ones on the
// internal board. It is small (hundreds of rows), so every pass pulls it in
// full and reconciles the whole org: posts that went live are stamped, posts
// that came down are cleared. Only rows whose values change are rewritten,
// so an unchanged requisition is not marked changed for the client cache.
// Greenhouse does not say where a post was syndicated (LinkedIn, Indeed);
// that stays an inference from applicant sources, made on the client.
async function processJobPosts(
  admin: SupabaseClient,
  organizationId: string,
  state: SyncStateRow | null,
  run: RunContext,
): Promise<ProcessResult> {
  type JobPost = { id: number; job_id?: number | null; external?: boolean; internal?: boolean; live?: boolean; active?: boolean; first_published_at?: string | null };
  const stateKey = run?.stateResource ?? 'job_posts';
  const requisitionsTable = run?.tables?.requisitions ?? 'requisitions';
  const external = new Map<string, string | null>();
  const internal = new Map<string, string | null>();
  let seen = 0;
  let pages = 0;
  const earliest = (current: string | null | undefined, next: string | null | undefined): string | null => {
    if (!next) return current ?? null;
    if (!current) return next;
    return next < current ? next : current;
  };
  const source: AsyncIterable<HarvestPageResult<JobPost>> = fetchV3LiveJobPostPages(run.v3);
  for await (const page of source) {
    pages++;
    seen += page.rows.length;
    for (const post of page.rows) {
      if (post.job_id == null || post.live === false) continue;
      const reqId = `gh-job-${post.job_id}`;
      if (post.external) external.set(reqId, earliest(external.get(reqId), post.first_published_at));
      if (post.internal) internal.set(reqId, earliest(internal.get(reqId), post.first_published_at));
    }
    await upsertSyncState(admin, organizationId, stateKey, { pages_fetched: pages, rows_seen: (state?.rows_seen ?? 0) + seen, last_request_id: page.requestId, updated_at: new Date().toISOString() });
  }

  // What the org's requisitions say today, so only real changes are written.
  const current = new Map<string, { posted_external_at: string | null; posted_internal_at: string | null; posting_checked_at: string | null }>();
  for (let from = 0; ; from += 1000) {
    const { data, error } = await admin
      .from(requisitionsTable)
      .select('req_id, posted_external_at, posted_internal_at, posting_checked_at')
      .eq('organization_id', organizationId)
      .order('req_id', { ascending: true })
      .range(from, from + 999);
    if (error) throw new Error(`job_posts: requisition read failed: ${error.message}`);
    for (const row of (data ?? []) as Array<{ req_id: string; posted_external_at: string | null; posted_internal_at: string | null; posting_checked_at: string | null }>) {
      current.set(row.req_id, { posted_external_at: row.posted_external_at, posted_internal_at: row.posted_internal_at, posting_checked_at: row.posting_checked_at });
    }
    if (!data || data.length < 1000) break;
  }

  const sameInstant = (a: string | null, b: string | null) => (a === b) || (!!a && !!b && new Date(a).getTime() === new Date(b).getTime());
  const now = new Date().toISOString();
  let written = 0;
  for (const [reqId, row] of current) {
    const nextExternal = external.get(reqId) ?? null;
    const nextInternal = internal.get(reqId) ?? null;
    const update: Record<string, unknown> = {};
    if (!sameInstant(row.posted_external_at, nextExternal)) update.posted_external_at = nextExternal;
    if (!sameInstant(row.posted_internal_at, nextInternal)) update.posted_internal_at = nextInternal;
    if (!row.posting_checked_at) update.posting_checked_at = now;
    if (Object.keys(update).length === 0) continue;
    const { error } = await admin.from(requisitionsTable).update(update).eq('organization_id', organizationId).eq('req_id', reqId);
    if (error) throw new Error(`job_posts: requisition update failed for ${reqId}: ${error.message}`);
    written++;
  }

  await upsertSyncState(admin, organizationId, stateKey, {
    status: 'completed',
    completed_at: now,
    rows_persisted: (state?.rows_persisted ?? 0) + written,
    last_activity_after: deltaCursorFrom(state?.started_at ?? null),
  });
  return { rows_persisted: written, status: 'completed' };
}

// ---- Per-tenant field mapping (gh_integrations.field_mapping) --------------
//
// Which Greenhouse job field means "Function" / "Region" for this company, and
// how its values translate. Missing config = function from the first
// department and region from the first office, both passed through as-is.
// A mapped value of '' means "ignore" (null for function; the AMER fallback
// for region, whose column is not nullable).

interface GhFieldRule {
  source?: string; // 'department' | 'office' | 'custom:<key>' | 'none'
  values?: Record<string, string>;
}
interface GhFieldMapping {
  function?: GhFieldRule;
  region?: GhFieldRule;
  /** Seniority / grade, e.g. a "Level" job custom field ("M3 - Manager"). */
  level?: GhFieldRule;
  /** Job family or employee class, e.g. an "Exempt Status" custom field. */
  job_family?: GhFieldRule;
  /** Compensation band on the job: min / mid / max currency custom fields. */
  comp_min?: GhFieldRule;
  comp_mid?: GhFieldRule;
  comp_max?: GhFieldRule;
  /** Base salary on the offer: a currency custom field on /offers. */
  offer_salary?: GhFieldRule;
  /**
   * Equity and sign-on terms on the offer (custom fields on /offers). When a
   * rule is missing the pass reads the offer field named like the term
   * (OFFER_TERM_DEFAULT_KEYS), so a tenant whose form uses the common names
   * needs no mapping.
   */
  offer_equity_type?: GhFieldRule;
  offer_equity_amount?: GhFieldRule;
  offer_sign_on_bonus?: GhFieldRule;
  offer_sign_on_bonus_amount?: GhFieldRule;
}

/** Offer custom-field keys read for each term when the tenant has no rule for it. Matched loosely (normKey). */
/** Where an offer form usually keeps its expiry date. The first key that holds a date wins. */
const OFFER_EXPIRY_KEYS = ['expire_date', 'expiration_date', 'expiry_date', 'offer_expiration_date', 'offer_expiry_date', 'offer_expires', 'expires_on'];

/** The offer's expiry date (YYYY-MM-DD) from its custom fields; null when it records none. */
function offerExpiry(cf: Record<string, unknown> | undefined): string | null {
  for (const key of OFFER_EXPIRY_KEYS) {
    const raw = customFieldValue({ custom_fields: cf ?? {} }, key);
    if (!raw) continue;
    const match = /^(\d{4}-\d{2}-\d{2})/.exec(String(raw).trim());
    if (match) return match[1];
  }
  return null;
}

const OFFER_TERM_DEFAULT_KEYS = {
  offer_equity_type: 'equity_type',
  offer_equity_amount: 'total_equity_amount',
  offer_sign_on_bonus: 'sign_on_bonus',
  offer_sign_on_bonus_amount: 'sign_on_bonus_amount',
} as const;

function customKeyFor(rule: GhFieldRule | undefined, fallback: string): string | null {
  const source = rule?.source;
  if (source == null) return fallback;
  return source.startsWith('custom:') ? source.slice('custom:'.length) : null;
}

/** Text of an offer custom field by rule (else the default key). Null when absent or blank. */
function offerText(cf: Record<string, unknown> | undefined, rule: GhFieldRule | undefined, fallback: string): string | null {
  const key = customKeyFor(rule, fallback);
  if (!key) return null;
  return customFieldValue({ custom_fields: cf ?? {} }, key);
}

/** Number of an offer custom field by rule (else the default key). Null when absent. */
function offerNumber(cf: Record<string, unknown> | undefined, rule: GhFieldRule | undefined, fallback: string): number | null {
  const key = customKeyFor(rule, fallback);
  if (!key) return null;
  return customFieldMoney(cf, key).amount;
}

/** A yes/no offer field as a boolean; null when absent or not a yes/no word. */
function yesNo(v: string | null): boolean | null {
  if (v == null) return null;
  const t = v.trim().toLowerCase();
  if (t === 'yes' || t === 'y' || t === 'true') return true;
  if (t === 'no' || t === 'n' || t === 'false') return false;
  return null;
}

/** Numeric value + currency unit from a Greenhouse currency-type custom field ({ value, unit }). */
function customFieldMoney(obj: Record<string, unknown> | undefined, key: string): { amount: number | null; unit: string | null } {
  const cf = obj ?? {};
  let raw = cf[key];
  if (raw === undefined) {
    const want = normKey(key);
    const hit = Object.keys(cf).find((k) => normKey(k) === want);
    raw = hit !== undefined ? cf[hit] : undefined;
  }
  if (raw == null) return { amount: null, unit: null };
  if (typeof raw === 'object') {
    const o = raw as { value?: unknown; unit?: unknown; amount?: unknown };
    const v = o.value ?? o.amount;
    const n = v == null ? NaN : Number(v);
    return { amount: Number.isFinite(n) ? n : null, unit: o.unit == null ? null : String(o.unit) };
  }
  const n = Number(String(raw).replace(/[^0-9.\-]/g, ''));
  return { amount: Number.isFinite(n) ? n : null, unit: null };
}

function moneyFromRule(obj: Record<string, unknown> | undefined, rule: GhFieldRule | undefined): { amount: number | null; unit: string | null } {
  const source = rule?.source ?? 'none';
  if (!source.startsWith('custom:')) return { amount: null, unit: null };
  return customFieldMoney(obj, source.slice('custom:'.length));
}
interface JobIngestOptions {
  reqNumberSource: string;
  fieldMapping: GhFieldMapping;
  /** gh_integrations.names_ingest_enabled: the only gate on the user-less name walk. */
  namesIngestEnabled?: boolean;
}

const REGION_VALUES = new Set(['AMER', 'EMEA', 'APAC', 'LATAM']);

function firstName(arr: unknown): string | null {
  const list = (arr as Array<{ name?: string | null } | null> | undefined) ?? [];
  const n = list.find((x) => x?.name)?.name?.trim();
  return n ? n : null;
}

// Greenhouse keys job.custom_fields by a slug of the field's display name
// ("Level" → "level"), which is not always the name_key discovery reports
// ("seniority"). Match the configured key loosely: exact, then normalized.
function normKey(k: string): string {
  return k.toLowerCase().replace(/[^a-z0-9]+/g, '');
}

function customFieldValue(job: Record<string, unknown>, key: string): string | null {
  const cf = (job.custom_fields as Record<string, unknown> | undefined) ?? {};
  let raw = cf[key];
  if (raw === undefined) {
    const want = normKey(key);
    const hit = Object.keys(cf).find((k) => normKey(k) === want);
    raw = hit !== undefined ? cf[hit] : undefined;
  }
  if (raw == null) return null;
  if (typeof raw === 'object') {
    const o = raw as { value?: unknown; name?: unknown };
    const v = o.value ?? o.name;
    return v == null ? null : String(v).trim() || null;
  }
  return String(raw).trim() || null;
}

/** Raw Greenhouse value for a rule's source, before value mapping. */
function sourceValue(job: Record<string, unknown>, source: string): string | null {
  if (source === 'none') return null;
  if (source === 'department') return firstName(job.departments);
  if (source === 'office') return firstName(job.offices);
  if (source.startsWith('custom:')) return customFieldValue(job, source.slice('custom:'.length));
  return null;
}

/** Function for a job: mapped value if configured, else the raw value. */
function resolveFunction(job: Record<string, unknown>, rule: GhFieldRule | undefined): string | null {
  const source = rule?.source ?? 'department';
  const raw = sourceValue(job, source);
  if (!raw) return null;
  const mapped = rule?.values?.[raw];
  if (mapped === undefined) return raw;
  return mapped === '' ? null : mapped;
}

/** Generic pass-through rule: mapped value, else raw value, else null. No default source. */
function resolveOptional(job: Record<string, unknown>, rule: GhFieldRule | undefined): string | null {
  const source = rule?.source ?? 'none';
  const raw = sourceValue(job, source);
  if (!raw) return null;
  const mapped = rule?.values?.[raw];
  if (mapped === undefined) return raw;
  return mapped === '' ? null : mapped;
}

/**
 * Region for a job: the mapped value if configured (a continent bucket or any
 * label), else the raw office name, else the AMER fallback that predates
 * this mapping (the column is not nullable).
 */
function resolveRegion(job: Record<string, unknown>, rule: GhFieldRule | undefined): string {
  const source = rule?.source ?? 'office';
  const raw = sourceValue(job, source);
  if (!raw) return 'AMER';
  const mapped = rule?.values?.[raw];
  if (mapped === undefined) return raw;
  if (mapped === '') return 'AMER';
  return REGION_VALUES.has(mapped) ? mapped : mapped.trim() || raw;
}

// Company-facing req number per gh_integrations.req_number_source. Greenhouse
// carries the company's own number in job.requisition_id and/or per opening in
// openings[].opening_id (Workday-style "JR" numbers usually land in one of
// those); some tenants keep it in a job custom field instead.
function resolveReqNumber(job: Record<string, unknown>, source: string): string | null {
  const clean = (v: unknown): string | null => {
    if (v == null) return null;
    const s = String(v).trim();
    return s.length > 0 ? s : null;
  };
  const requisitionId = clean(job.requisition_id);
  const openings = (job.openings as Array<{ opening_id?: string | null }> | undefined) ?? [];
  const openingId = openings.map((o) => clean(o.opening_id)).find((v) => v != null) ?? null;
  if (source === 'requisition_id') return requisitionId;
  if (source === 'opening_id') return openingId;
  if (source === 'job_id') return clean(job.id);
  if (source.startsWith('custom:')) {
    const key = source.slice('custom:'.length);
    const cf = (job.custom_fields as Record<string, unknown> | undefined) ?? {};
    const raw = cf[key];
    // Custom field values are scalars, or { value } / { name } for selects.
    if (raw && typeof raw === 'object') {
      const o = raw as { value?: unknown; name?: unknown };
      return clean(o.value ?? o.name);
    }
    return clean(raw);
  }
  return requisitionId ?? openingId;
}

function compBand(job: Record<string, unknown>, fm: GhFieldMapping): Record<string, unknown> {
  const cf = job.custom_fields as Record<string, unknown> | undefined;
  const lo = moneyFromRule(cf, fm.comp_min);
  const mid = moneyFromRule(cf, fm.comp_mid);
  const hi = moneyFromRule(cf, fm.comp_max);
  return {
    comp_band_min: lo.amount,
    comp_band_mid: mid.amount,
    comp_band_max: hi.amount,
    comp_currency: lo.unit ?? mid.unit ?? hi.unit ?? null,
  };
}

async function persistJobs(
  admin: SupabaseClient,
  organizationId: string,
  page: HarvestPageResult<unknown>,
  opts: JobIngestOptions,
  tables?: SyncTables,
): Promise<number> {
  const { reqNumberSource, fieldMapping } = opts;
  const requisitionsTable = tables?.requisitions ?? 'requisitions';
  // Import mapping at runtime via a CDN bundle would normally be required for
  // Deno; for our integration tests the mappers are exercised in Node-side
  // Jest. Here we inline the minimum job→requisition transform to avoid
  // pulling the entire React tree into the edge function bundle.
  const allRows = page.rows as Array<Record<string, unknown>>;
  // Greenhouse templates (job.is_template) are scaffolding, not reqs: no
  // hiring team, no candidates, and they sit "open" forever. Never persist
  // them, and remove any that an earlier pass stored.
  const templateIds = allRows.filter((job) => job.is_template === true).map((job) => `gh-job-${job.id}`);
  if (templateIds.length > 0) {
    const { error: tplErr } = await admin.from(requisitionsTable).delete().eq('organization_id', organizationId).in('req_id', templateIds);
    if (tplErr) console.warn('[jobs] template cleanup failed:', tplErr.message);
  }
  const rows = allRows.filter((job) => job.is_template !== true);
  const toInsert = rows.map((job) => ({
    organization_id: organizationId,
    req_id: `gh-job-${job.id}`,
    req_title: (job.name as string) ?? `Job ${job.id}`,
    function: resolveFunction(job, fieldMapping.function),
    job_family: resolveOptional(job, fieldMapping.job_family),
    level: resolveOptional(job, fieldMapping.level),
    ...compBand(job, fieldMapping),
    // Only what Greenhouse says. Its job payloads (via the v3 adapters)
    // carry no workplace type, so this is null (unknown), not a guessed 'Onsite'.
    location_type: null,
    location_region: resolveRegion(job, fieldMapping.region),
    location_city: ((job.offices as Array<{ name?: string }>) ?? [])[0]?.name ?? null,
    opened_at: job.opened_at ?? null,
    closed_at: job.closed_at ?? null,
    status: job.status === 'closed' ? 'Closed' : job.status === 'draft' ? 'OnHold' : 'Open',
    raw_status: job.status,
    hiring_manager_id:
      ghIdOrFallback(
        ((job.hiring_team as { hiring_managers?: Array<{ id: number }> }) ?? {}).hiring_managers,
        'hm',
      ) ??
      ghIdOrFallback(
        ((job.hiring_team as { recruiters?: Array<{ id: number }> }) ?? {}).recruiters,
        'recruiter',
      ) ??
      'gh-hm-unknown',
    recruiter_id:
      ghIdOrFallback(
        ((job.hiring_team as { recruiters?: Array<{ id: number }> }) ?? {}).recruiters,
        'recruiter',
      ) ?? 'gh-recruiter-unknown',
    // Greenhouse tenants record the operating unit (e.g. "BETA", "ALPHA West") in a
    // job custom field named business_unit; the department is the function.
    business_unit:
      (() => {
        const cf = (job.custom_fields as Record<string, unknown> | undefined) ?? {};
        const raw = cf.business_unit;
        const fromField = typeof raw === 'string' ? raw.trim() : (raw && typeof raw === 'object' && typeof (raw as { name?: unknown }).name === 'string' ? ((raw as { name: string }).name).trim() : '');
        // No custom field: unknown, not the department (that is the function).
        return fromField || null;
      })(),
    // Which team pays for the role — Greenhouse job custom field cost_center
    // ("Engineering - BETA", "Finance"). A second cut beside business_unit.
    cost_center:
      (() => {
        const cf = (job.custom_fields as Record<string, unknown> | undefined) ?? {};
        const raw = cf.cost_center;
        const fromField = typeof raw === 'string' ? raw.trim() : (raw && typeof raw === 'object' && typeof (raw as { name?: unknown }).name === 'string' ? ((raw as { name: string }).name).trim() : '');
        return fromField || null;
      })(),
    headcount_type: null,
    priority: null,
    // How many openings the job carries. The weekly report pack reports it as
    // "Openings". Absent openings array = the source did not say; null, not 1.
    // (Column added in migration 047; until it lands resilientUpsert strips it.)
    openings_count: Array.isArray(job.openings) ? (job.openings as unknown[]).length : null,
    // The earliest opening date Greenhouse reports for this job. The job-level
    // opened_at above ratchets forward when the opening set changes (measured:
    // some jobs moved forward by weeks or months, none
    // backward), so it is not a stable start for time to fill. Per-opening
    // dates do not move that way. Min of what Greenhouse sent; null if it sent
    // none. Never synthesised. (Column added in migration 057.)
    first_opening_opened_at: (() => {
      const dates = (Array.isArray(job.openings) ? job.openings as Array<{ opened_at?: string | null } | null> : [])
        .map((o) => o?.opened_at ?? null)
        .filter((d): d is string => typeof d === 'string' && d.length > 0)
        .sort();
      return dates[0] ?? null;
    })(),
    req_number: resolveReqNumber(job, reqNumberSource),
    // Identifier snapshot so support can see which Greenhouse field holds a
    // tenant's req numbers without re-querying Harvest. No PII.
    raw_data: {
      gh_job_id: job.id ?? null,
      ...greenhouseJobEvidence(job),
      requisition_id: job.requisition_id ?? null,
      // When Greenhouse first created the job record. Independent of the
      // opening set, so it bounds how far back a displaced open date can be.
      job_created_at: job.created_at ?? null,
      req_number_source: reqNumberSource,
      // Job custom fields (minus pay/equity) so mapping problems are
      // diagnosable: which keys exist, and what shape their values take.
      custom_fields: Object.fromEntries(
        Object.entries((job.custom_fields as Record<string, unknown> | undefined) ?? {})
          .filter(([k, v]) => !/compensation|equity|salary|pay/i.test(k) && (v == null || typeof v !== 'object')),
      ),
      // Distinct-value sources for the Field mapping UI.
      departments: ((job.departments as Array<{ name?: string | null } | null> | undefined) ?? []).map((d) => d?.name ?? null),
      offices: ((job.offices as Array<{ name?: string | null } | null> | undefined) ?? []).map((o) => o?.name ?? null),
    },
    // target_start_date is deliberately omitted: Greenhouse has no such
    // field and users set it in the On-Track Plan tab. Leaving it out of the
    // payload means delta re-pulls don't wipe it (upsert only updates the
    // columns present in the row).
  }));

  if (toInsert.length === 0) return 0;
  // Greenhouse bumps a job's updated_at for bookkeeping the dashboard never
  // shows, so a delta pass would otherwise report "new data" every cycle.
  // Count only rows that are new or change what a leader can see: status,
  // dates, owners, title. That count drives cache busting on the client.
  const meaningful = await countMeaningfulJobChanges(admin, organizationId, toInsert, requisitionsTable);
  await resilientUpsert(
    admin,
    requisitionsTable,
    toInsert,
    { onConflict: 'req_id,organization_id' },
    'requisitions upsert failed',
  );
  return meaningful;
}

const JOB_VISIBLE_FIELDS = ['req_title', 'status', 'opened_at', 'closed_at', 'first_opening_opened_at', 'hiring_manager_id', 'recruiter_id', 'function', 'business_unit', 'cost_center', 'location_region', 'req_number', 'openings_count'] as const;

async function countMeaningfulJobChanges(
  admin: SupabaseClient,
  organizationId: string,
  rows: Array<Record<string, unknown>>,
  requisitionsTable = 'requisitions',
): Promise<number> {
  const ids = rows.map((r) => r.req_id as string);
  const { data, error } = await admin
    .from(requisitionsTable)
    .select(['req_id', ...JOB_VISIBLE_FIELDS, 'raw_data'].join(','))
    .eq('organization_id', organizationId)
    .in('req_id', ids);
  // If the lookup fails, treat every row as a change (safe direction: refresh).
  if (error || !data) return rows.length;
  const existing = new Map((data as Array<Record<string, unknown>>).map((r) => [r.req_id as string, r]));
  // Dates come back from Postgres as "+00:00" strings and from Harvest as
  // "Z" strings; compare them as instants so formatting never counts as change.
  const norm = (v: unknown): string | null => {
    if (v == null || v === '') return null;
    const str = v instanceof Date ? v.toISOString() : String(v);
    if (/^\d{4}-\d{2}-\d{2}/.test(str)) {
      const t = Date.parse(str);
      if (!Number.isNaN(t)) return String(t);
    }
    return str;
  };
  let changed = 0;
  for (const row of rows) {
    const prev = existing.get(row.req_id as string);
    if (!prev) { changed++; continue; }
    if (JOB_VISIBLE_FIELDS.some((field) => norm(prev[field]) !== norm(row[field])) || greenhouseJobEvidenceFingerprint(prev.raw_data) !== greenhouseJobEvidenceFingerprint(row.raw_data)) changed++;
  }
  console.log(`[jobs] ${changed} of ${rows.length} rows changed visible fields`);
  return changed;
}

function isHarvestServiceAccount(name: string | null | undefined): boolean {
  return /^\s*\[HARVEST\]/i.test(name ?? '');
}

/**
 * Whether a Greenhouse offer resolved as rejected/declined was the CANDIDATE
 * saying no: the offer was sent, and the application was not closed by the
 * company (a rejection or a move to another req closes any open offer with
 * it). Shared rule with the webhook's offer mapper.
 */
export function offerWasDeclined(sentAt: string | null, disposition: string | null): boolean {
  if (!sentAt) return false;
  return disposition !== 'Rejected' && disposition !== 'Transferred';
}

/**
 * The hiring-team member of record. Greenhouse marks one recruiter and one
 * hiring manager per job as `responsible` — the "Primary recruiter" the UI
 * shows on every application — and lists the rest after. Taking the first
 * entry regardless credited whoever happened to be listed first.
 */
function ghIdOrFallback(arr: Array<{ id?: number; responsible?: boolean }> | undefined, role: 'hm' | 'recruiter'): string | null {
  if (!arr || arr.length === 0) return null;
  const id = (arr.find((m) => m?.responsible === true) ?? arr[0]).id;
  if (id == null) return null;
  return `gh-${role}-${id}`;
}

// Load the per-tenant Greenhouse stage clustering into an in-memory Map.
// Keyed by gh_stage_id (string) so /applications.current_stage.id (number)
// can stringify-and-look-up in O(1) during persistence.
async function loadStageMapping(
  admin: SupabaseClient,
  organizationId: string,
): Promise<Map<string, string>> {
  const m = new Map<string, string>();
  const { data, error } = await admin
    .from('gh_stage_mapping')
    .select('gh_stage_id, canonical_stage')
    .eq('organization_id', organizationId)
    .not('canonical_stage', 'is', null);
  if (error) {
    console.warn('[backfill] loadStageMapping failed; falling back to inline regex:', error.message);
    return m;
  }
  for (const row of (data ?? []) as Array<{ gh_stage_id: string; canonical_stage: string | null }>) {
    if (row.canonical_stage) m.set(String(row.gh_stage_id), row.canonical_stage);
  }
  return m;
}

// --- Stubs for the next commits in this phase; same plumbing pattern ---

async function processCandidates(
  admin: SupabaseClient,
  organizationId: string,
  state: SyncStateRow | null,
  startTime: number,
  opts: JobIngestOptions,
  run: RunContext,
): Promise<ProcessResult> {
  // /candidates is identity-level data. The funnel comes from /applications;
  // the only thing taken from here is the person's name, and only when an
  // org admin turned "Ingest candidate names" on (migration 080). Names go
  // to the encrypted store (candidate_names), never to a candidates column,
  // and only for people this organization holds an application row for.
  if (!opts.namesIngestEnabled) {
    await upsertSyncState(admin, organizationId, 'candidates', {
      status: 'completed',
      completed_at: new Date().toISOString(),
    });
    return { rows_persisted: 0, status: 'noop_completed' };
  }

  let pages = state?.pages_fetched ?? 0;
  let rowsSeen = state?.rows_seen ?? 0;
  let stored = state?.rows_persisted ?? 0;
  const updatedAfter = state?.last_activity_after ?? undefined;

  // v3 asks for id, first_name, last_name only (fields=); no contact data.
  const source: AsyncIterable<HarvestPageResult<unknown>> = fetchV3CandidateNamePages(run.v3, { nextUrl: state?.next_url, updatedSince: updatedAfter });
  for await (const page of source) {
    pages++;
    const rows = page.rows as Array<{ id?: number | string | null; first_name?: string | null; last_name?: string | null }>;
    rowsSeen += rows.length;
    const atsIds = rows.map((r) => (r.id != null ? String(r.id) : '')).filter(Boolean);
    const known = atsIds.length ? await knownAtsCandidateIds(admin, organizationId, atsIds) : new Set<string>();
    const entries: Array<{ personKey: string; name: string }> = [];
    for (const r of rows) {
      const id = r.id != null ? String(r.id) : '';
      if (!id || !known.has(id)) continue;
      const name = normalizeName(`${r.first_name ?? ''} ${r.last_name ?? ''}`);
      if (name) entries.push({ personKey: `gh:${id}`, name });
    }
    const result = entries.length ? await storeCandidateNames(admin, organizationId, entries) : { stored: 0, skipped: {} };
    stored += result.stored;

    await upsertSyncState(admin, organizationId, 'candidates', {
      next_url: page.nextUrl ?? null,
      pages_fetched: pages,
      rows_seen: rowsSeen,
      rows_persisted: stored,
      last_request_id: page.requestId,
      updated_at: new Date().toISOString(),
    });

    if (!page.nextUrl) {
      await upsertSyncState(admin, organizationId, 'candidates', {
        status: 'completed',
        completed_at: new Date().toISOString(),
        last_activity_after: deltaCursorFrom(state?.started_at ?? null),
      });
      // One audit row per completed walk: counts only, no user (scheduled).
      await recordNameAccess(admin, organizationId, null, 'ingest', { requested: rowsSeen, reason: 'greenhouse' }).catch(() => null);
      return { rows_persisted: stored, status: 'completed' };
    }
    if (Date.now() - startTime > PER_INVOCATION_BUDGET_MS) {
      return { rows_persisted: stored, status: 'paused' };
    }
  }
  return { rows_persisted: stored, status: 'completed' };
}

async function processApplications(
  admin: SupabaseClient,
  organizationId: string,
  state: SyncStateRow | null,
  startTime: number,
  run: RunContext,
): Promise<ProcessResult> {
  const stateKey = run.stateResource ?? 'applications';
  let totalPersisted = 0;
  let pages = state?.pages_fetched ?? 0;
  const lastActivityAfter = state?.last_activity_after ?? undefined;

  // Load the per-tenant stage clustering once. Mapping rows are populated by
  // the Phase 4 auto-mapper; if the table is empty we fall back to the inline
  // regex below. Looked up by gh_stage_id, not name, so the same display name
  // in two different jobs can still hit the right canonical bucket.
  const stageMap = await loadStageMapping(admin, organizationId);
  // Discovery only catalogues stage ids for a sample of jobs; the same stage
  // NAME on any other job should still follow the tenant's mapping.
  const stageNameMap = await loadStageNameMapping(admin, organizationId);
  // Greenhouse's own source taxonomy: source id → type name ("Job Boards",
  // "Referrals", "Agencies"...). Small list, one fetch per invocation.
  // v3: sources, rejection reasons and the per-page referrer / stage /
  // last-stage lookups the adapter needs (greenhouseV3Adapters/activityPages.ts).
  const v3Pass = await startV3ApplicationPass(run.v3);
  const sourceTypeById = v3Pass.sourceTypeById;
  const source: AsyncIterable<HarvestPageResult<unknown>> = fetchV3ApplicationPagesV1(run.v3, { nextUrl: state?.next_url, since: lastActivityAfter }, v3Pass, logV3Differences('applications'));

  for await (const page of source) {
    pages++;
    const persisted = await persistApplications(admin, organizationId, page, stageMap, stageNameMap, sourceTypeById, run?.tables);
    totalPersisted += persisted;

    await upsertSyncState(admin, organizationId, stateKey, {
      next_url: page.nextUrl ?? null,
      pages_fetched: pages,
      rows_seen: (state?.rows_seen ?? 0) + page.rows.length,
      rows_persisted: (state?.rows_persisted ?? 0) + totalPersisted,
      last_request_id: page.requestId,
      updated_at: new Date().toISOString(),
    });

    if (!page.nextUrl) {
      await upsertSyncState(admin, organizationId, stateKey, {
        status: 'completed',
        completed_at: new Date().toISOString(),
        // Advance the delta cursor for the next pass. Anchored to when THIS
        // pass started (minus overlap) so activity during the pass isn't lost.
        last_activity_after: deltaCursorFrom(state?.started_at ?? null),
      });
      return { rows_persisted: totalPersisted, status: 'completed' };
    }
    if (Date.now() - startTime > PER_INVOCATION_BUDGET_MS) {
      return { rows_persisted: totalPersisted, status: 'paused' };
    }
  }
  return { rows_persisted: totalPersisted, status: 'completed' };
}

async function persistApplications(
  admin: SupabaseClient,
  organizationId: string,
  page: HarvestPageResult<unknown>,
  stageMap: Map<string, string>,
  stageNameMap: Map<string, string>,
  sourceTypeById: Map<string, string>,
  tables?: SyncTables,
): Promise<number> {
  const rows = page.rows as Array<{
    id: number;
    candidate_id?: number;
    jobs?: Array<{ id?: number }>;
    applied_at?: string | null;
    last_activity_at?: string | null;
    rejected_at?: string | null;
    status?: string;
    current_stage?: { id?: number | string; name?: string } | null;
    rejection_reason?: { name?: string | null; type?: { name?: string } | null } | null;
    source?: { id?: number | string; public_name?: string; source_type?: { name?: string } } | null;
    credited_to?: { id?: number | null } | null;
    prospect?: boolean | null;
  }>;

  const candidateRows: Array<Record<string, unknown>> = [];
  const eventRows: Array<Record<string, unknown>> = [];

  for (const app of rows) {
    const jobId = app.jobs?.[0]?.id;
    if (jobId == null) continue;
    const reqId = `gh-job-${jobId}`;
    const candidateId = `gh-app-${app.id}`;

    const rawStageName = app.current_stage?.name ?? '';
    // Prefer the tenant-specific mapping (covers Contoso-style custom stages
    // like "VP Approved (Salary)"). Falls back to the inline regex for
    // generic names, then to the raw stage text so nothing silently goes
    // blank. Shared with the webhook so a live delivery and the next delta
    // pass land on the same canonical stage.
    const canonical: string | null = resolveCanonicalStage({
      stageId: app.current_stage?.id ?? null,
      stageName: rawStageName,
      appliedAt: app.applied_at ?? null,
      stageMap,
      stageNameMap,
    });

    // Disposition, terminal timestamps, rejection reason and raw_status all
    // come from the shared classifier (see _shared/greenhouse.ts).
    const outcome = classifyApplicationOutcome(app);
    const { isRejected, isWithdrew } = outcome;

    // Terminal timestamps:
    //   - Greenhouse's /applications endpoint does NOT return a hired_at field,
    //     and last_activity_at is NOT a hire date: Greenhouse keeps bumping it
    //     for post-hire onboarding activity, so using it as a fallback stacked
    //     every hire into "last week" until the offers pass overwrote it.
    //     hired_at is written only by processOffers (the offer's resolved_at,
    //     the acceptance; its start_date goes to planned_start_at). Hires
    //     with no offer record keep hired_at null per the data-truth policy:
    //     no invented terminal timestamps.
    //   - rejected_at and withdrawn_at both come from app.rejected_at; which
    //     column we write is decided by rejection_reason above.

    candidateRows.push({
      organization_id: organizationId,
      candidate_id: candidateId,
      // Names are never written here: they live only in candidate_names,
      // encrypted, behind the candidate_names.view grant (migration 080).
      // Greenhouse's own person id for this application. Not PII — it is the
      // only handle the UI has to deep-link a nameless row back to Greenhouse
      // (/people/{ats_candidate_id}?application_id={app.id}).
      ats_candidate_id: app.candidate_id != null ? String(app.candidate_id) : null,
      req_id: reqId,
      source: app.source?.public_name ?? app.source?.source_type?.name ?? 'Other',
      applied_at: app.applied_at ?? null,
      first_contacted_at: null,
      current_stage: canonical ?? rawStageName,
      current_stage_entered_at: null,
      // Must match CandidateDisposition values exactly ('Withdrawn', not 'Withdrew').
      disposition: outcome.disposition,
      // hired_at intentionally omitted (defaultToNull: false keeps the
      // offer-derived value across re-pulls).
      rejected_at: outcome.rejectedAt,
      withdrawn_at: outcome.withdrawnAt,
      // Closed because the person moved to another req: its own outcome,
      // never a rejection.
      transferred_at: outcome.transferredAt,
      raw_source: app.source?.public_name ?? app.source?.source_type?.name ?? null,
      // The ATS outcome string the client's hire classifier reads:
      // "<status>: <rejection reason>" when the ATS recorded a reason, else
      // just the status ("hired", "active", "rejected: Position filled").
      // Reason names are taxonomy labels, never personal data.
      raw_status: outcome.rawStatus,
      // The ATS's own reason label: for a company rejection, why; for a
      // withdrawal / declined offer, what the candidate said.
      rejection_reason: outcome.rejectionReason,
      // Greenhouse's credited_to is SOURCE credit — the sourcer or referrer
      // ("Applied via LinkedIn (Silas Kowalski)"), not the recruiter. It used to
      // be written as credited_to_id, which metrics attribute outcomes to,
      // so hires landed on sourcers. Kept as sourced_by_id; outcomes go to
      // the req's responsible recruiter. Written null explicitly so a re-pull
      // clears the old value.
      credited_to_id: null,
      sourced_by_id: app.credited_to?.id != null ? `gh-recruiter-${app.credited_to.id}` : null,
      // Greenhouse just listed this application, so it is not deleted there:
      // clear any mark a presence sweep left (migration 097). Rows never
      // marked are unchanged, so synced_at does not move for them.
      removed_in_ats_at: null,
      // Prospect = found and attached to the job before applying: the
      // sourcer's own pipeline, as opposed to an inbound applicant they were
      // credited for. Null when Harvest did not send the flag.
      is_prospect: typeof app.prospect === 'boolean' ? app.prospect : null,
      source_type:
        (app.source?.id != null ? sourceTypeById.get(String(app.source.id)) : undefined) ??
        app.source?.source_type?.name ??
        null,
    });

    if (app.applied_at) {
      eventRows.push(eventRow(organizationId, candidateId, reqId, 'STAGE_CHANGE', null, 'APPLIED', app.applied_at, 'applied'));
    }
    if (isRejected && app.rejected_at) {
      eventRows.push(eventRow(organizationId, candidateId, reqId, 'REJECTION_SENT', canonical, 'REJECTED', app.rejected_at, 'rejected'));
    }
    if (isWithdrew && app.rejected_at) {
      eventRows.push(eventRow(organizationId, candidateId, reqId, 'CANDIDATE_WITHDREW', canonical, 'WITHDREW', app.rejected_at, 'withdrew'));
    }
  }

  if (candidateRows.length > 0) {
    // defaultToNull: false means the upsert only writes columns we explicitly
    // include; offer_extended_at/offer_accepted_at written by processOffers
    // earlier or later in the run survive re-runs of this resource.
    await resilientUpsert(
      admin,
      tables?.candidates ?? 'candidates',
      candidateRows,
      { onConflict: 'candidate_id,organization_id', defaultToNull: false },
      'candidates upsert failed',
    );
  }
  if (eventRows.length > 0) {
    await resilientUpsert(
      admin,
      tables?.events ?? 'events',
      eventRows,
      { onConflict: 'event_id,organization_id' },
      'events upsert failed',
    );
  }
  return candidateRows.length;
}

/**
 * One step of the daily presence sweep: walk /v3/applications (ids only),
 * then check each PlatoVue application the walk did not list and mark the
 * ones an ids lookup answers without. The rules and the safety stop live in
 * _shared/greenhousePresence.ts; this supplies Greenhouse and the database.
 */
async function processApplicationPresence(
  admin: SupabaseClient,
  organizationId: string,
  startTime: number,
  v3: V3Session,
): Promise<{ rows_persisted: number; status: string; error?: string }> {
  const state = (await loadSyncState(admin, organizationId, PRESENCE_RESOURCE)) as PresenceState | null;
  if (!presenceSweepDue(state, Date.now())) return { rows_persisted: 0, status: 'not_due' };
  const save = (patch: PresenceState) =>
    upsertSyncState(admin, organizationId, PRESENCE_RESOURCE, { ...patch, api_version: 'v3', updated_at: new Date().toISOString() } as Partial<SyncStateRow>);
  const greenhouse = v3PresenceGreenhouse(v3);
  const io: PresenceIO = {
    listPage: (url) => greenhouse.listPage(url),
    applicationExists: (id) => greenhouse.applicationExists(id),
    async clearSeen() {
      const { error } = await admin.from('gh_presence_seen').delete().eq('organization_id', organizationId);
      if (error) throw new Error(`presence: could not clear seen ids: ${error.message}`);
    },
    async recordSeen(sweepStartedAt, chunk, ids) {
      const { error } = await admin.from('gh_presence_seen').upsert(
        { organization_id: organizationId, sweep_started_at: sweepStartedAt, chunk, gh_application_ids: ids },
        { onConflict: 'organization_id,sweep_started_at,chunk' },
      );
      if (error) throw new Error(`presence: could not record seen ids: ${error.message}`);
    },
    async pending(sweepStartedAt, limit) {
      const { data, error } = await admin.rpc('gh_presence_pending', { p_org: organizationId, p_sweep_started_at: sweepStartedAt, p_limit: limit });
      if (error) throw new Error(`presence: could not list unseen applications: ${error.message}`);
      const result = (data ?? {}) as Partial<PresencePending>;
      return {
        total: Number(result.total ?? 0),
        pending: Number(result.pending ?? 0),
        marked: Number(result.marked ?? 0),
        ids: Array.isArray(result.ids) ? result.ids.filter((id): id is string => typeof id === 'string') : [],
      };
    },
    async mark(candidateIds, at) {
      const ids = candidateIds.filter(id => ghApplicationIdOf(id) !== null);
      if (ids.length === 0) return 0;
      const { data, error } = await admin
        .from('candidates')
        .update({ removed_in_ats_at: at })
        .eq('organization_id', organizationId)
        .in('candidate_id', ids)
        .is('removed_in_ats_at', null)
        .select('candidate_id');
      if (error) throw new Error(`presence: could not mark removed applications: ${error.message}`);
      return (data ?? []).length;
    },
    async finish(sweepStartedAt) {
      const { data, error } = await admin.rpc('gh_presence_finish', { p_org: organizationId, p_sweep_started_at: sweepStartedAt });
      if (error) throw new Error(`presence: could not finish the sweep: ${error.message}`);
      return Number(data ?? 0);
    },
    save,
  };
  try {
    await save({ status: 'running' });
    const result = await runPresenceStep(io, state, {
      now: () => Date.now(),
      outOfTime: () => Date.now() - startTime > PER_INVOCATION_BUDGET_MS,
    });
    if (result.status === 'paused') await save({ status: 'paused' });
    if (result.warning) console.warn(`[backfill] application_presence ${organizationId}: ${result.warning}`);
    return { rows_persisted: result.marked + result.unmarked, status: result.status };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    await upsertSyncState(admin, organizationId, PRESENCE_RESOURCE, {
      status: 'failed',
      last_error: msg,
      last_request_id: err instanceof HarvestError ? err.requestId : null,
      updated_at: new Date().toISOString(),
    });
    return { rows_persisted: 0, status: 'failed', error: msg };
  }
}

/**
 * Interview bookings Greenhouse cancelled (see _shared/greenhouseInterviewBookings.ts).
 * Hourly once armed, after the normal resources. `options` is the operator's repair run:
 * a dry run reports and writes nothing; an applied run starts a sweep now
 * and arms the hourly one.
 */
async function processInterviewBookings(
  admin: SupabaseClient,
  organizationId: string,
  startTime: number,
  v3: V3Session,
  options: BookingsOptions = {},
): Promise<{ rows_persisted: number; status: string; error?: string; report?: unknown; next_after?: string | null; warning?: string; stop_reason?: string }> {
  const state = (await loadSyncState(admin, organizationId, BOOKINGS_RESOURCE)) as BookingsState | null;
  const save = (patch: BookingsState) =>
    upsertSyncState(admin, organizationId, BOOKINGS_RESOURCE, { ...patch, api_version: 'v3', updated_at: new Date().toISOString() } as Partial<SyncStateRow>);
  // Built on first use: the persist context a scheduled_interviews page uses.
  let persistContext: { nameMap: Map<string, string>; overrides: Map<string, string | null>; steps: InterviewStepStages } | null = null;
  const lookups = newInterviewLookups();
  const io: BookingsIO = {
    async listDue(after, limit) {
      let q = admin
        .from('events')
        .select('event_id, candidate_id, metadata')
        .eq('organization_id', organizationId)
        .eq('event_type', 'INTERVIEW_SCHEDULED')
        .like('event_id', 'gh-evt-%-int-%')
        .is('metadata->>cancelled_at', null)
        .order('event_id', { ascending: true })
        .limit(limit);
      if (after) q = q.gt('event_id', after);
      const { data, error } = await q;
      if (error) throw new Error(`bookings: could not list booked interviews: ${error.message}`);
      return (data ?? []) as Array<{ event_id: string; candidate_id: string; metadata: Record<string, unknown> | null }>;
    },
    async lookup(ghIds) {
      return lookupV3(ghIds, async (ids) => {
        const out = new Map<number, GhBooking>();
        for (const [id, answer] of await fetchV3InterviewsByIdV1(v3, ids, lookups)) out.set(id, answer);
        return out;
      });
    },
    async related(candidateIds) {
      const out: RelatedEvent[] = [];
      for (let i = 0; i < candidateIds.length; i += 100) {
        const { data, error } = await admin
          .from('events')
          .select('event_id, candidate_id, event_type, event_at, metadata')
          .eq('organization_id', organizationId)
          .in('candidate_id', candidateIds.slice(i, i + 100))
          .in('event_type', ['FEEDBACK_SUBMITTED', 'INTERVIEW_SCHEDULED', 'INTERVIEW_COMPLETED', 'SCREEN_COMPLETED']);
        if (error) throw new Error(`bookings: could not read scorecards: ${error.message}`);
        out.push(...((data ?? []) as RelatedEvent[]));
      }
      return out;
    },
    async persistFound(rows) {
      if (!persistContext) {
        persistContext = {
          nameMap: await loadStageNameMapping(admin, organizationId),
          overrides: await loadInterviewOverrides(admin, organizationId),
          steps: new InterviewStepStages(admin, organizationId, v3),
        };
      }
      await persistScheduledInterviews(
        admin, organizationId,
        { rows, nextUrl: null, rateLimit: { limit: null, remaining: null, reset: null }, status: 200, requestId: null, responseHeaders: {} } as HarvestPageResult<unknown>,
        persistContext.nameMap, persistContext.overrides, persistContext.steps,
      );
    },
    async writeMarks(marks) {
      let changed = 0;
      for (const m of marks) {
        // Only a row still booked is marked: a completion written meanwhile wins.
        const { data, error } = await admin
          .from('events')
          .update({ metadata: m.metadata })
          .eq('organization_id', organizationId)
          .eq('event_id', m.eventId)
          .eq('event_type', 'INTERVIEW_SCHEDULED')
          .select('event_id');
        if (error) throw new Error(`bookings: could not mark a booking: ${error.message}`);
        changed += (data ?? []).length;
      }
      return changed;
    },
    relink: (appIds) => relinkRebooks(admin, organizationId, appIds),
    save,
  };
  try {
    const result = await runBookingsStep(io, state, {
      now: () => Date.now(),
      outOfTime: () => Date.now() - startTime > PER_INVOCATION_BUDGET_MS,
    }, options);
    if (result.warning) console.warn(`[backfill] ${BOOKINGS_RESOURCE} ${organizationId}: ${result.warning}`);
    return {
      rows_persisted: options.dryRun ? 0 : reportMarks(result.report) + result.report.relinked,
      status: result.status,
      report: result.report,
      next_after: result.nextAfter ?? null,
      ...(result.warning ? { warning: result.warning } : {}),
      ...(result.stopReason ? { stop_reason: result.stopReason } : {}),
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (!options.dryRun) {
      await upsertSyncState(admin, organizationId, BOOKINGS_RESOURCE, {
        status: 'failed',
        last_error: msg,
        last_request_id: err instanceof HarvestError ? err.requestId : null,
        updated_at: new Date().toISOString(),
      });
    }
    return { rows_persisted: 0, status: 'failed', error: msg };
  }
}

/** Logs a v3 adapter's per-page difference counts (counts only: never ids, names or values). */
function logV3Differences(resource: string): (report: Record<string, number | undefined>) => void {
  return (report) => {
    if (Object.keys(report).length) console.log(`[v3 ${resource}] differences`, JSON.stringify(report));
  };
}



async function processOffers(
  admin: SupabaseClient,
  organizationId: string,
  state: SyncStateRow | null,
  startTime: number,
  fieldMapping: GhFieldMapping,
  run: RunContext,
): Promise<ProcessResult> {
  const stateKey = run.stateResource ?? 'offers';
  let totalPersisted = 0;
  let pages = state?.pages_fetched ?? 0;
  // Delta passes only ask for rows changed since the last pass.
  const cursor = state?.last_activity_after ?? undefined;
  const source: AsyncIterable<HarvestPageResult<unknown> & { v3RowCount?: number }> = fetchV3OfferPagesV1(run.v3, { nextUrl: state?.next_url, since: cursor }, logV3Differences('offers'));
  let v3Rows = 0;

  for await (const page of source) {
    pages++;
    v3Rows += page.v3RowCount ?? 0;
    // v3 answers an empty list (not 403) when the credential lacks the
    // private-data permission: a full pass that saw no offer is an error.
    if (!page.nextUrl && zeroOffersOnFullPass({ deltaCursor: cursor, rowsSeenBefore: state?.rows_seen, v3RowsThisInvocation: v3Rows })) {
      throw new Error(ZERO_OFFERS_ON_FULL_PASS);
    }
    // Every application on the page is re-read in full, so the outcome
    // written is exact (a reopened offer clears its acceptance; a moved
    // acceptance leaves no second event). See _shared/greenhouseOfferExact.ts.
    const pageRows = page.rows as Array<{ application_id?: number | null }>;
    const appIds = [...new Set(pageRows.map((r) => r.application_id).filter((id): id is number => typeof id === 'number'))];
    const full = appIds.length ? await fetchV3OffersForApplicationsV1(run.v3, appIds) : [];
    const exactApps = new Set(full.map((o) => o.application_id));
    // An application the full read did not return keeps the page's rows and the old write-only rule.
    const rest = pageRows.filter((r) => typeof r.application_id !== 'number' || !exactApps.has(r.application_id));
    const toPersist: HarvestPageResult<unknown> = { ...page, rows: [...full, ...rest] };
    const persisted = await persistOffers(admin, organizationId, toPersist, fieldMapping, run?.tables, exactApps);
    totalPersisted += persisted;

    await upsertSyncState(admin, organizationId, stateKey, {
      next_url: page.nextUrl ?? null,
      pages_fetched: pages,
      rows_seen: (state?.rows_seen ?? 0) + page.rows.length,
      rows_persisted: (state?.rows_persisted ?? 0) + totalPersisted,
      last_request_id: page.requestId,
      updated_at: new Date().toISOString(),
    });

    if (!page.nextUrl) {
      await upsertSyncState(admin, organizationId, stateKey, {
        status: 'completed',
        completed_at: new Date().toISOString(),
        last_activity_after: deltaCursorFrom(state?.started_at ?? null),
      });
      return { rows_persisted: totalPersisted, status: 'completed' };
    }
    if (Date.now() - startTime > PER_INVOCATION_BUDGET_MS) {
      return { rows_persisted: totalPersisted, status: 'paused' };
    }
  }
  return { rows_persisted: totalPersisted, status: 'completed' };
}

async function persistOffers(
  admin: SupabaseClient,
  organizationId: string,
  page: HarvestPageResult<unknown>,
  fieldMapping: GhFieldMapping,
  tables?: SyncTables,
  /** Applications whose COMPLETE offer list is in `page.rows`: their outcome is written exactly. */
  exactApps?: ReadonlySet<number>,
): Promise<number> {
  const candidatesTable = tables?.candidates ?? 'candidates';
  const eventsTable = tables?.events ?? 'events';
  const rows = page.rows as Array<{
    id: number;
    application_id?: number;
    sent_at?: string | null;
    resolved_at?: string | null;
    /** Harvest's name for the offer's start date. */
    starts_at?: string | null;
    /** Older payloads, and the webhook, spell it start_date. */
    start_date?: string | null;
    status?: string;
    custom_fields?: Record<string, unknown> | null;
  }>;

  // Build the per-candidate offer summary. Greenhouse can have multiple offers
  // per application (re-issued, retracted, re-sent). The dashboard cares about
  // the FIRST extended timestamp (when did the company commit) and the FINAL
  // accepted/declined resolution. Iterate by sent_at to settle ties.
  //
  // hired_at: we derive this from accepted offers — prefer offer.start_date
  // (the candidate's actual day-one date as set in the offer) and fall back to
  // offer.resolved_at (when the offer status flipped to accepted). The
  // processApplications pass writes hired_at = last_activity_at as a weak
  // fallback for hires with no offer record at all, but Greenhouse keeps
  // bumping last_activity_at for post-hire onboarding activity — so for the
  // ~99% of hires that DO have an accepted offer, this overwrites with the
  // truthful date. Without this, TTF metrics are off by an average of ~7
  // months and frequently look like multi-year fills.
  type OfferSummary = {
    application_id: number;
    offer_extended_at: string | null;
    offer_accepted_at: string | null;
    offer_declined_at: string | null;
    hired_at: string | null;
    planned_start_at: string | null;
    /** Base salary on the LATEST offer (by sent_at), from the tenant's offer_salary field. */
    salary: number | null;
    currency: string | null;
    latestSentAt: string | null;
    /** Equity and sign-on terms on the LATEST offer (by sent_at) that recorded them. Null = not recorded. */
    equityType: string | null;
    equityAmount: number | null;
    signOnBonus: boolean | null;
    signOnBonusAmount: number | null;
    signOnBonusCurrency: string | null;
    termsSentAt: string | null;
    customKeys: string[] | null;
    /** The latest sent offer (by sent_at): its proposed start and its expiry. */
    latestOfferSentAt: string | null;
    proposedStartAt: string | null;
    expiresAt: string | null;
  };
  const byApp = new Map<number, OfferSummary>();
  for (const o of rows) {
    if (o.application_id == null) continue;
    const existing = byApp.get(o.application_id) ?? {
      application_id: o.application_id,
      offer_extended_at: null,
      offer_accepted_at: null,
      offer_declined_at: null,
      hired_at: null,
      planned_start_at: null,
      salary: null,
      currency: null,
      latestSentAt: null,
      equityType: null,
      equityAmount: null,
      signOnBonus: null,
      signOnBonusAmount: null,
      signOnBonusCurrency: null,
      termsSentAt: null,
      customKeys: null,
      latestOfferSentAt: null,
      proposedStartAt: null,
      expiresAt: null,
    };
    if (o.custom_fields && typeof o.custom_fields === 'object') existing.customKeys = Object.keys(o.custom_fields);
    const money = moneyFromRule(o.custom_fields ?? undefined, fieldMapping.offer_salary);
    if (money.amount != null && (!existing.latestSentAt || (o.sent_at ?? '') >= existing.latestSentAt)) {
      existing.salary = money.amount;
      existing.currency = money.unit;
      existing.latestSentAt = o.sent_at ?? existing.latestSentAt;
    }
    // Equity and sign-on terms: the latest offer that recorded any of them
    // wins as a set, so a re-issued offer replaces the earlier terms.
    const cf = o.custom_fields ?? undefined;
    const equityType = offerText(cf, fieldMapping.offer_equity_type, OFFER_TERM_DEFAULT_KEYS.offer_equity_type);
    const equityAmount = offerNumber(cf, fieldMapping.offer_equity_amount, OFFER_TERM_DEFAULT_KEYS.offer_equity_amount);
    const signOnBonus = yesNo(offerText(cf, fieldMapping.offer_sign_on_bonus, OFFER_TERM_DEFAULT_KEYS.offer_sign_on_bonus));
    const signOnBonusAmount = offerNumber(cf, fieldMapping.offer_sign_on_bonus_amount, OFFER_TERM_DEFAULT_KEYS.offer_sign_on_bonus_amount);
    const bonusKey = customKeyFor(fieldMapping.offer_sign_on_bonus_amount, OFFER_TERM_DEFAULT_KEYS.offer_sign_on_bonus_amount);
    const bonusCurrency = bonusKey ? customFieldMoney(cf, bonusKey).unit : null;
    const hasTerms = equityType != null || equityAmount != null || signOnBonus != null || signOnBonusAmount != null;
    if (hasTerms && (!existing.termsSentAt || (o.sent_at ?? '') >= existing.termsSentAt)) {
      existing.equityType = equityType;
      existing.equityAmount = equityAmount;
      existing.signOnBonus = signOnBonus;
      existing.signOnBonusAmount = signOnBonusAmount;
      existing.signOnBonusCurrency = bonusCurrency;
      existing.termsSentAt = o.sent_at ?? existing.termsSentAt;
    }
    if (o.sent_at) {
      if (!existing.offer_extended_at || new Date(o.sent_at) < new Date(existing.offer_extended_at)) {
        existing.offer_extended_at = o.sent_at;
      }
      // The latest sent offer carries the terms still on the table: its
      // proposed start date and when it lapses.
      if (!existing.latestOfferSentAt || o.sent_at >= existing.latestOfferSentAt) {
        existing.latestOfferSentAt = o.sent_at;
        existing.proposedStartAt = o.starts_at ?? o.start_date ?? null;
        existing.expiresAt = offerExpiry(cf);
      }
    }
    if (o.resolved_at && o.status === 'accepted' && (!existing.offer_accepted_at || o.resolved_at >= existing.offer_accepted_at)) {
      existing.offer_accepted_at = o.resolved_at;
      // The accepted offer is the hire event: hired_at is the acceptance
      // timestamp, always. The start date the offer carries is its own fact
      // (planned_start_at), shown as "accepted, awaiting start" until it
      // passes. Dating the hire by the start put it weeks to the right of
      // its own forecast, and nobody here verifies that the person started.
      existing.hired_at = o.resolved_at;
      existing.planned_start_at = o.starts_at ?? o.start_date ?? null;
    }
    if (o.resolved_at && (o.status === 'rejected' || o.status === 'declined')) {
      existing.offer_declined_at = o.resolved_at;
    }
    byApp.set(o.application_id, existing);
  }

  if (byApp.size === 0) return 0;

  // Look up req_id for each candidate so OFFER_* events carry the right req
  // attribution. /offers itself doesn't include the job, so we read from our
  // own candidates table (populated earlier in the run by processApplications).
  const candidateIds = Array.from(byApp.keys()).map((appId) => `gh-app-${appId}`);
  const reqByCandidate = new Map<string, string>();
  const dispositionByCandidate = new Map<string, string | null>();
  // Supabase has a URL length limit on the .in() filter; chunk large batches.
  for (let i = 0; i < candidateIds.length; i += 200) {
    const slice = candidateIds.slice(i, i + 200);
    const { data, error } = await admin
      .from(candidatesTable)
      .select('candidate_id, req_id, disposition')
      .eq('organization_id', organizationId)
      .in('candidate_id', slice);
    if (error) {
      console.warn('[offers] req lookup failed for chunk:', error.message);
      continue;
    }
    for (const r of (data ?? []) as Array<{ candidate_id: string; req_id: string; disposition: string | null }>) {
      reqByCandidate.set(r.candidate_id, r.req_id);
      dispositionByCandidate.set(r.candidate_id, r.disposition);
    }
  }

  // Build the per-candidate upsert. defaultToNull: false preserves all other
  // candidate columns (name, applied_at, current_stage, etc.) — we only write
  // the offer timestamps.
  const candidateUpdates: Array<Record<string, unknown>> = [];
  const eventRows: Array<Record<string, unknown>> = [];
  const notDeclined: string[] = [];
  // Applications written exactly (their full offer list was read): what each
  // did with its acceptance, for the stale-event cleanup below.
  const exactOutcome = new Map<number, ExactAcceptance>();

  for (const summary of byApp.values()) {
    const candidateId = `gh-app-${summary.application_id}`;
    const reqId = reqByCandidate.get(candidateId);
    if (!reqId) {
      // Offer for an application we haven't ingested yet; processApplications
      // will catch it on a subsequent pass. Skip rather than fabricate.
      continue;
    }
    // Greenhouse resolves an offer as `rejected` whenever it is closed
    // without acceptance — including when the COMPANY rejects the
    // application (or moves the person to another req) with an offer on it,
    // and even when the offer was never sent. Only a sent offer on an
    // application the company did not close is the candidate saying no.
    if (summary.offer_declined_at && !offerWasDeclined(summary.offer_extended_at, dispositionByCandidate.get(candidateId) ?? null)) {
      summary.offer_declined_at = null;
      notDeclined.push(candidateId);
    }

    const update: Record<string, unknown> = {
      organization_id: organizationId,
      candidate_id: candidateId,
    };
    if (summary.offer_extended_at) update.offer_extended_at = summary.offer_extended_at;
    if (summary.offer_accepted_at) update.offer_accepted_at = summary.offer_accepted_at;
    // Overwrite the application-pass hired_at (last_activity_at) with the
    // accurate offer-derived hire date. See OfferSummary comment above.
    if (summary.hired_at) update.hired_at = summary.hired_at;
    // Written null on an acceptance without a start date, so a re-pull clears
    // a start the offer no longer carries.
    if (summary.offer_accepted_at) update.planned_start_at = summary.planned_start_at;
    // An offer still out: the start date it proposes (null when it names
    // none). Every reader of planned_start_at gates on an acceptance, so a
    // proposed start never counts as a pending start.
    else if (summary.offer_extended_at) update.planned_start_at = summary.proposedStartAt;
    if (summary.offer_extended_at) update.offer_expires_at = summary.expiresAt;
    // Candidate declined the offer (Greenhouse offer status rejected/declined
    // on a sent offer the company did not close). Written null otherwise so
    // a re-pull clears a decline recorded under the old rule.
    update.offer_rejected_at = summary.offer_declined_at ?? null;
    if (summary.salary != null) {
      update.offer_base_salary = summary.salary;
      update.offer_currency = summary.currency;
    }
    // Written even when null: a re-pull must clear a term the offer form no
    // longer records, and null is the honest value for "not recorded".
    if (summary.offer_extended_at || summary.termsSentAt) {
      update.offer_equity_type = summary.equityType;
      update.offer_equity_amount = summary.equityAmount;
      update.offer_sign_on_bonus = summary.signOnBonus;
      update.offer_sign_on_bonus_amount = summary.signOnBonusAmount;
      update.offer_sign_on_bonus_currency = summary.signOnBonusCurrency;
    }
    // Diagnostic: which custom-field keys the latest offer carried (keys only,
    // no values), so a tenant's salary field can be located without Harvest.
    if (summary.customKeys) update.raw_data = { offer_custom_field_keys: summary.customKeys };
    // The application's full offer list was read: it is the whole truth, so
    // what it no longer holds is cleared rather than left as it was.
    const exact = exactApps?.has(summary.application_id) ?? false;
    if (exact) {
      const acceptance = exactAcceptance(summary.offer_accepted_at, dispositionByCandidate.get(candidateId) ?? null);
      exactOutcome.set(summary.application_id, acceptance);
      update.offer_extended_at = summary.offer_extended_at;
      if (!summary.offer_extended_at) update.offer_expires_at = null;
      if (acceptance === 'clear') {
        // Reopened (or never accepted): no acceptance, so no hire.
        update.offer_accepted_at = null;
        update.hired_at = null;
        if (!summary.offer_extended_at) update.planned_start_at = null;
      } else if (acceptance === 'keep') {
        // Greenhouse marks the application hired: its acceptance, hire and
        // start stay as they are.
        delete update.planned_start_at;
      }
    }
    // Only enqueue the upsert if we actually have an offer field to write.
    if (exact || update.offer_extended_at || update.offer_accepted_at || update.hired_at || update.offer_rejected_at || update.offer_base_salary != null || notDeclined.includes(candidateId)) {
      candidateUpdates.push(update);
    }

    if (summary.offer_extended_at) {
      eventRows.push(
        eventRow(
          organizationId,
          candidateId,
          reqId,
          'OFFER_EXTENDED',
          null,
          'OFFER',
          summary.offer_extended_at,
          'offer_extended',
        ),
      );
    }
    if (summary.offer_accepted_at) {
      eventRows.push(
        { ...eventRow(
          organizationId,
          candidateId,
          reqId,
          'OFFER_ACCEPTED',
          'OFFER',
          'HIRED',
          summary.offer_accepted_at,
          'offer_accepted',
        ), metadata: { planned_start_at: summary.planned_start_at, start_date_source: 'greenhouse_offer', actual_start_verified: false } },
      );
    }
    if (summary.offer_declined_at) {
      eventRows.push(
        eventRow(
          organizationId,
          candidateId,
          reqId,
          'OFFER_DECLINED',
          'OFFER',
          'WITHDREW',
          summary.offer_declined_at,
          'offer_declined',
        ),
      );
    }
  }

  if (candidateUpdates.length > 0) {
    await resilientUpsert(
      admin,
      candidatesTable,
      candidateUpdates,
      { onConflict: 'candidate_id,organization_id', defaultToNull: false },
      'candidates offer-merge failed',
    );
  }
  // A decline recorded under the old rule left an OFFER_DECLINED event
  // behind; ids are deterministic per (application, resolved_at), so the
  // rows are removed by candidate rather than re-derived.
  for (let i = 0; i < notDeclined.length; i += 200) {
    const slice = notDeclined.slice(i, i + 200);
    const { error } = await admin
      .from(eventsTable)
      .delete()
      .eq('organization_id', organizationId)
      .eq('event_type', 'OFFER_DECLINED')
      .in('candidate_id', slice);
    if (error) console.warn('[offers] stale OFFER_DECLINED cleanup failed:', error.message);
  }
  if (eventRows.length > 0) {
    await resilientUpsert(
      admin,
      eventsTable,
      eventRows,
      { onConflict: 'event_id,organization_id' },
      'offer events upsert failed',
    );
  }
  // Exactly-written applications: remove every offer event their full list no
  // longer produces (a reopened offer's acceptance, the event an acceptance
  // or first-sent date left behind when it moved). After the upsert, so an
  // application is never left without its current events.
  if (exactOutcome.size > 0) {
    const keep = new Set(eventRows.map((e) => String(e.event_id)));
    const exactCandidates = [...exactOutcome.keys()].map((id) => `gh-app-${id}`);
    const stale: string[] = [];
    for (let i = 0; i < exactCandidates.length; i += 200) {
      const { data, error } = await admin
        .from(eventsTable)
        .select('event_id, candidate_id')
        .eq('organization_id', organizationId)
        .in('candidate_id', exactCandidates.slice(i, i + 200))
        .in('event_type', ['OFFER_EXTENDED', 'OFFER_ACCEPTED', 'OFFER_DECLINED']);
      if (error) { console.warn('[offers] stale offer event lookup failed:', error.message); continue; }
      const byApp = new Map<number, string[]>();
      for (const r of (data ?? []) as Array<{ event_id: string; candidate_id: string }>) {
        const appId = Number(r.candidate_id.replace('gh-app-', ''));
        byApp.set(appId, [...(byApp.get(appId) ?? []), r.event_id]);
      }
      for (const [appId, ids] of byApp) stale.push(...staleOfferEventIds(appId, ids, keep, exactOutcome.get(appId) ?? 'keep'));
    }
    for (let i = 0; i < stale.length; i += 200) {
      const { error } = await admin.from(eventsTable).delete().eq('organization_id', organizationId).in('event_id', stale.slice(i, i + 200));
      if (error) console.warn('[offers] stale offer event cleanup failed:', error.message);
    }
  }
  return candidateUpdates.length;
}

// ---- scheduled_interviews --------------------------------------------------
//
// Harvest's /applications only exposes the CURRENT stage, so the applications
// pass cannot say WHEN a candidate reached Screen / HM Screen / Onsite. The
// global /scheduled_interviews list does: each row has an application_id, an
// interview name (which lines up with the tenant's stage names) and a start
// time. We turn those into:
//   - STAGE_CHANGE → <canonical stage> at the EARLIEST interview for that
//     application + stage (one per pair; later re-pulls never move it later)
//   - INTERVIEW_COMPLETED per completed interview (HM friction / latency)
//   - SCREEN_COMPLETED per completed recruiter screen (recruiter metrics)
// The stage comes from resolveInterviewStage (_shared/greenhouseInterviewStage.ts):
// an admin pin on the name, else the job stage the interview step sits in,
// else the name. Interviews that resolve to no interview stage are skipped,
// never guessed. The interview stage set (SCREEN, HM_SCREEN, ONSITE, FINAL)
// lives in that module too.

/** Job-stage lookups (/jobs/{id}/stages) one pass may make to place unknown steps. */
const MAX_JOB_STAGE_LOOKUPS = 5;

/**
 * Interview step id → canonical stage of the job stage containing it, for one
 * pass (one invocation). Read from gh_interview_steps + gh_stage_mapping a
 * page of step ids at a time, so the 14k-row stage mapping is never loaded
 * whole. A step the job_stages pass has not recorded (a step added to an
 * existing stage may not move that stage's updated_at, which is the delta
 * cursor) is learned from its job's stages, at most MAX_JOB_STAGE_LOOKUPS
 * jobs per pass; anything still unknown resolves by name, as before.
 */
class InterviewStepStages {
  /** Step id → canonical (null: the step's stage has no mapping). Only known steps. */
  readonly stepStages = new Map<string, string | null>();
  private readonly stageOfStep = new Map<string, string>();
  private readonly stageCanon = new Map<string, string | null>();
  private readonly looked = new Set<string>();
  private readonly learnedJobs = new Set<string>();
  private lookupsLeft = MAX_JOB_STAGE_LOOKUPS;
  private available = true;

  constructor(
    private readonly admin: SupabaseClient,
    private readonly organizationId: string,
    /** Unknown steps are learned from Harvest v3. */
    private readonly v3: V3Session,
    /** False in a shadow run: learning writes the live gh_interview_steps. */
    canLearnFromGreenhouse = true,
  ) {
    if (!canLearnFromGreenhouse) this.lookupsLeft = 0;
  }

  knows(stepId: number | string | null | undefined): boolean {
    return stepId != null && this.stageOfStep.has(String(stepId));
  }

  canLearn(): boolean {
    return this.available && this.lookupsLeft > 0;
  }

  /** Read the job stage of every step id not yet looked up in this pass. */
  async prime(stepIds: Array<number | string | null | undefined>): Promise<void> {
    if (!this.available) return;
    const ids = [...new Set(stepIds.filter((v) => v != null).map(String))]
      .filter((id) => /^\d+$/.test(id) && !this.looked.has(id));
    if (ids.length === 0) return;
    for (const id of ids) this.looked.add(id);
    for (let i = 0; i < ids.length; i += 200) {
      const { data, error } = await this.admin
        .from('gh_interview_steps')
        .select('gh_interview_id, gh_stage_id')
        .eq('organization_id', this.organizationId)
        .in('gh_interview_id', ids.slice(i, i + 200));
      if (error) {
        console.warn('[interview steps] gh_interview_steps unreadable (apply migration 096); resolving by name:', error.message);
        this.available = false;
        return;
      }
      for (const r of (data ?? []) as Array<{ gh_interview_id: number | string; gh_stage_id: number | string }>) {
        this.stageOfStep.set(String(r.gh_interview_id), String(r.gh_stage_id));
      }
    }
    await this.fill(ids);
  }

  /**
   * Record the steps of jobs whose interviews named a step we have never seen.
   * A failed lookup (deleted job, rate limit) is logged and skipped.
   */
  async learnJobs(jobIds: string[]): Promise<void> {
    const learned: string[] = [];
    for (const jobId of new Set(jobIds)) {
      if (!this.canLearn()) break;
      if (this.learnedJobs.has(jobId)) continue;
      this.learnedJobs.add(jobId);
      this.lookupsLeft--;
      try {
        const stages: GhJobStageWithInterviews[] = await fetchV3JobStagesForJob(this.v3, jobId);
        const rows = interviewStepRows(this.organizationId, stages, new Date().toISOString());
        if (rows.length === 0) continue;
        if (!(await upsertInterviewSteps(this.admin, rows))) { this.available = false; break; }
        for (const r of rows) {
          this.stageOfStep.set(String(r.gh_interview_id), String(r.gh_stage_id));
          learned.push(String(r.gh_interview_id));
        }
      } catch (err) {
        console.warn(`[interview steps] job ${jobId} stages lookup failed:`, err instanceof Error ? err.message : String(err));
      }
    }
    if (learned.length) await this.fill(learned);
  }

  /** Canonical stage for each given step whose job stage is known. */
  private async fill(stepIds: string[]): Promise<void> {
    const wanted = [...new Set(stepIds.map((id) => this.stageOfStep.get(id)).filter((v): v is string => !!v))]
      .filter((stageId) => !this.stageCanon.has(stageId));
    for (let i = 0; i < wanted.length; i += 200) {
      const slice = wanted.slice(i, i + 200);
      const { data, error } = await this.admin
        .from('gh_stage_mapping')
        .select('gh_stage_id, canonical_stage')
        .eq('organization_id', this.organizationId)
        .in('gh_stage_id', slice);
      if (error) { console.warn('[interview steps] stage mapping read failed:', error.message); continue; }
      for (const id of slice) this.stageCanon.set(id, null);
      for (const r of (data ?? []) as Array<{ gh_stage_id: string; canonical_stage: string | null }>) {
        this.stageCanon.set(String(r.gh_stage_id), r.canonical_stage ?? null);
      }
    }
    for (const id of stepIds) {
      const stageId = this.stageOfStep.get(id);
      if (stageId) this.stepStages.set(id, this.stageCanon.get(stageId) ?? null);
    }
  }
}

/**
 * Prime the step lookup for a page and learn the jobs behind steps nobody has
 * recorded. A pinned name needs no step, so it never costs a lookup.
 */
async function primeInterviewSteps(
  admin: SupabaseClient,
  organizationId: string,
  steps: InterviewStepStages,
  items: Array<InterviewStep & { appId: number }>,
  pins: Map<string, string | null>,
  candidatesTable = 'candidates',
): Promise<void> {
  await steps.prime(items.map((i) => i.stepId));
  if (!steps.canLearn()) return;
  const unknownApps = new Set<string>();
  for (const i of items) {
    if (i.stepId == null || steps.knows(i.stepId) || pins.has(i.name.toLowerCase())) continue;
    unknownApps.add(`gh-app-${i.appId}`);
  }
  if (unknownApps.size === 0) return;
  const reqs = await lookupReqIds(admin, organizationId, [...unknownApps], candidatesTable);
  const jobs = [...reqs.values()].map(jobIdFromReqId).filter((v): v is string => !!v);
  if (jobs.length) await steps.learnJobs(jobs);
}

/**
 * Greenhouse user id → the `users.user_id` an interviewer resolves to.
 *
 * persistUsers writes every Greenhouse user twice — `gh-recruiter-<id>` AND
 * `gh-hm-<id>` — so either prefix resolves to a name. Interview participation
 * is keyed on the HM form because that is the prefix persistScorecards already
 * writes into events.actor_user_id for submitted feedback. Both sides of the
 * "who still owes a scorecard" set difference therefore speak one id form:
 * INTERVIEW_COMPLETED.metadata.interviewer_ids minus the
 * FEEDBACK_SUBMITTED.metadata.interviewer_id values that share a gh_interview_id.
 */
function interviewerUserId(ghUserId: number | null | undefined): string | null {
  return ghUserId == null ? null : `gh-hm-${ghUserId}`;
}

async function processScheduledInterviews(
  admin: SupabaseClient,
  organizationId: string,
  state: SyncStateRow | null,
  startTime: number,
  run: RunContext,
): Promise<ProcessResult> {
  const stateKey = run.stateResource ?? 'scheduled_interviews';
  let totalPersisted = 0;
  let pages = state?.pages_fetched ?? 0;
  const cursor = state?.last_activity_after ?? undefined;

  const nameMap = await loadStageNameMapping(admin, organizationId);
  // Admin overrides by interview name win over job-stage, stage-name and regex mapping.
  const overrides = await loadInterviewOverrides(admin, organizationId);
  const steps = new InterviewStepStages(admin, organizationId, run.v3, !run.shadow);
  // A fresh pass restarts the per-name counts; otherwise re-pulls double them.
  if (!state?.next_url) {
    await admin.from(run?.tables?.gh_interview_names ?? 'gh_interview_names').update({ seen_count: 0 }).eq('organization_id', organizationId);
  }
  const source: AsyncIterable<HarvestPageResult<unknown>> = fetchV3InterviewPagesV1(run.v3, { nextUrl: state?.next_url, since: cursor }, newInterviewLookups(), logV3Differences('scheduled_interviews'));

  for await (const page of source) {
    pages++;
    const persisted = await persistScheduledInterviews(admin, organizationId, page, nameMap, overrides, steps, run?.tables);
    totalPersisted += persisted;
    // Held interviews Greenhouse now lists as skipped or back to be scheduled.
    // v3 pages carry every row's status, the to_be_scheduled rows the v1
    // mapping drops included.
    const sightings = (page as { statuses?: InterviewStatusSighting[] }).statuses
      ?? interviewStatusSightings(page.rows as Array<{ id: number; application_id?: number | null; status?: string | null }>);
    await cancelHeldInterviews(admin, organizationId, sightings, run?.tables?.events ?? 'events');

    await upsertSyncState(admin, organizationId, stateKey, {
      next_url: page.nextUrl ?? null,
      pages_fetched: pages,
      rows_seen: (state?.rows_seen ?? 0) + page.rows.length,
      rows_persisted: (state?.rows_persisted ?? 0) + totalPersisted,
      last_request_id: page.requestId,
      updated_at: new Date().toISOString(),
    });

    if (!page.nextUrl) {
      await upsertSyncState(admin, organizationId, stateKey, {
        status: 'completed',
        completed_at: new Date().toISOString(),
        last_activity_after: deltaCursorFrom(state?.started_at ?? null),
      });
      return { rows_persisted: totalPersisted, status: 'completed' };
    }
    if (Date.now() - startTime > PER_INVOCATION_BUDGET_MS) {
      return { rows_persisted: totalPersisted, status: 'paused' };
    }
  }
  return { rows_persisted: totalPersisted, status: 'completed' };
}

/**
 * Stage name (lower-cased) → canonical stage, derived from the tenant's
 * gh_stage_mapping by majority vote across jobs. Used for application stages
 * on jobs discovery didn't catalogue and for interview kit names, which are
 * almost always named after their stage ("Final Panel Interview" → whatever
 * the admin mapped it to) before the generic regex fallback.
 */
async function loadStageNameMapping(
  admin: SupabaseClient,
  organizationId: string,
): Promise<Map<string, string>> {
  const votes = new Map<string, Map<string, number>>();
  const { data, error } = await admin
    .from('gh_stage_mapping')
    .select('gh_stage_name, canonical_stage')
    .eq('organization_id', organizationId)
    .not('canonical_stage', 'is', null);
  if (error) {
    console.warn('[backfill] loadStageNameMapping failed; regex only:', error.message);
    return new Map();
  }
  for (const row of (data ?? []) as Array<{ gh_stage_name: string; canonical_stage: string }>) {
    const key = row.gh_stage_name.trim().toLowerCase();
    const perName = votes.get(key) ?? new Map<string, number>();
    perName.set(row.canonical_stage, (perName.get(row.canonical_stage) ?? 0) + 1);
    votes.set(key, perName);
  }
  const out = new Map<string, string>();
  for (const [name, perName] of votes) {
    let best: string | null = null;
    let bestN = 0;
    for (const [canon, n] of perName) if (n > bestN) { best = canon; bestN = n; }
    if (best) out.set(name, best);
  }
  return out;
}

async function persistScheduledInterviews(
  admin: SupabaseClient,
  organizationId: string,
  page: HarvestPageResult<unknown>,
  nameMap: Map<string, string>,
  overrides: Map<string, string | null>,
  steps: InterviewStepStages,
  tables?: SyncTables,
): Promise<number> {
  const candidatesTable = tables?.candidates ?? 'candidates';
  const eventsTable = tables?.events ?? 'events';
  const rows = page.rows as Array<{
    id: number;
    application_id?: number | null;
    status?: string | null;
    start?: { date_time?: string | null } | null;
    end?: { date_time?: string | null } | null;
    interview?: { id?: number; name?: string | null } | null;
    organizer?: { id?: number | null } | null;
    interviewers?: Array<{ id?: number | null; response_status?: string | null }> | null;
  }>;

  // Earliest interview per (application, canonical stage) on this page.
  const stageEntry = new Map<string, { appId: number; canon: string; at: string; name: string }>();
  const completions: Array<{
    appId: number;
    canon: string;
    interviewId: number;
    at: string;
    organizerId: number | null;
    // Harvest's interview STEP id (`interview.id`) — the interview kit, not
    // this occurrence. It is the only id /scheduled_interviews and /scorecards
    // share (scorecards carry `interview_step.id`), so it is what the two
    // event kinds are joined on.
    stepId: number | null;
    name: string;
    interviewerIds: string[];
    /** interviewer user id → invite response (needs_action / declined / tentative / accepted). */
    responses: Record<string, string>;
    startAt: string;
    endAt: string | null;
    /** Greenhouse's status for the interview, as listed. */
    ghStatus: string | null;
  }> = [];
  // Interviews still on the calendar. They become INTERVIEW_SCHEDULED rows
  // under the same event id a completion would use, so when Greenhouse marks
  // the interview complete the upsert turns the row into the completion.
  const scheduled: typeof completions = [];
  // Distinct interview names seen on this page → how often each resolved to
  // each stage. Keyed by the normalised name; `display` carries the original
  // casing for the row we write when the name is new to this tenant.
  const namesTally = new Map<string, { votes: Map<string | null, number>; n: number; display: string }>();

  // Which job stage each step on this page sits in (one read per page).
  const pageItems: Array<InterviewStep & { appId: number }> = [];
  for (const iv of rows) {
    const step = scheduledInterviewStep(iv);
    if (iv.application_id != null && iv.start?.date_time && step.name) pageItems.push({ ...step, appId: iv.application_id });
  }
  await primeInterviewSteps(admin, organizationId, steps, pageItems, overrides, candidatesTable);
  const maps: InterviewStageMaps = { pins: overrides, stepStages: steps.stepStages, nameMap };

  for (const iv of rows) {
    const appId = iv.application_id;
    const startAt = iv.start?.date_time ?? null;
    const { name, stepId } = scheduledInterviewStep(iv);
    if (appId == null || !startAt || !name) continue;
    // Match on the same normalised form the override lookup uses. Keying by
    // the raw casing split "Final Interview" from "Final interview" into two
    // rows and two independent pins, and the lower-cased lookup then kept
    // only one of them. The name is still stored and shown as written.
    const nameKey = name.toLowerCase();
    const canon = resolveInterviewStage(name, stepId, maps).stage;
    const seen = namesTally.get(nameKey) ?? { votes: new Map<string | null, number>(), n: 0, display: name };
    seen.n += 1;
    seen.votes.set(canon, (seen.votes.get(canon) ?? 0) + 1);
    namesTally.set(nameKey, seen);
    if (!canon) continue;

    const key = `${appId}|${canon}`;
    const prev = stageEntry.get(key);
    if (!prev || new Date(startAt) < new Date(prev.at)) {
      stageEntry.set(key, { appId, canon, at: startAt, name });
    }
    const isDone = iv.status === 'complete' || iv.status === 'awaiting_feedback';
    if (isDone || iv.status === 'scheduled') {
      // Distinct interviewers only: `scorecards_due` is a headcount, and
      // Harvest occasionally repeats a person across panel slots.
      const interviewerIds: string[] = [];
      const responses: Record<string, string> = {};
      for (const p of iv.interviewers ?? []) {
        const uid = interviewerUserId(p?.id);
        if (!uid) continue;
        if (!interviewerIds.includes(uid)) interviewerIds.push(uid);
        if (p?.response_status) responses[uid] = p.response_status;
      }
      (isDone ? completions : scheduled).push({
        appId,
        canon,
        interviewId: iv.id,
        at: isDone ? (iv.end?.date_time ?? startAt) : startAt,
        organizerId: iv.organizer?.id ?? null,
        stepId: iv.interview?.id ?? null,
        name,
        interviewerIds,
        responses,
        startAt,
        endAt: iv.end?.date_time ?? null,
        ghStatus: iv.status ?? null,
      });
    }
  }
  // A name now resolves per step, so one name can land on different stages
  // across jobs. The row records the stage most of this page's sightings
  // counted as, and null ("skipped") only when none of them counted.
  const namesSeen = new Map<string, { canonical: string | null; n: number; display: string }>();
  for (const [key, t] of namesTally) {
    let canonical: string | null = null;
    let best = 0;
    for (const [stage, n] of t.votes) if (stage && n > best) { canonical = stage; best = n; }
    namesSeen.set(key, { canonical, n: t.n, display: t.display });
  }
  await recordInterviewNames(admin, organizationId, namesSeen, tables?.gh_interview_names ?? 'gh_interview_names');
  if (stageEntry.size === 0 && completions.length === 0 && scheduled.length === 0) return 0;

  // Resolve req_id from our own candidates table (interviews don't carry the
  // job). Applications not ingested yet are skipped, not fabricated.
  const appIds = new Set<number>();
  for (const e of stageEntry.values()) appIds.add(e.appId);
  for (const c of completions) appIds.add(c.appId);
  for (const c of scheduled) appIds.add(c.appId);

  // What we already hold for these interviews: a scheduled row whose start
  // moved is a reschedule, and a completion keeps the count its scheduled row
  // accumulated.
  // Applications whose rebook links need recomputing after the upsert.
  const relinkApps = new Set<number>();
  const priorMeta = await lookupInterviewMeta(
    admin, organizationId,
    [...completions, ...scheduled].map((c) => `gh-evt-${c.appId}-int-${c.interviewId}`),
    eventsTable,
  );
  const reqByCandidate = await lookupReqIds(admin, organizationId, Array.from(appIds).map((id) => `gh-app-${id}`), candidatesTable);

  // STAGE_CHANGE rows: keep the earliest across re-pulls by checking what is
  // already stored before overwriting.
  const stageRows: Array<Record<string, unknown>> = [];
  const stageIds = Array.from(stageEntry.values()).map((e) => `gh-evt-${e.appId}-stage-${e.canon}`);
  const existingAt = await lookupEventTimes(admin, organizationId, stageIds, eventsTable);
  for (const e of stageEntry.values()) {
    const candidateId = `gh-app-${e.appId}`;
    const reqId = reqByCandidate.get(candidateId);
    if (!reqId) continue;
    const eventId = `gh-evt-${e.appId}-stage-${e.canon}`;
    const prior = existingAt.get(eventId);
    if (prior && new Date(prior) <= new Date(e.at)) continue;
    stageRows.push({
      organization_id: organizationId,
      event_id: eventId,
      candidate_id: candidateId,
      req_id: reqId,
      event_type: 'STAGE_CHANGE',
      from_stage: null,
      to_stage: e.canon,
      actor_user_id: 'gh-recruiter-unknown',
      event_at: e.at,
      // Stage entries carry no interview facts. Written explicitly because
      // this payload is upserted together with the completion rows below and
      // PostgREST takes the column set from the union of the rows.
      metadata: null,
    });
  }

  const completionRows: Array<Record<string, unknown>> = [];
  for (const c of completions) {
    const candidateId = `gh-app-${c.appId}`;
    const reqId = reqByCandidate.get(candidateId);
    if (!reqId) continue;
    const actor = c.organizerId != null ? `gh-recruiter-${c.organizerId}` : 'gh-recruiter-unknown';
    const isScreen = c.canon === 'SCREEN';
    // No candidate PII in metadata: interview kit names and internal user ids
    // only — never a candidate name, email, or free-text feedback.
    // Observed call length, for the capacity model. Greenhouse schedules
    // every interview with a start and an end; when the end is missing or
    // precedes the start the duration is null, never a default.
    const durationMin = c.endAt
      ? Math.round((new Date(c.endAt).getTime() - new Date(c.startAt).getTime()) / 60000)
      : null;
    const timing = {
      started_at: c.startAt,
      ended_at: c.endAt,
      duration_min: durationMin != null && durationMin >= 0 ? durationMin : null,
    };
    const prior = priorMeta.get(`gh-evt-${c.appId}-int-${c.interviewId}`);
    // A booking the bookings sweep saw cancelled BY STATUS (skipped,
    // to_be_scheduled) is never turned into a completion by Greenhouse's
    // clock: awaiting_feedback is set by time alone. Only 'complete' (someone
    // marked it held, or every scorecard is in) revives it. A deletion cannot
    // be undone in Greenhouse, so a booking recorded 'deleted' that is listed
    // again was never deleted: any held status revives it.
    if (prior?.cancelled_at && prior.metadata.gh_status !== GH_STATUS_DELETED && c.ghStatus !== 'complete') continue;
    if (prior?.cancelled_at) relinkApps.add(c.appId);
    const rescheduleCount = prior?.reschedule_count ?? 0;
    const carried = carriedBookingFields(prior, c.startAt);
    const metadata = isScreen
      ? { gh_interview_id: c.stepId, interview_name: c.name, interviewer_ids: c.interviewerIds, responses: c.responses, reschedule_count: rescheduleCount, ...timing, ...carried, gh_status: c.ghStatus }
      : {
          gh_interview_id: c.stepId,
          interview_name: c.name,
          interviewer_ids: c.interviewerIds,
          scorecards_due: c.interviewerIds.length,
          responses: c.responses,
          reschedule_count: rescheduleCount,
          ...timing,
          ...carried,
          gh_status: c.ghStatus,
        };
    completionRows.push({
      organization_id: organizationId,
      event_id: `gh-evt-${c.appId}-int-${c.interviewId}`,
      candidate_id: candidateId,
      req_id: reqId,
      event_type: isScreen ? 'SCREEN_COMPLETED' : 'INTERVIEW_COMPLETED',
      from_stage: null,
      to_stage: c.canon,
      actor_user_id: actor,
      event_at: c.at,
      metadata,
    });
  }

  // Scheduled rows: the booked load. A row that already turned into a
  // completion is never downgraded back to scheduled.
  const scheduledRows: Array<Record<string, unknown>> = [];
  for (const c of scheduled) {
    const candidateId = `gh-app-${c.appId}`;
    const reqId = reqByCandidate.get(candidateId);
    if (!reqId) continue;
    const eventId = `gh-evt-${c.appId}-int-${c.interviewId}`;
    const prior = priorMeta.get(eventId);
    if (prior && prior.event_type !== 'INTERVIEW_SCHEDULED') continue;
    const moved = prior?.started_at != null && prior.started_at !== c.startAt;
    const rescheduleCount = (prior?.reschedule_count ?? 0) + (moved ? 1 : 0);
    const durationMin = c.endAt
      ? Math.round((new Date(c.endAt).getTime() - new Date(c.startAt).getTime()) / 60000)
      : null;
    // Listed as booked again: Greenhouse has it on the calendar, so a
    // cancellation the sweep recorded no longer holds (carried fields drop it).
    if (prior?.cancelled_at) relinkApps.add(c.appId);
    scheduledRows.push({
      organization_id: organizationId,
      event_id: eventId,
      candidate_id: candidateId,
      req_id: reqId,
      event_type: 'INTERVIEW_SCHEDULED',
      from_stage: null,
      to_stage: c.canon,
      actor_user_id: c.organizerId != null ? `gh-recruiter-${c.organizerId}` : 'gh-recruiter-unknown',
      event_at: c.startAt,
      metadata: {
        gh_interview_id: c.stepId,
        interview_name: c.name,
        interviewer_ids: c.interviewerIds,
        responses: c.responses,
        reschedule_count: rescheduleCount,
        started_at: c.startAt,
        ended_at: c.endAt,
        duration_min: durationMin != null && durationMin >= 0 ? durationMin : null,
        ...carriedBookingFields(prior, c.startAt),
        ...(moved ? movedFields(prior) : {}),
        gh_status: c.ghStatus,
      },
    });
  }

  const all = [...stageRows, ...completionRows, ...scheduledRows];
  if (all.length > 0) {
    await resilientUpsert(admin, eventsTable, all, { onConflict: 'event_id,organization_id' }, 'interview events upsert failed');
  }
  // A booking new to us may be the rebooking of one the sweep saw cancelled
  // (same application and step): link it now. Recomputed per application,
  // so it does not matter which of the two reached us first.
  for (const r of [...completionRows, ...scheduledRows]) {
    if (!priorMeta.has(r.event_id as string)) {
      const ids = /^gh-evt-([0-9]+)-int-/.exec(r.event_id as string);
      if (ids) relinkApps.add(Number(ids[1]));
    }
  }
  if (relinkApps.size > 0) await relinkRebooks(admin, organizationId, [...relinkApps], eventsTable);
  return all.length;
}

/** What a booking's prior row passes on to the row that replaces it (same event id). */
type PriorInterview = {
  event_type: string;
  started_at: string | null;
  reschedule_count: number;
  cancelled_at: string | null;
  metadata: Record<string, unknown>;
};

/**
 * Fields a re-written interview row keeps from the row it replaces: the first
 * start we saw (known only when the row was never moved before we kept it),
 * the start before the latest move, and the rebook link. cancelled_at is NOT
 * carried: a row Greenhouse lists again is not cancelled.
 */
function carriedBookingFields(prior: PriorInterview | undefined, startAt: string): Record<string, unknown> {
  const m = prior?.metadata ?? {};
  const out: Record<string, unknown> = {};
  const first = typeof m.first_started_at === 'string'
    ? m.first_started_at
    : !prior
      ? startAt
      : prior.reschedule_count === 0 && prior.started_at
        ? prior.started_at
        : null;
  if (first) out.first_started_at = first;
  for (const k of ['previous_started_at', 'moved_after_decline', 'decline_tracked_moves', 'rebooked_from', 'inherited_reschedules', 'rebooked_after_decline']) {
    if (m[k] !== undefined && m[k] !== null) out[k] = m[k];
  }
  return out;
}

/**
 * A move: the start it moved from, and whether an interviewer on the booking
 * had declined before it (a fact, not a cause). decline_tracked_moves counts
 * the moves recorded this way: moves counted before it existed have no
 * decline answer, so a reader knows the answer only while it covers every
 * move of the booking.
 */
function movedFields(prior: PriorInterview | undefined): Record<string, unknown> {
  const tracked = prior?.metadata?.decline_tracked_moves;
  const out: Record<string, unknown> = {
    previous_started_at: prior?.started_at ?? null,
    decline_tracked_moves: (typeof tracked === 'number' && Number.isFinite(tracked) ? tracked : 0) + 1,
  };
  const responses = prior?.metadata?.responses;
  if (responses && typeof responses === 'object' && Object.values(responses as Record<string, unknown>).includes('declined')) {
    out.moved_after_decline = true;
  }
  return out;
}

/**
 * Recompute rebook links (planRebooks) for every interview event of these
 * applications and write the rows whose link changed. Reads the
 * applications' interview rows only; a failure is logged and left for the
 * next pass. Returns rows changed.
 */
/**
 * Held interviews (INTERVIEW_COMPLETED / SCREEN_COMPLETED) that Greenhouse now
 * lists with a status saying they did not take place become cancelled
 * bookings, unless a scorecard says they were held (cancelledHeldPatch in
 * _shared/greenhouseInterviewBookings.ts). Updated in place under the same
 * event id, so synced_at moves and every cache picks the change up. Returns
 * how many rows changed.
 */
async function cancelHeldInterviews(
  admin: SupabaseClient,
  organizationId: string,
  sightings: readonly InterviewStatusSighting[],
  eventsTable = 'events',
): Promise<number> {
  const statusById = new Map<string, string>();
  for (const s of sightings) {
    if (BOOKING_CANCELLED_STATUSES.has(s.status)) statusById.set(`gh-evt-${s.application_id}-int-${s.id}`, s.status);
  }
  if (statusById.size === 0) return 0;
  const ids = [...statusById.keys()];
  const held: RelatedEvent[] = [];
  for (let i = 0; i < ids.length; i += 200) {
    const { data, error } = await admin
      .from(eventsTable)
      .select('event_id, candidate_id, event_type, event_at, metadata')
      .eq('organization_id', organizationId)
      .in('event_id', ids.slice(i, i + 200))
      .in('event_type', [...HELD_INTERVIEW_EVENT_TYPES]);
    if (error) { console.warn('[interviews] held-interview lookup failed:', error.message); return 0; }
    held.push(...((data ?? []) as RelatedEvent[]));
  }
  if (held.length === 0) return 0;
  // Scorecards and other sittings of those applications, for the card-backed rule.
  const candidates = [...new Set(held.map((h) => h.candidate_id))];
  const related: RelatedEvent[] = [];
  for (let i = 0; i < candidates.length; i += 100) {
    const { data, error } = await admin
      .from(eventsTable)
      .select('event_id, candidate_id, event_type, event_at, metadata')
      .eq('organization_id', organizationId)
      .in('candidate_id', candidates.slice(i, i + 100))
      .in('event_type', ['FEEDBACK_SUBMITTED', 'INTERVIEW_SCHEDULED', 'INTERVIEW_COMPLETED', 'SCREEN_COMPLETED']);
    // Without the scorecards a held interview could be cancelled wrongly: change nothing.
    if (error) { console.warn('[interviews] scorecard lookup failed; held interviews left as they are:', error.message); return 0; }
    related.push(...((data ?? []) as RelatedEvent[]));
  }
  const now = Date.now();
  const apps = new Set<number>();
  let changed = 0;
  for (const h of held) {
    const patch = cancelledHeldPatch(h, statusById.get(h.event_id), related, now);
    if (!patch) continue;
    const { error } = await admin.from(eventsTable).update(patch).eq('organization_id', organizationId).eq('event_id', h.event_id);
    if (error) { console.warn('[interviews] cancelling a held interview failed:', error.message); continue; }
    changed++;
    const appId = Number(h.candidate_id.replace('gh-app-', ''));
    if (Number.isSafeInteger(appId)) apps.add(appId);
  }
  // A cancelled sitting can be what a later booking replaced.
  if (apps.size > 0) await relinkRebooks(admin, organizationId, [...apps], eventsTable);
  return changed;
}

async function relinkRebooks(admin: SupabaseClient, organizationId: string, appIds: number[], eventsTable = 'events'): Promise<number> {
  let changed = 0;
  const unique = [...new Set(appIds)];
  for (let i = 0; i < unique.length; i += 100) {
    const candidateIds = unique.slice(i, i + 100).map((id) => `gh-app-${id}`);
    const { data, error } = await admin
      .from(eventsTable)
      .select('event_id, event_type, metadata')
      .eq('organization_id', organizationId)
      .in('candidate_id', candidateIds)
      .like('event_id', 'gh-evt-%-int-%');
    if (error) { console.warn('[interviews] rebook lookup failed:', error.message); continue; }
    const rows = (data ?? []) as Array<{ event_id: string; event_type: string; metadata: Record<string, unknown> | null }>;
    const byId = new Map(rows.map((r) => [r.event_id, r]));
    const facts = rows.map(bookingFactOf).filter((f): f is BookingFact => f !== null);
    for (const plan of planRebooks(facts)) {
      const row = byId.get(plan.eventId);
      if (!row) continue;
      const { error: upErr } = await admin
        .from(eventsTable)
        .update({ metadata: rebookedMetadata(row.metadata, plan) })
        .eq('organization_id', organizationId)
        .eq('event_id', plan.eventId);
      if (upErr) { console.warn('[interviews] rebook link write failed:', upErr.message); continue; }
      changed++;
    }
  }
  return changed;
}

/** Existing interview rows by event id: type, scheduled start, reschedule count, cancellation and the metadata itself. */
async function lookupInterviewMeta(
  admin: SupabaseClient,
  organizationId: string,
  eventIds: string[],
  eventsTable = 'events',
): Promise<Map<string, PriorInterview>> {
  const out = new Map<string, PriorInterview>();
  for (let i = 0; i < eventIds.length; i += 200) {
    const slice = eventIds.slice(i, i + 200);
    const { data, error } = await admin
      .from(eventsTable)
      .select('event_id, event_type, metadata')
      .eq('organization_id', organizationId)
      .in('event_id', slice);
    if (error) { console.warn('[interviews] prior interview lookup failed for chunk:', error.message); continue; }
    for (const r of (data ?? []) as Array<{ event_id: string; event_type: string; metadata: (Record<string, unknown> & { started_at?: string | null; reschedule_count?: number | null; cancelled_at?: string | null }) | null }>) {
      out.set(r.event_id, {
        event_type: r.event_type,
        started_at: r.metadata?.started_at ?? null,
        reschedule_count: r.metadata?.reschedule_count ?? 0,
        cancelled_at: typeof r.metadata?.cancelled_at === 'string' ? r.metadata.cancelled_at : null,
        metadata: r.metadata ?? {},
      });
    }
  }
  return out;
}

/** Interview name (lower-cased) → admin override stage; null = explicitly skipped. */
async function loadInterviewOverrides(admin: SupabaseClient, organizationId: string): Promise<Map<string, string | null>> {
  const out = new Map<string, string | null>();
  const { data, error } = await admin
    .from('gh_interview_names')
    .select('name, override_stage, override_set')
    .eq('organization_id', organizationId)
    .eq('override_set', true);
  if (error) return out; // column missing until migration 038 is applied
  // Names are stored in the tenant's own casing, and rows written before the
  // ingest matched case-insensitively can hold two casings of one interview.
  // Compare lower-cased and take the first pin in name order — the same winner
  // recordInterviewNames accumulates onto — so the result is deterministic
  // instead of row order; a genuine disagreement is logged, not silently lost.
  const rows = ((data ?? []) as Array<{ name: string; override_stage: string | null }>)
    .slice()
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  for (const r of rows) {
    const key = r.name.trim().toLowerCase();
    if (out.has(key)) {
      if (out.get(key) !== r.override_stage) {
        console.warn(`[interviews] conflicting pins for "${key}"; keeping ${out.get(key) ?? 'skip'}`);
      }
      continue;
    }
    out.set(key, r.override_stage);
  }
  return out;
}

/** Delete every interview-derived event for the org (stage entries and completions). */
async function purgeInterviewEvents(admin: SupabaseClient, organizationId: string): Promise<void> {
  for (const pattern of ['gh-evt-%-stage-%', 'gh-evt-%-int-%']) {
    // PostgREST caps a select at its max-rows setting (1,000 by default) no
    // matter the requested limit, so loop until a select returns nothing
    // rather than until a page looks "short".
    for (let i = 0; i < 2000; i++) {
      const { data, error } = await admin
        .from('events')
        .select('event_id')
        .eq('organization_id', organizationId)
        .like('event_id', pattern)
        .limit(1000);
      if (error) throw new Error(`interview event purge: select failed: ${error.message}`);
      if (!data || data.length === 0) break;
      const ids = (data as Array<{ event_id: string }>).map((r) => r.event_id);
      // Delete in URL-safe chunks (PostgREST filters travel in the query string).
      for (let j = 0; j < ids.length; j += 400) {
        const { error: delErr } = await admin.from('events').delete().eq('organization_id', organizationId).in('event_id', ids.slice(j, j + 400));
        if (delErr) throw new Error(`interview event purge: delete failed: ${delErr.message}`);
      }
    }
  }
}

// Upsert the interview names seen on a page with their resolved stage. Counts
// accumulate across pages within a pass via a read-then-write; a race between
// two chunks only under-counts, never mis-maps.
async function recordInterviewNames(
  admin: SupabaseClient,
  organizationId: string,
  seen: Map<string, { canonical: string | null; n: number; display: string }>,
  table = 'gh_interview_names',
): Promise<void> {
  if (seen.size === 0) return;
  const keys = Array.from(seen.keys());
  // Match existing rows case-insensitively, but never rewrite the stored name:
  // it is what the Connect Greenhouse pin list shows. A name new to the tenant
  // is written in its first-seen casing. Rows cannot be filtered by name here
  // (the stored casing may differ from this page's), so read the whole list —
  // distinct interview names per tenant number in the tens.
  // Ordered and paged: an unordered LIMIT could omit a row past the page
  // size, which would reset its count and insert a second casing.
  const rows: Array<{ name: string; seen_count: number }> = [];
  for (let from = 0; ; from += 1000) {
    const { data } = await admin
      .from(table)
      .select('name, seen_count')
      .eq('organization_id', organizationId)
      .order('name', { ascending: true })
      .range(from, from + 999);
    const page = (data ?? []) as Array<{ name: string; seen_count: number }>;
    rows.push(...page);
    if (page.length < 1000) break;
  }
  const existing = new Map<string, { name: string; seen_count: number }>();
  for (const r of rows) {
    const key = r.name.trim().toLowerCase();
    const prev = existing.get(key);
    // If a tenant already has two casings of one name, accumulate onto the
    // first in name order — the same winner loadInterviewOverrides picks — so
    // the choice is stable and the read-then-write stays idempotent per page.
    if (!prev || r.name < prev.name) existing.set(key, { name: r.name, seen_count: r.seen_count ?? 0 });
  }
  // NOT `rows`: the paged read above already binds that name in this scope,
  // and a second `const rows` is a SyntaxError that stops the whole module
  // from loading in Deno.
  const upsertRows = keys.map((key) => {
    const s = seen.get(key)!;
    const prior = existing.get(key);
    return {
      organization_id: organizationId,
      name: prior?.name ?? s.display,
      canonical_stage: s.canonical,
      seen_count: (prior?.seen_count ?? 0) + s.n,
      updated_at: new Date().toISOString(),
    };
  });
  const { error } = await admin.from(table).upsert(upsertRows, { onConflict: 'organization_id,name' });
  if (error) console.warn('[interviews] gh_interview_names upsert failed (apply migration 036):', error.message);
}

async function lookupReqIds(admin: SupabaseClient, organizationId: string, candidateIds: string[], candidatesTable = 'candidates'): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (let i = 0; i < candidateIds.length; i += 200) {
    const slice = candidateIds.slice(i, i + 200);
    const { data, error } = await admin
      .from(candidatesTable)
      .select('candidate_id, req_id')
      .eq('organization_id', organizationId)
      .in('candidate_id', slice);
    if (error) { console.warn('[interviews] req lookup failed for chunk:', error.message); continue; }
    for (const r of (data ?? []) as Array<{ candidate_id: string; req_id: string }>) out.set(r.candidate_id, r.req_id);
  }
  return out;
}

async function lookupEventTimes(admin: SupabaseClient, organizationId: string, eventIds: string[], eventsTable = 'events'): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (let i = 0; i < eventIds.length; i += 200) {
    const slice = eventIds.slice(i, i + 200);
    const { data, error } = await admin
      .from(eventsTable)
      .select('event_id, event_at')
      .eq('organization_id', organizationId)
      .in('event_id', slice);
    if (error) { console.warn('[interviews] event lookup failed for chunk:', error.message); continue; }
    for (const r of (data ?? []) as Array<{ event_id: string; event_at: string }>) out.set(r.event_id, r.event_at);
  }
  return out;
}

// ---- scorecards --------------------------------------------------------------
//
// Interview feedback. /scorecards is a global list with application_id,
// the interview name, who submitted, and submitted_at. Each becomes a
// FEEDBACK_SUBMITTED event, which is what HM feedback latency (interview
// completed → feedback in) is measured from. Free-text answers and ratings
// are never stored.

async function processScorecards(
  admin: SupabaseClient,
  organizationId: string,
  state: SyncStateRow | null,
  startTime: number,
  run: RunContext,
): Promise<ProcessResult> {
  const stateKey = run.stateResource ?? 'scorecards';
  let totalPersisted = 0;
  let pages = state?.pages_fetched ?? 0;
  const cursor = state?.last_activity_after ?? undefined;
  const nameMap = await loadStageNameMapping(admin, organizationId);
  const overrides = await loadInterviewOverrides(admin, organizationId);
  const steps = new InterviewStepStages(admin, organizationId, run.v3, !run.shadow);
  const source: AsyncIterable<HarvestPageResult<unknown>> = fetchV3ScorecardPagesV1(run.v3, { nextUrl: state?.next_url, since: cursor }, newScorecardLookups(), logV3Differences('scorecards'));

  for await (const page of source) {
    pages++;
    const persisted = await persistScorecards(admin, organizationId, page, nameMap, overrides, steps, run?.tables);
    totalPersisted += persisted;
    await upsertSyncState(admin, organizationId, stateKey, {
      next_url: page.nextUrl ?? null,
      pages_fetched: pages,
      rows_seen: (state?.rows_seen ?? 0) + page.rows.length,
      rows_persisted: (state?.rows_persisted ?? 0) + totalPersisted,
      last_request_id: page.requestId,
      updated_at: new Date().toISOString(),
    });
    if (!page.nextUrl) {
      await upsertSyncState(admin, organizationId, stateKey, {
        status: 'completed',
        completed_at: new Date().toISOString(),
        last_activity_after: deltaCursorFrom(state?.started_at ?? null),
      });
      return { rows_persisted: totalPersisted, status: 'completed' };
    }
    if (Date.now() - startTime > PER_INVOCATION_BUDGET_MS) {
      return { rows_persisted: totalPersisted, status: 'paused' };
    }
  }
  return { rows_persisted: totalPersisted, status: 'completed' };
}

/** Word count of a scorecard's free-text answers, HTML stripped. Depth, not content. */
function answerWordCount(questions: Array<{ answer?: string | null }> | null | undefined): number {
  let words = 0;
  for (const q of questions ?? []) {
    const text = (q?.answer ?? '').replace(/<[^>]+>/g, ' ').replace(/&[a-z]+;/gi, ' ').trim();
    if (text) words += text.split(/\s+/).length;
  }
  return words;
}

async function persistScorecards(
  admin: SupabaseClient,
  organizationId: string,
  page: HarvestPageResult<unknown>,
  nameMap: Map<string, string>,
  overrides: Map<string, string | null>,
  steps: InterviewStepStages,
  tables?: SyncTables,
): Promise<number> {
  const candidatesTable = tables?.candidates ?? 'candidates';
  const rows = page.rows as Array<{
    id: number;
    application_id?: number | null;
    submitted_at?: string | null;
    interview?: string | null;
    interview_step?: { id?: number; name?: string | null } | null;
    // Some Harvest payloads flatten the step id alongside `interview_step`.
    interview_id?: number | null;
    submitted_by?: { id?: number | null } | null;
    interviewer?: { id?: number | null } | null;
    overall_recommendation?: string | null;
    questions?: Array<{ answer?: string | null }> | null;
    // When the interview happened, as the card records it. A card filed with
    // no Greenhouse booking carries the day the interviewer picked at a
    // placeholder noon, so readers treat it as a date.
    interviewed_at?: string | null;
  }>;
  const items: Array<{
    appId: number;
    scorecardId: number;
    at: string;
    stage: string | null;
    actorId: number | null;
    stepId: number | null;
    /** The interview step's name as Greenhouse writes it ("Recruiter Screen"); a kit name, never a candidate's. */
    interviewName: string | null;
    interviewerId: string | null;
    recommendation: string | null;
    /** Words across the free-text answers. The count only — the text never leaves Greenhouse. */
    answerWords: number;
    interviewedAt: string | null;
  }> = [];
  // The same stage rule as the scheduled interview this scorecard answers
  // (both carry the step id), so feedback and its interview land on one stage.
  const pageItems: Array<InterviewStep & { appId: number }> = [];
  for (const sc of rows) {
    if (sc.application_id != null && sc.submitted_at) pageItems.push({ ...scorecardStep(sc), appId: sc.application_id });
  }
  await primeInterviewSteps(admin, organizationId, steps, pageItems, overrides, candidatesTable);
  const maps: InterviewStageMaps = { pins: overrides, stepStages: steps.stepStages, nameMap };

  for (const sc of rows) {
    const appId = sc.application_id;
    const at = sc.submitted_at ?? null;
    if (appId == null || !at) continue;
    // The interview STEP id — matches `interview.id` on the scheduled
    // interview this scorecard answers. Null when Harvest omits it; the
    // reader then falls back to matching on candidate + stage + time.
    const { name, stepId } = scorecardStep(sc);
    items.push({
      appId,
      scorecardId: sc.id,
      at,
      stage: resolveInterviewStage(name, stepId, maps).stage,
      actorId: sc.submitted_by?.id ?? sc.interviewer?.id ?? null,
      stepId,
      interviewName: name || null,
      // `interviewer` is who OWED the scorecard, `submitted_by` is who typed
      // it in (a coordinator can submit on someone's behalf). The pending-
      // scorecard difference is about who owed it, so interviewer wins here —
      // actor_user_id below keeps its submitted_by-first order unchanged.
      interviewerId: interviewerUserId(sc.interviewer?.id ?? sc.submitted_by?.id ?? null),
      recommendation: sc.overall_recommendation ?? null,
      answerWords: answerWordCount(sc.questions),
      interviewedAt: typeof sc.interviewed_at === 'string' && sc.interviewed_at ? sc.interviewed_at : null,
    });
  }
  if (items.length === 0) return 0;

  const reqByCandidate = await lookupReqIds(admin, organizationId, Array.from(new Set(items.map((i) => `gh-app-${i.appId}`))), candidatesTable);
  const eventRows: Array<Record<string, unknown>> = [];
  for (const it of items) {
    const candidateId = `gh-app-${it.appId}`;
    const reqId = reqByCandidate.get(candidateId);
    if (!reqId) continue;
    eventRows.push({
      organization_id: organizationId,
      event_id: `gh-evt-${it.appId}-fb-${it.scorecardId}`,
      candidate_id: candidateId,
      req_id: reqId,
      event_type: 'FEEDBACK_SUBMITTED',
      from_stage: null,
      to_stage: it.stage,
      // Scorecards are submitted by interviewers; the HM-friction engine
      // attributes feedback to the req's hiring manager, not the actor.
      actor_user_id: it.actorId != null ? `gh-hm-${it.actorId}` : 'gh-hm-unknown',
      event_at: it.at,
      // Ids, the step name, the recommendation verdict and the interview
      // date only — no ratings, no free-text answers, no candidate PII.
      // `interviewed_at` lets a card filed with no Greenhouse booking stand
      // as the interview it records (the calendar's 'recorded' status),
      // dated by the day the interviewer picked. `event_at` stays the
      // submission time, which feedback latency reads.
      metadata: {
        scorecard_id: it.scorecardId,
        gh_interview_id: it.stepId,
        interview_name: it.interviewName,
        interviewer_id: it.interviewerId,
        overall_recommendation: it.recommendation,
        answer_words: it.answerWords,
        interviewed_at: it.interviewedAt,
      },
    });
  }
  if (eventRows.length > 0) {
    await resilientUpsert(admin, tables?.events ?? 'events', eventRows, { onConflict: 'event_id,organization_id' }, 'scorecard events upsert failed');
  }
  return eventRows.length;
}

async function processActivityFeed(
  admin: SupabaseClient,
  organizationId: string,
): Promise<ProcessResult> {
  // Activity feed enrichment is high-volume (one call per candidate) and
  // largely redundant — applications backfill already gives us the
  // funnel-critical events. Mark completed so the orchestrator moves on;
  // a follow-on commit wires per-candidate feed crawling behind a
  // per-tenant flag for HM-friction-grade data.
  await upsertSyncState(admin, organizationId, 'activity_feed', {
    status: 'completed',
    completed_at: new Date().toISOString(),
  });
  return { rows_persisted: 0, status: 'noop_completed' };
}

// ---- sync_state helpers ----------------------------------------------------

type SyncMode = 'full' | 'delta';

/** ISO timestamp `DELTA_OVERLAP_MS` before `iso`; null if `iso` is null. */
function deltaCursorFrom(iso: string | null): string | null {
  if (!iso) return null;
  return new Date(new Date(iso).getTime() - DELTA_OVERLAP_MS).toISOString();
}

/**
 * Reset a completed resource row so the next processResource call runs a
 * delta pass: pagination starts over, counters reset, and the applications
 * cursor falls back to the previous completion time for rows written before
 * cursors were stamped at pass start.
 */
function beginDeltaPass(prev: SyncStateRow, cycleStart: string): SyncStateRow {
  return {
    organization_id: prev.organization_id,
    resource: prev.resource,
    sync_mode: 'delta',
    cycle_started_at: cycleStart,
    status: 'running',
    next_page: null,
    next_url: null,
    pages_fetched: 0,
    rows_seen: 0,
    rows_persisted: 0,
    last_error: null,
    last_request_id: null,
    started_at: new Date().toISOString(),
    completed_at: null,
    updated_at: new Date().toISOString(),
    last_activity_after: prev.last_activity_after ?? deltaCursorFrom(prev.completed_at ?? null),
  };
}

/**
 * The cycle_started_at of any delta resource still paging (running/paused),
 * or null when no delta cycle is in flight. Falls back to started_at for
 * rows written before migration 033 added the column.
 */
async function findCycleInFlight(admin: SupabaseClient, organizationId: string): Promise<string | null> {
  const { data, error } = await admin
    .from('gh_sync_state')
    .select('resource, status, started_at, cycle_started_at')
    .eq('organization_id', organizationId)
    .in('resource', DELTA_RESOURCES)
    .in('status', ['running', 'paused']);
  if (error) {
    // cycle_started_at may not exist yet on this tenant; retry without it.
    const retry = await admin
      .from('gh_sync_state')
      .select('resource, status, started_at')
      .eq('organization_id', organizationId)
      .in('resource', DELTA_RESOURCES)
      .in('status', ['running', 'paused']);
    const first = (retry.data ?? [])[0] as { started_at?: string | null } | undefined;
    return first?.started_at ?? null;
  }
  const first = (data ?? [])[0] as { started_at?: string | null; cycle_started_at?: string | null } | undefined;
  return first?.cycle_started_at ?? first?.started_at ?? null;
}

interface SyncStateRow {
  organization_id: string;
  resource: string;
  sync_mode?: SyncMode | null;
  cycle_started_at?: string | null;
  next_page?: number | null;
  next_url?: string | null;
  last_activity_after?: string | null;
  rows_seen?: number;
  rows_persisted?: number;
  pages_fetched?: number;
  status?: string;
  last_error?: string | null;
  last_request_id?: string | null;
  started_at?: string | null;
  completed_at?: string | null;
  updated_at?: string | null;
  /** Harvest version this pass ran on (migration 099); 'v1' only on rows from before the move. */
  api_version?: 'v1' | 'v3' | null;
}

async function loadSyncState(
  admin: SupabaseClient,
  organizationId: string,
  resource: string,
): Promise<SyncStateRow | null> {
  const { data } = await admin
    .from('gh_sync_state')
    .select('*')
    .eq('organization_id', organizationId)
    .eq('resource', resource)
    .maybeSingle();
  return (data as SyncStateRow) ?? null;
}

async function upsertSyncState(
  admin: SupabaseClient,
  organizationId: string,
  resource: string,
  patch: Partial<SyncStateRow>,
): Promise<void> {
  const row: Record<string, unknown> = {
    organization_id: organizationId,
    resource,
    updated_at: new Date().toISOString(),
    ...patch,
  };
  // Tolerate a tenant that hasn't applied a newer gh_sync_state migration
  // yet (e.g. 032 adds sync_mode): drop the unknown column and retry rather
  // than losing the whole cursor update. Mirrors resilientUpsert.
  for (let attempt = 0; attempt < 4; attempt++) {
    const { error } = await admin
      .from('gh_sync_state')
      .upsert(row, { onConflict: 'organization_id,resource' });
    if (!error) return;
    const match = error.message.match(/Could not find the '([^']+)' column/);
    if (!match || !(match[1] in row)) {
      console.error('[backfill] sync_state upsert error', error);
      return;
    }
    console.warn(`[backfill] gh_sync_state.${match[1]} missing — apply the latest migration. Retrying without it.`);
    delete row[match[1]];
  }
}

// ---- Harvest v3 credential ---------------------------------------------------

/** A v3 session for the org's stored credential: 'none' when none is stored, 'unreadable' when it cannot be decrypted. Never logs the secret. */
async function openV3Session(admin: SupabaseClient, organizationId: string): Promise<V3Session | 'none' | 'unreadable'> {
  try {
    const creds = await loadV3Credentials(admin, organizationId);
    return creds ? createV3Session(creds) : 'none';
  } catch (err) {
    console.error('[backfill] the Harvest v3 credential could not be opened', { error: err instanceof Error ? err.name : 'unknown' });
    return 'unreadable';
  }
}

// ---- Shadow run (Harvest v3 parity) -----------------------------------------
//
// An admin or operator call with body.shadow pulls Harvest v3 through the
// SAME process/persist code the live sync runs, into migration 099's
// gh_shadow_* copies of the tables that code writes, under 'shadow:<resource>'
// gh_sync_state rows. public.gh_v3_parity then compares the copies with the
// live tables. Live tables, live cursors and the delta cycle are never
// touched; org config (stage mapping, pins, interview steps) is only read.
// Resources run strictly in order (jobs before job posts, applications
// before offers, interviews, scorecards) and the run stops at the first one
// that has not completed, so every later pass sees its inputs.

const SHADOW_TABLE_NAMES = Object.values(SHADOW_SYNC_TABLES);

async function runShadow(
  admin: SupabaseClient,
  session: V3Session,
  organizationId: string,
  request: ShadowRequest,
  opts: JobIngestOptions,
  startTime: number,
): Promise<{ httpStatus: number; body: Record<string, unknown> }> {
  if (request.reset) {
    for (const table of SHADOW_TABLE_NAMES) {
      const { error } = await admin.from(table).delete().eq('organization_id', organizationId);
      if (error) return { httpStatus: 500, body: { error: `shadow reset failed on ${table} (apply migration 099?): ${error.message}` } };
    }
    const { error } = await admin.from('gh_sync_state').delete().eq('organization_id', organizationId).like('resource', 'shadow:%');
    if (error) return { httpStatus: 500, body: { error: `shadow reset failed on gh_sync_state: ${error.message}` } };
  }

  // One 'shadow:run' row per run: its last_activity_after is the window the
  // parity report reads; a later call's `since` does not move a run in flight.
  let meta = await loadSyncState(admin, organizationId, SHADOW_RUN_RESOURCE);
  if (!meta) {
    const now = new Date().toISOString();
    await upsertSyncState(admin, organizationId, SHADOW_RUN_RESOURCE, {
      status: 'running', started_at: now, last_activity_after: request.since, sync_mode: 'delta', api_version: 'v3',
    });
    meta = { organization_id: organizationId, resource: SHADOW_RUN_RESOURCE, started_at: now, last_activity_after: request.since };
  }
  const since = meta.last_activity_after ?? request.since;
  const report: Record<string, { rows_persisted: number; status: string; error?: string }> = {};
  let done = true;

  for (const resource of request.resources) {
    const key = shadowStateResource(resource);
    let state = await loadSyncState(admin, organizationId, key);
    if (state?.status === 'completed') {
      report[resource] = { rows_persisted: state.rows_persisted ?? 0, status: 'already_completed' };
      continue;
    }
    if (Date.now() - startTime > PER_INVOCATION_BUDGET_MS) {
      report._budget = { rows_persisted: 0, status: 'budget_exhausted' };
      done = false;
      break;
    }
    if (!state) {
      const from = shadowFetchSince(resource, since);
      const initial: Partial<SyncStateRow> = { status: 'pending', sync_mode: from ? 'delta' : 'full', last_activity_after: from, api_version: 'v3' };
      await upsertSyncState(admin, organizationId, key, initial);
      state = { organization_id: organizationId, resource: key, ...initial };
    }
    const run: RunContext = { v3: session, tables: SHADOW_SYNC_TABLES, stateResource: key, shadow: true };
    try {
      const result = await processResource(admin, organizationId, resource, state, startTime, opts, run);
      report[resource] = { rows_persisted: result.rows_persisted, status: result.status };
      if (result.status === 'paused') await upsertSyncState(admin, organizationId, key, { status: 'paused', updated_at: new Date().toISOString() });
      if (result.status !== 'completed') { done = false; break; }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const cursorGone = err instanceof HarvestV3CursorRejected;
      await upsertSyncState(admin, organizationId, key, {
        status: cursorGone ? 'paused' : 'failed',
        ...(cursorGone ? { next_url: null, pages_fetched: 0 } : {}),
        last_error: msg,
        last_request_id: err instanceof HarvestError ? err.requestId : null,
        updated_at: new Date().toISOString(),
      });
      report[resource] = { rows_persisted: 0, status: cursorGone ? 'cursor_restarted' : 'failed', error: msg };
      done = false;
      break;
    }
  }

  if (done) {
    await upsertSyncState(admin, organizationId, SHADOW_RUN_RESOURCE, { status: 'completed', completed_at: new Date().toISOString() });
  }
  return { httpStatus: 200, body: { ok: true, organization_id: organizationId, shadow: true, since, done, report } };
}

function json(status: number, body: unknown, corsHeaders: Record<string, string>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...corsHeaders },
  });
}
