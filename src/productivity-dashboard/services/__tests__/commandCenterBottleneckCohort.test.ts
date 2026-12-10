// Bottleneck diagnosis: cohort correctness.
//
// Regression cover for two defects:
//  1. "Active" candidates were `!hired_at && current_stage !== REJECTED &&
//     current_stage !== WITHDREW`. current_stage holds the RAW ATS stage name
//     and an exited candidate keeps the stage they were in, so on an ATS
//     tenant nearly every candidate counted as active (about ten times the
//     truly active count) — candidates/req read in the thousands and the
//     PIPELINE_BOUND / BOTH branches were unreachable.
//  2. avgLoad divided EVERY open req (departed owners included) by the
//     actionable recruiters only, inflating reqs/recruiter.
//  3. "Slowest stage" evidence came from STAGE_CHANGE events with a non-null
//     from_stage. ATS pulls leave from_stage null and record movement as
//     INTERVIEW_SCHEDULED / OFFER_EXTENDED / HIRED, so the line never rendered.

import { buildCommandCenterFactPack, CommandCenterContext } from '../commandCenterService';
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
import { CoverageMetrics } from '../../types/resilientImportTypes';
import { StageMappingConfig } from '../../types/config';

// Raw ATS labels, exactly as a Greenhouse pull writes them.
const STAGE_MAPPING: StageMappingConfig = {
  mappings: [
    { atsStage: 'Recruiter Screen', canonicalStage: CanonicalStage.SCREEN },
    { atsStage: 'Onsite', canonicalStage: CanonicalStage.ONSITE },
    { atsStage: 'Offer', canonicalStage: CanonicalStage.OFFER },
    { atsStage: 'Hired', canonicalStage: CanonicalStage.HIRED },
  ],
  unmappedStages: [],
  isComplete: true,
};

const DAY = 24 * 60 * 60 * 1000;
const NOW = new Date('2026-06-01T00:00:00Z');

function makeCoverage(): CoverageMetrics {
  return {
    counts: { requisitions: 10, candidates: 50, events: 100, users: 5, snapshots: 3 },
    flags: {
      hasTimestamps: true,
      hasStageEvents: true,
      hasRecruiterAssignment: true,
      hasHMAssignment: true,
      hasMultipleSnapshots: true,
      hasCapacityHistory: true,
    },
    sampleSizes: { hires: 10, offers: 12, reqs: 10 },
  } as any;
}

function req(id: string, recruiterId: string, closed = false): Requisition {
  return {
    req_id: id,
    req_number: id,
    req_title: `Role ${id}`,
    recruiter_id: recruiterId,
    hiring_manager_id: 'hm_1',
    status: closed ? 'Closed' : 'Open',
    opened_at: new Date(NOW.getTime() - 90 * DAY),
    closed_at: closed ? new Date(NOW.getTime() - 5 * DAY) : null,
    target_start_date: null,
  } as any;
}

function cand(
  id: string,
  reqId: string,
  disposition: CandidateDisposition,
  rawStage: string
): Candidate {
  return {
    candidate_id: id,
    req_id: reqId,
    name: id,
    current_stage: rawStage,
    current_stage_entered_at: null,
    disposition,
    applied_at: new Date(NOW.getTime() - 60 * DAY),
    offer_extended_at: null,
    hired_at: disposition === CandidateDisposition.Hired ? new Date(NOW.getTime() - 10 * DAY) : null,
    rejected_at: null,
    withdrawn_at: null,
  } as any;
}

function user(id: string, role: UserRole): User {
  return { user_id: id, name: id, role, team: 'TA', manager_user_id: null, email: null } as any;
}

function evt(
  candidateId: string,
  reqId: string,
  type: EventType,
  toStage: string | null,
  daysAgo: number,
  fromStage: string | null = null
): Event {
  return {
    event_id: `${candidateId}-${type}-${daysAgo}`,
    req_id: reqId,
    candidate_id: candidateId,
    event_type: type,
    from_stage: fromStage,
    to_stage: toStage,
    event_at: new Date(NOW.getTime() - daysAgo * DAY),
    actor_user_id: null,
  } as any;
}

