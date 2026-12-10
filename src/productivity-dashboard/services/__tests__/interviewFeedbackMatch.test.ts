import { assignFeedback, feedbackForInterview } from '../interviewFeedbackMatch';
import type { FeedbackEvidence, InterviewEvidence } from '../interviewFeedbackMatch';

const first = { interviewId: 'first', startedAt: new Date('2026-09-01') };
const second = { interviewId: 'second', startedAt: new Date('2026-09-02') };

it('leaves ambiguous unassociated scorecards unassigned', () => {
  const feedback = [{ interviewId: null, at: new Date('2026-09-03') }];
  expect(feedbackForInterview(first, [first, second], feedback)).toBeUndefined();
  expect(feedbackForInterview(second, [first, second], feedback)).toBeUndefined();
});

it('uses an exact interview ID without answering a different interview', () => {
  const feedback = [{ interviewId: 'second', at: new Date('2026-09-03') }];
  expect(feedbackForInterview(first, [first, second], feedback)).toBeUndefined();
  expect(feedbackForInterview(second, [first, second], feedback)).toBe(feedback[0]);
});

it('permits timestamp inference only with one possible interview', () => {
  const feedback = [{ interviewId: null, at: new Date('2026-09-01T10:00:00Z') }];
  expect(feedbackForInterview(first, [first, second], feedback)).toBe(feedback[0]);
  expect(feedbackForInterview(second, [first, second], feedback)).toBeUndefined();
});

/** Every ordering of `items`. */
function permutations<T>(items: readonly T[]): T[][] {
  if (items.length <= 1) return [items.slice()];
  return items.flatMap((item, index) => permutations([...items.slice(0, index), ...items.slice(index + 1)]).map(rest => [item, ...rest]));
}

/** The assignment as plain labels, so permutations can be compared by value. */
function labelled<I extends InterviewEvidence & { label: string }, F extends FeedbackEvidence & { label: string }>(interviews: I[], feedback: F[]) {
  const result = assignFeedback(interviews, feedback);
  // No card may be two sittings' card, and one card never answers two
  // sittings: there are never more answered sittings than cards.
  const firsts = [...result.values()].map(answer => answer.first).filter(card => card !== null);
  expect(new Set(firsts).size).toBe(firsts.length);
  expect([...result.values()].filter(answer => answer.answered).length).toBeLessThanOrEqual(feedback.length);
  return Object.fromEntries([...interviews].sort((a, b) => a.label.localeCompare(b.label)).map(i => {
    const answer = result.get(i)!;
    return [i.label, { answered: answer.answered, first: answer.first?.label ?? null, latestFirst: answer.latestFirst?.label ?? null }];
  }));
}

/** The assignment for every ordering of both inputs; all must agree. */
function everyOrder<I extends InterviewEvidence & { label: string }, F extends FeedbackEvidence & { label: string }>(interviews: I[], feedback: F[]) {
  const outcomes = permutations(interviews).flatMap(is => permutations(feedback).map(fs => JSON.stringify(labelled(is, fs))));
  expect(new Set(outcomes).size).toBe(1);
  return JSON.parse(outcomes[0]) as Record<string, { answered: boolean; first: string | null; latestFirst: string | null }>;
}

const owed = (latestFirst: string | null = null) => ({ answered: false, first: null, latestFirst });
const answeredBy = (first: string) => ({ answered: true, first, latestFirst: first });

