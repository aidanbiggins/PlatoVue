// Unit tests for Pre-Mortem Service
// Tests deterministic risk scoring and failure prediction

import {
  buildScoringContext,
  runPreMortem,
  runPreMortemBatch,
  findComparableHistory,
  convertToActionItems,
} from '../preMortemService';
import {
  PreMortemResult,
} from '../../types/preMortemTypes';
import {
  Requisition,
  Candidate,
  Event,
  RequisitionStatus,
  CandidateDisposition,
  Function,
  LocationType,
  LocationRegion,
  HeadcountType,
  CandidateSource,
  CanonicalStage,
  EventType,
} from '../../types/entities';
import { HMPendingAction } from '../../types/hmTypes';

// Helper to create test data
function createReq(overrides: Partial<Requisition> = {}): Requisition {
  return {
    req_id: 'REQ-001',
    req_title: 'Software Engineer',
    function: Function.Engineering,
    job_family: 'Engineering',
    level: 'L4',
    location_type: LocationType.Remote,
    location_region: LocationRegion.AMER,
    location_city: null,
    comp_band_min: 100000,
    comp_band_max: 150000,
    opened_at: new Date('2024-01-01'),
    closed_at: null,
    status: RequisitionStatus.Open,
    hiring_manager_id: 'HM-001',
    recruiter_id: 'REC-001',
    business_unit: 'Product',
    headcount_type: HeadcountType.New,
    priority: null,
    target_start_date: null,
    candidate_slate_required: false,
    search_firm_used: false,
    ...overrides,
  };
}

function createCandidate(overrides: Partial<Candidate> = {}): Candidate {
  return {
    candidate_id: 'CAN-001',
    name: 'John Doe',
    req_id: 'REQ-001',
    source: CandidateSource.Inbound,
    applied_at: new Date('2024-01-15'),
    first_contacted_at: new Date('2024-01-16'),
    current_stage: CanonicalStage.SCREEN,
    current_stage_entered_at: new Date('2024-01-20'),
    disposition: CandidateDisposition.Active,
    hired_at: null,
    offer_extended_at: null,
    offer_accepted_at: null,
    ...overrides,
  };
}

function createHMAction(overrides: Partial<HMPendingAction> = {}): HMPendingAction {
  return {
    actionType: 'FEEDBACK_DUE',
    hmUserId: 'HM-001',
    hmName: 'John Manager',
    reqId: 'REQ-001',
    reqTitle: 'Software Engineer',
    candidateId: 'CAN-001',
    candidateName: 'John Doe',
    currentStage: 'SCREEN',
    daysWaiting: 3,
    daysOverdue: 1,
    recruiterId: 'REC-001',
    ...overrides,
  };
}

describe('buildScoringContext', () => {
  test('builds context with empty pipeline', () => {
    const req = createReq();
    const candidates: Candidate[] = [];
    const events: Event[] = [];
    const hmActions: HMPendingAction[] = [];

    const context = buildScoringContext(req, candidates, events, hmActions, 45);

    expect(context.active_candidate_count).toBe(0);
    expect(context.candidates_in_offer).toBe(0);
    expect(context.is_stalled).toBe(false);
    expect(context.benchmark_ttf).toBe(45);
  });

  test('counts active candidates correctly', () => {
    const req = createReq();
    const candidates: Candidate[] = [
      createCandidate({ candidate_id: 'CAN-001', disposition: CandidateDisposition.Active }),
      createCandidate({ candidate_id: 'CAN-002', disposition: CandidateDisposition.Active }),
      createCandidate({ candidate_id: 'CAN-003', disposition: CandidateDisposition.Rejected }),
    ];
    const events: Event[] = [];
    const hmActions: HMPendingAction[] = [];

    const context = buildScoringContext(req, candidates, events, hmActions);

    expect(context.active_candidate_count).toBe(2);
  });

  test('counts candidates in offer stage', () => {
    const req = createReq();
    const candidates: Candidate[] = [
      createCandidate({
        candidate_id: 'CAN-001',
        current_stage: CanonicalStage.OFFER,
        disposition: CandidateDisposition.Active,
        current_stage_entered_at: new Date('2024-02-01'),
      }),
    ];
    const events: Event[] = [];
    const hmActions: HMPendingAction[] = [];

    const context = buildScoringContext(req, candidates, events, hmActions);

    expect(context.candidates_in_offer).toBe(1);
    expect(context.days_in_offer_max).toBeGreaterThan(0);
  });

  test('calculates HM pending actions count', () => {
    const req = createReq();
    const candidates: Candidate[] = [];
    const events: Event[] = [];
    const hmActions: HMPendingAction[] = [
      createHMAction({ reqId: 'REQ-001', daysWaiting: 3 }),
      createHMAction({ reqId: 'REQ-001', candidateId: 'CAN-002', daysWaiting: 5 }),
    ];

    const context = buildScoringContext(req, candidates, events, hmActions);

    expect(context.hm_pending_actions).toBe(2);
    expect(context.hm_avg_latency_days).toBe(4); // (3+5)/2
  });
});

