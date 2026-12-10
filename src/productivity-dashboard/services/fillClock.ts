/**
 * fillClock — the one definition of when a hire's clock started.
 *
 * WHY THIS EXISTS
 * Time to fill was computed in six places with five different formulas, so
 * the same org over the same window could read different values on the
 * Command Center, in Ask PlatoVue and on the Pipeline Health card, all
 * labelled "time to fill".
 *
 * WHY NOT THE REQUISITION'S OPEN DATE
 * The job-level open date is not stable. Once the full opening records are
 * pulled (migration 057), many requisitions carry a job-level `opened_at`
 * LATER than their own first opening, often by months, and none carries an
 * earlier one. It ratchets forward as the opening set changes and never
 * moves back, and many hires sit on those requisitions. An older Greenhouse
 * export of the same jobs shows the same thing: open dates moved forward,
 * never backward, while a same-day export matches exactly — so the movement
 * is the ATS's, not the sync's.
 *
 * WHAT WE USE INSTEAD
 * The opening the hire actually filled. Greenhouse gives every opening its
 * own `opened_at` and, once filled, the `application_id` that filled it; our
 * candidate key is literally `gh-app-<application_id>`, so the join is exact.
 * This is verbatim the start Greenhouse's own Time to Fill report uses: "the
 * time between the opening's open date on a job and the candidate's hire
 * date". It resolves for every hire tied to the opening it filled.
 *
 * NOTHING HERE IS SYNTHESISED. Every rung returns a timestamp the ATS
 * supplied, or null. Estimating a start from the requisition's first
 * application was measured and rejected: forced onto the hires whose open
 * date IS trustworthy it understates the time to fill, and the error
 * scales with pipeline size.
 */

import type { Candidate, Requisition } from '../types/entities';
import { calendarDaysOrNull } from '../../shared/calendarDays';

/** Where a fill clock's start came from. Shown to the user, never guessed. */
export type FillClockSource =
  /** The opening this hire filled, matched by application id. Exact. */
  | 'opening'
  /** The job's only opening, so it is this hire's opening by construction. */
  | 'sole-opening'
  /** The job-level open date, used only when it precedes the application. */
  | 'requisition';

export interface FillClockStart {
  at: Date | null;
  source: FillClockSource | null;
  /**
   * True when the clock started AFTER the candidate had already applied.
   * The elapsed time is real and Greenhouse reports it the same way, but it
   * measures how fast the headcount was opened, not how long the search
   * took. Surfaces should say so rather than blend it in silently.
   */
  startedAfterApplied: boolean;
  /** Plain-language reason when there is no start. Never names a mechanism. */
  reason: string | null;
}

interface OpeningRecord {
  opened_at?: string | null;
  application_id?: string | number | null;
}

const NO_START: FillClockStart = {
  at: null,
  source: null,
  startedAfterApplied: false,
  reason: 'The requisition has no open date on or before this hire.',
};

/** Openings as stored by the sync in `raw_data.openings`. Tolerant of absence. */
function openingsOf(req: Requisition | undefined): OpeningRecord[] {
  const raw = req?.raw_data as { openings?: unknown } | null | undefined;
  return Array.isArray(raw?.openings) ? (raw!.openings as OpeningRecord[]) : [];
}

