// CSV Parsing Service for the Recruiter Productivity Dashboard

import Papa from 'papaparse';
import { DateTime } from 'luxon';
import {
  Requisition,
  Candidate,
  Event,
  User,
  RawRequisition,
  RawCandidate,
  RawEvent,
  RawUser,
  RequisitionStatus,
  LocationType,
  LocationRegion,
  HeadcountType,
  Priority,
  CandidateSource,
  CandidateDisposition,
  EventType,
  UserRole
} from '../types';
import type { ColumnMappingConfig } from '../types/config';
import { normalizeStatus } from './statusNormalization';
import { inferDispositionFromStatus, isICIMSFormat } from './icimsParser';
import { isStageHistoryFile, parseStageHistory } from './csvStageHistory';
import {
  ICIMS_STAGE_COLUMNS,
  COLUMN_ALIASES,
  normalizeColumnName,
  normalizeHeaderKey,
  isEntityCanonical,
  applicationKeyer,
  stripImportNamespace,
  entityHeaderNames,
  exitByCandidate,
} from './icimsCsvShared';

// ===== VALIDATION RESULTS =====

export interface ValidationError {
  row: number;
  field: string;
  message: string;
  value: string;
}

export interface ParseResult<T> {
  data: T[];
  errors: ValidationError[];
  warnings: ValidationError[];
  rowCount: number;
  successCount: number;
  /**
   * Candidate names found beside the rows, keyed by candidate id. Never on a
   * row: they go to the protected name store (candidate-names function) or
   * nowhere. Present only for candidate results.
   */
  names?: Record<string, string>;
}

export interface CsvImportResult {
  requisitions: ParseResult<Requisition>;
  candidates: ParseResult<Candidate>;
  events: ParseResult<Event>;
  users: ParseResult<User>;
  isValid: boolean;
  criticalErrors: string[];
  /** True when candidate CSV has iCIMS timestamp columns but no events CSV was provided.
   *  Signals the provider to run background event synthesis in a Web Worker. */
  pendingEventSynthesis?: boolean;
}

// ===== DATE PARSING =====

function parseDate(value: string | undefined, fieldName: string, row: number): { date: Date | null; error?: ValidationError } {
  if (!value || value.trim() === '') {
    return { date: null };
  }

  const trimmed = value.trim();
  if (/^\d{4}-\d{2}-\d{2}(?:T|$)/.test(trimmed)) {
    const isoDate = DateTime.fromISO(trimmed, { zone: 'UTC' });
    if (isoDate.isValid) return { date: isoDate.toJSDate() };
  }

  // Try various formats
  const formats = [
    'yyyy-MM-dd\'T\'HH:mm:ss.SSSZ',
    'yyyy-MM-dd\'T\'HH:mm:ssZ',
    'yyyy-MM-dd\'T\'HH:mm:ss',
    'yyyy-MM-dd HH:mm:ss',
    'yyyy-MM-dd',
    'MM/dd/yyyy HH:mm:ss',
    'MM/dd/yyyy',
    'M/d/yyyy h:mm:ss a',   // 12-hour AM/PM (e.g. "2/6/2026 12:45:00 PM")
    'M/d/yyyy',
  ];

  for (const fmt of formats) {
    const dt = DateTime.fromFormat(trimmed, fmt, { zone: 'UTC' });
    if (dt.isValid) {
      return { date: dt.toJSDate() };
    }
  }

  // Try ISO parsing as fallback
  const isoDate = DateTime.fromISO(trimmed, { zone: 'UTC' });
  if (isoDate.isValid) {
    return { date: isoDate.toJSDate() };
  }

  return {
    date: null,
    error: {
      row,
      field: fieldName,
      message: `Invalid date format`,
      value: value
    }
  };
}

function parseBoolean(value: string | undefined): boolean {
  if (!value) return false;
  const lower = value.toLowerCase().trim();
  return lower === 'true' || lower === 'yes' || lower === '1';
}

function parseNumber(value: string | undefined): number | null {
  if (!value || value.trim() === '') return null;
  const num = parseFloat(value);
  return isNaN(num) ? null : num;
}

// ===== LOCATION REGION DERIVATION =====

const AMER_COUNTRIES = new Set(['US', 'CA', 'MX', 'BR', 'AR', 'CO', 'CL', 'PE', 'VE', 'EC', 'UY', 'PY', 'BO', 'CR', 'PA', 'DO', 'GT', 'HN', 'SV', 'NI', 'PR', 'TT', 'JM', 'BB']);
const EMEA_COUNTRIES = new Set(['DE', 'GB', 'UK', 'FR', 'NL', 'ES', 'IT', 'IE', 'CH', 'AT', 'BE', 'PL', 'SE', 'NO', 'DK', 'FI', 'PT', 'CZ', 'HU', 'RO', 'BG', 'HR', 'SK', 'SI', 'LT', 'LV', 'EE', 'LU', 'GR', 'AE', 'SA', 'IL', 'ZA', 'EG', 'NG', 'KE', 'GH', 'TZ', 'QA', 'KW', 'BH', 'OM', 'JO', 'LB', 'TR', 'UA', 'RS', 'RU', 'BY']);
const APAC_COUNTRIES = new Set(['IN', 'CN', 'JP', 'KR', 'AU', 'NZ', 'SG', 'HK', 'TW', 'TH', 'MY', 'PH', 'ID', 'VN', 'BD', 'PK', 'LK', 'MM', 'KH', 'LA', 'NP']);

/** Derive LocationRegion from a location string like "US-CA-San Jose" or "DE-BE-Berlin". */
function deriveRegionFromLocation(location: string): LocationRegion | null {
  const cc = location.split('-')[0]?.toUpperCase();
  if (!cc || cc.length !== 2) return null;
  if (AMER_COUNTRIES.has(cc)) return LocationRegion.AMER;
  if (EMEA_COUNTRIES.has(cc)) return LocationRegion.EMEA;
  if (APAC_COUNTRIES.has(cc)) return LocationRegion.APAC;
  // LATAM countries are already covered by AMER_COUNTRIES (Brazil, Argentina, etc.)
  return null;
}

// ===== ENUM VALIDATION =====

function validateEnum<T extends string>(
  value: string | undefined,
  validValues: T[],
  fieldName: string,
  row: number,
  defaultValue?: T
): { value: T | string; warning?: ValidationError } {
  if (!value || value.trim() === '') {
    if (defaultValue) {
      return { value: defaultValue };
    }
    return { value: '' };
  }

  const trimmed = value.trim();
  const found = validValues.find(v => v.toLowerCase() === trimmed.toLowerCase());

  if (found) {
    return { value: found };
  }

  // Return the original value but add a warning
  return {
    value: trimmed,
    warning: {
      row,
      field: fieldName,
      message: `Value "${trimmed}" is not a standard value. Valid values: ${validValues.join(', ')}`,
      value: trimmed
    }
  };
}

// ===== ATS-SPECIFIC STATUS NORMALIZATION =====
// Keyword logic moved to statusNormalization.ts — this is a thin wrapper for backward compat.

function normalizeReqStatus(raw: string): string {
  return normalizeStatus(raw);
}

// COLUMN_ALIASES imported from icimsCsvShared.ts

/** Read-only export of built-in column aliases for the Column Mapping settings UI */
export const BUILT_IN_COLUMN_ALIASES: Readonly<Record<string, readonly string[]>> = COLUMN_ALIASES;

// ===== COLUMN MAPPING PREVIEW (for visual column mapping UI) =====

export interface ColumnMappingPreview {
  mapped: Array<{ rawHeader: string; canonicalField: string; source: 'builtin' | 'custom' }>;
  unmapped: string[];
  allRawHeaders: string[];
}

/**
 * Detect which CSV headers are recognized (mapped) and which are not,
 * using built-in + custom aliases. Does NOT normalize/import — preview only.
 * Also returns the first data row for sample values.
 */
export function detectUnmappedHeaders(
  csvContent: string,
  columnMapping?: ColumnMappingConfig
): { preview: ColumnMappingPreview; sampleRow: Record<string, string> } {
  const parsed = Papa.parse<Record<string, string>>(csvContent, {
    preview: 2, // header + one data row
    header: true,
    skipEmptyLines: true,
  });

  const rawHeaders = parsed.meta.fields || [];
  const sampleRow: Record<string, string> = parsed.data[0] || {};

  // iCIMS and Greenhouse report exports are read by their own parsers, which
  // know every column by its exact header and take no mappings: asking the
  // user to map their columns would only throw the answers away.
  const { isGreenhouseMegaReportFormat } = require('./greenhouseMegaReportParser');
  if (isGreenhouseMegaReportFormat(rawHeaders) || isICIMSFormat(rawHeaders)) {
    return { preview: { mapped: [], unmapped: [], allRawHeaders: rawHeaders }, sampleRow };
  }

  const mapped: ColumnMappingPreview['mapped'] = [];
  const unmapped: string[] = [];

  // Collect all canonical field names from COLUMN_ALIASES keys
  const allCanonicalFields = new Set(Object.keys(COLUMN_ALIASES));

  for (const rawHeader of rawHeaders) {
    const normalized = rawHeader
      .replace(/[^\x20-\x7E]/g, '')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]/g, '_')
      .replace(/_+/g, '_')
      .replace(/^_|_$/g, '');

    // Check custom aliases first
    let found = false;
    if (columnMapping?.customAliases) {
      for (const [canonical, aliases] of Object.entries(columnMapping.customAliases)) {
        if (aliases.some(a => a.toLowerCase().replace(/[^a-z0-9]/g, '_').replace(/_+/g, '_').replace(/^_|_$/g, '') === normalized)) {
          mapped.push({ rawHeader, canonicalField: canonical, source: 'custom' });
          found = true;
          break;
        }
      }
    }

    if (!found) {
      // Check built-in aliases
      for (const [canonical, aliases] of Object.entries(COLUMN_ALIASES)) {
        if (normalized === canonical || aliases.some(a => a.replace(/_+/g, '_') === normalized)) {
          mapped.push({ rawHeader, canonicalField: canonical, source: 'builtin' });
          found = true;
          break;
        }
      }
    }

    // Check if the normalized header IS a canonical field name directly
    if (!found && allCanonicalFields.has(normalized)) {
      mapped.push({ rawHeader, canonicalField: normalized, source: 'builtin' });
      found = true;
    }

    if (!found) {
      unmapped.push(rawHeader);
    }
  }

  return {
    preview: { mapped, unmapped, allRawHeaders: rawHeaders },
    sampleRow,
  };
}

// ICIMS_STAGE_COLUMNS imported from icimsCsvShared.ts

// PII detection keywords for security auditing
const SENSITIVE_PII_KEYWORDS = [
  'ssn', 'social_security', 'dob', 'birth', 'address', 'residential',
  'salary', 'comp_', 'compensation', 'bank', 'routing', 'account_number',
  'passport', 'visa_number', 'phone_number', 'mobile', 'cell'
];

// Source channel mapping for iCIMS
const ICIMS_SOURCE_COLUMNS = [
  { column: 'last_resume_submissions_recruiter', source: 'Recruiter' },
  { column: 'last_resume_submissions_external_portal', source: 'External Portal' },
  { column: 'last_resume_submissions_internal_portal', source: 'Internal' },
  { column: 'last_resume_submissions_employee_referral', source: 'Referral' },
  { column: 'last_resume_submissions_indeed_apply', source: 'Indeed' },
  { column: 'last_resume_submissions_linkedin', source: 'LinkedIn' },
  { column: 'last_resume_submissions_vendor_portal', source: 'Agency' },
];

