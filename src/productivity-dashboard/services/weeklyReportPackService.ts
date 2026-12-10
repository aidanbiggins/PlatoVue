/**
 * weeklyReportPackService
 *
 * The three Greenhouse exports a TA leader forwards to their boss every week,
 * rebuilt from PlatoVue data so the ATS no longer has to be opened:
 *
 *   1. All Offers      — one row per offer the ATS recorded
 *   2. Number of Hires — the weekly hires pivot, one column per week this year
 *   3. Open Reqs       — one row per open requisition
 *
 * The column headers are Greenhouse's own, spelled exactly as its exports
 * spell them, so the recipient opens a file they already know how to read.
 * The values underneath are PlatoVue's, and where PlatoVue's vocabulary
 * differs from Greenhouse's (a candidate DECLINES an offer; Greenhouse writes
 * "Rejected") the honest word is used and the difference is written down on
 * the Notes sheet rather than being quietly papered over.
 *
 * Data truth: a value the source never recorded stays null and reaches the
 * workbook as a blank cell. Nothing here substitutes a zero, a today's-date,
 * or an empty-string placeholder for something unknown. Nothing is derived
 * that the ATS did not record — in particular the superseded ("Deprecated")
 * offer versions and the never-sent drafts that Greenhouse's own export lists
 * are absent, because PlatoVue stores one offer per application and inventing
 * the rest would be fabrication.
 *
 * Windows: the dashboard's dimension filters (function, business unit, job
 * family, level, region, recruiter, hiring manager) are honoured through the
 * same matchers the KPIs use. The date-range filter is deliberately ignored —
 * All Offers and Open Reqs show the whole book, and the hires pivot spans the
 * current year, matching Greenhouse's "Date Hired: Current year" filter.
 *
 * The admin data window: the browser holds the candidates active inside it
 * plus everyone on a still-open req, so older offers and hires on roles
 * closed since are not in the loaded rows. The hires ledger fills in every
 * hire (and so every accepted offer); declined, closed and unanswered offers
 * from before the window stay out, and the Notes sheet says so. Until the
 * ledger is in, a week of the hires pivot that starts before the window is
 * blank, never 0.
 *
 * Pure and deterministic. No I/O, no clock reads: `asOf` is the only "now".
 */

import { looksFinishedLabel, looksFinishedReason } from './enrichment/selectors';
import { addDays, format, startOfWeek } from 'date-fns';
import type { Candidate, Requisition, User } from '../types/entities';
import { CandidateDisposition } from '../types/entities';
import type { MetricFilters } from '../types/metrics';
import {
  reqMatchesMetricFilters,
  candidateMatchesMetricFilters,
} from './metricsEngine';
import { isEffectiveHire, isPlaceholderRecruiterId } from './enrichment/selectors';
import { RequisitionStatus } from '../types/entities';
import { offerOutcomeOf, type OfferOutcome } from './offerAnalysisService';
import { getActiveFilterDescription } from './filterUtils';
import { reqDisplayId } from './reqDisplay';
import { buildOpenReqStatusReport } from './openReqStatusReport';
import type { OpenReqStatusReportInputs } from './openReqStatusReport';
import { calendarDays } from '../../shared/calendarDays';

// ===== TYPES =====

/** One cell. `null` is "the source did not record this" and exports blank. */
export type ReportCell = string | number | Date | null;

export interface ReportSheet {
  /** Worksheet tab name. */
  name: string;
  /** Greenhouse's own headers, in Greenhouse's own order. */
  columns: string[];
  columnWidths?: number[];
  rows: ReportCell[][];
}

export interface WeeklyReportPack {
  allOffers: ReportSheet;
  numberOfHires: ReportSheet;
  openReqs: ReportSheet;
  openReqStatus?: ReportSheet;
  notes: ReportSheet;
  /** Workbook order: the three reports, then the notes. */
  sheets: ReportSheet[];
  meta: {
    asOf: Date;
    /** Calendar year the hires pivot covers. */
    year: number;
    /** Column labels of the hires pivot, in order. */
    weekLabels: string[];
  };
}

