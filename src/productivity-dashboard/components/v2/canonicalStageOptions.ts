/**
 * The funnel stages as Settings › Stage mapping names and explains them. Read
 * by the mapping page's picker and by Data health's mapping-gap notice, so
 * the two name a missing stage the same way.
 */
import { CanonicalStage } from '../../types';

export const CANONICAL_STAGES: { value: CanonicalStage; label: string; description: string }[] = [
  { value: CanonicalStage.LEAD, label: 'Lead', description: 'Initial prospect' },
  { value: CanonicalStage.APPLIED, label: 'Applied', description: 'Submitted application' },
  { value: CanonicalStage.SCREEN, label: 'Screen', description: 'Recruiter phone screen' },
  { value: CanonicalStage.HM_SCREEN, label: 'HM screen', description: 'Hiring manager review' },
  { value: CanonicalStage.ONSITE, label: 'Onsite', description: 'Full interview loop' },
  { value: CanonicalStage.FINAL, label: 'Final', description: 'Final round / exec interview' },
  { value: CanonicalStage.OFFER, label: 'Offer', description: 'Offer extended' },
  { value: CanonicalStage.HIRED, label: 'Hired', description: 'Offer accepted, hired' },
  { value: CanonicalStage.REJECTED, label: 'Rejected', description: 'Company rejected candidate' },
  { value: CanonicalStage.WITHDREW, label: 'Withdrew', description: 'Candidate withdrew' },
];

/** A funnel stage's name, as the Stage mapping picker shows it. */
export function stageLabel(stage: CanonicalStage): string {
  return CANONICAL_STAGES.find(cs => cs.value === stage)?.label ?? stage;
}