/**
 * Scan iCIMS-style "last resume submission" columns for the earliest submission
 * timestamp and derive the source channel from it. Pure function — no mutation,
 * no fuzzy matching outside fuzzyGet (which is itself pure over the input row).
 *
 * Returns null appliedDate when no iCIMS source columns have parseable dates;
 * callers fall back to the explicit `applied_at` column in that case.
 *
 * Also returns warnings for every iCIMS source column whose value exists but
 * cannot be parsed as a date. These are attributed to `applied_at` — that's
 * the candidate-owned field the source columns are inferring — so they
 * bucket-route to candidates.warnings and surface bad source timestamps to
 * the user instead of silently discarding them.
 */
function extractSourceAttribution(
  raw: any,
  rowNum: number
): { appliedDate: Date | null; detectedSource: CandidateSource; warnings: ValidationError[] } {
  const warnings: ValidationError[] = [];
  let appliedDate: Date | null = null;
  let detectedSource: CandidateSource = CandidateSource.Other;
  for (const srcCol of ICIMS_SOURCE_COLUMNS) {
    const colValue = fuzzyGet(raw, srcCol.column);
    if (!colValue) continue;
    const srcDateRes = parseDate(colValue, srcCol.column, rowNum);
    if (srcDateRes.error) {
      warnings.push({
        row: rowNum,
        field: 'applied_at',
        message: `Invalid date in source column "${srcCol.column}" (value "${colValue}") — ignored for applied_at inference`,
        value: colValue,
      });
      continue;
    }
    const srcDate = srcDateRes.date;
    if (!srcDate) continue;
    if (appliedDate && srcDate >= appliedDate) continue;
    appliedDate = srcDate;
    // Map source label to canonical enum. Unknown labels bucket as Inbound.
    switch (srcCol.source) {
      case 'Recruiter': detectedSource = CandidateSource.Sourced; break;
      case 'Referral': detectedSource = CandidateSource.Referral; break;
      case 'Internal': detectedSource = CandidateSource.Internal; break;
      case 'LinkedIn': detectedSource = CandidateSource.Sourced; break;
      case 'Indeed': detectedSource = CandidateSource.Inbound; break;
      case 'Agency': detectedSource = CandidateSource.Agency; break;
      default: detectedSource = CandidateSource.Inbound;
    }
  }
  return { appliedDate, detectedSource, warnings };
}

// normalizeColumnName imported from icimsCsvShared.ts

/**
 * Helper to find a value in a raw row object, checking prefixes and suffixed versions (e.g. req_id, req_id_1)
 */
function fuzzyGet(raw: any, key: string): string | undefined {
  if (raw[key] && raw[key].trim()) return raw[key].trim();

  // Check common suffixes (Papaparse appends _1, _2 etc for duplicates)
  for (let i = 1; i <= 10; i++) {
    const suffixed = `${key}_${i}`;
    if (raw[suffixed] && raw[suffixed].trim()) return raw[suffixed].trim();
  }

  return undefined;
}

function headersOf(csv: string): string[] {
  return Papa.parse(csv, { preview: 1, header: true }).meta.fields || [];
}

/** The company's own req number, when the file carries one beside the job id. */
function reqNumberField(value: string | undefined): Pick<Requisition, 'req_number'> {
  const n = value?.trim();
  return n ? { req_number: n } : {};
}

/** A req's openings still to fill, when the file says: raw_data.open_openings, read by the runway. */
function openOpeningsField(value: string | undefined): Pick<Requisition, 'raw_data'> {
  const n = value === undefined || value.trim() === '' ? NaN : Number(value.trim());
  return Number.isInteger(n) && n >= 0 ? { raw_data: { open_openings: n } } : {};
}

// ===== CSV COLUMN VALIDATION =====

// Reduced required columns - only truly essential fields
// Per RESILIENT_IMPORT plan: missing columns are WARNINGS, not blockers
// We'll synthesize IDs when not found
const REQUISITION_REQUIRED_COLS: string[] = []; // No hard requirements - we can synthesize
const CANDIDATE_REQUIRED_COLS: string[] = []; // No hard requirements - we can synthesize
const EVENT_REQUIRED_COLS: string[] = []; // No hard requirements
const USER_REQUIRED_COLS: string[] = []; // No hard requirements

function validateColumns(headers: string[], requiredCols: string[], entityType: string): string[] {
  // Per RESILIENT_IMPORT: Return warnings, not blocking errors
  // The import will proceed with ID synthesis
  const missing = requiredCols.filter(col => !headers.includes(col));
  if (missing.length > 0) {
    // Log for debugging but don't block
    console.log(`[CSV Parser] ${entityType}: Missing ideal columns (will synthesize): ${missing.join(', ')}`);
  }
  return []; // Never block - always return empty errors
}

/**
 * Generate a synthetic ID from available data
 */
function synthesizeReqId(raw: any, index: number): string {
  // Try multiple strategies to create a unique, deterministic ID
  const title = raw.req_title?.trim() || raw.job_title?.trim() || raw.title?.trim() || '';

  if (title) {
    // Use title + index for uniqueness
    const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, '_').slice(0, 30);
    return `synth_req_${slug}_${index}`;
  }

  // Last resort: row-based ID
  return `synth_req_row_${index}`;
}

/**
 * Generate a synthetic candidate ID from available data
 */
function synthesizeCandidateId(reqId: string, index: number): string {
  // Deterministic per import, never derived from a name: an id travels into
  // events, caches, exports and audit rows, so it must carry no person.
  const reqPart = (reqId || '').trim().replace(/[^A-Za-z0-9._-]+/g, '_').slice(0, 60);
  return reqPart ? `synth_cand_${reqPart}_row_${index}` : `synth_cand_row_${index}`;
}

/**
 * An id column that actually holds a person (an email, or a name with a
 * space) is treated as absent: the row gets a synthetic id and a warning.
 */
/** Shown when an application export has no id column to key its rows by. */
export const MISSING_APPLICATION_ID_MESSAGE =
  'This file has a row per application (it has application dates and stages) but no ID column, so no candidates could be imported. ' +
  'Add the application ID to the export and import it again: in Greenhouse, Application ID (and Job ID); in iCIMS, Person : System ID; ' +
  'in Lever, Opportunity ID; in any other ATS, a column named Application ID.';

/** The name column, if the source has one and the cell is not empty. */
function candidateNameOf(raw: any): string | null {
  const name = (fuzzyGet(raw, 'candidate_name') ?? '').replace(/\s+/g, ' ').trim();
  return name && name.length <= 200 ? name : null;
}

// ===== PARSE REQUISITIONS =====

export function parseRequisitions(csvContent: string, customMappings?: ColumnMappingConfig): ParseResult<Requisition> {
  const names = entityHeaderNames(Papa.parse(csvContent, { preview: 1, header: true }).meta.fields || [], 'requisition', customMappings);
  const result = Papa.parse<RawRequisition>(csvContent, {
    header: true,
    skipEmptyLines: true,
    transformHeader: (h: string, i: number) => names[i] ?? normalizeColumnName(h, customMappings, 'requisition')
  });

  const errors: ValidationError[] = [];
  const warnings: ValidationError[] = [];
  const requisitions: Requisition[] = [];

  // Validate columns
  if (result.meta.fields) {
    const colErrors = validateColumns(result.meta.fields, REQUISITION_REQUIRED_COLS, 'Requisitions');
    if (colErrors.length > 0) {
      return {
        data: [],
        errors: [{ row: 0, field: 'columns', message: colErrors[0], value: '' }],
        warnings: [],
        rowCount: result.data.length,
        successCount: 0
      };
    }
  }

  const seenIds = new Set<string>();

  result.data.forEach((raw, index) => {
    const row = index + 2; // +2 for header and 1-based indexing

    // Get or synthesize ID (RESILIENT: never block on missing ID)
    let reqId = raw.req_id?.trim() || '';
    if (!reqId) {
      reqId = synthesizeReqId(raw, index);
      warnings.push({ row, field: 'req_id', message: `ID synthesized: ${reqId}`, value: reqId });
    }

    // Skip duplicate IDs (keep-first), consistent with parseUniversalCsv
    if (seenIds.has(reqId)) {
      warnings.push({ row, field: 'req_id', message: `Duplicate requisition skipped: ${reqId}`, value: reqId });
      return; // skip this row
    }
    seenIds.add(reqId);

    // Parse dates (RESILIENT: missing dates are warnings, not errors)
    const openedAtResult = parseDate(raw.opened_at, 'opened_at', row);
    if (openedAtResult.error) {
      warnings.push(openedAtResult.error); // Warning, not error
    }
    // opened_at is no longer required - we'll use null if missing

    const closedAtResult = parseDate(raw.closed_at, 'closed_at', row);
    if (closedAtResult.error) {
      warnings.push(closedAtResult.error);
    }

    const targetStartDateResult = parseDate((raw as any).target_start_date, 'target_start_date', row);
    if (targetStartDateResult.error) {
      warnings.push(targetStartDateResult.error);
    }

    // Parse enums — normalize ATS-specific status values before enum validation
    const rawStatusValue = (raw.status || '').trim();
    const normalizedStatus = normalizeReqStatus(rawStatusValue);
    const statusResult = validateEnum(normalizedStatus, Object.values(RequisitionStatus), 'status', row);
    if (statusResult.warning) warnings.push(statusResult.warning);

    const locationTypeResult = validateEnum(raw.location_type, Object.values(LocationType), 'location_type', row);
    if (locationTypeResult.warning) warnings.push(locationTypeResult.warning);

    const regionResult = validateEnum(raw.location_region, Object.values(LocationRegion), 'location_region', row);
    if (regionResult.warning) warnings.push(regionResult.warning);

    // No default: a file that does not say new or backfill stays unsaid
    // (it was silently "New"), as in parseReqFromRow.
    if (!raw.headcount_type?.trim()) warnings.push({ row, field: 'policy.missing_headcount_type', message: 'Headcount type missing from source — stored as null (was silently defaulted to "New")', value: '' });
    const headcountResult = validateEnum(raw.headcount_type, Object.values(HeadcountType), 'headcount_type', row);
    if (headcountResult.warning) warnings.push(headcountResult.warning);

    const priorityResult = validateEnum(raw.priority, Object.values(Priority), 'priority', row);
    if (priorityResult.warning) warnings.push(priorityResult.warning);

    requisitions.push({
      req_id: reqId,
      req_title: raw.req_title?.trim() || '',
      function: raw.function?.trim() || '',
      job_family: raw.job_family?.trim() || '',
      level: raw.level?.trim() || '',
      // A blank location stays unsaid (shown as —), never Remote / AMER.
      location_type: (locationTypeResult.value || null) as LocationType | null,
      location_region: regionResult.value as LocationRegion,
      location_city: raw.location_city?.trim() || null,
      comp_band_min: parseNumber(raw.comp_band_min),
      comp_band_max: parseNumber(raw.comp_band_max),
      opened_at: openedAtResult.date,
      closed_at: closedAtResult.date,
      status: statusResult.value as RequisitionStatus,
      raw_status: rawStatusValue || undefined,
      hiring_manager_id: raw.hiring_manager_id?.trim() || '',
      recruiter_id: raw.recruiter_id?.trim() || '',
      business_unit: raw.business_unit?.trim() || null,
      headcount_type: (headcountResult.value || null) as HeadcountType | null,
      priority: priorityResult.value as Priority || null,
      target_start_date: targetStartDateResult.date,
      candidate_slate_required: parseBoolean(raw.candidate_slate_required),
      search_firm_used: parseBoolean(raw.search_firm_used),
      ...openOpeningsField((raw as any).open_openings),
      ...reqNumberField((raw as any).req_number)
    });
  });

  return {
    data: requisitions,
    errors,
    warnings,
    rowCount: result.data.length,
    successCount: requisitions.length
  };
}

