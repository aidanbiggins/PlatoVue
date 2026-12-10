// Metrics Invariant Tests
// Enforces correctness invariants from METRICS_CORRECTNESS_AUTOMATION.md
// Categories: NUM (numeric), REL (relational), CC (structural), FIX-A/FIX-B (fixture-specific)

import { DEFAULT_CONFIG } from '../../types/config';
import {
  getFixtureABundle,
  buildFixtureAFactPack,
  buildFixtureBFactPack,
  getFixtureAMetricFilters,
} from './fixtures/metricsAuditFixtures';
import { pinFixtureClock } from './fixtures/metricsAuditFixtures';
import {
  calculateOutcomeMetrics,
  calculateFunnelConversionMetrics,
  calculateAgingMetrics,
  calculateTimeAttribution,
} from '../metricsEngine';
import { CommandCenterFactPack } from '../../types/commandCenterTypes';

// Same dataset on every run (see pinFixtureClock).
pinFixtureClock();

// ── Helpers ─────────────────────────────────

/** Recursively collect all numeric values from an object */
function collectNumericValues(obj: any, path = ''): Array<{ path: string; value: number }> {
  const results: Array<{ path: string; value: number }> = [];
  if (obj == null) return results;
  if (typeof obj === 'number') {
    results.push({ path, value: obj });
    return results;
  }
  if (obj instanceof Date) return results;
  if (Array.isArray(obj)) {
    obj.forEach((item, i) => {
      results.push(...collectNumericValues(item, `${path}[${i}]`));
    });
    return results;
  }
  if (typeof obj === 'object') {
    for (const key of Object.keys(obj)) {
      results.push(...collectNumericValues(obj[key], path ? `${path}.${key}` : key));
    }
  }
  return results;
}

/** Check a fact pack for NaN/Infinity violations and return violations */
function findNumericViolations(pack: CommandCenterFactPack): string[] {
  const violations: string[] = [];
  const numerics = collectNumericValues(pack);
  for (const { path, value } of numerics) {
    if (Number.isNaN(value)) violations.push(`NaN at ${path}`);
    if (!Number.isFinite(value)) violations.push(`Infinity at ${path}`);
  }
  return violations;
}

// ── Tests ─────────────────────────────────

