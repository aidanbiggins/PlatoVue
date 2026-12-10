import {
  dayKey, goalForOutreachWeeks, goalForSpan, goalInForce, groupRevisions, mondaysBetween, parseDayKey,
  periodPresets, revisionInForce, scopeRevisions, snapToMonday, snapToSunday, weeksInSpan,
} from '../teamGoals';
import type { TeamGoalRevision } from '../teamGoals';
import { GOAL_MEASURES } from '../../types/teamGoalTypes';
import type { GoalMeasure, PersonGoalTargetRow, TeamGoalRevisionRow } from '../../types/teamGoalTypes';

const day = (key: string) => parseDayKey(key) as Date;

/** A revision whose one person holds the given raw (and weighted) weekly targets; unnamed measures are "no goal set". */
function revision(
  n: number, from: string, to: string | null,
  raw: Partial<Record<GoalMeasure, number | null>>,
  weighted: Partial<Record<GoalMeasure, number | null>> = {},
  label: string | null = null,
): TeamGoalRevision {
  const targets = Object.fromEntries(GOAL_MEASURES.map(m => [m, { raw: raw[m] ?? null, weighted: m === 'outreach' ? null : weighted[m] ?? null }])) as TeamGoalRevision['targets'];
  return {
    revision: n, effectiveFrom: from, effectiveTo: to, label, updatedBy: 'admin-1', updatedAt: '2026-09-22T16:00:00Z', targets,
    people: new Map([['person-1', targets]]), peopleCounted: 1,
  };
}

describe('calendar helpers', () => {
  it('snaps to the Monday on or before and the Sunday on or after', () => {
    expect(dayKey(snapToMonday(day('2026-09-29')))).toBe('2026-09-28');
    expect(dayKey(snapToMonday(day('2026-09-28')))).toBe('2026-09-28');
    expect(dayKey(snapToMonday(day('2026-10-04')))).toBe('2026-09-28');
    expect(dayKey(snapToSunday(day('2026-09-29')))).toBe('2026-10-04');
    expect(dayKey(snapToSunday(day('2026-10-04')))).toBe('2026-10-04');
  });

  it('parses only real calendar days', () => {
    expect(parseDayKey('2026-02-30')).toBeNull();
    expect(parseDayKey('Sep 28')).toBeNull();
    expect(dayKey(day('2026-09-28'))).toBe('2026-09-28');
  });

  it('lists the Mondays of a span and counts its weeks', () => {
    expect(mondaysBetween('2026-09-28', '2026-10-18')).toEqual(['2026-09-28', '2026-10-05', '2026-10-12']);
    expect(weeksInSpan('2026-09-28', '2026-10-18')).toBe(3);
    expect(weeksInSpan('2026-09-28', null)).toBeNull();
  });
});

describe('goalInForce', () => {
  it('uses the highest revision whose span covers the day', () => {
    const revisions = [revision(1, '2026-09-07', '2026-12-27', { screens: 80 }), revision(2, '2026-09-21', null, { screens: 90 })];
    expect(goalInForce(revisions, 'screens', day('2026-09-14'), 'raw')).toEqual({ target: 80, revision: 1 });
    expect(goalInForce(revisions, 'screens', day('2026-09-21'), 'raw')).toEqual({ target: 90, revision: 2 });
    expect(goalInForce(revisions, 'screens', '2027-02-01', 'raw')).toEqual({ target: 90, revision: 2 });
    expect(goalInForce(revisions, 'screens', day('2026-09-06'), 'raw')).toBeNull();
  });

  it('lets a typo fix with the same start override the earlier revision', () => {
    const revisions = [revision(1, '2026-09-07', '2026-12-27', { hires: 30 }), revision(2, '2026-09-07', '2026-12-27', { hires: 3 })];
    expect(goalInForce(revisions, 'hires', day('2026-10-01'), 'raw')).toEqual({ target: 3, revision: 2 });
  });

  it('reads "clear from this week" as no goal from that week, and leaves earlier weeks alone', () => {
    const revisions = [revision(1, '2026-09-07', '2026-12-27', { screens: 80 }), revision(2, '2026-09-21', null, {})];
    expect(goalInForce(revisions, 'screens', day('2026-09-20'), 'raw')).toEqual({ target: 80, revision: 1 });
    expect(goalInForce(revisions, 'screens', day('2026-09-22'), 'raw')).toEqual({ target: null, revision: 2 });
  });

  it('reads a missing weighted target as no weighted goal, and keeps outreach raw in weighted mode', () => {
    const revisions = [revision(1, '2026-09-07', null, { screens: 80, outreach: 500 }, { hires: 4.5 })];
    expect(goalInForce(revisions, 'screens', day('2026-09-08'), 'weighted')).toEqual({ target: null, revision: 1 });
    expect(goalInForce(revisions, 'hires', day('2026-09-08'), 'weighted')).toEqual({ target: 4.5, revision: 1 });
    expect(goalInForce(revisions, 'outreach', day('2026-09-08'), 'weighted')).toEqual({ target: 500, revision: 1 });
  });

  it('keeps a goal of 0 apart from no goal (blank is not 0)', () => {
    const revisions = [revision(1, '2026-09-07', null, { offers: 0 })];
    expect(goalInForce(revisions, 'offers', day('2026-09-08'), 'raw')?.target).toBe(0);
    expect(goalInForce(revisions, 'hires', day('2026-09-08'), 'raw')?.target).toBeNull();
    expect(goalForSpan(revisions, 'offers', 'raw', day('2026-09-07'), day('2026-09-13')).target).toBe(0);
    expect(goalForSpan(revisions, 'hires', 'raw', day('2026-09-07'), day('2026-09-13')).target).toBeNull();
  });
});

