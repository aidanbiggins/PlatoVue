// iCIMS Single-File Parser
// Transforms the iCIMS "Submittal Export" format into our normalized data model
// OPTIMIZED: Single-pass column processing for large files

import { parse } from 'papaparse';
import {
  Requisition,
  Candidate,
  Event,
  User,
  RequisitionStatus,
  CandidateDisposition,
  CanonicalStage,
  EventType,
  LocationType,
  UserRole,
  StageTimestamps
} from '../types';
import { normalizeColumnName, normalizeHeaderKey } from './icimsCsvShared';
import { normalizeStatus } from './statusNormalization';

// ===== PARSER OPTIONS =====
export interface ICIMSParserOptions {
  maxRows?: number;           // Limit rows processed (default: 100000)
  generateEvents?: boolean;   // Whether to generate synthetic events (default: false for performance)
  sampleRate?: number;        // Process every Nth row for huge files (default: 1 = all rows)
}

const DEFAULT_OPTIONS: ICIMSParserOptions = {
  maxRows: 100000,
  generateEvents: false,  // Disabled by default - events are expensive
  sampleRate: 1
};

// ===== COLUMN MAPPINGS =====

// Direct source column names to check (in priority order)
const DIRECT_SOURCE_COLUMNS = [
  'Source',
  'Recruiting Source',
  'Source Name',
  'Candidate Source',
  'Source Type',
  'Source/Recruiting Source',
  'Person : Source',
  'Job Source',
  'Applicant Source'
];

// Source columns - the column suffix becomes the source name
const SOURCE_COLUMN_PREFIX = 'Last Resume Submissions:';
// SOURCE_COLUMN_MAP removed — timestamp-based source columns (e.g. "Last Resume
// Submissions:Recruiter") are used only for date extraction, not source attribution.
// Source is set exclusively from direct source columns (SOURCE_VALUE_MAP).

// Normalize source values from direct source columns
const SOURCE_VALUE_MAP: Record<string, string> = {
  // LinkedIn variants
  'linkedin': 'LinkedIn',
  'linkedin recruiter': 'LinkedIn',
  'linkedin jobs': 'LinkedIn',
  'linkedin (apply)': 'LinkedIn',
  // Indeed variants
  'indeed': 'Indeed',
  'indeed.com': 'Indeed',
  'indeed apply': 'Indeed',
  // Referral variants
  'referral': 'Referral',
  'employee referral': 'Referral',
  'internal referral': 'Referral',
  'referred': 'Referral',
  // Sourced variants
  'sourced': 'Sourced',
  'recruiter': 'Sourced',
  'recruiter sourced': 'Sourced',
  'direct source': 'Sourced',
  'proactive': 'Sourced',
  // Agency variants
  'agency': 'Agency',
  'staffing agency': 'Agency',
  'vendor': 'Agency',
  'vendor portal': 'Agency',
  'search firm': 'Agency',
  'recruiting agency': 'Agency',
  // Internal variants
  'internal': 'Internal',
  'internal portal': 'Internal',
  'internal mobility': 'Internal',
  'internal transfer': 'Internal',
  // Inbound/Career site variants
  'career site': 'Inbound',
  'careers page': 'Inbound',
  'company website': 'Inbound',
  'external portal': 'Inbound',
  'inbound': 'Inbound',
  'direct application': 'Inbound',
  'applied directly': 'Inbound',
  // Job boards
  'glassdoor': 'Glassdoor',
  'ziprecruiter': 'ZipRecruiter',
  'monster': 'Monster',
  'dice': 'Dice',
  'hired': 'Hired.com',
  'angellist': 'AngelList',
  'wellfound': 'AngelList',
  // Campus
  'campus': 'Campus',
  'university': 'Campus',
  'college': 'Campus',
  'campus recruiting': 'Campus',
  // Event
  'event': 'Event',
  'career fair': 'Event',
  'job fair': 'Event',
  'meetup': 'Event',
  'conference': 'Event',
  // Job boards (additional common values)
  'job board': 'Job Board',
  'recruiter submission': 'Sourced',
  'talentify': 'Talentify',
  'naukri.com': 'Naukri',
  'careerbuilder.com': 'CareerBuilder',
  'careerbuilder': 'CareerBuilder',
  // Agency variants (with fee/no fee)
  'agency - with fee': 'Agency',
  'agency - no fee': 'Agency',
  // Internal variants (re-hires)
  'current employee': 'Internal',
  're-hire (former employee)': 'Internal',
  // Other
  'other (not listed)': 'Other',
  'other': 'Other'
};

// Stage columns grouped by canonical stage
const STAGE_COLUMN_PATTERNS: { pattern: RegExp; stage: CanonicalStage; disposition?: CandidateDisposition }[] = [
  // Resume/Application stage
  { pattern: /^Last Resume Submissions:/, stage: CanonicalStage.APPLIED },
  { pattern: /^Last Incomplete:/, stage: CanonicalStage.LEAD },

  // Screen stage
  { pattern: /^Last Interview: Phone Screen Staffing/, stage: CanonicalStage.SCREEN },
  { pattern: /^Last Interview: Phone Screen Scheduled/, stage: CanonicalStage.SCREEN },
  { pattern: /^Last Interview: Phone Screen - Not Qualified/, stage: CanonicalStage.REJECTED, disposition: CandidateDisposition.Rejected },

  // HM Screen stage
  { pattern: /^Last Interview: Phone Screen Hiring Manager/, stage: CanonicalStage.HM_SCREEN },
  { pattern: /^Last Interview: 1st Round Interview/, stage: CanonicalStage.HM_SCREEN },
  { pattern: /^Last Hiring Manager Review:/, stage: CanonicalStage.HM_SCREEN },

  // Onsite/Later rounds
  { pattern: /^Last Interview: 2nd Round Interview/, stage: CanonicalStage.ONSITE },
  { pattern: /^Last Interview: Final Interview/, stage: CanonicalStage.FINAL },
  { pattern: /^Last Interview: Decision Pending/, stage: CanonicalStage.FINAL },

  // Rejections/Withdrawals at interview
  { pattern: /^Last Interview: Interviewed; Not Selected/, stage: CanonicalStage.REJECTED, disposition: CandidateDisposition.Rejected },
  { pattern: /^Last Interview: Candidate Withdrew/, stage: CanonicalStage.WITHDREW, disposition: CandidateDisposition.Withdrawn },
  { pattern: /Not Selected$/, stage: CanonicalStage.REJECTED, disposition: CandidateDisposition.Rejected },

  // Offer stage
  { pattern: /^Last Offer:/, stage: CanonicalStage.OFFER },
  // The candidate said no to the offer: a withdrawal, not a company rejection.
  { pattern: /^Last Offer: Offer Declined/, stage: CanonicalStage.WITHDREW, disposition: CandidateDisposition.Withdrawn },
  { pattern: /^Last Offer: Offer Rescinded/, stage: CanonicalStage.REJECTED, disposition: CandidateDisposition.Rejected },

  // Hired stage
  { pattern: /^Last Hired:/, stage: CanonicalStage.HIRED, disposition: CandidateDisposition.Hired },
  { pattern: /^Date First Interviewed:/, stage: CanonicalStage.SCREEN }  // Generic interview dates
];

