// Core entity types for the Recruiter Productivity Dashboard
import type { HireType, NormalizedSourceCategory, RecruiterStatus, ReqInferredStatus } from './enrichmentTypes';

// ===== ENUMS =====

export enum Function {
  Engineering = 'Engineering',
  Product = 'Product',
  Sales = 'Sales',
  GA = 'G&A',
  Marketing = 'Marketing',
  Operations = 'Operations',
  Finance = 'Finance',
  Legal = 'Legal',
  HR = 'HR',
  Other = 'Other'
}

export enum LocationType {
  Remote = 'Remote',
  Hybrid = 'Hybrid',
  Onsite = 'Onsite'
}

export enum LocationRegion {
  AMER = 'AMER',
  EMEA = 'EMEA',
  APAC = 'APAC',
  LATAM = 'LATAM'
}

export enum RequisitionStatus {
  Open = 'Open',
  Closed = 'Closed',
  OnHold = 'OnHold',
  Canceled = 'Canceled'
}

export enum HeadcountType {
  Backfill = 'Backfill',
  New = 'New',
  Intern = 'Intern',
  Contractor = 'Contractor'
}

export enum Priority {
  P0 = 'P0',
  P1 = 'P1',
  P2 = 'P2',
  P3 = 'P3'
}

export enum CandidateSource {
  Referral = 'Referral',
  Inbound = 'Inbound',
  Sourced = 'Sourced',
  Agency = 'Agency',
  Internal = 'Internal',
  Other = 'Other'
}

export enum CandidateDisposition {
  Active = 'Active',
  Rejected = 'Rejected',
  Withdrawn = 'Withdrawn',
  Hired = 'Hired',
  Transferred = 'Transferred',
  Incomplete = 'Incomplete'
}

export enum EventType {
  STAGE_CHANGE = 'STAGE_CHANGE',
  INTERVIEW_SCHEDULED = 'INTERVIEW_SCHEDULED',
  INTERVIEW_COMPLETED = 'INTERVIEW_COMPLETED',
  FEEDBACK_SUBMITTED = 'FEEDBACK_SUBMITTED',
  OFFER_REQUESTED = 'OFFER_REQUESTED',
  OFFER_APPROVED = 'OFFER_APPROVED',
  OFFER_EXTENDED = 'OFFER_EXTENDED',
  OFFER_ACCEPTED = 'OFFER_ACCEPTED',
  OFFER_DECLINED = 'OFFER_DECLINED',
  CANDIDATE_WITHDREW = 'CANDIDATE_WITHDREW',
  REJECTION_SENT = 'REJECTION_SENT',
  NOTE_ADDED = 'NOTE_ADDED',
  EMAIL_SENT = 'EMAIL_SENT',
  OUTREACH_SENT = 'OUTREACH_SENT',
  SCREEN_COMPLETED = 'SCREEN_COMPLETED'
}

export enum UserRole {
  Recruiter = 'Recruiter',
  HiringManager = 'HiringManager',
  Sourcer = 'Sourcer',
  TAOps = 'TAOps',
  Admin = 'Admin'
}

export enum CanonicalStage {
  LEAD = 'LEAD',
  APPLIED = 'APPLIED',
  SCREEN = 'SCREEN',
  HM_SCREEN = 'HM_SCREEN',
  ONSITE = 'ONSITE',
  FINAL = 'FINAL',
  OFFER = 'OFFER',
  HIRED = 'HIRED',
  REJECTED = 'REJECTED',
  WITHDREW = 'WITHDREW'
}

// ===== ENTITY INTERFACES =====

