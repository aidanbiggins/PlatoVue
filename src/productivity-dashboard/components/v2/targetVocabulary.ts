/**
 * One vocabulary for a rate or a duration set against its target.
 *
 * The Command Center funnel (pass rates) and the Pipeline health card (pass
 * rates and stage days) used to name the same four states differently
 * (Above / On track / Below / Critical against Ahead / On track / Behind /
 * Critical) and drew "on track" in two colours. Both now read this: the four
 * states, their words, their one colour each, and the one sentence that counts
 * the stages that miss. The grading itself is getPerformanceStatus
 * (types/pipelineTypes.ts); nothing here decides a state.
 */

import type { PerformanceStatus } from '../../types/pipelineTypes';

export type TargetState = 'meets' | 'near' | 'behind' | 'critical';

/** Best first, the order a legend reads in. */
export const TARGET_STATES: ReadonlyArray<TargetState> = ['meets', 'near', 'behind', 'critical'];

export const TARGET_STATE_LABEL: Record<TargetState, string> = {
  meets: 'Meets target',
  near: 'Near target',
  behind: 'Behind',
  critical: 'Critical',
};

/** What each state means, for a hover: the grading in the card's own words. */
export const TARGET_STATE_MEANING: Record<TargetState, string> = {
  meets: 'At or better than the target',
  near: 'Misses the target but sits inside the tolerance',
  behind: 'Past the tolerance',
  critical: 'Past the limit',
};

/** One colour per state, the same in the funnel and on the card. */
export const TARGET_STATE_DOT: Record<TargetState, string> = {
  meets: 'bg-success',
  near: 'bg-info',
  behind: 'bg-warning',
  critical: 'bg-destructive',
};

export const TARGET_STATE_TEXT: Record<TargetState, string> = {
  meets: 'text-success',
  near: 'text-info',
  behind: 'text-warning',
  critical: 'text-destructive',
};

/** The state a graded status stands for; an ungraded stage ('no-data') has none. */
export function targetStateOf(status: PerformanceStatus): TargetState | null {
  switch (status) {
    case 'ahead': return 'meets';
    case 'on-track': return 'near';
    case 'behind': return 'behind';
    case 'critical': return 'critical';
    default: return null;
  }
}

/**
 * "2 of 4 stages slower than target (1 near target)": how many measured stages
 * run over their target, and how many of those are still inside the tolerance.
 */
export function slowerThanTargetLine(measured: number, over: number, nearTarget: number): string {
  const head = `${over} of ${measured} ${measured === 1 ? 'stage' : 'stages'} slower than target`;
  return nearTarget > 0 ? `${head} (${nearTarget} near target)` : head;
}
