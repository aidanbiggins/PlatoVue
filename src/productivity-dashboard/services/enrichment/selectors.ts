/**
 * Enrichment Selectors
 *
 * Downstream consumers use these instead of raw field checks.
 * Each selector gracefully degrades when enrichment fields are not yet populated.
 */
import { Candidate, User, Requisition, CandidateDisposition, RequisitionStatus } from '../../types';
import { stripImportNamespace } from '../importNamespaceId';

/**
 * The application is still open: its disposition is Active (or not
 * recorded) and nobody hired the candidate. Once it is closed (rejected,
 * withdrawn, hired, declined, moved to another job) nobody owes it a
 * scorecard or a decision any more. The rule the Interviewers chase list
 * and the Interview Calendar use.
 */
export function isOpenApplication(c: Pick<Candidate, 'disposition' | 'hired_at'>): boolean {
  return (!c.disposition || c.disposition === CandidateDisposition.Active) && !c.hired_at;
}

/**
 * Dispositions under which a candidate has left this req's pipeline without
 * being hired: the company said no, they withdrew, or they were moved to
 * another req. A transfer is not a rejection — it never counts against pass
 * rates — but the person is no longer in play here either.
 */
export const LEFT_PIPELINE_DISPOSITIONS: ReadonlySet<CandidateDisposition> = new Set([
  CandidateDisposition.Rejected,
  CandidateDisposition.Withdrawn,
  CandidateDisposition.Transferred,
]);

export function hasLeftPipeline(c: Pick<Candidate, 'disposition'>): boolean {
  return LEFT_PIPELINE_DISPOSITIONS.has(c.disposition);
}

/**
 * Get candidates that are true hires (status-validated).
 * Falls back to disposition if enrichment hasn't run.
 */
export function getEffectiveHires(candidates: Candidate[]): Candidate[] {
  return candidates.filter(c => c.is_hire ?? (c.disposition === CandidateDisposition.Hired));
}

/**
 * Get candidates that are recruited hires (went through pipeline stages).
 * Returns empty if enrichment hasn't run (safe default — forces enrichment).
 */
export function getRecruitedHires(candidates: Candidate[]): Candidate[] {
  return candidates.filter(c => c.is_recruited_hire === true);
}

/**
 * Get normalized source category for a candidate.
 * Falls back to raw source field if enrichment hasn't run, then 'Unknown'.
 */
/**
 * Where the role sits: the job's one office or city as the ATS recorded it
 * ("Lakeside, OR", "USA - Remote", "Austin"). Greenhouse keeps the job's
 * offices in `raw_data.offices`: exactly one names the place; none or several
 * name no single place, so null. Every other source (CSV, iCIMS, any ATS)
 * fills `location_city`, which is read as is. Never the region
 * (`location_region`, e.g. AMER = the Americas): a region is not a place to
 * compare hiring in.
 */
export function officeOf(req: Pick<Requisition, 'raw_data' | 'location_city'> | undefined): string | null {
  const offices = (req?.raw_data as { offices?: unknown } | null | undefined)?.offices;
  if (Array.isArray(offices)) {
    if (offices.length !== 1) return null;
    const only = offices[0];
    const name = typeof only === 'string' ? only : (only as { name?: unknown } | null)?.name;
    return typeof name === 'string' && name.trim() ? name.trim() : null;
  }
  const city = req?.location_city;
  return typeof city === 'string' && city.trim() ? city.trim() : null;
}

export function getNormalizedSource(c: Candidate): string {
  if (c.normalized_source_category) return c.normalized_source_category;
  // Graceful degradation: use raw source when enrichment hasn't run
  if (!c.source || c.source === '') return 'Unknown';
  return c.source;
}

/**
 * Get active recruiters (excludes inactive/ghost users).
 * Falls back to all users if enrichment hasn't run.
 */
/**
 * The recruiter a candidate's outcome belongs to: the person the ATS credits
 * on the application, else the req's current recruiter. Reassigning a req
 * must not move its historical hires to the new owner.
 */
export function getCandidateRecruiterId(c: Pick<Candidate, 'credited_to_id' | 'attributed_recruiter_id'>, req: Pick<Requisition, 'recruiter_id'> | undefined): string | null {
  // Enrichment resolved it (credit, or owner bounded by when they joined).
  if (c.attributed_recruiter_id !== undefined) return c.attributed_recruiter_id;
  const credited = c.credited_to_id?.trim();
  if (credited) return credited;
  return req?.recruiter_id ?? null;
}

