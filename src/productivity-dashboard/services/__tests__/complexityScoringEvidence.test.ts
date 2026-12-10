/**
 * The evidence attached to each hiring manager must BE the input to their
 * latency medians — not a re-derivation that can drift from the number the UI
 * prints. These tests pin that identity, and pin the window the rows come from.
 */

import { calculateHMFrictionMetrics } from '../complexityScoring';
import { Requisition, Event, User, EventType, CanonicalStage } from '../../types';
import type { MetricFilters } from '../../types/metrics';
import { DEFAULT_CONFIG } from '../../types/config';

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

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

let seq = 0;
function makeEvent(
  candidateId: string,
  reqId: string,
  type: EventType,
  at: Date,
  toStage?: string | null
): Event {
  return {
    event_id: `evt-${++seq}`,
    candidate_id: candidateId,
    req_id: reqId,
    event_type: type,
    from_stage: null,
    to_stage: toStage ?? null,
    actor_user_id: null,
    event_at: at,
    metadata_json: null,
  } as unknown as Event;
}

const users: User[] = [];
const noFilter = {} as MetricFilters;

describe('HM friction evidence', () => {
  beforeEach(() => { seq = 0; });

  it('feedback evidence hours reproduce feedbackLatencyMedian exactly', () => {
    const reqs = [makeReq('r1', 'hm-tilda')];
    const events: Event[] = [];
    // Three interview → scorecard pairs: 12h, 48h, 96h → median 48h
    const waits = [12, 48, 96];
    waits.forEach((h, i) => {
      const start = new Date(`2025-02-0${i + 1}T09:00:00Z`);
      events.push(makeEvent(`c${i}`, 'r1', EventType.INTERVIEW_COMPLETED, start, 'ONSITE'));
      events.push(makeEvent(`c${i}`, 'r1', EventType.FEEDBACK_SUBMITTED, new Date(start.getTime() + h * 3_600_000), null));
    });

    const [hm] = calculateHMFrictionMetrics(reqs, events, users, noFilter, DEFAULT_CONFIG);

    expect(hm.evidence.feedbackWaits).toHaveLength(3);
    expect(median(hm.evidence.feedbackWaits.map(w => w.hours))).toBe(hm.feedbackLatencyMedian);
    expect(hm.feedbackLatencyMedian).toBe(48);
    expect(hm.evidence.feedbackWaits.length).toBe(hm.feedbackSampleSize);
    // Each row carries the stage the candidate stood in when the wait started.
    expect(hm.evidence.feedbackWaits.every(w => w.stage === CanonicalStage.ONSITE)).toBe(true);
    expect(hm.evidence.feedbackWaits.every(w => w.endedAt !== null)).toBe(true);
  });

  it('decision evidence hours reproduce decisionLatencyMedian exactly', () => {
    const reqs = [makeReq('r1', 'hm-tilda')];
    const events: Event[] = [];
    const waits = [24, 120];  // median 72
    waits.forEach((h, i) => {
      const start = new Date(`2025-03-0${i + 1}T09:00:00Z`);
      events.push(makeEvent(`d${i}`, 'r1', EventType.INTERVIEW_COMPLETED, start, 'FINAL'));
      events.push(makeEvent(`d${i}`, 'r1', EventType.OFFER_EXTENDED, new Date(start.getTime() + h * 3_600_000), null));
    });

    const [hm] = calculateHMFrictionMetrics(reqs, events, users, noFilter, DEFAULT_CONFIG);

    expect(hm.evidence.decisionWaits).toHaveLength(2);
    expect(median(hm.evidence.decisionWaits.map(w => w.hours))).toBe(hm.decisionLatencyMedian);
    expect(hm.decisionLatencyMedian).toBe(72);
    expect(hm.evidence.decisionWaits.length).toBe(hm.decisionSampleSize);
    expect(hm.evidence.decisionWaits.every(w => w.kind === 'decision')).toBe(true);
  });

  it('surfaces the candidates still waiting, with endedAt null', () => {
    const reqs = [makeReq('r1', 'hm-tilda')];
    // Interviewed 30 days ago; no scorecard, no decision.
    const start = new Date(Date.now() - 30 * 86_400_000);
    const events: Event[] = [
      makeEvent('stuck-1', 'r1', EventType.INTERVIEW_COMPLETED, start, 'ONSITE'),
    ];

    const [hm] = calculateHMFrictionMetrics(reqs, events, users, noFilter, DEFAULT_CONFIG);

    expect(hm.evidence.openDecisions).toHaveLength(1);
    expect(hm.evidence.openDecisions[0].candidateId).toBe('stuck-1');
    expect(hm.evidence.openDecisions[0].endedAt).toBeNull();
    expect(hm.evidence.openDecisions[0].hours).toBeGreaterThan(29 * 24);
    expect(hm.openDecisions.count).toBe(hm.evidence.openDecisions.length);

    expect(hm.evidence.missingFeedback).toHaveLength(1);
    expect(hm.evidence.missingFeedback[0].endedAt).toBeNull();
    expect(hm.missingFeedback.count).toBe(hm.evidence.missingFeedback.length);

    // Neither is in the medians — there is nothing to measure yet.
    expect(hm.evidence.feedbackWaits).toHaveLength(0);
    expect(hm.evidence.decisionWaits).toHaveLength(0);
  });

  it('keeps evidence inside the filter window', () => {
    const reqs = [makeReq('r1', 'hm-tilda')];
    const inWindow = new Date('2025-06-10T09:00:00Z');
    const outOfWindow = new Date('2024-01-10T09:00:00Z');
    const events: Event[] = [
      makeEvent('in', 'r1', EventType.INTERVIEW_COMPLETED, inWindow, 'ONSITE'),
      makeEvent('in', 'r1', EventType.FEEDBACK_SUBMITTED, new Date(inWindow.getTime() + 24 * 3_600_000), null),
      makeEvent('out', 'r1', EventType.INTERVIEW_COMPLETED, outOfWindow, 'ONSITE'),
      makeEvent('out', 'r1', EventType.FEEDBACK_SUBMITTED, new Date(outOfWindow.getTime() + 500 * 3_600_000), null),
    ];

    const filter = {
      dateRange: { startDate: new Date('2025-06-01T00:00:00Z'), endDate: new Date('2025-06-30T00:00:00Z') },
    } as MetricFilters;

    const [hm] = calculateHMFrictionMetrics(reqs, events, users, filter, DEFAULT_CONFIG);

    expect(hm.evidence.feedbackWaits.map(w => w.candidateId)).toEqual(['in']);
    expect(hm.feedbackLatencyMedian).toBe(24);
  });

  it('does not count a withdrawal as a decision', () => {
    const reqs = [makeReq('r1', 'hm-tilda')];
    const start = new Date(Date.now() - 20 * 86_400_000);
    const events: Event[] = [
      makeEvent('w1', 'r1', EventType.INTERVIEW_COMPLETED, start, 'ONSITE'),
      makeEvent('w1', 'r1', EventType.CANDIDATE_WITHDREW, new Date(start.getTime() + 48 * 3_600_000), null),
    ];

    const [hm] = calculateHMFrictionMetrics(reqs, events, users, noFilter, DEFAULT_CONFIG);

    expect(hm.evidence.decisionWaits).toHaveLength(0);
    expect(hm.evidence.openDecisions).toHaveLength(0);
    expect(hm.decisionLatencyMedian).toBeNull();
  });
});

