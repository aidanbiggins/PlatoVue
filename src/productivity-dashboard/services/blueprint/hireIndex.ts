/**
 * hireIndex — one compact record per hire the fill clock can measure: the
 * role it filled, where the hire came from, how many days the opening took,
 * and the day the hire first entered each interview step.
 *
 * The Hiring Blueprint reads its timing from these records: the milestone
 * dates are the steps past hires actually took (owner decision D3,
 * 2026-10-21), not a sum of stage medians that could disagree with the time
 * to fill. Built once per dataset, beside the forecasting benchmarks and
 * in the same Worker pass, so the page itself only filters and takes
 * percentiles.
 *
 * Plain numbers and strings only: the records are structured-cloned out of
 * the Worker.
 */

import { CanonicalStage } from '../../types/entities';
import type { Candidate, Event, Requisition } from '../../types/entities';
import type { DashboardConfig } from '../../types/config';
import { hiringRequisitions } from '../requisitionPurpose';
import { groupStageEntries } from '../enrichment/stageEntry';
import { getNormalizedSource, isEffectiveHire, officeOf } from '../enrichment/selectors';
import { planningClockStart, timeToFillDays } from '../fillClock';
import { calendarDays } from '../../../shared/calendarDays';

/** The interview steps a milestone is placed at, in funnel order. */
export const BLUEPRINT_STEPS = [CanonicalStage.SCREEN, CanonicalStage.HM_SCREEN, CanonicalStage.ONSITE, CanonicalStage.OFFER] as const;
export type BlueprintStep = typeof BLUEPRINT_STEPS[number];

export interface HireRecord {
  candidateId: string;
  reqId: string;
  function: string | null;
  level: string | null;
  jobFamily: string | null;
  locationType: string | null;
  /** The job's one office (officeOf), or null. */
  office: string | null;
  hiringManagerId: string | null;
  /** The normalized channel the ATS recorded ('Unknown' when none). */
  source: string;
  /** Planning fill-clock days, exactly as the forecasting benchmarks count them. */
  fillDays: number;
  /**
   * Days from the fill clock's start to this hire's first entry into each
   * step. Null when the step is not on record, or was entered on a date
   * before the clock started (an opening created after the candidate applied).
   */
  stepDays: Record<BlueprintStep, number | null>;
  startMs: number;
  hiredAtMs: number;
  /**
   * The opening this hire filled was created after they applied (the fill
   * clock's own fact, startedAfterApplied): the role was opened for someone
   * already in process. Planning counts these hires from their application
   * (planningClockStart, owner decision 2026-10-22).
   */
  openingAfterApplied: boolean;
}

/** Every measurable hire on a hiring req. Hires with no fill-clock start are left out (the benchmarks count them as not measurable). */
export function buildHireIndex(
  requisitions: Requisition[],
  candidates: Candidate[],
  events: Event[],
  config: DashboardConfig,
): HireRecord[] {
  const reqs = hiringRequisitions(requisitions, config);
  const reqById = new Map(reqs.map(r => [r.req_id, r]));
  const hires = candidates.filter(c => reqById.has(c.req_id) && isEffectiveHire(c) && c.hired_at);
  if (hires.length === 0) return [];
  const hireIds = new Set(hires.map(c => c.candidate_id));
  const entries = groupStageEntries(events.filter(e => hireIds.has(e.candidate_id)), config.stageMapping);

  const records: HireRecord[] = [];
  for (const hire of hires) {
    const req = reqById.get(hire.req_id);
    // The planning clock: a hire whose opening came after their application counts from that application.
    const fillDays = timeToFillDays(hire, req, 'planning');
    const clock = planningClockStart(hire, req);
    const start = clock.at;
    if (fillDays === null || !start) continue;
    const startMs = start.getTime();
    const own = entries.get(hire.candidate_id) ?? [];
    const stepDays = {} as Record<BlueprintStep, number | null>;
    for (const step of BLUEPRINT_STEPS) {
      const first = own.find(entry => entry.stage === step);
      const days = first ? calendarDays(first.at, start) : null;
      stepDays[step] = days !== null && days >= 0 && days <= fillDays ? days : null;
    }
    records.push({
      candidateId: hire.candidate_id,
      reqId: hire.req_id,
      function: req?.function ?? null,
      level: req?.level ?? null,
      jobFamily: req?.job_family ?? null,
      locationType: req?.location_type ?? null,
      office: officeOf(req),
      hiringManagerId: req?.hiring_manager_id ?? null,
      source: getNormalizedSource(hire),
      fillDays,
      stepDays,
      startMs,
      hiredAtMs: hire.hired_at!.getTime(),
      openingAfterApplied: clock.startedAfterApplied,
    });
  }
  return records;
}
