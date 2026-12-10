/**
 * A hand-counted organization for the MCP computations
 * (docs/mcp-filters-plan-2026-10-09.md §7): three roles, two hiring managers
 * (one role has both), eleven applications with dated stage entries across
 * the Sunday→Monday boundary in America/Los_Angeles, offers extended, accepted
 * and declined, one planned start, and an agency source with its own name.
 *
 * Clock: Wednesday 2026-10-14 18:00Z. Two weeks: W1 = Oct 5–11, W2 = Oct 12–18.
 * The boundary entry is 2026-10-12T03:00Z: Monday 03:00 UTC, Sunday 20:00 LA.
 * Every other timestamp sits at 10:00Z–22:00Z so it stays in its day in both
 * timezones. People's names are fictional.
 */
import { DEFAULT_CONFIG } from '../../productivity-dashboard/types/config';
import { CandidateDisposition, EventType, RequisitionStatus, UserRole } from '../../productivity-dashboard/types/entities';
import type { Candidate, Event, Requisition, User } from '../../productivity-dashboard/types/entities';
import type { QueryRows } from '../mcpQueries';

export const FIXTURE_NOW = new Date('2026-10-14T18:00:00Z');
export const BOUNDARY_AT = new Date('2026-10-12T03:00:00Z');

export const HM_ODILE = 'gh-hm-1';
export const HM_BASTIAN = 'gh-hm-2';
export const REC_ONE = 'gh-recruiter-1';
export const REC_TWO = 'gh-recruiter-2';
export const REQ_ENG_OPEN = 'gh-job-101';
export const REQ_SALES_OPEN = 'gh-job-102';
export const REQ_ENG_CLOSED = 'gh-job-103';

const d = (s: string) => new Date(s);