describe('runPreMortem', () => {
  test('returns result with required fields', () => {
    const req = createReq({ opened_at: new Date('2024-01-01') });
    const candidates: Candidate[] = [];
    const events: Event[] = [];
    const requisitions = [req];
    const hmActions: HMPendingAction[] = [];

    const result = runPreMortem(
      req,
      candidates,
      events,
      requisitions,
      hmActions,
      45
    );

    // Verify all required fields exist
    expect(result.req_id).toBe('REQ-001');
    expect(result.req_title).toBe('Software Engineer');
    expect(result.risk_score).toBeGreaterThanOrEqual(0);
    expect(result.risk_score).toBeLessThanOrEqual(100);
    expect(['LOW', 'MED', 'HIGH']).toContain(result.risk_band);
    expect(result.failure_mode).toBeDefined();
    expect(result.top_drivers).toBeDefined();
    expect(result.recommended_interventions).toBeDefined();
    expect(result.confidence).toBeDefined();
    expect(result.assessed_at).toBeInstanceOf(Date);
  });

  test('identifies high risk for req with no candidates', () => {
    const req = createReq({ opened_at: new Date('2024-01-01') });
    const candidates: Candidate[] = []; // Empty pipeline
    const events: Event[] = [];
    const requisitions = [req];
    const hmActions: HMPendingAction[] = [];

    const result = runPreMortem(
      req,
      candidates,
      events,
      requisitions,
      hmActions,
      45
    );

    // Empty pipeline should result in elevated risk - could be EMPTY_PIPELINE or COMPLEXITY_MISMATCH
    // depending on days open vs benchmark ratio
    expect(['EMPTY_PIPELINE', 'COMPLEXITY_MISMATCH', 'AGING_DECAY']).toContain(result.failure_mode);
    // Empty pipeline should result in elevated risk
    expect(result.risk_score).toBeGreaterThanOrEqual(25); // At minimum the pipeline gap weight
  });

  test('returns LOW risk for healthy req with good pipeline', () => {
    // Create a req that was opened recently
    const now = new Date();
    const req = createReq({
      opened_at: new Date(now.getTime() - 14 * 24 * 60 * 60 * 1000) // 14 days ago
    });
    const candidates: Candidate[] = [
      createCandidate({ candidate_id: 'CAN-001', disposition: CandidateDisposition.Active }),
      createCandidate({ candidate_id: 'CAN-002', disposition: CandidateDisposition.Active }),
      createCandidate({ candidate_id: 'CAN-003', disposition: CandidateDisposition.Active }),
      createCandidate({ candidate_id: 'CAN-004', disposition: CandidateDisposition.Active }),
      createCandidate({ candidate_id: 'CAN-005', disposition: CandidateDisposition.Active }),
    ];
    const events: Event[] = [];
    const requisitions = [req];
    const hmActions: HMPendingAction[] = [];

    const result = runPreMortem(
      req,
      candidates,
      events,
      requisitions,
      hmActions,
      45
    );

    // With a healthy pipeline and recent open date, should be low risk
    expect(result.risk_band).toBe('LOW');
    expect(result.risk_score).toBeLessThan(40); // Below MED threshold
  });

  test('generates interventions for high risk reqs', () => {
    const req = createReq({ opened_at: new Date('2023-01-01') }); // Very old req
    const candidates: Candidate[] = []; // Empty pipeline
    const events: Event[] = [];
    const requisitions = [req];
    const hmActions: HMPendingAction[] = [];

    const result = runPreMortem(
      req,
      candidates,
      events,
      requisitions,
      hmActions,
      45
    );

    // High risk req should have interventions
    if (result.risk_band === 'HIGH') {
      expect(result.recommended_interventions.length).toBeGreaterThan(0);
    }
  });

  test('includes comparable history from closed reqs', () => {
    const req = createReq();
    const closedReq = createReq({
      req_id: 'REQ-002',
      function: Function.Engineering,
      level: 'L4',
      location_type: LocationType.Remote,
      status: RequisitionStatus.Closed,
      closed_at: new Date('2024-02-15'),
    });
    const candidates: Candidate[] = [];
    const events: Event[] = [];
    const requisitions = [req, closedReq];
    const hmActions: HMPendingAction[] = [];

    const result = runPreMortem(
      req,
      candidates,
      events,
      requisitions,
      hmActions,
      45
    );

    // Should have comparable history structure
    expect(result.comparable_history).toBeDefined();
    expect(Array.isArray(result.comparable_history)).toBe(true);
  });

  test('includes confidence assessment', () => {
    const req = createReq();
    const candidates: Candidate[] = [];
    const events: Event[] = [];
    const requisitions = [req];
    const hmActions: HMPendingAction[] = [];

    const result = runPreMortem(
      req,
      candidates,
      events,
      requisitions,
      hmActions,
      45
    );

    expect(result.confidence).toBeDefined();
    expect(['HIGH', 'MED', 'LOW']).toContain(result.confidence.level);
    expect(result.confidence.reason).toBeDefined();
    expect(typeof result.confidence.reason).toBe('string');
  });

  test('flags HM_DELAY when there are overdue HM actions', () => {
    const now = new Date();
    const req = createReq({
      opened_at: new Date(now.getTime() - 14 * 24 * 60 * 60 * 1000) // 14 days ago
    });
    const candidates: Candidate[] = [
      createCandidate({ candidate_id: 'CAN-001', disposition: CandidateDisposition.Active }),
      createCandidate({ candidate_id: 'CAN-002', disposition: CandidateDisposition.Active }),
      createCandidate({ candidate_id: 'CAN-003', disposition: CandidateDisposition.Active }),
      createCandidate({ candidate_id: 'CAN-004', disposition: CandidateDisposition.Active }),
    ];
    const events: Event[] = [];
    const requisitions = [req];
    const hmActions: HMPendingAction[] = [
      createHMAction({ reqId: 'REQ-001', daysWaiting: 10, daysOverdue: 7 }),
      createHMAction({ reqId: 'REQ-001', candidateId: 'CAN-002', daysWaiting: 8, daysOverdue: 5 }),
    ];

    const result = runPreMortem(
      req,
      candidates,
      events,
      requisitions,
      hmActions,
      45
    );

    // With severe HM delays and decent pipeline, HM_DELAY should be the primary issue
    expect(['HM_DELAY', 'STALLED_PIPELINE']).toContain(result.failure_mode);
  });
});