export interface Requisition {
  req_id: string;
  /** Company-facing requisition number (e.g. "JR12345"). Display only; req_id is the key. */
  req_number?: string | null;
  req_title: string;
  function: Function | string | null;  // STRICT: null if missing from source data
  job_family: string | null;           // STRICT: null if missing from source data
  level: string | null;                // STRICT: null if missing from source data
  /** null = the source did not say (shown as —). */
  location_type: LocationType | null;
  // Canonical continent bucket, or the company's own region label (an office
  // name, a territory) when the ATS mapping passes values through.
  location_region: LocationRegion | string;
  location_city: string | null;
  comp_band_min: number | null;
  comp_band_max: number | null;
  /** Band midpoint as published on the req (not derived). */
  comp_band_mid?: number | null;
  comp_currency?: string | null;
  opened_at: Date | null;  // STRICT: null if missing from source data
  closed_at: Date | null;
  /**
   * Earliest `openings[].opened_at` the ATS reported for this job.
   *
   * The job-level `opened_at` above is not a stable start for time to fill:
   * on a Greenhouse account, many requisitions can carry a job-level date LATER
   * than their first opening (often by months), and none carry an earlier one. Greenhouse's own Time to Fill report
   * measures from the opening's open date, not the job's. Null when the ATS
   * reported no opening date (CSV tenants, older syncs).
   */
  first_opening_opened_at?: Date | null;
  /** The ATS job's own opened date, as synced. Greenhouse resets it on a reopen; `opened_at` is the first opening (rowTransform). */
  ats_opened_at?: Date | null;
  status: RequisitionStatus;
  raw_status?: string;  // Original CSV value before normalization
  inferred_status?: ReqInferredStatus;  // Enrichment: derived from raw_status + signals
  is_acquisition?: boolean;             // Enrichment: req is an acquisition (not recruited)
  hiring_manager_id: string;
  recruiter_id: string;
  business_unit: string | null;
  /** Greenhouse cost center (job custom field): which team pays for the role. */
  cost_center?: string | null;
  headcount_type: HeadcountType | null;  // STRICT: null if missing from source data
  priority: Priority | null;
  target_start_date: Date | null;
  /**
   * How many openings the job carries in the ATS (Greenhouse
   * `job.openings.length`). Optional: the column is newer than the sync, so
   * tenants that have not run migration 047 read it as undefined. Null/absent
   * means the source never said — it is not 1.
   */
  openings_count?: number | null;
  candidate_slate_required: boolean;
  search_firm_used: boolean;
  /**
   * The ATS row as pulled, including `custom_fields`. The client selects '*'
   * and spreads the row, so this arrives whenever the source recorded it.
   * Read only through a named accessor (see headcountKindOf) — never inline.
   */
  raw_data?: Record<string, unknown> | null;
  /** Live external (careers page) job post's first-published time; null when none is live. Undefined/null with posting_checked_at null = unknown. */
  posted_external_at?: Date | null;
  /** Live internal job post's first-published time; null when none is live. */
  posted_internal_at?: Date | null;
  /** When the ATS sync first assessed this requisition's posts. Null = posting status not synced. */
  posting_checked_at?: Date | null;
}

// Stage timestamps extracted from ATS data (e.g., iCIMS columns)
export interface StageTimestamps {
  screen_at?: Date;        // Recruiter/phone screen
  hm_screen_at?: Date;     // Hiring manager screen
  onsite_at?: Date;        // Onsite/panel interview
  final_at?: Date;         // Final round interview
  offer_at?: Date;         // Offer extended
  // Raw interview dates (for more granularity)
  interviews?: Array<{
    stage: CanonicalStage;
    date: Date;
    column?: string;  // Original column name for debugging
  }>;
}

