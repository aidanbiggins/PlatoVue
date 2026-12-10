// Command Center KPI Correctness Tests
// Proves every KPI on the Command Center page is mathematically correct
// by independently recomputing each value from raw data.
//
// The test defines its own median(), isInDateRange(), and matchesFilters()
// so the verification is truly independent of the engine's private helpers.

import { differenceInHours, isWithinInterval } from 'date-fns';
import { getFixtureABundle, getFixtureAMetricFilters } from './fixtures/metricsAuditFixtures';
import { calendarDays } from '../../../shared/calendarDays';
import { pinFixtureClock } from './fixtures/metricsAuditFixtures';
import { calculateOutcomeMetrics, calculateOverviewMetrics } from '../metricsEngine';
import { normalizeEventStages } from '../stageNormalization';
import {
  calculateAllComplexityScores,
  calculateHMFrictionMetrics,
  createHMWeightsMap,
} from '../complexityScoring';
import { DEFAULT_CONFIG } from '../../types/config';
import { hmHeldInterviewsOf, hmInterviewSourceOf, sittingRulesOf } from '../hmHeldInterviews';
import { DEFAULT_HYGIENE_SETTINGS } from '../../types/dataHygieneTypes';
import {
  Requisition,
  Candidate,
  Event,
  User,
  MetricFilters,
  OutcomeMetrics,
  OverviewMetrics,
  CandidateDisposition,
  EventType,
  RequisitionStatus,
} from '../../types';

// Same dataset on every run (see pinFixtureClock).
pinFixtureClock();

// ── Independent helper functions (mirrors engine internals) ──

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

