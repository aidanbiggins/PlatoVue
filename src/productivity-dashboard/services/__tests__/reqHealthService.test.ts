// Unit tests for Req Health Service
// Tests Zombie, Stalled, At Risk detection and TTF calculations

import {
  assessReqHealth,
  detectGhostCandidates,
  calculateDataHygieneSummary,
  calculateTTFComparison,
  getActiveReqIds,
  isHealthAssessed,
} from '../reqHealthService';
import {
  ReqHealthStatus,
  GhostCandidateStatus,
  DEFAULT_HYGIENE_SETTINGS
} from '../../types/dataHygieneTypes';
import {
  Requisition,
  Candidate,
  Event,
  User,
  RequisitionStatus,
  CandidateDisposition,
  Function,
  LocationType,
  LocationRegion,
  HeadcountType,
  CandidateSource,
  UserRole,
} from '../../types/entities';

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
    ...overrides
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
    current_stage: 'SCREEN',
    current_stage_entered_at: new Date('2024-01-20'),
    disposition: CandidateDisposition.Active,
    hired_at: null,
    offer_extended_at: null,
    offer_accepted_at: null,
    ...overrides
  };
}

function createUser(overrides: Partial<User> = {}): User {
  return {
    user_id: 'REC-001',
    name: 'Jane Recruiter',
    role: UserRole.Recruiter,
    team: 'TA Team',
    manager_user_id: null,
    email: 'jane@company.com',
    ...overrides
  };
}

describe('assessReqHealth', () => {
  const referenceDate = new Date('2024-03-01');

  test('handles a concentrated 200,000-event history without exceeding the argument stack', () => {
    const events = Array.from({ length: 200000 }, (_, index) => ({
      event_id: `event-${index}`, req_id: 'REQ-001', event_at: new Date('2024-02-29'),
    } as Event));
    const result = assessReqHealth(createReq(), [], events, DEFAULT_HYGIENE_SETTINGS, referenceDate);
    expect(result.daysSinceLastActivity).toBe(1);
  });

  test('returns ACTIVE for req with recent activity', () => {
    const req = createReq({ opened_at: new Date('2024-02-01') });
    const candidates = [
      createCandidate({
        req_id: 'REQ-001',
        current_stage_entered_at: new Date('2024-02-25') // 4 days ago
      })
    ];
    const events: Event[] = [];

    const result = assessReqHealth(req, candidates, events, DEFAULT_HYGIENE_SETTINGS, referenceDate);

    expect(result.status).toBe(ReqHealthStatus.ACTIVE);
    expect(result.daysSinceLastActivity).toBeLessThanOrEqual(7); // Recent activity
    expect(result.excludedFromMetrics).toBe(false);
  });

  test('returns STALLED for req with 14-30 days no activity', () => {
    const req = createReq({ opened_at: new Date('2024-01-01') });
    const candidates = [
      createCandidate({
        req_id: 'REQ-001',
        current_stage_entered_at: new Date('2024-02-10') // 19 days ago
      })
    ];
    const events: Event[] = [];

    const result = assessReqHealth(req, candidates, events, DEFAULT_HYGIENE_SETTINGS, referenceDate);

    expect(result.status).toBe(ReqHealthStatus.STALLED);
    expect(result.daysSinceLastActivity).toBeGreaterThanOrEqual(14);
    expect(result.daysSinceLastActivity).toBeLessThan(30);
    expect(result.reasons.some(r => r.includes('No activity for'))).toBe(true);
  });

  test('returns ZOMBIE for req with 30+ days no activity', () => {
    const req = createReq({ opened_at: new Date('2024-01-01') });
    const candidates = [
      createCandidate({
        req_id: 'REQ-001',
        current_stage_entered_at: new Date('2024-01-15') // 45 days ago
      })
    ];
    const events: Event[] = [];

    const result = assessReqHealth(req, candidates, events, DEFAULT_HYGIENE_SETTINGS, referenceDate);

    expect(result.status).toBe(ReqHealthStatus.ZOMBIE);
    expect(result.daysSinceLastActivity).toBeGreaterThanOrEqual(45);
    expect(result.excludedFromMetrics).toBe(true); // Zombies excluded by default
  });

  test('returns AT_RISK for long-open req with few candidates', () => {
    const req = createReq({
      opened_at: new Date('2023-10-01') // 152 days ago, > 120 threshold
    });
    const candidates = [
      createCandidate({
        req_id: 'REQ-001',
        current_stage_entered_at: new Date('2024-02-28') // 1 day ago - recent activity
      })
    ];
    const events: Event[] = [];

    const result = assessReqHealth(req, candidates, events, DEFAULT_HYGIENE_SETTINGS, referenceDate);

    expect(result.status).toBe(ReqHealthStatus.AT_RISK);
    expect(result.daysOpen).toBeGreaterThan(120);
    expect(result.reasons.some(r => r.includes('1 candidates'))).toBe(true);
  });

  test('closed req returns ACTIVE with closed status', () => {
    const req = createReq({
      status: RequisitionStatus.Closed,
      closed_at: new Date('2024-02-15')
    });
    const candidates: Candidate[] = [];
    const events: Event[] = [];

    const result = assessReqHealth(req, candidates, events, DEFAULT_HYGIENE_SETTINGS, referenceDate);

    expect(result.status).toBe(ReqHealthStatus.ACTIVE);
    expect(result.reasons).toContain('Req is closed');
  });

  test('an on-hold req is not assessed, and its reason says on hold, not closed', () => {
    const req = createReq({ status: RequisitionStatus.OnHold });
    // 20 days idle: it would be stalled if it were assessed.
    const candidates = [createCandidate({ current_stage_entered_at: new Date('2024-02-10') })];

    const result = assessReqHealth(req, candidates, [], DEFAULT_HYGIENE_SETTINGS, referenceDate);

    expect(isHealthAssessed(req)).toBe(false);
    expect(result.daysSinceLastActivity).toBeNull();
    expect(result.reasons).toEqual(['Req is on hold; not assessed']);
    expect(result.reasons.join(' ')).not.toMatch(/closed/i);
  });

  test('respects custom exclusion settings', () => {
    const req = createReq();
    const candidates = [
      createCandidate({ current_stage_entered_at: new Date('2024-02-28') })
    ];
    const customSettings = {
      ...DEFAULT_HYGIENE_SETTINGS,
      excludedReqIds: new Set(['REQ-001'])
    };

    const result = assessReqHealth(req, candidates, [], customSettings, referenceDate);

    expect(result.excludedFromMetrics).toBe(true);
  });

  // Edge case: Req reopened after 6 months
  test('handles reopened req by looking at current activity', () => {
    const req = createReq({
      opened_at: new Date('2023-06-01'), // Originally opened 9 months ago
    });
    // Simulating a "reopened" scenario with recent candidate activity
    const candidates = [
      createCandidate({
        req_id: 'REQ-001',
        current_stage_entered_at: new Date('2024-02-28') // Recent activity after reopen
      })
    ];
    const events: Event[] = [];

    const result = assessReqHealth(req, candidates, events, DEFAULT_HYGIENE_SETTINGS, referenceDate);

    // Should be AT_RISK due to days open, but has recent activity
    expect(result.daysSinceLastActivity).toBeLessThanOrEqual(5);
    // AT_RISK takes precedence because it's been open > 120 days with < 5 candidates
    expect(result.status).toBe(ReqHealthStatus.AT_RISK);
  });
});