// ===== PARSE CANDIDATES =====

export function parseCandidates(csvContent: string, customMappings?: ColumnMappingConfig): ParseResult<Candidate> {
  const names = entityHeaderNames(Papa.parse(csvContent, { preview: 1, header: true }).meta.fields || [], 'candidate', customMappings);
  const result = Papa.parse<RawCandidate>(csvContent, {
    header: true,
    skipEmptyLines: true,
    transformHeader: (h: string, i: number) => names[i] ?? normalizeColumnName(h, customMappings, 'candidate')
  });
  return parseCandidatesFromRows(result.data, result.meta.fields || []);
}

/** Internal: extract Candidate objects from pre-parsed rows. Used by both parseCandidates and importCsvData. */
function parseCandidatesFromRows(rows: RawCandidate[], fields: string[]): ParseResult<Candidate> {
  const errors: ValidationError[] = [];
  const warnings: ValidationError[] = [];
  const candidates: Candidate[] = [];
  const names: Record<string, string> = {};

  if (fields.length > 0) {
    const colErrors = validateColumns(fields, CANDIDATE_REQUIRED_COLS, 'Candidates');
    if (colErrors.length > 0) {
      return {
        data: [],
        errors: [{ row: 0, field: 'columns', message: colErrors[0], value: '' }],
        warnings: [],
        rowCount: rows.length,
        successCount: 0
      };
    }
  }

  const seenIds = new Set<string>();
  const keyOf = applicationKeyer(rows as unknown as Record<string, string>[]);

  rows.forEach((raw, index) => {
    const row = index + 2;

    // Resolve candidate_id. Missing IDs are synthesized (matches the universal
    // parser's policy — rejecting silently loses data). Duplicates still reject;
    // two rows for the same application is a real error.
    const reqId = raw.req_id?.trim() || '';
    const rawCandidateId = keyOf(raw as unknown as Record<string, string>);
    let candidateId: string;
    if (!rawCandidateId) {
      candidateId = synthesizeCandidateId(reqId, index);
      warnings.push({
        row,
        field: 'policy.missing_candidate_id',
        message: raw.candidate_id?.trim()
          ? `Candidate ID looks like a person, not an id — synthesized "${candidateId}" from req_id + row index instead. Deterministic per-import, not stable across imports.`
          : `Candidate ID missing from source — synthesized "${candidateId}" from req_id + row index. Deterministic per-import, not stable across imports.`,
        value: '',
      });
    } else {
      candidateId = rawCandidateId;
    }
    if (seenIds.has(candidateId)) {
      if (rawCandidateId) {
        errors.push({ row, field: 'candidate_id', message: 'Duplicate ID', value: candidateId });
        return;
      }
      // Two people with the same name on one req: keep both.
      candidateId = `${candidateId}_r${row}`;
      warnings.push({ row, field: 'policy.missing_candidate_id', message: `Synthesized ID collided with an earlier row; using "${candidateId}".`, value: '' });
    }
    seenIds.add(candidateId);

    // Build the candidate via the shared helper. This is the same path the
    // universal parser uses — collapses the two-parser divergence flagged by
    // the W1 audit. parseCandidateFromRow uses fuzzyGet internally, which
    // falls back to direct key lookup for the standalone-CSV shape.
    const { candidate, name, warnings: candWarnings } = parseCandidateFromRow(raw, row, reqId, candidateId);
    candidates.push(candidate);
    if (name) names[candidateId] = name;
    warnings.push(...candWarnings);
  });

  return {
    data: candidates,
    names,
    errors,
    warnings,
    rowCount: rows.length,
    successCount: candidates.length,
  };
}

// ===== PARSE EVENTS =====

export function parseEvents(csvContent: string, customMappings?: ColumnMappingConfig): ParseResult<Event> {
  const result = Papa.parse<RawEvent>(csvContent, {
    header: true,
    skipEmptyLines: true,
    transformHeader: (h: string) => normalizeColumnName(h, customMappings, 'event')
  });

  const errors: ValidationError[] = [];
  const warnings: ValidationError[] = [];
  const events: Event[] = [];

  if (result.meta.fields) {
    const colErrors = validateColumns(result.meta.fields, EVENT_REQUIRED_COLS, 'Events');
    if (colErrors.length > 0) {
      return {
        data: [],
        errors: [{ row: 0, field: 'columns', message: colErrors[0], value: '' }],
        warnings: [],
        rowCount: result.data.length,
        successCount: 0
      };
    }
  }

  const seenIds = new Set<string>();

  result.data.forEach((raw, index) => {
    const row = index + 2;

    if (!raw.event_id || raw.event_id.trim() === '') {
      errors.push({ row, field: 'event_id', message: 'Missing required field', value: '' });
      return;
    }
    if (seenIds.has(raw.event_id)) {
      errors.push({ row, field: 'event_id', message: 'Duplicate ID', value: raw.event_id });
      return;
    }
    seenIds.add(raw.event_id);

    const eventAtResult = parseDate(raw.event_at, 'event_at', row);
    if (eventAtResult.error) {
      errors.push(eventAtResult.error);
      return;
    }
    if (!eventAtResult.date) {
      errors.push({ row, field: 'event_at', message: 'Required date field is empty', value: '' });
      return;
    }

    const eventTypeResult = validateEnum(raw.event_type, Object.values(EventType), 'event_type', row);
    if (eventTypeResult.warning) warnings.push(eventTypeResult.warning);

    events.push({
      event_id: raw.event_id.trim(),
      candidate_id: raw.candidate_id?.trim() || '',
      req_id: raw.req_id?.trim() || '',
      event_type: eventTypeResult.value as EventType,
      from_stage: raw.from_stage?.trim() || null,
      to_stage: raw.to_stage?.trim() || null,
      actor_user_id: raw.actor_user_id?.trim() || '',
      event_at: eventAtResult.date,
      metadata_json: raw.metadata_json || null
    });
  });

  return {
    data: events,
    errors,
    warnings,
    rowCount: result.data.length,
    successCount: events.length
  };
}

// ===== PARSE USERS =====

/**
 * A users file's account columns, when it has them: "Disabled" (deactivated,
 * terminated) marks a departed user, as the Greenhouse sync does; the created
 * date bounds which outcomes a recruiter can be credited with. Absent, both
 * stay unset (enrichment then reads activity, and credit has no bound).
 */
function userAccountFields(raw: Record<string, string | undefined>, row: number): Pick<User, 'recruiter_status' | 'ats_created_at'> {
  const out: Pick<User, 'recruiter_status' | 'ats_created_at'> = {};
  const status = raw.recruiter_status?.trim().toLowerCase();
  if (status) {
    if (/disabled|deactivat|terminat|inactive|departed|deleted/.test(status)) out.recruiter_status = 'disabled';
    else if (/active|enabled/.test(status)) out.recruiter_status = 'active';
  }
  const created = parseDate(raw.ats_created_at, 'ats_created_at', row).date;
  if (created) out.ats_created_at = created;
  return out;
}

export function parseUsers(csvContent: string, customMappings?: ColumnMappingConfig): ParseResult<User> {
  const result = Papa.parse<RawUser>(csvContent, {
    header: true,
    skipEmptyLines: true,
    transformHeader: (h: string) => normalizeColumnName(h, customMappings, 'user')
  });

  const errors: ValidationError[] = [];
  const warnings: ValidationError[] = [];
  const users: User[] = [];

  if (result.meta.fields) {
    const colErrors = validateColumns(result.meta.fields, USER_REQUIRED_COLS, 'Users');
    if (colErrors.length > 0) {
      return {
        data: [],
        errors: [{ row: 0, field: 'columns', message: colErrors[0], value: '' }],
        warnings: [],
        rowCount: result.data.length,
        successCount: 0
      };
    }
  }

  const seenIds = new Set<string>();

  result.data.forEach((raw, index) => {
    const row = index + 2;

    // People in the other files are usually named, not numbered: a users
    // file with no id column is keyed by the name, as they are.
    if (!raw.user_id?.trim() && raw.name?.trim()) raw.user_id = raw.name.trim();
    if (!raw.user_id || raw.user_id.trim() === '') {
      errors.push({ row, field: 'user_id', message: 'Missing required field', value: '' });
      return;
    }
    if (seenIds.has(raw.user_id)) {
      errors.push({ row, field: 'user_id', message: 'Duplicate ID', value: raw.user_id });
      return;
    }
    seenIds.add(raw.user_id);

    // Fallback: in users CSVs, "Job Title" normalizes to req_title (since it's an alias for req_title).
    // Use it as a role fallback when no explicit role column exists.
    const rawRole = raw.role || (raw as any).req_title || '';
    const roleResult = validateEnum(rawRole, Object.values(UserRole), 'role', row);
    if (roleResult.warning) warnings.push(roleResult.warning);

    users.push({
      user_id: raw.user_id.trim(),
      name: raw.name?.trim() || '',
      role: roleResult.value as UserRole,
      team: raw.team?.trim() || null,
      manager_user_id: raw.manager_user_id?.trim() || null,
      // A users file's "Email" header resolves to candidate_email (the shared alias).
      email: (raw.email ?? (raw as { candidate_email?: string }).candidate_email)?.trim() || null,
      ...userAccountFields(raw as unknown as Record<string, string | undefined>, row),
    });
  });

  return {
    data: users,
    errors,
    warnings,
    rowCount: result.data.length,
    successCount: users.length
  };
}

// ===== FULL CSV IMPORT =====

// ===== UNIVERSAL CSV PARSING =====

// ===== USER SYNTHESIS (shared by parseUniversalCsv) =====

const FIRST_NAMES = [
  'Sarah', 'Marcus', 'Emily', 'James', 'Priya', 'David', 'Lisa', 'Alex',
  'Michael', 'Jennifer', 'Robert', 'Amanda', 'Chris', 'Patricia', 'Daniel',
  'Michelle', 'Kevin', 'Rachel', 'Thomas', 'Nicole', 'Andrew', 'Stephanie',
  'Brandon', 'Nina', 'Ryan', 'Jessica', 'Tyler', 'Ashley', 'Justin', 'Lauren',
];
const LAST_NAMES = [
  'Chen', 'Rodriguez', 'Watson', 'Park', 'Sharma', 'Kim', 'Thompson', 'Rivera',
  'Chang', 'Lee', 'Wilson', 'Foster', 'Martinez', 'Brown', 'Taylor', 'Anderson',
  'Patel', 'Garcia', 'Davis', 'Miller', 'White', 'Moore', 'Johnson', 'Williams',
  'Jones', 'Smith', 'Clark', 'Lewis', 'Young', 'Hall',
];

