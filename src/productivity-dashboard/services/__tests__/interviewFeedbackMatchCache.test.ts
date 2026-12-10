/**
 * One scorecard assignment per application, shared by every consumer that
 * asks with the same event objects (HM friction, the weekly trend, time
 * attribution, the scenario builder, the HM rollups). A consumer that scopes
 * the events differently gets the answer for what it gave, never another's.
 */
import { assignFeedbackByApplication, assignFeedbackEvents } from '../interviewFeedbackMatch';
import { interview, card, sep } from '../__fixtures__/productivityFixtures';
import type { Event } from '../../types/entities';

// Two sittings of one step, one card that fits both, then a second card.
const s1 = interview('s1', 'c1', 'r1', 'ONSITE', sep(1), { step: 7, interviewers: ['hm-1'] });
const s2 = interview('s2', 'c1', 'r1', 'ONSITE', sep(3), { step: 7, interviewers: ['hm-1'] });
const k1 = card('k1', 'c1', 'r1', sep(4), 'hm-1', 7);
const k2 = card('k2', 'c1', 'r1', sep(5), 'hm-1', 7);
const other = interview('o1', 'c2', 'r1', 'ONSITE', sep(2), { step: 8 });

const fresh = (events: Event[]) => {
  // New objects, so nothing is reused: the answer the matcher gives from scratch.
  const copies = new Map(events.map(e => [e, { ...e }]));
  const answers = assignFeedbackEvents(
    events.filter(e => e.event_type === 'INTERVIEW_COMPLETED' && e.candidate_id === 'c1').map(e => copies.get(e)!),
    events.filter(e => e.event_type === 'FEEDBACK_SUBMITTED' && e.candidate_id === 'c1').map(e => copies.get(e)!),
  );
  return (e: Event) => {
    const a = answers.get(copies.get(e)!);
    return a && { answered: a.answered, first: a.first?.event_id ?? null, latestFirst: a.latestFirst?.event_id ?? null };
  };
};
const read = (answers: Map<Event, any>, e: Event) => {
  const a = answers.get(e);
  return a && { answered: a.answered, first: a.first?.event_id ?? null, latestFirst: a.latestFirst?.event_id ?? null };
};

describe('assignFeedbackByApplication: one assignment per application', () => {
  it('gives a later consumer, asking with the same events from its own list, the same answer objects', () => {
    const whole = assignFeedbackByApplication([s1, other, s2, k1, k2]);
    // A per-candidate list (the event index) keeps the store order.
    const perCandidate = assignFeedbackByApplication([s1, s2, k1, k2]);
    expect(perCandidate.get(s1)).toBe(whole.get(s1));
    expect(perCandidate.get(s2)).toBe(whole.get(s2));
    expect(read(whole, s1)).toEqual(fresh([s1, s2, k1, k2])(s1));
    expect(read(whole, s2)).toEqual(fresh([s1, s2, k1, k2])(s2));
  });

  it('answers a scoped list for what it holds, then still serves the whole list its own answer', () => {
    const whole = assignFeedbackByApplication([s1, s2, k1, k2]);
    // A date range that ends before the second card: one card for two sittings answers neither.
    const scoped = assignFeedbackByApplication([s1, s2, k1]);
    expect(read(scoped, s1)).toEqual(fresh([s1, s2, k1])(s1));
    expect(read(scoped, s1)?.answered).toBe(false);
    expect(read(whole, s1)?.answered).toBe(true);
    const again = assignFeedbackByApplication([s1, s2, k1, k2]);
    expect(again.get(s1)).toBe(whole.get(s1));
    expect(assignFeedbackByApplication([s1, s2, k1]).get(s1)).toBe(scoped.get(s1));
  });

  it('solves afresh when the same events come in another order', () => {
    const forward = assignFeedbackByApplication([s1, s2, k1, k2]);
    const backward = assignFeedbackByApplication([s2, s1, k2, k1]);
    expect(backward.get(s1)).not.toBe(forward.get(s1));
    expect(read(backward, s1)).toEqual(read(forward, s1));
    expect(read(backward, s2)).toEqual(read(forward, s2));
  });
});
