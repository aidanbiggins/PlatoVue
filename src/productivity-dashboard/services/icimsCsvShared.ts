/**
 * icimsCsvShared — shared constants and functions used by both csvParser (main thread)
 * and icimsEventSynthesis.worker (Web Worker).
 *
 * Extracted from csvParser.ts so the worker can import pure pieces without pulling
 * in the full parser (which has heavy dependencies like papaparse's streaming API).
 */

import { DateTime } from 'luxon';
import type { ColumnMappingConfig } from '../types/config';
import { usableIdCell } from './importNamespaceId';

// ===== iCIMS STAGE TIMESTAMP COLUMNS =====
// These columns contain timestamps for when candidates reached specific stages.
// Used to synthesize events from iCIMS submittal/candidate exports.

export const ICIMS_STAGE_COLUMNS: ReadonlyArray<{ column: string; stage: string }> = [
  // Phone Screen stages
  { column: 'last_interview_phone_screen_scheduled', stage: 'Phone Screen Scheduled' },
  { column: 'last_interview_phone_screen_staffing', stage: 'Phone Screen Staffing' },
  { column: 'last_interview_phone_screen_staffing_qualified_sent_to_hiring_manager_hm', stage: 'Submitted to HM' },
  { column: 'last_interview_phone_screen_staffing_not_selected', stage: 'Phone Screen: Not Selected' },
  { column: 'last_interview_phone_screen_hiring_manager', stage: 'HM Phone Screen' },
  { column: 'last_interview_phone_screen_hiring_manager_not_selected', stage: 'HM Phone Screen: Not Selected' },
  { column: 'last_interview_phone_screen_not_qualified', stage: 'Phone Screen: Not Qualified' },

  // Interview stages
  { column: 'last_interview_1st_round_interview', stage: '1st Round Interview' },
  { column: 'last_interview_2nd_round_interview', stage: '2nd Round Interview' },
  { column: 'last_interview_final_interview', stage: 'Final Interview' },
  { column: 'last_interview_decision_pending', stage: 'Decision Pending' },
  { column: 'last_interview_interviewed_not_selected', stage: 'Interview: Not Selected' },
  { column: 'last_interview_candidate_withdrew', stage: 'Candidate Withdrew' },

  // Resume submission terminal states
  { column: 'last_resume_submissions_candidate_withdrew', stage: 'Candidate Withdrew (Resume)' },
  { column: 'last_resume_submissions_initial_dnq', stage: 'Initial DNQ' },

  // Offer stages
  { column: 'last_offer_launch_offer_wizard', stage: 'Offer Wizard Started' },
  { column: 'last_offer_offer_details_complete', stage: 'Offer Details Complete' },
  { column: 'last_offer_offer_routed_for_approval', stage: 'Offer Approval' },
  { column: 'last_offer_received_signed_offer_letter', stage: 'Offer Accepted' },
  { column: 'last_offer_offer_declined_rejected', stage: 'Offer Declined' },
  { column: 'last_offer_offer_rescinded', stage: 'Offer Rescinded' },
  { column: 'last_offer_new_hire_onboarding_details_sent', stage: 'Onboarding Started' },
  { column: 'last_offer_background_check_initiated_c', stage: 'Background Check Started' },
  { column: 'last_offer_background_check_completed', stage: 'Background Check Completed' },

  // Hired/Onboarding stages
  { column: 'last_hired_begin_onboarding_u_s_portal', stage: 'Onboarding: US' },
  { column: 'last_hired_begin_onboarding_international', stage: 'Onboarding: International' },
  { column: 'last_hired_onboarding_completed', stage: 'Onboarding Completed' },
  { column: 'last_hired_closed_requisition', stage: 'Hired: Req Closed' },
];

// ===== COLUMN ALIASES =====
// Header alias table for normalizing column names from various ATS systems.

