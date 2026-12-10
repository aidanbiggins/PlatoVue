/**
 * Regression test: the hmWeight recalculation pass must preserve real stage times.
 *
 * Bug: the second calculateTimeComposition call passed stageTimesOverride=undefined,
 * which replaced real stage durations with hash-estimated fabrications.
 *
 * This test verifies that when real STAGE_CHANGE events exist, the final
 * composition.stageBreakdown reflects measured medians, not fabricated estimates.
 */

import {
  calculateHMFrictionMetrics,
  calculateTimeComposition,
  completedWaitMedians,
  cycleHoursFromComposition,
  STAGE_TIME_LIMIT_HOURS,
} from '../complexityScoring';
import { Requisition, Event, EventType } from '../../types';
import { DEFAULT_CONFIG } from '../../types/config';

// ---- Helpers ----

function makeReq(id: string, hmId: string): Requisition {
  return {
    req_id: id,
    req_title: `Req ${id}`,
    recruiter_id: 'rec-1',
    hiring_manager_id: hmId,
    status: 'Open',
    level: 'L4',
    function: 'Engineering',
    job_family: 'Software',
    business_unit: 'Product',
    location_region: 'US',
    location_type: 'Remote',
    opened_at: new Date('2025-01-01'),
    closed_at: null,
  } as Requisition;
}

let eventSeq = 0;
function makeEvent(
  candidateId: string,
  reqId: string,
  type: EventType,
  at: Date,
  fromStage?: string | null,
  toStage?: string | null
): Event {
  return {
    event_id: `evt-${++eventSeq}`,
    candidate_id: candidateId,
    req_id: reqId,
    event_type: type,
    from_stage: fromStage ?? null,
    to_stage: toStage ?? null,
    actor_user_id: null,
    event_at: at,
    metadata_json: null,
  } as Event;
}

