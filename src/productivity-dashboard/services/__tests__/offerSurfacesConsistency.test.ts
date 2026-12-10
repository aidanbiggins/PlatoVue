/**
 * One offer population, one outcome rule, on every surface.
 *
 * The Offers page and the Overview count every offer extended in the range on
 * a candidate the master filters keep (the recruiter filter reads the
 * credited recruiter), and settle each one with offerOutcomeOf. Velocity
 * once built its own population (reqs open in the window, offers with a
 * measurable time in process), called any row with an acceptance date
 * "accepted", and rated accepted over every offer, pending included; Quality
 * dated its offer cohort by the Offer stage entry and counted an undated
 * withdrawal as "after the offer". These cases hold them to the shared rules.
 */

import { buildOfferAnalysis } from '../offerAnalysisService';
import { calculateOutcomeMetrics } from '../metricsEngine';
import { calculateVelocityMetrics } from '../velocityAnalysis';
import { buildVelocityFactPack } from '../velocityCopilotService';
import { calculateQualityMetrics } from '../qualityMetrics';
import { DEFAULT_CONFIG } from '../../types/config';
import type { Candidate, Event, Requisition, User } from '../../types/entities';
import { CandidateDisposition, CanonicalStage, EventType, RequisitionStatus } from '../../types/entities';
import type { MetricFilters } from '../../types/metrics';

const D = (iso: string) => new Date(`${iso}T12:00:00Z`);
const filters: MetricFilters = { dateRange: { startDate: D('2026-07-02'), endDate: D('2026-09-30') } } as MetricFilters;
const users: User[] = [
  { user_id: 'rec-1', name: 'R1', role: 'Recruiter' } as User,
  { user_id: 'rec-2', name: 'R2', role: 'Recruiter' } as User,
  { user_id: 'hm-1', name: 'H1', role: 'HiringManager' } as User,
];

const req = (id: string, extra: Partial<Requisition> = {}): Requisition => ({
  req_id: id, req_title: id, function: 'Engineering', job_family: 'JF', level: 'IC3',
  opened_at: D('2026-06-01'), closed_at: null, status: RequisitionStatus.Open,
  hiring_manager_id: 'hm-1', recruiter_id: 'rec-1', business_unit: null, ...extra,
} as Requisition);

const requisitions = [
  req('R-open'),
  req('R-closed-early', { opened_at: D('2026-05-01'), closed_at: D('2026-06-15'), status: RequisitionStatus.Closed }),
];

const base: Partial<Candidate> = {
  req_id: 'R-open', source: 'Referral', applied_at: D('2026-07-10'), first_contacted_at: null,
  current_stage: CanonicalStage.OFFER, disposition: CandidateDisposition.Active, hired_at: null,
  offer_extended_at: D('2026-08-10'), offer_accepted_at: null, offer_declined_at: null,
  rejected_at: null, withdrawn_at: null,
};
const cand = (candidate_id: string, extra: Partial<Candidate> = {}) => ({ ...base, candidate_id, ...extra } as Candidate);

const candidates: Candidate[] = [
  // A: withdrew five days after the offer went out: a decline everywhere.
  cand('A_dated_withdraw_after_offer', { disposition: CandidateDisposition.Withdrawn, withdrawn_at: D('2026-08-15') }),
  // B: hired, no acceptance date: accepted everywhere.
  cand('B_hire_no_accept_date', { disposition: CandidateDisposition.Hired, current_stage: CanonicalStage.HIRED, hired_at: D('2026-08-20') }),
  // C: the acceptance field is missing from the row: pending, not accepted.
  cand('C_accept_missing'),
  // D: accepted on a req that closed before the window opened.
  cand('D_req_closed_before_window', { req_id: 'R-closed-early', offer_accepted_at: D('2026-08-12') }),
  // E: accepted, no application date.
  cand('E_no_applied_date', { applied_at: null, offer_accepted_at: D('2026-08-12') }),
  // F: accepted, then withdrew.
  cand('F_accepted_then_withdrew', { offer_accepted_at: D('2026-08-12'), disposition: CandidateDisposition.Withdrawn, withdrawn_at: D('2026-08-25') }),
  // G: reached the Offer stage, no offer ever extended, then withdrew.
  cand('G_offer_stage_no_offer', { offer_extended_at: null, disposition: CandidateDisposition.Withdrawn, withdrawn_at: D('2026-08-15') }),
  // H: said no.
  cand('H_offer_declined', { offer_declined_at: D('2026-08-14'), disposition: CandidateDisposition.Rejected }),
  // I: still waiting on the candidate.
  cand('I_pending'),
  // J: withdrew with no date: the application closed without a decision.
  cand('J_withdrew_no_date', { disposition: CandidateDisposition.Withdrawn }),
  // K: the company rejected the person with the offer out.
  cand('K_rejected_offer_out', { disposition: CandidateDisposition.Rejected }),
];
delete (candidates[2] as Partial<Candidate>).offer_accepted_at;

