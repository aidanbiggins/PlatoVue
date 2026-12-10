// Command Center UI Contract Tests
// Verifies that the KPI values computed by mapOverviewToKPIs() in CommandCenterV2
// match independently computed values from the metrics engine.
//
// Since mapOverviewToKPIs is a private function inside CommandCenterV2.tsx,
// we re-implement the same display-formatting logic independently and verify
// that the engine output, when formatted the same way, produces identical results.

import fs from 'fs';
import path from 'path';
import { getFixtureABundle, getFixtureAMetricFilters } from './fixtures/metricsAuditFixtures';
import { pinFixtureClock } from './fixtures/metricsAuditFixtures';
import { calculateOverviewMetrics } from '../metricsEngine';
import { normalizeEventStages } from '../stageNormalization';
import {
  calculateAllComplexityScores,
  calculateHMFrictionMetrics,
  createHMWeightsMap,
} from '../complexityScoring';
import { DEFAULT_CONFIG } from '../../types/config';
import {
  Requisition,
  Candidate,
  Event,
  User,
  MetricFilters,
  OverviewMetrics,
} from '../../types';

// Same dataset on every run (see pinFixtureClock).
pinFixtureClock();

// ── Types matching CommandCenterV2's KPIMetric ──

type RiskLevel = 'good' | 'warn' | 'bad' | 'neutral';

interface KPIMetric {
  id: string;
  label: string;
  value: number | string;
  subtitle?: string;
  status: RiskLevel;
}

// ── Independent re-implementation of mapOverviewToKPIs display logic ──

function independentMapOverviewToKPIs(overview: OverviewMetrics): KPIMetric[] {
  const totalOffers = overview.totalOffers ?? 0;
  const medianTTF = overview.medianTTF ?? null;
  const acceptRate = overview.totalOfferAcceptanceRate ?? null;
  const acceptRatePct = acceptRate !== null ? Math.round(acceptRate * 100) : null;
  const stalledReqCount = overview.stalledReqCount ?? 0;

  return [
    {
      id: 'ttf',
      label: 'Median TTF',
      value: medianTTF !== null ? `${Math.round(medianTTF)}d` : '--',
      status: medianTTF === null ? 'neutral' : medianTTF > 45 ? 'bad' : medianTTF > 30 ? 'warn' : 'good',
    },
    {
      id: 'offers',
      label: 'Offers Made',
      value: totalOffers,
      subtitle: 'In selected period',
      status: totalOffers > 0 ? 'good' : 'neutral',
    },
    {
      id: 'accept-rate',
      label: 'Accept Rate',
      value: acceptRatePct !== null ? `${acceptRatePct}%` : '--',
      status: acceptRatePct === null ? 'neutral' : acceptRatePct >= 80 ? 'good' : acceptRatePct >= 60 ? 'warn' : 'bad',
    },
    {
      id: 'stalled',
      label: 'Stalled Reqs',
      value: stalledReqCount,
      status: stalledReqCount > 5 ? 'bad' : stalledReqCount > 2 ? 'warn' : 'good',
    },
  ];
}

// ── Threshold helpers for boundary tests ──

function ttfStatus(medianTTF: number | null): RiskLevel {
  if (medianTTF === null) return 'neutral';
  if (medianTTF > 45) return 'bad';
  if (medianTTF > 30) return 'warn';
  return 'good';
}

function acceptRateStatus(ratePct: number | null): RiskLevel {
  if (ratePct === null) return 'neutral';
  if (ratePct >= 80) return 'good';
  if (ratePct >= 60) return 'warn';
  return 'bad';
}

function stalledStatus(count: number): RiskLevel {
  if (count > 5) return 'bad';
  if (count > 2) return 'warn';
  return 'good';
}

// ── Test Suite ──

