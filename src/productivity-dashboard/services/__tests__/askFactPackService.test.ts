// Unit tests for Ask Fact Pack Service
// Tests Fact Pack building, anonymization, and KPI calculations

import {
  buildFactPack,
  buildSimpleFactPack,
  buildAskEvidenceLedger,
  buildAnonymizationMaps,
  redactReqTitle,
  resolveKeyPath,
  checkFactPackForPII,
} from '../askFactPackService';
import {
  Requisition,
  Candidate,
  User,
  RequisitionStatus,
  CandidateDisposition,
  CanonicalStage,
  Function,
  LocationType,
  LocationRegion,
  HeadcountType,
  UserRole,
} from '../../types/entities';
import { AskFactPack } from '../../types/askTypes';
import { topActionsHandler } from '../askIntentService';
import { calculateOutcomeMetrics } from '../metricsEngine';
import { buildOutreachSummary } from '../outreachService';
import type { OutreachSnapshot } from '../../types/outreach';
import type { SourcingActivityRow } from '../juiceboxIntegrationService';
import { subDays } from 'date-fns';
import { lastDaysRange } from '../../../shared/presetRange';

// ─────────────────────────────────────────────────────────────
// Test Fixtures
// ─────────────────────────────────────────────────────────────

function createRequisition(overrides: Partial<Requisition> = {}): Requisition {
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
    req_id: 'REQ-001',
    name: 'Test Candidate',
    email: 'test@example.com',
    phone: null,
    source: 'LinkedIn',
    applied_at: new Date('2024-01-15'),
    hired_at: null,
    current_stage: CanonicalStage.SCREEN,
    current_stage_entered_at: new Date('2024-01-16'),
    disposition: CandidateDisposition.Active,
    recruiter_id: 'REC-001',
    first_contacted_at: null,
    offer_extended_at: null,
    offer_accepted_at: null,
    offer_declined_at: null,
    rejected_at: null,
    withdrawn_at: null,
    ...overrides,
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
    ...overrides,
  };
}

// ─────────────────────────────────────────────────────────────
// Anonymization Tests
// ─────────────────────────────────────────────────────────────

describe('buildAnonymizationMaps', () => {
  it('should create sequential recruiter labels', () => {
    const users = [
      createUser({ user_id: 'REC-001', name: 'Alice' }),
      createUser({ user_id: 'REC-002', name: 'Bob' }),
    ];
    const reqs: Requisition[] = [];

    const maps = buildAnonymizationMaps(users, reqs);

    expect(maps.recruiters.get('REC-001')).toBe('Recruiter 1');
    expect(maps.recruiters.get('REC-002')).toBe('Recruiter 2');
  });

  it('should create sequential manager labels from requisitions', () => {
    const users: User[] = [];
    const reqs = [
      createRequisition({ req_id: 'REQ-001', hiring_manager_id: 'HM-001' }),
      createRequisition({ req_id: 'REQ-002', hiring_manager_id: 'HM-002' }),
      createRequisition({ req_id: 'REQ-003', hiring_manager_id: 'HM-001' }), // Duplicate
    ];

    const maps = buildAnonymizationMaps(users, reqs);

    expect(maps.hms.get('HM-001')).toBe('Manager 1');
    expect(maps.hms.get('HM-002')).toBe('Manager 2');
  });

  it('should build reverse mapping', () => {
    const users = [createUser({ user_id: 'REC-001' })];
    const reqs = [createRequisition({ hiring_manager_id: 'HM-001' })];

    const maps = buildAnonymizationMaps(users, reqs);

    expect(maps.reverse.get('Recruiter 1')).toBe('REC-001');
    expect(maps.reverse.get('Manager 1')).toBe('HM-001');
  });

  it('should produce deterministic output regardless of input order', () => {
    const users = [
      createUser({ user_id: 'REC-002' }),
      createUser({ user_id: 'REC-001' }),
    ];
    const reqs: Requisition[] = [];

    const maps = buildAnonymizationMaps(users, reqs);

    // Should sort by ID, so REC-001 gets Recruiter 1
    expect(maps.recruiters.get('REC-001')).toBe('Recruiter 1');
    expect(maps.recruiters.get('REC-002')).toBe('Recruiter 2');
  });
});

describe('redactReqTitle', () => {
  it('should remove possessive names', () => {
    expect(redactReqTitle("John's Team Lead")).toBe('Team Lead');
    expect(redactReqTitle("Sarah's Assistant")).toBe('Assistant');
  });

  it('should remove "for [Name]" patterns', () => {
    expect(redactReqTitle('Engineer for John')).toBe('Engineer');
    expect(redactReqTitle('PM for Sarah')).toBe('PM');
  });

  it('should handle team name patterns', () => {
    expect(redactReqTitle("Nils's Team Engineer")).toBe('Team Engineer');
  });

  it('should clean up extra whitespace', () => {
    expect(redactReqTitle('Senior   Engineer')).toBe('Senior Engineer');
    expect(redactReqTitle('  Lead  ')).toBe('Lead');
  });

  it('should handle empty and null-like inputs', () => {
    expect(redactReqTitle('')).toBe('');
    expect(redactReqTitle('   ')).toBe('');
  });

  it('should preserve normal titles', () => {
    expect(redactReqTitle('Software Engineer')).toBe('Software Engineer');
    expect(redactReqTitle('Product Manager')).toBe('Product Manager');
  });
});

// ─────────────────────────────────────────────────────────────
// Fact Pack Building Tests
// ─────────────────────────────────────────────────────────────

describe('buildSimpleFactPack', () => {
  it('should build a valid Fact Pack from minimal data', () => {
    const factPack = buildSimpleFactPack({
      requisitions: [],
      candidates: [],
      events: [],
      users: [],
      aiEnabled: false,
      dataHealthScore: 100,
    });

    expect(factPack).toBeDefined();
    expect(factPack.meta).toBeDefined();
    expect(factPack.control_tower).toBeDefined();
    expect(factPack.explain).toBeDefined();
    expect(factPack.actions).toBeDefined();
    expect(factPack.risks).toBeDefined();
    expect(factPack.forecast).toBeDefined();
    expect(factPack.velocity).toBeDefined();
    expect(factPack.sources).toBeDefined();
    expect(factPack.capacity).toBeDefined();
    expect(factPack.glossary).toBeDefined();
  });

  it('writes the data window as the local calendar days of the date range, in ISO shape', () => {
    // An end of day late in the evening is still that day locally; reading it
    // in UTC moved it to the next day in negative-offset time zones.
    const factPack = buildSimpleFactPack({
      requisitions: [],
      candidates: [],
      events: [],
      users: [],
      aiEnabled: false,
      dataHealthScore: 100,
      filters: { dateRange: { startDate: new Date(2026, 6, 4, 0, 0, 0), endDate: new Date(2026, 9, 2, 23, 59, 59, 999) } },
    });
    expect(factPack.meta.data_window.start_date).toBe('2026-07-04');
    expect(factPack.meta.data_window.end_date).toBe('2026-10-02');
  });

  it('should correctly populate sample sizes', () => {
    const factPack = buildSimpleFactPack({
      requisitions: [createRequisition(), createRequisition({ req_id: 'REQ-002' })],
      candidates: [
        createCandidate(),
        createCandidate({ candidate_id: 'CAN-002' }),
        createCandidate({ candidate_id: 'CAN-003', disposition: CandidateDisposition.Hired, hired_at: new Date() }),
      ],
      events: [
        { req_id: 'REQ-001', candidate_id: 'CAN-001', event_at: new Date() },
        { req_id: 'REQ-001', candidate_id: 'CAN-002', event_at: new Date() },
        { req_id: 'REQ-002', candidate_id: null, event_at: new Date() },
      ] as any[],
      users: [createUser()],
      aiEnabled: true,
      dataHealthScore: 85,
    });

    expect(factPack.meta.sample_sizes.total_reqs).toBe(2);
    expect(factPack.meta.sample_sizes.total_candidates).toBe(3);
    expect(factPack.meta.sample_sizes.total_hires).toBe(1);
    expect(factPack.meta.sample_sizes.total_events).toBe(3);
  });

  it('should calculate stalled reqs correctly', () => {
    const now = new Date();
    const fifteenDaysAgo = new Date(now.getTime() - 15 * 24 * 60 * 60 * 1000);
    const thirtyDaysAgo = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);

    const factPack = buildSimpleFactPack({
      requisitions: [
        createRequisition({ req_id: 'REQ-001', status: RequisitionStatus.Open, opened_at: thirtyDaysAgo }),
        createRequisition({ req_id: 'REQ-002', status: RequisitionStatus.Open, opened_at: thirtyDaysAgo }),
      ],
      candidates: [
        createCandidate({ req_id: 'REQ-001', current_stage_entered_at: fifteenDaysAgo }),
        createCandidate({ req_id: 'REQ-002', current_stage_entered_at: now }),
      ],
      events: [],
      users: [],
      aiEnabled: false,
      dataHealthScore: 80,
    });

    // REQ-001 should be stalled (15 days), REQ-002 should be active (0 days)
    expect(factPack.control_tower.kpis.stalled_reqs.value).toBe(1);
  });

  it('should set capability flags correctly', () => {
    const factPack = buildSimpleFactPack({
      requisitions: [createRequisition()],
      candidates: [createCandidate({ source: 'Referral' })],
      events: [{ req_id: 'REQ-001', candidate_id: 'CAN-001', from_stage: 'APPLIED', to_stage: 'SCREEN', event_at: new Date() }] as any[],
      users: [],
      aiEnabled: true,
      dataHealthScore: 90,
    });

    expect(factPack.meta.capability_flags.ai_enabled).toBe(true);
    expect(factPack.meta.capability_flags.has_source_data).toBe(true);
    expect(factPack.meta.capability_flags.has_stage_timing).toBe(true);
  });

  it('should include glossary definitions', () => {
    const factPack = buildSimpleFactPack({
      requisitions: [],
      candidates: [],
      events: [],
      users: [],
      aiEnabled: false,
      dataHealthScore: 100,
    });

    expect(factPack.glossary.length).toBeGreaterThan(0);
    expect(factPack.glossary.some(g => g.term === 'TTF')).toBe(true);
    expect(factPack.glossary.some(g => g.term === 'HM Latency')).toBe(true);
  });

  it('should build source data from candidates', () => {
    const factPack = buildSimpleFactPack({
      requisitions: [createRequisition()],
      candidates: [
        createCandidate({ source: 'LinkedIn' }),
        createCandidate({ candidate_id: 'CAN-002', source: 'LinkedIn' }),
        createCandidate({ candidate_id: 'CAN-003', source: 'Referral' }),
        createCandidate({
          candidate_id: 'CAN-004',
          source: 'LinkedIn',
          disposition: CandidateDisposition.Hired,
          hired_at: new Date(),
        }),
      ],
      events: [],
      users: [],
      aiEnabled: false,
      dataHealthScore: 100,
    });

    expect(factPack.sources.total_sources).toBe(2);
    expect(factPack.sources.top_by_volume.length).toBeGreaterThan(0);
    expect(factPack.sources.top_by_volume[0].source_name).toBe('LinkedIn');
    expect(factPack.sources.top_by_volume[0].candidate_count).toBe(3);
  });

  it('counts only the candidates who entered the pipeline inside the pack\'s date range', () => {
    const factPack = buildSimpleFactPack({
      requisitions: [createRequisition()],
      candidates: [
        // Entered in range by application date.
        createCandidate({ candidate_id: 'IN-1', source: 'LinkedIn', applied_at: new Date('2024-03-05') }),
        // Hired in range, but entered long before it: not in the sample.
        createCandidate({
          candidate_id: 'OLD-HIRE', source: 'LinkedIn', applied_at: new Date('2023-06-01'),
          disposition: CandidateDisposition.Hired, hired_at: new Date('2024-03-10'),
        }),
        // No application date: the earliest stage date decides.
        createCandidate({
          candidate_id: 'IN-2', source: 'Referral', applied_at: null,
          stage_timestamps: { screen_at: new Date('2024-03-12') },
          disposition: CandidateDisposition.Hired, hired_at: new Date('2024-04-20'),
        }),
        // No date at all: cannot be placed, so not counted.
        createCandidate({ candidate_id: 'NO-DATE', source: 'Referral', applied_at: null, current_stage_entered_at: null }),
        // Entered in range and hired, but not a recruited hire (an acquisition):
        // counted as a candidate, not a hire, as on the Source Mix tab.
        createCandidate({
          candidate_id: 'ACQ', source: 'Referral', applied_at: new Date('2024-03-20'),
          disposition: CandidateDisposition.Hired, hired_at: new Date('2024-03-25'), is_recruited_hire: false,
        }),
      ],
      events: [],
      users: [],
      aiEnabled: false,
      dataHealthScore: 100,
      filters: { dateRange: { startDate: new Date('2024-03-01'), endDate: new Date('2024-03-31') } },
    });

    const bySource = new Map(factPack.sources.top_by_volume.map(s => [s.source_name, s]));
    expect(bySource.get('LinkedIn')?.candidate_count).toBe(1);
    expect(bySource.get('LinkedIn')?.hire_count).toBe(0);
    expect(bySource.get('Referral')?.candidate_count).toBe(2);
    expect(bySource.get('Referral')?.hire_count).toBe(1);
    expect(factPack.glossary.some(g => g.term === 'Source Conversion' && /date range/.test(g.definition))).toBe(true);
  });

  it('should build capacity data from users and requisitions', () => {
    const factPack = buildSimpleFactPack({
      requisitions: [
        createRequisition({ req_id: 'REQ-001', recruiter_id: 'REC-001' }),
        createRequisition({ req_id: 'REQ-002', recruiter_id: 'REC-001' }),
        createRequisition({ req_id: 'REQ-003', recruiter_id: 'REC-002' }),
      ],
      candidates: [],
      events: [],
      users: [
        createUser({ user_id: 'REC-001' }),
        createUser({ user_id: 'REC-002' }),
      ],
      aiEnabled: false,
      dataHealthScore: 100,
    });

    expect(factPack.capacity.total_recruiters).toBe(2);
    expect(factPack.capacity.avg_req_load).toBe(1.5); // 3 reqs / 2 recruiters
  });
});

