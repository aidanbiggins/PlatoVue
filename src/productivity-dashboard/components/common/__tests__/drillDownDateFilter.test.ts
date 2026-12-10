/**
 * Bug reproduction: KPI cards show 0 Hires but drill-down modal shows 45 records.
 *
 * Root cause: buildHiresRecords / buildOffersRecords / buildTTFRecords do not
 * apply the same date-range filter that calculateOutcomeMetrics uses.
 * The KPI correctly filters to the active date range, but the drill-down
 * shows ALL-TIME records.
 */
import { buildHiresRecords, buildOffersRecords, buildTTFRecords } from '../DataDrillDownModal';
import { calculateOutcomeMetrics } from '../../../services/metricsEngine';
import {
  Candidate,
  Requisition,
  User,
  CandidateDisposition,
  CandidateSource,
  Function as ReqFunction,
  LocationType,
  LocationRegion,
  RequisitionStatus,
  HeadcountType,
  UserRole,
} from '../../../types/entities';
import { MetricFilters } from '../../../types/metrics';

// --- Factories ---

function makeRequisition(overrides: Partial<Requisition> = {}): Requisition {
  return {
    req_id: 'REQ-001',
    req_title: 'Software Engineer',
    function: ReqFunction.Engineering,
    job_family: 'Engineering',
    level: 'L4',
    location_type: LocationType.Remote,
    location_region: LocationRegion.AMER,
    location_city: null,
    comp_band_min: null,
    comp_band_max: null,
    opened_at: new Date('2023-01-01'),
    closed_at: null,
    status: RequisitionStatus.Open,
    hiring_manager_id: 'HM-001',
    recruiter_id: 'REC-001',
    business_unit: null,
    headcount_type: HeadcountType.New,
    priority: null,
    candidate_slate_required: false,
    search_firm_used: false,
    ...overrides,
  };
}

function makeCandidate(overrides: Partial<Candidate> = {}): Candidate {
  return {
    candidate_id: 'CAND-001',
    name: 'Test Candidate',
    req_id: 'REQ-001',
    source: CandidateSource.Sourced,
    applied_at: new Date('2023-02-01'),
    first_contacted_at: null,
    current_stage: 'Hired',
    current_stage_entered_at: null,
    disposition: CandidateDisposition.Active,
    hired_at: null,
    offer_extended_at: null,
    offer_accepted_at: null,
    ...overrides,
  };
}

function makeUser(overrides: Partial<User> = {}): User {
  return {
    user_id: 'REC-001',
    name: 'Test Recruiter',
    role: UserRole.Recruiter,
    team: null,
    manager_user_id: null,
    email: null,
    ...overrides,
  };
}

// --- Test Data ---

// 3 hires in 2023 (outside current date range)
const oldHires: Candidate[] = [
  makeCandidate({
    candidate_id: 'CAND-OLD-1',
    req_id: 'REQ-001',
    disposition: CandidateDisposition.Hired,
    hired_at: new Date('2023-05-15'),
    offer_extended_at: new Date('2023-05-01'),
    offer_accepted_at: new Date('2023-05-10'),
  }),
  makeCandidate({
    candidate_id: 'CAND-OLD-2',
    req_id: 'REQ-001',
    disposition: CandidateDisposition.Hired,
    hired_at: new Date('2023-06-20'),
    offer_extended_at: new Date('2023-06-10'),
    offer_accepted_at: new Date('2023-06-15'),
  }),
  makeCandidate({
    candidate_id: 'CAND-OLD-3',
    req_id: 'REQ-001',
    disposition: CandidateDisposition.Hired,
    hired_at: new Date('2023-07-01'),
    offer_extended_at: new Date('2023-06-25'),
    offer_accepted_at: new Date('2023-06-28'),
  }),
];

// 1 hire in Q1 2026 (inside current date range)
const recentHire: Candidate = makeCandidate({
  candidate_id: 'CAND-NEW-1',
  req_id: 'REQ-001',
  disposition: CandidateDisposition.Hired,
  hired_at: new Date('2026-01-20'),
  offer_extended_at: new Date('2026-01-10'),
  offer_accepted_at: new Date('2026-01-15'),
});

