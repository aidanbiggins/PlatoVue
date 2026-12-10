// hiresTrendService
//
// Hires per period (week / month / quarter / year) for the Command Center,
// plus the expected hires still sitting in pending offers.
//
// Actual hires: candidates with a real hired_at inside the date range
// (isEffectiveHire, so non-recruited hires are excluded like everywhere else).
//
// Expected hires: each pending offer contributes its per-offer accept
// probability from expectedHiresService, placed in the period the decision
// is likely to land: offer_extended_at + the org's own median
// offer-to-accept lag, never earlier than today. When fewer than
// MIN_LAG_SAMPLE resolved offers exist to measure the lag, the offer is
// placed in today's period rather than using an invented number.
//
// A forecast belongs to a range that is still running, judged at the
// period's grain: a range ending in the current month or week is in
// progress. A range that ended in an earlier period gets no expected series
// and no axis past its own end: placing today's pending offers at "today"
// once dragged a 2022 selection out to 2026 and off every hire it was meant
// to show.

import { startOfWeek, startOfMonth, startOfQuarter, startOfYear, addWeeks, addMonths, addQuarters, addYears, endOfDay, format, isWithinInterval } from 'date-fns';
import { calendarDays } from '../../shared/calendarDays';
import { RequisitionStatus, type Candidate, type Requisition } from '../types/entities';
import type { DateRange } from '../types/metrics';
import type { PerOfferPrediction } from './expectedHiresService';
import { isEffectiveHire } from './enrichment/selectors';

export type HiresPeriod = 'week' | 'month' | 'quarter' | 'year';

export interface HiresPeriodBucket {
  periodStart: Date;
  /** Last day of the period (inclusive). */
  periodEnd: Date;
  label: string;
  /** Full span, e.g. "Aug 30 – Sep 5" for a week; used in tooltips. */
  rangeLabel: string;
  /** Period contains today and is not over yet. */
  isCurrent: boolean;
  /** Candidates hired in this period. */
  hires: number;
  /** Sum of accept probabilities for pending offers expected to resolve in this period. */
  expected: number;
  /** Number of pending offers behind `expected`. */
  pendingOffers: number;
  /** Period starts after today (only expected hires can land here). */
  isFuture: boolean;
  /**
   * The days of this period inside the selected range, when the range cuts
   * it (a 90-day range that starts Jun 30 holds one day of June). The label
   * then names those days, so a short stub never reads as a quiet month.
   * Null when the whole period is in range (or it is the period under way).
   */
  inRange: { from: Date; to: Date } | null;
  /** The candidates counted in `hires`. Evidence: a bar opens these. */
  hiredIds: string[];
  /** The pending offers behind `expected`, placed in this period. Evidence. */
  pendingOfferIds: string[];
}

export interface HiresTrendResult {
  buckets: HiresPeriodBucket[];
  totalHires: number;
  totalExpected: number;
  pendingOffers: number;
  /** Median days from offer extended to accepted, or null when too few resolved offers. */
  medianDecisionDays: number | null;
  /** Pending offers whose usual decision time had already passed, so they sit in the period under way. */
  placedNow: number;
  /** The earliest hire (effective) or offer extended among the candidates given, whatever the range; null when there is none. Pace starts here. */
  firstRecordAt: Date | null;
  /**
   * Set when the range needs more periods than the axis can hold. The axis
   * then shows the most recent `shownPeriods`, and the caption says so: a
   * cut axis with no word made a 2024 week read as the present.
   */
  truncated: { totalPeriods: number; shownPeriods: number; shownFrom: Date; shownHires: number } | null;
}

export const MIN_LAG_SAMPLE = 5;
/** Bars the axis can hold before labels and bars stop being readable. A display limit, not a metric. */
export const MAX_BUCKETS = 130;
const PERIOD_ORDER: HiresPeriod[] = ['week', 'month', 'quarter', 'year'];

