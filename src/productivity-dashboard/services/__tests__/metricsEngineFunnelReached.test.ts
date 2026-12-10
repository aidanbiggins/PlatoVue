/**
 * Stage conversion (Recruiter page funnel, Pipeline targets "Actual"):
 *
 * 1. A pass is reaching the next stage by the one rule in
 *    enrichment/stageEntry.ts: an event into it, the candidate's current
 *    stage, an offer or hire date, or an accepted offer for Hired. Reading
 *    events alone scored every hire recorded only as a hire date as a loss:
 *    Offer → Hired read 0% on a page whose Hires tile said 107.
 * 2. A stage nothing in the dataset records anyone reaching has no rate:
 *    null, never a graded 0%.
 * 3. The team funnel is computed once over every req in the filters, never
 *    added up from leaderboard rows, which drop the reqs whose owner has no
 *    row (closed and on-hold reqs of a recruiter with no outcome).
 *
 * The skipped-stage and pending-offer rules are unchanged (owner decisions);
 * the tests below pin them so the labels that describe them stay true.
 */
import {
  calculateFunnelConversionMetrics,
  calculateOverviewMetrics,
  calculateRecruiterSummaries,
  funnelStagesRecorded,
  type FunnelContext,
} from '../metricsEngine';
import { normalizeEventStages } from '../stageNormalization';
import { collectStagesReached } from '../enrichment/stageEntry';
import { DEFAULT_CONFIG, type DashboardConfig } from '../../types/config';
import {
  Candidate, CandidateDisposition, CandidateSource, CanonicalStage, Event, EventType, FunnelConversionMetrics,
  HeadcountType, LocationRegion, LocationType, MetricFilters, Requisition, RequisitionStatus, User, UserRole,
} from '../../types';

const START = new Date('2026-01-01T00:00:00Z');
const END = new Date('2026-03-31T23:59:59Z');
const filters: MetricFilters = { dateRange: { startDate: START, endDate: END }, useWeighted: false, normalizeByLoad: false };
const d = (iso: string) => new Date(`${iso}T00:00:00Z`);

function req(overrides: Partial<Requisition> = {}): Requisition {
  return {
    req_id: 'REQ-1', req_title: 'Engineer', function: 'Engineering', job_family: 'Software', level: 'IC3',
    location_type: LocationType.Remote, location_region: LocationRegion.AMER, location_city: null,
    comp_band_min: null, comp_band_max: null, opened_at: d('2025-12-01'), closed_at: null,
    status: RequisitionStatus.Open, hiring_manager_id: 'HM-1', recruiter_id: 'REC-1', business_unit: null,
    headcount_type: HeadcountType.New, priority: null, target_start_date: null,
    candidate_slate_required: false, search_firm_used: false, raw_data: null,
    ...overrides,
  } as Requisition;
}

function cand(id: string, overrides: Partial<Candidate> = {}): Candidate {
  return {
    candidate_id: id, name: null, req_id: 'REQ-1', source: CandidateSource.Sourced, applied_at: d('2025-12-15'),
    first_contacted_at: null, current_stage: CanonicalStage.APPLIED, current_stage_entered_at: d('2025-12-15'),
    disposition: CandidateDisposition.Active, hired_at: null, offer_extended_at: null, offer_accepted_at: null,
    ...overrides,
  } as Candidate;
}

let seq = 0;
function ev(type: EventType, candidateId: string, at: string, toStage: string | null, reqId = 'REQ-1'): Event {
  seq += 1;
  return { event_id: `E-${seq}`, candidate_id: candidateId, req_id: reqId, event_type: type, from_stage: null, to_stage: toStage, actor_user_id: 'REC-1', event_at: d(at), metadata_json: null };
}

const USERS: User[] = [
  { user_id: 'REC-1', name: 'Rec One', role: UserRole.Recruiter, team: null, manager_user_id: null, email: null },
  { user_id: 'REC-QUIET', name: 'Rec Quiet', role: UserRole.Recruiter, team: null, manager_user_id: null, email: null },
];

/** The team funnel exactly as the Worker computes it. */
function teamFunnel(reqs: Requisition[], candidates: Candidate[], events: Event[], config: DashboardConfig = DEFAULT_CONFIG): FunnelConversionMetrics {
  const context: FunnelContext = {
    candidates,
    stageMapping: config.stageMapping,
    recordedStages: funnelStagesRecorded(candidates, events, config.stageMapping),
  };
  return calculateFunnelConversionMetrics(normalizeEventStages(events, config.stageMapping), reqs, null, filters, context);
}

