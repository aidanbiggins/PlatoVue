import { runwayTrackRecord } from '../runwayTrackRecord';
import { DEFAULT_CONFIG } from '../../types/config';
import { CandidateDisposition, RequisitionStatus } from '../../types/entities';

jest.mock('../hiringRunwayService', () => ({
  RUNWAY_HORIZON_OPTIONS: [4, 8, 12, 26],
  RUNWAY_YIELD_WINDOW_DAYS: 180,
  measureHiringRunway: jest.fn(),
  projectHiringRunway: jest.fn(),
}));

const NOW = new Date('2026-10-22T12:00:00Z');
const DAY = 86_400_000;
const hire = (id: string, daysAgo: number) => ({ candidate_id: id, req_id: 'R1', disposition: CandidateDisposition.Hired, is_hire: true, hired_at: new Date(NOW.getTime() - daysAgo * DAY), applied_at: new Date(NOW.getTime() - 400 * DAY), current_stage: 'HIRED' });

describe('runwayTrackRecord', () => {
  beforeEach(() => {
    const svc = require('../hiringRunwayService');
    svc.measureHiringRunway.mockImplementation(({ now }: { now: Date }) => ({ asOf: now }));
    // Every replay forecasts 2 hires a week, whatever the horizon.
    svc.projectHiringRunway.mockImplementation((_m: unknown, horizon: number) => ({ projection: { expectedHires: 2 * horizon } }));
  });

  const input = (extra = {}) => ({
    requisitions: [{ req_id: 'R1', status: RequisitionStatus.Open, opened_at: new Date(NOW.getTime() - 500 * DAY), closed_at: null, raw_data: null }] as any[],
    // One hire a week for the past 40 weeks.
    candidates: Array.from({ length: 40 }, (_, i) => hire(`H${i}`, i * 7 + 1)) as any[],
    events: [], users: [], config: { ...DEFAULT_CONFIG, dataWindowDays: null } as any, now: NOW, ...extra,
  });

  test('scores only forecasts whose horizon has passed, against the hires that landed in it', () => {
    const r = runwayTrackRecord(input());
    expect(r.points.every(p => p.asOf.getTime() + p.horizonWeeks * 7 * DAY <= NOW.getTime())).toBe(true);
    const eight = r.byHorizon[8]!;
    // Forecast 16, about 8 hires landed each time: off by about 8, running high.
    expect(eight.typicalMiss).toBeCloseTo(8, 0);
    expect(eight.bias).toBeGreaterThan(0);
    expect(eight.meanActual).toBeCloseTo(8, 0);
    expect(r.byHorizon[4]!.n).toBeGreaterThanOrEqual(r.byHorizon[26]?.n ?? 0);
  });

  test('stops at the time budget and says how many days it skipped', () => {
    let t = 0;
    const r = runwayTrackRecord(input({ budgetMs: 10, clock: () => (t += 6) }));
    expect(r.skipped).toBeGreaterThan(0);
    expect(r.points.length).toBeGreaterThan(0);
  });

  test("no replay day before the data window's yield window", () => {
    const r = runwayTrackRecord(input({ config: { ...DEFAULT_CONFIG, dataWindowDays: 240 } }));
    const earliest = NOW.getTime() - 240 * DAY + 180 * DAY;
    expect(r.points.every(p => p.asOf.getTime() >= earliest - DAY)).toBe(true);
  });
});
