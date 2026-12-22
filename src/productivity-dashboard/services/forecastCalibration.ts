/**
 * Pulls overconfident odds toward what actually happened (measure only: the
 * fit is computed and scored here; nothing applies it to a screen yet).
 *
 * Method 'shrink-to-base': start from how often roles in the past pairs
 * filled (the base rate), then move toward the model only as far as its past
 * record earns:
 *
 *   corrected = base + weight × (odds − mean odds given), clipped to 0..1
 *
 * where weight is the least-squares slope of what happened on what was said,
 * clipped to 0..1. One parameter: it keeps the order of roles, cannot cross 0
 * or 1, and is stable with tens to a few hundred pairs. Expected acceptances
 * are scaled by total accepted ÷ total expected over the pairs whose outcome is
 * final.
 *
 * The fit is used only when both hold (owner decision 2026-12-21): at least
 * the projection's own cohort minimum of past roles, and the corrected odds
 * beat the raw odds on held-out months (each month scored by a fit made
 * without it). Otherwise the status says why and the raw odds stand.
 */

import { format } from 'date-fns';
import { PROJECTION_COHORT_MINIMUM } from './openReqProjection';

export interface CalibrationPair {
  /** The odds given. */
  odds: number;
  /** 1 when it filled, 0 when it did not. */
  outcome: 0 | 1;
  /** The day the odds were given; pairs are grouped by its calendar month. */
  asOf: Date;
  /** Expected acceptances given beside the odds. */
  expected?: number | null;
  /** Accepted offers that followed. */
  accepted?: number;
  /** `accepted` is final (every person has an outcome, or the role closed). */
  settled?: boolean;
}

export interface OddsCalibrationFit {
  method: 'shrink-to-base';
  /** How often the pairs filled. */
  base: number;
  /** The mean odds given. */
  meanSaid: number;
  /** How far the corrected odds follow the model: 0 is the base rate for all, 1 is the model's spread unchanged. */
  weight: number;
  n: number;
  /** The calendar months the pairs came from (yyyy-MM), oldest first. */
  months: string[];
  /** Total accepted ÷ total expected over settled pairs; null when nothing was expected. */
  acceptanceScale: number | null;
}

export type CalibrationStatus = 'checked' | 'not_checked' | 'no_gain';

export interface HeldOutBrier {
  n: number;
  /** Brier of the odds as given. */
  brierRaw: number | null;
  /** Brier of the corrected odds, each month corrected by a fit made without it. */
  brierCorrected: number | null;
  /** Brier of guessing the training months' base rate every time. */
  brierBase: number | null;
}

export interface HeldOutScore {
  overall: HeldOutBrier;
  byMonth: (HeldOutBrier & { month: string })[];
  /** Each scored pair's held-out prediction, in the order given (null when its month could not be scored). */
  predictions: ({ corrected: number; base: number } | null)[];
}

const clip = (value: number) => Math.min(1, Math.max(0, value));
export const monthOf = (day: Date) => format(day, 'yyyy-MM');

export function fitOddsCalibration(pairs: CalibrationPair[]): OddsCalibrationFit {
  const n = pairs.length;
  const months = [...new Set(pairs.map(pair => monthOf(pair.asOf)))].sort();
  if (!n) return { method: 'shrink-to-base', base: 0, meanSaid: 0, weight: 0, n: 0, months, acceptanceScale: null };
  const base = pairs.reduce((sum, pair) => sum + pair.outcome, 0) / n;
  const meanSaid = pairs.reduce((sum, pair) => sum + pair.odds, 0) / n;
  let covariance = 0;
  let variance = 0;
  for (const pair of pairs) {
    covariance += (pair.odds - meanSaid) * (pair.outcome - base);
    variance += (pair.odds - meanSaid) ** 2;
  }
  // Every pair given the same odds says nothing about how far to follow
  // them: no slope, so every role gets the base rate. (Compared exactly: the
  // mean of equal odds can differ from them in the last bit, which would
  // leave a rounding-error variance.)
  const spread = pairs.some(pair => pair.odds !== pairs[0].odds);
  const weight = spread && variance > 0 ? clip(covariance / variance) : 0;
  const settled = pairs.filter(pair => pair.settled && pair.expected !== null && pair.expected !== undefined && pair.accepted !== undefined);
  const expected = settled.reduce((sum, pair) => sum + (pair.expected as number), 0);
  const accepted = settled.reduce((sum, pair) => sum + (pair.accepted as number), 0);
  return { method: 'shrink-to-base', base, meanSaid, weight, n, months, acceptanceScale: expected > 0 ? accepted / expected : null };
}