export interface WeeklyReportPackInputs {
  operationalInventory?: Pick<OpenReqStatusReportInputs, 'events' | 'config' | 'loadedAt'>;
  requisitions: Requisition[];
  candidates: Candidate[];
  users: User[];
  /** Dimension filters are applied; `filters.dateRange` is ignored. */
  filters: MetricFilters;
  /** "Now" for the pack. */
  asOf: Date;
  /**
   * Where the admin data window starts (dataWindowCutoff); null or absent
   * when everything is loaded. Offers and hires before it on roles closed
   * since are not all in `candidates`.
   */
  dataWindowStart?: Date | null;
  /**
   * True when `candidates` carries every hire on record (the hires ledger
   * merged with the loaded rows): accepted offers and the hires pivot are
   * then complete whatever the window says.
   */
  hireHistoryComplete?: boolean;
  /**
   * Privacy mode. When supplied, every person's name passes through this
   * before it reaches a cell, so the workbook carries exactly what the screen
   * carries. Applied to the whole name before it is split into first/last, so
   * one person never turns into two different pseudonyms.
   */
  maskName?: (value: string) => string;
}

// ===== SHEET NAMES =====

export const SHEET_ALL_OFFERS = 'All Offers';
export const SHEET_NUMBER_OF_HIRES = 'Number of Hires';
export const SHEET_OPEN_REQS = 'Open Reqs';
export const SHEET_NOTES = 'Notes';

// ===== COLUMNS (Greenhouse's own headers — do not "tidy" these) =====

// No name columns: the workbook identifies a candidate by Application ID only.
export const ALL_OFFERS_COLUMNS = [
  'Application ID',
  'Job Name',
  'Requisition ID',
  'Opening ID',
  'Source',
  'Credited To',
  'Department',
  'Offices',
  'Recruiter',
  'Status (Offer)',
  'Compensation',
  'Exempt Status',
  'Start Date (Application)',
  'Offer Date',
  'Resolved',
  'Resume Anonymized (Candidate)',
  'Status',
  'Cost Center',
  'Additional Headcount or Replacement',
  'Business Unit',
  'Hiring Manager',
  'Hiring Managers',
];

export const OPEN_REQS_COLUMNS = [
  'Status (Job)',
  'Job Board Status',
  'Primary Recruiter',
  'Requisition ID',
  'Job Name',
  'Hiring Managers',
  'Open Date (Job)',
  'Openings',
  'Exempt Status',
  'Active Candidates',
  'Days Open (Job)',
  'Additional Headcount or Replacement',
  // PlatoVue's own read of the req, so the list can match the ATS and still
  // say which reqs the dashboard treats as effectively filled or closed.
  'PlatoVue Status',
];

export const HIRES_FIXED_COLUMNS = ['Job', 'Requisition ID'];

/** Greenhouse's own footer row label on the hires pivot. */
export const HIRES_TOTAL_LABEL = 'Total';

// ===== SMALL HELPERS =====

function clean(value: unknown): string | null {
  if (value == null) return null;
  const s = String(value).trim();
  return s.length > 0 ? s : null;
}

/**
 * A job custom field off the ATS row. The Greenhouse sync stores scalars
 * under `raw_data.custom_fields`; selects can also arrive as { value } or
 * { name }. Anything else is treated as not recorded.
 */
export function reqCustomField(
  req: Pick<Requisition, 'raw_data'> | undefined,
  key: string
): string | null {
  const raw = req?.raw_data;
  if (!raw || typeof raw !== 'object') return null;
  const custom = (raw as { custom_fields?: unknown }).custom_fields;
  if (!custom || typeof custom !== 'object') return null;
  const value = (custom as Record<string, unknown>)[key];
  if (value && typeof value === 'object') {
    const o = value as { value?: unknown; name?: unknown };
    return clean(o.value ?? o.name);
  }
  return clean(value);
}

function rawArray(req: Pick<Requisition, 'raw_data'> | undefined, key: string): unknown[] | null {
  const raw = req?.raw_data;
  if (!raw || typeof raw !== 'object') return null;
  const value = (raw as Record<string, unknown>)[key];
  return Array.isArray(value) ? value : null;
}

