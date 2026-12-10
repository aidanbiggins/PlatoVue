/**
 * Scenario Context Builder Tests
 *
 * Guards the "data cannot lie" contract for the scenario library:
 * - the builder is deterministic (no Math.random anywhere in the pipeline)
 * - every rate uses one cohort for numerator and denominator
 * - an unobserved value is null, never a default constant
 * - no rendered string ever contains "Infinity"
 */

import { buildScenarioContext } from '../scenarioContextBuilder';
import { runSpinUpTeamScenario } from '../scenarios/spinUpTeamScenario';
import { runRecruiterLeavesScenario } from '../scenarios/recruiterLeavesScenario';
import { runHiringFreezeScenario } from '../scenarios/hiringFreezeScenario';
import { DashboardState, DataStore } from '../../types';
import {
  Candidate,
  CandidateDisposition,
  Event,
  EventType,
  Requisition,
} from '../../types/entities';
import { DEFAULT_CONFIG } from '../../types/config';
import {
  ScenarioContext,
  ScenarioInput,
  ScenarioOutput,
  SpinUpTeamParams,
  RecruiterLeavesParams,
  HiringFreezeParams,
} from '../../types/scenarioTypes';

// forecastingService (reached through the scenario engine) loads a Worker with import.meta.url, which Jest cannot parse.
jest.mock('../../workers/forecastingWorkerLoader', () => ({ getForecastingWorker: jest.fn(() => null) }));

const DAY = 24 * 60 * 60 * 1000;
const T0 = new Date('2026-01-01T00:00:00.000Z');
const at = (days: number) => new Date(T0.getTime() + days * DAY);

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

function req(overrides: Partial<Requisition> & { req_id: string }): Requisition {
  return {
    req_title: 'Engineer',
    status: 'Open',
    recruiter_id: 'rec1',
    hiring_manager_id: 'hm1',
    job_family: 'Engineering',
    level: 'L4',
    opened_at: at(0),
    closed_at: null,
    ...overrides,
  } as unknown as Requisition;
}

function cand(overrides: Partial<Candidate> & { candidate_id: string; req_id: string }): Candidate {
  return {
    name: null,
    source: 'Unknown',
    applied_at: at(0),
    first_contacted_at: null,
    current_stage: 'SCREEN',
    current_stage_entered_at: at(1),
    disposition: CandidateDisposition.Active,
    hired_at: null,
    offer_extended_at: null,
    offer_accepted_at: null,
    ...overrides,
  } as unknown as Candidate;
}

function evt(overrides: Partial<Event> & { event_id: string; candidate_id: string; req_id: string }): Event {
  return {
    event_type: EventType.STAGE_CHANGE,
    from_stage: null,
    to_stage: 'SCREEN',
    actor_user_id: 'u1',
    event_at: at(1),
    metadata_json: null,
    ...overrides,
  } as unknown as Event;
}

function makeState(parts: {
  requisitions?: Requisition[];
  candidates?: Candidate[];
  events?: Event[];
  users?: unknown[];
  config?: typeof DEFAULT_CONFIG;
}): DashboardState {
  const dataStore = {
    requisitions: parts.requisitions ?? [],
    candidates: parts.candidates ?? [],
    events: parts.events ?? [],
    users: parts.users ?? [],
    config: parts.config ?? DEFAULT_CONFIG,
    dataHealth: {},
    lastImportAt: null,
    importSource: 'csv',
  } as unknown as DataStore;
  return { dataStore } as unknown as DashboardState;
}

/** Every string reachable in an output object (descriptions, citations, evidence). */
function collectStrings(value: unknown, out: string[] = []): string[] {
  if (typeof value === 'string') out.push(value);
  else if (typeof value === 'number') out.push(String(value));
  else if (Array.isArray(value)) value.forEach(v => collectStrings(v, out));
  else if (value && typeof value === 'object' && !(value instanceof Date)) {
    Object.values(value as Record<string, unknown>).forEach(v => collectStrings(v, out));
  }
  return out;
}

function expectNoInfinity(output: ScenarioOutput) {
  const strings = collectStrings(output);
  const offenders = strings.filter(s => /infinity|nan/i.test(s));
  expect(offenders).toEqual([]);
}

// ---------------------------------------------------------------------------
// Determinism
// ---------------------------------------------------------------------------

