/**
 * useTeamGoalFigures: the page's only goals API. Goals are per person and the
 * team's is their sum (the Recruiters filter sums the selected people; a
 * filter that narrows the ATS counts some other way hides the ATS lines and
 * keeps outreach's), raw vs weighted, the weekly goal for this and next week,
 * the noEvidence sentence, and each person's goal for table cells.
 */
import { renderHook } from '@testing-library/react';
import {
  buildTeamGoalFigures, GOAL_OUTREACH_LOADING_REASON, GOAL_RANGE_NOT_STARTED_REASON, GOAL_WAITING_REASON, narrowedGoalReason,
  useTeamGoalFigures,
} from '../useTeamGoalFigures';
import type { TeamGoalsForFigures } from '../useTeamGoalFigures';
import { useTeamGoals } from '../useTeamGoals';
import { dayKey, parseDayKey, sumTargets } from '../../services/teamGoals';
import type { TeamGoalRevision } from '../../services/teamGoals';
import { GOAL_MEASURES } from '../../types/teamGoalTypes';
import type { GoalMeasure, UseTeamGoalFiguresInput } from '../../types/teamGoalTypes';

jest.mock('../useTeamGoals', () => ({ useTeamGoals: jest.fn() }));

const day = (key: string) => parseDayKey(key) as Date;

function revision(
  n: number, from: string, to: string | null,
  raw: Partial<Record<GoalMeasure, number | null>>,
  weighted: Partial<Record<GoalMeasure, number | null>> = {},
  label: string | null = null,
): TeamGoalRevision {
  const targets = Object.fromEntries(GOAL_MEASURES.map(m => [m, { raw: raw[m] ?? null, weighted: m === 'outreach' ? null : weighted[m] ?? null }])) as TeamGoalRevision['targets'];
  // One person holds the whole goal unless a test builds people itself.
  return {
    revision: n, effectiveFrom: from, effectiveTo: to, label, updatedBy: 'admin-1', updatedAt: `2026-09-${10 + n}T16:00:00`, targets,
    people: new Map([['ana', targets]]), peopleCounted: 1,
  };
}

/** A revision from each person's targets; the team's are their sum. */
function peopleRevision(n: number, from: string, to: string | null, byPerson: Record<string, Partial<Record<GoalMeasure, number>>>): TeamGoalRevision {
  const people = new Map(Object.entries(byPerson).map(([id, raw]) => [id,
    Object.fromEntries(GOAL_MEASURES.map(m => [m, { raw: raw[m] ?? null, weighted: null }])) as TeamGoalRevision['targets']]));
  return {
    revision: n, effectiveFrom: from, effectiveTo: to, label: null, updatedBy: 'admin-1', updatedAt: `2026-09-${10 + n}T16:00:00`,
    targets: sumTargets(people.values()), people, peopleCounted: people.size,
  };
}

// Q3 2026 at 80 screens a week; from Sep 21 (revision 2, "Q3 2026 revised") 90, with weighted goals; outreach 500 a week throughout.
const REVISIONS = [
  revision(2, '2026-09-21', '2026-10-04', { screens: 90, hires: 3, outreach: 500 }, { screens: 100 }, 'Q3 2026 revised'),
  revision(1, '2026-07-06', '2026-10-04', { screens: 80, hires: 2, outreach: 500 }, {}, 'Q3 2026'),
];

const ready = (revisions = REVISIONS, local = false): TeamGoalsForFigures => ({ status: 'ready', message: null, revisions, local });

const input = (over: Partial<UseTeamGoalFiguresInput> = {}): UseTeamGoalFiguresInput => ({
  range: { start: day('2026-09-07'), end: day('2026-10-04') },
  countedThrough: day('2026-10-04'),
  mode: 'raw',
  selectedPeople: null,
  atsNarrowedBy: [],
  outreachWeeks: ['2026-09-07', '2026-09-14', '2026-09-21'],
  thisWeekStart: null,
  nextWeekStart: null,
  ...over,
});

const TODAY = day('2026-09-29');