/** Deterministic first+last name from any string id. Same id → same name. */
function generateRealisticName(id: string): string {
  let hash = 0;
  for (let i = 0; i < id.length; i++) {
    hash = ((hash << 5) - hash) + id.charCodeAt(i);
    hash = hash & hash;
  }
  hash = Math.abs(hash);
  const firstName = FIRST_NAMES[hash % FIRST_NAMES.length];
  const lastName = LAST_NAMES[(hash >> 8) % LAST_NAMES.length];
  return `${firstName} ${lastName}`;
}

/** Format an id-like string into a display-friendly name. */
function formatDisplayName(value: string): string {
  // If it already looks like a proper name (has space, mixed case), keep it.
  if (value.includes(' ') && value !== value.toLowerCase() && value !== value.toUpperCase()) {
    return value;
  }
  // Generate a realistic name from snake_case or all-lowercase ids.
  if (value.includes('_') || value === value.toLowerCase()) {
    return generateRealisticName(value);
  }
  return value;
}

/**
 * Get or create a user keyed by its sanitized name. Mutates usersMap.
 * Returns the user's id (empty string if name is blank).
 */
function getOrCreateUser(
  usersMap: Map<string, User>,
  name: string | undefined | null,
  role: UserRole
): string {
  if (!name || name.trim() === '') return '';
  const userId = name.toLowerCase().replace(/[^a-z0-9]/g, '_');
  if (!usersMap.has(userId)) {
    usersMap.set(userId, {
      user_id: userId,
      name: formatDisplayName(name.trim()),
      role,
      team: null,
      manager_user_id: null,
      email: null,
    });
  }
  return userId;
}

/**
 * Parse a single raw CSV row into a Requisition plus the warnings the row
 * produced. Mutates `usersMap` to ensure recruiter and hiring-manager users
 * are registered. Caller owns dedup by req_id and decides whether to skip.
 */
function parseReqFromRow(
  raw: any,
  rowNum: number,
  reqId: string,
  usersMap: Map<string, User>
): { req: Requisition; warnings: ValidationError[] } {
  const warnings: ValidationError[] = [];

  const openedAtResult = parseDate(fuzzyGet(raw, 'opened_at'), 'opened_at', rowNum);

  const recruiterId = getOrCreateUser(
    usersMap,
    fuzzyGet(raw, 'recruiter_id') || fuzzyGet(raw, 'recruiter'),
    UserRole.Recruiter
  );
  const hmId = getOrCreateUser(
    usersMap,
    fuzzyGet(raw, 'hiring_manager_id') || fuzzyGet(raw, 'hiring_manager') || fuzzyGet(raw, 'manager'),
    UserRole.HiringManager
  );

  // Req status: a value that is not a requisition status is normalized with
  // the shared ATS keyword mapping ("Filled" -> Closed) and flagged. On a
  // single-file import the column can be a candidate stage ("Phone Screen"),
  // which normalizes to Open — never silently, always with the warning.
  const rawStatus = fuzzyGet(raw, 'status');
  const statusEnumRes = validateEnum(rawStatus, Object.values(RequisitionStatus), 'status', rowNum, RequisitionStatus.Open);
  let reqStatus = statusEnumRes.value as RequisitionStatus;
  if (rawStatus && statusEnumRes.warning) {
    reqStatus = normalizeReqStatus(rawStatus) as RequisitionStatus;
    warnings.push({
      row: rowNum,
      field: 'policy.unrecognized_req_status',
      message: `Requisition status "${rawStatus}" is not a requisition status — normalized to "${reqStatus}" (a candidate stage column may be feeding req status)`,
      value: rawStatus,
    });
  }
  const locTypeRes = validateEnum(fuzzyGet(raw, 'location_type'), Object.values(LocationType), 'location_type', rowNum);
  const regionRes = validateEnum(fuzzyGet(raw, 'location_region'), Object.values(LocationRegion), 'location_region', rowNum);

  // STRICT data truth: do not fabricate metadata. Emit policy warning for each missing field.
  const rawTitle = fuzzyGet(raw, 'req_title');
  const rawFunction = fuzzyGet(raw, 'function');
  const rawJobFamily = fuzzyGet(raw, 'job_family');
  const rawLevel = fuzzyGet(raw, 'level');
  const rawHeadcountType = fuzzyGet(raw, 'headcount_type');
  const rawPriority = fuzzyGet(raw, 'priority');

  if (!rawFunction) warnings.push({ row: rowNum, field: 'policy.missing_function', message: 'Function missing from source — stored as null (was silently defaulted to "Other")', value: '' });
  if (!rawJobFamily) warnings.push({ row: rowNum, field: 'policy.missing_job_family', message: 'Job family missing from source — stored as null (was silently defaulted to "General")', value: '' });
  if (!rawLevel) warnings.push({ row: rowNum, field: 'policy.missing_level', message: 'Level missing from source — stored as null (was silently defaulted to "IC")', value: '' });
  if (!rawHeadcountType) warnings.push({ row: rowNum, field: 'policy.missing_headcount_type', message: 'Headcount type missing from source — stored as null (was silently defaulted to "New")', value: '' });
  if (!rawPriority) warnings.push({ row: rowNum, field: 'policy.missing_priority', message: 'Priority missing from source — stored as null (was silently defaulted to "P2")', value: '' });

  let headcountType: HeadcountType | null = null;
  if (rawHeadcountType) {
    const htRes = validateEnum(rawHeadcountType, Object.values(HeadcountType), 'headcount_type', rowNum, HeadcountType.New);
    headcountType = htRes.value as HeadcountType;
  }

  let priority: Priority | null = null;
  if (rawPriority) {
    const prRes = validateEnum(rawPriority, Object.values(Priority), 'priority', rowNum, Priority.P2);
    priority = prRes.value as Priority;
  }

  const req: Requisition = {
    req_id: reqId,
    // req_title is display identity — keep fallback but warn.
    req_title: rawTitle || 'Untitled Requisition',
    function: rawFunction || null,
    job_family: rawJobFamily || null,
    level: rawLevel || null,
    location_type: (locTypeRes.value || null) as LocationType | null,
    location_region: regionRes.value as LocationRegion,
    location_city: fuzzyGet(raw, 'location_city') || null,
    comp_band_min: parseNumber(fuzzyGet(raw, 'comp_band_min')),
    comp_band_max: parseNumber(fuzzyGet(raw, 'comp_band_max')),
    opened_at: openedAtResult.date || null, // STRICT: null if missing, never fabricate
    closed_at: parseDate(fuzzyGet(raw, 'closed_at'), 'closed_at', rowNum).date,
    status: reqStatus,
    hiring_manager_id: hmId,
    recruiter_id: recruiterId,
    business_unit: fuzzyGet(raw, 'business_unit') || null,
    headcount_type: headcountType,
    priority,
    target_start_date: parseDate(fuzzyGet(raw, 'target_start_date'), 'target_start_date', rowNum).date,
    candidate_slate_required: false,
    search_firm_used: false,
    ...openOpeningsField(fuzzyGet(raw, 'open_openings')),
    ...reqNumberField(fuzzyGet(raw, 'req_number')),
  };

  if (!rawTitle) warnings.push({ row: rowNum, field: 'policy.missing_req_title', message: 'Req title missing from source — using "Untitled Requisition" placeholder for display; still flagged for data completeness', value: '' });

  return { req, warnings };
}

/**
 * Stage values the ATS status map reads as terminal but which name a position
 * in the pipeline, not an outcome. "Offer Accepted" is the OFFER stage and
 * "Closed Requisition" describes the req, not the person — a file whose stage
 * column used either label had those live candidates imported as hires.
 */
const NON_TERMINAL_STAGE_PREFIXES = ['offer accepted', 'closed requisition'];

/** Dispositions a stage can imply: the terminal canonical stages, nothing else. */
const TERMINAL_STAGE_DISPOSITIONS = new Set<CandidateDisposition>([
  CandidateDisposition.Hired,      // HIRED
  CandidateDisposition.Rejected,   // REJECTED
  CandidateDisposition.Withdrawn,  // WITHDREW
]);

/**
 * The disposition a CURRENT-STAGE value implies, used only when the file
 * carries no usable disposition or status column. A stage carries an outcome
 * only when it names a terminal canonical stage (HIRED / REJECTED / WITHDREW);
 * every other stage — an offer, an onsite, a screen — leaves the candidate
 * Active. Terminal timestamps are still never inferred here.
 */
function dispositionFromStageValue(
  stage: string
): { disposition: CandidateDisposition; offerDeclined: boolean; source: string } | null {
  const trimmed = stage.trim();
  if (!trimmed) return null;
  const lower = trimmed.toLowerCase();
  if (NON_TERMINAL_STAGE_PREFIXES.some(prefix => lower.startsWith(prefix))) return null;

  const inferred = inferDispositionFromStatus(trimmed);
  if (!inferred || !TERMINAL_STAGE_DISPOSITIONS.has(inferred.disposition)) return null;

  return { disposition: inferred.disposition, offerDeclined: inferred.offerDeclined === true, source: trimmed };
}

/**
 * Parse a single raw CSV row into a Candidate plus the applied/enter-stage
 * dates the event generator needs and the warnings the row produced.
 *
 * Shared helper used by parseUniversalCsv (universal-CSV path). Will be
 * adopted by parseCandidatesFromRows (standalone candidate-CSV path) in
 * W3.6 to collapse the two-parser divergence.
 *
 * Callers own candidate-id resolution (including synthesis) and dedup so the
 * function stays independent of the surrounding data store.
 */