describe('buildScenarioContext determinism', () => {
  const state = makeState({
    requisitions: [
      req({ req_id: 'r1' }),
      req({ req_id: 'r2', hiring_manager_id: 'hm2', status: 'CLOSED', closed_at: at(40) }),
    ],
    candidates: [
      cand({ candidate_id: 'c1', req_id: 'r1' }),
      cand({ candidate_id: 'c2', req_id: 'r2', current_stage: 'HIRED', hired_at: at(38) }),
    ],
    events: [
      evt({ event_id: 'e1', candidate_id: 'c1', req_id: 'r1' }),
      evt({ event_id: 'e2', candidate_id: 'c2', req_id: 'r2', event_type: EventType.INTERVIEW_COMPLETED, to_stage: 'ONSITE', event_at: at(10) }),
      evt({ event_id: 'e3', candidate_id: 'c2', req_id: 'r2', event_type: EventType.FEEDBACK_SUBMITTED, to_stage: null, event_at: at(13) }),
    ],
  });

  it('produces identical output across runs', () => {
    const first = buildScenarioContext(state);
    const second = buildScenarioContext(state);
    expect(JSON.stringify(second)).toEqual(JSON.stringify(first));
  });

  it('never calls Math.random', () => {
    const spy = jest.spyOn(Math, 'random');
    buildScenarioContext(state);
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });
});

// ---------------------------------------------------------------------------
// Recruiting roster
// ---------------------------------------------------------------------------

function user(parts: { user_id: string; name: string; recruiter_status?: string }) {
  return {
    role: 'Recruiter',
    team: null,
    manager_user_id: null,
    email: null,
    ...parts,
  } as never;
}

describe('recruiter roster', () => {
  const users = [
    user({ user_id: 'rec1', name: 'Dana Lee', recruiter_status: 'active' }),
    // Carries the recruiter role in the ATS but owns nothing — the Greenhouse
    // pull mirrors every employee, which is how 52 names got into the picker.
    user({ user_id: 'rec-role-only', name: 'Casey Role', recruiter_status: 'active' }),
    // Departed: never listed, even though they own a req.
    user({ user_id: 'rec-gone', name: 'Alex Gone', recruiter_status: 'disabled' }),
    user({ user_id: 'rec-closed-only', name: 'Bo Quiet', recruiter_status: 'active' }),
  ];

  const state = makeState({
    users,
    requisitions: [
      req({ req_id: 'r1', recruiter_id: 'rec1' }),
      req({ req_id: 'r2', recruiter_id: 'rec-gone' }),
      req({ req_id: 'r3', recruiter_id: 'rec-closed-only', status: 'Closed', closed_at: at(30) }),
    ],
    candidates: [
      cand({ candidate_id: 'c1', req_id: 'r1', current_stage: 'ONSITE' }),
      cand({ candidate_id: 'c2', req_id: 'r2', current_stage: 'SCREEN' }),
    ],
    events: [],
  });

  const ctx = buildScenarioContext(state);

  it('lists requisition owners only, never everyone with a recruiter role', () => {
    const ids = ctx.recruiters.map(r => r.recruiter_id);
    expect(ids).toContain('rec1');
    expect(ids).not.toContain('rec-role-only');
  });

  it('excludes departed (ATS-disabled) users', () => {
    expect(ctx.recruiters.map(r => r.recruiter_id)).not.toContain('rec-gone');
  });

  it('carries real names, sorted, with no fabricated "Recruiter N" label', () => {
    const names = ctx.recruiters.map(r => r.name);
    expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b)));
    expect(names).toContain('Dana Lee');
    expect(names.some(n => /^Recruiter \d+$/.test(n))).toBe(false);
    expect(names.some(n => n.startsWith('Recruiter rec'))).toBe(false);
  });

  it('measures utilization in weekly hours from the lifecycle workload model', () => {
    const dana = ctx.recruiters.find(r => r.recruiter_id === 'rec1')!;
    expect(dana.open_req_count).toBe(1);
    expect(dana.demand_hours).toBeGreaterThan(0);
    expect(dana.capacity_hours).toBeGreaterThan(0);
    // The model rounds utilization to 2dp and hours to 1dp, so compare loosely.
    expect(dana.utilization).toBeCloseTo(dana.demand_hours / dana.capacity_hours, 1);
  });

  it('is the Capacity roster: an owner of closed reqs only is not on it (OD-03)', () => {
    expect(ctx.recruiters.map(r => r.recruiter_id)).not.toContain('rec-closed-only');
  });

  it('names hiring managers instead of numbering them', () => {
    const hmState = makeState({
      users: [user({ user_id: 'hm1', name: 'Jordan Reyes', recruiter_status: 'active' })],
      requisitions: [req({ req_id: 'r1', hiring_manager_id: 'hm1' })],
      candidates: [],
      events: [],
    });
    expect(buildScenarioContext(hmState).hiringManagers[0].name).toBe('Jordan Reyes');
  });
});

