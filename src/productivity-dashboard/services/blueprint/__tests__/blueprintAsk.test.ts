import { buildBlueprint } from '../blueprintPlan';
import { buildBlueprintSection } from '../blueprintSection';
import { chooseRole, summaryFromSection } from '../blueprintAsk';
import { isoDay, parseDay, summarizeBlueprint } from '../blueprintSummary';
import { isBlueprintQuestion, parseBlueprintQuestion, parseTarget } from '../blueprintQuestion';
import type { HireRecord } from '../hireIndex';
import { cohortKeyOf } from '../../forecastingService';
import { ALL_HANDLERS, handleDeterministicQuery, matchIntent } from '../../askIntentService';
import { resolveKeyPath, withBlueprintSection } from '../../askFactPackService';
import { withBlueprintQuestion } from '../blueprintPack';
import { chooseSections } from '../../assistantPackSections';
import { DEFAULT_CONFIG } from '../../../types/config';
import type { AskFactPack } from '../../../types/askTypes';
import type { CohortBenchmark, ForecastingBenchmarks } from '../../../types/forecastingTypes';

jest.mock('../../../workers/forecastingWorkerLoader', () => ({ getForecastingWorker: jest.fn(() => null) }));

const DAY = 86_400_000;
const KICKOFF = new Date('2026-10-21T00:00:00Z');

function hire(i: number, over: Partial<HireRecord> = {}): HireRecord {
  return {
    candidateId: `h${i}`, reqId: `r${i % 3}`, function: 'Engineering', level: 'Senior', jobFamily: 'Exempt', locationType: null,
    hiringManagerId: 'hm-1', source: i % 4 === 0 ? 'Referral' : 'Sourced',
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
    stageConversionRates: { SCREEN: 0.5, HM_SCREEN: 0.4, ONSITE: 0.5, OFFER: 0.8 },
    stageConversionSampleSizes: { SCREEN: 100, HM_SCREEN: 50, ONSITE: 25, OFFER: 12 },
    stageConversionSampleIds: { SCREEN: ['c1'], HM_SCREEN: ['c2'], ONSITE: ['c3'], OFFER: ['c4'] },
    appliedToScreen: { passRate: 0.25, sampleSize: 400, sampleIds: ['a1'] },
    sourceHireRates: { Sourced: 0.1, Referral: 0.25 }, sourceSampleSizes: { Sourced: 60, Referral: 20 }, sourceTTF: { Sourced: 40, Referral: 30 },
    stageDurations: [],
    ...extra,
  } as CohortBenchmark;
}

const ENG_SENIOR = Array.from({ length: 10 }, (_, i) => hire(i));
// Three Junior hires: below the 5-hire floor, so Engineering Junior plans as all of Engineering.
const ENG_JUNIOR = Array.from({ length: 3 }, (_, i) => hire(100 + i, { level: 'Junior', fillDays: 70 + i, stepDays: { SCREEN: 30 + i, HM_SCREEN: null, ONSITE: 50 + i, OFFER: 60 + i } }));
const SALES = Array.from({ length: 6 }, (_, i) => hire(200 + i, { function: 'Sales', level: 'AE', reqId: `rs${i}`, source: 'Referral', fillDays: 30 + 3 * i, stepDays: { SCREEN: 10 + i, HM_SCREEN: 14 + i, ONSITE: 20 + i, OFFER: 26 + i } }));
// Two Design hires: no plan for Design at all.
const DESIGN = Array.from({ length: 2 }, (_, i) => hire(300 + i, { function: 'Design', level: 'Mid', reqId: `rd${i}` }));
const ENGINEERING = [...ENG_SENIOR, ...ENG_JUNIOR];
const ALL = [...ENGINEERING, ...SALES, ...DESIGN];

const benchmarks: ForecastingBenchmarks = {
  global: cohort('global', ALL),
  byFunction: { Engineering: cohort('function:Engineering', ENGINEERING), Sales: cohort('function:Sales', SALES), Design: cohort('function:Design', DESIGN) },
  byCohort: {
    [cohortKeyOf('Engineering', 'Senior')]: cohort('cohort:Engineering|Senior', ENG_SENIOR),
    [cohortKeyOf('Engineering', 'Junior')]: cohort('cohort:Engineering|Junior', ENG_JUNIOR),
    [cohortKeyOf('Sales', 'AE')]: cohort('cohort:Sales|AE', SALES),
    [cohortKeyOf('Design', 'Mid')]: cohort('cohort:Design|Mid', DESIGN),
  },
  byLevel: { Senior: cohort('level:Senior', ENG_SENIOR), Junior: cohort('level:Junior', ENG_JUNIOR) },
  byJobFamily: {}, byLocationType: {}, byHM: {},
  hires: ALL,
};