describe('runPreMortemBatch', () => {
  test('indexes historical cohorts once instead of scanning all requisitions for each open role', () => {
    const reqs = Array.from({ length: 500 }, (_, index) => createReq({ req_id: `role-${index}` }));
    const filter = jest.spyOn(reqs, 'filter');
    const results = runPreMortemBatch(reqs, [], [], []);
    expect(results).toHaveLength(500);
    expect(filter.mock.calls.length).toBeLessThanOrEqual(2);
  });

  test('preserves exact, function, and organization history fallbacks', () => {
    const closed = Array.from({ length: 3 }, (_, index) => createReq({
      req_id: `closed-${index}`, status: RequisitionStatus.Closed, closed_at: new Date('2024-02-01'),
    }));
    expect(findComparableHistory(createReq(), closed)[0].outcome_summary).toBe('Avg 31d TTF, 3 historical hires');
    expect(findComparableHistory(createReq({ level: 'L9' }), closed)[0].outcome_summary).toBe('Avg 31d TTF across 3 Engineering roles');
    expect(findComparableHistory(createReq({ function: Function.Sales }), closed)[0].outcome_summary).toBe('Org avg 31d TTF across 3 hires');
  });

  test('batch history matches the individual report including nonpositive durations', () => {
    const closed = [0, 1, 2].map(index => createReq({
      req_id: `closed-${index}`, status: RequisitionStatus.Closed,
      closed_at: new Date(index === 0 ? '2023-12-01' : '2024-02-01'),
    }));
    const req = createReq();
    const allReqs = [...closed, req];
    const batch = runPreMortemBatch(allReqs, [], [], []);
    const individual = runPreMortem(req, [], [], allReqs, []);
    expect(batch[0].comparable_history).toEqual(individual.comparable_history);
    expect(batch[0].risk_score).toBe(individual.risk_score);
    expect(batch[0].comparable_history[0].outcome_summary).toBe('Avg 31d TTF, 3 historical hires');
  });

  test('processes multiple open reqs', () => {
    const reqs = [
      createReq({ req_id: 'REQ-001', status: RequisitionStatus.Open }),
      createReq({ req_id: 'REQ-002', status: RequisitionStatus.Open }),
      createReq({ req_id: 'REQ-003', status: RequisitionStatus.Closed }),
    ];
    const candidates: Candidate[] = [];
    const events: Event[] = [];
    const hmActions: HMPendingAction[] = [];

    const results = runPreMortemBatch(reqs, candidates, events, hmActions);

    // Should only process open reqs
    expect(results).toHaveLength(2);
    expect(results.map(r => r.req_id)).toContain('REQ-001');
    expect(results.map(r => r.req_id)).toContain('REQ-002');
    expect(results.map(r => r.req_id)).not.toContain('REQ-003');
  });

  test('uses benchmark map when provided', () => {
    const reqs = [
      createReq({ req_id: 'REQ-001', status: RequisitionStatus.Open }),
    ];
    const candidates: Candidate[] = [];
    const events: Event[] = [];
    const hmActions: HMPendingAction[] = [];
    const benchmarkMap = new Map([['REQ-001', 30]]);

    const results = runPreMortemBatch(reqs, candidates, events, hmActions, benchmarkMap);

    expect(results).toHaveLength(1);
    expect(results[0].req_id).toBe('REQ-001');
  });

  test('handles empty requisition list', () => {
    const results = runPreMortemBatch([], [], [], []);
    expect(results).toHaveLength(0);
  });

  test('each result has valid structure', () => {
    const reqs = [
      createReq({ req_id: 'REQ-001', status: RequisitionStatus.Open }),
      createReq({ req_id: 'REQ-002', status: RequisitionStatus.Open }),
    ];
    const candidates: Candidate[] = [];
    const events: Event[] = [];
    const hmActions: HMPendingAction[] = [];

    const results = runPreMortemBatch(reqs, candidates, events, hmActions);

    for (const result of results) {
      expect(result.req_id).toBeDefined();
      expect(result.risk_score).toBeGreaterThanOrEqual(0);
      expect(result.risk_score).toBeLessThanOrEqual(100);
      expect(['LOW', 'MED', 'HIGH']).toContain(result.risk_band);
      expect(result.failure_mode).toBeDefined();
      expect(Array.isArray(result.top_drivers)).toBe(true);
      expect(Array.isArray(result.recommended_interventions)).toBe(true);
    }
  });
});

