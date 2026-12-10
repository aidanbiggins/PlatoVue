/**
 * Weighted hires per open req, by week: each week keeps the rows behind its
 * point, so the chart can open them.
 *
 * - hireIds / hireWeights are the hires behind weightedHires and the weight
 *   each added (parallel), so the weights add up to the week's weightedHires.
 * - openReqIdsForWeek re-derives the reqs behind openReqCount with the same
 *   rule (reqOpenDuringWeek), so the list has openReqCount reqs in it.
 */
import { calculateWeeklyTrends, openReqIdsForWeek, reqOpenDuringWeek } from '../metricsEngine';
import {
  Candidate,
  CandidateDisposition,
  CandidateSource,
  HeadcountType,
  LocationRegion,
  LocationType,
  MetricFilters,
  Requisition,
  RequisitionStatus,
} from '../../types';

function makeReq(overrides: Partial<Requisition> = {}): Requisition {
  return {
    req_id: 'REQ-1',
    req_title: 'Test',
    function: 'Engineering',
    job_family: 'Software',
    level: 'IC3',
    location_type: LocationType.Remote,
    location_region: LocationRegion.AMER,
    location_city: null,
    comp_band_min: null,
    comp_band_max: null,
    opened_at: new Date('2024-01-01T00:00:00Z'),
    closed_at: null,
    status: RequisitionStatus.Open,
    hiring_manager_id: 'HM-1',
    recruiter_id: 'REC-1',
    business_unit: null,
    headcount_type: HeadcountType.New,
    priority: null,
    target_start_date: null,
    candidate_slate_required: false,
    search_firm_used: false,
    ...overrides,
  };
}

function makeHire(id: string, reqId: string, hiredAt: string): Candidate {
  return {
    candidate_id: id,
    name: 'Test',
    req_id: reqId,
    source: CandidateSource.Sourced,
    applied_at: new Date('2024-01-15T00:00:00Z'),
    first_contacted_at: null,
    current_stage: 'HIRED',
    current_stage_entered_at: new Date(hiredAt),
    disposition: CandidateDisposition.Hired,
    hired_at: new Date(hiredAt),
    offer_extended_at: null,
    offer_accepted_at: null,
  };
}

const FILTER: MetricFilters = {
  dateRange: {
    startDate: new Date('2024-02-01T00:00:00Z'),
    endDate: new Date('2024-03-31T23:59:59Z'),
  },
  useWeighted: false,
  normalizeByLoad: false,
};

const REQS = [
  makeReq({ req_id: 'REQ-1' }),
  makeReq({ req_id: 'REQ-2', level: 'IC5' }),
  // Opened after the window: open in no week.
  makeReq({ req_id: 'REQ-LATE', opened_at: new Date('2024-06-01T00:00:00Z') }),
  // Canceled reqs never count.
  makeReq({ req_id: 'REQ-CANCELED', status: RequisitionStatus.Canceled }),
  // No opened_at: never counted (STRICT).
  makeReq({ req_id: 'REQ-UNDATED', opened_at: null as unknown as Date }),
];

describe('calculateWeeklyTrends — the rows behind a week', () => {
  const complexity = new Map([['REQ-1', 1], ['REQ-2', 1.5]]);
  const hires = [makeHire('C-1', 'REQ-1', '2024-02-14T12:00:00Z'), makeHire('C-2', 'REQ-2', '2024-02-15T12:00:00Z')];
  const weeks = calculateWeeklyTrends(hires, [], REQS, FILTER, complexity);

  test('a week keeps its hires and the weight each added, summing to weightedHires', () => {
    const week = weeks.find(w => w.hires > 0)!;
    expect(week.hireIds).toEqual(['C-1', 'C-2']);
    expect(week.hireWeights).toEqual([1, 1.5]);
    expect(week.hireWeights!.reduce((a, b) => a + b, 0)).toBeCloseTo(week.weightedHires, 10);
  });

  test('a week with no hire keeps empty lists, not missing ones', () => {
    const quiet = weeks.find(w => w.hires === 0)!;
    expect(quiet.hireIds).toEqual([]);
    expect(quiet.hireWeights).toEqual([]);
  });

  test('openReqIdsForWeek lists exactly the reqs behind openReqCount', () => {
    for (const week of weeks) {
      const ids = openReqIdsForWeek(REQS, FILTER, week.weekStart);
      expect(ids).toHaveLength(week.openReqCount);
      expect(ids.sort()).toEqual(['REQ-1', 'REQ-2']);
    }
  });

  test('a req closed before the week starts is not open that week', () => {
    const closed = makeReq({ req_id: 'REQ-C', closed_at: new Date('2024-01-20T00:00:00Z'), status: RequisitionStatus.Closed });
    expect(reqOpenDuringWeek(closed, new Date('2024-02-04T00:00:00'), new Date('2024-02-10T23:59:59'))).toBe(false);
    expect(reqOpenDuringWeek(closed, new Date('2024-01-14T00:00:00'), new Date('2024-01-20T23:59:59'))).toBe(true);
  });
});
