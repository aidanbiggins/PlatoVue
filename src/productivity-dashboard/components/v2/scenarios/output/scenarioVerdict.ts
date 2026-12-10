/**
 * scenarioVerdict — the Scenarios page's answer card, read off a run's output.
 *
 * Pure: every number comes from what the scenario engine already returned
 * (feasibility, citations, deltas, bottlenecks, confidence). Nothing here
 * computes a threshold or a new metric.
 */
import type { Feasibility, ScenarioOutput } from '../../../../types/scenarioTypes';
import { planHref, type PlanNextStep, type PlanStatus } from '../../plan/PlanVerdict';
import { CONFIDENCE_LABEL, toConfidenceKey } from '../../confidenceTone';
import { FEASIBILITY_LABEL } from './FeasibilityBadgeV2';
import { formatMetricKey } from './ConfidenceCardV2';

/** The engine's feasibility verdict on the four Plan words. */
export const FEASIBILITY_STATUS: Record<Feasibility, PlanStatus> = {
  ON_TRACK: 'on-track',
  AT_RISK: 'at-risk',
  IMPOSSIBLE: 'off-track',
  NOT_ENOUGH_DATA: 'unknown',
};

export interface ScenarioVerdict {
  status: PlanStatus;
  statusLabel: string;
  headline: string;
  detail?: string;
  trust?: string;
  next: PlanNextStep[];
}

/** A cited number, or null when the run did not cite it (or cited "–"). */
function citedNumber(output: ScenarioOutput, keyPath: string): number | null {
  const value = output.citations.find(c => c.key_path === keyPath)?.value;
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

const fmt = (n: number) => n.toLocaleString();
const plural = (n: number, one: string, many: string) => `${fmt(n)} ${n === 1 ? one : many}`;

function spinUpHeadline(output: ScenarioOutput): string {
  const ttf = citedNumber(output, 'ttf_prediction.median_days');
  if (ttf === null) return 'No time to fill could be predicted for this team.';
  // The engine names the target only in the bottleneck it raises when the
  // prediction runs past it; with no such bottleneck the prediction is within it.
  const p25 = citedNumber(output, 'ttf_prediction.p25_days');
  const p75 = citedNumber(output, 'ttf_prediction.p75_days');
  const range = p25 !== null && p75 !== null ? ` (typical range ${fmt(p25)} to ${fmt(p75)})` : '';
  const miss = output.bottlenecks.find(b => b.evidence.metric_key === 'ttf_prediction.median_days');
  const target = typeof miss?.evidence.threshold === 'number' ? miss.evidence.threshold : null;
  return target !== null
    ? `Likely about ${fmt(ttf)} days to fill${range} vs a ${fmt(target)}-day target.`
    : `Likely about ${fmt(ttf)} days to fill${range}, within your target.`;
}

function freezeHeadline(output: ScenarioOutput): string {
  const reqs = citedNumber(output, 'freeze_scope.affected_reqs_count');
  const candidates = citedNumber(output, 'freeze_scope.affected_candidates_count');
  const hires = output.deltas.expected_hires_delta;
  const scope = reqs !== null && candidates !== null
    ? `Pauses ${plural(reqs, 'open req', 'open reqs')} and ${plural(candidates, 'candidate', 'candidates')} still in process`
    : reqs !== null
      ? `Pauses ${plural(reqs, 'open req', 'open reqs')}`
      : 'Pauses the reqs in scope';
  if (hires === null) return `${scope}.`;
  if (hires === 0) return `${scope}, with no change in expected hires.`;
  const n = Math.abs(hires);
  return `${scope}, with ${fmt(n)} ${hires < 0 ? 'fewer' : 'more'} expected ${n === 1 ? 'hire' : 'hires'}.`;
}

function recruiterLeavesHeadline(output: ScenarioOutput): string {
  const toMove = citedNumber(output, 'departing_recruiter.req_count');
  const placed = citedNumber(output, 'reassignment_plan.total_reqs');
  if (toMove === null) return 'No req count for the departing recruiter.';
  if (toMove === 0) return 'No open reqs to reassign.';
  if (placed === null) return `${plural(toMove, 'req', 'reqs')} to reassign.`;
  if (placed >= toMove) {
    return toMove === 1
      ? '1 req to reassign, and it has a new recruiter.'
      : `${fmt(toMove)} reqs to reassign, and all of them have a new recruiter.`;
  }
  return `${fmt(placed)} of ${plural(toMove, 'req', 'reqs')} to reassign have a new recruiter. ${fmt(toMove - placed)} do not.`;
}

/** Next moves into sibling Plan tools, per scenario. Existing routes only. */
export function scenarioNextSteps(scenarioId: ScenarioOutput['scenario_id']): PlanNextStep[] {
  switch (scenarioId) {
    case 'spin_up_team':
      return [
        { label: 'Check team capacity', to: planHref('/plan/capacity') },
        { label: 'Blueprint one of these roles', to: planHref('/plan/hiring-blueprint') },
      ];
    case 'hiring_freeze':
      return [{ label: 'See affected reqs in Forecasting', to: planHref('/plan/forecast') }];
    case 'recruiter_leaves':
      return [{ label: 'Review moves in Capacity', to: planHref('/plan/capacity') }];
    default:
      return [];
  }
}

/**
 * The answer card for one run. `transformText` masks person names in any
 * engine-composed sentence (privacy mode).
 */
export function buildScenarioVerdict(
  output: ScenarioOutput,
  transformText: (text: string) => string = t => t,
): ScenarioVerdict {
  const next = scenarioNextSteps(output.scenario_id);

  if (output.blocked) {
    return {
      status: 'unknown',
      statusLabel: FEASIBILITY_LABEL.NOT_ENOUGH_DATA,
      headline: 'Not enough data to run this scenario. See what is missing below.',
      next,
    };
  }

  const headline =
    output.scenario_id === 'spin_up_team' ? spinUpHeadline(output)
      : output.scenario_id === 'hiring_freeze' ? freezeHeadline(output)
        : recruiterLeavesHeadline(output);

  const top = [...output.bottlenecks].sort((a, b) => a.rank - b.rank)[0];
  const level = CONFIDENCE_LABEL[toConfidenceKey(output.confidence.level)];
  const samples = output.confidence.sample_sizes
    .map(s => `${formatMetricKey(s.metric_key)} n=${fmt(s.n)}`)
    .join(', ');

  // A default estimate is never presented as measured.
  const basis = output.citations.find(c => c.key_path === 'ttf_prediction.basis')?.value;
  const estimateNote = typeof basis === 'string' && !basis.startsWith('Measured') ? `${basis}. ` : '';

  return {
    status: FEASIBILITY_STATUS[output.feasibility],
    statusLabel: FEASIBILITY_LABEL[output.feasibility],
    headline: transformText(headline),
    detail: top ? transformText(top.description) : undefined,
    trust: samples ? `${estimateNote}${level}. ${samples}.` : `${estimateNote}${level}.`,
    next,
  };
}
