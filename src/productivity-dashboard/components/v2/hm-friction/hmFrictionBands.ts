// The HM friction page's bands, in one place so the page's colours and its
// help text cannot drift apart (guidance-03). These are the bands the page
// has always used; this file only names them.

/**
 * Median wait bands in hours: within `fast` is green, within `slow` amber,
 * longer red. Feedback runs from an interview to its scorecard; decision from
 * the last interview to an offer or a rejection.
 */
export const HM_LATENCY_BANDS: Record<'feedback' | 'decision', { fast: number; slow: number }> = {
  feedback: { fast: 24, slow: 48 },
  decision: { fast: 48, slow: 72 },
};

/** Time tax (the HM's waits as a share of the cycle), in percent: over `red` is red, over `amber` amber. */
export const TIME_TAX_BANDS = { red: 30, amber: 15 } as const;
