/**
 * The names On-track's Show your work gives its two cohort counts.
 *
 * A leaf module with no imports: the plan service writes these keys and the
 * drawer reads them, and component tests that mock the service still see
 * the real strings.
 */
export const SAMPLE_SIZE_KEYS = {
  /** Closed requisitions in the cohort: a population, not the fill-time n. */
  closedReqs: 'Closed requisitions in cohort',
  /** Hires the fill clock could measure: the n behind the TTF numbers, the one the Hiring blueprint prints. */
  measuredHires: 'Measured hires (fill time)',
} as const;
