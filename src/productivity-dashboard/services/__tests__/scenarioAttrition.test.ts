import { measureWithdrawalRate, ATTRITION_LOOKBACK_DAYS } from '../scenarioAttrition';
import type { CandidateForScenario } from '../../types/scenarioTypes';

const DAY = 24 * 60 * 60 * 1000;
const ASOF = new Date('2026-06-30T00:00:00Z');
const ago = (d: number) => new Date(ASOF.getTime() - d * DAY);

function cand(id: string, stage: string, extra: Partial<CandidateForScenario> = {}): CandidateForScenario {
  return {
    candidate_id: id, req_id: 'r', current_stage: stage,
    current_stage_entered_at: null, applied_at: ago(70), ...extra,
  };
}

describe('measureWithdrawalRate', () => {
  it('uses the 180-day yield window the workspace already uses', () => {
    expect(ATTRITION_LOOKBACK_DAYS).toBe(180);
  });

  it('is withdrawals divided by candidate-weeks, with active candidates counted to the as-of date', () => {
    const r = measureWithdrawalRate([
      cand('a', 'SCREEN'), // 70d = 10 wk
      cand('w', 'WITHDREW', { disposition: 'Withdrawn', applied_at: ago(35), withdrawn_at: ago(14) }), // 21d = 3 wk
      cand('r', 'REJECTED', { disposition: 'Rejected', applied_at: ago(42), rejected_at: ago(7) }), // 35d = 5 wk
      cand('h', 'HIRED', { disposition: 'Hired', applied_at: ago(21), hired_at: ago(0) }), // 21d = 3 wk
    ], ASOF);
    expect(r.withdrawals).toBe(1);
    expect(r.candidateWeeks).toBe(21);
    expect(r.weeklyRate).toBeCloseTo(1 / 21, 10);
  });

  it('excludes a withdrawal with no withdrawn_at (counted, not dated to now)', () => {
    const r = measureWithdrawalRate([
      cand('a', 'SCREEN'),
      cand('w', 'WITHDREW', { disposition: 'Withdrawn', applied_at: ago(35), withdrawn_at: null }),
    ], ASOF);
    expect(r.withdrawals).toBe(0);
    expect(r.excludedWithdrawalNoDate).toBe(1);
    expect(r.candidateWeeks).toBe(10); // the undated withdrawal adds no exposure either
    expect(r.weeklyRate).toBe(0);
  });

  it('excludes candidates with no applied date, undated rejections, transfers and dates out of order', () => {
    const r = measureWithdrawalRate([
      cand('a', 'SCREEN', { applied_at: null }),
      cand('r', 'REJECTED', { disposition: 'Rejected', rejected_at: null }),
      cand('x', 'WITHDREW', { disposition: 'Withdrawn', applied_at: ago(10), withdrawn_at: ago(20) }),
      cand('t', 'SCREEN', { disposition: 'Transferred' }),
    ], ASOF);
    expect(r.excludedNoAppliedDate).toBe(1);
    expect(r.excludedOtherNoDate).toBe(2); // undated rejection + transferred
    expect(r.excludedInvalidSequence).toBe(1);
    expect(r.candidateWeeks).toBe(0);
    expect(r.weeklyRate).toBeNull(); // no exposure: no rate, not 0
  });

  it('only counts exposure and withdrawals inside the lookback window', () => {
    const r = measureWithdrawalRate([
      cand('old', 'WITHDREW', { disposition: 'Withdrawn', applied_at: ago(300), withdrawn_at: ago(250) }),
      cand('long', 'SCREEN', { applied_at: ago(200) }),
    ], ASOF);
    expect(r.withdrawals).toBe(0);
    expect(r.candidateWeeks).toBeCloseTo(180 / 7, 10);
  });
});
