/**
 * Selector Migration Validation Tests
 *
 * Verifies that downstream consumers using enrichment selectors produce
 * correct results matching the plan's validation checks.
 */
import {
  isEffectiveHire,
  isOpenReq,
  looksFinishedReason,
  getNormalizedSource,
  getActiveRecruiters,
  getOpenReqs,
  getEffectiveHires,
  getRecruitedHires,
} from '../selectors';
import {
  Candidate,
  User,
  Requisition,
  CandidateDisposition,
  CandidateSource,
  RequisitionStatus,
  UserRole,
  LocationType,
  LocationRegion,
  HeadcountType,
} from '../../../types';

// ===== FACTORIES =====

function makeCandidate(overrides: Partial<Candidate> = {}): Candidate {
  return {
    candidate_id: 'c-1',
    name: 'Test',
    req_id: 'r-1',
    source: CandidateSource.Sourced,
    applied_at: new Date('2025-01-01'),
    first_contacted_at: null,
    current_stage: 'APPLIED',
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
    user_id: 'u-1',
    name: 'Recruiter',
    role: UserRole.Recruiter,
    team: null,
    manager_user_id: null,
    email: null,
    ...overrides,
  };
}

function makeReq(overrides: Partial<Requisition> = {}): Requisition {
  return {
    req_id: 'r-1',
    req_title: 'Test',
    function: 'Engineering',
    job_family: 'Backend',
    level: 'IC3',
    location_type: LocationType.Remote,
    location_region: LocationRegion.AMER,
    location_city: null,
    comp_band_min: null,
    comp_band_max: null,
    opened_at: new Date('2025-01-01'),
    closed_at: null,
    status: RequisitionStatus.Open,
    hiring_manager_id: 'hm-1',
    recruiter_id: 'u-1',
    business_unit: null,
    headcount_type: HeadcountType.New,
    priority: null,
    target_start_date: null,
    candidate_slate_required: false,
    search_firm_used: false,
    ...overrides,
  };
}

// ===== VALIDATION: Hire classification =====

describe('Import validation: hire classification', () => {
  it('excludes candidates with erroneous hire dates from effective hires', () => {
    const candidates = [
      makeCandidate({
        candidate_id: 'c-declined',
        is_hire: false,
        has_erroneous_hire_date: true,
        hired_at: new Date('2025-03-01'),
        disposition: CandidateDisposition.Hired,
      }),
      makeCandidate({
        candidate_id: 'c-real-hire',
        is_hire: true,
        hired_at: new Date('2025-03-01'),
        disposition: CandidateDisposition.Hired,
      }),
    ];
    const hires = getEffectiveHires(candidates);
    expect(hires).toHaveLength(1);
    expect(hires[0].candidate_id).toBe('c-real-hire');
  });

  it('isEffectiveHire returns false for offer-declined with hire_date', () => {
    const c = makeCandidate({
      is_hire: false,
      has_erroneous_hire_date: true,
      hired_at: new Date('2025-03-01'),
      disposition: CandidateDisposition.Hired,
    });
    expect(isEffectiveHire(c)).toBe(false);
  });

  it('falls back to disposition when enrichment has not run (is_hire undefined)', () => {
    const c = makeCandidate({
      disposition: CandidateDisposition.Hired,
    });
    expect(isEffectiveHire(c)).toBe(true);
  });

  it('hired count < offer count when erroneous hires excluded', () => {
    const candidates = [
      // 3 offers extended
      makeCandidate({ candidate_id: 'c-1', offer_extended_at: new Date('2025-02-01'), is_hire: true, hired_at: new Date('2025-03-01') }),
      makeCandidate({ candidate_id: 'c-2', offer_extended_at: new Date('2025-02-15'), is_hire: false, has_erroneous_hire_date: true, hired_at: new Date('2025-03-01') }),
      makeCandidate({ candidate_id: 'c-3', offer_extended_at: new Date('2025-02-20'), is_hire: true, hired_at: new Date('2025-03-15') }),
    ];
    const offers = candidates.filter(c => c.offer_extended_at);
    const hires = getEffectiveHires(candidates);
    expect(hires.length).toBeLessThan(offers.length);
  });
});

// ===== VALIDATION: Source bucketing =====

describe('Import validation: source bucketing', () => {
  it('null source maps to Unknown, never Sourced', () => {
    const c = makeCandidate({ source: null as any, normalized_source_category: 'Unknown' });
    expect(getNormalizedSource(c)).toBe('Unknown');
    expect(getNormalizedSource(c)).not.toBe('Sourced');
  });

  it('uses normalized_source_category when enrichment has run', () => {
    const c = makeCandidate({ source: 'LinkedIn', normalized_source_category: 'Applied (Job Board)' });
    expect(getNormalizedSource(c)).toBe('Applied (Job Board)');
  });

  it('falls back to raw source when enrichment has not run', () => {
    const c = makeCandidate({ source: 'LinkedIn' });
    expect(getNormalizedSource(c)).toBe('LinkedIn');
  });

  it('excludes null-source ONB records from Sourced bucket', () => {
    const candidates = [
      makeCandidate({ candidate_id: 'c-1', source: null as any, normalized_source_category: 'Unknown' }),
      makeCandidate({ candidate_id: 'c-2', source: 'Recruiter Submission', normalized_source_category: 'Sourced' }),
    ];
    const sourcedOnly = candidates.filter(c => getNormalizedSource(c) === 'Sourced');
    expect(sourcedOnly).toHaveLength(1);
    expect(sourcedOnly[0].candidate_id).toBe('c-2');
  });
});