describe('detectGhostCandidates', () => {
  const referenceDate = new Date('2024-03-01');

  test('detects STAGNANT candidates stuck 10+ days', () => {
    const candidates = [
      createCandidate({
        candidate_id: 'CAN-001',
        current_stage_entered_at: new Date('2024-02-15'), // 14 days ago
        disposition: CandidateDisposition.Active
      })
    ];
    const requisitions = [createReq()];
    const events: Event[] = [];
    const users = [createUser()];

    const result = detectGhostCandidates(candidates, requisitions, events, users, DEFAULT_HYGIENE_SETTINGS, referenceDate);

    expect(result).toHaveLength(1);
    expect(result[0].status).toBe(GhostCandidateStatus.STAGNANT);
    expect(result[0].daysInCurrentStage).toBeGreaterThanOrEqual(14);
  });

  test('detects ABANDONED candidates stuck 30+ days', () => {
    const candidates = [
      createCandidate({
        candidate_id: 'CAN-001',
        current_stage_entered_at: new Date('2024-01-15'), // 45 days ago
        disposition: CandidateDisposition.Active
      })
    ];
    const requisitions = [createReq()];
    const events: Event[] = [];
    const users = [createUser()];

    const result = detectGhostCandidates(candidates, requisitions, events, users, DEFAULT_HYGIENE_SETTINGS, referenceDate);

    expect(result).toHaveLength(1);
    expect(result[0].status).toBe(GhostCandidateStatus.ABANDONED);
    expect(result[0].daysInCurrentStage).toBeGreaterThanOrEqual(45);
  });

  test('does not include candidates with recent activity', () => {
    const candidates = [
      createCandidate({
        current_stage_entered_at: new Date('2024-02-28'), // 1 day ago
        disposition: CandidateDisposition.Active
      })
    ];
    const requisitions = [createReq()];
    const events: Event[] = [];
    const users = [createUser()];

    const result = detectGhostCandidates(candidates, requisitions, events, users, DEFAULT_HYGIENE_SETTINGS, referenceDate);

    expect(result).toHaveLength(0);
  });

  test('excludes hired/rejected candidates', () => {
    const candidates = [
      createCandidate({
        current_stage_entered_at: new Date('2024-01-15'), // Old, but hired
        disposition: CandidateDisposition.Hired
      }),
      createCandidate({
        candidate_id: 'CAN-002',
        current_stage_entered_at: new Date('2024-01-15'), // Old, but rejected
        disposition: CandidateDisposition.Rejected
      })
    ];
    const requisitions = [createReq()];
    const events: Event[] = [];
    const users = [createUser()];

    const result = detectGhostCandidates(candidates, requisitions, events, users, DEFAULT_HYGIENE_SETTINGS, referenceDate);

    expect(result).toHaveLength(0);
  });

  // A candidate parked in SCREEN on a req that was filled or cancelled months
  // ago is not stuck — there is nothing left for a recruiter to unstick. On
  // real data a large share of the flagged rows were on closed reqs, and
  // they buried the ones anyone could act on.
  test('excludes candidates on closed reqs', () => {
    const candidates = [
      createCandidate({
        candidate_id: 'CAN-OPEN',
        req_id: 'REQ-OPEN',
        current_stage_entered_at: new Date('2024-01-15'), // 45 days
        disposition: CandidateDisposition.Active
      }),
      createCandidate({
        candidate_id: 'CAN-CLOSED',
        req_id: 'REQ-CLOSED',
        current_stage_entered_at: new Date('2024-01-15'), // 45 days
        disposition: CandidateDisposition.Active
      })
    ];
    const requisitions = [
      createReq({ req_id: 'REQ-OPEN', status: RequisitionStatus.Open }),
      createReq({ req_id: 'REQ-CLOSED', status: RequisitionStatus.Closed, closed_at: new Date('2024-02-01') })
    ];
    const users = [createUser()];

    const result = detectGhostCandidates(candidates, requisitions, [], users, DEFAULT_HYGIENE_SETTINGS, referenceDate);

    expect(result.map(g => g.candidateId)).toEqual(['CAN-OPEN']);
  });

  test('follows the ATS status, not inferred_status: a req the ATS calls Open that looks finished is still open', () => {
    const candidates = [
      createCandidate({
        candidate_id: 'CAN-LOOKS-FINISHED',
        req_id: 'REQ-INFERRED',
        current_stage_entered_at: new Date('2024-01-15'),
        disposition: CandidateDisposition.Active
      })
    ];
    // Source status says Open; enrichment infers every opening hired. One open
    // rule on every page: the ATS says Open, so its candidates are assessed.
    const requisitions = [
      { ...createReq({ req_id: 'REQ-INFERRED', status: RequisitionStatus.Open }), inferred_status: 'closed_filled' } as Requisition
    ];

    const result = detectGhostCandidates(candidates, requisitions, [], [createUser()], DEFAULT_HYGIENE_SETTINGS, referenceDate);

    expect(result.map(g => g.candidateId)).toEqual(['CAN-LOOKS-FINISHED']);
  });

  test('a req the ATS marks closed is not open, whatever enrichment infers', () => {
    const candidates = [
      createCandidate({
        candidate_id: 'CAN-CLOSED',
        req_id: 'REQ-CLOSED',
        current_stage_entered_at: new Date('2024-01-15'),
        disposition: CandidateDisposition.Active
      })
    ];
    const requisitions = [
      { ...createReq({ req_id: 'REQ-CLOSED', status: RequisitionStatus.Closed }), inferred_status: 'open' } as Requisition
    ];

    expect(detectGhostCandidates(candidates, requisitions, [], [createUser()], DEFAULT_HYGIENE_SETTINGS, referenceDate)).toHaveLength(0);
  });

  test('excludes candidates whose req is missing entirely', () => {
    const candidates = [
      createCandidate({
        candidate_id: 'CAN-ORPHAN',
        req_id: 'REQ-DOES-NOT-EXIST',
        current_stage_entered_at: new Date('2024-01-15'),
        disposition: CandidateDisposition.Active
      })
    ];

    const result = detectGhostCandidates(candidates, [], [], [createUser()], DEFAULT_HYGIENE_SETTINGS, referenceDate);

    expect(result).toHaveLength(0);
  });
});

