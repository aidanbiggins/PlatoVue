// Least-squares linear fit for chart trend lines.
//
// Pure and dependency-free. Callers pass only the points they actually have:
// a missing week is not a zero, so nulls must be dropped before calling, never
// substituted. Fewer than three points is not a trend — the fit is null and the
// UI says nothing rather than inventing a direction from two dots.

export interface LinearTrend {
  /** Change in y per unit of x. */
  slope: number;
  /** y where x = 0. */
  intercept: number;
  /** Coefficient of determination, 0–1. 1 when the points sit on the line. */
  r2: number;
}

export interface TrendPoint {
  x: number;
  y: number;
}

/**
 * Ordinary least-squares fit of y = slope·x + intercept.
 *
 * Returns null when there are fewer than three points, or when every x is the
 * same (a vertical line has no slope).
 */
export function linearTrend(points: TrendPoint[]): LinearTrend | null {
  if (points.length < 3) return null;

  const n = points.length;
  let sumX = 0;
  let sumY = 0;
  for (const p of points) {
    if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) return null;
    sumX += p.x;
    sumY += p.y;
  }
  const meanX = sumX / n;
  const meanY = sumY / n;

  let sxx = 0;
  let sxy = 0;
  let syy = 0;
  for (const p of points) {
    const dx = p.x - meanX;
    const dy = p.y - meanY;
    sxx += dx * dx;
    sxy += dx * dy;
    syy += dy * dy;
  }

  if (sxx === 0) return null;

  const slope = sxy / sxx;
  const intercept = meanY - slope * meanX;
  // Every y identical: the flat line is a perfect fit, and syy = 0 would
  // otherwise divide by zero.
  const r2 = syy === 0 ? 1 : (sxy * sxy) / (sxx * syy);

  return { slope, intercept, r2 };
}
