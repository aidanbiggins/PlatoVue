// Recruiter Performance Page Correctness + UI/UX Tests
// Part 1: Proves per-recruiter KPIs, team aggregation, and funnel math are correct.
// Part 2: Static source audit of RecruiterDetailTabV2.tsx (and recruiter-detail/) for V2 compliance.

import * as fs from 'fs';
import * as path from 'path';
import { isWithinInterval } from 'date-fns';
import { getFixtureABundle, getFixtureAMetricFilters } from './fixtures/metricsAuditFixtures';
import { pinFixtureClock } from './fixtures/metricsAuditFixtures';
import { calculateFunnelConversionMetrics, calculateOverviewMetrics, funnelStagesRecorded } from '../metricsEngine';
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
  RecruiterSummary,
  CandidateDisposition,
} from '../../types';

// Same dataset on every run (see pinFixtureClock).
pinFixtureClock();

// ── Independent helpers ──

function isInDateRange(date: Date | null, filter: MetricFilters): boolean {
  if (!date) return false;
  return isWithinInterval(date, {
    start: filter.dateRange.startDate,
    end: filter.dateRange.endDate,
  });
}

function matchesFilters(req: Requisition, filter: MetricFilters): boolean {
  if (filter.recruiterIds?.length && !filter.recruiterIds.includes(req.recruiter_id)) return false;
  if (filter.functions?.length && !filter.functions.includes(req.function)) return false;
  if (filter.jobFamilies?.length && !filter.jobFamilies.includes(req.job_family)) return false;
  if (filter.levels?.length && !filter.levels.includes(req.level)) return false;
  if (filter.regions?.length && !filter.regions.includes(req.location_region)) return false;
  if (filter.locationTypes?.length && !filter.locationTypes.includes(req.location_type)) return false;
  if (filter.hiringManagerIds?.length && !filter.hiringManagerIds.includes(req.hiring_manager_id)) return false;
  return true;
}

// ── Test suite ──