const section = buildBlueprintSection(benchmarks, DEFAULT_CONFIG, KICKOFF);

const profileFor = (fn: string, level: string | null) => ({ function: fn, level: level ?? '', jobFamily: '', locationType: '' });

describe('the blueprint pack section', () => {
  test('holds the roles with 5 measured hires and no others, with numbers only', () => {
    expect(section.available).toBe(true);
    expect(section.as_of).toBe('2026-10-21');
    expect(section.roles.map(r => [r.function, r.level])).toEqual([
      ['Engineering', null], ['Sales', null], ['Engineering', 'Senior'], ['Sales', 'AE'],
    ]);
    expect(section.levels.Engineering).toEqual(['Junior', 'Senior']);
    const text = JSON.stringify(section);
    expect(text).not.toMatch(/"h\d{1,3}"|"c[1-4]"|"a1"|hm-1|"r[0-9]"/); // no hire, candidate, req or manager ids
    expect(section.fill_days['Engineering|Senior']).toEqual(ENG_SENIOR.map(r => r.fillDays));
  });

  test('says why when nothing is measured', () => {
    const empty = buildBlueprintSection({ ...benchmarks, hires: [] }, DEFAULT_CONFIG, KICKOFF);
    expect(empty.available).toBe(false);
    expect(empty.unavailable_reason).toMatch(/measured fill time/);
  });
});

describe('parity: the answer is the page\'s plan for the same role, hires and date', () => {
  const cases: Array<[number, string | null, 50 | 75 | 90]> = [
    [1, null, 75], [1, '2027-02-15', 75], [3, '2026-12-01', 50], [12, '2027-06-30', 90], [4, '2026-10-01', 75], [2, null, 90],
  ];
  for (const role of section.roles) {
    test(`${role.function}${role.level ? ` ${role.level}` : ''}: summaries are equal for every hires, date and confidence`, () => {
      for (const [hires, startBy, confidence] of cases) {
        const target = parseDay(startBy);
        const direct = summarizeBlueprint(
          buildBlueprint({ profile: profileFor(role.function, role.level), hires, kickoff: KICKOFF, target, confidence, benchmarks, hmFriction: [], config: DEFAULT_CONFIG, outreach: null }),
          { profile: profileFor(role.function, role.level), hires, confidence, kickoff: KICKOFF },
        );
        const placed = summaryFromSection(section, chooseRole(section, role.function, role.level)!, { hires, target, confidence });
        expect(placed).toEqual(direct);
      }
    });
  }
});

describe('reading a question', () => {
  const known = { functions: ['Engineering', 'Sales', 'Customer Success'], levelsOf: (fn: string) => (fn === 'Engineering' ? ['Junior', 'Senior', 'L5'] : []), kickoff: KICKOFF };
  const read = (q: string) => parseBlueprintQuestion(q, known);

  test('hires: digits or words, "a" is one, none is one, levels are not counts', () => {
    expect(read('What would it take to hire 3 senior engineers by March?').hires).toBe(3);
    expect(read('Can we hire five engineers by June 30').hires).toBe(5);
    expect(read('what would it take to hire a senior engineer').hires).toBe(1);
    expect(read('hire engineers at level 5 by March').hires).toBe(1);
    expect(read('hire 80 engineers by March')).toMatchObject({ hires: 50, hiresCapped: true });
  });

  test('role: function and level as the data spells them', () => {
    expect(read('What would it take to hire 3 senior engineers by March?')).toMatchObject({ function: 'Engineering', level: 'Senior' });
    expect(read('hire 2 customer success managers by 2027-01-15')).toMatchObject({ function: 'Customer Success', level: null });
    expect(read('hire 2 sales reps by May').function).toBe('Sales');
    expect(read('hire 2 plumbers by May').function).toBeNull();
  });

  test('dates: a month is its last day, a day with no year is the next one, an ISO date is itself, a quarter is not read', () => {
    const t = (q: string) => parseTarget(q, KICKOFF).target?.toISOString().slice(0, 10) ?? null;
    expect(t('hire 3 engineers by March')).toBe('2027-03-31');
    expect(t('hire 3 engineers by October')).toBe('2026-10-31');
    expect(t('hire 3 engineers by September')).toBe('2027-09-30');
    expect(t('hire 3 engineers by the end of February')).toBe('2027-02-28');
    expect(t('hire 3 engineers by March 15')).toBe('2027-03-15');
    expect(t('hire 3 engineers by Oct 21')).toBe('2026-10-21');
    expect(t('hire 3 engineers by Oct 20')).toBe('2027-10-20');
    expect(t('hire 3 engineers by Mar 15, 2028')).toBe('2028-03-15');
    expect(t('hire 3 engineers by 2027-01-15')).toBe('2027-01-15');
    expect(t('hire 3 engineers by Feb 30')).toBeNull();
    expect(parseTarget('hire 3 engineers in Q1', KICKOFF)).toMatchObject({ target: null, unreadTime: 'Q1' });
    expect(parseTarget('hire 3 engineers', KICKOFF)).toMatchObject({ target: null, unreadTime: null });
  });

  test('confidence', () => {
    expect(read('hire 2 engineers by March at P90').confidence).toBe(90);
    expect(read('hire 2 engineers by March, 50% confidence').confidence).toBe(50);
    expect(read('hire 2 engineers by March').confidence).toBe(75);
  });
});

