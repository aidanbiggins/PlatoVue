// Greenhouse Mega Report parser.
//
// Greenhouse's "Mega Report - Candidate Report" exports a denormalized
// row-per-application view. One row contains candidate info, job info,
// application timestamps, offer timestamps, and the current Greenhouse
// stage. This parser pivots that into ProdDash's normalized
// {Requisition, Candidate, Event, User} records.
//
// Wired into csvParser.ts:importCsvData via the column-signature detection
// in isGreenhouseMegaReportFormat().
//
// Conventions modeled on services/icimsParser.ts: detection by header
// signature, deterministic User synthesis from names, Map<id, record> dedup
// per req/candidate, internal stage-name table (no external normalization),
// strict null on missing dates (data truth policy).

import Papa from 'papaparse';
import {
  Requisition,
  Candidate,
  Event,
  User,
  CanonicalStage,
  CandidateDisposition,
  CandidateSource,
  EventType,
  Function as JobFunction,
  HeadcountType,
  Priority,
  RequisitionStatus,
  StageTimestamps,
  UserRole,
} from '../types/entities';
import { exitByCandidate } from './icimsCsvShared';

// ---------- Public surface ---------------------------------------------------

export interface GreenhouseParserOptions {
  /** Cap on rows processed; tests can use this to keep fixtures small. */
  maxRows?: number;
  /** When true, emit STAGE_CHANGE events derived from the row's timestamps. */
  generateEvents?: boolean;
}

export interface GreenhouseParseDiagnostics {
  unknownStages: Record<string, number>;
  unknownSources: Record<string, number>;
  dispositionSources: { rejection_date: number; stage: number; start_date: number; unknown: number };
  /** Rows whose terminal disposition had no source date column, keyed by field. */
  missingTerminalTimestamps: Record<string, number>;
}

export interface GreenhouseParseResult {
  requisitions: Requisition[];
  candidates: Candidate[];
  events: Event[];
  users: User[];
  warnings: string[];
  diagnostics: GreenhouseParseDiagnostics;
  stats: {
    totalRows: number;
    uniqueRequisitions: number;
    uniqueCandidates: number;
    eventsGenerated: number;
  };
}

/**
 * Returns true when the headers match the Greenhouse Mega Report - Candidate
 * Report signature. The detection looks for the specific combination of
 * person-level identifiers, job identifiers, and the "Applied For" column
 * that Greenhouse emits (and that iCIMS / Lever / Workday don't).
 */
export function isGreenhouseMegaReportFormat(headers: string[]): boolean {
  const has = (name: string) => headers.some((h) => h === name);
  return (
    has('Candidate ID') &&
    has('Application ID') &&
    (has('Applied For') || has('Job Name')) &&
    (has('Open Date (Job)') || has('Close Date (Job)') || has('Job ID'))
  );
}

// ---------- Stage mapping ----------------------------------------------------

// Pattern → canonical stage. Order matters: more specific patterns first so
// "Hiring Manager Phone Screen" hits HM_SCREEN before "Phone Screen" hits SCREEN.
const STAGE_PATTERNS: Array<{ pattern: RegExp; stage: CanonicalStage }> = [
  { pattern: /\bhired\b/i, stage: CanonicalStage.HIRED },
  { pattern: /\bwithdr/i, stage: CanonicalStage.WITHDREW },
  { pattern: /\brejected\b/i, stage: CanonicalStage.REJECTED },
  { pattern: /\bdebrief\b|\bfinal\b|\bexecutive\s*review\b/i, stage: CanonicalStage.FINAL },
  { pattern: /\boffer\b/i, stage: CanonicalStage.OFFER },
  { pattern: /\bonsite\b|\bon-site\b|\bpanel\b|\bteam\s*interview\b|\btechnical\s*(interview|screen)\b|\bcoding?\s*(interview|screen|challenge)\b|\btake[\s-]*home\b/i, stage: CanonicalStage.ONSITE },
  // The hiring manager's résumé review is their first look: HM screen (owner decision 2026-10-05, reversing 2026-09-23).
  { pattern: /\b(?:hiring\s*manager|hm)\s*(?:r[eé]sum[eé]\s*)?review\b/i, stage: CanonicalStage.HM_SCREEN },
  { pattern: /\bhiring\s*manager\b|\bhm\s*screen\b|\bhm\s*phone\b/i, stage: CanonicalStage.HM_SCREEN },
  { pattern: /\bphone\s*screen\b|\brecruiter\s*screen\b|\binitial\s*screen\b|\bprescreen\b/i, stage: CanonicalStage.SCREEN },
  { pattern: /\bapplication\s*review\b|\bnew\s*application\b|\bapplied\b/i, stage: CanonicalStage.APPLIED },
  { pattern: /\blead\b|\bprospect\b|\bsourced\b|\bcontacted\b/i, stage: CanonicalStage.LEAD },
];