// ---------------------------------------------------------------------------
// Workload fallback: screens held come from the store, as on Capacity
// (docs/unbooked-interviews-2026-10-11.md, R3/R7)
// ---------------------------------------------------------------------------

describe('workload fallback screens held', () => {
  const NOW = new Date('2026-09-09T15:00:00Z');
  const card = (candidate: string, day: string): Event => evt({
    event_id: `card-${candidate}`,
    candidate_id: candidate,
    req_id: 'r1',
    event_type: EventType.FEEDBACK_SUBMITTED,
    to_stage: 'SCREEN',
    actor_user_id: 'rec1',
    event_at: new Date(`${day}T18:00:00Z`),
    metadata_json: JSON.stringify({ interviewer_id: 'rec1', interview_name: 'Recruiter Screen', overall_recommendation: 'yes', interviewed_at: day }),
  });
  // The kit was only ever booked for a sourced candidate, months back.
  const booking = evt({
    event_id: 'bk-src',
    candidate_id: 'c-src',
    req_id: 'r1',
    event_type: EventType.SCREEN_COMPLETED,
    to_stage: 'SCREEN',
    actor_user_id: 'coord',
    event_at: new Date('2026-06-01T10:00:00Z'),
    metadata_json: JSON.stringify({ interview_name: 'Recruiter Screen', interviewer_ids: ['rec1'], started_at: '2026-06-01T10:00:00Z', duration_min: 20 }),
  });
  const users = [user({ user_id: 'rec1', name: 'Dana Lee', recruiter_status: 'active' })];
  const requisitions = [req({ req_id: 'r1', recruiter_id: 'rec1' })];
  const referrals = ['c-ref1', 'c-ref2', 'c-ref3'].map(id => cand({ candidate_id: id, req_id: 'r1', source: 'Referral' } as never));
  const cards = [card('c-ref1', '2026-08-19'), card('c-ref2', '2026-08-26'), card('c-ref3', '2026-09-02')];
  const storeCandidates = [...referrals, cand({ candidate_id: 'c-src', req_id: 'r1', source: 'Sourced' } as never)];
  const storeEvents = [booking, ...cards];

  /** The provider's state under a "Referral" source filter: a slice of the store. */
  const sliceState = (events: Event[]) => {
    const state = makeState({ users, requisitions, candidates: referrals, events });
    return { ...state, weeklyTrendsAsOf: NOW, filters: { sources: ['Referral'] } } as unknown as DashboardState;
  };
  const demandOf = (ctx: ScenarioContext) => ctx.recruiters.find(r => r.recruiter_id === 'rec1')!.demand_hours;

  it('counts a scorecard-only screen in a filtered view, and prices it from the store\'s booked lengths once the store is given', () => {
    const noCards = demandOf(buildScenarioContext(sliceState([])));
    const sliceOnly = demandOf(buildScenarioContext(sliceState(cards)));
    const withStore = demandOf(buildScenarioContext(sliceState(cards), { store: { events: storeEvents, candidates: storeCandidates } }));
    // The cards count on the slice alone: the kit's booking is not needed
    // (a never-booked kit counts at Greenhouse's stage until an admin maps it).
    expect(sliceOnly).toBeLessThan(noCards);
    // From the store the same three screens are priced at rec1's own booked
    // 20-minute median plus review and scheduling, not the default length.
    expect(withStore).not.toBe(sliceOnly);
  });
});

// ---------------------------------------------------------------------------
// HM feedback latency
// ---------------------------------------------------------------------------