function parseCandidateFromRow(
  raw: any,
  rowNum: number,
  reqId: string,
  candidateId: string
): {
  candidate: Candidate;
  /** The name column's value, kept beside the row for the protected store; never on the row. */
  name: string | null;
  appliedDate: Date | null;
  enterStageDate: Date | null;
  warnings: ValidationError[];
} {
  const warnings: ValidationError[] = [];

  // Helper: parse a date field and push the format-error warning (if any) so
  // invalid inputs surface to callers instead of silently becoming null.
  const parseDateWithWarning = (field: string): Date | null => {
    const res = parseDate(fuzzyGet(raw, field), field, rowNum);
    if (res.error) warnings.push(res.error);
    return res.date;
  };

  // Applied date + detected source: iCIMS-style submission columns first,
  // explicit applied_at column as fallback. STRICT: null if neither present.
  const sourceAttr = extractSourceAttribution(raw, rowNum);
  warnings.push(...sourceAttr.warnings);
  let appliedDate: Date | null = sourceAttr.appliedDate;
  const detectedSource: CandidateSource = sourceAttr.detectedSource;
  if (!appliedDate) {
    appliedDate = parseDateWithWarning('applied_at');
  }

  const sourceRes = validateEnum(fuzzyGet(raw, 'source'), Object.values(CandidateSource), 'source', rowNum, detectedSource);
  if (sourceRes.warning) warnings.push(sourceRes.warning);
  const rawDisposition = fuzzyGet(raw, 'disposition');
  const dispRes = validateEnum(rawDisposition, Object.values(CandidateDisposition), 'disposition', rowNum, CandidateDisposition.Active);
  if (dispRes.warning) warnings.push(dispRes.warning);
  // A disposition column only decides the outcome when its value is a known
  // disposition. An unrecognised label ("Disqualified", "Silver Medalist")
  // used to be stored verbatim as the disposition, which read downstream as
  // neither terminal nor Active; the row now falls through to the status and
  // stage signals instead.
  const dispositionColumnRecognised = !!rawDisposition && !dispRes.warning;

  // STRICT: no stage fabrication. Empty string lets downstream normalization flag as unmapped.
  const rawCurrentStage = fuzzyGet(raw, 'current_stage');
  const currentStage = rawCurrentStage || '';
  if (!rawCurrentStage) {
    warnings.push({ row: rowNum, field: 'policy.missing_current_stage', message: 'Current stage missing from source — stored as empty (was silently defaulted to "Applied")', value: '' });
  }

  // The ATS status string, kept verbatim. The enrichment pipeline's hire
  // classifier reads raw_status, so it must be an OUTCOME column — the
  // disposition column ("Candidate Status", "Outcome", "Final Status") — and
  // never the stage column. A stage names where the candidate sits: a pipeline
  // stage literally called "Offer Accepted" was copied into raw_status, and
  // both the status map and the hire classifier read that as a hire, so live
  // offers imported as hires with hired_at null.
  //
  // (A candidate file's own "Status" header normalizes to current_stage, and on
  // the universal path the `status` key is the requisition's — neither is the
  // candidate's outcome.)
  const rawStatus = rawDisposition || undefined;

  // STRICT: stage-entered date is not the applied date. Null if not explicitly provided.
  const rawStageEntered = fuzzyGet(raw, 'current_stage_entered_at');
  const enterStageDate = parseDateWithWarning('current_stage_entered_at');
  if (!rawStageEntered) {
    warnings.push({ row: rowNum, field: 'policy.missing_stage_entered_at', message: 'current_stage_entered_at missing from source — stored as null (was silently filled with applied_at)', value: '' });
  }

  // STRICT: terminal timestamps come only from explicit source columns
  // ("Rejection Date", "Withdrawn Date", "Hire Date"...). A terminal
  // disposition never implies a date — the timestamp stays null and the row
  // is flagged MISSING_TERMINAL_TIMESTAMP instead.
  let disposition = dispositionColumnRecognised
    ? (dispRes.value as CandidateDisposition)
    : CandidateDisposition.Active;

  // When the disposition column is absent (or holds a value we don't know),
  // the status column and then the stage column are the only outcome signals
  // the file carries. A terminal status ("Hired", "Rejected", "Candidate
  // Withdrew", "Offer Declined") sets the disposition — read from the string
  // only, never from the presence of a date. A recognised disposition column
  // always wins.
  let statusSaysOfferDeclined = false;
  let offerDeclineSource = '';
  if (!dispositionColumnRecognised) {
    if (rawDisposition) {
      warnings.push({
        row: rowNum,
        field: 'policy.unrecognised_disposition',
        message: `Disposition "${rawDisposition}" is not a known outcome — falling back to the status and stage columns instead of assuming Active`,
        value: rawDisposition,
      });
    }
    const fromStatus = rawStatus ? inferDispositionFromStatus(rawStatus) : null;
    const inferred = fromStatus
      ? { disposition: fromStatus.disposition, offerDeclined: fromStatus.offerDeclined === true, source: rawStatus! }
      : dispositionFromStageValue(currentStage);
    if (inferred) {
      disposition = inferred.disposition;
      statusSaysOfferDeclined = inferred.offerDeclined;
      offerDeclineSource = inferred.source;
    }
  }

  // The hire is the hire date, else the offer acceptance (the API path's
  // hire), else — for a hire carrying only a first day — the start date,
  // said in a warning so the import summary names those hires.
  const hireDate = parseDateWithWarning('hired_at');
  const offerAcceptedAt = parseDateWithWarning('offer_accepted_at');
  const plannedStartAt = parseDateWithWarning('planned_start_at');
  const isHire = disposition === CandidateDisposition.Hired;
  const hiredAt = hireDate ?? (isHire ? offerAcceptedAt ?? plannedStartAt : null);
  if (isHire && !hireDate && !offerAcceptedAt && plannedStartAt) {
    warnings.push({ row: rowNum, field: 'policy.hire_dated_by_start', message: 'Hire has no hire or offer acceptance date — dated by its start date', value: '' });
  }
  const rejectedAt = parseDateWithWarning('rejected_at');
  const withdrawnAt = parseDateWithWarning('withdrawn_at');
  const offerDeclinedAt = parseDateWithWarning('offer_declined_at');

  const missingTerminalField =
    disposition === CandidateDisposition.Hired && !hiredAt ? 'hired_at'
      : disposition === CandidateDisposition.Rejected && !rejectedAt ? 'rejected_at'
        : disposition === CandidateDisposition.Withdrawn && !withdrawnAt ? 'withdrawn_at'
          : null;
  if (missingTerminalField) {
    warnings.push({
      row: rowNum,
      field: 'policy.missing_terminal_timestamp',
      message: `MISSING_TERMINAL_TIMESTAMP: disposition "${disposition}" has no ${missingTerminalField} value in the source — timestamp kept null (never inferred)`,
      value: disposition,
    });
  }
  // A declined offer is a candidate-initiated exit. The decline date comes only
  // from an explicit column — the status alone never dates it.
  if (statusSaysOfferDeclined && !offerDeclinedAt) {
    warnings.push({
      row: rowNum,
      field: 'policy.missing_terminal_timestamp',
      message: 'MISSING_TERMINAL_TIMESTAMP: status says the candidate declined the offer but the source has no offer_declined_at value — timestamp kept null (never inferred)',
      value: offerDeclineSource,
    });
  }

  // A rejection the reason says was the candidate's (Greenhouse records
  // withdrawals and declined offers as rejections): a withdrawal, and an
  // offer decline when an offer was out, dated by the rejection date.
  const rejectionReason = fuzzyGet(raw, 'rejection_reason') ?? null;
  const offerExtendedAt = parseDateWithWarning('offer_extended_at');
  let rejectedOut = rejectedAt;
  let withdrawnOut = withdrawnAt;
  let declinedOut = offerDeclinedAt;
  if (disposition === CandidateDisposition.Rejected && rejectedAt && !withdrawnAt && !offerDeclinedAt) {
    const exit = exitByCandidate(rejectionReason);
    if (exit.candidateInitiated) {
      disposition = CandidateDisposition.Withdrawn;
      withdrawnOut = rejectedAt;
      rejectedOut = null;
      if (exit.declined && offerExtendedAt) declinedOut = rejectedAt;
    }
  }

  // Optional ATS columns: absent or empty stays null / false.
  const sourcedById = fuzzyGet(raw, 'sourced_by_id') ?? null;
  const isProspect = /^(true|yes|y|1)$/i.test(fuzzyGet(raw, 'is_prospect') ?? '');

  const candidate: Candidate = {
    candidate_id: candidateId,
    req_id: reqId,
    source: sourceRes.value as CandidateSource,
    applied_at: appliedDate,
    first_contacted_at: parseDateWithWarning('first_contacted_at'),
    current_stage: currentStage,
    current_stage_entered_at: enterStageDate,
    disposition,
    hired_at: hiredAt,
    rejected_at: rejectedOut,
    withdrawn_at: withdrawnOut,
    offer_extended_at: offerExtendedAt,
    offer_accepted_at: offerAcceptedAt,
    offer_declined_at: declinedOut,
    planned_start_at: plannedStartAt,
    raw_status: rawStatus,
    rejection_reason: rejectionReason,
    sourced_by_id: sourcedById,
    is_prospect: isProspect,
  };

  return { candidate, name: candidateNameOf(raw), appliedDate, enterStageDate, warnings };
}

/**
 * Generate inferred Events from a single raw row for a parsed candidate.
 * Three classes of events, in order:
 *   1. Application event, if an applied_at date is available.
 *   2. Current-stage transition, if the candidate is past Application and has an enter-stage date.
 *   3. iCIMS per-stage timestamp events, chained in date order.
 *
 * Never fabricates timestamps — missing dates silently drop the event.
 *
 * Returns the latest iCIMS stage observation so callers can update the
 * candidate's `current_stage` / `current_stage_entered_at` if newer.
 */
function generateEventsFromRow(
  raw: any,
  rowNum: number,
  candidate: Candidate,
  appliedDate: Date | null,
  enterStageDate: Date | null
): { events: Event[]; latestIcimsStage: { stage: string; date: Date } | null } {
  const events: Event[] = [];
  const candidateId = candidate.candidate_id;
  const reqId = candidate.req_id;
  const currentStage = candidate.current_stage;

  // Event 1: Application (only if we have a real applied date — never fabricate timestamps).
  if (appliedDate) {
    events.push({
      event_id: `evt_app_${candidateId}`,
      candidate_id: candidateId,
      req_id: reqId,
      event_type: EventType.STAGE_CHANGE,
      from_stage: null,
      to_stage: 'Application',
      actor_user_id: 'system',
      event_at: appliedDate,
      metadata_json: null,
    });
  }

  // Event 2: Current stage (if different from Application and we have an enter-stage date).
  if (currentStage.toLowerCase() !== 'application' && currentStage.toLowerCase() !== 'applied' && enterStageDate) {
    events.push({
      event_id: `evt_stage_${candidateId}_curr`,
      candidate_id: candidateId,
      req_id: reqId,
      event_type: EventType.STAGE_CHANGE,
      from_stage: 'Application',
      to_stage: currentStage,
      actor_user_id: 'system',
      event_at: enterStageDate,
      metadata_json: null,
    });
  }

  // Events 3+: iCIMS per-stage timestamps, chained in date order.
  const stageEvents: Array<{ stage: string; date: Date }> = [];
  for (const stageCol of ICIMS_STAGE_COLUMNS) {
    const colValue = fuzzyGet(raw, stageCol.column);
    if (!colValue) continue;
    const stageDate = parseDate(colValue, stageCol.column, rowNum).date;
    if (stageDate) stageEvents.push({ stage: stageCol.stage, date: stageDate });
  }
  stageEvents.sort((a, b) => a.date.getTime() - b.date.getTime());

  let previousStage = 'Application';
  stageEvents.forEach((se, idx) => {
    events.push({
      event_id: `evt_icims_${candidateId}_${idx}`,
      candidate_id: candidateId,
      req_id: reqId,
      event_type: EventType.STAGE_CHANGE,
      from_stage: previousStage,
      to_stage: se.stage,
      actor_user_id: 'system',
      event_at: se.date,
      metadata_json: JSON.stringify({ source: 'icims_timestamp' }),
    });
    previousStage = se.stage;
  });

  const latestIcimsStage = stageEvents.length > 0 ? stageEvents[stageEvents.length - 1] : null;
  return { events, latestIcimsStage };
}

/** One resolved column of a universal (single-file) CSV. */
export interface UniversalColumn {
  /** Raw header as it appeared in the file. */
  header: string;
  /** Key the parsed row object is stored under (unique across the file). */
  key: string;
  /** True when the candidate entity owns this column's reading. */
  candidateOwned: boolean;
  /**
   * Field name the requisition pass sees this column under, or null when the
   * column is a candidate date and must be withheld from the requisition.
   */
  reqKey: string | null;
}

/**
 * Candidate timestamp fields. These are the only columns withheld from the
 * requisition pass: a candidate's start date must never open a requisition
 * ("Start Date" is a first day here, opened_at on a requisitions file). Every
 * other column is shared, so "Status" still reaches the req status.
 */
