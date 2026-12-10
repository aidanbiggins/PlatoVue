/**
 * What a blueprint carries out of the page (the summary), the team hours it
 * needs, and how a saved one is tracked on the req it became.
 */
import { buildBlueprint } from '../blueprintPlan';
import { summarizeBlueprint } from '../blueprintSummary';
import { blueprintTeamLoad, cohortReqIds } from '../teamLoad';
import { planVsActual } from '../planVsActual';
import { paramsFromRow } from '../savedBlueprints';
import { sanitizeBlueprintSummary } from '../../../../shared/reportSharePolicy';
import type { HireRecord } from '../hireIndex';
import type { InterviewLoadRecord } from '../interviewLoadIndex';
import { cohortKeyOf } from '../../forecastingService';
import { DEFAULT_CONFIG } from '../../../types/config';
import type { CohortBenchmark, ForecastingBenchmarks, RoleProfile } from '../../../types/forecastingTypes';
import type { Candidate, Event, Requisition } from '../../../types/entities';

jest.mock('../../../workers/forecastingWorkerLoader', () => ({ getForecastingWorker: jest.fn(() => null) }));
jest.mock('../../../../lib/supabase', () => ({ supabase: null }));

const DAY = 86_400_000;
const KICKOFF = new Date('2026-10-01T00:00:00Z');
const ROLE: RoleProfile = { function: 'Engineering', level: 'Senior', locationType: '', jobFamily: '', hiringManagerId: 'hm-1' };

const hire = (i: number): HireRecord => ({
  candidateId: `h${i}`, reqId: `r${i % 2}`, function: 'Engineering', level: 'Senior', jobFamily: null, locationType: null,
  hiringManagerId: 'hm-1', source: 'Sourced', fillDays: 40 + i, stepDays: { SCREEN: 20 + i, HM_SCREEN: 25 + i, ONSITE: 30 + i, OFFER: 38 + i },
  startMs: KICKOFF.getTime() - 400 * DAY, hiredAtMs: KICKOFF.getTime() - (300 - i) * DAY,
});
const RECORDS = Array.from({ length: 8 }, (_, i) => hire(i));
const cohort = (key: string): CohortBenchmark => ({
  cohortKey: key, medianTTF: 44, p25TTF: 42, p75TTF: 46, sampleSize: 8, ttfSampleSize: 8, medianPipelineDepth: 10,
  stageConversionRates: { SCREEN: 0.5, HM_SCREEN: 0.5, ONSITE: 0.5, OFFER: 0.8 },
  stageConversionSampleSizes: { SCREEN: 40, HM_SCREEN: 20, ONSITE: 10, OFFER: 10 },
  stageConversionSampleIds: { SCREEN: ['h1'], HM_SCREEN: ['h1'], ONSITE: ['h1'], OFFER: ['h1'] },
  appliedToScreen: { passRate: 0.25, sampleSize: 160, sampleIds: ['h1'] },
  sourceHireRates: { Sourced: 0.1 }, sourceSampleSizes: { Sourced: 50 }, sourceTTF: {}, stageDurations: [],
} as CohortBenchmark);
const BENCHMARKS: ForecastingBenchmarks = {
  global: cohort('global'), byFunction: { Engineering: cohort('function:Engineering') }, byCohort: { [cohortKeyOf('Engineering', 'Senior')]: cohort('cohort') },
  byLevel: {}, byJobFamily: {}, byLocationType: {}, byHM: {}, hires: RECORDS,
};
const plan = (hires = 2, target: Date | null = new Date('2026-12-01T00:00:00Z')) =>
  buildBlueprint({ profile: ROLE, hires, kickoff: KICKOFF, target, confidence: 75, benchmarks: BENCHMARKS, hmFriction: [], config: DEFAULT_CONFIG });

describe('summarizeBlueprint', () => {
  test('carries no candidate, req or person id, and survives the share allow-list unchanged', () => {
    const summary = summarizeBlueprint(plan(), { profile: ROLE, hires: 2, confidence: 75, kickoff: KICKOFF });
    const json = JSON.stringify(summary);
    for (const id of ['h1', 'h2', 'r0', 'r1', 'hm-1']) expect(json).not.toMatch(new RegExp(`"${id}"`));
    expect(sanitizeBlueprintSummary(JSON.parse(json))).toEqual(summary);
    expect(summary.headline).toMatch(/^2 hires by Dec 1, 2026 is on track/);
    expect(summary.funnel.find(f => f.key === 'OFFER')?.mustEnter).toBe(3);
  });

  test('the allow-list refuses anything that is not a version 1 blueprint', () => {
    expect(() => sanitizeBlueprintSummary({ kind: 'leader-view' })).toThrow();
    expect(() => sanitizeBlueprintSummary({ kind: 'blueprint', version: 1, role: {}, asOf: '2026-10-01', timing: { date: '2026-11-01' } })).toThrow();
  });
});

