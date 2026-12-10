/**
 * One workload status scale for Capacity and the Rebalancer.
 *
 * The capacity model (`getWorkloadStatus`, docs/CAPACITY_MODEL.md) names five
 * states: critical, overloaded, balanced, available, underutilized. Each
 * surface used to paint them its own way, so one team at 9% read
 * "Underutilized" in grey on one panel, "Available" in green on the next and
 * got an amber tile on the Rebalancer. This is the single presentation of that
 * scale: the model's own labels, one kit tone per state, and the same tone as
 * a KPI accent, a text colour and a dot. It changes no band and no threshold —
 * those stay in `types/workloadTypes`.
 *
 * Colour marks the states worth acting on: over capacity (destructive,
 * warning) and room to take work (success). Both room states are green: the
 * most-room group (under 50%) is labelled "Has room", because grey read as an
 * inactive recruiter. Balanced stays neutral.
 */

import type { ControlTone } from '../common/controls';
import type { KPIAccent } from './KPICardV2';
import { getStatusLabel, type WorkloadStatus } from '../../types/workloadTypes';

/** Most to least loaded — the order counts and pills are listed in. */
export const WORKLOAD_STATUS_ORDER: readonly WorkloadStatus[] = [
  'critical',
  'overloaded',
  'balanced',
  'available',
  'underutilized',
];

export const WORKLOAD_STATUS_TONE: Record<WorkloadStatus, ControlTone> = {
  critical: 'destructive',
  overloaded: 'warning',
  balanced: 'neutral',
  available: 'success',
  underutilized: 'success',
};

/** The same scale as a KPI card accent (`neutral` is spelled `muted` there). */
export const WORKLOAD_STATUS_ACCENT: Record<WorkloadStatus, KPIAccent> = {
  critical: 'destructive',
  overloaded: 'warning',
  balanced: 'muted',
  available: 'success',
  underutilized: 'success',
};

/** Text colour for a number that carries the status (a utilization cell). */
export const WORKLOAD_STATUS_TEXT: Record<WorkloadStatus, string> = {
  critical: 'text-destructive',
  overloaded: 'text-warning',
  balanced: 'text-foreground',
  available: 'text-success',
  underutilized: 'text-success',
};

/** Fill for the status dot beside a recruiter's name. */
export const WORKLOAD_STATUS_DOT: Record<WorkloadStatus, string> = {
  critical: 'bg-destructive',
  overloaded: 'bg-warning',
  balanced: 'bg-muted-foreground',
  available: 'bg-success',
  underutilized: 'bg-success/60',
};

/** The model's own names ("Has room" for the most-room group), never the raw enum. */
export const WORKLOAD_STATUS_LABEL: Record<WorkloadStatus, string> = {
  critical: getStatusLabel('critical'),
  overloaded: getStatusLabel('overloaded'),
  balanced: getStatusLabel('balanced'),
  available: getStatusLabel('available'),
  underutilized: getStatusLabel('underutilized'),
};

/** Narrows any string to a known status; null when it is not one. */
export function toWorkloadStatus(value: string | null | undefined): WorkloadStatus | null {
  return value && (WORKLOAD_STATUS_ORDER as readonly string[]).includes(value)
    ? (value as WorkloadStatus)
    : null;
}

/** Recruiters per status, in scale order, with the empty states left out. */
export function workloadStatusCounts(
  statuses: Iterable<string>
): Array<{ status: WorkloadStatus; count: number }> {
  const counts = new Map<WorkloadStatus, number>();
  for (const s of statuses) {
    const status = toWorkloadStatus(s);
    if (status) counts.set(status, (counts.get(status) ?? 0) + 1);
  }
  return WORKLOAD_STATUS_ORDER
    .filter(status => (counts.get(status) ?? 0) > 0)
    .map(status => ({ status, count: counts.get(status) ?? 0 }));
}
