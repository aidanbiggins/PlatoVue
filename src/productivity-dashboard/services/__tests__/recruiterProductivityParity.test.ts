/**
 * Parity: the Productivity page must say what the pages it sits beside say,
 * for the same rows and the same filters.
 *
 *   team screens, HM screens and onsites  = Overview's weekly held series
 *   team offers                           = calculateOutcomeMetrics().offersExtended
 *   team hires                            = buildHiringOutcomes().total
 *   a recruiter's weighted hires          = RecruiterSummary.weighted.weightedHires
 *   a person's sourced adds               = the Sourcers report's `added`
 */

import { measureRecruiterProductivity } from '../recruiterProductivityService';
import {
  buildEventIndex,
  calculateOutcomeMetrics,
  calculateRecruiterSummaries,
  calculateTeamScreenYield,
  calculateWeeklyTrends,
  screenYieldClockFor,
} from '../metricsEngine';
import { calculateAllComplexityScores, calculateHMFrictionMetrics, createHMWeightsMap } from '../complexityScoring';
import { normalizeEventStages } from '../stageNormalization';
import { buildHiringOutcomes } from '../hiringOutcomesService';
import { computeSourcerReport } from '../sourcerReportService';
import { interviewStagesRecorded } from '../interviewCalendarService';
import type { MetricFilters } from '../../types/metrics';
import { UNATTRIBUTED_ROW_KEY } from '../../types/recruiterProductivityTypes';
import { ASOF, CONFIG, syntheticDataset } from '../__fixtures__/productivityFixtures';

const data = syntheticDataset({ reqs: 24, candidates: 1500, recruiters: 6, days: 120, seed: 7 });
const { requisitions, candidates, events, users } = data;

/** Monday 6 July to Sunday 30 August 2026: eight whole weeks, all before the clock. */
const WEEKS: MetricFilters = {
  dateRange: { startDate: new Date(2026, 6, 6), endDate: new Date(2026, 7, 30, 23, 59, 59, 999) },
  useWeighted: false,
  normalizeByLoad: false,
};

const hmWeights = createHMWeightsMap(calculateHMFrictionMetrics(requisitions, events, users, WEEKS, CONFIG));
const complexityScores = calculateAllComplexityScores(requisitions, hmWeights, CONFIG);
const interviewStages = interviewStagesRecorded(events);

function report(filters: MetricFilters = WEEKS) {
  return measureRecruiterProductivity({
    requisitions, candidates, events, users, config: CONFIG, filters, complexityScores, asOf: ASOF, interviewStages,
  });
}