/**
 * Who sourced an application: the ATS's source credit (Greenhouse's
 * credited_to, stored as sourced_by_id), the same credit the Sourcers report
 * reads. It is not the recruiter an outcome belongs to (getCandidateRecruiterId)
 * and never the req owner: with no source credit recorded, nobody sourced it
 * as far as the data can say, and the answer is null.
 */
export function getSourceCreditId(c: Pick<Candidate, 'sourced_by_id'>): string | null {
  return c.sourced_by_id || null;
}

/** Departed (ATS-disabled) and placeholder users are never "active", whatever their activity says. */
export function isActiveRecruiterStatus(status: User['recruiter_status']): boolean {
  return status !== 'inactive' && status !== 'disabled' && status !== 'placeholder';
}

/** Recruiter ids parsers and ATS pulls emit when no recruiter is known. */
export const PLACEHOLDER_RECRUITER_IDS = new Set(['rec-unknown', 'rec-unassigned', 'rec-', 'gh-recruiter-unknown', 'r-unknown', 'hm-unknown', 'gh-hm-unknown']);

export function isPlaceholderRecruiterId(id: string | null | undefined): boolean {
  // A CSV import namespaces its ids by organization; 'hm-unknown' stays a placeholder.
  return !id || PLACEHOLDER_RECRUITER_IDS.has(stripImportNamespace(id));
}

/**
 * Predicate for "a recruiter who exists": not a placeholder, and not
 * departed (ATS-disabled) or a placeholder per enrichment. "inactive" is an
 * activity heuristic (no open req, quiet 90 days) and a quiet recruiter is
 * still a recruiter, so they stay in performance tables and as a move
 * target. Ids with no user row (CSV imports without a users table) pass.
 */
export function makeActionableRecruiterFilter(users: User[]): (id: string | null | undefined) => boolean {
  const status = new Map(users.map(u => [u.user_id, u.recruiter_status]));
  return (id) => {
    if (isPlaceholderRecruiterId(id)) return false;
    const s = status.get(id as string);
    return s == null || s === 'inactive' || isActiveRecruiterStatus(s);
  };
}

/**
 * Same for hiring managers. Departed (ATS-disabled) and placeholder users
 * are excluded; "inactive" is an activity heuristic tuned for recruiters,
 * so a quiet HM is still listed.
 */
export function makeActionableHMFilter(users: User[]): (id: string | null | undefined) => boolean {
  const status = new Map(users.map(u => [u.user_id, u.recruiter_status]));
  return (id) => {
    if (!id) return false;
    const s = status.get(id);
    return s == null || s === 'inactive' || isActiveRecruiterStatus(s);
  };
}

/**
 * Whether an id belongs on a RECRUITER LIST — the Overview leaderboard, the
 * recruiter performance table, offer-acceptance rows.
 *
 * The rule: the id passes makeActionableRecruiterFilter AND is `recruiter_id`
 * on at least one requisition in the dataset — any status, ignoring the active
 * filters, because a req owner is recruiting staff even with no open req today.
 * Owning a requisition is the only evidence an ATS gives that someone recruits.
 *
 * Why it is that strict: an ATS credits an application to whoever sourced it,
 * and that is routinely not a recruiter. Greenhouse credits a referral to the
 * referring employee, and a hiring manager who passes a name along is credited
 * with the hire — so building the row list from credited ids put employees and
 * hiring managers on the leaderboard beside recruiters; in practice most
 * credited ids were not recruiters.
 *
 * This narrows only the ROW LIST. Per-candidate credit is untouched:
 * getCandidateRecruiterId still credits whoever the ATS credits, and outcomes
 * credited to someone with no row land in the Unattributed residual, so the
 * leaderboard still sums to the KPI above it.
 */
export function makeRecruiterRowFilter(
  users: User[],
  requisitions: Requisition[]
): (id: string | null | undefined) => boolean {
  const actionable = makeActionableRecruiterFilter(users);

  const ownerIds = new Set<string>();
  for (const r of requisitions) {
    if (r.recruiter_id) ownerIds.add(r.recruiter_id);
  }

  return (id) => actionable(id) && ownerIds.has(id as string);
}