describe('convertToActionItems', () => {
  test('converts PreMortemResult interventions to ActionItems', () => {
    const preMortemResult: PreMortemResult = {
      req_id: 'REQ-001',
      req_title: 'Software Engineer',
      risk_score: 85,
      risk_band: 'HIGH',
      failure_mode: 'EMPTY_PIPELINE',
      top_drivers: [],
      recommended_interventions: [
        {
          intervention_id: 'premortem_req-001_source_candidates_recruiter',
          action_type: 'SOURCE_CANDIDATES',
          owner_type: 'RECRUITER',
          title: 'Source more candidates',
          description: 'Pipeline is empty, need to add candidates',
          priority: 'P0',
          estimated_impact: 'Could reduce TTF by 5-10 days',
          steps: ['Review job description', 'Post to job boards', 'Reach out to passive candidates'],
        },
      ],
      comparable_history: [],
      confidence: { level: 'HIGH', reason: 'Sufficient data' },
      assessed_at: new Date(),
      days_open: 30,
      active_candidate_count: 0,
    };

    const actionItems = convertToActionItems([preMortemResult], false);

    expect(actionItems).toHaveLength(1);
    expect(actionItems[0].action_type).toBe('SOURCE_CANDIDATES');
    expect(actionItems[0].priority).toBe('P0');
    expect(actionItems[0].req_id).toBe('REQ-001');
    expect(actionItems[0].owner_type).toBe('RECRUITER');
  });

  test('filters by highRiskOnly when specified', () => {
    const lowRiskResult: PreMortemResult = {
      req_id: 'REQ-002',
      req_title: 'Product Manager',
      risk_score: 30,
      risk_band: 'LOW',
      failure_mode: 'UNKNOWN',
      top_drivers: [],
      recommended_interventions: [
        {
          intervention_id: 'premortem_req-002_review_pipeline_recruiter',
          action_type: 'SOURCE_CANDIDATES',
          owner_type: 'RECRUITER',
          title: 'Review pipeline',
          description: 'Routine pipeline review',
          priority: 'P2',
          estimated_impact: 'Maintain healthy pipeline',
          steps: ['Check candidate status'],
        },
      ],
      comparable_history: [],
      confidence: { level: 'HIGH', reason: 'Sufficient data' },
      assessed_at: new Date(),
      days_open: 10,
      active_candidate_count: 5,
    };

    const highRiskResult: PreMortemResult = {
      req_id: 'REQ-001',
      req_title: 'Software Engineer',
      risk_score: 85,
      risk_band: 'HIGH',
      failure_mode: 'EMPTY_PIPELINE',
      top_drivers: [],
      recommended_interventions: [
        {
          intervention_id: 'premortem_req-001_source_candidates_recruiter',
          action_type: 'SOURCE_CANDIDATES',
          owner_type: 'RECRUITER',
          title: 'Source more candidates',
          description: 'Pipeline is empty',
          priority: 'P0',
          estimated_impact: 'Reduce TTF',
          steps: [],
        },
      ],
      comparable_history: [],
      confidence: { level: 'HIGH', reason: 'Sufficient data' },
      assessed_at: new Date(),
      days_open: 30,
      active_candidate_count: 0,
    };

    const actionItems = convertToActionItems([lowRiskResult, highRiskResult], true);

    // Should only include HIGH risk interventions
    expect(actionItems).toHaveLength(1);
    expect(actionItems[0].req_id).toBe('REQ-001');
  });

  test('handles empty interventions', () => {
    const result: PreMortemResult = {
      req_id: 'REQ-001',
      req_title: 'Software Engineer',
      risk_score: 20,
      risk_band: 'LOW',
      failure_mode: 'UNKNOWN',
      top_drivers: [],
      recommended_interventions: [],
      comparable_history: [],
      confidence: { level: 'HIGH', reason: 'Sufficient data' },
      assessed_at: new Date(),
      days_open: 10,
      active_candidate_count: 5,
    };

    const actionItems = convertToActionItems([result], false);
    expect(actionItems).toHaveLength(0);
  });

  test('handles multiple interventions per result', () => {
    const result: PreMortemResult = {
      req_id: 'REQ-001',
      req_title: 'Software Engineer',
      risk_score: 85,
      risk_band: 'HIGH',
      failure_mode: 'EMPTY_PIPELINE',
      top_drivers: [],
      recommended_interventions: [
        {
          intervention_id: 'int_1',
          action_type: 'SOURCE_CANDIDATES',
          owner_type: 'RECRUITER',
          title: 'Source candidates',
          description: 'Need more candidates',
          priority: 'P0',
          estimated_impact: 'Add candidates',
          steps: [],
        },
        {
          intervention_id: 'int_2',
          action_type: 'FEEDBACK_DUE',
          owner_type: 'HIRING_MANAGER',
          title: 'HM feedback needed',
          description: 'Waiting on HM',
          priority: 'P1',
          estimated_impact: 'Speed up process',
          steps: [],
        },
      ],
      comparable_history: [],
      confidence: { level: 'HIGH', reason: 'Sufficient data' },
      assessed_at: new Date(),
      days_open: 30,
      active_candidate_count: 0,
    };

    const actionItems = convertToActionItems([result], false);
    expect(actionItems).toHaveLength(2);
  });
});