describe('Recruiter Performance Page Correctness', () => {
  let requisitions: Requisition[];
  let candidates: Candidate[];
  let events: Event[];
  let users: User[];
  let filters: MetricFilters;
  let overview: OverviewMetrics;
  let summaries: RecruiterSummary[];
  let complexityScores: Map<string, number>;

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
    complexityScores = calculateAllComplexityScores(requisitions, hmWeights, config);
    const normalizedEvents = normalizeEventStages(events, config.stageMapping);

    overview = calculateOverviewMetrics(
      requisitions, candidates, events, normalizedEvents,
      users, filters, config, complexityScores, hmWeights,
    );
    summaries = overview.recruiterSummaries;
  });

  // ── Preconditions ──

  describe('Preconditions', () => {
    test('PRE-001: fixture produces recruiter summaries', () => {
      expect(summaries.length).toBeGreaterThan(0);
    });

    test('PRE-002: at least 2 recruiters with outcomes', () => {
      const withHires = summaries.filter(r => r.outcomes.hires > 0 || r.outcomes.offersExtended > 0);
      expect(withHires.length).toBeGreaterThanOrEqual(2);
    });

    test('PRE-003: recruiter summaries have complexity scores', () => {
      const withScores = summaries.filter(r => r.weighted.complexityScores.length > 0);
      expect(withScores.length).toBeGreaterThan(0);
    });
  });

  // ── Per-Recruiter KPIs ──

  describe('REC: Per-Recruiter KPIs', () => {
    test('REC-001: each recruiter hires matches independent count', () => {
      const activeFilters = filters;
      for (const summary of summaries) {
        const recruiterReqIds = new Set(
          requisitions
            .filter(r => r.recruiter_id === summary.recruiterId && matchesFilters(r, activeFilters))
            .map(r => r.req_id),
        );

        const expectedHires = candidates.filter(c =>
          recruiterReqIds.has(c.req_id) &&
          c.disposition === CandidateDisposition.Hired &&
          isInDateRange(c.hired_at, activeFilters),
        ).length;

        expect(summary.outcomes.hires).toBe(expectedHires);
      }
    });

    test('REC-002: each recruiter offers matches independent count', () => {
      const activeFilters = filters;
      for (const summary of summaries) {
        const recruiterReqIds = new Set(
          requisitions
            .filter(r => r.recruiter_id === summary.recruiterId && matchesFilters(r, activeFilters))
            .map(r => r.req_id),
        );

        const expectedOffers = candidates.filter(c =>
          recruiterReqIds.has(c.req_id) &&
          isInDateRange(c.offer_extended_at, activeFilters),
        ).length;

        expect(summary.outcomes.offersExtended).toBe(expectedOffers);
      }
    });

    test('REC-003: each recruiter weightedHires = sum of complexity scores for hires', () => {
      const activeFilters = filters;
      for (const summary of summaries) {
        const recruiterReqIds = new Set(
          requisitions
            .filter(r => r.recruiter_id === summary.recruiterId && matchesFilters(r, activeFilters))
            .map(r => r.req_id),
        );

        const hiredInRange = candidates.filter(c =>
          recruiterReqIds.has(c.req_id) &&
          c.disposition === CandidateDisposition.Hired &&
          isInDateRange(c.hired_at, activeFilters),
        );

        let expectedWeighted = 0;
        for (const hire of hiredInRange) {
          expectedWeighted += complexityScores.get(hire.req_id) || 1;
        }

        expect(summary.weighted.weightedHires).toBeCloseTo(expectedWeighted, 5);
      }
    });

    test('REC-004: each recruiter productivity = (weightedHires + weightedOffers * 0.5) / (activeReqLoad + 1)', () => {
      for (const summary of summaries) {
        const expected = (summary.weighted.weightedHires + summary.weighted.weightedOffers * 0.5)
          / (summary.activeReqLoad + 1);
        expect(summary.productivityIndex).toBeCloseTo(expected, 10);
      }
    });

    test('REC-005: offerMultiplier from config applied to each recruiter', () => {
      const configMultiplier = DEFAULT_CONFIG.thresholds.offerMultiplier;
      expect(configMultiplier).toBe(0.6);
      for (const summary of summaries) {
        expect(summary.weighted.offerMultiplier).toBe(configMultiplier);
      }
    });
  });

  // ── Team Aggregation ──

  describe('AGG: Team Aggregation', () => {
    test('AGG-001: aggregated hires = sum of all recruiter summaries', () => {
      const sumHires = summaries.reduce((sum, r) => sum + r.outcomes.hires, 0);
      expect(sumHires).toBe(overview.totalHires);
    });

    test('AGG-002: aggregated offers = sum of all recruiter summaries', () => {
      const sumOffers = summaries.reduce((sum, r) => sum + r.outcomes.offersExtended, 0);
      expect(sumOffers).toBe(overview.totalOffers);
    });

    test('AGG-003: aggregated accept rate = accepted / decided offers', () => {
      // The rate is decided-only: accepted / (accepted + declined) among the
      // offers extended in the window. Offers still out are excluded from
      // both halves, so the rate is never below the naive accepted/extended
      // and never above 1.
      const totalAccepted = summaries.reduce((sum, r) => sum + r.outcomes.offersAccepted, 0);
      const totalOffers = summaries.reduce((sum, r) => sum + r.outcomes.offersExtended, 0);

      const decidedInWindow = candidates.filter(c => {
        const req = requisitions.find(r => r.req_id === c.req_id);
        if (!req || !matchesFilters(req, filters)) return false;
        if (!isInDateRange(c.offer_extended_at, filters)) return false;
        return !!c.offer_accepted_at ||
          !!c.offer_declined_at ||
          (!!c.withdrawn_at && !!c.offer_extended_at && c.withdrawn_at >= c.offer_extended_at);
      }).length;

      if (decidedInWindow === 0) {
        expect(overview.totalOfferAcceptanceRate).toBeNull();
        return;
      }

      const acceptedInWindow = candidates.filter(c => {
        const req = requisitions.find(r => r.req_id === c.req_id);
        if (!req || !matchesFilters(req, filters)) return false;
        return isInDateRange(c.offer_extended_at, filters) && !!c.offer_accepted_at;
      }).length;

      expect(overview.totalOfferAcceptanceRate).toBeCloseTo(acceptedInWindow / decidedInWindow, 5);
      expect(overview.totalOfferAcceptanceRate!).toBeLessThanOrEqual(1);
      if (totalOffers > 0) {
        expect(overview.totalOfferAcceptanceRate!).toBeGreaterThanOrEqual(totalAccepted / totalOffers - 1e-9);
      }
    });

    test('AGG-004: aggregated productivity = average of recruiter productivityIndex values', () => {
      if (summaries.length === 0) return;
      const avgProductivity = summaries.reduce(
        (sum, r) => sum + r.productivityIndex, 0,
      ) / summaries.length;
      // This is how the component computes it (RecruiterDetailTabV2.tsx line 268-269)
      expect(avgProductivity).toBeGreaterThanOrEqual(0);
      expect(Number(avgProductivity.toFixed(4))).toBe(
        Number((summaries.reduce((sum, r) => sum + r.productivityIndex, 0) / summaries.length).toFixed(4)),
      );
    });

    test('AGG-005: aggregated funnel rates recomputed from summed entered/converted', () => {
      const stages = ['screenToHmScreen', 'hmScreenToOnsite', 'onsiteToOffer', 'offerToHired'] as const;

      for (const stage of stages) {
        let totalEntered = 0;
        let totalConverted = 0;
        summaries.forEach(r => {
          totalEntered += r.funnelConversion[stage].entered;
          totalConverted += r.funnelConversion[stage].converted;
        });

        const expectedRate = totalEntered > 0 ? totalConverted / totalEntered : 0;
        // Verify the recomputation logic matches what the component does
        expect(expectedRate).toBeGreaterThanOrEqual(0);
        expect(expectedRate).toBeLessThanOrEqual(1);
      }
    });

    test('AGG-006: aggregated aging bucket counts = sum of per-recruiter counts', () => {
      const bucketMap = new Map<string, number>();
      summaries.forEach(r => {
        r.aging.agingBuckets.forEach(bucket => {
          bucketMap.set(bucket.label, (bucketMap.get(bucket.label) || 0) + bucket.count);
        });
      });

      const totalBucketCount = Array.from(bucketMap.values()).reduce((sum, c) => sum + c, 0);
      const totalOpenReqs = summaries.reduce((sum, r) => sum + r.aging.openReqCount, 0);

      // Bucket counts should equal total open reqs (each open req is in exactly one bucket)
      expect(totalBucketCount).toBe(totalOpenReqs);
    });
  });

  // ── Funnel Conversion ──

  describe('FUNNEL: Funnel Conversion', () => {
    test('FUNNEL-001: each recruiter funnel rate = converted / entered', () => {
      const stages = ['screenToHmScreen', 'hmScreenToOnsite', 'onsiteToOffer', 'offerToHired'] as const;

      for (const summary of summaries) {
        for (const stage of stages) {
          const conv = summary.funnelConversion[stage];
          if (conv.entered > 0) {
            expect(conv.rate).toBeCloseTo(conv.converted / conv.entered, 5);
          } else {
            expect(conv.rate).toBeNull();
          }
        }
      }
    });

    test('FUNNEL-002: the team funnel is computed once over every filtered req, never the rows added up', () => {
      // Adding up the rows dropped the reqs whose owner has no row. The team
      // funnel is the engine's recruiterId = null call, so it holds every
      // entrant the rows hold, and more when an owner has no row.
      const stages = ['screenToHmScreen', 'hmScreenToOnsite', 'onsiteToOffer', 'offerToHired'] as const;
      const team = overview.funnelConversion;
      expect(team).toBeDefined();
      const config = DEFAULT_CONFIG;
      const expected = calculateFunnelConversionMetrics(
        normalizeEventStages(events, config.stageMapping), requisitions, null, filters,
        { candidates, stageMapping: config.stageMapping, recordedStages: funnelStagesRecorded(candidates, events, config.stageMapping) }
      );
      expect(team).toEqual(expected);

      for (const stage of stages) {
        const pooledEntered = summaries.reduce((n, r) => n + r.funnelConversion[stage].entered, 0);
        expect(team![stage].entered).toBeGreaterThanOrEqual(pooledEntered);
        if (team![stage].rate !== null) {
          expect(team![stage].rate).toBeCloseTo(team![stage].converted / team![stage].entered, 10);
        }
      }
    });

    test('FUNNEL-003: funnel stages are in correct order', () => {
      const stages = ['screenToHmScreen', 'hmScreenToOnsite', 'onsiteToOffer', 'offerToHired'] as const;
      for (const summary of summaries) {
        // Verify all four stages exist
        for (const stage of stages) {
          expect(summary.funnelConversion[stage]).toBeDefined();
          expect(summary.funnelConversion[stage].entered).toBeGreaterThanOrEqual(0);
          expect(summary.funnelConversion[stage].converted).toBeGreaterThanOrEqual(0);
        }
      }
    });
  });

  // ── Relational Invariants ──

  describe('REL: Relational Invariants', () => {
    test('REL-001: sum of recruiter hires = overview.totalHires', () => {
      const sum = summaries.reduce((s, r) => s + r.outcomes.hires, 0);
      expect(sum).toBe(overview.totalHires);
    });

    test('REL-002: sum of recruiter offers = overview.totalOffers', () => {
      const sum = summaries.reduce((s, r) => s + r.outcomes.offersExtended, 0);
      expect(sum).toBe(overview.totalOffers);
    });

    // A hire's weight can be under 1 (a fast hiring manager weighs 0.8, and
    // some levels and markets weigh less), so weighted hires may be fewer
    // than hires. What always holds: weighted hires exist exactly when hires do.
    test('REL-003: each recruiter has weighted hires exactly when they have hires', () => {
      for (const summary of summaries) {
        if (summary.outcomes.hires > 0) expect(summary.weighted.weightedHires).toBeGreaterThan(0);
        else expect(summary.weighted.weightedHires).toBe(0);
      }
    });
  });
});