/** First opening id the ATS recorded for the job, or null. */
export function firstOpeningId(req: Pick<Requisition, 'raw_data'> | undefined): string | null {
  const ids = rawArray(req, 'opening_ids');
  if (!ids) return null;
  for (const id of ids) {
    const v = clean(id);
    if (v) return v;
  }
  return null;
}

/**
 * How many openings the job has.
 *
 * `openings_count` is the synced column (Greenhouse `job.openings.length`).
 * Tenants whose sync predates that column still carry one entry per opening
 * in `raw_data.opening_ids`, so its length answers the same question. Neither
 * present means the source never said — blank, not 1.
 */
export function openingsCountOf(
  req: Pick<Requisition, 'openings_count' | 'raw_data'> | undefined
): number | null {
  const synced = req?.openings_count;
  if (typeof synced === 'number' && Number.isFinite(synced)) return synced;
  const ids = rawArray(req, 'opening_ids');
  return ids && ids.length > 0 ? ids.length : null;
}

/** Office names the ATS recorded for the job, joined the way Greenhouse joins them. */
export function officesOf(req: Pick<Requisition, 'raw_data' | 'location_city'> | undefined): string | null {
  const offices = rawArray(req, 'offices');
  if (offices) {
    const names = offices.map(clean).filter((v): v is string => v != null);
    if (names.length > 0) return names.join(', ');
  }
  // No office list on the row: the single office the sync flattened onto the
  // req is the same fact, not a guess.
  return clean(req?.location_city);
}

/**
 * Greenhouse's export carries the ATS's own numeric application id. PlatoVue
 * keys the row as `gh-app-<id>`, so the number is recoverable; any other id
 * shape (a CSV import, a synthesized key) is passed through as-is rather than
 * being coerced into a number it never was.
 */
export function applicationIdOf(candidateId: string): string | number {
  const m = /^gh-app-(\d+)$/.exec(candidateId);
  if (!m) return candidateId;
  const n = Number(m[1]);
  return Number.isSafeInteger(n) ? n : m[1];
}

/** "Ada Lovelace" -> ["Ada", "Lovelace"]. A blank name stays blank on both sides. */
export function splitPersonName(name: string | null | undefined): [string | null, string | null] {
  const t = clean(name);
  if (!t) return [null, null];
  const i = t.indexOf(' ');
  if (i < 0) return [t, null];
  return [t.slice(0, i), clean(t.slice(i + 1))];
}

/**
 * Money the way a Greenhouse export writes it: "$120,000.00", "$25.00".
 * A missing amount stays blank — a compensation of 0 is not a stand-in for
 * "the ATS did not record one".
 */
export function formatCompensation(
  amount: number | null | undefined,
  currency: string | null | undefined
): string | null {
  if (amount == null || !Number.isFinite(amount)) return null;
  const code = clean(currency)?.toUpperCase() ?? 'USD';
  if (/^[A-Z]{3}$/.test(code)) {
    try {
      return new Intl.NumberFormat('en-US', {
        style: 'currency',
        currency: code,
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      }).format(amount);
    } catch {
      // Fall through to the plain form below.
    }
  }
  return `${code} ${amount.toFixed(2)}`;
}

/**
 * Whether the ATS recorded an offer on this application at all.
 *
 * A send date is the usual evidence, but it is not the only one: in Greenhouse
 * data many offers carry an accept or decline date and no send date,
 * because the ATS resolved the offer without ever stamping when it went out.
 * Dropping those would understate the offer book against the
 * Greenhouse export the leader is used to. They are listed, with a blank
 * Offer Date — a blank says "not recorded", which is the truth. A candidate
 * with no offer field at all is not an offer record and is not listed.
 */
export function hasOfferRecord(
  c: Pick<Candidate, 'offer_extended_at' | 'offer_accepted_at' | 'offer_declined_at'>
): boolean {
  return Boolean(c.offer_extended_at || c.offer_accepted_at || c.offer_declined_at);
}

/** Accepted / Declined / Closed / Sent, from the app-wide definition of an offer's fate. */
export function offerStatusLabel(outcome: OfferOutcome): string {
  if (outcome === 'accepted') return 'Accepted';
  if (outcome === 'declined') return 'Declined';
  if (outcome === 'closed') return 'Closed';
  return 'Sent';
}