// Columns that indicate terminal states
// Any column starting with "Last Hired:" indicates a hire — no hardcoded regional list needed
const HIRED_COLUMN_PREFIX = 'Last Hired:';

const REJECTED_COLUMNS = [
  'Last Interview: Interviewed; Not Selected',
  'Last Interview: Phone Screen - Not Qualified',
  'Last Interview: Phone Screen Staffing; Not Selected',
  'Last Interview: Phone Screen Hiring Manager; Not Selected',
  'Last Offer: Offer Rescinded'
];

const WITHDRAWN_COLUMNS = [
  'Last Interview: Candidate Withdrew',
  'Last Resume Submissions: Candidate Withdrew',
  'Last Offer: Offer Declined/Rejected'
];

// ===== STATUS-BASED DISPOSITION MAP =====
// Exact-match map from iCIMS Status/Bin values to disposition.
// Used as fallback when no terminal timestamp columns exist.
const STATUS_DISPOSITION_MAP: Record<string, CandidateDisposition> = {
  // Rejections (company says no)
  'Initial DNQ': CandidateDisposition.Rejected,
  'Offer Declined/Rejected': CandidateDisposition.Withdrawn,
  'Offer Rescinded': CandidateDisposition.Rejected,
  'Not Qualified': CandidateDisposition.Rejected,
  'Not Selected': CandidateDisposition.Rejected,
  'Interviewed; Not Selected': CandidateDisposition.Rejected,
  'Phone Screen - Not Qualified': CandidateDisposition.Rejected,
  // Bare terminal statuses. Without these a "Rejected" row imported as
  // disposition Active / stage APPLIED and read as live pipeline.
  'Rejected': CandidateDisposition.Rejected,
  'Declined by Company': CandidateDisposition.Rejected,
  'Declined-by-company': CandidateDisposition.Rejected,
  'Company Declined': CandidateDisposition.Rejected,

  // Withdrawals (candidate says no)
  'Candidate Withdrew': CandidateDisposition.Withdrawn,
  'Withdrawn': CandidateDisposition.Withdrawn,
  'Candidate Withdrawn': CandidateDisposition.Withdrawn,
  // A declined offer is a candidate-initiated exit (Withdrawn) that also
  // counts as an offer decline for accept-rate purposes.
  'Offer Declined': CandidateDisposition.Withdrawn,
  'Declined Offer': CandidateDisposition.Withdrawn,

  // Transfers
  'Moved to Another Req': CandidateDisposition.Transferred,

  // Incomplete
  'Incomplete': CandidateDisposition.Incomplete,

  // Hired
  'Hired': CandidateDisposition.Hired,
  'Begin Onboarding': CandidateDisposition.Hired,
  'Closed Requisition': CandidateDisposition.Hired,
  'Onboarding Completed': CandidateDisposition.Hired,
  'Offer Accepted': CandidateDisposition.Hired,
};

/**
 * True when a status says the CANDIDATE said no to an offer (a decline), as
 * opposed to the company rejecting or rescinding. "Offer Rescinded" and
 * "Declined by company" are company actions and must not match.
 */
function isOfferDeclineStatus(status: string): boolean {
  const lower = status.toLowerCase();
  return /declin/.test(lower) && /offer/.test(lower) && !/company|employer/.test(lower);
}

/**
 * Infer disposition from iCIMS Status column.
 * Status format is often "Actor; Reason" (e.g. "Recruiter; Not Qualified").
 * Returns null if status is unknown/unmappable.
 */
function inferDispositionFromStatus(
  status: string | null | undefined
): { disposition: CandidateDisposition; actor?: string; reason?: string; offerDeclined?: boolean } | null {
  const result = inferDispositionFromStatusInner(status);
  if (!result) return null;
  if (status && isOfferDeclineStatus(status)) {
    return { ...result, offerDeclined: true };
  }
  return result;
}

function inferDispositionFromStatusInner(
  status: string | null | undefined
): { disposition: CandidateDisposition; actor?: string; reason?: string } | null {
  if (!status || typeof status !== 'string' || status.trim() === '') {
    return null;
  }

  const trimmed = status.trim();

  // 1. Exact match full status
  if (STATUS_DISPOSITION_MAP[trimmed]) {
    return { disposition: STATUS_DISPOSITION_MAP[trimmed] };
  }

  // 2. Split on ";" for structured statuses ("Actor; Reason")
  const semiIdx = trimmed.indexOf(';');
  if (semiIdx > 0) {
    const actor = trimmed.substring(0, semiIdx).trim();
    const reason = trimmed.substring(semiIdx + 1).trim();

    // Exact match on reason
    if (STATUS_DISPOSITION_MAP[reason]) {
      return { disposition: STATUS_DISPOSITION_MAP[reason], actor, reason };
    }

    // Substring matching on reason (case-insensitive)
    const reasonLower = reason.toLowerCase();
    if (reasonLower.includes('not qualified') || reasonLower.includes('not selected')) {
      return { disposition: CandidateDisposition.Rejected, actor, reason };
    }
    if (reasonLower.includes('did not clear')) {
      return { disposition: CandidateDisposition.Rejected, actor, reason };
    }
    if (reasonLower.includes('withdrew') || reasonLower.includes('withdrawn')) {
      return { disposition: CandidateDisposition.Withdrawn, actor, reason };
    }
    const reasonTerminal = classifyTerminalWord(reasonLower);
    if (reasonTerminal) {
      return { disposition: reasonTerminal, actor, reason };
    }
  }

  // 3. Substring matching on full status (case-insensitive)
  const lowerTrimmed = trimmed.toLowerCase();
  if (lowerTrimmed.includes('not qualified') || lowerTrimmed.includes('not selected')) {
    return { disposition: CandidateDisposition.Rejected };
  }
  if (lowerTrimmed.includes('did not clear')) {
    return { disposition: CandidateDisposition.Rejected };
  }
  if (lowerTrimmed.includes('withdrew') || lowerTrimmed.includes('withdrawn')) {
    return { disposition: CandidateDisposition.Withdrawn };
  }
  const terminal = classifyTerminalWord(lowerTrimmed);
  if (terminal) {
    return { disposition: terminal };
  }

  // 4. Onboarding/hire patterns — iCIMS appends region/variant suffixes
  if (lowerTrimmed.startsWith('begin onboarding') ||
      lowerTrimmed.startsWith('onboarding completed') ||
      lowerTrimmed.startsWith('onb ') ||
      lowerTrimmed.startsWith('offer accepted')) {
    return { disposition: CandidateDisposition.Hired };
  }

  return null;
}

/**
 * Classify a lowercased status fragment that names a terminal outcome without
 * using the "not selected"/"withdrew" phrasing handled above. Deliberately
 * narrow: anything it cannot classify stays unknown and is logged.
 *   "offer declined"        -> the candidate declined  -> Withdrawn
 *   "declined by company"   -> the company rejected    -> Rejected
 *   "rejected"              -> the company rejected    -> Rejected
 */