describe('Metrics Invariants', () => {
  // Cache expensive computations
  let packA: CommandCenterFactPack;
  let packB: CommandCenterFactPack;

  beforeAll(() => {
    packA = buildFixtureAFactPack();
    packB = buildFixtureBFactPack();
  });

  // ── NUM: Universal Numeric Invariants ─────────────────

  describe('NUM - Universal Numeric Invariants', () => {
    test('NUM-001: No NaN values in Fixture A fact pack', () => {
      const numerics = collectNumericValues(packA);
      const nanValues = numerics.filter(n => Number.isNaN(n.value));
      expect(nanValues).toEqual([]);
    });

    test('NUM-001: No NaN values in Fixture B fact pack', () => {
      const numerics = collectNumericValues(packB);
      const nanValues = numerics.filter(n => Number.isNaN(n.value));
      expect(nanValues).toEqual([]);
    });

    test('NUM-002: No Infinity values in Fixture A fact pack', () => {
      const numerics = collectNumericValues(packA);
      const infValues = numerics.filter(n => !Number.isFinite(n.value));
      expect(infValues).toEqual([]);
    });

    test('NUM-002: No Infinity values in Fixture B fact pack', () => {
      const numerics = collectNumericValues(packB);
      const infValues = numerics.filter(n => !Number.isFinite(n.value));
      expect(infValues).toEqual([]);
    });

    test('NUM-003: Counts are non-negative integers (Fixture A)', () => {
      expect(packA.attention.p0_count).toBeGreaterThanOrEqual(0);
      expect(Number.isInteger(packA.attention.p0_count)).toBe(true);
      expect(packA.attention.p1_count).toBeGreaterThanOrEqual(0);
      expect(Number.isInteger(packA.attention.p1_count)).toBe(true);
      expect(packA.risk.total_at_risk).toBeGreaterThanOrEqual(0);
      expect(Number.isInteger(packA.risk.total_at_risk)).toBe(true);
    });

    test('NUM-005: Durations are non-negative or null (metricsEngine)', () => {
      const bundle = getFixtureABundle();
      const filters = getFixtureAMetricFilters();
      const timeAttr = calculateTimeAttribution(
        bundle.events,
        bundle.candidates as any,
        bundle.requisitions,
        bundle.requisitions.find(r => r.recruiter_id)?.recruiter_id ?? '',
        filters,
        DEFAULT_CONFIG
      );

      const durations = [
        timeAttr.recruiterControlledTime.leadToFirstAction,
        timeAttr.recruiterControlledTime.screenToSubmittal,
        timeAttr.hmControlledTime.feedbackLatency,
        timeAttr.hmControlledTime.decisionLatency,
        timeAttr.opsControlledTime.offerApprovalLatency,
      ];

      for (const d of durations) {
        if (d !== null) {
          expect(d).toBeGreaterThanOrEqual(0);
        }
      }
    });
  });

  // ── REL: Relational Invariants ─────────────────────────

  describe('REL - Relational Invariants', () => {
    test('REL-001: hires <= offersAccepted <= offersExtended', () => {
      const bundle = getFixtureABundle();
      const filters = getFixtureAMetricFilters();
      const outcomes = calculateOutcomeMetrics(
        bundle.candidates as any,
        bundle.requisitions,
        filters
      );

      expect(outcomes.hires).toBeLessThanOrEqual(outcomes.offersAccepted);
      expect(outcomes.offersAccepted).toBeLessThanOrEqual(outcomes.offersExtended);
    });

    test('REL-002: converted <= entered for every StageConversion', () => {
      const bundle = getFixtureABundle();
      const filters = getFixtureAMetricFilters();
      const funnel = calculateFunnelConversionMetrics(
        bundle.candidates as any,
        bundle.events,
        filters
      );

      const conversions = [
        funnel.screenToHmScreen,
        funnel.hmScreenToOnsite,
        funnel.onsiteToOffer,
        funnel.offerToHired,
      ];

      for (const conv of conversions) {
        expect(conv.converted).toBeLessThanOrEqual(conv.entered);
      }
    });

    test('REL-003: rate == converted / entered (within epsilon) when entered > 0', () => {
      const bundle = getFixtureABundle();
      const filters = getFixtureAMetricFilters();
      const funnel = calculateFunnelConversionMetrics(
        bundle.candidates as any,
        bundle.events,
        filters
      );

      const conversions = [
        funnel.screenToHmScreen,
        funnel.hmScreenToOnsite,
        funnel.onsiteToOffer,
        funnel.offerToHired,
      ];

      for (const conv of conversions) {
        if (conv.entered > 0 && conv.rate !== null) {
          const expected = conv.converted / conv.entered;
          expect(conv.rate).toBeCloseTo(expected, 5);
        }
      }
    });

    test('REL-004: rate == null when entered == 0', () => {
      const bundle = getFixtureABundle();
      const filters = getFixtureAMetricFilters();
      const funnel = calculateFunnelConversionMetrics(
        bundle.candidates as any,
        bundle.events,
        filters
      );

      const conversions = [
        funnel.screenToHmScreen,
        funnel.hmScreenToOnsite,
        funnel.onsiteToOffer,
        funnel.offerToHired,
      ];

      for (const conv of conversions) {
        if (conv.entered === 0) {
          expect(conv.rate).toBeNull();
        }
      }
    });

    test('REL-005: sum(agingBuckets.count) == openReqCount', () => {
      const bundle = getFixtureABundle();
      const filters = getFixtureAMetricFilters();
      const aging = calculateAgingMetrics(
        bundle.requisitions,
        bundle.candidates as any,
        bundle.events,
        bundle.requisitions[0].recruiter_id,
        filters
      );

      const bucketSum = aging.agingBuckets.reduce((sum, b) => sum + b.count, 0);
      expect(bucketSum).toBe(aging.openReqCount);
    });

    test('REL-006: stalledReqs.count <= openReqCount', () => {
      const bundle = getFixtureABundle();
      const filters = getFixtureAMetricFilters();
      const aging = calculateAgingMetrics(
        bundle.requisitions,
        bundle.candidates as any,
        bundle.events,
        bundle.requisitions[0].recruiter_id,
        filters
      );

      expect(aging.stalledReqs.count).toBeLessThanOrEqual(aging.openReqCount);
    });

    test('REL-007: offerAcceptanceRate == accepted / (accepted + declined) among offers extended in the window', () => {
      const bundle = getFixtureABundle();
      const filters = getFixtureAMetricFilters();
      const outcomes = calculateOutcomeMetrics(
        bundle.candidates as any,
        bundle.requisitions,
        filters
      );

      // Independent recomputation of the shared definition: an offer still
      // open is not a decision and belongs in neither half of the rate.
      const inWindow = (d: Date | null | undefined) =>
        !!d && d >= filters.dateRange.startDate && d <= filters.dateRange.endDate;
      const reqIds = new Set(bundle.requisitions.map((r: any) => r.req_id));
      const offers = (bundle.candidates as any[]).filter(
        (c) => reqIds.has(c.req_id) && inWindow(c.offer_extended_at)
      );
      const accepted = offers.filter((c) => c.offer_accepted_at).length;
      const declined = offers.filter(
        (c) => !c.offer_accepted_at &&
          (c.offer_declined_at || (c.withdrawn_at && c.withdrawn_at >= c.offer_extended_at))
      ).length;

      expect(outcomes.offersExtended).toBe(offers.length);
      expect(outcomes.offersAccepted).toBe(accepted);
      if (accepted + declined > 0) {
        expect(outcomes.offerAcceptanceRate).toBeCloseTo(accepted / (accepted + declined), 5);
      } else {
        expect(outcomes.offerAcceptanceRate).toBeNull();
      }
      // A rate can never exceed 1: the numerator is a subset of the denominator.
      if (outcomes.offerAcceptanceRate !== null) {
        expect(outcomes.offerAcceptanceRate).toBeLessThanOrEqual(1);
      }
    });

    test('REL-008: offerAcceptanceRate == null when no offer in the window has been decided', () => {
      const bundle = getFixtureABundle();
      const filters = getFixtureAMetricFilters();
      const outcomes = calculateOutcomeMetrics(
        bundle.candidates as any,
        bundle.requisitions,
        filters
      );

      if (outcomes.offersExtended === 0) {
        expect(outcomes.offerAcceptanceRate).toBeNull();
      }
      // Fixture A has decided offers, so the rate is a number, not a null.
      if (outcomes.offersAccepted > 0) {
        expect(outcomes.offerAcceptanceRate).not.toBeNull();
      }
    });
  });

  // ── CC: Structural Invariants (Command Center Fact Pack) ─────

  describe('CC - Structural Invariants', () => {
    test('CC-001: All 6 sections present', () => {
      expect(packA.attention).toBeDefined();
      expect(packA.on_track).toBeDefined();
      expect(packA.risk).toBeDefined();
      expect(packA.changes).toBeDefined();
      expect(packA.whatif).toBeDefined();
      expect(packA.bottleneck).toBeDefined();
    });

    test('CC-002: meta.computed_at is a valid Date within last 60 seconds', () => {
      expect(packA.meta.computed_at).toBeInstanceOf(Date);
      const now = Date.now();
      expect(now - packA.meta.computed_at.getTime()).toBeLessThan(60000);
    });

    test('CC-003: meta.confidence is HIGH, MED, or LOW', () => {
      expect(['HIGH', 'MED', 'LOW']).toContain(packA.meta.confidence);
    });

    test('CC-004: meta.blocked_sections only contains valid SectionId values', () => {
      const validIds = ['cc_attention', 'cc_on_track', 'cc_risk', 'cc_changes', 'cc_whatif', 'cc_bottleneck'];
      for (const id of packA.meta.blocked_sections) {
        expect(validIds).toContain(id);
      }
    });

    test('CC-005: on_track.verdict is valid or null', () => {
      const validVerdicts = ['ON_TRACK', 'AT_RISK', 'OFF_TRACK', null];
      expect(validVerdicts).toContain(packA.on_track.verdict);
    });

    test('CC-006: Each KPI has non-empty label, valid status, and defined unit', () => {
      for (const kpi of packA.on_track.kpis) {
        expect(kpi.label).toBeTruthy();
        // 'neutral' = no value or no benchmark, so nothing to grade.
        expect(['green', 'amber', 'red', 'neutral']).toContain(kpi.status);
        // unit can be empty string for plain counts (e.g. "Offers")
        expect(typeof kpi.unit).toBe('string');
      }
    });

    test('CC-007: bottleneck.diagnosis is valid', () => {
      expect(['PIPELINE_BOUND', 'CAPACITY_BOUND', 'BOTH', 'HEALTHY']).toContain(packA.bottleneck.diagnosis);
    });

    test('CC-008: attention.items.length <= 5', () => {
      expect(packA.attention.items.length).toBeLessThanOrEqual(5);
    });

    test('CC-009: risk.items.length <= 5', () => {
      expect(packA.risk.items.length).toBeLessThanOrEqual(5);
    });

    test('CC-010: changes.deltas.length <= 5', () => {
      expect(packA.changes.deltas.length).toBeLessThanOrEqual(5);
    });

    test('CC-011: Every RiskItem has required non-empty string fields', () => {
      for (const item of packA.risk.items) {
        expect(item.req_title).toBeTruthy();
        expect(item.failure_mode).toBeTruthy();
        expect(item.why).toBeTruthy();
        expect(item.so_what).toBeTruthy();
        expect(item.next_move).toBeTruthy();
      }
    });

    test('CC-012: risk.total_at_risk consistency', () => {
      // If items are capped at 5, total_at_risk >= items.length
      // If total_at_risk < 5, total_at_risk == items.length
      if (packA.risk.total_at_risk <= 5) {
        expect(packA.risk.items.length).toBe(packA.risk.total_at_risk);
      } else {
        expect(packA.risk.items.length).toBeLessThanOrEqual(5);
      }
    });
  });

  // ── FIX-A: Fixture A Specific Assertions ─────────────────

  describe('FIX-A - Fixture A Assertions', () => {
    test('FIX-A-001: totalHires > 0', () => {
      const bundle = getFixtureABundle();
      const hires = bundle.candidates.filter(c => c.hired_at).length;
      expect(hires).toBeGreaterThan(0);
    });

    test('FIX-A-002: totalOffers > 0', () => {
      const bundle = getFixtureABundle();
      const offers = bundle.candidates.filter(c => c.offer_extended_at).length;
      expect(offers).toBeGreaterThan(0);
    });

    test('FIX-A-003: medianTTF > 0 from metricsEngine', () => {
      const bundle = getFixtureABundle();
      const filters = getFixtureAMetricFilters();
      const outcomes = calculateOutcomeMetrics(
        bundle.candidates as any,
        bundle.requisitions,
        filters
      );
      expect(outcomes.timeToFillMedian).not.toBeNull();
      expect(outcomes.timeToFillMedian!).toBeGreaterThan(0);
    });

    test('FIX-A-005: on_track.kpis.length >= 3', () => {
      expect(packA.on_track.kpis.length).toBeGreaterThanOrEqual(3);
    });

    test('FIX-A-006: meta.blocked_sections.length == 0', () => {
      expect(packA.meta.blocked_sections.length).toBe(0);
    });

    test('FIX-A-008: risk.total_at_risk >= 1', () => {
      expect(packA.risk.total_at_risk).toBeGreaterThanOrEqual(1);
    });
  });

  // ── FIX-B: Fixture B Specific Assertions ─────────────────

  describe('FIX-B - Fixture B Assertions (Edge Cases)', () => {
    test('FIX-B-001: cc_changes is not blocked when activity dates exist', () => {
      // A missing second snapshot no longer blocks the section: week-over-week
      // is computed from the timestamps in the data.
      expect(packB.meta.blocked_sections).not.toContain('cc_changes');
    });

    test('FIX-B-002: changes.deltas is empty', () => {
      expect(packB.changes.deltas).toEqual([]);
    });

    test('FIX-B-003: No NaN anywhere despite minimal data', () => {
      const violations = findNumericViolations(packB);
      expect(violations).toEqual([]);
    });
  });
});