// ─────────────────────────────────────────────────────────────
// Key Path Resolution Tests
// ─────────────────────────────────────────────────────────────

describe('resolveKeyPath', () => {
  const testObj = {
    control_tower: {
      kpis: {
        median_ttf: { value: 42, unit: 'days' },
        stalled_reqs: { value: 5 },
      },
    },
    risks: {
      top_risks: [
        { risk_id: 'r1', req_title: 'Risk 1' },
        { risk_id: 'r2', req_title: 'Risk 2' },
      ],
    },
    actions: {
      top_p0: [
        { action_id: 'a1', title: 'Action 1' },
      ],
    },
  };

  it('should resolve simple paths', () => {
    expect(resolveKeyPath(testObj, 'control_tower.kpis.median_ttf.value')).toBe(42);
    expect(resolveKeyPath(testObj, 'control_tower.kpis.stalled_reqs.value')).toBe(5);
  });

  it('should resolve nested object paths', () => {
    expect(resolveKeyPath(testObj, 'control_tower.kpis.median_ttf')).toEqual({ value: 42, unit: 'days' });
  });

  it('should resolve array indices', () => {
    expect(resolveKeyPath(testObj, 'risks.top_risks[0].req_title')).toBe('Risk 1');
    expect(resolveKeyPath(testObj, 'risks.top_risks[1].req_title')).toBe('Risk 2');
    expect(resolveKeyPath(testObj, 'actions.top_p0[0].title')).toBe('Action 1');
  });

  it('should return undefined for invalid paths', () => {
    expect(resolveKeyPath(testObj, 'invalid.path')).toBeUndefined();
    expect(resolveKeyPath(testObj, 'control_tower.kpis.invalid')).toBeUndefined();
    expect(resolveKeyPath(testObj, 'risks.top_risks[99]')).toBeUndefined();
  });

  it('should handle null-like values', () => {
    expect(resolveKeyPath(null, 'any.path')).toBeUndefined();
    expect(resolveKeyPath(undefined, 'any.path')).toBeUndefined();
  });
});

// ─────────────────────────────────────────────────────────────
// PII Check Tests
// ─────────────────────────────────────────────────────────────

describe('checkFactPackForPII', () => {
  it('should detect email addresses', () => {
    const factPack = {
      meta: { org_name: 'test@company.com' },
    } as unknown as AskFactPack;

    const violations = checkFactPackForPII(factPack);
    expect(violations.length).toBeGreaterThan(0);
    expect(violations[0]).toContain('email');
  });

  it('should detect phone numbers', () => {
    const factPack = {
      meta: { org_name: '555-123-4567' },
    } as unknown as AskFactPack;

    const violations = checkFactPackForPII(factPack);
    expect(violations.length).toBeGreaterThan(0);
    expect(violations[0]).toContain('phone');
  });

  it('should detect non-anonymized owner labels', () => {
    const factPack = {
      actions: {
        top_p0: [{ owner_label: 'John Smith' }],
      },
    } as unknown as AskFactPack;

    const violations = checkFactPackForPII(factPack);
    expect(violations.length).toBeGreaterThan(0);
    expect(violations[0]).toContain('non-anonymized');
  });

  it('should accept properly anonymized data', () => {
    const factPack = {
      meta: { org_name: 'Organization' },
      actions: {
        top_p0: [{ owner_label: 'Recruiter 1' }],
        top_p1: [{ owner_label: 'Manager 2' }],
      },
    } as unknown as AskFactPack;

    const violations = checkFactPackForPII(factPack);
    expect(violations.length).toBe(0);
  });
});

// ─────────────────────────────────────────────────────────────
// Recruiter Performance Tests
// ─────────────────────────────────────────────────────────────

describe('Recruiter Performance Data', () => {
  it('should mark as available when recruiters exist', () => {
    const factPack = buildSimpleFactPack({
      requisitions: [
        createRequisition({ req_id: 'REQ-001', recruiter_id: 'REC-001', status: RequisitionStatus.Open }),
        createRequisition({ req_id: 'REQ-002', recruiter_id: 'REC-001', status: RequisitionStatus.Open }),
        createRequisition({ req_id: 'REQ-003', recruiter_id: 'REC-002', status: RequisitionStatus.Open }),
      ],
      candidates: [
        createCandidate({ candidate_id: 'CAN-001', req_id: 'REQ-001', recruiter_id: 'REC-001', disposition: CandidateDisposition.Hired, hired_at: new Date() }),
        createCandidate({ candidate_id: 'CAN-002', req_id: 'REQ-002', recruiter_id: 'REC-001', disposition: CandidateDisposition.Active }),
        createCandidate({ candidate_id: 'CAN-003', req_id: 'REQ-003', recruiter_id: 'REC-002', disposition: CandidateDisposition.Active }),
      ],
      events: [],
      users: [
        createUser({ user_id: 'REC-001', name: 'Alice Recruiter' }),
        createUser({ user_id: 'REC-002', name: 'Bob Recruiter' }),
      ],
      aiEnabled: false,
      dataHealthScore: 100,
    });

    expect(factPack.recruiter_performance.available).toBe(true);
    expect(factPack.recruiter_performance.unavailable_reason).toBeUndefined();
    expect(factPack.recruiter_performance.total_recruiters).toBe(2);
  });

  it('should mark as unavailable when no recruiters exist', () => {
    const factPack = buildSimpleFactPack({
      requisitions: [],
      candidates: [],
      events: [],
      users: [],
      aiEnabled: false,
      dataHealthScore: 100,
    });

    expect(factPack.recruiter_performance.available).toBe(false);
    expect(factPack.recruiter_performance.unavailable_reason).toBeDefined();
    expect(factPack.recruiter_performance.total_recruiters).toBe(0);
  });

  it('should include anonymized_id for each recruiter', () => {
    const factPack = buildSimpleFactPack({
      requisitions: [
        createRequisition({ req_id: 'REQ-001', recruiter_id: 'REC-001', status: RequisitionStatus.Open }),
      ],
      candidates: [
        createCandidate({ candidate_id: 'CAN-001', req_id: 'REQ-001', recruiter_id: 'REC-001', disposition: CandidateDisposition.Hired, hired_at: new Date() }),
      ],
      events: [],
      users: [
        createUser({ user_id: 'REC-001', name: 'Alice Recruiter' }),
      ],
      aiEnabled: false,
      dataHealthScore: 100,
    });

    expect(factPack.recruiter_performance.available).toBe(true);
    expect(factPack.recruiter_performance.top_by_hires.length).toBeGreaterThan(0);
    expect(factPack.recruiter_performance.top_by_hires[0].anonymized_id).toBeDefined();
    expect(factPack.recruiter_performance.top_by_hires[0].anonymized_id).toMatch(/^anon_/);
  });

  it('should calculate productivity score', () => {
    const factPack = buildSimpleFactPack({
      requisitions: [
        createRequisition({ req_id: 'REQ-001', recruiter_id: 'REC-001', status: RequisitionStatus.Open }),
      ],
      candidates: [
        createCandidate({
          candidate_id: 'CAN-001',
          req_id: 'REQ-001',
          recruiter_id: 'REC-001',
          disposition: CandidateDisposition.Hired,
          hired_at: new Date(),
        }),
      ],
      events: [],
      users: [
        createUser({ user_id: 'REC-001', name: 'Alice Recruiter' }),
      ],
      aiEnabled: false,
      dataHealthScore: 100,
    });

    expect(factPack.recruiter_performance.top_by_productivity.length).toBeGreaterThan(0);
    expect(factPack.recruiter_performance.top_by_productivity[0].productivity_score).not.toBeNull();
  });

  it('should fallback to recruiter_ids from requisitions when no users exist', () => {
    const factPack = buildSimpleFactPack({
      requisitions: [
        createRequisition({ req_id: 'REQ-001', recruiter_id: 'REC-001', status: RequisitionStatus.Open }),
        createRequisition({ req_id: 'REQ-002', recruiter_id: 'REC-002', status: RequisitionStatus.Open }),
      ],
      candidates: [
        createCandidate({ candidate_id: 'CAN-001', req_id: 'REQ-001', recruiter_id: 'REC-001', disposition: CandidateDisposition.Active }),
      ],
      events: [],
      users: [], // No users - should fallback to requisition recruiter_ids
      aiEnabled: false,
      dataHealthScore: 100,
    });

    expect(factPack.recruiter_performance.available).toBe(true);
    expect(factPack.recruiter_performance.total_recruiters).toBeGreaterThan(0);
  });

  it('should set confidence based on sample size', () => {
    const factPack = buildSimpleFactPack({
      requisitions: [
        createRequisition({ req_id: 'REQ-001', recruiter_id: 'REC-001', status: RequisitionStatus.Open }),
      ],
      candidates: [],
      events: [],
      users: [
        createUser({ user_id: 'REC-001', name: 'Alice Recruiter' }),
      ],
      aiEnabled: false,
      dataHealthScore: 100,
    });

    expect(['high', 'medium', 'low']).toContain(factPack.recruiter_performance.confidence);
  });
});

