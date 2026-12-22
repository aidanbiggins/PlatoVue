/**
 * @jest-environment <rootDir>/src/productivity-dashboard/evals/askEval/utcEnvironment.js
 */
/**
 * The shrink-to-base fit: calibrated odds pass through, noise collapses to
 * the base rate, overconfident odds are pulled in with their order kept, and
 * held-out months are scored by fits that never saw them.
 */
import { applyAcceptanceCalibration, applyOddsCalibration, fitOddsCalibration, monthOf, oddsCalibrationStatus, scoreHeldOut, type CalibrationPair, type OddsCalibrationFit } from '../forecastCalibration';
import { PROJECTION_COHORT_MINIMUM } from '../openReqProjection';

const month = (m: number) => new Date(Date.UTC(2026, m, 10));

/** `filled` of `count` pairs at these odds filled, spread over the given months. */
function level(odds: number, count: number, filled: number, months: number[] = [0]): CalibrationPair[] {
  return Array.from({ length: count }, (_, i) => ({ odds, outcome: (i < filled ? 1 : 0) as 0 | 1, asOf: month(months[i % months.length]) }));
}

describe('fitOddsCalibration', () => {
  test('perfectly calibrated odds: weight 1, mapping unchanged', () => {
    const pairs = [0.1, 0.3, 0.5, 0.7, 0.9].flatMap(odds => level(odds, 10, Math.round(odds * 10)));
    const fit = fitOddsCalibration(pairs);
    expect(fit.method).toBe('shrink-to-base');
    expect(fit.weight).toBeCloseTo(1, 10);
    expect(fit.base).toBeCloseTo(0.5, 10);
    expect(fit.meanSaid).toBeCloseTo(0.5, 10);
    for (const odds of [0.05, 0.3, 0.62, 0.95]) expect(applyOddsCalibration(odds, fit)).toBeCloseTo(odds, 10);
  });

  test('pure noise: weight 0, every role gets the base rate', () => {
    const pairs = [0.1, 0.4, 0.6, 0.9].flatMap(odds => level(odds, 10, 2));
    const fit = fitOddsCalibration(pairs);
    expect(fit.weight).toBeCloseTo(0, 10);
    expect(fit.base).toBeCloseTo(0.2, 10);
    for (const odds of [0, 0.4, 1]) expect(applyOddsCalibration(odds, fit)).toBeCloseTo(0.2, 10);
  });

  test('odds that run high are pulled toward the base rate, in the same order', () => {
    // Said 10% / 50% / 90%; filled 0% / 20% / 40%: slope 0.5.
    const pairs = [...level(0.1, 10, 0), ...level(0.5, 10, 2), ...level(0.9, 10, 4)];
    const fit = fitOddsCalibration(pairs);
    expect(fit.weight).toBeCloseTo(0.5, 10);
    expect(fit.base).toBeCloseTo(0.2, 10);
    const [low, mid, high] = [0.1, 0.5, 0.9].map(odds => applyOddsCalibration(odds, fit));
    expect(low).toBeLessThan(mid);
    expect(mid).toBeLessThan(high);
    expect(high).toBeCloseTo(0.4, 10);
    expect(high).toBeLessThan(0.9);
    expect(Math.abs(high - fit.base)).toBeLessThan(Math.abs(0.9 - fit.base));
  });

  test('the weight is clipped to 0..1, and identical odds give weight 0', () => {
    // Filled only at the higher odds: a slope of 5 is clipped to 1.
    expect(fitOddsCalibration([...level(0.4, 10, 0), ...level(0.6, 10, 10)]).weight).toBe(1);
    // Higher odds filled less often: a negative slope is clipped to 0.
    expect(fitOddsCalibration([...level(0.2, 10, 8), ...level(0.8, 10, 1)]).weight).toBe(0);
    expect(fitOddsCalibration(level(0.7, 10, 3)).weight).toBe(0);
  });

  test('corrected odds are clipped at 0 and 1', () => {
    const fit = (base: number, meanSaid: number): OddsCalibrationFit => ({ method: 'shrink-to-base', base, meanSaid, weight: 1, n: 40, months: [], acceptanceScale: null });
    expect(applyOddsCalibration(0.9, fit(0.9, 0.1))).toBe(1);
    expect(applyOddsCalibration(0.1, fit(0.05, 0.9))).toBe(0);
  });

  test('expected acceptances are scaled by actual ÷ expected over settled pairs', () => {
    const at = month(0);
    const pairs: CalibrationPair[] = [
      { odds: 0.8, outcome: 1, asOf: at, expected: 4, accepted: 3, settled: true },
      { odds: 0.6, outcome: 0, asOf: at, expected: 6, accepted: 3, settled: true },
      // Not settled: its acceptances may still grow, so it is left out of the scale.
      { odds: 0.5, outcome: 0, asOf: at, expected: 5, accepted: 0, settled: false },
    ];
    const fit = fitOddsCalibration(pairs);
    expect(fit.acceptanceScale).toBeCloseTo(0.6, 10);
    expect(applyAcceptanceCalibration(2, fit)).toBeCloseTo(1.2, 10);
    expect(fitOddsCalibration([{ odds: 0.5, outcome: 0, asOf: at, expected: 0, accepted: 0, settled: true }]).acceptanceScale).toBeNull();
    expect(applyAcceptanceCalibration(2, { ...fit, acceptanceScale: null })).toBe(2);
  });

  test('counts the pairs and their calendar months', () => {
    const fit = fitOddsCalibration([...level(0.5, 3, 1, [2]), ...level(0.5, 3, 1, [0, 5])]);
    expect(fit.n).toBe(6);
    expect(fit.months).toEqual(['2026-01', '2026-03', '2026-06']);
    expect(monthOf(month(11))).toBe('2026-12');
  });
});

