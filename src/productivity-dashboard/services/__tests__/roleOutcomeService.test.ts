import { buildRoleOutcome, roleOpeningsOf } from '../roleOutcomeService';
import { candidateOutcomeOf } from '../roleInterviewsService';
import { CandidateDisposition, RequisitionStatus, type Candidate, type Requisition } from '../../types/entities';

const today = new Date(2026, 9, 5, 12);
const req = (extra: Partial<Requisition> = {}) => ({ req_id: 'gh-job-1', req_title: 'Role', status: RequisitionStatus.Open, raw_data: {}, ...extra } as unknown as Requisition);
const app = (id: string, extra: Partial<Candidate> = {}) => ({
  candidate_id: id, req_id: 'gh-job-1', disposition: CandidateDisposition.Active, current_stage: 'ONSITE',
  hired_at: null, offer_extended_at: null, offer_accepted_at: null, ...extra,
} as unknown as Candidate);

describe('buildRoleOutcome', () => {
  it('lists hires on the role (latest first) and offers still out, and nothing from other roles', () => {
    const outcome = buildRoleOutcome(req(), [
      app('gh-app-1', { disposition: CandidateDisposition.Hired, hired_at: new Date(2026, 8, 1), planned_start_at: new Date(Date.UTC(2026, 9, 19)) }),
      app('gh-app-2', { disposition: CandidateDisposition.Hired, hired_at: new Date(2026, 9, 1) }),
      app('gh-app-3', { offer_extended_at: new Date(2026, 8, 30) }),
      app('gh-app-4', { offer_extended_at: new Date(2026, 8, 20), offer_declined_at: new Date(2026, 8, 22) } as Partial<Candidate>),
      app('gh-app-5', { req_id: 'gh-job-2', disposition: CandidateDisposition.Hired, hired_at: new Date(2026, 9, 2) }),
    ], today, today);
    expect(outcome.accepted.map(a => a.candidate.candidate_id)).toEqual(['gh-app-2', 'gh-app-1']);
    const first = outcome.accepted[1];
    expect([first.startDay!.getFullYear(), first.startDay!.getMonth() + 1, first.startDay!.getDate()]).toEqual([2026, 10, 19]);
    expect(first.startsLater).toBe(true);
    expect(outcome.accepted[0].startDay).toBeNull();
    expect(outcome.pending.map(p => p.candidate.candidate_id)).toEqual(['gh-app-3']);
  });
});

describe('roleOpeningsOf', () => {
  it('counts filled, open and closed-unfilled openings when the records settle them', () => {
    const openings = roleOpeningsOf(req({
      openings_count: 3,
      raw_data: { openings_observed: true, openings: [{ id: 1, status: 'closed', application_id: 11 }, { id: 2, status: 'open', application_id: null }, { id: 3, status: 'closed', application_id: null }] },
    } as Partial<Requisition>), today);
    expect(openings).toEqual({ total: 3, filled: 1, open: 1, closedUnfilled: 1, filledCandidateIds: ['gh-app-11'] });
  });

  it('is unknown, not zero, when the records do not settle them', () => {
    expect(roleOpeningsOf(req(), today)).toBeNull();
    expect(roleOpeningsOf(req({ openings_count: 2, raw_data: { openings_observed: true, openings: [{ id: 1, status: 'open' }] } } as Partial<Requisition>), today)).toBeNull();
  });
});

describe('candidateOutcomeOf', () => {
  it('uses recruiting terms: the company rejects, the candidate withdraws or declines', () => {
    expect(candidateOutcomeOf(app('a', { disposition: CandidateDisposition.Rejected })).kind).toBe('rejected');
    expect(candidateOutcomeOf(app('a', { disposition: CandidateDisposition.Withdrawn })).kind).toBe('withdrew');
    expect(candidateOutcomeOf(app('a', { disposition: CandidateDisposition.Withdrawn, offer_extended_at: new Date(2026, 8, 1), withdrawn_at: new Date(2026, 8, 3) })).kind).toBe('declined');
    expect(candidateOutcomeOf(app('a', { offer_extended_at: new Date(2026, 8, 1) })).kind).toBe('offerOut');
    expect(candidateOutcomeOf(app('a', { disposition: CandidateDisposition.Hired, hired_at: new Date(2026, 8, 1) })).kind).toBe('hired');
    expect(candidateOutcomeOf(app('a'))).toEqual({ kind: 'active', stage: 'ONSITE' });
    expect(candidateOutcomeOf(undefined).kind).toBe('unknown');
  });
});
