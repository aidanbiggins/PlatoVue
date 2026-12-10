// Deterministic fixture datasets for metrics correctness automation.
// Fixture A: full demo bundle exercising all story patterns.
// Fixture B: minimal edge-case bundle for null/boundary handling.

import { generateUltimateDemo, computeDemoCoverage } from '../../ultimateDemoGenerator';
import { DEFAULT_PACK_CONFIG } from '../../../types/demoTypes';
import { buildCommandCenterFactPack, CommandCenterContext } from '../../commandCenterService';
import { runPreMortemBatch } from '../../preMortemService';
import { buildForecastingBenchmarks, riskTTFBenchmarks } from '../../forecastingService';
import { CoverageMetrics } from '../../../types/resilientImportTypes';
import { CommandCenterFactPack } from '../../../types/commandCenterTypes';
import { MetricFilters } from '../../../types/metrics';

// The forecasting service's Worker loader carries `import.meta.url`, which Jest
// cannot parse; no Worker runs here (jest.mock is hoisted above the imports).
jest.mock('../../../workers/forecastingWorkerLoader', () => ({ getForecastingWorker: () => null, resetForecastingWorker: () => undefined }));

// ── Fixture A: Full Demo ─────────────────────────────────

/**
 * The demo generator builds its calendar back from the clock and moves people
 * on working days, in working hours, so what it generates depends on the day
 * and hour it runs. Suites that pin numbers (golden snapshots, engine-vs-mirror
 * checks) call this before the first fixture is built, so every run sees the
 * same dataset. A Wednesday mid-afternoon.
 */
export const FIXTURE_NOW = new Date('2026-10-14T15:00:00Z');

export function pinFixtureClock(): void {
  jest.useFakeTimers('modern');
  jest.setSystemTime(FIXTURE_NOW);
}

let _fixtureACache: ReturnType<typeof generateUltimateDemo> | null = null;

export function getFixtureABundle() {
  if (!_fixtureACache) {
    _fixtureACache = generateUltimateDemo('metrics-audit-full', DEFAULT_PACK_CONFIG);
  }
  return _fixtureACache;
}

export function getFixtureACoverage(): CoverageMetrics {
  return computeDemoCoverage(getFixtureABundle());
}

export function buildFixtureAContext(): CommandCenterContext {
  const bundle = getFixtureABundle();
  const coverage = getFixtureACoverage();
  const { requisitions, candidates, events, users } = bundle;

  const overview = {
    medianTTF: 35,
    totalOffers: candidates.filter(c => c.offer_extended_at).length,
    totalOfferAcceptanceRate: 0.85,
    totalHires: candidates.filter(c => c.hired_at).length,
    totalRequisitions: requisitions.length,
    totalCandidates: candidates.length,
    activePipeline: candidates.filter(c => !c.hired_at && !c.rejected_at && !c.withdrawn_at).length,
  } as any;

  const config = {
    version: '1.0',
    lastUpdated: new Date(),
    lastUpdatedBy: 'test',
    stageMapping: {},
    thresholds: { stalledDays: 14, zombieDays: 30 },
  } as any;

  // As Command Center runs it: roles are held to the forecasting benchmarks'
  // time to fill (cohort, else global; enough measured hires), never the
  // Overview's date-range median.
  const riskTTF = riskTTFBenchmarks(requisitions, buildForecastingBenchmarks(requisitions, candidates as any, events, users, [], config));
  const preMortems = runPreMortemBatch(requisitions, candidates as any, events, [], riskTTF.byReq, undefined, undefined, { fallbackTTF: riskTTF.fallbackTTF });

  return {
    requisitions,
    candidates: candidates as any,
    events,
    users,
    overview,
    hmFriction: [],
    actions: [],
    preMortems,
    filters: { dateRange: { start: null, end: null } } as any,
    config,
    coverage,
  };
}

export function buildFixtureAFactPack(): CommandCenterFactPack {
  return buildCommandCenterFactPack(buildFixtureAContext());
}

// ── Fixture A: Metrics Engine Helpers ─────────────────────

export function getFixtureAMetricFilters(): MetricFilters {
  const bundle = getFixtureABundle();
  // Use a wide date range that captures all demo data (demo data is ~6 months old from generation)
  const allDates = bundle.candidates
    .map(c => c.applied_at || c.first_contacted_at)
    .filter((d): d is Date => d != null)
    .map(d => (d instanceof Date ? d : new Date(d)).getTime());

  const minDate = allDates.length > 0 ? new Date(Math.min(...allDates)) : new Date('2024-01-01');
  const maxDate = new Date(); // now

  return {
    dateRange: { startDate: minDate, endDate: maxDate },
    useWeighted: false,
    normalizeByLoad: false,
  };
}

// ── Fixture B: Edge Cases ─────────────────────────────────

export function getFixtureBCoverage(): CoverageMetrics {
  return {
    counts: {
      requisitions: 3,
      candidates: 5,
      events: 10,
      users: 2,
      snapshots: 0,
    },
    sampleSizes: {
      hires: 1,
      offers: 1,
      rejections: 1,
      withdrawals: 0,
    },
    flags: {
      hasTimestamps: true,
      hasStageEvents: true,
      hasRecruiterAssignment: true,
      // No snapshots. "What changed" is still computable — week-over-week
      // comes from the activity timestamps — so the section is LIMITED, not
      // blocked, and its deltas are empty only because there is no activity.
      hasMultipleSnapshots: false,
      hasCapacityHistory: false,
      hasHMAssignment: false, // Missing on 1 req
      hasSourceData: false,
    },
    fieldCoverage: {},
  };
}

export function buildFixtureBContext(): CommandCenterContext {
  const coverage = getFixtureBCoverage();

  const config = {
    version: '1.0',
    lastUpdated: new Date(),
    lastUpdatedBy: 'test',
    stageMapping: {},
    thresholds: { stalledDays: 14, zombieDays: 30 },
  } as any;

  return {
    requisitions: [],
    candidates: [],
    events: [],
    users: [],
    overview: null,
    hmFriction: [],
    actions: [],
    preMortems: [],
    filters: { dateRange: { start: null, end: null } } as any,
    config,
    coverage,
  };
}

export function buildFixtureBFactPack(): CommandCenterFactPack {
  return buildCommandCenterFactPack(buildFixtureBContext());
}

// Jest requires at least one test in files under __tests__/
test('fixture module loads', () => {
  expect(getFixtureABundle).toBeDefined();
});
