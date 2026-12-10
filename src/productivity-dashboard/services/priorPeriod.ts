// The prior-period comparison behind every "vs … prior qtr" on Overview and
// Recruiter detail. The metrics Worker and the main-thread fallback both build
// it here, so the two paths cannot drift apart (hooks/__tests__/priorPeriodParity).

import { calendarDays } from '../../shared/calendarDays';
import type { DataDateRange, MetricFilters, OverviewMetrics, PriorPeriodMetrics, RecruiterPriorPeriodMetrics, RecruiterSummary, Requisition, TimeAttribution, User } from '../types';
import {
  averageProductivityIndex,
  isActiveReqInWindow,
  isOnRecruiterBoard,
  UNATTRIBUTED_RECRUITER_ID,
} from './metricsEngine';
import { TIME_ATTRIBUTION_WAITS, timeAttributionMedian } from './timeAttributionWaits';

export interface PriorPeriodWindow {
  range: { startDate: Date; endDate: Date };
  /** e.g. "prior qtr", or "prior 45d" when the window is not a preset. */
  label: string;
}

/**
 * Name a window by its length. Named buckets only when the window lines up
 * with that preset (a few days of tolerance); otherwise its real length, so
 * YTD (e.g. 140 days) does not masquerade as "prior 6mo".
 */
function priorLabel(periodDays: number): string {
  if (periodDays <= 31) return `prior ${periodDays + 1}d`;
  if (periodDays >= 88 && periodDays <= 95) return 'prior qtr';
  if (periodDays >= 178 && periodDays <= 188) return 'prior 6mo';
  if (periodDays >= 360 && periodDays <= 370) return 'prior year';
  return `prior ${periodDays + 1}d`;
}

/**
 * The window the prior figures are measured over: exactly as long as the
 * current window, ending the millisecond before it starts, so every instant
 * falls in one window or the other. It used to end a whole day before a start
 * that keeps its time of day, which left a day in neither window (1 hire and
 * 2 offers on the review fixture) and ran 90.00 days against 90.93.
 *
 * Null when there is nothing to compare with: a window within one date or
 * over a year, or a prior that would start before the admin data window (nothing
 * before it was loaded, so missing rows would read as a quiet period). With
 * no admin window, the data's own first record (`dataEarliestMs`, the
 * earliest hire or offer in scope) bounds it the same way: a prior that
 * starts before anything was recorded would compare against a quarter the
 * data does not cover.
 */
export function priorPeriodWindow(
  current: { startDate: Date; endDate: Date },
  dataWindowStartMs: number | null,
  dataEarliestMs: number | null = null
): PriorPeriodWindow | null {
  const periodDays = calendarDays(current.endDate, current.startDate);
  if (periodDays <= 0 || periodDays > 365) return null;
  const endDate = new Date(current.startDate.getTime() - 1);
  const startDate = new Date(endDate.getTime() - (current.endDate.getTime() - current.startDate.getTime()));
  if (dataWindowStartMs !== null && startDate.getTime() < dataWindowStartMs) return null;
  if (dataWindowStartMs === null && dataEarliestMs !== null && startDate.getTime() < dataEarliestMs) return null;
  return { range: { startDate, endDate }, label: priorLabel(periodDays) };
}

/**
 * The first dated record the overview's data range holds: its earliest hire
 * or offer, whichever came first. Null when it holds neither. Read through
 * Date: the Worker's JSON path can leave dates as strings.
 */
export function earliestRecordMs(range: DataDateRange | undefined | null): number | null {
  if (!range) return null;
  const times = [range.earliestHire, range.earliestOffer]
    .filter((d): d is Date => d != null)
    .map(d => new Date(d).getTime())
    .filter(t => Number.isFinite(t));
  return times.length ? Math.min(...times) : null;
}

export interface PriorPeriods {
  priorPeriod: PriorPeriodMetrics;
  recruiterPriorPeriods: Record<string, RecruiterPriorPeriodMetrics>;
}

/** A prior row's "Where time is going": each median and how many waits it was taken over, without the waits. */
function priorWaitsOf(t: TimeAttribution): NonNullable<RecruiterPriorPeriodMetrics['waits']> {
  const out = {} as NonNullable<RecruiterPriorPeriodMetrics['waits']>;
  for (const wait of TIME_ATTRIBUTION_WAITS) {
    out[wait] = { median: timeAttributionMedian(t, wait), count: t.waits?.[wait].hours.length ?? 0 };
  }
  return out;
}

/**
 * The team's prior figures and each current board row's own.
 *
 * The team's Productivity index prior is the average over the PRIOR window's
 * board, chosen by the same rule as the current tile (isOnRecruiterBoard, no
 * Unattributed row). It used to average only current-board recruiters who
 * also had a prior row, so recruiters who left the board were dropped and a
 * measured prior 0 read as unknown: 0.38 against a like-for-like 0.73 on the
 * review fixture.
 */
