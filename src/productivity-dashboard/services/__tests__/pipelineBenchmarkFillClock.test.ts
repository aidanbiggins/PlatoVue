// Pipeline health time-to-fill tests.
//
// The card used to run its own formula — `median(hired_at - req.opened_at) || 0`
// — which produced two faults at once:
//   1. it measured from the job-level open date, which ratchets forward in the
//      ATS, so the same org and window read 40d here beside 49d on the Command
//      Center;
//   2. `|| 0` turned "no hire could be measured" into a literal 0d fill time,
//      which then graded as the best possible result.
//
// Both are now the shared definition in services/fillClock.ts, and an
// unmeasurable window stays null all the way to the summary.

import { calculatePipelineHealth } from '../pipelineBenchmarkService';
import { DEFAULT_CONFIG } from '../../types/config';
import { DEFAULT_PIPELINE_BENCHMARKS } from '../../types/pipelineTypes';
import {
  CandidateDisposition,
  HeadcountType,
  LocationRegion,
  LocationType,
  RequisitionStatus,
  Function as ReqFunction,
} from '../../types/entities';
import type { Candidate, Event, Requisition } from '../../types/entities';
import type { MetricFilters } from '../../types';

const d = (s: string) => new Date(`${s}T12:00:00Z`);

function makeReq(overrides: Partial<Requisition> = {}): Requisition {
  return {
    req_id: 'REQ-1',
    req_title: 'Software Engineer',
    function: ReqFunction.Engineering,
    job_family: 'Backend',
    level: 'L4',
    location_type: LocationType.Remote,
    location_region: LocationRegion.AMER,
    location_city: null,
    comp_band_min: null,
    comp_band_max: null,
    opened_at: d('2024-01-01'),
    closed_at: null,
    status: RequisitionStatus.Open,
    hiring_manager_id: 'HM-1',
    recruiter_id: 'REC-1',
    business_unit: 'Product',
    headcount_type: HeadcountType.New,
    priority: null,
    target_start_date: null,
    candidate_slate_required: false,
    search_firm_used: false,
    ...overrides,
  };
}

function makeHire(overrides: Partial<Candidate> = {}): Candidate {
  return {
    candidate_id: 'gh-app-111',
    name: null,
    req_id: 'REQ-1',
    source: 'Referral',
    applied_at: d('2024-02-01'),
    first_contacted_at: null,
    current_stage: 'Hired',
    current_stage_entered_at: null,
    disposition: CandidateDisposition.Hired,
    hired_at: d('2024-03-01'),
    offer_extended_at: null,
    offer_accepted_at: null,
    ...overrides,
  };
}

const filter: MetricFilters = {
  dateRange: { startDate: d('2024-01-01'), endDate: d('2024-12-31') },
  useWeighted: false,
  normalizeByLoad: false,
};

function health(reqs: Requisition[], cands: Candidate[], events: Event[] = []) {
  return calculatePipelineHealth(reqs, cands, events, [], [], DEFAULT_CONFIG, filter);
}

describe('calculatePipelineHealth — time to fill', () => {
  it('reports null, never 0, when no hire has an ATS-supplied start', () => {
    // The job open date is AFTER the application, so it cannot be this search's
    // start, and the job carries no opening records. Nothing is measurable.
    const req = makeReq({ opened_at: d('2024-02-20') });
    const summary = health([req], [makeHire()]);

    expect(summary.actualMedianTTF).toBeNull();
    expect(summary.actualMedianTTF).not.toBe(0);
    expect(summary.ttfVariance).toBeNull();
    expect(summary.ttfStatus).toBe('no-data');
    expect(summary.sampleSize).toBe(0);
  });

  it('claims no verdict when nothing at all could be graded', () => {
    // Same unmeasurable hire, and no stage events either. The old code scored
    // 100 / "ahead" here: the 0d fill time graded ahead and every ungraded
    // stage cost nothing.
    const summary = health([makeReq({ opened_at: d('2024-02-20') })], [makeHire()]);

    expect(summary.healthScore).toBeNull();
    expect(summary.overallStatus).toBe('no-data');
    expect(summary.overallStatus).not.toBe('ahead');
  });

  it('measures from the opening the hire filled, not the job open date', () => {
    // Greenhouse moved the job-level date to 2024-06-01, well after the hire.
    // The opening that application 111 filled says 2024-01-11 → 50 days.
    const req = makeReq({
      opened_at: d('2024-06-01'),
      first_opening_opened_at: d('2024-01-11'),
      openings_count: 2,
      raw_data: {
        openings: [
          { opened_at: '2024-01-11T12:00:00Z', application_id: 111 },
          { opened_at: '2024-05-01T12:00:00Z', application_id: 222 },
        ],
      },
    });
    const summary = health([req], [makeHire({ candidate_id: 'gh-app-111', hired_at: d('2024-03-01') })]);

    expect(summary.actualMedianTTF).toBe(50);
    expect(summary.sampleSize).toBe(1);
    expect(summary.ttfVariance).toBe(50 - DEFAULT_PIPELINE_BENCHMARKS.targetTotalTTF);
    expect(summary.ttfStatus).not.toBe('no-data');
  });

  it('counts only the measurable hires in the sample size', () => {
    const measurable = makeReq({ req_id: 'REQ-1', opened_at: d('2024-01-01') });
    const unmeasurable = makeReq({ req_id: 'REQ-2', opened_at: null });
    const summary = health(
      [measurable, unmeasurable],
      [
        makeHire({ candidate_id: 'gh-app-1', req_id: 'REQ-1', hired_at: d('2024-03-01') }),
        makeHire({ candidate_id: 'gh-app-2', req_id: 'REQ-2', hired_at: d('2024-03-01') }),
      ],
    );

    // 2024-01-01 → 2024-03-01 is 60 days; the second hire has no start at all.
    expect(summary.actualMedianTTF).toBe(60);
    expect(summary.sampleSize).toBe(1);
  });
});
