/**
 * @jest-environment <rootDir>/src/productivity-dashboard/evals/askEval/utcEnvironment.js
 */
/**
 * The operator scorecard is aggregates only: counts, scores and band tables,
 * never a requisition, application or person id, and never a name.
 */
import { buildOddsScorecard } from '../openReqOddsScorecard';
import { openReqOddsTrackRecord } from '../openReqOddsTrackRecord';
import { PROJECTION_COHORT_MINIMUM } from '../openReqProjection';
import { buildDemoRows, DEMO_SEED } from '../../../components/landing/demo/demoDataset';
import { prepareOrgRows } from '../../../shared/prepareOrgRows';
import { evalRawRows, evalStoredConfig } from '../../evals/askEval/fixture';

jest.mock('../../workers/forecastingWorkerLoader', () => ({ getForecastingWorker: () => null, resetForecastingWorker: () => undefined }));

const NOW = new Date('2026-12-16T17:00:00.000Z');

describe('buildOddsScorecard on the example company', () => {
  beforeAll(() => { jest.useFakeTimers('modern'); jest.setSystemTime(NOW); });
  afterAll(() => jest.useRealTimers());

  const demo = buildDemoRows(NOW, DEMO_SEED);
  const prepared = prepareOrgRows(evalRawRows(demo), evalStoredConfig(demo));
  const rows = { requisitions: prepared.requisitions, candidates: prepared.candidates, events: prepared.events, users: prepared.users };

  test('carries no id and no name', () => {
    const card = buildOddsScorecard(rows, prepared.config, NOW, { everyWeeks: 2, maxDays: 20, budgetMs: Infinity });
    const text = JSON.stringify(card);
    const record = openReqOddsTrackRecord(rows, prepared.config, NOW, { everyWeeks: 2, maxDays: 20, budgetMs: Infinity });
    expect(record.records.length).toBeGreaterThan(0);
    const ids = new Set<string>([
      ...prepared.requisitions.map(r => r.req_id),
      ...prepared.candidates.map(c => c.candidate_id),
      ...prepared.users.map(u => u.user_id),
      ...record.records.flatMap(r => [r.reqId, ...r.people]),
    ]);
    for (const id of ids) expect(text.includes(`"${id}"`)).toBe(false);
    expect(text).not.toMatch(/req_demo_|cand_demo_|gh-app-/);
    const names = [...new Set([...demo.names.values(), ...prepared.users.map(u => u.name)])].filter(Boolean);
    expect(names.length).toBeGreaterThan(0);
    for (const name of names) expect(text.includes(name as string)).toBe(false);
  });

  test('adds up: bands cover the sample, the fit names its minimum, the status follows it', () => {
    const card = buildOddsScorecard(rows, prepared.config, NOW, { budgetMs: Infinity });
    expect(card.asOf).toBe('2026-12-16');
    expect(card.days.replayed + card.days.skipped).toBe(9);
    expect(card.role.bands.reduce((sum, band) => sum + band.n, 0)).toBe(card.role.n);
    expect(card.role.tones.reduce((sum, tone) => sum + tone.n, 0)).toBe(card.role.n);
    expect(card.stage.bands.reduce((sum, band) => sum + band.n, 0)).toBe(card.stage.n);
    expect(card.calibration.minimum).toBe(PROJECTION_COHORT_MINIMUM);
    expect(card.calibration.fit.n).toBe(card.role.n);
    if (card.role.n < PROJECTION_COHORT_MINIMUM) expect(card.calibration.status).toBe('not_checked');
    expect(card.calibration.heldOut.overall.n).toBeLessThanOrEqual(card.role.n);
  });
});