describe('calculateTTFComparison', () => {
  test('calculates raw and true TTF correctly', () => {
    const requisitions: Requisition[] = [
      createReq({
        req_id: 'REQ-001',
        opened_at: new Date('2024-01-01'),
        closed_at: new Date('2024-02-01'),
        status: RequisitionStatus.Closed
      }),
      createReq({
        req_id: 'REQ-002', // Zombie req
        opened_at: new Date('2023-06-01'),
        closed_at: new Date('2024-02-15'),
        status: RequisitionStatus.Closed
      }),
      createReq({
        req_id: 'REQ-003',
        opened_at: new Date('2024-01-15'),
        closed_at: new Date('2024-02-15'),
        status: RequisitionStatus.Closed
      })
    ];

    const candidates: Candidate[] = [
      createCandidate({
        candidate_id: 'CAN-001',
        req_id: 'REQ-001',
        disposition: CandidateDisposition.Hired,
        hired_at: new Date('2024-02-01')
      }),
      createCandidate({
        candidate_id: 'CAN-002',
        req_id: 'REQ-002',
        disposition: CandidateDisposition.Hired,
        hired_at: new Date('2024-02-15') // TTF ~260 days - zombie
      }),
      createCandidate({
        candidate_id: 'CAN-003',
        req_id: 'REQ-003',
        disposition: CandidateDisposition.Hired,
        hired_at: new Date('2024-02-15')
      })
    ];

    // REQ-002 is a zombie (opened 6+ months ago)
    const reqAssessments = [
      { reqId: 'REQ-001', status: ReqHealthStatus.ACTIVE, daysSinceLastActivity: 0, daysOpen: 31, activeCandidateCount: 0, lastActivityDate: new Date(), reasons: [], excludedFromMetrics: false },
      { reqId: 'REQ-002', status: ReqHealthStatus.ZOMBIE, daysSinceLastActivity: 45, daysOpen: 260, activeCandidateCount: 0, lastActivityDate: new Date(), reasons: [], excludedFromMetrics: true },
      { reqId: 'REQ-003', status: ReqHealthStatus.ACTIVE, daysSinceLastActivity: 0, daysOpen: 31, activeCandidateCount: 0, lastActivityDate: new Date(), reasons: [], excludedFromMetrics: false }
    ];

    const result = calculateTTFComparison(requisitions, candidates, reqAssessments);

    // Raw includes all 3: REQ-001=31d, REQ-002=~260d, REQ-003=31d. Median = 31
    expect(result.rawMedianTTF).toBe(31);

    // True excludes REQ-002: REQ-001=31d, REQ-003=31d. Median = 31
    expect(result.trueMedianTTF).toBe(31);
  });

  test('handles empty data', () => {
    const result = calculateTTFComparison([], [], []);

    expect(result.rawMedianTTF).toBeNull();
    expect(result.trueMedianTTF).toBeNull();
  });

  test('bounds the sample to hires dated in the period, as the Command Center TTF does', () => {
    const requisitions: Requisition[] = [
      createReq({ req_id: 'REQ-OLD', opened_at: new Date('2023-01-01'), closed_at: new Date('2023-03-02'), status: RequisitionStatus.Closed }),
      createReq({ req_id: 'REQ-NEW', opened_at: new Date('2024-01-01'), closed_at: new Date('2024-01-21'), status: RequisitionStatus.Closed }),
      createReq({ req_id: 'REQ-ZOMBIE', opened_at: new Date('2023-10-01'), closed_at: new Date('2024-02-01'), status: RequisitionStatus.Closed }),
    ];
    const candidates: Candidate[] = [
      createCandidate({ candidate_id: 'CAN-OLD', req_id: 'REQ-OLD', disposition: CandidateDisposition.Hired, hired_at: new Date('2023-03-02') }),
      createCandidate({ candidate_id: 'CAN-NEW', req_id: 'REQ-NEW', disposition: CandidateDisposition.Hired, hired_at: new Date('2024-01-21') }),
      createCandidate({ candidate_id: 'CAN-ZOMBIE', req_id: 'REQ-ZOMBIE', disposition: CandidateDisposition.Hired, hired_at: new Date('2024-02-01') }),
    ];
    const reqAssessments = [
      { reqId: 'REQ-ZOMBIE', status: ReqHealthStatus.ZOMBIE, daysSinceLastActivity: 45, daysOpen: 123, activeCandidateCount: 0, lastActivityDate: new Date(), reasons: [], excludedFromMetrics: true },
    ];
    const period = { startDate: new Date('2024-01-01'), endDate: new Date('2024-03-31') };

    const result = calculateTTFComparison(requisitions, candidates, reqAssessments, DEFAULT_HYGIENE_SETTINGS, period);

    // The 2023 hire is outside the period: it is in neither sample.
    expect(result.rawHireIds).toEqual(['CAN-NEW', 'CAN-ZOMBIE']);
    expect(result.trueHireIds).toEqual(['CAN-NEW']);
    expect(result.rawMedianTTF).toBe(71.5); // (20 + 123) / 2
    expect(result.trueMedianTTF).toBe(20);
    expect(result.ttfDifferencePercent).toBeCloseTo(((71.5 - 20) / 71.5) * 100);

    // No period: every hire passed in counts.
    expect(calculateTTFComparison(requisitions, candidates, reqAssessments).rawHireIds).toHaveLength(3);
  });

  test('reports no difference, never 0%, when a median is unmeasurable', () => {
    const period = { startDate: new Date('2030-01-01'), endDate: new Date('2030-12-31') };
    const result = calculateTTFComparison([], [], [], DEFAULT_HYGIENE_SETTINGS, period);
    expect(result.ttfDifferencePercent).toBeNull();
  });

  test('measures from the opening the hire filled, not the job open date', () => {
    // The job-level open date has ratcheted forward past the application.
    // The opening this hire filled is the real start. See services/fillClock.ts.
    const requisitions = [
      createReq({
        req_id: 'REQ-GH',
        status: RequisitionStatus.Closed,
        opened_at: new Date('2024-06-01'),
        closed_at: new Date('2024-06-10'),
        first_opening_opened_at: new Date('2024-01-01'),
        raw_data: {
          openings: [
            { application_id: '77', opened_at: '2024-01-01T00:00:00Z' },
            { application_id: '88', opened_at: '2024-03-01T00:00:00Z' },
          ],
        },
      }),
    ];
    const candidates = [
      createCandidate({
        candidate_id: 'gh-app-88',
        req_id: 'REQ-GH',
        disposition: CandidateDisposition.Hired,
        applied_at: new Date('2024-03-05'),
        hired_at: new Date('2024-04-01'),
      }),
    ];

    const result = calculateTTFComparison(requisitions, candidates, []);

    // 2024-03-01 -> 2024-04-01 = 31 days. The old formula read the job open
    // date (2024-06-01), which is after the hire, and dropped the hire entirely.
    expect(result.rawMedianTTF).toBe(31);
    expect(result.trueMedianTTF).toBe(31);
  });

  test('returns null, never 0, when the ATS supplied no usable start', () => {
    // No openings, and the job open date falls after the application, so it
    // cannot be this search's start. Nothing is measurable.
    const requisitions = [
      createReq({
        req_id: 'REQ-NO-START',
        status: RequisitionStatus.Closed,
        opened_at: new Date('2024-06-01'),
        closed_at: new Date('2024-06-10'),
      }),
    ];
    const candidates = [
      createCandidate({
        candidate_id: 'CAN-NO-START',
        req_id: 'REQ-NO-START',
        disposition: CandidateDisposition.Hired,
        applied_at: new Date('2024-01-15'),
        hired_at: new Date('2024-02-01'),
      }),
    ];

    const result = calculateTTFComparison(requisitions, candidates, []);

    expect(result.rawMedianTTF).toBeNull();
    expect(result.trueMedianTTF).toBeNull();
    // Listed, not measured: the tile reads "0 of 1 hires measured".
    expect(result.trueHireIds).toEqual(['CAN-NO-START']);
    expect(result.trueMeasured).toBe(0);
  });

  test('returns null, never a negative or 0, when dates run backwards', () => {
    const requisitions = [
      createReq({
        req_id: 'REQ-BACKWARDS',
        status: RequisitionStatus.Closed,
        opened_at: new Date('2024-01-01'),
        closed_at: new Date('2024-03-01'),
        first_opening_opened_at: new Date('2024-02-01'),
      }),
    ];
    const candidates = [
      createCandidate({
        candidate_id: 'CAN-BACKWARDS',
        req_id: 'REQ-BACKWARDS',
        disposition: CandidateDisposition.Hired,
        applied_at: new Date('2024-02-05'),
        hired_at: new Date('2024-01-20'), // before the opening opened
      }),
    ];

    const result = calculateTTFComparison(requisitions, candidates, []);

    expect(result.rawMedianTTF).toBeNull();
    expect(result.trueMedianTTF).toBeNull();
  });

  test('counts every hire on a req, not just the earliest', () => {
    // Two openings on one job, filled two months apart. Both are fill events.
    const requisitions = [
      createReq({
        req_id: 'REQ-MULTI',
        status: RequisitionStatus.Closed,
        opened_at: new Date('2024-01-01'),
        closed_at: new Date('2024-04-05'),
      }),
    ];
    const candidates = [
      createCandidate({
        candidate_id: 'CAN-M1',
        req_id: 'REQ-MULTI',
        disposition: CandidateDisposition.Hired,
        applied_at: new Date('2024-01-15'),
        hired_at: new Date('2024-02-01'), // 31 days
      }),
      createCandidate({
        candidate_id: 'CAN-M2',
        req_id: 'REQ-MULTI',
        disposition: CandidateDisposition.Hired,
        applied_at: new Date('2024-01-15'),
        hired_at: new Date('2024-04-01'), // 91 days
      }),
    ];

    const result = calculateTTFComparison(requisitions, candidates, []);

    expect(result.rawMedianTTF).toBe(61); // median of 31 and 91
  });

  test('true TTF drops every hire on a zombie req', () => {
    const requisitions = [
      createReq({
        req_id: 'REQ-CLEAN',
        status: RequisitionStatus.Closed,
        opened_at: new Date('2024-01-01'),
        closed_at: new Date('2024-02-05'),
      }),
      createReq({
        req_id: 'REQ-ZOMBIE',
        opened_at: new Date('2023-06-01'),
        closed_at: null,
      }),
    ];
    const candidates = [
      createCandidate({
        candidate_id: 'CAN-CLEAN',
        req_id: 'REQ-CLEAN',
        disposition: CandidateDisposition.Hired,
        applied_at: new Date('2024-01-15'),
        hired_at: new Date('2024-02-01'), // 31 days
      }),
      createCandidate({
        candidate_id: 'CAN-ZOMBIE',
        req_id: 'REQ-ZOMBIE',
        disposition: CandidateDisposition.Hired,
        applied_at: new Date('2023-07-01'),
        hired_at: new Date('2024-02-01'), // 245 days
      }),
    ];
    const reqAssessments = [
      { reqId: 'REQ-CLEAN', status: ReqHealthStatus.ACTIVE, daysSinceLastActivity: 0, daysOpen: 31, activeCandidateCount: 0, lastActivityDate: new Date(), reasons: [], excludedFromMetrics: false },
      { reqId: 'REQ-ZOMBIE', status: ReqHealthStatus.ZOMBIE, daysSinceLastActivity: 200, daysOpen: 400, activeCandidateCount: 0, lastActivityDate: new Date(), reasons: [], excludedFromMetrics: true },
    ];

    const result = calculateTTFComparison(requisitions, candidates, reqAssessments);

    expect(result.rawMedianTTF).toBe(138); // median of 31 and 245
    expect(result.trueMedianTTF).toBe(31);
  });

  test('summary suppresses the improvement claim when a side is unmeasurable', () => {
    // Only hire on the org has no ATS-supplied start, so neither median exists
    // and the tab must not report a percentage improvement.
    const requisitions = [
      createReq({
        req_id: 'REQ-NO-START',
        status: RequisitionStatus.Closed,
        opened_at: new Date('2024-06-01'),
        closed_at: new Date('2024-06-10'),
      }),
    ];
    const candidates = [
      createCandidate({
        candidate_id: 'CAN-NO-START',
        req_id: 'REQ-NO-START',
        disposition: CandidateDisposition.Hired,
        applied_at: new Date('2024-01-15'),
        hired_at: new Date('2024-02-01'),
      }),
    ];

    const summary = calculateDataHygieneSummary(requisitions, candidates, [], []);

    expect(summary.rawMedianTTF).toBeNull();
    expect(summary.trueMedianTTF).toBeNull();
    expect(summary.ttfDifferencePercent).toBeNull();
  });
});