/** The recruiter row's funnel, from the call the leaderboard makes. */
function rowFunnel(reqs: Requisition[], candidates: Candidate[], events: Event[], recruiterId = 'REC-1'): FunnelConversionMetrics {
  const rows = calculateRecruiterSummaries(
    reqs, candidates, events, normalizeEventStages(events, DEFAULT_CONFIG.stageMapping), USERS,
    filters, DEFAULT_CONFIG, new Map(), new Map()
  );
  return rows.find(r => r.recruiterId === recruiterId)!.funnelConversion;
}

const STEPS = ['screenToHmScreen', 'hmScreenToOnsite', 'onsiteToOffer', 'offerToHired'] as const;

/** The drawer lists exactly the rows each count was made of. */
function expectRefsMatchCounts(f: FunnelConversionMetrics) {
  for (const key of STEPS) {
    const step = f[key];
    expect(step.enteredRefs).toHaveLength(step.entered);
    expect(step.convertedRefs).toHaveLength(step.converted);
    const entrants = new Set(step.enteredRefs!.map(r => r.candidateId));
    for (const ref of step.convertedRefs!) expect(entrants.has(ref.candidateId)).toBe(true);
  }
}

describe('stage conversion: a pass is reaching the next stage by the one rule', () => {
  it('counts a hire recorded only as a hire date as reaching Hired', () => {
    const candidates = [
      cand('C-HIRED', {
        disposition: CandidateDisposition.Hired, current_stage: CanonicalStage.HIRED, current_stage_entered_at: null,
        offer_extended_at: d('2026-02-01'), offer_accepted_at: d('2026-02-05'), hired_at: d('2026-03-01'),
      }),
    ];
    // An offer event, and no event into Hired: how CSV tenants and this
    // fixture record hires.
    const events = [ev(EventType.OFFER_EXTENDED, 'C-HIRED', '2026-02-01', CanonicalStage.OFFER)];

    for (const f of [rowFunnel([req()], candidates, events), teamFunnel([req()], candidates, events)]) {
      expect(f.offerToHired).toMatchObject({ entered: 1, converted: 1, rate: 1, destinationRecorded: true });
      // The pass is dated by the earliest fact that records it: the acceptance.
      expect(f.offerToHired.convertedRefs).toEqual([{ candidateId: 'C-HIRED', at: d('2026-02-05') }]);
      expectRefsMatchCounts(f);
    }
  });

  it('counts a candidate whose current stage is the next stage, dated by that stage entry or not at all', () => {
    const candidates = [
      cand('C-DATED', { current_stage: CanonicalStage.HM_SCREEN, current_stage_entered_at: d('2026-02-10') }),
      cand('C-UNDATED', { current_stage: CanonicalStage.HM_SCREEN, current_stage_entered_at: null }),
      cand('C-STUCK', { current_stage: CanonicalStage.SCREEN, current_stage_entered_at: d('2026-01-12') }),
    ];
    const events = [
      ev(EventType.STAGE_CHANGE, 'C-DATED', '2026-01-10', CanonicalStage.SCREEN),
      ev(EventType.SCREEN_COMPLETED, 'C-UNDATED', '2026-01-11', CanonicalStage.SCREEN),
      ev(EventType.STAGE_CHANGE, 'C-STUCK', '2026-01-12', CanonicalStage.SCREEN),
    ];
    const f = teamFunnel([req()], candidates, events);
    expect(f.screenToHmScreen).toMatchObject({ entered: 3, converted: 2 });
    expect(f.screenToHmScreen.rate).toBeCloseTo(2 / 3, 10);
    // No date recorded for C-UNDATED's move: the ref says so, never a stand-in.
    expect(f.screenToHmScreen.convertedRefs).toEqual([
      { candidateId: 'C-DATED', at: d('2026-02-10') },
      { candidateId: 'C-UNDATED', at: null },
    ]);
    expectRefsMatchCounts(f);
  });

  it('counts an accepted offer as reaching Hired, and an offer still out as not hired yet', () => {
    const candidates = [
      cand('C-ACCEPTED', { current_stage: CanonicalStage.OFFER, offer_extended_at: d('2026-03-01'), offer_accepted_at: d('2026-03-04') }),
      cand('C-PENDING', { current_stage: CanonicalStage.OFFER, offer_extended_at: d('2026-03-02') }),
    ];
    const events = [
      ev(EventType.OFFER_EXTENDED, 'C-ACCEPTED', '2026-03-01', CanonicalStage.OFFER),
      ev(EventType.OFFER_EXTENDED, 'C-PENDING', '2026-03-02', CanonicalStage.OFFER),
    ];
    const f = teamFunnel([req()], candidates, events);
    expect(f.offerToHired).toMatchObject({ entered: 2, converted: 1, rate: 0.5, destinationRecorded: true });
    expect(f.offerToHired.convertedRefs).toEqual([{ candidateId: 'C-ACCEPTED', at: d('2026-03-04') }]);
  });

  it('does not count a skipped stage as a pass (the rule the label states)', () => {
    const candidates = [
      cand('C-SKIP', { current_stage: CanonicalStage.ONSITE, current_stage_entered_at: d('2026-02-01') }),
      // Someone else reaches HM screen, so the stage is recorded and the zero is real.
      cand('C-HM', { current_stage: CanonicalStage.HM_SCREEN, current_stage_entered_at: d('2026-02-02') }),
    ];
    const events = [
      ev(EventType.STAGE_CHANGE, 'C-SKIP', '2026-01-10', CanonicalStage.SCREEN),
      ev(EventType.STAGE_CHANGE, 'C-SKIP', '2026-02-01', CanonicalStage.ONSITE),
    ];
    const f = teamFunnel([req()], candidates, events);
    expect(f.screenToHmScreen).toMatchObject({ entered: 1, converted: 0, rate: 0, destinationRecorded: true });
  });
});

