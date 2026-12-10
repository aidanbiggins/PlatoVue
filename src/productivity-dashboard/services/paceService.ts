/**
 * Pace: how long a candidate should wait at each step, and who is waiting
 * longer (owner decision 2026-10-22). The line for a step is how long 9 in 10
 * of the organization's own hires waited there before moving on, measured
 * from their stage entries inside the admin's data window, so every company
 * gets its own, current pace. When an admin
 * has set SLA times (config.slaPolicies), those win. A step with fewer than
 * MIN_COHORT_HIRES measured hire stays has no line, and nobody is called late
 * against a line that does not exist.
 *
 * Why it matters (a replay of past data): people still at Applied after a
 * week were almost never hired, and most of the hires the forecasts
 * expected but never came were people already behind this pace.
 *
 * Waiting is the current stay, measured as the lines are (stageStaysFromEntries):
 * from the first entry of the last run of entries into the candidate's current
 * step on that req (any event that records a stage, the stage-entry rule), so
 * an interview held or a scorecard filed inside the stay never restarts it; or,
 * for someone still at Applied with no stage event, their application date. A
 * stay with no recorded start is counted as unknown, never as fresh. That
 * includes a stay a later entry on the req closed (a rejection since undone, a
 * later step the row has not caught up with): the stay they are in now began
 * after it, at a time nothing records.
 */

import type { Candidate, Event, Requisition, User } from '../types/entities';
import { CandidateDisposition, CanonicalStage, RequisitionStatus } from '../types/entities';
import type { DashboardConfig } from '../types/config';
import type { ActionItem, ActionOwnerType, ActionPriority } from '../types/actionTypes';
import { generateActionId } from '../types/actionTypes';
import { DEFAULT_SLA_POLICIES } from '../types/slaTypes';
import { groupStageEntries, stageStaysFromEntries, type StageEntry } from './enrichment/stageEntry';
import { normalizeStage } from './stageNormalization';
import { hiringRequisitions } from './requisitionPurpose';
import { attributeDelay } from './slaAttributionService';
import { MIN_COHORT_HIRES } from './cohortConstants';
import { dataWindowStart } from './dataWindowService';
import { calendarDays } from '../../shared/calendarDays';

/** The steps a candidate waits at, in funnel order. */
export const PACE_STEPS: CanonicalStage[] = [
  CanonicalStage.APPLIED, CanonicalStage.SCREEN, CanonicalStage.HM_SCREEN, CanonicalStage.ONSITE, CanonicalStage.FINAL, CanonicalStage.OFFER,
];

export const PACE_STEP_LABEL: Record<string, string> = Object.fromEntries(DEFAULT_SLA_POLICIES.map(p => [p.stage_key, p.display_name]));

export interface PaceLine {
  stage: CanonicalStage;
  /** Days a candidate may wait here before they are behind. */
  days: number;
  /** 'hires': 9 in 10 of the organization's hires moved on within it; 'policy': an admin's SLA. */
  source: 'hires' | 'policy';
  /** Hire stays measured at this step (0 for a policy line). */
  hires: number;
}

export interface PaceWaiter {
  candidateId: string;
  reqId: string;
  stage: CanonicalStage;
  since: Date;
  days: number;
}

export interface PaceReport {
  asOf: Date;
  lines: PaceLine[];
  /** Everyone waiting longer than their step's line, longest first. */
  behind: PaceWaiter[];
  /** Active candidates on open reqs whose wait could be measured, by step. */
  measured: Partial<Record<CanonicalStage, number>>;
  /** Active candidates whose current stay has no recorded start. */
  unknownStart: number;
}

/**
 * When the current stay at `stage` on `reqId` began: the first entry of the
 * last unbroken run of entries into that stage on that req. A move back into
 * the stage starts a new run; entries on other reqs do not break one.
 * Undefined when the req has no entry into the stage. Null when a later entry
 * on the req, into another step or an outcome, closed that run: the lines
 * count that stay as over, so the one the candidate is in now has no recorded
 * start.
 */