export const COLUMN_ALIASES: Record<string, string[]> = {
  // Requisition fields
  'req_id': ['job_id', 'requisition_id', 'job_number', 'position_id', 'icims_id', 'posting_id',
    'job_requisition_id', 'job__requisition_id', 'job_requisition', 'requisition', 'req',
    'id', 'job', 'position', 'opening_id', 'vacancy_id', 'posting', 'job_posting_id'],
  'req_title': ['job_title', 'position_title', 'title', 'job_name', 'position_name', 'posting_title',
    'job_job_title_and_job_code', 'job_job_title',
    'job_title_and_job_code'],
  'function': ['department', 'business_function', 'org', 'organization', 'dept',
    'job_department'],
  'job_family': ['job_category', 'category', 'job_type', 'family', 'role_family',
    'category_career_portal'],
  'level': ['job_level', 'grade', 'band', 'career_level', 'seniority', 'type',
    'pay_grade'],
  'location_type': ['work_type', 'remote_status', 'workplace_type', 'work_location_type'],
  'location_region': ['region', 'geo', 'geography', 'area'],
  'location_city': ['city', 'office', 'location', 'office_location',
    'job_office_location',
    'career_portal_locations_location'],
  'opened_at': ['open_date', 'opened_date', 'created_date', 'posted_date', 'start_date', 'date_opened', 'created_at', 'posting_created_at',
    'first_open_approved'],
  'closed_at': ['close_date', 'closed_date', 'filled_date', 'date_closed', 'end_date'],
  'status': ['req_status', 'job_status', 'state', 'requisition_status', 'job_folder', 'posting_state'],
  'hiring_manager_id': ['hiring_manager', 'hiring_manager_name', 'hiring_managers', 'hm_id', 'manager_id', 'hm', 'manager',
    'hiring_manager_full_name_first_last',
    'hiring_manager_system_id'],
  'recruiter_id': ['recruiter', 'recruiter_name', 'assigned_recruiter', 'owner', 'owner_id', 'ta_owner',
    'recruiter_full_name_first_last',
    'recruiter_system_id'],
  'headcount_type': ['position_type', 'hc_type', 'requisition_type', 'req_type', 'full_time_part_time'],
  'priority': ['urgency', 'req_priority'],
  'target_start_date': ['target_start', 'planned_start_date', 'target_date', 'desired_start_date', 'need_by_date'],
  'business_unit': ['bu', 'division', 'org_unit',
    'job_business_unit'],

  // Candidate fields
  // The application's own id. A candidate row here is one application, so
  // when a file carries both, this — not the person id — is the row's key.
  'application_id': ['app_id', 'opportunity_id', 'submittal_id', 'application_number'],
  'candidate_id': ['person_id', 'applicant_id', 'profile_id', 'candidate',
    'person_system_id', 'person_id'],
  'candidate_name': ['person_full_name_first_last', 'applicant_name', 'full_name', 'candidate_name'],
  'candidate_email': ['email', 'applicant_email', 'contact_email', 'personal_email'],
  'candidate_phone': ['phone', 'phone_number', 'mobile', 'contact_phone', 'cell_phone'],
  'source': ['candidate_source', 'origin', 'source_type', 'how_found'],
  'current_stage': ['stage', 'status', 'workflow_status', 'pipeline_stage', 'current_status'],
  'current_stage_entered_at': ['stage_date', 'status_date', 'stage_entered', 'stage_entered_date', 'stage_entered_at', 'last_stage_change', 'stage_changed_at'],
  'disposition': ['outcome', 'result', 'final_status', 'candidate_status'],
  'applied_at': ['application_date', 'applied_date', 'apply_date', 'date_applied', 'submitted_date', 'applied_on', 'opportunity_created_at',
    'last_resume_submissions_recruiter', 'last_resume_submissions_external_portal'],
  'first_contacted_at': ['first_contact', 'first_contacted_date', 'contact_date', 'outreach_date', 'first_touch'],
  'hired_at': ['hire_date', 'hired_date', 'date_hired',
    'hire_rehire_date'],
  // The new hire's first day (owner 2026-10-25): a start date is not the hire.
  // The hire is the hire date, else the offer acceptance, as on the API path.
  'planned_start_at': ['start_date', 'candidate_start_date', 'employee_start_date', 'first_day', 'onboard_date',
    'start_date_application', 'planned_start_date', 'planned_start'],
  'offer_extended_at': ['offer_date', 'offer_extended_date', 'offer_sent', 'date_offered',
    'last_offer_offer_routed_for_approval'],
  'offer_accepted_at': ['acceptance_date', 'offer_accepted_date', 'offer_accepted', 'date_accepted',
    'last_offer_received_signed_offer_letter'],
  // Terminal timestamps. Only ever read from these explicit columns — a
  // terminal disposition never implies a date (CLAUDE.md data truth policy).
  'rejected_at': ['rejection_date', 'date_rejected', 'rejected_date'],
  'withdrawn_at': ['withdrawn_date', 'withdrawal_date', 'date_withdrawn', 'withdrew_at'],
  'offer_declined_at': ['offer_declined_date', 'declined_date', 'date_declined', 'offer_decline_date'],

  // Event fields
  'event_id': ['activity_id', 'action_id', 'id'],
  'event_type': ['activity_type', 'action_type', 'type', 'action'],
  'event_at': ['activity_date', 'action_date', 'timestamp', 'date', 'created_at'],
  'actor_user_id': ['actor', 'performed_by', 'created_by', 'owner', 'actor_id'],
  'from_stage': ['previous_stage', 'old_stage', 'from_status'],
  'to_stage': ['new_stage', 'next_stage', 'to_status'],

  // User fields
  'user_id': ['employee_id', 'person_id', 'id', 'icims_user_id',
    'system_id'],
  'name': ['full_name', 'display_name', 'employee_name', 'user_name',
    'full_name_first_last'],
  'role': ['user_role', 'job_role', 'type', 'user_type'],
  'team': ['group', 'department', 'org',
    'login_group'],
  'manager_user_id': ['manager', 'reports_to', 'supervisor_id'],
  'email': ['email_address', 'work_email',
    'person_primary_email', 'person_secondary_email',
    'primary_email_address'],

  // Added for CSV-only organizations (owner 2026-10-25). Kept last so a header
  // read without an entity still resolves to the fields above first.
  // A user's account state: "Disabled" people leave the people lists, as the
  // Greenhouse sync does with its disabled users.
  'recruiter_status': ['user_status', 'account_status', 'status'],
  // When the user joined the ATS: an outcome dated before it is not theirs.
  'ats_created_at': ['user_created_at', 'user_created_date', 'created_date', 'date_created', 'created', 'created_at', 'date_added'],
  // Openings on the req still to fill (not its total): the runway's demand.
  'open_openings': ['openings_remaining', 'remaining_openings', 'unfilled_openings', 'openings_open', 'open_headcount'],
  'rejection_reason': ['reject_reason', 'rejection_reasons', 'disposition_reason', 'archive_reason', 'archived_reason', 'reason_for_rejection'],
};