export function applyOddsCalibration(odds: number, fit: OddsCalibrationFit): number {
  return clip(fit.base + fit.weight * (odds - fit.meanSaid));
}

/** Expected acceptances on the same footing as the corrected odds; unchanged when the fit has no scale. */
export function applyAcceptanceCalibration(expected: number, fit: OddsCalibrationFit): number {
  return fit.acceptanceScale === null ? expected : expected * fit.acceptanceScale;
}

const brier = (items: { p: number; y: 0 | 1 }[]): number | null => (items.length ? items.reduce((sum, item) => sum + (item.p - item.y) ** 2, 0) / items.length : null);

/**
 * Leave one month out: fit on every other month, score the month left out.
 * A month is never in its own fit, and its flat base rate is the training
 * months' rate, so nothing of what is scored leaks into its prediction. A
 * month with no other months to learn from is not scored.
 */
export function scoreHeldOut(pairs: CalibrationPair[]): HeldOutScore {
  const months = [...new Set(pairs.map(pair => monthOf(pair.asOf)))].sort();
  const predictions: HeldOutScore['predictions'] = pairs.map(() => null);
  const byMonth: HeldOutScore['byMonth'] = [];
  const pooled: { raw: { p: number; y: 0 | 1 }[]; corrected: { p: number; y: 0 | 1 }[]; base: { p: number; y: 0 | 1 }[] } = { raw: [], corrected: [], base: [] };
  for (const month of months) {
    const training = pairs.filter(pair => monthOf(pair.asOf) !== month);
    if (!training.length) continue;
    const fit = fitOddsCalibration(training);
    const raw: { p: number; y: 0 | 1 }[] = [];
    const corrected: { p: number; y: 0 | 1 }[] = [];
    const base: { p: number; y: 0 | 1 }[] = [];
    pairs.forEach((pair, index) => {
      if (monthOf(pair.asOf) !== month) return;
      const p = applyOddsCalibration(pair.odds, fit);
      predictions[index] = { corrected: p, base: fit.base };
      raw.push({ p: pair.odds, y: pair.outcome });
      corrected.push({ p, y: pair.outcome });
      base.push({ p: fit.base, y: pair.outcome });
    });
    byMonth.push({ month, n: raw.length, brierRaw: brier(raw), brierCorrected: brier(corrected), brierBase: brier(base) });
    pooled.raw.push(...raw); pooled.corrected.push(...corrected); pooled.base.push(...base);
  }
  return {
    overall: { n: pooled.raw.length, brierRaw: brier(pooled.raw), brierCorrected: brier(pooled.corrected), brierBase: brier(pooled.base) },
    byMonth,
    predictions,
  };
}

/**
 * Whether the correction may be used: 'not_checked' below the minimum number
 * of past roles, 'no_gain' when the corrected odds do not beat the raw odds on
 * held-out months (or no month could be held out), else 'checked'.
 */
export function oddsCalibrationStatus(pairs: CalibrationPair[], heldOut: HeldOutScore = scoreHeldOut(pairs), minimum = PROJECTION_COHORT_MINIMUM): CalibrationStatus {
  if (pairs.length < minimum) return 'not_checked';
  const { brierRaw, brierCorrected } = heldOut.overall;
  if (brierRaw === null || brierCorrected === null || !(brierCorrected < brierRaw)) return 'no_gain';
  return 'checked';
}