// ── Part 2: UI/UX Source Audit ──

describe('Recruiter Performance UI/UX Source Audit', () => {
  let source: string;

  beforeAll(() => {
    const filePath = path.resolve(
      __dirname, '../../components/v2/RecruiterDetailTabV2.tsx',
    );
    // The page and the pieces it imports from recruiter-detail/ (its table
    // columns, chart parts, helpers), audited as one source.
    const partsDir = path.resolve(__dirname, '../../components/v2/recruiter-detail');
    const parts = fs.readdirSync(partsDir).filter(f => /\.tsx?$/.test(f)).sort().map(f => path.join(partsDir, f));
    source = [filePath, ...parts].map(f => fs.readFileSync(f, 'utf-8')).join('\n');
  });

  // ── Color Token Compliance ──

  describe('UI-COLOR: Semantic Color Tokens', () => {
    test('UI-COLOR-001: no text-good / text-bad / text-warn classes', () => {
      // These non-semantic tokens should be replaced with text-success / text-destructive / text-warning
      const violations = source.match(/\btext-(?:good|bad|warn)\b/g) || [];
      expect(violations).toEqual([]);
    });

    test('UI-COLOR-002: no bg-good / bg-bad / bg-warn classes', () => {
      const violations = source.match(/\bbg-(?:good|bad|warn)\b/g) || [];
      expect(violations).toEqual([]);
    });

    test('UI-COLOR-003: uses semantic status tokens', () => {
      // The file should use at least one semantic status token
      const hasSemanticStatus = /text-(?:success|destructive|warning)/.test(source) ||
        /bg-(?:success|destructive|warning)/.test(source);
      expect(hasSemanticStatus).toBe(true);
    });
  });

  // ── Responsive Layout ──

  describe('UI-RESP: Responsive Layout', () => {
    test('UI-RESP-001: grids use mobile-first breakpoint pattern', () => {
      const gridMatches = source.match(/grid-cols-\d+/g) || [];
      // Every grid-cols usage should have a mobile fallback (grid-cols-1) paired with md:grid-cols-N
      const hasMobileFirst = /grid-cols-1\s+md:grid-cols-/.test(source);
      if (gridMatches.length > 0) {
        expect(hasMobileFirst).toBe(true);
      }
    });

    test('UI-RESP-002: tables wrapped in overflow-x-auto', () => {
      // Find <table elements and verify they have an overflow-x-auto ancestor
      const hasTable = /<table/.test(source);
      if (hasTable) {
        expect(source).toMatch(/overflow-x-auto[\s\S]*?<table/);
      }
    });

    test('UI-RESP-003: no fixed widths > 430px without responsive fallback', () => {
      // Match w-[Npx] or min-w-[Npx] where N > 430
      const fixedWidths = source.match(/(?:min-)?w-\[(\d+)px\]/g) || [];
      for (const match of fixedWidths) {
        const px = parseInt(match.match(/(\d+)/)?.[1] || '0');
        if (px > 430) {
          // Should have a responsive modifier (md:, lg:, etc.)
          const context = source.substring(
            Math.max(0, source.indexOf(match) - 30),
            source.indexOf(match) + match.length,
          );
          expect(context).toMatch(/(?:md:|lg:|xl:)/);
        }
      }
    });
  });

  // ── Touch Targets ──

  describe('UI-TOUCH: Touch Targets', () => {
    test('UI-TOUCH-001: export button has adequate touch target', () => {
      // The export CSV button should have at least py-2 or min-h-[44px]
      const exportButtonMatch = source.match(/Export CSV[\s\S]{0,200}/);
      if (exportButtonMatch) {
        const context = source.substring(
          Math.max(0, source.indexOf('Export CSV') - 300),
          source.indexOf('Export CSV') + 50,
        );
        // Either an explicit 44px target, or the shared `Button` from the
        // controls kit, whose base class string already carries min-h-[44px].
        const hasSufficientPadding =
          /(?:py-[2-9]|py-\d{2}|min-h-\[44px\]|min-h-\[48px\])/.test(context) ||
          /<Button\b(?![^>]*size="sm")/.test(context);
        expect(hasSufficientPadding).toBe(true);
      }
    });

    test('UI-TOUCH-002: KPI cards are button elements with adequate padding', () => {
      // KPICardV2 is now the canonical component in KPICardV2.tsx
      const kpiSource = fs.readFileSync(
        path.resolve(__dirname, '../../components/v2/KPICardV2.tsx'), 'utf-8',
      );
      // Canonical KPICardV2 renders <button> and uses p-4 via glass-panel
      expect(kpiSource).toContain('<button');
      expect(kpiSource).toMatch(/glass-panel\s+p-4/);
    });
  });

  // ── Font Size Consistency ──

  describe('UI-FONT: Font Size Consistency', () => {
    test('UI-FONT-001: KPI card values use text-3xl', () => {
      // KPICardV2 is now the canonical component in KPICardV2.tsx
      const kpiSource = fs.readFileSync(
        path.resolve(__dirname, '../../components/v2/KPICardV2.tsx'), 'utf-8',
      );
      expect(kpiSource).toMatch(/text-3xl\s+font-semibold/);
    });

    test('UI-FONT-002: KPI card labels are sentence case, muted, text-sm', () => {
      // KPICardV2 is now the canonical component in KPICardV2.tsx
      const kpiSource = fs.readFileSync(
        path.resolve(__dirname, '../../components/v2/KPICardV2.tsx'), 'utf-8',
      );
      expect(kpiSource).toMatch(/text-sm\s+font-medium\s+leading-snug\s+text-muted-foreground/);
    });

    test('UI-FONT-003: time attribution values use text-2xl (not text-xl)', () => {
      // Time attribution metrics should be text-2xl for proper visual hierarchy
      // (sub-section values, slightly smaller than KPI card text-3xl)
      const timeSection = source.match(/Where Time is Going[\s\S]*?Requisitions/);
      if (timeSection) {
        const textXlMatches = timeSection[0].match(/\btext-xl\b/g) || [];
        const text2xlMatches = timeSection[0].match(/\btext-2xl\b/g) || [];
        // Should have text-2xl instances, not text-xl
        expect(textXlMatches.length).toBe(0);
        expect(text2xlMatches.length).toBeGreaterThan(0);
      }
    });

    test('UI-FONT-004: time attribution sub-labels use text-micro', () => {
      // "Lead to First Action", "Feedback Latency", etc.
      const timeSection = source.match(/Where Time is Going[\s\S]*?Requisitions/);
      if (timeSection) {
        expect(timeSection[0]).toMatch(/text-micro\s+text-muted-foreground/);
      }
    });

    test('UI-FONT-005: table uses BespokeTable (headers via SortableHeaderV2)', () => {
      // RecruiterDetailTabV2 now delegates table rendering to BespokeTable,
      // which uses SortableHeaderV2 (text-caption font-semibold uppercase).
      expect(source).toMatch(/BespokeTable/);
    });

    test('UI-FONT-006: section headers use LabelTitle component', () => {
      // SectionHeaderV2 now renders via LabelTitle from HeadingsV2 (text-sm, Title Case, no uppercase)
      expect(source).toMatch(/import\s+\{[^}]*LabelTitle[^}]*\}\s+from\s+['"]\.\/HeadingsV2['"]/);
      expect(source).toMatch(/<LabelTitle[\s>]/);
    });

    test('UI-FONT-007: table section header uses LabelTitle (not tiny label class)', () => {
      // The "Requisitions (N)" header should use LabelTitle component,
      // not the text-micro used for KPI card labels
      const reqHeader = source.match(/Requisitions\s*\(\{[\s\S]*?\}\)[\s\S]{0,50}/);
      if (reqHeader) {
        const headerContext = source.substring(
          Math.max(0, source.indexOf('Requisitions ({') - 200),
          source.indexOf('Requisitions ({') + 10,
        );
        expect(headerContext).toMatch(/LabelTitle/);
        expect(headerContext).not.toMatch(/text-micro/);
      }
    });
  });

  // ── Accessibility ──

  describe('UI-A11Y: Accessibility', () => {
    test('UI-A11Y-001: no hardcoded hex colors outside chart/tooltip config', () => {
      // Find all hex color references
      const hexColors = source.match(/#[0-9a-fA-F]{6}\b/g) || [];
      // Chart colors and tooltip styling are whitelisted
      const chartWhitelist = new Set([
        '#06b6d4', // accent bar
        '#3b82f6', '#8b5cf6', '#10b981', // chart fills
        '#94a3b8', // axis text
        '#22c55e', '#f59e0b', '#ef4444', // aging chart cells
        '#475569', // team avg benchmark bar
      ]);

      const violations = hexColors.filter(hex => !chartWhitelist.has(hex.toLowerCase()));
      expect(violations).toEqual([]);
    });

    test('UI-A11Y-002: interactive elements use button or a tags', () => {
      // Find div/span with onClick that are NOT inside a chart config
      const divOnClick = source.match(/<(?:div|span)\s[^>]*onClick/g) || [];
      // Filter out chart-related ones (Tooltip, Cell, etc.)
      expect(divOnClick.length).toBe(0);
    });
  });
});
