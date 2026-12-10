// Dimensional filter boundary: business unit + the "Unspecified" sentinel.
//
// Two regressions are locked in here:
//  1. There was no business-unit filter at all, so a leader who owns one org
//     (OMEGA, ALPHA) could not narrow the app to it.
//  2. A req with no value on a dimension was unreachable. The Function
//     dropdown rendered the literal string "null (55)" and selecting it
//     matched nothing, so 55 reqs could never be isolated. Missing values now
//     travel under UNSPECIFIED_FILTER_VALUE and match only when that sentinel
//     is selected — a null is still a null, never silently folded into a
//     named cohort.

import { reqMatchesMetricFilters } from '../metricsEngine';
import { reqMatchesFilters } from '../filterUtils';
import { matchesFilters as benchmarkMatchesFilters } from '../pipelineBenchmarkService';
import {
  MetricFilters,
  UNSPECIFIED_FILTER_VALUE,
  matchesDimensionFilter,
  dimensionFilterValue,
} from '../../types';
import {
  Requisition,
  RequisitionStatus,
  LocationType,
  LocationRegion,
  HeadcountType,
  Function,
} from '../../types/entities';

function createReq(overrides: Partial<Requisition> = {}): Requisition {
  return {
    req_id: 'REQ-001',
    req_title: 'Process Engineer',
    function: Function.Engineering,
    job_family: 'Backend',
    level: 'L4',
    location_type: LocationType.Onsite,
    location_region: LocationRegion.AMER,
    location_city: null,
    comp_band_min: null,
    comp_band_max: null,
    opened_at: new Date('2026-01-01'),
    closed_at: null,
    status: RequisitionStatus.Open,
    hiring_manager_id: 'HM-001',
    recruiter_id: 'REC-001',
    business_unit: 'ALPHA',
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
    dateRange: { startDate: new Date('2026-01-01'), endDate: new Date('2026-12-31') },
    useWeighted: false,
    normalizeByLoad: false,
    ...overrides,
  };
}

describe('matchesDimensionFilter', () => {
  it('passes everything when nothing is selected', () => {
    expect(matchesDimensionFilter('ALPHA', undefined)).toBe(true);
    expect(matchesDimensionFilter(null, [])).toBe(true);
  });

  it('matches an exact value', () => {
    expect(matchesDimensionFilter('ALPHA', ['ALPHA', 'BETA'])).toBe(true);
    expect(matchesDimensionFilter('Harbor NV', ['ALPHA', 'BETA'])).toBe(false);
  });

  it('treats null, undefined and empty string as Unspecified', () => {
    expect(matchesDimensionFilter(null, [UNSPECIFIED_FILTER_VALUE])).toBe(true);
    expect(matchesDimensionFilter(undefined, [UNSPECIFIED_FILTER_VALUE])).toBe(true);
    expect(matchesDimensionFilter('', [UNSPECIFIED_FILTER_VALUE])).toBe(true);
  });

  it('never folds a missing value into a named cohort', () => {
    expect(matchesDimensionFilter(null, ['ALPHA'])).toBe(false);
    expect(matchesDimensionFilter('ALPHA', [UNSPECIFIED_FILTER_VALUE])).toBe(false);
  });

  it('normalizes missing values onto the sentinel', () => {
    expect(dimensionFilterValue(null)).toBe(UNSPECIFIED_FILTER_VALUE);
    expect(dimensionFilterValue('')).toBe(UNSPECIFIED_FILTER_VALUE);
    expect(dimensionFilterValue('BETA')).toBe('BETA');
  });
});

describe('reqMatchesMetricFilters — businessUnits', () => {
  it('includes a req in a selected business unit', () => {
    expect(reqMatchesMetricFilters(createReq({ business_unit: 'BETA' }), baseFilter({ businessUnits: ['BETA'] }))).toBe(true);
  });

  it('excludes a req in another business unit', () => {
    expect(reqMatchesMetricFilters(createReq({ business_unit: 'ALPHA' }), baseFilter({ businessUnits: ['BETA'] }))).toBe(false);
  });

  it('excludes a req with no business unit when a named unit is selected', () => {
    expect(reqMatchesMetricFilters(createReq({ business_unit: null }), baseFilter({ businessUnits: ['BETA'] }))).toBe(false);
  });

  it('includes a req with no business unit when Unspecified is selected', () => {
    expect(
      reqMatchesMetricFilters(createReq({ business_unit: null }), baseFilter({ businessUnits: [UNSPECIFIED_FILTER_VALUE] }))
    ).toBe(true);
  });

  it('leaves every req alone when no business unit is selected', () => {
    expect(reqMatchesMetricFilters(createReq({ business_unit: null }), baseFilter())).toBe(true);
    expect(reqMatchesMetricFilters(createReq({ business_unit: 'ALPHA' }), baseFilter())).toBe(true);
  });

  it('combines with the other dimensions (AND, not OR)', () => {
    const req = createReq({ business_unit: 'BETA', function: Function.Engineering });
    expect(reqMatchesMetricFilters(req, baseFilter({ businessUnits: ['BETA'], functions: ['Engineering'] }))).toBe(true);
    expect(reqMatchesMetricFilters(req, baseFilter({ businessUnits: ['BETA'], functions: ['Sales'] }))).toBe(false);
  });
});