// ===== COLUMN NAME NORMALIZATION =====

/**
 * Normalize a raw CSV header to a canonical field name using built-in
 * and optional custom column aliases.
 */
export function normalizeHeaderKey(header: string): string {
  return header
    .replace(/[^\x20-\x7E]/g, '') // Remove non-printable characters including BOM
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '_') // Replace all special chars with a single underscore
    .replace(/_+/g, '_')        // Collapse multiple underscores to one
    .replace(/^_|_$/g, '');     // Strip leading/trailing underscores
}

export function normalizeColumnName(header: string, customMappings?: ColumnMappingConfig, entity?: CsvEntity): string {
  // Remove BOM and other invisible characters, trim, lowercase
  const normalized = normalizeHeaderKey(header);

  // Check custom aliases FIRST (user-defined mappings take priority)
  if (customMappings?.customAliases) {
    for (const [canonical, aliases] of Object.entries(customMappings.customAliases)) {
      if (aliases.some(a => a.toLowerCase().replace(/[^a-z0-9]/g, '_').replace(/_+/g, '_').replace(/^_|_$/g, '') === normalized)) {
        return canonical;
      }
    }
  }

  // Then the built-in aliases. Several headers mean different things on
  // different files ("Start Date" opens a req but is a first day on a
  // candidates file; "Status" is a req status or a candidate stage; "ID" is
  // a req, event, or user id), so the entity being parsed is checked first.
  const ordered = entity
    ? [...ENTITY_CANONICALS[entity], ...Object.keys(COLUMN_ALIASES).filter(k => !ENTITY_CANONICALS[entity].includes(k))]
    : Object.keys(COLUMN_ALIASES);
  for (const canonical of ordered) {
    const aliases = COLUMN_ALIASES[canonical];
    if (normalized === canonical || aliases.some(a => a.replace(/_+/g, '_') === normalized)) {
      return canonical;
    }
  }

  return normalized;
}

