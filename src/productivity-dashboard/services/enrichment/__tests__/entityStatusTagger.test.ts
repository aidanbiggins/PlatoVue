import { tagEntityStatuses } from '../entityStatusTagger';
import {
  Requisition, User, Event, Candidate,
  EventType, UserRole, CandidateDisposition,
  RequisitionStatus, CandidateSource,
  LocationType, LocationRegion, HeadcountType,
} from '../../../types';

// ===== FACTORIES =====

function makeUser(overrides: Partial<User> = {}): User {
  return {
    user_id: 'u-1',
    name: 'Test Recruiter',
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
    req_title: 'Software Engineer',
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

const refDate = new Date('2025-06-01');
const defaultConfig = { inactiveRecruiterThresholdDays: 90, staleReqThresholdDays: 120 };

describe('tagEntityStatuses', () => {
  // ===== RECRUITER STATUS =====

  describe('recruiter status', () => {
    it('marks recruiter with recent events as active', () => {
      const u = makeUser({ user_id: 'u-1' });
      const e = makeEvent({ actor_user_id: 'u-1', event_at: new Date('2025-05-01') });
      const { users } = tagEntityStatuses([makeReq()], [u], [e], [makeCandidate()], defaultConfig, refDate);
      expect(users[0].recruiter_status).toBe('active');
    });

    it('marks recruiter with old events and no open reqs as inactive', () => {
      const u = makeUser({ user_id: 'u-1' });
      const e = makeEvent({ actor_user_id: 'u-1', event_at: new Date('2024-01-01') });
      const closedReq = makeReq({ status: RequisitionStatus.Closed, closed_at: new Date('2024-06-01'), raw_status: 'Closed (Filled)' });
      const { users } = tagEntityStatuses([closedReq], [u], [e], [makeCandidate()], defaultConfig, refDate);
      expect(users[0].recruiter_status).toBe('inactive');
    });

    it('keeps an ATS-disabled recruiter disabled even with open reqs assigned', () => {
      const u = makeUser({ user_id: 'u-1', recruiter_status: 'disabled' });
      const openReq = makeReq({ recruiter_id: 'u-1' });
      const e = makeEvent({ actor_user_id: 'u-1', event_at: new Date('2025-05-01') });
      const { users } = tagEntityStatuses([openReq], [u], [e], [makeCandidate()], defaultConfig, refDate);
      expect(users[0].recruiter_status).toBe('disabled');
    });

    it('keeps placeholder users out of the active pool', () => {
      const u = makeUser({ user_id: 'gh-recruiter-unknown', recruiter_status: 'placeholder' });
      const openReq = makeReq({ recruiter_id: 'gh-recruiter-unknown' });
      const { users } = tagEntityStatuses([openReq], [u], [], [makeCandidate()], defaultConfig, refDate);
      expect(users[0].recruiter_status).toBe('placeholder');
    });

    it('marks recruiter with no events as inactive', () => {
      const u = makeUser({ user_id: 'u-1' });
      const { users } = tagEntityStatuses([], [u], [], [], defaultConfig, refDate);
      expect(users[0].recruiter_status).toBe('inactive');
    });

    it('sets last_activity_at from most recent event', () => {
      const u = makeUser({ user_id: 'u-1' });
      const events = [
        makeEvent({ event_id: 'e-1', actor_user_id: 'u-1', event_at: new Date('2025-04-01') }),
        makeEvent({ event_id: 'e-2', actor_user_id: 'u-1', event_at: new Date('2025-05-15') }),
      ];
      const { users } = tagEntityStatuses([makeReq()], [u], events, [makeCandidate()], defaultConfig, refDate);
      expect(users[0].last_activity_at).toEqual(new Date('2025-05-15'));
    });

    it('sets last_activity_at to null when no events', () => {
      const u = makeUser({ user_id: 'u-1' });
      const { users } = tagEntityStatuses([], [u], [], [], defaultConfig, refDate);
      expect(users[0].last_activity_at).toBeNull();
    });

    it('uses req opened_at as fallback activity', () => {
      const u = makeUser({ user_id: 'u-1' });
      const r = makeReq({ recruiter_id: 'u-1', opened_at: new Date('2025-05-01') });
      const { users } = tagEntityStatuses([r], [u], [], [], defaultConfig, refDate);
      expect(users[0].recruiter_status).toBe('active');
      expect(users[0].last_activity_at).toEqual(new Date('2025-05-01'));
    });

    it('marks recruiter with open req as active even when opened_at is old', () => {
      // Reproduces a bug: recruiter assigned to "Open (Approved)" req
      // that was opened 6 months ago. No recent submittal events.
      // Should be active because they have an open req.
      const u = makeUser({ user_id: 'u-jamie' });
      const r = makeReq({
        req_id: 'r-old',
        recruiter_id: 'u-jamie',
        opened_at: new Date('2024-08-01'), // 10 months ago — beyond 90-day cutoff
        closed_at: null,
        raw_status: 'Open (Approved)',
        status: RequisitionStatus.Open,
      });
      const { users } = tagEntityStatuses([r], [u], [], [], defaultConfig, refDate);
      expect(users[0].recruiter_status).toBe('active');
    });

    it('marks recruiter without open reqs and old activity as inactive', () => {
      const u = makeUser({ user_id: 'u-gone' });
      const r = makeReq({
        recruiter_id: 'u-gone',
        opened_at: new Date('2024-01-01'),
        closed_at: new Date('2024-06-01'),
        raw_status: 'Closed (Filled)',
      });
      const { users } = tagEntityStatuses([r], [u], [], [], defaultConfig, refDate);
      expect(users[0].recruiter_status).toBe('inactive');
    });

    it('respects custom threshold', () => {
      const u = makeUser({ user_id: 'u-1' });
      // Event 50 days ago — inactive with 30-day threshold, active with 90-day
      const e = makeEvent({ actor_user_id: 'u-1', event_at: new Date('2025-04-12') });
      const shortConfig = { ...defaultConfig, inactiveRecruiterThresholdDays: 30 };
      // Use a closed req so the open-req signal doesn't override the threshold check
      const closedReq = makeReq({ status: RequisitionStatus.Closed, closed_at: new Date('2025-03-01'), raw_status: 'Closed (Filled)' });
      const { users } = tagEntityStatuses([closedReq], [u], [e], [makeCandidate()], shortConfig, refDate);
      expect(users[0].recruiter_status).toBe('inactive');
    });
  });

  // ===== REQUISITION STATUS =====

  describe('requisition status from raw_status', () => {
    it('maps "Open (Approved)" to open', () => {
      const r = makeReq({ raw_status: 'Open (Approved)' });
      const { requisitions } = tagEntityStatuses([r], [], [], [], defaultConfig, refDate);
      expect(requisitions[0].inferred_status).toBe('open');
    });

    it('maps "Open (Approved-Agency)" to open', () => {
      const r = makeReq({ raw_status: 'Open (Approved-Agency)' });
      const { requisitions } = tagEntityStatuses([r], [], [], [], defaultConfig, refDate);
      expect(requisitions[0].inferred_status).toBe('open');
    });

    it('maps "Closed (Filled)" to closed_filled', () => {
      const r = makeReq({ raw_status: 'Closed (Filled)' });
      const { requisitions } = tagEntityStatuses([r], [], [], [], defaultConfig, refDate);
      expect(requisitions[0].inferred_status).toBe('closed_filled');
    });

    it('maps "Closed (Not Filled)" to closed_unfilled', () => {
      const r = makeReq({ raw_status: 'Closed (Not Filled)' });
      const { requisitions } = tagEntityStatuses([r], [], [], [], defaultConfig, refDate);
      expect(requisitions[0].inferred_status).toBe('closed_unfilled');
    });

    it('maps "Hold" to hold', () => {
      const r = makeReq({ raw_status: 'Hold' });
      const { requisitions } = tagEntityStatuses([r], [], [], [], defaultConfig, refDate);
      expect(requisitions[0].inferred_status).toBe('hold');
    });

    it('maps "Acquisition" to closed_filled with is_acquisition', () => {
      const r = makeReq({ raw_status: 'Acquisition' });
      const { requisitions } = tagEntityStatuses([r], [], [], [], defaultConfig, refDate);
      expect(requisitions[0].inferred_status).toBe('closed_filled');
      expect(requisitions[0].is_acquisition).toBe(true);
    });

    it('is case-insensitive', () => {
      const r = makeReq({ raw_status: 'CLOSED (FILLED)' });
      const { requisitions } = tagEntityStatuses([r], [], [], [], defaultConfig, refDate);
      expect(requisitions[0].inferred_status).toBe('closed_filled');
    });
  });

  describe('requisition status fallback (no raw_status)', () => {
    it('infers closed_filled when req has hired candidate', () => {
      const r = makeReq({ raw_status: undefined });
      const c = makeCandidate({ req_id: 'r-1', disposition: CandidateDisposition.Hired });
      const { requisitions } = tagEntityStatuses([r], [], [], [c], defaultConfig, refDate);
      expect(requisitions[0].inferred_status).toBe('closed_filled');
    });

    it('keeps a Greenhouse job that Greenhouse still calls Open open after a hire (more openings to fill)', () => {
      const r = makeReq({ req_id: 'gh-job-1', raw_status: undefined, status: RequisitionStatus.Open });
      const c = makeCandidate({ req_id: 'gh-job-1', disposition: CandidateDisposition.Hired });
      const e = makeEvent({ req_id: 'gh-job-1', event_at: new Date('2025-05-01') });
      const { requisitions } = tagEntityStatuses([r], [], [e], [c], defaultConfig, refDate);
      expect(requisitions[0].inferred_status).toBe('open');
    });

    it('infers stale when no hire and last event is old', () => {
      const r = makeReq({ req_id: 'r-1', raw_status: undefined });
      const e = makeEvent({ req_id: 'r-1', event_at: new Date('2024-01-01') });
      const { requisitions } = tagEntityStatuses([r], [], [e], [], defaultConfig, refDate);
      expect(requisitions[0].inferred_status).toBe('stale');
    });

    it('infers open when no hire and recent events', () => {
      const r = makeReq({ req_id: 'r-1', raw_status: undefined });
      const e = makeEvent({ req_id: 'r-1', event_at: new Date('2025-05-01') });
      const { requisitions } = tagEntityStatuses([r], [], [e], [], defaultConfig, refDate);
      expect(requisitions[0].inferred_status).toBe('open');
    });

    it('infers stale when no events at all', () => {
      const r = makeReq({ raw_status: undefined });
      const { requisitions } = tagEntityStatuses([r], [], [], [], defaultConfig, refDate);
      expect(requisitions[0].inferred_status).toBe('stale');
    });
  });

  // ===== DIAGNOSTICS =====

  describe('diagnostics', () => {
    it('counts active vs inactive recruiters', () => {
      const users = [
        makeUser({ user_id: 'u-1' }),
        makeUser({ user_id: 'u-2' }),
      ];
      const events = [
        makeEvent({ actor_user_id: 'u-1', event_at: new Date('2025-05-01') }),
        // u-2 has no events → inactive
      ];
      const { diagnostics } = tagEntityStatuses([], users, events, [], defaultConfig, refDate);
      expect(diagnostics.activeRecruiterCount).toBe(1);
      expect(diagnostics.inactiveRecruiterCount).toBe(1);
    });

    it('counts req status distribution', () => {
      const reqs = [
        makeReq({ req_id: 'r-1', raw_status: 'Open (Approved)' }),
        makeReq({ req_id: 'r-2', raw_status: 'Closed (Filled)' }),
        makeReq({ req_id: 'r-3', raw_status: 'Hold' }),
      ];
      const { diagnostics } = tagEntityStatuses(reqs, [], [], [], defaultConfig, refDate);
      expect(diagnostics.reqStatusCounts.open).toBe(1);
      expect(diagnostics.reqStatusCounts.closed_filled).toBe(1);
      expect(diagnostics.reqStatusCounts.hold).toBe(1);
    });
  });

  // ===== IMMUTABILITY =====

  describe('immutability', () => {
    it('does not mutate input users', () => {
      const u = makeUser();
      const original = { ...u };
      tagEntityStatuses([], [u], [], [], defaultConfig, refDate);
      expect(u).toEqual(original);
    });

    it('does not mutate input requisitions', () => {
      const r = makeReq();
      const original = { ...r };
      tagEntityStatuses([r], [], [], [], defaultConfig, refDate);
      expect(r).toEqual(original);
    });
  });
});
