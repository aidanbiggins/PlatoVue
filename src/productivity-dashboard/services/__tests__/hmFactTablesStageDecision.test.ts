// HM fact tables: who is actually holding a candidate up.
//
// The decision bucket read the candidate's stage and nothing else, so every
// active candidate in an HM stage was reported as "awaiting hiring-manager
// review" — including the ones whose interview was done and whose scorecard
// was already in. Many active candidates in HM stages had already been
// answered and were still shown as a wait on the manager, while the ones
// who genuinely owed a scorecard sat in the same
// bucket and the Feedback due column read zero on every req.
//
// The bucket now reads the events: an interview held in this stage with no
// scorecard is HM_FEEDBACK; once the scorecard lands the row keeps its stage
// bucket and carries the decision, and the manager is no longer counted in
// the review backlog.

import { buildHMFactTables } from '../hmFactTables';
import { buildHMReqRollups, hmDecisionNote } from '../hmMetricsEngine';
import { DEFAULT_HM_RULES } from '../../config/hmRules';
import { HMDecisionBucket } from '../../types/hmTypes';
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
const AS_OF = new Date('2026-09-17T00:00:00Z');

// The note prints dates the way every other evidence row does: in the
// reader's own zone. Build the expected text the same way so the test pins
// which timestamp is used, not which timezone the suite happens to run in.
const day = (d: Date) => d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
const daysBefore = (n: number) => new Date(AS_OF.getTime() - n * DAY);

const STAGE_MAPPING: StageMappingConfig = {
  mappings: [
    { atsStage: 'Recruiter Phone Screen', canonicalStage: CanonicalStage.SCREEN },
    { atsStage: 'Hiring Manager Interview', canonicalStage: CanonicalStage.HM_SCREEN },
    { atsStage: 'Technical Interview', canonicalStage: CanonicalStage.ONSITE },
  ],
  unmappedStages: [],
  isComplete: true,
};