const ev = (cid: string, type: EventType, to: string | null, at: string, from: string | null = null): Event => ({
  event_id: `${cid}-${type}-${at}`, candidate_id: cid, req_id: candidates.find(c => c.candidate_id === cid)!.req_id,
  event_type: type, from_stage: from, to_stage: to, actor_user_id: 'rec-1', event_at: D(at), metadata_json: null,
} as Event);
const events: Event[] = [
  ev('A_dated_withdraw_after_offer', EventType.STAGE_CHANGE, 'OFFER', '2026-08-10'),
  ev('A_dated_withdraw_after_offer', EventType.CANDIDATE_WITHDREW, 'WITHDREW', '2026-08-15', 'OFFER'),
  ev('B_hire_no_accept_date', EventType.STAGE_CHANGE, 'OFFER', '2026-08-10'),
  ev('F_accepted_then_withdrew', EventType.STAGE_CHANGE, 'OFFER', '2026-08-10'),
  ev('F_accepted_then_withdrew', EventType.CANDIDATE_WITHDREW, 'WITHDREW', '2026-08-25', 'OFFER'),
  ev('G_offer_stage_no_offer', EventType.STAGE_CHANGE, 'OFFER', '2026-08-05'),
  ev('G_offer_stage_no_offer', EventType.CANDIDATE_WITHDREW, 'WITHDREW', '2026-08-15', 'OFFER'),
  ev('H_offer_declined', EventType.STAGE_CHANGE, 'OFFER', '2026-08-10'),
  ev('H_offer_declined', EventType.OFFER_DECLINED, 'WITHDREW', '2026-08-14', 'OFFER'),
];

const sorted = (ids: string[]) => [...ids].sort();