describe('goalForSpan', () => {
  it('sums the weekly goal in force per day: 2 weeks at 80 then 2 weeks at 90 = 340', () => {
    const revisions = [revision(1, '2026-09-07', '2026-12-27', { screens: 80 }), revision(2, '2026-09-21', null, { screens: 90 })];
    const goal = goalForSpan(revisions, 'screens', 'raw', day('2026-09-07'), day('2026-10-04'));
    expect(goal.target).toBeCloseTo(340, 9);
    expect(goal.partial).toBe(false);
    expect(goal.breakdown).toBe('2 weeks × 80 + 2 weeks × 90 = 340');
    expect(goal.revisions).toEqual([2, 1]);
    expect(dayKey(goal.coveredFrom as Date)).toBe('2026-09-07');
    expect(dayKey(goal.coveredTo as Date)).toBe('2026-10-04');
  });

  it('prorates a partial week by day', () => {
    const revisions = [revision(1, '2026-09-07', null, { hires: 7 })];
    const goal = goalForSpan(revisions, 'hires', 'raw', day('2026-09-07'), day('2026-09-16'));
    expect(goal.target).toBeCloseTo(10, 9);
    expect(goal.breakdown).toBe('1 week × 7 + 3 days × 7/7 = 10');
  });

  it('names the covered part when goals start partway through ("Since Aug 3")', () => {
    const revisions = [revision(1, '2026-08-03', null, { full_loops: 14 }, {}, 'Q3')];
    expect(goalForSpan(revisions, 'hires', 'raw', day('2026-07-01'), day('2026-08-30')).target).toBeNull();
    const loops = goalForSpan(revisions, 'full_loops', 'raw', day('2026-07-01'), day('2026-08-30'));
    expect(loops.partial).toBe(true);
    expect(dayKey(loops.coveredFrom as Date)).toBe('2026-08-03');
    expect(loops.target).toBeCloseTo(4 * 14, 9);
  });

  it('stops at a cleared week and says the span is partial', () => {
    const revisions = [revision(1, '2026-09-07', '2026-12-27', { screens: 80 }), revision(2, '2026-09-21', null, {})];
    const goal = goalForSpan(revisions, 'screens', 'raw', day('2026-09-07'), day('2026-10-04'));
    expect(goal.target).toBeCloseTo(160, 9);
    expect(goal.partial).toBe(true);
    expect(dayKey(goal.coveredTo as Date)).toBe('2026-09-20');
  });

  it('returns the covered runs, not their hull, and splits the breakdown at a gap with no goal', () => {
    // 70 a week from Jul 6; cleared from Aug 3 (open-ended); 70 again from Aug 31.
    const revisions = [
      revision(3, '2026-08-31', null, { screens: 70 }),
      revision(2, '2026-08-03', null, {}),
      revision(1, '2026-07-06', '2026-10-04', { screens: 70 }),
    ];
    const goal = goalForSpan(revisions, 'screens', 'raw', day('2026-07-06'), day('2026-09-27'));
    expect(goal.target).toBeCloseTo(560, 9);
    expect(goal.partial).toBe(true);
    expect(goal.spans.map(run => [dayKey(run.from), dayKey(run.to)])).toEqual([
      ['2026-07-06', '2026-08-02'],
      ['2026-08-31', '2026-09-27'],
    ]);
    expect(goal.breakdown).toBe('4 weeks × 70 + 4 weeks × 70 = 560');
    // One run when nothing is uncovered.
    const whole = goalForSpan(revisions, 'screens', 'raw', day('2026-07-06'), day('2026-08-02'));
    expect(whole.spans.map(run => [dayKey(run.from), dayKey(run.to)])).toEqual([['2026-07-06', '2026-08-02']]);
    expect(whole.breakdown).toBe('4 weeks × 70 = 280');
  });

  it('counts each calendar day once across a daylight-saving change', () => {
    const revisions = [revision(1, '2026-10-26', null, { screens: 70 })];
    const goal = goalForSpan(revisions, 'screens', 'raw', day('2026-10-26'), day('2026-11-08'));
    expect(goal.target).toBeCloseTo(140, 9);
  });

  it('uses the weighted target in weighted mode, and none when it is not set', () => {
    const revisions = [revision(1, '2026-09-07', null, { screens: 80, hires: 3 }, { screens: 92.5 })];
    expect(goalForSpan(revisions, 'screens', 'weighted', day('2026-09-07'), day('2026-09-13')).target).toBeCloseTo(92.5, 9);
    expect(goalForSpan(revisions, 'hires', 'weighted', day('2026-09-07'), day('2026-09-13')).target).toBeNull();
  });

  it('has no goal for an empty span', () => {
    expect(goalForSpan([revision(1, '2026-09-07', null, { hires: 3 })], 'hires', 'raw', day('2026-09-10'), day('2026-09-09')).target).toBeNull();
  });
});

