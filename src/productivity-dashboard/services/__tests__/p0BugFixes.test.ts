/**
 * P0 Bug Fix Regression Tests
 *
 * P0-1: Stalled Reqs KPI must match drilldown rows (getFilteredReqsByHealth)
 * P0-2: Req Health percentage must never exceed 100%
 * P0-3: Quality "Needs attention" must only include recruiters strictly < 80%
 */

import {
  Requisition,
  RequisitionStatus,
  ReqHealthStatus,
  ReqHealthAssessment,
  Function,
  LocationType,
  LocationRegion,
  HeadcountType,
} from '../../types';
import { getFilteredReqsByHealth } from '../reqHealthSelectors';

// ===== Factories =====

function makeReq(overrides: Partial<Requisition> = {}): Requisition {
  return {
    req_id: overrides.req_id ?? 'REQ-001',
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

function makeAssessment(
  reqId: string,
  status: ReqHealthStatus
): ReqHealthAssessment {
  return {
    reqId,
    status,
    daysSinceLastActivity: status === ReqHealthStatus.ZOMBIE ? 45 : status === ReqHealthStatus.STALLED ? 20 : 3,
    daysOpen: 60,
    activeCandidateCount: 5,
    lastActivityDate: new Date(),
    reasons: [],
    excludedFromMetrics: false,
  };
}

// ===== P0-1: getFilteredReqsByHealth =====

describe('P0-1: getFilteredReqsByHealth — single source of truth', () => {
  test('stalledReqCount equals stalledReqs.length', () => {
    const reqs = [
      makeReq({ req_id: 'R1' }),
      makeReq({ req_id: 'R2' }),
      makeReq({ req_id: 'R3' }),
    ];
    const assessments = [
      makeAssessment('R1', ReqHealthStatus.STALLED),
      makeAssessment('R2', ReqHealthStatus.ACTIVE),
      makeAssessment('R3', ReqHealthStatus.STALLED),
    ];

    const result = getFilteredReqsByHealth(reqs, assessments);

    expect(result.stalledReqCount).toBe(result.stalledReqs.length);
    expect(result.stalledReqCount).toBe(2);
    expect(result.stalledReqs.map(r => r.req_id).sort()).toEqual(['R1', 'R3']);
  });

  test('zombieReqCount equals zombieReqs.length', () => {
    const reqs = [
      makeReq({ req_id: 'R1' }),
      makeReq({ req_id: 'R2' }),
    ];
    const assessments = [
      makeAssessment('R1', ReqHealthStatus.ZOMBIE),
      makeAssessment('R2', ReqHealthStatus.ACTIVE),
    ];

    const result = getFilteredReqsByHealth(reqs, assessments);

    expect(result.zombieReqCount).toBe(result.zombieReqs.length);
    expect(result.zombieReqCount).toBe(1);
    expect(result.zombieReqs[0].req_id).toBe('R1');
  });

  test('excludes closed reqs from stalled/zombie counts', () => {
    const reqs = [
      makeReq({ req_id: 'R1', closed_at: new Date('2024-06-01') }), // closed
      makeReq({ req_id: 'R2' }), // open
    ];
    const assessments = [
      makeAssessment('R1', ReqHealthStatus.STALLED),
      makeAssessment('R2', ReqHealthStatus.STALLED),
    ];

    const result = getFilteredReqsByHealth(reqs, assessments);

    expect(result.stalledReqCount).toBe(1);
    expect(result.stalledReqs[0].req_id).toBe('R2');
  });

  test('returns zeros when no reqs match', () => {
    const reqs = [makeReq({ req_id: 'R1' })];
    const assessments = [makeAssessment('R1', ReqHealthStatus.ACTIVE)];

    const result = getFilteredReqsByHealth(reqs, assessments);

    expect(result.stalledReqCount).toBe(0);
    expect(result.zombieReqCount).toBe(0);
    expect(result.stalledReqs).toEqual([]);
    expect(result.zombieReqs).toEqual([]);
  });

  test('handles empty inputs', () => {
    const result = getFilteredReqsByHealth([], []);

    expect(result.stalledReqCount).toBe(0);
    expect(result.zombieReqCount).toBe(0);
  });

  test('ignores assessments for reqs not in the filtered set', () => {
    // R2 has an assessment but is not in the filtered reqs
    const reqs = [makeReq({ req_id: 'R1' })];
    const assessments = [
      makeAssessment('R1', ReqHealthStatus.ACTIVE),
      makeAssessment('R2', ReqHealthStatus.STALLED),
    ];

    const result = getFilteredReqsByHealth(reqs, assessments);

    expect(result.stalledReqCount).toBe(0);
  });
});

// ===== P0-2: Req Health cannot exceed 100% =====

describe('P0-2: Req Health ratio invariant', () => {
  // This tests the logic extracted from CommandCenterV2's confidenceBreakdown useMemo.
  // The fix ensures numerator and denominator share the same open-req population.

  function computeHealthRatio(
    reqs: Requisition[],
    scoreByReqId: Map<string, number>
  ): { healthyReqs: number; totalOpenReqs: number; healthRatio: number } {
    const openReqs = reqs.filter(r => !r.closed_at);
    const openReqScores = openReqs
      .map(r => scoreByReqId.get(r.req_id))
      .filter((s): s is number => s !== undefined);
    const healthyReqs = openReqScores.filter(s => s >= 70).length;
    const totalOpenReqs = openReqs.length || 1;
    const healthRatio = Math.min((healthyReqs / totalOpenReqs) * 100, 100);
    return { healthyReqs, totalOpenReqs, healthRatio };
  }

  test('healthRatio never exceeds 100%', () => {
    const reqs = [
      makeReq({ req_id: 'R1' }),
      makeReq({ req_id: 'R2' }),
    ];
    const scores = new Map([
      ['R1', 85], // healthy
      ['R2', 85], // healthy
    ]);

    const { healthRatio } = computeHealthRatio(reqs, scores);

    expect(healthRatio).toBeLessThanOrEqual(100);
    expect(healthRatio).toBe(100);
  });

  test('closed reqs do not inflate healthy count beyond open count', () => {
    // Scenario: 2 open reqs, 3 closed reqs — all with healthy scores
    // Before fix: healthyReqs=5, totalOpenReqs=2 → 250%
    // After fix: healthyReqs=2, totalOpenReqs=2 → 100%
    const reqs = [
      makeReq({ req_id: 'R1' }), // open
      makeReq({ req_id: 'R2' }), // open
      makeReq({ req_id: 'R3', closed_at: new Date() }), // closed
      makeReq({ req_id: 'R4', closed_at: new Date() }), // closed
      makeReq({ req_id: 'R5', closed_at: new Date() }), // closed
    ];
    const scores = new Map([
      ['R1', 85],
      ['R2', 85],
      ['R3', 85],
      ['R4', 85],
      ['R5', 85],
    ]);

    const { healthyReqs, totalOpenReqs, healthRatio } = computeHealthRatio(reqs, scores);

    expect(healthyReqs).toBeLessThanOrEqual(totalOpenReqs);
    expect(healthRatio).toBeLessThanOrEqual(100);
    expect(healthyReqs).toBe(2);
    expect(totalOpenReqs).toBe(2);
    expect(healthRatio).toBe(100);
  });

  test('partially healthy open reqs produce correct ratio', () => {
    const reqs = [
      makeReq({ req_id: 'R1' }), // open
      makeReq({ req_id: 'R2' }), // open
      makeReq({ req_id: 'R3' }), // open
      makeReq({ req_id: 'R4' }), // open
    ];
    const scores = new Map([
      ['R1', 85], // healthy
      ['R2', 55], // stalled (not healthy)
      ['R3', 85], // healthy
      ['R4', 20], // zombie (not healthy)
    ]);

    const { healthyReqs, totalOpenReqs, healthRatio } = computeHealthRatio(reqs, scores);

    expect(healthyReqs).toBe(2);
    expect(totalOpenReqs).toBe(4);
    expect(healthRatio).toBe(50);
  });

  test('zero open reqs returns 0% not NaN', () => {
    const reqs = [
      makeReq({ req_id: 'R1', closed_at: new Date() }),
    ];
    const scores = new Map([['R1', 85]]);

    const { healthRatio } = computeHealthRatio(reqs, scores);

    expect(healthRatio).toBe(0);
    expect(Number.isNaN(healthRatio)).toBe(false);
  });
});

// ===== P0-3: Quality "Needs attention" threshold boundary =====

describe('P0-3: Quality "Needs attention" threshold boundary', () => {
  // Reproduce the filtering logic from QualityTabV2

  interface RecruiterQuality {
    recruiterId: string;
    recruiterName: string;
    acceptanceRate: number | null;
    offerCount: number;
  }

  const HEALTHY_THRESHOLD = 0.80;

  function getBottomRecruiters(data: RecruiterQuality[]): RecruiterQuality[] {
    const sorted = data
      .filter(r => r.offerCount >= 2)
      .sort((a, b) => (b.acceptanceRate || 0) - (a.acceptanceRate || 0));

    return sorted
      .filter(r => r.acceptanceRate === null || r.acceptanceRate < HEALTHY_THRESHOLD)
      .slice(-5)
      .reverse();
  }

  test('recruiter at exactly 80% is NOT in Needs Attention', () => {
    const data: RecruiterQuality[] = [
      { recruiterId: '1', recruiterName: 'Alice', acceptanceRate: 0.90, offerCount: 5 },
      { recruiterId: '2', recruiterName: 'Bob', acceptanceRate: 0.80, offerCount: 5 },
      { recruiterId: '3', recruiterName: 'Carol', acceptanceRate: 0.70, offerCount: 5 },
    ];

    const result = getBottomRecruiters(data);

    expect(result.find(r => r.recruiterId === '2')).toBeUndefined();
    expect(result.length).toBe(1);
    expect(result[0].recruiterId).toBe('3');
  });

  test('recruiter at 79% IS in Needs Attention', () => {
    const data: RecruiterQuality[] = [
      { recruiterId: '1', recruiterName: 'Alice', acceptanceRate: 0.90, offerCount: 5 },
      { recruiterId: '2', recruiterName: 'Bob', acceptanceRate: 0.79, offerCount: 5 },
    ];

    const result = getBottomRecruiters(data);

    expect(result.find(r => r.recruiterId === '2')).toBeDefined();
  });

  test('recruiter at 80.1% is NOT in Needs Attention', () => {
    const data: RecruiterQuality[] = [
      { recruiterId: '1', recruiterName: 'Alice', acceptanceRate: 0.90, offerCount: 5 },
      { recruiterId: '2', recruiterName: 'Bob', acceptanceRate: 0.801, offerCount: 5 },
    ];

    const result = getBottomRecruiters(data);

    expect(result.find(r => r.recruiterId === '2')).toBeUndefined();
  });

  test('all recruiters healthy returns empty Needs Attention', () => {
    const data: RecruiterQuality[] = [
      { recruiterId: '1', recruiterName: 'Alice', acceptanceRate: 1.0, offerCount: 5 },
      { recruiterId: '2', recruiterName: 'Bob', acceptanceRate: 0.85, offerCount: 5 },
      { recruiterId: '3', recruiterName: 'Carol', acceptanceRate: 0.80, offerCount: 5 },
    ];

    const result = getBottomRecruiters(data);

    expect(result).toEqual([]);
  });

  test('null acceptance rate IS included in Needs Attention', () => {
    const data: RecruiterQuality[] = [
      { recruiterId: '1', recruiterName: 'Alice', acceptanceRate: 0.90, offerCount: 5 },
      { recruiterId: '2', recruiterName: 'Bob', acceptanceRate: null, offerCount: 3 },
    ];

    const result = getBottomRecruiters(data);

    expect(result.find(r => r.recruiterId === '2')).toBeDefined();
  });

  test('respects minimum offer count filter', () => {
    const data: RecruiterQuality[] = [
      { recruiterId: '1', recruiterName: 'Alice', acceptanceRate: 0.50, offerCount: 1 }, // excluded: <2 offers
      { recruiterId: '2', recruiterName: 'Bob', acceptanceRate: 0.60, offerCount: 2 },
    ];

    const result = getBottomRecruiters(data);

    expect(result.length).toBe(1);
    expect(result[0].recruiterId).toBe('2');
  });
});
