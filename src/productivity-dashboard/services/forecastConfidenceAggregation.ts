// Confidence aggregation for role-level forecasts.
//
// Extracted from forecastingService.ts so it can be unit-tested without
// loading that module (which has `new Worker(new URL(..., import.meta.url))`
// at top level — unreachable under Jest).

import type { ForecastResult } from './probabilisticEngine';

/**
 * Aggregate confidence levels from per-candidate forecasts into a single
 * role-level confidence signal.
 *
 * Floors (any triggers LOW regardless of per-candidate scores):
 *   - Fewer than 3 candidates contributing → LOW (pipeline too thin for a
 *     meaningful Monte Carlo aggregate).
 *   - Fewer than 50% of iterations produced a valid fill → LOW (most sims
 *     failed to converge — the aggregate is noise).
 * Otherwise: take the floor of per-candidate confidences (any LOW → LOW,
 * else any MEDIUM → MEDIUM, else HIGH).
 */
export function aggregateForecastConfidence(
  validResults: ForecastResult[],
  iterations: number,
  roleOutcomeCount: number
): 'HIGH' | 'MEDIUM' | 'LOW' {
  if (validResults.length < 3) return 'LOW';
  if (iterations > 0 && roleOutcomeCount / iterations < 0.5) return 'LOW';
  if (validResults.some(r => r.confidenceLevel === 'LOW')) return 'LOW';
  if (validResults.some(r => r.confidenceLevel === 'MEDIUM')) return 'MEDIUM';
  return 'HIGH';
}
