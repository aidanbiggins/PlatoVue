/**
 * The On-track plan's answer card, built from the plan KERNEL output.
 *
 * The kernel's rule is the page's verdict: on track when the 75% confidence
 * date (P75 ETA) lands on or before the target start date
 * (onTrackPlanService.computeVerdict). This module only maps that existing
 * verdict onto the shared Plan status words and phrases it; it computes and
 * thresholds nothing of its own.
 */
import type { PlanNextStep, PlanStatus } from '../plan/PlanVerdict';
import { planHref } from '../plan/PlanVerdict';
import type { OnTrackStatus, PlanOutputs } from '../../../types/onTrackPlanTypes';
import { formatUTCDate, toUTCDateOnly } from '../../../types/onTrackPlanTypes';
import { CONFIDENCE_LABEL, toConfidenceKey } from '../confidenceTone';
import { etaDeltaPhrase } from './PrimaryRecommendationCard';

/**
 * Kernel status -> Plan status. The kernel has no off-track state, so none is
 * claimed. 'no-target-date' is also what the kernel returns when it cannot
 * project a P75 date at all, so it maps to 'unknown'.
 */
export const KERNEL_STATUS_TO_PLAN: Record<OnTrackStatus, PlanStatus> = {
  'on-track': 'on-track',
  'at-risk': 'at-risk',
  'no-target-date': 'unknown',
};

export interface OnTrackVerdictInput {
  plan: Pick<PlanOutputs, 'status' | 'etaP50' | 'etaP75' | 'confidence' | 'primaryConstraint' | 'primaryRecommendation' | 'showYourWork'>;
  /** The target the kernel graded against (the committed date or a what-if override). */
  targetDate: Date | null;
  /** Where that target comes from: 'from ATS', 'time-to-fill goal', 'set by your team', 'what-if date'. */
  targetSource?: string | null;
  /** The req's recruiter id, carried into the "recruiter leaves" scenario. */
  recruiterId: string | null;
  /** That recruiter's display name, already masked. */
  recruiterName: string | null;
  /** False for a placeholder or departed recruiter: no "leaves" scenario for them. */
  recruiterIsActionable: boolean;
}

export interface OnTrackVerdict {
  status: PlanStatus;
  statusLabel?: string;
  headline: string;
  detail?: string;
  trust?: string;
  next: PlanNextStep[];
}

const fmt = (d: Date) => formatUTCDate(toUTCDateOnly(d));

export function buildOnTrackVerdict({
  plan, targetDate, targetSource, recruiterId, recruiterName, recruiterIsActionable,
}: OnTrackVerdictInput): OnTrackVerdict {
  const status = KERNEL_STATUS_TO_PLAN[plan.status];
  // The spec's word for a req with no target: "No target date".
  const statusLabel = plan.status === 'no-target-date' && targetDate === null ? 'No target date' : undefined;

  const targetPart = targetDate ? ` Target ${fmt(targetDate)}${targetSource ? ` \u00b7 ${targetSource}` : ''}.` : '';
  const headline = plan.etaP50 && plan.etaP75
    ? `Likely hire ${fmt(plan.etaP50)}; 75% chance by ${fmt(plan.etaP75)}.${targetPart}`
    : `Not enough data to project a hire date.${targetPart}`;

  const rec = plan.primaryRecommendation;
  const detail = rec
    ? `Change first: ${rec.action}${rec.etaDeltaDaysP75 ? ` (${etaDeltaPhrase(rec.etaDeltaDaysP75)})` : ''}`
    : undefined;

  const trustParts = [CONFIDENCE_LABEL[toConfidenceKey(plan.confidence.toUpperCase())]];
  const cal = plan.showYourWork?.calibration;
  if (cal && cal.sampleSize > 0) {
    trustParts.push(`Our 75% date held on ${Math.round(cal.p75Coverage * 100)}% of ${cal.sampleSize} closed reqs`);
  }
  const trust = trustParts.join('. ');

  const next: PlanNextStep[] = [];
  if (plan.primaryConstraint === 'recruiter-capacity') {
    next.push({ label: 'Review moves in Capacity', to: planHref('/plan/capacity') });
    if (recruiterId && recruiterIsActionable) {
      next.push({
        label: `What if ${recruiterName ?? 'this recruiter'} leaves?`,
        to: planHref('/plan/scenarios', { scenario: 'recruiter_leaves', recruiter_id: recruiterId }),
      });
    }
  } else if (plan.primaryConstraint === 'pipeline-volume') {
    next.push({ label: 'See the source mix for this role in Hiring blueprint', to: '/plan/hiring-blueprint' });
  }
  next.push({ label: 'Compare with all open reqs', to: '/plan/forecast' });

  return { status, statusLabel, headline, detail, trust, next: next.slice(0, 3) };
}
