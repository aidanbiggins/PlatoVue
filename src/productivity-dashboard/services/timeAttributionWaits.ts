// The five waits of "Where time is going" (calculateTimeAttribution), read
// by key. A light module: the Recruiter page and the prior-period builder read
// a median without loading the metrics engine.

import type { TimeAttribution, TimeAttributionWait } from '../types';

export const TIME_ATTRIBUTION_WAITS: readonly TimeAttributionWait[] = ['leadToFirstAction', 'screenToSubmittal', 'feedbackLatency', 'decisionLatency', 'offerToHire'];

/** A TimeAttribution's median for one wait, in hours. */
export function timeAttributionMedian(t: TimeAttribution, wait: TimeAttributionWait): number | null {
  switch (wait) {
    case 'leadToFirstAction': return t.recruiterControlledTime.leadToFirstAction;
    case 'screenToSubmittal': return t.recruiterControlledTime.screenToSubmittal;
    case 'feedbackLatency': return t.hmControlledTime.feedbackLatency;
    case 'decisionLatency': return t.hmControlledTime.decisionLatency;
    case 'offerToHire': return t.opsControlledTime.offerApprovalLatency;
  }
}
