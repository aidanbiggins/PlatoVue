// A scorecard submitted a minute before the interview's recorded end is still
// that interview's scorecard; and nobody owes feedback on a rejected candidate.

import { findPendingFeedback, calculatePendingActions } from '../hmMetricsEngine';
import { DEFAULT_HM_RULES } from '../../config/hmRules';
import type { EventFact, HMFactTables, CandidateFact, ReqFact } from '../../types/hmTypes';
import { HMActionType } from '../../types/hmTypes';

const at = (iso: string) => new Date(iso);
function ev(overrides: Partial<EventFact>): EventFact {
  return {
    event_id: 'e', candidate_id: 'c1', req_id: 'R1', event_type: 'STAGE_CHANGE', from_stage: null, to_stage: null,
    actor_user_id: 'u', event_at: at('2026-01-16T21:45:00Z'), metadata_json: null,
    reqTitle: 'Role', candidateName: 'c1', actorName: 'u', hmUserId: 'hm', fromBucket: null, toBucket: null,
    ...overrides,
  } as EventFact;
}
const interview = ev({
  event_id: 'i1', event_type: 'INTERVIEW_COMPLETED', event_at: at('2026-01-16T21:45:00Z'),
  metadata_json: JSON.stringify({ started_at: '2026-01-16T21:00:00.000Z', ended_at: '2026-01-16T21:45:00.000Z', gh_interview_id: 90000125004 }),
});

it('does not let one unassociated scorecard clear two completed interviews', () => {
  const second = ev({ event_id: 'i2', event_type: 'INTERVIEW_COMPLETED', event_at: at('2026-01-17T22:00:00Z'), metadata_json: JSON.stringify({ started_at: '2026-01-17T21:00:00Z', gh_interview_id: 999 }) });
  const feedback = ev({ event_id: 'f2', event_type: 'FEEDBACK_SUBMITTED', event_at: at('2026-01-18T00:00:00Z') });
  expect(findPendingFeedback('R1', [interview, second, feedback], asOf, DEFAULT_HM_RULES)).toHaveLength(2);
  const exact = { ...feedback, metadata_json: JSON.stringify({ gh_interview_id: 999 }) };
  expect(findPendingFeedback('R1', [interview, second, exact], asOf, DEFAULT_HM_RULES)).toHaveLength(1);
});
const asOf = at('2026-09-14T00:00:00Z');

describe('findPendingFeedback', () => {
  it('pairs a scorecard by Greenhouse interview id even when it landed before the recorded end', () => {
    const feedback = ev({ event_id: 'f1', event_type: 'FEEDBACK_SUBMITTED', event_at: at('2026-01-16T21:44:12Z'), metadata_json: JSON.stringify({ gh_interview_id: 90000125004 }) });
    expect(findPendingFeedback('R1', [interview, feedback], asOf, DEFAULT_HM_RULES)).toEqual([]);
  });
  it('accepts a scorecard with no interview id once the interview has started', () => {
    const feedback = ev({ event_id: 'f1', event_type: 'FEEDBACK_SUBMITTED', event_at: at('2026-01-16T21:10:00Z') });
    expect(findPendingFeedback('R1', [interview, feedback], asOf, DEFAULT_HM_RULES)).toEqual([]);
  });
  it('still flags an interview whose only scorecard is from an earlier one', () => {
    const earlier = ev({ event_id: 'f0', event_type: 'FEEDBACK_SUBMITTED', event_at: at('2026-01-09T01:45:00Z'), metadata_json: JSON.stringify({ gh_interview_id: 90000126004 }) });
    expect(findPendingFeedback('R1', [interview, earlier], asOf, DEFAULT_HM_RULES)).toHaveLength(1);
  });
});

describe('calculatePendingActions — terminal candidates', () => {
  it('owes no feedback on a candidate who was rejected after the interview', () => {
    const req = { req_id: 'R1', req_title: 'Role', req_number: null, hiring_manager_id: 'hm', isOpen: true } as unknown as ReqFact;
    const cand = { candidate_id: 'c1', req_id: 'R1', name: 'c1', isActive: false } as unknown as CandidateFact;
    const tables = { reqFacts: [req], candidateFacts: [cand], eventFacts: [interview], asOfDate: asOf } as unknown as HMFactTables;
    const actions = calculatePendingActions(tables, [], DEFAULT_HM_RULES);
    expect(actions.filter(a => a.actionType === HMActionType.FEEDBACK_DUE)).toEqual([]);
  });
});