describe('stage conversion: a stage the data never records has no rate', () => {
  const offerOnly = () => ({
    candidates: [
      cand('C-1', { current_stage: CanonicalStage.OFFER, offer_extended_at: d('2026-02-01') }),
      cand('C-2', { current_stage: CanonicalStage.OFFER, offer_extended_at: d('2026-02-03') }),
    ],
    events: [
      ev(EventType.OFFER_EXTENDED, 'C-1', '2026-02-01', CanonicalStage.OFFER),
      ev(EventType.OFFER_EXTENDED, 'C-2', '2026-02-03', CanonicalStage.OFFER),
    ],
  });

  it('gives Offer → Hired a null rate, not 0%, when nothing records a hire', () => {
    const { candidates, events } = offerOnly();
    for (const f of [rowFunnel([req()], candidates, events), teamFunnel([req()], candidates, events)]) {
      expect(f.offerToHired.entered).toBe(2);
      expect(f.offerToHired.rate).toBeNull();
      expect(f.offerToHired.destinationRecorded).toBe(false);
      expect(f.offerToHired.convertedRefs).toEqual([]);
      // The entrants are still known and still open.
      expect(f.offerToHired.enteredRefs!.map(r => r.candidateId)).toEqual(['C-1', 'C-2']);
    }
  });

  it('keeps a real 0% when hires are recorded elsewhere in the dataset but none of this cohort reached Hired', () => {
    const { candidates, events } = offerOnly();
    // A hire on another req, outside the cohort and the window.
    const elsewhere = cand('C-OTHER', {
      req_id: 'REQ-2', disposition: CandidateDisposition.Hired, current_stage: CanonicalStage.HIRED, hired_at: d('2025-06-01'),
    });
    const f = teamFunnel([req(), req({ req_id: 'REQ-2' })], [...candidates, elsewhere], events);
    expect(f.offerToHired).toMatchObject({ entered: 2, converted: 0, rate: 0, destinationRecorded: true });
  });

  it('asks the whole dataset, not one recruiter\'s slice, whether a stage is recorded', () => {
    const { candidates, events } = offerOnly();
    // REC-2's hire is the only one recorded; REC-1's row must still read a real 0%.
    const other = cand('C-OTHER', {
      req_id: 'REQ-2', disposition: CandidateDisposition.Hired, current_stage: CanonicalStage.HIRED, hired_at: d('2026-02-20'),
    });
    const reqs = [req(), req({ req_id: 'REQ-2', recruiter_id: 'REC-2' })];
    const users = [...USERS, { user_id: 'REC-2', name: 'Rec Two', role: UserRole.Recruiter, team: null, manager_user_id: null, email: null } as User];
    const all = [...candidates, other];
    const rows = calculateRecruiterSummaries(
      reqs, all, events, normalizeEventStages(events, DEFAULT_CONFIG.stageMapping), users,
      filters, DEFAULT_CONFIG, new Map(), new Map()
    );
    const rec1 = rows.find(r => r.recruiterId === 'REC-1')!.funnelConversion.offerToHired;
    expect(rec1).toMatchObject({ entered: 2, converted: 0, rate: 0, destinationRecorded: true });
  });

  it('records a stage from any fact the reached rule reads', () => {
    const mapping = DEFAULT_CONFIG.stageMapping;
    expect(funnelStagesRecorded([], [], mapping).size).toBe(0);
    // An accepted offer alone records Hired.
    expect(funnelStagesRecorded([cand('A', { offer_accepted_at: d('2026-01-05') })], [], mapping).has(CanonicalStage.HIRED)).toBe(true);
    // A current stage alone records that stage.
    expect(funnelStagesRecorded([cand('B', { current_stage: CanonicalStage.HM_SCREEN })], [], mapping).has(CanonicalStage.HM_SCREEN)).toBe(true);
    // Any event type into a stage records it; an OFFER_DECLINED lands in Withdrew, not Offer.
    const recorded = funnelStagesRecorded([], [
      ev(EventType.INTERVIEW_COMPLETED, 'C', '2026-01-05', CanonicalStage.ONSITE),
      ev(EventType.OFFER_DECLINED, 'C', '2026-01-06', CanonicalStage.WITHDREW),
    ], mapping);
    expect([...recorded].sort()).toEqual([CanonicalStage.ONSITE, CanonicalStage.WITHDREW].sort());
  });
});

