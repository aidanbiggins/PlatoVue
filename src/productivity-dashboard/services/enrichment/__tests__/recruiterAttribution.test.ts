import { attributeRecruiters } from '../recruiterAttribution';
import { getCandidateRecruiterId } from '../selectors';
import type { Candidate, Requisition, User } from '../../../types/entities';

const d = (iso: string) => new Date(iso);
const req = (id: string, recruiter: string) => ({ req_id: id, recruiter_id: recruiter } as Requisition);
const cand = (o: Partial<Candidate> & { candidate_id: string; req_id: string }) => ({ hired_at: null, rejected_at: null, withdrawn_at: null, offer_extended_at: null, offer_accepted_at: null, ...o } as Candidate);
const user = (id: string, joined: string | null) => ({ user_id: id, name: id, ats_created_at: joined ? d(joined) : null } as User);

describe('attributeRecruiters', () => {
  const reqs = [req('R1', 'nathan'), req('R2', 'olivia')];
  const users = [user('nathan', '2026-07-01T00:00:00Z'), user('olivia', '2024-01-01T00:00:00Z')];

  it('uses the ATS credit when present', () => {
    const { candidates } = attributeRecruiters([cand({ candidate_id: 'a', req_id: 'R1', credited_to_id: 'olivia', hired_at: d('2026-04-10T00:00:00Z') })], reqs, users);
    expect(candidates[0].attributed_recruiter_id).toBe('olivia');
    expect(getCandidateRecruiterId(candidates[0], reqs[0])).toBe('olivia');
  });
  it('does not credit the req owner with an outcome that predates their ATS account', () => {
    const { candidates, unattributedOutcomes } = attributeRecruiters([
      cand({ candidate_id: 'april', req_id: 'R1', hired_at: d('2026-04-10T00:00:00Z') }),
      cand({ candidate_id: 'august', req_id: 'R1', hired_at: d('2026-08-10T00:00:00Z') }),
      cand({ candidate_id: 'open', req_id: 'R1' }),
    ], reqs, users);
    expect(candidates[0].attributed_recruiter_id).toBeNull();
    expect(candidates[1].attributed_recruiter_id).toBe('nathan');
    expect(candidates[2].attributed_recruiter_id).toBe('nathan'); // still in process: current owner
    expect(unattributedOutcomes).toBe(1);
  });
  it('falls back to the owner when the join date is unknown (CSV tenants)', () => {
    const { candidates } = attributeRecruiters([cand({ candidate_id: 'x', req_id: 'R2', hired_at: d('2020-01-01T00:00:00Z') })], reqs, [user('olivia', null)]);
    expect(candidates[0].attributed_recruiter_id).toBe('olivia');
  });
  it('getCandidateRecruiterId keeps the pre-enrichment rule when the stage has not run', () => {
    expect(getCandidateRecruiterId(cand({ candidate_id: 'y', req_id: 'R1' }), reqs[0])).toBe('nathan');
  });
});
