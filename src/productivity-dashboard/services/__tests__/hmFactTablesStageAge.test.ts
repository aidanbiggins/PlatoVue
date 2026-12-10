// HM fact tables: stage entry and stage age.
//
// Regression cover. The stage entry map was keyed on
// `${candidate_id}:${raw current_stage}` and string-matched against
// event.to_stage, so a candidate whose ATS current_stage label differs from
// the label written on the event ("Take Home Test" vs "Assessment") never
// matched — and stageAgeDays fell back to 0. Many active candidates read
// "0 days in stage", which is younger than
// every SLA, so review-backlog and stall logic never fired for them.
//
// The map is now keyed on the CANONICAL stage, and stageAgeDays is null when
// no event records entry into that stage. Unknown is not zero.

import { buildHMFactTables } from '../hmFactTables';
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
import { StageMappingConfig } from '../../types/config';

const DAY = 24 * 60 * 60 * 1000;
const AS_OF = new Date('2026-06-01T00:00:00Z');

// Two different raw labels for the same canonical stage — exactly the case
// the old string key could not bridge.
const STAGE_MAPPING: StageMappingConfig = {
  mappings: [
    { atsStage: 'Recruiter Screen', canonicalStage: CanonicalStage.SCREEN },
    { atsStage: 'Phone Screen', canonicalStage: CanonicalStage.SCREEN },
    { atsStage: 'Take Home Test', canonicalStage: CanonicalStage.ONSITE },
    { atsStage: 'Assessment', canonicalStage: CanonicalStage.ONSITE },
    { atsStage: 'Offer', canonicalStage: CanonicalStage.OFFER },
  ],
  unmappedStages: [],
  isComplete: true,
};

const REQ: Requisition = {
  req_id: 'R1',
  req_number: 'R1',
  req_title: 'Build Engineer',
  recruiter_id: 'rec_1',
  hiring_manager_id: 'hm_1',
  status: 'Open',
  opened_at: new Date(AS_OF.getTime() - 120 * DAY),
  closed_at: null,
} as any;

const USERS: User[] = [
  { user_id: 'rec_1', name: 'Rec One', role: UserRole.Recruiter, team: 'TA', manager_user_id: null, email: null } as any,
  { user_id: 'hm_1', name: 'HM One', role: UserRole.HiringManager, team: 'Eng', manager_user_id: null, email: null } as any,
];

function cand(id: string, rawStage: string | null, disposition = CandidateDisposition.Active): Candidate {
  return {
    candidate_id: id,
    req_id: 'R1',
    name: id,
    current_stage: rawStage,
    current_stage_entered_at: null,
    disposition,
    applied_at: new Date(AS_OF.getTime() - 90 * DAY),
    offer_extended_at: null,
    hired_at: null,
    rejected_at: null,
    withdrawn_at: null,
  } as any;
}

function evt(
  candidateId: string,
  type: EventType,
  toStage: string | null,
  daysAgo: number,
  fromStage: string | null = null
): Event {
  return {
    event_id: `${candidateId}-${type}-${daysAgo}`,
    req_id: 'R1',
    candidate_id: candidateId,
    event_type: type,
    from_stage: fromStage,
    to_stage: toStage,
    event_at: new Date(AS_OF.getTime() - daysAgo * DAY),
    actor_user_id: null,
  } as any;
}

function factFor(candidates: Candidate[], events: Event[], id: string) {
  const tables = buildHMFactTables([REQ], candidates, events, USERS, STAGE_MAPPING, AS_OF);
  return tables.candidateFacts.find(c => c.candidate_id === id)!;
}

describe('stage entry is matched on the canonical stage, not the raw label', () => {
  it('matches when the candidate label and event label differ', () => {
    const candidates = [cand('c1', 'Take Home Test')];
    // The event writes the other raw label for the same canonical stage.
    const events = [evt('c1', EventType.INTERVIEW_SCHEDULED, 'Assessment', 21)];

    const fact = factFor(candidates, events, 'c1');

    expect(fact.canonicalStage).toBe(CanonicalStage.ONSITE);
    expect(fact.currentStageEnteredAt).toEqual(new Date(AS_OF.getTime() - 21 * DAY));
    expect(fact.stageAgeDays).toBe(21);
  });

  it('reads entry from any event type, not just STAGE_CHANGE', () => {
    const candidates = [cand('c1', 'Offer')];
    // ATS pulls never write a STAGE_CHANGE for OFFER.
    const events = [
      evt('c1', EventType.STAGE_CHANGE, 'Recruiter Screen', 60),
      evt('c1', EventType.OFFER_EXTENDED, 'Offer', 14),
    ];

    const fact = factFor(candidates, events, 'c1');

    expect(events.every(e => e.from_stage === null)).toBe(true);
    expect(fact.stageAgeDays).toBe(14);
  });

  it('anchors the stay on its first entry, not the last same-stage event', () => {
    const candidates = [cand('c1', 'Assessment')];
    const events = [
      evt('c1', EventType.INTERVIEW_SCHEDULED, 'Take Home Test', 30),
      // Same canonical stage — this must not restart the clock.
      evt('c1', EventType.INTERVIEW_COMPLETED, 'Assessment', 25),
      evt('c1', EventType.FEEDBACK_SUBMITTED, 'Assessment', 22),
    ];

    const fact = factFor(candidates, events, 'c1');

    expect(fact.stageAgeDays).toBe(30);
  });

  it('uses the latest stay when a candidate re-enters a stage', () => {
    const candidates = [cand('c1', 'Recruiter Screen')];
    const events = [
      evt('c1', EventType.STAGE_CHANGE, 'Phone Screen', 90),
      evt('c1', EventType.INTERVIEW_SCHEDULED, 'Assessment', 60),
      // Sent back to screen.
      evt('c1', EventType.STAGE_CHANGE, 'Recruiter Screen', 10),
    ];

    const fact = factFor(candidates, events, 'c1');

    expect(fact.stageAgeDays).toBe(10);
  });
});

