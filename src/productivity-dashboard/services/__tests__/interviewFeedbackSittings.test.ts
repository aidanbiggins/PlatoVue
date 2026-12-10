/**
 * CR5 follow-up (2026-09-30): Greenhouse's gh_interview_id is the interview
 * STEP, so two sittings of one step share it. One scorecard for that step
 * must answer at most one of them, in every consumer of the matcher:
 *
 *   follow-up latency (calculateExecutionVolumeMetrics)  ambiguous: no latency
 *   HM pending feedback (findPendingFeedback)             ambiguous: both listed
 *   HM decision bucket (buildHMFactTables)                ambiguous: stage unanswered
 *
 * The review's reproduction: FINAL sittings Sep 1 10:00 and Sep 2 10:00, both
 * step 202 with hm-1, one hm-1 card for 202 at Sep 2 11:00. It returned a
 * 13-hour median from the one card answering both (25h and 1h).
 *
 * Review of that fix: answered must mean "every consistent pairing gives the
 * sitting a card", not "the matcher could place a card there by elimination".
 * Two hm-1 cards for two hm-1 sittings answer both even though which is whose
 * is open, so the HM owes nothing. And a card whose name is on no panel (the
 * sync falls back to submitted_by) still answers the one sitting it fits.
 */
import { buildEventIndex, calculateExecutionVolumeMetrics } from '../metricsEngine';
import { findPendingFeedback } from '../hmMetricsEngine';
import { buildHMFactTables } from '../hmFactTables';
import { DEFAULT_HM_RULES } from '../../config/hmRules';
import { req, cand, interview, card, CONFIG, MAPPING, ASOF, sep, RANGE_NOW } from '../__fixtures__/productivityFixtures';
import type { Event } from '../../types/entities';
import { HMDecisionBucket } from '../../types/hmTypes';
import type { EventFact } from '../../types/hmTypes';

const openReq = req({ req_id: 'open', recruiter_id: 'rec-1' });
const sittingOne = interview('sitting-1', 'person', 'open', 'FINAL', sep(1, 10), { step: 202, interviewers: ['hm-1'] });
const sittingTwo = interview('sitting-2', 'person', 'open', 'FINAL', sep(2, 10), { step: 202, interviewers: ['hm-1'] });
const lateCard = card('card-late', 'person', 'open', sep(2, 11), 'hm-1', 202);
const earlyCard = card('card-early', 'person', 'open', sep(1, 12), 'hm-1', 202);
// The HM fact tables read a scorecard in the stage its event names.
const inFinal = (e: Event): Event => ({ ...e, to_stage: 'FINAL' });

function permutations<T>(items: readonly T[]): T[][] {
  if (items.length <= 1) return [items.slice()];
  return items.flatMap((item, index) => permutations([...items.slice(0, index), ...items.slice(index + 1)]).map(rest => [item, ...rest]));
}

const followUp = (events: Event[]) =>
  calculateExecutionVolumeMetrics(events, [openReq], 'rec-1', RANGE_NOW, CONFIG, buildEventIndex(events)).followUpVelocityMedian;
const pendingIds = (events: Event[]) =>
  findPendingFeedback('open', events as unknown as EventFact[], ASOF, DEFAULT_HM_RULES).map(p => p.eventId);
const stageDecision = (events: Event[]) => {
  const candidate = cand({ candidate_id: 'person', req_id: 'open', current_stage: 'FINAL' });
  const fact = buildHMFactTables([openReq], [candidate], events.map(inFinal), [], MAPPING, ASOF).candidateFacts[0];
  return { interviewAt: fact.stageInterviewAt, feedbackAt: fact.stageFeedbackAt };
};
const bucketOf = (events: Event[]) => {
  const candidate = cand({ candidate_id: 'person', req_id: 'open', current_stage: 'FINAL' });
  return buildHMFactTables([openReq], [candidate], events.map(inFinal), [], MAPPING, ASOF).candidateFacts[0].decisionBucket;
};