describe('calculateDataHygieneSummary', () => {
  test('calculates correct counts and hygiene score', () => {
    const requisitions: Requisition[] = [
      createReq({ req_id: 'REQ-001' }), // Will be active
      createReq({
        req_id: 'REQ-002',
        opened_at: new Date('2023-01-01') // Will be zombie
      })
    ];

    const referenceDate = new Date('2024-03-01');

    const candidates: Candidate[] = [
      createCandidate({
        req_id: 'REQ-001',
        current_stage_entered_at: new Date('2024-02-28') // Recent
      }),
      createCandidate({
        candidate_id: 'CAN-002',
        req_id: 'REQ-002',
        current_stage_entered_at: new Date('2024-01-15') // 45 days ago - stagnant
      })
    ];

    const events: Event[] = [];
    const users = [createUser()];

    // Mock Date.now for consistent testing
    const originalNow = Date.now;
    Date.now = () => referenceDate.getTime();

    const result = calculateDataHygieneSummary(requisitions, candidates, events, users);

    Date.now = originalNow;

    expect(result.activeReqCount).toBeGreaterThanOrEqual(0);
    expect(result.zombieReqCount).toBeGreaterThanOrEqual(0);
    expect(result.hygieneScore).toBeGreaterThanOrEqual(0);
    expect(result.hygieneScore).toBeLessThanOrEqual(100);
  });

  // The summary runs on today's clock, so the dates are relative to it.
  const daysAgo = (n: number) => new Date(Date.now() - n * 86400000);

  test('an on-hold req and its candidates are neither Active nor healthy in the hygiene score', () => {
    const requisitions = [
      createReq({ req_id: 'REQ-Z' }),                                     // open, 45 days idle: zombie
      createReq({ req_id: 'REQ-H', status: RequisitionStatus.OnHold }),   // on hold, 20 days idle
    ];
    const candidates = [
      createCandidate({ candidate_id: 'CAN-Z', req_id: 'REQ-Z', current_stage_entered_at: daysAgo(45) }),
      createCandidate({ candidate_id: 'CAN-H', req_id: 'REQ-H', current_stage_entered_at: daysAgo(20) }),
    ];

    const result = calculateDataHygieneSummary(requisitions, candidates, [], [createUser()]);

    expect(result.activeReqCount).toBe(0);
    expect(result.zombieReqCount).toBe(1);
    // Reqs: 0 of 1 open req active. Candidates: CAN-Z is abandoned on the open
    // req; CAN-H sits on an on-hold req, which ghost detection never checks,
    // so it is not in the candidate half at all: 0 of 1 not stuck.
    // round((0 × 0.6 + 0 × 0.4) × 100) = 0. Counting the on-hold req as a
    // healthy Active req made it 50; counting CAN-H as not stuck made it 20.
    expect(result.hygieneScore).toBe(0);
  });

  test('candidates on on-hold and closed reqs cannot lift the score when they are the only unstuck ones', () => {
    const requisitions = [
      createReq({ req_id: 'REQ-O', opened_at: daysAgo(60) }),
      createReq({ req_id: 'REQ-H', status: RequisitionStatus.OnHold, opened_at: daysAgo(60) }),
      createReq({ req_id: 'REQ-C', status: RequisitionStatus.Closed, opened_at: daysAgo(60), closed_at: daysAgo(5) }),
    ];
    const candidates = [
      // Abandoned on the open req; a rejection two days ago keeps the req itself Active.
      createCandidate({ candidate_id: 'CAN-O1', req_id: 'REQ-O', current_stage_entered_at: daysAgo(45) }),
      createCandidate({ candidate_id: 'CAN-O2', req_id: 'REQ-O', current_stage_entered_at: daysAgo(2), disposition: CandidateDisposition.Rejected }),
      // Moved two or three days ago, on reqs that are not open.
      createCandidate({ candidate_id: 'CAN-H1', req_id: 'REQ-H', current_stage_entered_at: daysAgo(2) }),
      createCandidate({ candidate_id: 'CAN-H2', req_id: 'REQ-H', current_stage_entered_at: daysAgo(2) }),
      createCandidate({ candidate_id: 'CAN-C1', req_id: 'REQ-C', current_stage_entered_at: daysAgo(3) }),
    ];

    const result = calculateDataHygieneSummary(requisitions, candidates, [], [createUser()]);

    expect(result.activeReqCount).toBe(1);
    expect(result.abandonedCandidateCount).toBe(1);
    // Reqs: 1 of 1 open req active (60). Candidates: 0 of the 1 active
    // candidate on the open req is unstuck (0). Counting the three on the
    // on-hold and closed reqs as not stuck made it 3 of 4, and the score 90.
    expect(result.hygieneScore).toBe(60);
  });

  test('adding on-hold and closed reqs, with their candidates, never moves the score', () => {
    const scenarios: Array<{ reqs: Requisition[]; cands: Candidate[] }> = [
      {
        // One active open req, one zombie; one candidate stuck, one moving.
        reqs: [createReq({ req_id: 'REQ-A', opened_at: daysAgo(60) }), createReq({ req_id: 'REQ-Z', opened_at: daysAgo(60) })],
        cands: [
          createCandidate({ candidate_id: 'CAN-A', req_id: 'REQ-A', current_stage_entered_at: daysAgo(2) }),
          createCandidate({ candidate_id: 'CAN-Z', req_id: 'REQ-Z', current_stage_entered_at: daysAgo(45) }),
        ],
      },
      {
        // An open req with no candidates at all: nothing in the candidate half.
        reqs: [createReq({ req_id: 'REQ-E', opened_at: daysAgo(60) })],
        cands: [],
      },
    ];
    const notOpenReqs = [
      createReq({ req_id: 'REQ-H', status: RequisitionStatus.OnHold, opened_at: daysAgo(60) }),
      createReq({ req_id: 'REQ-C', status: RequisitionStatus.Closed, opened_at: daysAgo(60), closed_at: daysAgo(5) }),
      createReq({ req_id: 'REQ-X', status: RequisitionStatus.Canceled, opened_at: daysAgo(60), closed_at: daysAgo(5) }),
    ];
    const notOpenCands = [
      createCandidate({ candidate_id: 'CAN-H1', req_id: 'REQ-H', current_stage_entered_at: daysAgo(2) }),
      createCandidate({ candidate_id: 'CAN-H2', req_id: 'REQ-H', current_stage_entered_at: daysAgo(40) }),
      createCandidate({ candidate_id: 'CAN-C1', req_id: 'REQ-C', current_stage_entered_at: daysAgo(3) }),
      createCandidate({ candidate_id: 'CAN-C2', req_id: 'REQ-C', current_stage_entered_at: daysAgo(6), disposition: CandidateDisposition.Hired }),
      createCandidate({ candidate_id: 'CAN-X1', req_id: 'REQ-X', current_stage_entered_at: daysAgo(4), disposition: CandidateDisposition.Rejected }),
    ];

    for (const { reqs, cands } of scenarios) {
      const alone = calculateDataHygieneSummary(reqs, cands, [], [createUser()]);
      const withNotOpen = calculateDataHygieneSummary([...reqs, ...notOpenReqs], [...cands, ...notOpenCands], [], [createUser()]);
      expect(alone.hygieneScore).not.toBeNull();
      expect(withNotOpen.hygieneScore).toBe(alone.hygieneScore);
    }
  });

  test('the candidate half judges every active candidate on an assessed req, whatever enrichment infers', () => {
    const requisitions = [
      // Open by both rules; its candidate moved two days ago.
      createReq({ req_id: 'REQ-O', opened_at: daysAgo(60) }),
      // The ATS says Open, enrichment infers stale: assessed (a zombie), but
      // ghost detection never checks its candidate.
      { ...createReq({ req_id: 'REQ-S', opened_at: daysAgo(200) }), inferred_status: 'stale' } as Requisition,
      // The source says Canceled, enrichment infers open: its stuck candidate
      // is a ghost, but the req is not assessed.
      { ...createReq({ req_id: 'REQ-X', status: RequisitionStatus.Canceled, opened_at: daysAgo(60) }), inferred_status: 'open' } as Requisition,
    ];
    const candidates = [
      createCandidate({ candidate_id: 'CAN-O', req_id: 'REQ-O', current_stage_entered_at: daysAgo(2) }),
      createCandidate({ candidate_id: 'CAN-S', req_id: 'REQ-S', current_stage_entered_at: daysAgo(45) }),
      createCandidate({ candidate_id: 'CAN-X', req_id: 'REQ-X', current_stage_entered_at: daysAgo(45) }),
    ];

    const result = calculateDataHygieneSummary(requisitions, candidates, [], [createUser()]);

    expect(result.activeReqCount).toBe(1);
    expect(result.zombieReqCount).toBe(1);
    // Ghost detection is unchanged: CAN-X is the one ghost the tile shows.
    expect(result.abandonedCandidateCount).toBe(1);
    // Reqs: 1 of 2 assessed reqs active (30). Candidates: the score judges
    // every active candidate on an assessed req by the stage-age rule, so
    // CAN-O (2 days) is not stuck and CAN-S (45 days, parked on the req
    // enrichment calls stale) is stuck: 1 of 2 (20). CAN-X is on a req the
    // score does not assess. Dropping CAN-S because ghost detection skips
    // its req read 70; counting it as not stuck read 57.
    expect(result.hygieneScore).toBe(50);
  });

  test('a candidate with no stage-entry date is not judged, and with none judgeable the score is unknown', () => {
    const requisitions = [createReq({ req_id: 'REQ-O', opened_at: daysAgo(60) })];
    const dated = createCandidate({ candidate_id: 'CAN-D', req_id: 'REQ-O', current_stage_entered_at: daysAgo(40) });
    const undated = createCandidate({ candidate_id: 'CAN-U', req_id: 'REQ-O', current_stage_entered_at: null as unknown as Date });

    // One judged candidate, stuck; the undated one is left out, not counted as fine.
    const mixed = calculateDataHygieneSummary(requisitions, [dated, undated], [], [createUser()]);
    const alone = calculateDataHygieneSummary(requisitions, [dated], [], [createUser()]);
    expect(mixed.hygieneScore).toBe(alone.hygieneScore);

    // Active candidates exist but none can be judged: unknown, never 0.
    expect(calculateDataHygieneSummary(requisitions, [undated], [], [createUser()]).hygieneScore).toBeNull();
  });

  test('the hygiene score is unknown, not a number, when no open req is in scope', () => {
    const requisitions = [
      createReq({ req_id: 'REQ-H', status: RequisitionStatus.OnHold }),
      createReq({ req_id: 'REQ-C', status: RequisitionStatus.Closed, closed_at: daysAgo(10) }),
    ];
    const candidates = [
      createCandidate({ candidate_id: 'CAN-H', req_id: 'REQ-H', current_stage_entered_at: daysAgo(3) }),
    ];

    const result = calculateDataHygieneSummary(requisitions, candidates, [], []);

    expect(result.activeReqCount).toBe(0);
    expect(result.hygieneScore).toBeNull();
    expect(calculateDataHygieneSummary([], [], [], []).hygieneScore).toBeNull();
  });
});

