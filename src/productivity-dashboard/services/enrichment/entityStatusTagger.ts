/**
 * Stage 3: Entity Status Tagger
 *
 * Tags recruiters as active/inactive based on recent event activity.
 * Tags requisitions with inferred status from raw_status field or activity signals.
 */
import { Requisition, Event, User, CandidateDisposition, Candidate, RequisitionStatus } from '../../types';
import type { RecruiterStatus, ReqInferredStatus } from '../../types/enrichmentTypes';

// ===== RAW STATUS → INFERRED STATUS MAP =====

const RAW_STATUS_MAP: ReadonlyMap<string, { status: ReqInferredStatus; isAcquisition?: boolean }> = new Map([
  ['open (approved)', { status: 'open' }],
  ['open (approved-agency)', { status: 'open' }],
  ['open', { status: 'open' }],
  ['closed (filled)', { status: 'closed_filled' }],
  ['closed (not filled)', { status: 'closed_unfilled' }],
  ['closed', { status: 'closed_filled' }],
  ['hold', { status: 'hold' }],
  ['on hold', { status: 'hold' }],
  ['acquisition', { status: 'closed_filled', isAcquisition: true }],
]);

// ===== PUBLIC API =====

export interface EntityStatusResult {
  requisitions: Requisition[];
  users: User[];
  diagnostics: EntityStatusDiagnostics;
}

export interface EntityStatusDiagnostics {
  activeRecruiterCount: number;
  inactiveRecruiterCount: number;
  reqStatusCounts: Record<ReqInferredStatus, number>;
  acquisitionReqCount: number;
}

/**
 * Tag entity statuses based on activity and raw ATS fields.
 *
 * Pure function — does not mutate inputs.
 */
export function tagEntityStatuses(
  requisitions: Requisition[],
  users: User[],
  events: Event[],
  candidates: Candidate[],
  config: {
    inactiveRecruiterThresholdDays: number;
    staleReqThresholdDays: number;
  },
  referenceDate: Date = new Date()
): EntityStatusResult {
  const diagnostics: EntityStatusDiagnostics = {
    activeRecruiterCount: 0,
    inactiveRecruiterCount: 0,
    reqStatusCounts: { open: 0, closed_filled: 0, closed_unfilled: 0, stale: 0, hold: 0 },
    acquisitionReqCount: 0,
  };

  // Tag recruiters
  const taggedUsers = tagRecruiters(users, events, requisitions, config.inactiveRecruiterThresholdDays, referenceDate, diagnostics);

  // Tag requisitions
  const taggedReqs = tagRequisitions(requisitions, events, candidates, config.staleReqThresholdDays, referenceDate, diagnostics);

  return { requisitions: taggedReqs, users: taggedUsers, diagnostics };
}

// ===== RECRUITER STATUS =====

function tagRecruiters(
  users: User[],
  events: Event[],
  requisitions: Requisition[],
  thresholdDays: number,
  referenceDate: Date,
  diagnostics: EntityStatusDiagnostics
): User[] {
  // Build recruiter → most recent activity date
  const recruiterLastActivity = new Map<string, Date>();

  // From events: actor_user_id activity
  for (const e of events) {
    const existing = recruiterLastActivity.get(e.actor_user_id);
    if (!existing || e.event_at > existing) {
      recruiterLastActivity.set(e.actor_user_id, e.event_at);
    }
  }

  // From requisitions: recruiter_id with opened_at as activity signal
  // Also: any recruiter assigned to a currently-open req is definitively active,
  // even if opened_at is old (recruiter may have been reassigned recently).
  const recruitersWithOpenReqs = new Set<string>();
  for (const r of requisitions) {
    if (!r.recruiter_id) continue;

    if (r.opened_at) {
      const existing = recruiterLastActivity.get(r.recruiter_id);
      if (!existing || r.opened_at > existing) {
        recruiterLastActivity.set(r.recruiter_id, r.opened_at);
      }
    }

    // Check if req is currently open (raw_status or status field)
    const rawLower = r.raw_status?.toLowerCase().trim() ?? '';
    const statusLower = r.status?.toLowerCase() ?? '';
    const isOpen = rawLower.startsWith('open') || statusLower === 'open' || statusLower === 'active'
      || (r.inferred_status === 'open');
    if (isOpen && !r.closed_at) {
      recruitersWithOpenReqs.add(r.recruiter_id);
    }
  }

  const thresholdMs = thresholdDays * 24 * 60 * 60 * 1000;
  const cutoff = new Date(referenceDate.getTime() - thresholdMs);

  return users.map(u => {
    const lastActivity = recruiterLastActivity.get(u.user_id) ?? null;
    let status: RecruiterStatus;

    if (u.recruiter_status === 'disabled' || u.recruiter_status === 'placeholder') {
      // The ATS says this person left (or isn't a person). Open reqs still
      // assigned to them are a data-hygiene problem, not evidence of activity.
      status = u.recruiter_status;
    } else if (recruitersWithOpenReqs.has(u.user_id)) {
      // Recruiter is assigned to at least one open req — definitively active
      status = 'active';
    } else if (!lastActivity) {
      status = 'inactive';
    } else {
      status = lastActivity >= cutoff ? 'active' : 'inactive';
    }

    if (status === 'active') diagnostics.activeRecruiterCount++;
    else diagnostics.inactiveRecruiterCount++;

    return {
      ...u,
      recruiter_status: status,
      last_activity_at: lastActivity,
    };
  });
}

