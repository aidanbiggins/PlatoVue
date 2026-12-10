// Least-squares fit used by the Productivity Trend line.
//
// The fit must never be asked to guess: fewer than three points is not a
// trend, and a caller that substituted 0 for a missing week would tilt the
// line toward a decline that never happened.

import { linearTrend } from '../trendline';

describe('linearTrend', () => {
  test('recovers the slope and intercept of a perfect line', () => {
    const fit = linearTrend([
      { x: 0, y: 1 },
      { x: 1, y: 3 },
      { x: 2, y: 5 },
      { x: 3, y: 7 },
    ])!;

    expect(fit.slope).toBeCloseTo(2, 10);
    expect(fit.intercept).toBeCloseTo(1, 10);
    expect(fit.r2).toBeCloseTo(1, 10);
  });

  test('a descending series has a negative slope', () => {
    const fit = linearTrend([
      { x: 0, y: 10 },
      { x: 1, y: 8 },
      { x: 2, y: 6 },
    ])!;

    expect(fit.slope).toBeCloseTo(-2, 10);
    expect(fit.intercept).toBeCloseTo(10, 10);
  });

  test('a flat series has zero slope and a perfect fit', () => {
    const fit = linearTrend([
      { x: 0, y: 0.5 },
      { x: 5, y: 0.5 },
      { x: 9, y: 0.5 },
    ])!;

    expect(fit.slope).toBe(0);
    expect(fit.intercept).toBeCloseTo(0.5, 10);
    expect(fit.r2).toBe(1);
  });

  test('noise lowers r2 without changing the direction', () => {
    const fit = linearTrend([
      { x: 0, y: 1 },
      { x: 1, y: 4 },
      { x: 2, y: 4 },
      { x: 3, y: 7 },
    ])!;

    expect(fit.slope).toBeGreaterThan(0);
    expect(fit.r2).toBeGreaterThan(0);
    expect(fit.r2).toBeLessThan(1);
  });

  test('gaps in x are honoured — the fit is over distance, not position', () => {
    // Weeks 0 and 10 with one point between them: the slope is per week, not
    // per plotted point.
    const fit = linearTrend([
      { x: 0, y: 0 },
      { x: 5, y: 5 },
      { x: 10, y: 10 },
    ])!;

    expect(fit.slope).toBeCloseTo(1, 10);
  });

  test('fewer than three points is not a trend', () => {
    expect(linearTrend([])).toBeNull();
    expect(linearTrend([{ x: 0, y: 1 }])).toBeNull();
    expect(linearTrend([{ x: 0, y: 1 }, { x: 1, y: 5 }])).toBeNull();
  });

  test('a single x value has no slope', () => {
    expect(linearTrend([
      { x: 2, y: 1 },
      { x: 2, y: 4 },
      { x: 2, y: 9 },
    ])).toBeNull();
  });

  test('a non-finite coordinate returns null rather than NaN', () => {
    expect(linearTrend([
      { x: 0, y: 1 },
      { x: 1, y: Number.NaN },
      { x: 2, y: 3 },
    ])).toBeNull();
  });
});
