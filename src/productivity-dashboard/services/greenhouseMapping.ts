// Greenhouse Harvest → PlatoVue entity mapping.
//
// This module is pure: given Greenhouse API payloads, it returns ProdDash's
// flat Requisition / Candidate / Event / User records. It's the single source
// of truth for mapping logic so both the backfill orchestrator (Edge Function,
// Deno) and the webhook handler (also Deno) can call into the same code via
// a transpiled bundle. The pure-function shape also makes it Jest-testable
// in the browser test env without any Harvest mocking.
//
// Data truth policy (CLAUDE.md): timestamps that are missing in Harvest are
// persisted as null. We never default opened_at, hired_at, rejected_at,
// withdrawn_at, offer_extended_at, or current_stage_entered_at to a fake
// value.
//
// Stage clustering reuses the regex table from
// services/greenhouseMegaReportParser.ts where applicable.

import {
  Requisition,
  Candidate,
  Event,
  User,
  CanonicalStage,
  CandidateDisposition,
  CandidateSource,
  EventType,
  HeadcountType,
  LocationRegion,
  Priority,
  RequisitionStatus,
  UserRole,
} from '../types/entities';

// Re-exported so the mapping module is the single import surface.
export {
  CanonicalStage,
  CandidateDisposition,
  CandidateSource,
  EventType,
  RequisitionStatus,
} from '../types/entities';

// ---- Harvest payload shape (lightly typed; we only consume what we need) ----

export interface GhJob {
  id: number | string;
  name?: string;
  status?: string; // 'open' | 'closed' | 'draft'
  requisition_id?: string | null;
  opened_at?: string | null;
  closed_at?: string | null;
  hiring_team?: {
    hiring_managers?: Array<{ id: number; name?: string }>;
    recruiters?: Array<{ id: number; name?: string }>;
    sourcers?: Array<{ id: number; name?: string }>;
  };
  departments?: Array<{ id: number; name?: string }>;
  offices?: Array<{ id: number; name?: string }>;
  custom_fields?: Record<string, unknown>;
}

export interface GhApplication {
  id: number | string;
  candidate_id: number | string;
  prospect?: boolean;
  applied_at?: string | null;
  rejected_at?: string | null;
  last_activity_at?: string | null;
  status?: string; // 'active' | 'rejected' | 'hired' | 'converted'
  current_stage?: { id: number; name?: string } | null;
  jobs?: Array<{ id: number; name?: string }>;
  source?: { id?: number; public_name?: string; source_type?: { name?: string } } | null;
  // Hire-side
  hired_at?: string | null;
  start_date?: string | null;
  // Offers (nested)
  offers?: Array<{
    id: number;
    status?: string;
    created_at?: string | null;
    sent_at?: string | null;
    resolved_at?: string | null;
    starts_at?: string | null;
  }>;
}

export interface GhUser {
  id: number | string;
  name?: string;
  primary_email_address?: string;
  employee_id?: string;
  site_admin?: boolean;
  disabled?: boolean;
}

export interface GhActivityFeedItem {
  id: number | string;
  subject?: string; // human-readable, e.g. "Candidate Stage Change"
  body?: string;
  user?: { id?: number; name?: string };
  created_at?: string | null;
}

// ---- Stage clustering ------------------------------------------------------

// Mirrors the regex table from greenhouseMegaReportParser.ts. The Mega Report
// parser already proved this on real Contoso Ltd data. We keep them
// in sync; future per-tenant overrides should be applied as a follow-on
// lookup in gh_stage_mapping rather than diverging here.
const STAGE_PATTERNS: Array<{ pattern: RegExp; stage: CanonicalStage }> = [
  { pattern: /\bhired\b/i, stage: CanonicalStage.HIRED },
  { pattern: /\bwithdr/i, stage: CanonicalStage.WITHDREW },
  { pattern: /\brejected\b/i, stage: CanonicalStage.REJECTED },
  { pattern: /\bdebrief\b|\bfinal\b|\bexecutive\s*review\b/i, stage: CanonicalStage.FINAL },
  { pattern: /\boffer\b/i, stage: CanonicalStage.OFFER },
  {
    pattern: /\bonsite\b|\bon-site\b|\bpanel\b|\bteam\s*interview\b|\btechnical\s*(interview|screen)\b|\bcoding?\s*(interview|screen|challenge)\b|\btake[\s-]*home\b/i,
    stage: CanonicalStage.ONSITE,
  },
  // The hiring manager's résumé review is their first look: HM screen (owner decision 2026-10-05, reversing 2026-09-23).
  { pattern: /\b(?:hiring\s*manager|hm)\s*(?:r[eé]sum[eé]\s*)?review\b/i, stage: CanonicalStage.HM_SCREEN },
  { pattern: /\bhiring\s*manager\b|\bhm\s*screen\b|\bhm\s*phone\b/i, stage: CanonicalStage.HM_SCREEN },
  { pattern: /\bphone\s*screen\b|\brecruiter\s*screen\b|\binitial\s*screen\b|\bprescreen\b/i, stage: CanonicalStage.SCREEN },
  { pattern: /\bapplication\s*review\b|\bnew\s*application\b|\bapplied\b/i, stage: CanonicalStage.APPLIED },
  { pattern: /\blead\b|\bprospect\b|\bsourced\b|\bcontacted\b/i, stage: CanonicalStage.LEAD },
];

