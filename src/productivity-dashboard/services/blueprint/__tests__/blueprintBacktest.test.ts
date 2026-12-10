import {
  blueprintAccuracyConfidence,
  blueprintAccuracyLine,
  runBlueprintBacktest,
  runBlueprintBacktestChunked,
  summarizeBlueprintBacktest,
  type BlueprintBacktestInput,
} from '../blueprintBacktest';
import * as calibration from '../../onTrackCalibrationService';
import { buildBenchmarksAsOf } from '../../onTrackCalibrationService';
import { predictTimeToFill } from '../../forecastingService';
import { DEFAULT_CONFIG } from '../../../types/config';
import type { Candidate, Requisition } from '../../../types/entities';

jest.mock('../../../workers/forecastingWorkerLoader', () => ({ getForecastingWorker: jest.fn(() => null) }));

const DAY = 86_400_000;
const day = (iso: string) => new Date(`${iso}T00:00:00Z`);

// One req, one hire who applied the day it opened, so the fill clock starts at
// the req's open date and the fill is exactly `fill` days.
function filled(id: string, start: string, fill: number): { req: Requisition; hire: Candidate } {
  const opened = day(start);
  const hiredAt = new Date(opened.getTime() + fill * DAY);
  const req = {
    req_id: id, status: 'Closed', opened_at: opened, closed_at: hiredAt,
    function: 'Engineering', level: 'Senior', job_family: 'Backend', location_type: 'Remote',
  } as unknown as Requisition;
  const hire = {
    candidate_id: `c-${id}`, req_id: id, disposition: 'Hired', current_stage: 'HIRED',
    applied_at: opened, hired_at: hiredAt, source: 'Sourced',
  } as unknown as Candidate;
  return { req, hire };
}

// Hand-checkable history (all Engineering / Senior, today = 2025-12-01):
//   E1..E5  start Jan-Feb 2025, fill 30   -> nothing was known before them: skipped
//   X       start 2025-03-01, fill 28     -> as of Feb 28 only E1, E2 are hired: P25/50/75 = 30
//   Y       start 2025-03-02, fill 30     -> same month, same benchmarks
//   L1..L3  start 2025-05-01/03/05, fill 90 -> as of Apr 30: E1-E5, X, Y (all 28-30 days)
//   T       start 2025-06-10, fill 100    -> as of May 31 the L hires (hired Jul 30+) are still in its future
const SPEC: Array<[string, string, number]> = [
  ['E1', '2025-01-05', 30], ['E2', '2025-01-10', 30], ['E3', '2025-02-03', 30], ['E4', '2025-02-08', 30], ['E5', '2025-02-15', 30],
  ['X', '2025-03-01', 28], ['Y', '2025-03-02', 30],
  ['L1', '2025-05-01', 90], ['L2', '2025-05-03', 90], ['L3', '2025-05-05', 90],
  ['T', '2025-06-10', 100],
];
const ROWS = SPEC.map(([id, start, fill]) => filled(id, start, fill));
const NOW = day('2025-12-01').getTime();

const input = (over: Partial<BlueprintBacktestInput> = {}): BlueprintBacktestInput => ({
  requisitions: ROWS.map(r => r.req), candidates: ROWS.map(r => r.hire), events: [], users: [],
  config: DEFAULT_CONFIG, nowMs: NOW, ...over,
});

afterEach(() => jest.restoreAllMocks());