const periodStart: Record<HiresPeriod, (d: Date) => Date> = {
  week: (d) => startOfWeek(d),
  month: (d) => startOfMonth(d),
  quarter: (d) => startOfQuarter(d),
  year: (d) => startOfYear(d),
};

const periodNext: Record<HiresPeriod, (d: Date) => Date> = {
  week: (d) => addWeeks(d, 1),
  month: (d) => addMonths(d, 1),
  quarter: (d) => addQuarters(d, 1),
  year: (d) => addYears(d, 1),
};

export function formatPeriodRange(start: Date, end: Date, period: HiresPeriod): string {
  if (period === 'week') {
    // A week without its year read as last week when it was two years ago.
    if (start.getFullYear() !== end.getFullYear()) return `${format(start, 'MMM d, yyyy')} – ${format(end, 'MMM d, yyyy')}`;
    const sameMonth = start.getMonth() === end.getMonth();
    return sameMonth ? `${format(start, 'MMM d')} – ${format(end, 'd, yyyy')}` : `${format(start, 'MMM d')} – ${format(end, 'MMM d, yyyy')}`;
  }
  return formatPeriodLabel(start, period);
}

export function formatPeriodLabel(d: Date, period: HiresPeriod, withYear = false): string {
  switch (period) {
    case 'week': return format(d, withYear ? "MMM d ''yy" : 'MMM d');
    case 'month': return format(d, 'MMM yyyy');
    case 'quarter': return `Q${Math.floor(d.getMonth() / 3) + 1} ${d.getFullYear()}`;
    case 'year': return format(d, 'yyyy');
  }
}

/** "Jun 30", "Jun 15 – 30", "Jun 30 – Jul 5": the days of a period a range actually holds. */
export function formatSpan(from: Date, to: Date): string {
  if (from.getFullYear() !== to.getFullYear()) return `${format(from, 'MMM d, yyyy')} – ${format(to, 'MMM d, yyyy')}`;
  if (format(from, 'yyyy-MM-dd') === format(to, 'yyyy-MM-dd')) return format(from, 'MMM d');
  return from.getMonth() === to.getMonth() ? `${format(from, 'MMM d')} – ${format(to, 'd')}` : `${format(from, 'MMM d')} – ${format(to, 'MMM d')}`;
}

/** Periods the range spans at this granularity, counted the way the axis will draw them. */
export function periodCount(dateRange: DateRange, period: HiresPeriod): number {
  const next = periodNext[period];
  let n = 0;
  for (let cursor = periodStart[period](dateRange.startDate); cursor <= dateRange.endDate && n < MAX_BUCKETS * 40; cursor = next(cursor)) n++;
  return n;
}

/**
 * The finest period at or above `requested` whose bars fit the axis. The
 * range is never cut to fit a period; the period is coarsened to fit the
 * range, and the caption says so.
 */
export function periodThatFits(dateRange: DateRange, requested: HiresPeriod): HiresPeriod {
  for (const p of PERIOD_ORDER.slice(PERIOD_ORDER.indexOf(requested))) {
    if (periodCount(dateRange, p) <= MAX_BUCKETS) return p;
  }
  return 'year';
}

/** Weeks the default reads at: half a year (up to 28 week columns), so the 30, 60, 90 day and 6 month ranges all open weekly. */
const DEFAULT_WEEKLY_MAX = 28;

/**
 * The period a range reads best at, before the reader picks one: weeks for
 * half a year or less, months up to two years, quarters beyond. Display
 * defaults only; every period stays one click away.
 */