// ─────────────────────────────────────────────────────────────
// KPI Calculation Tests
// ─────────────────────────────────────────────────────────────

describe('KPI Calculations', () => {
  it('should calculate median TTF correctly', () => {
    const candidates = [
      createCandidate({
        candidate_id: 'CAN-001',
        disposition: CandidateDisposition.Hired,
        hired_at: new Date('2024-02-15'),
      }),
      createCandidate({
        candidate_id: 'CAN-002',
        disposition: CandidateDisposition.Hired,
        hired_at: new Date('2024-03-01'),
      }),
      createCandidate({
        candidate_id: 'CAN-003',
        disposition: CandidateDisposition.Hired,
        hired_at: new Date('2024-02-20'),
      }),
    ];

    const requisitions = [
      createRequisition({ req_id: 'REQ-001', opened_at: new Date('2024-01-01') }),
    ];

    const factPack = buildSimpleFactPack({
      requisitions,
      candidates,
      events: [],
      users: [],
      aiEnabled: false,
      dataHealthScore: 100,
    });

    // TTFs: 45, 59, 50 days -> median = 50
    expect(factPack.control_tower.kpis.median_ttf.value).toBe(50);
    expect(factPack.control_tower.kpis.median_ttf.n).toBe(3);
  });

  it('should handle empty TTF data', () => {
    const factPack = buildSimpleFactPack({
      requisitions: [createRequisition()],
      candidates: [createCandidate({ disposition: CandidateDisposition.Active })],
      events: [],
      users: [],
      aiEnabled: false,
      dataHealthScore: 100,
    });

    expect(factPack.control_tower.kpis.median_ttf.value).toBeNull();
    expect(factPack.control_tower.kpis.median_ttf.n).toBe(0);
  });

  it('should calculate accept rate from the offer cohort, not from hires', () => {
    const now = new Date();
    const candidates = [
      createCandidate({ candidate_id: 'CAN-001', offer_extended_at: now, offer_accepted_at: now, disposition: CandidateDisposition.Hired, hired_at: now }),
      createCandidate({ candidate_id: 'CAN-002', offer_extended_at: now, offer_accepted_at: now, disposition: CandidateDisposition.Hired, hired_at: now }),
      createCandidate({ candidate_id: 'CAN-003', offer_extended_at: now, offer_accepted_at: now, disposition: CandidateDisposition.Hired, hired_at: now }),
      createCandidate({ candidate_id: 'CAN-004', offer_extended_at: now, offer_declined_at: now }),
    ];

    const factPack = buildSimpleFactPack({
      requisitions: [createRequisition()],
      candidates,
      events: [],
      users: [],
      aiEnabled: false,
      dataHealthScore: 100,
    });

    // 3 accepted / (3 accepted + 1 declined) = 75%
    expect(factPack.control_tower.kpis.accept_rate.value).toBe(75);
    expect(factPack.control_tower.kpis.accept_rate.n).toBe(4);
    expect(factPack.control_tower.kpis.accept_rate.pending).toBe(0);
  });

  it('should return null accept rate when no offer was extended in the window', () => {
    const factPack = buildSimpleFactPack({
      requisitions: [createRequisition()],
      candidates: [
        createCandidate({ candidate_id: 'CAN-001', disposition: CandidateDisposition.Hired, hired_at: new Date() }),
      ],
      events: [],
      users: [],
      aiEnabled: false,
      dataHealthScore: 100,
    });

    // A hire is not evidence of an offer decision: null, never 100%.
    expect(factPack.control_tower.kpis.accept_rate.value).toBeNull();
    expect(factPack.control_tower.kpis.accept_rate.n).toBe(0);
  });

  it('should set KPI status based on thresholds', () => {
    const factPack = buildSimpleFactPack({
      requisitions: [],
      candidates: [],
      events: [],
      users: [],
      aiEnabled: false,
      dataHealthScore: 100,
    });

    // With no data, stalled_reqs should be 0 (green)
    expect(factPack.control_tower.kpis.stalled_reqs.status).toBe('green');
  });
});

// ─────────────────────────────────────────────────────────────
// Hiring Manager Ownership Tests
// ─────────────────────────────────────────────────────────────

describe('Hiring Manager Ownership Data', () => {
  it('should mark as available when requisitions have hiring_manager_id', () => {
    const factPack = buildSimpleFactPack({
      requisitions: [
        createRequisition({ req_id: 'REQ-001', hiring_manager_id: 'HM-001', status: RequisitionStatus.Open }),
        createRequisition({ req_id: 'REQ-002', hiring_manager_id: 'HM-001', status: RequisitionStatus.Open }),
        createRequisition({ req_id: 'REQ-003', hiring_manager_id: 'HM-002', status: RequisitionStatus.Open }),
      ],
      candidates: [],
      events: [],
      users: [],
      aiEnabled: false,
      dataHealthScore: 100,
    });

    expect(factPack.hiring_manager_ownership.available).toBe(true);
    expect(factPack.hiring_manager_ownership.total_hiring_managers).toBe(2);
    expect(factPack.hiring_manager_ownership.n).toBe(2);
  });

  it('should mark as unavailable when no hiring_manager_id in requisitions', () => {
    const factPack = buildSimpleFactPack({
      requisitions: [
        createRequisition({ req_id: 'REQ-001', hiring_manager_id: undefined, status: RequisitionStatus.Open }),
      ],
      candidates: [],
      events: [],
      users: [],
      aiEnabled: false,
      dataHealthScore: 100,
    });

    expect(factPack.hiring_manager_ownership.available).toBe(false);
    expect(factPack.hiring_manager_ownership.unavailable_reason).toBeDefined();
  });

  it('should correctly count open reqs by hiring manager', () => {
    const factPack = buildSimpleFactPack({
      requisitions: [
        createRequisition({ req_id: 'REQ-001', hiring_manager_id: 'HM-001', status: RequisitionStatus.Open }),
        createRequisition({ req_id: 'REQ-002', hiring_manager_id: 'HM-001', status: RequisitionStatus.Open }),
        createRequisition({ req_id: 'REQ-003', hiring_manager_id: 'HM-001', status: RequisitionStatus.Open }),
        createRequisition({ req_id: 'REQ-004', hiring_manager_id: 'HM-002', status: RequisitionStatus.Open }),
        createRequisition({ req_id: 'REQ-005', hiring_manager_id: 'HM-002', status: RequisitionStatus.Filled }),
      ],
      candidates: [],
      events: [],
      users: [],
      aiEnabled: false,
      dataHealthScore: 100,
    });

    expect(factPack.hiring_manager_ownership.available).toBe(true);
    // HM-001 has 3 open reqs, HM-002 has 1 open req (1 is filled)
    const hm001 = factPack.hiring_manager_ownership.open_reqs_by_hm.find(hm => hm.open_req_count === 3);
    const hm002 = factPack.hiring_manager_ownership.open_reqs_by_hm.find(hm => hm.open_req_count === 1);
    expect(hm001).toBeDefined();
    expect(hm002).toBeDefined();
    expect(hm001?.req_ids).toContain('REQ-001');
    expect(hm001?.req_ids).toContain('REQ-002');
    expect(hm001?.req_ids).toContain('REQ-003');
  });

  it('should sort HMs by open req count descending', () => {
    const factPack = buildSimpleFactPack({
      requisitions: [
        createRequisition({ req_id: 'REQ-001', hiring_manager_id: 'HM-001', status: RequisitionStatus.Open }),
        createRequisition({ req_id: 'REQ-002', hiring_manager_id: 'HM-002', status: RequisitionStatus.Open }),
        createRequisition({ req_id: 'REQ-003', hiring_manager_id: 'HM-002', status: RequisitionStatus.Open }),
        createRequisition({ req_id: 'REQ-004', hiring_manager_id: 'HM-002', status: RequisitionStatus.Open }),
        createRequisition({ req_id: 'REQ-005', hiring_manager_id: 'HM-003', status: RequisitionStatus.Open }),
        createRequisition({ req_id: 'REQ-006', hiring_manager_id: 'HM-003', status: RequisitionStatus.Open }),
      ],
      candidates: [],
      events: [],
      users: [],
      aiEnabled: false,
      dataHealthScore: 100,
    });

    const openReqsByHm = factPack.hiring_manager_ownership.open_reqs_by_hm;
    // Should be sorted: HM-002 (3), HM-003 (2), HM-001 (1)
    expect(openReqsByHm[0].open_req_count).toBe(3);
    expect(openReqsByHm[1].open_req_count).toBe(2);
    expect(openReqsByHm[2].open_req_count).toBe(1);
  });

  it('should include anonymized_id for each HM', () => {
    const factPack = buildSimpleFactPack({
      requisitions: [
        createRequisition({ req_id: 'REQ-001', hiring_manager_id: 'HM-001', status: RequisitionStatus.Open }),
      ],
      candidates: [],
      events: [],
      users: [],
      aiEnabled: false,
      dataHealthScore: 100,
    });

    expect(factPack.hiring_manager_ownership.open_reqs_by_hm.length).toBeGreaterThan(0);
    expect(factPack.hiring_manager_ownership.open_reqs_by_hm[0].anonymized_id).toBeDefined();
    expect(factPack.hiring_manager_ownership.open_reqs_by_hm[0].anonymized_id).toMatch(/^anon_/);
  });

  it('should limit req_ids to 10 per HM', () => {
    const manyReqs = Array.from({ length: 15 }, (_, i) =>
      createRequisition({ req_id: `REQ-${String(i + 1).padStart(3, '0')}`, hiring_manager_id: 'HM-001', status: RequisitionStatus.Open })
    );

    const factPack = buildSimpleFactPack({
      requisitions: manyReqs,
      candidates: [],
      events: [],
      users: [],
      aiEnabled: false,
      dataHealthScore: 100,
    });

    expect(factPack.hiring_manager_ownership.open_reqs_by_hm[0].req_ids.length).toBeLessThanOrEqual(10);
  });

  it('should set confidence based on number of HMs with open reqs', () => {
    const factPack = buildSimpleFactPack({
      requisitions: [
        createRequisition({ req_id: 'REQ-001', hiring_manager_id: 'HM-001', status: RequisitionStatus.Open }),
        createRequisition({ req_id: 'REQ-002', hiring_manager_id: 'HM-002', status: RequisitionStatus.Open }),
        createRequisition({ req_id: 'REQ-003', hiring_manager_id: 'HM-003', status: RequisitionStatus.Open }),
        createRequisition({ req_id: 'REQ-004', hiring_manager_id: 'HM-004', status: RequisitionStatus.Open }),
        createRequisition({ req_id: 'REQ-005', hiring_manager_id: 'HM-005', status: RequisitionStatus.Open }),
      ],
      candidates: [],
      events: [],
      users: [],
      aiEnabled: false,
      dataHealthScore: 100,
    });

    expect(factPack.hiring_manager_ownership.confidence).toBe('high'); // 5+ HMs
  });
});

