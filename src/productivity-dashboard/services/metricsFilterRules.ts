// Filter and screen-advance rules shared by metricsEngine and the services it
// reads from (recruiterProductivityService, activityFollowUps). A leaf: it
// imports neither metricsEngine nor anything that imports it, so those
// services can use these rules without an import cycle. metricsEngine
// re-exports them under their old names.

import { differenceInHours, startOfDay } from 'date-fns';
import { Requisition, Event, EventType, CanonicalStage, MetricFilters, matchesDimensionFilter } from '../types';
import type { DashboardConfig } from '../types/config';
import { groupStageEntries, stageEnteredBy, type StageEntry } from './enrichment/stageEntry';
import { openReqManagerIds } from './openReqStatusService';

export function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

export function matchesFilters(req: Requisition, filter: MetricFilters): boolean {
  if (filter.recruiterIds?.length && !filter.recruiterIds.includes(req.recruiter_id)) {
    return false;
  }
  if (!matchesDimensionFilter(req.function as string | null, filter.functions)) {
    return false;
  }
  if (!matchesDimensionFilter(req.business_unit, filter.businessUnits)) {
    return false;
  }
  if (!matchesDimensionFilter(req.cost_center ?? null, filter.costCenters)) {
    return false;
  }
  if (!matchesDimensionFilter(req.job_family, filter.jobFamilies)) {
    return false;
  }
  if (!matchesDimensionFilter(req.level, filter.levels)) {
    return false;
  }
  if (!matchesDimensionFilter(req.location_region, filter.regions)) {
    return false;
  }
  if (filter.locationTypes?.length && !filter.locationTypes.includes(req.location_type ?? '')) {
    return false;
  }
  // Any assigned hiring manager, the same rule filterUtils and Open Req
  // Status apply, so one selection means one set of reqs on every tab.
  if (filter.hiringManagerIds?.length && !openReqManagerIds(req).ids.some((id) => filter.hiringManagerIds!.includes(id))) {
    return false;
  }
  return true;
}

/**
 * When a screen's advancement is judged from. A screen recorded by scorecard
 * only is dated at the day its card names (Greenhouse's placeholder noon), so
 * an advance logged that morning would read as before the screen; it is
 * judged from the start of that day instead, as the calendar counts a card's
 * day from midnight. A booked screen is judged from its slot. Its age and
 * window still read its start. The Productivity page's pass-through shares it.
 */
export function screenJudgedFrom(startedAt: Date, firstRecorded: boolean): Date {
  return firstRecorded ? startOfDay(startedAt) : startedAt;
}

/** Entering any of these after a screen means the screen advanced the candidate. */
export const ADVANCED_PAST_SCREEN: ReadonlySet<CanonicalStage> = new Set<CanonicalStage>([
  CanonicalStage.HM_SCREEN,
  CanonicalStage.ONSITE,
  CanonicalStage.FINAL,
  CanonicalStage.OFFER,
  CanonicalStage.HIRED,
]);

/**
 * Did the candidate enter HM Screen or any stage past it after `at`? Read
 * from any of their events that carries a destination stage (stageEnteredBy).
 * `until` bounds the entries read (a report's clock: an entry dated after it
 * has not happened yet); omitted, every later entry counts. `isEntry` leaves
 * out events that name a stage without reaching it (a booking never held);
 * omitted, every event with a destination stage counts. Screen yield and the
 * Productivity page's screen pass-through share it.
 */
export function screenAdvancedAfter(
  candidateEvents: readonly Event[],
  at: Date,
  stageMapping: DashboardConfig['stageMapping'],
  until?: Date,
  isEntry?: (e: Event) => boolean
): boolean {
  const from = at.getTime();
  const to = until ? until.getTime() : Infinity;
  return candidateEvents.some(e => {
    const t = e.event_at.getTime();
    return t > from && t <= to && ADVANCED_PAST_SCREEN.has(stageEnteredBy(e, stageMapping) as CanonicalStage) && (!isEntry || isEntry(e));
  });
}

/**
 * The org-wide maturity window for screen yield: twice the median time from
 * a candidate's first Screen entry to their first HM Screen entry after it,
 * across every candidate in the dataset. Null when no candidate has both.
 *
 * Only entries that happened count, by the rule screen yield judges with: an
 * entry dated after `asOf` has not happened yet, and a booking
 * (INTERVIEW_SCHEDULED) reached its stage only when it is in `heldBookings`
 * (heldBookingsOf at the same clock). Otherwise a future or lapsed booking
 * would stretch the window and turn screens already judged back to pending.
 */
export function screenMaturityHoursFor(
  events: Event[],
  config: DashboardConfig,
  asOf: Date,
  heldBookings: ReadonlySet<Event>
): number | null {
  const until = asOf.getTime();
  const happened = (e: StageEntry): boolean =>
    e.at.getTime() <= until && (e.event.event_type !== EventType.INTERVIEW_SCHEDULED || heldBookings.has(e.event));
  const times: number[] = [];
  for (const entries of groupStageEntries(events, config.stageMapping).values()) {
    const screen = entries.find(e => e.stage === CanonicalStage.SCREEN && happened(e));
    if (!screen) continue;
    const submittal = entries.find(e => e.stage === CanonicalStage.HM_SCREEN && e.at > screen.at && happened(e));
    if (submittal) times.push(differenceInHours(submittal.at, screen.at));
  }
  const m = median(times);
  return m === null ? null : m * 2;
}