export type CsvEntity = 'requisition' | 'candidate' | 'event' | 'user';

/** Which canonical columns belong to which file, for alias precedence. */
const ENTITY_CANONICALS: Record<CsvEntity, string[]> = {
  requisition: ['req_id', 'req_title', 'function', 'job_family', 'level', 'location_type', 'location_region', 'location_city',
    'opened_at', 'closed_at', 'status', 'hiring_manager_id', 'recruiter_id', 'headcount_type', 'priority', 'target_start_date', 'business_unit',
    'open_openings'],
  candidate: ['application_id', 'candidate_id', 'candidate_name', 'candidate_email', 'candidate_phone', 'source', 'current_stage', 'current_stage_entered_at',
    'disposition', 'applied_at', 'first_contacted_at', 'hired_at', 'planned_start_at', 'rejected_at', 'withdrawn_at',
    'offer_extended_at', 'offer_accepted_at', 'offer_declined_at', 'rejection_reason', 'req_id'],
  event: ['event_id', 'event_type', 'event_at', 'actor_user_id', 'from_stage', 'to_stage', 'candidate_id', 'req_id'],
  user: ['user_id', 'name', 'role', 'team', 'manager_user_id', 'candidate_email', 'recruiter_status', 'ats_created_at'],
};

/**
 * A file's headers, resolved for the entity it holds, as one list:
 *  - a file with both a "Stage" and a "Status" column (Greenhouse's
 *    application reports) reads Status (Active, Rejected, Hired) as the
 *    application's outcome; read as a second stage it was dropped, or on a
 *    one-file import taken for the job's status. A literal current_stage
 *    column is the stage, and "status" beside it stays the req's;
 *  - a file with both a job id and a requisition id keys rows by the job id
 *    and keeps the requisition id as the req's number (what people read);
 *  - a header that resolves to a name already taken gets `_1`, `_2`… (the
 *    first keeps it), where the later column used to overwrite the first
 *    (the universal planner, which ranks claimants itself, opts out).
 */
export function entityHeaderNames(rawHeaders: string[], entity: CsvEntity, customMappings?: ColumnMappingConfig, uniquify = true): string[] {
  const names = rawHeaders.map(h => normalizeColumnName(h, customMappings, entity));
  const literal = rawHeaders.map(h => normalizeHeaderKey(h));
  if (entity === 'candidate') {
    const stageColumns = names.flatMap((name, i) => (name === 'current_stage' ? [i] : []));
    const literalStage = stageColumns.some(i => literal[i] === 'current_stage');
    if (stageColumns.length > 1 && !literalStage && !names.includes('disposition')) {
      const status = stageColumns.find(i => /^(status|application_status)$/.test(literal[i]));
      if (status !== undefined) names[status] = 'disposition';
    }
  }
  const reqIdColumns = names.flatMap((name, i) => (name === 'req_id' ? [i] : []));
  if (reqIdColumns.length > 1 && reqIdColumns.some(i => literal[i] === 'job_id' || literal[i] === 'req_id')) {
    for (const i of reqIdColumns) if (/^(job_)?requisition_(id|number)$|^req_number$/.test(literal[i])) names[i] = 'req_number';
  }
  if (!uniquify) return names;
  const used = new Set<string>();
  return names.map(name => {
    if (!used.has(name)) { used.add(name); return name; }
    for (let n = 1; ; n++) if (!used.has(`${name}_${n}`)) { used.add(`${name}_${n}`); return `${name}_${n}`; }
  });
}

