/**
 * The questions the canvas's rail offers. The rail is the one menu of
 * starters: the empty thread does not repeat them in other words.
 *
 * These are the ten the Ask page shipped, in the six groups it grouped them
 * by. They are here rather than inline because the drawer's "ask next" chips
 * and the browser review script both name them, and a starter that does not
 * exist is a dead button.
 */

export interface StarterQuestion {
  category: string;
  question: string;
}

export const STARTER_QUESTIONS: StarterQuestion[] = [
  { category: 'Health', question: "What needs attention this week?" },
  { category: 'Health', question: 'What are my top risks?' },
  { category: 'Actions', question: 'What actions should I take today?' },
  // Not "What is driving time to offer?": no pack carries the explain
  // drivers it needs, so with no AI key it could only say "not supplied".
  { category: 'Metrics', question: 'What is our median time to fill?' },
  { category: 'Metrics', question: 'Which hiring managers are slowest to give feedback?' },
  { category: 'Pipeline', question: 'Which reqs are stalled?' },
  { category: 'Pipeline', question: 'What is my forecast gap?' },
  { category: 'Analysis', question: 'How is my pipeline velocity?' },
  { category: 'Analysis', question: 'How is my source mix performing?' },
  { category: 'Team', question: 'How is recruiter capacity looking?' },
];

/**
 * Offered only while the workspace pack has Juicebox outreach to answer
 * from (pack.outreach.status 'ok'): a starter that can only say "not
 * connected" is a dead button.
 */
export const OUTREACH_STARTER: StarterQuestion = { category: 'Analysis', question: 'How is our Juicebox outreach doing?' };

/** The starters in group order, each group keeping the order above. */
export function groupStarters(questions: StarterQuestion[] = STARTER_QUESTIONS): [string, StarterQuestion[]][] {
  const groups = new Map<string, StarterQuestion[]>();
  for (const item of questions) {
    const existing = groups.get(item.category);
    if (existing) existing.push(item);
    else groups.set(item.category, [item]);
  }
  return Array.from(groups.entries());
}
