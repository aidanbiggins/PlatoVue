/**
 * Can the team carry it? The interview hours a blueprint needs, from the
 * interviews past candidates for roles like this actually sat.
 *
 * For each step, the hours one candidate took (median over candidates whose
 * every held sitting at that step had a booked length; booked minutes times
 * the people in the room) times the candidates the plan sends into it, and
 * per week at the plan's pace. A cohort with no complete record at a step
 * borrows the measure from all roles and says so. Prep, scheduling and
 * scorecard writing are not counted: no measurement of them exists.
 *
 * Who sat these interviews is listed so the plan can name its likely panel;
 * who has room comes from the workload model (Capacity), not from here.
 */

import type { CohortTier, RoleProfile } from '../../types/forecastingTypes';
import type { Requisition } from '../../types/entities';
import type { BlueprintSummaryLoad } from '../../../shared/blueprintSummary';
import { median, inCohortRung } from '../forecastingService';
import { officeOf } from '../enrichment/selectors';
import type { BlueprintPlan } from './blueprintPlan';
import { LOAD_STEPS, type InterviewLoadRecord, type LoadStep } from './interviewLoadIndex';

export interface TeamLoadRow extends BlueprintSummaryLoad {
  step: LoadStep;
  /** Candidates whose records the median came from. */
  n: number;
  from: 'cohort' | 'all roles';
  candidateIds: string[];
  /** The people who sat this step's interviews for the cohort, most sittings first. */
  sitters: Array<{ userId: string; candidates: number }>;
}

const LABEL: Record<LoadStep, string> = { SCREEN: 'Recruiter screens', HM_SCREEN: 'Hiring manager interviews', ONSITE: 'Final interviews' };

/** The reqs one rung of the cohort ladder covers: the engine's own matching rule, on reqs. */
export function cohortReqIds(requisitions: Requisition[], profile: RoleProfile, tier: CohortTier): Set<string> {
  return new Set(requisitions
    .filter(r => tier === 'global' || inCohortRung(tier, profile, { function: r.function ?? null, level: r.level ?? null, jobFamily: r.job_family ?? null, office: officeOf(r), locationType: r.location_type ?? null }))
    .map(r => r.req_id));
}

export function blueprintTeamLoad(plan: BlueprintPlan, records: InterviewLoadRecord[], cohortReqs: Set<string>): TeamLoadRow[] {
  const rows: TeamLoadRow[] = [];
  for (const step of LOAD_STEPS) {
    const atStep = records.filter(r => r.step === step && r.complete && r.personMinutes > 0);
    const cohort = atStep.filter(r => cohortReqs.has(r.reqId));
    const used = cohort.length > 0 ? cohort : atStep;
    const m = median(used.map(r => r.personMinutes));
    const funnel = plan.funnel.find(f => f.key === step);
    const perCandidate = m === undefined ? null : m / 60;
    const sitterCount = new Map<string, number>();
    for (const r of (cohort.length > 0 ? cohort : [])) for (const id of r.sitters) sitterCount.set(id, (sitterCount.get(id) ?? 0) + 1);
    rows.push({
      step,
      label: LABEL[step],
      who: step === 'SCREEN' ? 'recruiter' : 'interviewers',
      hoursPerCandidate: perCandidate,
      totalHours: perCandidate === null || funnel?.mustEnter == null ? null : perCandidate * funnel.mustEnter,
      hoursPerWeek: perCandidate === null || funnel?.perWeek == null ? null : perCandidate * funnel.perWeek,
      n: used.length,
      from: cohort.length > 0 ? 'cohort' : 'all roles',
      candidateIds: used.map(r => r.candidateId),
      sitters: [...sitterCount.entries()].map(([userId, candidates]) => ({ userId, candidates })).sort((a, b) => b.candidates - a.candidates || a.userId.localeCompare(b.userId)),
    });
  }
  return rows;
}
