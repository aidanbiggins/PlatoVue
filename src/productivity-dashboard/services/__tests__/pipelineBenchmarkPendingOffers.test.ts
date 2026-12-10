// An offer nobody has answered is not a loss. The Offer pass rate counts
// answered offers only; pending ones are reported by count and by how long
// they have waited against the response target.

import { calculatePipelineHealth } from '../pipelineBenchmarkService';
import { daysOut } from '../outstandingOffersService';
import { DEFAULT_CONFIG } from '../../types/config';
import {
  CandidateDisposition,
  CanonicalStage,
  Function as ReqFunction,
  HeadcountType,
  LocationRegion,
  LocationType,
  RequisitionStatus,
} from '../../types/entities';
import type { Candidate, Requisition } from '../../types/entities';
import type { MetricFilters } from '../../types';

const DAY = 86400000;
// A fixed clock: 11:40 local on Nov 1, 2026, the morning the clocks went back
// in US time zones. Offers are sent whole 24-hour days before it, which at
// 11:40 is also that many calendar days: in those zones the offer sent 10 days
// ago went out at 12:40 on Oct 22, and whole wall-clock days read it as 9.
const now = new Date(2026, 10, 1, 11, 40);
const daysAgo = (n: number) => new Date(now.getTime() - n * DAY);

// calculatePipelineHealth reads the clock itself.
beforeEach(() => { jest.useFakeTimers('modern'); jest.setSystemTime(now); });
afterEach(() => { jest.useRealTimers(); });

function makeReq(): Requisition {
  return {
    req_id: 'REQ-1', req_title: 'Software Engineer', function: ReqFunction.Engineering, job_family: 'Backend', level: 'L4',
    location_type: LocationType.Remote, location_region: LocationRegion.AMER, location_city: null,
    comp_band_min: null, comp_band_max: null, opened_at: daysAgo(120), closed_at: null, status: RequisitionStatus.Open,
    hiring_manager_id: 'HM-1', recruiter_id: 'REC-1', business_unit: 'Product', headcount_type: HeadcountType.New,
    priority: null, target_start_date: null, candidate_slate_required: false, search_firm_used: false,
  };
}

let seq = 0;
function offered(overrides: Partial<Candidate>): Candidate {
  seq += 1;
  return {
    candidate_id: `CAND-${seq}`, name: null, req_id: 'REQ-1', source: 'Referral', applied_at: daysAgo(60),
    first_contacted_at: null, current_stage: 'Offer', current_stage_entered_at: daysAgo(5),
    disposition: CandidateDisposition.Active, hired_at: null, offer_extended_at: daysAgo(5), offer_accepted_at: null,
    ...overrides,
  } as Candidate;
}

const filter: MetricFilters = {
  dateRange: { startDate: daysAgo(180), endDate: new Date(now.getTime() + DAY) },
  useWeighted: false,
  normalizeByLoad: false,
};

const offerStage = (cands: Candidate[]) =>
  calculatePipelineHealth([makeReq()], cands, [], [], [], DEFAULT_CONFIG, filter)
    .stagePerformance.find(s => s.stage === CanonicalStage.OFFER)!;