describe('stage age is null when unknown, never 0', () => {
  it('is null when no event records entry into the current stage', () => {
    const candidates = [cand('c1', 'Offer')];
    // Events only ever reached Screen — nothing records the Offer entry.
    const events = [evt('c1', EventType.STAGE_CHANGE, 'Recruiter Screen', 45)];

    const fact = factFor(candidates, events, 'c1');

    expect(fact.currentStageEnteredAt).toBeNull();
    expect(fact.stageAgeDays).toBeNull();
    expect(fact.stageAgeDays).not.toBe(0);
  });

  it('is null when the candidate has no events at all', () => {
    const fact = factFor([cand('c1', 'Recruiter Screen')], [], 'c1');

    expect(fact.stageAgeDays).toBeNull();
  });

  it('is null when the candidate has no current stage', () => {
    const fact = factFor([cand('c1', null)], [evt('c1', EventType.STAGE_CHANGE, 'Offer', 5)], 'c1');

    expect(fact.canonicalStage).toBeNull();
    expect(fact.stageAgeDays).toBeNull();
  });

  it('is null when the raw stage maps to nothing canonical', () => {
    const fact = factFor(
      [cand('c1', 'Some Custom Stage Nobody Mapped')],
      [evt('c1', EventType.STAGE_CHANGE, 'Some Custom Stage Nobody Mapped', 5)],
      'c1'
    );

    expect(fact.stageAgeDays).toBeNull();
  });

  it('still reports a real age for candidates that do match', () => {
    // Mixed cohort: one matched, one unmatched. The unmatched one must not
    // be handed a 0 that would read as "just moved".
    const candidates = [cand('c_match', 'Assessment'), cand('c_gap', 'Offer')];
    const events = [
      evt('c_match', EventType.INTERVIEW_SCHEDULED, 'Take Home Test', 40),
      evt('c_gap', EventType.STAGE_CHANGE, 'Recruiter Screen', 40),
    ];
    const tables = buildHMFactTables([REQ], candidates, events, USERS, STAGE_MAPPING, AS_OF);

    expect(tables.candidateFacts.find(c => c.candidate_id === 'c_match')!.stageAgeDays).toBe(40);
    expect(tables.candidateFacts.find(c => c.candidate_id === 'c_gap')!.stageAgeDays).toBeNull();
  });
});

describe('exited candidates keep a live stage label', () => {
  it('marks a rejected candidate inactive even though current_stage is Onsite', () => {
    // The ATS leaves current_stage at the last active stage after a rejection,
    // so isActive must come from disposition.
    const candidates = [
      cand('c_rejected', 'Take Home Test', CandidateDisposition.Rejected),
      cand('c_withdrew', 'Offer', CandidateDisposition.Withdrawn),
      cand('c_active', 'Take Home Test', CandidateDisposition.Active),
    ];
    const events = candidates.map(c => evt(c.candidate_id, EventType.INTERVIEW_SCHEDULED, 'Assessment', 12));
    const tables = buildHMFactTables([REQ], candidates, events, USERS, STAGE_MAPPING, AS_OF);

    const byId = new Map(tables.candidateFacts.map(c => [c.candidate_id, c]));
    expect(byId.get('c_rejected')!.isActive).toBe(false);
    expect(byId.get('c_withdrew')!.isActive).toBe(false);
    expect(byId.get('c_active')!.isActive).toBe(true);
    // Their stage age is still measured — it is the isActive flag, not a
    // fabricated 0, that keeps them out of backlog counts.
    expect(byId.get('c_rejected')!.stageAgeDays).toBe(12);
  });
});