export function defaultPeriodFor(dateRange: DateRange): HiresPeriod {
  if (periodCount(dateRange, 'week') <= DEFAULT_WEEKLY_MAX) return 'week';
  if (periodCount(dateRange, 'month') <= 24) return 'month';
  return 'quarter';
}

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/** Median offer-extended → offer-accepted lag from resolved offers. */
export function medianOfferDecisionDays(candidates: Candidate[]): number | null {
  const lags: number[] = [];
  for (const c of candidates) {
    if (!c.offer_extended_at || !c.offer_accepted_at) continue;
    const days = calendarDays(c.offer_accepted_at, c.offer_extended_at);
    if (days >= 0) lags.push(days);
  }
  if (lags.length < MIN_LAG_SAMPLE) return null;
  return median(lags);
}

/**
 * The pace behind the bars: the average per complete period and a straight
 * least-squares trend through them. Periods the date range cuts short, the
 * period under way and periods ahead are left out, because their counts are
 * not whole and would drag both down. So are the periods before the first
 * hire or offer on record (`firstRecordAt`, the earliest one in scope, the
 * same first record the Overview's prior-period note uses): before it nothing
 * was recorded, so those weeks are not zeros, they are outside the data. No
 * trend under three complete periods, and none when the fitted line would
 * start or end below zero (a negative count of hires is not a thing, and
 * clipping it at zero would bend the line): `trendBelowZero` says so.
 *
 * `firstRecordAt`: undefined means the caller has no first record to offer
 * (every complete period counts); null means the data holds no hire or offer
 * at all (no pace).
 */
export interface HiresPace {
  /** Mean hires per complete period. */
  average: number;
  /** How many complete periods the average and trend are over. */
  periods: number;
  /** The fitted line at each complete period's bucket index, and where it starts and ends. */
  trend: { byIndex: Map<number, number>; start: number; end: number } | null;
  /** The fitted line would have gone below zero, so no trend is drawn for this view. */
  trendBelowZero: boolean;
  /** Complete periods left out because they come before the first hire or offer on record. */
  periodsBeforeFirstRecord: number;
}

export function hiresPace(buckets: HiresPeriodBucket[], firstRecordAt?: Date | null): HiresPace | null {
  if (firstRecordAt === null) return null;
  const complete = buckets.map((bucket, index) => ({ bucket, index })).filter(({ bucket }) => !bucket.inRange && !bucket.isCurrent && !bucket.isFuture);
  const whole = firstRecordAt ? complete.filter(({ bucket }) => bucket.periodEnd.getTime() >= firstRecordAt.getTime()) : complete;
  const periodsBeforeFirstRecord = complete.length - whole.length;
  if (whole.length === 0) return null;
  const average = whole.reduce((sum, { bucket }) => sum + bucket.hires, 0) / whole.length;
  if (whole.length < 3) return { average, periods: whole.length, trend: null, trendBelowZero: false, periodsBeforeFirstRecord };
  const meanX = whole.reduce((sum, { index }) => sum + index, 0) / whole.length;
  let sxy = 0;
  let sxx = 0;
  for (const { bucket, index } of whole) {
    sxy += (index - meanX) * (bucket.hires - average);
    sxx += (index - meanX) ** 2;
  }
  const slope = sxx === 0 ? 0 : sxy / sxx;
  const at = (index: number) => average + slope * (index - meanX);
  // A straight line is lowest at one of its two ends.
  const start = at(whole[0].index);
  const end = at(whole[whole.length - 1].index);
  if (start < 0 || end < 0) return { average, periods: whole.length, trend: null, trendBelowZero: true, periodsBeforeFirstRecord };
  const byIndex = new Map(whole.map(({ index }) => [index, at(index)]));
  return { average, periods: whole.length, trend: { byIndex, start, end }, trendBelowZero: false, periodsBeforeFirstRecord };
}