export interface StageClusterResult {
  canonical: CanonicalStage | null;
  confidence: 'high' | 'medium' | 'low' | 'unmapped';
}

export function clusterStage(rawStageName: string): StageClusterResult {
  if (!rawStageName) return { canonical: null, confidence: 'unmapped' };
  const name = rawStageName.trim();
  for (const { pattern, stage } of STAGE_PATTERNS) {
    if (pattern.test(name)) {
      // The terminal stages and the unambiguous offer/onsite keywords are
      // high confidence; the looser LEAD / APPLIED matches are medium.
      const high =
        stage === CanonicalStage.HIRED ||
        stage === CanonicalStage.REJECTED ||
        stage === CanonicalStage.WITHDREW ||
        stage === CanonicalStage.OFFER ||
        stage === CanonicalStage.ONSITE;
      return { canonical: stage, confidence: high ? 'high' : 'medium' };
    }
  }
  return { canonical: null, confidence: 'unmapped' };
}

// ---- ID + user synthesis ---------------------------------------------------

export function ghReqId(jobId: number | string): string {
  return `gh-job-${jobId}`;
}
export function ghCandidateId(applicationId: number | string): string {
  // One ProdDash candidate row per Greenhouse application; identity carries
  // up to the candidate via Greenhouse Candidate ID held in raw fields.
  return `gh-app-${applicationId}`;
}
export function ghUserId(ghUserId: number | string, role: 'recruiter' | 'hm' | 'sourcer' | 'user'): string {
  return `gh-${role}-${ghUserId}`;
}
export function ghEventId(applicationId: number | string, kind: string, ts: string | null): string {
  // Deterministic + idempotent: re-running backfill produces identical event_ids.
  const t = ts ? new Date(ts).getTime() : 0;
  return `gh-evt-${applicationId}-${kind}-${t}`;
}

// ---- Date parsing ----------------------------------------------------------

export function parseGhDate(raw: string | null | undefined): Date | null {
  if (!raw) return null;
  const d = new Date(raw);
  return Number.isNaN(d.getTime()) ? null : d;
}

// ---- Source mapping --------------------------------------------------------

const SOURCE_MAP: Array<{ pattern: RegExp; source: CandidateSource }> = [
  { pattern: /referral/i, source: CandidateSource.Referral },
  { pattern: /internal/i, source: CandidateSource.Internal },
  { pattern: /agency|recruiter\s*outreach|search\s*firm/i, source: CandidateSource.Agency },
  { pattern: /sourced|outbound|linkedin\s*recruiter|cold/i, source: CandidateSource.Sourced },
  { pattern: /linkedin|indeed|glassdoor|job\s*board|careers?\s*site|company\s*website|inbound/i, source: CandidateSource.Inbound },
];

export function mapGhSource(raw: string | undefined | null): CandidateSource | string {
  if (!raw) return CandidateSource.Other;
  for (const { pattern, source } of SOURCE_MAP) if (pattern.test(raw)) return source;
  return raw.trim();
}

// ---- Mappers ---------------------------------------------------------------

