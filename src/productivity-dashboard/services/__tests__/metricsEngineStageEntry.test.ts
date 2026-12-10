/**
 * Regression tests for metricsEngine against ATS-shaped event data.
 *
 * Greenhouse (and every other ATS pull) records pipeline movement as the
 * event that caused it — SCREEN_COMPLETED, INTERVIEW_COMPLETED,
 * FEEDBACK_SUBMITTED, OFFER_EXTENDED, OFFER_ACCEPTED — each carrying the
 * stage entered in `to_stage`, and writes no STAGE_CHANGE for offers or
 * hires. Metrics that read STAGE_CHANGE alone saw an empty offer stage and
 * under-counted screens, submittals and onsites.
 *
 * They also cover the cohort rule: a rate's numerator must be a subset of
 * its denominator, over the same window.
 */
import {
  buildEventIndex,
  calculateExecutionVolumeMetrics,
  calculateOverviewMetrics,
  calculateSourceEffectiveness,
  calculateTimeAttribution,
  calculateWeeklyTrends,
} from '../metricsEngine';
import { normalizeEventStages } from '../stageNormalization';
import { DEFAULT_CONFIG } from '../../types/config';
import {
  Candidate,
  CandidateDisposition,
  CandidateSource,
  CanonicalStage,
  Event,
  EventType,
  HeadcountType,
  LocationRegion,
  LocationType,
  MetricFilters,
  Requisition,
  RequisitionStatus,
  User,
  UserRole,
} from '../../types';

// ── Fixtures ─────────────────────────────────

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

function makeCandidate(overrides: Partial<Candidate> = {}): Candidate {
  return {
    candidate_id: 'C-1',
    name: 'Test',
    req_id: 'REQ-1',
    source: CandidateSource.Sourced,
    applied_at: new Date('2024-02-01T00:00:00Z'),
    first_contacted_at: null,
    current_stage: 'APPLIED',
    current_stage_entered_at: new Date('2024-02-01T00:00:00Z'),
    disposition: CandidateDisposition.Active,
    hired_at: null,
    offer_extended_at: null,
    offer_accepted_at: null,
    ...overrides,
  };
}