export function currentStayStart(entries: readonly StageEntry[], reqId: string, stage: CanonicalStage): Date | null | undefined {
  const onReq = entries.filter(e => e.event.req_id === reqId);
  let i = onReq.length - 1;
  while (i >= 0 && onReq[i].stage !== stage) i--;
  if (i < 0) return undefined;
  if (i < onReq.length - 1) return null;
  while (i > 0 && onReq[i - 1].stage === stage) i--;
  return onReq[i].at;
}

const percentile90 = (values: number[]) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(0.9 * sorted.length))];
};

/** Each step's line: an admin's SLA where one is set, else 9 in 10 of the organization's hires. */
export function paceLines(events: Event[], candidates: Candidate[], config: DashboardConfig, asOf: Date): PaceLine[] {
  // The hires inside the admin's data window: today's process, not 2021's.
  const from = dataWindowStart(config.dataWindowDays, asOf)?.getTime() ?? -Infinity;
  const hired = new Set(candidates.filter(c => c.hired_at && c.hired_at.getTime() <= asOf.getTime() && c.hired_at.getTime() >= from).map(c => c.candidate_id));
  const stays = stageStaysFromEntries(groupStageEntries(events.filter(e => hired.has(e.candidate_id) && e.event_at && e.event_at.getTime() <= asOf.getTime()), config.stageMapping));
  const lines: PaceLine[] = [];
  for (const stage of PACE_STEPS) {
    const policy = config.slaPolicies?.find(p => p.stage_key === stage && p.enabled);
    if (policy) { lines.push({ stage, days: policy.sla_hours / 24, source: 'policy', hires: 0 }); continue; }
    const days = (stays.get(stage) ?? []).map(s => s.days);
    if (days.length >= MIN_COHORT_HIRES) lines.push({ stage, days: percentile90(days), source: 'hires', hires: days.length });
  }
  return lines;
}

export function measurePace(input: { requisitions: Requisition[]; candidates: Candidate[]; events: Event[]; config: DashboardConfig; now: Date }): PaceReport {
  const { requisitions, candidates, events, config, now } = input;
  const lines = paceLines(events, candidates, config, now);
  const lineFor = new Map(lines.map(l => [l.stage, l]));
  const open = new Set(hiringRequisitions(requisitions, config).filter(r => r.status === RequisitionStatus.Open).map(r => r.req_id));
  const waiting = candidates.filter(c => open.has(c.req_id) && c.disposition === CandidateDisposition.Active && !c.offer_accepted_at && !c.hired_at && !c.removed_in_ats_at);
  const ids = new Set(waiting.map(c => c.candidate_id));
  const entries = groupStageEntries(events.filter(e => ids.has(e.candidate_id) && e.event_at && e.event_at.getTime() <= now.getTime()), config.stageMapping, { reqIds: open });
  const behind: PaceWaiter[] = [];
  const measured: PaceReport['measured'] = {};
  let unknownStart = 0;
  for (const c of waiting) {
    const stage = normalizeStage(c.current_stage, config.stageMapping);
    if (!stage || !PACE_STEPS.includes(stage)) continue;
    // When the stay at the step they are at now began, on this req. The
    // application date stands in only when the req records no Applied entry
    // at all, never for an Applied stay a later step closed.
    const start = currentStayStart(entries.get(c.candidate_id) ?? [], c.req_id, stage);
    const since = start !== undefined ? start : stage === CanonicalStage.APPLIED ? c.applied_at ?? null : null;
    if (!since) { unknownStart++; continue; }
    measured[stage] = (measured[stage] ?? 0) + 1;
    const days = calendarDays(now, since);
    const line = lineFor.get(stage);
    if (line && days > line.days) behind.push({ candidateId: c.candidate_id, reqId: c.req_id, stage, since, days });
  }
  behind.sort((a, b) => b.days - a.days);
  return { asOf: now, lines, behind, measured, unknownStart };
}

const OWNER: Record<string, ActionOwnerType> = { HM: 'HIRING_MANAGER', RECRUITER: 'RECRUITER' };