describe('HM fact tables — a transferred application is closed', () => {
  it('marks a candidate moved to another req as inactive, so no review is owed', () => {
    const { buildHMFactTables } = jest.requireActual('../hmFactTables');
    const { CandidateDisposition, RequisitionStatus } = jest.requireActual('../../types/entities');
    const req = { req_id: 'R1', req_title: 'Role', status: RequisitionStatus.Open, hiring_manager_id: 'hm', recruiter_id: 'rec', opened_at: at('2026-01-01T00:00:00Z'), closed_at: null } as never;
    const cand = { candidate_id: 'c1', req_id: 'R1', name: null, current_stage: 'HM_SCREEN', current_stage_entered_at: at('2026-08-04T00:00:00Z'), disposition: CandidateDisposition.Transferred, applied_at: at('2026-02-25T00:00:00Z'), hired_at: null, rejected_at: null, withdrawn_at: null, offer_extended_at: null, offer_accepted_at: null } as never;
    const { DEFAULT_CONFIG } = jest.requireActual('../../types/config');
    const tables = buildHMFactTables([req], [cand], [], [], DEFAULT_CONFIG.stageMapping, asOf);
    expect(tables.candidateFacts[0].isActive).toBe(false);
    const actions = calculatePendingActions(tables, [], DEFAULT_HM_RULES);
    expect(actions.filter(a => a.actionType === HMActionType.REVIEW_DUE)).toEqual([]);
  });
});

describe('HM review vs decision', () => {
  it('keeps a two-interview stage unanswered when its only scorecard is unassociated', () => {
    const { buildHMFactTables } = jest.requireActual('../hmFactTables');
    const { CandidateDisposition, RequisitionStatus, EventType } = jest.requireActual('../../types/entities');
    const { DEFAULT_CONFIG } = jest.requireActual('../../types/config');
    const req = { req_id: 'R1', req_title: 'Role', status: RequisitionStatus.Open, hiring_manager_id: 'hm', opened_at: at('2026-01-01'), closed_at: null } as never;
    const candidate = { candidate_id: 'c1', req_id: 'R1', current_stage: 'HM_SCREEN', disposition: CandidateDisposition.Active, applied_at: at('2026-01-01') } as never;
    const first = { event_id: 'i1', candidate_id: 'c1', req_id: 'R1', event_type: EventType.INTERVIEW_COMPLETED, to_stage: 'HM_SCREEN', event_at: at('2026-03-18'), metadata_json: null };
    const second = { ...first, event_id: 'i2', event_at: at('2026-03-19') };
    const feedback = { ...first, event_id: 'f1', event_type: EventType.FEEDBACK_SUBMITTED, event_at: at('2026-03-20') };
    const tables = buildHMFactTables([req], [candidate], [first, second, feedback], [], DEFAULT_CONFIG.stageMapping, asOf);
    expect(tables.candidateFacts[0].stageInterviewAt).not.toBeNull();
    expect(tables.candidateFacts[0].stageFeedbackAt).toBeNull();
  });
  it('asks for a decision, not a resume review, once the hiring manager has screened the candidate', () => {
    const { buildHMFactTables } = jest.requireActual('../hmFactTables');
    const { CandidateDisposition, RequisitionStatus, EventType } = jest.requireActual('../../types/entities');
    const { DEFAULT_CONFIG } = jest.requireActual('../../types/config');
    const req = { req_id: 'R1', req_title: 'Role', status: RequisitionStatus.Open, hiring_manager_id: 'hm', recruiter_id: 'rec', opened_at: at('2026-01-01T00:00:00Z'), closed_at: null } as never;
    const cand = { candidate_id: 'c1', req_id: 'R1', name: null, current_stage: 'HM_SCREEN', current_stage_entered_at: at('2026-03-11T17:39:34Z'), disposition: CandidateDisposition.Active, applied_at: at('2026-03-06T00:00:00Z'), hired_at: null, rejected_at: null, withdrawn_at: null, offer_extended_at: null, offer_accepted_at: null } as never;
    const screen = { event_id: 'i1', candidate_id: 'c1', req_id: 'R1', event_type: EventType.INTERVIEW_COMPLETED, from_stage: null, to_stage: 'HM_SCREEN', actor_user_id: 'hm', event_at: at('2026-03-18T23:30:00Z'), metadata_json: null } as never;
    const scorecard = { ...screen, event_id: 'f1', event_type: EventType.FEEDBACK_SUBMITTED, event_at: at('2026-03-20T16:40:00Z') } as never;
    const tables = buildHMFactTables([req], [cand], [screen, scorecard], [], DEFAULT_CONFIG.stageMapping, asOf);
    const actions = calculatePendingActions(tables, [], DEFAULT_HM_RULES);
    expect(actions.map(a => a.actionType)).toEqual([HMActionType.DECISION_DUE]);
    expect(actions[0].suggestedAction).toMatch(/screen is done/);
  });
});
