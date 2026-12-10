// Forecasting's rows (Plan Phase 2): the one on-track rule against the one
// target, three states only, the table's default order, and expected fills by
// month from the simulated P50.
import { compareByOnTrack, expectedFillsByMonth, forecastRow, forecastSummary } from '../forecastRowsService';
import type { ReqForecast } from '../reqForecastService';
import type { ReqTarget } from '../openReqTargets';
import type { RoleHealthMetrics } from '../../types/forecastingTypes';

jest.mock('../../workers/forecastingWorkerLoader', () => ({ getForecastingWorker: jest.fn(() => null), resetForecastingWorker: jest.fn() }));

const health = (reqId: string, range: RoleHealthMetrics['predictedFillDateRange'] = null) =>
  ({ reqId, predictedFillDateRange: range }) as unknown as RoleHealthMetrics;
const utc = (y: number, m: number, d: number) => Date.UTC(y, m, d);
const forecast = (reqId: string, etaP75: number | null, pastBenchmark = false, mc: ReqForecast['monteCarlo'] = null): ReqForecast =>
  ({ reqId, etaP50Ms: etaP75, etaP75Ms: etaP75, pastBenchmark, monteCarlo: mc, pipelineSize: mc ? 3 : 0, simulated: true });
const goal = (date: string): ReqTarget => ({ date, source: 'TTF SLA', days: 45 });

it('is on track when the 75% ETA is on or before the target, at risk after it', () => {
  expect(forecastRow(health('a'), forecast('a', utc(2026, 10, 12)), goal('2026-11-12')).status).toBe('on-track');
  const late = forecastRow(health('b'), forecast('b', utc(2026, 10, 20)), goal('2026-11-12'));
  expect(late.status).toBe('at-risk');
  expect(late.daysLate).toBe(8);
});

it('is at risk when the req has used its whole 75% time to fill, whatever the date says', () => {
  expect(forecastRow(health('a'), forecast('a', utc(2026, 10, 1), true), goal('2026-12-01')).status).toBe('at-risk');
});

it('has no verdict without a target, and waits while the target or the forecast is loading', () => {
  expect(forecastRow(health('a'), forecast('a', utc(2026, 10, 1)), { date: null, source: 'Unavailable' }).status).toBe('no-target-date');
  expect(forecastRow(health('a'), forecast('a', utc(2026, 10, 1)), { date: null, source: 'Loading' }).status).toBe('pending');
  const notYet = forecastRow(health('a'), undefined, goal('2026-11-12'));
  expect(notYet).toMatchObject({ status: 'pending', forecastPending: true });
});

it('carries the simulated forecast, else the benchmark range', () => {
  const mc = { p10Ms: utc(2026, 10, 2), p50Ms: utc(2026, 10, 12), p90Ms: utc(2026, 11, 3), confidence: 'HIGH' as const };
  const simulated = forecastRow(health('a'), forecast('a', utc(2026, 10, 1), false, mc), goal('2026-11-12'));
  expect(simulated.forecast?.p50.getTime()).toBe(mc.p50Ms);
  const range = { min: new Date(2026, 9, 30), max: new Date(2026, 11, 3) };
  expect(forecastRow(health('b', range), forecast('b', utc(2026, 10, 1)), goal('2026-11-12'))).toMatchObject({ forecast: null, benchmarkRange: range });
});

it('counts the three states and orders the table at risk first, latest first', () => {
  const rows = [
    forecastRow(health('ok'), forecast('ok', utc(2026, 10, 1)), goal('2026-11-12')),
    forecastRow(health('late-5'), forecast('late-5', utc(2026, 10, 17)), goal('2026-11-12')),
    forecastRow(health('none'), forecast('none', utc(2026, 10, 1)), { date: null, source: 'Unavailable' }),
    forecastRow(health('late-20'), forecast('late-20', utc(2026, 11, 2)), goal('2026-11-12')),
  ];
  expect(forecastSummary(rows)).toEqual({ total: 4, onTrack: 1, atRisk: 2, noTarget: 1, pending: 0 });
  expect([...rows].sort(compareByOnTrack).map(r => r.reqId)).toEqual(['late-20', 'late-5', 'none', 'ok']);
});

it('places reqs by the month of their simulated 50% date, with a Later bucket and the unplaced counted', () => {
  const asOf = new Date(2026, 9, 19);
  const at = (reqId: string, y: number, m: number, d: number) => forecastRow(
    health(reqId),
    forecast(reqId, null, false, { p10Ms: Date.UTC(y, m, d), p50Ms: new Date(y, m, d).getTime(), p90Ms: Date.UTC(y, m, d), confidence: 'MEDIUM' }),
    goal('2026-12-31'),
  );
  const rows = [at('oct', 2026, 9, 30), at('nov-1', 2026, 10, 2), at('nov-2', 2026, 10, 28), at('far', 2027, 6, 1), forecastRow(health('empty'), forecast('empty', null), goal('2026-12-31'))];
  const { buckets, notForecast } = expectedFillsByMonth(rows, asOf, 3);
  expect(buckets.map(b => [b.label, b.reqIds])).toEqual([['Oct', ['oct']], ['Nov', ['nov-1', 'nov-2']], ['Dec', []], ['Later', ['far']]]);
  expect(notForecast).toEqual(['empty']);
});
