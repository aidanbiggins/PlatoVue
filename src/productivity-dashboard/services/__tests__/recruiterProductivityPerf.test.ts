/**
 * The Productivity report runs in the metrics worker as Phase 9g, on every
 * metrics run. Its budget (plan section 14) is 1.5 s cold and 300 ms warm on
 * the 100k-candidate perf fixture; here, at 50k candidates, the cold run
 * classifies every interview once and a filter change only re-tallies.
 *
 * The budgets below carry headroom for a loaded CI machine. The perf suites
 * are known to flake under parallel load; run this one in isolation when it
 * fails. If it starts failing in isolation, a second whole-dataset pass has
 * crept into the tally.
 */

import { measureRecruiterProductivity } from '../recruiterProductivityService';
import { calculateAllComplexityScores } from '../complexityScoring';
import { buildEventIndex } from '../metricsEngine';
import { interviewStagesRecorded } from '../interviewCalendarService';
import type { MetricFilters } from '../../types/metrics';
import { ASOF, CONFIG, syntheticDataset } from '../__fixtures__/productivityFixtures';

const { requisitions, candidates, events, users } = syntheticDataset({ reqs: 2_500, candidates: 50_000, recruiters: 40, days: 365, seed: 3 });
const complexityScores = calculateAllComplexityScores(requisitions, new Map(), CONFIG);
const eventsByCandidate = buildEventIndex(events).byCandidateId;
const interviewStages = interviewStagesRecorded(events);

const QUARTER: MetricFilters = {
  dateRange: { startDate: new Date(2026, 6, 1), endDate: new Date(2026, 8, 30, 23, 59, 59, 999) },
  useWeighted: false,
  normalizeByLoad: false,
};

/** Each run gets its own copy of the config, as the worker does (structured clone): the caches must not key on its identity. */
const configCopy = (): typeof CONFIG => ({ ...CONFIG, stageMapping: JSON.parse(JSON.stringify(CONFIG.stageMapping)) });

function run(filters: MetricFilters) {
  const t0 = performance.now();
  const report = measureRecruiterProductivity({
    requisitions, candidates, events, users, config: configCopy(), filters, complexityScores, asOf: ASOF, interviewStages, eventsByCandidate,
  });
  return { report, ms: performance.now() - t0 };
}

describe('recruiter productivity at 50k candidates', () => {
  it('builds cold inside its budget, and re-tallies a filter change warm', () => {
    expect(events.length).toBeGreaterThan(100_000);
    const cold = run(QUARTER);
    expect(cold.report.team.screens.count).toBeGreaterThan(1_000);
    expect(cold.ms).toBeLessThan(4_000);

    const warm = run({ ...QUARTER, levels: ['IC3', 'IC4'] });
    expect(warm.report.team.screens.count).toBeLessThan(cold.report.team.screens.count);
    expect(warm.ms).toBeLessThan(1_000);

    const selected = run({ ...QUARTER, recruiterIds: ['rec-1'] });
    expect(selected.report.rows.map(r => r.key)).toEqual(['rec-1']);
    expect(selected.ms).toBeLessThan(1_000);
  });
});