describe('blueprintTeamLoad', () => {
  const rec = (candidateId: string, reqId: string, step: InterviewLoadRecord['step'], personMinutes: number, complete = true, sitters = ['p1']): InterviewLoadRecord =>
    ({ candidateId, reqId, step, personMinutes, sittings: 1, complete, sitters });
  const reqs = [
    { req_id: 'r0', function: 'Engineering', level: 'Senior' },
    { req_id: 'r1', function: 'Engineering', level: 'Senior' },
    { req_id: 'other', function: 'Sales', level: 'Senior' },
  ] as Requisition[];

  test('hours per candidate are the cohort median of complete records, times the candidates the plan sends in', () => {
    const p = plan(1, null);
    const rows = blueprintTeamLoad(p, [
      rec('a', 'r0', 'SCREEN', 30), rec('b', 'r1', 'SCREEN', 60), rec('c', 'r0', 'SCREEN', 45),
      rec('d', 'r0', 'SCREEN', 600, false), // a sitting with no booked length: left out
      rec('e', 'other', 'SCREEN', 999),     // another function: not this cohort
    ], cohortReqIds(reqs, ROLE, p.cohort.tier));
    const screens = rows.find(r => r.step === 'SCREEN')!;
    expect(screens.n).toBe(3);
    expect(screens.from).toBe('cohort');
    expect(screens.hoursPerCandidate).toBe(0.75);
    const mustEnter = p.funnel.find(f => f.key === 'SCREEN')!.mustEnter!;
    expect(screens.totalHours).toBeCloseTo(0.75 * mustEnter);
  });

  test('a step the cohort never measured borrows all roles and says so; nothing measured stays null', () => {
    const p = plan(1, null);
    const rows = blueprintTeamLoad(p, [rec('e', 'other', 'ONSITE', 240, true, ['x'])], cohortReqIds(reqs, ROLE, p.cohort.tier));
    const onsite = rows.find(r => r.step === 'ONSITE')!;
    expect(onsite).toMatchObject({ from: 'all roles', hoursPerCandidate: 4, n: 1, sitters: [] });
    expect(rows.find(r => r.step === 'HM_SCREEN')).toMatchObject({ hoursPerCandidate: null, totalHours: null, n: 0 });
  });
});

describe('planVsActual', () => {
  test('lays the saved plan on the req\'s own clock and counts who reached each step or later', () => {
    const summary = summarizeBlueprint(plan(1, null), { profile: ROLE, hires: 1, confidence: 75, kickoff: KICKOFF });
    const opened = new Date('2026-11-01T00:00:00Z');
    const req = { req_id: 'new', opened_at: opened } as Requisition;
    const cand = (id: string, stage: string, extra: Partial<Candidate> = {}) => ({ candidate_id: id, req_id: 'new', current_stage: stage, applied_at: opened, ...extra }) as unknown as Candidate;
    const candidates = [cand('a', 'APPLIED'), cand('b', 'SCREEN'), cand('c', 'ONSITE'), cand('d', 'HIRED', { disposition: 'Hired', hired_at: new Date('2026-11-20T00:00:00Z') } as Partial<Candidate>)];
    const result = planVsActual(summary, req, candidates, [] as Event[], DEFAULT_CONFIG, new Date('2026-11-15T00:00:00Z'));
    expect(result.elapsedDays).toBe(14);
    expect(result.planDate?.toISOString().slice(0, 10)).toBe(new Date(opened.getTime() + summary.timing.days * DAY).toISOString().slice(0, 10));
    const step = (k: string) => result.steps.find(s => s.key === k)!;
    expect(step('APPLIED').actual).toBe(4);
    expect(step('SCREEN').actual).toBe(3);
    expect(step('ONSITE').actual).toBe(2);
    expect(result.hires).toBe(1);
    // The plan's own pace, two weeks in, capped at the step's total.
    const screen = summary.funnel.find(f => f.key === 'SCREEN')!;
    expect(step('SCREEN').plannedToDate).toBe(Math.min(screen.mustEnter!, Math.floor(screen.perWeek! * 2)));
  });

  test('a req with no open date has no elapsed days, no plan date and no pace to date', () => {
    const summary = summarizeBlueprint(plan(1, null), { profile: ROLE, hires: 1, confidence: 75, kickoff: KICKOFF });
    const result = planVsActual(summary, { req_id: 'x', opened_at: null } as unknown as Requisition, [], [], DEFAULT_CONFIG, KICKOFF);
    expect(result.elapsedDays).toBeNull();
    expect(result.planDate).toBeNull();
    expect(result.steps.every(s => s.plannedToDate === null && s.dueBy === null)).toBe(true);
  });
});

describe('paramsFromRow', () => {
  test('keeps a saved blueprint\'s inputs and drops anything malformed', () => {
    expect(paramsFromRow({ profile: { function: 'Sales', level: 7 }, hires: 0, target: 'soon', confidence: 60, edits: { rates: { OFFER: 0.9, SCREEN: 'x' } } })).toEqual({
      profile: { function: 'Sales', level: '', jobFamily: '', locationType: '', hiringManagerId: undefined },
      hires: 1, target: null, confidence: 75, edits: { rates: { OFFER: 0.9 }, gaps: {} },
    });
  });
});
