/**
 * Interview steps and milestones (docs/interview-steps-2026-10-11.md).
 *
 * A step is a Greenhouse interview kit, compared by normalizeKitName. A
 * milestone is one of the four interview stages every number counts at. An
 * admin maps a step to a milestone or ignores it (DashboardConfig.interviewSteps);
 * a step with no answer counts at the stage Greenhouse placed it.
 */
import type { DashboardConfig, InterviewMilestone, InterviewStepMap } from '../types/config';

/** A kit name as every step rule compares it: trimmed and case-folded; null when there is none. Server SQL: lower(btrim(...)). */
export function normalizeKitName(name: unknown): string | null {
  if (typeof name !== 'string') return null;
  const key = name.trim().toLowerCase();
  return key ? key : null;
}

/**
 * Where a step counts by the admin's mapping: a milestone, 'ignore', or null
 * when the mapping says nothing (count at Greenhouse's stage). A step counted
 * "like" another takes that step's own answer, one hop: a target that is
 * itself "like" a third gives its stored milestone. When the target has no
 * answer of its own, the step keeps the milestone saved with it (where the
 * target counted when the admin chose). A step like itself says nothing.
 */
export function stepMilestoneOf(kit: string | null | undefined, steps: Readonly<InterviewStepMap> | undefined): InterviewMilestone | 'ignore' | null {
  if (!steps) return null;
  const key = normalizeKitName(kit);
  if (!key) return null;
  const decision = steps[key];
  if (!decision) return null;
  if (decision.like) {
    if (decision.like === key) return null;
    const target = steps[decision.like];
    return target ? target.milestone : decision.milestone;
  }
  return decision.milestone;
}

/**
 * Whether a step's sittings are owed scorecards: false only when the step's
 * own answer says no scorecard (a hosted step: a lunch, a meet and greet, a
 * walk-out). A step "like" a hosted one still expects them: the flag is the
 * step's own, never taken from another.
 */
export function stepExpectsScorecard(kit: string | null | undefined, steps: Readonly<InterviewStepMap> | undefined): boolean {
  if (!steps) return true;
  const key = normalizeKitName(kit);
  if (!key) return true;
  return steps[key]?.scorecard !== false;
}

/**
 * A hosted step: no scorecard expected, placed at a milestone. Its sittings
 * stay on the calendar as the record of who covered them and count as no
 * interview anywhere. A step whose answer resolves to 'ignore' is ignored,
 * not hosted, whatever its flag says.
 */
export function isHostedStep(kit: string | null | undefined, steps: Readonly<InterviewStepMap> | undefined): boolean {
  return !stepExpectsScorecard(kit, steps) && stepMilestoneOf(kit, steps) !== 'ignore';
}

const ANY_HOSTED = new WeakMap<object, boolean>();
/** Whether any step is hosted (isHostedStep; cached per mapping object). */
export function anyHostedStep(steps: Readonly<InterviewStepMap> | undefined): boolean {
  if (!steps) return false;
  let known = ANY_HOSTED.get(steps);
  if (known === undefined) {
    known = Object.keys(steps).some(kit => isHostedStep(kit, steps));
    ANY_HOSTED.set(steps, known);
  }
  return known;
}

/** Whether any step carries an answer. */
export function hasStepAnswers(steps: Readonly<InterviewStepMap> | undefined): boolean {
  return !!steps && Object.keys(steps).length > 0;
}

/**
 * The mapping as one stable string: what changes when, and only when, a
 * number could change (milestone and like per step, both always, since a
 * "like" step falls back to its own milestone; and whether a scorecard is
 * expected, written only for a hosted step so every other string stays as it
 * was; labels and who decided do not move a number). Empty when nothing is
 * mapped.
 */
export function interviewStepsFingerprint(steps: Readonly<InterviewStepMap> | undefined): string {
  if (!hasStepAnswers(steps)) return '';
  return Object.keys(steps as InterviewStepMap).sort()
    // Both fields: a step "like" another keeps its own milestone for when
    // that step has no answer, so a change to either can move a number.
    // A hosted step's mark follows a control character: `like` is a free
    // kit name, so no printable mark could be told apart from one.
    .map(kit => { const d = (steps as InterviewStepMap)[kit]; return `${kit}=${d.milestone}~${d.like ?? ''}${d.scorecard === false ? '\u0002hosted' : ''}`; })
    .join('\u0001');
}

/** Same mapping by content, as a cache keyed on the sitting rule compares it. */
export function sameInterviewSteps(a: Readonly<InterviewStepMap> | undefined, b: Readonly<InterviewStepMap> | undefined): boolean {
  return a === b || interviewStepsFingerprint(a) === interviewStepsFingerprint(b);
}

/**
 * The org's sitting rules, read from its config the one way every caller
 * reads them: scorecard-only interviews count unless turned off, weeks in
 * the org's zone, and the step mapping.
 */
export function sittingRuleOptionsOf(
  config: Pick<DashboardConfig, 'countScorecardOnlyInterviews' | 'timezone' | 'interviewSteps'> | null | undefined,
  bookedKits?: ReadonlySet<string>,
): { countScorecardOnly: boolean; timezone: string | undefined; interviewSteps: InterviewStepMap | undefined; bookedKits?: ReadonlySet<string> } {
  const options: { countScorecardOnly: boolean; timezone: string | undefined; interviewSteps: InterviewStepMap | undefined; bookedKits?: ReadonlySet<string> } = {
    countScorecardOnly: config?.countScorecardOnlyInterviews ?? true,
    timezone: config?.timezone,
    interviewSteps: hasStepAnswers(config?.interviewSteps) ? config?.interviewSteps : undefined,
  };
  if (bookedKits) options.bookedKits = bookedKits;
  return options;
}