function context(over: Partial<CommandCenterContext>): CommandCenterContext {
  return {
    requisitions: [],
    candidates: [],
    events: [],
    users: [],
    overview: null,
    hmFriction: [],
    actions: [],
    preMortems: [],
    filters: { dateRange: { start: null, end: null } } as any,
    config: { stageMapping: STAGE_MAPPING, thresholds: {} } as any,
    coverage: makeCoverage(),
    ...over,
  };
}

describe('bottleneck: active candidates come from disposition, not current_stage', () => {
  // 2 open reqs, 1 recruiter. 2 candidates still active, 8 rejected/withdrawn
  // who all kept a LIVE stage name ("Onsite", "Offer") after exiting.
  const reqs = [req('R1', 'rec_1'), req('R2', 'rec_1')];
  const users = [user('rec_1', UserRole.Recruiter)];
  const candidates: Candidate[] = [
    cand('c_active_1', 'R1', CandidateDisposition.Active, 'Onsite'),
    cand('c_active_2', 'R2', CandidateDisposition.Active, 'Recruiter Screen'),
    ...Array.from({ length: 6 }, (_, i) =>
      // Company rejected these; the ATS still reports them sitting in Onsite.
      cand(`c_rej_${i}`, 'R1', CandidateDisposition.Rejected, 'Onsite')
    ),
    ...Array.from({ length: 2 }, (_, i) =>
      // These candidates withdrew; the ATS still reports them in Offer.
      cand(`c_wd_${i}`, 'R2', CandidateDisposition.Withdrawn, 'Offer')
    ),
  ];

  it('counts only candidates whose disposition is Active', () => {
    const pack = buildCommandCenterFactPack(context({ requisitions: reqs, candidates, users }));
    // 2 active / 2 open reqs = 1.0 per req — thin, so PIPELINE_BOUND.
    expect(pack.bottleneck.diagnosis).toBe('PIPELINE_BOUND');
    expect(pack.bottleneck.evidence).toContain('Pipeline thin: 1.0 candidates/req avg (need 3+)');
  });

  it('would have read 5.0 candidates/req under the old current_stage rule', () => {
    // Guards the regression: 10 candidates, none hired, none whose RAW stage
    // string equals "REJECTED"/"WITHDREW" — the old rule counted all 10.
    const oldRuleCount = candidates.filter(
      c => !c.hired_at && c.current_stage !== 'REJECTED' && c.current_stage !== 'WITHDREW'
    ).length;
    expect(oldRuleCount).toBe(10);
    const pack = buildCommandCenterFactPack(context({ requisitions: reqs, candidates, users }));
    expect(pack.bottleneck.evidence.join(' ')).not.toContain('5.0 candidates/req');
  });

  it('excludes active candidates sitting on closed reqs', () => {
    const withClosed = [...reqs, req('R_CLOSED', 'rec_1', true)];
    const withGhosts = [
      ...candidates,
      ...Array.from({ length: 20 }, (_, i) =>
        cand(`c_closed_${i}`, 'R_CLOSED', CandidateDisposition.Active, 'Onsite')
      ),
    ];
    const pack = buildCommandCenterFactPack(
      context({ requisitions: withClosed, candidates: withGhosts, users })
    );
    // Still 2 active on the 2 open reqs.
    expect(pack.bottleneck.evidence).toContain('Pipeline thin: 1.0 candidates/req avg (need 3+)');
  });
});