// Active candidate (not hired)
const activeCand: Candidate = makeCandidate({
  candidate_id: 'CAND-ACTIVE',
  req_id: 'REQ-001',
  disposition: CandidateDisposition.Active,
});

const allCandidates = [...oldHires, recentHire, activeCand];
const requisitions = [makeRequisition()];
const users = [makeUser()];

// Date range: Q1 2026
const q1_2026_filter: MetricFilters = {
  dateRange: {
    startDate: new Date('2026-01-01'),
    endDate: new Date('2026-03-31'),
  },
  useWeighted: false,
  normalizeByLoad: false,
};

describe('Drill-down date-range consistency with KPI', () => {
  describe('Hires', () => {
    it('KPI counts only hires within the date range', () => {
      const outcome = calculateOutcomeMetrics(allCandidates, requisitions, q1_2026_filter);
      // Only recentHire (2026-01-20) is in Q1 2026
      expect(outcome.hires).toBe(1);
    });

    it('drill-down records should match the KPI date-range filter', () => {
      const records = buildHiresRecords(allCandidates, requisitions, users, undefined, q1_2026_filter);
      // Should only include hires within Q1 2026, not all-time hires
      expect(records).toHaveLength(1);
      expect(records[0].candidateId).toBe('CAND-NEW-1');
    });

    it('drill-down without a filter returns all hires (backward compat)', () => {
      const records = buildHiresRecords(allCandidates, requisitions, users);
      // Without filter, all 4 hires should be returned
      expect(records).toHaveLength(4);
    });
  });

  describe('Offers', () => {
    it('KPI counts only offers within the date range', () => {
      const outcome = calculateOutcomeMetrics(allCandidates, requisitions, q1_2026_filter);
      // Only recentHire has offer_extended_at in Q1 2026
      expect(outcome.offersExtended).toBe(1);
    });

    it('drill-down records should match the KPI date-range filter', () => {
      const records = buildOffersRecords(allCandidates, requisitions, users, q1_2026_filter);
      expect(records).toHaveLength(1);
      expect(records[0].candidateId).toBe('CAND-NEW-1');
    });

    it('drill-down without a filter returns all offers (backward compat)', () => {
      const records = buildOffersRecords(allCandidates, requisitions, users);
      // All 4 candidates with offer_extended_at
      expect(records).toHaveLength(4);
    });
  });

  describe('TTF (Time to Fill)', () => {
    it('drill-down records should match the KPI date-range filter', () => {
      const records = buildTTFRecords(allCandidates, requisitions, users, q1_2026_filter);
      expect(records).toHaveLength(1);
      expect(records[0].candidateId).toBe('CAND-NEW-1');
    });

    it('drill-down without a filter returns all hires (backward compat)', () => {
      const records = buildTTFRecords(allCandidates, requisitions, users);
      expect(records).toHaveLength(4);
    });
  });

  describe('Edge cases', () => {
    it('all hires outside date range → KPI and drill-down both return 0', () => {
      // Only old hires, filter to Q1 2026
      const outcome = calculateOutcomeMetrics(oldHires, requisitions, q1_2026_filter);
      const records = buildHiresRecords(oldHires, requisitions, users, undefined, q1_2026_filter);

      expect(outcome.hires).toBe(0);
      expect(records).toHaveLength(0);
    });

    it('hired_at is null → excluded from both KPI and drill-down', () => {
      const nullHire = makeCandidate({
        candidate_id: 'CAND-NULL',
        disposition: CandidateDisposition.Hired,
        hired_at: null,
      });
      const candidates = [nullHire];

      const outcome = calculateOutcomeMetrics(candidates, requisitions, q1_2026_filter);
      const records = buildHiresRecords(candidates, requisitions, users, undefined, q1_2026_filter);

      expect(outcome.hires).toBe(0);
      expect(records).toHaveLength(0);
    });
  });
});