describe('reqMatchesMetricFilters — Unspecified across every dimension', () => {
  it('selects reqs with a null function', () => {
    const filter = baseFilter({ functions: [UNSPECIFIED_FILTER_VALUE] });
    expect(reqMatchesMetricFilters(createReq({ function: null }), filter)).toBe(true);
    expect(reqMatchesMetricFilters(createReq({ function: Function.Engineering }), filter)).toBe(false);
  });

  it('selects reqs with a null job family', () => {
    const filter = baseFilter({ jobFamilies: [UNSPECIFIED_FILTER_VALUE] });
    expect(reqMatchesMetricFilters(createReq({ job_family: null }), filter)).toBe(true);
    expect(reqMatchesMetricFilters(createReq({ job_family: 'Backend' }), filter)).toBe(false);
  });

  it('selects reqs with a null level', () => {
    const filter = baseFilter({ levels: [UNSPECIFIED_FILTER_VALUE] });
    expect(reqMatchesMetricFilters(createReq({ level: null }), filter)).toBe(true);
    expect(reqMatchesMetricFilters(createReq({ level: 'L4' }), filter)).toBe(false);
  });

  it('selects reqs with a blank region', () => {
    const filter = baseFilter({ regions: [UNSPECIFIED_FILTER_VALUE] });
    expect(reqMatchesMetricFilters(createReq({ location_region: '' }), filter)).toBe(true);
    expect(reqMatchesMetricFilters(createReq({ location_region: LocationRegion.AMER }), filter)).toBe(false);
  });

  it('mixes a named value with Unspecified in one selection', () => {
    const filter = baseFilter({ businessUnits: ['BETA', UNSPECIFIED_FILTER_VALUE] });
    expect(reqMatchesMetricFilters(createReq({ business_unit: 'BETA' }), filter)).toBe(true);
    expect(reqMatchesMetricFilters(createReq({ business_unit: null }), filter)).toBe(true);
    expect(reqMatchesMetricFilters(createReq({ business_unit: 'ALPHA' }), filter)).toBe(false);
  });
});

describe('the other filter boundaries agree with the metrics engine', () => {
  const cases: Array<[string, MetricFilters, Partial<Requisition>, boolean]> = [
    ['named business unit matches', baseFilter({ businessUnits: ['BETA'] }), { business_unit: 'BETA' }, true],
    ['named business unit excludes', baseFilter({ businessUnits: ['BETA'] }), { business_unit: 'ALPHA' }, false],
    ['Unspecified matches a null unit', baseFilter({ businessUnits: [UNSPECIFIED_FILTER_VALUE] }), { business_unit: null }, true],
    ['Unspecified matches a null function', baseFilter({ functions: [UNSPECIFIED_FILTER_VALUE] }), { function: null }, true],
  ];

  it.each(cases)('%s', (_label, filter, overrides, expected) => {
    const req = createReq(overrides);
    expect(reqMatchesMetricFilters(req, filter)).toBe(expected);
    expect(reqMatchesFilters(req, filter)).toBe(expected);
    expect(benchmarkMatchesFilters(req, filter)).toBe(expected);
  });
});

describe('hiringManagerIds — any assigned manager, on every boundary', () => {
  it('matches a requisition through a secondary hiring manager on the metrics engine and filterUtils alike', () => {
    const req = createReq({ hiring_manager_id: 'gh-hm-1', raw_data: { hiring_manager_ids: ['gh-hm-1', 'gh-hm-2'] } } as Partial<Requisition>);
    const filters = { hiringManagerIds: ['gh-hm-2'] } as unknown as MetricFilters;
    expect(reqMatchesMetricFilters(req, filters)).toBe(true);
    expect(reqMatchesFilters(req, filters)).toBe(true);
    const other = { hiringManagerIds: ['gh-hm-9'] } as unknown as MetricFilters;
    expect(reqMatchesMetricFilters(req, other)).toBe(false);
    expect(reqMatchesFilters(req, other)).toBe(false);
  });
});

describe('costCenters — the Greenhouse cost center is its own cut beside business unit', () => {
  it('includes, excludes and treats a missing cost center as Unspecified, in every matcher', () => {
    const finance = createReq({ business_unit: 'BETA', cost_center: 'Finance' } as any);
    const eng = createReq({ business_unit: 'BETA', cost_center: 'Engineering - BETA' } as any);
    const none = createReq({ business_unit: 'BETA' } as any);
    for (const match of [reqMatchesMetricFilters, reqMatchesFilters, benchmarkMatchesFilters] as Array<(r: any, f: any) => boolean>) {
      expect(match(finance, baseFilter({ costCenters: ['Finance'] }))).toBe(true);
      expect(match(eng, baseFilter({ costCenters: ['Finance'] }))).toBe(false);
      expect(match(none, baseFilter({ costCenters: ['Finance'] }))).toBe(false);
      expect(match(none, baseFilter({ costCenters: [UNSPECIFIED_FILTER_VALUE] }))).toBe(true);
      // AND with business unit: an BETA Finance role is out of "BETA engineering".
      expect(match(finance, baseFilter({ businessUnits: ['BETA'], costCenters: ['Engineering - BETA'] }))).toBe(false);
      expect(match(eng, baseFilter({ businessUnits: ['BETA'], costCenters: ['Engineering - BETA'] }))).toBe(true);
    }
  });
});