let eventSeq = 0;
function makeEvent(
  type: EventType,
  candidateId: string,
  at: string,
  toStage: string | null,
  overrides: Partial<Event> = {}
): Event {
  eventSeq += 1;
  return {
    event_id: `E-${eventSeq}`,
    candidate_id: candidateId,
    req_id: 'REQ-1',
    event_type: type,
    from_stage: null, // ATS pulls never record the stage left
    to_stage: toStage,
    actor_user_id: 'REC-1',
    event_at: new Date(at),
    metadata_json: null,
    ...overrides,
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

const USERS: User[] = [
  { user_id: 'REC-1', name: 'Rec One', role: UserRole.Recruiter, team: null, manager_user_id: null, email: null },
  { user_id: 'REC-2', name: 'Rec Two', role: UserRole.Recruiter, team: null, manager_user_id: null, email: null },
];

// ── Source effectiveness ─────────────────────────────────

describe('calculateSourceEffectiveness — cohort rules', () => {
  test('an acceptance with no extended offer does not count as accepted', () => {
    const req = makeReq();
    const candidates = [
      // Offer extended and accepted — the only legitimate acceptance.
      makeCandidate({
        candidate_id: 'C-ok',
        offer_extended_at: new Date('2024-02-10T00:00:00Z'),
        offer_accepted_at: new Date('2024-02-15T00:00:00Z'),
      }),
      // ATS stamped only the acceptance. Counting it made the rate exceed 100%.
      makeCandidate({ candidate_id: 'C-orphan-1', offer_accepted_at: new Date('2024-02-16T00:00:00Z') }),
      makeCandidate({ candidate_id: 'C-orphan-2', offer_accepted_at: new Date('2024-02-17T00:00:00Z') }),
      makeCandidate({ candidate_id: 'C-orphan-3', offer_accepted_at: new Date('2024-02-18T00:00:00Z') }),
    ];

    const result = calculateSourceEffectiveness(candidates, [req], [], FILTER);
    const sourced = result.bySource.find(s => s.source === CandidateSource.Sourced)!;

    expect(sourced.offers).toBe(1);
    expect(sourced.offerAcceptRate).toBe(1);
    expect(sourced.offerAcceptRate!).toBeLessThanOrEqual(1);
  });

  test('accept rate stays null when the source extended no offers', () => {
    const req = makeReq();
    const candidates = [makeCandidate({ candidate_id: 'C-none' })];
    const result = calculateSourceEffectiveness(candidates, [req], [], FILTER);
    expect(result.bySource[0].offerAcceptRate).toBeNull();
  });

  test('funnel counts stages reached via non-STAGE_CHANGE events', () => {
    const req = makeReq();
    const candidates = [
      makeCandidate({ candidate_id: 'C-1' }),
      makeCandidate({ candidate_id: 'C-2' }),
    ];
    // Nothing here is a STAGE_CHANGE — this is exactly the ATS shape.
    const events = [
      makeEvent(EventType.SCREEN_COMPLETED, 'C-1', '2024-02-05T00:00:00Z', CanonicalStage.SCREEN),
      makeEvent(EventType.INTERVIEW_COMPLETED, 'C-1', '2024-02-08T00:00:00Z', CanonicalStage.HM_SCREEN),
      makeEvent(EventType.INTERVIEW_COMPLETED, 'C-1', '2024-02-12T00:00:00Z', CanonicalStage.ONSITE),
      makeEvent(EventType.SCREEN_COMPLETED, 'C-2', '2024-02-06T00:00:00Z', CanonicalStage.SCREEN),
      makeEvent(EventType.REJECTION_SENT, 'C-2', '2024-02-07T00:00:00Z', CanonicalStage.REJECTED),
    ];
    const normalized = normalizeEventStages(events, DEFAULT_CONFIG.stageMapping);

    const result = calculateSourceEffectiveness(candidates, [req], normalized, FILTER);
    const sourced = result.bySource.find(s => s.source === CandidateSource.Sourced)!;
    const stage = (name: string) => sourced.funnel.find(f => f.stage === name)!;

    expect(stage('Screen').entered).toBe(2);
    expect(stage('HM Screen').entered).toBe(1);
    expect(stage('Onsite').entered).toBe(1);
    // REJECTED is terminal, not a funnel stage — it must not reach Offer.
    expect(stage('Offer').entered).toBe(0);
  });
});

// ── Weekly trends ─────────────────────────────────
// Screens, HM screens and onsites on the weekly chart count interviews held,
// not stage entries (the Interview Calendar's rule): weeklyTrendsHeld.test.ts.

describe('calculateWeeklyTrends — stage changes', () => {
  const req = makeReq();
  const candidates = [
    makeCandidate({ candidate_id: 'C-1' }),
    makeCandidate({ candidate_id: 'C-2' }),
  ];

  test('stageChanges still counts STAGE_CHANGE events only', () => {
    const events = [
      makeEvent(EventType.STAGE_CHANGE, 'C-1', '2024-02-05T00:00:00Z', CanonicalStage.SCREEN),
      makeEvent(EventType.REJECTION_SENT, 'C-2', '2024-02-05T00:00:00Z', CanonicalStage.REJECTED),
    ];
    const weeks = calculateWeeklyTrends(candidates, events, [req], FILTER, undefined, buildEventIndex(events));
    expect(weeks.reduce((n, w) => n + w.stageChanges, 0)).toBe(1);
  });
});

// ── Execution volume ─────────────────────────────────

describe('calculateExecutionVolumeMetrics — submittals to HM', () => {
  const req = makeReq();

  test('counts HM_SCREEN entries recorded as INTERVIEW_COMPLETED, once per candidate', () => {
    const events = [
      makeEvent(EventType.INTERVIEW_COMPLETED, 'C-1', '2024-02-08T00:00:00Z', CanonicalStage.HM_SCREEN),
      makeEvent(EventType.FEEDBACK_SUBMITTED, 'C-1', '2024-02-09T00:00:00Z', CanonicalStage.HM_SCREEN),
      makeEvent(EventType.INTERVIEW_COMPLETED, 'C-2', '2024-02-10T00:00:00Z', CanonicalStage.HM_SCREEN),
      makeEvent(EventType.SCREEN_COMPLETED, 'C-3', '2024-02-11T00:00:00Z', CanonicalStage.SCREEN),
    ];
    const result = calculateExecutionVolumeMetrics(
      events, [req], 'REC-1', FILTER, DEFAULT_CONFIG, buildEventIndex(events)
    );
    expect(result.submittalsToHM).toBe(2);
  });

  test('entries outside the date range are not counted', () => {
    const events = [
      makeEvent(EventType.INTERVIEW_COMPLETED, 'C-1', '2023-06-01T00:00:00Z', CanonicalStage.HM_SCREEN),
    ];
    const result = calculateExecutionVolumeMetrics(
      events, [req], 'REC-1', FILTER, DEFAULT_CONFIG, buildEventIndex(events)
    );
    expect(result.submittalsToHM).toBe(0);
  });
});

// ── Time attribution ─────────────────────────────────

describe('calculateTimeAttribution — screen to submittal', () => {
  const req = makeReq();
  const candidates = [makeCandidate({ candidate_id: 'C-1' })];

  test('measures first SCREEN entry to first HM_SCREEN entry across event types', () => {
    const events = [
      makeEvent(EventType.SCREEN_COMPLETED, 'C-1', '2024-02-05T00:00:00Z', CanonicalStage.SCREEN),
      makeEvent(EventType.INTERVIEW_COMPLETED, 'C-1', '2024-02-07T00:00:00Z', CanonicalStage.HM_SCREEN),
    ];
    const result = calculateTimeAttribution(
      events, candidates, [req], 'REC-1', FILTER, DEFAULT_CONFIG, buildEventIndex(events)
    );
    expect(result.recruiterControlledTime.screenToSubmittal).toBe(48);
  });

  test('anchors on the first screen event, not a later one in the same stage', () => {
    const events = [
      makeEvent(EventType.STAGE_CHANGE, 'C-1', '2024-02-05T00:00:00Z', CanonicalStage.SCREEN),
      makeEvent(EventType.FEEDBACK_SUBMITTED, 'C-1', '2024-02-06T00:00:00Z', CanonicalStage.SCREEN),
      makeEvent(EventType.INTERVIEW_COMPLETED, 'C-1', '2024-02-07T00:00:00Z', CanonicalStage.HM_SCREEN),
    ];
    const result = calculateTimeAttribution(
      events, candidates, [req], 'REC-1', FILTER, DEFAULT_CONFIG, buildEventIndex(events)
    );
    expect(result.recruiterControlledTime.screenToSubmittal).toBe(48);
  });

  test('stays null when no candidate reached HM_SCREEN', () => {
    const events = [
      makeEvent(EventType.SCREEN_COMPLETED, 'C-1', '2024-02-05T00:00:00Z', CanonicalStage.SCREEN),
    ];
    const result = calculateTimeAttribution(
      events, candidates, [req], 'REC-1', FILTER, DEFAULT_CONFIG, buildEventIndex(events)
    );
    expect(result.recruiterControlledTime.screenToSubmittal).toBeNull();
  });
});

describe('calculateTimeAttribution — the date range and the waits behind each median', () => {
  const ms = (iso: string) => new Date(iso).getTime();

  test('counts a wait only when it started and ended in the range, and keeps it beside the median', () => {
    const candidates = ['C-1', 'C-2', 'C-3'].map(id => makeCandidate({ candidate_id: id }));
    const events = [
      // In: both ends inside the range.
      makeEvent(EventType.SCREEN_COMPLETED, 'C-1', '2024-02-05T00:00:00Z', CanonicalStage.SCREEN),
      makeEvent(EventType.INTERVIEW_COMPLETED, 'C-1', '2024-02-07T00:00:00Z', CanonicalStage.HM_SCREEN),
      // Out: still running at the range's end.
      makeEvent(EventType.SCREEN_COMPLETED, 'C-2', '2024-03-30T00:00:00Z', CanonicalStage.SCREEN),
      makeEvent(EventType.INTERVIEW_COMPLETED, 'C-2', '2024-04-02T00:00:00Z', CanonicalStage.HM_SCREEN),
      // Out: started before the range.
      makeEvent(EventType.SCREEN_COMPLETED, 'C-3', '2024-01-30T00:00:00Z', CanonicalStage.SCREEN),
      makeEvent(EventType.INTERVIEW_COMPLETED, 'C-3', '2024-02-03T00:00:00Z', CanonicalStage.HM_SCREEN),
    ];
    const result = calculateTimeAttribution(events, candidates, [makeReq()], 'REC-1', FILTER, DEFAULT_CONFIG, buildEventIndex(events));
    expect(result.recruiterControlledTime.screenToSubmittal).toBe(48);
    expect(result.waits?.screenToSubmittal).toEqual({ candidateIds: ['C-1'], endedAt: [ms('2024-02-07T00:00:00Z')], hours: [48] });
  });

  test('ends lead to first action at the first thing logged, inside the range', () => {
    const candidates = [
      makeCandidate({ candidate_id: 'C-1', applied_at: new Date('2024-02-01T00:00:00Z') }),
      makeCandidate({ candidate_id: 'C-2', applied_at: new Date('2024-03-31T00:00:00Z') }),
    ];
    const events = [
      makeEvent(EventType.STAGE_CHANGE, 'C-1', '2024-02-03T00:00:00Z', CanonicalStage.SCREEN),
      makeEvent(EventType.STAGE_CHANGE, 'C-2', '2024-04-02T00:00:00Z', CanonicalStage.SCREEN),
    ];
    const result = calculateTimeAttribution(events, candidates, [makeReq()], 'REC-1', FILTER, DEFAULT_CONFIG, buildEventIndex(events));
    expect(result.recruiterControlledTime.leadToFirstAction).toBe(48);
    expect(result.waits?.leadToFirstAction.candidateIds).toEqual(['C-1']);
  });

  test('the team (no recruiter) pools every req the filters allow, the Recruiters filter included', () => {
    const reqs = [makeReq(), makeReq({ req_id: 'REQ-2', recruiter_id: 'REC-2' })];
    const candidates = [makeCandidate({ candidate_id: 'C-1' }), makeCandidate({ candidate_id: 'C-2', req_id: 'REQ-2' })];
    const events = [
      makeEvent(EventType.SCREEN_COMPLETED, 'C-1', '2024-02-05T00:00:00Z', CanonicalStage.SCREEN),
      makeEvent(EventType.INTERVIEW_COMPLETED, 'C-1', '2024-02-07T00:00:00Z', CanonicalStage.HM_SCREEN),
      makeEvent(EventType.SCREEN_COMPLETED, 'C-2', '2024-02-05T00:00:00Z', CanonicalStage.SCREEN, { req_id: 'REQ-2' }),
      makeEvent(EventType.INTERVIEW_COMPLETED, 'C-2', '2024-02-06T00:00:00Z', CanonicalStage.HM_SCREEN, { req_id: 'REQ-2' }),
    ];
    const idx = buildEventIndex(events);
    const team = calculateTimeAttribution(events, candidates, reqs, null, FILTER, DEFAULT_CONFIG, idx);
    expect(team.waits?.screenToSubmittal.candidateIds.sort()).toEqual(['C-1', 'C-2']);
    expect(team.recruiterControlledTime.screenToSubmittal).toBe(36);
    // Pooled wait by wait: the Recruiters filter narrows the team…
    const picked = calculateTimeAttribution(events, candidates, reqs, null, { ...FILTER, recruiterIds: ['REC-2'] }, DEFAULT_CONFIG, idx);
    expect(picked.waits?.screenToSubmittal.candidateIds).toEqual(['C-2']);
    // …while one recruiter's row stays their own reqs whatever it says.
    const own = calculateTimeAttribution(events, candidates, reqs, 'REC-1', { ...FILTER, recruiterIds: ['REC-2'] }, DEFAULT_CONFIG, idx);
    expect(own.waits?.screenToSubmittal.candidateIds).toEqual(['C-1']);
  });
});

// ── Overview ─────────────────────────────────

describe('calculateOverviewMetrics — HM decision latency', () => {
  const req = makeReq();
  const candidates = [
    makeCandidate({ candidate_id: 'C-old' }),
    makeCandidate({ candidate_id: 'C-new' }),
  ];

  function overview(events: Event[], filter: MetricFilters = FILTER) {
    return calculateOverviewMetrics(
      [req], candidates, events, normalizeEventStages(events, DEFAULT_CONFIG.stageMapping),
      USERS, filter, DEFAULT_CONFIG, new Map(), new Map(), buildEventIndex(events),
      { skipRecruiterSummaries: true }
    );
  }

  test('only interviews inside the date range feed the median', () => {
    const events = [
      // Outside the window: a 10-day decision that used to drag the median up.
      makeEvent(EventType.INTERVIEW_COMPLETED, 'C-old', '2023-06-01T00:00:00Z', CanonicalStage.ONSITE),
      makeEvent(EventType.OFFER_EXTENDED, 'C-old', '2023-06-11T00:00:00Z', CanonicalStage.OFFER),
      // Inside: a 1-day decision.
      makeEvent(EventType.INTERVIEW_COMPLETED, 'C-new', '2024-02-10T00:00:00Z', CanonicalStage.ONSITE),
      makeEvent(EventType.OFFER_EXTENDED, 'C-new', '2024-02-11T00:00:00Z', CanonicalStage.OFFER),
    ];
    expect(overview(events).medianHMDecisionLatency).toBe(24);
  });

  test('takes the earliest decision after the interview, whatever order events load in', () => {
    // The later rejection is listed first — a .find() over the unsorted index
    // returned it and reported 240h instead of 24h.
    const events = [
      makeEvent(EventType.REJECTION_SENT, 'C-new', '2024-02-20T00:00:00Z', CanonicalStage.REJECTED),
      makeEvent(EventType.OFFER_EXTENDED, 'C-new', '2024-02-11T00:00:00Z', CanonicalStage.OFFER),
      makeEvent(EventType.INTERVIEW_COMPLETED, 'C-new', '2024-02-10T00:00:00Z', CanonicalStage.ONSITE),
    ];
    expect(overview(events).medianHMDecisionLatency).toBe(24);
  });

  test('a decision recorded before the last interview is not a latency', () => {
    const events = [
      makeEvent(EventType.OFFER_EXTENDED, 'C-new', '2024-02-05T00:00:00Z', CanonicalStage.OFFER),
      makeEvent(EventType.INTERVIEW_COMPLETED, 'C-new', '2024-02-10T00:00:00Z', CanonicalStage.ONSITE),
    ];
    expect(overview(events).medianHMDecisionLatency).toBeNull();
  });

  test('reqs excluded by the filters do not contribute', () => {
    const events = [
      makeEvent(EventType.INTERVIEW_COMPLETED, 'C-new', '2024-02-10T00:00:00Z', CanonicalStage.ONSITE),
      makeEvent(EventType.OFFER_EXTENDED, 'C-new', '2024-02-11T00:00:00Z', CanonicalStage.OFFER),
    ];
    const filtered = { ...FILTER, functions: ['Marketing'] };
    expect(overview(events, filtered).medianHMDecisionLatency).toBeNull();
  });
});

describe('calculateOverviewMetrics — weighted hires attribution', () => {
  test('weighted hires follow the credited recruiter, like totalHires', () => {
    // The req was reassigned to REC-2; the hire was credited to REC-1.
    const req = makeReq({ recruiter_id: 'REC-2' });
    const candidates = [
      makeCandidate({
        candidate_id: 'C-hired',
        disposition: CandidateDisposition.Hired,
        hired_at: new Date('2024-02-20T00:00:00Z'),
        attributed_recruiter_id: 'REC-1',
      }),
    ];
    const filter: MetricFilters = { ...FILTER, recruiterIds: ['REC-1'] };
    const result = calculateOverviewMetrics(
      [req], candidates, [], [], USERS, filter, DEFAULT_CONFIG,
      new Map([['REQ-1', 2]]), new Map(), buildEventIndex([]),
      { skipRecruiterSummaries: true }
    );

    expect(result.totalHires).toBe(1);
    expect(result.totalWeightedHires).toBe(2);
  });

  test('the req owner does not claim a hire credited elsewhere', () => {
    const req = makeReq({ recruiter_id: 'REC-2' });
    const candidates = [
      makeCandidate({
        candidate_id: 'C-hired',
        disposition: CandidateDisposition.Hired,
        hired_at: new Date('2024-02-20T00:00:00Z'),
        attributed_recruiter_id: 'REC-1',
      }),
    ];
    const filter: MetricFilters = { ...FILTER, recruiterIds: ['REC-2'] };
    const result = calculateOverviewMetrics(
      [req], candidates, [], [], USERS, filter, DEFAULT_CONFIG,
      new Map([['REQ-1', 2]]), new Map(), buildEventIndex([]),
      { skipRecruiterSummaries: true }
    );

    expect(result.totalHires).toBe(0);
    expect(result.totalWeightedHires).toBe(0);
  });
});
