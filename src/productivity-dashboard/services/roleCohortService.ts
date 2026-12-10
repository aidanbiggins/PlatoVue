/**
 * roleCohortService — the roles one role is compared with on its role page.
 *
 * The cohort is the one the role page's historical stage timing already uses
 * (openReqStageBaselines): the same function and level ("Operations · S1"),
 * or the same function when the role records no level,
 * over the same history window, the year before the assessment clock. Review
 * queues are out, as they are out of the baselines (hiringRequisitions), and
 * so are drafts, which never opened. Nothing here adds a grouping of its own.
 *
 * A peer is "in the window" when it was open at some point in it: opened on
 * or before the clock (or with no open date) and not closed before the
 * window began.
 *
 * Rows for the role and its peers are cut out of the store in one pass over
 * the candidates and one over the events, and that cut is cached on the
 * store's arrays, so the sources panel and the peer comparison mounted on the
 * same page share it.
 */

import { CanonicalStage, type Candidate, type Event, type Requisition } from '../types/entities';
import type { DashboardConfig, StageMappingConfig } from '../types/config';
import { groupStageEntries, stagesReachedFromEntries } from './enrichment/stageEntry';
import { hiringRequisitions } from './requisitionPurpose';
import { stageBaselineCohortLabel, stageBaselinePeriodStart } from './openReqStageBaselines';

export interface RoleCohort {
  /** "Operations · S1", worded as the stage baselines word it. */
  label: string;
  /** Which tier of the baselines' ladder matched. */
  basis: 'function-level' | 'function';
  periodStart: Date;
  periodEnd: Date;
  /** The other roles in the cohort, open at some point in the window. Never the role itself. */
  peers: Requisition[];
}

export interface ReqRows {
  candidates: Candidate[];
  events: Event[];
}

const validDate = (date: Date | null | undefined): date is Date => !!date && Number.isFinite(date.getTime());

function isDraft(req: Requisition): boolean {
  return req.raw_status?.toLowerCase() === 'draft';
}

function openInWindow(req: Requisition, periodStart: Date, periodEnd: Date): boolean {
  if (validDate(req.opened_at) && req.opened_at > periodEnd) return false;
  if (validDate(req.closed_at) && req.closed_at < periodStart) return false;
  return true;
}

/**
 * The role's comparison cohort, or null when the role records no function
 * (the baselines then compare with the whole company, which is not a cohort
 * of similar roles).
 */
export function roleCohortFor(req: Requisition, requisitions: Requisition[], config: DashboardConfig, asOf: Date): RoleCohort | null {
  const label = stageBaselineCohortLabel(req);
  if (!label) return null;
  const basis = req.function && req.level ? 'function-level' : 'function';
  const periodStart = stageBaselinePeriodStart(asOf);
  const peers = hiringRequisitions(requisitions, config).filter(other =>
    other.req_id !== req.req_id
    && !isDraft(other)
    && other.function === req.function
    && (basis === 'function' || other.level === req.level)
    && openInWindow(other, periodStart, asOf));
  return { label, basis, periodStart, periodEnd: asOf, peers };
}

// One cut per (candidates, events, req set). Weak on the arrays, so a new
// load drops the old cut.
const CUT_CACHE = new WeakMap<Candidate[], WeakMap<Event[], Map<string, Map<string, ReqRows>>>>();

/**
 * Each requested role's candidates and events, in one pass over each array.
 * Roles with no rows still get an empty entry.
 */
export function rowsByReq(candidates: Candidate[], events: Event[], reqIds: Iterable<string>): Map<string, ReqRows> {
  const ids = [...new Set(reqIds)].sort();
  const key = ids.join('\u0000');
  let byEvents = CUT_CACHE.get(candidates);
  if (!byEvents) { byEvents = new WeakMap(); CUT_CACHE.set(candidates, byEvents); }
  let byKey = byEvents.get(events);
  if (!byKey) { byKey = new Map(); byEvents.set(events, byKey); }
  const hit = byKey.get(key);
  if (hit) return hit;
  const out = new Map<string, ReqRows>(ids.map(id => [id, { candidates: [], events: [] }]));
  for (const candidate of candidates) out.get(candidate.req_id)?.candidates.push(candidate);
  for (const event of events) out.get(event.req_id)?.events.push(event);
  // A page shows one role at a time; keep the last few cuts, not every one.
  if (byKey.size >= 4) byKey.delete(byKey.keys().next().value as string);
  byKey.set(key, out);
  return out;
}