/**
 * The column label for a week: "Week of <its Monday>". Weeks run Monday to
 * Sunday everywhere in PlatoVue, which is also how Greenhouse's own weekly
 * export labels its columns, so the pack's columns line up with the
 * Greenhouse file one to one.
 */
export function weekColumnLabel(weekStart: Date): string {
  return `Week of ${format(weekStart, 'MMM d')}`;
}

function userNameLookup(users: User[]): (id: string | null | undefined) => string | null {
  const byId = new Map(users.map((u) => [u.user_id, u.name]));
  return (id) => {
    if (!id || isPlaceholderRecruiterId(id)) return null;
    return clean(byId.get(id));
  };
}

// ===== BUILD =====

export function buildWeeklyReportPack(inputs: WeeklyReportPackInputs): WeeklyReportPack {
  const { requisitions, candidates, users, filters, asOf, maskName } = inputs;

  const reqById = new Map(requisitions.map((r) => [r.req_id, r]));
  const rawName = userNameLookup(users);
  const person = (value: string | null): string | null => {
    if (!value) return null;
    return maskName ? clean(maskName(value)) : value;
  };
  const personById = (id: string | null | undefined): string | null => person(rawName(id));

  // One cohort for the whole pack: the reqs and candidates the dashboard's
  // dimension filters keep. The date range is deliberately dropped — the boss
  // gets the whole picture, not the slice the screen happens to be showing.
  const filteredReqs = requisitions.filter((r) => reqMatchesMetricFilters(r, filters));
  const cohort = candidates.filter((c) =>
    candidateMatchesMetricFilters(c, reqById.get(c.req_id), filters)
  );

  const windowStart = inputs.dataWindowStart ?? null;
  // Hires are complete from here on; null when they are complete throughout.
  const hiresCompleteFrom = inputs.hireHistoryComplete ? null : windowStart;

  const allOffers = buildAllOffersSheet(cohort, reqById, personById);
  const { sheet: numberOfHires, weekLabels, firstCompleteWeek } = buildNumberOfHiresSheet(cohort, filteredReqs, asOf, hiresCompleteFrom);
  const openReqs = buildOpenReqsSheet(filteredReqs, cohort, personById, asOf);
  const openReqStatus = inputs.operationalInventory ? buildOpenReqStatusReport({ requisitions, candidates, users, filters, asOf, maskName, ...inputs.operationalInventory }) : undefined;
  const notes = buildNotesSheet({
    asOf,
    year: asOf.getFullYear(),
    filters,
    masked: Boolean(maskName),
    offerRows: allOffers.rows.length,
    hireRows: numberOfHires.rows.length,
    openRows: openReqs.rows.length,
    windowStart,
    hireHistoryComplete: Boolean(inputs.hireHistoryComplete),
    firstCompleteWeek,
  });

  if (openReqStatus) notes.rows.push(
    ['Open Req Status', 'Current operational inventory, assessed at the workbook date; not a reconstruction of last week. Open requisitions only; paused roles excluded.'],
    ['Open Req Status', 'Uses the Open Req Status master dimension filters, including selected secondary hiring-manager accounts. Candidate source and reporting-period dates do not narrow this requisition inventory.'],
    ['Open Req Status', 'Remaining openings excludes assigned and closed openings. Unknown remains blank, not zero. ATS opening records is reported capacity, not remaining demand.'],
    ['Open Req Status', 'Active unaccepted applications excludes accepted offers and deduplicates application IDs. It is not a unique-person count.'],
    ['Open Req Status', 'Operational condition is evidence to investigate, not delivery confidence. No forecast or actual-start guarantee is provided.'],
    ['Open Req Status', 'The legacy Open Reqs sheet retains its existing Greenhouse-compatible columns and primary-manager cohort. The operational sheet uses the Open Req Status definitions, so counts can differ.'],
  );

  return {
    allOffers,
    numberOfHires,
    openReqs,
    notes,
    ...(openReqStatus ? { openReqStatus } : {}),
    sheets: [allOffers, numberOfHires, openReqs, ...(openReqStatus ? [openReqStatus] : []), notes],
    meta: { asOf, year: asOf.getFullYear(), weekLabels },
  };
}