describe('assignFeedback: two sittings of one Greenhouse step', () => {
  // Greenhouse's gh_interview_id is the step, so both sittings carry 202.
  const sittingOne = { label: 'sep1', interviewId: '202', startedAt: new Date('2026-09-01T10:00:00Z'), interviewerIds: ['hm-1'] };
  const sittingTwo = { label: 'sep2', interviewId: '202', startedAt: new Date('2026-09-02T10:00:00Z'), interviewerIds: ['hm-1'] };

  it('gives one card that fits both sittings to neither', () => {
    const card = { label: 'card', interviewId: '202', at: new Date('2026-09-02T11:00:00Z'), interviewerId: 'hm-1' };
    expect(everyOrder([sittingOne, sittingTwo], [card])).toEqual({ sep1: owed('card'), sep2: owed('card') });
  });

  it('gives the card to the sitting its interviewer sat on', () => {
    const otherPanel = { ...sittingTwo, interviewerIds: ['hm-2'] };
    const card = { label: 'card', interviewId: '202', at: new Date('2026-09-02T11:00:00Z'), interviewerId: 'hm-2' };
    expect(everyOrder([sittingOne, otherPanel], [card])).toEqual({ sep1: owed(), sep2: answeredBy('card') });
  });

  it('places the second card once the first has filled that interviewer\'s place on the first sitting', () => {
    // The Sep 1 card predates sitting two, so it can only be sitting one's;
    // hm-1 owes one card per sitting, so the Sep 2 card is sitting two's.
    const early = { label: 'early', interviewId: '202', at: new Date('2026-09-01T12:00:00Z'), interviewerId: 'hm-1' };
    const late = { label: 'late', interviewId: '202', at: new Date('2026-09-02T11:00:00Z'), interviewerId: 'hm-1' };
    expect(everyOrder([sittingOne, sittingTwo], [early, late])).toEqual({ sep1: answeredBy('early'), sep2: answeredBy('late') });
  });

  it('answers both sittings with two cards filed after both, though which is whose is open', () => {
    // hm-1 owes one card per sitting, so each sitting holds one of the two
    // in every pairing: nothing is owed. Neither sitting's card is known.
    const first = { label: 'c1', interviewId: '202', at: new Date('2026-09-02T11:00:00Z'), interviewerId: 'hm-1' };
    const second = { label: 'c2', interviewId: '202', at: new Date('2026-09-02T12:00:00Z'), interviewerId: 'hm-1' };
    // Either card can be either sitting's first; the later one, c2, is a
    // time by which each was written up whichever pairing is true.
    const both = { answered: true, first: null, latestFirst: 'c2' };
    expect(everyOrder([sittingOne, sittingTwo], [first, second])).toEqual({ sep1: both, sep2: both });
  });

  it('answers two panels of two people with four cards filed after both', () => {
    const panelOne = { ...sittingOne, interviewerIds: ['hm-1', 'hm-2'] };
    const panelTwo = { ...sittingTwo, interviewerIds: ['hm-1', 'hm-2'] };
    const cards = ['hm-1', 'hm-1', 'hm-2', 'hm-2'].map((who, i) => ({ label: `c${i}`, interviewId: '202', at: new Date(Date.UTC(2026, 8, 2, 11 + i)), interviewerId: who }));
    const result = everyOrder([panelOne, panelTwo], cards);
    expect(result.sep1.answered && result.sep2.answered).toBe(true);
  });

  it('leaves a card ambiguous when no panel is recorded, however many cards there are', () => {
    // With no panel, nothing limits a sitting to one card per interviewer
    // (the name may be a coordinator's), so both cards could be sitting one's.
    const bare = [{ ...sittingOne, interviewerIds: null }, { ...sittingTwo, interviewerIds: null }];
    const early = { label: 'early', interviewId: '202', at: new Date('2026-09-01T12:00:00Z'), interviewerId: 'hm-1' };
    const late = { label: 'late', interviewId: '202', at: new Date('2026-09-02T11:00:00Z'), interviewerId: 'hm-1' };
    expect(everyOrder(bare, [early, late])).toEqual({ sep1: answeredBy('early'), sep2: owed('late') });
  });
});