export function buildHiresTrend(params: {
  /** Filter-scoped candidates: hires and pending offers are counted from these. */
  candidates: Candidate[];
  /** Full candidate set, used only to measure the offer decision lag. */
  historicalCandidates: Candidate[];
  perOffer: PerOfferPrediction[];
  dateRange: DateRange;
  period: HiresPeriod;
  today?: Date;
}): HiresTrendResult {
  const { candidates, historicalCandidates, perOffer, dateRange, period } = params;
  const today = params.today ?? new Date();
  const toStart = periodStart[period];
  const next = periodNext[period];

  const hiresByKey = new Map<number, number>();
  const hiredIdsByKey = new Map<number, string[]>();
  let totalHires = 0;
  const candidateById = new Map<string, Candidate>();
  let firstRecordAt: Date | null = null;
  for (const c of candidates) {
    candidateById.set(c.candidate_id, c);
    for (const at of [isEffectiveHire(c) ? c.hired_at : null, c.offer_extended_at]) {
      if (at && !Number.isNaN(at.getTime()) && (firstRecordAt === null || at < firstRecordAt)) firstRecordAt = at;
    }
    if (!c.hired_at || !isEffectiveHire(c)) continue;
    if (!isWithinInterval(c.hired_at, { start: dateRange.startDate, end: dateRange.endDate })) continue;
    const key = toStart(c.hired_at).getTime();
    hiresByKey.set(key, (hiresByKey.get(key) ?? 0) + 1);
    const ids = hiredIdsByKey.get(key) ?? [];
    ids.push(c.candidate_id);
    hiredIdsByKey.set(key, ids);
    totalHires++;
  }

  const medianDecisionDays = medianOfferDecisionDays(historicalCandidates);
  const expectedByKey = new Map<number, { expected: number; offers: number; ids: string[] }>();
  let totalExpected = 0;
  let pendingOffers = 0;
  // Only a range that is still running has anything to expect. "Running" is
  // judged at the period's grain: a range whose end falls in the current
  // week or month is in progress (the bar says so), even when the end date
  // is a day or two behind today because the range was set at page load.
  const rangeIsLive = toStart(dateRange.endDate).getTime() >= toStart(today).getTime();
  let placedNow = 0;
  let latestExpectedAt: Date | null = null;
  for (const p of rangeIsLive ? perOffer : []) {
    const c = candidateById.get(p.candidateId);
    if (!c) continue; // offer outside the current filter scope
    let expectedAt = today;
    if (medianDecisionDays != null && c.offer_extended_at) {
      const projected = new Date(c.offer_extended_at.getTime() + medianDecisionDays * 24 * 60 * 60 * 1000);
      if (projected > today) expectedAt = projected;
      else placedNow++;
    }
    if (latestExpectedAt === null || expectedAt > latestExpectedAt) latestExpectedAt = expectedAt;
    const key = toStart(expectedAt).getTime();
    const cur = expectedByKey.get(key) ?? { expected: 0, offers: 0, ids: [] };
    cur.expected += p.rate;
    cur.offers += 1;
    cur.ids.push(p.candidateId);
    expectedByKey.set(key, cur);
    totalExpected += p.rate;
    pendingOffers++;
  }

  // Axis: the selected range, extended past its end only as far as the last
  // projected decision when there is one to show.
  const axisEnd = latestExpectedAt !== null && latestExpectedAt > dateRange.endDate ? latestExpectedAt : dateRange.endDate;
  const todayKey = toStart(today).getTime();
  // Every period the range covers, then the most recent MAX_BUCKETS of them.
  // Cutting from the start kept October 2021 and dropped this year, which
  // put a 2024 week at the right-hand edge where the present belongs.
  const starts: Date[] = [];
  for (let cursor = toStart(dateRange.startDate); cursor <= axisEnd && starts.length < MAX_BUCKETS * 40; cursor = next(cursor)) starts.push(cursor);
  const shown = starts.length > MAX_BUCKETS ? starts.slice(starts.length - MAX_BUCKETS) : starts;
  const spansYears = shown.length > 0 && shown[0].getFullYear() !== shown[shown.length - 1].getFullYear();
  const buckets: HiresPeriodBucket[] = [];
  for (const cursor of shown) {
    const key = cursor.getTime();
    const exp = expectedByKey.get(key);
    const periodEnd = new Date(next(cursor).getTime() - 1);
    const isCurrent = key === todayKey;
    const isFuture = key > todayKey;
    // A period the range cuts: the first one when the range starts inside
    // it, the last one when a past range ends inside it. The period under
    // way and periods past the range (projected offers) are not cut.
    // Compared by calendar day: a range ending at 23:59:59 does not cut the day it ends on.
    const dayOf = (d: Date) => format(d, 'yyyy-MM-dd');
    const cutStart = dayOf(dateRange.startDate) > dayOf(cursor);
    const cutEnd = !isCurrent && !isFuture && dayOf(dateRange.endDate) < dayOf(periodEnd);
    const from = cutStart ? dateRange.startDate : cursor;
    // A cut period under way runs to the end of the range (the chart adds "in progress").
    const to = cutEnd || (cutStart && isCurrent && dateRange.endDate < periodEnd) ? dateRange.endDate : periodEnd;
    const inRange = cutStart || cutEnd ? { from, to } : null;
    const fullLabel = formatPeriodRange(cursor, periodEnd, period);
    buckets.push({
      periodStart: cursor,
      periodEnd,
      label: inRange ? formatSpan(from, to) : formatPeriodLabel(cursor, period, spansYears),
      rangeLabel: inRange ? `${formatSpan(from, to)} (part of ${fullLabel})` : fullLabel,
      isCurrent,
      hires: hiresByKey.get(key) ?? 0,
      expected: exp ? Math.round(exp.expected * 10) / 10 : 0,
      pendingOffers: exp?.offers ?? 0,
      isFuture,
      inRange,
      hiredIds: hiredIdsByKey.get(key) ?? [],
      pendingOfferIds: exp?.ids ?? [],
    });
  }

  return {
    buckets,
    totalHires,
    totalExpected: Math.round(totalExpected * 10) / 10,
    pendingOffers,
    medianDecisionDays,
    placedNow,
    firstRecordAt,
    truncated: starts.length > MAX_BUCKETS && buckets.length > 0
      ? { totalPeriods: starts.length, shownPeriods: buckets.length, shownFrom: buckets[0].periodStart, shownHires: buckets.reduce((n, b) => n + b.hires, 0) }
      : null,
  };
}


