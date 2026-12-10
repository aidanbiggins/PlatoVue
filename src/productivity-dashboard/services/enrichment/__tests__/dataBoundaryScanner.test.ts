import { scanDataBoundaries } from '../dataBoundaryScanner';
import {
  Requisition, Candidate, Event,
  EventType, CandidateDisposition, CandidateSource,
  RequisitionStatus, LocationType, LocationRegion, HeadcountType,
} from '../../../types';

// ===== FACTORIES =====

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
    opened_at: new Date('2025-01-15'),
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

function makeCandidate(overrides: Partial<Candidate> = {}): Candidate {
  return {
    candidate_id: 'c-1',
    name: 'Test',
    req_id: 'r-1',
    source: CandidateSource.Sourced,
    applied_at: new Date('2025-01-20'),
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

function makeEvent(overrides: Partial<Event> = {}): Event {
  return {
    event_id: 'e-1',
    candidate_id: 'c-1',
    req_id: 'r-1',
    event_type: EventType.STAGE_CHANGE,
    from_stage: null,
    to_stage: null,
    actor_user_id: 'u-1',
    event_at: new Date('2025-02-01'),
    metadata_json: null,
    ...overrides,
  };
}

describe('scanDataBoundaries', () => {
  it('computes overall min/max across all entities', () => {
    const result = scanDataBoundaries(
      [makeReq({ opened_at: new Date('2024-06-01') })],
      [makeCandidate({ applied_at: new Date('2025-03-01') })],
      [makeEvent({ event_at: new Date('2025-01-15') })]
    );
    expect(result.overallMinDate).toEqual(new Date('2024-06-01'));
    expect(result.overallMaxDate).toEqual(new Date('2025-03-01'));
  });

  it('computes totalRows as sum of all entities', () => {
    const result = scanDataBoundaries(
      [makeReq(), makeReq({ req_id: 'r-2' })],
      [makeCandidate()],
      [makeEvent(), makeEvent({ event_id: 'e-2' }), makeEvent({ event_id: 'e-3' })]
    );
    expect(result.totalRows).toBe(6); // 2 + 1 + 3
  });

  it('computes field completeness', () => {
    const candidates = [
      makeCandidate({ candidate_id: 'c-1', hired_at: new Date('2025-03-01') }),
      makeCandidate({ candidate_id: 'c-2', hired_at: null }),
      makeCandidate({ candidate_id: 'c-3', hired_at: null }),
      makeCandidate({ candidate_id: 'c-4', hired_at: new Date('2025-04-01') }),
    ];
    const result = scanDataBoundaries([], candidates, []);
    const hiredBoundary = result.fieldBoundaries.find(b => b.field === 'candidates.hired_at');
    expect(hiredBoundary!.completenessPercent).toBe(50);
    expect(hiredBoundary!.nullCount).toBe(2);
    expect(hiredBoundary!.totalCount).toBe(4);
  });

  it('computes min/max for each field', () => {
    const candidates = [
      makeCandidate({ candidate_id: 'c-1', applied_at: new Date('2025-01-01') }),
      makeCandidate({ candidate_id: 'c-2', applied_at: new Date('2025-06-01') }),
      makeCandidate({ candidate_id: 'c-3', applied_at: new Date('2025-03-15') }),
    ];
    const result = scanDataBoundaries([], candidates, []);
    const appliedBoundary = result.fieldBoundaries.find(b => b.field === 'candidates.applied_at');
    expect(appliedBoundary!.minDate).toEqual(new Date('2025-01-01'));
    expect(appliedBoundary!.maxDate).toEqual(new Date('2025-06-01'));
  });

  it('flags likelyTruncated when candidates >= 49,900', () => {
    const candidates = Array.from({ length: 49_900 }, (_, i) =>
      makeCandidate({ candidate_id: `c-${i}`, applied_at: null })
    );
    const result = scanDataBoundaries([], candidates, []);
    expect(result.likelyTruncated).toBe(true);
  });

  it('does NOT flag likelyTruncated for small datasets', () => {
    const result = scanDataBoundaries(
      [makeReq()],
      [makeCandidate()],
      [makeEvent()]
    );
    expect(result.likelyTruncated).toBe(false);
  });

  it('handles empty inputs', () => {
    const result = scanDataBoundaries([], [], []);
    expect(result.overallMinDate).toBeNull();
    expect(result.overallMaxDate).toBeNull();
    expect(result.totalRows).toBe(0);
    expect(result.likelyTruncated).toBe(false);
    expect(result.fieldBoundaries.length).toBeGreaterThan(0);
  });

  it('handles all-null date fields', () => {
    const candidates = [
      makeCandidate({ applied_at: null, hired_at: null, offer_extended_at: null }),
    ];
    const result = scanDataBoundaries([], candidates, []);
    const appliedBoundary = result.fieldBoundaries.find(b => b.field === 'candidates.applied_at');
    expect(appliedBoundary!.minDate).toBeNull();
    expect(appliedBoundary!.maxDate).toBeNull();
    expect(appliedBoundary!.completenessPercent).toBe(0);
  });

  it('reports 100% completeness for fully populated fields', () => {
    const events = [
      makeEvent({ event_id: 'e-1', event_at: new Date('2025-01-01') }),
      makeEvent({ event_id: 'e-2', event_at: new Date('2025-02-01') }),
    ];
    const result = scanDataBoundaries([], [], events);
    const eventBoundary = result.fieldBoundaries.find(b => b.field === 'events.event_at');
    expect(eventBoundary!.completenessPercent).toBe(100);
  });

  it('scans all expected fields', () => {
    const result = scanDataBoundaries([makeReq()], [makeCandidate()], [makeEvent()]);
    const fieldNames = result.fieldBoundaries.map(b => b.field);
    expect(fieldNames).toContain('requisitions.opened_at');
    expect(fieldNames).toContain('requisitions.closed_at');
    expect(fieldNames).toContain('candidates.applied_at');
    expect(fieldNames).toContain('candidates.hired_at');
    expect(fieldNames).toContain('candidates.offer_extended_at');
    expect(fieldNames).toContain('candidates.offer_accepted_at');
    expect(fieldNames).toContain('candidates.first_contacted_at');
    expect(fieldNames).toContain('events.event_at');
  });
});