// ===== VALIDATION: Active recruiters =====

describe('Import validation: active recruiters', () => {
  it('filters to only active recruiters when enrichment has run', () => {
    const users = [
      makeUser({ user_id: 'u-1', recruiter_status: 'active' }),
      makeUser({ user_id: 'u-2', recruiter_status: 'active' }),
      makeUser({ user_id: 'u-3', recruiter_status: 'inactive' }),
      makeUser({ user_id: 'u-4', recruiter_status: 'active' }),
      // many more inactive...
      ...Array.from({ length: 100 }, (_, i) =>
        makeUser({ user_id: `u-inactive-${i}`, recruiter_status: 'inactive' })
      ),
    ];
    const active = getActiveRecruiters(users);
    expect(active).toHaveLength(3);
    expect(active.map(u => u.user_id)).toEqual(['u-1', 'u-2', 'u-4']);
  });

  it('returns all users when enrichment has not run (no recruiter_status)', () => {
    const users = [
      makeUser({ user_id: 'u-1' }),
      makeUser({ user_id: 'u-2' }),
      makeUser({ user_id: 'u-3' }),
    ];
    const active = getActiveRecruiters(users);
    expect(active).toHaveLength(3);
  });
});

// ===== VALIDATION: Open reqs =====

describe('Import validation: open reqs', () => {
  // One rule on every page: the ATS says Open. inferred_status never removes
  // an Open req (it is flagged "looks finished" instead) and never adds a
  // closed one.
  it('counts the reqs the ATS marks Open, whatever enrichment inferred', () => {
    const reqs = [
      makeReq({ req_id: 'r-1', status: RequisitionStatus.Open, inferred_status: 'open' }),
      makeReq({ req_id: 'r-2', status: RequisitionStatus.Open, inferred_status: 'closed_filled' }),
      makeReq({ req_id: 'r-3', status: RequisitionStatus.Open, inferred_status: 'stale' }),
      makeReq({ req_id: 'r-4', status: RequisitionStatus.Closed, inferred_status: 'open' }),
    ];
    const open = getOpenReqs(reqs);
    expect(open.map(r => r.req_id)).toEqual(['r-1', 'r-2', 'r-3']);
  });

  it('keeps a stale req the ATS still calls Open in the count, and flags it', () => {
    const stale = makeReq({ req_id: 'r-stale', inferred_status: 'stale', status: RequisitionStatus.Open });
    expect(getOpenReqs([stale])).toHaveLength(1);
    expect(looksFinishedReason(stale)).toBe('idle');
  });

  it('does not count a req on hold', () => {
    expect(getOpenReqs([makeReq({ req_id: 'r-hold', status: RequisitionStatus.OnHold, inferred_status: 'hold' })])).toHaveLength(0);
  });

  it('falls back to RequisitionStatus.Open when no inferred_status', () => {
    const reqs = [
      makeReq({ req_id: 'r-1', status: RequisitionStatus.Open }),
      makeReq({ req_id: 'r-2', status: RequisitionStatus.Closed }),
    ];
    const open = getOpenReqs(reqs);
    expect(open).toHaveLength(1);
    expect(open[0].req_id).toBe('r-1');
  });

  it('isOpenReq predicate works for inline filtering', () => {
    expect(isOpenReq(makeReq({ status: RequisitionStatus.Open, inferred_status: 'open' }))).toBe(true);
    expect(isOpenReq(makeReq({ status: RequisitionStatus.Open, inferred_status: 'stale' }))).toBe(true);
    expect(isOpenReq(makeReq({ status: RequisitionStatus.Open, inferred_status: 'closed_filled' }))).toBe(true);
    expect(isOpenReq(makeReq({ status: RequisitionStatus.Open }))).toBe(true);
    expect(isOpenReq(makeReq({ status: RequisitionStatus.Closed }))).toBe(false);
    expect(isOpenReq(makeReq({ status: RequisitionStatus.Closed, inferred_status: 'open' }))).toBe(false);
    expect(isOpenReq(makeReq({ status: RequisitionStatus.OnHold }))).toBe(false);
  });
});

// ===== VALIDATION: Recruited hires =====

describe('Import validation: recruited hires', () => {
  it('only includes candidates with is_recruited_hire=true', () => {
    const candidates = [
      makeCandidate({ candidate_id: 'c-recruited', is_recruited_hire: true, is_hire: true }),
      makeCandidate({ candidate_id: 'c-acquisition', is_recruited_hire: false, is_hire: true }),
      makeCandidate({ candidate_id: 'c-active', is_recruited_hire: undefined }),
    ];
    const recruited = getRecruitedHires(candidates);
    expect(recruited).toHaveLength(1);
    expect(recruited[0].candidate_id).toBe('c-recruited');
  });

  it('acquisition hires excluded from recruited hires', () => {
    const c = makeCandidate({
      is_recruited_hire: false,
      is_hire: true,
      hire_type: 'acquisition',
    });
    expect(getRecruitedHires([c])).toHaveLength(0);
  });
});