// ─────────────────────────────────────────────────────────────
// Regression tests: the pack must agree with the dashboard
//
// Fixture shapes mirror what SQL returns, so the numbers asserted here are
// the numbers a user sees on screen.
// ─────────────────────────────────────────────────────────────

const DAY = 24 * 60 * 60 * 1000;
const daysAgo = (n: number) => new Date(Date.now() - n * DAY);

describe('offer cohort KPIs', () => {
  // Large tenant, last 90 days: synthetic offer cohort.
  function offerCohort() {
    const candidates: Candidate[] = [];
    for (let i = 0; i < 100; i++) {
      candidates.push(createCandidate({
        candidate_id: `ACC-${i}`,
        offer_extended_at: daysAgo(20),
        offer_accepted_at: daysAgo(10),
        disposition: CandidateDisposition.Hired,
        hired_at: daysAgo(5),
      }));
    }
    for (let i = 0; i < 20; i++) {
      candidates.push(createCandidate({
        candidate_id: `DEC-${i}`,
        offer_extended_at: daysAgo(20),
        offer_declined_at: daysAgo(10),
      }));
    }
    for (let i = 0; i < 10; i++) {
      candidates.push(createCandidate({
        candidate_id: `PEND-${i}`,
        offer_extended_at: daysAgo(5),
        current_stage: CanonicalStage.OFFER,
      }));
    }
    return candidates;
  }

  it('reports accepted / (accepted + declined) and carries pending alongside', () => {
    const factPack = buildSimpleFactPack({
      requisitions: [createRequisition({ opened_at: daysAgo(200) })],
      candidates: offerCohort(),
      events: [],
      users: [],
      aiEnabled: false,
      dataHealthScore: 80,
      filters: { dateRange: { startDate: daysAgo(90), endDate: new Date() } },
    });

    const accept = factPack.control_tower.kpis.accept_rate;
    expect(accept.value).toBe(83);            // 100 / 120
    expect(accept.n).toBe(120);               // resolved decisions only
    expect(accept.pending).toBe(10);          // pending offers are not decisions
  });

  it('counts offers EXTENDED in the window, not a current_stage snapshot', () => {
    const factPack = buildSimpleFactPack({
      requisitions: [createRequisition({ opened_at: daysAgo(200) })],
      candidates: [
        ...offerCohort(),
        // Sitting in the offer stage with no offer timestamp: not an offer.
        createCandidate({ candidate_id: 'STAGE-ONLY', current_stage: CanonicalStage.OFFER }),
        // Offer extended before the window: belongs to an earlier period.
        createCandidate({ candidate_id: 'OLD-OFFER', offer_extended_at: daysAgo(200) }),
      ],
      events: [],
      users: [],
      aiEnabled: false,
      dataHealthScore: 80,
      filters: { dateRange: { startDate: daysAgo(90), endDate: new Date() } },
    });

    expect(factPack.control_tower.kpis.offer_count.value).toBe(130);
    expect(factPack.meta.sample_sizes.total_offers).toBe(130);
  });

  it('never lets the numerator escape the denominator', () => {
    const factPack = buildSimpleFactPack({
      requisitions: [createRequisition({ opened_at: daysAgo(200) })],
      candidates: [
        // Accepted inside the window, but the offer went out before it.
        createCandidate({ candidate_id: 'C1', offer_extended_at: daysAgo(200), offer_accepted_at: daysAgo(5) }),
      ],
      events: [],
      users: [],
      aiEnabled: false,
      dataHealthScore: 80,
      filters: { dateRange: { startDate: daysAgo(90), endDate: new Date() } },
    });

    expect(factPack.control_tower.kpis.offer_count.value).toBe(0);
    expect(factPack.control_tower.kpis.accept_rate.value).toBeNull();
  });
});

describe('median time to fill', () => {
  // daysAgo steps 24 hours off the clock and fill times count calendar days: a noon clock keeps them equal.
  beforeEach(() => { jest.useFakeTimers('modern'); jest.setSystemTime(new Date(2026, 5, 15, 12)); });
  afterEach(() => { jest.useRealTimers(); });
  it('uses effective hires, allows a same-day fill and does not cap at a year', () => {
    const factPack = buildSimpleFactPack({
      requisitions: [
        createRequisition({ req_id: 'R1', opened_at: daysAgo(400) }),
        createRequisition({ req_id: 'R2', opened_at: daysAgo(60) }),
        createRequisition({ req_id: 'R3', opened_at: daysAgo(10) }),
      ],
      candidates: [
        // 390 days: real, and previously discarded by the < 365 cap.
        createCandidate({ candidate_id: 'H1', req_id: 'R1', is_hire: true, applied_at: daysAgo(395), hired_at: daysAgo(10) }),
        // 50 days
        createCandidate({ candidate_id: 'H2', req_id: 'R2', is_hire: true, applied_at: daysAgo(55), hired_at: daysAgo(10) }),
        // Same day: previously discarded by the ttf > 0 rule.
        createCandidate({ candidate_id: 'H3', req_id: 'R3', is_hire: true, applied_at: daysAgo(10), hired_at: daysAgo(10) }),
      ] as any,
      events: [],
      users: [],
      aiEnabled: false,
      dataHealthScore: 80,
      filters: { dateRange: { startDate: daysAgo(90), endDate: new Date() } },
    });

    const ttf = factPack.control_tower.kpis.median_ttf;
    expect(ttf.n).toBe(3);
    expect(ttf.value).toBe(50);
    expect(ttf.not_measurable).toBe(0);
    expect(ttf.started_after_applied).toBe(0);
  });

  it('measures from the opening the hire filled, not the job open date', () => {
    // The job open date ratcheted forward to 20 days ago; the opening this
    // application filled has been open for 100. Greenhouse's own Time to Fill
    // report measures from the opening, and so do we.
    const req: any = createRequisition({ req_id: 'R1', opened_at: daysAgo(20) });
    req.first_opening_opened_at = daysAgo(100);
    req.raw_data = { openings: [
      { opened_at: daysAgo(100).toISOString(), application_id: 55 },
      { opened_at: daysAgo(20).toISOString(), application_id: 56 },
    ] };

    const factPack = buildSimpleFactPack({
      requisitions: [req],
      candidates: [
        createCandidate({ candidate_id: 'gh-app-55', req_id: 'R1', is_hire: true, applied_at: daysAgo(90), hired_at: daysAgo(10) }),
      ] as any,
      events: [],
      users: [],
      aiEnabled: false,
      dataHealthScore: 80,
      filters: { dateRange: { startDate: daysAgo(90), endDate: new Date() } },
    });

    expect(factPack.control_tower.kpis.median_ttf.value).toBe(90);
    expect(factPack.control_tower.kpis.median_ttf.n).toBe(1);
  });

  it('reports a hire it cannot measure as not measurable, never as a 0-day fill', () => {
    const factPack = buildSimpleFactPack({
      requisitions: [
        createRequisition({ req_id: 'R1', opened_at: daysAgo(30) }),
        createRequisition({ req_id: 'R2', opened_at: daysAgo(5) }),
      ],
      candidates: [
        createCandidate({ candidate_id: 'H1', req_id: 'R1', is_hire: true, applied_at: daysAgo(28), hired_at: daysAgo(10) }),
        // The only open date on this req postdates both the application and
        // the hire, so it cannot be this search's start: excluded, and said so.
        createCandidate({ candidate_id: 'H2', req_id: 'R2', is_hire: true, applied_at: daysAgo(25), hired_at: daysAgo(20) }),
      ] as any,
      events: [],
      users: [],
      aiEnabled: false,
      dataHealthScore: 80,
      filters: { dateRange: { startDate: daysAgo(90), endDate: new Date() } },
    });

    expect(factPack.control_tower.kpis.median_ttf.n).toBe(1);
    expect(factPack.control_tower.kpis.median_ttf.value).toBe(20);
    expect(factPack.control_tower.kpis.median_ttf.not_measurable).toBe(1);
  });

  it('reports no median at all when no hire has a usable start', () => {
    const factPack = buildSimpleFactPack({
      requisitions: [createRequisition({ req_id: 'R1', opened_at: daysAgo(5) })],
      candidates: [
        createCandidate({ candidate_id: 'H1', req_id: 'R1', is_hire: true, applied_at: daysAgo(40), hired_at: daysAgo(10) }),
        createCandidate({ candidate_id: 'H2', req_id: 'R1', is_hire: true, applied_at: daysAgo(35), hired_at: daysAgo(12) }),
      ] as any,
      events: [],
      users: [],
      aiEnabled: false,
      dataHealthScore: 80,
      filters: { dateRange: { startDate: daysAgo(90), endDate: new Date() } },
    });

    const ttf = factPack.control_tower.kpis.median_ttf;
    expect(ttf.value).toBeNull();
    expect(ttf.value).not.toBe(0);
    expect(ttf.n).toBe(0);
    expect(ttf.not_measurable).toBe(2);
    // Time to hire needs only the candidate, so it still answers: 30 and 23.
    expect(factPack.control_tower.median_time_to_hire?.value).toBe(27);
    expect(factPack.control_tower.median_time_to_hire?.n).toBe(2);
  });

  it('agrees with the Command Center on the same hires', () => {
    const requisitions = [
      createRequisition({ req_id: 'R1', opened_at: daysAgo(200) }),
      createRequisition({ req_id: 'R2', opened_at: daysAgo(120) }),
      // Job open date after the application: not measurable on either surface.
      createRequisition({ req_id: 'R3', opened_at: daysAgo(5) }),
    ];
    const candidates = [
      createCandidate({ candidate_id: 'H1', req_id: 'R1', is_hire: true, applied_at: daysAgo(150), hired_at: daysAgo(10) }),
      createCandidate({ candidate_id: 'H2', req_id: 'R2', is_hire: true, applied_at: daysAgo(100), hired_at: daysAgo(20) }),
      createCandidate({ candidate_id: 'H3', req_id: 'R3', is_hire: true, applied_at: daysAgo(60), hired_at: daysAgo(15) }),
    ] as any;

    const factPack = buildSimpleFactPack({
      requisitions,
      candidates,
      events: [],
      users: [],
      aiEnabled: false,
      dataHealthScore: 80,
      filters: { dateRange: { startDate: daysAgo(90), endDate: new Date() } },
    });

    const outcomes = calculateOutcomeMetrics(candidates, requisitions, {
      dateRange: { startDate: daysAgo(90), endDate: new Date() },
    } as any);

    expect(factPack.control_tower.kpis.median_ttf.value).toBe(outcomes.timeToFillMedian);
    expect(factPack.control_tower.kpis.median_ttf.n).toBe(outcomes.timeToFillSample);
    expect(factPack.control_tower.kpis.median_ttf.not_measurable).toBe(outcomes.timeToFillExcluded);
  });
});