const CANDIDATE_DATE_FIELDS = new Set([
  'applied_at', 'first_contacted_at', 'current_stage_entered_at',
  'hired_at', 'planned_start_at', 'rejected_at', 'withdrawn_at',
  'offer_extended_at', 'offer_accepted_at', 'offer_declined_at',
]);

/**
 * Resolve the headers of a universal CSV.
 *
 * A universal row is candidate-grain, so headers resolve under CANDIDATE alias
 * precedence first ("Status" is a stage, "Start Date" is a hire date). When two
 * columns claim the same candidate field, the one whose header literally names
 * that field wins (`current_stage` beats `Status`) and the loser falls back to
 * requisition precedence, which is how a file carrying both `status` and
 * `current_stage` keeps a req status.
 *
 * Every column is then also offered to the requisition pass under requisition
 * alias precedence, EXCEPT candidate date columns — dates are the fields where
 * the two readings mean different events. Columns the candidate entity never
 * claimed take the requisition name first, so an explicit req column always
 * beats a shared candidate one.
 */
export function planUniversalHeaders(
  rawHeaders: string[],
  customMappings?: ColumnMappingConfig
): { columns: UniversalColumn[]; detectedPiiColumns: string[] } {
  const detectedPiiColumns: string[] = [];
  const PII_ALLOWED = new Set(['comp_band_min', 'comp_band_max', 'visa_status']);

  const candNames = entityHeaderNames(rawHeaders, 'candidate', customMappings, false);
  const reqNames = entityHeaderNames(rawHeaders, 'requisition', customMappings, false);
  const literals = rawHeaders.map(h => normalizeHeaderKey(h));

  // Which column owns each candidate field: a literal name beats an alias.
  const owner = new Map<string, number>();
  candNames.forEach((name, i) => {
    if (!isEntityCanonical('candidate', name)) return;
    const held = owner.get(name);
    if (held === undefined) { owner.set(name, i); return; }
    if (literals[i] === name && literals[held] !== name) owner.set(name, i);
  });
  const candidateOwned = rawHeaders.map((_, i) => owner.get(candNames[i]) === i);

  const uniquify = (used: Set<string>, name: string, header?: string): string => {
    if (!used.has(name)) { used.add(name); return name; }
    for (let i = 1; ; i++) {
      const suffixed = `${name}_${i}`;
      if (!used.has(suffixed)) {
        used.add(suffixed);
        if (header) console.log(`Duplicate header found and renamed: ${header} -> ${suffixed}`);
        return suffixed;
      }
    }
  };

  // Row keys.
  const usedKeys = new Set<string>();
  const keys = rawHeaders.map((header, i) => {
    const name = candidateOwned[i] ? candNames[i] : reqNames[i];
    if (SENSITIVE_PII_KEYWORDS.some(kw => name.includes(kw)) && !PII_ALLOWED.has(name)) {
      detectedPiiColumns.push(header);
    }
    return uniquify(usedKeys, name, header);
  });

  // Requisition-view names. Columns the candidate entity did not claim go
  // first so an explicit "Req Status" outranks a shared "Status".
  const usedReqKeys = new Set<string>();
  const reqKeys: Array<string | null> = rawHeaders.map(() => null);
  const claimReqKey = (i: number) => {
    reqKeys[i] = uniquify(usedReqKeys, reqNames[i]);
  };
  rawHeaders.forEach((_, i) => { if (!candidateOwned[i]) claimReqKey(i); });
  rawHeaders.forEach((_, i) => {
    if (candidateOwned[i] && !CANDIDATE_DATE_FIELDS.has(candNames[i])) claimReqKey(i);
  });

  const columns = rawHeaders.map((header, i) => ({
    header, key: keys[i], candidateOwned: candidateOwned[i], reqKey: reqKeys[i],
  }));

  return { columns, detectedPiiColumns };
}

/**
 * Project a candidate-keyed universal row onto requisition field names so
 * `parseReqFromRow` sees the same shape it gets from a requisitions file.
 * Candidate date columns are withheld: a hire date must never open a req.
 */
function toRequisitionRow(raw: any, columns: UniversalColumn[]): any {
  const reqRow: any = {};
  for (const col of columns) {
    if (!col.reqKey) continue;
    const value = raw[col.key];
    if (value !== undefined && value !== null) reqRow[col.reqKey] = value;
  }
  return reqRow;
}

/**
 * PapaParse the universal CSV using the resolved header plan. The plan is built
 * from a one-line preview so every column is resolved with the whole header set
 * in view; PapaParse 5 also calls `transformHeader` more than once per column,
 * and an index lookup is idempotent where a running counter is not.
 */
function parseUniversalHeaders(
  csvContent: string,
  customMappings?: ColumnMappingConfig
): { rows: any[]; fields: string[]; detectedPiiColumns: string[]; columns: UniversalColumn[] } {
  const preview = Papa.parse<string[]>(csvContent, { preview: 1, skipEmptyLines: true });
  const rawHeaders = (preview.data[0] ?? []) as string[];
  const { columns, detectedPiiColumns } = planUniversalHeaders(rawHeaders, customMappings);

  const result = Papa.parse<any>(csvContent, {
    header: true,
    skipEmptyLines: true,
    transformHeader: (header: string, index: number) =>
      columns[index]?.key ?? normalizeColumnName(header, customMappings, 'candidate'),
  });

  return {
    rows: result.data,
    fields: result.meta.fields ?? [],
    detectedPiiColumns,
    columns,
  };
}

/**
 * Route accumulated warnings to the ParseResult bucket that owns the field.
 * Candidate-entity fields land on candidates.warnings; everything else
 * (req metadata, file-level PII, row-level parsing warnings) lands on
 * requisitions.warnings.
 */
const CANDIDATE_WARNING_FIELDS = new Set<string>([
  // Candidate entity fields (produced by parseDate / validateEnum inside parseCandidateFromRow)
  'applied_at',
  'first_contacted_at',
  'current_stage_entered_at',
  'hired_at',
  'planned_start_at',
  'rejected_at',
  'withdrawn_at',
  'offer_extended_at',
  'offer_accepted_at',
  'offer_declined_at',
  'source',
  'disposition',
  // Explicit policy warnings that semantically belong to candidate data completeness
  'policy.missing_current_stage',
  'policy.missing_stage_entered_at',
  'policy.missing_candidate_id',
  'policy.missing_terminal_timestamp',
  'policy.unrecognised_disposition',
  'policy.hire_dated_by_start',
]);
function splitWarningsByBucket(
  warnings: ValidationError[]
): { reqWarnings: ValidationError[]; candidateWarnings: ValidationError[] } {
  const reqWarnings: ValidationError[] = [];
  const candidateWarnings: ValidationError[] = [];
  for (const w of warnings) {
    if (CANDIDATE_WARNING_FIELDS.has(w.field)) candidateWarnings.push(w);
    else reqWarnings.push(w);
  }
  return { reqWarnings, candidateWarnings };
}

export function parseUniversalCsv(csvContent: string, customMappings?: ColumnMappingConfig): CsvImportResult {
  const { rows, fields, detectedPiiColumns, columns } = parseUniversalHeaders(csvContent, customMappings);

  console.log('Detected Universal CSV format');
  console.log('Parsed headers:', fields.slice(0, 20), '... and', fields.length - 20, 'more');

  const errors: ValidationError[] = [];
  const warnings: ValidationError[] = [];

  if (detectedPiiColumns.length > 0) {
    warnings.push({
      row: 0,
      field: 'security',
      message: `Sensitive PII columns detected: ${detectedPiiColumns.join(', ')}. Ensure this data should be stored according to your privacy policy.`,
      value: '',
    });
    console.warn('PII Warning during import:', detectedPiiColumns);
  }

  // Data stores
  const requisitionsMap = new Map<string, Requisition>();
  const candidatesMap = new Map<string, Candidate>();
  const candidateNames: Record<string, string> = {};
  const usersMap = new Map<string, User>();
  const events: Event[] = [];

  // Track processing errors
  let processedRows = 0;
  let skippedRows = 0;
  const keyOf = applicationKeyer(rows);

  rows.forEach((raw, index) => {
    const row = index + 2;

    try {
      // 1. Identify IDs (Use fuzzyGet to handle suffixed columns like req_id_1)
      const reqId = fuzzyGet(raw, 'req_id');
      const candidateId = keyOf(raw);

      if (!reqId) {
        skippedRows++;
        return; // Skip rows without Job ID
      }

      processedRows++;

      // 2. Parse Requisition (if new)
      if (!requisitionsMap.has(reqId)) {
        const { req, warnings: reqWarnings } = parseReqFromRow(toRequisitionRow(raw, columns), row, reqId, usersMap);
        requisitionsMap.set(reqId, req);
        warnings.push(...reqWarnings);
      }

      // 3. Parse Candidate (if present and new)
      let effectiveCandidateId = candidateId;
      if (!effectiveCandidateId) {
        effectiveCandidateId = synthesizeCandidateId(reqId, index);
      }
      if (effectiveCandidateId && !candidatesMap.has(effectiveCandidateId)) {
        const { candidate, name, appliedDate, enterStageDate, warnings: candWarnings } =
          parseCandidateFromRow(raw, row, reqId, effectiveCandidateId);
        candidatesMap.set(effectiveCandidateId, candidate);
        if (name) candidateNames[effectiveCandidateId] = name;
        warnings.push(...candWarnings);

        // Generate inferred events from the row + candidate.
        const { events: rowEvents, latestIcimsStage } =
          generateEventsFromRow(raw, row, candidate, appliedDate, enterStageDate);
        events.push(...rowEvents);

        // If iCIMS stage timestamps imply a newer current stage than what the
        // candidate fields said, update the stored candidate.
        if (latestIcimsStage && (!candidate.current_stage_entered_at || latestIcimsStage.date > candidate.current_stage_entered_at)) {
          candidate.current_stage = latestIcimsStage.stage;
          candidate.current_stage_entered_at = latestIcimsStage.date;
        }
      }
    } catch (rowError) {
      console.error(`Error processing row ${row}:`, rowError);
      errors.push({
        row,
        field: 'parsing',
        message: rowError instanceof Error ? rowError.message : 'Unknown parsing error',
        value: ''
      });
    }
  });

  console.log(`CSV Import: Processed ${processedRows} rows, skipped ${skippedRows} rows without req_id`);
  console.log(`Results: ${requisitionsMap.size} reqs, ${candidatesMap.size} candidates, ${usersMap.size} users, ${events.length} events`);

  const { reqWarnings, candidateWarnings } = splitWarningsByBucket(warnings);
  const rowCount = rows.length;

  return {
    requisitions: {
      data: Array.from(requisitionsMap.values()),
      errors: [],
      warnings: reqWarnings,
      rowCount,
      successCount: requisitionsMap.size,
    },
    candidates: {
      data: Array.from(candidatesMap.values()),
      names: candidateNames,
      errors: [],
      warnings: candidateWarnings,
      rowCount,
      successCount: candidatesMap.size,
    },
    users: {
      data: Array.from(usersMap.values()),
      errors: [],
      warnings: [],
      rowCount,
      successCount: usersMap.size,
    },
    events: {
      data: events,
      errors: [],
      warnings: [],
      rowCount: events.length,
      successCount: events.length,
    },
    isValid: true,
    criticalErrors: [],
  };
}


// ===== USER SYNTHESIS HELPERS =====

