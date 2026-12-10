// HM fact tables: stage entry must be dated from the full event history,
// not from the events inside the reporting window.
//
// Regression cover. HiringManagersTabV2 windows events to the active date
// range and passed that windowed set to buildHMFactTables. A candidate who
// entered HM_SCREEN before the window has no entry event inside it, so
// currentStageEnteredAt came back null, stageAgeDays came back null, and
// calculatePendingActions skips null — so the pending review/decision queues
// silently dropped the people who had waited LONGEST. A large share of
// active candidates last entered a stage before the window, including some
// sitting in HM_SCREEN / ONSITE / FINAL.
//
// The fix: stage entry reads the unwindowed events for the reqs in scope.
// Latency measurements stay windowed.

import { buildHMFactTables } from '../hmFactTables';
import { calculatePendingActions } from '../hmMetricsEngine';
import { DEFAULT_HM_RULES } from '../../config/hmRules';
import {
  Requisition,
  Candidate,
  Event,
  User,
  UserRole,
  EventType,
  CandidateDisposition,
  CanonicalStage,
} from '../../types/entities';
import { HMActionType } from '../../types/hmTypes';
import { StageMappingConfig } from '../../types/config';

const DAY = 24 * 60 * 60 * 1000;
const AS_OF = new Date('2026-06-01T00:00:00Z');
// The reporting window the tab would apply: the last 90 days.
const WINDOW_START = new Date(AS_OF.getTime() - 90 * DAY);

const STAGE_MAPPING: StageMappingConfig = {
  mappings: [
    { atsStage: 'Hiring Manager Review', canonicalStage: CanonicalStage.HM_SCREEN },
    { atsStage: 'Final Round', canonicalStage: CanonicalStage.FINAL },
  ],
  unmappedStages: [],
  isComplete: true,
};

const REQ: Requisition = {
  req_id: 'R1',
  req_number: 'R1',
  req_title: 'Cloud Engineer',
  recruiter_id: 'rec_1',
  hiring_manager_id: 'hm_1',
  status: 'Open',
  opened_at: new Date(AS_OF.getTime() - 300 * DAY),
  closed_at: null,
} as any;

const USERS: User[] = [
  { user_id: 'rec_1', name: 'Rec One', role: UserRole.Recruiter, team: 'TA', manager_user_id: null, email: null } as any,
  { user_id: 'hm_1', name: 'HM One', role: UserRole.HiringManager, team: 'Eng', manager_user_id: null, email: null } as any,
];

function cand(id: string, rawStage: string): Candidate {
  return {
    candidate_id: id,
    req_id: 'R1',
    name: id,
    current_stage: rawStage,
    current_stage_entered_at: null,
    disposition: CandidateDisposition.Active,
    applied_at: new Date(AS_OF.getTime() - 200 * DAY),
    offer_extended_at: null,
    hired_at: null,
    rejected_at: null,
    withdrawn_at: null,
  } as any;
}

function evt(candidateId: string, toStage: string, daysAgo: number): Event {
  return {
    event_id: `${candidateId}-${toStage}-${daysAgo}`,
    req_id: 'R1',
    candidate_id: candidateId,
    event_type: EventType.STAGE_CHANGE,
    from_stage: null,
    to_stage: toStage,
    event_at: new Date(AS_OF.getTime() - daysAgo * DAY),
    actor_user_id: null,
  } as any;
}

// The longest waiter: moved into HM review 150 days ago, i.e. before the
// 90-day window opens. Nothing has happened to them since.
const OLD_WAITER = cand('c_old', 'Hiring Manager Review');
const OLD_WAITER_ENTRY = evt('c_old', 'Hiring Manager Review', 150);

// A recent waiter, entered inside the window, for contrast.
const RECENT_WAITER = cand('c_recent', 'Hiring Manager Review');
const RECENT_WAITER_ENTRY = evt('c_recent', 'Hiring Manager Review', 20);

const ALL_EVENTS = [OLD_WAITER_ENTRY, RECENT_WAITER_ENTRY];
const WINDOWED_EVENTS = ALL_EVENTS.filter(e => e.event_at >= WINDOW_START);

