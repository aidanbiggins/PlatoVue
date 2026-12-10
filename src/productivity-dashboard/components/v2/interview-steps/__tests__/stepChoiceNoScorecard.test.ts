/**
 * No scorecard (a hosted step: a lunch, a meet and greet, a walk-out) is a
 * mark beside the choice, saved as `scorecard: false` with a real milestone.
 * An answer with no mark is exactly what it was before.
 */
import type { InterviewStepRow } from '../../../../services/interviewStepInventory';
import { decisionOf, isHostedRow, noScorecardDecisionOf, type StepAnswer } from '../stepChoice';

const NOW = new Date('2026-11-14T12:00:00.000Z');
const row = (over: Partial<InterviewStepRow>): InterviewStepRow => ({
  kit: 'candidate lunch', label: 'Candidate Lunch', cards: 0, bookings: 4, cardsWithoutStage: 0, lastSeen: null,
  greenhouseStage: 'ONSITE', decision: null, countsAt: 'ONSITE', needsAnswer: false, cardCandidates: new Map(), ...over,
});

describe('No scorecard', () => {
  test('on a step with no answer, it saves where the step counts now, marked', () => {
    expect(noScorecardDecisionOf(row({}), true, 'admin-1', NOW)).toStrictEqual({
      label: 'Candidate Lunch', milestone: 'ONSITE', decidedAt: NOW.toISOString(), decidedBy: 'admin-1', scorecard: false, markedOnly: true,
    });
  });

  test('off on a step whose only answer was the mark clears the answer (Greenhouse\'s stage again)', () => {
    const markedOnly = row({ decision: { milestone: 'ONSITE', label: 'Candidate Lunch', decidedAt: 'x', scorecard: false, markedOnly: true } as StepAnswer });
    expect(noScorecardDecisionOf(markedOnly, false, 'admin-1', NOW)).toBeNull();
    // On again (a re-save) keeps it a fallback.
    expect(noScorecardDecisionOf(markedOnly, true, 'admin-1', NOW)).toMatchObject({ scorecard: false, markedOnly: true });
  });

  test('a choice on a mark-only step is a real answer: no markedOnly', () => {
    const markedOnly = row({ decision: { milestone: 'ONSITE', label: 'Candidate Lunch', decidedAt: 'x', scorecard: false, markedOnly: true } as StepAnswer });
    const rows = [markedOnly, row({ kit: 'final interview', label: 'Final Interview', countsAt: 'FINAL' })];
    for (const choice of ['m:ONSITE', 'm:FINAL', 'like:final interview', 'ignore']) {
      const d = decisionOf(choice, markedOnly, rows, 'a', NOW);
      expect(d && 'markedOnly' in d).toBe(false);
    }
    expect(decisionOf('m:ONSITE', markedOnly, rows, 'a', NOW)).toMatchObject({ milestone: 'ONSITE', scorecard: false });
  });

  test('on an answered step, it keeps the answer (a like answer too) and adds the mark', () => {
    const like = row({ decision: { milestone: 'FINAL', like: 'final interview', label: 'Candidate Lunch', decidedAt: '2026-10-01T00:00:00.000Z', decidedBy: 'old' }, countsAt: 'FINAL' });
    expect(noScorecardDecisionOf(like, true, 'admin-1', NOW)).toStrictEqual({
      milestone: 'FINAL', like: 'final interview', label: 'Candidate Lunch', decidedAt: NOW.toISOString(), decidedBy: 'admin-1', scorecard: false,
    });
  });

  test('nothing to save for a step that counts nowhere or is ignored, or to clear when unmarked', () => {
    expect(noScorecardDecisionOf(row({ countsAt: null, greenhouseStage: null }), true, 'a', NOW)).toBeUndefined();
    expect(noScorecardDecisionOf(row({ decision: { milestone: 'ignore', decidedAt: 'x' }, countsAt: 'ignore' }), true, 'a', NOW)).toBeUndefined();
    expect(noScorecardDecisionOf(row({}), false, 'a', NOW)).toBeUndefined();
  });

  test('off takes the mark away and keeps the milestone, with no scorecard key left', () => {
    const marked = row({ decision: { milestone: 'ONSITE', label: 'Candidate Lunch', decidedAt: 'x', decidedBy: 'old', scorecard: false } });
    const off = noScorecardDecisionOf(marked, false, undefined, NOW);
    expect(off).toStrictEqual({ milestone: 'ONSITE', label: 'Candidate Lunch', decidedAt: NOW.toISOString() });
    // A real answer stays: off never clears it.
    expect(off && 'scorecard' in off).toBe(false);
  });

  test('a marked step keeps the mark when moved; Ignore and Greenhouse drop it', () => {
    const marked = row({ decision: { milestone: 'ONSITE', label: 'Candidate Lunch', decidedAt: 'x', scorecard: false } });
    const rows = [marked, row({ kit: 'final interview', label: 'Final Interview', countsAt: 'FINAL' }), row({ kit: 'skip', label: 'Skip', decision: { milestone: 'ignore', decidedAt: 'x' }, countsAt: 'ignore' })];
    expect(decisionOf('m:FINAL', marked, rows, 'a', NOW)).toMatchObject({ milestone: 'FINAL', scorecard: false });
    expect(decisionOf('like:final interview', marked, rows, 'a', NOW)).toMatchObject({ milestone: 'FINAL', like: 'final interview', scorecard: false });
    const ignored = decisionOf('ignore', marked, rows, 'a', NOW);
    expect(ignored && 'scorecard' in ignored).toBe(false);
    const likeIgnored = decisionOf('like:skip', marked, rows, 'a', NOW);
    expect(likeIgnored?.milestone).toBe('ignore');
    expect(likeIgnored && 'scorecard' in likeIgnored).toBe(false);
    expect(decisionOf('gh', marked, rows, 'a', NOW)).toBeNull();
  });

  test('an unmarked step saves exactly what it did before', () => {
    const plain = row({});
    expect(decisionOf('m:FINAL', plain, [plain], 'a', NOW)).toStrictEqual({ label: 'Candidate Lunch', decidedAt: NOW.toISOString(), decidedBy: 'a', milestone: 'FINAL' });
    expect(decisionOf('ignore', plain, [plain], undefined, NOW)).toStrictEqual({ label: 'Candidate Lunch', decidedAt: NOW.toISOString(), milestone: 'ignore' });
  });

  test('a row is hosted only when marked and counting somewhere: Ignore wins', () => {
    expect(isHostedRow(row({ decision: { milestone: 'ONSITE', decidedAt: 'x', scorecard: false } }))).toBe(true);
    expect(isHostedRow(row({ decision: { milestone: 'FINAL', like: 'skip', decidedAt: 'x', scorecard: false }, countsAt: 'ignore' }))).toBe(false);
    expect(isHostedRow(row({ decision: { milestone: 'ONSITE', decidedAt: 'x' } }))).toBe(false);
    expect(isHostedRow(row({}))).toBe(false);
  });
});