describe('assignFeedback: a panel', () => {
  it('gives one sitting a card from each interviewer', () => {
    const panel = { label: 'panel', interviewId: '303', startedAt: new Date('2026-09-03T10:00:00Z'), interviewerIds: ['hm-1', 'hm-2'] };
    const a = { label: 'a', interviewId: '303', at: new Date('2026-09-03T12:00:00Z'), interviewerId: 'hm-1' };
    const b = { label: 'b', interviewId: '303', at: new Date('2026-09-03T11:00:00Z'), interviewerId: 'hm-2' };
    expect(everyOrder([panel], [a, b])).toEqual({ panel: answeredBy('b') });
  });

  it('lets a card whose name is on no panel answer the one sitting it fits', () => {
    // Ingestion falls back to submitted_by when Greenhouse leaves the
    // interviewer out, so a name off the panel may be whoever typed it in.
    const panel = { label: 'panel', interviewId: '303', startedAt: new Date('2026-09-03T10:00:00Z'), interviewerIds: ['hm-1'] };
    const typedIn = { label: 'typed-in', interviewId: '303', at: new Date('2026-09-03T12:00:00Z'), interviewerId: 'coordinator' };
    expect(everyOrder([panel], [typedIn])).toEqual({ panel: answeredBy('typed-in') });
  });

  it('does not let a name on no panel pick between two sittings', () => {
    const one = { label: 'one', interviewId: '303', startedAt: new Date('2026-09-01T10:00:00Z'), interviewerIds: ['hm-1'] };
    const two = { label: 'two', interviewId: '303', startedAt: new Date('2026-09-02T10:00:00Z'), interviewerIds: ['hm-2'] };
    const typedIn = { label: 'typed-in', interviewId: '303', at: new Date('2026-09-02T12:00:00Z'), interviewerId: 'coordinator' };
    expect(everyOrder([one, two], [typedIn])).toEqual({ one: owed('typed-in'), two: owed('typed-in') });
  });
});

it('never assigns one card to two sittings across a mixed case, in any order', () => {
  const interviews = [
    { label: 'a', interviewId: '202', startedAt: new Date('2026-09-01T10:00:00Z'), interviewerIds: ['hm-1'] },
    { label: 'b', interviewId: '202', startedAt: new Date('2026-09-02T10:00:00Z'), interviewerIds: ['hm-1', 'hm-2'] },
    { label: 'c', interviewId: null, startedAt: new Date('2026-09-02T15:00:00Z'), interviewerIds: null },
  ];
  const feedback = [
    { label: 'x', interviewId: '202', at: new Date('2026-09-02T11:00:00Z'), interviewerId: 'hm-2' },
    { label: 'y', interviewId: null, at: new Date('2026-09-03T09:00:00Z'), interviewerId: null },
    { label: 'z', interviewId: '202', at: new Date('2026-09-01T11:00:00Z'), interviewerId: 'hm-1' },
  ];
  // z can only be a's; x only b's (hm-2 sat on b alone). y fits all three.
  expect(everyOrder(interviews, feedback)).toEqual({ a: answeredBy('z'), b: answeredBy('x'), c: owed('y') });
});

