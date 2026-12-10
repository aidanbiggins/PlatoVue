/**
 * The one choice an admin makes per interview step, as the Settings page and
 * the in-app question both offer it (docs/interview-steps-2026-10-11.md):
 *   1. count it as its own step at a milestone,
 *   2. count it like another step,
 *   3. ignore it,
 * or, in Settings, leave it at Greenhouse's stage (no answer). Beside that,
 * a step that counts somewhere can be marked "No scorecard" (a hosted step:
 * a lunch, a meet and greet, a walk-out), saved as `scorecard: false`.
 */
import type { SelectOption } from '../../common/controls';
import type { InterviewMilestone, InterviewStepDecision } from '../../../types/config';
import { CALENDAR_STAGE_LABEL } from '../../../services/interviewCalendarService';
import type { InterviewStepRow } from '../../../services/interviewStepInventory';

export const MILESTONES: InterviewMilestone[] = ['SCREEN', 'HM_SCREEN', 'ONSITE', 'FINAL'];
export const GREENHOUSE_CHOICE = 'gh';
export const IGNORE_CHOICE = 'ignore';
const MILESTONE_PREFIX = 'm:';
const LIKE_PREFIX = 'like:';

/** Where a step counts, in words. */
export function countsAtLabel(countsAt: InterviewStepRow['countsAt']): string {
  if (countsAt === 'ignore') return 'Not counted (ignored)';
  if (!countsAt) return 'Not counted (no stage)';
  return CALENDAR_STAGE_LABEL[countsAt];
}

const AS_A: Record<InterviewMilestone, string> = {
  SCREEN: 'a recruiter screen',
  HM_SCREEN: 'an HM screen',
  ONSITE: 'an onsite',
  FINAL: 'a final interview',
};

/** Where a step counts, as the end of a sentence: "counts as an HM screen", "is ignored". */
export function countsAtPhrase(countsAt: InterviewStepRow['countsAt']): string {
  if (countsAt === 'ignore') return 'is ignored';
  if (!countsAt) return 'is not counted';
  return `counts as ${AS_A[countsAt]}`;
}

/** A hosted step: its own answer says no scorecard, and it counts somewhere (Ignore wins). */
export function isHostedRow(row: Pick<InterviewStepRow, 'decision' | 'countsAt'>): boolean {
  return row.decision?.scorecard === false && row.countsAt !== 'ignore';
}

/** Where a hosted step sits, as the end of a sentence: "is now hosted at an onsite, with no scorecard". */
export function hostedAtPhrase(milestone: InterviewMilestone): string {
  return `is now hosted at ${AS_A[milestone]}, with no scorecard`;
}

/**
 * A saved answer, as this page reads it. `markedOnly: true` says its
 * milestone is only the fallback the No scorecard mark saved on a step that
 * had no answer: where the step counted then. Taking the mark off clears the
 * answer again, so the step goes back to Greenhouse's stage (and to Needs
 * your answer when it qualifies). Absent on every other answer. It moves no
 * number, so the mapping's fingerprint leaves it out.
 */
export type StepAnswer = InterviewStepDecision & { markedOnly?: true };

/**
 * The answer that marks a step "No scorecard" (on) or takes the mark off.
 * On a step with no answer it saves where the step counts now, marked as
 * that fallback (`markedOnly`), as a "like" answer stores a fallback; off on
 * such an answer clears it (null: Greenhouse's stage). Undefined when there
 * is nothing to save: on, for a step that counts nowhere or is ignored; off,
 * for a step not marked.
 */