describe('offer surfaces share one population and one outcome rule', () => {
  const offers = buildOfferAnalysis({ candidates, requisitions, users, filters });
  const overview = calculateOutcomeMetrics(candidates, requisitions, filters);
  const velocity = calculateVelocityMetrics(candidates, requisitions, events, users, filters, DEFAULT_CONFIG.stageMapping);
  const decay = velocity.candidateDecay;
  const quality = calculateQualityMetrics(requisitions, candidates, events, users, filters, DEFAULT_CONFIG);

  it('the reference: the Offers page and the Overview agree', () => {
    expect(offers.total).toBe(10);
    expect(overview.offersExtended).toBe(offers.total);
    expect(sorted(offers.acceptedIds)).toEqual(['B_hire_no_accept_date', 'D_req_closed_before_window', 'E_no_applied_date', 'F_accepted_then_withdrew']);
    expect(sorted(offers.declinedIds)).toEqual(['A_dated_withdraw_after_offer', 'H_offer_declined']);
    expect(sorted(offers.pendingIds)).toEqual(['C_accept_missing', 'I_pending']);
    expect(sorted(offers.closedIds)).toEqual(['J_withdrew_no_date', 'K_rejected_offer_out']);
  });

  it('Velocity counts the same offers and settles each one the same way', () => {
    expect(decay.totalOffers).toBe(offers.total);
    expect(sorted(decay.offerCandidateIds)).toEqual(sorted(offers.offers.map(o => o.candidateId)));
    expect(sorted(decay.acceptedCandidateIds)).toEqual(sorted(offers.acceptedIds));
    expect(sorted(decay.declinedCandidateIds)).toEqual(sorted(offers.declinedIds));
    expect(sorted(decay.pendingCandidateIds)).toEqual(sorted(offers.pendingIds));
    expect(sorted(decay.closedCandidateIds)).toEqual(sorted(offers.closedIds));
  });

  it('Velocity\'s accept rate, and the fact pack its insights read, are the Offers page\'s rate', () => {
    expect(offers.acceptRate).toBeCloseTo(4 / 6);
    expect(decay.overallAcceptanceRate).toBe(offers.acceptRate);
    const pack = buildVelocityFactPack(velocity, requisitions, candidates, events, filters, DEFAULT_CONFIG.stageMapping);
    expect(pack.kpis.offer_accept_rate).toBe(offers.acceptRate);
    expect(pack.sample_sizes).toMatchObject({ total_offers: 10, total_accepted: 4, total_decided: 6, total_declined: 2, total_pending: 2, total_closed: 2 });
  });

  it('Quality\'s offers declined share is over the decided offers, and its declines are the Offers page\'s', () => {
    const { offerToDecline, offerToWithdraw } = quality.lateStageFallout;
    // Decided offers only (accepted + declined): the Offer accept rate's denominator.
    expect(offerToDecline.cohort).toBe(offers.acceptedIds.length + offers.declinedIds.length);
    expect(1 - offerToDecline.rate!).toBeCloseTo(offers.acceptRate!);
    expect(sorted(offerToDecline.cohortCandidates.map(c => c.candidateId))).toEqual(sorted([...offers.acceptedIds, ...offers.declinedIds]));
    // Pending and closed offers sit beside the rate, in neither half.
    expect(sorted((offerToDecline.pending ?? []).map(c => c.candidateId))).toEqual(sorted(offers.pendingIds));
    expect(sorted((offerToDecline.closed ?? []).map(c => c.candidateId))).toEqual(sorted(offers.closedIds));
    // The second card keeps the full offer cohort.
    expect(offerToWithdraw.cohort).toBe(offers.total);
    // G reached the Offer stage with no offer extended: in no offer cohort.
    expect(offerToDecline.cohortCandidates.map(c => c.candidateId)).not.toContain('G_offer_stage_no_offer');
    expect(offerToDecline.count).toBe(offers.declined);
    expect(sorted(offerToDecline.counted.map(c => c.candidateId))).toEqual(sorted(offers.declinedIds));
    // The second card: a dated withdrawal after the offer that is not a decline (F accepted first).
    // J's withdrawal has no date, so nothing places it after the offer.
    expect(offerToWithdraw.counted).toEqual([{ candidateId: 'F_accepted_then_withdrew', at: D('2026-08-25') }]);
    // J is listed apart as a withdrawal the card cannot place, the Offers page's closed offer.
    expect(offerToWithdraw.unplaced).toEqual([{ candidateId: 'J_withdrew_no_date', at: null }]);
    expect(offers.closedIds).toContain('J_withdrew_no_date');
    const declined = new Set(offerToDecline.counted.map(c => c.candidateId));
    expect(offerToWithdraw.counted.filter(c => declined.has(c.candidateId))).toEqual([]);
  });

  it('Quality\'s acceptance breakdown lists pending and closed offers apart, each count the length of its list', () => {
    const [row] = quality.offerAcceptanceByFunction;
    // D sits on a req the function breakdown also sees.
    expect(row.offerCount).toBe(offers.total);
    expect(sorted(row.pendingIds)).toEqual(sorted(offers.pendingIds));
    expect(sorted(row.closedIds)).toEqual(sorted(offers.closedIds));
    expect(row.pendingCount).toBe(offers.pending);
    expect(row.closedCount).toBe(offers.closed);
  });
});

describe('the recruiter filter reads the credited recruiter on every offer surface', () => {
  // rec-2 is credited with an offer on a req rec-1 owns.
  const reqs = [req('R1', { recruiter_id: 'rec-1' })];
  const cands = [cand('X', { req_id: 'R1', credited_to_id: 'rec-2', offer_accepted_at: D('2026-08-12') } as Partial<Candidate>)];

  it.each([
    ['rec-2', 1],
    ['rec-1', 0],
  ])('with the filter on %s, every surface counts %i offer(s)', (recruiterId, expected) => {
    const f = { ...filters, recruiterIds: [recruiterId] } as MetricFilters;
    expect(buildOfferAnalysis({ candidates: cands, requisitions: reqs, users, filters: f }).total).toBe(expected);
    expect(calculateOutcomeMetrics(cands, reqs, f).offersExtended).toBe(expected);
    expect(calculateVelocityMetrics(cands, reqs, [], users, f, DEFAULT_CONFIG.stageMapping).candidateDecay.totalOffers).toBe(expected);
  });
});
