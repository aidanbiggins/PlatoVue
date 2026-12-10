/**
 * CR5 acceptance, read where the review asked (final verification,
 * 2026-09-30): the recruiter summary CSV's 'Follow-up Velocity (Median
 * Hours)' column, built from the real summaries, not only the kernel value.
 *
 *   one card for a repeated step   -> blank (unknown, never 13 and never 0)
 *   one card for a distinct step   -> 1
 */
import { buildEventIndex, calculateRecruiterSummaries } from '../metricsEngine';
import { buildRecruiterSummaryCSV } from '../exportService';
import { normalizeEventStages } from '../stageNormalization';
import { req, cand, interview, card, CONFIG, USERS, sep, RANGE_NOW } from '../__fixtures__/productivityFixtures';
import type { Event } from '../../types/entities';

const COLUMN = 'Follow-up Velocity (Median Hours)';
const openReq = req({ req_id: 'open', recruiter_id: 'rec-1' });
const person = cand({ candidate_id: 'person', req_id: 'open', current_stage: 'FINAL' });

/** The column's cell on rec-1's row of the exported CSV. */
function exportedFollowUp(events: Event[]): string {
  const summaries = calculateRecruiterSummaries(
    [openReq], [person], events, normalizeEventStages(events, CONFIG.stageMapping), USERS,
    RANGE_NOW, CONFIG, new Map(), new Map(), buildEventIndex(events),
  );
  const [header, ...rows] = buildRecruiterSummaryCSV(summaries).split('\n').map(line => line.split(','));
  const column = header.indexOf(COLUMN);
  expect(column).toBeGreaterThanOrEqual(0);
  const row = rows.find(cells => cells[0] === 'rec-1');
  expect(row).toBeDefined();
  return row![column];
}

describe(`the exported '${COLUMN}' column`, () => {
  it('is blank when one card fits two sittings of the same step', () => {
    const sittingOne = interview('sitting-1', 'person', 'open', 'FINAL', sep(1, 10), { step: 202, interviewers: ['hm-1'] });
    const sittingTwo = interview('sitting-2', 'person', 'open', 'FINAL', sep(2, 10), { step: 202, interviewers: ['hm-1'] });
    const lateCard = card('card-late', 'person', 'open', sep(2, 11), 'hm-1', 202);
    for (const events of [[sittingOne, sittingTwo, lateCard], [lateCard, sittingTwo, sittingOne]]) {
      expect(exportedFollowUp(events)).toBe('');
    }
  });

  it('is 1 when the card names the second interview\'s own step', () => {
    const first = interview('first', 'person', 'open', 'HM_SCREEN', sep(1, 10), { step: 101, interviewers: ['hm-1'] });
    const second = interview('second', 'person', 'open', 'FINAL', sep(2, 10), { step: 202, interviewers: ['hm-1'] });
    const cardForSecond = card('card-second', 'person', 'open', sep(2, 11), 'hm-1', 202);
    for (const events of [[first, second, cardForSecond], [cardForSecond, second, first]]) {
      expect(exportedFollowUp(events)).toBe('1');
    }
  });
});