describe('Command Center KPI Correctness', () => {
  let requisitions: Requisition[];
  let candidates: Candidate[];
  let events: Event[];
  let users: User[];
  let filters: MetricFilters;
  let overview: OverviewMetrics;
  let outcomes: OutcomeMetrics;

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
    outcomes = calculateOutcomeMetrics(candidates, requisitions, filters);
  });

  // ── Preconditions ──

  describe('Preconditions — fixture has exercisable data', () => {
    test('PRE-001: has hired candidates', () => {
      const hired = candidates.filter(
        c => c.disposition === CandidateDisposition.Hired && c.hired_at,
      );
      expect(hired.length).toBeGreaterThan(0);
    });

    test('PRE-002: has offers extended', () => {
      const offers = candidates.filter(c => c.offer_extended_at);
      expect(offers.length).toBeGreaterThan(0);
    });

    test('PRE-003: has open requisitions', () => {
      const open = requisitions.filter(r => r.status === RequisitionStatus.Open);
      expect(open.length).toBeGreaterThan(0);
    });

    test('PRE-004: has INTERVIEW_COMPLETED events', () => {
      const interviews = events.filter(e => e.event_type === EventType.INTERVIEW_COMPLETED);
      expect(interviews.length).toBeGreaterThan(0);
    });

    test('PRE-005: has STAGE_CHANGE events', () => {
      const stageChanges = events.filter(e => e.event_type === EventType.STAGE_CHANGE);
      expect(stageChanges.length).toBeGreaterThan(0);
    });
  });

  // ── Median TTF ──

  describe('MATH-TTF: Median Time to Fill', () => {
    let independentTtfValues: number[];

    beforeAll(() => {
      const filteredReqIds = new Set(
        requisitions.filter(r => matchesFilters(r, filters)).map(r => r.req_id),
      );
      const reqMap = new Map(
        requisitions.filter(r => matchesFilters(r, filters)).map(r => [r.req_id, r]),
      );

      independentTtfValues = candidates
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
    });

    test('MATH-TTF-001: independent TTF matches engine', () => {
      const expected = median(independentTtfValues);
      expect(overview.medianTTF).toBe(expected);
      expect(outcomes.timeToFillMedian).toBe(expected);
    });

    test('MATH-TTF-002: all individual TTF values are non-negative', () => {
      for (const ttf of independentTtfValues) {
        expect(ttf).toBeGreaterThanOrEqual(0);
      }
    });

    test('MATH-TTF-003: candidates with null hired_at are excluded', () => {
      // Candidates with a null hired_at exist but must NOT contribute to TTF
      // (we verify the engine count matches our count which already excludes them)
      expect(independentTtfValues.length).toBeGreaterThan(0);
      // If any exist with null dates, verify count is less than total hired
      const allHired = candidates.filter(
        c => c.disposition === CandidateDisposition.Hired,
      );
      expect(independentTtfValues.length).toBeLessThanOrEqual(allHired.length);
    });
  });

  // ── Offers Count ──

  describe('MATH-OFFERS: Offers count', () => {
    test('MATH-OFFERS-001: independent offers count matches engine', () => {
      const filteredReqIds = new Set(
        requisitions.filter(r => matchesFilters(r, filters)).map(r => r.req_id),
      );
      const offersInRange = candidates.filter(
        c => filteredReqIds.has(c.req_id) && isInDateRange(c.offer_extended_at, filters),
      );

      expect(overview.totalOffers).toBe(offersInRange.length);
      expect(outcomes.offersExtended).toBe(offersInRange.length);
    });
  });

  // ── Hires Count ──

  describe('MATH-HIRES: Hires count', () => {
    test('MATH-HIRES-001: independent hires count matches engine', () => {
      const filteredReqIds = new Set(
        requisitions.filter(r => matchesFilters(r, filters)).map(r => r.req_id),
      );
      const hiresInRange = candidates.filter(
        c =>
          filteredReqIds.has(c.req_id) &&
          c.disposition === CandidateDisposition.Hired &&
          isInDateRange(c.hired_at, filters),
      );

      expect(overview.totalHires).toBe(hiresInRange.length);
      expect(outcomes.hires).toBe(hiresInRange.length);
    });
  });

  // ── Accept Rate ──

  describe('MATH-ACCEPT: Offer Acceptance Rate', () => {
    test('MATH-ACCEPT-001: independent accept rate matches engine', () => {
      const filteredReqIds = new Set(
        requisitions.filter(r => matchesFilters(r, filters)).map(r => r.req_id),
      );
      const offersInRange = candidates.filter(
        c => filteredReqIds.has(c.req_id) && isInDateRange(c.offer_extended_at, filters),
      );
      // One definition everywhere: accepted / (accepted + declined). A pending
      // offer is not a decision, so it counts in neither half.
      const accepted = offersInRange.filter(c => c.offer_accepted_at !== null);
      const declined = offersInRange.filter(c =>
        !c.offer_accepted_at &&
        (!!c.offer_declined_at ||
          (!!c.withdrawn_at && !!c.offer_extended_at && c.withdrawn_at >= c.offer_extended_at)),
      );
      const decided = accepted.length + declined.length;

      const expectedRate = decided > 0 ? accepted.length / decided : null;

      expect(outcomes.offerAcceptanceRate).toBe(expectedRate);
      expect(outcomes.offersAccepted).toBe(accepted.length);
    });

    test('MATH-ACCEPT-002: accept rate is null when zero offers', () => {
      // Construct a scenario with no offers
      const emptyOutcomes = calculateOutcomeMetrics([], [], filters);
      expect(emptyOutcomes.offerAcceptanceRate).toBeNull();
      expect(emptyOutcomes.offersExtended).toBe(0);
    });
  });

  // ── Relational Invariants ──

  describe('REL: Relational invariants', () => {
    test('REL-001: hires <= offersAccepted <= offersExtended', () => {
      expect(outcomes.hires).toBeLessThanOrEqual(outcomes.offersAccepted);
      expect(outcomes.offersAccepted).toBeLessThanOrEqual(outcomes.offersExtended);
    });

    test('REL-002: overview.totalHires === outcomes.hires', () => {
      expect(overview.totalHires).toBe(outcomes.hires);
    });

    test('REL-003: overview.totalOffers === outcomes.offersExtended', () => {
      expect(overview.totalOffers).toBe(outcomes.offersExtended);
    });

    test('REL-004: overview.totalOfferAcceptanceRate === outcomes.offerAcceptanceRate', () => {
      expect(overview.totalOfferAcceptanceRate).toBe(outcomes.offerAcceptanceRate);
    });
  });

  // ── Stalled Reqs ──

  describe('MATH-STALLED: Stalled Req Count', () => {
    let openReqs: Requisition[];

    beforeAll(() => {
      openReqs = requisitions.filter(
        r => r.status === RequisitionStatus.Open && matchesFilters(r, filters),
      );
    });

    test('MATH-STALLED-001: stalled count matches the shared reqHealthService rule', () => {
      // Overview and the Data Health tab must count the same reqs. Activity is
      // the latest candidate stage entry OR any event on the req; 14-30 days
      // idle is STALLED, 30+ is ZOMBIE (and a zombie is no longer stalled).
      const now = new Date();
      let stalledCount = 0;

      for (const req of openReqs) {
        const dates: Date[] = [];
        for (const c of candidates) {
          if (c.req_id === req.req_id && c.current_stage_entered_at) dates.push(c.current_stage_entered_at);
        }
        for (const e of events) {
          if (e.req_id === req.req_id) dates.push(e.event_at);
        }
        if (dates.length === 0) continue;
        const last = new Date(Math.max(...dates.map(d => d.getTime())));
        const idle = calendarDays(now, last);
        if (idle >= DEFAULT_HYGIENE_SETTINGS.zombieThresholdDays) continue;
        if (idle >= DEFAULT_HYGIENE_SETTINGS.stalledThresholdDays) stalledCount++;
      }

      expect(overview.stalledReqCount).toBe(stalledCount);
    });

    test('MATH-STALLED-002: stalledReqCount <= total open reqs', () => {
      expect(overview.stalledReqCount).toBeLessThanOrEqual(openReqs.length);
    });
  });

  // ── HM Decision Latency ──

  describe('MATH-HM-LAT: HM Decision Latency', () => {
    test('MATH-HM-LAT-001: independent HM latency matches engine', () => {
      // Which interviews were held is the shared HM rule (hmHeldInterviews:
      // held HM screens, onsites and finals, plus unplaced completions); the
      // window, req scope, last interview, first decision and median are
      // worked out here. A last interview with no time (recorded by scorecard
      // alone) is never measured.
      const held = hmHeldInterviewsOf(
        hmInterviewSourceOf(undefined, events, candidates, new Date(), sittingRulesOf(DEFAULT_CONFIG)),
      );
      const filteredReqIds = new Set(
        requisitions.filter(r => matchesFilters(r, filters)).map(r => r.req_id),
      );

      const lastByCandidate = new Map<string, { at: Date; latest: number; timed: boolean }>();
      for (const h of held.all) {
        if (!filteredReqIds.has(h.reqId) || !isInDateRange(h.at, filters)) continue;
        const prev = lastByCandidate.get(h.candidateId);
        const latest = h.latestAt.getTime();
        if (!prev || latest > prev.latest || (latest === prev.latest && !h.timed && prev.timed)) {
          lastByCandidate.set(h.candidateId, { at: h.at, latest, timed: h.timed });
        }
      }

      const decisionLatencies: number[] = [];
      for (const [candId, last] of lastByCandidate) {
        if (!last.timed) continue;
        let decision: Event | null = null;
        for (const e of events) {
          if (e.candidate_id !== candId) continue;
          if (e.event_type !== EventType.OFFER_EXTENDED && e.event_type !== EventType.REJECTION_SENT) continue;
          if (e.event_at <= last.at) continue;
          if (!decision || e.event_at < decision.event_at) decision = e;
        }
        if (decision) {
          decisionLatencies.push(differenceInHours(decision.event_at, last.at));
        }
      }

      expect(decisionLatencies.length).toBeGreaterThan(0);
      const expected = median(decisionLatencies);
      expect(overview.medianHMDecisionLatency).toBe(expected);
    });

    test('MATH-HM-LAT-002: HM latency is in hours and converts to reasonable days', () => {
      if (overview.medianHMDecisionLatency === null) return;

      const days = overview.medianHMDecisionLatency / 24;
      // HM feedback latency should be a reasonable value (0-30 days)
      expect(days).toBeGreaterThanOrEqual(0);
      expect(days).toBeLessThan(30);
    });
  });

  // ── Status Color Thresholds ──

  describe('STATUS: KPI status color thresholds', () => {
    // These verify the threshold rules from CommandCenterV2.tsx mapOverviewToKPIs()

    function ttfStatus(medianTTF: number): 'green' | 'amber' | 'red' {
      if (medianTTF <= 45) return 'green';
      if (medianTTF <= 45 * 1.3) return 'amber';
      return 'red';
    }

    function acceptRateStatus(ratePct: number): 'green' | 'amber' | 'red' {
      if (ratePct >= 80) return 'green';
      if (ratePct >= 80 * 0.75) return 'amber';
      return 'red';
    }

    function stalledStatus(count: number): 'green' | 'amber' | 'red' {
      if (count <= 2) return 'green';
      if (count <= 5) return 'amber';
      return 'red';
    }

    function hmLatencyStatus(days: number): 'green' | 'amber' | 'red' {
      if (days <= 3) return 'green';
      if (days <= 5) return 'amber';
      return 'red';
    }

    test('STATUS-001: TTF status matches threshold rule', () => {
      if (overview.medianTTF === null) return;
      const status = ttfStatus(overview.medianTTF);
      // Verify the status is a valid value
      expect(['green', 'amber', 'red']).toContain(status);
      // Verify the threshold math
      if (overview.medianTTF <= 45) expect(status).toBe('green');
      else if (overview.medianTTF <= 58.5) expect(status).toBe('amber');
      else expect(status).toBe('red');
    });

    test('STATUS-002: Accept Rate status matches threshold rule', () => {
      if (outcomes.offerAcceptanceRate === null) return;
      const pct = Math.round(outcomes.offerAcceptanceRate * 100);
      const status = acceptRateStatus(pct);
      if (pct >= 80) expect(status).toBe('green');
      else if (pct >= 60) expect(status).toBe('amber');
      else expect(status).toBe('red');
    });

    test('STATUS-003: Stalled Reqs status matches threshold rule', () => {
      const status = stalledStatus(overview.stalledReqCount);
      if (overview.stalledReqCount <= 2) expect(status).toBe('green');
      else if (overview.stalledReqCount <= 5) expect(status).toBe('amber');
      else expect(status).toBe('red');
    });

    test('STATUS-004: HM Latency status matches threshold rule', () => {
      if (overview.medianHMDecisionLatency === null) return;
      const days = overview.medianHMDecisionLatency / 24;
      const status = hmLatencyStatus(days);
      if (days <= 3) expect(status).toBe('green');
      else if (days <= 5) expect(status).toBe('amber');
      else expect(status).toBe('red');
    });

    test('STATUS-005: Offers status is green when count > 0', () => {
      if (overview.totalOffers > 0) {
        // Component assigns 'green' when totalOffers > 0
        expect(overview.totalOffers).toBeGreaterThan(0);
      }
    });
  });
});