describe('the team funnel: once over every req in the filters', () => {
  // REC-QUIET owns an on-hold req with screens in the window, and has no open
  // req and no outcome, so no leaderboard row.
  const reqs = [req(), req({ req_id: 'REQ-HOLD', recruiter_id: 'REC-QUIET', status: RequisitionStatus.OnHold })];
  const candidates = [
    cand('C-1', { current_stage: CanonicalStage.HM_SCREEN, current_stage_entered_at: d('2026-02-01') }),
    cand('C-2', { current_stage: CanonicalStage.SCREEN }),
    cand('C-HOLD', { req_id: 'REQ-HOLD', current_stage: CanonicalStage.HM_SCREEN, current_stage_entered_at: d('2026-02-05') }),
  ];
  const events = [
    ev(EventType.STAGE_CHANGE, 'C-1', '2026-01-10', CanonicalStage.SCREEN),
    ev(EventType.STAGE_CHANGE, 'C-2', '2026-01-11', CanonicalStage.SCREEN),
    ev(EventType.STAGE_CHANGE, 'C-HOLD', '2026-01-12', CanonicalStage.SCREEN, 'REQ-HOLD'),
  ];

  it('rides on the overview and counts the reqs whose owner has no row', () => {
    const normalized = normalizeEventStages(events, DEFAULT_CONFIG.stageMapping);
    const overview = calculateOverviewMetrics(reqs, candidates, events, normalized, USERS, filters, DEFAULT_CONFIG, new Map(), new Map());
    expect(overview.recruiterSummaries.map(r => r.recruiterId)).not.toContain('REC-QUIET');

    const pooledEntered = overview.recruiterSummaries.reduce((n, r) => n + r.funnelConversion.screenToHmScreen.entered, 0);
    expect(pooledEntered).toBe(2);

    expect(overview.funnelConversion).toBeDefined();
    expect(overview.funnelConversion!.screenToHmScreen).toMatchObject({ entered: 3, converted: 2 });
    expect(overview.funnelConversion).toEqual(teamFunnel(reqs, candidates, events));
    expectRefsMatchCounts(overview.funnelConversion!);
  });

  it('follows the filters: a recruiter filter gives that recruiter\'s reqs', () => {
    const normalized = normalizeEventStages(events, DEFAULT_CONFIG.stageMapping);
    const overview = calculateOverviewMetrics(reqs, candidates, events, normalized, USERS, { ...filters, recruiterIds: ['REC-QUIET'] }, DEFAULT_CONFIG, new Map(), new Map());
    expect(overview.funnelConversion!.screenToHmScreen).toMatchObject({ entered: 1, converted: 1, rate: 1 });
    expect(overview.funnelConversion!.screenToHmScreen.enteredRefs!.map(r => r.candidateId)).toEqual(['C-HOLD']);
  });

  it('is left to the caller when the recruiter rows are skipped', () => {
    const normalized = normalizeEventStages(events, DEFAULT_CONFIG.stageMapping);
    const base = calculateOverviewMetrics(reqs, candidates, events, normalized, USERS, filters, DEFAULT_CONFIG, new Map(), new Map(), undefined, { skipRecruiterSummaries: true });
    expect(base.funnelConversion).toBeUndefined();
  });
});