export function mapJobToRequisition(job: GhJob): Requisition {
  const hm = job.hiring_team?.hiring_managers?.[0];
  const recruiter = job.hiring_team?.recruiters?.[0];
  const recruiterId = recruiter ? ghUserId(recruiter.id, 'recruiter') : 'gh-recruiter-unknown';
  const hmId = hm ? ghUserId(hm.id, 'hm') : recruiterId;

  return {
    req_id: ghReqId(job.id),
    req_title: job.name ?? `Job ${job.id}`,
    function: null,
    job_family: null,
    level: null,
    location_type: null, // Greenhouse jobs carry no workplace type: unknown, not 'Onsite'
    location_region: LocationRegion.AMER,
    location_city: job.offices?.[0]?.name ?? null,
    comp_band_min: null,
    comp_band_max: null,
    opened_at: parseGhDate(job.opened_at ?? null),
    closed_at: parseGhDate(job.closed_at ?? null),
    status:
      job.status === 'closed'
        ? RequisitionStatus.Closed
        : job.status === 'draft'
        ? RequisitionStatus.OnHold
        : RequisitionStatus.Open,
    raw_status: job.status ?? undefined,
    hiring_manager_id: hmId,
    recruiter_id: recruiterId,
    business_unit: job.departments?.[0]?.name ?? null,
    headcount_type: null as HeadcountType | null,
    priority: null as Priority | null,
    target_start_date: null,
    candidate_slate_required: false,
    search_firm_used: false,
  };
}

export function mapUser(ghUser: GhUser, role: 'recruiter' | 'hm' | 'sourcer' | 'user'): User {
  const userRole =
    role === 'recruiter'
      ? UserRole.Recruiter
      : role === 'hm'
      ? UserRole.HiringManager
      : role === 'sourcer'
      ? UserRole.Sourcer
      : UserRole.TAOps;
  return {
    user_id: ghUserId(ghUser.id, role),
    name: ghUser.name ?? `User ${ghUser.id}`,
    role: userRole,
    team: null,
    manager_user_id: null,
    email: ghUser.primary_email_address ?? null,
  };
}

export interface MapApplicationResult {
  candidate: Candidate;
  events: Event[];
}

/**
 * Map a Greenhouse Application (+ its enclosed candidate context) into a
 * ProdDash Candidate row plus the events we can derive from the timestamps
 * we have at the application level. Activity-feed events are layered in
 * separately by mapActivityFeed.
 */
export function mapApplicationToCandidate(
  application: GhApplication,
  jobId?: number | string,
): MapApplicationResult | null {
  const jid = jobId ?? application.jobs?.[0]?.id;
  if (jid == null) return null; // can't anchor to a req

  const reqId = ghReqId(jid);
  const candidateId = ghCandidateId(application.id);

  const appliedAt = parseGhDate(application.applied_at ?? null);
  const rejectedAt = parseGhDate(application.rejected_at ?? null);

  // Offer signals — prefer the most recent offer object if multiple.
  const lastOffer =
    application.offers && application.offers.length > 0
      ? application.offers[application.offers.length - 1]
      : null;
  const offerExtendedAt = parseGhDate(lastOffer?.sent_at ?? lastOffer?.created_at ?? null);
  const offerResolvedAt = parseGhDate(lastOffer?.resolved_at ?? null);

  // Hire / disposition cascade. Greenhouse application.status is the cache;
  // application.rejected_at + offers.status are stronger evidence. Strict
  // null on terminal timestamps when source omits them.
  let disposition: CandidateDisposition = CandidateDisposition.Active;
  let hiredAt: Date | null = null;
  let offerAcceptedAt: Date | null = null;
  if (application.status === 'hired' || parseGhDate(application.hired_at ?? null)) {
    disposition = CandidateDisposition.Hired;
    hiredAt = parseGhDate(application.hired_at ?? application.start_date ?? null);
    offerAcceptedAt = offerResolvedAt;
  } else if (application.status === 'rejected' || rejectedAt) {
    disposition = CandidateDisposition.Rejected;
  } else if (application.status === 'converted') {
    // Converted from prospect to candidate. Application is still active; new
    // candidate row already exists at new_application_id. Treat this row as
    // pre-conversion history — keep Active disposition.
    disposition = CandidateDisposition.Active;
  }

  // Stage clustering
  const rawStage = application.current_stage?.name ?? '';
  const cluster = clusterStage(rawStage);

  const candidate: Candidate = {
    candidate_id: candidateId,
    req_id: reqId,
    source: mapGhSource(application.source?.public_name ?? application.source?.source_type?.name ?? null),
    applied_at: appliedAt,
    first_contacted_at: null,
    current_stage: cluster.canonical ?? rawStage ?? '',
    current_stage_entered_at: null,
    disposition,
    hired_at: hiredAt,
    offer_extended_at: offerExtendedAt,
    offer_accepted_at: offerAcceptedAt,
    stage_timestamps: offerExtendedAt ? { offer_at: offerExtendedAt } : {},
    raw_source:
      application.source?.public_name ?? application.source?.source_type?.name ?? undefined,
  };

  // Application-level events derived from the row's own timestamps.
  // STAGE_CHANGE-to-APPLIED + OFFER_EXTENDED + OFFER_ACCEPTED + REJECTION_SENT
  // are what we emit at this layer. The activity feed (mapActivityFeed) adds
  // intermediate STAGE_CHANGE transitions where available.
  const actorId =
    application.jobs?.[0] && (application as { recruiter?: { id?: number } }).recruiter?.id
      ? ghUserId((application as { recruiter?: { id?: number } }).recruiter!.id!, 'recruiter')
      : 'gh-recruiter-unknown';

  const events: Event[] = [];
  if (appliedAt) {
    events.push({
      event_id: ghEventId(application.id, 'applied', application.applied_at!),
      candidate_id: candidateId,
      req_id: reqId,
      event_type: EventType.STAGE_CHANGE,
      from_stage: null,
      to_stage: CanonicalStage.APPLIED,
      actor_user_id: actorId,
      event_at: appliedAt,
      metadata_json: null,
    });
  }
  if (offerExtendedAt) {
    events.push({
      event_id: ghEventId(application.id, 'offer_extended', lastOffer?.sent_at ?? lastOffer?.created_at ?? null),
      candidate_id: candidateId,
      req_id: reqId,
      event_type: EventType.OFFER_EXTENDED,
      from_stage: cluster.canonical,
      to_stage: CanonicalStage.OFFER,
      actor_user_id: actorId,
      event_at: offerExtendedAt,
      metadata_json: null,
    });
  }
  if (disposition === CandidateDisposition.Hired && offerAcceptedAt) {
    events.push({
      event_id: ghEventId(application.id, 'offer_accepted', lastOffer?.resolved_at ?? null),
      candidate_id: candidateId,
      req_id: reqId,
      event_type: EventType.OFFER_ACCEPTED,
      from_stage: CanonicalStage.OFFER,
      to_stage: CanonicalStage.HIRED,
      actor_user_id: actorId,
      event_at: offerAcceptedAt,
      metadata_json: null,
    });
  }
  if (disposition === CandidateDisposition.Rejected && rejectedAt) {
    events.push({
      event_id: ghEventId(application.id, 'rejected', application.rejected_at!),
      candidate_id: candidateId,
      req_id: reqId,
      event_type: EventType.REJECTION_SENT,
      from_stage: cluster.canonical,
      to_stage: CanonicalStage.REJECTED,
      actor_user_id: actorId,
      event_at: rejectedAt,
      metadata_json: null,
    });
  }

  return { candidate, events };
}