const REQ: Requisition = {
  req_id: 'R1',
  req_number: 'JR900011',
  req_title: 'Platform Controls Engineer',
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

function cand(id: string, rawStage: string): Candidate {
  return {
    candidate_id: id,
    req_id: 'R1',
    name: id,
    current_stage: rawStage,
    current_stage_entered_at: null,
    disposition: CandidateDisposition.Active,
    applied_at: new Date(AS_OF.getTime() - 36 * DAY),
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
  metadata: Record<string, unknown> | null = null
): Event {
  return {
    event_id: `${candidateId}-${type}-${daysAgo}`,
    req_id: 'R1',
    candidate_id: candidateId,
    event_type: type,
    from_stage: null,
    to_stage: toStage,
    event_at: new Date(AS_OF.getTime() - daysAgo * DAY),
    actor_user_id: null,
    metadata_json: metadata ? JSON.stringify(metadata) : null,
  } as any;
}

function factFor(candidates: Candidate[], events: Event[], id: string) {
  const tables = buildHMFactTables([REQ], candidates, events, USERS, STAGE_MAPPING, AS_OF);
  return tables.candidateFacts.find(c => c.candidate_id === id)!;
}

// The real shape of the application that prompted this: entered the HM stage
// 22 days ago, interviewed 6 days ago, scorecard in 2 days ago saying no.
const enteredHmStage = (id: string) => evt(id, EventType.STAGE_CHANGE, 'Hiring Manager Interview', 22);
const hmInterview = (id: string) =>
  evt(id, EventType.INTERVIEW_COMPLETED, 'Hiring Manager Interview', 6, {
    gh_interview_id: 90000118004,
    started_at: new Date(AS_OF.getTime() - 6 * DAY).toISOString(),
    interview_name: 'Hiring Manager Phone Screen',
  });
const hmScorecard = (id: string, recommendation = 'no') =>
  evt(id, EventType.FEEDBACK_SUBMITTED, 'Hiring Manager Interview', 2, {
    gh_interview_id: 90000118004,
    overall_recommendation: recommendation,
  });

describe('the decision bucket reads the scorecard, not just the stage', () => {
  it('counts an interview with no scorecard as Feedback due', () => {
    const fact = factFor(
      [cand('c1', 'Hiring Manager Interview')],
      [enteredHmStage('c1'), hmInterview('c1')],
      'c1'
    );

    expect(fact.decisionBucket).toBe(HMDecisionBucket.HM_FEEDBACK);
    expect(fact.stageInterviewAt).toEqual(new Date(AS_OF.getTime() - 6 * DAY));
    expect(fact.stageFeedbackAt).toBeNull();
  });

  it('does not call it feedback due once the scorecard is in', () => {
    const fact = factFor(
      [cand('c1', 'Hiring Manager Interview')],
      [enteredHmStage('c1'), hmInterview('c1'), hmScorecard('c1')],
      'c1'
    );

    expect(fact.decisionBucket).toBe(HMDecisionBucket.HM_REVIEW);
    expect(fact.stageFeedbackAt).toEqual(new Date(AS_OF.getTime() - 2 * DAY));
    expect(fact.stageFeedbackDecision).toBe('no');
  });

  it('leaves a candidate nobody has interviewed yet in the stage bucket', () => {
    const fact = factFor([cand('c1', 'Hiring Manager Interview')], [enteredHmStage('c1')], 'c1');

    expect(fact.decisionBucket).toBe(HMDecisionBucket.HM_REVIEW);
    expect(fact.stageInterviewAt).toBeNull();
    expect(fact.stageFeedbackAt).toBeNull();
  });

  it('keeps an earlier stage’s scorecard out of this stage’s answer', () => {
    // The recruiter screen was held and scorecarded; the HM interview has
    // happened but nobody has written it up. The HM still owes a scorecard.
    const fact = factFor(
      [cand('c1', 'Hiring Manager Interview')],
      [
        evt('c1', EventType.SCREEN_COMPLETED, 'Recruiter Phone Screen', 34, { gh_interview_id: 90000119004 }),
        evt('c1', EventType.FEEDBACK_SUBMITTED, 'Recruiter Phone Screen', 30, {
          gh_interview_id: 90000119004,
          overall_recommendation: 'yes',
        }),
        enteredHmStage('c1'),
        hmInterview('c1'),
      ],
      'c1'
    );

    expect(fact.decisionBucket).toBe(HMDecisionBucket.HM_FEEDBACK);
    expect(fact.stageFeedbackDecision).toBeNull();
  });

  it('ignores an answer given before the candidate re-entered the stage', () => {
    const fact = factFor(
      [cand('c1', 'Hiring Manager Interview')],
      [
        evt('c1', EventType.INTERVIEW_COMPLETED, 'Hiring Manager Interview', 60, { gh_interview_id: 1 }),
        evt('c1', EventType.FEEDBACK_SUBMITTED, 'Hiring Manager Interview', 58, {
          gh_interview_id: 1,
          overall_recommendation: 'yes',
        }),
        evt('c1', EventType.STAGE_CHANGE, 'Technical Interview', 50),
        evt('c1', EventType.STAGE_CHANGE, 'Hiring Manager Interview', 10),
      ],
      'c1'
    );

    expect(fact.stageInterviewAt).toBeNull();
    expect(fact.decisionBucket).toBe(HMDecisionBucket.HM_REVIEW);
  });
});

describe('the hiring manager is not blamed for a call they have made', () => {
  const rollupFor = (candidates: Candidate[], events: Event[]) => {
    const tables = buildHMFactTables([REQ], candidates, events, USERS, STAGE_MAPPING, AS_OF);
    return buildHMReqRollups(tables, USERS, DEFAULT_HM_RULES)[0];
  };

  it('keeps a scorecarded candidate out of the review backlog', () => {
    const rollup = rollupFor(
      [cand('c1', 'Hiring Manager Interview')],
      [enteredHmStage('c1'), hmInterview('c1'), hmScorecard('c1')]
    );

    expect(rollup.riskFlags.map(f => f.code)).not.toContain('HM_REVIEW_BACKLOG');
    expect(rollup.primaryStallReason.code).not.toBe('AWAITING_HM_REVIEW');
  });

  it('still flags a candidate the manager has not looked at', () => {
    const rollup = rollupFor([cand('c1', 'Hiring Manager Interview')], [enteredHmStage('c1')]);

    expect(rollup.riskFlags.map(f => f.code)).toContain('HM_REVIEW_BACKLOG');
  });

  it('carries the decision to the evidence drawer instead of implying a wait', () => {
    const rollup = rollupFor(
      [cand('c1', 'Hiring Manager Interview')],
      [enteredHmStage('c1'), hmInterview('c1'), hmScorecard('c1')]
    );

    expect(rollup.hmDecisionNoteById.c1).toBe(`Scorecard in ${day(daysBefore(2))} · no`);
  });

  it('says a scorecard is outstanding when it is', () => {
    const rollup = rollupFor(
      [cand('c1', 'Hiring Manager Interview')],
      [enteredHmStage('c1'), hmInterview('c1')]
    );

    expect(rollup.candidatesByBucket[HMDecisionBucket.HM_FEEDBACK]).toBe(1);
    expect(rollup.hmDecisionNoteById.c1).toBe(`Interviewed ${day(daysBefore(6))} · scorecard not in`);
  });
});

describe('hmDecisionNote states only what the ATS recorded', () => {
  it('never turns an unrecorded interview into one that did not happen', () => {
    const note = hmDecisionNote({ stageInterviewAt: null, stageFeedbackAt: null, stageFeedbackDecision: null } as any);
    expect(note).toBe('No interview recorded in this stage');
  });

  it('prints the recommendation the ATS holds, unpolished', () => {
    const note = hmDecisionNote({
      stageInterviewAt: new Date(AS_OF.getTime() - 6 * DAY),
      stageFeedbackAt: new Date(AS_OF.getTime() - 2 * DAY),
      stageFeedbackDecision: 'strong_yes',
    } as any);
    expect(note).toBe(`Scorecard in ${day(daysBefore(2))} · strong yes`);
  });
});

describe('a whole interview loop in one stage', () => {
  it('still owes an answer when one scorecard of several is missing', () => {
    const fact = factFor(
      [cand('c1', 'Hiring Manager Interview')],
      [
        enteredHmStage('c1'),
        evt('c1', EventType.INTERVIEW_COMPLETED, 'Hiring Manager Interview', 9, { gh_interview_id: 11 }),
        evt('c1', EventType.FEEDBACK_SUBMITTED, 'Hiring Manager Interview', 8, {
          gh_interview_id: 11,
          overall_recommendation: 'yes',
        }),
        // Held later, never written up.
        evt('c1', EventType.INTERVIEW_COMPLETED, 'Hiring Manager Interview', 4, { gh_interview_id: 12 }),
      ],
      'c1'
    );

    expect(fact.decisionBucket).toBe(HMDecisionBucket.HM_FEEDBACK);
    expect(fact.stageInterviewAt).toEqual(daysBefore(4));
    expect(fact.stageFeedbackAt).toBeNull();
  });

  it('measures the wait from the oldest interview still unanswered', () => {
    const fact = factFor(
      [cand('c1', 'Hiring Manager Interview')],
      [
        enteredHmStage('c1'),
        evt('c1', EventType.INTERVIEW_COMPLETED, 'Hiring Manager Interview', 9, { gh_interview_id: 11 }),
        evt('c1', EventType.INTERVIEW_COMPLETED, 'Hiring Manager Interview', 4, { gh_interview_id: 12 }),
      ],
      'c1'
    );

    expect(fact.stageInterviewAt).toEqual(daysBefore(9));
  });

  it('reports the last scorecard once every interview has one', () => {
    const fact = factFor(
      [cand('c1', 'Hiring Manager Interview')],
      [
        enteredHmStage('c1'),
        evt('c1', EventType.INTERVIEW_COMPLETED, 'Hiring Manager Interview', 9, { gh_interview_id: 11 }),
        evt('c1', EventType.FEEDBACK_SUBMITTED, 'Hiring Manager Interview', 8, {
          gh_interview_id: 11,
          overall_recommendation: 'yes',
        }),
        evt('c1', EventType.INTERVIEW_COMPLETED, 'Hiring Manager Interview', 4, { gh_interview_id: 12 }),
        evt('c1', EventType.FEEDBACK_SUBMITTED, 'Hiring Manager Interview', 3, {
          gh_interview_id: 12,
          overall_recommendation: 'no',
        }),
      ],
      'c1'
    );

    expect(fact.decisionBucket).toBe(HMDecisionBucket.HM_REVIEW);
    expect(fact.stageInterviewAt).toEqual(daysBefore(4));
    expect(fact.stageFeedbackAt).toEqual(daysBefore(3));
    expect(fact.stageFeedbackDecision).toBe('no');
  });
});

describe('the fill forecast still reads the stage, not the ask', () => {
  const forecastFor = (candidates: Candidate[], events: Event[]) => {
    const tables = buildHMFactTables([REQ], candidates, events, USERS, STAGE_MAPPING, AS_OF);
    return buildHMReqRollups(tables, USERS, DEFAULT_HM_RULES)[0].forecast;
  };

  it('does not shorten a req just because a scorecard went missing', () => {
    // Same candidate, same stage, same day. The only difference is whether
    // the scorecard landed, which changes who owes what — never how far
    // through the process the req has got.
    const waiting = forecastFor(
      [cand('c1', 'Hiring Manager Interview')],
      [enteredHmStage('c1'), hmInterview('c1')]
    );
    const answered = forecastFor(
      [cand('c1', 'Hiring Manager Interview')],
      [enteredHmStage('c1'), hmInterview('c1'), hmScorecard('c1')]
    );

    expect(waiting?.likelyDate).toEqual(answered?.likelyDate);
  });
});

describe('a re-entered stage only weighs this stay', () => {
  it('lets the current stay resolve on its own scorecard when an earlier stay in the same stage also had one', () => {
    // Stay 1: interview and scorecard, no interview ids. Out to ONSITE, then
    // back into HM_SCREEN with another id-less interview and scorecard. The
    // earlier interview must not make the current one look ambiguous.
    const fact = factFor(
      [cand('c1', 'Hiring Manager Interview')],
      [
        evt('c1', EventType.STAGE_CHANGE, 'Hiring Manager Interview', 60),
        evt('c1', EventType.INTERVIEW_COMPLETED, 'Hiring Manager Interview', 58, { started_at: daysBefore(58).toISOString() }),
        evt('c1', EventType.FEEDBACK_SUBMITTED, 'Hiring Manager Interview', 57, { overall_recommendation: 'yes' }),
        evt('c1', EventType.STAGE_CHANGE, 'Technical Interview', 50),
        evt('c1', EventType.STAGE_CHANGE, 'Hiring Manager Interview', 10),
        evt('c1', EventType.INTERVIEW_COMPLETED, 'Hiring Manager Interview', 6, { started_at: daysBefore(6).toISOString() }),
        evt('c1', EventType.FEEDBACK_SUBMITTED, 'Hiring Manager Interview', 2, { overall_recommendation: 'no' }),
      ],
      'c1'
    );

    expect(fact.decisionBucket).toBe(HMDecisionBucket.HM_REVIEW);
    expect(fact.stageInterviewAt).toEqual(daysBefore(6));
    expect(fact.stageFeedbackAt).toEqual(daysBefore(2));
    expect(fact.stageFeedbackDecision).toBe('no');
  });
});