function classifyTerminalWord(lower: string): CandidateDisposition | null {
  const declined = /declin/.test(lower);
  if (declined && /offer/.test(lower) && !/company|employer/.test(lower)) {
    return CandidateDisposition.Withdrawn;
  }
  if (declined && /company|employer/.test(lower)) {
    return CandidateDisposition.Rejected;
  }
  // "reject" alone is a company action; skip it when the status also says
  // "declined" (e.g. "Offer Declined/Rejected") so the decline wins.
  if (!declined && /\breject/.test(lower)) {
    return CandidateDisposition.Rejected;
  }
  return null;
}

/** Map disposition to the correct terminal canonical stage */
function dispositionToCanonicalStage(disp: CandidateDisposition): CanonicalStage {
  switch (disp) {
    case CandidateDisposition.Rejected: return CanonicalStage.REJECTED;
    case CandidateDisposition.Withdrawn: return CanonicalStage.WITHDREW;
    case CandidateDisposition.Hired: return CanonicalStage.HIRED;
    // Transferred and Incomplete don't have canonical stages — keep current
    default: return CanonicalStage.APPLIED;
  }
}

// ===== DATE PARSING =====

/**
 * Parse iCIMS date format: "M/D/YYYY h:mm:ss A" or "M/D/YYYY"
 */
function parseICIMSDate(dateStr: string | null | undefined): Date | null {
  if (!dateStr || typeof dateStr !== 'string' || dateStr.trim() === '') {
    return null;
  }

  try {
    // Try parsing "M/D/YYYY h:mm:ss AM/PM" format
    const fullMatch = dateStr.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})\s+(\d{1,2}):(\d{2}):(\d{2})\s*(AM|PM)?$/i);
    if (fullMatch) {
      let [, month, day, year, hours, minutes, seconds, ampm] = fullMatch;
      let hour = parseInt(hours, 10);
      if (ampm) {
        if (ampm.toUpperCase() === 'PM' && hour !== 12) hour += 12;
        if (ampm.toUpperCase() === 'AM' && hour === 12) hour = 0;
      }
      return new Date(
        parseInt(year, 10),
        parseInt(month, 10) - 1,
        parseInt(day, 10),
        hour,
        parseInt(minutes, 10),
        parseInt(seconds, 10)
      );
    }

    // Try simple date format "M/D/YYYY"
    const simpleMatch = dateStr.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
    if (simpleMatch) {
      const [, month, day, year] = simpleMatch;
      return new Date(
        parseInt(year, 10),
        parseInt(month, 10) - 1,
        parseInt(day, 10)
      );
    }

    // Fallback to Date.parse
    const parsed = new Date(dateStr);
    return isNaN(parsed.getTime()) ? null : parsed;
  } catch {
    return null;
  }
}

// ===== EVENT GENERATION =====

/**
 * Generate synthetic events from all timestamp columns in a row
 */
function generateEventsFromRow(
  row: Record<string, string>,
  candidateId: string,
  reqId: string
): Event[] {
  const events: Event[] = [];
  let eventId = 1;

  // Collect all timestamps with their columns
  const timestamps: { column: string; date: Date; stage: CanonicalStage }[] = [];

  for (const [column, value] of Object.entries(row)) {
    const date = parseICIMSDate(value);
    if (!date) continue;

    // Skip non-stage columns
    if (!column.startsWith('Last ') && !column.startsWith('Date First ')) continue;

    // Find canonical stage
    let stage = CanonicalStage.APPLIED;
    for (const mapping of STAGE_COLUMN_PATTERNS) {
      if (mapping.pattern.test(column)) {
        stage = mapping.stage;
        break;
      }
    }

    timestamps.push({ column, date, stage });
  }

  // Sort by date
  timestamps.sort((a, b) => a.date.getTime() - b.date.getTime());

  // Generate STAGE_CHANGE events
  let previousStage: CanonicalStage | null = null;
  for (const ts of timestamps) {
    if (ts.stage !== previousStage) {
      events.push({
        event_id: `${candidateId}-evt-${eventId++}`,
        candidate_id: candidateId,
        req_id: reqId,
        event_type: EventType.STAGE_CHANGE,
        event_at: ts.date,
        from_stage: previousStage || '',
        to_stage: ts.stage,
        actor_user_id: '',
        metadata_json: JSON.stringify({ derived_from: ts.column })
      });
      previousStage = ts.stage;
    }
  }

  return events;
}

// ===== MAIN PARSER =====

export interface ICIMSParseDiagnostics {
  dispositionSources: { timestamp: number; status: number; bin: number; unknown: number };
  unknownStatuses: Record<string, number>;
  unknownSources: Record<string, number>;
  /** Rows whose terminal disposition had no source date column, keyed by field. */
  missingTerminalTimestamps: Record<string, number>;
}

export interface ICIMSParseResult {
  /** Names found beside the rows, keyed by candidate id; never on a row. */
  candidateNames?: Record<string, string>;
  requisitions: Requisition[];
  candidates: Candidate[];
  events: Event[];
  users: User[];
  warnings: string[];
  diagnostics: ICIMSParseDiagnostics;
  stats: {
    totalRows: number;
    uniqueRequisitions: number;
    uniqueCandidates: number;
    eventsGenerated: number;
    sourcesInferred: Record<string, number>;
  };
}

/**
 * Find the header that carries a field, tolerating the "Job : " prefix and any
 * punctuation/case differences ("Job : Requisition ID", "Requisition ID",
 * "requisition_id"). Detection and row extraction both go through this, so a
 * file can never pass isICIMSFormat and then lose every row to an exact-key
 * lookup that misses.
 */
function resolveHeader(headers: string[], candidates: string[]): string | null {
  const normalized = headers.map(h => ({ header: h, key: normalizeHeaderKey(h) }));
  for (const candidate of candidates) {
    const exact = normalized.find(n => n.key === candidate);
    if (exact) return exact.header;
    const suffixed = normalized.find(n => n.key.endsWith(`_${candidate}`));
    if (suffixed) return suffixed.header;
  }
  return null;
}

/** The column holding the requisition id, or null when the file has none. */
export function resolveReqIdHeader(headers: string[]): string | null {
  return resolveHeader(headers, ['job_requisition_id', 'requisition_id']);
}

/** The column holding the person id, or null when the file has none. */
export function resolvePersonIdHeader(headers: string[]): string | null {
  return resolveHeader(headers, ['person_system_id']);
}

/**
 * Detect if a CSV is in iCIMS single-file format
 */
export function isICIMSFormat(headers: string[]): boolean {
  // Check for characteristic iCIMS columns
  const hasReqId = resolveReqIdHeader(headers) !== null;
  const hasPersonId = resolvePersonIdHeader(headers) !== null;
  const hasResumeSubmissions = headers.some(h => h.startsWith('Last Resume Submissions:'));
  const hasInterviews = headers.some(h => h.startsWith('Last Interview:'));

  return hasReqId && hasPersonId && (hasResumeSubmissions || hasInterviews);
}