export interface Candidate {
  candidate_id: string;
  req_id: string;
  source: CandidateSource | string;
  applied_at: Date | null;
  first_contacted_at: Date | null;
  current_stage: string;
  current_stage_entered_at: Date | null;  // STRICT: null if missing from source data
  disposition: CandidateDisposition;
  hired_at: Date | null;
  /** Company rejected the candidate / candidate withdrew (terminal timestamps from source columns only). */
  rejected_at?: Date | null;
  withdrawn_at?: Date | null;
  offer_extended_at: Date | null;
  offer_accepted_at: Date | null;
  /**
   * Start date the ATS recorded on the accepted offer. Null when it recorded
   * none; never derived from anything else, and never a claim that the
   * person started. The hire itself is dated by `hired_at` (the acceptance
   * on Greenhouse rows).
   */
  planned_start_at?: Date | null;
  /** Expiry date on the latest sent offer (migration 088); null = not recorded. */
  offer_expires_at?: Date | null;
  /** Candidate declined the offer (ATS offer status). */
  offer_declined_at?: Date | null;
  /** Base pay on the latest offer, in the req's unit (annual or hourly) and currency. */
  offer_base_salary?: number | null;
  offer_currency?: string | null;
  /** Equity election label on the latest offer as the ATS records it ("No Equity", "New Hire (Non-Executive)"…). Null = not recorded. */
  offer_equity_type?: string | null;
  /** Equity amount on the latest offer, in the unit the ATS field holds. Null = not recorded. */
  offer_equity_amount?: number | null;
  /** Whether the latest offer included a sign-on bonus. Null = not recorded. */
  offer_sign_on_bonus?: boolean | null;
  /** Sign-on bonus amount on the latest offer. Null = not recorded. */
  offer_sign_on_bonus_amount?: number | null;
  offer_sign_on_bonus_currency?: string | null;
  /** ATS reason label for a rejection or a declined offer. */
  rejection_reason?: string | null;
  /** users.user_id the ATS credits for this application; attribution falls back to the req's recruiter. */
  credited_to_id?: string | null;
  /** ATS source credit (sourcer or referrer). Never the recruiter of record. */
  sourced_by_id?: string | null;
  /** Closed because the person moved to another req. Disposition Transferred; not a rejection. */
  transferred_at?: Date | null;
  /**
   * When a Greenhouse presence sweep found this application deleted in the
   * ATS (migration 097). Set: the application is dropped, with its events,
   * at the data boundary (services/removedInAts.ts) and counts nowhere.
   */
  removed_in_ats_at?: Date | null;
  /** ATS prospect: found and attached to the job before applying. Null when the ATS did not say. */
  is_prospect?: boolean | null;
  /** ATS person id (Greenhouse candidate_id). Deep links only — not a PII field. */
  ats_candidate_id?: string | null;
  /**
   * Enrichment: the recruiter credited with this candidate's outcome.
   * credited_to_id first; else the req owner unless they joined the ATS
   * after the outcome date; else null (unattributed). See recruiterAttribution.ts.
   */
  attributed_recruiter_id?: string | null;
  // Real stage timestamps from ATS (optional - populated by iCIMS parser)
  stage_timestamps?: StageTimestamps;
  // True if candidate went through recruiting pipeline stages (SCREEN+), false for bulk onboarding (e.g. acquired employees)
  is_recruited_hire?: boolean;
  // Enrichment pipeline derived fields
  is_hire?: boolean;                                    // Status-driven hire classification
  has_erroneous_hire_date?: boolean;                     // hire_date present but status contradicts (declined/rescinded)
  hire_type?: HireType;                                  // recruited | acquisition | internal_transfer | conversion | unknown
  raw_status?: string;                                   // Original iCIMS status string, preserved for classification
  raw_source?: string;                                   // Original source before normalization
  source_type?: string | null;                           // ATS-provided source category (e.g. Greenhouse "Job Boards")
  normalized_source_category?: NormalizedSourceCategory; // Enrichment: canonical source bucket
  /** Set on rows served to a login-free share, where the raw source label is not sent. */
  source_board?: 'linkedin' | 'indeed' | null;
}

export interface Event {
  event_id: string;
  candidate_id: string;
  req_id: string;
  event_type: EventType;
  from_stage: string | null;
  to_stage: string | null;
  actor_user_id: string;
  event_at: Date;
  metadata_json: string | null;
}

export interface User {
  user_id: string;
  name: string;
  role: UserRole;
  team: string | null;
  manager_user_id: string | null;
  email: string | null;
  // Enrichment pipeline derived fields
  recruiter_status?: RecruiterStatus;   // active | inactive based on recent activity
  last_activity_at?: Date | null;       // Most recent event_at across assigned reqs
  /** When this person was created in the ATS (Greenhouse user created_at). Bounds outcome attribution. */
  ats_created_at?: Date | null;
}

// ===== RAW CSV TYPES (before parsing) =====

export interface RawRequisition {
  req_id: string;
  req_title: string;
  function: string;
  job_family: string;
  level: string;
  location_type: string;
  location_region: string;
  location_city?: string;
  comp_band_min?: string;
  comp_band_max?: string;
  opened_at: string;
  closed_at?: string;
  status: string;
  hiring_manager_id: string;
  recruiter_id: string;
  business_unit?: string;
  headcount_type: string;
  priority?: string;
  candidate_slate_required?: string;
  search_firm_used?: string;
}

export interface RawCandidate {
  candidate_id: string;
  req_id: string;
  source: string;
  applied_at?: string;
  first_contacted_at?: string;
  current_stage: string;
  current_stage_entered_at: string;
  disposition: string;
  hired_at?: string;
  offer_extended_at?: string;
  offer_accepted_at?: string;
}

export interface RawEvent {
  event_id: string;
  candidate_id: string;
  req_id: string;
  event_type: string;
  from_stage?: string;
  to_stage?: string;
  actor_user_id: string;
  event_at: string;
  metadata_json?: string;
}

export interface RawUser {
  user_id: string;
  name: string;
  role: string;
  team?: string;
  manager_user_id?: string;
  email?: string;
}
