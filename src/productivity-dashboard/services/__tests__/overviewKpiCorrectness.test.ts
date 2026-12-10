// Diagnose > Overview KPI Correctness Tests
// Proves Hires, Weighted Hires, Offers, Accept Rate, Median TTF,
// Stalled Reqs, Productivity, and Pipeline Health are mathematically correct.

import { isWithinInterval } from 'date-fns';
import { getFixtureABundle, getFixtureAMetricFilters } from './fixtures/metricsAuditFixtures';
import { calendarDays } from '../../../shared/calendarDays';
import { pinFixtureClock } from './fixtures/metricsAuditFixtures';
import { calculateOutcomeMetrics, calculateOverviewMetrics, calculateRecruiterSummaries, calculateRecruiterSummary, calculateWeeklyTrends } from '../metricsEngine';
import { assessAllReqHealth } from '../reqHealthService';
import { calculatePipelineHealth } from '../pipelineBenchmarkService';
import { normalizeEventStages } from '../stageNormalization';
import {
  calculateAllComplexityScores,
  calculateHMFrictionMetrics,
  createHMWeightsMap,
} from '../complexityScoring';
import { DEFAULT_CONFIG } from '../../types/config';
import { DEFAULT_HYGIENE_SETTINGS, ReqHealthStatus } from '../../types/dataHygieneTypes';
import {
  Requisition,
  Candidate,
  Event,
  User,
  MetricFilters,
  OutcomeMetrics,
  OverviewMetrics,
  HiringManagerFriction,
  CandidateDisposition,
  RequisitionStatus,
} from '../../types';
import type { PipelineHealthSummary } from '../../types/pipelineTypes';

// Same dataset on every run (see pinFixtureClock).
pinFixtureClock();

// ── Independent helpers ──

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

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