describe('assignFeedback: extra cards from one panelist (CR5 round 2)', () => {
  // Round 1 let each panelist fill one place per sitting and left any further
  // card unplaced, so a second card from hm-1 for the one sitting it fits made
  // that sitting's first card "open" (no latency, the later card reported).
  // A card that fits one sitting only is that sitting's, whatever else its
  // interviewer filed.
  const only = { label: 'only', interviewId: '202', startedAt: new Date('2026-09-01T10:00:00Z'), interviewerIds: ['hm-1'] };
  const c1 = { label: 'c1', interviewId: '202', at: new Date('2026-09-01T12:00:00Z'), interviewerId: 'hm-1' };
  const c2 = { label: 'c2', interviewId: '202', at: new Date('2026-09-01T14:00:00Z'), interviewerId: 'hm-1' };

  it('gives one sitting both of its panelist\'s cards, the earlier first', () => {
    expect(everyOrder([only], [c1, c2])).toEqual({ only: answeredBy('c1') });
  });

  it('is not unsettled by a card from someone off the panel', () => {
    const offPanel = { label: 'hm-2', interviewId: '202', at: new Date('2026-09-01T13:00:00Z'), interviewerId: 'hm-2' };
    expect(everyOrder([only], [c1, offPanel, c2])).toEqual({ only: answeredBy('c1') });
  });

  it('still places a later card by the panelist\'s place when the duplicates fit one sitting', () => {
    // d1 and d2 predate sitting two, so both are sitting one's; hm-1 still
    // owes sitting two a card, so the card filed after both is its.
    const one = { label: 'sep1', interviewId: '202', startedAt: new Date('2026-09-01T10:00:00Z'), interviewerIds: ['hm-1'] };
    const two = { label: 'sep2', interviewId: '202', startedAt: new Date('2026-09-02T10:00:00Z'), interviewerIds: ['hm-1'] };
    const d1 = { label: 'd1', interviewId: '202', at: new Date('2026-09-01T12:00:00Z'), interviewerId: 'hm-1' };
    const d2 = { label: 'd2', interviewId: '202', at: new Date('2026-09-01T14:00:00Z'), interviewerId: 'hm-1' };
    const late = { label: 'late', interviewId: '202', at: new Date('2026-09-02T11:00:00Z'), interviewerId: 'hm-1' };
    expect(everyOrder([one, two], [d1, d2, late])).toEqual({ sep1: answeredBy('d1'), sep2: answeredBy('late') });
  });

  it('leaves the second sitting\'s first card open when the panelist filed twice after both', () => {
    // One of l1/l2 is a duplicate for sitting one or for sitting two: sitting
    // two is answered either way, but which card was its first is not known.
    const one = { label: 'sep1', interviewId: '202', startedAt: new Date('2026-09-01T10:00:00Z'), interviewerIds: ['hm-1'] };
    const two = { label: 'sep2', interviewId: '202', startedAt: new Date('2026-09-02T10:00:00Z'), interviewerIds: ['hm-1'] };
    const early = { label: 'early', interviewId: '202', at: new Date('2026-09-01T12:00:00Z'), interviewerId: 'hm-1' };
    const l1 = { label: 'l1', interviewId: '202', at: new Date('2026-09-02T11:00:00Z'), interviewerId: 'hm-1' };
    const l2 = { label: 'l2', interviewId: '202', at: new Date('2026-09-02T12:00:00Z'), interviewerId: 'hm-1' };
    expect(everyOrder([one, two], [early, l1, l2])).toEqual({ sep1: answeredBy('early'), sep2: { answered: true, first: null, latestFirst: 'l2' } });
  });
});

describe('assignFeedback: latestFirst is a first card some pairing gives', () => {
  it('reports hm-1\'s later card, not hm-2\'s, for two panels written up by both', () => {
    // Every pairing gives each panel one hm-1 card and one hm-2 card. hm-1
    // filed first, so each panel's first card is a1 or a2, never b1 or b2.
    const panelOne = { label: 'p1', interviewId: '202', startedAt: new Date('2026-09-01T10:00:00Z'), interviewerIds: ['hm-1', 'hm-2'] };
    const panelTwo = { label: 'p2', interviewId: '202', startedAt: new Date('2026-09-02T10:00:00Z'), interviewerIds: ['hm-1', 'hm-2'] };
    const cards = [['a1', 'hm-1', 11], ['a2', 'hm-1', 12], ['b1', 'hm-2', 13], ['b2', 'hm-2', 14]] as const;
    const feedback = cards.map(([label, who, hour]) => ({ label, interviewId: '202', at: new Date(Date.UTC(2026, 8, 2, hour)), interviewerId: who }));
    const open = { answered: true, first: null, latestFirst: 'a2' };
    expect(everyOrder([panelOne, panelTwo], feedback)).toEqual({ p1: open, p2: open });
  });

  it('answers a sitting with no panel that one interviewer cannot avoid', () => {
    // hm-1's Sep 1 card fits only the panel sitting, so hm-1's place there is
    // filled and the later card belongs to the sitting with no panel recorded.
    const panel = { label: 'panel', interviewId: '1', startedAt: new Date('2026-09-01T10:00:00Z'), interviewerIds: ['hm-1'] };
    const bare = { label: 'bare', interviewId: '1', startedAt: new Date('2026-09-02T10:00:00Z'), interviewerIds: null };
    const early = { label: 'early', interviewId: '1', at: new Date('2026-09-01T12:00:00Z'), interviewerId: 'hm-1' };
    const late = { label: 'late', interviewId: '1', at: new Date('2026-09-02T12:00:00Z'), interviewerId: 'hm-1' };
    expect(everyOrder([panel, bare], [early, late])).toEqual({ panel: answeredBy('early'), bare: answeredBy('late') });
  });
});