const runs = (spans: Array<{ from: Date; to: Date }>) => spans.map(run => [dayKey(run.from), dayKey(run.to)]);

describe('buildTeamGoalFigures', () => {
  it('shows nothing while loading, and the reason when goals cannot be read', () => {
    expect(buildTeamGoalFigures({ status: 'loading', message: null, revisions: [], local: false }, input(), TODAY))
      .toMatchObject({ status: 'loading', revisionLine: null, figures: {} });
    expect(buildTeamGoalFigures({ status: 'error', message: 'Team goals need database update 094. No goal changes have been saved.', revisions: [], local: false }, input(), TODAY))
      .toMatchObject({ status: 'error', message: 'Team goals need database update 094. No goal changes have been saved.', revisionLine: null, figures: {} });
  });

  it('says "No goals set" only after a confirmed empty load, with no goal (not 0) per measure', () => {
    const figures = buildTeamGoalFigures(ready([]), input(), TODAY);
    expect(figures.revisionLine).toBe('No goals set');
    expect(figures.goalsInForce).toBe(false);
    for (const measure of GOAL_MEASURES) expect(figures.figures[measure]).toMatchObject({ target: null, state: 'no_goal', stateReason: null });
  });

  it('prorates ATS goals over the compared span and names the revision in force', () => {
    const figures = buildTeamGoalFigures(ready(), input(), TODAY);
    expect(figures.revisionLine).toBe('Goals: Q3 2026 revised (revision 2, Sep 12)');
    expect(figures.goalsInForce).toBe(true);
    expect(figures.periodLabel).toBe('Q3 2026 revised');
    const screens = figures.figures.screens!;
    expect(screens.target).toBeCloseTo(2 * 80 + 2 * 90, 9);
    expect(screens.breakdown).toBe('2 weeks × 80 + 2 weeks × 90 = 340');
    expect(screens.partial).toBe(false);
    expect(screens.hiddenReason).toBeNull();
    expect(screens.noEvidence).toBe('Sum of 1 person’s goal. Entered by an admin (revision 2, Sep 12), not counted from records');
  });

  it('compares only through the clock, and names a partial span', () => {
    const figures = buildTeamGoalFigures(ready(), input({ range: { start: day('2026-06-29'), end: day('2026-10-04') }, countedThrough: day('2026-07-19') }), TODAY);
    const hires = figures.figures.hires!;
    expect(hires.partial).toBe(true);
    expect(hires.span?.from.getDate()).toBe(6);
    expect(hires.target).toBeCloseTo(2 * 2, 9);
    // Hires count through the range end (Oct 4), after the clock too, but the
    // goal meets only those through Jul 19: both ends, never "Since Jul 6".
    expect(hires.partialLabel).toBe('Jul 6 – Jul 19');
    // Nothing is held after the clock, so a screens count ends there too: "Since" is literal.
    expect(figures.figures.screens!.partialLabel).toBe('Since Jul 6');
  });

  it('says "Since" for offers and hires only when the clock does not cut the range, for the team and for a person', () => {
    const cut = input({ range: { start: day('2026-06-29'), end: day('2026-10-04') }, countedThrough: day('2026-09-30') });
    const cutFigures = buildTeamGoalFigures(ready(), cut, TODAY);
    expect(cutFigures.figures.hires!.partialLabel).toBe('Jul 6 – Sep 30');
    expect(cutFigures.goalFor!.range('ana', 'hires')?.partialLabel).toBe('Jul 6 – Sep 30');
    expect(cutFigures.goalFor!.range('ana', 'screens')?.partialLabel).toBe('Since Jul 6');
    // A goal ending before the clock is named by its own end either way.
    const ended = [revision(1, '2026-07-06', '2026-08-30', { hires: 2 })];
    expect(buildTeamGoalFigures(ready(ended), cut, TODAY).figures.hires!.partialLabel).toBe('Jul 6 – Aug 30');
    // A range that ended before today: the count stops where the goal does.
    const past = input({ range: { start: day('2026-06-29'), end: day('2026-09-27') }, countedThrough: day('2026-09-27') });
    const pastFigures = buildTeamGoalFigures(ready(), past, TODAY);
    expect(pastFigures.figures.hires!.partialLabel).toBe('Since Jul 6');
    expect(pastFigures.goalFor!.range('ana', 'hires')?.partialLabel).toBe('Since Jul 6');
  });

  it('names a gap with no goal in the middle instead of spanning it', () => {
    // 70 a week from Jul 6; cleared from Aug 3 (open-ended); 70 again from Aug 31.
    const revisions = [
      revision(3, '2026-08-31', null, { screens: 70 }),
      revision(2, '2026-08-03', null, {}),
      revision(1, '2026-07-06', '2026-10-04', { screens: 70 }),
    ];
    const screens = buildTeamGoalFigures(
      ready(revisions), input({ range: { start: day('2026-07-06'), end: day('2026-09-27') }, countedThrough: day('2026-09-27') }), TODAY,
    ).figures.screens!;
    expect(screens.state).toBe('set');
    expect(screens.target).toBeCloseTo(560, 9);
    expect(runs(screens.spans)).toEqual([['2026-07-06', '2026-08-02'], ['2026-08-31', '2026-09-27']]);
    expect(screens.breakdown).toBe('4 weeks × 70 + 4 weeks × 70 = 560');
    expect(screens.partialLabel).toBe('Jul 6 – Sep 27, 4 weeks without a goal');
  });

  it('says "Through" when only the end has no goal, names a run inside, and names nothing when the goal covers the span', () => {
    const through = buildTeamGoalFigures(ready(), input({ range: { start: day('2026-09-21'), end: day('2026-10-11') }, countedThrough: day('2026-10-11') }), TODAY);
    expect(through.figures.hires?.partialLabel).toBe('Through Oct 4');
    const inside = buildTeamGoalFigures(ready(), input({ range: { start: day('2026-06-29'), end: day('2026-10-11') }, countedThrough: day('2026-10-11') }), TODAY);
    expect(inside.figures.hires?.partialLabel).toBe('Jul 6 – Oct 4');
    expect(runs(inside.figures.hires!.spans)).toEqual([['2026-07-06', '2026-10-04']]);
    expect(buildTeamGoalFigures(ready(), input(), TODAY).figures.hires?.partialLabel).toBeNull();
    // Outreach names its counted weeks the same way.
    const outreach = buildTeamGoalFigures(ready(), input({ outreachWeeks: ['2026-06-29', '2026-07-06', '2026-07-13'] }), TODAY).figures.outreach!;
    expect(outreach.target).toBe(1000);
    expect(outreach.partialLabel).toBe('Since Jul 6');
    expect(buildTeamGoalFigures(ready(), input({ outreachWeeks: ['2026-09-28', '2026-10-05'] }), TODAY).figures.outreach!.partialLabel).toBe('Through Oct 4');
  });

  it('waits for the counts rather than saying "No goal set", and says when a set goal has nothing to compare', () => {
    const waiting = buildTeamGoalFigures(ready(), input({ range: null, countedThrough: null }), TODAY);
    for (const measure of GOAL_MEASURES) {
      expect(waiting.figures[measure]).toMatchObject({ state: 'waiting', target: null, stateReason: GOAL_WAITING_REASON, weeks: [] });
    }
    expect(buildTeamGoalFigures(ready(), input({ outreachWeeks: [], outreachLoading: true }), TODAY).figures.outreach)
      .toMatchObject({ state: 'waiting', target: null, stateReason: GOAL_OUTREACH_LOADING_REASON });
    expect(buildTeamGoalFigures(ready(), input({ outreachWeeks: [], outreachUnknownReason: 'Juicebox is not connected' }), TODAY).figures.outreach)
      .toMatchObject({ state: 'nothing_to_compare', target: null, stateReason: 'Juicebox is not connected, so there is nothing to compare with the goal.' });
    expect(buildTeamGoalFigures(ready(), input({ outreachWeeks: [] }), TODAY).figures.outreach?.stateReason)
      .toBe('No complete, synced Juicebox week in this range, so there is nothing to compare with the goal.');
    // A range that has not started.
    const future = buildTeamGoalFigures(ready(), input({ range: { start: day('2026-09-28'), end: day('2026-10-04') }, countedThrough: day('2026-09-27') }), TODAY);
    expect(future.figures.screens).toMatchObject({ state: 'nothing_to_compare', target: null, stateReason: GOAL_RANGE_NOT_STARTED_REASON });
    expect(future.figures.offers).toMatchObject({ state: 'no_goal', stateReason: null });
    // With no goal set, nothing to compare is still "No goal set".
    const none = buildTeamGoalFigures(ready([]), input({ outreachWeeks: [], outreachUnknownReason: 'Juicebox is not connected' }), TODAY);
    expect(none.figures.outreach).toMatchObject({ state: 'no_goal', stateReason: null });
  });

  it('gives each local Monday week its goal, prorated by day on partial weeks', () => {
    const range = { range: { start: day('2026-09-09'), end: day('2026-10-04') }, countedThrough: day('2026-09-29') };
    const figures = buildTeamGoalFigures(ready(), input(range), TODAY);
    const screens = figures.figures.screens!;
    expect(screens.weeks.map(w => [w.weekStart, w.weekly, w.days])).toEqual([
      ['2026-09-07', 80, 5], ['2026-09-14', 80, 7], ['2026-09-21', 90, 7], ['2026-09-28', 90, 2],
    ]);
    expect(screens.weeks[0].target).toBeCloseTo((80 * 5) / 7, 9);
    expect(screens.weeks[0].breakdown).toBe('5 days × 80/7 = 57.1');
    expect(screens.weeks[1]).toMatchObject({ target: 80, breakdown: null });
    expect(screens.weeks[3].target).toBeCloseTo((90 * 2) / 7, 9);
    // The weeks add up to the span's goal.
    expect(screens.weeks.reduce((n, w) => n + (w.target ?? 0), 0)).toBeCloseTo(screens.target as number, 9);
    expect(figures.figures.offers!.weeks.every(w => w.target === null && w.weekly === null)).toBe(true);
    // Outreach weeks are whole Juicebox weeks: the weekly goal, not prorated.
    expect(figures.figures.outreach!.weeks.map(w => [w.weekStart, w.target, w.days])).toEqual([
      ['2026-09-07', 500, 7], ['2026-09-14', 500, 7], ['2026-09-21', 500, 7], ['2026-09-28', 500, 7],
    ]);
    // Weighted mode uses the weighted weekly goal.
    const weighted = buildTeamGoalFigures(ready(), input({ ...range, mode: 'weighted' }), TODAY).figures.screens!;
    expect(weighted.weeks.map(w => w.weekly)).toEqual([null, null, 100, 100]);
  });

  it('multiplies outreach by the counted complete weeks', () => {
    const outreach = buildTeamGoalFigures(ready(), input(), TODAY).figures.outreach!;
    expect(outreach.target).toBe(1500);
    expect(outreach.breakdown).toBe('3 weeks × 500 = 1,500');
    expect(outreach.span?.from.getDate()).toBe(7);
    expect(outreach.span?.to.getDate()).toBe(27);
    // A week never synced is not passed in, so it carries no goal.
    expect(buildTeamGoalFigures(ready(), input({ outreachWeeks: ['2026-09-07'] }), TODAY).figures.outreach!.target).toBe(500);
  });

  it('sums everyone\'s goals, or under a Recruiters filter the selected people\'s', () => {
    const revisions = [peopleRevision(1, '2026-09-07', null, { ana: { screens: 10, outreach: 100 }, ben: { screens: 7 }, cy: { hires: 1 } })];
    const range = { range: { start: day('2026-09-28'), end: day('2026-10-04') }, countedThrough: day('2026-10-04'), thisWeekStart: day('2026-09-28') };
    const everyone = buildTeamGoalFigures(ready(revisions), input(range), TODAY);
    expect(everyone.hiddenAll).toBeNull();
    expect(everyone.figures.screens?.thisWeek).toBe(17);
    expect(everyone.figures.screens?.people).toBe('Sum of 2 people’s goals');
    expect(everyone.figures.hires?.people).toBe('Sum of 1 person’s goal');
    const picked = buildTeamGoalFigures(ready(revisions), input({ ...range, selectedPeople: ['ben', 'cy'] }), TODAY);
    expect(picked.figures.screens?.thisWeek).toBe(7);
    expect(picked.figures.screens?.hiddenReason).toBeNull();
    expect(picked.figures.hires?.thisWeek).toBe(1);
    // No selected person has an outreach goal: no goal, never 0.
    expect(picked.figures.outreach?.thisWeek).toBeNull();
    const nobody = buildTeamGoalFigures(ready(revisions), input({ ...range, selectedPeople: ['dee'] }), TODAY);
    expect(nobody.revisionLine).toBe('No goals in force for the selected people (revision 1, Sep 11)');
  });

  it('gives each person their own goal for the table, and the view\'s with no person', () => {
    const revisions = [peopleRevision(1, '2026-09-07', null, { ana: { screens: 14 }, ben: { screens: 7 } })];
    const figures = buildTeamGoalFigures(ready(revisions), input({ range: { start: day('2026-09-28'), end: day('2026-10-04') }, countedThrough: day('2026-09-30') }), TODAY);
    const goalFor = figures.goalFor!;
    // Over the compared span Mon–Wed: 3 days of a weekly 14.
    expect(goalFor.range('ana', 'screens')?.target).toBeCloseTo(6, 9);
    expect(goalFor.range('ana', 'screens')?.partial).toBe(false);
    expect(goalFor.range(null, 'screens')?.target).toBeCloseTo(9, 9);
    expect(goalFor.range('cy', 'screens')).toBeNull();
    expect(goalFor.week('ben', 'screens', day('2026-09-21'), day('2026-09-27'), true)).toBe(7);
    expect(goalFor.week('ben', 'screens', day('2026-09-25'), day('2026-09-27'), false)).toBeCloseTo(3, 9);
    // A filter that narrows the ATS counts hides a person's goal as it hides the team's.
    const narrowed = buildTeamGoalFigures(ready(revisions), input({ atsNarrowedBy: ['Function'] }), TODAY);
    expect(narrowed.goalFor!.range('ana', 'screens')).toBeNull();
  });

  it('hides ATS goal lines under a role or source filter, naming it, and keeps outreach', () => {
    const figures = buildTeamGoalFigures(ready(), input({ atsNarrowedBy: ['Function', 'Region'] }), TODAY);
    expect(figures.hiddenAll).toBeNull();
    expect(figures.figures.screens?.hiddenReason).toBe(
      'Goals are set per person, not split by role; the Function and Region filters narrow this count. Clear them to compare with the goal.',
    );
    expect(figures.figures.hires?.hiddenReason).toContain('Function and Region');
    expect(figures.figures.outreach?.hiddenReason).toBeNull();
    expect(narrowedGoalReason(['Source channel'])).toBe(
      'Goals are set per person, not split by role; the Source channel filter narrows this count. Clear it to compare with the goal.',
    );
  });

  it('compares with the weighted target in Weighted mode, keeps outreach raw, and has no weighted goal where none is set', () => {
    const figures = buildTeamGoalFigures(ready(), input({ mode: 'weighted' }), TODAY);
    // Weighted screens exist only from revision 2 (Sep 21), so the span is partial.
    expect(figures.figures.screens?.target).toBeCloseTo(2 * 100, 9);
    expect(figures.figures.screens?.partial).toBe(true);
    expect(figures.figures.hires?.target).toBeNull();
    expect(figures.figures.hires?.breakdown).toBeNull();
    expect(figures.figures.outreach?.target).toBe(1500);
  });

  it('gives this week and next week the weekly goal in force, not prorated', () => {
    const figures = buildTeamGoalFigures(ready(), input({ thisWeekStart: day('2026-09-14'), nextWeekStart: day('2026-09-21') }), TODAY);
    expect(figures.figures.screens).toMatchObject({ thisWeek: 80, nextWeek: 90 });
    expect(figures.figures.offers).toMatchObject({ thisWeek: null, nextWeek: null });
    const none = buildTeamGoalFigures(ready(), input(), TODAY);
    expect(none.figures.screens).toMatchObject({ thisWeek: null, nextWeek: null });
  });

  it('says so when the goals in force were cleared, or none cover the period', () => {
    const cleared = [revision(3, '2026-09-28', null, {}), ...REVISIONS];
    expect(buildTeamGoalFigures(ready(cleared), input({ countedThrough: day('2026-09-29') }), TODAY).revisionLine)
      .toBe('Goals cleared Sep 13 (revision 3)');
    expect(buildTeamGoalFigures(ready(cleared), input({ countedThrough: day('2026-09-29') }), TODAY).goalsInForce).toBe(false);
    expect(buildTeamGoalFigures(ready(), input({ range: { start: day('2026-01-05'), end: day('2026-02-01') }, countedThrough: day('2026-02-01') }), TODAY).revisionLine)
      .toBe('No goals cover this period');
  });

  it('names goals saved to start after the shown range, with their first day', () => {
    // Saved on a Tuesday for the week after the range: the header says when they start.
    const ahead = [revision(3, '2026-10-05', null, { screens: 70 }, {}, 'Q4 2026'), ...REVISIONS];
    expect(buildTeamGoalFigures(ready(ahead), input({ range: { start: day('2026-09-28'), end: day('2026-10-04') }, countedThrough: day('2026-09-29') }), TODAY).revisionLine)
      .toBe('Goals: Q3 2026 revised (revision 2, Sep 12) · Q4 2026 goals start Oct 5');
    // Without a label they are "New" goals.
    const unlabelled = [revision(3, '2026-10-05', null, { screens: 70 }), ...REVISIONS];
    expect(buildTeamGoalFigures(ready(unlabelled), input({ range: { start: day('2026-09-28'), end: day('2026-10-04') }, countedThrough: day('2026-09-29') }), TODAY).revisionLine)
      .toBe('Goals: Q3 2026 revised (revision 2, Sep 12) · New goals start Oct 5');
    // A clear saved for later is not a goal that starts; nor is a revision the range already covers.
    const clearAhead = [revision(3, '2026-10-05', null, {}), ...REVISIONS];
    expect(buildTeamGoalFigures(ready(clearAhead), input({ range: { start: day('2026-09-28'), end: day('2026-10-04') }, countedThrough: day('2026-09-29') }), TODAY).revisionLine)
      .toBe('Goals: Q3 2026 revised (revision 2, Sep 12)');
  });

  it('says a goal that starts later in a started range starts then, never "No goal set", and names its revision', () => {
    // Goals from Oct 5; the range runs Sep 28 – Oct 11 and is counted through Sep 30.
    const later = [revision(5, '2026-10-05', null, { screens: 70, outreach: 400 }, {}, 'Q4 2026')];
    const figures = buildTeamGoalFigures(ready(later), input({
      range: { start: day('2026-09-28'), end: day('2026-10-11') },
      countedThrough: day('2026-09-30'),
      outreachWeeks: ['2026-09-21', '2026-09-28'],
      nextWeekStart: day('2026-10-05'),
    }), TODAY);
    expect(figures.figures.screens).toMatchObject({
      target: null, state: 'nothing_to_compare', stateReason: 'Goals start Oct 5; nothing counted under them yet', nextWeek: 70,
    });
    expect(figures.figures.outreach).toMatchObject({ target: null, state: 'nothing_to_compare', stateReason: 'Goals start Oct 5; nothing counted under them yet' });
    // A measure with no goal anywhere in the range still reads "No goal set".
    expect(figures.figures.hires).toMatchObject({ state: 'no_goal', stateReason: null });
    // The header names the revision that covers the range.
    expect(figures.revisionLine).toBe('Goals: Q4 2026 (revision 5, Sep 15)');
  });

  it('says an outreach goal that ended before the counted weeks covers days none of which is counted, not that goals start then', () => {
    // An outreach goal for Aug 3 – Aug 30; the range runs Aug 3 – Sep 27 and Juicebox counts Sep 7 and Sep 14 only.
    const ended = [revision(3, '2026-08-03', '2026-08-30', { outreach: 400 })];
    const figures = buildTeamGoalFigures(ready(ended), input({
      range: { start: day('2026-08-03'), end: day('2026-09-27') },
      countedThrough: day('2026-09-27'),
      outreachWeeks: ['2026-09-07', '2026-09-14'],
    }), TODAY);
    expect(figures.figures.outreach).toMatchObject({
      target: null, state: 'nothing_to_compare', stateReason: 'The goal covers Aug 3 – Aug 30; none of those weeks is counted from Juicebox',
    });
    expect(figures.figures.outreach!.stateReason).not.toMatch(/^Goals start/);
  });

  it('names each run of a goal with a gap, never the hull that would swallow the counted weeks', () => {
    // Goals for Aug 3 – Aug 30 and from Oct 5; Juicebox counts Sep 7 and Sep 14, in the gap.
    const gapped = [
      revision(3, '2026-08-03', '2026-08-30', { outreach: 80 }),
      revision(4, '2026-10-05', null, { outreach: 90 }),
    ];
    const figures = buildTeamGoalFigures(ready(gapped), input({
      range: { start: day('2026-08-03'), end: day('2026-10-31') },
      countedThrough: day('2026-09-27'),
      outreachWeeks: ['2026-09-07', '2026-09-14'],
    }), TODAY);
    expect(figures.figures.outreach).toMatchObject({
      target: null, state: 'nothing_to_compare',
      stateReason: 'The goals cover Aug 3 – Aug 30 and Oct 5 – Oct 31; none of the counted Juicebox weeks falls under them',
    });
  });

  it('marks demo goals as entered in this browser', () => {
    const figures = buildTeamGoalFigures(ready(REVISIONS, true), input(), TODAY);
    expect(figures.local).toBe(true);
    expect(figures.figures.screens?.noEvidence).toBe('Sum of 1 person’s goal. Entered in this browser (revision 2, Sep 12), not counted from records');
  });
});