describe('dashboard filters', () => {
  // A fixed clock, the morning the clocks went back in US time zones, and the
  // window the filter bar's 90d preset builds (lastDaysRange). Dates are
  // calendar days back from NOW. A window started at NOW minus 90 x 24 hours
  // begins an hour later on the wall clock than NOW across that night, which
  // no window the app builds does.
  const NOW = new Date(2026, 10, 1, 11, 40);
  const calendarDaysAgo = (n: number) => subDays(NOW, n);
  const window90 = lastDaysRange(90, NOW);
  const baseArgs = () => ({
    requisitions: [
      createRequisition({ req_id: 'R1', recruiter_id: 'REC-001', function: Function.Engineering, opened_at: calendarDaysAgo(200) }),
      createRequisition({ req_id: 'R2', recruiter_id: 'REC-002', function: Function.Sales, opened_at: calendarDaysAgo(200) }),
    ],
    candidates: [
      createCandidate({ candidate_id: 'C1', req_id: 'R1', is_hire: true, hired_at: calendarDaysAgo(10) }),
      createCandidate({ candidate_id: 'C2', req_id: 'R2', is_hire: true, hired_at: calendarDaysAgo(10) }),
      // Hired long before the window
      createCandidate({ candidate_id: 'C3', req_id: 'R1', is_hire: true, hired_at: calendarDaysAgo(300) }),
    ] as any,
    events: [],
    users: [createUser({ user_id: 'REC-001' }), createUser({ user_id: 'REC-002' })],
    aiEnabled: false,
    dataHealthScore: 80,
    now: NOW,
  });

  it('applies the date range to outcome counts and reports the window it used', () => {
    const factPack = buildSimpleFactPack({
      ...baseArgs(),
      filters: { dateRange: window90, dateRangePreset: '90' },
    });

    expect(factPack.meta.sample_sizes.total_hires).toBe(2);       // C3 is outside the window
    expect(factPack.meta.data_window).toEqual({ start_date: '2026-08-03', end_date: '2026-11-01', days: 90 });
    expect(factPack.meta.filter_context.date_range_preset).toBe('90');
    expect(factPack.meta.filter_context.date_range_start).toBe(window90.startDate.toISOString().split('T')[0]);
  });

  it('applies the recruiter filter to reqs, candidates and events', () => {
    const factPack = buildSimpleFactPack({
      ...baseArgs(),
      events: [
        { req_id: 'R1', candidate_id: 'C1', to_stage: 'SCREEN', event_at: calendarDaysAgo(20) },
        { req_id: 'R2', candidate_id: 'C2', to_stage: 'SCREEN', event_at: calendarDaysAgo(20) },
      ] as any,
      filters: {
        recruiterIds: ['REC-001'],
        dateRange: window90,
      },
    });

    expect(factPack.meta.sample_sizes.total_reqs).toBe(1);
    expect(factPack.meta.sample_sizes.total_candidates).toBe(2);  // C1 and C3, both on R1
    expect(factPack.meta.sample_sizes.total_hires).toBe(1);       // only C1 is in the window
    expect(factPack.meta.sample_sizes.total_events).toBe(1);
  });

  it('applies the function filter', () => {
    const factPack = buildSimpleFactPack({
      ...baseArgs(),
      filters: {
        functions: [Function.Sales],
        dateRange: window90,
      },
    });

    expect(factPack.meta.sample_sizes.total_reqs).toBe(1);
    expect(factPack.meta.sample_sizes.total_hires).toBe(1);
  });
});

describe('zombie reqs', () => {
  function zombieArgs(count: number) {
    const requisitions = [];
    const candidates = [];
    for (let i = 0; i < count; i++) {
      requisitions.push(createRequisition({
        req_id: `Z${i}`,
        req_title: `Engineer ${i}`,
        status: RequisitionStatus.Open,
        opened_at: daysAgo(60),
      }));
      candidates.push(createCandidate({
        candidate_id: `ZC${i}`,
        req_id: `Z${i}`,
        current_stage_entered_at: daysAgo(45),
        applied_at: daysAgo(50),
      }));
    }
    return { requisitions, candidates };
  }

  it('counts the full set and caps only the list', () => {
    const { requisitions, candidates } = zombieArgs(26);
    const factPack = buildSimpleFactPack({
      requisitions,
      candidates,
      events: [],
      users: [],
      aiEnabled: false,
      dataHealthScore: 80,
      filters: { dateRange: { startDate: daysAgo(90), endDate: new Date() } },
    });

    expect(factPack.control_tower.risk_summary.total_at_risk).toBe(26);
    expect(factPack.risks.top_risks.length).toBe(10);
  });

  it('uses one definition for the KPI count and the risk list', () => {
    const { requisitions, candidates } = zombieArgs(3);
    const factPack = buildSimpleFactPack({
      requisitions,
      candidates,
      events: [],
      users: [],
      aiEnabled: false,
      dataHealthScore: 80,
      filters: { dateRange: { startDate: daysAgo(90), endDate: new Date() } },
    });

    expect(factPack.control_tower.risk_summary.by_type.zombie).toBe(3);
    expect(factPack.risks.top_risks.length).toBe(3);
    expect(factPack.control_tower.risk_summary.by_type.zombie)
      .toBe(factPack.control_tower.risk_summary.total_at_risk);
  });
});

describe('recruiter productivity ranking', () => {
  it('ranks on unbounded output so high performers do not tie at the cap', () => {
    // 40 recruiters all above the old 100-point cap; only their hire counts differ.
    const users: User[] = [];
    const requisitions = [];
    const candidates: any[] = [];
    for (let i = 0; i < 40; i++) {
      const id = `REC-${String(i).padStart(3, '0')}`;
      users.push(createUser({ user_id: id, name: `R${i}` }));
      requisitions.push(createRequisition({ req_id: `R${i}`, recruiter_id: id, opened_at: daysAgo(200) }));
      // Recruiter i gets i + 10 hires: everyone clears the old cap.
      for (let h = 0; h < i + 10; h++) {
        candidates.push(createCandidate({
          candidate_id: `C-${i}-${h}`,
          req_id: `R${i}`,
          is_hire: true,
          hired_at: daysAgo(10),
        }));
      }
    }

    const factPack = buildSimpleFactPack({
      requisitions,
      candidates,
      events: [],
      users,
      aiEnabled: false,
      dataHealthScore: 80,
      filters: { dateRange: { startDate: daysAgo(90), endDate: new Date() } },
    });

    const top = factPack.recruiter_performance.top_by_productivity;
    // The most productive recruiter is the one with the most hires (REC-039),
    // not whoever sorted first alphabetically among the tied.
    expect(top[0].hires_in_period).toBe(49);
    expect(top[0].productivity_score).toBe(490);
    expect(top[0].productivity_score).toBeGreaterThan(100);
    // Strictly descending: no ties at the top of the table.
    expect(top[0].hires_in_period).toBeGreaterThan(top[1].hires_in_period);
    expect(factPack.recruiter_performance.bottom_by_productivity[0].hires_in_period).toBe(10);
  });

  it('breaks ties on offers extended in the window', () => {
    const users = [createUser({ user_id: 'REC-001' }), createUser({ user_id: 'REC-002' })];
    const factPack = buildSimpleFactPack({
      requisitions: [
        createRequisition({ req_id: 'R1', recruiter_id: 'REC-001', opened_at: daysAgo(200) }),
        createRequisition({ req_id: 'R2', recruiter_id: 'REC-002', opened_at: daysAgo(200) }),
      ],
      candidates: [
        createCandidate({ candidate_id: 'C1', req_id: 'R1', is_hire: true, hired_at: daysAgo(10) }),
        createCandidate({ candidate_id: 'C2', req_id: 'R2', is_hire: true, hired_at: daysAgo(10) }),
        createCandidate({ candidate_id: 'C3', req_id: 'R2', offer_extended_at: daysAgo(10) }),
      ] as any,
      events: [],
      users,
      aiEnabled: false,
      dataHealthScore: 80,
      filters: { dateRange: { startDate: daysAgo(90), endDate: new Date() } },
    });

    const top = factPack.recruiter_performance.top_by_productivity;
    expect(top[0].offers_in_period).toBe(1);
    expect(top[0].hires_in_period).toBe(1);
  });
});

