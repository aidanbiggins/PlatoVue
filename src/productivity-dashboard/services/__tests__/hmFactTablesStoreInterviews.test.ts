/**
 * Main-thread fallbacks (Command Center, Capacity, Plan, Ask, Rebalancer)
 * hand buildHMFactTables the store's classification under the org's held
 * rule (storeHMInterviews), as worker phase 9b and the Hiring Managers tab
 * do. Without it the tables classified with no rule: scorecard-only
 * interviews counted even with the switch off.
 */
import { buildHMFactTables, storeHMInterviews } from '../hmFactTables';
import { calculatePendingActions } from '../hmMetricsEngine';
import { DEFAULT_HM_RULES } from '../../config/hmRules';
import { DEFAULT_CONFIG } from '../../types/config';
import { EventType, type Candidate, type Event, type Requisition, type User } from '../../types/entities';

const NOW = new Date('2026-10-11T15:00:00Z');
const d = (n: number) => new Date(NOW.getTime() - n * 864e5);
const reqs = [
  { req_id: 'R1', req_title: 'Eng', opened_at: d(100), closed_at: null, status: 'Open', hiring_manager_id: 'gh-hm-1', recruiter_id: 'gh-recruiter-9' },
  { req_id: 'R2', req_title: 'Eng2', opened_at: d(100), closed_at: null, status: 'Open', hiring_manager_id: 'gh-hm-1', recruiter_id: 'gh-recruiter-9' },
] as unknown as Requisition[];
const cands = [
  { candidate_id: 'C1', req_id: 'R1', applied_at: d(40), current_stage: 'HM_SCREEN', current_stage_entered_at: d(20), disposition: 'Active' },
  { candidate_id: 'C2', req_id: 'R2', applied_at: d(40), current_stage: 'ONSITE', current_stage_entered_at: d(20), disposition: 'Active' },
] as unknown as Candidate[];
const events = [
  { event_id: 's1', candidate_id: 'C1', req_id: 'R1', event_type: EventType.STAGE_CHANGE, to_stage: 'HM_SCREEN', from_stage: 'SCREEN', actor_user_id: null, event_at: d(20), metadata_json: null },
  // The kit is booked elsewhere (C2), so C1's card is an interview, not a review step.
  { event_id: 'b2', candidate_id: 'C2', req_id: 'R2', event_type: EventType.INTERVIEW_COMPLETED, to_stage: 'HM_SCREEN', from_stage: null, actor_user_id: 'gh-hm-1', event_at: d(25),
    metadata_json: JSON.stringify({ gh_interview_id: 5, interview_name: 'HM Screen', interviewer_ids: ['gh-hm-1'], started_at: d(25).toISOString(), ended_at: d(25).toISOString(), duration_min: 30 }) },
  // C1's HM screen is recorded by scorecard only (never scheduled in Greenhouse).
  { event_id: 'f1', candidate_id: 'C1', req_id: 'R1', event_type: EventType.FEEDBACK_SUBMITTED, to_stage: 'HM_SCREEN', from_stage: null, actor_user_id: 'gh-hm-1', event_at: d(15),
    metadata_json: JSON.stringify({ gh_interview_id: 6, interviewer_id: 'gh-hm-1', overall_recommendation: 'yes', interview_name: 'HM Screen', interviewed_at: d(15).toISOString() }) },
] as unknown as Event[];
const users = [{ user_id: 'gh-hm-1', name: 'H', role: 'HiringManager' }, { user_id: 'gh-recruiter-9', name: 'R', role: 'Recruiter' }] as unknown as User[];

const actionsFor = (countScorecardOnlyInterviews: boolean, viewCandidates: Candidate[] = cands) => {
  const config = { ...DEFAULT_CONFIG, countScorecardOnlyInterviews };
  const viewIds = new Set(viewCandidates.map(c => c.candidate_id));
  const viewEvents = events.filter(e => viewIds.has(e.candidate_id));
  const tables = buildHMFactTables(reqs, viewCandidates, viewEvents, users, config.stageMapping, NOW, viewEvents, viewEvents,
    storeHMInterviews({ events, candidates: cands }, config, undefined, NOW));
  return calculatePendingActions(tables, users, DEFAULT_HM_RULES).filter(a => a.reqId === 'R1').map(a => a.actionType);
};

describe('storeHMInterviews', () => {
  it('honours the scorecard-only switch: off, the card-only HM screen is not an interview held, so the review is due', () => {
    expect(actionsFor(false)).toEqual(['REVIEW_DUE']);
    expect(actionsFor(true)).toEqual(['DECISION_DUE']);
  });

  it('reads the store\'s booked kits on a filtered view: the kit booked only for a candidate outside the view still counts', () => {
    // C2 (who holds the only booking of the kit) is filtered out of the view.
    expect(actionsFor(true, cands.filter(c => c.candidate_id === 'C1'))).toEqual(['DECISION_DUE']);
  });
});