// ===== REQUISITION STATUS =====

function tagRequisitions(
  requisitions: Requisition[],
  events: Event[],
  candidates: Candidate[],
  staleThresholdDays: number,
  referenceDate: Date,
  diagnostics: EntityStatusDiagnostics
): Requisition[] {
  // Build req → last event date
  const reqLastEvent = new Map<string, Date>();
  for (const e of events) {
    const existing = reqLastEvent.get(e.req_id);
    if (!existing || e.event_at > existing) {
      reqLastEvent.set(e.req_id, e.event_at);
    }
  }

  // Build req → has hired candidate
  const reqHasHire = new Set<string>();
  for (const c of candidates) {
    if (c.disposition === CandidateDisposition.Hired || c.hired_at != null) {
      reqHasHire.add(c.req_id);
    }
  }

  const staleMs = staleThresholdDays * 24 * 60 * 60 * 1000;
  const staleCutoff = new Date(referenceDate.getTime() - staleMs);

  return requisitions.map(r => {
    const { status, isAcquisition } = inferReqStatus(r, reqLastEvent, reqHasHire, staleCutoff);
    diagnostics.reqStatusCounts[status]++;
    if (isAcquisition) diagnostics.acquisitionReqCount++;
    return {
      ...r,
      inferred_status: status,
      is_acquisition: isAcquisition || undefined,
    };
  });
}

function inferReqStatus(
  r: Requisition,
  reqLastEvent: Map<string, Date>,
  reqHasHire: Set<string>,
  staleCutoff: Date
): { status: ReqInferredStatus; isAcquisition: boolean } {
  // FIRST: check raw_status field (CSV imports with rich ATS labels).
  if (r.raw_status) {
    const lookup = RAW_STATUS_MAP.get(r.raw_status.toLowerCase().trim());
    if (lookup) {
      return { status: lookup.status, isAcquisition: lookup.isAcquisition ?? false };
    }
  }

  // SECOND: trust the structured r.status field. CSV imports set this from
  // a column mapping; the Greenhouse backfill sets it from job.status. If
  // the source ATS told us the req is closed/on-hold, don't override that
  // with activity-based inference — post-hire activity (onboarding notes,
  // scorecard edits) frequently bumps the last event past staleCutoff and
  // would otherwise flip a closed req back to 'open'.
  if (r.status === RequisitionStatus.Closed) {
    return {
      status: reqHasHire.has(r.req_id) ? 'closed_filled' : 'closed_unfilled',
      isAcquisition: false,
    };
  }
  if (r.status === RequisitionStatus.OnHold) {
    return { status: 'hold', isAcquisition: false };
  }

  // FALLBACK: infer from signals (only reached when r.status is Open or unknown).
  // A hire closes a req only when the ATS does not say it is still open:
  // multi-headcount and evergreen reqs keep hiring after the first one.
  // A Greenhouse job's status comes straight from the sync (job.status), so
  // a Greenhouse req marked Open is the ATS saying so; it has no raw_status.
  const atsSaysOpen = (!!r.raw_status && /\b(open|active|posted|approved)\b/i.test(r.raw_status))
    || (r.status === RequisitionStatus.Open && r.req_id.startsWith('gh-job-'));
  if (reqHasHire.has(r.req_id) && !atsSaysOpen) {
    return { status: 'closed_filled', isAcquisition: false };
  }

  const lastEvent = reqLastEvent.get(r.req_id);
  if (!lastEvent || lastEvent < staleCutoff) {
    return { status: 'stale', isAcquisition: false };
  }

  return { status: 'open', isAcquisition: false };
}