describe('capacity', () => {
  it('counts recruiters carrying open reqs, not every row in the users table', () => {
    const users: User[] = [
      createUser({ user_id: 'REC-001' }),
      createUser({ user_id: 'REC-002' }),
      // Hiring managers and interviewers live in `users` too.
      ...Array.from({ length: 50 }, (_, i) => createUser({ user_id: `HM-${i}`, role: UserRole.HiringManager })),
    ];

    const factPack = buildSimpleFactPack({
      requisitions: [
        createRequisition({ req_id: 'R1', recruiter_id: 'REC-001', status: RequisitionStatus.Open }),
        createRequisition({ req_id: 'R2', recruiter_id: 'REC-001', status: RequisitionStatus.Open }),
        createRequisition({ req_id: 'R3', recruiter_id: 'REC-002', status: RequisitionStatus.Open }),
        // Closed req: its owner is not carrying load.
        createRequisition({ req_id: 'R4', recruiter_id: 'REC-003', status: RequisitionStatus.Closed }),
      ],
      candidates: [],
      events: [],
      users,
      aiEnabled: false,
      dataHealthScore: 80,
    });

    expect(factPack.capacity.total_recruiters).toBe(2);
    expect(factPack.capacity.avg_req_load).toBe(1.5);
  });
});

describe('velocity funnel', () => {
  it('builds reached counts and stage days from stage-entry events of any type', () => {
    const factPack = buildSimpleFactPack({
      requisitions: [createRequisition({ req_id: 'R1', opened_at: daysAgo(200) })],
      candidates: [
        createCandidate({ candidate_id: 'C1', req_id: 'R1', current_stage: CanonicalStage.ONSITE, applied_at: daysAgo(40) }),
        createCandidate({ candidate_id: 'C2', req_id: 'R1', current_stage: CanonicalStage.SCREEN, applied_at: daysAgo(40) }),
      ],
      events: [
        // Not a STAGE_CHANGE: an ATS pull records the interview itself.
        { req_id: 'R1', candidate_id: 'C1', event_type: 'INTERVIEW_COMPLETED', to_stage: 'SCREEN', event_at: daysAgo(30) },
        { req_id: 'R1', candidate_id: 'C1', event_type: 'INTERVIEW_SCHEDULED', to_stage: 'ONSITE', event_at: daysAgo(20) },
        { req_id: 'R1', candidate_id: 'C2', event_type: 'STAGE_CHANGE', to_stage: 'SCREEN', event_at: daysAgo(25) },
      ] as any,
      users: [],
      aiEnabled: false,
      dataHealthScore: 80,
      filters: { dateRange: { startDate: daysAgo(90), endDate: new Date() } },
    });

    const screen = factPack.velocity.funnel.find(f => f.stage === CanonicalStage.SCREEN)!;
    const onsite = factPack.velocity.funnel.find(f => f.stage === CanonicalStage.ONSITE)!;

    expect(screen.candidate_count).toBe(2);       // both reached SCREEN
    expect(onsite.candidate_count).toBe(1);       // one reached ONSITE
    // Stage timing is real now, not a hardcoded null next to a "true" flag.
    expect(screen.median_days).toBe(10);
    expect(factPack.meta.capability_flags.has_stage_timing).toBe(true);
  });
});

describe('sections that were never computed', () => {
  it('marks actions unavailable instead of reporting zero open actions', () => {
    const factPack = buildSimpleFactPack({
      requisitions: [createRequisition()],
      candidates: [],
      events: [],
      users: [],
      aiEnabled: false,
      dataHealthScore: 80,
    });

    expect(factPack.actions.available).toBe(false);
    expect(factPack.actions.unavailable_reason).toBeTruthy();
    expect(factPack.control_tower.action_summary.available).toBe(false);
  });

  it('tells a loaded, empty queue apart from one never supplied, and the Ask answer says so', () => {
    const base = {
      requisitions: [createRequisition()],
      candidates: [],
      events: [],
      users: [],
      aiEnabled: false,
      dataHealthScore: 80,
    };
    const empty = buildSimpleFactPack({ ...base, actionQueue: [] });
    expect(empty.actions.available).toBe(true);
    expect(empty.actions.note).toBe('There are no open actions in this scope.');
    expect(empty.control_tower.action_summary).toMatchObject({ available: true, total_open: 0 });
    expect(checkFactPackForPII(empty)).toEqual([]);
    const emptyAnswer = topActionsHandler.handler(empty).answer_markdown;
    expect(emptyAnswer).toContain('There are no open actions in this scope');
    expect(emptyAnswer).not.toContain('not loaded');

    const notLoaded = buildSimpleFactPack(base);
    expect(notLoaded.actions.note).toBeUndefined();
    const notLoadedAnswer = topActionsHandler.handler(notLoaded).answer_markdown;
    expect(notLoadedAnswer).not.toContain('no open actions');
    expect(notLoadedAnswer).toContain('not supplied');
  });

  it('reports the real queue when one is supplied', () => {
    const factPack = buildSimpleFactPack({
      requisitions: [createRequisition()],
      candidates: [],
      events: [],
      users: [createUser({ user_id: 'REC-001' })],
      aiEnabled: false,
      dataHealthScore: 80,
      actionQueue: [
        {
          action_id: 'a1',
          owner_type: 'RECRUITER',
          owner_id: 'REC-001',
          req_id: 'REQ-001',
          req_title: 'Engineer',
          action_type: 'CHASE_HM',
          title: 'Chase feedback',
          priority: 'P0',
          due_in_days: -2,
          due_date: new Date(),
          evidence: { kpi_key: 'hm_latency', explain_provider_key: 'hm_friction', short_reason: '2d overdue' },
          recommended_steps: [],
          created_at: new Date(),
          status: 'OPEN',
        },
      ] as any,
    });

    expect(factPack.actions.available).toBe(true);
    expect(factPack.control_tower.action_summary.total_open).toBe(1);
    expect(factPack.control_tower.action_summary.p0_count).toBe(1);
    expect(factPack.actions.top_p0[0].owner_label).toBe('Recruiter 1');
  });

  it('marks explain unavailable instead of presenting null as a computed value', () => {
    const factPack = buildSimpleFactPack({
      requisitions: [createRequisition()],
      candidates: [],
      events: [],
      users: [],
      aiEnabled: false,
      dataHealthScore: 80,
    });

    expect(factPack.explain.time_to_offer.available).toBe(false);
    expect(factPack.explain.hm_latency.available).toBe(false);
    expect(factPack.explain.time_to_offer.unavailable_reason).toBeTruthy();
  });

  it('fills HM latency from HM friction when the dashboard has it', () => {
    const factPack = buildSimpleFactPack({
      requisitions: [createRequisition()],
      candidates: [],
      events: [],
      users: [],
      aiEnabled: false,
      dataHealthScore: 80,
      hmFriction: [
        { hmId: 'HM-001', feedbackLatencyMedian: 48, feedbackSampleSize: 10 },
        { hmId: 'HM-002', feedbackLatencyMedian: 96, feedbackSampleSize: 8 },
        // Too few decisions to quote a latency.
        { hmId: 'HM-003', feedbackLatencyMedian: 480, feedbackSampleSize: 2 },
      ] as any,
    });

    // Median of 2 and 4 days.
    expect(factPack.control_tower.kpis.hm_latency.value).toBe(3);
    expect(factPack.control_tower.kpis.hm_latency.n).toBe(2);
    expect(factPack.meta.capability_flags.has_hm_data).toBe(true);
  });
});

describe('req title PII', () => {
  it('redacts a person named in a backfill title', () => {
    expect(redactReqTitle('Engineer (Backfill – Jane Doe)')).toBe('Engineer (Backfill)');
    expect(redactReqTitle('Engineer - Backfill for Jane Doe')).toBe('Engineer - Backfill');
    expect(redactReqTitle('Replacement: Jane Doe')).toBe('Replacement');
    expect(redactReqTitle('Senior Engineer (Jane Doe)')).toBe('Senior Engineer');
  });

  it('leaves team and role titles alone', () => {
    expect(redactReqTitle('Software Engineer – Platform Team')).toBe('Software Engineer – Platform Team');
    expect(redactReqTitle('Senior Product Manager')).toBe('Senior Product Manager');
  });

  it('does not eat lowercase words after a marker: they are not names', () => {
    // The /i flag made [A-Z][a-z]+ match lowercase, so these job titles came
    // back truncated at the marker word.
    expect(redactReqTitle('Senior Engineer for cloud infrastructure'))
      .toBe('Senior Engineer for cloud infrastructure');
    expect(redactReqTitle('Analyst covering north america sales'))
      .toBe('Analyst covering north america sales');
    expect(redactReqTitle('Engineer for data platform')).toBe('Engineer for data platform');
  });

  it('flags a person name that survived redaction', () => {
    const violations = checkFactPackForPII({
      risks: { top_risks: [{ req_title: 'Engineer (Backfill - Jane Doe)' }] },
    } as unknown as AskFactPack);

    expect(violations.some(v => v.includes('person names in req titles'))).toBe(true);
  });

  it('flags non-anonymized recruiter and hiring manager labels', () => {
    const violations = checkFactPackForPII({
      recruiter_performance: { top_by_hires: [{ anonymized_label: 'Jane Doe' }] },
      hiring_manager_ownership: { open_reqs_by_hm: [{ hm_label: 'John Smith' }] },
    } as unknown as AskFactPack);

    expect(violations.some(v => v.includes('recruiter labels'))).toBe(true);
    expect(violations.some(v => v.includes('hiring manager labels'))).toBe(true);
  });

  it('accepts a redacted pack', () => {
    const violations = checkFactPackForPII({
      risks: { top_risks: [{ req_title: 'Engineer (Backfill)' }] },
      recruiter_performance: { top_by_hires: [{ anonymized_label: 'Recruiter 1' }] },
      hiring_manager_ownership: { open_reqs_by_hm: [{ hm_label: 'Manager 2' }] },
    } as unknown as AskFactPack);

    expect(violations).toEqual([]);
  });
});

// ─────────────────────────────────────────────────────────────
// Cohort: the recruiter filter is applied once per entity
// ─────────────────────────────────────────────────────────────