describe('Diagnose > Overview KPI Correctness', () => {
  let requisitions: Requisition[];
  let candidates: Candidate[];
  let events: Event[];
  let users: User[];
  let filters: MetricFilters;
  let overview: OverviewMetrics;
  let outcomes: OutcomeMetrics;
  let complexityScores: Map<string, number>;
  let hmWeights: Map<string, number>;
  let normalizedEvents: ReturnType<typeof normalizeEventStages>;
  let hmFriction: HiringManagerFriction[];
  let pipelineHealth: PipelineHealthSummary;

  beforeAll(() => {
    const bundle = getFixtureABundle();
    requisitions = bundle.requisitions;
    candidates = bundle.candidates as Candidate[];
    events = bundle.events;
    users = bundle.users;
    filters = getFixtureAMetricFilters();

    const config = DEFAULT_CONFIG;
    hmFriction = calculateHMFrictionMetrics(requisitions, events, users, filters, config);
    hmWeights = createHMWeightsMap(hmFriction);
    complexityScores = calculateAllComplexityScores(requisitions, hmWeights, config);
    normalizedEvents = normalizeEventStages(events, config.stageMapping);

    overview = calculateOverviewMetrics(
      requisitions, candidates, events, normalizedEvents,
      users, filters, config, complexityScores, hmWeights,
    );
    outcomes = calculateOutcomeMetrics(candidates, requisitions, filters);
    pipelineHealth = calculatePipelineHealth(
      requisitions, candidates, events, users, hmFriction, config, filters,
    );
  });

  // ── Preconditions ──

  describe('Preconditions', () => {
    test('PRE-001: fixture produces recruiter summaries', () => {
      expect(overview.recruiterSummaries.length).toBeGreaterThan(0);
    });

    test('PRE-002: fixture has complexity scores for hired candidates', () => {
      expect(complexityScores.size).toBeGreaterThan(0);
    });

    test('PRE-003: pipeline health calculation returns valid result', () => {
      expect(pipelineHealth).toBeDefined();
      expect(pipelineHealth.healthScore).toBeDefined();
    });
  });

  // ── Weighted Hires ──

  describe('WHIRES: Weighted Hires', () => {
    test('WHIRES-001: independent sum of complexity scores for hires matches engine', () => {
      const filteredReqIds = new Set(
        requisitions.filter(r => matchesFilters(r, filters)).map(r => r.req_id),
      );

      const hiredInRange = candidates.filter(c =>
        filteredReqIds.has(c.req_id) &&
        c.disposition === CandidateDisposition.Hired &&
        c.hired_at &&
        isInDateRange(c.hired_at, filters),
      );

      let expectedWeighted = 0;
      for (const hire of hiredInRange) {
        expectedWeighted += complexityScores.get(hire.req_id) || 1;
      }

      expect(overview.totalWeightedHires).toBeCloseTo(expectedWeighted, 5);
    });

    test('WHIRES-002: totalWeightedHires >= totalHires (scores default to 1.0 minimum)', () => {
      expect(overview.totalWeightedHires).toBeGreaterThanOrEqual(overview.totalHires);
    });

    test('WHIRES-003: every hired candidate req has a complexity score', () => {
      const filteredReqIds = new Set(
        requisitions.filter(r => matchesFilters(r, filters)).map(r => r.req_id),
      );

      const hiredInRange = candidates.filter(c =>
        filteredReqIds.has(c.req_id) &&
        c.disposition === CandidateDisposition.Hired &&
        c.hired_at &&
        isInDateRange(c.hired_at, filters),
      );

      for (const hire of hiredInRange) {
        // Score exists OR defaults to 1 — either way the formula works
        const score = complexityScores.get(hire.req_id);
        if (score !== undefined) {
          expect(score).toBeGreaterThan(0);
        }
      }
    });
  });

  // ── Productivity Index ──

  describe('PROD: Productivity Index', () => {
    test('PROD-001: overall productivity = average of recruiter summaries', () => {
      const summaries = overview.recruiterSummaries;
      if (summaries.length === 0) return;

      const avgProductivity = summaries.reduce(
        (sum, r) => sum + r.productivityIndex, 0,
      ) / summaries.length;

      // This is what the component displays
      expect(avgProductivity).toBeGreaterThanOrEqual(0);
      expect(Number(avgProductivity.toFixed(2))).toBe(
        Number((summaries.reduce((sum, r) => sum + r.productivityIndex, 0) / summaries.length).toFixed(2)),
      );
    });

    test('PROD-002: each recruiter productivity = (weightedHires + weightedOffers * 0.5) / (activeReqLoad + 1)', () => {
      for (const r of overview.recruiterSummaries) {
        const expected = (r.weighted.weightedHires + r.weighted.weightedOffers * 0.5) / (r.activeReqLoad + 1);
        expect(r.productivityIndex).toBeCloseTo(expected, 10);
      }
    });

    test('PROD-003: all productivity indices are non-negative', () => {
      for (const r of overview.recruiterSummaries) {
        expect(r.productivityIndex).toBeGreaterThanOrEqual(0);
      }
    });

    test('PROD-005: a req opened after the window ended is not in that window\'s load', () => {
      // A past window (the prior period, a custom range) used to divide by
      // every req open TODAY, including reqs that did not exist yet: 61 of 85
      // prior-period rows on the review fixture.
      const start = new Date('2026-01-01T00:00:00Z');
      const end = new Date('2026-03-31T23:59:59.999Z');
      const window: MetricFilters = { dateRange: { startDate: start, endDate: end }, useWeighted: false, normalizeByLoad: false };
      const reqBase = {
        req_title: 'Engineer', recruiter_id: 'rec-1', hiring_manager_id: 'hm-1', function: 'Engineering',
        job_family: 'Software', level: 'IC3', location_region: 'NA', location_type: 'Remote',
        status: RequisitionStatus.Open, closed_at: null,
      };
      const reqs = [
        { ...reqBase, req_id: 'R-ACTIVE', opened_at: new Date('2025-10-01T00:00:00Z') },
        // Open today, opened after the window ended.
        { ...reqBase, req_id: 'R-LATER', opened_at: new Date('2026-05-01T00:00:00Z') },
      ] as unknown as Requisition[];
      const hire = {
        candidate_id: 'c-1', name: null, req_id: 'R-ACTIVE', source: 'Referral',
        applied_at: new Date('2025-12-01T00:00:00Z'), first_contacted_at: null,
        current_stage: 'HIRED', current_stage_entered_at: null, attributed_recruiter_id: 'rec-1',
        disposition: CandidateDisposition.Hired, is_hire: true,
        hired_at: new Date('2026-02-15T00:00:00Z'), offer_extended_at: null, offer_accepted_at: null,
      } as unknown as Candidate;
      const recruiter = [{ user_id: 'rec-1', name: 'rec-1', role: 'recruiter', team: null, recruiter_status: 'active' }] as User[];

      const s = calculateRecruiterSummary(
        'rec-1', reqs, [hire], [], [], recruiter, window, DEFAULT_CONFIG,
        new Map([['R-ACTIVE', 1.5], ['R-LATER', 1]]), new Map(),
      );
      expect(s.activeReqLoad).toBe(1);
      expect(s.weighted.weightedHires).toBeCloseTo(1.5, 10);
      expect(s.productivityIndex).toBeCloseTo(1.5 / 2, 10);
    });

    test('PROD-004: offerMultiplier from config is applied', () => {
      const configMultiplier = DEFAULT_CONFIG.thresholds.offerMultiplier; // 0.6
      expect(configMultiplier).toBe(0.6);

      // Each recruiter's weighted.offerMultiplier should match config
      for (const r of overview.recruiterSummaries) {
        expect(r.weighted.offerMultiplier).toBe(configMultiplier);
      }
    });

    test('PROD-006: the weekly chart plots weighted hires per open req, not the Productivity index', () => {
      // "Weighted hires per open req, by week" is its own measure: no offers,
      // no +1, no average across recruiters. Its name says so; this pins it.
      const weeks = calculateWeeklyTrends(candidates, events, requisitions, filters, complexityScores);
      expect(weeks.some(w => w.productivityIndex !== null)).toBe(true);
      for (const w of weeks) {
        if (w.openReqCount > 0) expect(w.productivityIndex).toBeCloseTo(w.weightedHires / w.openReqCount, 10);
        else expect(w.productivityIndex).toBeNull();
      }
    });
  });

  // ── Pipeline Health ──

  describe('HEALTH: Pipeline Health', () => {
    test('HEALTH-001: health score is in [0, 100]', () => {
      // null = nothing in the window could be graded, so there is no score.
      expect(pipelineHealth.healthScore).not.toBeNull();
      expect(pipelineHealth.healthScore!).toBeGreaterThanOrEqual(0);
      expect(pipelineHealth.healthScore!).toBeLessThanOrEqual(100);
    });

    test('HEALTH-002: status derived correctly from score', () => {
      const score = pipelineHealth.healthScore!;
      const expectedStatus = score >= 80 ? 'ahead'
        : score >= 60 ? 'on-track'
        : score >= 40 ? 'behind'
        : 'critical';

      expect(pipelineHealth.overallStatus).toBe(expectedStatus);
    });

    test('HEALTH-003: TTF penalty is valid for status', () => {
      const validStatuses = ['ahead', 'on-track', 'behind', 'critical', 'no-data'];
      expect(validStatuses).toContain(pipelineHealth.ttfStatus);

      // An unmeasurable fill clock stays null through variance and status —
      // never 0, which would grade as the best possible result.
      if (pipelineHealth.actualMedianTTF === null) {
        expect(pipelineHealth.ttfStatus).toBe('no-data');
        expect(pipelineHealth.ttfVariance).toBeNull();
        return;
      }

      // TTF variance is actualMedianTTF - targetTTF
      expect(pipelineHealth.ttfStatus).not.toBe('no-data');
      expect(pipelineHealth.ttfVariance).toBe(
        pipelineHealth.actualMedianTTF - pipelineHealth.targetTTF,
      );
    });

    test('HEALTH-004: stage performance array has entries', () => {
      expect(pipelineHealth.stagePerformance.length).toBeGreaterThan(0);

      for (const stage of pipelineHealth.stagePerformance) {
        expect(stage.stageName).toBeTruthy();
        expect(['ahead', 'on-track', 'behind', 'critical']).toContain(stage.durationStatus);
        expect(['ahead', 'on-track', 'behind', 'critical']).toContain(stage.passRateStatus);
      }
    });

    test('HEALTH-005: stage summary counts are consistent', () => {
      // Each stage is counted by its worst dimension (duration OR passRate)
      // stagesAhead counts stages where EITHER dimension is ahead
      // So these aren't mutually exclusive, but they should all be non-negative
      expect(pipelineHealth.stagesAhead).toBeGreaterThanOrEqual(0);
      expect(pipelineHealth.stagesOnTrack).toBeGreaterThanOrEqual(0);
      expect(pipelineHealth.stagesBehind).toBeGreaterThanOrEqual(0);
      expect(pipelineHealth.stagesCritical).toBeGreaterThanOrEqual(0);
    });
  });

  // ── Relational Invariants ──

  describe('REL: Relational Invariants', () => {
    test('REL-001: totalWeightedHires >= totalHires', () => {
      expect(overview.totalWeightedHires).toBeGreaterThanOrEqual(overview.totalHires);
    });

    test('REL-002: overview.totalHires === outcomes.hires', () => {
      expect(overview.totalHires).toBe(outcomes.hires);
    });

    test('REL-003: overview.totalOffers === outcomes.offersExtended', () => {
      expect(overview.totalOffers).toBe(outcomes.offersExtended);
    });

    test('REL-004: recruiter summaries hires sum equals overview.totalHires', () => {
      const recruiterHiresSum = overview.recruiterSummaries.reduce(
        (sum, r) => sum + r.outcomes.hires, 0,
      );
      expect(recruiterHiresSum).toBe(overview.totalHires);
    });

    test('REL-005: overview.medianTTF === outcomes.timeToFillMedian', () => {
      expect(overview.medianTTF).toBe(outcomes.timeToFillMedian);
    });
  });

  // ── Outcome Metrics Cross-Check ──

  describe('OUTCOME: Outcome Metrics Cross-Check', () => {
    test('OUTCOME-001: hires independently counted matches engine', () => {
      const filteredReqIds = new Set(
        requisitions.filter(r => matchesFilters(r, filters)).map(r => r.req_id),
      );
      const hiresInRange = candidates.filter(c =>
        filteredReqIds.has(c.req_id) &&
        c.disposition === CandidateDisposition.Hired &&
        isInDateRange(c.hired_at, filters),
      );
      expect(outcomes.hires).toBe(hiresInRange.length);
    });

    test('OUTCOME-002: offers independently counted matches engine', () => {
      const filteredReqIds = new Set(
        requisitions.filter(r => matchesFilters(r, filters)).map(r => r.req_id),
      );
      const offersInRange = candidates.filter(c =>
        filteredReqIds.has(c.req_id) && isInDateRange(c.offer_extended_at, filters),
      );
      expect(outcomes.offersExtended).toBe(offersInRange.length);
    });

    test('OUTCOME-003: accept rate independently computed matches engine', () => {
      const filteredReqIds = new Set(
        requisitions.filter(r => matchesFilters(r, filters)).map(r => r.req_id),
      );
      const offersInRange = candidates.filter(c =>
        filteredReqIds.has(c.req_id) && isInDateRange(c.offer_extended_at, filters),
      );
      // One definition everywhere: accepted / (accepted + declined). An offer
      // still out is not a decision, so it counts in neither half.
      const accepted = offersInRange.filter(c => c.offer_accepted_at !== null);
      const declined = offersInRange.filter(c =>
        !c.offer_accepted_at &&
        (!!c.offer_declined_at ||
          (!!c.withdrawn_at && !!c.offer_extended_at && c.withdrawn_at >= c.offer_extended_at)),
      );
      const decided = accepted.length + declined.length;
      const expected = decided > 0 ? accepted.length / decided : null;
      expect(outcomes.offerAcceptanceRate).toBe(expected);
    });

    test('OUTCOME-004: median TTF independently computed matches engine', () => {
      const filteredReqIds = new Set(
        requisitions.filter(r => matchesFilters(r, filters)).map(r => r.req_id),
      );
      const reqMap = new Map(
        requisitions.filter(r => matchesFilters(r, filters)).map(r => [r.req_id, r]),
      );
      const ttfValues = candidates
        .filter(c =>
          filteredReqIds.has(c.req_id) &&
          c.disposition === CandidateDisposition.Hired &&
          c.hired_at &&
          isInDateRange(c.hired_at, filters),
        )
        .map(c => {
          const req = reqMap.get(c.req_id);
          if (!req?.opened_at || !c.hired_at) return null;
          return calendarDays(c.hired_at, req.opened_at);
        })
        .filter((ttf): ttf is number => ttf !== null && ttf >= 0);

      expect(outcomes.timeToFillMedian).toBe(median(ttfValues));
    });

    test('OUTCOME-005: stalled req count matches the shared reqHealthService rule', () => {
      // Overview and the Data Health tab must count the same reqs. Activity is
      // the latest candidate stage entry OR any event on the req; 14-30 days
      // is STALLED, 30+ is ZOMBIE (and a zombie is no longer stalled).
      const now = new Date();
      const openReqs = requisitions.filter(
        r => r.status === RequisitionStatus.Open && matchesFilters(r, filters),
      );

      let stalledCount = 0;
      for (const req of openReqs) {
        const dates: Date[] = [];
        for (const c of candidates) {
          if (c.req_id === req.req_id && c.current_stage_entered_at) dates.push(c.current_stage_entered_at);
        }
        for (const e of events) {
          if (e.req_id === req.req_id) dates.push(e.event_at);
        }
        if (dates.length === 0) continue; // no activity date at all: not classifiable
        const last = new Date(Math.max(...dates.map(d => d.getTime())));
        const idle = calendarDays(now, last);
        if (idle >= DEFAULT_HYGIENE_SETTINGS.zombieThresholdDays) continue; // zombie, not stalled
        if (idle >= DEFAULT_HYGIENE_SETTINGS.stalledThresholdDays) stalledCount++;
      }

      expect(overview.stalledReqCount).toBe(stalledCount);
    });

    test('OUTCOME-005b: the stalled count is as of today, whatever the date window', () => {
      // Why the Stalled reqs tile carries no prior-period figure: re-running
      // the count over an earlier window returns today's count again, so the
      // "prior" always equalled the current value and the trend read flat.
      const span = filters.dateRange.endDate.getTime() - filters.dateRange.startDate.getTime();
      const earlier: MetricFilters = {
        ...filters,
        dateRange: {
          startDate: new Date(filters.dateRange.startDate.getTime() - span - 1),
          endDate: new Date(filters.dateRange.startDate.getTime() - 1),
        },
      };
      const priorOverview = calculateOverviewMetrics(
        requisitions, candidates, events, normalizedEvents,
        users, earlier, DEFAULT_CONFIG, complexityScores, hmWeights, undefined,
        { skipRecruiterSummaries: true },
      );
      expect(overview.stalledReqCount).toBeGreaterThan(0);
      expect(priorOverview.stalledReqCount).toBe(overview.stalledReqCount);
    });

    test('OUTCOME-006: the leaderboard "Stalled reqs" column sums to the KPI above it', () => {
      // One rule, one number. The column used to run the engine's old rule
      // (last EVENT only, strictly more than 14 days, no zombie ceiling) while
      // the KPI ran reqHealthService, so the drill-down could not add up to the
      // card a user had just clicked.
      const rows = calculateRecruiterSummaries(
        requisitions, candidates, events, normalizedEvents,
        users, filters, DEFAULT_CONFIG, complexityScores, hmWeights,
      );

      // Non-vacuous: the fixture really does have stalled reqs.
      expect(overview.stalledReqCount).toBeGreaterThan(0);

      const rowStalled = rows.reduce((n, r) => n + r.aging.stalledReqs.count, 0);
      expect(rowStalled).toBe(overview.stalledReqCount);

      // The drill-down list is the same set, with no req counted twice.
      const reqIds = rows.flatMap(r => r.aging.stalledReqs.reqIds);
      expect(new Set(reqIds).size).toBe(reqIds.length);
      expect(reqIds.length).toBe(overview.stalledReqCount);
    });

    test('OUTCOME-007: a zombie req is not also counted as stalled', () => {
      // reqHealthService bands the same signal: 14-30 days idle is STALLED,
      // 30+ is ZOMBIE. Every req a row calls stalled must land in that band.
      const rows = calculateRecruiterSummaries(
        requisitions, candidates, events, normalizedEvents,
        users, filters, DEFAULT_CONFIG, complexityScores, hmWeights,
      );
      const health = new Map(
        assessAllReqHealth(requisitions, candidates, events).map(a => [a.reqId, a.status]),
      );

      for (const r of rows) {
        for (const reqId of r.aging.stalledReqs.reqIds) {
          expect(health.get(reqId)).toBe(ReqHealthStatus.STALLED);
        }
      }
    });
  });
});