describe('Offer pass rate and pending offers', () => {
  it('counts answered offers only and reports the pending ones by count and age', () => {
    const stage = offerStage([
      offered({ hired_at: daysAgo(2), offer_accepted_at: daysAgo(3), disposition: CandidateDisposition.Hired }),
      offered({ hired_at: daysAgo(1), offer_accepted_at: daysAgo(2), disposition: CandidateDisposition.Hired }),
      offered({ offer_extended_at: daysAgo(1) }),   // pending, within the 3-day target
      offered({ offer_extended_at: daysAgo(10) }),  // pending, past it
    ]);
    expect(stage.candidatesEntered).toBe(4);
    expect(stage.candidatesPending).toBe(2);
    expect(stage.actualPassRate).toBe(1);            // 2 hired of 2 answered — pending offers are not losses
    expect(stage.pendingOfferAgeDays).toEqual(expect.arrayContaining([1, 10]));
    const pending = stage.insights.find(i => /pending offer/.test(i.message));
    expect(pending?.message).toBe('1 of 2 pending offers have waited longer than the 3-day response target');
    expect(pending?.dataPoint).toBe('2 offers out with no answer yet · oldest 10d');
    expect(pending?.severity).toBe('warning');
    expect(stage.insights.some(i => /pass rate/.test(i.message))).toBe(false);
  });

  it('ages a pending offer in calendar days, as Outstanding offers does', () => {
    // Sent at 18:00 yesterday, read at 11:40 today: one day out, not zero.
    const sentAt = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1, 18, 0);
    const stage = offerStage([offered({ offer_extended_at: sentAt })]);
    expect(stage.pendingOfferAgeDays).toEqual([daysOut(sentAt, now)]);
    expect(stage.pendingOfferAgeDays).toEqual([1]);
  });

  it('counts an accepted offer as passed before the hire date lands', () => {
    const stage = offerStage([
      offered({ offer_accepted_at: daysAgo(1) }),                       // accepted, starts next month
      offered({ offer_declined_at: daysAgo(1) } as Partial<Candidate>), // declined
    ]);
    expect(stage.candidatesPending).toBe(0);
    expect(stage.actualPassRate).toBe(0.5);
  });

  it('divides accepted by decided offers (accepted + declined), with pending and closed offers outside it and listed apart', () => {
    const accepted = [
      offered({ hired_at: daysAgo(2), offer_accepted_at: daysAgo(3), disposition: CandidateDisposition.Hired }),
      offered({ offer_accepted_at: daysAgo(1) }),
      offered({ hired_at: daysAgo(1), disposition: CandidateDisposition.Hired }),  // a hire with no acceptance date is accepted
    ];
    const declined = [
      offered({ offer_declined_at: daysAgo(1) } as Partial<Candidate>),
      offered({ disposition: CandidateDisposition.Withdrawn, withdrawn_at: daysAgo(2) } as Partial<Candidate>), // withdrew after the offer went out: declined
    ];
    const pending = [offered({ offer_extended_at: daysAgo(1) }), offered({ offer_extended_at: daysAgo(4) })];
    const closed = [
      offered({ disposition: CandidateDisposition.Rejected, rejected_at: daysAgo(1) } as Partial<Candidate>),   // the company said no with the offer out
      offered({ disposition: CandidateDisposition.Withdrawn }),                                                  // withdrew, no date
    ];
    const stage = offerStage([...accepted, ...declined, ...pending, ...closed]);
    expect(stage.candidatesEntered).toBe(9);
    expect(stage.candidatesPassed).toBe(3);
    expect(stage.candidatesDeclined).toBe(2);
    expect(stage.candidatesDecided).toBe(5);
    expect(stage.candidatesPending).toBe(2);
    expect(stage.candidatesClosed).toBe(2);
    // 3 accepted of 5 decided. Pending and closed offers are in neither half.
    expect(stage.actualPassRate).toBeCloseTo(3 / 5);
    // The drawer's rows: every count is the length of its list.
    expect(stage.passedIds).toHaveLength(3);
    expect(stage.declinedOfferIds).toHaveLength(2);
    expect(stage.pendingOfferIds).toHaveLength(2);
    expect(stage.closedOfferIds).toHaveLength(2);
    expect(stage.enteredIds).toHaveLength(stage.passedIds!.length + stage.declinedOfferIds!.length + stage.pendingOfferIds!.length + stage.closedOfferIds!.length);
  });

  it('words the low-rate insight in decided offers: a decline recorded only as a decline date is counted', () => {
    const stage = offerStage([
      offered({ offer_accepted_at: daysAgo(1) }),
      offered({ offer_accepted_at: daysAgo(2) }),
      offered({ offer_declined_at: daysAgo(1) } as Partial<Candidate>),
      offered({ offer_declined_at: daysAgo(2) } as Partial<Candidate>),
      offered({ offer_declined_at: daysAgo(3) } as Partial<Candidate>),
      offered({ offer_extended_at: daysAgo(1) }),  // pending: outside both
    ]);
    expect(stage.actualPassRate).toBeCloseTo(2 / 5);
    const low = stage.insights.find(i => /pass rate/.test(i.message));
    expect(low?.dataPoint).toBe('3 of 5 decided offers were declined');
  });

  it('has no Offer rate, not 0%, when no offer has been decided', () => {
    const stage = offerStage([offered({ offer_extended_at: daysAgo(1) }), offered({ disposition: CandidateDisposition.Rejected, rejected_at: daysAgo(1) } as Partial<Candidate>)]);
    expect(stage.candidatesDecided).toBe(0);
    expect(stage.actualPassRate).toBeNull();
  });

  it('says so quietly when every pending offer is still within the target', () => {
    const stage = offerStage([
      offered({ hired_at: daysAgo(2), offer_accepted_at: daysAgo(3), disposition: CandidateDisposition.Hired }),
      offered({ offer_extended_at: daysAgo(1) }),
    ]);
    const pending = stage.insights.find(i => /pending offer/.test(i.message));
    expect(pending?.severity).toBe('info');
    expect(pending?.message).toBe('1 pending offer, all within the 3-day response target');
  });

  it('leaves a candidate parked in an approval stage mapped to Offer out of the offer funnel', () => {
    const stage = offerStage([
      offered({ hired_at: daysAgo(2), offer_accepted_at: daysAgo(3), disposition: CandidateDisposition.Hired }),
      offered({ offer_extended_at: null, current_stage: 'OFFER', current_stage_entered_at: daysAgo(20) }),
    ]);
    // No offer was sent, so the stage name alone does not put them at Offer.
    expect(stage.candidatesEntered).toBe(1);
    expect(stage.candidatesPending).toBe(0);
    expect(stage.actualPassRate).toBe(1);
  });

  it('reads the offer response target from the org SLA policy', () => {
    const config = { ...DEFAULT_CONFIG, slaPolicies: [{ stage_key: 'OFFER', sla_hours: 168, owner_type: 'RECRUITER', enabled: true, display_name: 'Offer' }] } as typeof DEFAULT_CONFIG;
    const stage = calculatePipelineHealth([makeReq()], [offered({ offer_extended_at: daysAgo(10) })], [], [], [], config, filter)
      .stagePerformance.find(s => s.stage === CanonicalStage.OFFER)!;
    expect(stage.insights[0]?.message).toContain('7-day response target');
  });
});