describe('complexityScoring — stage preservation across hmWeight recalc', () => {
  beforeEach(() => { eventSeq = 0; });

  it('uses real stage durations in composition, not hash-estimated fallbacks', () => {
    const hmId = 'hm-alice';
    const reqs = [makeReq('r1', hmId)];

    // Build a candidate pipeline with known stage durations:
    // APPLIED (48h) → SCREEN (24h) → HM_SCREEN (36h) → ONSITE (12h) → done
    // Plus interview + feedback + decision events for latency metrics
    const events: Event[] = [
      // Stage changes with known durations — use canonical stage names
      makeEvent('c1', 'r1', EventType.STAGE_CHANGE, new Date('2025-01-10T00:00:00Z'), null, 'APPLIED'),
      makeEvent('c1', 'r1', EventType.STAGE_CHANGE, new Date('2025-01-12T00:00:00Z'), 'APPLIED', 'SCREEN'),      // 48h in APPLIED
      makeEvent('c1', 'r1', EventType.STAGE_CHANGE, new Date('2025-01-13T00:00:00Z'), 'SCREEN', 'HM_SCREEN'),    // 24h in SCREEN
      makeEvent('c1', 'r1', EventType.STAGE_CHANGE, new Date('2025-01-14T12:00:00Z'), 'HM_SCREEN', 'ONSITE'),    // 36h in HM_SCREEN
      makeEvent('c1', 'r1', EventType.STAGE_CHANGE, new Date('2025-01-15T00:00:00Z'), 'ONSITE', 'OFFER'),        // 12h in ONSITE

      // Interview + feedback for feedback latency
      makeEvent('c1', 'r1', EventType.INTERVIEW_COMPLETED, new Date('2025-01-14T14:00:00Z'), null, null),
      makeEvent('c1', 'r1', EventType.FEEDBACK_SUBMITTED, new Date('2025-01-14T20:00:00Z'), null, null),        // 6h feedback

      // Decision event for decision latency
      makeEvent('c1', 'r1', EventType.OFFER_EXTENDED, new Date('2025-01-15T02:00:00Z'), null, null),            // 12h from interview to offer
    ];

    const results = calculateHMFrictionMetrics(reqs, events, [], {} as any, DEFAULT_CONFIG);
    expect(results).toHaveLength(1);

    const hm = results[0];
    const sb = hm.composition.stageBreakdown;

    // Real stage durations should be preserved, not fabricated
    expect(sb.sourcingHours).toBe(48);    // Applied → Screen = 48h
    expect(sb.screeningHours).toBe(24);   // Screen → HM Screen = 24h
    expect(sb.hmReviewHours).toBe(36);    // HM Screen → Onsite = 36h
    expect(sb.interviewHours).toBe(12);   // Onsite → Offer = 12h

    // Feedback and decision latencies should also be real
    expect(sb.feedbackHours).toBe(6);
    expect(sb.decisionHours).toBe(12);

    // Total should be the sum of real measurements
    const total = sb.sourcingHours + sb.screeningHours + sb.hmReviewHours +
      sb.interviewHours + sb.feedbackHours + sb.decisionHours;
    expect(total).toBe(138); // 48+24+36+12+6+12

    // Time tax should use real total, not fabricated baseline
    expect(hm.composition.timeTaxPercent).toBe(Math.round((6 + 12) / 138 * 100)); // 13%
  });

  it('invents nothing when no stage events exist — active stages and time tax stay null', () => {
    const hmId = 'hm-bob';
    const reqs = [makeReq('r1', hmId)];

    // Only interview/feedback events, no stage entries at all
    const events: Event[] = [
      makeEvent('c1', 'r1', EventType.INTERVIEW_COMPLETED, new Date('2025-01-14T14:00:00Z'), null, null),
      makeEvent('c1', 'r1', EventType.FEEDBACK_SUBMITTED, new Date('2025-01-15T02:00:00Z'), null, null),   // 12h
      makeEvent('c1', 'r1', EventType.OFFER_EXTENDED, new Date('2025-01-16T14:00:00Z'), null, null),       // 48h
    ];

    const results = calculateHMFrictionMetrics(reqs, events, [], {} as any, DEFAULT_CONFIG);
    const hm = results[0];
    const sb = hm.composition.stageBreakdown;

    // The two waits are real measurements and stay.
    expect(sb.feedbackHours).toBe(12);
    expect(sb.decisionHours).toBe(48);
    expect(hm.composition.totalLatencyHours).toBe(60);

    // The active stages were never measured: null, not a hash-derived estimate.
    expect(sb.sourcingHours).toBeNull();
    expect(sb.screeningHours).toBeNull();
    expect(sb.hmReviewHours).toBeNull();
    expect(sb.interviewHours).toBeNull();
    expect(hm.composition.activeTimeHours).toBeNull();

    // No cycle → no denominator → no time tax. Never 0%, never a hashed 23%.
    expect(hm.composition.timeTaxPercent).toBeNull();
  });

  it('gives two HMs with identical (absent) stage data identical compositions', () => {
    // The old code hashed the HM id so every manager got a different invented
    // cycle; two managers with the same real data must read the same.
    const reqs = [makeReq('r1', 'hm-tilda'), makeReq('r2', 'hm-quinn')];
    const events: Event[] = [];
    for (const [cand, req] of [['c1', 'r1'], ['c2', 'r2']] as const) {
      events.push(makeEvent(cand, req, EventType.INTERVIEW_COMPLETED, new Date('2025-01-14T14:00:00Z'), null, null));
      events.push(makeEvent(cand, req, EventType.FEEDBACK_SUBMITTED, new Date('2025-01-15T02:00:00Z'), null, null));
      events.push(makeEvent(cand, req, EventType.OFFER_EXTENDED, new Date('2025-01-16T14:00:00Z'), null, null));
    }

    const results = calculateHMFrictionMetrics(reqs, events, [], {} as any, DEFAULT_CONFIG);
    expect(results).toHaveLength(2);
    expect(results[0].composition).toEqual(results[1].composition);
  });

  it('loopCount counts unique candidates, not events', () => {
    const hmId = 'hm-carol';
    const reqs = [makeReq('r1', hmId)];

    // Same candidate with 3 interview events = 1 candidate interviewed
    const events: Event[] = [
      makeEvent('c1', 'r1', EventType.INTERVIEW_COMPLETED, new Date('2025-01-10T10:00:00Z'), null, null),
      makeEvent('c1', 'r1', EventType.INTERVIEW_COMPLETED, new Date('2025-01-11T10:00:00Z'), null, null),
      makeEvent('c1', 'r1', EventType.INTERVIEW_COMPLETED, new Date('2025-01-12T10:00:00Z'), null, null),
    ];

    const results = calculateHMFrictionMetrics(reqs, events, [], {} as any, DEFAULT_CONFIG);
    expect(results[0].loopCount).toBe(1);
  });
});

