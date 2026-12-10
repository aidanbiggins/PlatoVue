import { buildBlueprint, type BlueprintInput } from '../blueprintPlan';
import type { HireRecord } from '../hireIndex';
import { predictTimeToFill, cohortKeyOf } from '../../forecastingService';
import { DEFAULT_CONFIG } from '../../../types/config';
import type { CohortBenchmark, ForecastingBenchmarks, RoleProfile } from '../../../types/forecastingTypes';

jest.mock('../../../workers/forecastingWorkerLoader', () => ({ getForecastingWorker: jest.fn(() => null) }));

const DAY = 86_400_000;
const KICKOFF = new Date('2026-10-01T00:00:00Z');
const ROLE: RoleProfile = { function: 'Engineering', level: 'Senior', locationType: '', jobFamily: 'Exempt' };

function hire(i: number, over: Partial<HireRecord> = {}): HireRecord {
  // Screen at 20+i, HM 25+i, onsite 30+i, offer 38+i, hired 40+i.
  return {
    candidateId: `h${i}`, reqId: `r${i % 3}`, function: 'Engineering', level: 'Senior', jobFamily: 'Exempt', locationType: null,
    hiringManagerId: i % 2 ? 'hm-1' : 'hm-2', source: i % 4 === 0 ? 'Referral' : 'Sourced',
    fillDays: 40 + i, stepDays: { SCREEN: 20 + i, HM_SCREEN: 25 + i, ONSITE: 30 + i, OFFER: 38 + i },
    startMs: KICKOFF.getTime() - 400 * DAY, hiredAtMs: KICKOFF.getTime() - (300 - i) * DAY,
    ...over,
  };
}

function cohort(key: string, records: HireRecord[], extra: Partial<CohortBenchmark> = {}): CohortBenchmark {
  const days = records.map(r => r.fillDays).sort((a, b) => a - b);
  const q = (p: number) => days[Math.round((p / 100) * (days.length - 1))];
  return {
    cohortKey: key, medianTTF: q(50), p25TTF: q(25), p75TTF: q(75), sampleSize: records.length, ttfSampleSize: records.length,
    medianPipelineDepth: 20,
    stageConversionRates: { SCREEN: 0.5, HM_SCREEN: 0.5, ONSITE: 0.5, OFFER: 0.8 },
    stageConversionSampleSizes: { SCREEN: 100, HM_SCREEN: 50, ONSITE: 25, OFFER: 12 },
    stageConversionSampleIds: { SCREEN: ['c1'], HM_SCREEN: ['c2'], ONSITE: ['c3'], OFFER: ['c4'] },
    appliedToScreen: { passRate: 0.25, sampleSize: 400, sampleIds: ['a1'] },
    sourceHireRates: { Sourced: 0.1, Referral: 0.25 }, sourceSampleSizes: { Sourced: 60, Referral: 20 }, sourceTTF: { Sourced: 40, Referral: 30 },
    stageDurations: [],
    ...extra,
  } as CohortBenchmark;
}

function benchmarks(records: HireRecord[]): ForecastingBenchmarks {
  return {
    global: cohort('global', records),
    byFunction: { Engineering: cohort('function:Engineering', records) },
    byCohort: { [cohortKeyOf('Engineering', 'Senior')]: cohort('cohort:Engineering|Senior', records) },
    byLevel: {}, byJobFamily: {}, byLocationType: {}, byHM: {},
    hires: records,
  };
}

const RECORDS = Array.from({ length: 10 }, (_, i) => hire(i));
const base = (over: Partial<BlueprintInput> = {}): BlueprintInput => ({
  profile: ROLE, hires: 1, kickoff: KICKOFF, target: null, confidence: 75,
  benchmarks: benchmarks(RECORDS), hmFriction: [], config: DEFAULT_CONFIG, ...over,
});