/** True when `canonical` is a field the given entity owns (alias precedence order). */
export function isEntityCanonical(entity: CsvEntity, canonical: string): boolean {
  return ENTITY_CANONICALS[entity].includes(canonical);
}

// ===== DATE PARSING (lightweight, no ValidationError) =====

/** Date formats to try, in order of specificity. */
const DATE_FORMATS = [
  "yyyy-MM-dd'T'HH:mm:ss.SSSZ",
  "yyyy-MM-dd'T'HH:mm:ssZ",
  "yyyy-MM-dd'T'HH:mm:ss",
  'yyyy-MM-dd HH:mm:ss',
  // Warehouse exports (BI Connector tables): fractional seconds, an offset.
  'yyyy-MM-dd HH:mm:ss.SSS',
  'yyyy-MM-dd HH:mm:ss.SSSSSS',
  'yyyy-MM-dd HH:mm:ssZZ',
  'yyyy-MM-dd HH:mm:ss.SSSZZ',
  'yyyy-MM-dd',
  'MM/dd/yyyy HH:mm:ss',
  'MM/dd/yyyy',
  'M/d/yyyy h:mm:ss a',
  'M/d/yyyy',
];

/**
 * Parse a date string into a Date or null. No error tracking — just parse or skip.
 * Used by the worker where we don't need ValidationError objects.
 */
export function parseISODate(value: string): Date | null {
  if (!value || value.trim() === '') return null;

  const trimmed = value.trim();

  for (const fmt of DATE_FORMATS) {
    const dt = DateTime.fromFormat(trimmed, fmt, { zone: 'UTC' });
    if (dt.isValid) return dt.toJSDate();
  }

  // Try ISO parsing as fallback
  const isoDate = DateTime.fromISO(trimmed, { zone: 'UTC' });
  if (isoDate.isValid) return isoDate.toJSDate();

  return null;
}

// ===== APPLICATION KEYS =====

export { stripImportNamespace, importNamespaceOf, usableIdCell } from './importNamespaceId';

function cell(raw: Record<string, string | undefined>, key: string): string | undefined {
  for (let i = 0; i <= 10; i++) {
    const v = raw[i === 0 ? key : `${key}_${i}`];
    if (v && v.trim()) return v.trim();
  }
  return undefined;
}

/**
 * How a file's rows are keyed as applications. A stored candidate is one
 * application (the id is the table's key): the Application ID when the file
 * has one, else the candidate id; a person id that appears on more than one
 * requisition keys each of that person's rows `<id>:<req>`, where keyed by the
 * bare id every application after the first was dropped or rejected. The
 * parser and the iCIMS synthesis worker both key rows with this, so their
 * events land on the candidates the parser kept.
 */
export function applicationKeyer(rows: ReadonlyArray<Record<string, string | undefined>>): (raw: Record<string, string | undefined>) => string | null {
  const idOf = (raw: Record<string, string | undefined>) => usableIdCell(cell(raw, 'application_id')) ?? usableIdCell(cell(raw, 'candidate_id'));
  const firstReq = new Map<string, string>();
  const multi = new Set<string>();
  for (const raw of rows) {
    const id = idOf(raw);
    const req = cell(raw, 'req_id') ?? '';
    if (!id || !req) continue;
    const seen = firstReq.get(id);
    if (seen === undefined) firstReq.set(id, req);
    else if (seen !== req) multi.add(id);
  }
  return raw => {
    const id = idOf(raw);
    if (!id) return null;
    return multi.has(id) ? `${id}:${cell(raw, 'req_id') ?? ''}` : id;
  };
}

/**
 * Greenhouse stamps a rejection on candidate-initiated exits too and says so
 * in the reason: "Declined offer" / "they rejected us" is the candidate
 * saying no (an offer decline when an offer was out), "withdrew" a
 * withdrawal. The Greenhouse report parser and the generic parser read it
 * the same way.
 */
export function exitByCandidate(reason: string | null | undefined): { candidateInitiated: boolean; declined: boolean } {
  const text = reason ?? '';
  const declined = /declin|they rejected/i.test(text);
  return { candidateInitiated: declined || /withdr/i.test(text), declined };
}