/**
 * Open reqs at the end of each period, rebuilt from opening and close dates:
 * a req counts when it opened (its first opening, else opened_at) on or
 * before the period's end and had not closed by then. The period under way
 * is counted as of now; a period still to come has no count (null).
 *
 * The ATS keeps no history of holds, so a paused role counts as open for
 * every day between its dates, except now: the period under way counts the
 * reqs the ATS marks Open today, the same count every page shows. A req that cannot be placed is left out and
 * counted: no opening date, ended with no close date, closed before it
 * opened, or open again with an old close date. A period the date range cuts
 * short is counted at the last day it shows.
 */
export interface OpenReqsAtPeriodEnd {
  /** Per bucket, in bucket order: the req ids open at its end (now, for the period under way); null for a period to come. */
  byBucket: Array<string[] | null>;
  /** Reqs left out because a date the rule needs is missing. */
  undatedReqIds: string[];
}

export function openReqsAtPeriodEnd(requisitions: Requisition[], buckets: HiresPeriodBucket[], today: Date = new Date()): OpenReqsAtPeriodEnd {
  const dated: Array<{ id: string; opened: number; closed: number | null; onHold: boolean }> = [];
  const undatedReqIds: string[] = [];
  for (const r of requisitions) {
    const opened = r.first_opening_opened_at ?? r.opened_at;
    // Ended by the ATS status with no close date: when it closed is unknown.
    // The app's own reading (every opening hired, long idle) does not end a
    // req the ATS still calls Open: it stays on the line, as it stays in the
    // open count on every page.
    const ended = r.status === RequisitionStatus.Closed || r.status === RequisitionStatus.Canceled;
    const endedWithoutDate = ended && !r.closed_at;
    // Dates that contradict each other or the status are left out and
    // counted, never guessed: closed before it opened, or open again with
    // an old close date (when it reopened is unknown).
    const outOfOrder = !!opened && !!r.closed_at && r.closed_at.getTime() < opened.getTime();
    const reopened = !ended && !!r.closed_at;
    if (!opened || endedWithoutDate || outOfOrder || reopened) {
      undatedReqIds.push(r.req_id);
      continue;
    }
    dated.push({ id: r.req_id, opened: opened.getTime(), closed: r.closed_at ? r.closed_at.getTime() : null, onHold: r.status === RequisitionStatus.OnHold });
  }
  const byBucket = buckets.map(b => {
    if (b.isFuture) return null;
    // The period under way: now. A period the date range cuts short: the
    // last day it shows, as its label reads. Otherwise the period's end.
    const at = b.isCurrent ? today.getTime() : b.inRange ? endOfDay(b.inRange.to).getTime() : b.periodEnd.getTime();
    // Now: an on-hold req is not open today (the same rule as every open count).
    // Earlier periods keep it: the ATS keeps no history of holds.
    return dated.filter(r => r.opened <= at && (r.closed === null || r.closed > at) && !(b.isCurrent && r.onHold)).map(r => r.id);
  });
  return { byBucket, undatedReqIds };
}

