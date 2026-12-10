import { computeLateStageFallout } from '../qualityMetrics';
import { DEFAULT_CONFIG } from '../../types/config';
import { Candidate, Event, EventType, CandidateDisposition } from '../../types';

const d = (s: string) => new Date(s);
const inRange = (date: Date | null) => !!date && date >= d('2026-06-01') && date <= d('2026-09-01');

function ev(candidate_id: string, event_type: EventType, to_stage: string | null, at: string, from_stage: string | null = null): Event {
  return { event_id: `${candidate_id}-${event_type}-${at}`, candidate_id, req_id: 'r1', event_type, from_stage, to_stage, event_at: d(at) } as unknown as Event;
}
function cand(candidate_id: string, disposition: CandidateDisposition | null, extra: Partial<Candidate> = {}): Candidate {
  return { candidate_id, req_id: 'r1', current_stage: 'ONSITE', disposition, applied_at: d('2026-05-01'), offer_extended_at: null, hired_at: null, ...extra } as unknown as Candidate;
}
const mapping = DEFAULT_CONFIG.stageMapping;

describe('computeLateStageFallout (one cohort per card)', () => {
  it('counts Greenhouse-style rejections from onsite, not only STAGE_CHANGE events', () => {
    const candidates = [cand('a', CandidateDisposition.Rejected), cand('b', null), cand('c', CandidateDisposition.Rejected), cand('d', CandidateDisposition.Rejected)];
    const events = [
      ev('a', EventType.STAGE_CHANGE, 'ONSITE', '2026-06-10'),
      ev('a', EventType.REJECTION_SENT, 'REJECTED', '2026-06-20', 'ONSITE'),
      ev('b', EventType.STAGE_CHANGE, 'ONSITE', '2026-06-11'),
      // c moved past onsite before the rejection: not an onsite loss
      ev('c', EventType.STAGE_CHANGE, 'ONSITE', '2026-06-12'),
      ev('c', EventType.OFFER_EXTENDED, 'OFFER', '2026-06-25'),
      ev('c', EventType.REJECTION_SENT, 'REJECTED', '2026-07-01', 'OFFER'),
      // d entered onsite outside the window
      ev('d', EventType.STAGE_CHANGE, 'ONSITE', '2026-03-01'),
      ev('d', EventType.REJECTION_SENT, 'REJECTED', '2026-06-05', 'ONSITE'),
    ];
    const r = computeLateStageFallout(candidates, events, mapping, inRange);
    expect(r.onsiteToReject).toMatchObject({ count: 1, cohort: 3, rate: 1 / 3 });
    // Evidence: the loss is dated by the rejection, the cohort by the onsite entry.
    expect(r.onsiteToReject.counted).toEqual([{ candidateId: 'a', at: d('2026-06-20') }]);
    expect(r.onsiteToReject.cohortCandidates).toEqual([
      { candidateId: 'a', at: d('2026-06-10') },
      { candidateId: 'b', at: d('2026-06-11') },
      { candidateId: 'c', at: d('2026-06-12') },
    ]);
  });

  // The offer cohort is offers extended in the window (offer_extended_at, the
  // Offers page's population), and a decline is offerOutcomeOf's: the
  // candidate said no, or withdrew on or after the offer date without having
  // accepted. These cases used to be counted from the OFFER stage entry and
  // the OFFER_DECLINED event alone.
  it('offer declines follow offerOutcomeOf on the offers extended in the window; a dated post-offer withdrawal is a decline', () => {
    const candidates = [
      // said no, and Greenhouse also marks the application withdrawn
      cand('o1', CandidateDisposition.Withdrawn, { offer_extended_at: d('2026-06-10'), offer_declined_at: d('2026-06-15'), withdrawn_at: d('2026-06-15') }),
      // withdrew five days after the offer went out: a decline
      cand('o2', CandidateDisposition.Withdrawn, { offer_extended_at: d('2026-06-11'), withdrawn_at: d('2026-06-20') }),
      cand('o3', CandidateDisposition.Hired, { offer_extended_at: d('2026-06-12'), hired_at: d('2026-07-01') }),
      cand('o4', null, { offer_extended_at: d('2026-06-13') }),
      // accepted, then withdrew: not a decline, and dated after the offer
      cand('o5', CandidateDisposition.Withdrawn, { offer_extended_at: d('2026-06-12'), offer_accepted_at: d('2026-06-14'), withdrawn_at: d('2026-06-25') }),
      // reached the Offer stage but no offer was ever extended, then withdrew
      cand('s1', CandidateDisposition.Withdrawn, { withdrawn_at: d('2026-06-15') }),
      cand('w1', CandidateDisposition.Withdrawn, { withdrawn_at: d('2026-06-05') }),
      cand('w2', CandidateDisposition.Withdrawn, { withdrawn_at: d('2026-06-06') }),
    ];
    const events = [
      ev('o1', EventType.OFFER_EXTENDED, 'OFFER', '2026-06-10'),
      ev('o1', EventType.OFFER_DECLINED, null, '2026-06-15'),
      ev('o1', EventType.CANDIDATE_WITHDREW, 'WITHDREW', '2026-06-15', 'OFFER'),
      ev('o2', EventType.OFFER_EXTENDED, 'OFFER', '2026-06-11'),
      ev('o2', EventType.CANDIDATE_WITHDREW, 'WITHDREW', '2026-06-20', 'OFFER'),
      ev('o3', EventType.OFFER_EXTENDED, 'OFFER', '2026-06-12'),
      ev('o3', EventType.HIRED, 'HIRED', '2026-07-01'),
      ev('o4', EventType.OFFER_EXTENDED, 'OFFER', '2026-06-13'),
      ev('o5', EventType.OFFER_EXTENDED, 'OFFER', '2026-06-12'),
      ev('o5', EventType.CANDIDATE_WITHDREW, 'WITHDREW', '2026-06-25', 'OFFER'),
      ev('s1', EventType.STAGE_CHANGE, 'OFFER', '2026-06-05'),
      ev('s1', EventType.CANDIDATE_WITHDREW, 'WITHDREW', '2026-06-15', 'OFFER'),
      ev('w1', EventType.STAGE_CHANGE, 'SCREEN', '2026-06-01'),
      ev('w1', EventType.CANDIDATE_WITHDREW, 'WITHDREW', '2026-06-05', 'SCREEN'),
      ev('w2', EventType.CANDIDATE_WITHDREW, 'WITHDREW', '2026-06-06', 'APPLIED'),
    ];
    const r = computeLateStageFallout(candidates, events, mapping, inRange);
    // An Offer stage entry is not an offer extended: s1 is in no offer cohort.
    expect(r.offerToWithdraw.cohortCandidates.map(c => c.candidateId)).toEqual(['o1', 'o2', 'o3', 'o4', 'o5']);
    // The decline card's cohort is the DECIDED offers (accepted + declined): the
    // Offer accept rate's denominator. o3 and o5 accepted, o1 and o2 declined.
    expect(r.offerToDecline.cohortCandidates).toEqual([
      { candidateId: 'o1', at: d('2026-06-10') },
      { candidateId: 'o2', at: d('2026-06-11') },
      { candidateId: 'o3', at: d('2026-06-12') },
      { candidateId: 'o5', at: d('2026-06-12') },
    ]);
    // Declines are dated by the decision.
    expect(r.offerToDecline).toMatchObject({ count: 2, cohort: 4, rate: 2 / 4 });
    expect(r.offerToDecline.counted).toEqual([{ candidateId: 'o1', at: d('2026-06-15') }, { candidateId: 'o2', at: d('2026-06-20') }]);
    // The second card keeps only a dated withdrawal after the offer that is not a decline.
    // (Its cohort stays every offer extended in the window.)
    expect(r.offerToWithdraw).toMatchObject({ count: 1, cohort: 5, rate: 1 / 5 });
    expect(r.offerToWithdraw.counted).toEqual([{ candidateId: 'o5', at: d('2026-06-25') }]);
    // No candidate is in both cards.
    const declined = new Set(r.offerToDecline.counted.map(x => x.candidateId));
    expect(r.offerToWithdraw.counted.some(x => declined.has(x.candidateId))).toBe(false);
    // The offer still out (o4) is in neither half of the rate, and named apart as pending.
    expect(r.offerToDecline.pending).toEqual([{ candidateId: 'o4', at: d('2026-06-13') }]);
    expect(r.offerToDecline.cohortCandidates.map(c => c.candidateId)).not.toContain('o4');
    expect(r.offerToDecline.closed).toEqual([]);
  });

  it('never places an undated withdrawal after the offer, and returns null rates for an empty cohort', () => {
    const candidates = [cand('x', CandidateDisposition.Withdrawn, { offer_extended_at: d('2026-06-10') })];
    const r = computeLateStageFallout(candidates, [], mapping, inRange);
    // No withdrawal date in the source: nothing says it came after the offer,
    // so it is neither a decline nor a withdrawal after the offer. It closed
    // with no candidate decision: in no rate, named apart as closed.
    expect(r.offerToDecline).toMatchObject({ count: 0, cohort: 0, rate: null, counted: [], cohortCandidates: [], closed: [{ candidateId: 'x', at: d('2026-06-10') }] });
    expect(r.offerToWithdraw).toMatchObject({ count: 0, cohort: 1, rate: 0, counted: [] });
    expect(r.onsiteToReject).toMatchObject({ count: 0, cohort: 0, rate: null, counted: [], cohortCandidates: [] });
  });

  // The withdraw card's 0 was a pass even when its cohort held withdrawals
  // with no date: those are now returned apart, never counted.
  it('returns the cohort\'s undated withdrawals as unplaced, and only those', () => {
    const candidates = [
      // withdrawn, no date anywhere: unplaced
      cand('u1', CandidateDisposition.Withdrawn, { offer_extended_at: d('2026-06-10') }),
      // withdrawn before the offer (dated by a stage entry): placed, not after the offer
      cand('b1', CandidateDisposition.Withdrawn, { offer_extended_at: d('2026-06-10') }),
      // withdrawn before the offer (dated on the application): a closed offer, placed
      cand('b2', CandidateDisposition.Withdrawn, { offer_extended_at: d('2026-06-10'), withdrawn_at: d('2026-06-01') }),
      // still pending, never withdrew
      cand('p1', null, { offer_extended_at: d('2026-06-10') }),
    ];
    const events = [ev('b1', EventType.CANDIDATE_WITHDREW, 'WITHDREW', '2026-06-05', 'SCREEN')];
    const r = computeLateStageFallout(candidates, events, mapping, inRange);
    expect(r.offerToWithdraw.count).toBe(0);
    expect(r.offerToWithdraw.unplaced).toEqual([{ candidateId: 'u1', at: null }]);
  });

  // offerOutcomeOf reads the withdrawal date on the application. A withdrawal
  // dated only by a WITHDREW stage entry after the offer is 'closed' there, so
  // it is not a decline; the second card counts it, dated by the entry.
  it('counts a withdrawal dated only by a stage entry after the offer in the second card, not as a decline', () => {
    const candidates = [cand('s1', CandidateDisposition.Withdrawn, { offer_extended_at: d('2026-06-10') })];
    const events = [ev('s1', EventType.CANDIDATE_WITHDREW, 'WITHDREW', '2026-06-20', 'OFFER')];
    const r = computeLateStageFallout(candidates, events, mapping, inRange);
    expect(r.offerToDecline.count).toBe(0);
    expect(r.offerToWithdraw.counted).toEqual([{ candidateId: 's1', at: d('2026-06-20') }]);
    expect(r.offerToWithdraw.unplaced).toEqual([]);
  });
});