export function getActiveRecruiters(users: User[]): User[] {
  // If no users have recruiter_status, enrichment hasn't run — return all
  const hasEnrichment = users.some(u => u.recruiter_status != null);
  if (!hasEnrichment) return users;
  return users.filter(u => isActiveRecruiterStatus(u.recruiter_status));
}

/**
 * Get open requisitions: the ATS says Open (status === 'Open'). One rule on
 * every page. On Hold (a Greenhouse Draft) is not open. Reqs that look
 * finished (see looksFinishedReason) stay in the count and are flagged.
 */
export function getOpenReqs(reqs: Requisition[]): Requisition[] {
  return reqs.filter(isOpenReq);
}

/**
 * Check if a candidate has an erroneous hire date
 * (hire_date present but status says declined/rescinded).
 */
export function hasErroneousHireDate(c: Candidate): boolean {
  return c.has_erroneous_hire_date === true;
}

// ===== PREDICATE HELPERS (for inline use in compound filters) =====

/**
 * Check if a single candidate is an effective hire.
 * Use in compound filters where getEffectiveHires() array selector doesn't fit.
 */
export function isEffectiveHire(c: Candidate): boolean {
  return c.is_hire ?? (c.disposition === CandidateDisposition.Hired);
}

/**
 * Check if a single candidate is a recruited hire (went through pipeline stages).
 * For source effectiveness: non-recruited hires (acquisitions) aren't attributable
 * to any recruiting channel.
 * Falls back to isEffectiveHire if enrichment hasn't run (is_recruited_hire undefined).
 */
export function isRecruitedHire(c: Candidate): boolean {
  // If enrichment has run, use the flag
  if (c.is_recruited_hire !== undefined) return c.is_recruited_hire;
  // Fallback: if enrichment hasn't run, treat all effective hires as recruited
  return isEffectiveHire(c);
}

/**
 * Whether a requisition is open: the ATS (Greenhouse) says Open. The one
 * "open req" rule for every page and service. On Hold (a Greenhouse Draft)
 * is not open, and enrichment's inferred_status does not remove a req from
 * the count: a req the ATS still calls Open that looks finished is counted
 * and flagged (looksFinishedReason), so someone closes it in the ATS.
 */
export function isOpenReq(r: Pick<Requisition, 'status'>): boolean {
  return r.status === RequisitionStatus.Open;
}

/** Why an ATS-Open req looks finished. */
export type LooksFinishedReason = 'all_hired' | 'idle';

/**
 * An ATS-Open req that enrichment says is done: every opening hired
 * (closed_filled) or no candidate activity for the stale window (stale).
 * Null for any req that does not look finished. Never removes a req from
 * the open count; it is the "Close it in Greenhouse" flag.
 */
export function looksFinishedReason(r: Pick<Requisition, 'status' | 'inferred_status'>): LooksFinishedReason | null {
  if (r.status !== RequisitionStatus.Open) return null;
  if (r.inferred_status === 'closed_filled') return 'all_hired';
  if (r.inferred_status === 'stale') return 'idle';
  return null;
}

/** The flag's text. Idle days, when the page knows them, come from its own last-activity date. */
export function looksFinishedLabel(reason: LooksFinishedReason, idleDays?: number | null): string {
  if (reason === 'all_hired') return 'Looks finished: all openings hired';
  return idleDays != null && idleDays >= 0
    ? `Looks finished: no activity in ${idleDays} ${idleDays === 1 ? 'day' : 'days'}`
    : 'Looks finished: no recent activity';
}

/** What to do about a req that looks finished. */
export const LOOKS_FINISHED_ADVICE = 'Close it in Greenhouse';

// ===== SOURCE BENCHMARKING =====

/** Source categories that are NOT investable recruiting channels.
 *  Unknown = unattributed (can't optimize what you can't identify).
 *  Internal = current employees / rehires (not a recruiting channel). */
const NON_BENCHMARK_SOURCES = new Set(['Unknown', 'Internal']);

/**
 * Whether a source category represents an investable recruiting channel
 * that should be included in the benchmark average and Mirage/Efficient panels.
 *
 * Non-eligible sources (Unknown, Internal) still appear in tables for
 * transparency but are excluded from the "vs average" baseline and
 * from actionable recommendations.
 */
export function isBenchmarkEligibleSource(source: string): boolean {
  return !NON_BENCHMARK_SOURCES.has(source);
}