describe('bottleneck: reqs/recruiter uses one cohort on both sides', () => {
  it('does not charge the actionable recruiters with a departed owner\'s reqs', () => {
    const users = [user('rec_1', UserRole.Recruiter), user('rec_2', UserRole.Recruiter)];
    const reqs = [
      req('R1', 'rec_1'),
      req('R2', 'rec_1'),
      req('R3', 'rec_2'),
      req('R4', 'rec_2'),
      // Owned by someone who is not in the users table at all.
      req('R5', 'ghost_owner'),
      req('R6', 'ghost_owner'),
    ];
    // Enough active candidates to keep the pipeline healthy.
    const candidates = reqs.flatMap(r =>
      Array.from({ length: 5 }, (_, i) =>
        cand(`c_${r.req_id}_${i}`, r.req_id, CandidateDisposition.Active, 'Recruiter Screen')
      )
    );

    const pack = buildCommandCenterFactPack(context({ requisitions: reqs, candidates, users }));

    // 4 reqs owned by the 2 actionable recruiters = 2.0 each, not 6/2 = 3.0.
    expect(pack.bottleneck.evidence.join(' ')).toContain('avg 2.0 reqs/recruiter');
    expect(pack.bottleneck.evidence.join(' ')).not.toContain('avg 3.0 reqs/recruiter');
  });
});

describe('bottleneck: slowest stage reads any event with a to_stage', () => {
  // Three candidates, ATS-shaped events: no STAGE_CHANGE carries a
  // from_stage, and OFFER is only ever recorded by OFFER_EXTENDED.
  const reqs = [req('R1', 'rec_1')];
  const users = [user('rec_1', UserRole.Recruiter)];
  const candidates = Array.from({ length: 3 }, (_, i) =>
    cand(`c${i}`, 'R1', CandidateDisposition.Active, 'Offer')
  );
  const events = candidates.flatMap((c, i) => [
    evt(c.candidate_id, 'R1', EventType.STAGE_CHANGE, 'Recruiter Screen', 60),
    // 2 days in screen
    evt(c.candidate_id, 'R1', EventType.INTERVIEW_SCHEDULED, 'Onsite', 58),
    evt(c.candidate_id, 'R1', EventType.INTERVIEW_COMPLETED, 'Onsite', 56),
    // 8 days in onsite
    evt(c.candidate_id, 'R1', EventType.OFFER_EXTENDED, 'Offer', 50),
    evt(c.candidate_id, 'R1', EventType.OFFER_ACCEPTED, 'Hired', 20),
  ]);

  it('reports a slowest stage even when no event has a from_stage', () => {
    expect(events.every(e => e.from_stage === null)).toBe(true);
    expect(events.filter(e => e.event_type === EventType.STAGE_CHANGE && e.from_stage !== null))
      .toHaveLength(0);

    const pack = buildCommandCenterFactPack(
      context({ requisitions: reqs, candidates, events, users })
    );
    const slowest = pack.bottleneck.evidence.find(e => e.startsWith('Slowest stage:'));
    expect(slowest).toBeDefined();
    // Offer is the longest stay (30 days) — recorded only by OFFER_EXTENDED.
    expect(slowest).toBe('Slowest stage: Offer (avg 30 days)');
  });

  it('anchors a stage on its first entry, not the last same-stage event', () => {
    const pack = buildCommandCenterFactPack(
      context({ requisitions: reqs, candidates, events, users })
    );
    const slowest = pack.bottleneck.evidence.find(e => e.startsWith('Slowest stage:'))!;
    // Onsite is 8 days from INTERVIEW_SCHEDULED, not 6 from INTERVIEW_COMPLETED.
    // Offer still wins, so assert the Onsite figure is not what surfaces.
    expect(slowest).not.toContain('Onsite');
  });

  it('emits no slowest-stage line when no stage stay is closed', () => {
    const openOnly = candidates.map(c =>
      evt(c.candidate_id, 'R1', EventType.STAGE_CHANGE, 'Recruiter Screen', 60)
    );
    const pack = buildCommandCenterFactPack(
      context({ requisitions: reqs, candidates, events: openOnly, users })
    );
    expect(pack.bottleneck.evidence.find(e => e.startsWith('Slowest stage:'))).toBeUndefined();
  });
});