function mapGreenhouseStage(raw: string): CanonicalStage | null {
  if (!raw) return null;
  for (const { pattern, stage } of STAGE_PATTERNS) {
    if (pattern.test(raw)) return stage;
  }
  return null;
}

// ---------- Source mapping ---------------------------------------------------

// Greenhouse "Source" / "Sourcing Strategy" values vary widely by customer.
// We collapse common ones to the canonical enum and pass everything else
// through unchanged as a free-text source, with the raw value preserved on
// the candidate's raw_source field for downstream enrichment.
const SOURCE_MAP: Array<{ pattern: RegExp; source: CandidateSource }> = [
  { pattern: /referral/i, source: CandidateSource.Referral },
  { pattern: /internal/i, source: CandidateSource.Internal },
  { pattern: /agency|recruiter\s*outreach|search\s*firm/i, source: CandidateSource.Agency },
  { pattern: /sourced|outbound|linkedin\s*recruiter|cold/i, source: CandidateSource.Sourced },
  { pattern: /linkedin|indeed|glassdoor|job\s*board|careers?\s*site|company\s*website|inbound/i, source: CandidateSource.Inbound },
];

function mapGreenhouseSource(raw: string): CandidateSource | string {
  if (!raw) return CandidateSource.Other;
  for (const { pattern, source } of SOURCE_MAP) {
    if (pattern.test(raw)) return source;
  }
  return raw.trim();
}

// ---------- Date parsing -----------------------------------------------------