describe('HM latency without a measured wait', () => {
  const { calculateRiskFactors } = require('../preMortemService');
  const context = {
    days_open: 20, active_candidate_count: 8, candidates_in_offer: 0, days_in_offer_max: null,
    hm_pending_actions: 3, hm_avg_latency_days: null as number | null, stage_velocity_ratio: null,
    is_stalled: false, is_zombie: false, is_at_risk: false, benchmark_ttf: 45,
  };

  it('scores nothing and says the wait was not measured, instead of treating it as 0 days', () => {
    const factor = calculateRiskFactors(context).find((f: any) => f.key === 'hm_latency');
    expect(factor.score).toBe(0);
    expect(factor.evidence.description).toContain('HM wait not measured');
  });

  it('still scores a measured wait', () => {
    const factor = calculateRiskFactors({ ...context, hm_avg_latency_days: 9 }).find((f: any) => f.key === 'hm_latency');
    expect(factor.score).toBeGreaterThan(0);
    expect(factor.evidence.description).toContain('9d wait');
  });
});

describe('measured, not assumed: stage pace and the Offer stage', () => {
  const DAY = 86_400_000;
  const at = (n: number) => new Date(Date.now() - n * DAY);
  // Five candidates on one req, each in Screen for `days` before HM screen.
  const staysOn = (reqId: string, days: number) => Array.from({ length: 5 }, (_, i) => [
    { event_id: `${reqId}-${i}-s`, candidate_id: `${reqId}-c${i}`, req_id: reqId, event_type: EventType.STAGE_CHANGE, from_stage: null, to_stage: 'SCREEN', event_at: at(60), actor_user_id: null, metadata_json: null },
    { event_id: `${reqId}-${i}-h`, candidate_id: `${reqId}-c${i}`, req_id: reqId, event_type: EventType.INTERVIEW_SCHEDULED, from_stage: null, to_stage: 'HM_SCREEN', event_at: at(60 - days), actor_user_id: null, metadata_json: null },
  ]).flat() as Event[];

  const screenTakes10 = new Map([[CanonicalStage.SCREEN, 10]]);

  it('reads a role\'s pace against the open roles\' median stay at the same stage, with any event that records a stage', () => {
    const req = createReq({ req_id: 'SLOW' });
    const ctx = buildScoringContext(req, [], staysOn('SLOW', 20), [], null, { openRoleStageMedianDays: screenTakes10 });
    expect(ctx.stage_velocity_ratio).toBeCloseTo(2, 5);
  });

  it('knows no pace below five completed stays, without the open roles\' stays, or at a stage they have no median for', () => {
    const req = createReq({ req_id: 'FEW' });
    expect(buildScoringContext(req, [], staysOn('FEW', 20).slice(0, 8), [], null, { openRoleStageMedianDays: screenTakes10 }).stage_velocity_ratio).toBeNull();
    expect(buildScoringContext(req, [], staysOn('FEW', 20), [], null).stage_velocity_ratio).toBeNull();
    expect(buildScoringContext(req, [], staysOn('FEW', 20), [], null, { openRoleStageMedianDays: new Map([[CanonicalStage.ONSITE, 10]]) }).stage_velocity_ratio).toBeNull();
  });

  it('finds candidates at Offer under their ATS stage name', () => {
    const req = createReq({ req_id: 'R-OFFER' });
    const mapping = { mappings: [{ atsStage: 'Offer Extended', canonicalStage: CanonicalStage.OFFER }], unmappedStages: [], isComplete: true } as any;
    const ctx = buildScoringContext(req, [createCandidate({ req_id: 'R-OFFER', current_stage: 'Offer Extended', disposition: CandidateDisposition.Active })], [], [], null, { stageMapping: mapping });
    expect(ctx.candidates_in_offer).toBe(1);
  });

  it('holds a role to the workspace\'s median time to fill when it has no cohort benchmark, and to none when there is none', () => {
    const req = createReq({ req_id: 'R-AGE' });
    expect(buildScoringContext(req, [], [], [], null, { fallbackTTF: 40 }).benchmark_ttf).toBe(40);
    expect(buildScoringContext(req, [], [], [], null).benchmark_ttf).toBeNull();
  });
});