// Pre-categorized column info for fast lookup
interface ColumnCategory {
  directSourceColumn: string | null;  // Direct source column (e.g., "Source", "Recruiting Source")
  sourceColumns: string[];      // Columns that indicate source (Last Resume Submissions:X)
  stageColumns: { col: string; stage: CanonicalStage; disposition?: CandidateDisposition }[];
  hiredColumns: string[];
  rejectedColumns: string[];
  withdrawnColumns: string[];
  // Explicit date columns. Every timestamp below is read from one of these and
  // is null when the column is absent — nothing is inferred from a disposition,
  // a hire date, or a neighbouring stage stamp (CLAUDE.md data truth policy).
  firstContactedColumns: string[];
  offerExtendedColumns: string[];
  offerAcceptedColumns: string[];
  offerDeclinedColumns: string[];
  rejectedDateColumns: string[];
  withdrawnDateColumns: string[];
}

// iCIMS-specific offer columns that mean "the offer went to the candidate".
// A blanket /^Last Offer:/ match sweeps in the signed-letter, declined,
// rescinded, background-check and onboarding stamps — none of them is the
// date the offer was extended.
const OFFER_EXTENDED_COLUMN_PATTERN = /^last offer:\s*(offer\s+)?(extended|routed for approval)$/i;
const OFFER_DECLINED_COLUMN_PATTERN = /^last offer:\s*offer declined/i;

/**
 * Pre-categorize columns once for fast lookup during row processing
 */
function categorizeColumns(headers: string[]): ColumnCategory {
  const result: ColumnCategory = {
    directSourceColumn: null,
    sourceColumns: [],
    stageColumns: [],
    hiredColumns: [],
    rejectedColumns: [],
    withdrawnColumns: [],
    firstContactedColumns: [],
    offerExtendedColumns: [],
    offerAcceptedColumns: [],
    offerDeclinedColumns: [],
    rejectedDateColumns: [],
    withdrawnDateColumns: []
  };

  // Create lowercase header map for case-insensitive matching
  const headerLower = new Map<string, string>();
  for (const h of headers) {
    headerLower.set(h.toLowerCase().trim(), h);
  }

  // Find direct source column (check in priority order)
  for (const directCol of DIRECT_SOURCE_COLUMNS) {
    const found = headerLower.get(directCol.toLowerCase());
    if (found) {
      result.directSourceColumn = found;
      console.log(`[iCIMS Parser] Found direct source column: "${found}"`);
      break;
    }
  }

  for (const col of headers) {
    // Source columns (timestamp-based fallback)
    if (col.startsWith(SOURCE_COLUMN_PREFIX)) {
      result.sourceColumns.push(col);
    }

    // Check against stage patterns
    for (const mapping of STAGE_COLUMN_PATTERNS) {
      if (mapping.pattern.test(col)) {
        result.stageColumns.push({ col, stage: mapping.stage, disposition: mapping.disposition });
        break;
      }
    }

    // Terminal state columns
    if (col.startsWith(HIRED_COLUMN_PREFIX)) {
      result.hiredColumns.push(col);
    }
    if (REJECTED_COLUMNS.includes(col)) {
      result.rejectedColumns.push(col);
    }
    if (WITHDRAWN_COLUMNS.includes(col)) {
      result.withdrawnColumns.push(col);
    }

    // Explicit date columns, resolved through the shared alias table so
    // "Rejection Date", "Withdrawn Date", "Last Offer: Received Signed Offer
    // Letter" etc. are recognized exactly as csvParser recognizes them.
    const canonical = normalizeColumnName(col, undefined, 'candidate');
    if (canonical === 'first_contacted_at') result.firstContactedColumns.push(col);
    if (canonical === 'offer_extended_at' || OFFER_EXTENDED_COLUMN_PATTERN.test(col)) result.offerExtendedColumns.push(col);
    if (canonical === 'offer_accepted_at') result.offerAcceptedColumns.push(col);
    if (canonical === 'offer_declined_at' || OFFER_DECLINED_COLUMN_PATTERN.test(col)) result.offerDeclinedColumns.push(col);
    if (canonical === 'rejected_at') result.rejectedDateColumns.push(col);
    if (canonical === 'withdrawn_at') result.withdrawnDateColumns.push(col);
  }

  if (!result.directSourceColumn && result.sourceColumns.length === 0) {
    console.warn('[iCIMS Parser] No source columns found! Sources will default to "Unknown"');
  }

  return result;
}

/**
 * OPTIMIZED: Single-pass row processing
 * Extracts source, stage, and dates in one iteration through relevant columns only
 * Now also extracts ALL stage timestamps for accurate event generation
 */
