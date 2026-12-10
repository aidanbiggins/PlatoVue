// The Pipeline health card opens the rows behind each number, so the service
// keeps them beside the count: each median's stays (one per observation, the
// same numbers the median is taken over), each pass rate's entered and passed
// candidates, and the hires behind median time to fill.

import { calculatePipelineHealth } from '../pipelineBenchmarkService';
import { DEFAULT_CONFIG } from '../../types/config';
import {
  CandidateDisposition,
  CanonicalStage,
  EventType,
  Function as ReqFunction,
  HeadcountType,
  LocationRegion,
  LocationType,
  RequisitionStatus,
} from '../../types/entities';
import type { Candidate, Event, Requisition } from '../../types/entities';
import type { MetricFilters } from '../../types';

const req: Requisition = {
  req_id: 'REQ-1', req_title: 'Software Engineer', function: ReqFunction.Engineering, job_family: 'Backend', level: 'L4',
  location_type: LocationType.Remote, location_region: LocationRegion.AMER, location_city: null,
  comp_band_min: null, comp_band_max: null, opened_at: new Date('2024-01-01'), closed_at: null, status: RequisitionStatus.Open,
  hiring_manager_id: 'HM-1', recruiter_id: 'REC-1', business_unit: 'Product', headcount_type: HeadcountType.New,
  priority: null, target_start_date: null, candidate_slate_required: false, search_firm_used: false,
};

const candidate = (id: string, overrides: Partial<Candidate> = {}): Candidate => ({
  candidate_id: id, name: null, req_id: 'REQ-1', source: 'Referral', applied_at: new Date('2024-01-05'),
  first_contacted_at: null, current_stage: 'Screen', current_stage_entered_at: new Date('2024-01-10'),
  disposition: CandidateDisposition.Active, hired_at: null, offer_extended_at: null, offer_accepted_at: null,
  ...overrides,
});

let seq = 0;
const event = (candidate_id: string, to_stage: CanonicalStage, at: string): Event => ({
  event_id: `EV-${++seq}`, candidate_id, req_id: 'REQ-1', event_type: EventType.STAGE_CHANGE,
  from_stage: null, to_stage, actor_user_id: 'REC-1', event_at: new Date(at),
} as Event);

const filter: MetricFilters = {
  dateRange: { startDate: new Date('2024-01-01'), endDate: new Date('2024-12-31') },
  useWeighted: false,
  normalizeByLoad: false,
};

describe('calculatePipelineHealth keeps the rows behind each number', () => {
  const candidates = [
    candidate('C1'),
    candidate('C2'),
    candidate('C3'),
    candidate('H1', { hired_at: new Date('2024-03-01'), disposition: CandidateDisposition.Hired, current_stage: 'Hired' }),
  ];
  const events = [
    event('C1', CanonicalStage.SCREEN, '2024-02-01'),
    event('C1', CanonicalStage.HM_SCREEN, '2024-02-11'),
    event('C2', CanonicalStage.SCREEN, '2024-02-01'),
    event('C2', CanonicalStage.REJECTED, '2024-02-05'),
    event('C3', CanonicalStage.SCREEN, '2024-02-01'),
  ];
  const summary = calculatePipelineHealth([req], candidates, events, [], [], DEFAULT_CONFIG, filter);
  const screen = summary.stagePerformance.find(s => s.stage === CanonicalStage.SCREEN)!;

  it('a median carries one stay per observation, with the same days', () => {
    expect(screen.durationStays?.map(s => [s.candidateId, s.days])).toEqual([['C1', 10], ['C2', 4]]);
    expect(screen.durationStays?.length).toBe(screen.durationSampleSize);
    expect(screen.actualMedianDays).toBe(7);
    expect(screen.durationStays?.[0].enteredAt).toEqual(new Date('2024-02-01'));
  });

  it('a pass rate carries the candidates who entered and those who passed', () => {
    expect(screen.enteredIds?.slice().sort()).toEqual(['C1', 'C2', 'C3']);
    expect(screen.enteredIds?.length).toBe(screen.candidatesEntered);
    expect(screen.passedIds).toEqual(['C1']);
    expect(screen.passedIds?.length).toBe(screen.candidatesPassed);
  });

  it('time to fill carries the measured hires', () => {
    expect(summary.ttfMeasuredIds).toEqual(['H1']);
    expect(summary.ttfMeasuredIds?.length).toBe(summary.sampleSize);
    expect(summary.ttfNotMeasurableIds).toEqual([]);
  });
});
