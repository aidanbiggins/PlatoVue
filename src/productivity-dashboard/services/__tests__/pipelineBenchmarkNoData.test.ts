// Pipeline benchmark "no data" tests
//
// calculateStagePerformance used to substitute the benchmark target whenever a
// stage had no observations (`median(durations) ?? benchmark.targetDays`,
// `conversion?.passRate ?? benchmark.targetPassRate`). The stage then graded
// itself against a number copied from the target, so an empty stage rendered as
// "on target" / "ahead" and could never surface as a blocker.
//
// Missing observations must stay null and the status must be 'no-data'.

import { calculatePipelineHealth } from '../pipelineBenchmarkService';
import { DEFAULT_CONFIG } from '../../types/config';
import { DEFAULT_PIPELINE_BENCHMARKS } from '../../types/pipelineTypes';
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
    opened_at: new Date('2024-01-01'),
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

let candSeq = 0;
function makeCandidate(overrides: Partial<Candidate> = {}): Candidate {
  candSeq += 1;
  return {
    candidate_id: `CAND-${candSeq}`,
    name: null,
    req_id: 'REQ-1',
    source: 'Referral',
    applied_at: new Date('2024-01-05'),
    first_contacted_at: null,
    current_stage: 'Screen',
    current_stage_entered_at: new Date('2024-01-10'),
    disposition: CandidateDisposition.Active,
    hired_at: null,
    offer_extended_at: null,
    offer_accepted_at: null,
    ...overrides,
  };
}

let eventSeq = 0;
function makeEvent(overrides: Partial<Event> = {}): Event {
  eventSeq += 1;
  return {
    event_id: `EV-${eventSeq}`,
    candidate_id: 'CAND-1',
    req_id: 'REQ-1',
    event_type: EventType.STAGE_CHANGE,
    from_stage: null,
    to_stage: CanonicalStage.SCREEN,
    actor_user_id: 'REC-1',
    event_at: new Date('2024-01-10'),
    ...overrides,
  } as Event;
}

const filter: MetricFilters = {
  dateRange: { startDate: new Date('2024-01-01'), endDate: new Date('2024-12-31') },
  useWeighted: false,
  normalizeByLoad: false,
};

function health(reqs: Requisition[], cands: Candidate[], events: Event[]) {
  return calculatePipelineHealth(reqs, cands, events, [], [], DEFAULT_CONFIG, filter);
}

describe('calculatePipelineHealth — stages with no observations', () => {
  it('reports null (not the target) and a no-data status for an untouched stage', () => {
    const summary = health([makeReq()], [], []);

    for (const stage of summary.stagePerformance) {
      expect(stage.actualMedianDays).toBeNull();
      expect(stage.actualP25Days).toBeNull();
      expect(stage.actualP75Days).toBeNull();
      expect(stage.durationVariance).toBeNull();
      expect(stage.actualPassRate).toBeNull();
      expect(stage.passRateVariance).toBeNull();
      expect(stage.durationStatus).toBe('no-data');
      expect(stage.passRateStatus).toBe('no-data');
      expect(stage.durationSampleSize).toBe(0);
      expect(stage.passRateSampleSize).toBe(0);
    }
  });

  it('never grades an empty stage as ahead or on-track', () => {
    const summary = health([makeReq()], [], []);

    expect(summary.stagesAhead).toBe(0);
    expect(summary.stagesOnTrack).toBe(0);
    expect(summary.stagesBehind).toBe(0);
    expect(summary.stagesCritical).toBe(0);
  });

  it('raises no blocker or duration insight from a stage with no data', () => {
    const summary = health([makeReq()], [], []);

    const onsite = summary.stagePerformance.find(s => s.stage === CanonicalStage.ONSITE)!;
    expect(onsite.primaryBlocker).toBeNull();
    expect(onsite.insights.some(i => i.category === 'bottleneck')).toBe(false);
    expect(onsite.insights.some(i => i.category === 'rejection-rate')).toBe(false);
  });

  it('still grades a stage that does have observations', () => {
    const req = makeReq();
    // Two candidates sit in SCREEN for 10 days (target 3, max 7 → critical),
    // one of them advances to HM_SCREEN → 50% pass rate.
    const candidates = [
      makeCandidate({ candidate_id: 'C1' }),
      makeCandidate({ candidate_id: 'C2' }),
    ];
    const events = [
      makeEvent({ candidate_id: 'C1', to_stage: CanonicalStage.SCREEN, event_at: new Date('2024-02-01') }),
      makeEvent({ candidate_id: 'C1', to_stage: CanonicalStage.HM_SCREEN, event_at: new Date('2024-02-11') }),
      makeEvent({ candidate_id: 'C2', to_stage: CanonicalStage.SCREEN, event_at: new Date('2024-02-01') }),
      makeEvent({ candidate_id: 'C2', to_stage: CanonicalStage.REJECTED, event_at: new Date('2024-02-11') }),
    ];

    const summary = health([req], candidates, events);
    const screen = summary.stagePerformance.find(s => s.stage === CanonicalStage.SCREEN)!;
    const screenBenchmark = DEFAULT_PIPELINE_BENCHMARKS.stages.find(s => s.stage === CanonicalStage.SCREEN)!;

    expect(screen.durationSampleSize).toBeGreaterThan(0);
    expect(screen.actualMedianDays).toBe(10);
    expect(screen.durationStatus).not.toBe('no-data');
    expect(screen.durationVariance).toBe(10 - screenBenchmark.targetDays);
    expect(screen.actualPassRate).toBeCloseTo(0.5, 5);
    expect(screen.passRateStatus).not.toBe('no-data');

    // ONSITE was never entered — it stays ungraded in the same run.
    const onsite = summary.stagePerformance.find(s => s.stage === CanonicalStage.ONSITE)!;
    expect(onsite.actualMedianDays).toBeNull();
    expect(onsite.durationStatus).toBe('no-data');
  });
});