// ===== SHEET 1: ALL OFFERS =====

function buildAllOffersSheet(
  cohort: Candidate[],
  reqById: Map<string, Requisition>,
  personById: (id: string | null | undefined) => string | null
): ReportSheet {
  const rows: ReportCell[][] = [];

  for (const c of cohort) {
    if (!hasOfferRecord(c)) continue;
    const req = reqById.get(c.req_id);
    if (!req) continue;

    const { outcome, resolvedAt } = offerOutcomeOf(c);
    const hmName = personById(req.hiring_manager_id);

    rows.push([
      applicationIdOf(c.candidate_id),
      clean(req.req_title),
      reqDisplayId(req),
      firstOpeningId(req),
      clean(c.source),
      personById(c.sourced_by_id ?? c.credited_to_id),
      clean(req.function as string | null),
      officesOf(req),
      personById(req.recruiter_id),
      offerStatusLabel(outcome),
      formatCompensation(c.offer_base_salary, c.offer_currency),
      reqCustomField(req, 'exempt_status'),
      c.hired_at ?? null,
      // Blank when the ATS resolved the offer without stamping when it went out.
      c.offer_extended_at ?? null,
      resolvedAt,
      // Greenhouse's anonymized-resume flag is not synced. Blank, never false.
      null,
      clean(c.raw_status) ?? clean(c.disposition),
      reqCustomField(req, 'cost_center'),
      reqCustomField(req, 'additional_headcount_or_replacement'),
      clean(req.business_unit),
      hmName,
      hmName,
    ]);
  }

  // Newest offer first; offers with no recorded send date sort last rather
  // than being dated. Stable tiebreak so two runs produce identical files.
  const offerDateIdx = ALL_OFFERS_COLUMNS.indexOf('Offer Date');
  const appIdIdx = ALL_OFFERS_COLUMNS.indexOf('Application ID');
  rows.sort((a, b) => {
    const ad = a[offerDateIdx] as Date | null;
    const bd = b[offerDateIdx] as Date | null;
    if (ad && bd && ad.getTime() !== bd.getTime()) return bd.getTime() - ad.getTime();
    if (ad && !bd) return -1;
    if (!ad && bd) return 1;
    return String(a[appIdIdx]).localeCompare(String(b[appIdIdx]));
  });

  return { name: SHEET_ALL_OFFERS, columns: ALL_OFFERS_COLUMNS, rows };
}

// ===== SHEET 2: NUMBER OF HIRES =====

