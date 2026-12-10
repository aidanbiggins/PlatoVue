// Regression tests for pipelineBenchmarkService filter boundary.
//
// Motivated by W1 post-commit adversarial review: after Requisition.job_family
// was widened to `string | null`, the job-family filter retained a lenient
// `req.job_family && ...` clause that silently let null-family reqs pass every
// jobFamilies filter. That contaminated filtered cohorts (stage TTF, health
// scoring) with records that explicitly lacked the cohort key. These tests
// lock in strict exclusion for null cohort keys.

import { matchesFilters } from '../pipelineBenchmarkService';
import {
  Requisition,
  RequisitionStatus,
  LocationType,
  LocationRegion,
  HeadcountType,
  Function,
} from '../../types/entities';
import type { MetricFilters } from '../../types';

function createReq(overrides: Partial<Requisition> = {}): Requisition {
  return {
    req_id: 'REQ-001',
    req_title: 'Software Engineer',
    function: Function.Engineering,
    job_family: 'Backend',
    level: 'L4',
    location_type: LocationType.Remote,
    location_region: LocationRegion.AMER,
    location_city: null,
    comp_band_min: null,
    comp_band_max: null,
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

function baseFilter(overrides: Partial<MetricFilters> = {}): MetricFilters {
  return {
    dateRange: { startDate: new Date('2024-01-01'), endDate: new Date('2025-12-31') },
    useWeighted: false,
    normalizeByLoad: false,
    ...overrides,
  };
}

describe('pipelineBenchmarkService — matchesFilters null cohort-key handling', () => {
  it('excludes req with null job_family when jobFamilies filter is active', () => {
    const req = createReq({ job_family: null });
    const filter = baseFilter({ jobFamilies: ['Backend'] });
    expect(matchesFilters(req, filter)).toBe(false);
  });

  it('includes req with matching job_family when jobFamilies filter is active', () => {
    const req = createReq({ job_family: 'Backend' });
    const filter = baseFilter({ jobFamilies: ['Backend'] });
    expect(matchesFilters(req, filter)).toBe(true);
  });

  it('excludes req with non-matching job_family when jobFamilies filter is active', () => {
    const req = createReq({ job_family: 'Frontend' });
    const filter = baseFilter({ jobFamilies: ['Backend'] });
    expect(matchesFilters(req, filter)).toBe(false);
  });

  it('includes req with null job_family when no jobFamilies filter is active', () => {
    // Null values are only rejected when a cohort is actively being selected.
    // If no filter is set, the req is not being bucketed and should flow through.
    const req = createReq({ job_family: null });
    const filter = baseFilter();
    expect(matchesFilters(req, filter)).toBe(true);
  });

  it('excludes req with null function when functions filter is active', () => {
    const req = createReq({ function: null });
    const filter = baseFilter({ functions: ['Engineering'] });
    expect(matchesFilters(req, filter)).toBe(false);
  });

  it('excludes req with null level when levels filter is active', () => {
    const req = createReq({ level: null });
    const filter = baseFilter({ levels: ['L4'] });
    expect(matchesFilters(req, filter)).toBe(false);
  });
});