describe('scoreHeldOut', () => {
  const overconfident = (months: number[]) => [...level(0.1, 20, 0, months), ...level(0.5, 20, 4, months), ...level(0.9, 20, 8, months)];

  test('scores each month with a fit made without it, overall and by month', () => {
    const pairs = overconfident([0, 1, 2, 3]);
    const scored = scoreHeldOut(pairs);
    expect(scored.byMonth.map(m => m.month)).toEqual(['2026-01', '2026-02', '2026-03', '2026-04']);
    expect(scored.overall.n).toBe(pairs.length);
    expect(scored.byMonth.reduce((sum, m) => sum + m.n, 0)).toBe(pairs.length);
    expect(scored.overall.brierCorrected!).toBeLessThan(scored.overall.brierRaw!);
    expect(scored.overall.brierCorrected!).toBeLessThanOrEqual(scored.overall.brierBase!);
  });

  test('no leakage: a month\'s own outcomes never reach its prediction or its base rate', () => {
    const pairs = overconfident([0, 1, 2]);
    const held = scoreHeldOut(pairs);
    // Flip every outcome in February: February's predictions must not move.
    const flipped = pairs.map(pair => (monthOf(pair.asOf) === '2026-02' ? { ...pair, outcome: (1 - pair.outcome) as 0 | 1 } : pair));
    const again = scoreHeldOut(flipped);
    pairs.forEach((pair, i) => {
      if (monthOf(pair.asOf) === '2026-02') expect(again.predictions[i]).toEqual(held.predictions[i]);
    });
    // And each prediction is exactly the fit on the other months.
    const training = pairs.filter(pair => monthOf(pair.asOf) !== '2026-02');
    const fit = fitOddsCalibration(training);
    const index = pairs.findIndex(pair => monthOf(pair.asOf) === '2026-02' && pair.odds === 0.9);
    expect(held.predictions[index]).toEqual({ corrected: applyOddsCalibration(0.9, fit), base: fit.base });
  });

  test('a single month cannot be held out against anything', () => {
    const scored = scoreHeldOut(overconfident([0]));
    expect(scored.byMonth).toEqual([]);
    expect(scored.overall).toEqual({ n: 0, brierRaw: null, brierCorrected: null, brierBase: null });
  });
});

describe('oddsCalibrationStatus', () => {
  test('below the projection\'s own cohort minimum: not checked', () => {
    const pairs = [...level(0.9, PROJECTION_COHORT_MINIMUM - 1, 3, [0, 1, 2])];
    expect(oddsCalibrationStatus(pairs)).toBe('not_checked');
  });

  test('enough pairs and the correction wins on held-out months: checked', () => {
    const pairs = [...level(0.1, 20, 0, [0, 1, 2, 3]), ...level(0.5, 20, 4, [0, 1, 2, 3]), ...level(0.9, 20, 8, [0, 1, 2, 3])];
    expect(pairs.length).toBeGreaterThanOrEqual(PROJECTION_COHORT_MINIMUM);
    expect(oddsCalibrationStatus(pairs)).toBe('checked');
  });

  test('raw odds that were already right leave nothing to gain: no gain', () => {
    // Said 0 and never filled, said 1 and always filled: raw Brier is 0.
    const pairs = [...level(0, 20, 0, [0, 1, 2]), ...level(1, 20, 20, [0, 1, 2])];
    expect(oddsCalibrationStatus(pairs)).toBe('no_gain');
  });

  test('enough pairs, all in one month: no held-out gain can be shown', () => {
    expect(oddsCalibrationStatus(level(0.9, 40, 10, [0]))).toBe('no_gain');
  });
});
