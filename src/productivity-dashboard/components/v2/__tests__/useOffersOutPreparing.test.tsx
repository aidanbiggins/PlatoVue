import { renderHook, act } from '@testing-library/react';
import { useOffersOut } from '../offers-out/useOffersOut';
import { CandidateDisposition, type Candidate, type Requisition, type User } from '../../../types/entities';
import { DEFAULT_CONFIG } from '../../../types/config';

const mockOpenEvidence = jest.fn();
const mockStore: { candidates: Candidate[]; requisitions: Requisition[]; users: User[]; events: unknown[]; config: typeof DEFAULT_CONFIG } = {
  candidates: [], requisitions: [], users: [], events: [], config: DEFAULT_CONFIG,
};
jest.mock('../../../hooks/useDashboardContext', () => ({ useDashboard: () => ({ state: { dataStore: mockStore } }) }));
jest.mock('../evidence', () => ({ useEvidence: () => ({ openEvidence: mockOpenEvidence }) }));
jest.mock('../../../services/analyticsService', () => ({ trackEvent: jest.fn() }));

const reqs = [{ req_id: 'r1', req_title: 'Senior Systems Engineer', req_number: 'JR1', hiring_manager_id: 'hm', recruiter_id: 'rec', status: 'Open' }] as unknown as Requisition[];
const cand = (id: string, extra: Partial<Candidate>) => ({
  candidate_id: id, req_id: 'r1', disposition: CandidateDisposition.Active, current_stage: 'OFFER', current_stage_entered_at: null, ...extra,
} as unknown as Candidate);

// An offer drafted or in approval has no sent date: Greenhouse reports nothing
// until it is sent, so the candidate is at Offer with nothing sent, by the
// rule Productivity and the phone use. Never an offer out.
describe('useOffersOut: at Offer, nothing sent', () => {
  const scoped = [
    cand('sent', { offer_extended_at: new Date('2026-10-20T12:00:00Z') }),
    cand('recent', { current_stage_entered_at: new Date('2026-10-27T12:00:00Z') }),
    cand('undated', {}),
    cand('longest', { current_stage_entered_at: new Date('2026-09-18T12:00:00Z') }),
    cand('final', { current_stage: 'FINAL', current_stage_entered_at: new Date('2026-09-01T12:00:00Z') }),
    cand('rejected', { disposition: CandidateDisposition.Rejected, current_stage_entered_at: new Date('2026-09-01T12:00:00Z') }),
  ];
  beforeEach(() => {
    mockStore.candidates = scoped;
    mockStore.requisitions = reqs;
    mockStore.users = [{ user_id: 'rec', name: 'Ezra' }] as unknown as User[];
  });

  it('lists active candidates at Offer with no offer sent, longest at Offer first, undated last', () => {
    const { result } = renderHook(() => useOffersOut(scoped));
    expect(result.current.preparing.map(c => c.candidate_id)).toEqual(['longest', 'recent', 'undated']);
    expect(result.current.pending.map(c => c.candidate_id)).toEqual(['sent']);
  });

  it('opens them in the drawer the Productivity page uses, dated by when they entered Offer', () => {
    const { result } = renderHook(() => useOffersOut(scoped));
    act(() => result.current.openPreparing());
    expect(mockOpenEvidence).toHaveBeenCalledTimes(1);
    const request = mockOpenEvidence.mock.calls[0][0];
    expect(request.title).toBe('In the Offer stage, nothing sent');
    const [section] = request.sections;
    expect(section.dateHeader).toBe('Entered on');
    expect(section.rows.map((r: { candidateId: string }) => r.candidateId)).toEqual(['longest', 'recent', 'undated']);
    expect(section.rows[0].at).toEqual(new Date('2026-09-18T12:00:00Z'));
    expect(request.note).toMatch(/sent date in Greenhouse/);
  });

  // The Offers page's scoped rows carry an offer or a hire only; it hands the
  // hook every scoped row for this list, or the line would always read 0.
  it('looks for them in the rows given for it, when the offer rows cannot hold them', () => {
    const offerRowsOnly = scoped.filter(c => c.offer_extended_at);
    const { result } = renderHook(() => useOffersOut(offerRowsOnly, undefined, scoped));
    expect(result.current.preparing.map(c => c.candidate_id)).toEqual(['longest', 'recent', 'undated']);
    expect(result.current.pending.map(c => c.candidate_id)).toEqual(['sent']);
  });
});