// Two hm-1 cards, both filed after both sittings: each sitting holds one.
const firstAfterBoth = card('card-1', 'person', 'open', sep(2, 11), 'hm-1', 202);
const secondAfterBoth = card('card-2', 'person', 'open', sep(2, 12), 'hm-1', 202);
// Two panels of two, and a card from each person for each, all after both.
const panelOne = interview('panel-1', 'person', 'open', 'FINAL', sep(1, 10), { step: 202, interviewers: ['hm-1', 'hm-2'] });
const panelTwo = interview('panel-2', 'person', 'open', 'FINAL', sep(2, 10), { step: 202, interviewers: ['hm-1', 'hm-2'] });
const panelCards = [
  card('p-a1', 'person', 'open', sep(2, 11), 'hm-1', 202),
  card('p-a2', 'person', 'open', sep(2, 12), 'hm-1', 202),
  card('p-b1', 'person', 'open', sep(2, 13), 'hm-2', 202),
  card('p-b2', 'person', 'open', sep(2, 14), 'hm-2', 202),
];
// One sitting, and a card typed in by someone not on its panel.
const onlySitting = interview('only', 'person', 'open', 'FINAL', sep(1, 10), { step: 202, interviewers: ['hm-1'] });
const typedIn = card('typed-in', 'person', 'open', sep(1, 12), 'coordinator', 202);

describe('follow-up latency (exported followUpVelocityMedian)', () => {
  it('is unknown, never 13, when one card fits both sittings, in every input order', () => {
    for (const events of permutations([sittingOne, sittingTwo, lateCard])) {
      expect(followUp(events)).toBeNull();
    }
  });

  it('is 1 hour when the interviewer establishes the sitting', () => {
    const otherPanel = interview('sitting-2', 'person', 'open', 'FINAL', sep(2, 10), { step: 202, interviewers: ['hm-2'] });
    const theirCard = card('card-late', 'person', 'open', sep(2, 11), 'hm-2', 202);
    for (const events of permutations([sittingOne, otherPanel, theirCard])) {
      expect(followUp(events)).toBe(1);
    }
  });

  it('measures each sitting from its own card when each interviewer filed one', () => {
    // 2h for Sep 1 (card at 12:00), 1h for Sep 2: median 1.5, in any order.
    for (const events of permutations([sittingOne, sittingTwo, earlyCard, lateCard])) {
      expect(followUp(events)).toBe(1.5);
    }
  });

  it('counts a panel once, from its first card, with one card per interviewer', () => {
    const panel = interview('panel', 'person', 'open', 'FINAL', sep(3, 10), { step: 303, interviewers: ['hm-1', 'hm-2'] });
    const a = card('card-a', 'person', 'open', sep(3, 14), 'hm-1', 303);
    const b = card('card-b', 'person', 'open', sep(3, 12), 'hm-2', 303);
    for (const events of permutations([panel, a, b])) {
      expect(followUp(events)).toBe(2);
    }
  });
});

describe('follow-up latency when every sitting is answered but the pairing is open', () => {
  it('stays unknown: neither sitting\'s card is known', () => {
    for (const events of permutations([sittingOne, sittingTwo, firstAfterBoth, secondAfterBoth])) {
      expect(followUp(events)).toBeNull();
    }
  });

  it('measures a single sitting from a card typed in by someone off its panel', () => {
    for (const events of permutations([onlySitting, typedIn])) {
      expect(followUp(events)).toBe(2);
    }
  });
});