// The Worker computes the funnel for the team, for every row and again for
// the prior rows. The cohorts took one pass over the events per step (every
// event's date tested four times) and funnelStagesRecorded built a Set per
// candidate only to take their union. Same numbers, same rows, less work.
describe('the funnel in one pass', () => {
  it('builds every step\'s cohort by the rules each pass applied', () => {
    const reqs = [req(), req({ req_id: 'REQ-2', recruiter_id: 'REC-2' })];
    const candidates = [
      cand('C-EARLY', { current_stage: CanonicalStage.HM_SCREEN, current_stage_entered_at: d('2026-02-15') }),
      cand('C-BEFORE'),
      cand('C-DECLINE', { current_stage: CanonicalStage.OFFER }),
      cand('C-OTHER-REQ', { req_id: 'REQ-2' }),
    ];
    const events = [
      // Two Screen entries in the window: the earlier one is the cohort's date.
      ev(EventType.STAGE_CHANGE, 'C-EARLY', '2026-02-10', CanonicalStage.SCREEN),
      ev(EventType.SCREEN_COMPLETED, 'C-EARLY', '2026-01-20', CanonicalStage.SCREEN),
      ev(EventType.STAGE_CHANGE, 'C-EARLY', '2026-02-15', CanonicalStage.HM_SCREEN),
      // Entered Screen before the window: not in the cohort, still an entry.
      ev(EventType.STAGE_CHANGE, 'C-BEFORE', '2025-12-20', CanonicalStage.SCREEN),
      ev(EventType.STAGE_CHANGE, 'C-BEFORE', '2026-01-15', CanonicalStage.HM_SCREEN),
      // A decline that names Offer as its stage does not enter Offer.
      ev(EventType.OFFER_DECLINED, 'C-DECLINE', '2026-02-01', CanonicalStage.OFFER),
      // No destination stage: no entry.
      ev(EventType.STAGE_CHANGE, 'C-DECLINE', '2026-02-02', null),
      // Another recruiter's req, for REC-1's own funnel.
      ev(EventType.STAGE_CHANGE, 'C-OTHER-REQ', '2026-02-03', CanonicalStage.SCREEN, 'REQ-2'),
    ];
    const context: FunnelContext = { candidates, stageMapping: DEFAULT_CONFIG.stageMapping, recordedStages: funnelStagesRecorded(candidates, events, DEFAULT_CONFIG.stageMapping) };
    const normalized = normalizeEventStages(events, DEFAULT_CONFIG.stageMapping);

    const own = calculateFunnelConversionMetrics(normalized, reqs, 'REC-1', filters, context);
    expect(own.screenToHmScreen.enteredRefs).toEqual([{ candidateId: 'C-EARLY', at: d('2026-01-20') }]);
    expect(own.screenToHmScreen.convertedRefs).toEqual([{ candidateId: 'C-EARLY', at: d('2026-02-15') }]);
    // C-BEFORE entered HM screen in the window; C-EARLY did too.
    expect(own.hmScreenToOnsite.enteredRefs!.map(r => r.candidateId).sort()).toEqual(['C-BEFORE', 'C-EARLY']);
    expect(own.onsiteToOffer.entered).toBe(0);
    expect(own.offerToHired.entered).toBe(0);
    expectRefsMatchCounts(own);

    const team = calculateFunnelConversionMetrics(normalized, reqs, null, filters, context);
    expect(team.screenToHmScreen.enteredRefs!.map(r => r.candidateId)).toEqual(['C-EARLY', 'C-OTHER-REQ']);
    expect(team.screenToHmScreen.converted).toBe(1);
    expectRefsMatchCounts(team);
  });

  it('records the same stages as the reached rule\'s per-candidate sets, unioned', () => {
    const mapping = DEFAULT_CONFIG.stageMapping;
    const candidates = [
      cand('A', { current_stage: CanonicalStage.ONSITE }),
      cand('B', { current_stage: 'Not a stage anyone mapped' }),
      cand('C', { offer_extended_at: d('2026-01-03') }),
      cand('D', { disposition: CandidateDisposition.Hired, hired_at: d('2026-01-04') }),
      cand('E', { disposition: CandidateDisposition.Rejected, current_stage: CanonicalStage.SCREEN }),
      cand('F', { disposition: CandidateDisposition.Withdrawn }),
    ];
    const events = [ev(EventType.STAGE_CHANGE, 'A', '2026-01-02', CanonicalStage.FINAL)];
    const union = new Set<CanonicalStage>();
    for (const stages of collectStagesReached(candidates, events, mapping).values()) for (const st of stages) union.add(st);
    expect([...funnelStagesRecorded(candidates, events, mapping)].sort()).toEqual([...union].sort());

    // An accepted offer still records Hired on its own.
    const accepted = [cand('G', { offer_accepted_at: d('2026-01-05') })];
    expect(funnelStagesRecorded(accepted, [], mapping).has(CanonicalStage.HIRED)).toBe(true);
    expect(collectStagesReached(accepted, [], mapping).get('G')?.has(CanonicalStage.HIRED) ?? false).toBe(false);
  });
});

