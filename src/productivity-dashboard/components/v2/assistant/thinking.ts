/**
 * What the assistant says while it is working.
 *
 * A pending answer is dead air unless the copy says who is working on it. The
 * quick lane is one cheap call, so it says so and names the model. The deep
 * lane makes up to three — plan, answer, repair — so its phrases walk those
 * steps behind the deep model's name, and a user watching a 30-second deep
 * dive can see it is still moving.
 *
 * Without a configured model (AI off, answering from the built-in fact pack)
 * there is no name to give, so the phrases stay generic rather than lying.
 */

import type { AssistantLane } from '../../../types/assistantTypes';

/** The model name without the vendor path or the release date. */
export function shortModelName(model: string | null | undefined): string | null {
  if (!model) return null;
  const bare = model.split('/').pop() ?? model;
  return bare.replace(/-(?:latest|\d{8})$/, '') || null;
}

/** The quick lane with no model to name. */
const QUICK_PHRASES = ['Reading the page…', 'Checking the numbers…', 'Writing…'];

/** The deep lane's three calls, in the order it makes them. */
const DEEP_STEPS = ['Planning…', 'Reading the data…', 'Writing…'];

/**
 * The phrases to rotate under a pending turn.
 *
 * @param lane - which lane the turn is running on
 * @param model - that lane's model id, or null when none is configured
 */
export function thinkingPhrases(lane: AssistantLane, model: string | null | undefined): string[] {
  const name = shortModelName(model);
  if (lane === 'deep') return name ? DEEP_STEPS.map((step) => `${name} · ${step}`) : DEEP_STEPS;
  return name ? [`Asking ${name}…`] : QUICK_PHRASES;
}