/**
 * The steps where waiting past pace measurably costs hires, so an alert there
 * is worth someone's time. In a replay of past data (as of every other
 * Monday, Jan–Jul 2026, waits measured from the start of the stay, a stay a
 * later entry closed left out; rerun 2026-11-01), people behind pace were
 * hired several times less often at Recruiter Screen, less often at the HM
 * interview, and about half as often at Onsite and Final. At Applied almost
 * nobody is hired either way, and at Offer the samples are small, so those
 * steps are measured but raise no alert.
 */
export const PACE_ALERT_STEPS: CanonicalStage[] = [CanonicalStage.SCREEN, CanonicalStage.HM_SCREEN, CanonicalStage.ONSITE, CanonicalStage.FINAL];

/**
 * One action per req and step with people behind pace, owned by whoever owns
 * that step on that req (recruiter or hiring manager, as SLA attribution has
 * it), at the steps where waiting costs hires (PACE_ALERT_STEPS). A late step
 * slows hiring (P1). The id follows the people in it, so marking one done
 * holds until someone new falls behind. People `covered` by a more specific
 * action (an HM review, scorecard or decision) are left to it.
 */
export function paceActions(report: PaceReport | undefined, requisitions: Requisition[], users: User[], covered: ReadonlySet<string> = new Set()): ActionItem[] {
  if (!report || report.behind.length === 0) return [];
  const reqById = new Map(requisitions.map(r => [r.req_id, r]));
  const userById = new Map(users.map(u => [u.user_id, u]));
  const lineFor = new Map(report.lines.map(l => [l.stage, l]));
  const groups = new Map<string, PaceWaiter[]>();
  for (const w of report.behind) {
    if (!PACE_ALERT_STEPS.includes(w.stage)) continue;
    // Someone with a named action already (a review, a scorecard, a decision) is chased there, not twice.
    if (covered.has(w.candidateId)) continue;
    const key = `${w.reqId}|${w.stage}`;
    const list = groups.get(key);
    if (list) list.push(w); else groups.set(key, [w]);
  }
  const asOf = new Date(report.asOf);
  const actions: ActionItem[] = [];
  for (const [key, people] of groups) {
    const [reqId, stage] = key.split('|') as [string, CanonicalStage];
    const req = reqById.get(reqId);
    if (!req) continue;
    const line = lineFor.get(stage)!;
    const owner = attributeDelay(stage, reqId, reqById, userById, DEFAULT_SLA_POLICIES);
    const ownerType = OWNER[owner.owner_type] ?? 'TA_OPS';
    const priority: ActionPriority = 'P1';
    const label = PACE_STEP_LABEL[stage] ?? stage;
    const ids = people.map(p => p.candidateId).sort();
    const longest = Math.max(...people.map(p => p.days));
    const lineDays = Math.round(line.days);
    actions.push({
      action_id: generateActionId(ownerType, owner.owner_id ?? 'unassigned', reqId, 'PACE_BEHIND') + ':' + stage + ':' + hashIds(ids),
      owner_type: ownerType,
      owner_id: owner.owner_id ?? '',
      owner_name: owner.owner_name ?? '',
      req_id: reqId,
      req_title: req.req_title,
      ...(ids.length === 1 ? { application_id: ids[0] } : {}),
      candidate_ids: ids,
      action_type: 'PACE_BEHIND',
      // One title per step, so the full list groups them; the count is in the reason.
      title: `Waiting past pace at ${label}`,
      priority,
      due_in_days: 0,
      due_date: asOf,
      evidence: {
        kpi_key: 'pace',
        explain_provider_key: 'pace',
        short_reason: `${ids.length} ${ids.length === 1 ? 'person has' : 'people have'} waited ` + (line.source === 'hires'
          ? `longer than 9 in 10 of your hires did (${lineDays} ${lineDays === 1 ? 'day' : 'days'}); longest ${longest} days`
          : `past your ${lineDays}-day limit; longest ${longest} days`),
      },
      recommended_steps: [
        `Move each one forward or close them out`,
        'Book or chase the next step for each one, longest wait first',
      ],
      created_at: asOf,
      status: 'OPEN',
    });
  }
  return actions;
}

function hashIds(ids: string[]): string {
  let h = 0;
  for (const id of ids) for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}