describe('complexityScoring — an unmeasured wait stays null', () => {
  // An unmeasured median used to enter as 0: "Decision wait 0h", a "total"
  // that was one wait, and a time tax built on half its numerator.
  it('keeps a missing feedback wait null in every field, and builds no time tax from the other', () => {
    const c = calculateTimeComposition(null, 960, { sourcingHours: 100 });
    expect(c.stageBreakdown.feedbackHours).toBeNull();
    expect(c.feedbackLatencyHours).toBeNull();
    expect(c.stageBreakdown.decisionHours).toBe(960);
    expect(c.decisionLatencyHours).toBe(960);
    expect(c.totalLatencyHours).toBeNull();
    expect(c.activeTimeHours).toBe(100);
    expect(cycleHoursFromComposition(c)).toBeNull();
    expect(c.timeTaxPercent).toBeNull();
  });

  it('has no total and no time tax when neither wait was measured', () => {
    const c = calculateTimeComposition(null, null, { sourcingHours: 100 });
    expect(c.totalLatencyHours).toBeNull();
    expect(c.timeTaxPercent).toBeNull();
  });

  it('keeps a measured zero as zero', () => {
    const c = calculateTimeComposition(0, 24, { sourcingHours: 96 });
    expect(c.stageBreakdown.feedbackHours).toBe(0);
    expect(c.totalLatencyHours).toBe(24);
    expect(c.timeTaxPercent).toBe(Math.round(24 / 120 * 100)); // 20%
  });

  it('carries the null through calculateHMFrictionMetrics for a manager with no decision on record', () => {
    const reqs = [makeReq('r1', 'hm-dana')];
    const events: Event[] = [
      makeEvent('c1', 'r1', EventType.STAGE_CHANGE, new Date('2025-01-10T00:00:00Z'), null, 'APPLIED'),
      makeEvent('c1', 'r1', EventType.STAGE_CHANGE, new Date('2025-01-12T00:00:00Z'), 'APPLIED', 'SCREEN'), // 48h
      makeEvent('c1', 'r1', EventType.INTERVIEW_COMPLETED, new Date('2025-01-14T14:00:00Z'), null, null),
      makeEvent('c1', 'r1', EventType.FEEDBACK_SUBMITTED, new Date('2025-01-15T02:00:00Z'), null, null), // 12h
    ];
    const [hm] = calculateHMFrictionMetrics(reqs, events, [], {} as any, DEFAULT_CONFIG);
    expect(hm.decisionLatencyMedian).toBeNull();
    expect(hm.composition.stageBreakdown.decisionHours).toBeNull();
    expect(hm.composition.decisionLatencyHours).toBeNull();
    expect(hm.composition.totalLatencyHours).toBeNull();
    expect(hm.composition.activeTimeHours).toBe(48);
    expect(hm.composition.timeTaxPercent).toBeNull();
  });
});

