/**
 * The Phase 2 organization: the hand-counted Phase 1 fixture plus closures
 * and offers of every kind (docs/mcp-filters-plan-2026-10-09.md §8), so the
 * Phase 1 counts stay exactly as mcpQueries.test.ts expects.
 *
 * Added, all on the same clock (2026-10-14 18:00Z, range 2026-07-16..now):
 *   c12  Staff Engineer, Sourced; onsite 09-25; the company rejected 10-02 from
 *        Onsite (REJECTION_SENT names the stage) with reason "Lacking skill(s)".
 *   c13  Account Executive, Applied (Job Board); withdrew 10-03 from the screen,
 *        no reason, no terminal event (the stage comes from current_stage).
 *   c14  Account Executive, Referral; offer 09-28, then the company rejected
 *        10-01 with the offer still out: a closed offer and a rejection.
 *   c15  Staff Engineer, Agency "Northwind Staffing"; onsite 10-08, still active.
 *   c16  Account Executive, Sourced; offer 09-25, withdrew 09-30 after the
 *        offer: a declined offer, not a withdrawal.
 *   c8   (from Phase 1) gains the picklist reason "Accepted another offer".
 */
import { CandidateDisposition, EventType } from '../../productivity-dashboard/types/entities';
import type { Candidate, Event } from '../../productivity-dashboard/types/entities';
import type { QueryRows } from '../mcpQueries';
import { REQ_ENG_OPEN, REQ_SALES_OPEN, mcpQueriesFixture } from './mcpQueriesFixture';

const d = (s: string) => new Date(s);

export function mcpPhase2Fixture(): QueryRows {
  const base = mcpQueriesFixture();
  const template = base.candidates[0];
  const cand = (over: Partial<Candidate> & Pick<Candidate, 'candidate_id' | 'req_id' | 'current_stage'>): Candidate => ({
    ...template,
    source: 'Other',
    applied_at: d('2026-09-01T12:00:00Z'),
    first_contacted_at: null,
    current_stage_entered_at: null,
    disposition: CandidateDisposition.Active,
    hired_at: null,
    offer_extended_at: null,
    offer_accepted_at: null,
    offer_declined_at: undefined,
    rejected_at: undefined,
    withdrawn_at: undefined,
    rejection_reason: undefined,
    raw_source: undefined,
    normalized_source_category: undefined,
    ...over,
  });

  const candidates: Candidate[] = base.candidates.map(c => (c.candidate_id === 'c8' ? { ...c, rejection_reason: 'Accepted another offer' } : c));
  candidates.push(
    cand({ candidate_id: 'c12', req_id: REQ_ENG_OPEN, current_stage: 'HM_SCREEN', current_stage_entered_at: d('2026-09-20T17:00:00Z'), disposition: CandidateDisposition.Rejected, rejected_at: d('2026-10-02T17:00:00Z'), rejection_reason: 'Lacking skill(s)/qualification(s)', normalized_source_category: 'Sourced' }),
    cand({ candidate_id: 'c13', req_id: REQ_SALES_OPEN, current_stage: 'SCREEN', current_stage_entered_at: d('2026-09-28T17:00:00Z'), disposition: CandidateDisposition.Withdrawn, withdrawn_at: d('2026-10-03T17:00:00Z'), normalized_source_category: 'Applied (Job Board)' }),
    cand({ candidate_id: 'c14', req_id: REQ_SALES_OPEN, current_stage: 'OFFER', current_stage_entered_at: d('2026-09-28T17:00:00Z'), disposition: CandidateDisposition.Rejected, rejected_at: d('2026-10-01T17:00:00Z'), offer_extended_at: d('2026-09-28T17:00:00Z'), normalized_source_category: 'Referral' }),
    cand({ candidate_id: 'c15', req_id: REQ_ENG_OPEN, current_stage: 'ONSITE', current_stage_entered_at: d('2026-10-08T17:00:00Z'), applied_at: d('2026-09-15T12:00:00Z'), normalized_source_category: 'Agency', raw_source: 'Northwind Staffing' }),
    cand({ candidate_id: 'c16', req_id: REQ_SALES_OPEN, current_stage: 'OFFER', current_stage_entered_at: d('2026-09-25T17:00:00Z'), disposition: CandidateDisposition.Withdrawn, withdrawn_at: d('2026-09-30T17:00:00Z'), offer_extended_at: d('2026-09-25T17:00:00Z'), normalized_source_category: 'Sourced' }),
  );

  let n = 100;
  const ev = (candidate_id: string, req_id: string, event_type: EventType, from_stage: string | null, to_stage: string, at: Date): Event => ({
    event_id: `p${++n}`,
    candidate_id,
    req_id,
    event_type,
    from_stage,
    to_stage,
    actor_user_id: 'gh-recruiter-1',
    event_at: at,
    metadata_json: null,
  });
  const events: Event[] = [
    ...base.events,
    ev('c12', REQ_ENG_OPEN, EventType.STAGE_CHANGE, null, 'ONSITE', d('2026-09-25T17:00:00Z')),
    ev('c12', REQ_ENG_OPEN, EventType.REJECTION_SENT, 'ONSITE', 'REJECTED', d('2026-10-02T17:00:00Z')),
    ev('c15', REQ_ENG_OPEN, EventType.STAGE_CHANGE, null, 'ONSITE', d('2026-10-08T17:00:00Z')),
  ];

  return { ...base, candidates, events };
}

// Jest runs every file under __tests__; this one is a helper for mcpQueriesPhase2.test.ts.
test('phase 2 fixture module loads', () => {});
