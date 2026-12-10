// Source mix: the "Offer accept rate" column counts a hire as an accepted
// offer, the rule offerOutcomeOf applies everywhere else (Offers, Command
// Center, the pass-through table's Offer step). It once counted a hire with no
// acceptance date as an offer and as decided, but not as accepted, so the
// column read low.

import { calculateSourceEffectiveness } from '../metricsEngine';
import { offerOutcomeOf } from '../offerAnalysisService';
import {
  Candidate, CandidateDisposition, CandidateSource, CanonicalStage, HeadcountType, LocationRegion, LocationType,
  MetricFilters, Requisition, RequisitionStatus,
} from '../../types';

const START = new Date('2026-01-01T00:00:00Z');
const END = new Date('2026-06-30T23:59:59Z');
const filters: MetricFilters = { dateRange: { startDate: START, endDate: END }, useWeighted: false, normalizeByLoad: false };
const d = (iso: string) => new Date(`${iso}T00:00:00Z`);

const req = {
  req_id: 'REQ-1', req_title: 'Engineer', function: 'Engineering', job_family: 'Software', level: 'IC3',
  location_type: LocationType.Remote, location_region: LocationRegion.AMER, location_city: null,
  comp_band_min: null, comp_band_max: null, opened_at: d('2025-12-01'), closed_at: null,
  status: RequisitionStatus.Open, hiring_manager_id: 'HM-1', recruiter_id: 'REC-1', business_unit: null,
  headcount_type: HeadcountType.New, priority: null, target_start_date: null,
  candidate_slate_required: false, search_firm_used: false, raw_data: null,
} as unknown as Requisition;

const cand = (id: string, overrides: Partial<Candidate> = {}): Candidate => ({
  candidate_id: id, name: null, req_id: 'REQ-1', source: CandidateSource.Sourced, applied_at: d('2026-02-01'),
  first_contacted_at: null, current_stage: CanonicalStage.OFFER, current_stage_entered_at: d('2026-03-01'),
  disposition: CandidateDisposition.Active, hired_at: null, rejected_at: null, withdrawn_at: null,
  offer_extended_at: d('2026-03-01'), offer_accepted_at: null, ...overrides,
}) as Candidate;

const rateFor = (candidates: Candidate[]) =>
  calculateSourceEffectiveness(candidates, [req], [], filters).bySource.find(s => s.source === 'Sourced')!.offerAcceptRate;

describe('Source mix: the Offer accept rate column', () => {
  const hireNoAcceptDate = cand('hire', { disposition: CandidateDisposition.Hired, hired_at: d('2026-04-01') });
  const accepted = cand('acc', { offer_accepted_at: d('2026-03-05') });
  const declined = cand('dec', { offer_declined_at: d('2026-03-07') } as Partial<Candidate>);

  it('counts a hire with no acceptance date as accepted (the shared offerOutcomeOf rule)', () => {
    expect(offerOutcomeOf(hireNoAcceptDate).outcome).toBe('accepted');
    // 2 accepted (one by acceptance date, one by hire) of 3 decided. It read 1 of 3.
    expect(rateFor([hireNoAcceptDate, accepted, declined])).toBeCloseTo(2 / 3);
  });

  it('reads 100% for a source whose only decided offer is a hire with no acceptance date', () => {
    expect(rateFor([hireNoAcceptDate])).toBe(1);
  });

  it('keeps pending offers out of both halves, as before', () => {
    expect(rateFor([hireNoAcceptDate, cand('pend')])).toBe(1);
  });

  it('agrees with the Offer step of the pass-through table for the same source', () => {
    const result = calculateSourceEffectiveness([hireNoAcceptDate, accepted, declined, cand('pend')], [req], [], filters);
    const row = result.bySource.find(s => s.source === 'Sourced')!;
    const offerStep = row.funnel.find(f => f.stage === 'Offer')!;
    expect(row.offerAcceptRate).toBeCloseTo(offerStep.passRate ?? NaN);
  });
});
