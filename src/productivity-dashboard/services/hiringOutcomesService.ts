/**
 * hiringOutcomes — the one account of hiring the Command Center gives.
 *
 * Every Hires surface on the page (the panel's headline and chart, the
 * folded section's summary line, the executive brief's hire count, the
 * drawers behind a bar) reads this value, built once from the same rows: the
 * loaded candidates plus the hires ledger, scoped by the master filters.
 * Before it existed the chart said far more hires for the All range than
 * the summary line above it and the brief, because they counted only
 * the rows the data window had loaded.
 *
 * What a hire is, and when: `isEffectiveHire`, dated by `hired_at`. On
 * Greenhouse rows that is the offer acceptance (decision of 2026-09-21: the
 * accepted offer is the hire event; a start date, when the ATS recorded one,
 * is `planned_start_at` and is reported beside the total as "accepted,
 * awaiting start", never as a hire in a later period). On imported rows it
 * is the hire date the import carried. The caption names which.
 *
 * The comparison is like for like: a range still running is compared with
 * the same number of elapsed days before it, a finished range with the
 * range of the same length before it. No comparison is offered when the
 * prior range reaches back before the first recorded hire, because "vs 0"
 * would then be an artefact of the data's start, not a trend; nor, until the
 * hires ledger is in, when it reaches back before the data window, where
 * only hires on roles still open were loaded.
 */

import { startOfDay, endOfDay, subDays, differenceInCalendarDays, isWithinInterval, format } from 'date-fns';
import type { Candidate } from '../types/entities';
import type { DateRange } from '../types/metrics';
import type { PerOfferPrediction } from './expectedHiresService';
import type { HiresLedgerStatus } from './hiresLedgerService';
import { buildHiresTrend, periodThatFits, periodCount, type HiresPeriod, type HiresTrendResult } from './hiresTrendService';
import { isEffectiveHire } from './enrichment/selectors';
import { isGreenhouseApplicationId } from './atsLinks';
import { startsAfterToday } from './startDay';

/** What the date on a hire means for this data source. */
export type HiresBasis = 'accepted' | 'recorded';

export interface HiresComparison {
  priorRange: DateRange;
  priorTotal: number;
  priorIds: string[];
  /** The selected range is still running, so both sides are cut at the same number of elapsed days. */
  elapsedToDate: boolean;
  /** Days on each side. */
  days: number;
  /** "41 in Aug 1 – 21" */
  label: string;
  /** The prior range alone, "Aug 1 – 21", for a heading that sits over its own count. */
  rangeLabel: string;
}

export interface HiringOutcomes {
  basis: HiresBasis;
  /** One phrase for the caption. */
  basisLabel: string;
  range: DateRange;
  /** The period asked for, and the one drawn: coarser when the range needs more bars than the axis holds. */
  requestedPeriod: HiresPeriod;
  period: HiresPeriod;
  periodNote: string | null;
  completeness: { ledger: HiresLedgerStatus };
  /** Hires in the range. The headline. */
  total: number;
  hiredIds: string[];
  trend: HiresTrendResult;
  comparison: HiresComparison | null;
  /** Hires whose recorded start date is still ahead. Null when this data records no start dates at all. */
  awaitingStart: { count: number; ids: string[] } | null;
  /** Pending offers placed on the axis (a range that reaches today). */
  pending: { count: number; ids: string[] };
  expected: { total: number; ids: string[] };
  /** Pending offers with no qualifying history; on the axis, but adding nothing. */
  unestimated: { count: number; ids: string[] };
}

const PERIOD_LABEL: Record<HiresPeriod, string> = { week: 'Weekly', month: 'Monthly', quarter: 'Quarterly', year: 'Annual' };

export function basisLabelFor(basis: HiresBasis): string {
  return basis === 'accepted' ? 'dated by when they were marked hired' : 'dated by the hire date in the import, else its offer acceptance or start date';
}

/** Greenhouse rows are dated by acceptance; anything imported keeps the date the import carried. */
export function basisForSource(importSource: 'csv' | 'api' | 'demo' | null): HiresBasis {
  return importSource === 'api' ? 'accepted' : 'recorded';
}

/**
 * The basis read from the rows themselves. An org load is stamped 'csv' even
 * when every row came from the Greenhouse sync, so basisForSource never said
 * "offer acceptance" for a Greenhouse org. Every hire carrying a Greenhouse
 * application id means the dates are acceptances; any other hire means the
 * import's own date.
 */
export function basisForCandidates(candidates: ReadonlyArray<Pick<Candidate, 'candidate_id' | 'hired_at'>>): HiresBasis {
  let hires = 0;
  for (const c of candidates) {
    if (!c.hired_at) continue;
    if (!isGreenhouseApplicationId(c.candidate_id)) return 'recorded';
    hires++;
  }
  return hires > 0 ? 'accepted' : 'recorded';
}

/**
 * What counts as a hire in a range: an effective hire (`isEffectiveHire`)
 * whose `hired_at` falls inside it. The headline below and the Recruiter
 * page's Hires tile both count by this, so the two cannot disagree.
 */
