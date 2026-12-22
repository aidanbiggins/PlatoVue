import type { OpenReqRow, OperationalSignal } from './openReqStatusService';
import { isOperationalSignal } from './openReqStatusService';
import { CanonicalStage } from '../types/entities';
import { PIPELINE_COLUMNS } from './openReqStageVisibility';
import { humanizeId } from '../components/v2/assistant/answerFormat';

/**
 * A recorded stage name as the screen shows it: the Open Req Status column
 * label when the name is one of its keys ("SCREEN" reads "Recruiter screen"),
 * else a canonical id in words ("HM_SCREEN" reads "HM screen"). A native ATS
 * name ("Phone Screen") is left exactly as the source wrote it. Display only:
 * signal ids and stage keys keep the recorded name.
 */
export function openReqStageLabel(name: string): string {
  return PIPELINE_COLUMNS.find(column => column.key === name)?.label ?? humanizeId(name);
}

export const OPEN_REQ_PIPELINE_GROUPS = [
  { label: 'Review', stages: [CanonicalStage.LEAD, CanonicalStage.APPLIED] },
  { label: 'Screen', stages: [CanonicalStage.SCREEN] },
  { label: 'Interview', stages: [CanonicalStage.HM_SCREEN, CanonicalStage.ONSITE, CanonicalStage.FINAL] },
  { label: 'Offer', stages: [CanonicalStage.OFFER] },
] as const;

export function openReqPipelineCounts(row: OpenReqRow): number[] {
  const counts = [0, 0, 0, 0, 0];
  for (const stage of row.stages) {
    const group = OPEN_REQ_PIPELINE_GROUPS.findIndex(item => (item.stages as readonly string[]).includes(stage.canonical));
    counts[group < 0 ? 4 : group] += stage.count;
  }
  return counts;
}

/** The finding a role's next step leads with: its first stage-aging finding, else its first other operational one. */
export function openReqLeadSignal(row: Pick<OpenReqRow, 'signals'>): OperationalSignal | undefined {
  return row.signals.find(item => item.id.startsWith('stage-aging:')) || row.signals.find(isOperationalSignal);
}

export function openReqNextAction(row: OpenReqRow): { label: string; evidence: string; section: 'overview' | 'pipeline' | 'openings' | 'data'; attention: boolean } {
  if (row.condition === 'Paused') return { label: 'Confirm reopening plan', evidence: 'Paused in the source', section: 'overview', attention: false };
  const signal = openReqLeadSignal(row);
  const stageName = signal?.id.replace(/^stage-aging:/, '') || '';
  const stage = row.stages.find(item => item.name === stageName);
  if (signal) return {
    label: signal.id === 'no-movement' ? 'Review stalled movement' : 'Review waiting candidates',
    evidence: signal.id === 'no-movement' ? `${row.movementBusinessDays ?? 'Unknown'} business days without movement`
      : stage?.medianAge != null && signal.excessDays != null ? `${openReqStageLabel(stage.name)}: ${Math.round(stage.medianAge)}d median wait · +${Math.round(signal.excessDays)}d vs history` : signal.title,
    section: 'overview', attention: true,
  };
  if (row.remaining === null) return { label: 'Confirm opening count', evidence: 'Remaining demand is unknown', section: 'openings', attention: false };
  if (row.remaining === 0) return { label: 'Review opening status', evidence: 'No unassigned openings recorded', section: 'openings', attention: false };
  if (!row.applications.length) return { label: 'Review pipeline coverage', evidence: 'No active, unaccepted applications', section: 'pipeline', attention: false };
  const missingAges = row.signals.find(item => item.id === 'stage-age-missing');
  if (missingAges) return { label: 'Review candidate wait times', evidence: missingAges.count ? `Wait time unknown for ${missingAges.count.toLocaleString()} ${missingAges.count === 1 ? 'candidate' : 'candidates'}` : 'Candidate stage-entry dates are missing', section: 'pipeline', attention: false };
  if (row.signals.some(item => item.id === 'movement-history-partial')) return { label: 'Review stage history', evidence: 'Stage-change history is incomplete—not proof of a delay', section: 'data', attention: false };
  if (row.condition === 'Unable to assess') {
    const gap = row.signals.find(item => !isOperationalSignal(item));
    return gap ? { label: 'Review missing information', evidence: gap.title, section: 'data', attention: false }
      : { label: 'Review stage history', evidence: 'No verified date to measure pipeline inactivity', section: 'overview', attention: false };
  }
  return { label: 'Explore pipeline', evidence: 'No delay flagged by available checks', section: 'pipeline', attention: false };
}
