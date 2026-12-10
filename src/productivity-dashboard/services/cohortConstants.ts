/**
 * Shared by the forecasting engine and anything that must not import it
 * (the metrics worker cannot load forecastingService's own worker loader).
 */

/** A cohort is used once it has this many hires the fill clock measured (the isFallback boundary). */
export const MIN_COHORT_HIRES = 5;
