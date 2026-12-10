/**
 * The week board pins its day headers when the grid fits its card, measured
 * (10rem stage column + 8.5rem per day), not counted: a week with weekend
 * columns still fits a wide card. And the short "needs a look" line the day
 * view shares with the week board.
 */
import { boardFits } from '../WeekBoard';
import { flagLine } from '../calendarFormat';
import type { VisitFlags } from '../../../../services/interviewCalendarService';

describe('boardFits', () => {
  it('fits five days in 52.5rem and seven in 69.5rem', () => {
    expect(boardFits(840, 5)).toBe(true);
    expect(boardFits(839, 5)).toBe(false);
    expect(boardFits(1112, 7)).toBe(true);
    expect(boardFits(1111, 7)).toBe(false);
  });

  it('pins a week with weekend columns when the card is wide enough', () => {
    expect(boardFits(1200, 7)).toBe(true);
  });

  it('follows the root font size', () => {
    expect(boardFits(1112, 7, 18)).toBe(false);
    expect(boardFits(1251, 7, 18)).toBe(true);
  });

  it('never pins an unmeasured board', () => {
    expect(boardFits(0, 5)).toBe(false);
  });
});

describe('flagLine', () => {
  const none: VisitFlags = { inexperienced: 0, declined: 0, awaitingReply: 0, overdueScorecards: 0, lapsed: 0, rescheduled: 0, noInterviewers: 0 };

  it('is null when nothing needs a look', () => {
    expect(flagLine({ ...none, awaitingReply: 2, rescheduled: 1 })).toBeNull();
  });

  it('names the first reason and counts the rest', () => {
    expect(flagLine({ ...none, declined: 1 })).toBe('Invite declined');
    // The card-length wording fits an 8.5rem day column; the chips and the drawer keep the longer words.
    expect(flagLine({ ...none, inexperienced: 1, overdueScorecards: 3, noInterviewers: 1 })).toBe('No experienced panel +2');
    expect(flagLine({ ...none, noInterviewers: 1 })).toBe('No interviewer');
  });
});
