/**
 * The role page's on-track line: the On-track plan's one rule and words, over
 * the role's forecast from the shared pass and the plan's own target.
 */
import { roleOnTrack } from '../roleOnTrack';
import type { ReqForecast } from '../../../../services/reqForecastService';
import type { PlanTarget } from '../../on-track-plan/planTarget';

jest.mock('../../../../workers/forecastingWorkerLoader', () => ({ getForecastingWorker: jest.fn(() => null) }));

const utc = (y: number, m: number, d: number) => new Date(Date.UTC(y, m - 1, d));
const forecast = (etaP75: Date | null, pastBenchmark = false): ReqForecast => ({
  reqId: 'gh-job-1', etaP50Ms: etaP75 ? etaP75.getTime() - 7 * 86_400_000 : null, etaP75Ms: etaP75 ? etaP75.getTime() : null,
  pastBenchmark, monteCarlo: null, pipelineSize: 3, simulated: true,
});
const target = (date: Date | null, state: PlanTarget['state'] = 'ready'): PlanTarget => ({ state, date, sourceLabel: date ? 'from ATS' : null });

it('waits while the forecast or the shared target is still loading', () => {
  expect(roleOnTrack({ forecast: undefined, forecastsSettled: false, target: target(utc(2026, 12, 1)) })).toEqual({ kind: 'checking' });
  expect(roleOnTrack({ forecast: forecast(utc(2026, 11, 20)), forecastsSettled: true, target: target(null, 'loading') })).toEqual({ kind: 'checking' });
});

it('has no status for a role the forecasting pass does not cover', () => {
  expect(roleOnTrack({ forecast: undefined, forecastsSettled: true, target: target(utc(2026, 12, 1)) })).toBeNull();
});

it('is on track when the 75% date lands on or before the target, at risk when after', () => {
  expect(roleOnTrack({ forecast: forecast(utc(2026, 12, 1)), forecastsSettled: true, target: target(utc(2026, 12, 1)) }))
    .toEqual({ kind: 'status', status: 'on-track', label: 'On track' });
  expect(roleOnTrack({ forecast: forecast(utc(2026, 12, 2)), forecastsSettled: true, target: target(utc(2026, 12, 1)) }))
    .toEqual({ kind: 'status', status: 'at-risk', label: 'At risk' });
});

it('is at risk once the role is past its 75% time to fill, whatever the date says', () => {
  expect(roleOnTrack({ forecast: forecast(utc(2026, 11, 20), true), forecastsSettled: true, target: target(utc(2026, 12, 1)) }))
    .toEqual({ kind: 'status', status: 'at-risk', label: 'At risk' });
});

it('says "No target date" only without a target, and "Not enough data" when there is a target but no date to grade', () => {
  expect(roleOnTrack({ forecast: forecast(utc(2026, 11, 20)), forecastsSettled: true, target: target(null) }))
    .toEqual({ kind: 'status', status: 'unknown', label: 'No target date' });
  expect(roleOnTrack({ forecast: forecast(null), forecastsSettled: true, target: target(utc(2026, 12, 1)) }))
    .toEqual({ kind: 'status', status: 'unknown', label: 'Not enough data' });
});