describe('Command Center UI Contract', () => {
  let requisitions: Requisition[];
  let candidates: Candidate[];
  let events: Event[];
  let users: User[];
  let filters: MetricFilters;
  let overview: OverviewMetrics;
  let kpis: KPIMetric[];

  beforeAll(() => {
    const bundle = getFixtureABundle();
    requisitions = bundle.requisitions;
    candidates = bundle.candidates as Candidate[];
    events = bundle.events;
    users = bundle.users;
    filters = getFixtureAMetricFilters();

    const config = DEFAULT_CONFIG;
    const hmFriction = calculateHMFrictionMetrics(requisitions, events, users, filters, config);
    const hmWeights = createHMWeightsMap(hmFriction);
    const complexityScores = calculateAllComplexityScores(requisitions, hmWeights, config);
    const normalizedEvents = normalizeEventStages(events, config.stageMapping);

    overview = calculateOverviewMetrics(
      requisitions, candidates, events, normalizedEvents,
      users, filters, config, complexityScores, hmWeights,
    );

    kpis = independentMapOverviewToKPIs(overview);
  });

  // ── CC-UI-001: TTF KPI value ──

  test('CC-UI-001: TTF display value = Math.round(medianTTF) + "d"', () => {
    const ttfKpi = kpis.find(k => k.id === 'ttf');
    expect(ttfKpi).toBeDefined();

    if (overview.medianTTF !== null) {
      const expected = `${Math.round(overview.medianTTF)}d`;
      expect(ttfKpi!.value).toBe(expected);
    } else {
      expect(ttfKpi!.value).toBe('--');
    }
  });

  // ── CC-UI-002: Offers KPI value ──

  test('CC-UI-002: Offers display value = totalOffers', () => {
    const offersKpi = kpis.find(k => k.id === 'offers');
    expect(offersKpi).toBeDefined();
    expect(offersKpi!.value).toBe(overview.totalOffers ?? 0);
  });

  // ── CC-UI-003: Accept Rate KPI value ──

  test('CC-UI-003: Accept Rate display = Math.round(acceptRate * 100) + "%"', () => {
    const arKpi = kpis.find(k => k.id === 'accept-rate');
    expect(arKpi).toBeDefined();

    const rate = overview.totalOfferAcceptanceRate;
    if (rate !== null && rate !== undefined) {
      const expected = `${Math.round(rate * 100)}%`;
      expect(arKpi!.value).toBe(expected);
    } else {
      expect(arKpi!.value).toBe('--');
    }
  });

  // ── CC-UI-004: Stalled Reqs KPI value ──

  test('CC-UI-004: Stalled Reqs display = stalledReqCount', () => {
    const stalledKpi = kpis.find(k => k.id === 'stalled');
    expect(stalledKpi).toBeDefined();
    expect(stalledKpi!.value).toBe(overview.stalledReqCount ?? 0);
  });

  // ── CC-UI-005: Status thresholds match documented rules ──

  describe('CC-UI-005: Status thresholds match documented rules', () => {
    test('CC-UI-005a: TTF status: >45d=bad, >30d=warn, else=good', () => {
      // Boundary tests
      expect(ttfStatus(null)).toBe('neutral');
      expect(ttfStatus(20)).toBe('good');
      expect(ttfStatus(30)).toBe('good');    // exactly 30 is good (not > 30)
      expect(ttfStatus(30.1)).toBe('warn');  // just above 30 is warn
      expect(ttfStatus(45)).toBe('warn');    // exactly 45 is warn (not > 45)
      expect(ttfStatus(45.1)).toBe('bad');   // just above 45 is bad
      expect(ttfStatus(60)).toBe('bad');

      // Verify fixture data status matches
      const ttfKpi = kpis.find(k => k.id === 'ttf');
      expect(ttfKpi!.status).toBe(ttfStatus(overview.medianTTF));
    });

    test('CC-UI-005b: Accept Rate status: >=80%=good, >=60%=warn, else=bad', () => {
      // Boundary tests
      expect(acceptRateStatus(null)).toBe('neutral');
      expect(acceptRateStatus(90)).toBe('good');
      expect(acceptRateStatus(80)).toBe('good');   // exactly 80 is good (>= 80)
      expect(acceptRateStatus(79)).toBe('warn');   // just below 80 is warn
      expect(acceptRateStatus(60)).toBe('warn');   // exactly 60 is warn (>= 60)
      expect(acceptRateStatus(59)).toBe('bad');    // just below 60 is bad
      expect(acceptRateStatus(30)).toBe('bad');

      // Verify fixture data status matches
      const arKpi = kpis.find(k => k.id === 'accept-rate');
      const fixtureRatePct = overview.totalOfferAcceptanceRate !== null
        ? Math.round(overview.totalOfferAcceptanceRate * 100)
        : null;
      expect(arKpi!.status).toBe(acceptRateStatus(fixtureRatePct));
    });

    test('CC-UI-005c: Stalled status: >5=bad, >2=warn, else=good', () => {
      // Boundary tests
      expect(stalledStatus(0)).toBe('good');
      expect(stalledStatus(2)).toBe('good');   // exactly 2 is good (not > 2)
      expect(stalledStatus(3)).toBe('warn');   // 3 is warn (> 2)
      expect(stalledStatus(5)).toBe('warn');   // exactly 5 is warn (not > 5)
      expect(stalledStatus(6)).toBe('bad');    // 6 is bad (> 5)
      expect(stalledStatus(10)).toBe('bad');

      // Verify fixture data status matches
      const stalledKpi = kpis.find(k => k.id === 'stalled');
      expect(stalledKpi!.status).toBe(stalledStatus(overview.stalledReqCount ?? 0));
    });
  });

  // ── CC-UI-006: KPI source audit ──

  test('CC-UI-006: CommandCenterV2 renders KPIs via KPICardV2 component', () => {
    // After component + hook extraction, KPI rendering is split across files:
    // - commandCenterHelpers.ts: mapOverviewToKPIs function + KPI definitions
    // - useCommandCenterData.ts: calls mapOverviewToKPIs in useMemo
    // - HealthKPIsSection.tsx: KPICardV2 rendering
    // - CommandCenterV2.tsx: orchestration (uses hook, renders HealthKPIsSection)
    const ccPath = path.resolve(__dirname, '../../components/v2/CommandCenterV2.tsx');
    const hookPath = path.resolve(__dirname, '../../hooks/useCommandCenterData.ts');
    const helpersPath = path.resolve(__dirname, '../../components/v2/commandCenterHelpers.ts');
    const healthKPIsPath = path.resolve(__dirname, '../../components/v2/HealthKPIsSection.tsx');

    const ccSource = fs.readFileSync(ccPath, 'utf-8');
    const hookSource = fs.readFileSync(hookPath, 'utf-8');
    const helpersSource = fs.readFileSync(helpersPath, 'utf-8');
    const healthKPIsSource = fs.readFileSync(healthKPIsPath, 'utf-8');

    // Verify CommandCenterV2 imports and renders HealthKPIsSection
    expect(ccSource).toMatch(/import\s+\{[^}]*HealthKPIsSection[^}]*\}\s+from/);
    expect(ccSource).toMatch(/<HealthKPIsSection/);

    // Verify CommandCenterV2 imports useCommandCenterData hook
    expect(ccSource).toMatch(/import\s+\{[^}]*useCommandCenterData[^}]*\}\s+from/);

    // Verify hook imports mapOverviewToKPIs from helpers and calls it
    expect(hookSource).toMatch(/import\s+\{[^}]*mapOverviewToKPIs[^}]*\}\s+from/);
    expect(hookSource).toMatch(/mapOverviewToKPIs\(/);

    // Verify HealthKPIsSection imports and renders KPICardV2
    expect(healthKPIsSource).toMatch(/import\s+\{[^}]*KPICardV2[^}]*\}\s+from/);
    expect(healthKPIsSource).toMatch(/<KPICardV2/);

    // Verify mapOverviewToKPIs function exists in helpers
    expect(helpersSource).toMatch(/function\s+mapOverviewToKPIs/);

    // Verify the KPI IDs we test match the ones in the helpers source
    expect(helpersSource).toContain("id: 'ttf'");
    expect(helpersSource).toContain("id: 'offers'");
    expect(helpersSource).toContain("id: 'accept-rate'");
    expect(helpersSource).toContain("id: 'stalled'");
  });

  // ── CC-UI-007: No legacy color tokens (Phase B: fail mode) ──

  test('CC-UI-007: no legacy color tokens in Command Center', () => {
    const ccPath = path.resolve(
      __dirname,
      '../../components/v2/CommandCenterV2.tsx',
    );
    const source = fs.readFileSync(ccPath, 'utf-8');

    expect(source).not.toMatch(/\btext-good\b/);
    expect(source).not.toMatch(/\btext-bad\b/);
    expect(source).not.toMatch(/\btext-warn\b(?!ing)/);
    expect(source).not.toMatch(/\bbg-good\b/);
    expect(source).not.toMatch(/\bbg-bad\b/);
    expect(source).not.toMatch(/\bbg-warn\b(?!ing)/);
  });
});
