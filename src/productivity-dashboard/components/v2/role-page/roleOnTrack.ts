/**
 * The role page's on-track line: the status the On-track plan shows for this
 * role, by the plan's one rule (onTrackPlanService.onTrackStatusFor: the 75%
 * ETA on or before the target, at risk once the role is past its 75% time to
 * fill), in the plan's words (KERNEL_STATUS_TO_PLAN, PLAN_STATUS_LABEL; "No
 * target date" only when there is no target, as buildOnTrackVerdict says it).
 *
 * Nothing is computed here over the dataset. The ETA is the role's forecast
 * from the shared forecasting pass (useForecastingBenchmarks, in its Worker,
 * computeOnTrackEta with the plan's inputs); the target is the plan's own
 * (resolvePlanTarget: the team's override, else the ATS target, else the
 * time-to-fill goal). No odds and no fill date are shown: only the status.
 */
import type { ReqForecast } from '../../../services/reqForecastService';
import { onTrackStatusFor } from '../../../services/onTrackPlanService';
import type { PlanTarget } from '../on-track-plan/planTarget';
import { KERNEL_STATUS_TO_PLAN } from '../on-track-plan/onTrackVerdict';
import { PLAN_STATUS_LABEL, type PlanStatus } from '../plan/PlanVerdict';

export type RoleOnTrack =
  /** The forecast or the shared target is still loading. */
  | { kind: 'checking' }
  | { kind: 'status'; status: PlanStatus; label: string };

export interface RoleOnTrackInput {
  /** This role's forecast from the shared pass; undefined until it lands (or when the pass does not cover the role). */
  forecast: ReqForecast | undefined;
  /** The pass has finished (or failed): a role still without a forecast is not covered by it. */
  forecastsSettled: boolean;
  target: PlanTarget;
}

/** The status, "checking" while its inputs load, or null when the plan does not assess this role. */
export function roleOnTrack({ forecast, forecastsSettled, target }: RoleOnTrackInput): RoleOnTrack | null {
  if (!forecast) return forecastsSettled ? null : { kind: 'checking' };
  if (target.state === 'loading') return { kind: 'checking' };
  const etaP75 = forecast.etaP75Ms != null ? new Date(forecast.etaP75Ms) : null;
  const kernel = onTrackStatusFor(target.date, etaP75, forecast.pastBenchmark);
  const status = KERNEL_STATUS_TO_PLAN[kernel];
  const label = kernel === 'no-target-date' && target.date === null ? 'No target date' : PLAN_STATUS_LABEL[status];
  return { kind: 'status', status, label };
}