function processRowOptimized(
  row: Record<string, string>,
  columnCat: ColumnCategory
): {
  source: string;
  appliedAt: Date | null;
  canonicalStage: CanonicalStage;
  disposition: CandidateDisposition;
  dispositionSource: 'timestamp' | 'status' | 'bin' | 'none';
  latestActivityAt: Date | null;
  hireDate: Date | null;
  earliestDate: Date | null;
  stageTimestamps: StageTimestamps;
  statusActor?: string;
  statusReason?: string;
  firstContactedAt: Date | null;
  offerExtendedAt: Date | null;
  offerAcceptedAt: Date | null;
  offerDeclinedAt: Date | null;
  rejectedAt: Date | null;
  withdrawnAt: Date | null;
  /** The candidate declined the offer (from a decline column or a decline status). */
  offerDeclined: boolean;
} {
  let source = 'Unknown';
  let appliedAt: Date | null = null;
  let earliestSourceDate: Date | null = null;

  let latestDate: Date | null = null;
  let canonicalStage = CanonicalStage.APPLIED;
  let disposition = CandidateDisposition.Active;

  let hireDate: Date | null = null;
  let earliestDate: Date | null = null;

  // Explicit-column timestamps. All start null and only ever take a value that
  // was literally present in a source column.
  let firstContactedAt: Date | null = null;
  let offerExtendedAt: Date | null = null;
  let offerAcceptedAt: Date | null = null;
  let offerDeclinedAt: Date | null = null;
  let rejectedAt: Date | null = null;
  let withdrawnAt: Date | null = null;
  let offerDeclined = false;

  /** Keep the earliest date found across a set of columns. */
  const earliestOf = (columns: string[]): Date | null => {
    let found: Date | null = null;
    for (const col of columns) {
      const date = parseICIMSDate(row[col]);
      if (date && (!found || date < found)) found = date;
    }
    return found;
  };

  // Track ALL stage timestamps (not just latest)
  const stageTimestamps: StageTimestamps = {
    interviews: []
  };
  const stageDates: Map<CanonicalStage, { date: Date; column: string }> = new Map();

  // Explicit application-date column (most reliable applied_at), resolved by
  // header alias so "Applied Date" / "Date Applied" work, not only the literal key.
  const applicationHeader = resolveHeader(Object.keys(row), ['application_date', 'applied_date', 'apply_date', 'date_applied', 'applied_at']);
  const applicationDate = applicationHeader ? parseICIMSDate(row[applicationHeader]) : null;
  if (applicationDate) {
    appliedAt = applicationDate;
    earliestDate = applicationDate;
  }

  // FIRST: Check direct source column (most reliable)
  if (columnCat.directSourceColumn) {
    const directSourceValue = row[columnCat.directSourceColumn]?.trim();
    if (directSourceValue) {
      const lowerSource = directSourceValue.toLowerCase();
      // Look up normalized source name; if not in map, check for career site substring, else pass through raw
      if (SOURCE_VALUE_MAP[lowerSource]) {
        source = SOURCE_VALUE_MAP[lowerSource];
      } else if (lowerSource.includes('career site')) {
        source = 'Inbound';
      } else {
        source = directSourceValue; // Raw passthrough — don't corrupt emails/URLs
      }
    }
  }

  // FALLBACK: Process timestamp-based source columns if direct source wasn't found
  if (source === 'Unknown') {
    for (const col of columnCat.sourceColumns) {
      const val = row[col];
      if (!val) continue;
      const date = parseICIMSDate(val);
      if (!date) continue;

      if (!earliestDate || date < earliestDate) earliestDate = date;
      if (!earliestSourceDate || date < earliestSourceDate) {
        earliestSourceDate = date;
        // Only use source timestamp for appliedAt if no explicit Application Date
        if (!appliedAt) appliedAt = date;
        // Do NOT set source from timestamp columns — they indicate date of entry,
        // not how the candidate was sourced. Leave source as 'Unknown'.
      }
    }
  } else {
    // Still process source columns for dates even if we have direct source
    for (const col of columnCat.sourceColumns) {
      const val = row[col];
      if (!val) continue;
      const date = parseICIMSDate(val);
      if (!date) continue;

      if (!earliestDate || date < earliestDate) earliestDate = date;
      if (!earliestSourceDate || date < earliestSourceDate) {
        earliestSourceDate = date;
        // Only use source timestamp for appliedAt if no explicit Application Date
        if (!appliedAt) appliedAt = date;
      }
    }
  }

  // Process stage columns - find latest for current stage AND collect all timestamps
  for (const { col, stage, disposition: disp } of columnCat.stageColumns) {
    const val = row[col];
    if (!val) continue;
    const date = parseICIMSDate(val);
    if (!date) continue;

    if (!earliestDate || date < earliestDate) earliestDate = date;
    if (!latestDate || date > latestDate) {
      latestDate = date;
      canonicalStage = stage;
      if (disp) disposition = disp;
    }

    // A terminal stage column IS the terminal date column ("Interviewed; Not
    // Selected" is when the company rejected). Keep the earliest per outcome.
    if (disp === CandidateDisposition.Rejected && (!rejectedAt || date < rejectedAt)) {
      rejectedAt = date;
    } else if (disp === CandidateDisposition.Withdrawn && (!withdrawnAt || date < withdrawnAt)) {
      withdrawnAt = date;
    }

    // Track this stage timestamp (keep earliest per stage for stage entry time)
    const existing = stageDates.get(stage);
    if (!existing || date < existing.date) {
      stageDates.set(stage, { date, column: col });
    }

    // Add to interviews array for granular tracking
    if (stage !== CanonicalStage.APPLIED && stage !== CanonicalStage.HIRED &&
        stage !== CanonicalStage.REJECTED && stage !== CanonicalStage.WITHDREW) {
      stageTimestamps.interviews!.push({ stage, date, column: col });
    }
  }

  // Populate named stage timestamps from collected data
  const screenDate = stageDates.get(CanonicalStage.SCREEN);
  const hmScreenDate = stageDates.get(CanonicalStage.HM_SCREEN);
  const onsiteDate = stageDates.get(CanonicalStage.ONSITE);
  const finalDate = stageDates.get(CanonicalStage.FINAL);
  const offerDate = stageDates.get(CanonicalStage.OFFER);

  if (screenDate) stageTimestamps.screen_at = screenDate.date;
  if (hmScreenDate) stageTimestamps.hm_screen_at = hmScreenDate.date;
  if (onsiteDate) stageTimestamps.onsite_at = onsiteDate.date;
  if (finalDate) stageTimestamps.final_at = finalDate.date;
  if (offerDate) stageTimestamps.offer_at = offerDate.date;

  // Sort interviews by date
  stageTimestamps.interviews!.sort((a, b) => a.date.getTime() - b.date.getTime());

  // Check for hired (overrides)
  for (const col of columnCat.hiredColumns) {
    const val = row[col];
    if (!val) continue;
    const date = parseICIMSDate(val);
    if (date) {
      disposition = CandidateDisposition.Hired;
      canonicalStage = CanonicalStage.HIRED;
      // Several "Last Hired:" columns exist (Req Closed, Onboarding
      // Completed, ...). The earliest is the hire; later ones are onboarding.
      if (!hireDate || date < hireDate) hireDate = date;
    }
  }

  // Check explicit hire date column (case-insensitive key lookup)
  const hireDateKey = Object.keys(row).find(c => c.toLowerCase().replace(/\s+/g, ' ') === 'hire/rehire date');
  const explicitHireDate = hireDateKey ? parseICIMSDate(row[hireDateKey]) : null;
  if (explicitHireDate) {
    hireDate = explicitHireDate;
    disposition = CandidateDisposition.Hired;
    canonicalStage = CanonicalStage.HIRED;
  }

  // Explicit terminal / offer date columns. Read once, unconditionally: the
  // date is what the source said, the disposition is decided separately.
  firstContactedAt = earliestOf(columnCat.firstContactedColumns);
  offerExtendedAt = earliestOf(columnCat.offerExtendedColumns);
  offerAcceptedAt = earliestOf(columnCat.offerAcceptedColumns);
  offerDeclinedAt = earliestOf(columnCat.offerDeclinedColumns);
  if (offerDeclinedAt) offerDeclined = true;

  const explicitRejectedAt = earliestOf([...columnCat.rejectedDateColumns, ...columnCat.rejectedColumns]);
  if (explicitRejectedAt && (!rejectedAt || explicitRejectedAt < rejectedAt)) rejectedAt = explicitRejectedAt;
  const explicitWithdrawnAt = earliestOf([...columnCat.withdrawnDateColumns, ...columnCat.withdrawnColumns]);
  if (explicitWithdrawnAt && (!withdrawnAt || explicitWithdrawnAt < withdrawnAt)) withdrawnAt = explicitWithdrawnAt;

  // Check for rejected (if not hired)
  if (disposition !== CandidateDisposition.Hired && rejectedAt) {
    disposition = CandidateDisposition.Rejected;
  }

  // Check for withdrawn (if not hired/rejected)
  if (disposition === CandidateDisposition.Active && withdrawnAt) {
    disposition = CandidateDisposition.Withdrawn;
  }

  // Track disposition source
  let dispositionSource: 'timestamp' | 'status' | 'bin' | 'none' = 'none';
  let statusActor: string | undefined;
  let statusReason: string | undefined;

  if (disposition !== CandidateDisposition.Active) {
    dispositionSource = 'timestamp';
  }

  // STATUS/BIN FALLBACK — only fires when timestamps left disposition as Active
  if (disposition === CandidateDisposition.Active) {
    // Check Bin column first (simple, high-confidence)
    const binValue = row['Bin']?.trim();
    if (binValue) {
      const binLower = binValue.toLowerCase();
      if (binLower === 'hired') {
        disposition = CandidateDisposition.Hired;
        canonicalStage = CanonicalStage.HIRED;
        dispositionSource = 'bin';
        // Do NOT fabricate hireDate — data truth policy
      } else if (binLower === 'rejected') {
        disposition = CandidateDisposition.Rejected;
        canonicalStage = CanonicalStage.REJECTED;
        dispositionSource = 'bin';
      } else if (binLower === 'withdrawn') {
        disposition = CandidateDisposition.Withdrawn;
        canonicalStage = CanonicalStage.WITHDREW;
        dispositionSource = 'bin';
      }
    }

    // Check Status column (structured parse)
    if (disposition === CandidateDisposition.Active) {
      const statusValue = row['Status']?.trim();
      const result = inferDispositionFromStatus(statusValue);
      if (result) {
        disposition = result.disposition;
        dispositionSource = 'status';
        statusActor = result.actor;
        statusReason = result.reason;

        // Set terminal canonical stage for known terminal dispositions
        const terminalStage = dispositionToCanonicalStage(result.disposition);
        if (terminalStage !== CanonicalStage.APPLIED) {
          canonicalStage = terminalStage;
        }
        if (result.offerDeclined) offerDeclined = true;
        // Do NOT fabricate timestamps — data truth policy
      }
    }
  }

  return {
    source,
    appliedAt,
    canonicalStage,
    disposition,
    dispositionSource,
    latestActivityAt: latestDate,
    hireDate,
    earliestDate,
    stageTimestamps,
    statusActor,
    statusReason,
    firstContactedAt,
    offerExtendedAt,
    offerAcceptedAt,
    offerDeclinedAt,
    rejectedAt,
    withdrawnAt,
    offerDeclined
  };
}