describe('complexityScoring — stage moves the cycle could not time are counted', () => {
  it('counts a 40-day stage move as past the limit, so the page does not call it missing stage dates', () => {
    const reqs = [makeReq('r1', 'hm-erin')];
    const events: Event[] = [
      makeEvent('c1', 'r1', EventType.STAGE_CHANGE, new Date('2025-01-01T00:00:00Z'), null, 'APPLIED'),
      makeEvent('c1', 'r1', EventType.STAGE_CHANGE, new Date('2025-02-10T00:00:00Z'), 'APPLIED', 'SCREEN'), // 40 days
      makeEvent('c1', 'r1', EventType.INTERVIEW_COMPLETED, new Date('2025-02-11T00:00:00Z'), null, null),
      makeEvent('c1', 'r1', EventType.FEEDBACK_SUBMITTED, new Date('2025-03-23T00:00:00Z'), null, null), // 40 days
    ];
    const [hm] = calculateHMFrictionMetrics(reqs, events, [], {} as any, DEFAULT_CONFIG);

    expect(STAGE_TIME_LIMIT_HOURS).toBe(720);
    expect(hm.stageMoves).toEqual({ timed: 0, overLimit: 1, underHour: 0 });
    expect(hm.composition.activeTimeHours).toBeNull();
    // The limit applies to stages only; the 40-day wait is still measured.
    // Whether waits should share the limit is the owner's call. Either way
    // the time tax is never built on a capped cycle.
    expect(hm.feedbackLatencyMedian).toBe(960);
    expect(hm.composition.timeTaxPercent).toBeNull();
  });

  it('counts timed moves and moves within the hour apart', () => {
    const reqs = [makeReq('r1', 'hm-finn')];
    const events: Event[] = [
      makeEvent('c1', 'r1', EventType.STAGE_CHANGE, new Date('2025-01-10T00:00:00Z'), null, 'APPLIED'),
      makeEvent('c1', 'r1', EventType.STAGE_CHANGE, new Date('2025-01-10T00:30:00Z'), 'APPLIED', 'SCREEN'), // 30 min
      makeEvent('c1', 'r1', EventType.STAGE_CHANGE, new Date('2025-01-12T00:30:00Z'), 'SCREEN', 'HM_SCREEN'), // 48h
    ];
    const [hm] = calculateHMFrictionMetrics(reqs, events, [], {} as any, DEFAULT_CONFIG);
    expect(hm.stageMoves).toEqual({ timed: 1, overLimit: 0, underHour: 1 });
    expect(hm.composition.stageBreakdown.screeningHours).toBe(48);
    expect(hm.composition.stageBreakdown.sourcingHours).toBeNull();
  });
});

describe('completedWaitMedians — the waits the drawer lists, as medians', () => {
  it('takes the median of every completed feedback and decision wait, and counts them', () => {
    const reqs = [makeReq('r1', 'hm-gia')];
    const events: Event[] = [
      makeEvent('c1', 'r1', EventType.INTERVIEW_COMPLETED, new Date('2025-01-10T00:00:00Z'), null, null),
      makeEvent('c1', 'r1', EventType.FEEDBACK_SUBMITTED, new Date('2025-01-11T00:00:00Z'), null, null), // 24h
      makeEvent('c2', 'r1', EventType.INTERVIEW_COMPLETED, new Date('2025-01-10T00:00:00Z'), null, null),
      makeEvent('c2', 'r1', EventType.FEEDBACK_SUBMITTED, new Date('2025-01-12T00:00:00Z'), null, null), // 48h
      makeEvent('c2', 'r1', EventType.REJECTION_SENT, new Date('2025-01-13T00:00:00Z'), null, null),     // 72h decision
    ];
    const [hm] = calculateHMFrictionMetrics(reqs, events, [], {} as any, DEFAULT_CONFIG);
    const medians = completedWaitMedians(hm);

    expect(medians).toEqual({
      medianHours: 48, // 24, 48 and 72 together
      feedbackMedianHours: 36, feedbackCount: 2,
      decisionMedianHours: 72, decisionCount: 1,
      count: 3,
    });
    // Not the mean of the three (48h here would also be 48h by luck): the 24h wait alone moves nothing.
    expect(completedWaitMedians({ evidence: undefined } as any).medianHours).toBeNull();
  });
});