describe('HM friction skips steps marked "Not an interview"', () => {
  beforeEach(() => { seq = 0; });

  const decided = '2026-11-01T00:00:00Z';
  const ignoreLunch = { ...DEFAULT_CONFIG, interviewSteps: { 'candidate lunch': { milestone: 'ignore' as const, decidedAt: decided } } };
  const named = (candidateId: string, type: EventType, at: Date, kit: string, toStage?: string | null): Event =>
    ({ ...makeEvent(candidateId, 'r1', type, at, toStage), metadata_json: JSON.stringify({ interview_name: kit }) } as Event);
  const daysAgo = (d: number) => new Date(Date.now() - d * 86_400_000);
  const plus = (at: Date, h: number) => new Date(at.getTime() + h * 3_600_000);

  function rows(): Event[] {
    const lunch = daysAgo(30);
    const tour = daysAgo(25);
    return [
      // An ignored step with its own card, and one with none.
      named('l1', EventType.INTERVIEW_COMPLETED, lunch, 'Candidate Lunch', 'ONSITE'),
      named('l1', EventType.FEEDBACK_SUBMITTED, plus(lunch, 2), 'Candidate Lunch'),
      named('l2', EventType.INTERVIEW_COMPLETED, lunch, 'Candidate Lunch', 'ONSITE'),
      // A step nobody mapped: still an interview, measured and owed.
      named('t1', EventType.INTERVIEW_COMPLETED, tour, 'Tour', 'ONSITE'),
      named('t1', EventType.FEEDBACK_SUBMITTED, plus(tour, 10), 'Tour'),
      named('t2', EventType.INTERVIEW_COMPLETED, tour, 'Tour', 'ONSITE'),
    ];
  }

  it('drops an ignored step from feedback waits and missing scorecards', () => {
    const reqs = [makeReq('r1', 'hm-tilda')];
    const [before] = calculateHMFrictionMetrics(reqs, rows(), users, noFilter, DEFAULT_CONFIG);
    expect(before.evidence.feedbackWaits.map(w => w.candidateId).sort()).toEqual(['l1', 't1']);
    expect(before.evidence.missingFeedback.map(w => w.candidateId).sort()).toEqual(['l2', 't2']);

    const [hm] = calculateHMFrictionMetrics(reqs, rows(), users, noFilter, ignoreLunch);
    expect(hm.evidence.feedbackWaits.map(w => w.candidateId)).toEqual(['t1']);
    expect(hm.feedbackLatencyMedian).toBe(10);
    expect(hm.evidence.missingFeedback.map(w => w.candidateId)).toEqual(['t2']);
    expect(hm.missingFeedback.count).toBe(1);
  });

  it("an ignored step's card does not answer a real interview", () => {
    const reqs = [makeReq('r1', 'hm-tilda')];
    const onsite = daysAgo(30);
    const events = [
      makeEvent('m1', 'r1', EventType.INTERVIEW_COMPLETED, onsite, 'ONSITE'),
      named('m1', EventType.FEEDBACK_SUBMITTED, plus(onsite, 3), 'Candidate Lunch'),
    ];
    const [before] = calculateHMFrictionMetrics(reqs, events, users, noFilter, DEFAULT_CONFIG);
    expect(before.evidence.feedbackWaits.map(w => w.candidateId)).toEqual(['m1']);

    const [hm] = calculateHMFrictionMetrics(reqs, events, users, noFilter, ignoreLunch);
    expect(hm.evidence.feedbackWaits).toHaveLength(0);
    expect(hm.evidence.missingFeedback.map(w => w.candidateId)).toEqual(['m1']);
  });

  it('drops a hosted step (no scorecard expected) as it drops an ignored one', () => {
    const reqs = [makeReq('r1', 'hm-tilda')];
    const hostLunch = { ...DEFAULT_CONFIG, interviewSteps: { 'candidate lunch': { milestone: 'ONSITE' as const, scorecard: false as const, decidedAt: decided } } };
    const [hm] = calculateHMFrictionMetrics(reqs, rows(), users, noFilter, hostLunch);
    expect(hm.evidence.feedbackWaits.map(w => w.candidateId)).toEqual(['t1']);
    expect(hm.feedbackLatencyMedian).toBe(10);
    expect(hm.evidence.missingFeedback.map(w => w.candidateId)).toEqual(['t2']);
    expect(hm.missingFeedback.count).toBe(1);

    // A hosted step's card answers no real interview.
    const onsite = daysAgo(30);
    const events = [
      makeEvent('m1', 'r1', EventType.INTERVIEW_COMPLETED, onsite, 'ONSITE'),
      named('m1', EventType.FEEDBACK_SUBMITTED, plus(onsite, 3), 'Candidate Lunch'),
    ];
    const [real] = calculateHMFrictionMetrics(reqs, events, users, noFilter, hostLunch);
    expect(real.evidence.feedbackWaits).toHaveLength(0);
    expect(real.evidence.missingFeedback.map(w => w.candidateId)).toEqual(['m1']);
  });

  it('an empty mapping gives the same result as none', () => {
    const reqs = [makeReq('r1', 'hm-tilda')];
    const events = rows();
    // Waits run to now: hold the clock so both runs read the same moment.
    jest.useFakeTimers().setSystemTime(Date.now());
    try {
      const none = calculateHMFrictionMetrics(reqs, events, users, noFilter, { ...DEFAULT_CONFIG, interviewSteps: undefined });
      const empty = calculateHMFrictionMetrics(reqs, events, users, noFilter, { ...DEFAULT_CONFIG, interviewSteps: {} });
      expect(empty).toEqual(none);
    } finally {
      jest.useRealTimers();
    }
  });
});