export function mcpQueriesFixture(): QueryRows {
  const users: User[] = [
    { user_id: HM_ODILE, name: 'Odile Example', role: UserRole.HiringManager, team: null, manager_user_id: null, email: 'odile@example.test' },
    { user_id: HM_BASTIAN, name: 'Bastian Example', role: UserRole.HiringManager, team: null, manager_user_id: null, email: 'bastian@example.test' },
    { user_id: REC_ONE, name: 'Rae Recruiter', role: UserRole.Recruiter, team: null, manager_user_id: null, email: 'rae@example.test' },
    { user_id: REC_TWO, name: 'Rob Recruiter', role: UserRole.Recruiter, team: null, manager_user_id: null, email: 'rob@example.test' },
  ];

  const req = (over: Partial<Requisition> & Pick<Requisition, 'req_id' | 'req_title' | 'hiring_manager_id' | 'recruiter_id' | 'status' | 'opened_at'>): Requisition => ({
    req_number: null,
    function: null,
    job_family: null,
    level: null,
    location_type: 'Hybrid' as Requisition['location_type'],
    location_region: 'AMER',
    location_city: 'Eugene',
    comp_band_min: null,
    comp_band_max: null,
    closed_at: null,
    business_unit: null,
    headcount_type: null,
    priority: null,
    target_start_date: null,
    candidate_slate_required: false,
    search_firm_used: false,
    ...over,
  });

  const requisitions: Requisition[] = [
    req({ req_id: REQ_ENG_OPEN, req_number: 'JR-101', req_title: 'Staff Engineer', function: 'Engineering', cost_center: 'CC-ENG', hiring_manager_id: HM_ODILE, recruiter_id: REC_ONE, status: RequisitionStatus.Open, opened_at: d('2026-07-01T12:00:00Z'), openings_count: 1, raw_data: { gh_job_id: 101, openings: [{ id: 'op-101-0', status: 'open', application_id: null, opened_at: '2026-07-01T12:00:00Z' }] } }),
    req({ req_id: REQ_SALES_OPEN, req_number: 'JR-102', req_title: 'Account Executive', function: 'Sales', cost_center: 'CC-SALES', hiring_manager_id: HM_BASTIAN, recruiter_id: REC_TWO, status: RequisitionStatus.Open, opened_at: d('2026-05-01T12:00:00Z'), openings_count: 2, raw_data: { gh_job_id: 102, hiring_manager_ids: [HM_BASTIAN, HM_ODILE], openings: [{ id: 'op-102-0', status: 'open', application_id: null, opened_at: '2026-05-01T12:00:00Z' }, { id: 'op-102-1', status: 'open', application_id: null, opened_at: '2026-05-01T12:00:00Z' }] } }),
    req({ req_id: REQ_ENG_CLOSED, req_number: 'JR-103', req_title: 'Platform Engineer', function: 'Engineering', cost_center: 'CC-ENG', hiring_manager_id: HM_BASTIAN, recruiter_id: REC_ONE, status: RequisitionStatus.Closed, opened_at: d('2026-01-10T12:00:00Z'), closed_at: d('2026-10-01T12:00:00Z'), raw_data: { gh_job_id: 103 } }),
  ];

  const cand = (over: Partial<Candidate> & Pick<Candidate, 'candidate_id' | 'req_id' | 'current_stage'>): Candidate => ({
    source: 'Other',
    applied_at: d('2026-09-01T12:00:00Z'),
    first_contacted_at: null,
    current_stage_entered_at: null,
    disposition: CandidateDisposition.Active,
    hired_at: null,
    offer_extended_at: null,
    offer_accepted_at: null,
    ...over,
  });

  const candidates: Candidate[] = [
    // Staff Engineer (Odile)
    cand({ candidate_id: 'c1', req_id: REQ_ENG_OPEN, current_stage: 'SCREEN', current_stage_entered_at: d('2026-10-06T10:00:00Z'), normalized_source_category: 'Applied (Job Board)' }),
    cand({ candidate_id: 'c2', req_id: REQ_ENG_OPEN, current_stage: 'HM_SCREEN', current_stage_entered_at: d('2026-10-08T17:00:00Z'), normalized_source_category: 'Sourced' }),
    cand({ candidate_id: 'c3', req_id: REQ_ENG_OPEN, current_stage: 'ONSITE', current_stage_entered_at: BOUNDARY_AT, normalized_source_category: 'Agency', raw_source: 'Northwind Staffing' }),
    cand({ candidate_id: 'c4', req_id: REQ_ENG_OPEN, current_stage: 'HIRED', current_stage_entered_at: d('2026-10-13T22:00:00Z'), disposition: CandidateDisposition.Hired, is_hire: true, offer_extended_at: d('2026-10-07T17:00:00Z'), offer_accepted_at: d('2026-10-13T17:00:00Z'), hired_at: d('2026-10-13T17:00:00Z'), planned_start_at: d('2026-10-14T00:00:00Z'), normalized_source_category: 'Referral' }),
    cand({ candidate_id: 'c5', req_id: REQ_ENG_OPEN, current_stage: 'OFFER', current_stage_entered_at: d('2026-10-09T17:00:00Z'), offer_extended_at: d('2026-10-09T17:00:00Z'), normalized_source_category: 'Agency', raw_source: 'Northwind Staffing' }),
    // Account Executive (Bastian and Odile)
    cand({ candidate_id: 'c6', req_id: REQ_SALES_OPEN, current_stage: 'SCREEN', current_stage_entered_at: d('2026-10-13T20:00:00Z'), normalized_source_category: 'Applied (Career Site)' }),
    cand({ candidate_id: 'c7', req_id: REQ_SALES_OPEN, current_stage: 'HM_SCREEN', current_stage_entered_at: d('2026-10-13T17:00:00Z'), normalized_source_category: 'Sourced' }),
    cand({ candidate_id: 'c8', req_id: REQ_SALES_OPEN, current_stage: 'OFFER', current_stage_entered_at: d('2026-10-06T17:00:00Z'), offer_extended_at: d('2026-10-06T17:00:00Z'), offer_declined_at: d('2026-10-08T17:00:00Z'), normalized_source_category: 'Agency', raw_source: 'Acme Search' }),
    cand({ candidate_id: 'c9', req_id: REQ_SALES_OPEN, current_stage: 'SCREEN', current_stage_entered_at: d('2026-08-20T17:00:00Z'), disposition: CandidateDisposition.Rejected, rejected_at: d('2026-09-01T17:00:00Z'), normalized_source_category: 'Unknown' }),
    // Platform Engineer (Bastian, closed)
    cand({ candidate_id: 'c10', req_id: REQ_ENG_CLOSED, current_stage: 'HIRED', current_stage_entered_at: d('2026-09-20T17:00:00Z'), disposition: CandidateDisposition.Hired, is_hire: true, offer_extended_at: d('2026-09-10T17:00:00Z'), offer_accepted_at: d('2026-09-15T17:00:00Z'), hired_at: d('2026-09-20T17:00:00Z'), normalized_source_category: 'Internal' }),
    cand({ candidate_id: 'c11', req_id: REQ_ENG_CLOSED, current_stage: 'ONSITE', current_stage_entered_at: d('2026-10-07T17:00:00Z'), normalized_source_category: 'Sourced' }),
  ];

  let n = 0;
  const entry = (candidate_id: string, req_id: string, to_stage: string, at: Date): Event => ({
    event_id: `e${++n}`,
    candidate_id,
    req_id,
    event_type: EventType.STAGE_CHANGE,
    from_stage: null,
    to_stage,
    actor_user_id: REC_ONE,
    event_at: at,
    metadata_json: null,
  });

  const events: Event[] = [
    entry('c1', REQ_ENG_OPEN, 'SCREEN', d('2026-10-06T10:00:00Z')),                 // W1 screen
    entry('c2', REQ_ENG_OPEN, 'SCREEN', d('2026-10-06T12:00:00Z')),                 // W1 screen
    entry('c2', REQ_ENG_OPEN, 'HM_SCREEN', d('2026-10-08T17:00:00Z')),              // W1 HM screen
    entry('c3', REQ_ENG_OPEN, 'ONSITE', BOUNDARY_AT),                               // W2 in UTC, W1 in LA
    entry('c6', REQ_SALES_OPEN, 'SCREEN', d('2026-10-13T20:00:00Z')),               // W2 screen
    entry('c7', REQ_SALES_OPEN, 'SCREEN', d('2026-10-06T17:00:00Z')),               // W1 screen (one run…)
    entry('c7', REQ_SALES_OPEN, 'SCREEN', d('2026-10-07T17:00:00Z')),               // …same run, not counted again
    entry('c7', REQ_SALES_OPEN, 'HM_SCREEN', d('2026-10-13T17:00:00Z')),            // W2 HM screen
    entry('c11', REQ_ENG_CLOSED, 'ONSITE', d('2026-10-07T17:00:00Z')),              // W1 onsite on the closed role
  ];

  return { requisitions, candidates, events, users, config: DEFAULT_CONFIG };
}

// Jest runs every file under __tests__; this one is a helper for mcpQueries.test.ts.
test('fixture module loads', () => {});