describe('the hiring_blueprint intent', () => {
  const pack = withBlueprintSection({ meta: { filter_context: {}, generated_at: '2026-10-21T00:00:00Z' } } as unknown as AskFactPack, section);

  test('takes hiring-plan questions and leaves the others alone', () => {
    const intent = (q: string) => matchIntent(q, ALL_HANDLERS)?.intent_id ?? null;
    expect(intent('What would it take to hire 3 senior engineers by March?')).toBe('hiring_blueprint');
    expect(intent('can we hire 2 engineers by June 30')).toBe('hiring_blueprint');
    expect(intent('how long to hire 2 sales reps')).toBe('hiring_blueprint');
    expect(intent('how long would it take to hire a senior engineer')).toBe('hiring_blueprint');
    expect(intent('How long does it take to fill a role?')).toBe('time_to_fill');
    expect(intent('show me the hiring blueprint for engineering')).toBe('hiring_blueprint');
    expect(isBlueprintQuestion('hires in March')).toBe(false);
    expect(intent('How many hires did we make in March?')).toBe('hires_in_month');
    expect(intent('How long does it take to hire?')).not.toBe('hiring_blueprint');
    expect(intent('What is our forecast?')).toBe('forecast_gap');
    expect(intent('what is our median time to fill?')).toBe('time_to_fill');
  });

  test('answers with the page\'s numbers for that role, hires and date', () => {
    const answer = handleDeterministicQuery('What would it take to hire 3 senior engineers by March?', pack);
    const direct = summarizeBlueprint(
      buildBlueprint({ profile: profileFor('Engineering', 'Senior'), hires: 3, kickoff: KICKOFF, target: parseDay('2027-03-31'), confidence: 75, benchmarks, hmFriction: [], config: DEFAULT_CONFIG, outreach: null }),
      { profile: profileFor('Engineering', 'Senior'), hires: 3, confidence: 75, kickoff: KICKOFF },
    );
    expect(answer.answer_markdown).toContain(direct.headline);
    expect(answer.answer_markdown).toContain(`median of ${direct.timing.p50} days`);
    for (const f of direct.funnel) expect(answer.answer_markdown).toContain(`| ${f.label} | ${f.mustEnter ?? '–'} |`);
    expect(answer.deep_links[0]).toMatchObject({ tab: 'hiring-blueprint', params: { fn: 'Engineering', level: 'Senior', hires: '3', target: '2027-03-31' } });
    expect(answer.citations.map(c => c.value)).toEqual([direct.timing.p50, direct.cohort.hires]);
    expect(isoDay(KICKOFF)).toBe(pack.blueprint!.as_of);
  });

  test('a level with fewer than 5 hires uses the whole function and says so; the link drops the level', () => {
    const answer = handleDeterministicQuery('what would it take to hire 2 junior engineers by 2027-01-15', pack);
    expect(answer.answer_markdown).toMatch(/Fewer than 5 past hires were at level Junior in Engineering/);
    expect(answer.deep_links[0].params).toEqual({ fn: 'Engineering', hires: '2', target: '2027-01-15' });
  });

  test('a role it cannot plan is named, never guessed', () => {
    for (const q of ['what would it take to hire 2 designers by March', 'what would it take to hire 2 plumbers by March']) {
      const answer = handleDeterministicQuery(q, pack);
      expect(answer.answer_markdown).toMatch(/I can plan these roles/);
      expect(answer.answer_markdown).toMatch(/Engineering \(Senior\); Sales \(AE\)/);
      expect(answer.answer_markdown).not.toMatch(/Must reach it/);
    }
  });

  test('a quarter is not turned into a date', () => {
    const answer = handleDeterministicQuery('what would it take to hire 2 engineers in Q1', pack);
    expect(answer.answer_markdown).toMatch(/do not read "Q1" as a date/);
  });

  test('without the section, it says the plan is not ready', () => {
    const answer = handleDeterministicQuery('what would it take to hire 2 engineers by March', { meta: { filter_context: {} } } as unknown as AskFactPack);
    expect(answer.answer_markdown).toMatch(/still being worked out/);
  });

  test('the section is kept for hiring-plan questions and left out of the rest', () => {
    const root = { meta: {}, control_tower: {}, sources: { by_channel: [{ label: 'x' }] }, blueprint: section } as unknown as Record<string, unknown>;
    expect(chooseSections(root, 'What would it take to hire 3 senior engineers by March?')).toContain('blueprint');
    expect(chooseSections(root, 'how long to hire a designer')).toContain('blueprint');
    expect(chooseSections(root, 'show me the hiring plan')).toContain('blueprint');
    expect(chooseSections(root, 'which sources produce the most hires?')).not.toContain('blueprint');
  });
});