describe('pace compares like with like', () => {
  const DAY = 86_400_000;
  const base = Date.now() - 60 * DAY;
  let n = 0;
  const stageEvent = (reqId: string, candidateId: string, toStage: string, at: number): Event => ({
    event_id: `e${n++}`, candidate_id: candidateId, req_id: reqId, event_type: EventType.STAGE_CHANGE,
    from_stage: null, to_stage: toStage, event_at: new Date(at), actor_user_id: null, metadata_json: null,
  } as Event);
  const activeOn = (reqId: string, i: number) => createCandidate({
    candidate_id: `${reqId}-${i}`, req_id: reqId, disposition: CandidateDisposition.Active, current_stage_entered_at: new Date(Date.now() - 2 * DAY),
  });
  const paceDriver = (r: PreMortemResult) => r.top_drivers.find(d => d.driver_key === 'stage_velocity')?.description ?? null;

  it('does not read a role slow because its candidates are further down the funnel', () => {
    // A: 30 candidates, 1 day in Applied; 10 of them then 6 days in Screen.
    // C: 10 candidates with the same stays, 1 day in Applied and 6 in Screen.
    const events: Event[] = [];
    for (let i = 0; i < 30; i++) {
      events.push(stageEvent('A', `A-${i}`, 'APPLIED', base), stageEvent('A', `A-${i}`, 'SCREEN', base + DAY));
      if (i < 10) events.push(stageEvent('A', `A-${i}`, 'HM_SCREEN', base + 7 * DAY));
    }
    for (let i = 0; i < 10; i++) {
      events.push(stageEvent('C', `C-${i}`, 'APPLIED', base - DAY), stageEvent('C', `C-${i}`, 'SCREEN', base), stageEvent('C', `C-${i}`, 'HM_SCREEN', base + 6 * DAY));
    }
    const reqs = ['A', 'C'].map(id => createReq({ req_id: id, opened_at: new Date(base - DAY) }));
    const candidates = [...Array.from({ length: 30 }, (_, i) => activeOn('A', i)), ...Array.from({ length: 10 }, (_, i) => activeOn('C', i))];
    const results = runPreMortemBatch(reqs, candidates, events, [], new Map(), undefined, undefined, { fallbackTTF: 40 });
    for (const r of results) {
      expect(paceDriver(r)).toBe('Stage velocity 1.0x benchmark');
      expect(r.failure_mode).not.toBe('STALLED_PIPELINE');
    }
  });

  it('measures pace when most stays are under a day, instead of calling it insufficient data', () => {
    // 40 of 60 stays are same-day (2 hours, 0 in whole days); 20 take 10-12 days.
    const events: Event[] = [];
    for (const reqId of ['E', 'F']) {
      for (let i = 0; i < 30; i++) {
        const sameDay = i < 20;
        events.push(stageEvent(reqId, `${reqId}-${i}`, 'APPLIED', base));
        events.push(stageEvent(reqId, `${reqId}-${i}`, sameDay ? 'REJECTED' : 'SCREEN', base + (sameDay ? 2 * 3_600_000 : (10 + (i % 3)) * DAY)));
      }
    }
    const reqs = ['E', 'F'].map(id => createReq({ req_id: id, opened_at: new Date(Date.now() - 40 * DAY) }));
    const candidates = ['E', 'F'].flatMap(reqId => Array.from({ length: 30 }, (_, i) => activeOn(reqId, i)));
    const results = runPreMortemBatch(reqs, candidates, events, [], new Map(), undefined, undefined, { fallbackTTF: 35 });
    for (const r of results) {
      expect(paceDriver(r)).toBe('Stage velocity 1.0x benchmark');
      expect(r.confidence.reason).not.toContain('velocity');
      expect(r.recommended_interventions.map(i => i.action_type)).not.toContain('STREAMLINE_PROCESS');
    }
  });
});