// excelParser.ts already converts Greenhouse XLSX date serials to ISO yyyy-mm-dd
// strings before this parser sees them. We only need to handle that format plus
// a few defensive fallbacks for CSVs uploaded directly (which may have m/d/yyyy
// from a paste-through Excel save).
function parseDate(raw: string): Date | null {
  const v = (raw ?? '').trim();
  if (!v) return null;
  // ISO yyyy-mm-dd (from our excelParser normalization)
  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(v);
  if (iso) {
    const d = new Date(Date.UTC(+iso[1], +iso[2] - 1, +iso[3]));
    return Number.isNaN(d.getTime()) ? null : d;
  }
  // m/d/yyyy or m/d/yy
  const us = /^(\d{1,2})\/(\d{1,2})\/(\d{2,4})/.exec(v);
  if (us) {
    let year = +us[3];
    if (year < 100) year += year < 50 ? 2000 : 1900;
    const d = new Date(Date.UTC(year, +us[1] - 1, +us[2]));
    return Number.isNaN(d.getTime()) ? null : d;
  }
  const parsed = new Date(v);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

// ---------- ID synthesis -----------------------------------------------------

function slug(s: string): string {
  return s.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

function userIdFor(name: string, role: 'recruiter' | 'hm' | 'sourcer'): string {
  const prefix = role === 'recruiter' ? 'r' : role === 'hm' ? 'hm' : 's';
  return `${prefix}-${slug(name)}`;
}

// ---------- Row → records ----------------------------------------------------

interface RowContext {
  reqs: Map<string, Requisition>;
  candidates: Map<string, Candidate>;
  events: Event[];
  users: Map<string, User>;
  warnings: string[];
  diagnostics: GreenhouseParseDiagnostics;
}

function getOrSynthesizeUser(
  ctx: RowContext,
  name: string | undefined,
  role: 'recruiter' | 'hm' | 'sourcer',
): string | null {
  if (!name) return null;
  const trimmed = name.trim();
  if (!trimmed) return null;
  const userRole =
    role === 'recruiter' ? UserRole.Recruiter : role === 'hm' ? UserRole.HiringManager : UserRole.Sourcer;
  const id = userIdFor(trimmed, role);
  if (!ctx.users.has(id)) {
    ctx.users.set(id, {
      user_id: id,
      name: trimmed,
      role: userRole,
      team: null,
      manager_user_id: null,
      email: null,
    });
  }
  return id;
}

function processRow(row: Record<string, string>, ctx: RowContext): void {
  // ---- Requisition (dedup by Job ID, fall back to Job Name) ----
  const jobId = (row['Job ID'] || row['Job Name'] || row['Applied For'] || '').trim();
  if (!jobId) {
    ctx.warnings.push('Row skipped: missing Job ID / Job Name');
    return;
  }
  const reqId = String(jobId);
  const jobName = (row['Job Name'] || row['Applied For'] || jobId).trim();
  const primaryRecruiterId = getOrSynthesizeUser(ctx, row['Primary Recruiter'], 'recruiter');
  const recruiterId = getOrSynthesizeUser(ctx, row['Recruiter'], 'recruiter');
  // The Mega Report has no hiring-manager column. Never stand the recruiter
  // in for the HM (that attributes HM friction to recruiters); the
  // placeholder is excluded from HM lists by the actionable-HM filter.
  const hiringManagerId = 'hm-unknown';

  const opened = parseDate(row['Open Date (Job)']);
  const closed = parseDate(row['Close Date (Job)']);

  if (!ctx.reqs.has(reqId)) {
    ctx.reqs.set(reqId, {
      req_id: reqId,
      req_title: jobName,
      function: null,
      job_family: null,
      level: null,
      // The report names no workplace type or region; never assumed.
      location_type: null,
      location_region: '',
      location_city: null,
      comp_band_min: null,
      comp_band_max: null,
      opened_at: opened,
      closed_at: closed,
      status: closed ? RequisitionStatus.Closed : RequisitionStatus.Open,
      raw_status: closed ? 'Closed' : 'Open',
      hiring_manager_id: hiringManagerId,
      recruiter_id: primaryRecruiterId || recruiterId || 'r-unknown',
      business_unit: null,
      headcount_type: null,
      priority: null,
      target_start_date: null,
      candidate_slate_required: false,
      search_firm_used: false,
    });
  } else {
    // Fill in fields the first row may have missed.
    const existing = ctx.reqs.get(reqId)!;
    if (!existing.opened_at && opened) existing.opened_at = opened;
    if (!existing.closed_at && closed) {
      existing.closed_at = closed;
      existing.status = RequisitionStatus.Closed;
      existing.raw_status = 'Closed';
    }
  }

  // ---- Candidate ----
  const applicationId = (row['Application ID'] || '').trim();
  const candidateGhId = (row['Candidate ID'] || '').trim();
  if (!applicationId && !candidateGhId) {
    ctx.warnings.push(`Row skipped for req ${reqId}: missing Application ID and Candidate ID`);
    return;
  }
  const candidateId = applicationId || `gh-c-${candidateGhId}`;

  const appliedAt = parseDate(row['Application Date']);
  const offerAt = parseDate(row['Offer Date']) || parseDate(row['Sent']) || parseDate(row['Created (Offer)']);
  // Resolved = the offer decision date. A start date is not an acceptance.
  const offerAcceptedAt = parseDate(row['Resolved']);
  const rejectedAt = parseDate(row['Rejection Date']);
  const rejectionReason = (row['Rejection Reason'] || '').trim();
  // Greenhouse stamps a Rejection Date on candidate-initiated exits too.
  // "Declined"/"they rejected us" means the candidate said no; combined with an
  // Offer Date that is an offer DECLINE, which is a withdrawal that also has to
  // count against accept rate. Without an offer it is a plain withdrawal.
  const { declined: declinedByCandidate, candidateInitiated } = exitByCandidate(rejectionReason);
  const isOfferDecline = Boolean(offerAt && rejectedAt && declinedByCandidate);
  const startDate = parseDate(row['Start Date (Application)']);
  const lastStageChange = parseDate(row['Last Stage Change']);

  const rawStage = (row['Stage'] || '').trim();
  const mappedStage = mapGreenhouseStage(rawStage);
  if (rawStage && !mappedStage) {
    ctx.diagnostics.unknownStages[rawStage] = (ctx.diagnostics.unknownStages[rawStage] ?? 0) + 1;
  }

  // Disposition cascade: a withdrawal stage wins (Greenhouse stamps a
  // Rejection Date on withdrawals too, so checking the date first would
  // relabel every withdrawal as a company rejection), then rejection date,
  // then stage = HIRED, then a candidate start date implies hire, else Active.
  let disposition: CandidateDisposition = CandidateDisposition.Active;
  let hiredAt: Date | null = null;
  if (mappedStage === CanonicalStage.WITHDREW) {
    disposition = CandidateDisposition.Withdrawn;
    ctx.diagnostics.dispositionSources.stage++;
  } else if (rejectedAt && candidateInitiated) {
    disposition = CandidateDisposition.Withdrawn;
    ctx.diagnostics.dispositionSources.rejection_date++;
  } else if (rejectedAt) {
    disposition = CandidateDisposition.Rejected;
    ctx.diagnostics.dispositionSources.rejection_date++;
  } else if (mappedStage === CanonicalStage.HIRED) {
    disposition = CandidateDisposition.Hired;
    // The hire is the accepted offer's decision date, as on the API path
    // (Greenhouse's Mark as hired); the start date is the first day, kept as
    // planned_start_at, and dates the hire only when the offer has none.
    hiredAt = offerAcceptedAt ?? startDate;
    ctx.diagnostics.dispositionSources.stage++;
  } else if (startDate) {
    // Greenhouse sometimes leaves the Stage field unchanged after hire,
    // but a Start Date (Application) is only populated for actual hires.
    disposition = CandidateDisposition.Hired;
    hiredAt = offerAcceptedAt ?? startDate;
    ctx.diagnostics.dispositionSources.start_date++;
  } else {
    ctx.diagnostics.dispositionSources.unknown++;
  }

  // Terminal timestamps. The Rejection Date column was parsed for the
  // disposition and then thrown away; persist it under the field the
  // disposition calls for. Never fabricated — null when the column is blank.
  let rejectedAtOut: Date | null = null;
  let withdrawnAtOut: Date | null = null;
  let offerDeclinedAt: Date | null = null;
  if (disposition === CandidateDisposition.Rejected) {
    rejectedAtOut = rejectedAt;
  } else if (disposition === CandidateDisposition.Withdrawn) {
    withdrawnAtOut = rejectedAt;
    if (isOfferDecline) offerDeclinedAt = rejectedAt;
  }

  const missingTerminalField =
    disposition === CandidateDisposition.Hired && !hiredAt ? 'hired_at'
      : disposition === CandidateDisposition.Rejected && !rejectedAtOut ? 'rejected_at'
        : disposition === CandidateDisposition.Withdrawn && !withdrawnAtOut ? 'withdrawn_at'
          : null;
  if (missingTerminalField) {
    ctx.diagnostics.missingTerminalTimestamps[missingTerminalField] =
      (ctx.diagnostics.missingTerminalTimestamps[missingTerminalField] ?? 0) + 1;
  }

  const rawSource =
    (row['Source'] || row['Sourcing Strategy'] || '').trim();
  const source = mapGreenhouseSource(rawSource);
  if (rawSource && !Object.values(CandidateSource).includes(source as CandidateSource)) {
    ctx.diagnostics.unknownSources[rawSource] = (ctx.diagnostics.unknownSources[rawSource] ?? 0) + 1;
  }

  // Stage timestamps — we only know what Mega Report exposes (no per-interview
  // detail), so we use Last Stage Change as the current-stage timestamp.
  const stageTimestamps: StageTimestamps = {};
  if (offerAt) stageTimestamps.offer_at = offerAt;

  const candidate: Candidate = {
    candidate_id: candidateId,
    req_id: reqId,
    source,
    applied_at: appliedAt,
    first_contacted_at: null,
    current_stage: mappedStage ?? rawStage ?? '',
    current_stage_entered_at: lastStageChange,
    disposition,
    hired_at: hiredAt,
    rejected_at: rejectedAtOut,
    withdrawn_at: withdrawnAtOut,
    offer_extended_at: offerAt,
    offer_accepted_at: disposition === CandidateDisposition.Hired ? offerAcceptedAt : null,
    offer_declined_at: offerDeclinedAt,
    planned_start_at: disposition === CandidateDisposition.Hired ? startDate : null,
    stage_timestamps: stageTimestamps,
    rejection_reason: rejectionReason || null,
    raw_source: rawSource || undefined,
  };
  ctx.candidates.set(candidateId, candidate);

  // ---- Synth one or more events from the row's timestamps ----
  // Order matters; we sort and emit in chronological order so downstream
  // event-based metrics see a clean ordered stream per candidate.
  const eventSeeds: Array<{ at: Date; toStage: CanonicalStage; type: EventType }> = [];
  if (appliedAt) eventSeeds.push({ at: appliedAt, toStage: CanonicalStage.APPLIED, type: EventType.STAGE_CHANGE });
  if (lastStageChange && mappedStage && mappedStage !== CanonicalStage.APPLIED) {
    eventSeeds.push({ at: lastStageChange, toStage: mappedStage, type: EventType.STAGE_CHANGE });
  }
  if (offerAt) eventSeeds.push({ at: offerAt, toStage: CanonicalStage.OFFER, type: EventType.OFFER_EXTENDED });
  if (offerAcceptedAt && disposition === CandidateDisposition.Hired) {
    eventSeeds.push({ at: offerAcceptedAt, toStage: CanonicalStage.OFFER, type: EventType.OFFER_ACCEPTED });
  }
  if (hiredAt) eventSeeds.push({ at: hiredAt, toStage: CanonicalStage.HIRED, type: EventType.STAGE_CHANGE });
  if (offerDeclinedAt) {
    // The candidate declined the offer: a withdrawal that accept rate must see.
    eventSeeds.push({ at: offerDeclinedAt, toStage: CanonicalStage.WITHDREW, type: EventType.OFFER_DECLINED });
  } else if (withdrawnAtOut) {
    eventSeeds.push({ at: withdrawnAtOut, toStage: CanonicalStage.WITHDREW, type: EventType.STAGE_CHANGE });
  } else if (rejectedAtOut) {
    eventSeeds.push({ at: rejectedAtOut, toStage: CanonicalStage.REJECTED, type: EventType.REJECTION_SENT });
  }

  eventSeeds.sort((a, b) => a.at.getTime() - b.at.getTime());
  let prevStage: CanonicalStage | null = null;
  let eventCounter = 0;
  for (const seed of eventSeeds) {
    const ev: Event = {
      event_id: `gh-${candidateId}-${eventCounter++}`,
      candidate_id: candidateId,
      req_id: reqId,
      event_type: seed.type,
      from_stage: prevStage,
      to_stage: seed.toStage,
      actor_user_id: recruiterId || primaryRecruiterId || 'r-unknown',
      event_at: seed.at,
      metadata_json: null,
    };
    ctx.events.push(ev);
    prevStage = seed.toStage;
  }
}

// ---------- Main entry ------------------------------------------------------

export function parseGreenhouseMegaReport(
  csv: string,
  options: GreenhouseParserOptions = {},
): GreenhouseParseResult {
  const ctx: RowContext = {
    reqs: new Map(),
    candidates: new Map(),
    events: [],
    users: new Map(),
    warnings: [],
    diagnostics: {
      unknownStages: {},
      unknownSources: {},
      dispositionSources: { rejection_date: 0, stage: 0, start_date: 0, unknown: 0 },
      missingTerminalTimestamps: {},
    },
  };

  const parsed = Papa.parse<Record<string, string>>(csv, {
    header: true,
    skipEmptyLines: true,
  });
  if (parsed.errors.length > 0) {
    for (const e of parsed.errors.slice(0, 5)) {
      ctx.warnings.push(`CSV parse error${e.row !== undefined ? ` row ${e.row}` : ''}: ${e.message}`);
    }
  }

  const rows = options.maxRows ? parsed.data.slice(0, options.maxRows) : parsed.data;
  let totalRows = 0;
  for (const row of rows) {
    if (!row) continue;
    totalRows++;
    try {
      processRow(row, ctx);
    } catch (err) {
      ctx.warnings.push(`Row ${totalRows} failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  for (const [field, count] of Object.entries(ctx.diagnostics.missingTerminalTimestamps)) {
    ctx.warnings.push(
      `MISSING_TERMINAL_TIMESTAMP: ${count} row(s) have a terminal disposition with no ${field} value in the source — timestamp kept null (never inferred)`,
    );
  }

  // Silence the unused-import warnings for enums that are only used as
  // narrow type-side defaults but referenced via the Requisition shape.
  void JobFunction;
  void HeadcountType;
  void Priority;

  return {
    requisitions: Array.from(ctx.reqs.values()),
    candidates: Array.from(ctx.candidates.values()),
    events: ctx.events,
    users: Array.from(ctx.users.values()),
    warnings: ctx.warnings,
    diagnostics: ctx.diagnostics,
    stats: {
      totalRows,
      uniqueRequisitions: ctx.reqs.size,
      uniqueCandidates: ctx.candidates.size,
      eventsGenerated: ctx.events.length,
    },
  };
}
