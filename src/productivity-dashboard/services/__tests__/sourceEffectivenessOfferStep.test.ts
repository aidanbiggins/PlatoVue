// Source mix: the Offer step of the funnel is accepted / decided offers
// (accepted + declined), the Offer accept rate's rule. Offers still out and
// offers closed with no candidate decision are in neither half; the ids are
// kept beside the rate so the cell opens exactly the people it counted.

import { calculateSourceEffectiveness } from '../metricsEngine';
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

describe('Source mix funnel: the Offer step', () => {
  const candidates = [
    cand('acc1', { offer_accepted_at: d('2026-03-05') }),
    cand('acc2', { offer_accepted_at: d('2026-03-06'), hired_at: d('2026-04-01'), disposition: CandidateDisposition.Hired }),
    cand('dec1', { offer_declined_at: d('2026-03-07') } as Partial<Candidate>),
    cand('pend1'),
    cand('pend2'),
    cand('closed1', { disposition: CandidateDisposition.Rejected, rejected_at: d('2026-03-08') }),
    cand('screenOnly', { current_stage: CanonicalStage.SCREEN, offer_extended_at: null }),
  ];
  const result = calculateSourceEffectiveness(candidates, [req], [], filters);
  const funnel = result.bySource.find(s => s.source === 'Sourced')!.funnel;
  const offer = funnel.find(f => f.stage === 'Offer')!;

  it('is accepted over decided, with pending and closed offers outside both halves', () => {
    expect(offer.passRate).toBeCloseTo(2 / 3);
    expect(offer.decided).toBe(3);
    expect(offer.passed).toBe(2);
    expect([...offer.passedIds].sort()).toEqual(['acc1', 'acc2']);
    expect(offer.declinedIds).toEqual(['dec1']);
    expect([...(offer.pendingIds ?? [])].sort()).toEqual(['pend1', 'pend2']);
    expect(offer.closedIds).toEqual(['closed1']);
  });

  it('keeps entered as everyone who reached the step, and leaves the other steps as they were', () => {
    expect(offer.entered).toBe(6);
    const screen = funnel.find(f => f.stage === 'Screen')!;
    expect(screen.decided).toBeUndefined();
    expect(screen.passRate).not.toBeNull();
  });

  it('has no rate, not 0%, when no offer was decided', () => {
    const none = calculateSourceEffectiveness([cand('p1'), cand('p2')], [req], [], filters);
    const stage = none.bySource.find(s => s.source === 'Sourced')!.funnel.find(f => f.stage === 'Offer')!;
    expect(stage.decided).toBe(0);
    expect(stage.passRate).toBeNull();
  });
});