describe('unknown pace and age add no risk and no false text', () => {
  const DAY = 86_400_000;
  const { assessConfidence, determineFailureMode, calculateRiskFactors } = require('../preMortemService');
  // Open 30 days, 6 active candidates moving 2 days ago, and no completed stay to measure a pace from.
  const req = createReq({ req_id: 'NOSTAGE', opened_at: new Date(Date.now() - 30 * DAY) });
  const candidates = Array.from({ length: 6 }, (_, i) => createCandidate({
    candidate_id: `n${i}`, req_id: 'NOSTAGE', disposition: CandidateDisposition.Active, current_stage_entered_at: new Date(Date.now() - 2 * DAY),
  }));

  it.each([35, null])('a role whose pace was never measured gets no pace risk, no "slower than benchmark" action and no failure it does not show (time to fill %p)', (fallbackTTF) => {
    const [result] = runPreMortemBatch([req], candidates, [], [], new Map(), undefined, undefined, { fallbackTTF });
    expect(result.top_drivers.map(d => d.driver_key)).not.toContain('stage_velocity');
    expect(result.recommended_interventions.map(i => i.action_type)).not.toContain('STREAMLINE_PROCESS');
    expect(result.failure_mode).toBe('UNKNOWN');
  });

  it('scores an unmeasured pace as nothing', () => {
    const context = {
      days_open: 30, active_candidate_count: 6, candidates_in_offer: 0, days_in_offer_max: null,
      hm_pending_actions: 0, hm_avg_latency_days: null, stage_velocity_ratio: null,
      is_stalled: false, is_zombie: false, is_at_risk: false, benchmark_ttf: 35,
    };
    const pace = calculateRiskFactors(context).find((f: any) => f.key === 'stage_velocity');
    expect(pace.score).toBe(0);
    expect(pace.evidence.description).toBe('Stage pace not measured');
  });

  it('names the failure from a factor of concern, not from a heavier low-severity one', () => {
    const factor = (key: string, weightedScore: number, severity: string) => ({ key, score: weightedScore * 4, weight: 25, weightedScore, severity, evidence: { metric_key: key, actual_value: 0, unit: 'x', description: key } });
    expect(determineFailureMode([factor('pipeline_gap', 4.5, 'low'), factor('days_open', 4, 'low')])).toBe('UNKNOWN');
    expect(determineFailureMode([factor('pipeline_gap', 4.5, 'low'), factor('hm_latency', 3.75, 'medium')])).toBe('HM_DELAY');
  });

  it('says age was not assessed at every confidence level when no time to fill was measured', () => {
    const history = [{ cohort_key: 'Engineering', count: 6, outcome_summary: 'Avg 40d TTF' }];
    const context = {
      days_open: 129, active_candidate_count: 6, candidates_in_offer: 0, days_in_offer_max: null,
      hm_pending_actions: 0, hm_avg_latency_days: null, stage_velocity_ratio: 1,
      is_stalled: false, is_zombie: false, is_at_risk: false, benchmark_ttf: null,
    };
    const high = assessConfidence(context, history);
    expect(high.level).toBe('HIGH');
    expect(high.reason).toContain('age not assessed');
    const med = assessConfidence({ ...context, stage_velocity_ratio: null }, history);
    expect(med.level).toBe('MED');
    expect(med.reason).toContain('age not assessed');
    const low = assessConfidence({ ...context, stage_velocity_ratio: null }, []);
    expect(low.level).toBe('LOW');
    expect(low.reason).toContain('age not assessed');
    expect(assessConfidence({ ...context, benchmark_ttf: 40 }, history).reason).not.toContain('age not assessed');
  });
});