describe('the section as a model sees it', () => {
  const pack = withBlueprintSection({ meta: { filter_context: {} } } as unknown as AskFactPack, section);

  test('the model gets the plan already placed, with no rates, gaps or fill days to combine', () => {
    const q = 'What would it take to hire 3 senior engineers by March?';
    const forModel = withBlueprintQuestion(pack, q);
    const b = forModel.blueprint!;
    expect(b.roles).toEqual([]);
    expect(b.fill_days).toEqual({});
    expect(b.roles_available).toEqual([{ function: 'Engineering', levels: ['Senior'] }, { function: 'Sales', levels: ['AE'] }]);
    const direct = summarizeBlueprint(
      buildBlueprint({ profile: profileFor('Engineering', 'Senior'), hires: 3, kickoff: KICKOFF, target: parseDay('2027-03-31'), confidence: 75, benchmarks, hmFriction: [], config: DEFAULT_CONFIG, outreach: null }),
      { profile: profileFor('Engineering', 'Senior'), hires: 3, confidence: 75, kickoff: KICKOFF },
    );
    expect(b.asked!.summary).toEqual(direct);
    // The model can cite a placed number by key path.
    expect(resolveKeyPath(forModel, 'blueprint.asked.summary.funnel[1].mustEnter')).toBe(direct.funnel[1].mustEnter);
    expect(JSON.stringify(b)).not.toMatch(/fill_key|stageConversion|"gaps"|"rates"/);
  });

  test('a question that is not about a plan, or names no role, carries only the list of roles', () => {
    expect(withBlueprintQuestion(pack, 'which sources work best?').blueprint!.asked).toBeUndefined();
    expect(withBlueprintQuestion(pack, 'what would it take to hire 2 plumbers by March').blueprint!.asked).toBeUndefined();
    expect(withBlueprintQuestion({ meta: {} } as unknown as AskFactPack, 'x')).toEqual({ meta: {} });
  });
});

describe('routing: plans go to the blueprint, history stays with the hires answers', () => {
  test.each([
    ['How many did we hire in March?', false],
    ['Did we hire 3 engineers by March?', false],
    ['Have we hired 2 designers by June?', false],
    ['How many hires did we make last month?', false],
    ['What would it take to hire 3 senior engineers by March?', true],
    ['Can we hire 2 designers by June?', true],
    ['hire 4 engineers by Q3 end', true],
  ])('%s', (question, plan) => {
    expect(matchIntent(question, ALL_HANDLERS)?.intent_id === 'hiring_blueprint').toBe(plan);
  });
});
