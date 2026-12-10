/**
 * Performance regression tests
 *
 * Feeds large fixture data (500 reqs, 5000 candidates, 10000 events)
 * through the expensive service functions used by useCommandCenterData.
 * Asserts each completes under a budget to catch accidental O(n^2) regressions.
 *
 * These tests import services directly (NOT through the barrel)
 * to avoid the import.meta.url issue in forecastingService.
 */

import {
  Requisition,
  Candidate,
  Event,
  User,
  RequisitionStatus,
  CandidateDisposition,
  CandidateSource,
  EventType,
  CanonicalStage,
  Function as ReqFunction,
  LocationType,
  LocationRegion,
  HeadcountType,
  UserRole,
} from '../../types/entities';
import { DEFAULT_HYGIENE_SETTINGS } from '../../types/dataHygieneTypes';
import { assessAllReqHealth } from '../reqHealthService';
import { analyzeWorkload, DEFAULT_WORKLOAD_CONFIG } from '../lifecycleWorkloadService';
import { calculateWeeklyTrends, buildEventIndex } from '../metricsEngine';
import { subDays } from 'date-fns';

// ── Fixture generators ───────────────────────────────────────────

const RECRUITER_COUNT = 50;
const HM_COUNT = 80;
const REQ_COUNT = 500;
const CANDIDATE_COUNT = 5000;
const EVENT_COUNT = 10000;

function generateUsers(): User[] {
  const users: User[] = [];
  for (let i = 0; i < RECRUITER_COUNT; i++) {
    users.push({
      user_id: `rec-${i}`,
      name: `Recruiter ${i}`,
      role: UserRole.Recruiter,
      team: `Team ${i % 5}`,
      manager_user_id: null,
      email: `rec${i}@example.com`,
    });
  }
  for (let i = 0; i < HM_COUNT; i++) {
    users.push({
      user_id: `hm-${i}`,
      name: `Hiring Manager ${i}`,
      role: UserRole.HiringManager,
      team: `Team ${i % 5}`,
      manager_user_id: null,
      email: `hm${i}@example.com`,
    });
  }
  return users;
}

function generateRequisitions(): Requisition[] {
  const reqs: Requisition[] = [];
  const now = new Date();
  const statuses = [RequisitionStatus.Open, RequisitionStatus.Open, RequisitionStatus.Closed];
  const functions = [ReqFunction.Engineering, ReqFunction.Product, ReqFunction.Sales];

  for (let i = 0; i < REQ_COUNT; i++) {
    const daysAgo = 10 + (i % 150);
    const opened = new Date(now.getTime() - daysAgo * 86400000);
    const closed = statuses[i % 3] === RequisitionStatus.Closed
      ? new Date(now.getTime() - (daysAgo - 5) * 86400000)
      : null;

    reqs.push({
      req_id: `REQ-${i}`,
      req_title: `Role ${i}`,
      function: functions[i % 3],
      job_family: `JF-${i % 10}`,
      level: `IC${(i % 5) + 1}`,
      location_type: LocationType.Remote,
      location_region: LocationRegion.AMER,
      location_city: null,
      comp_band_min: null,
      comp_band_max: null,
      opened_at: opened,
      closed_at: closed,
      status: statuses[i % 3],
      hiring_manager_id: `hm-${i % HM_COUNT}`,
      recruiter_id: `rec-${i % RECRUITER_COUNT}`,
      business_unit: null,
      headcount_type: HeadcountType.New,
      priority: null,
      candidate_slate_required: false,
      search_firm_used: false,
    });
  }
  return reqs;
}

function generateCandidates(): Candidate[] {
  const candidates: Candidate[] = [];
  const now = new Date();
  const stages = [CanonicalStage.APPLIED, CanonicalStage.SCREEN, CanonicalStage.HM_SCREEN, CanonicalStage.ONSITE, CanonicalStage.OFFER];
  const dispositions = [CandidateDisposition.Active, CandidateDisposition.Active, CandidateDisposition.Rejected, CandidateDisposition.Hired];
  const sources = [CandidateSource.Referral, CandidateSource.Inbound, CandidateSource.Sourced, CandidateSource.Agency];

  for (let i = 0; i < CANDIDATE_COUNT; i++) {
    const daysAgo = 5 + (i % 90);
    const appliedAt = new Date(now.getTime() - daysAgo * 86400000);
    const disposition = dispositions[i % 4];
    const hiredAt = disposition === CandidateDisposition.Hired
      ? new Date(now.getTime() - (daysAgo - 3) * 86400000)
      : null;
    const offerAt = disposition === CandidateDisposition.Hired || (i % 10 === 0)
      ? new Date(now.getTime() - (daysAgo - 2) * 86400000)
      : null;

    candidates.push({
      candidate_id: `CAN-${i}`,
      name: `Candidate ${i}`,
      req_id: `REQ-${i % REQ_COUNT}`,
      source: sources[i % 4],
      applied_at: appliedAt,
      first_contacted_at: new Date(appliedAt.getTime() + 86400000),
      current_stage: stages[i % 5],
      current_stage_entered_at: new Date(now.getTime() - (daysAgo - 1) * 86400000),
      disposition,
      hired_at: hiredAt,
      offer_extended_at: offerAt,
      offer_accepted_at: hiredAt,
    });
  }
  return candidates;
}