/** Namespace a raw ID by role prefix. Only preserves existing prefix if it matches the target role. */
function toNamespacedId(rawId: string, prefix: 'hm' | 'rec'): string {
  if (rawId.startsWith(`${prefix}-`)) return rawId;
  return `${prefix}-${rawId}`;
}

/** Format a display name for a synthesized user. */
function formatSynthDisplayName(rawId: string, roleLabel: string): string {
  // If it looks like a proper name (has space, mixed case), keep it
  if (rawId.includes(' ') && rawId !== rawId.toLowerCase() && rawId !== rawId.toUpperCase()) return rawId;
  // Numeric system IDs get a role prefix
  if (/^\d+$/.test(rawId)) return `${roleLabel}-${rawId}`;
  return rawId;
}

// ===== EVENT SYNTHESIS FROM CANDIDATE CSV =====

/**
 * Extract iCIMS stage timestamp columns from pre-parsed candidate rows and generate events.
 * Accepts already-parsed PapaParse rows to avoid re-parsing the CSV.
 * Only produces events when iCIMS-style columns (Last Interview, Last Offer, etc.) are present.
 * Mirrors parseUniversalCsv event generation (lines 1108–1178).
 */
export function synthesizeEventsFromParsedRows(
  rows: Record<string, string>[],
  headers: Set<string>,
  candidates: Candidate[]
): ParseResult<Event> {

  // Detect which iCIMS stage columns are present
  const presentStageColumns = ICIMS_STAGE_COLUMNS.filter(sc => headers.has(sc.column));
  if (presentStageColumns.length === 0) {
    return { data: [], errors: [], warnings: [], rowCount: 0, successCount: 0 };
  }

  // Build accepted-candidate lookup (trimmed IDs that survived parseCandidates
  // dedup), by the row key the parser gave them, without any import namespace.
  const candidateMap = new Map<string, Candidate>();
  for (const c of candidates) {
    candidateMap.set(stripImportNamespace(c.candidate_id), c);
  }
  const keyOf = applicationKeyer(rows);

  const events: Event[] = [];
  const warnings: ValidationError[] = [];
  const processedIds = new Set<string>(); // Track first-seen to mirror parseCandidates dedup

  rows.forEach((raw, index) => {
    const rawId = keyOf(raw);
    if (!rawId) return;

    // Skip if already processed — parseCandidates rejects duplicate rows
    if (processedIds.has(rawId)) return;
    processedIds.add(rawId);

    const candidate = candidateMap.get(rawId);
    if (!candidate) return; // Rejected by parseCandidates (missing ID, etc.)

    const candidateId = candidate.candidate_id;
    const reqId = candidate.req_id;

    // Event 1: Application (only if real applied date — never fabricate)
    if (candidate.applied_at) {
      events.push({
        event_id: `evt_app_${candidateId}`,
        candidate_id: candidateId,
        req_id: reqId,
        event_type: EventType.STAGE_CHANGE,
        from_stage: null,
        to_stage: 'Application',
        actor_user_id: 'system',
        event_at: candidate.applied_at,
        metadata_json: null
      });
    }

    // Event 2: Inferred current-stage (if different from application and has a date)
    const currentStage = candidate.current_stage || '';
    if (
      currentStage.toLowerCase() !== 'application' &&
      currentStage.toLowerCase() !== 'applied' &&
      candidate.current_stage_entered_at
    ) {
      events.push({
        event_id: `evt_stage_${candidateId}_curr`,
        candidate_id: candidateId,
        req_id: reqId,
        event_type: EventType.STAGE_CHANGE,
        from_stage: 'Application',
        to_stage: currentStage,
        actor_user_id: 'system',
        event_at: candidate.current_stage_entered_at,
        metadata_json: null
      });
    }

    // Events 3+: iCIMS stage timestamp columns
    const row = index + 2;
    const stageEvents: Array<{ stage: string; date: Date }> = [];

    for (const stageCol of presentStageColumns) {
      const colValue = raw[stageCol.column]?.trim();
      if (colValue) {
        const stageDate = parseDate(colValue, stageCol.column, row).date;
        if (stageDate) {
          stageEvents.push({ stage: stageCol.stage, date: stageDate });
        }
      }
    }

    // Sort by date and emit chained STAGE_CHANGE events
    stageEvents.sort((a, b) => a.date.getTime() - b.date.getTime());

    let previousStage = 'Application';
    stageEvents.forEach((se, idx) => {
      events.push({
        event_id: `evt_icims_${candidateId}_${idx}`,
        candidate_id: candidateId,
        req_id: reqId,
        event_type: EventType.STAGE_CHANGE,
        from_stage: previousStage,
        to_stage: se.stage,
        actor_user_id: 'system',
        event_at: se.date,
        metadata_json: JSON.stringify({ source: 'icims_timestamp' })
      });
      previousStage = se.stage;
    });

    // Update candidate's current stage if latest iCIMS event is newer
    if (stageEvents.length > 0) {
      const latestStage = stageEvents[stageEvents.length - 1];
      if (!candidate.current_stage_entered_at || latestStage.date > candidate.current_stage_entered_at) {
        candidate.current_stage = latestStage.stage;
        candidate.current_stage_entered_at = latestStage.date;
      }
    }
  });

  if (events.length > 0) {
    warnings.push({
      row: 0,
      field: 'events',
      message: `Synthesized ${events.length} event(s) from ${presentStageColumns.length} iCIMS timestamp column(s)`,
      value: ''
    });
  }

  return {
    data: events,
    errors: [],
    warnings,
    rowCount: events.length,
    successCount: events.length
  };
}

// ===== FULL CSV IMPORT =====

