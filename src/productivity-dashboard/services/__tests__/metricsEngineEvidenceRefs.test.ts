/**
 * Evidence refs beside the engine's counts: a stage conversion names the
 * candidates it counted (with the entry that put them there) and a recruiter's
 * weighted figures name the hires and offers they were summed over. The rows a
 * screen opens are these, never a re-derivation.
 */
import { calculateFunnelConversionMetrics, calculateRecruiterSummaries } from '../metricsEngine';
import { normalizeEventStages } from '../stageNormalization';
import { DEFAULT_CONFIG } from '../../types/config';
import {
  Candidate, CandidateDisposition, CandidateSource, CanonicalStage, Event, EventType,
  HeadcountType, LocationRegion, LocationType, MetricFilters, Requisition, RequisitionStatus, User, UserRole,
} from '../../types';

const START = new Date('2026-01-01T00:00:00Z');
const END = new Date('2026-03-31T23:59:59Z');
const filters: MetricFilters = { dateRange: { startDate: START, endDate: END }, useWeighted: true, normalizeByLoad: false };

function req(overrides: Partial<Requisition> = {}): Requisition {
  return {
    req_id: 'REQ-1', req_title: 'Engineer', function: 'Engineering', job_family: 'Software', level: 'IC3',
    location_type: LocationType.Remote, location_region: LocationRegion.AMER, location_city: null,
    comp_band_min: null, comp_band_max: null, opened_at: new Date('2025-12-01T00:00:00Z'), closed_at: null,
    status: RequisitionStatus.Open, hiring_manager_id: 'HM-1', recruiter_id: 'REC-1', business_unit: null,
    headcount_type: HeadcountType.New, priority: null, target_start_date: null,
    candidate_slate_required: false, search_firm_used: false, raw_data: null,
    ...overrides,
  } as Requisition;
}

function cand(id: string, overrides: Partial<Candidate> = {}): Candidate {
  return {
    candidate_id: id, name: null, req_id: 'REQ-1', source: CandidateSource.Sourced, applied_at: new Date('2025-12-15T00:00:00Z'),
    first_contacted_at: null, current_stage: CanonicalStage.APPLIED, current_stage_entered_at: new Date('2025-12-15T00:00:00Z'),
    disposition: CandidateDisposition.Active, hired_at: null, offer_extended_at: null, offer_accepted_at: null,
    credited_to_id: 'REC-1',
    ...overrides,
  } as Candidate;
}

let seq = 0;
function ev(type: EventType, candidateId: string, at: string, toStage: string | null): Event {
  seq += 1;
  return { event_id: `E-${seq}`, candidate_id: candidateId, req_id: 'REQ-1', event_type: type, from_stage: null, to_stage: toStage, actor_user_id: 'REC-1', event_at: new Date(at), metadata_json: null };
}

const USERS: User[] = [{ user_id: 'REC-1', name: 'Rec One', role: UserRole.Recruiter, team: null, manager_user_id: null, email: null }];

describe('stage conversion evidence refs', () => {
  it('names each entrant once with their first in-window entry, and each pass with the entry that made it', () => {
    const events = normalizeEventStages([
      ev(EventType.STAGE_CHANGE, 'C-1', '2026-01-10T00:00:00Z', CanonicalStage.SCREEN),
      ev(EventType.STAGE_CHANGE, 'C-1', '2026-01-20T00:00:00Z', CanonicalStage.SCREEN), // a second stay: still one entrant
      ev(EventType.INTERVIEW_COMPLETED, 'C-1', '2026-02-01T00:00:00Z', CanonicalStage.HM_SCREEN),
      ev(EventType.STAGE_CHANGE, 'C-2', '2026-01-12T00:00:00Z', CanonicalStage.SCREEN),
      ev(EventType.STAGE_CHANGE, 'C-OLD', '2025-11-01T00:00:00Z', CanonicalStage.SCREEN), // before the window
      ev(EventType.STAGE_CHANGE, 'C-OLD', '2026-01-15T00:00:00Z', CanonicalStage.HM_SCREEN),
    ], DEFAULT_CONFIG.stageMapping);
    const f = calculateFunnelConversionMetrics(events, [req()], 'REC-1', filters).screenToHmScreen;
    expect(f.entered).toBe(2);
    expect(f.converted).toBe(1);
    expect(f.enteredRefs).toEqual([
      { candidateId: 'C-1', at: new Date('2026-01-10T00:00:00Z') },
      { candidateId: 'C-2', at: new Date('2026-01-12T00:00:00Z') },
    ]);
    expect(f.convertedRefs).toEqual([{ candidateId: 'C-1', at: new Date('2026-02-01T00:00:00Z') }]);
  });
});

describe('weighted metrics evidence ids', () => {
  it('names the hires and offers the weighted figures were summed over', () => {
    const candidates = [
      cand('H-1', { disposition: CandidateDisposition.Hired, current_stage: CanonicalStage.HIRED, hired_at: new Date('2026-02-10T00:00:00Z'), offer_extended_at: new Date('2026-02-01T00:00:00Z') }),
      cand('O-1', { current_stage: CanonicalStage.OFFER, offer_extended_at: new Date('2026-03-01T00:00:00Z') }),
      cand('H-OLD', { disposition: CandidateDisposition.Hired, current_stage: CanonicalStage.HIRED, hired_at: new Date('2025-06-01T00:00:00Z') }),
      cand('A-1'),
    ];
    const events: Event[] = [];
    const summaries = calculateRecruiterSummaries(
      [req()], candidates, events, normalizeEventStages(events, DEFAULT_CONFIG.stageMapping), USERS,
      filters, DEFAULT_CONFIG, new Map(), new Map()
    );
    const rec = summaries.find(s => s.recruiterId === 'REC-1')!;
    expect(rec.weighted.hireIds).toEqual(['H-1']);
    expect(rec.weighted.offerIds!.sort()).toEqual(['H-1', 'O-1']);
    expect(rec.weighted.hireIds!.length).toBe(rec.outcomes.hires);
    expect(rec.weighted.offerIds!.length).toBe(rec.outcomes.offersExtended);
  });
});