function toDate(value: string | null | undefined): Date | null {
  if (!value) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

/**
 * The opening this candidate filled, matched on the application id embedded
 * in our candidate key. Returns null when the ATS did not name a filling
 * application — never the "closest" opening, which would be a guess.
 */
export function openingForCandidate(candidate: Candidate, req: Requisition | undefined): Date | null {
  const openings = openingsOf(req);
  if (openings.length === 0) return null;
  const key = candidate.candidate_id;
  for (const o of openings) {
    const appId = o?.application_id;
    if (appId == null) continue;
    if (`gh-app-${appId}` === key) return toDate(o.opened_at);
  }
  return null;
}

/**
 * When this hire's fill clock started, and from which source.
 *
 * The ladder, best first. Each rung is a timestamp the ATS supplied:
 *   1. the opening this hire filled (exact application-id match)
 *   2. the job's only opening, which is therefore this hire's opening
 *   3. the job-level open date, but only when it precedes the application —
 *      a start after the application cannot be this search's start
 *   otherwise: null, and the hire is reported as not measurable
 */
export function fillClockStart(candidate: Candidate, req: Requisition | undefined): FillClockStart {
  const applied = candidate.applied_at ?? null;

  const exact = openingForCandidate(candidate, req);
  if (exact) {
    return {
      at: exact,
      source: 'opening',
      startedAfterApplied: !!applied && exact > applied,
      reason: null,
    };
  }

  const openings = openingsOf(req);
  const first = req?.first_opening_opened_at ?? null;
  if (first && openings.length <= 1) {
    return {
      at: first,
      source: 'sole-opening',
      startedAfterApplied: !!applied && first > applied,
      reason: null,
    };
  }

  // The ATS's own job date, not the earliest-of date opened_at now carries:
  // one that ratcheted past the application is no start for this search.
  const jobOpen = (req?.ats_opened_at !== undefined ? req.ats_opened_at : req?.opened_at) ?? null;
  if (jobOpen && (!applied || jobOpen <= applied)) {
    return { at: jobOpen, source: 'requisition', startedAfterApplied: false, reason: null };
  }

  return NO_START;
}

/**
 * The clock the Plan pages plan with (owner decision, 2026-10-22). The same
 * start, except a hire whose opening was created after they had applied:
 * that opening was set up for someone already in process, so its days to
 * fill measure how fast the headcount was opened, not how long finding them
 * took. Those hires count from their own application instead, a timestamp
 * the ATS supplied. Reported time to fill (Command Center, Ask, reports)
 * keeps the opening start, as Greenhouse counts it.
 */
export function planningClockStart(candidate: Candidate, req: Requisition | undefined): FillClockStart {
  const start = fillClockStart(candidate, req);
  if (start.startedAfterApplied && candidate.applied_at) return { ...start, at: candidate.applied_at };
  return start;
}

/** Calendar days between two instants (shared/calendarDays). Null in, null out. */
function daysBetween(from: Date | null, to: Date | null): number | null {
  return calendarDaysOrNull(to, from);
}

/**
 * Days from the fill clock's start to the hire. Null when there is no
 * start, and null (never 0, never negative) when the ATS's own dates run
 * backwards — that is a data fault to surface, not a fast hire.
 */
export function timeToFillDays(candidate: Candidate, req: Requisition | undefined, clock: 'reported' | 'planning' = 'reported'): number | null {
  if (!candidate.hired_at) return null;
  const start = clock === 'planning' ? planningClockStart(candidate, req) : fillClockStart(candidate, req);
  const days = daysBetween(start.at, candidate.hired_at);
  return days !== null && days >= 0 ? days : null;
}

/**
 * Days from application to hire. Always computable from the candidate alone,
 * so it is immune to every requisition-date problem above. This is the
 * candidate's experience of the process; time to fill is the company's.
 */
export function timeToHireDays(candidate: Candidate): number | null {
  if (!candidate.hired_at || !candidate.applied_at) return null;
  const days = daysBetween(candidate.applied_at, candidate.hired_at);
  return days !== null && days >= 0 ? days : null;
}

export interface FillClockBreakdown {
  /** Days per measurable hire, for the caller to take a median of. */
  days: number[];
  /** Hires considered. */
  hires: number;
  /** Hires with a measurable start. */
  measured: number;
  /** Hires with no start the ATS could supply. */
  notMeasurable: number;
  /** Measured hires whose opening was created after the candidate applied. */
  startedAfterApplied: number;
  /** How many measured hires came from each rung. */
  bySource: Record<FillClockSource, number>;
  /** The candidates behind `measured` and `notMeasurable`, so a count opens its rows. */
  measuredIds: string[];
  notMeasurableIds: string[];
}

/** Summarise a cohort in one pass. The counts are what surfaces report. */
export function summariseFillClock(
  hires: Array<{ candidate: Candidate; req: Requisition | undefined }>,
  /** 'planning' starts a hire whose opening came after their application at that application (planningClockStart). */
  clock: 'reported' | 'planning' = 'reported',
): FillClockBreakdown {
  const out: FillClockBreakdown = {
    days: [],
    hires: hires.length,
    measured: 0,
    notMeasurable: 0,
    startedAfterApplied: 0,
    bySource: { opening: 0, 'sole-opening': 0, requisition: 0 },
    measuredIds: [],
    notMeasurableIds: [],
  };
  for (const { candidate, req } of hires) {
    const start = clock === 'planning' ? planningClockStart(candidate, req) : fillClockStart(candidate, req);
    const days = candidate.hired_at ? daysBetween(start.at, candidate.hired_at) : null;
    if (start.at === null || days === null || days < 0) {
      out.notMeasurable++;
      out.notMeasurableIds.push(candidate.candidate_id);
      continue;
    }
    out.measured++;
    out.measuredIds.push(candidate.candidate_id);
    out.days.push(days);
    if (start.source) out.bySource[start.source]++;
    if (start.startedAfterApplied) out.startedAfterApplied++;
  }
  return out;
}
