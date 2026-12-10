import { backupsNote, buildOutstandingOfferRows, daysOut, daysToExpiry, isOutstandingOffer, openingsNote } from '../outstandingOffersService';
import { evidenceLookup } from '../evidenceRows';
import { CandidateDisposition, type Candidate, type Requisition, type User } from '../../types/entities';
import { DEFAULT_CONFIG } from '../../types/config';

const reqs = [
  { req_id: 'r1', req_title: 'Platform Software Engineer', req_number: 'JR1', hiring_manager_id: 'hm', recruiter_id: 'rec', opened_at: new Date('2026-06-03T12:00:00Z'), status: 'Open' },
  { req_id: 'r2', req_title: 'Civil Engineer', req_number: 'JR2', hiring_manager_id: 'hm', recruiter_id: 'rec', opened_at: null, status: 'Open' },
] as unknown as Requisition[];
const users = [{ user_id: 'hm', name: 'Odile' }, { user_id: 'rec', name: 'Ezra' }] as unknown as User[];
const cand = (id: string, reqId: string, extra: Partial<Candidate>) => ({
  candidate_id: id, req_id: reqId, disposition: CandidateDisposition.Active, current_stage: 'OFFER', ...extra,
} as unknown as Candidate);

const candidates = [
  cand('a', 'r1', { offer_extended_at: new Date('2026-09-02T12:00:00Z'), planned_start_at: new Date('2026-10-12T12:00:00Z'), offer_expires_at: new Date('2026-09-30T12:00:00') }),
  cand('b', 'r1', { offer_extended_at: new Date('2026-09-20T12:00:00Z') }),
  cand('c', 'r1', { current_stage: 'FINAL' }),
  cand('d', 'r1', { current_stage: 'FINAL', disposition: CandidateDisposition.Rejected }),
  cand('e', 'r2', { offer_extended_at: new Date('2026-09-01T12:00:00Z'), offer_accepted_at: new Date('2026-09-03T12:00:00Z'), disposition: CandidateDisposition.Hired }),
  cand('f', 'r2', { offer_extended_at: new Date('2026-09-05T12:00:00Z'), disposition: CandidateDisposition.Rejected, rejected_at: new Date('2026-09-10T12:00:00Z') }),
];

describe('outstanding offers', () => {
  it('counts only offers still waiting on the candidate', () => {
    expect(candidates.filter(isOutstandingOffer).map(c => c.candidate_id)).toEqual(['a', 'b']);
  });

  it('carries the role, dates, backups and openings with each offer', () => {
    const rows = buildOutstandingOfferRows({
      pending: candidates, allCandidates: candidates, requisitions: reqs,
      lookup: evidenceLookup(reqs, users), mapping: DEFAULT_CONFIG.stageMapping,
      openings: new Map([['r1', 2]]),
    });
    expect(rows.map(r => r.candidateId)).toEqual(['a', 'b']);
    const [a] = rows;
    expect(a.reqTitle).toBe('Platform Software Engineer');
    expect(a.hiringManagerName).toBe('Odile');
    expect(a.at).toEqual(new Date('2026-09-02T12:00:00Z'));
    expect(a.outstanding).toEqual({
      roleOpenedAt: new Date('2026-06-03T12:00:00Z'),
      proposedStart: new Date('2026-10-12T12:00:00Z'),
      expiresAt: new Date('2026-09-30T12:00:00'),
      finalBackups: 1,
      otherOffers: 1,
      openings: 2,
    });
    expect(rows[1].outstanding!.proposedStart).toBeNull();
    expect(rows[1].outstanding!.expiresAt).toBeNull();
  });

  it('says what an acceptance does to the openings, and who is behind', () => {
    expect(openingsNote({ openings: 2, otherOffers: 1 })).toBe('2 offers out for 2 openings');
    expect(openingsNote({ openings: 1, otherOffers: 0 })).toBe('Fills the last opening');
    expect(openingsNote({ openings: 1, otherOffers: 1 })).toBe('2 offers out for the last opening');
    expect(openingsNote({ openings: 4, otherOffers: 0 })).toBe('3 openings left if accepted');
    expect(openingsNote({ openings: null, otherOffers: 0 })).toBe('Openings not settled in the ATS');
    expect(backupsNote({ finalBackups: 2, otherOffers: 1 })).toBe('2 at Final · 1 other offer out');
    expect(backupsNote({ finalBackups: 0, otherOffers: 0 })).toBe('No one at Final');
  });

  it('counts waiting days and days to expiry by calendar day', () => {
    const today = new Date('2026-09-28T09:00:00');
    expect(daysOut(new Date('2026-09-02T12:00:00'), today)).toBe(26);
    expect(daysOut(new Date('2026-09-28T18:00:00'), today)).toBe(0);
    // Dated ahead of today: negative, never clamped to 'today'.
    expect(daysOut(new Date('2026-10-01T12:00:00'), today)).toBe(-3);
    expect(daysOut(null, today)).toBeNull();
    expect(daysToExpiry(new Date('2026-09-30T12:00:00'), today)).toBe(2);
    expect(daysToExpiry(new Date('2026-09-25T12:00:00'), today)).toBe(-3);
    expect(daysToExpiry(null, today)).toBeNull();
  });
});