describe('runBlueprintBacktest', () => {
  test('counts what was replayed, what was held, and what had no history', () => {
    const report = runBlueprintBacktest(input());
    expect(report.n).toBe(6);
    expect(report.skippedNoHistory).toBe(5);
    expect(report.lookbackDays).toBe(730);
    // Newest first, each dated by the day its fill clock started.
    expect(report.results.map(r => [r.reqId, r.startedOn])).toEqual([
      ['T', '2025-06-10'], ['L3', '2025-05-05'], ['L2', '2025-05-03'], ['L1', '2025-05-01'], ['Y', '2025-03-02'], ['X', '2025-03-01'],
    ]);
    const byId = Object.fromEntries(report.results.map(r => [r.reqId, r]));
    expect(byId.X).toMatchObject({ p25: 30, p50: 30, p75: 30, actualDays: 28, tier: 'global' });
    // Every req here shares function, level and job family, so the narrowest rung matches.
    expect(byId.L1).toMatchObject({ p25: 30, p50: 30, p75: 30, actualDays: 90, tier: 'functionLevelFamily' });
    expect(byId.T).toMatchObject({ p75: 30, actualDays: 100 });
    // X filled inside P75 but under P25; Y inside both; L1-L3 and T missed.
    expect(report.p75Held).toBe(2);
    expect(report.rangeHeld).toBe(1);
    // Misses: X 2, Y 0, L 60 x3, T 70 -> median 60.
    expect(report.medianAbsErrorDays).toBe(60);
  });

  test('a req still open counts once its outcome is known: past its P75 is a miss, inside it is too soon to tell', () => {
    const openReq = (id: string, start: string) => ({
      req_id: id, status: 'Open', opened_at: day(start), closed_at: null,
      function: 'Engineering', level: 'Senior', job_family: 'Backend', location_type: 'Remote',
    } as unknown as Requisition);
    // As of Jun 30 the P75 for these roles is 30 days (E1-E5, X, Y; the L hires land later).
    const late = openReq('OPEN-LATE', '2025-07-01');   // open 153 days by Dec 1: past its P75
    const fresh = openReq('OPEN-NEW', '2025-11-20');   // open 11 days: too soon
    const closedEmpty = { ...openReq('CLOSED-EMPTY', '2025-07-02'), status: 'Closed', closed_at: day('2025-08-01') } as unknown as Requisition;
    const report = runBlueprintBacktest(input({ requisitions: [...ROWS.map(r => r.req), late, fresh, closedEmpty] }));
    const ids = report.results.map(r => r.reqId);
    expect(ids).toContain('OPEN-LATE');
    expect(ids).not.toContain('OPEN-NEW');
    expect(ids).not.toContain('CLOSED-EMPTY');
    expect(report.openPastP75).toBe(1);
    expect(report.tooSoon).toBe(1);
    expect(report.n).toBe(7);
    // The open miss counts against both measures, and not in the median miss (no fill yet).
    expect(report.p75Held).toBe(2);
    expect(report.rangeHeld).toBe(1);
    expect(report.medianAbsErrorDays).toBe(60);
    expect(blueprintAccuracyLine(report)).toMatch(/held on 2 of 7 past reqs \(29%\).*1 of the misses are reqs still open past their P75\./);
  });

  test('a req counts only once its P75 has passed, whichever way it went (an early fill is not an early hit)', () => {
    // As of Dec 1 a req opened Nov 25 and already filled in 3 days is inside its P75 (30): too soon, like its open sibling.
    const early = filled('EARLY', '2025-11-25', 3);
    const report = runBlueprintBacktest(input({ requisitions: [...ROWS.map(r => r.req), early.req], candidates: [...ROWS.map(r => r.hire), early.hire] }));
    expect(report.results.map(r => r.reqId)).not.toContain('EARLY');
    expect(report.tooSoon).toBe(1);
    expect(report.n).toBe(6);
  });

  test('the cap counts reqs with a known outcome, so recent open reqs that are too soon cannot shrink the sample', () => {
    const fresh = ['N1', 'N2', 'N3'].map((id, i) => ({
      req_id: id, status: 'Open', opened_at: day(`2025-11-2${i}`), closed_at: null,
      function: 'Engineering', level: 'Senior', job_family: 'Backend', location_type: 'Remote',
    } as unknown as Requisition));
    const report = runBlueprintBacktest(input({ requisitions: [...ROWS.map(r => r.req), ...fresh], maxReqs: 2 }));
    expect(report.tooSoon).toBe(3);
    expect(report.n).toBe(2);
    expect(report.results.map(r => r.reqId)).toEqual(['T', 'L3']);
  });

  test('as of the day the clock started: a hire made after a req began is not in its benchmarks', () => {
    const report = runBlueprintBacktest(input());
    const t = report.results.find(r => r.reqId === 'T')!;
    // The L reqs were hired Jul 30 - Aug 3, after T began on Jun 10. Leaked in, P75 would be 90.
    const leaked = buildBenchmarksAsOf(new Date(NOW), input().requisitions, input().candidates, [], [], [], DEFAULT_CONFIG, { withHireIndex: true });
    const leakedP75 = predictTimeToFill({ function: 'Engineering', level: 'Senior', jobFamily: 'Backend', locationType: 'Remote' }, leaked, [], DEFAULT_CONFIG).p75Days;
    expect(leakedP75).toBe(90);
    expect(t.p75).toBe(30);
    expect(t.p75).not.toBe(leakedP75);
  });

  test('as-of benchmarks carry a hire index of only the hires made before the as-of date', () => {
    const asOf = buildBenchmarksAsOf(day('2025-04-30'), input().requisitions, input().candidates, [], [], [], DEFAULT_CONFIG, { withHireIndex: true });
    expect(asOf.hires!.map(h => h.reqId).sort()).toEqual(['E1', 'E2', 'E3', 'E4', 'E5', 'X', 'Y']);
    expect(Math.max(...asOf.hires!.map(h => h.hiredAtMs))).toBeLessThan(day('2025-04-30').getTime());
    // Without the option the benchmarks stay as they were: no hire index.
    expect(buildBenchmarksAsOf(day('2025-04-30'), input().requisitions, input().candidates, [], [], [], DEFAULT_CONFIG).hires).toBeUndefined();
  });

  test('month cache: one build per month, each as of before the month began (never later than any req in it)', () => {
    const spy = jest.spyOn(calibration, 'buildBenchmarksAsOf');
    runBlueprintBacktest(input());
    // Replayed months: Jan (E1, E2), Feb (E3-E5), Mar (X, Y), May (L1-L3), Jun (T).
    const asOfDays = spy.mock.calls.map(call => (call[0] as Date).toISOString());
    expect(asOfDays).toEqual([
      '2025-05-31T23:59:59.999Z', '2025-04-30T23:59:59.999Z', '2025-02-28T23:59:59.999Z', '2025-01-31T23:59:59.999Z', '2024-12-31T23:59:59.999Z',
    ]);
    expect(spy.mock.calls.every(call => (call[7] as { withHireIndex?: boolean }).withHireIndex === true)).toBe(true);
    // Every as-of date is earlier than the first req of its month.
    const starts = [day('2025-06-10'), day('2025-05-01'), day('2025-03-01'), day('2025-02-03'), day('2025-01-05')];
    spy.mock.calls.forEach((call, i) => expect((call[0] as Date).getTime()).toBeLessThan(starts[i].getTime()));
  });

  test('lookback and cap choose the newest filled reqs by when their clock started', () => {
    const recent = runBlueprintBacktest(input({ lookbackDays: 200 }));
    expect(recent.results.map(r => r.reqId)).toEqual(['T']);
    expect(recent.lookbackDays).toBe(200);
    const capped = runBlueprintBacktest(input({ maxReqs: 2 }));
    expect(capped.results.map(r => r.reqId)).toEqual(['T', 'L3']);
    expect(capped.skippedNoHistory).toBe(0);
  });

  test('a req with several hires is measured on its fastest', () => {
    const t = ROWS.find(r => r.req.req_id === 'T')!;
    const slower = { ...t.hire, candidate_id: 'c-T2', hired_at: new Date(t.req.opened_at!.getTime() + 140 * DAY) } as Candidate;
    const report = runBlueprintBacktest(input({ candidates: [...input().candidates, slower] }));
    expect(report.results.find(r => r.reqId === 'T')!.actualDays).toBe(100);
  });

  test('no filled reqs inside the lookback is an empty report with no line', () => {
    const report = runBlueprintBacktest(input({ nowMs: day('2030-01-01').getTime() }));
    expect(report).toMatchObject({ n: 0, p75Held: 0, rangeHeld: 0, medianAbsErrorDays: null, skippedNoHistory: 0, results: [] });
    expect(blueprintAccuracyLine(report)).toBeNull();
    expect(blueprintAccuracyConfidence(report)).toBeNull();
  });

  test('the chunked run gives the same report, yields between reqs, and stops when cancelled', async () => {
    let yields = 0;
    const chunked = await runBlueprintBacktestChunked(input(), async () => { yields++; });
    expect(chunked).toEqual(runBlueprintBacktest(input()));
    expect(yields).toBeGreaterThan(10);
    expect(await runBlueprintBacktestChunked(input(), async () => {}, () => true)).toBeNull();
  });
});