export function importCsvData(
  requisitionsCsv: string,
  candidatesCsv?: string,
  eventsCsv?: string,
  usersCsv?: string,
  customMappings?: ColumnMappingConfig
): CsvImportResult {

  // DETECT MODE: iCIMS Single-File vs Greenhouse Mega Report vs Multi-File
  // We peek at the ORIGINAL headers (not normalized) to detect ATS-specific formats.
  const rawPreview = Papa.parse(requisitionsCsv, { preview: 1, header: true });
  const rawHeaders = rawPreview.meta.fields || [];

  // Greenhouse Mega Report has a tight column signature — check first so its
  // narrower match wins over the iCIMS broad-string match if a customer
  // happens to have a "Requisition ID" column in their GH report too.
  const { isGreenhouseMegaReportFormat, parseGreenhouseMegaReport } = require('./greenhouseMegaReportParser');
  if (isGreenhouseMegaReportFormat(rawHeaders)) {
    console.log(`Detected Greenhouse Mega Report format (${rawHeaders.length} columns)`);
    const ghResult = parseGreenhouseMegaReport(requisitionsCsv);
    console.log('Greenhouse Import Stats:', ghResult.stats);
    if (ghResult.warnings.length > 0) {
      console.warn('Greenhouse Import Warnings:', ghResult.warnings.slice(0, 10));
    }
    return {
      requisitions: {
        data: ghResult.requisitions,
        errors: [],
        warnings: ghResult.warnings.map((w: string, i: number) => ({ row: i, field: 'general', message: w, value: '' })),
        rowCount: ghResult.stats.totalRows,
        successCount: ghResult.requisitions.length,
      },
      candidates: {
        data: ghResult.candidates,
        errors: [],
        warnings: [],
        rowCount: ghResult.stats.totalRows,
        successCount: ghResult.candidates.length,
      },
      events: {
        data: ghResult.events,
        errors: [],
        warnings: [],
        rowCount: ghResult.stats.eventsGenerated,
        successCount: ghResult.events.length,
      },
      users: {
        data: ghResult.users,
        errors: [],
        warnings: [],
        rowCount: ghResult.users.length,
        successCount: ghResult.users.length,
      },
      isValid: true,
      criticalErrors: [],
    };
  }

  // Check for iCIMS Submittal Export format (has characteristic columns like "Last Interview:", "Last Resume Submissions:")
  const hasICIMSColumns = rawHeaders.some(h => h.startsWith('Last Resume Submissions:')) ||
                          rawHeaders.some(h => h.startsWith('Last Interview:')) ||
                          rawHeaders.some(h => h.includes('Job : Requisition ID'));

  if (hasICIMSColumns) {
    console.log(`Detected iCIMS Submittal Export format (${rawHeaders.length} columns)`);
    // Use the specialized iCIMS parser
    const { parseICIMSSingleFile } = require('./icimsParser');
    const icimsResult = parseICIMSSingleFile(requisitionsCsv);

    console.log(`iCIMS Import Stats:`, icimsResult.stats);
    if (icimsResult.warnings.length > 0) {
      console.warn(`iCIMS Import Warnings:`, icimsResult.warnings);
    }

    // Enrich iCIMS requisitions with supplementary req report data (if available).
    // When both an iCIMS universal report AND a separate Req Report are uploaded,
    // CSVUpload swaps the iCIMS file into the requisitions slot and the Req Report
    // into the candidates slot. We detect this by checking if candidatesCsv looks
    // like a req report (has req_id but no candidate_id).
    if (candidatesCsv && candidatesCsv.length > 10) {
      const suppPreview = Papa.parse(candidatesCsv, {
        preview: 1, header: true,
        transformHeader: (h: string) => normalizeColumnName(h, customMappings)
      });
      const suppHeaders: string[] = suppPreview.meta.fields || [];
      const hasReqId = suppHeaders.some(h => h === 'req_id');
      const hasPersonId = suppHeaders.some(h => h === 'candidate_id');

      if (hasReqId && !hasPersonId) {
        console.log('[importCsvData] Enriching iCIMS requisitions with supplementary req report');
        const suppReqs = parseRequisitions(candidatesCsv, customMappings);

        const enrichmentMap = new Map<string, Requisition>();
        for (const req of suppReqs.data) {
          enrichmentMap.set(req.req_id, req);
        }

        let enriched = 0;
        for (const req of icimsResult.requisitions) {
          const src = enrichmentMap.get(req.req_id);
          if (!src) continue;
          enriched++;

          // Overwrite iCIMS defaults with real values from the Req Report
          if (src.function && String(src.function) !== 'General') req.function = src.function;
          if (src.job_family && src.job_family !== 'General') req.job_family = src.job_family;
          if (src.level && src.level !== 'IC3') req.level = src.level;
          if (src.location_city) {
            req.location_city = src.location_city;
            // Derive region from location country code (e.g., "US-CA-San Jose" → AMER)
            const region = deriveRegionFromLocation(src.location_city);
            if (region) req.location_region = region;
          }
          if (src.location_region && src.location_region !== LocationRegion.AMER) {
            req.location_region = src.location_region;
          }
          if (src.recruiter_id) req.recruiter_id = src.recruiter_id;
          if (src.hiring_manager_id) req.hiring_manager_id = src.hiring_manager_id;
          if (!req.opened_at && src.opened_at) req.opened_at = src.opened_at;
          if (!req.req_title && src.req_title) req.req_title = src.req_title;
          if (!req.business_unit && src.business_unit) req.business_unit = src.business_unit;
          if (!req.target_start_date && src.target_start_date) req.target_start_date = src.target_start_date;

          // Status from req report is authoritative (comes from ATS "Job Folder")
          // Override iCIMS hireDate-inferred status
          if (src.status && Object.values(RequisitionStatus).includes(src.status as RequisitionStatus)) {
            req.status = src.status;
            if (src.raw_status) req.raw_status = src.raw_status;
            if (src.status === RequisitionStatus.Closed && !req.closed_at && src.closed_at) {
              req.closed_at = src.closed_at;
            }
          }
        }
        console.log(`[importCsvData] Enriched ${enriched}/${icimsResult.requisitions.length} reqs from req report`);

        // Also ADD reqs from the Req Report that don't exist in the iCIMS results.
        // These are requisitions with rich metadata but no candidate data in this export.
        const icimsReqIds = new Set(icimsResult.requisitions.map((r: Requisition) => r.req_id));
        let added = 0;
        for (const req of suppReqs.data) {
          if (!icimsReqIds.has(req.req_id)) {
            // Derive region from location if available
            if (req.location_city) {
              const region = deriveRegionFromLocation(req.location_city);
              if (region) req.location_region = region;
            }
            icimsResult.requisitions.push(req);
            added++;
          }
        }
        if (added > 0) {
          console.log(`[importCsvData] Added ${added} additional reqs from req report (not in iCIMS data)`);
        }
      }
    }

    // Parse supplementary Users Report (if available) — resolve System IDs to names
    let mergedUsers = icimsResult.users;
    if (usersCsv && usersCsv.length > 10) {
      const usersResult = parseUsers(usersCsv, customMappings);
      if (usersResult.data.length > 0) {
        // Build lookup: System ID → user name
        const userNameMap = new Map<string, string>();
        for (const u of usersResult.data) {
          if (u.user_id && u.name) userNameMap.set(u.user_id, u.name);
        }

        // Resolve recruiter/HM System IDs to human-readable names on ALL requisitions
        // (both iCIMS-created and Req Report-added)
        for (const req of icimsResult.requisitions) {
          const recruiterName = userNameMap.get(req.recruiter_id);
          if (recruiterName) req.recruiter_id = recruiterName;
          const hmName = userNameMap.get(req.hiring_manager_id);
          if (hmName) req.hiring_manager_id = hmName;
        }

        // Prefer Users Report data over iCIMS-extracted users
        mergedUsers = usersResult.data;
        console.log(`[importCsvData] Resolved user names from Users Report (${usersResult.data.length} users)`);
      }
    }

    // Ensure every HM/recruiter ID on requisitions has a matching user entry.
    // After Job_export enrichment, reqs may have System IDs (e.g. "1001") that
    // don't match any user. Create stub users with the ID as fallback display name.
    const existingUserIds = new Set(mergedUsers.map((u: User) => u.user_id));
    for (const req of icimsResult.requisitions) {
      if (req.hiring_manager_id && !existingUserIds.has(req.hiring_manager_id)) {
        existingUserIds.add(req.hiring_manager_id);
        mergedUsers.push({
          user_id: req.hiring_manager_id,
          name: formatSynthDisplayName(req.hiring_manager_id, 'HM'),
          role: UserRole.HiringManager,
          team: null,
          manager_user_id: null,
          email: null,
        });
      }
      if (req.recruiter_id && !existingUserIds.has(req.recruiter_id)) {
        existingUserIds.add(req.recruiter_id);
        mergedUsers.push({
          user_id: req.recruiter_id,
          name: formatSynthDisplayName(req.recruiter_id, 'Recruiter'),
          role: UserRole.Recruiter,
          team: null,
          manager_user_id: null,
          email: null,
        });
      }
    }

    // Convert iCIMS result to CsvImportResult format
    return {
      requisitions: {
        data: icimsResult.requisitions,
        errors: [],
        warnings: icimsResult.warnings.map((w: string, i: number) => ({ row: i, field: 'general', message: w, value: '' })),
        rowCount: icimsResult.stats.totalRows,
        successCount: icimsResult.requisitions.length
      },
      candidates: {
        data: icimsResult.candidates,
        names: icimsResult.candidateNames ?? {},
        errors: [],
        warnings: [],
        rowCount: icimsResult.stats.totalRows,
        successCount: icimsResult.candidates.length
      },
      events: {
        data: icimsResult.events,
        errors: [],
        warnings: [],
        rowCount: icimsResult.stats.eventsGenerated,
        successCount: icimsResult.events.length
      },
      users: {
        data: mergedUsers,
        errors: [],
        warnings: [],
        rowCount: mergedUsers.length,
        successCount: mergedUsers.length
      },
      isValid: true,
      criticalErrors: []
    };
  }

  // Continue with normalized headers for other detection
  const preview = Papa.parse(requisitionsCsv, { preview: 1, header: true, transformHeader: (h: string) => normalizeColumnName(h, customMappings, 'requisition') });
  const headers = preview.meta.fields || [];

  // Look for ID columns in headers, ignoring Papaparse's _1, _2 suffixes
  const hasJobId = headers.some(h => h === 'req_id' || h.startsWith('req_id_'));
  const hasPersonId = headers.some(h => h === 'candidate_id' || h.startsWith('candidate_id_') || h === 'application_id');
  const columnCount = headers.length;

  // If we have BOTH Job ID and Person ID in the "Requisitions" file, it's likely a Universal Report
  // Also assume it's universal if it has a lot of columns (iCIMS has 90+) and only one file provided
  const isUniversal = (hasJobId && hasPersonId) || (columnCount > 20 && (!candidatesCsv || candidatesCsv.length < 10));

  // One row per application with no id to key it by: parsed as a jobs file it
  // imported the jobs and silently dropped every application. Say what to add.
  if (!isUniversal && !hasPersonId && (!candidatesCsv || candidatesCsv.length < 10)) {
    const candHeaders = new Set((Papa.parse(requisitionsCsv, { preview: 1, header: true }).meta.fields || [])
      .map((h: string) => normalizeColumnName(h, customMappings, 'candidate')));
    if (candHeaders.has('applied_at') && ['current_stage', 'disposition', 'rejected_at'].some(f => candHeaders.has(f))) {
      const empty = { data: [] as any[], errors: [], warnings: [], rowCount: 0, successCount: 0 };
      return {
        requisitions: empty, candidates: empty, events: empty, users: empty, isValid: false,
        criticalErrors: [MISSING_APPLICATION_ID_MESSAGE],
      };
    }
  }

  if (isUniversal) {
    console.log(`Detected Universal CSV format (${columnCount} columns, hasJobId: ${hasJobId}, hasPersonId: ${hasPersonId})`);
    const universal = parseUniversalCsv(requisitionsCsv, customMappings);
    // One applications file can still come with a stage history and a users
    // file beside it; both were dropped here.
    if (eventsCsv && eventsCsv.length > 10) {
      universal.events = isStageHistoryFile(headersOf(eventsCsv))
        ? parseStageHistory(eventsCsv, universal.candidates.data)
        : { ...universal.events, data: [...universal.events.data, ...parseEvents(eventsCsv, customMappings).data] };
    }
    if (usersCsv && usersCsv.length > 10) {
      const fileUsers = parseUsers(usersCsv, customMappings);
      const byId = new Map(universal.users.data.map(u => [u.user_id, u]));
      for (const u of fileUsers.data) byId.set(u.user_id, { ...byId.get(u.user_id), ...u });
      universal.users = { ...fileUsers, data: [...byId.values()], rowCount: byId.size, successCount: byId.size };
    }
    return universal;
  }

  // FALLBACK: Standard Multi-File Parse
  const requisitions = parseRequisitions(requisitionsCsv, customMappings);

  // Optional files - parse if present, else empty
  // Parse candidate CSV once — reuse pre-parsed fields for iCIMS column detection
  let candidateParsedFields: string[] = [];
  const emptyResult = { data: [] as any[], errors: [], warnings: [], rowCount: 0, successCount: 0 };

  let candidates: ParseResult<Candidate>;
  if (candidatesCsv) {
    // Resolved as candidate columns: without the entity, "Status" read as the
    // req's status, "Start Date" as its open date and "ID" as its req id.
    const candidateNames = entityHeaderNames(Papa.parse(candidatesCsv, { preview: 1, header: true }).meta.fields || [], 'candidate', customMappings);
    const candidateParsed = Papa.parse<RawCandidate>(candidatesCsv, {
      header: true,
      skipEmptyLines: true,
      transformHeader: (h: string, i: number) => candidateNames[i] ?? normalizeColumnName(h, customMappings, 'candidate')
    });
    candidateParsedFields = candidateParsed.meta.fields || [];
    candidates = parseCandidatesFromRows(candidateParsed.data, candidateParsedFields);
  } else {
    candidates = emptyResult as ParseResult<Candidate>;
  }
  let events = !eventsCsv ? emptyResult as ParseResult<Event>
    : isStageHistoryFile(headersOf(eventsCsv)) ? parseStageHistory(eventsCsv, candidates.data)
      : parseEvents(eventsCsv, customMappings);
  let users = usersCsv ? parseUsers(usersCsv, customMappings) : { data: [], errors: [], warnings: [], rowCount: 0, successCount: 0 };

  // Synthesize users from requisition HM/recruiter IDs when no users file provided
  if (!usersCsv) {
    const synthUsers: User[] = [];
    const seenIds = new Set<string>();

    for (const req of requisitions.data) {
      if (req.hiring_manager_id) {
        const hmUserId = toNamespacedId(req.hiring_manager_id, 'hm');
        if (!seenIds.has(hmUserId)) {
          seenIds.add(hmUserId);
          synthUsers.push({
            user_id: hmUserId,
            name: formatSynthDisplayName(req.hiring_manager_id, 'HM'),
            role: UserRole.HiringManager,
            team: null,
            manager_user_id: null,
            email: null,
          });
        }
        req.hiring_manager_id = hmUserId;
      }
      if (req.recruiter_id) {
        const recUserId = toNamespacedId(req.recruiter_id, 'rec');
        if (!seenIds.has(recUserId)) {
          seenIds.add(recUserId);
          synthUsers.push({
            user_id: recUserId,
            name: formatSynthDisplayName(req.recruiter_id, 'Recruiter'),
            role: UserRole.Recruiter,
            team: null,
            manager_user_id: null,
            email: null,
          });
        }
        req.recruiter_id = recUserId;
      }
    }

    if (synthUsers.length > 0) {
      users = {
        data: synthUsers,
        errors: [],
        warnings: [{ row: 0, field: 'users', message: `Synthesized ${synthUsers.length} user(s) from requisition data`, value: '' }],
        rowCount: synthUsers.length,
        successCount: synthUsers.length,
      };
    }
  }

  // Detect whether iCIMS timestamp columns exist in candidate CSV — if so, flag for
  // background Web Worker synthesis instead of blocking the main thread here.
  let pendingEventSynthesis = false;
  if (!eventsCsv && candidatesCsv && candidateParsedFields.length > 0) {
    const headerSet = new Set(candidateParsedFields);
    const hasIcimsColumns = ICIMS_STAGE_COLUMNS.some(sc => headerSet.has(sc.column));
    if (hasIcimsColumns) {
      pendingEventSynthesis = true;
      console.log('[importCsvData] iCIMS timestamp columns detected — deferring event synthesis to background worker');
    }
  }

  const criticalErrors: string[] = [];

  // Check for critical errors (Requisitions are always required)
  if (requisitions.errors.length > 0 && requisitions.successCount === 0) {
    criticalErrors.push(`Requisitions: ${requisitions.errors[0].message}`);
  }

  // Validation: Just warns now, doesn't block if optional files are missing
  return {
    requisitions,
    candidates,
    events,
    users,
    isValid: criticalErrors.length === 0,
    criticalErrors,
    pendingEventSynthesis,
  };
}