function generateEvents(): Event[] {
  const events: Event[] = [];
  const now = new Date();
  const types = [EventType.STAGE_CHANGE, EventType.FEEDBACK_SUBMITTED, EventType.INTERVIEW_COMPLETED];
  const stages = [CanonicalStage.APPLIED, CanonicalStage.SCREEN, CanonicalStage.HM_SCREEN, CanonicalStage.ONSITE];

  for (let i = 0; i < EVENT_COUNT; i++) {
    const daysAgo = 1 + (i % 60);
    events.push({
      event_id: `EVT-${i}`,
      candidate_id: `CAN-${i % CANDIDATE_COUNT}`,
      req_id: `REQ-${i % REQ_COUNT}`,
      event_type: types[i % 3],
      from_stage: stages[i % 4],
      to_stage: stages[(i + 1) % 4],
      actor_user_id: i % 2 === 0 ? `rec-${i % RECRUITER_COUNT}` : `hm-${i % HM_COUNT}`,
      event_at: new Date(now.getTime() - daysAgo * 86400000),
      metadata_json: null,
    });
  }
  return events;
}

// ── Tests ────────────────────────────────────────────────────────

describe('Performance regression: large dataset', () => {
  // Generate fixtures once for all tests
  const users = generateUsers();
  const reqs = generateRequisitions();
  const candidates = generateCandidates();
  const events = generateEvents();

  it(`generates ${REQ_COUNT} reqs, ${CANDIDATE_COUNT} candidates, ${EVENT_COUNT} events correctly`, () => {
    expect(reqs).toHaveLength(REQ_COUNT);
    expect(candidates).toHaveLength(CANDIDATE_COUNT);
    expect(events).toHaveLength(EVENT_COUNT);
    expect(users).toHaveLength(RECRUITER_COUNT + HM_COUNT);
  });

  it('assessAllReqHealth completes under 500ms', () => {
    const start = performance.now();
    const result = assessAllReqHealth(reqs, candidates, events, DEFAULT_HYGIENE_SETTINGS);
    const elapsed = performance.now() - start;

    expect(result).toHaveLength(REQ_COUNT);
    expect(elapsed).toBeLessThan(500);
  });

  it('analyzeWorkload completes under 500ms', () => {
    const hmMetrics = new Map<string, { avgFeedbackHours: number; rejectionRate: number }>();
    for (let i = 0; i < HM_COUNT; i++) {
      hmMetrics.set(`hm-${i}`, { avgFeedbackHours: 48, rejectionRate: 0.1 });
    }

    const start = performance.now();
    const result = analyzeWorkload(reqs, candidates, users, hmMetrics, DEFAULT_WORKLOAD_CONFIG);
    const elapsed = performance.now() - start;

    expect(result).toBeDefined();
    expect(elapsed).toBeLessThan(500);
  });

  it('candidate filtering by req set is O(n)', () => {
    const reqIds = new Set(reqs.filter(r => r.status === RequisitionStatus.Open).map(r => r.req_id));

    const start = performance.now();
    const filtered = candidates.filter(c => reqIds.has(c.req_id));
    const elapsed = performance.now() - start;

    expect(filtered.length).toBeGreaterThan(0);
    expect(elapsed).toBeLessThan(50);
  });

  it('active candidate count scan is O(n)', () => {
    const start = performance.now();
    const count = candidates.filter(c =>
      !c.hired_at &&
      c.disposition !== CandidateDisposition.Rejected &&
      c.disposition !== CandidateDisposition.Withdrawn
    ).length;
    const elapsed = performance.now() - start;

    expect(count).toBeGreaterThan(0);
    expect(elapsed).toBeLessThan(50);
  });
});

// ── Large-scale regression (50K candidates, 100K events) ─────────
// Tests the specific functions that caused "Page Unresponsive" at scale.
// Before optimization: calculateWeeklyTrends took 4,400ms.
// After optimization (pre-bucketing): must stay under 500ms.

