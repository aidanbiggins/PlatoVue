/**
 * The On-track page's target start date: the SAME target Open Req Status uses
 * (services/openReqTargets.resolveReqTarget): a team override, else the ATS's
 * own target, else the time-to-fill goal (opened date + the configured goal).
 * The time-to-fill goal is a labelled goal, not a recorded date: the source
 * label always travels with the date.
 *
 * Shared overrides load asynchronously. While they load the target may still
 * change, so no verdict is built on it ('loading'). If they cannot be loaded
 * the page falls back to the ATS / time-to-fill target and says so
 * ('load-error').
 */
import type { Requisition } from '../../../types/entities';
import type { DashboardConfig } from '../../../types/config';
import { resolveReqTarget, type ReqTargetVersion } from '../../../services/openReqTargets';
import { targetSourceLabel } from '../OpenReqTargetEditor';

export type PlanTargetState = 'ready' | 'loading' | 'load-error';

export interface PlanTarget {
  state: PlanTargetState;
  /** UTC date-only, or null when no target exists. */
  date: Date | null;
  /** 'from ATS' / 'time-to-fill goal' / 'set by your team', or null with no date. */
  sourceLabel: string | null;
}

export interface SharedTargetsStatus {
  /** False when there is no workspace to load shared targets from (nothing to wait for). */
  enabled: boolean;
  ready: boolean;
  error: string | null;
  override?: ReqTargetVersion;
}

const parseDate = (value: string | null): Date | null => {
  if (!value) return null;
  const [y, m, d] = value.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
};

export function resolvePlanTarget(req: Requisition, config: DashboardConfig, shared: SharedTargetsStatus): PlanTarget {
  if (shared.enabled && !shared.ready && !shared.error) {
    return { state: 'loading', date: null, sourceLabel: null };
  }
  const useOverride = shared.enabled && shared.ready;
  const target = resolveReqTarget(req, config, useOverride ? shared.override : undefined);
  const date = parseDate(target.date);
  return {
    state: shared.enabled && !shared.ready ? 'load-error' : 'ready',
    date,
    sourceLabel: date ? targetSourceLabel(target.source) : null,
  };
}
