/**
 * Time to fill excludes hires whose requisition was re-opened after the
 * candidate applied. Greenhouse resets opened_at on re-open, which made a
 * hire look like a 0-day fill; PlatoVue does not guess, it flags.
 */
import { calculateOutcomeMetrics } from '../metricsEngine';
import { CandidateDisposition } from '../../types';

const d = (s: string) => new Date(s);
const filter: any = { dateRange: { startDate: d('2026-07-01'), endDate: d('2026-09-30') } };

const req = (req_id: string, opened: string): any => ({ req_id, opened_at: d(opened), recruiter_id: 'rec-1', status: 'Open' });
const hire = (candidate_id: string, req_id: string, applied: string, hired: string): any => ({
  candidate_id, req_id, applied_at: d(applied), hired_at: d(hired), offer_extended_at: d(hired), offer_accepted_at: d(hired),
  disposition: CandidateDisposition.Hired, current_stage: 'HIRED', attributed_recruiter_id: 'rec-1',
});

describe('time to fill and re-opened requisitions', () => {
  it('measures only hires whose req was open before they applied, and counts the rest as excluded', () => {
    const reqs = [req('r-open', '2026-01-10'), req('r-reopened', '2026-09-04'), req('r-after-hire', '2026-09-20')];
    const cands = [
      hire('c1', 'r-open', '2026-06-01', '2026-08-01'),        // 203 days: valid
      hire('c2', 'r-reopened', '2026-07-30', '2026-09-04'),    // req "opened" after applying: excluded
      hire('c3', 'r-after-hire', '2026-08-01', '2026-09-10'),  // req "opened" after the hire: excluded
    ];
    const out = calculateOutcomeMetrics(cands, reqs, filter);
    expect(out.hires).toBe(3);
    expect(out.timeToFillSample).toBe(1);
    expect(out.timeToFillExcluded).toBe(2);
    expect(out.timeToFillMedian).toBe(203);
  });

  it('reports no median, not 0, when every hire is on a re-opened req', () => {
    const reqs = [req('r-reopened', '2026-09-04')];
    const cands = [hire('c2', 'r-reopened', '2026-07-30', '2026-09-04')];
    const out = calculateOutcomeMetrics(cands, reqs, filter);
    expect(out.timeToFillMedian).toBeNull();
    expect(out.timeToFillExcluded).toBe(1);
  });
});