// ── How far each application got ─────────────────────────────────────────────

/**
 * The funnel stages the role page reads, in order: Source Mix's funnel
 * (calculateSourceEffectiveness). Final interviews count as reaching the
 * onsite step, the step they belong to.
 */
export const ROLE_FUNNEL_STAGES = [
  { stage: CanonicalStage.SCREEN, label: 'Screen' },
  { stage: CanonicalStage.HM_SCREEN, label: 'HM screen' },
  { stage: CanonicalStage.ONSITE, label: 'Onsite' },
  { stage: CanonicalStage.OFFER, label: 'Offer' },
  { stage: CanonicalStage.HIRED, label: 'Hired' },
] as const;

export const FUNNEL_SCREEN = 0;
export const FUNNEL_ONSITE = 2;
export const FUNNEL_OFFER = 3;
export const FUNNEL_HIRED = 4;

const FUNNEL_INDEX = new Map<CanonicalStage, number>([
  [CanonicalStage.SCREEN, FUNNEL_SCREEN],
  [CanonicalStage.HM_SCREEN, 1],
  [CanonicalStage.ONSITE, FUNNEL_ONSITE],
  [CanonicalStage.FINAL, FUNNEL_ONSITE],
  [CanonicalStage.OFFER, FUNNEL_OFFER],
  [CanonicalStage.HIRED, FUNNEL_HIRED],
]);

export interface ApplicationReach {
  /** Index into ROLE_FUNNEL_STAGES of the furthest step reached; -1 when none. */
  furthest: number;
  /** First recorded entry into each step (null when the step was reached but its entry is not dated, or passed over). */
  firstAt: Array<Date | null>;
}

const REACH_CACHE = new WeakMap<ReqRows, WeakMap<StageMappingConfig, Map<string, ApplicationReach>>>();

/**
 * How far each application on one role got. Stage reach is the app's one
 * rule (enrichment/stageEntry): any event with a destination stage, the
 * application's current stage, its offer date and a recruited hire's hire
 * date — never STAGE_CHANGE alone. "Reached a step" means reached it or any
 * later one, as Source Mix counts it. Cached per role's rows.
 */
export function reachFor(rows: ReqRows, mapping: StageMappingConfig): Map<string, ApplicationReach> {
  let byMapping = REACH_CACHE.get(rows);
  if (!byMapping) { byMapping = new WeakMap(); REACH_CACHE.set(rows, byMapping); }
  const hit = byMapping.get(mapping);
  if (hit) return hit;
  const entries = groupStageEntries(rows.events, mapping);
  const reached = stagesReachedFromEntries(entries, rows.candidates, mapping);
  const out = new Map<string, ApplicationReach>();
  for (const candidate of rows.candidates) {
    const id = candidate.candidate_id;
    let furthest = -1;
    for (const stage of reached.get(id) ?? []) {
      const index = FUNNEL_INDEX.get(stage);
      if (index !== undefined && index > furthest) furthest = index;
    }
    const firstAt: Array<Date | null> = ROLE_FUNNEL_STAGES.map(() => null);
    for (const entry of entries.get(id) ?? []) {
      const index = FUNNEL_INDEX.get(entry.stage);
      if (index === undefined || !validDate(entry.at)) continue;
      const seen = firstAt[index];
      if (!seen || entry.at < seen) firstAt[index] = entry.at;
    }
    if (!firstAt[FUNNEL_OFFER] && validDate(candidate.offer_extended_at)) firstAt[FUNNEL_OFFER] = candidate.offer_extended_at;
    if (!firstAt[FUNNEL_HIRED] && furthest >= FUNNEL_HIRED && validDate(candidate.hired_at)) firstAt[FUNNEL_HIRED] = candidate.hired_at;
    out.set(id, { furthest, firstAt });
  }
  byMapping.set(mapping, out);
  return out;
}
