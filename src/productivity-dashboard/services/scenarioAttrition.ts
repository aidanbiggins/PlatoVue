/**
 * Measured candidate attrition for the hiring-freeze scenario.
 *
 * "Withdrew while waiting" is a hazard measured on this workspace's own
 * history: candidate withdrawals in a lookback window divided by the
 * candidate-weeks those candidates were in the process during that window.
 * It replaces an invented accept-rate decay curve.
 *
 * Data truth: nothing here invents a date. A candidate whose terminal outcome
 * has no source timestamp cannot be placed in time, so the WHOLE candidate is
 * left out (numerator and exposure) and counted, never dated to "now" and never
 * assumed active. Terminal timestamps are the source columns only
 * (withdrawn_at / rejected_at / hired_at).
 */
import { CandidateForScenario } from '../types/scenarioTypes';
import { RUNWAY_YIELD_WINDOW_DAYS } from './hiringRunwayService';

/**
 * Lookback for the withdrawal rate. Reuses the 180-day window the workspace
 * already uses to judge funnel yield (RUNWAY_YIELD_WINDOW_DAYS) — a window that
 * bounds the sample, not a threshold that classifies anything.
 */
export const ATTRITION_LOOKBACK_DAYS = RUNWAY_YIELD_WINDOW_DAYS;

const MS_PER_DAY = 24 * 60 * 60 * 1000;

export interface WithdrawalRate {
  /** Withdrawals per candidate-week, or null when no candidate-week was observed. */
  weeklyRate: number | null;
  /** Candidate withdrawals placed in the window (withdrawn_at inside it). */
  withdrawals: number;
  /** Sum of weeks each candidate was in process inside the window. */
  candidateWeeks: number;
  lookbackDays: number;
  /** Withdrew, but the source gave no withdrawn_at: cannot be placed in time. */
  excludedWithdrawalNoDate: number;
  /** Rejected / hired / transferred with no usable terminal date: not placeable. */
  excludedOtherNoDate: number;
  /** No applied_at: no start of exposure. */
  excludedNoAppliedDate: number;
  /** Terminal timestamp before applied_at: an invalid sequence. */
  excludedInvalidSequence: number;
}

type Outcome = 'withdrew' | 'rejected' | 'hired' | 'unplaceable' | 'active';

function outcomeOf(c: CandidateForScenario): Outcome {
  const stage = (c.current_stage || '').toUpperCase();
  const disposition = (c.disposition || '').toLowerCase();
  if (disposition === 'withdrawn' || stage === 'WITHDREW' || stage === 'WITHDRAWN') return 'withdrew';
  if (disposition === 'rejected' || stage === 'REJECTED') return 'rejected';
  if (disposition === 'hired' || stage === 'HIRED') return 'hired';
  // Moved to another req: gone from this process with no outcome timestamp.
  if (disposition === 'transferred') return 'unplaceable';
  return 'active';
}

export function measureWithdrawalRate(
  candidates: CandidateForScenario[],
  asOf: Date,
  lookbackDays: number = ATTRITION_LOOKBACK_DAYS,
): WithdrawalRate {
  const end = asOf.getTime();
  const windowStart = end - lookbackDays * MS_PER_DAY;
  const result: WithdrawalRate = {
    weeklyRate: null,
    withdrawals: 0,
    candidateWeeks: 0,
    lookbackDays,
    excludedWithdrawalNoDate: 0,
    excludedOtherNoDate: 0,
    excludedNoAppliedDate: 0,
    excludedInvalidSequence: 0,
  };
  let exposureDays = 0;

  for (const c of candidates) {
    if (!c.applied_at) { result.excludedNoAppliedDate++; continue; }
    const applied = new Date(c.applied_at).getTime();
    const outcome = outcomeOf(c);

    let terminal: number | null = null;
    if (outcome !== 'active') {
      const raw = outcome === 'withdrew' ? c.withdrawn_at
        : outcome === 'rejected' ? c.rejected_at
          : outcome === 'hired' ? c.hired_at
            : null;
      if (!raw) {
        if (outcome === 'withdrew') result.excludedWithdrawalNoDate++;
        else result.excludedOtherNoDate++;
        continue;
      }
      terminal = new Date(raw).getTime();
      if (terminal < applied) { result.excludedInvalidSequence++; continue; }
    }

    // Still-active candidates count up to the as-of date.
    const exposureEnd = Math.min(terminal ?? end, end);
    const exposureStart = Math.max(applied, windowStart);
    if (exposureEnd > exposureStart) exposureDays += (exposureEnd - exposureStart) / MS_PER_DAY;

    if (outcome === 'withdrew' && terminal! > windowStart && terminal! <= end) result.withdrawals++;
  }

  result.candidateWeeks = exposureDays / 7;
  result.weeklyRate = result.candidateWeeks > 0 ? result.withdrawals / result.candidateWeeks : null;
  return result;
}
