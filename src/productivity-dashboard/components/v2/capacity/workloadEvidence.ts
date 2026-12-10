/**
 * The rows behind the capacity model's team totals.
 *
 * Capacity and the Rebalancer print the same workload, utilization and spare
 * hours from the same `WorkloadAnalysisResult`; this is the one place that
 * says which rows those numbers were priced from, so both screens open the
 * same drawer for the same number. Hours are modelled, not counted: the rows
 * are the active candidates on each modelled open req, and capacity is a
 * budget with no rows at all.
 */

import type { Candidate } from '../../../types/entities';
import type { EvidenceRequest } from '../../../types/evidence';
import type { RecruiterWorkloadSummary, WorkloadAnalysisResult } from '../../../types/workloadTypes';
import { evidenceRowsForIds, evidenceSection, type EvidenceLookup } from '../../../services/evidenceRows';

export type WorkloadEvidenceMetric = 'workload' | 'utilization' | 'gap';

export const CAPACITY_NO_EVIDENCE =
  'Capacity is a budget, not a count of candidates: the capacity model\'s weekly hours (or throughput) per modelled recruiter, summed. No candidate rows sit behind it.';

const stageEnteredAt = (c: Candidate) => c.current_stage_entered_at;

const MODELLED_NOTE = 'Hours are modelled from these candidates and each req\'s complexity, not counted; the row count is the pipeline, not the hours.';

/**
 * The evidence request for one of the team totals, or null when the hours
 * model has no team summary to explain.
 */
export function workloadEvidenceRequest(
  metric: WorkloadEvidenceMetric,
  title: string,
  analysis: WorkloadAnalysisResult | null | undefined,
  candidateById: Map<string, Candidate>,
  lookup: EvidenceLookup
): EvidenceRequest | null {
  const team = analysis?.teamSummary;
  if (!analysis || !team) return null;
  const ids = analysis.reqBreakdowns.flatMap(r => r.candidateIds ?? []);
  const description =
    metric === 'workload'
      ? `Active candidates on the ${team.totalReqs} open reqs the capacity model prices; their hours filling pipelines and moving candidates make up the ${team.totalWorkloadHours} hours a week.`
      : metric === 'utilization'
        ? `Workload ÷ capacity. The rows are the active candidates on the ${team.totalReqs} modelled open reqs whose hours make up the workload; capacity is a budget with no rows.`
        : `${team.totalWorkloadHours > team.totalCapacityHours ? 'Workload minus capacity' : 'Capacity minus workload'}. The rows are the active candidates on the ${team.totalReqs} modelled open reqs whose hours make up the workload; capacity is a budget with no rows.`;
  return {
    title,
    description,
    sections: [
      evidenceSection(
        'modelled',
        'Active candidates on modelled reqs',
        evidenceRowsForIds(ids, candidateById, lookup, stageEnteredAt),
        'In stage since',
        'reqSummary'
      ),
    ],
    note: MODELLED_NOTE,
  };
}

/**
 * The rows behind one or more recruiters' modelled workload: the active
 * candidates on the open reqs the capacity model prices for them. Same
 * section and note as the team totals.
 */
export function recruiterWorkloadEvidenceRequest(
  title: string,
  description: string,
  summaries: RecruiterWorkloadSummary[],
  candidateById: Map<string, Candidate>,
  lookup: EvidenceLookup
): EvidenceRequest {
  const ids = summaries.flatMap(s => s.reqBreakdowns.flatMap(r => r.candidateIds ?? []));
  return {
    title,
    description,
    sections: [
      evidenceSection(
        'modelled',
        'Active candidates on modelled reqs',
        evidenceRowsForIds(ids, candidateById, lookup, stageEnteredAt),
        'In stage since',
        'reqSummary'
      ),
    ],
    note: MODELLED_NOTE,
  };
}
