/**
 * OverCapacityActionsV2
 *
 * When the team as a whole has no spare hours, moving reqs only shifts work
 * between people, so Capacity offers the three levers that change the total:
 * hire, reduce demand, outsource. Hours-model numbers only (see
 * docs/CAPACITY_MODEL.md): the hire line says how many recruiters the hours
 * imply, and only when that exceeds the team that exists.
 */

import React from 'react';
import { ChevronRight } from 'lucide-react';
import type { HoursCapacityVerdict } from '../../../services/capacityRebalancerService';
import { Notice } from '../../common/controls';
import { TinyLabel } from '../HeadingsV2';
import type { WorkloadEvidenceMetric } from './workloadEvidence';

interface OverCapacityActionsV2Props {
  verdict: HoursCapacityVerdict;
  /** Opens the candidates the modelled hours were priced from. */
  onOpenEvidence?: (metric: WorkloadEvidenceMetric, title: string) => void;
}

const hrs = (n: number) => Math.round(n).toLocaleString();

export function OverCapacityActionsV2({ verdict, onOpenEvidence }: OverCapacityActionsV2Props) {
  const needsMoreRecruiters =
    verdict.impliedHeadcount !== null && verdict.impliedHeadcount > verdict.recruiterCount;

  const hireDetail = needsMoreRecruiters
    ? `${hrs(verdict.totalWorkloadHours)} h/wk of work needs about ${verdict.impliedHeadcount} recruiters at ${verdict.weeklyCapacityHours} h/wk each; you have ${verdict.recruiterCount}.`
    : null;

  const actions: Array<{ title: string; detail: React.ReactNode }> = [
    ...(hireDetail
      ? [{
          title: 'Hire more recruiters',
          detail: onOpenEvidence ? (
            <button
              type="button"
              onClick={() => onOpenEvidence('workload', 'Workload hours')}
              aria-label={`${hireDetail} Open the candidates behind the hours`}
              className="inline-flex min-h-[44px] items-center gap-1 text-left text-sm text-muted-foreground underline decoration-dotted underline-offset-4 hover:text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring/50 rounded"
            >
              {hireDetail}
              <ChevronRight className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            </button>
          ) : hireDetail,
        }]
      : []),
    {
      title: 'Reduce demand',
      detail: 'Pause or close low-priority reqs to bring utilization under 100%.',
    },
    {
      title: 'Outsource or use agencies',
      detail: 'Temporarily offload sourcing for high-volume roles.',
    },
  ];

  return (
    // Why moving cannot help is in the page's help; the title says that it cannot.
    <Notice tone="warning" role="none" title="Team over capacity: moving reqs cannot fix it">
      <TinyLabel className="mb-2">Options that change the total</TinyLabel>
      <ol className="space-y-2 text-sm">
        {actions.map((action, index) => (
          <li key={action.title} className="flex items-start gap-2 rounded bg-muted/30 p-2">
            <span className="font-bold text-primary">{index + 1}.</span>
            <div>
              <span className="text-sm font-medium text-foreground">{action.title}</span>
              <div className="text-muted-foreground">{action.detail}</div>
            </div>
          </li>
        ))}
      </ol>
    </Notice>
  );
}

export default OverCapacityActionsV2;