describe('HM pending feedback (findPendingFeedback)', () => {
  it('owes nothing when two cards from the one interviewer cover two sittings, whichever is whose', () => {
    for (const events of permutations([sittingOne, sittingTwo, firstAfterBoth, secondAfterBoth])) {
      expect(pendingIds(events)).toEqual([]);
    }
  });

  it('owes nothing for two panels with a card from each person for each', () => {
    expect(pendingIds([panelOne, panelTwo, ...panelCards])).toEqual([]);
    expect(pendingIds([...panelCards].reverse().concat([panelTwo, panelOne]))).toEqual([]);
  });

  it('needs a card per panel, not per person: one card that fits either panel clears neither', () => {
    // hm-2 filed once per panel and hm-1 never did: each panel has a card,
    // so neither is listed. With one hm-2 card, one panel is owed and
    // nothing says which, so both are listed.
    expect(pendingIds([panelOne, panelTwo, panelCards[2], panelCards[3]])).toEqual([]);
    expect(pendingIds([panelOne, panelTwo, panelCards[2]])).toEqual(['panel-1', 'panel-2']);
  });

  it('clears a single sitting answered by a card typed in by someone off its panel', () => {
    for (const events of permutations([onlySitting, typedIn])) {
      expect(pendingIds(events)).toEqual([]);
    }
  });

  it('keeps both sittings owed when one card fits both: one is owed and nothing says which', () => {
    for (const events of permutations([sittingOne, sittingTwo, lateCard])) {
      expect(pendingIds(events)).toEqual(['sitting-1', 'sitting-2']);
    }
  });

  it('clears only the sitting the card\'s interviewer sat on', () => {
    const otherPanel = interview('sitting-2', 'person', 'open', 'FINAL', sep(2, 10), { step: 202, interviewers: ['hm-2'] });
    const theirCard = card('card-late', 'person', 'open', sep(2, 11), 'hm-2', 202);
    for (const events of permutations([sittingOne, otherPanel, theirCard])) {
      expect(pendingIds(events)).toEqual(['sitting-1']);
    }
  });

  it('owes nothing once each sitting has its own card', () => {
    for (const events of permutations([sittingOne, sittingTwo, earlyCard, lateCard])) {
      expect(pendingIds(events)).toEqual([]);
    }
  });
});

describe('HM decision bucket (buildHMFactTables)', () => {
  it('leaves the stage unanswered when one card fits both sittings', () => {
    for (const events of permutations([sittingOne, sittingTwo, lateCard])) {
      expect(stageDecision(events)).toEqual({ interviewAt: sep(1, 10), feedbackAt: null });
      expect(bucketOf(events)).toBe(HMDecisionBucket.HM_FEEDBACK);
    }
  });

  it('answers the stage when two cards cover two sittings, whichever is whose', () => {
    // The row reports the latest card any pairing makes a sitting's first:
    // by Sep 2 12:00 the stage was written up whichever pairing is true.
    for (const events of permutations([sittingOne, sittingTwo, firstAfterBoth, secondAfterBoth])) {
      expect(stageDecision(events)).toEqual({ interviewAt: sep(2, 10), feedbackAt: sep(2, 12) });
      expect(bucketOf(events)).not.toBe(HMDecisionBucket.HM_FEEDBACK);
    }
  });

  it('answers the stage for two panels with a card from each person for each', () => {
    // Every pairing gives each panel one hm-1 card (11:00 or 12:00) and one
    // hm-2 card (13:00 or 14:00), so each panel's first card is hm-1's and
    // the stage was written up by 12:00. hm-2's 14:00 card is no panel's
    // first in any pairing, so it is never the one reported.
    expect(bucketOf([panelOne, panelTwo, ...panelCards])).not.toBe(HMDecisionBucket.HM_FEEDBACK);
    expect(stageDecision([panelOne, panelTwo, ...panelCards]).feedbackAt).toEqual(sep(2, 12));
  });

  it('answers a single sitting from a card typed in by someone off its panel', () => {
    for (const events of permutations([onlySitting, typedIn])) {
      expect(stageDecision(events)).toEqual({ interviewAt: sep(1, 10), feedbackAt: sep(1, 12) });
      expect(bucketOf(events)).not.toBe(HMDecisionBucket.HM_FEEDBACK);
    }
  });

  it('answers the stage once each sitting has its own card', () => {
    for (const events of permutations([sittingOne, sittingTwo, earlyCard, lateCard])) {
      expect(stageDecision(events)).toEqual({ interviewAt: sep(2, 10), feedbackAt: sep(2, 11) });
    }
  });
});