describe('recruiter filter cohort', () => {
  // daysAgo steps 24 hours off the clock and fill times count calendar days: a noon clock keeps them equal.
  beforeEach(() => { jest.useFakeTimers('modern'); jest.setSystemTime(new Date(2026, 5, 15, 12)); });
  afterEach(() => { jest.useRealTimers(); });
  it('keeps a hire credited to the filtered recruiter on someone else\'s req', () => {
    const factPack = buildSimpleFactPack({
      requisitions: [
        createRequisition({ req_id: 'R1', recruiter_id: 'REC-001', opened_at: daysAgo(60) }),
      ],
      candidates: [
        createCandidate({
          candidate_id: 'C1',
          req_id: 'R1',
          // Credited to REC-002, on a req REC-001 owns.
          attributed_recruiter_id: 'REC-002',
          applied_at: daysAgo(50),
          disposition: CandidateDisposition.Hired,
          hired_at: daysAgo(10),
          offer_extended_at: daysAgo(20),
        }),
      ],
      events: [],
      users: [createUser({ user_id: 'REC-001' }), createUser({ user_id: 'REC-002', name: 'Bob' })],
      aiEnabled: false,
      dataHealthScore: 80,
      filters: {
        recruiterIds: ['REC-002'],
        dateRange: { startDate: daysAgo(90), endDate: new Date() },
      },
    });

    // Before: the candidate gate used the OWNER-filtered req map, so filtering
    // to REC-002 reported zero hires and no TTF.
    expect(factPack.meta.sample_sizes.total_hires).toBe(1);
    expect(factPack.meta.sample_sizes.total_candidates).toBe(1);
    expect(factPack.control_tower.kpis.median_ttf.value).toBe(50);
    expect(factPack.control_tower.kpis.offer_count.value).toBe(1);
    // Req counts still follow the owner rule: REC-002 owns none.
    expect(factPack.meta.sample_sizes.total_reqs).toBe(0);
  });

  it('still excludes candidates credited to another recruiter', () => {
    const factPack = buildSimpleFactPack({
      requisitions: [createRequisition({ req_id: 'R1', recruiter_id: 'REC-001', opened_at: daysAgo(60) })],
      candidates: [
        createCandidate({
          candidate_id: 'C1',
          req_id: 'R1',
          attributed_recruiter_id: 'REC-003',
          applied_at: daysAgo(50),
          disposition: CandidateDisposition.Hired,
          hired_at: daysAgo(10),
        }),
      ],
      events: [],
      users: [createUser({ user_id: 'REC-002', name: 'Bob' })],
      aiEnabled: false,
      dataHealthScore: 80,
      filters: {
        recruiterIds: ['REC-002'],
        dateRange: { startDate: daysAgo(90), endDate: new Date() },
      },
    });

    expect(factPack.meta.sample_sizes.total_candidates).toBe(0);
    expect(factPack.meta.sample_sizes.total_hires).toBe(0);
  });
});

// ─────────────────────────────────────────────────────────────
// One open-req definition, one actionable HM list
// ─────────────────────────────────────────────────────────────

describe('hiring manager ownership', () => {
  it('counts open reqs with isOpenReq, not a raw status test', () => {
    const factPack = buildSimpleFactPack({
      requisitions: [
        // Enrichment says open; the raw status column still says Closed.
        createRequisition({ req_id: 'R1', hiring_manager_id: 'HM-001', status: RequisitionStatus.Closed, inferred_status: 'open' }),
        // Raw status says Open; enrichment says it is filled.
        createRequisition({ req_id: 'R2', hiring_manager_id: 'HM-001', status: RequisitionStatus.Open, inferred_status: 'filled' }),
      ],
      candidates: [],
      events: [],
      users: [],
      aiEnabled: false,
      dataHealthScore: 80,
    });

    const hm = factPack.hiring_manager_ownership;
    expect(hm.available).toBe(true);
    expect(hm.open_reqs_by_hm[0].open_req_count).toBe(1);
    // The same definition the KPI uses.
    expect(factPack.control_tower.kpis.stalled_reqs.n).toBe(1);
  });

  it('leaves departed and placeholder managers off the list', () => {
    const factPack = buildSimpleFactPack({
      requisitions: [
        createRequisition({ req_id: 'R1', hiring_manager_id: 'HM-ACTIVE' }),
        createRequisition({ req_id: 'R2', hiring_manager_id: 'HM-GONE' }),
        createRequisition({ req_id: 'R3', hiring_manager_id: 'HM-PLACEHOLDER' }),
      ],
      candidates: [],
      events: [],
      users: [
        createUser({ user_id: 'HM-ACTIVE', role: UserRole.HiringManager, recruiter_status: 'active' }),
        createUser({ user_id: 'HM-GONE', role: UserRole.HiringManager, recruiter_status: 'disabled' }),
        createUser({ user_id: 'HM-PLACEHOLDER', role: UserRole.HiringManager, recruiter_status: 'placeholder' }),
      ],
      aiEnabled: false,
      dataHealthScore: 80,
    });

    const hm = factPack.hiring_manager_ownership;
    expect(hm.total_hiring_managers).toBe(1);
    expect(hm.open_reqs_by_hm).toHaveLength(1);
  });
});

// ─────────────────────────────────────────────────────────────
// Funnel: one window for events and candidate markers
// ─────────────────────────────────────────────────────────────

describe('velocity funnel window', () => {
  it('does not count an offer made before the window against an in-window funnel', () => {
    const factPack = buildSimpleFactPack({
      requisitions: [createRequisition({ req_id: 'R1', opened_at: daysAgo(400) })],
      candidates: [
        // In the window: applied, screened, offered inside it.
        createCandidate({
          candidate_id: 'IN',
          req_id: 'R1',
          applied_at: daysAgo(50),
          current_stage: CanonicalStage.OFFER,
          offer_extended_at: daysAgo(20),
        }),
        // Last year's candidate: their offer is outside the window and so is
        // every event of theirs.
        createCandidate({
          candidate_id: 'OLD',
          req_id: 'R1',
          applied_at: daysAgo(300),
          current_stage: CanonicalStage.OFFER,
          offer_extended_at: daysAgo(280),
        }),
      ],
      events: [
        { req_id: 'R1', candidate_id: 'IN', event_type: 'STAGE_CHANGE', to_stage: 'APPLIED', event_at: daysAgo(50) },
        { req_id: 'R1', candidate_id: 'IN', event_type: 'STAGE_CHANGE', to_stage: 'SCREEN', event_at: daysAgo(40) },
        { req_id: 'R1', candidate_id: 'OLD', event_type: 'STAGE_CHANGE', to_stage: 'APPLIED', event_at: daysAgo(300) },
      ] as any,
      users: [],
      aiEnabled: false,
      dataHealthScore: 80,
      filters: { dateRange: { startDate: daysAgo(90), endDate: new Date() } },
    });

    const byStage = new Map(factPack.velocity.funnel.map(f => [f.stage, f]));
    expect(byStage.get(CanonicalStage.APPLIED)!.candidate_count).toBe(1);
    expect(byStage.get(CanonicalStage.OFFER)!.candidate_count).toBe(1);
    // Every conversion rate stays a rate: no stage may exceed the one before it.
    factPack.velocity.funnel.forEach(f => {
      if (f.conversion_rate !== null) expect(f.conversion_rate).toBeLessThanOrEqual(1);
    });
  });
});

// ─────────────────────────────────────────────────────────────
// Risk summary: one cohort
// ─────────────────────────────────────────────────────────────

describe('buildFactPack risk cohort', () => {
  function preMortem(reqId: string, failureMode: string) {
    return {
      req_id: reqId,
      req_title: 'Engineer',
      risk_score: 90,
      risk_band: 'HIGH',
      failure_mode: failureMode,
      top_drivers: [{ description: 'No candidates' }],
      recommended_interventions: [],
      comparable_history: [],
      confidence: {},
      assessed_at: new Date(),
      days_open: 100,
      active_candidate_count: 0,
    } as any;
  }

  function buildWithFilter() {
    const requisitions = [
      createRequisition({ req_id: 'R1', recruiter_id: 'REC-001', opened_at: daysAgo(200) }),
      createRequisition({ req_id: 'R2', recruiter_id: 'REC-002', opened_at: daysAgo(200) }),
    ];
    return buildFactPack({
      state: {
        dataStore: {
          requisitions,
          candidates: [],
          events: [],
          users: [createUser({ user_id: 'REC-001' }), createUser({ user_id: 'REC-002', name: 'Bob' })],
          dataHealth: { overallHealthScore: 80 },
        },
        filters: { recruiterIds: ['REC-001'] },
      } as any,
      actions: [],
      explanations: new Map(),
      // Computed over the whole org: one risk per req.
      preMortemResults: [preMortem('R1', 'EMPTY_PIPELINE'), preMortem('R2', 'EMPTY_PIPELINE')],
      aiEnabled: false,
    });
  }

  it('counts pre-mortem risks over the filtered cohort, not the whole org', () => {
    const factPack = buildWithFilter();
    // Before: zombie/stalled came from the filtered cohort while pipeline_gap
    // came from every req in the org, and the two were added together.
    expect(factPack.control_tower.risk_summary.by_type.pipeline_gap).toBe(1);
    expect(factPack.risks.top_risks).toHaveLength(1);
    expect(factPack.risks.top_risks[0].req_id).toBe('R1');
    expect(factPack.risks.top_risks[0].owner_label).toBe('Recruiter 1');
  });
});

// ─────────────────────────────────────────────────────────────
// Outreach (Juicebox): the pack's outreach section
// ─────────────────────────────────────────────────────────────