/**
 * Openings opened in each period: every opening the ATS records on a req, on
 * its own opened date (Greenhouse openings, raw_data.openings). A req is
 * reopened by adding an opening, so a reopen counts once as the opening it
 * added, never as a second req. A req with no opening records (a file
 * import) counts once, at the date it opened, and is named so. A period the
 * range cuts short counts only the days it shows; the period under way, up
 * to now; a period to come has no count.
 */
export interface OpeningsOpened {
  /** Per bucket, in bucket order: the openings opened in it ({ reqId, openingId, at }); null for a period to come. */
  byBucket: Array<Array<{ reqId: string; openingId: string | null; at: Date }> | null>;
  /** Reqs with no opening records, counted once at their open date. */
  reqsWithoutOpeningRecords: string[];
}

interface OpeningRecord { id?: unknown; opened_at?: unknown }

export function openingsOpenedPerPeriod(requisitions: Requisition[], buckets: HiresPeriodBucket[], today: Date = new Date()): OpeningsOpened {
  const all: Array<{ reqId: string; openingId: string | null; at: Date }> = [];
  const reqsWithoutOpeningRecords: string[] = [];
  for (const r of requisitions) {
    const raw = (r as unknown as { raw_data?: { openings?: unknown } }).raw_data?.openings;
    const records = Array.isArray(raw) ? (raw as OpeningRecord[]) : [];
    const dated = records
      .map(o => ({ id: o?.id != null ? String(o.id) : null, at: typeof o?.opened_at === 'string' ? new Date(o.opened_at) : null }))
      .filter((o): o is { id: string | null; at: Date } => !!o.at && Number.isFinite(o.at.getTime()));
    if (dated.length > 0) {
      for (const o of dated) all.push({ reqId: r.req_id, openingId: o.id, at: o.at });
    } else if (r.opened_at) {
      reqsWithoutOpeningRecords.push(r.req_id);
      all.push({ reqId: r.req_id, openingId: null, at: r.opened_at });
    }
  }
  const byBucket = buckets.map(b => {
    if (b.isFuture) return null;
    const from = (b.inRange ? b.inRange.from : b.periodStart).getTime();
    const to = b.isCurrent ? today.getTime() : b.inRange ? endOfDay(b.inRange.to).getTime() : b.periodEnd.getTime();
    return all.filter(o => o.at.getTime() >= from && o.at.getTime() <= to);
  });
  return { byBucket, reqsWithoutOpeningRecords };
}
