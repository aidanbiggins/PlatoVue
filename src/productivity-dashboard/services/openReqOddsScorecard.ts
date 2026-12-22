/**
 * The Open Req odds scorecard as aggregates only: the replay (openReqOddsTrackRecord)
 * and the fit (forecastCalibration) reduced to counts, scores and band tables.
 * No requisition, candidate or person id and no name leaves this function, so
 * its result can be printed or saved by the operator scorecard script.
 */

import type { Rows } from './asOfRows';
import type { DashboardConfig } from '../types/config';
import { format } from 'date-fns';
import { brierScore, openReqOddsTrackRecord, type OddsBoxRecord, type OddsExclusions, type OddsScore, type OddsTrackRecordOptions } from './openReqOddsTrackRecord';
import { applyOddsCalibration, fitOddsCalibration, oddsCalibrationStatus, scoreHeldOut, type CalibrationStatus, type HeldOutScore, type OddsCalibrationFit } from './forecastCalibration';
import { PROJECTION_COHORT_MINIMUM } from './openReqProjection';

export interface OddsBoxSummary extends Omit<OddsScore, 'acceptances'> {
  recordedDays: number;
  unresolved: number;
  unresolvedDays: number;
  everyDay: number;
  aucEveryDay: number | null;
  acceptances: { n: number; expectedTotal: number; actualTotal: number; expectedPerRole: number | null; actualPerRole: number | null };
}

export interface OddsScorecard {
  /** The day the rows are as of (yyyy-MM-dd). */
  asOf: string;
  days: { replayed: number; skipped: number; first: string | null; last: string | null; msPerDay: { mean: number | null; median: number | null; max: number | null } };
  role: OddsBoxSummary;
  stage: OddsBoxSummary;
  excluded: OddsExclusions;
  calibration: {
    minimum: number;
    status: CalibrationStatus;
    fit: Omit<OddsCalibrationFit, 'months'> & { months: number };
    heldOut: Omit<HeldOutScore, 'predictions'>;
    /** The role fit applied to the stage boxes' own pairs (the fit is made on roles, so this is not held out). */
    stageWithRoleFit: { n: number; brierRaw: number | null; brierCorrected: number | null };
  };
}

const day = (date: Date) => format(date, 'yyyy-MM-dd');

function summarize(box: OddsBoxRecord): OddsBoxSummary {
  const { acceptances, ...score } = box.score;
  return {
    ...score,
    recordedDays: box.recordedDays,
    unresolved: box.unresolved,
    unresolvedDays: box.unresolvedDays,
    everyDay: box.everyDay.length,
    aucEveryDay: box.aucEveryDay,
    acceptances: {
      n: acceptances.n,
      expectedTotal: acceptances.expected,
      actualTotal: acceptances.actual,
      expectedPerRole: acceptances.n ? acceptances.expected / acceptances.n : null,
      actualPerRole: acceptances.n ? acceptances.actual / acceptances.n : null,
    },
  };
}

function msSummary(values: number[]) {
  if (!values.length) return { mean: null, median: null, max: null };
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return {
    mean: values.reduce((sum, value) => sum + value, 0) / values.length,
    median: sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2,
    max: sorted[sorted.length - 1],
  };
}

export function buildOddsScorecard(rows: Rows, config: DashboardConfig, now: Date, options: OddsTrackRecordOptions = {}): OddsScorecard {
  const record = openReqOddsTrackRecord(rows, config, now, options);
  const pairs = record.role.pairs;
  const fit = fitOddsCalibration(pairs);
  const heldOut = scoreHeldOut(pairs);
  const stagePairs = record.stage.pairs;
  const { predictions: _predictions, ...heldOutScores } = heldOut;
  const replayed = record.days.asOf;
  return {
    asOf: day(now),
    days: {
      replayed: replayed.length,
      skipped: record.days.skipped,
      first: replayed.length ? day(replayed[0]) : null,
      last: replayed.length ? day(replayed[replayed.length - 1]) : null,
      msPerDay: msSummary(record.days.msPerDay),
    },
    role: summarize(record.role),
    stage: summarize(record.stage),
    excluded: record.excluded,
    calibration: {
      minimum: PROJECTION_COHORT_MINIMUM,
      status: oddsCalibrationStatus(pairs, heldOut),
      fit: { ...fit, months: fit.months.length },
      heldOut: heldOutScores,
      stageWithRoleFit: {
        n: stagePairs.length,
        brierRaw: brierScore(stagePairs),
        brierCorrected: brierScore(stagePairs.map(pair => ({ odds: applyOddsCalibration(pair.odds, fit), outcome: pair.outcome }))),
      },
    },
  };
}