export function isHireInRange(c: Candidate, range: DateRange): boolean {
  return !!c.hired_at && isEffectiveHire(c) && isWithinInterval(c.hired_at, { start: range.startDate, end: range.endDate });
}

function fmtRange(start: Date, end: Date): string {
  if (start.getFullYear() !== end.getFullYear()) return `${format(start, 'MMM d, yyyy')} – ${format(end, 'MMM d, yyyy')}`;
  return `${format(start, 'MMM d')} – ${format(end, 'MMM d')}`;
}

export function buildHiringOutcomes(params: {
  /** Ledger-merged, scope-filtered rows: hires and pending offers are counted from these. */
  candidates: Candidate[];
  /** The full loaded set, for the offer decision lag only. */
  historicalCandidates: Candidate[];
  perOffer: PerOfferPrediction[];
  dateRange: DateRange;
  requestedPeriod: HiresPeriod;
  basis: HiresBasis;
  ledgerStatus: HiresLedgerStatus;
  /** The first whole day the admin data window loads; null when there is none. */
  dataWindowStart?: Date | null;
  today?: Date;
}): HiringOutcomes {
  const { candidates, historicalCandidates, perOffer, dateRange, requestedPeriod, basis, ledgerStatus } = params;
  const today = params.today ?? new Date();

  const period = periodThatFits(dateRange, requestedPeriod);
  const periodNote = period === requestedPeriod
    ? null
    : `${PERIOD_LABEL[requestedPeriod]} would need ${periodCount(dateRange, requestedPeriod).toLocaleString()} bars; showing ${PERIOD_LABEL[period].toLowerCase()}`;
  const trend = buildHiresTrend({ candidates, historicalCandidates, perOffer, dateRange, period, today });

  // The headline, from the same rule the buckets use, so the two can never
  // disagree even if an axis is ever cut again.
  const hiredIds: string[] = [];
  const awaitingIds: string[] = [];
  let recordsStart = false;
  let earliestHire: Date | null = null;
  for (const c of candidates) {
    if (c.planned_start_at != null) recordsStart = true;
    if (!c.hired_at || !isEffectiveHire(c)) continue;
    if (earliestHire === null || c.hired_at < earliestHire) earliestHire = c.hired_at;
    if (!isHireInRange(c, dateRange)) continue;
    hiredIds.push(c.candidate_id);
    // By calendar day: a bare start date read as an instant ran a day early west of UTC.
    if (startsAfterToday(c.planned_start_at, today)) awaitingIds.push(c.candidate_id);
  }

  // Like for like: the same number of days immediately before the range,
  // cut at today's elapsed length while the range is still running.
  const live = startOfDay(dateRange.endDate) >= startOfDay(today);
  const effectiveEnd = live && today < dateRange.endDate ? today : dateRange.endDate;
  const days = differenceInCalendarDays(startOfDay(effectiveEnd), startOfDay(dateRange.startDate)) + 1;
  const priorEnd = endOfDay(subDays(startOfDay(dateRange.startDate), 1));
  const priorStart = startOfDay(subDays(startOfDay(dateRange.startDate), days));
  let comparison: HiresComparison | null = null;
  const windowStart = ledgerStatus === 'ready' ? null : params.dataWindowStart ?? null;
  if (earliestHire !== null && priorStart >= startOfDay(earliestHire) && (!windowStart || priorStart >= windowStart)) {
    const priorIds = candidates
      .filter(c => c.hired_at && isEffectiveHire(c) && isWithinInterval(c.hired_at, { start: priorStart, end: priorEnd }))
      .map(c => c.candidate_id);
    comparison = {
      priorRange: { startDate: priorStart, endDate: priorEnd },
      priorTotal: priorIds.length,
      priorIds,
      elapsedToDate: live,
      days,
      label: `${priorIds.length.toLocaleString()} in ${fmtRange(priorStart, priorEnd)}`,
      rangeLabel: fmtRange(priorStart, priorEnd),
    };
  }

  const pendingIds = trend.buckets.flatMap(b => b.pendingOfferIds);
  const unestimated = new Set(perOffer.filter(p => p.dimension === 'none').map(p => p.candidateId));
  const unestimatedIds = pendingIds.filter(id => unestimated.has(id));

  return {
    basis,
    basisLabel: basisLabelFor(basis),
    range: dateRange,
    requestedPeriod,
    period,
    periodNote,
    completeness: { ledger: ledgerStatus },
    total: hiredIds.length,
    hiredIds,
    trend,
    comparison,
    awaitingStart: recordsStart ? { count: awaitingIds.length, ids: awaitingIds } : null,
    pending: { count: pendingIds.length, ids: pendingIds },
    expected: { total: trend.totalExpected, ids: pendingIds.filter(id => !unestimated.has(id)) },
    unestimated: { count: unestimatedIds.length, ids: unestimatedIds },
  };
}
