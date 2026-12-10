/**
 * The Capacity page's answer card, read straight off the one hours verdict
 * (`computeHoursCapacityVerdict`, see docs/CAPACITY_MODEL.md). Maps its four
 * kinds onto the four Plan words; computes nothing the verdict does not carry.
 */
import type { HoursCapacityVerdict } from '../../../services/capacityRebalancerService';
import type { RebalanceRecommendation } from '../../../types/capacityTypes';
import { planHref, type PlanNextStep, type PlanStatus } from '../plan/PlanVerdict';

export interface CapacityPlanVerdict {
  status: PlanStatus;
  statusLabel?: string;
  headline: string;
  detail?: string;
  trust?: string;
  next: PlanNextStep[];
}

const hrs = (n: number) => Math.round(n).toLocaleString();
const people = (n: number) => `${n} ${n === 1 ? 'recruiter' : 'recruiters'}`;

export function capacityPlanVerdict(
  verdict: HoursCapacityVerdict,
  {
    totalReqs,
    topMove,
    mask,
  }: {
    /** Open reqs the hours model priced (team summary). */
    totalReqs: number | null;
    /** The first move the one move engine ranked, in the decision workflow's shape. */
    topMove?: RebalanceRecommendation;
    /** The page's masking function for person names. */
    mask: (name: string) => string;
  }
): CapacityPlanVerdict {
  const trust = verdict.kind === 'unavailable'
    ? undefined
    : `Modelled hours: ${people(verdict.recruiterCount)} at ${verdict.weeklyCapacityHours} h/wk each` +
      (totalReqs !== null ? `, ${totalReqs} open ${totalReqs === 1 ? 'req' : 'reqs'}.` : '.');

  switch (verdict.kind) {
    case 'over_capacity': {
      const headline = verdict.overageHours > 0
        ? `The open reqs need ${hrs(verdict.totalWorkloadHours)} h/wk, but the team has ${hrs(verdict.totalCapacityHours)}.`
        : `${people(verdict.overloaded.length)} ${verdict.overloaded.length === 1 ? 'is' : 'are'} over capacity and no one has room to take reqs.`;
      // Shown only when it exceeds the current team (CAPACITY_MODEL.md).
      const detail = verdict.impliedHeadcount !== null && verdict.impliedHeadcount > verdict.recruiterCount
        ? `That is work for about ${people(verdict.impliedHeadcount)} at ${verdict.weeklyCapacityHours} h/wk; you have ${verdict.recruiterCount}.`
        : undefined;
      return {
        status: 'off-track',
        statusLabel: 'Over capacity',
        headline,
        detail,
        trust,
        next: [
          { label: 'Model adding recruiters in Scenarios', to: planHref('/plan/scenarios', { scenario: 'spin_up_team' }) },
          { label: 'See which reqs are at risk', to: '/plan/forecast' },
        ],
      };
    }
    case 'moves': {
      const over = verdict.overloaded.length;
      const room = verdict.available.length;
      const most = [...verdict.overloaded].sort(
        (a, b) => b.totalHours / b.capacityHours - a.totalHours / a.capacityHours
      )[0];
      const detail = topMove
        ? `Top move: ${topMove.reqTitle} from ${mask(topMove.fromRecruiterName)} to ${mask(topMove.toRecruiterName)}` +
          (Math.round(topMove.demandImpact) > 0 ? `, about ${hrs(topMove.demandImpact)} h/wk.` : '.')
        : undefined;
      return {
        status: 'at-risk',
        statusLabel: 'Moves needed',
        headline: `${people(over)} ${over === 1 ? 'is' : 'are'} over capacity and ${room} ${room === 1 ? 'has' : 'have'} room, so moving reqs can close the gap.`,
        detail,
        trust,
        next: [
          ...(most
            ? [{
                label: `What if ${mask(most.recruiterName)} leaves?`,
                to: planHref('/plan/scenarios', { scenario: 'recruiter_leaves', recruiter_id: most.recruiterId }),
              }]
            : []),
        ],
      };
    }
    case 'balanced':
      return {
        status: 'on-track',
        headline: Math.round(verdict.spareHours) > 0
          ? `The team can carry the open reqs, with ${hrs(verdict.spareHours)} h/wk spare.`
          : 'The team can carry the open reqs.',
        trust,
        next: [
          { label: 'See which reqs are at risk', to: '/plan/forecast' },
          { label: 'Plan a new role', to: '/plan/hiring-blueprint' },
        ],
      };
    case 'unavailable':
    default:
      return {
        status: 'unknown',
        headline: 'Workload hours could not be measured for this data, so there is no capacity answer.',
        next: [],
      };
  }
}
