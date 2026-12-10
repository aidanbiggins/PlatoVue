/**
 * The week-to-week view: the report counts the RECENT_WEEKS weeks ending this
 * week whatever range is selected, the same way the range is counted.
 */
import { startOfWeek, endOfDay, addWeeks } from 'date-fns';
import { measureRecruiterProductivity } from '../recruiterProductivityService';
import { calculateAllComplexityScores, calculateHMFrictionMetrics, createHMWeightsMap } from '../complexityScoring';
import { interviewStagesRecorded } from '../interviewCalendarService';
import type { MetricFilters } from '../../types/metrics';
import { ATS_MEASURES, QUALITY_WEEKS, RECENT_WEEKS } from '../../types/recruiterProductivityTypes';
import { ASOF, CONFIG, syntheticDataset } from '../__fixtures__/productivityFixtures';

const data = syntheticDataset({ reqs: 24, candidates: 1500, recruiters: 6, days: 120, seed: 7 });
const { requisitions, candidates, events, users } = data;
const filtersFor = (start: Date, end: Date): MetricFilters => ({ dateRange: { startDate: start, endDate: end }, useWeighted: false, normalizeByLoad: false });
const THIS_WEEK = filtersFor(startOfWeek(ASOF), endOfDay(ASOF));
const hmWeights = createHMWeightsMap(calculateHMFrictionMetrics(requisitions, events, users, THIS_WEEK, CONFIG));
const complexityScores = calculateAllComplexityScores(requisitions, hmWeights, CONFIG);
const interviewStages = interviewStagesRecorded(events);
const report = (filters: MetricFilters) => measureRecruiterProductivity({
  requisitions, candidates, events, users, config: CONFIG, filters, complexityScores, asOf: ASOF, interviewStages,
});

describe('recent weeks', () => {
  const r = report(THIS_WEEK);
  const recent = r.recentWeeks!;

  it('covers the weeks ending this week, oldest first, however short the range', () => {
    expect(recent).toHaveLength(RECENT_WEEKS);
    expect(recent[RECENT_WEEKS - 1].start).toBe(startOfWeek(ASOF).getTime());
    expect(recent[0].start).toBe(addWeeks(startOfWeek(ASOF), -(RECENT_WEEKS - 1)).getTime());
  });

  it('this week reads what the tiles read this week', () => {
    const now = recent[RECENT_WEEKS - 1];
    for (const m of ['screens', 'hm_screens', 'full_loops'] as const) expect(now.cells[m].count).toBe(r.cadence!.thisWeek.held[m].count);
    expect(now.cells.offers.count).toBe(r.cadence!.thisWeek.offers.count);
    expect(now.cells.hires.count).toBe(r.cadence!.thisWeek.hires.count);
  });

  it('a past week reads what that week reads as a range of its own', () => {
    const lastWeekStart = addWeeks(startOfWeek(ASOF), -1);
    const asRange = report(filtersFor(lastWeekStart, new Date(startOfWeek(ASOF).getTime() - 1)));
    const past = recent[RECENT_WEEKS - 2];
    for (const m of ['screens', 'hm_screens', 'full_loops', 'sourced'] as const) expect(past.cells[m].count).toBe(asRange.team[m].count);
    expect(past.cells.screens.count).toBeGreaterThan(0);
  });

  it('adds up per row to at least the team (a screen can credit two people) and opens real items', () => {
    const last = recent[RECENT_WEEKS - 2];
    for (const m of ATS_MEASURES) {
      const perRow = Object.values(last.rows).reduce((n, cells) => n + cells[m].count, 0);
      expect(perRow).toBeGreaterThanOrEqual(last.cells[m].count);
    }
    for (const id of last.cells.screens.ids) expect(r.visits[id]).toBeDefined();
    for (const id of last.cells.hires.ids) expect(r.items.hires[id]).toBeDefined();
  });

  it('counts each week to the same point in the week as the clock, for a fair week-on-week', () => {
    const now = recent[RECENT_WEEKS - 1];
    const last = recent[RECENT_WEEKS - 2];
    // This week is all to date; last week to date is last week up to the same weekday and time.
    for (const m of ATS_MEASURES) expect(now.toDate[m].count).toBe(now.cells[m].count);
    const cut = addWeeks(ASOF, -1).getTime();
    const upToCut = report(filtersFor(new Date(last.start), new Date(cut)));
    for (const m of ['screens', 'hm_screens', 'full_loops', 'sourced'] as const) {
      expect(last.toDate[m].count).toBe(upToCut.team[m].count);
      expect(last.toDate[m].count).toBeLessThanOrEqual(last.cells[m].count);
    }
  });
});

describe('quality weeks', () => {
  it('covers the 12 weeks ending this week, whatever the range, with each week\'s screen pass-through', () => {
    const thisWeek = report(THIS_WEEK);
    const ninety = report(filtersFor(addWeeks(startOfWeek(ASOF), -12), endOfDay(ASOF)));
    const weeks = thisWeek.qualityWeeks!;
    expect(weeks).toHaveLength(QUALITY_WEEKS);
    expect(weeks[QUALITY_WEEKS - 1].start).toBe(startOfWeek(ASOF).getTime());
    // The same weeks and the same judgements under either range.
    expect(weeks.map(w => [w.start, w.screenPassThrough.matured, w.screenPassThrough.advanced, w.screenPassThrough.pending]))
      .toEqual(ninety.qualityWeeks!.map(w => [w.start, w.screenPassThrough.matured, w.screenPassThrough.advanced, w.screenPassThrough.pending]));
    // "This week" alone has nothing old enough to judge; the quality weeks do.
    expect(weeks.reduce((n, w) => n + w.screenPassThrough.matured, 0)).toBeGreaterThan(0);
    // A past week judges its screens as that week does as a range of its own.
    const lastWeekStart = addWeeks(startOfWeek(ASOF), -2);
    const asRange = report(filtersFor(lastWeekStart, new Date(addWeeks(lastWeekStart, 1).getTime() - 1)));
    const same = weeks.find(w => w.start === lastWeekStart.getTime())!;
    expect(same.screenPassThrough.matured).toBe(asRange.weeks[0].screenPassThrough.matured);
    expect(same.screenPassThrough.advanced).toBe(asRange.weeks[0].screenPassThrough.advanced);
  });
});