describe('outreach section', () => {
  const NOW = new Date('2026-09-30T15:00:00Z');
  const SYNCED_AT = '2026-09-30T13:00:00Z';
  const row = (o: Partial<SourcingActivityRow>): SourcingActivityRow => ({
    week_start: '2026-09-21', recruiter_key: 'jb-jane', recruiter_email: 'jane@company.com', recruiter_name: 'Jane Recruiter', enrolled_by: 'recruiter',
    contacted: 0, replied: 0, interested: 0, scheduling: 0, meetings_booked: 0, not_interested: 0, no_reply: 0, still_running: 0, bounced: 0,
    searches: 0, profiles_viewed: 0, exported: 0, synced_at: SYNCED_AT, ...o,
  });
  const snap = (o: Partial<OutreachSnapshot> = {}): OutreachSnapshot => ({
    orgId: 'org-1', available: true,
    connection: { connected: true, status: 'connected', last_synced_at: SYNCED_AT, last_sync_started_at: null },
    connectionError: null, rows: [], weeks: [], rowsError: null, checkedAt: 0, loadedAt: 0, rowsSyncedAt: SYNCED_AT, ...o,
  });
  const ledger = (...weeks: string[]) => weeks.map(week_start => ({ week_start, synced_at: SYNCED_AT, truncated: false }));

  const users = [
    createUser({ user_id: 'REC-001', name: 'Alice Recruiter', email: 'alice@company.com' }),
    createUser({ user_id: 'REC-002', name: 'Bob Recruiter', email: 'bob@company.com' }),
    // The same person's hiring-manager record: one person with the recruiter record.
    createUser({ user_id: 'HM-009', name: 'Bob Recruiter', email: 'BOB@company.com ', role: UserRole.HiringManager }),
  ];
  const requisitions = [
    createRequisition({ req_id: 'REQ-001', recruiter_id: 'REC-001' }),
    createRequisition({ req_id: 'REQ-002', recruiter_id: 'REC-002' }),
  ];
  const ROWS = [
    row({ recruiter_key: 'jb-alice', recruiter_email: 'alice@company.com', contacted: 40, replied: 6, interested: 2, still_running: 10 }),
    row({ recruiter_key: 'jb-bob', recruiter_email: 'bob@company.com', contacted: 90, replied: 9, interested: 3, scheduling: 1, still_running: 30 }),
    row({ recruiter_key: 'jb-bob', recruiter_email: 'bob@company.com', enrolled_by: 'agent_auto', contacted: 300, replied: 12, still_running: 200 }),
    row({ week_start: '2026-09-14', recruiter_key: 'jb-bob', recruiter_email: 'bob@company.com', contacted: 50, replied: 8 }),
    // A Juicebox user no PlatoVue person has, and one Juicebox sent no email for.
    row({ recruiter_key: 'jb-ghost', recruiter_email: 'ghost@agency.example', recruiter_name: 'Casey Outside', contacted: 25 }),
    row({ recruiter_key: 'jb-noemail', recruiter_email: null, recruiter_name: 'Drew Nomail', enrolled_by: 'agent_auto', contacted: 5 }),
    row({ week_start: '2026-09-28', recruiter_key: 'jb-bob', recruiter_email: 'bob@company.com', contacted: 70, still_running: 70 }),
  ];
  const READY = snap({ rows: ROWS, weeks: ledger('2026-09-07', '2026-09-14', '2026-09-21', '2026-09-28') });

  const summarize = (snapshot: OutreachSnapshot) => buildOutreachSummary({ snapshot, window: { kind: 'recent', count: 3 }, filters: null, users, now: NOW });
  const build = (snapshot: OutreachSnapshot | null) => buildSimpleFactPack({
    requisitions,
    candidates: [
      createCandidate({ candidate_id: 'CAN-001', req_id: 'REQ-001', recruiter_id: 'REC-001', disposition: CandidateDisposition.Hired, hired_at: new Date() }),
      createCandidate({ candidate_id: 'CAN-002', req_id: 'REQ-002', recruiter_id: 'REC-002', disposition: CandidateDisposition.Hired, hired_at: new Date() }),
    ],
    events: [],
    users,
    aiEnabled: false,
    dataHealthScore: 90,
    outreach: snapshot ? summarize(snapshot) : undefined,
  });

  it('leaves the section out when no summary is supplied', () => {
    const fp = build(null);
    expect(fp.outreach).toBeUndefined();
    expect(fp.meta.capability_flags.has_outreach_data).toBe(false);
  });

  it('passes the PII check, and carries no email, Juicebox id or Juicebox name', () => {
    const fp = build(READY);
    expect(checkFactPackForPII(fp)).toEqual([]);
    const json = JSON.stringify(fp.outreach);
    expect(json).not.toContain('@');
    for (const leak of ['jb-', 'Casey', 'Drew', 'Alice', 'Bob', 'recruiter_key']) expect(json).not.toContain(leak);
  });

  it('labels each person as recruiter_performance labels them', () => {
    const fp = build(READY);
    const maps = buildAnonymizationMaps(users, requisitions);
    const labels = fp.outreach!.people.map(p => p.anonymized_label);
    expect(labels).toEqual([maps.recruiters.get('REC-002'), maps.recruiters.get('REC-001')]);
    const performance = new Set(fp.recruiter_performance.top_by_hires.map(r => r.anonymized_label));
    labels.forEach(label => expect(performance.has(label)).toBe(true));
    // The recruiter record and the hiring-manager record are one person.
    expect(fp.outreach!.people_total).toBe(2);
  });

  it('carries the agent work beside each person, and the rest as counts only', () => {
    const o = build(READY).outreach!;
    expect(o.available).toBe(true);
    expect(o.status).toBe('ok');
    expect(o.people[0]).toMatchObject({ contacted: 440, by_agents_no_one_approving: 300 });
    // The most one of them put in is a number only: 25, the user with no PlatoVue match.
    expect(o.not_matched).toEqual({ people: 2, contacted: 30, by_agents_no_one_approving: 5, most_by_one_user: 25 });
    expect(o.no_owner).toEqual({ contacted: 0, by_agents_no_one_approving: 0 });
    // Every person plus the rest adds up to the total.
    const people = o.people.reduce((n, p) => n + p.contacted, 0);
    expect(people + o.not_matched!.contacted + o.no_owner!.contacted).toBe(o.totals!.contacted);
  });

  it('keeps this week apart and counts only complete weeks', () => {
    const o = build(READY).outreach!;
    expect(o.window).toMatchObject({ first_week: '2026-09-07', last_week: '2026-09-21', complete_weeks: 3 });
    expect(o.totals!.contacted).toBe(40 + 90 + 300 + 50 + 25 + 5);
    expect(o.this_week_so_far).toMatchObject({ week_start: '2026-09-28', week_in_progress: true, contacted: 70 });
    expect(o.last_complete_week).toMatchObject({ week_start: '2026-09-21', synced: true, contacted: 460 });
    expect(o.totals!.agent_auto_share_pct).toBe(Math.round((305 / 510) * 100));
  });

  it('says a synced quiet week is 0 and a week never read is unknown', () => {
    const o = build(snap({ rows: ROWS, weeks: ledger('2026-09-14', '2026-09-21', '2026-09-28') })).outreach!;
    expect(o.weekly.find(w => w.week_start === '2026-09-07')).toMatchObject({ synced: false, contacted: null, replied_so_far: null });
    expect(o.coverage.weeks_not_synced).toBe(1);
    // A comparison needs every compared week read.
    expect(o.totals!.prior_contacted).toBeNull();
    expect(o.totals!.change_vs_prior_pct).toBeNull();

    const quiet = build(snap({ rows: ROWS.filter(r => r.week_start !== '2026-09-14'), weeks: ledger('2026-09-07', '2026-09-14', '2026-09-21', '2026-09-28') })).outreach!;
    expect(quiet.weekly.find(w => w.week_start === '2026-09-14')).toMatchObject({ synced: true, contacted: 0 });
  });

  it.each<[string, OutreachSnapshot, string]>([
    ['not connected', snap({ connection: { connected: false } }), 'not_connected'],
    ['not loaded', snap({ connection: null, rows: null, weeks: null, rowsSyncedAt: null }), 'loading'],
    ['first sync failed', snap({ connection: { connected: true, status: 'connected', last_synced_at: null } }), 'first_sync_failed'],
  ])('%s: available false with its reason, never zeros', (_label, snapshot, status) => {
    const fp = build(snapshot);
    const o = fp.outreach!;
    expect(o.available).toBe(false);
    expect(o.status).toBe(status);
    expect(o.unavailable_reason).toEqual(expect.stringMatching(/\S/));
    expect(o.totals).toBeNull();
    expect(o.weekly).toEqual([]);
    expect(o.people).toEqual([]);
    expect(o.not_matched).toBeNull();
    expect(o.no_owner).toBeNull();
    expect(o.last_complete_week).toBeNull();
    expect(o.this_week_so_far).toBeNull();
    expect(fp.meta.capability_flags.has_outreach_data).toBe(false);
  });

  it('says why when the connection needs a sign-in, and keeps the weeks it read', () => {
    const o = build(snap({ connection: { connected: true, status: 'reauth_required', last_synced_at: SYNCED_AT }, rows: ROWS, weeks: ledger('2026-09-07', '2026-09-14', '2026-09-21') })).outreach!;
    expect(o.available).toBe(true);
    expect(o.status).toBe('reauth_required');
    expect(o.status_note).toContain('Juicebox needs a fresh sign-in.');
    expect(o.status_note).toContain('Outreach stops at the week of Sep 28.');
  });
});

// ─────────────────────────────────────────────────────────────
// Hires by month follow the pack's clock
// ─────────────────────────────────────────────────────────────

describe('hires by month follow the pack clock, not the wall clock', () => {
  // A server pack is built with a stored clock (`as_of`). Its months must run
  // back from that clock, and the evidence ledger's months with them, or a
  // pack rebuilt later (or an eval on a fixed clock) shifts on its own.
  const PACK_NOW = new Date(2026, 11, 16, 12, 0);
  const args = () => ({
    requisitions: [createRequisition({ req_id: 'R1', opened_at: new Date(2026, 5, 1) })],
    candidates: [
      createCandidate({ candidate_id: 'C1', req_id: 'R1', is_hire: true, hired_at: new Date(2026, 10, 10), disposition: CandidateDisposition.Hired }),
      createCandidate({ candidate_id: 'C2', req_id: 'R1', is_hire: true, hired_at: new Date(2026, 11, 2), disposition: CandidateDisposition.Hired }),
    ] as any,
    events: [],
    users: [createUser()],
    aiEnabled: false,
    dataHealthScore: 80,
    now: PACK_NOW,
  });

  beforeEach(() => {
    jest.useFakeTimers('modern');
    // The wall clock is five months after the pack's clock.
    jest.setSystemTime(new Date(2027, 4, 10, 12, 0));
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  it('ends the twelve months on the month of the pack clock', () => {
    const pack = buildSimpleFactPack(args());
    const months = pack.velocity.hires_by_month!.map(m => m.month);
    expect(months[months.length - 1]).toBe('2026-12');
    expect(months[0]).toBe('2026-01');
    expect(pack.velocity.hires_by_month!.find(m => m.month === '2026-11')?.hires).toBe(1);
    expect(pack.velocity.hires_by_month!.find(m => m.month === '2026-12')?.hires).toBe(1);
    expect(pack.velocity.hires_windows?.this_quarter_to_date.months).toEqual(['2026-10', '2026-11', '2026-12']);
  });

  it('keeps the evidence ledger on the same months as the pack', () => {
    const ledger = buildAskEvidenceLedger(args());
    expect(Array.from(ledger.hiresByMonth.keys()).sort()).toEqual(['2026-11', '2026-12']);
  });
});