/**
 * Parse iCIMS single-file export into our normalized data model
 * OPTIMIZED for large files with single-pass processing
 */
export function parseICIMSSingleFile(csvContent: string, options: ICIMSParserOptions = {}): ICIMSParseResult {
  const opts = { ...DEFAULT_OPTIONS, ...options };
  const warnings: string[] = [];
  const sourceCounts: Record<string, number> = {};

  console.log(`[iCIMS Parser] Starting parse with options:`, opts);
  const startTime = Date.now();

  // Parse CSV
  const parseResult = parse<Record<string, string>>(csvContent, {
    header: true,
    skipEmptyLines: true,
    transformHeader: (h) => h.trim()
  });

  console.log(`[iCIMS Parser] CSV parsed in ${Date.now() - startTime}ms, ${parseResult.data.length} rows`);

  if (parseResult.errors.length > 0) {
    warnings.push(`CSV parsing warnings: ${parseResult.errors.length} issues`);
  }

  let rows = parseResult.data;
  const totalRowsInFile = rows.length;

  // Apply row limit
  if (opts.maxRows && rows.length > opts.maxRows) {
    warnings.push(`File has ${rows.length} rows, processing first ${opts.maxRows} only`);
    rows = rows.slice(0, opts.maxRows);
  }

  // Apply sampling for huge files
  if (opts.sampleRate && opts.sampleRate > 1) {
    warnings.push(`Sampling every ${opts.sampleRate}th row`);
    rows = rows.filter((_, i) => i % opts.sampleRate! === 0);
  }

  // Pre-categorize columns for fast lookup
  const headers = parseResult.meta.fields || [];
  const columnCat = categorizeColumns(headers);
  // Same resolver isICIMSFormat used to accept the file — an exact
  // row['Job : Requisition ID'] lookup silently dropped every row of a file
  // whose column is named "Requisition ID".
  const reqIdHeader = resolveReqIdHeader(headers);
  const personIdHeader = resolvePersonIdHeader(headers);
  if (!reqIdHeader) warnings.push('No requisition id column found — every row will be skipped');
  if (!personIdHeader) warnings.push('No person id column found — every row will be skipped');
  console.log(`[iCIMS Parser] Columns categorized: ${columnCat.sourceColumns.length} source, ${columnCat.stageColumns.length} stage`);

  // Maps for deduplication
  const requisitionsMap = new Map<string, Requisition>();
  const candidatesMap = new Map<string, Candidate>();
  const candidateNames: Record<string, string> = {};
  const usersMap = new Map<string, User>();
  const allEvents: Event[] = [];

  // Diagnostics
  const diagnostics: ICIMSParseDiagnostics = {
    dispositionSources: { timestamp: 0, status: 0, bin: 0, unknown: 0 },
    unknownStatuses: {},
    unknownSources: {},
    missingTerminalTimestamps: {}
  };

  let processedRows = 0;
  let skippedNoReqId = 0;
  let skippedNoPersonId = 0;
  const logInterval = Math.max(1000, Math.floor(rows.length / 10));

  for (const row of rows) {
    processedRows++;
    if (processedRows % logInterval === 0) {
      console.log(`[iCIMS Parser] Processed ${processedRows}/${rows.length} rows...`);
    }

    // Extract IDs
    const reqId = reqIdHeader ? row[reqIdHeader]?.trim() : undefined;
    const personId = personIdHeader ? row[personIdHeader]?.trim() : undefined;

    // Counted, not silent: a header the parser cannot resolve used to drop the
    // whole file with no warning anywhere.
    if (!reqId) { skippedNoReqId++; continue; }
    if (!personId) { skippedNoPersonId++; continue; }

    const candidateId = `${reqId}-${personId}`;

    // Single-pass extraction of source, stage, dates
    const extracted = processRowOptimized(row, columnCat);

    // === Extract/Update Requisition ===
    if (!requisitionsMap.has(reqId)) {
      // HM: prefer Full Name, fall back to System ID
      const hmNameRaw = row['Hiring Manager : Full Name: First Last']?.trim();
      const hmSystemId = row['Hiring Manager : System ID']?.trim();
      const hmName = hmNameRaw || (hmSystemId ? `HM-${hmSystemId}` : 'Unknown');
      const hmId = hmSystemId ? `hm-${hmSystemId}` : `hm-${hmName.toLowerCase().replace(/\s+/g, '-')}`;

      // Recruiter: prefer Full Name, fall back to System ID
      const recruiterNameRaw = row['Recruiter : Full Name: First Last']?.trim();
      const recruiterSystemId = row['Recruiter : System ID']?.trim();
      const recruiterName = recruiterNameRaw || (recruiterSystemId ? `Recruiter-${recruiterSystemId}` : 'Unknown');
      const recruiterId = recruiterSystemId ? `rec-${recruiterSystemId}` : `rec-${recruiterName.toLowerCase().replace(/\s+/g, '-')}`;

      // Parse job title and extract function/level
      // Support both "Job : Job Title and Job Code" (candidates report) and "Job Title and Job Code" (req report)
      const jobTitle = row['Job : Job Title and Job Code']?.trim()
        || row['Job Title and Job Code']?.trim()
        || row['Job : Job Title']?.trim()
        || row['Job Title']?.trim()
        || '';
      const { func, level, jobFamily } = parseJobTitle(jobTitle);

      // Determine location type from office location
      // Support both "Job : Office Location" and "Career Portal Locations : Location"
      const officeLocation = row['Job : Office Location']?.trim() || row['Career Portal Locations : Location']?.trim() || '';

      requisitionsMap.set(reqId, {
        req_id: reqId,
        req_title: jobTitle || `Requisition ${reqId}`,
        function: func,
        level: level,
        location_type: inferLocationTypeEnum(officeLocation),
        // The export names no region; never assumed.
        location_region: '',
        location_city: officeLocation || null,
        job_family: jobFamily,
        comp_band_min: null,
        comp_band_max: null,
        hiring_manager_id: hmId,
        recruiter_id: recruiterId,
        business_unit: row['Job : Business Unit']?.trim() || null,
        // The report does not say new or backfill; never assume it.
        headcount_type: null,
        priority: null,
        target_start_date: null,
        candidate_slate_required: false,
        search_firm_used: false,
        // A hire fills one opening, not the req: closed only when the job's
        // own status column says so (a requisition report also supplies it).
        status: reqClosedByHire(row) ? RequisitionStatus.Closed : jobStatusOf(row),
        // STRICT: the earliest candidate stamp is not the req's open date; a
        // supplementary requisition report supplies it, otherwise it stays null.
        opened_at: null,
        // STRICT: a candidate's hire date is not the requisition's close date.
        // Only an explicit req close-date column (from the supplementary
        // requisition report) may fill this in.
        closed_at: null
      });

      // Add HM to users
      if (!usersMap.has(hmId)) {
        usersMap.set(hmId, {
          user_id: hmId,
          name: hmName,
          // The export carries no email; a made-up address matched no one.
          email: null,
          role: UserRole.HiringManager,
          team: row['Job : Department']?.trim() || row['Department/Function']?.trim() || null,
          manager_user_id: null
        });
      }

      // Add Recruiter to users
      if (!usersMap.has(recruiterId)) {
        usersMap.set(recruiterId, {
          user_id: recruiterId,
          name: recruiterName,
          email: null,
          role: UserRole.Recruiter,
          team: 'Talent Acquisition',
          manager_user_id: null
        });
      }
    } else if (reqClosedByHire(row)) {
      // iCIMS's own "Hired: Closed Requisition" status says this hire closed
      // the req; the hire date is still not its close date (closed_at as-is).
      requisitionsMap.get(reqId)!.status = RequisitionStatus.Closed;
    }

    // Track source counts
    sourceCounts[extracted.source] = (sourceCounts[extracted.source] || 0) + 1;

    // Track diagnostics
    switch (extracted.dispositionSource) {
      case 'timestamp': diagnostics.dispositionSources.timestamp++; break;
      case 'status': diagnostics.dispositionSources.status++; break;
      case 'bin': diagnostics.dispositionSources.bin++; break;
      default: diagnostics.dispositionSources.unknown++; break;
    }

    // Track unknown statuses
    if (extracted.dispositionSource === 'none' && row['Status']?.trim()) {
      const statusVal = row['Status'].trim();
      diagnostics.unknownStatuses[statusVal] = (diagnostics.unknownStatuses[statusVal] || 0) + 1;
    }

    // Track unknown sources
    if (extracted.source === 'Unknown') {
      const rawSource = row[columnCat.directSourceColumn || '']?.trim() || '(empty)';
      diagnostics.unknownSources[rawSource] = (diagnostics.unknownSources[rawSource] || 0) + 1;
    }

    // === Extract Candidate ===
    // The name column never lands on the row: it is kept beside the rows for
    // the protected name store, and only when the cell holds a value.
    const fullName = (row['Person : Full Name: First Last'] ?? row['Full Name: First Last'] ?? '').replace(/\s+/g, ' ').trim();
    if (fullName && fullName.length <= 200) candidateNames[candidateId] = fullName;
    candidatesMap.set(candidateId, {
      candidate_id: candidateId,
      req_id: reqId,
      source: extracted.source,
      current_stage: extracted.canonicalStage,
      // STRICT: applied_at only anchors the APPLIED stage; a terminal or later stage without a stamp stays null.
      current_stage_entered_at: extracted.latestActivityAt || (extracted.canonicalStage === CanonicalStage.APPLIED ? extracted.appliedAt : null) || null,
      disposition: extracted.disposition,
      applied_at: extracted.appliedAt || null,
      // STRICT: first contact comes only from an explicit first-contact column.
      // It used to fall back to the earliest screen/interview/offer stamp,
      // which turned a "Received Signed Offer Letter" date into a first touch.
      first_contacted_at: extracted.firstContactedAt,
      hired_at: extracted.disposition === CandidateDisposition.Hired ? extracted.hireDate : null,
      rejected_at: extracted.rejectedAt,
      withdrawn_at: extracted.withdrawnAt,
      // STRICT: offer dates come from the offer columns that name them, never
      // from the hire date or from any "Last Offer:" stamp.
      offer_extended_at: extracted.offerExtendedAt,
      offer_accepted_at: extracted.offerAcceptedAt,
      offer_declined_at: extracted.offerDeclinedAt,
      // Include real stage timestamps from iCIMS
      stage_timestamps: extracted.stageTimestamps,
      // Preserve raw values for enrichment pipeline
      raw_status: row['Status']?.trim() || undefined,
      raw_source: (columnCat.directSourceColumn ? row[columnCat.directSourceColumn]?.trim() : undefined) || undefined,
    });

    // === MISSING_TERMINAL_TIMESTAMP ===
    // A terminal disposition never implies a date. When the source has no
    // matching date column the timestamp stays null and the row is flagged,
    // exactly as csvParser does for the generic CSV path.
    const missingTerminalField =
      extracted.disposition === CandidateDisposition.Hired && !extracted.hireDate ? 'hired_at'
        : extracted.disposition === CandidateDisposition.Rejected && !extracted.rejectedAt ? 'rejected_at'
          : extracted.disposition === CandidateDisposition.Withdrawn && !extracted.withdrawnAt ? 'withdrawn_at'
            : null;
    if (missingTerminalField) {
      diagnostics.missingTerminalTimestamps[missingTerminalField] =
        (diagnostics.missingTerminalTimestamps[missingTerminalField] || 0) + 1;
    }
    if (extracted.offerDeclined && !extracted.offerDeclinedAt) {
      diagnostics.missingTerminalTimestamps['offer_declined_at'] =
        (diagnostics.missingTerminalTimestamps['offer_declined_at'] || 0) + 1;
    }

    // === Generate Events (optional - expensive!) ===
    if (opts.generateEvents) {
      const events = generateEventsFromRow(row, candidateId, reqId);
      // The candidate declining is its own event so accept rate counts it.
      if (extracted.offerDeclinedAt) {
        events.push({
          event_id: `${candidateId}-evt-offer-declined`,
          candidate_id: candidateId,
          req_id: reqId,
          event_type: EventType.OFFER_DECLINED,
          event_at: extracted.offerDeclinedAt,
          from_stage: CanonicalStage.OFFER,
          to_stage: CanonicalStage.WITHDREW,
          actor_user_id: '',
          metadata_json: JSON.stringify({ derived_from: 'offer_declined_at' })
        });
      }
      allEvents.push(...events);
    }
  }

  if (skippedNoReqId > 0) {
    warnings.push(`${skippedNoReqId} rows skipped: no requisition id`);
  }
  if (skippedNoPersonId > 0) {
    warnings.push(`${skippedNoPersonId} rows skipped: no person id`);
  }

  for (const [field, count] of Object.entries(diagnostics.missingTerminalTimestamps)) {
    warnings.push(
      `MISSING_TERMINAL_TIMESTAMP: ${count} row(s) have a terminal disposition with no ${field} value in the source — timestamp kept null (never inferred)`
    );
  }

  const elapsed = Date.now() - startTime;
  console.log(`[iCIMS Parser] Complete in ${elapsed}ms: ${requisitionsMap.size} reqs, ${candidatesMap.size} candidates`);
  console.log(`[iCIMS Parser] Disposition sources:`, diagnostics.dispositionSources);
  if (Object.keys(diagnostics.unknownStatuses).length > 0) {
    console.log(`[iCIMS Parser] Unknown statuses:`, diagnostics.unknownStatuses);
  }

  return {
    requisitions: Array.from(requisitionsMap.values()),
    candidates: Array.from(candidatesMap.values()),
    candidateNames,
    events: allEvents,
    users: Array.from(usersMap.values()),
    warnings,
    diagnostics,
    stats: {
      totalRows: totalRowsInFile,
      uniqueRequisitions: requisitionsMap.size,
      uniqueCandidates: candidatesMap.size,
      eventsGenerated: allEvents.length,
      sourcesInferred: sourceCounts
    }
  };
}