describe('Performance regression: 50K-scale bottleneck functions', () => {
  const LARGE_REQ_COUNT = 500;
  const LARGE_CANDIDATE_COUNT = 50_000;
  const LARGE_EVENT_COUNT = 100_000;

  const now = new Date();
  const stages = [CanonicalStage.APPLIED, CanonicalStage.SCREEN, CanonicalStage.HM_SCREEN, CanonicalStage.ONSITE, CanonicalStage.OFFER];
  const eventTypes = [EventType.STAGE_CHANGE, EventType.OUTREACH_SENT, EventType.SCREEN_COMPLETED, EventType.INTERVIEW_COMPLETED, EventType.FEEDBACK_SUBMITTED];

  // Generate large fixtures (once)
  const largeReqs: Requisition[] = [];
  for (let i = 0; i < LARGE_REQ_COUNT; i++) {
    const daysAgo = 10 + (i % 150);
    largeReqs.push({
      req_id: `REQ-${i}`,
      req_title: `Role ${i}`,
      function: ReqFunction.Engineering,
      job_family: `JF-${i % 10}`,
      level: `IC${(i % 5) + 1}`,
      location_type: LocationType.Remote,
      location_region: LocationRegion.AMER,
      location_city: null,
      comp_band_min: null,
      comp_band_max: null,
      opened_at: new Date(now.getTime() - daysAgo * 86400000),
      closed_at: null,
      status: RequisitionStatus.Open,
      hiring_manager_id: `hm-${i % 50}`,
      recruiter_id: `rec-${i % 30}`,
      business_unit: null,
      headcount_type: HeadcountType.New,
      priority: null,
      candidate_slate_required: false,
      search_firm_used: false,
    });
  }

  const largeCandidates: Candidate[] = [];
  for (let i = 0; i < LARGE_CANDIDATE_COUNT; i++) {
    const daysAgo = 5 + (i % 90);
    const appliedAt = new Date(now.getTime() - daysAgo * 86400000);
    const isHired = i % 20 === 0;
    const hasOffer = isHired || i % 10 === 0;
    largeCandidates.push({
      candidate_id: `CAN-${i}`,
      name: `Candidate ${i}`,
      req_id: `REQ-${i % LARGE_REQ_COUNT}`,
      source: CandidateSource.Inbound,
      applied_at: appliedAt,
      first_contacted_at: new Date(appliedAt.getTime() + 86400000),
      current_stage: stages[i % 5],
      current_stage_entered_at: new Date(now.getTime() - (daysAgo - 1) * 86400000),
      disposition: isHired ? CandidateDisposition.Hired : CandidateDisposition.Active,
      hired_at: isHired ? new Date(now.getTime() - (daysAgo - 3) * 86400000) : null,
      offer_extended_at: hasOffer ? new Date(now.getTime() - (daysAgo - 2) * 86400000) : null,
      offer_accepted_at: isHired ? new Date(now.getTime() - (daysAgo - 3) * 86400000) : null,
    });
  }

  const largeEvents: Event[] = [];
  for (let i = 0; i < LARGE_EVENT_COUNT; i++) {
    const daysAgo = 1 + (i % 60);
    largeEvents.push({
      event_id: `EVT-${i}`,
      candidate_id: `CAN-${i % LARGE_CANDIDATE_COUNT}`,
      req_id: `REQ-${i % LARGE_REQ_COUNT}`,
      event_type: eventTypes[i % 5],
      from_stage: stages[i % 5],
      to_stage: stages[(i + 1) % 5],
      actor_user_id: `rec-${i % 30}`,
      event_at: new Date(now.getTime() - daysAgo * 86400000),
      metadata_json: null,
    });
  }

  const largeFilter = {
    dateRange: { startDate: subDays(now, 90), endDate: now },
    useWeighted: false,
    normalizeByLoad: false,
  };

  it('buildEventIndex completes under 200ms for 100K events', () => {
    const start = performance.now();
    const index = buildEventIndex(largeEvents);
    const elapsed = performance.now() - start;

    expect(index.byCandidateId.size).toBeGreaterThan(0);
    expect(index.byReqId.size).toBeGreaterThan(0);
    console.log(`buildEventIndex(100K): ${elapsed.toFixed(1)}ms`);
    expect(elapsed).toBeLessThan(200);
  });

  it('calculateWeeklyTrends completes under 500ms for 50K candidates + 100K events', () => {
    const eventIndex = buildEventIndex(largeEvents);

    const start = performance.now();
    const trends = calculateWeeklyTrends(
      largeCandidates, largeEvents, largeReqs, largeFilter, undefined, eventIndex
    );
    const elapsed = performance.now() - start;

    expect(trends.length).toBeGreaterThan(0);
    console.log(`calculateWeeklyTrends(50K cands, 100K events): ${elapsed.toFixed(1)}ms`);
    // Before optimization: 4,400ms. After pre-bucketing: <500ms.
    expect(elapsed).toBeLessThan(500);
  });
});