function buildNumberOfHiresSheet(
  cohort: Candidate[],
  filteredReqs: Requisition[],
  asOf: Date,
  hiresCompleteFrom: Date | null = null
): { sheet: ReportSheet; weekLabels: string[]; firstCompleteWeek: Date | null } {
  const year = asOf.getFullYear();

  // The grid runs from the week that contains 1 January to the week that
  // contains `asOf`. The first column can begin in the previous December;
  // only hires dated inside `year` are counted, so that column reports what
  // Greenhouse's "Date Hired: Current year" filter reports for the same week.
  const firstWeek = startOfWeek(new Date(year, 0, 1));
  const lastWeek = startOfWeek(asOf);
  const weekStarts: Date[] = [];
  for (let d = firstWeek; d.getTime() <= lastWeek.getTime(); d = addDays(d, 7)) {
    weekStarts.push(d);
  }
  const weekLabels = weekStarts.map(weekColumnLabel);
  const weekIndex = new Map(weekStarts.map((d, i) => [d.getTime(), i]));

  // A hire with no hire date cannot be placed in a week. It is not counted
  // here and it is not moved to "today".
  const counts = new Map<string, number[]>();
  for (const c of cohort) {
    if (!isEffectiveHire(c) || !c.hired_at) continue;
    if (c.hired_at.getFullYear() !== year) continue;
    const col = weekIndex.get(startOfWeek(c.hired_at).getTime());
    if (col === undefined) continue;
    let row = counts.get(c.req_id);
    if (!row) {
      row = new Array<number>(weekStarts.length).fill(0);
      counts.set(c.req_id, row);
    }
    row[col] += 1;
  }

  const ordered = [...filteredReqs].sort((a, b) => {
    const byTitle = (a.req_title ?? '').localeCompare(b.req_title ?? '');
    return byTitle !== 0 ? byTitle : reqDisplayId(a).localeCompare(reqDisplayId(b));
  });

  // A week that starts before the hires are complete would undercount: its
  // cells, Total included, are blank rather than a zero nobody measured.
  // A column counts only hires dated in the year, so the first one starts at
  // 1 January whatever its Monday: judge each by the first date it counts.
  const yearStart = new Date(asOf.getFullYear(), 0, 1);
  const known = weekStarts.map((d) => !hiresCompleteFrom || (d < yearStart ? yearStart : d) >= hiresCompleteFrom);
  const firstCompleteIdx = known.indexOf(true);
  // Named for the note; null when no week is blank.
  const firstCompleteWeek = firstCompleteIdx === 0
    ? null
    : firstCompleteIdx > 0 ? weekStarts[firstCompleteIdx] : addDays(lastWeek, 7);
  const blankUnknown = (weekly: number[]): ReportCell[] => weekly.map((n, i) => (known[i] ? n : null));

  const totals = new Array<number>(weekStarts.length).fill(0);
  const rows: ReportCell[][] = ordered.map((req) => {
    const weekly = counts.get(req.req_id) ?? new Array<number>(weekStarts.length).fill(0);
    for (let i = 0; i < weekly.length; i += 1) totals[i] += weekly[i];
    return [clean(req.req_title), clean(req.req_number), ...blankUnknown(weekly)];
  });

  // Greenhouse's own footer row.
  rows.push([HIRES_TOTAL_LABEL, null, ...blankUnknown(totals)]);

  return {
    sheet: {
      name: SHEET_NUMBER_OF_HIRES,
      columns: [...HIRES_FIXED_COLUMNS, ...weekLabels],
      rows,
    },
    weekLabels,
    firstCompleteWeek,
  };
}

// ===== SHEET 3: OPEN REQS =====

function buildOpenReqsSheet(
  filteredReqs: Requisition[],
  cohort: Candidate[],
  personById: (id: string | null | undefined) => string | null,
  asOf: Date
): ReportSheet {
  const activeByReq = new Map<string, number>();
  for (const c of cohort) {
    if (c.disposition !== CandidateDisposition.Active) continue;
    activeByReq.set(c.req_id, (activeByReq.get(c.req_id) ?? 0) + 1);
  }

  // The Greenhouse export lists every req the ATS calls Open. PlatoVue's
  // enrichment demotes some of those (hired against, or long dead) — that
  // difference is shown in the PlatoVue Status column, not hidden by the filter.
  const open = filteredReqs
    .filter((r) => r.status === RequisitionStatus.Open)
    .sort((a, b) => {
      const byTitle = (a.req_title ?? '').localeCompare(b.req_title ?? '');
      return byTitle !== 0 ? byTitle : reqDisplayId(a).localeCompare(reqDisplayId(b));
    });

  const rows: ReportCell[][] = open.map((req) => [
    'Open',
    // Greenhouse's job-board posting state is not synced. Blank, not "Offline".
    null,
    personById(req.recruiter_id),
    clean(req.req_number),
    clean(req.req_title),
    personById(req.hiring_manager_id),
    req.opened_at ?? null,
    openingsCountOf(req),
    reqCustomField(req, 'exempt_status'),
    activeByReq.get(req.req_id) ?? 0,
    // No open date, no age. Days open is not measured from "today".
    req.opened_at ? calendarDays(asOf, req.opened_at) : null,
    reqCustomField(req, 'additional_headcount_or_replacement'),
    platoVueStatusLabel(req),
  ]);

  return { name: SHEET_OPEN_REQS, columns: OPEN_REQS_COLUMNS, rows };
}

/** PlatoVue's read of an ATS-open req: counted as open, and flagged when it looks finished (the Open req status flag). */
function platoVueStatusLabel(req: Requisition): string {
  const finished = looksFinishedReason(req);
  return finished ? looksFinishedLabel(finished) : 'Open';
}

// ===== SHEET 4: NOTES =====

