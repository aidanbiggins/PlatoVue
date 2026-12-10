// Req age is null when unknown, never 0.
//
// Regression cover. buildReqFacts computed
//   const reqAgeDays = !req.opened_at ? 0 : ...
// so a requisition with no opened_at was handed age 0. That flowed into
// HMReqRollup.reqAgeDays (rendered as "0d" on the HM scorecard), into the
// LATE_STAGE_EMPTY stall reason, and into the capacity aging multiplier —
// everywhere reading as "brand new req" rather than "open date not provided".
// On a live tenant some reqs have no opened_at.
//
// Unknown is not zero. reqAgeDays is now `number | null` and every consumer
// treats null as unknown.

import { buildHMFactTables } from '../hmFactTables';
import { buildHMReqRollups } from '../hmMetricsEngine';
import { DEFAULT_HM_RULES } from '../../config/hmRules';
import { StallReasonCode } from '../../types/hmTypes';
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

const STAGE_MAPPING: StageMappingConfig = {
  mappings: [
    { atsStage: 'Recruiter Screen', canonicalStage: CanonicalStage.SCREEN },
    { atsStage: 'Offer', canonicalStage: CanonicalStage.OFFER },
  ],
  unmappedStages: [],
  isComplete: true,
};

const USERS: User[] = [
  { user_id: 'rec_1', name: 'Rec One', role: UserRole.Recruiter, team: 'TA', manager_user_id: null, email: null } as any,
  { user_id: 'hm_1', name: 'HM One', role: UserRole.HiringManager, team: 'Eng', manager_user_id: null, email: null } as any,
];

function req(overrides: Partial<Requisition> & { req_id: string }): Requisition {
  return {
    req_number: overrides.req_id,
    req_title: 'Build Engineer',
    recruiter_id: 'rec_1',
    hiring_manager_id: 'hm_1',
    status: 'Open',
    opened_at: null,
    closed_at: null,
    ...overrides,
  } as any;
}

// A healthy early-stage pipeline: enough active candidates to clear the
// "thin pipeline" check, all recently moved, none in a late stage. With this
// cohort the ONLY thing that can trip the LATE_STAGE_EMPTY stall reason is
// the req's age.
function earlyStagePipeline(reqId: string): { candidates: Candidate[]; events: Event[] } {
  const candidates: Candidate[] = [];
  const events: Event[] = [];
  for (let i = 0; i < 4; i++) {
    const id = `${reqId}_c${i}`;
    candidates.push({
      candidate_id: id,
      req_id: reqId,
      name: id,
      current_stage: 'Recruiter Screen',
      current_stage_entered_at: null,
      disposition: CandidateDisposition.Active,
      applied_at: new Date(AS_OF.getTime() - 5 * DAY),
      offer_extended_at: null,
      hired_at: null,
      rejected_at: null,
      withdrawn_at: null,
    } as any);
    events.push({
      event_id: `${id}_e`,
      req_id: reqId,
      candidate_id: id,
      event_type: EventType.STAGE_CHANGE,
      from_stage: null,
      to_stage: 'Recruiter Screen',
      event_at: new Date(AS_OF.getTime() - 1 * DAY),
      actor_user_id: null,
    } as any);
  }
  return { candidates, events };
}

function factsFor(reqs: Requisition[], candidates: Candidate[] = [], events: Event[] = []) {
  return buildHMFactTables(reqs, candidates, events, USERS, STAGE_MAPPING, AS_OF);
}

