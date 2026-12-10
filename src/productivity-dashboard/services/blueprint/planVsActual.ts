/**
 * Plan vs actual for a saved blueprint linked to the req it became (D8):
 * the plan as it was saved, laid on the req's own clock, beside what the
 * req has done since it opened.
 *
 * - The clock starts at the req's open date (the first opening, as every
 *   fill clock does). A req with no open date has no elapsed days.
 * - Each step's plan to date is the plan's own weekly pace times the weeks
 *   elapsed, capped at the step's total. It is the pace the blueprint asked
 *   for, not a new rule.
 * - A candidate counts toward a step when they reached it or any later step
 *   (Final interviews count toward the onsite step, as in the plan's funnel).
 */

import { CanonicalStage, type Candidate, type Event, type Requisition } from '../../types/entities';
import type { DashboardConfig } from '../../types/config';
import type { BlueprintSummary } from '../../../shared/blueprintSummary';
import { collectStagesReached } from '../enrichment/stageEntry';
import { isEffectiveHire } from '../enrichment/selectors';
import { parseDay } from './blueprintSummary';
import { calendarDays } from '../../../shared/calendarDays';

const DAY_MS = 86_400_000;
const ORDER: CanonicalStage[] = [CanonicalStage.SCREEN, CanonicalStage.HM_SCREEN, CanonicalStage.ONSITE, CanonicalStage.FINAL, CanonicalStage.OFFER, CanonicalStage.HIRED];
const STEP_RANK: Record<string, number> = { SCREEN: 0, HM_SCREEN: 1, ONSITE: 2, OFFER: 4 };

export interface PlanVsActualStep {
  key: string;
  label: string;
  planned: number | null;
  /** The plan's pace to date (perWeek × weeks elapsed, capped at planned); null without a pace or a clock. */
  plannedToDate: number | null;
  /** The day on the req's clock the plan wanted this step done. */
  dueBy: Date | null;
  actual: number;
  candidateIds: string[];
}

export interface PlanVsActual {
  reqId: string;
  openedAt: Date | null;
  elapsedDays: number | null;
  plannedDays: number;
  /** The plan's date on this req's clock: opened + the plan's days. */
  planDate: Date | null;
  hiresPlanned: number;
  hires: number;
  hireIds: string[];
  steps: PlanVsActualStep[];
}

export function planVsActual(
  summary: BlueprintSummary,
  req: Requisition,
  candidates: Candidate[],
  events: Event[],
  config: DashboardConfig,
  asOf: Date,
): PlanVsActual {
  const openedAt = req.opened_at ?? null;
  const elapsedDays = openedAt ? Math.max(0, calendarDays(asOf, openedAt)) : null;
  const own = candidates.filter(c => c.req_id === req.req_id);
  const ownIds = new Set(own.map(c => c.candidate_id));
  const reached = collectStagesReached(own, events.filter(e => ownIds.has(e.candidate_id)), config.stageMapping);
  const furthest = new Map<string, number>();
  for (const [id, stages] of reached) {
    let best = -1;
    for (const s of stages) best = Math.max(best, ORDER.indexOf(s));
    furthest.set(id, best);
  }
  const savedOn = parseDay(summary.asOf);
  const weeks = elapsedDays === null ? null : elapsedDays / 7;

  const steps: PlanVsActualStep[] = summary.funnel.map(f => {
    const ids = f.key === 'APPLIED'
      ? own.map(c => c.candidate_id)
      : own.filter(c => (furthest.get(c.candidate_id) ?? -1) >= (STEP_RANK[f.key] ?? Infinity)).map(c => c.candidate_id);
    const due = parseDay(f.completeBy);
    const offset = due && savedOn ? Math.round((due.getTime() - savedOn.getTime()) / DAY_MS) : null;
    return {
      key: f.key,
      label: f.label,
      planned: f.mustEnter,
      plannedToDate: f.mustEnter === null || f.perWeek === null || weeks === null ? null : Math.min(f.mustEnter, Math.floor(f.perWeek * weeks)),
      dueBy: openedAt && offset !== null ? new Date(openedAt.getTime() + offset * DAY_MS) : null,
      actual: ids.length,
      candidateIds: ids,
    };
  });

  const hired = own.filter(c => isEffectiveHire(c) && c.hired_at);
  return {
    reqId: req.req_id,
    openedAt,
    elapsedDays,
    plannedDays: summary.timing.days,
    planDate: openedAt ? new Date(openedAt.getTime() + summary.timing.days * DAY_MS) : null,
    hiresPlanned: summary.hires,
    hires: hired.length,
    hireIds: hired.map(c => c.candidate_id),
    steps,
  };
}