describe('blueprintAccuracyLine', () => {
  test('says plainly what held, with the low numbers as they are', () => {
    expect(blueprintAccuracyLine(runBlueprintBacktest(input()))).toBe(
      "Blueprint's P75 held on 2 of 6 past reqs (33%), and the P25–P75 range on 1 (17%)."
    );
  });

  test('the example from the spec', () => {
    const results = Array.from({ length: 48 }, (_, i) => ({
      reqId: `r${i}`, startedOn: '2025-01-01', tier: 'global' as const, elapsedDays: 1000,
      p25: 20, p50: 30, p75: 40,
      // 22 inside P25-P75, 9 under P25 (still under P75), 17 over P75.
      actualDays: i < 22 ? 30 : i < 31 ? 15 : 60,
    }));
    const report = summarizeBlueprintBacktest(results, 0, 730);
    expect(blueprintAccuracyLine(report)).toBe("Blueprint's P75 held on 31 of 48 past reqs (65%), and the P25–P75 range on 22 (46%).");
  });

  test('confidence reuses the On-Track calibration thresholds', () => {
    const mk = (n: number, held: number, miss: number) => summarizeBlueprintBacktest(
      Array.from({ length: n }, (_, i) => ({ reqId: `r${i}`, startedOn: '2025-01-01', tier: 'global' as const, elapsedDays: 1000, p25: 20, p50: 30, p75: 40, actualDays: i < held ? 30 + miss : 41 })),
      0, 730);
    expect(blueprintAccuracyConfidence(mk(20, 16, 5))).toBe('high');   // 80% >= 70%, n >= 20, mean miss under 15
    // Coverage and n fit high; a wide range (P75 of 100) held every time but P50 missed by 40 days on average.
    const wide = summarizeBlueprintBacktest(
      Array.from({ length: 20 }, (_, i) => ({ reqId: `r${i}`, startedOn: '2025-01-01', tier: 'global' as const, elapsedDays: 1000, p25: 10, p50: 30, p75: 100, actualDays: 70 })),
      0, 730);
    expect(wide.p75Held).toBe(20);
    expect(blueprintAccuracyConfidence(wide)).toBe('medium');
    expect(blueprintAccuracyConfidence(mk(10, 6, 5))).toBe('medium'); // 60% >= 50%, n >= 10
    expect(blueprintAccuracyConfidence(mk(6, 6, 5))).toBe('low');     // too few reqs
  });
});