describe('buildBlueprint', () => {
  test('timing is the shared engine\'s, so Blueprint agrees with Scenarios and On-track', () => {
    const plan = buildBlueprint(base());
    const ttf = predictTimeToFill(ROLE, benchmarks(RECORDS), [], DEFAULT_CONFIG);
    expect([plan.timing.p25, plan.timing.p50, plan.timing.p75]).toEqual([ttf.p25Days, ttf.medianDays, ttf.p75Days]);
    expect(plan.cohort.tier).toBe('functionLevel');
    expect(plan.cohort.hires).toBe(10);
    expect(plan.cohort.hireIds).toHaveLength(10);
  });

  test('milestones run in order, back from the plan end, with each gap measured on hires that took both steps', () => {
    const plan = buildBlueprint(base());
    const days = plan.milestones.map(m => m.day);
    expect(plan.milestones.map(m => m.step)).toEqual(['SCREEN', 'HM_SCREEN', 'ONSITE', 'OFFER', 'HIRED']);
    expect(days[4]).toBe(plan.timing.days);
    for (let i = 1; i < days.length; i++) expect(days[i]!).toBeGreaterThanOrEqual(days[i - 1]!);
    // Gaps: 5, 5, 8, 2 days on every hire.
    expect(plan.milestones.map(m => m.gap?.value ?? null)).toEqual([5, 5, 8, 2, null]);
    expect(plan.milestones[0].gap!.n).toBe(10);
  });

  test('a gap the cohort never measured comes from a wider rung and says so', () => {
    const pairOnly = RECORDS.map(r => ({ ...r, stepDays: { ...r.stepDays, HM_SCREEN: null } }));
    const b = benchmarks(pairOnly);
    // The function rung has one extra hire who did take the HM step.
    b.hires = [...pairOnly, hire(20, { level: 'Junior' })];
    const plan = buildBlueprint(base({ benchmarks: b }));
    const screen = plan.milestones[0].gap!;
    expect(screen.borrowed).toBe(true);
    // The next wider rung is function × job family (both Exempt), before the whole function.
    expect(screen.from).toBe('similar Engineering Exempt roles');
    expect(screen.n).toBe(1);
  });

  test('with no measured gap anywhere, the earlier milestones have no day rather than a guess', () => {
    const b = benchmarks(RECORDS.map(r => ({ ...r, stepDays: { ...r.stepDays, ONSITE: null } })));
    const plan = buildBlueprint(base({ benchmarks: b }));
    expect(plan.milestones.find(m => m.step === 'OFFER')!.day).not.toBeNull();
    expect(plan.milestones.find(m => m.step === 'ONSITE')!.day).toBeNull();
    expect(plan.milestones.find(m => m.step === 'SCREEN')!.day).toBeNull();
  });

  test('the funnel works up from the hires with one rate per step, and stops at an unmeasured rate', () => {
    const plan = buildBlueprint(base({ hires: 2 }));
    expect(plan.funnel.map(f => [f.key, f.mustEnter])).toEqual([['APPLIED', 96], ['SCREEN', 24], ['HM_SCREEN', 12], ['ONSITE', 6], ['OFFER', 3]]);
    const b = benchmarks(RECORDS);
    for (const c of [b.global, b.byFunction.Engineering, b.byCohort[cohortKeyOf('Engineering', 'Senior')]]) delete c.stageConversionRates.HM_SCREEN;
    const missing = buildBlueprint(base({ benchmarks: b }));
    expect(missing.funnel.find(f => f.key === 'HM_SCREEN')!.mustEnter).toBeNull();
    expect(missing.funnel.find(f => f.key === 'APPLIED')!.mustEnter).toBeNull();
    expect(missing.funnel.find(f => f.key === 'ONSITE')!.mustEnter).not.toBeNull();
  });

  test('what-if edits sit beside the measured value, move the plan, and never touch the benchmarks', () => {
    const b = benchmarks(RECORDS);
    const before = JSON.stringify(b);
    const plan = buildBlueprint(base({ benchmarks: b, edits: { rates: { OFFER: 1 }, gaps: { ONSITE: 18 } } }));
    const offer = plan.funnel.find(f => f.key === 'OFFER')!;
    expect(offer.rate).toMatchObject({ value: 1, measured: 0.8, edited: true });
    expect(offer.mustEnter).toBe(1);
    expect(plan.timing.editDelta).toBe(10);
    expect(plan.timing.days).toBe(plan.timing.p75 + 10);
    expect(plan.edited).toBe(true);
    expect(JSON.stringify(b)).toBe(before);
  });

  test('a target date gives the share of past hires that filled in time and the latest kickoff', () => {
    const target = new Date(KICKOFF.getTime() + 45 * DAY);
    const plan = buildBlueprint(base({ target }));
    // Fill days 40..49: 6 of 10 are 45 or fewer.
    expect(plan.target!.likelihood).toBeCloseTo(0.6, 5);
    expect(plan.target!.meets).toBe(plan.timing.days <= 45);
    expect(plan.target!.latestKickoff.getTime()).toBe(target.getTime() - plan.timing.days * DAY);
    // A start date that holds is planned back from; one out of reach runs to the date the plan lands.
    expect(plan.planEnd).toEqual(plan.target!.meets ? target : plan.timing.date);
    expect(plan.target!.daysLate).toBe(Math.max(0, plan.timing.days - 45));
  });

  test('a start date out of reach does not squeeze the steps: the plan runs to the date it lands', () => {
    const tight = new Date(KICKOFF.getTime() + 10 * DAY);
    const plan = buildBlueprint(base({ target: tight }));
    expect(plan.target!.meets).toBe(false);
    expect(plan.planEnd).toEqual(plan.timing.date);
    expect(plan.milestones[plan.milestones.length - 1].day).toBe(plan.timing.days);
    // Comfortable start date: planned back from it, so the steps sit later.
    const easy = buildBlueprint(base({ target: new Date(KICKOFF.getTime() + 120 * DAY) }));
    expect(easy.planEnd.getTime()).toBe(KICKOFF.getTime() + 120 * DAY);
  });

  test('no past hire on record gives no likelihood, never 0%', () => {
    const b = benchmarks(RECORDS);
    b.hires = [];
    expect(buildBlueprint(base({ benchmarks: b, target: new Date(KICKOFF.getTime() + 45 * DAY) })).target!.likelihood).toBeNull();
  });

  test('sources: where past hires came from, and what each must supply at its measured hire rate', () => {
    const plan = buildBlueprint(base({ hires: 4 }));
    const sourced = plan.sources.find(s => s.source === 'Sourced')!;
    expect(sourced.pastHires).toBe(7);
    expect(sourced.candidatesNeeded).toBe(Math.ceil((4 * 0.7) / 0.1));
  });

  test('outreach: contacts needed at the team\'s measured sourced adds per contact (D11)', () => {
    const plan = buildBlueprint(base({ hires: 4, outreach: { contacted: 500, sourcedAdds: 50, weeks: 8 } }));
    expect(plan.outreach).toMatchObject({ sourcedCandidatesNeeded: 28, addsPerContact: 0.1, contactsNeeded: 280 });
    expect(buildBlueprint(base({ hires: 4 })).outreach).toBeNull();
  });

  test('the manager line is their own measured record, never folded into the estimate', () => {
    const withHm = buildBlueprint(base({ profile: { ...ROLE, hiringManagerId: 'hm-1' } }));
    expect(withHm.manager).toMatchObject({ hiringManagerId: 'hm-1', hires: 5 });
    expect(withHm.timing.p50).toBe(buildBlueprint(base()).timing.p50);
  });
});
