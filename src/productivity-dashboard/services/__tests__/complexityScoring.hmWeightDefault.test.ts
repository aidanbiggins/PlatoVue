/**
 * Each hiring manager's row says whether its `hmWeight` is the default 1.0
 * and why, on every path where the service leaves it at 1.0: too few
 * candidates interviewed, no decision wait of their own, or a median
 * decision wait across managers of zero. The UI prints the reason from this
 * field; it never re-derives the rule.
 */

import { calculateHMFrictionMetrics } from '../complexityScoring';
import { Requisition, Event, User, EventType } from '../../types';
import type { HiringManagerFriction, MetricFilters } from '../../types/metrics';
import { DEFAULT_CONFIG } from '../../types/config';

const MIN_LOOPS = DEFAULT_CONFIG.thresholds.minLoopsForHMWeight;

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
function makeEvent(candidateId: string, reqId: string, type: EventType, at: Date): Event {
  return {
    event_id: `evt-${++seq}`,
    candidate_id: candidateId,
    req_id: reqId,
    event_type: type,
    from_stage: null,
    to_stage: type === EventType.INTERVIEW_COMPLETED ? 'ONSITE' : null,
    actor_user_id: null,
    event_at: at,
    metadata_json: null,
  } as unknown as Event;
}

/**
 * `count` candidates interviewed on `reqId`; each gets an offer
 * `decisionMinutes` after the interview, or no decision when null.
 */
function loops(reqId: string, count: number, decisionMinutes: number | null): Event[] {
  const events: Event[] = [];
  for (let i = 0; i < count; i++) {
    const start = new Date(Date.UTC(2025, 1, 1 + i, 9));
    const cand = `${reqId}-c${i}`;
    events.push(makeEvent(cand, reqId, EventType.INTERVIEW_COMPLETED, start));
    if (decisionMinutes !== null) {
      events.push(makeEvent(cand, reqId, EventType.OFFER_EXTENDED, new Date(start.getTime() + decisionMinutes * 60_000)));
    }
  }
  return events;
}

const users: User[] = [];
const noFilter = {} as MetricFilters;
const byId = (rows: HiringManagerFriction[]) => new Map(rows.map(r => [r.hmId, r]));

describe('HM weight default reason', () => {
  beforeEach(() => { seq = 0; });

  it('is null for a measured weight and names the reason for each default', () => {
    const reqs = [makeReq('r-fast', 'hm-fast'), makeReq('r-slow', 'hm-slow'), makeReq('r-few', 'hm-few'), makeReq('r-none', 'hm-none')];
    const events = [
      ...loops('r-fast', MIN_LOOPS, 24 * 60),
      ...loops('r-slow', MIN_LOOPS, 96 * 60),
      ...loops('r-few', MIN_LOOPS - 1, 48 * 60),
      ...loops('r-none', MIN_LOOPS, null),
    ];

    const rows = byId(calculateHMFrictionMetrics(reqs, events, users, noFilter, DEFAULT_CONFIG));

    // Measured: enough interviews, a decision wait, a median above zero.
    expect(rows.get('hm-fast')!.hmWeightDefaultReason).toBeNull();
    expect(rows.get('hm-slow')!.hmWeightDefaultReason).toBeNull();
    expect(rows.get('hm-fast')!.hmWeight).toBeLessThan(1);
    expect(rows.get('hm-slow')!.hmWeight).toBeGreaterThan(1);

    expect(rows.get('hm-few')!.hmWeightDefaultReason).toBe('few_loops');
    expect(rows.get('hm-few')!.hmWeight).toBe(1);
    expect(rows.get('hm-none')!.hmWeightDefaultReason).toBe('no_decision_wait');
    expect(rows.get('hm-none')!.decisionLatencyMedian).toBeNull();
    expect(rows.get('hm-none')!.hmWeight).toBe(1);
  });

  it('flags every weight as a default when the median decision wait across managers is zero', () => {
    // Same-hour decisions (a date-only import can produce these): each
    // manager has a decision wait of 0 hours, so the median is 0 and the
    // service leaves every weight at 1.0 without dividing.
    const reqs = [makeReq('r-a', 'hm-a'), makeReq('r-b', 'hm-b'), makeReq('r-few', 'hm-few')];
    const events = [
      ...loops('r-a', MIN_LOOPS, 30),
      ...loops('r-b', MIN_LOOPS, 10),
      ...loops('r-few', MIN_LOOPS - 1, 20),
    ];

    const rows = byId(calculateHMFrictionMetrics(reqs, events, users, noFilter, DEFAULT_CONFIG));

    for (const id of ['hm-a', 'hm-b']) {
      const row = rows.get(id)!;
      // Qualifies on its own data, with a measured (zero) decision wait...
      expect(row.loopCount).toBeGreaterThanOrEqual(MIN_LOOPS);
      expect(row.decisionLatencyMedian).toBe(0);
      // ...but there is no median to compare against: still the default.
      expect(row.hmWeight).toBe(1);
      expect(row.hmWeightDefaultReason).toBe('zero_median');
    }
    // A manager short of interviews keeps the more specific reason.
    expect(rows.get('hm-few')!.hmWeightDefaultReason).toBe('few_loops');
  });

  it('flags every weight when no manager has a decision wait at all', () => {
    const reqs = [makeReq('r-a', 'hm-a'), makeReq('r-b', 'hm-b')];
    const events = [...loops('r-a', MIN_LOOPS, null), ...loops('r-b', MIN_LOOPS, null)];

    const rows = calculateHMFrictionMetrics(reqs, events, users, noFilter, DEFAULT_CONFIG);

    expect(rows).toHaveLength(2);
    for (const row of rows) {
      expect(row.hmWeight).toBe(1);
      expect(row.hmWeightDefaultReason).toBe('no_decision_wait');
    }
  });

  it('tells a measured 1.00x apart from a default', () => {
    // A measured weight can land on 1.0 (the manager is the median); the
    // reason is what tells it apart from a default.
    const reqs = [makeReq('r-a', 'hm-a'), makeReq('r-b', 'hm-b'), makeReq('r-c', 'hm-c')];
    const events = [
      ...loops('r-a', MIN_LOOPS, 24 * 60),
      ...loops('r-b', MIN_LOOPS, 48 * 60),
      ...loops('r-c', MIN_LOOPS, 72 * 60),
    ];

    const rows = byId(calculateHMFrictionMetrics(reqs, events, users, noFilter, DEFAULT_CONFIG));

    expect(rows.get('hm-b')!.hmWeight).toBe(1);
    expect(rows.get('hm-b')!.hmWeightDefaultReason).toBeNull();
    expect(rows.get('hm-b')!.decisionLatencyMedian).toBe(48);
  });
});