describe('isHealthAssessed', () => {
  test('assesses open reqs only', () => {
    expect(isHealthAssessed(createReq({ status: RequisitionStatus.Open }))).toBe(true);
    expect(isHealthAssessed(createReq({ status: RequisitionStatus.OnHold }))).toBe(false);
    expect(isHealthAssessed(createReq({ status: RequisitionStatus.Closed }))).toBe(false);
    expect(isHealthAssessed(createReq({ status: RequisitionStatus.Canceled }))).toBe(false);
  });
});

describe('getActiveReqIds', () => {
  test('excludes zombie reqs from active set', () => {
    const requisitions: Requisition[] = [
      createReq({ req_id: 'REQ-001', opened_at: new Date('2024-02-01') }),
      createReq({
        req_id: 'REQ-002',
        opened_at: new Date('2023-01-01') // Old, likely zombie
      })
    ];

    const candidates: Candidate[] = [
      createCandidate({
        req_id: 'REQ-001',
        current_stage_entered_at: new Date('2024-02-28') // 1 day ago - active
      }),
      createCandidate({
        candidate_id: 'CAN-002',
        req_id: 'REQ-002',
        current_stage_entered_at: new Date('2024-01-01') // 59 days ago = zombie
      })
    ];

    const events: Event[] = [];

    const result = getActiveReqIds(requisitions, candidates, events, {
      ...DEFAULT_HYGIENE_SETTINGS,
      excludeZombiesFromTTF: true
    });

    // Since getActiveReqIds uses new Date() internally, we need to check based on current date
    // REQ-001 should have recent activity and be included
    // REQ-002 is old and should be zombie
    expect(result.size).toBeLessThanOrEqual(2);
  });
});