describe('ReqFact.reqAgeDays is null when the age cannot be derived', () => {
  it('is null — not 0 — when the req has no opened_at', () => {
    const tables = factsFor([req({ req_id: 'R_NO_OPEN', opened_at: null })]);
    const fact = tables.reqFacts[0];

    expect(fact.reqAgeDays).toBeNull();
    expect(fact.reqAgeDays).not.toBe(0);
  });

  it('reports real elapsed days for an open req with an opened_at', () => {
    const tables = factsFor([
      req({ req_id: 'R_OPEN', opened_at: new Date(AS_OF.getTime() - 120 * DAY) }),
    ]);

    expect(tables.reqFacts[0].reqAgeDays).toBe(120);
  });

  it('reports the open-to-close span for a closed req', () => {
    const tables = factsFor([
      req({
        req_id: 'R_CLOSED',
        status: 'Closed',
        opened_at: new Date(AS_OF.getTime() - 120 * DAY),
        closed_at: new Date(AS_OF.getTime() - 20 * DAY),
      }),
    ]);

    expect(tables.reqFacts[0].reqAgeDays).toBe(100);
  });

  it('is null for a closed req whose closed_at is missing', () => {
    const tables = factsFor([
      req({
        req_id: 'R_CLOSED_NO_DATE',
        status: 'Closed',
        opened_at: new Date(AS_OF.getTime() - 120 * DAY),
        closed_at: null,
      }),
    ]);

    expect(tables.reqFacts[0].reqAgeDays).toBeNull();
  });

  it('does not hand a real-age req the unknown value (mixed cohort)', () => {
    const tables = factsFor([
      req({ req_id: 'R_KNOWN', opened_at: new Date(AS_OF.getTime() - 45 * DAY) }),
      req({ req_id: 'R_UNKNOWN', opened_at: null }),
    ]);
    const byId = new Map(tables.reqFacts.map(f => [f.req_id, f.reqAgeDays]));

    expect(byId.get('R_KNOWN')).toBe(45);
    expect(byId.get('R_UNKNOWN')).toBeNull();
  });
});

describe('HMReqRollup.reqAgeDays propagates the unknown', () => {
  it('is null on the rollup when opened_at is missing', () => {
    const tables = factsFor([req({ req_id: 'R_NO_OPEN', opened_at: null })]);
    const rollups = buildHMReqRollups(tables, USERS);

    expect(rollups).toHaveLength(1);
    expect(rollups[0].reqAgeDays).toBeNull();
  });

  it('carries the real age through when opened_at is present', () => {
    const tables = factsFor([
      req({ req_id: 'R_OPEN', opened_at: new Date(AS_OF.getTime() - 90 * DAY) }),
    ]);
    const rollups = buildHMReqRollups(tables, USERS);

    expect(rollups[0].reqAgeDays).toBe(90);
  });
});

describe('age-keyed stall detection does not fire on an unknown age', () => {
  // LATE_STAGE_EMPTY needs reqAgeDays > lateStageEmptyDays (10) and no
  // late-stage candidates. An unknown age must not be compared at all.
  it('flags LATE_STAGE_EMPTY for an old req with an empty late stage', () => {
    const { candidates, events } = earlyStagePipeline('R_OLD');
    const tables = factsFor(
      [req({ req_id: 'R_OLD', opened_at: new Date(AS_OF.getTime() - 200 * DAY) })],
      candidates,
      events
    );
    const rollups = buildHMReqRollups(tables, USERS);

    expect(DEFAULT_HM_RULES.lateStageEmptyDays).toBe(10);
    expect(rollups[0].reqAgeDays).toBe(200);
    expect(rollups[0].primaryStallReason.code).toBe(StallReasonCode.LATE_STAGE_EMPTY);
  });

  it('does not flag LATE_STAGE_EMPTY when the age is unknown', () => {
    // Identical pipeline to the case above. Only opened_at differs.
    const { candidates, events } = earlyStagePipeline('R_NO_OPEN');
    const tables = factsFor(
      [req({ req_id: 'R_NO_OPEN', opened_at: null })],
      candidates,
      events
    );
    const rollups = buildHMReqRollups(tables, USERS);

    expect(rollups[0].reqAgeDays).toBeNull();
    expect(rollups[0].primaryStallReason.code).not.toBe(StallReasonCode.LATE_STAGE_EMPTY);
    // No stall evidence may cite a fabricated age.
    expect(rollups[0].primaryStallReason.evidence).not.toMatch(/Req open/);
  });

  it('adds no age-keyed risk flag for a req with an unknown age', () => {
    const { candidates, events } = earlyStagePipeline('R_NO_OPEN');
    const tables = factsFor(
      [req({ req_id: 'R_NO_OPEN', opened_at: null })],
      candidates,
      events
    );
    const rollups = buildHMReqRollups(tables, USERS);

    expect(rollups[0].riskFlags.map(f => f.code)).not.toContain('LATE_STAGE_EMPTY');
  });
});