describe('goalForOutreachWeeks', () => {
  it('multiplies the weekly goal by the counted weeks and leaves out weeks not synced', () => {
    const revisions = [revision(1, '2026-08-31', null, { outreach: 550 })];
    // 2026-09-14 was never synced, so the page does not pass it.
    const goal = goalForOutreachWeeks(revisions, ['2026-09-07', '2026-09-21']);
    expect(goal.target).toBe(1100);
    expect(goal.weeks).toBe(2);
    expect(goal.partial).toBe(false);
    expect(goal.breakdown).toBe('2 weeks × 550 = 1,100');
  });

  it('uses the goal in force on each week\'s Monday', () => {
    const revisions = [revision(1, '2026-08-31', null, { outreach: 500 }), revision(2, '2026-09-14', null, { outreach: 600 })];
    const goal = goalForOutreachWeeks(revisions, ['2026-09-21', '2026-09-07', '2026-09-14']);
    expect(goal.target).toBe(1700);
    expect(goal.coveredWeeks).toEqual(['2026-09-07', '2026-09-14', '2026-09-21']);
    expect(goal.breakdown).toBe('1 week × 500 + 2 weeks × 600 = 1,700');
  });

  it('ends a covered run and a breakdown segment at a counted week with no goal', () => {
    const revisions = [revision(2, '2026-09-14', '2026-09-20', {}), revision(1, '2026-08-31', null, { outreach: 500 })];
    const goal = goalForOutreachWeeks(revisions, ['2026-08-31', '2026-09-07', '2026-09-14', '2026-09-21']);
    expect(goal.target).toBe(1500);
    expect(goal.breakdown).toBe('2 weeks × 500 + 1 week × 500 = 1,500');
    expect(goal.spans.map(run => [dayKey(run.from), dayKey(run.to)])).toEqual([
      ['2026-08-31', '2026-09-13'],
      ['2026-09-21', '2026-09-27'],
    ]);
  });

  it('is partial when a counted week has no goal, and null when none has', () => {
    const revisions = [revision(1, '2026-09-14', null, { outreach: 500 })];
    expect(goalForOutreachWeeks(revisions, ['2026-09-07', '2026-09-14'])).toMatchObject({ target: 500, weeks: 1, partial: true });
    expect(goalForOutreachWeeks(revisions, ['2026-08-31'])).toMatchObject({ target: null, weeks: 0 });
    expect(goalForOutreachWeeks(revisions, [])).toMatchObject({ target: null, weeks: 0, partial: false });
  });
});

describe('periodPresets', () => {
  it('takes the weeks whose Monday falls in the calendar quarter and half', () => {
    const presets = periodPresets(day('2026-09-29'));
    expect(presets.thisQuarter).toEqual({ label: 'Q3 2026', from: '2026-07-06', to: '2026-10-04', weeks: 13 });
    expect(presets.nextQuarter).toEqual({ label: 'Q4 2026', from: '2026-10-05', to: '2027-01-03', weeks: 13 });
    expect(presets.thisHalf).toEqual({ label: 'H2 2026', from: '2026-07-06', to: '2027-01-03', weeks: 26 });
    expect(presets.nextHalf).toEqual({ label: 'H1 2027', from: '2027-01-04', to: '2027-07-04', weeks: 26 });
  });

  it('rolls into the next year from Q4 and H2', () => {
    const presets = periodPresets(day('2026-11-15'));
    expect(presets.thisQuarter.label).toBe('Q4 2026');
    expect(presets.nextQuarter).toMatchObject({ label: 'Q1 2027', from: '2027-01-04', to: '2027-04-04' });
    expect(presets.nextHalf.label).toBe('H1 2027');
  });

  it('starts every preset on a Monday and ends it on a Sunday', () => {
    for (const today of ['2026-01-01', '2026-04-15', '2027-06-30', '2028-02-29']) {
      for (const period of Object.values(periodPresets(day(today)))) {
        expect(day(period.from).getDay()).toBe(1);
        expect(day(period.to).getDay()).toBe(0);
      }
    }
  });
});