describe('parity with the Overview, Hires, recruiter rows and Sourcers', () => {
  const r = report();

  it('has enough of every kind of record to mean something', () => {
    expect(r.team.screens.count).toBeGreaterThan(50);
    expect(r.team.hm_screens.count).toBeGreaterThan(30);
    expect(r.team.full_loops.count).toBeGreaterThan(30);
    expect(r.team.offers.count).toBeGreaterThan(10);
    expect(r.team.hires.count).toBeGreaterThan(5);
    expect(r.team.sourced.count).toBeGreaterThan(50);
  });

  it('team screens, HM screens and onsites equal the Overview\'s weekly held series', () => {
    const trends = calculateWeeklyTrends(candidates, events, requisitions, WEEKS, complexityScores, buildEventIndex(events), { interviewStages, now: ASOF });
    expect(trends).toHaveLength(8);
    const sum = (k: 'screens' | 'submissions' | 'onsites') => trends.reduce((n, w) => n + (w[k] ?? 0), 0);
    expect(r.team.screens.count).toBe(sum('screens'));
    expect(r.team.hm_screens.count).toBe(sum('submissions'));
    const onsites = r.team.full_loops.ids.filter(i => r.visits[i].stage === 'ONSITE').length;
    expect(onsites).toBe(sum('onsites'));
    // Week by week, too.
    trends.forEach((t, i) => {
      expect(r.weeks[i].start).toBe(t.weekStart.getTime());
      expect(r.weeks[i].cells.screens.count).toBe(t.screens);
      expect(r.weeks[i].cells.hm_screens.count).toBe(t.submissions);
    });
  });

  it('team offers equal the offers extended the Overview counts', () => {
    expect(r.team.offers.count).toBe(calculateOutcomeMetrics(candidates, requisitions, WEEKS).offersExtended);
  });

  it('team hires equal the Hires headline', () => {
    const outcomes = buildHiringOutcomes({
      candidates, historicalCandidates: candidates, perOffer: [], dateRange: WEEKS.dateRange,
      requestedPeriod: 'week', basis: 'recorded', ledgerStatus: 'ready', today: ASOF,
    });
    expect(r.team.hires.count).toBe(outcomes.total);
    // The items list also holds recent weeks' hires the week-to-week view
    // points at; the range's hires are the ones the team count points at.
    expect(r.team.hires.ids.map(i => r.items.hires[i].candidateId).sort()).toEqual([...outcomes.hiredIds].sort());
  });

  it('each recruiter\'s weighted hires equal their Overview row, and Unattributed matches the residual', () => {
    const summaries = calculateRecruiterSummaries(
      requisitions, candidates, events, normalizeEventStages(events, CONFIG.stageMapping), users,
      WEEKS, CONFIG, complexityScores, hmWeights,
    );
    let compared = 0;
    for (const row of r.rows) {
      if (row.kind !== 'recruiter') continue;
      const summary = summaries.find(s => s.recruiterId === row.key);
      const expected = summary?.weighted.weightedHires ?? 0;
      expect(row.cells.hires.weighted).toBeCloseTo(expected, 9);
      expect(row.cells.hires.count).toBe(summary?.outcomes.hires ?? 0);
      if (expected > 0) compared++;
    }
    expect(compared).toBeGreaterThan(2);
    const residual = summaries.find(s => s.recruiterId === UNATTRIBUTED_ROW_KEY);
    expect(r.rows.find(x => x.key === UNATTRIBUTED_ROW_KEY)?.cells.hires.count ?? 0).toBe(residual?.outcomes.hires ?? 0);
  });

  it('each recruiter\'s screens equal the Screens held on their Recruiter page row (same loops, same clock)', () => {
    const summaries = calculateRecruiterSummaries(
      requisitions, candidates, events, normalizeEventStages(events, CONFIG.stageMapping), users,
      WEEKS, CONFIG, complexityScores, hmWeights, undefined, undefined, screenYieldClockFor(events, candidates, CONFIG, ASOF),
    );
    let compared = 0;
    for (const row of r.rows) {
      if (row.kind !== 'recruiter') continue;
      const summary = summaries.find(s => s.recruiterId === row.key);
      if (!summary) continue;
      expect(summary.executionVolume.screensCompleted).toBe(row.cells.screens.count);
      expect(summary.executionVolume.screenYield?.screens).toBe(row.cells.screens.count);
      if (row.cells.screens.count > 0) compared++;
    }
    expect(compared).toBeGreaterThan(2);
  });

  it('the Recruiter page\'s team screens held equal the team Screens here and the Overview\'s held screens', () => {
    const clock = screenYieldClockFor(events, candidates, CONFIG, ASOF);
    const team = calculateTeamScreenYield(clock, requisitions, WEEKS, buildEventIndex(events), CONFIG);
    const trends = calculateWeeklyTrends(candidates, events, requisitions, WEEKS, complexityScores, buildEventIndex(events), { interviewStages, now: ASOF });
    expect(team.screens).toBe(r.team.screens.count);
    expect(team.screens).toBe(trends.reduce((n, w) => n + (w.screens ?? 0), 0));
    // The rows added up fall short: some screens were sat by people with no row.
    const unattributed = r.rows.find(x => x.key === UNATTRIBUTED_ROW_KEY)?.cells.screens.count ?? 0;
    expect(unattributed).toBeGreaterThan(0);
    // The same judged screens, judged the same way.
    expect(team.matured).toBe(r.weeks.reduce((n, w) => n + w.screenPassThrough.matured, 0));
    expect(team.advanced).toBe(r.weeks.reduce((n, w) => n + w.screenPassThrough.advanced, 0));
  });

  it('each person\'s sourced adds equal their Sourcers row', () => {
    const sourcers = computeSourcerReport({ requisitions, candidates, events, users, stageMapping: CONFIG.stageMapping, filters: WEEKS, now: ASOF });
    const byId = new Map(sourcers.sourcers.map(s => [s.sourcerId, s.added]));
    let compared = 0;
    for (const row of r.rows) {
      if (row.key === UNATTRIBUTED_ROW_KEY) continue;
      expect(row.cells.sourced.count).toBe(byId.get(row.key) ?? 0);
      if (row.cells.sourced.count > 0) compared++;
    }
    expect(compared).toBeGreaterThan(3);
    expect(r.team.sourced.count).toBe(sourcers.org.added);
  });

  it('keeps the same parity under a dimension filter', () => {
    const filtered: MetricFilters = { ...WEEKS, levels: ['IC3', 'IC4'] };
    const f = report(filtered);
    const trends = calculateWeeklyTrends(candidates, events, requisitions, filtered, complexityScores, buildEventIndex(events), { interviewStages, now: ASOF });
    expect(f.team.screens.count).toBe(trends.reduce((n, w) => n + (w.screens ?? 0), 0));
    expect(f.team.offers.count).toBe(calculateOutcomeMetrics(candidates, requisitions, filtered).offersExtended);
    expect(f.team.screens.count).toBeLessThan(r.team.screens.count);
  });

  it('counts offers and hires dated after the clock inside the range, as the Overview does', () => {
    // A range that includes the clock, and an offer and a hire dated after it.
    const RANGE: MetricFilters = { ...WEEKS, dateRange: { startDate: new Date(2026, 7, 3), endDate: new Date(2026, 8, 27, 23, 59, 59, 999) } };
    const hired = candidates.find(c => c.hired_at && c.offer_extended_at && r.items.hires.some(i => i.candidateId === c.candidate_id && i.creditId))!;
    const futureHire = { ...hired, candidate_id: 'future-hire', hired_at: new Date(2026, 8, 20), offer_accepted_at: new Date(2026, 8, 20), offer_extended_at: new Date(2026, 8, 14) };
    const withFuture = [...candidates, futureHire];
    expect(futureHire.hired_at.getTime()).toBeGreaterThan(ASOF.getTime());
    const f = measureRecruiterProductivity({
      requisitions, candidates: withFuture, events, users, config: CONFIG, filters: RANGE, complexityScores, asOf: ASOF, interviewStages,
    });
    expect(f.items.hires.map(i => i.candidateId)).toContain('future-hire');
    expect(f.items.offers.map(i => i.candidateId)).toContain('future-hire');
    expect(f.team.offers.count).toBe(calculateOutcomeMetrics(withFuture, requisitions, RANGE).offersExtended);
    const outcomes = buildHiringOutcomes({
      candidates: withFuture, historicalCandidates: withFuture, perOffer: [], dateRange: RANGE.dateRange,
      requestedPeriod: 'week', basis: 'recorded', ledgerStatus: 'ready', today: ASOF,
    });
    expect(f.team.hires.count).toBe(outcomes.total);
    // Weighted hires per recruiter match the Overview's rows, the future hire included.
    const summaries = calculateRecruiterSummaries(
      requisitions, withFuture, events, normalizeEventStages(events, CONFIG.stageMapping), users,
      RANGE, CONFIG, complexityScores, hmWeights,
    );
    const owner = f.rows.find(x => x.kind === 'recruiter' && x.cells.hires.ids.some(i => f.items.hires[i].candidateId === 'future-hire'))!;
    expect(owner).toBeDefined();
    const summary = summaries.find(s => s.recruiterId === owner.key)!;
    expect(owner.cells.hires.weighted).toBeCloseTo(summary.weighted.weightedHires, 9);
    expect(owner.cells.hires.count).toBe(summary.outcomes.hires);
  });

  it('under the Recruiters filter, a recruiter\'s hires and offers equal their Overview row', () => {
    const rid = r.rows.find(x => x.kind === 'recruiter' && x.cells.hires.count > 0)!.key;
    const own = report({ ...WEEKS, recruiterIds: [rid] });
    const outcomes = calculateOutcomeMetrics(candidates, requisitions, { ...WEEKS, recruiterIds: [rid] });
    expect(own.rows.map(x => x.key)).toEqual([rid]);
    expect(own.rows[0].cells.hires.count).toBe(outcomes.hires);
    expect(own.rows[0].cells.offers.count).toBe(outcomes.offersExtended);
    // The row says the same on the team view and on their own view.
    const teamRow = r.rows.find(x => x.key === rid)!;
    for (const m of ['sourced', 'screens', 'hm_screens', 'full_loops', 'offers', 'hires'] as const) {
      expect(own.rows[0].cells[m].count).toBe(teamRow.cells[m].count);
    }
  });
});
