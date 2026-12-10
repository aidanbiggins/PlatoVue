/**
 * Pure selectors for req health data.
 * Extracted from CommandCenterV2 so tests can import without JSX dependencies.
 */

import type { Requisition, ReqHealthAssessment } from '../types';
import { ReqHealthStatus } from '../types';

/**
 * Single source of truth for stalled/zombie req counts.
 * Both KPI cards and drilldown modals must call this to stay in sync.
 */
export function getFilteredReqsByHealth(
  filteredReqs: Requisition[],
  assessments: ReqHealthAssessment[]
): {
  stalledReqs: Requisition[];
  stalledReqCount: number;
  zombieReqs: Requisition[];
  zombieReqCount: number;
} {
  const assessmentByReqId = new Map(assessments.map(a => [a.reqId, a]));
  const stalledReqs = filteredReqs.filter(r => {
    if (r.closed_at) return false;
    return assessmentByReqId.get(r.req_id)?.status === ReqHealthStatus.STALLED;
  });
  const zombieReqs = filteredReqs.filter(r => {
    if (r.closed_at) return false;
    return assessmentByReqId.get(r.req_id)?.status === ReqHealthStatus.ZOMBIE;
  });
  return {
    stalledReqs,
    stalledReqCount: stalledReqs.length,
    zombieReqs,
    zombieReqCount: zombieReqs.length,
  };
}