// ===== HELPER FUNCTIONS =====

/**
 * Parse job title to extract function, level, and job family
 */
function parseJobTitle(jobTitle: string): { func: string; level: string; jobFamily: string } {
  // Default values
  let func = 'General';
  let level = 'IC3';
  let jobFamily = 'General';

  const titleLower = jobTitle.toLowerCase();

  // Infer function
  if (titleLower.includes('engineer') || titleLower.includes('developer') || titleLower.includes('software')) {
    func = 'Engineering';
  } else if (titleLower.includes('product manager') || titleLower.includes('product owner')) {
    func = 'Product';
  } else if (titleLower.includes('design') || titleLower.includes('ux')) {
    func = 'Design';
  } else if (titleLower.includes('sales') || titleLower.includes('account')) {
    func = 'Sales';
  } else if (titleLower.includes('marketing')) {
    func = 'Marketing';
  } else if (titleLower.includes('hr') || titleLower.includes('recruiter') || titleLower.includes('talent')) {
    func = 'People';
  } else if (titleLower.includes('finance') || titleLower.includes('accounting')) {
    func = 'Finance';
  } else if (titleLower.includes('legal')) {
    func = 'Legal';
  } else if (titleLower.includes('operations') || titleLower.includes('ops')) {
    func = 'Operations';
  }

  // Infer level
  if (titleLower.includes('intern')) {
    level = 'Intern';
  } else if (titleLower.includes('junior') || titleLower.includes('jr') || titleLower.includes(' i ') || titleLower.endsWith(' 1')) {
    level = 'IC1';
  } else if (titleLower.includes(' ii ') || titleLower.endsWith(' 2')) {
    level = 'IC2';
  } else if (titleLower.includes('senior') || titleLower.includes('sr') || titleLower.includes(' iii ') || titleLower.endsWith(' 3')) {
    level = 'IC4';
  } else if (titleLower.includes('staff') || titleLower.includes('principal')) {
    level = 'IC5';
  } else if (titleLower.includes('director')) {
    level = 'M3';
  } else if (titleLower.includes('vp') || titleLower.includes('vice president')) {
    level = 'M4';
  } else if (titleLower.includes('manager') || titleLower.includes('lead')) {
    level = 'M1';
  }

  // Infer job family (for engineering)
  if (func === 'Engineering') {
    if (titleLower.includes('backend') || titleLower.includes('back-end') || titleLower.includes('server')) {
      jobFamily = 'Backend';
    } else if (titleLower.includes('frontend') || titleLower.includes('front-end') || titleLower.includes('ui')) {
      jobFamily = 'Frontend';
    } else if (titleLower.includes('fullstack') || titleLower.includes('full-stack') || titleLower.includes('full stack')) {
      jobFamily = 'Fullstack';
    } else if (titleLower.includes('mobile') || titleLower.includes('ios') || titleLower.includes('android')) {
      jobFamily = 'Mobile';
    } else if (titleLower.includes('data') || titleLower.includes('ml') || titleLower.includes('machine learning')) {
      jobFamily = 'Data';
    } else if (titleLower.includes('devops') || titleLower.includes('sre') || titleLower.includes('infrastructure')) {
      jobFamily = 'DevOps';
    } else if (titleLower.includes('security')) {
      jobFamily = 'Security';
    } else if (titleLower.includes('qa') || titleLower.includes('test') || titleLower.includes('quality')) {
      jobFamily = 'QA';
    } else {
      jobFamily = 'Backend';  // Default for engineering
    }
  } else {
    jobFamily = func;  // Use function as job family for non-engineering
  }

  return { func, level, jobFamily };
}

