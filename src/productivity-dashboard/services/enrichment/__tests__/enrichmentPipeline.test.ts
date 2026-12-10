import { runEnrichmentPipeline, EnrichmentInput } from '../index';
import {
  Candidate, Event, Requisition, User,
  EventType, CanonicalStage, CandidateDisposition, CandidateSource,
  RequisitionStatus, UserRole, LocationType, LocationRegion, HeadcountType,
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

describe('runEnrichmentPipeline', () => {
  const referenceDate = new Date('2025-06-01');

  function makeInput(overrides: Partial<EnrichmentInput> = {}): EnrichmentInput {
    return {
      requisitions: [makeReq()],
      candidates: [makeCandidate()],
      events: [makeEvent()],
      users: [makeUser()],
      referenceDate,
      ...overrides,
    };
  }

  it('runs all stages and returns enriched data', () => {
    const input = makeInput({
      candidates: [
        makeCandidate({
          candidate_id: 'c-1',
          raw_status: 'Begin Onboarding',
          hired_at: new Date('2025-03-01'),
          raw_source: 'LinkedIn',
          stage_timestamps: { screen_at: new Date('2025-01-15') },
        }),
      ],
      events: [
        makeEvent({ candidate_id: 'c-1', to_stage: CanonicalStage.SCREEN, actor_user_id: 'u-1' }),
      ],
    });

    const output = runEnrichmentPipeline(input);

    // Hire classified
    expect(output.candidates[0].is_hire).toBe(true);
    expect(output.candidates[0].is_recruited_hire).toBe(true);
    expect(output.candidates[0].hire_type).toBe('recruited');

    // Source normalized
    expect(output.candidates[0].normalized_source_category).toBe('Applied (Job Board)');

    // User tagged
    expect(output.users[0].recruiter_status).toBeDefined();

    // Req tagged
    expect(output.requisitions[0].inferred_status).toBeDefined();

    // Data boundary computed
    expect(output.dataBoundary).toBeDefined();
    expect(output.dataBoundary.totalRows).toBeGreaterThan(0);

    // Confidence scored
    expect(output.confidenceSummary).toBeDefined();
    expect(output.confidenceSummary.metrics.length).toBeGreaterThan(0);
  });

  it('reports pipeline timing', () => {
    const output = runEnrichmentPipeline(makeInput());
    expect(output.pipelineResult.stages.length).toBeGreaterThan(0);
    expect(output.pipelineResult.totalDurationMs).toBeGreaterThanOrEqual(0);
    for (const stage of output.pipelineResult.stages) {
      expect(stage.durationMs).toBeGreaterThanOrEqual(0);
      expect(stage.recordsProcessed).toBeGreaterThanOrEqual(0);
    }
  });

  it('respects disabled stages', () => {
    const output = runEnrichmentPipeline(makeInput({
      config: { enabledStages: ['hire-classifier'] },
    }));

    // Hire classifier ran
    expect(output.pipelineResult.stages.some(s => s.stageId === 'hire-classifier')).toBe(true);
    // Others did not
    expect(output.pipelineResult.stages.some(s => s.stageId === 'source-normalizer')).toBe(false);
    expect(output.pipelineResult.stages.some(s => s.stageId === 'entity-status-tagger')).toBe(false);
  });

  it('handles empty dataset', () => {
    const output = runEnrichmentPipeline({
      requisitions: [],
      candidates: [],
      events: [],
      users: [],
      referenceDate,
    });
    expect(output.candidates).toEqual([]);
    expect(output.requisitions).toEqual([]);
    expect(output.users).toEqual([]);
    expect(output.dataBoundary.totalRows).toBe(0);
  });

  it('detects erroneous hire dates', () => {
    const input = makeInput({
      candidates: [
        makeCandidate({
          raw_status: 'Offer Declined',
          hired_at: new Date('2025-03-01'),
        }),
      ],
    });
    const output = runEnrichmentPipeline(input);
    expect(output.candidates[0].is_hire).toBe(false);
    expect(output.candidates[0].has_erroneous_hire_date).toBe(true);
  });

  it('normalizes null source to Unknown', () => {
    const input = makeInput({
      candidates: [
        makeCandidate({ source: '' as any, raw_source: undefined }),
      ],
    });
    const output = runEnrichmentPipeline(input);
    expect(output.candidates[0].normalized_source_category).toBe('Unknown');
  });

  it('flags unmapped sources', () => {
    const input = makeInput({
      candidates: [
        makeCandidate({ raw_source: 'Exotic Source XYZ' }),
      ],
    });
    const output = runEnrichmentPipeline(input);
    expect(output.unmappedSources).toContain('Exotic Source XYZ');
  });

  it('tags recruiter as inactive when no recent events and no open reqs', () => {
    const input = makeInput({
      users: [makeUser({ user_id: 'u-old' })],
      events: [makeEvent({ actor_user_id: 'u-old', event_at: new Date('2024-01-01') })],
      requisitions: [makeReq({ recruiter_id: 'u-old', status: RequisitionStatus.Closed, closed_at: new Date('2024-06-01'), raw_status: 'Closed (Filled)' })],
    });
    const output = runEnrichmentPipeline(input);
    expect(output.users[0].recruiter_status).toBe('inactive');
  });

  it('stages feed into each other (hire classifier uses candidates before source normalization)', () => {
    // Verify order: entity-status → hire-classifier → source-normalizer
    const input = makeInput({
      candidates: [
        makeCandidate({
          raw_status: 'Offer Accepted',
          hired_at: new Date('2025-03-01'),
          raw_source: 'Employee Referral',
          stage_timestamps: { offer_at: new Date('2025-02-20') },
        }),
      ],
    });
    const output = runEnrichmentPipeline(input);
    // Hire classifier ran
    expect(output.candidates[0].is_hire).toBe(true);
    expect(output.candidates[0].is_recruited_hire).toBe(true);
    // Source normalizer ran after
    expect(output.candidates[0].normalized_source_category).toBe('Referral');
  });

  it('does not mutate inputs', () => {
    const candidates = [makeCandidate({ raw_source: 'LinkedIn' })];
    const events = [makeEvent()];
    const reqs = [makeReq()];
    const users = [makeUser()];
    const origCandidates = candidates.map(c => ({ ...c }));
    const origEvents = events.map(e => ({ ...e }));
    const origReqs = reqs.map(r => ({ ...r }));
    const origUsers = users.map(u => ({ ...u }));

    runEnrichmentPipeline({ requisitions: reqs, candidates, events, users, referenceDate });

    expect(candidates).toEqual(origCandidates);
    expect(events).toEqual(origEvents);
    expect(reqs).toEqual(origReqs);
    expect(users).toEqual(origUsers);
  });
});
