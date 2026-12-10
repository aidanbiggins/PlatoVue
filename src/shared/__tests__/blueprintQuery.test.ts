import '../../weekStart';
import { blueprintFromQuestion, blueprintFromRows, blueprintOptions } from '../blueprintQuery';
import { buildPlanBenchmarks } from '../../productivity-dashboard/services/forecastingService';
import { buildBlueprint } from '../../productivity-dashboard/services/blueprint/blueprintPlan';
import { parseDay, summarizeBlueprint } from '../../productivity-dashboard/services/blueprint/blueprintSummary';
import { mcpQueriesFixture, FIXTURE_NOW } from './mcpQueriesFixture';

jest.mock('../../productivity-dashboard/workers/forecastingWorkerLoader', () => ({ getForecastingWorker: jest.fn(() => null) }));

const KICKOFF = new Date('2026-10-14T00:00:00Z');

describe('blueprintFromRows', () => {
  const rows = mcpQueriesFixture();

  test('is the page\'s plan: the numbers equal summarizeBlueprint(buildBlueprint(...)) over the same rows', () => {
    const benchmarks = buildPlanBenchmarks(rows.requisitions, rows.candidates, rows.events, rows.users, [], rows.config);
    for (const [hires, startBy, confidence] of [[1, null, 75], [3, '2027-03-31', 75], [2, '2026-11-30', 90], [5, null, 50]] as const) {
      const profile = { function: 'Engineering', level: '', jobFamily: '', locationType: '' };
      const direct = summarizeBlueprint(
        buildBlueprint({ profile, hires, kickoff: KICKOFF, target: parseDay(startBy), confidence, benchmarks, hmFriction: [], config: rows.config, outreach: null }),
        { profile, hires, confidence, kickoff: KICKOFF },
      );
      const result = blueprintFromRows(rows, { function: 'engineering', hires, start_by: startBy, confidence }, { now: FIXTURE_NOW });
      expect(result.ok).toBe(true);
      if (result.ok) expect(result.summary).toEqual(direct);
    }
  });

  test('carries the link the page reads, written by the page\'s own writer', () => {
    const result = blueprintFromRows(rows, { function: 'Engineering', hires: 3, start_by: '2027-03-31', confidence: 90 }, { now: FIXTURE_NOW });
    expect(result.ok && result.link).toEqual({ path: '/plan/hiring-blueprint', params: { fn: 'Engineering', hires: '3', target: '2027-03-31', conf: '90' } });
    const defaults = blueprintFromRows(rows, { function: 'Sales' }, { now: FIXTURE_NOW });
    expect(defaults.ok && defaults.link.params).toEqual({ fn: 'Sales' });
  });

  test('counts from the data date, not the clock', () => {
    const result = blueprintFromRows(rows, { function: 'Engineering' }, { now: new Date('2026-10-14T18:00:00Z') });
    expect(result.ok && result.summary.asOf).toBe('2026-10-14');
  });

  test('leaves out every id and name: aggregates only', () => {
    const result = blueprintFromRows(rows, { function: 'Engineering', hires: 2 }, { now: FIXTURE_NOW });
    const text = JSON.stringify(result);
    expect(text).not.toMatch(/"c\d+"|gh-job|JR-\d|gh-hm|gh-recruiter|Example|@example/);
  });

  test('a function that is not there is an error with the closest ones, never another function\'s plan', () => {
    const result = blueprintFromRows(rows, { function: 'Enginering' }, { now: FIXTURE_NOW });
    expect(result).toMatchObject({ ok: false, did_you_mean: ['Engineering'] });
    const none = blueprintFromRows(rows, { function: 'Plumbing' }, { now: FIXTURE_NOW });
    expect(none.ok).toBe(false);
    expect(!none.ok && none.error).toMatch(/Available: Engineering, Sales/);
    const level = blueprintFromRows(rows, { function: 'Engineering', level: 'Principal' }, { now: FIXTURE_NOW });
    expect(level.ok).toBe(false);
  });

  test('refuses inputs it cannot read instead of guessing', () => {
    const ask = (over: object) => blueprintFromRows(rows, { function: 'Engineering', ...over }, { now: FIXTURE_NOW });
    expect(ask({ hires: 0 }).ok).toBe(false);
    expect(ask({ hires: 51 }).ok).toBe(false);
    expect(ask({ hires: 1.5 }).ok).toBe(false);
    expect(ask({ start_by: '2027-02-30' }).ok).toBe(false);
    expect(ask({ start_by: 'March' }).ok).toBe(false);
    expect(ask({ confidence: 80 }).ok).toBe(false);
    expect(blueprintFromRows(rows, { function: '  ' }, { now: FIXTURE_NOW }).ok).toBe(false);
  });

  test('options are the values the requisitions hold', () => {
    const options = blueprintOptions(rows);
    expect(options.functions).toEqual(['Engineering', 'Sales']);
    expect(options.levelsOf('Engineering')).toEqual([]);
  });
});

describe('blueprintFromQuestion', () => {
  const rows = mcpQueriesFixture();

  test('a hiring-plan question is read and answered with the same plan get_blueprint gives', () => {
    const answer = blueprintFromQuestion(rows, 'What would it take to hire 2 engineers by March?', { now: FIXTURE_NOW });
    expect(answer.matched).toBe(true);
    expect(answer.parsed).toEqual({ function: 'Engineering', level: null, hires: 2, start_by: '2027-03-31', confidence: 75 });
    const direct = blueprintFromRows(rows, { function: 'Engineering', hires: 2, start_by: '2027-03-31' }, { now: FIXTURE_NOW });
    expect(answer.result).toEqual(direct);
    expect(answer.answer_markdown).toContain(answer.result!.summary.headline);
  });

  test('anything else is not its question', () => {
    expect(blueprintFromQuestion(rows, 'How many hires did we make in March?', { now: FIXTURE_NOW }).matched).toBe(false);
    expect(blueprintFromQuestion(rows, 'How long does it take to hire?', { now: FIXTURE_NOW }).matched).toBe(false);
  });

  test('no role named: asks which, and says how to ask', () => {
    const answer = blueprintFromQuestion(rows, 'what would it take to hire 2 plumbers by March', { now: FIXTURE_NOW });
    expect(answer.matched).toBe(true);
    expect(answer.result).toBeUndefined();
    expect(answer.answer_markdown).toMatch(/Which role\? .*Engineering, Sales.*get_blueprint/);
  });

  test('a quarter is not turned into a date', () => {
    const answer = blueprintFromQuestion(rows, 'what would it take to hire 2 engineers in Q1', { now: FIXTURE_NOW });
    expect(answer.parsed?.start_by).toBeNull();
    expect(answer.answer_markdown).toMatch(/do not read "Q1" as a date/);
  });
});