export function noScorecardDecisionOf(row: InterviewStepRow, on: boolean, decidedBy: string | undefined, now = new Date()): StepAnswer | null | undefined {
  if (on ? !row.countsAt || row.countsAt === 'ignore' : row.decision?.scorecard !== false) return undefined;
  const saved = row.decision as StepAnswer | null;
  if (!on && saved?.markedOnly) return null;
  const answer: StepAnswer = saved ?? { label: row.label, milestone: row.countsAt as InterviewMilestone, decidedAt: '', markedOnly: true };
  const { scorecard: _was, decidedBy: _by, markedOnly, ...kept } = answer;
  return { ...kept, decidedAt: now.toISOString(), ...(decidedBy ? { decidedBy } : {}), ...(on ? { scorecard: false as const, ...(markedOnly ? { markedOnly } : {}) } : {}) };
}

/** The choice a saved answer stands for. */
export function choiceOf(decision: InterviewStepDecision | null): string {
  // A step only marked "No scorecard" still counts where Greenhouse puts it.
  if (!decision || (decision as StepAnswer).markedOnly) return GREENHOUSE_CHOICE;
  if (decision.like) return `${LIKE_PREFIX}${decision.like}`;
  if (decision.milestone === 'ignore') return IGNORE_CHOICE;
  return `${MILESTONE_PREFIX}${decision.milestone}`;
}

/**
 * The answer a choice saves; null clears the answer (Greenhouse's stage).
 * A "like" answer stores where the other step counts now, which it keeps if
 * that step is later left without an answer of its own. A step marked "No
 * scorecard" keeps the mark when it moves to another milestone or step;
 * Ignore and Greenhouse's stage drop it. A choice is a real answer, so it
 * never carries `markedOnly`.
 */
export function decisionOf(choice: string, row: InterviewStepRow, rows: readonly InterviewStepRow[], decidedBy: string | undefined, now = new Date()): InterviewStepDecision | null {
  const base = { label: row.label, decidedAt: now.toISOString(), ...(decidedBy ? { decidedBy } : {}) };
  const hosted = row.decision?.scorecard === false ? { scorecard: false as const } : {};
  if (choice === GREENHOUSE_CHOICE) return null;
  if (choice === IGNORE_CHOICE) return { ...base, milestone: 'ignore' };
  if (choice.startsWith(MILESTONE_PREFIX)) return { ...base, milestone: choice.slice(MILESTONE_PREFIX.length) as InterviewMilestone, ...hosted };
  if (choice.startsWith(LIKE_PREFIX)) {
    const like = choice.slice(LIKE_PREFIX.length);
    const target = rows.find(r => r.kit === like);
    const milestone = target?.countsAt ?? 'ignore';
    return { ...base, milestone, like, ...(milestone === 'ignore' ? {} : hosted) };
  }
  return null;
}

/**
 * The options for one step. Steps it can be counted like: every other step
 * that counts somewhere or is ignored, except one already counted like this
 * step (that would be a loop).
 */
export function choiceOptions(row: InterviewStepRow, rows: readonly InterviewStepRow[], options: { greenhouse: boolean }): SelectOption[] {
  const out: SelectOption[] = [];
  if (options.greenhouse) {
    out.push({
      value: GREENHOUSE_CHOICE,
      label: row.greenhouseStage ? `Greenhouse: ${CALENDAR_STAGE_LABEL[row.greenhouseStage]}` : 'Greenhouse: not counted',
      hint: row.greenhouseStage ? 'The stage Greenhouse places it' : 'Greenhouse places it at no interview stage',
    });
  }
  for (const m of MILESTONES) {
    out.push({ value: `${MILESTONE_PREFIX}${m}`, label: CALENDAR_STAGE_LABEL[m], group: 'Its own step, counted as' });
  }
  for (const other of rows) {
    if (other.kit === row.kit || other.decision?.like === row.kit || !other.countsAt) continue;
    out.push({ value: `${LIKE_PREFIX}${other.kit}`, label: other.label, hint: countsAtLabel(other.countsAt), group: 'Count it like' });
  }
  out.push({ value: IGNORE_CHOICE, label: 'Ignore it', hint: 'Counted in no interview number', group: 'Or' });
  return out;
}