describe('stage entry is dated from unwindowed events', () => {
  it('keeps the real stage age for a candidate who entered before the window', () => {
    const tables = buildHMFactTables(
      [REQ],
      [OLD_WAITER, RECENT_WAITER],
      WINDOWED_EVENTS,
      USERS,
      STAGE_MAPPING,
      AS_OF,
      ALL_EVENTS
    );

    const byId = new Map(tables.candidateFacts.map(c => [c.candidate_id, c]));
    expect(byId.get('c_old')!.currentStageEnteredAt).toEqual(OLD_WAITER_ENTRY.event_at);
    expect(byId.get('c_old')!.stageAgeDays).toBe(150);
    expect(byId.get('c_recent')!.stageAgeDays).toBe(20);
  });

  it('lists the pre-window waiter as pending review, with the right age', () => {
    const tables = buildHMFactTables(
      [REQ],
      [OLD_WAITER, RECENT_WAITER],
      WINDOWED_EVENTS,
      USERS,
      STAGE_MAPPING,
      AS_OF,
      ALL_EVENTS
    );

    const reviews = calculatePendingActions(tables, USERS, DEFAULT_HM_RULES)
      .filter(a => a.actionType === HMActionType.REVIEW_DUE);

    expect(reviews.map(a => a.candidateId).sort()).toEqual(['c_old', 'c_recent']);
    // Most overdue first — the longest waiter leads the queue.
    expect(reviews[0].candidateId).toBe('c_old');
    expect(reviews[0].daysWaiting).toBe(150);
    expect(reviews[0].daysOverdue).toBe(150 - DEFAULT_HM_RULES.hmReviewDueDays);
  });

  it('is the windowed events that used to drop the longest waiter', () => {
    // Documents the old behaviour: with only the windowed events, the
    // pre-window waiter has no entry event, so their age is unknown and the
    // queue shows only the recent one.
    const tables = buildHMFactTables(
      [REQ],
      [OLD_WAITER, RECENT_WAITER],
      WINDOWED_EVENTS,
      USERS,
      STAGE_MAPPING,
      AS_OF
    );

    const byId = new Map(tables.candidateFacts.map(c => [c.candidate_id, c]));
    expect(byId.get('c_old')!.stageAgeDays).toBeNull();

    const reviews = calculatePendingActions(tables, USERS, DEFAULT_HM_RULES)
      .filter(a => a.actionType === HMActionType.REVIEW_DUE);
    expect(reviews.map(a => a.candidateId)).toEqual(['c_recent']);
  });

  it('defaults to the events it was given when no separate history is passed', () => {
    const tables = buildHMFactTables([REQ], [OLD_WAITER], ALL_EVENTS, USERS, STAGE_MAPPING, AS_OF);
    expect(tables.candidateFacts[0].stageAgeDays).toBe(150);
  });
});

describe('final-decision waiters follow the same rule', () => {
  it('lists a pre-window FINAL candidate as a decision due', () => {
    const finalist = cand('c_final', 'Final Round');
    const entry = evt('c_final', 'Final Round', 120);

    const tables = buildHMFactTables(
      [REQ],
      [finalist],
      [], // nothing at all inside the window
      USERS,
      STAGE_MAPPING,
      AS_OF,
      [entry]
    );

    const decisions = calculatePendingActions(tables, USERS, DEFAULT_HM_RULES)
      .filter(a => a.actionType === HMActionType.DECISION_DUE);

    expect(decisions).toHaveLength(1);
    expect(decisions[0].candidateId).toBe('c_final');
    expect(decisions[0].daysWaiting).toBe(120);
  });
});

it('preserves the source interview identity for separate feedback actions on one candidate', () => {
  const candidate = cand('c_interview', 'Final Round');
  const interviews = ['interview-a', 'interview-b'].map(eventId => ({
    ...evt(candidate.candidate_id, 'Final Round', 10),
    event_id: eventId,
    event_type: EventType.INTERVIEW_COMPLETED,
  }));
  const tables = buildHMFactTables([REQ], [candidate], interviews, USERS, STAGE_MAPPING, AS_OF);
  const feedback = calculatePendingActions(tables, USERS, DEFAULT_HM_RULES)
    .filter(action => action.actionType === HMActionType.FEEDBACK_DUE);
  expect(feedback).toHaveLength(2);
  expect(feedback.map(action => action.sourceEventId)).toEqual(['interview-a', 'interview-b']);
  expect(feedback.every(action => action.candidateId === candidate.candidate_id)).toBe(true);
});
