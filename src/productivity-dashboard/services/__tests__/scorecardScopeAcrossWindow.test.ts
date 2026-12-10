/**
 * Scorecards are matched on every event of an application, whatever the date
 * range, and the range then decides which interviews are measured (final
 * verification, 2026-09-30: "Scorecard matching still runs on date-windowed
 * events in HM friction and the HM tab").
 *
 * The finding's reproduction: two ONSITE sittings of step 300 with hm-1, A on
 * Mar 30 and B on Apr 3, and one hm-1 card for 300 on Apr 4. The card fits
 * both, so neither sitting's card is known and one of them is owed. With the
 * range starting Apr 1, matching on the windowed events lost A, so the card
 * answered B: HM friction measured 23 hours and the HM tab owed nothing,
 * while time attribution (full events) said B's card is unknown.
 */
import { buildEventIndex, calculateTimeAttribution } from '../metricsEngine';
import { calculateHMFrictionMetrics } from '../complexityScoring';
import { buildHMFactTables } from '../hmFactTables';
import { calculateHMLatencyMetrics, calculatePendingActions, findPendingFeedback } from '../hmMetricsEngine';
import { DEFAULT_HM_RULES } from '../../config/hmRules';
import { req, cand, interview, card, CONFIG, MAPPING, USERS } from '../__fixtures__/productivityFixtures';
import type { Event } from '../../types/entities';
import type { MetricFilters } from '../../types/metrics';

const day = (month: number, date: number, hour = 10) => new Date(2026, month - 1, date, hour);
const RANGE: MetricFilters = {
  dateRange: { startDate: day(4, 1, 0), endDate: new Date(2026, 5, 30, 23, 59, 59, 999) },
  useWeighted: false,
  normalizeByLoad: false,
};
const AS_OF = day(9, 9, 12);

const r1 = req({ req_id: 'r1', recruiter_id: 'rec-1', opened_at: day(3, 1) });
const c1 = cand({ candidate_id: 'c1', req_id: 'r1', current_stage: 'ONSITE', applied_at: day(3, 10) });
const sittingA = interview('A', 'c1', 'r1', 'ONSITE', day(3, 30), { step: 300, interviewers: ['hm-1'] });
const sittingB = interview('B', 'c1', 'r1', 'ONSITE', day(4, 3), { step: 300, interviewers: ['hm-1'] });
const theCard = card('card', 'c1', 'r1', day(4, 4, 9), 'hm-1', 300);
const EVENTS: Event[] = [sittingA, sittingB, theCard];

const inRange = (e: Event) => e.event_at >= RANGE.dateRange.startDate && e.event_at <= RANGE.dateRange.endDate;

/** The fact tables the Hiring Managers tab builds: windowed events, every date for stage entry and scorecards. */
const tabFactTables = (events: Event[]) =>
  buildHMFactTables([r1], [c1], events.filter(inRange), USERS, MAPPING, AS_OF, events);

describe('a repeated step that straddles the range start', () => {
  it('time attribution (full events) leaves B\'s card unknown', () => {
    const attribution = calculateTimeAttribution(EVENTS, [c1], [r1], 'rec-1', RANGE, CONFIG, buildEventIndex(EVENTS));
    expect(attribution.hmControlledTime.feedbackLatency).toBeNull();
  });

  it('HM friction measures no latency and counts B as missing, not answered in 23 hours', () => {
    const friction = calculateHMFrictionMetrics([r1], EVENTS, USERS, RANGE, CONFIG).find(f => f.hmId === 'hm-1')!;
    expect(friction.feedbackLatencyMedian).toBeNull();
    expect(friction.evidence.feedbackWaits).toEqual([]);
    // Only B is in the range; A is matched against but not measured.
    expect(friction.evidence.missingFeedback.map(w => w.startedAt)).toEqual([day(4, 3)]);
  });

  it('the HM tab owes B a card and measures no feedback wait', () => {
    const facts = tabFactTables(EVENTS);
    expect(findPendingFeedback('r1', facts.eventFacts, AS_OF, DEFAULT_HM_RULES, facts.scorecardAnswers).map(p => p.eventId)).toEqual(['B']);
    expect(calculatePendingActions(facts, USERS, DEFAULT_HM_RULES).filter(a => a.sourceEventId).map(a => a.sourceEventId)).toEqual(['B']);
    const latency = calculateHMLatencyMetrics('hm-1', facts, USERS).feedbackLatency;
    expect(latency.median).toBeNull();
    expect(latency.openItems).toBe(1);
  });

  it('agrees with the same tables built on every date, restricted to the range', () => {
    const full = buildHMFactTables([r1], [c1], EVENTS, USERS, MAPPING, AS_OF);
    const owedInRange = findPendingFeedback('r1', full.eventFacts, AS_OF, DEFAULT_HM_RULES)
      .filter(p => inRange({ event_at: p.interviewDate } as Event))
      .map(p => p.eventId);
    expect(owedInRange).toEqual(['B']);
  });

  it('is unchanged when the range starts before both sittings', () => {
    const wide: MetricFilters = { ...RANGE, dateRange: { ...RANGE.dateRange, startDate: day(3, 1, 0) } };
    const friction = calculateHMFrictionMetrics([r1], EVENTS, USERS, wide, CONFIG).find(f => f.hmId === 'hm-1')!;
    expect(friction.feedbackLatencyMedian).toBeNull();
    expect(friction.evidence.missingFeedback.map(w => w.startedAt)).toEqual([day(3, 30), day(4, 3)]);
  });
});

describe('a card filed after the range ends still answers an interview inside it', () => {
  // One sitting on Jun 29 and its card on Jul 2: the wait is measured where
  // the interview is, and nobody is listed as owing a card already filed.
  const late = interview('late', 'c1', 'r1', 'ONSITE', day(6, 29), { step: 400, interviewers: ['hm-1'] });
  const lateCard = card('late-card', 'c1', 'r1', day(7, 2), 'hm-1', 400);
  const events = [late, lateCard];

  it('HM friction measures it', () => {
    const friction = calculateHMFrictionMetrics([r1], events, USERS, RANGE, CONFIG).find(f => f.hmId === 'hm-1')!;
    expect(friction.feedbackLatencyMedian).toBe(72);
    expect(friction.evidence.missingFeedback).toEqual([]);
  });

  it('the HM tab does not list it as owed', () => {
    const facts = tabFactTables(events);
    expect(findPendingFeedback('r1', facts.eventFacts, AS_OF, DEFAULT_HM_RULES, facts.scorecardAnswers)).toEqual([]);
    const latency = calculateHMLatencyMetrics('hm-1', facts, USERS).feedbackLatency;
    expect(latency.median).toBe(3);
    expect(latency.openItems).toBe(0);
  });
});