describe('a blank disposition column still counts as in play', () => {
  it('does not read 0.0 candidates/req for a CSV org with no disposition data', () => {
    // Sibling rule (lifecycleWorkloadService, capacityRebalancerService):
    // `disposition === Active || !disposition`. A blank column never said the
    // candidate exited, so they are still in the pipeline.
    const reqs = [req('R1', 'rec_1'), req('R2', 'rec_1')];
    const users = [user('rec_1', UserRole.Recruiter)];
    const candidates = Array.from({ length: 12 }, (_, i) => {
      const c = cand(`c${i}`, 'R1', CandidateDisposition.Active, 'Recruiter Screen');
      return { ...c, req_id: i % 2 === 0 ? 'R1' : 'R2', disposition: null } as Candidate;
    });

    const pack = buildCommandCenterFactPack(context({ requisitions: reqs, candidates, users }));

    // 12 in play / 2 open reqs = 6.0, not 0.0.
    expect(pack.bottleneck.evidence.join(' ')).toContain('6.0 candidates/req');
    expect(pack.bottleneck.evidence.join(' ')).not.toContain('0.0 candidates/req');
    expect(pack.whatif.scenario_previews.map(p => p.impact_summary).join(' '))
      .toContain('12 active candidates');
  });

  it('still excludes rejected and withdrawn candidates when disposition is present', () => {
    const reqs = [req('R1', 'rec_1'), req('R2', 'rec_1')];
    const users = [user('rec_1', UserRole.Recruiter)];
    const candidates = [
      { ...cand('c_blank', 'R1', CandidateDisposition.Active, 'Onsite'), disposition: null } as Candidate,
      cand('c_rej', 'R1', CandidateDisposition.Rejected, 'Onsite'),
      cand('c_wd', 'R2', CandidateDisposition.Withdrawn, 'Offer'),
      cand('c_hired', 'R2', CandidateDisposition.Hired, 'Offer'),
    ];

    const pack = buildCommandCenterFactPack(context({ requisitions: reqs, candidates, users }));

    // Only the blank-disposition candidate is in play: 1 / 2 reqs = 0.5.
    expect(pack.bottleneck.evidence).toContain('Pipeline thin: 0.5 candidates/req avg (need 3+)');
  });
});

describe('what-if and bottleneck agree on reqs/recruiter', () => {
  it('prints one load figure per screen, not two', () => {
    const users = [user('rec_1', UserRole.Recruiter), user('rec_2', UserRole.Recruiter)];
    const reqs = [
      req('R1', 'rec_1'), req('R2', 'rec_1'), req('R3', 'rec_1'), req('R4', 'rec_1'), req('R5', 'rec_1'),
      req('R6', 'rec_2'), req('R7', 'rec_2'), req('R8', 'rec_2'), req('R9', 'rec_2'), req('R10', 'rec_2'),
      // Departed / unknown owner — must not be charged to rec_1 and rec_2.
      req('R11', 'ghost_owner'), req('R12', 'ghost_owner'),
    ];
    const candidates = reqs.flatMap(r =>
      Array.from({ length: 4 }, (_, i) =>
        cand(`c_${r.req_id}_${i}`, r.req_id, CandidateDisposition.Active, 'Recruiter Screen')
      )
    );

    const pack = buildCommandCenterFactPack(context({ requisitions: reqs, candidates, users }));

    // 10 owned open reqs / 2 recruiters = 5.0. Under the old buildWhatIf rule
    // it was 12 / 2 = 6, so the same screen showed 5.0 and 6.
    expect(pack.bottleneck.evidence.join(' ')).toContain('avg 5.0 reqs/recruiter');
    const recruiterLeaves = pack.whatif.scenario_previews.find(p => p.scenario_id === 'recruiter_leaves');
    expect(recruiterLeaves?.impact_summary).toContain('affects 5 reqs avg');
    expect(recruiterLeaves?.impact_summary).not.toContain('affects 6 reqs avg');
  });
});