function buildNotesSheet(args: {
  asOf: Date;
  year: number;
  filters: MetricFilters;
  masked: boolean;
  offerRows: number;
  hireRows: number;
  openRows: number;
  windowStart: Date | null;
  hireHistoryComplete: boolean;
  /** First week of the hires pivot with complete hires; null when no week is blank. */
  firstCompleteWeek: Date | null;
}): ReportSheet {
  const { asOf, year, filters, masked, offerRows, hireRows, openRows, windowStart, hireHistoryComplete, firstCompleteWeek } = args;
  const scope = getActiveFilterDescription(filters);
  const windowDate = windowStart ? format(windowStart, 'd MMM yyyy') : null;

  // What the offer list holds. The loaded rows stop at the admin data window;
  // the hires ledger brings back every hire, so every accepted offer, but not
  // the offers that were never accepted.
  const offerCoverage: ReportCell[][] = !windowDate
    ? [['All Offers', 'The dashboard date range is ignored here: every offer on record is listed.']]
    : hireHistoryComplete
      ? [
        ['All Offers', 'The dashboard date range is ignored here. Every offer that became a hire is listed.'],
        ['All Offers', `Other offers made before ${windowDate} on roles closed since (declined, closed, still out, or accepted but never hired) are outside the admin data window, so they are not all listed.`],
      ]
      : [
        ['All Offers', 'The dashboard date range is ignored here.'],
        ['All Offers', `Offers made before ${windowDate} on roles closed since, accepted ones included, are outside the admin data window, so they are not all listed. The full hire history had not loaded when this workbook was built.`],
      ];

  const rows: ReportCell[][] = [
    ['Workbook', `Generated by PlatoVue on ${format(asOf, 'd MMM yyyy')}. Column headers match the Greenhouse exports this pack replaces.`],
    ['Workbook', 'A blank cell means the source recorded no value. A blank is never a zero.'],
    ['Workbook', scope || 'No dimension filters applied — the whole organisation is included.'],
    ['All Offers', 'Status (Offer) reads Accepted, Declined or Sent. Declined = candidate declined; Greenhouse labels this Rejected.'],
    ['All Offers', 'One row per offer the ATS recorded, one per application. Superseded offer versions are not listed.'],
    ['All Offers', 'Offer Date is blank when the ATS resolved the offer without recording when it went out.'],
    ...offerCoverage,
    ['All Offers', 'Resume Anonymized (Candidate) is blank — PlatoVue does not sync that flag.'],
    ['All Offers', `${offerRows} offer${offerRows === 1 ? '' : 's'} listed.`],
    ['Number of Hires', `Hires dated in ${year}. A hire with no hire date in the ATS is not counted.`],
    ['Number of Hires', 'Weeks run Monday to Sunday. Each column is labelled with its Monday, the way Greenhouse labels its weekly export.'],
    ...(firstCompleteWeek && windowDate
      ? [['Number of Hires', `Weeks before ${weekColumnLabel(firstCompleteWeek)} are blank, not zero: hires before ${windowDate} on roles closed since are outside the admin data window, and the full hire history had not loaded when this workbook was built.`] as ReportCell[]]
      : []),
    ['Number of Hires', `${Math.max(hireRows - 1, 0)} job${hireRows - 1 === 1 ? '' : 's'} listed, plus a Total row.`],
    ['Open Reqs', 'Job Board Status is blank — PlatoVue does not sync a job’s posting state from Greenhouse.'],
    ['Open Reqs', 'Openings comes from the ATS opening list; blank when the source recorded none.'],
    ['Open Reqs', 'The dashboard date range is ignored here: every req the ATS marks Open is listed.'],
    ['Open Reqs', 'PlatoVue Status shows where the dashboard disagrees with the ATS: a req hired against or with no activity is Filled or Closed there and is not counted as open on the dashboard.'],
    ['Open Reqs', `${openRows} open requisition${openRows === 1 ? '' : 's'} listed.`],
  ];

  if (masked) {
    rows.push(['Workbook', 'Privacy mode was on: every person’s name is replaced with a stable pseudonym, exactly as on screen.']);
  }

  return { name: SHEET_NOTES, columns: ['Sheet', 'Note'], rows };
}