export function buildPriorPeriods(input: {
  /** calculateOverviewMetrics over the prior window. */
  priorOverview: Pick<OverviewMetrics, 'totalHires' | 'totalWeightedHires' | 'totalOffers' | 'totalOfferAcceptanceRate' | 'medianTTF'>;
  /** calculateRecruiterSummaries over the prior window: every row, board or not. */
  priorSummaries: RecruiterSummary[];
  /** The current board's row ids (overview.recruiterSummaries). */
  boardIds: string[];
  /** Every req by its owner, for the prior load of a recruiter with no prior row. */
  reqsByRecruiter: Map<string, Requisition[]>;
  /** Every user, for when each recruiter joined the ATS (ats_created_at). */
  users: User[];
  priorFilters: MetricFilters;
  label: string;
}): PriorPeriods {
  const { priorOverview, priorSummaries, boardIds, reqsByRecruiter, users, priorFilters, label } = input;
  const priorById = new Map(priorSummaries.map(s => [s.recruiterId, s]));

  // Req load is read from today's owner, so a recruiter who took a req over
  // after the prior window carries its load there and scores a 0 for a period
  // in which it was not theirs. Where the ATS says they joined after the
  // prior window ended, they were not there to measure: no prior index
  // unless it credits them with a hire or offer in that window. The same
  // bound recruiterAttribution puts on outcome credit (users.ats_created_at);
  // an unknown join date is no bound. A takeover by someone who was already
  // in the ATS cannot be seen (no ownership history) and still reads 0.
  const priorEndMs = priorFilters.dateRange.endDate.getTime();
  const joinedAfterPrior = new Set<string>();
  for (const u of users) {
    // Read through Date: the Worker's JSON path leaves user dates as strings.
    const joinedMs = u.ats_created_at ? new Date(u.ats_created_at).getTime() : NaN;
    if (joinedMs > priorEndMs) joinedAfterPrior.add(u.user_id);
  }

  const recruiterPriorPeriods: Record<string, RecruiterPriorPeriodMetrics> = {};
  for (const rid of boardIds) {
    const prior = priorById.get(rid);
    if (prior) {
      const credited = prior.outcomes.hires > 0 || prior.outcomes.offersExtended > 0;
      // Nothing credited, and no load there or joined after it: they were
      // not there to measure, so no comparison (unknown is not 0).
      const notThere = !credited && (!isOnRecruiterBoard(prior) || joinedAfterPrior.has(rid));
      recruiterPriorPeriods[rid] = {
        hires: notThere ? null : prior.outcomes.hires,
        weightedHires: notThere ? null : prior.weighted.weightedHires,
        offers: notThere ? null : prior.outcomes.offersExtended,
        acceptRate: prior.outcomes.offerAcceptanceRate,
        medianTTF: prior.outcomes.timeToFillMedian,
        // The residual row is not a person and has no req load, so it has no
        // productivity; a row off the prior board (no outcome, load or
        // outreach there) was not measured by the board's rule either, nor
        // was a recruiter who joined the ATS after the window with nothing
        // credited there.
        avgProductivity: rid !== UNATTRIBUTED_RECRUITER_ID && isOnRecruiterBoard(prior) && (credited || !joinedAfterPrior.has(rid))
          ? prior.productivityIndex
          : null,
        // The waits on the reqs they own today; not there to measure, those
        // reqs' prior waits were someone else's (no ownership history).
        ...(notThere ? {} : { waits: priorWaitsOf(prior.timeAttribution) }),
        label,
      };
      continue;
    }
    // No prior row: the ATS credits this recruiter with no hire or offer
    // there. With req load there their index is a measured 0 (0 over load + 1),
    // unless they joined the ATS after the window; with no load, nothing is
    // known about the period, including rates and TTF.
    const hadLoad = (reqsByRecruiter.get(rid) ?? []).some(r => isActiveReqInWindow(r, priorFilters));
    const measured = hadLoad && !joinedAfterPrior.has(rid);
    recruiterPriorPeriods[rid] = {
      hires: measured ? 0 : null,
      weightedHires: measured ? 0 : null,
      offers: measured ? 0 : null,
      acceptRate: null,
      medianTTF: null,
      avgProductivity: measured ? 0 : null,
      label,
    };
  }

  return {
    priorPeriod: {
      hires: priorOverview.totalHires,
      weightedHires: priorOverview.totalWeightedHires,
      offers: priorOverview.totalOffers,
      acceptRate: priorOverview.totalOfferAcceptanceRate,
      medianTTF: priorOverview.medianTTF,
      avgProductivity: averageProductivityIndex(priorSummaries.filter(isOnRecruiterBoard)),
      label,
    },
    recruiterPriorPeriods,
  };
}
