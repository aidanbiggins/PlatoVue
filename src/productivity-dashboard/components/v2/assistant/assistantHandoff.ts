/**
 * A question the drawer passes to the `/ask` canvas.
 *
 * Without a model, the guided answers to a typed question are the workspace
 * intents, and only the canvas holds the workspace pack. So the drawer, asked
 * a question it cannot answer about its page, hands the question over and
 * navigates; the canvas asks it once its pack is in scope. The page's own
 * conversation goes along as "Continuing from", so nothing is lost.
 *
 * One slot, read once. A handoff the canvas never picked up (the navigation
 * did not happen) expires rather than surprising the next visit.
 */

import type { AssistantLane } from '../../../types/assistantTypes';

interface Handoff {
  question: string;
  lane: AssistantLane;
  at: number;
}

/** Long enough for a lazy route to load on a slow phone; short enough not to linger. */
const HANDOFF_TTL_MS = 15_000;

let pending: Handoff | null = null;

export function handOffQuestion(question: string, lane: AssistantLane): void {
  const trimmed = question.trim();
  pending = trimmed ? { question: trimmed, lane, at: Date.now() } : null;
}

/** The handed-off question, if one is waiting and fresh. Clears the slot. */
export function takeHandedOffQuestion(): { question: string; lane: AssistantLane } | null {
  const handoff = pending;
  pending = null;
  if (!handoff || Date.now() - handoff.at > HANDOFF_TTL_MS) return null;
  return { question: handoff.question, lane: handoff.lane };
}