/**
 * Layer activity-feed events into the event stream. The activity feed's
 * `subject` field is a human string — we pattern-match the known transition
 * subjects and emit STAGE_CHANGE events with deterministic IDs.
 */
export function mapActivityFeed(
  applicationId: number | string,
  reqId: string,
  items: GhActivityFeedItem[],
): Event[] {
  const out: Event[] = [];
  for (const item of items) {
    if (!item.created_at) continue;
    const at = parseGhDate(item.created_at);
    if (!at) continue;

    const subject = (item.subject ?? '').toLowerCase();
    let toStage: CanonicalStage | null = null;
    let type: EventType = EventType.STAGE_CHANGE;

    if (subject.includes('candidate stage change')) {
      // Body usually carries the "from → to" stage names; we don't reliably
      // parse them, so emit a STAGE_CHANGE with null stages — funnel won't
      // double-count because the application-level event already anchors the
      // current stage.
      toStage = null;
    } else if (subject.includes('candidate rejected') || subject.includes('rejected')) {
      toStage = CanonicalStage.REJECTED;
      type = EventType.REJECTION_SENT;
    } else if (subject.includes('candidate hired') || subject.includes('hired')) {
      toStage = CanonicalStage.HIRED;
    } else if (subject.includes('interview scheduled')) {
      type = EventType.INTERVIEW_SCHEDULED;
    } else if (subject.includes('scorecard') || subject.includes('feedback submitted')) {
      type = EventType.FEEDBACK_SUBMITTED;
    } else if (subject.includes('interview completed')) {
      type = EventType.INTERVIEW_COMPLETED;
    } else {
      continue;
    }

    out.push({
      event_id: ghEventId(applicationId, `feed-${item.id}`, item.created_at),
      candidate_id: ghCandidateId(applicationId),
      req_id: reqId,
      event_type: type,
      from_stage: null,
      to_stage: toStage,
      actor_user_id: item.user?.id ? ghUserId(item.user.id, 'recruiter') : 'gh-recruiter-unknown',
      event_at: at,
      metadata_json: null,
    });
  }
  return out;
}