describe('groupRevisions', () => {
  const header = (n: number): TeamGoalRevisionRow[] => GOAL_MEASURES.map(measure => ({
    organization_id: 'org-1', revision: n, measure,
    // 094's team columns: not read, the people's sum is.
    weekly_target: measure === 'screens' ? 999 : null,
    weekly_weighted_target: null,
    effective_from: '2026-09-28', effective_to: null, label: n === 2 ? 'Q4 2026' : null,
    updated_by: 'admin-1', updated_at: '2026-09-22T16:00:00Z',
  }));
  const target = (revision: number, user_id: string, measure: GoalMeasure, weekly: number | null, weighted: number | null = null): PersonGoalTargetRow => ({
    organization_id: 'org-1', revision, user_id, measure, weekly_target: weekly, weekly_weighted_target: weighted,
  });

  it('sums each revision\'s people into the team targets, highest revision first', () => {
    const revisions = groupRevisions([...header(1), ...header(2)], [
      target(1, 'ana', 'screens', 10),
      target(2, 'ana', 'screens', 12, 15),
      target(2, 'ben', 'screens', 8),
      target(2, 'ben', 'hires', 1),
    ]);
    expect(revisions.map(r => r.revision)).toEqual([2, 1]);
    expect(revisions[0].targets.screens).toEqual({ raw: 20, weighted: 15 });
    expect(revisions[0].targets.hires).toEqual({ raw: 1, weighted: null });
    // No one has an HM screens goal: no goal, never 0.
    expect(revisions[0].targets.hm_screens).toEqual({ raw: null, weighted: null });
    expect(revisions[0].peopleCounted).toBe(2);
    expect(revisions[1].targets.screens.raw).toBe(10);
    expect(revisions[0].label).toBe('Q4 2026');
    expect(revisionInForce(revisions, '2026-10-01')?.revision).toBe(2);
  });

  it('reads a revision with no people as no goals (the 094 team targets are not read)', () => {
    const [only] = groupRevisions(header(1), []);
    expect(only.targets.screens.raw).toBeNull();
    expect(only.peopleCounted).toBe(0);
  });

  it('never gives outreach a weight', () => {
    const [only] = groupRevisions(header(1), [target(1, 'ana', 'outreach', 50, 5)]);
    expect(only.targets.outreach).toEqual({ raw: 50, weighted: null });
  });
});

describe('scopeRevisions', () => {
  const header: TeamGoalRevisionRow[] = GOAL_MEASURES.map(measure => ({
    organization_id: 'org-1', revision: 1, measure, weekly_target: null, weekly_weighted_target: null,
    effective_from: '2026-09-28', effective_to: null, label: null, updated_by: 'admin-1', updated_at: '2026-09-22T16:00:00Z',
  }));
  const people: PersonGoalTargetRow[] = [
    { organization_id: 'org-1', revision: 1, user_id: 'ana', measure: 'screens', weekly_target: 12, weekly_weighted_target: null },
    { organization_id: 'org-1', revision: 1, user_id: 'ben', measure: 'screens', weekly_target: 8, weekly_weighted_target: null },
    { organization_id: 'org-1', revision: 1, user_id: 'cy', measure: 'hires', weekly_target: 1, weekly_weighted_target: null },
  ];
  const revisions = groupRevisions(header, people);

  it('leaves everyone\'s sum alone without a selection', () => {
    expect(scopeRevisions(revisions, null)).toBe(revisions);
  });

  it('sums only the selected people, on the same days', () => {
    const [scoped] = scopeRevisions(revisions, ['ana', 'cy']);
    expect(scoped.targets.screens.raw).toBe(12);
    expect(scoped.targets.hires.raw).toBe(1);
    expect(scoped.peopleCounted).toBe(2);
    expect(scoped.effectiveFrom).toBe('2026-09-28');
    expect(goalInForce(scopeRevisions(revisions, ['ben']), 'screens', '2026-10-01', 'raw')).toEqual({ target: 8, revision: 1 });
  });

  it('gives a selection with no goals no goal, never 0', () => {
    expect(scopeRevisions(revisions, ['dee'])[0].targets.screens.raw).toBeNull();
  });
});