/** A dated "Last Hired: …Closed…" status: iCIMS says the hire closed the req. */
function reqClosedByHire(row: Record<string, string>): boolean {
  return Object.keys(row).some(col => /^Last Hired:.*clos/i.test(col) && parseICIMSDate(row[col]) !== null);
}

/** The job's status from its own column ("Job : Status" / "Job : Folder"); Open when the export has none. */
function jobStatusOf(row: Record<string, string>): RequisitionStatus {
  return normalizeStatus(row['Job : Status'] || row['Job : Folder']);
}

/**
 * Infer location type from office location string (returns LocationType enum)
 */
function inferLocationTypeEnum(officeLocation: string): LocationType | null {
  const locationLower = officeLocation.toLowerCase();

  if (locationLower.includes('remote') || locationLower.includes('virtual') || locationLower.includes('work from home')) {
    return LocationType.Remote;
  } else if (locationLower.includes('hybrid')) {
    return LocationType.Hybrid;
  } else if (officeLocation.trim() === '') {
    return null;  // No location given: unsaid, never assumed remote
  }
  return LocationType.Onsite;
}

// inferReqOpenDate and inferHireDate removed - now handled by processRowOptimized

// Exported for testing
export { inferDispositionFromStatus, isOfferDeclineStatus, STATUS_DISPOSITION_MAP };