describe('useTeamGoalFigures', () => {
  const mockedUseTeamGoals = useTeamGoals as jest.MockedFunction<typeof useTeamGoals>;
  const goals = (over: Partial<ReturnType<typeof useTeamGoals>> = {}) => ({
    status: 'ready' as const, message: null, revisions: REVISIONS, latest: REVISIONS[0], local: false,
    save: jest.fn(), clearFrom: jest.fn(), reload: jest.fn(), ...over,
  });

  it('reads the goals store and keeps the same figures while the input is the same by value', () => {
    mockedUseTeamGoals.mockReturnValue(goals());
    const { result, rerender } = renderHook(({ i }) => useTeamGoalFigures(i), { initialProps: { i: input() } });
    const first = result.current;
    expect(first.status).toBe('ready');
    expect(first.figures.screens?.target).toBeCloseTo(340, 9);
    rerender({ i: input() });
    expect(result.current).toBe(first);
    rerender({ i: input({ mode: 'weighted' }) });
    expect(result.current).not.toBe(first);
    expect(result.current.figures.screens?.target).toBeCloseTo(200, 9);
  });

  it('passes a load error through as a Notice message with no goal lines', () => {
    mockedUseTeamGoals.mockReturnValue(goals({ status: 'error', message: 'Team goals could not be loaded. Check your connection and retry.', revisions: [] }));
    const { result } = renderHook(() => useTeamGoalFigures(input()));
    expect(result.current).toMatchObject({ status: 'error', message: 'Team goals could not be loaded. Check your connection and retry.', figures: {} });
  });
});