describe('hiring manager feedback latency', () => {
  it('is the measured median days from interview completed to feedback submitted', () => {
    const state = makeState({
      requisitions: [req({ req_id: 'r1', hiring_manager_id: 'hm1' })],
      candidates: [
        cand({ candidate_id: 'c1', req_id: 'r1' }),
        cand({ candidate_id: 'c2', req_id: 'r1' }),
        cand({ candidate_id: 'c3', req_id: 'r1' }),
      ],
      events: [
        // c1: 2 days, c2: 4 days, c3: 9 days -> median 4
        evt({ event_id: 'i1', candidate_id: 'c1', req_id: 'r1', event_type: EventType.INTERVIEW_COMPLETED, event_at: at(1) }),
        evt({ event_id: 'f1', candidate_id: 'c1', req_id: 'r1', event_type: EventType.FEEDBACK_SUBMITTED, to_stage: null, event_at: at(3) }),
        evt({ event_id: 'i2', candidate_id: 'c2', req_id: 'r1', event_type: EventType.INTERVIEW_COMPLETED, event_at: at(1) }),
        evt({ event_id: 'f2', candidate_id: 'c2', req_id: 'r1', event_type: EventType.FEEDBACK_SUBMITTED, to_stage: null, event_at: at(5) }),
        evt({ event_id: 'i3', candidate_id: 'c3', req_id: 'r1', event_type: EventType.INTERVIEW_COMPLETED, event_at: at(1) }),
        evt({ event_id: 'f3', candidate_id: 'c3', req_id: 'r1', event_type: EventType.FEEDBACK_SUBMITTED, to_stage: null, event_at: at(10) }),
      ],
    });

    const ctx = buildScenarioContext(state);
    expect(ctx.hiringManagers).toHaveLength(1);
    expect(ctx.hiringManagers[0].avg_feedback_days).toBe(4);
  });

  it('is null when the HM has no feedback events', () => {
    const state = makeState({
      requisitions: [req({ req_id: 'r1', hiring_manager_id: 'hm1' })],
      candidates: [cand({ candidate_id: 'c1', req_id: 'r1' })],
      events: [
        evt({ event_id: 'i1', candidate_id: 'c1', req_id: 'r1', event_type: EventType.INTERVIEW_COMPLETED, event_at: at(1) }),
      ],
    });

    const ctx = buildScenarioContext(state);
    expect(ctx.hiringManagers[0].avg_feedback_days).toBeNull();
  });

  it('is null when there are no events at all', () => {
    const state = makeState({
      requisitions: [req({ req_id: 'r1', hiring_manager_id: 'hm1' })],
      candidates: [cand({ candidate_id: 'c1', req_id: 'r1' })],
      events: [],
    });

    expect(buildScenarioContext(state).hiringManagers[0].avg_feedback_days).toBeNull();
  });

  describe('steps that are not interviews (Ignore, or hosted "No scorecard")', () => {
    const decided = '2026-11-14T00:00:00.000Z';
    const lunch = JSON.stringify({ interview_name: 'Candidate Lunch' });
    // c1: a real interview answered in 2 days; c2: only a lunch, its card 9 days on.
    const events = [
      evt({ event_id: 'i1', candidate_id: 'c1', req_id: 'r1', event_type: EventType.INTERVIEW_COMPLETED, event_at: at(1) }),
      evt({ event_id: 'f1', candidate_id: 'c1', req_id: 'r1', event_type: EventType.FEEDBACK_SUBMITTED, to_stage: null, event_at: at(3) }),
      evt({ event_id: 'l2', candidate_id: 'c2', req_id: 'r1', event_type: EventType.INTERVIEW_COMPLETED, event_at: at(1), metadata_json: lunch }),
      evt({ event_id: 'lf2', candidate_id: 'c2', req_id: 'r1', event_type: EventType.FEEDBACK_SUBMITTED, to_stage: null, event_at: at(10), metadata_json: lunch }),
    ];
    const stateWith = (config: typeof DEFAULT_CONFIG) => makeState({
      requisitions: [req({ req_id: 'r1', hiring_manager_id: 'hm1' })],
      candidates: [cand({ candidate_id: 'c1', req_id: 'r1' }), cand({ candidate_id: 'c2', req_id: 'r1' })],
      events,
      config,
    });

    it('without a mapping, the lunch is measured exactly as before', () => {
      expect(buildScenarioContext(stateWith(DEFAULT_CONFIG)).hiringManagers[0].avg_feedback_days).toBe(5.5);
    });

    it.each([
      ['hosted', { 'candidate lunch': { milestone: 'ONSITE' as const, scorecard: false as const, decidedAt: decided } }],
      ['ignored', { 'candidate lunch': { milestone: 'ignore' as const, decidedAt: decided } }],
    ])('a %s step never enters the HM feedback latency', (_label, interviewSteps) => {
      const ctx = buildScenarioContext(stateWith({ ...DEFAULT_CONFIG, interviewSteps }));
      expect(ctx.hiringManagers[0].avg_feedback_days).toBe(2);
    });
  });

  it('ignores feedback submitted before the interview', () => {
    const state = makeState({
      requisitions: [req({ req_id: 'r1', hiring_manager_id: 'hm1' })],
      candidates: [cand({ candidate_id: 'c1', req_id: 'r1' })],
      events: [
        evt({ event_id: 'i1', candidate_id: 'c1', req_id: 'r1', event_type: EventType.INTERVIEW_COMPLETED, event_at: at(5) }),
        evt({ event_id: 'f1', candidate_id: 'c1', req_id: 'r1', event_type: EventType.FEEDBACK_SUBMITTED, to_stage: null, event_at: at(2) }),
      ],
    });

    expect(buildScenarioContext(state).hiringManagers[0].avg_feedback_days).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Accept rate
// ---------------------------------------------------------------------------

describe('accept rate', () => {
  it('is accepted / offered over the same offer cohort', () => {
    const state = makeState({
      requisitions: [req({ req_id: 'r1' })],
      candidates: [
        cand({ candidate_id: 'a1', req_id: 'r1', offer_extended_at: at(10), offer_accepted_at: at(12), current_stage: 'HIRED', hired_at: at(12), disposition: CandidateDisposition.Hired }),
        cand({ candidate_id: 'a2', req_id: 'r1', offer_extended_at: at(10), offer_accepted_at: at(13), current_stage: 'HIRED', hired_at: at(13), disposition: CandidateDisposition.Hired }),
        cand({ candidate_id: 'a3', req_id: 'r1', offer_extended_at: at(10), offer_accepted_at: at(14), current_stage: 'HIRED', hired_at: at(14), disposition: CandidateDisposition.Hired }),
        // Declined: still in the denominator, never in the numerator.
        cand({ candidate_id: 'd1', req_id: 'r1', offer_extended_at: at(10), current_stage: 'REJECTED' }),
      ],
      events: [],
    });

    // 3 accepted / 4 offered
    expect(buildScenarioContext(state).benchmarks?.accept_rate).toBeCloseTo(0.75, 5);
  });

  it('counts a decline recorded only as an OFFER_DECLINED event', () => {
    const state = makeState({
      requisitions: [req({ req_id: 'r1' })],
      candidates: [
        cand({ candidate_id: 'a1', req_id: 'r1', offer_extended_at: at(10), offer_accepted_at: at(12) }),
        cand({ candidate_id: 'd1', req_id: 'r1' }),
      ],
      events: [
        evt({ event_id: 'x1', candidate_id: 'd1', req_id: 'r1', event_type: EventType.OFFER_DECLINED, to_stage: null, event_at: at(11) }),
      ],
    });

    expect(buildScenarioContext(state).benchmarks?.accept_rate).toBeCloseTo(0.5, 5);
  });

  it('never exceeds 100% when hires exist outside the offer cohort', () => {
    // The old bug: numerator counted every current_stage === 'HIRED' candidate
    // while the denominator only held candidates sitting at OFFER right now.
    const state = makeState({
      requisitions: [req({ req_id: 'r1' })],
      candidates: [
        cand({ candidate_id: 'h1', req_id: 'r1', current_stage: 'HIRED', hired_at: at(5), disposition: CandidateDisposition.Hired }),
        cand({ candidate_id: 'h2', req_id: 'r1', current_stage: 'HIRED', hired_at: at(6), disposition: CandidateDisposition.Hired }),
        cand({ candidate_id: 'o1', req_id: 'r1', current_stage: 'OFFER', offer_extended_at: at(20) }),
      ],
      events: [],
    });

    const rate = buildScenarioContext(state).benchmarks!.accept_rate!;
    expect(rate).toBeLessThanOrEqual(1);
    // One offer on record, not yet accepted.
    expect(rate).toBe(0);
  });

  it('is 0 (not a default) when every offer was declined', () => {
    const state = makeState({
      requisitions: [req({ req_id: 'r1' })],
      candidates: [
        cand({ candidate_id: 'd1', req_id: 'r1', offer_extended_at: at(10) }),
        cand({ candidate_id: 'd2', req_id: 'r1', offer_extended_at: at(11) }),
      ],
      events: [],
    });

    expect(buildScenarioContext(state).benchmarks?.accept_rate).toBe(0);
  });

  it('is null when no offer was ever made', () => {
    const state = makeState({
      requisitions: [req({ req_id: 'r1' })],
      candidates: [cand({ candidate_id: 'c1', req_id: 'r1' })],
      events: [],
    });

    expect(buildScenarioContext(state).benchmarks?.accept_rate).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Other benchmarks
// ---------------------------------------------------------------------------

describe('other benchmarks', () => {
  it('leaves median TTF null when no closed req has a usable duration', () => {
    const state = makeState({
      requisitions: [req({ req_id: 'r1' })],
      candidates: [],
      events: [],
    });

    expect(buildScenarioContext(state).benchmarks?.median_ttf_days).toBeNull();
  });

  it('measures median TTF from the normalized "Closed" status, not an exact "CLOSED" match', () => {
    const state = makeState({
      requisitions: [
        req({ req_id: 'r1', status: 'Closed', opened_at: at(0), closed_at: at(30) }),
        req({ req_id: 'r2', status: 'Closed', opened_at: at(0), closed_at: at(40) }),
        req({ req_id: 'r3', status: 'Closed', opened_at: at(0), closed_at: at(50) }),
      ],
      candidates: [],
      events: [],
    });

    expect(buildScenarioContext(state).benchmarks?.median_ttf_days).toBe(40);
  });

  it('leaves candidates per hire null when no hire is observed', () => {
    const state = makeState({
      requisitions: [req({ req_id: 'r1' })],
      candidates: [cand({ candidate_id: 'c1', req_id: 'r1' })],
      events: [],
    });

    expect(buildScenarioContext(state).benchmarks?.candidates_per_hire).toBeNull();
  });

  it('emits funnel rates only for stages that were actually reached', () => {
    const state = makeState({
      requisitions: [req({ req_id: 'r1' })],
      candidates: [
        cand({ candidate_id: 'c1', req_id: 'r1', current_stage: 'SCREEN' }),
        cand({ candidate_id: 'c2', req_id: 'r1', current_stage: 'SCREEN' }),
      ],
      events: [],
    });

    const rates = buildScenarioContext(state).benchmarks!.funnel_conversion_rates;
    // Nobody reached ONSITE/FINAL/OFFER, so those stages carry no assumed rate.
    expect(rates).not.toHaveProperty('ONSITE');
    expect(rates).not.toHaveProperty('OFFER');
    expect(rates).not.toHaveProperty('HM_SCREEN');
    expect(rates).not.toHaveProperty('FINAL');
    // SCREEN was reached but nobody passed it: an observed 0, not a 60% prior.
    expect(rates.SCREEN).toBe(0);
  });

  it('reads stage entry from any event type, not STAGE_CHANGE alone', () => {
    const state = makeState({
      requisitions: [req({ req_id: 'r1' })],
      candidates: [
        cand({ candidate_id: 'c1', req_id: 'r1', current_stage: 'ONSITE' }),
        cand({ candidate_id: 'c2', req_id: 'r1', current_stage: 'ONSITE' }),
      ],
      events: [
        // An ATS pull records the offer as OFFER_EXTENDED, never STAGE_CHANGE.
        evt({ event_id: 'o1', candidate_id: 'c1', req_id: 'r1', event_type: EventType.OFFER_EXTENDED, to_stage: 'OFFER', event_at: at(20) }),
      ],
    });

    const rates = buildScenarioContext(state).benchmarks!.funnel_conversion_rates;
    expect(rates.ONSITE).toBeCloseTo(0.5, 5); // 1 of 2 reached OFFER
  });
});

// ---------------------------------------------------------------------------
// Infinity never reaches the UI
// ---------------------------------------------------------------------------

function baseScenarioContext(overrides: Partial<ScenarioContext> = {}): ScenarioContext {
  return {
    org_id: 'test-org',
    dataset_id: 'test-dataset',
    requisitions: [
      { req_id: 'r1', title: 'Engineer', status: 'OPEN', recruiter_id: 'rec1', hiring_manager_id: 'hm1', job_family: 'Engineering', level: 'L4', location_type: 'Hybrid', opened_at: at(0), closed_at: null },
      { req_id: 'r2', title: 'Engineer 2', status: 'CLOSED', recruiter_id: 'rec2', hiring_manager_id: 'hm1', job_family: 'Engineering', level: 'L4', location_type: 'Hybrid', opened_at: at(0), closed_at: at(30) },
      { req_id: 'r3', title: 'Engineer 3', status: 'CLOSED', recruiter_id: 'rec2', hiring_manager_id: 'hm1', job_family: 'Engineering', level: 'L4', location_type: 'Hybrid', opened_at: at(0), closed_at: at(40) },
      { req_id: 'r4', title: 'Engineer 4', status: 'CLOSED', recruiter_id: 'rec3', hiring_manager_id: 'hm1', job_family: 'Engineering', level: 'L4', location_type: 'Hybrid', opened_at: at(0), closed_at: at(50) },
    ],
    candidates: [],
    events: [],
    recruiters: [
      { recruiter_id: 'rec1', name: 'A', capacity_hours: 0, demand_hours: 40, utilization: 0 },
      { recruiter_id: 'rec2', name: 'B', capacity_hours: 0, demand_hours: 30, utilization: 0 },
      { recruiter_id: 'rec3', name: 'C', capacity_hours: 0, demand_hours: 20, utilization: 0 },
    ],
    hiringManagers: [{ hm_id: 'hm1', name: 'Manager 1', avg_feedback_days: null }],
    capacityAnalysis: {
      team_capacity: 0,
      team_demand: 90,
      team_utilization: 0,
      capacity_gap: 0,
      recruiter_loads: [],
    },
    fitMatrix: { scores: { rec2: { r1: 0.5 }, rec3: { r1: 0.5 } } },
    benchmarks: {
      median_ttf_days: 40,
      funnel_conversion_rates: { APPLIED: 0.5, SCREEN: 0.5, HM_SCREEN: 0.5, ONSITE: 0.5, OFFER: 0.5 },
      accept_rate: null,
      candidates_per_hire: null,
    },
    // Benchmarks the forecasting engine would hand over: 40 / 50 / 70 days, 25 measured hires.
    forecasting: {
      benchmarks: {
        byFunction: {}, byLevel: {}, byLocationType: {}, byJobFamily: {}, byCohort: {}, byHM: {},
        global: {
          cohortKey: 'global', medianTTF: 50, p25TTF: 40, p75TTF: 70, sampleSize: 25, ttfSampleSize: 25,
          medianPipelineDepth: 20, stageConversionRates: {}, sourceHireRates: {}, sourceTTF: {}, stageDurations: [],
        },
      },
      hmFriction: [],
      config: DEFAULT_CONFIG,
    },
    ...overrides,
  };
}

function input(scenarioId: ScenarioInput['scenario_id'], parameters: ScenarioInput['parameters']): ScenarioInput {
  return {
    scenario_id: scenarioId,
    date_range: { start_date: at(0), end_date: at(60) },
    parameters,
    context: { org_id: 'test-org', dataset_id: 'test-dataset', current_filters: { requisitions: [], recruiters: [] } as never },
  };
}

describe('zero-capacity scenarios never render Infinity', () => {
  const spinUpParams: SpinUpTeamParams = {
    headcount: 5,
    role_profile: { function: 'Engineering', level: 'L4', location_type: 'Hybrid' },
    hiring_manager_id: 'hm1',
    target_days: 60,
  };

  it('spin up team: unknown utilization renders "–", not Infinity', () => {
    const output = runSpinUpTeamScenario(input('spin_up_team', spinUpParams), baseScenarioContext());
    expectNoInfinity(output);

    const util = output.citations.find(c => c.key_path === 'capacity.projected_utilization');
    expect(util?.value).toBe('–');
  });

  it('spin up team: an unobserved accept rate leaves offers_delta null', () => {
    const output = runSpinUpTeamScenario(input('spin_up_team', spinUpParams), baseScenarioContext());
    expect(output.deltas.offers_delta).toBeNull();
    expect(output.citations.find(c => c.key_path === 'benchmarks.accept_rate')?.value).toBe('–');
  });

  it('spin up team: an HM with no measured feedback latency raises no HM_FRICTION bottleneck', () => {
    const output = runSpinUpTeamScenario(input('spin_up_team', spinUpParams), baseScenarioContext());
    expect(output.bottlenecks.some(b => b.constraint_type === 'HM_FRICTION')).toBe(false);
    expect(collectStrings(output).some(s => s.includes('HM feedback latency'))).toBe(false);
  });

  it('spin up team: blocks while the time-to-fill benchmarks are not ready', () => {
    const output = runSpinUpTeamScenario(input('spin_up_team', spinUpParams), baseScenarioContext({ forecasting: null }));
    expect(output.blocked).not.toBeNull();
    expect(output.blocked?.missing_data).toContainEqual(expect.objectContaining({ field: 'ttf_benchmarks' }));
    expectNoInfinity(output);
  });

  it('recruiter leaves: says nobody is left to absorb the load instead of Infinity%', () => {
    const params: RecruiterLeavesParams = {
      recruiter_id: 'rec1',
      departure_date: at(14),
      reassignment_strategy: 'OPTIMIZE_FIT',
    };
    const output = runRecruiterLeavesScenario(input('recruiter_leaves', params), baseScenarioContext());

    expectNoInfinity(output);
    expect(output.citations.find(c => c.key_path === 'capacity.new_team_utilization')?.value).toBe('–');
    expect(output.bottlenecks.map(b => b.description)).toContain('No remaining recruiters to absorb the load');
    // No projectable utilization = no resource impact card at all.
    expect(output.resource_impact).toBeNull();
  });

  it('recruiter leaves: a single-capacity team still renders finite numbers', () => {
    const context = baseScenarioContext({
      recruiters: [
        { recruiter_id: 'rec1', name: 'A', capacity_hours: 100, demand_hours: 40, utilization: 0.4 },
        { recruiter_id: 'rec2', name: 'B', capacity_hours: 100, demand_hours: 30, utilization: 0.3 },
        { recruiter_id: 'rec3', name: 'C', capacity_hours: 100, demand_hours: 20, utilization: 0.2 },
      ],
      capacityAnalysis: {
        team_capacity: 300, team_demand: 90, team_utilization: 0.3, capacity_gap: 0, recruiter_loads: [],
      },
    });
    const params: RecruiterLeavesParams = {
      recruiter_id: 'rec1',
      departure_date: at(14),
      reassignment_strategy: 'BALANCE_LOAD',
    };
    const output = runRecruiterLeavesScenario(input('recruiter_leaves', params), context);

    expectNoInfinity(output);
    expect(output.resource_impact).not.toBeNull();
    output.resource_impact!.recruiter_impacts.forEach(i => {
      expect(i.projected_utilization === null || Number.isFinite(i.projected_utilization)).toBe(true);
    });
  });

  const freezeParams: HiringFreezeParams = {
    freeze_weeks: 4,
    candidate_action: 'HOLD',
    scope: { type: 'ALL' },
  };
  const freezeCandidates = Array.from({ length: 12 }, (_, i) => ({
    candidate_id: `c${i}`,
    req_id: 'r1',
    current_stage: i < 4 ? 'OFFER' : 'SCREEN',
    current_stage_entered_at: at(5),
    applied_at: at(0),
  }));

  it('hiring freeze: blocks rather than assuming a conversion rate when none is measured', () => {
    const context = baseScenarioContext({
      candidates: freezeCandidates,
      benchmarks: { ...baseScenarioContext().benchmarks!, funnel_conversion_rates: {} },
    });

    const output = runHiringFreezeScenario(input('hiring_freeze', freezeParams), context);
    expect(output.blocked?.missing_data).toContainEqual(
      expect.objectContaining({ field: 'funnel_conversion' })
    );
    expectNoInfinity(output);
  });

  it('hiring freeze: an observed 0% offer-to-hire rate is used, not overwritten', () => {
    const context = baseScenarioContext({
      candidates: freezeCandidates,
      benchmarks: {
        ...baseScenarioContext().benchmarks!,
        funnel_conversion_rates: { APPLIED: 0.5, SCREEN: 0.5, HM_SCREEN: 0.5, ONSITE: 0.5, OFFER: 0 },
      },
    });

    const output = runHiringFreezeScenario(input('hiring_freeze', freezeParams), context);
    expect(output.blocked).toBeNull();
    expect(output.citations.find(c => c.key_path === 'forecast.expected_hires_current')?.value).toBe(0);
    expect(output.citations.find(c => c.key_path === 'forecast.candidates_not_measured')?.value).toBe(0);
    expect(output.deltas.offers_delta).toBeNull();
    expectNoInfinity(output);
  });
});
