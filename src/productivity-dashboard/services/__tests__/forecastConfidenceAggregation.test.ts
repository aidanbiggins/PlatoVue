// Unit tests for aggregateForecastConfidence.
//
// Replaces the pre-W4 hardcoded `confidenceLevel: 'MEDIUM'` in
// forecastingService:aggregateCandidateForecasts. The role-level forecast
// must reflect both per-candidate confidence (floor) and sample-size
// realities (pipeline depth + simulation success rate).

import { aggregateForecastConfidence } from '../forecastConfidenceAggregation';
import type { ForecastResult } from '../probabilisticEngine';

function fr(level: 'HIGH' | 'MEDIUM' | 'LOW'): ForecastResult {
  const d = new Date();
  return {
    p10Date: d,
    p50Date: d,
    p90Date: d,
    simulatedDays: [1],
    confidenceLevel: level,
    debug: { iterations: 1000, seed: 'test' },
  };
}

describe('aggregateForecastConfidence', () => {
  it('returns LOW when fewer than 3 valid candidates contributed', () => {
    expect(aggregateForecastConfidence([], 1000, 0)).toBe('LOW');
    expect(aggregateForecastConfidence([fr('HIGH')], 1000, 1000)).toBe('LOW');
    expect(aggregateForecastConfidence([fr('HIGH'), fr('HIGH')], 1000, 1000)).toBe('LOW');
  });

  it('returns LOW when fewer than 50% of iterations produced a fill', () => {
    const results = [fr('HIGH'), fr('HIGH'), fr('HIGH'), fr('HIGH')];
    expect(aggregateForecastConfidence(results, 1000, 400)).toBe('LOW');
  });

  it('floors to LOW when any per-candidate confidence is LOW', () => {
    const results = [fr('HIGH'), fr('HIGH'), fr('LOW'), fr('HIGH')];
    expect(aggregateForecastConfidence(results, 1000, 800)).toBe('LOW');
  });

  it('floors to MEDIUM when any per-candidate confidence is MEDIUM and none are LOW', () => {
    const results = [fr('HIGH'), fr('MEDIUM'), fr('HIGH'), fr('HIGH')];
    expect(aggregateForecastConfidence(results, 1000, 800)).toBe('MEDIUM');
  });

  it('returns HIGH only when enough candidates, high success rate, and all per-candidate HIGH', () => {
    const results = [fr('HIGH'), fr('HIGH'), fr('HIGH'), fr('HIGH')];
    expect(aggregateForecastConfidence(results, 1000, 900)).toBe('HIGH');
  });

  it('sample-size floor wins over HIGH per-candidate scores', () => {
    // 2 candidates, all HIGH → still LOW due to thin pipeline
    const results = [fr('HIGH'), fr('HIGH')];
    expect(aggregateForecastConfidence(results, 1000, 1000)).toBe('LOW');
  });

  it('success-rate floor wins over HIGH per-candidate scores', () => {
    // 5 candidates all HIGH, but only 20% of sims converged → LOW
    const results = [fr('HIGH'), fr('HIGH'), fr('HIGH'), fr('HIGH'), fr('HIGH')];
    expect(aggregateForecastConfidence(results, 1000, 200)).toBe('LOW');
  });

  it('tolerates iterations === 0 (degenerate case) without dividing by zero', () => {
    const results = [fr('HIGH'), fr('HIGH'), fr('HIGH')];
    // iterations=0 short-circuits the success-rate check; per-candidate scores
    // still apply.
    expect(aggregateForecastConfidence(results, 0, 0)).toBe('HIGH');
  });
});
