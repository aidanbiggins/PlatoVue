// Overview leaderboard rows must sum to the KPI above them.
//
// A req belongs to its owner; an OUTCOME belongs to the recruiter the ATS
// credits on the application. Building the row list from req owners alone
// dropped every hire credited to someone who owns no open req today, so the
// leaderboard summed to less than the KPI above it.

import {
  calculateRecruiterSummaries,
  collectRecruiterRowIds,
  calculateOutcomeMetrics,
  calculateExecutionVolumeMetrics,
  combineScreenYields,
  UNATTRIBUTED_RECRUITER_ID,
} from '../metricsEngine';
import { normalizeEventStages } from '../stageNormalization';
import { DEFAULT_CONFIG } from '../../types/config';
import {
  Candidate,
  CandidateDisposition,
  CanonicalStage,
  Event,
  EventType,
  MetricFilters,
  Requisition,
  RequisitionStatus,
  User,
} from '../../types';

const WINDOW_START = new Date('2026-01-01T00:00:00Z');
const WINDOW_END = new Date('2026-03-31T23:59:59Z');
const IN_WINDOW = new Date('2026-02-01T00:00:00Z');
const BEFORE = new Date('2025-06-01T00:00:00Z');

const filters: MetricFilters = {
  dateRange: { startDate: WINDOW_START, endDate: WINDOW_END },
  useWeighted: false,
  normalizeByLoad: false,
};

function req(overrides: Partial<Requisition> & { req_id: string }): Requisition {
  return {
    req_title: 'Engineer',
    recruiter_id: 'rec-owner',
    hiring_manager_id: 'hm-1',
    status: RequisitionStatus.Open,
    function: 'Engineering',
    job_family: 'Software',
    level: 'IC3',
    location_region: 'NA',
    location_type: 'Remote',
    opened_at: BEFORE,
    closed_at: null,
    ...overrides,
  } as Requisition;
}

function cand(overrides: Partial<Candidate> & { candidate_id: string }): Candidate {
  return {
    name: null,
    req_id: 'REQ-1',
    source: 'Referral',
    applied_at: BEFORE,
    first_contacted_at: null,
    current_stage: CanonicalStage.APPLIED,
    current_stage_entered_at: null,
    disposition: CandidateDisposition.Active,
    hired_at: null,
    offer_extended_at: null,
    offer_accepted_at: null,
    ...overrides,
  } as Candidate;
}

function user(id: string, status: User['recruiter_status'] = 'active'): User {
  return { user_id: id, name: id, role: 'recruiter', team: null, recruiter_status: status } as User;
}

function hire(id: string, reqId: string, credited: string | null): Candidate {
  return cand({
    candidate_id: id,
    req_id: reqId,
    attributed_recruiter_id: credited,
    disposition: CandidateDisposition.Hired,
    is_hire: true,
    hired_at: IN_WINDOW,
    offer_extended_at: IN_WINDOW,
    offer_accepted_at: IN_WINDOW,
  } as Partial<Candidate> & { candidate_id: string });
}

describe('Overview leaderboard rows', () => {
  const requisitions = [
    req({ req_id: 'REQ-1', recruiter_id: 'rec-active' }),
    req({ req_id: 'REQ-2', recruiter_id: 'rec-active' }),
    // Closed long before the window: still proof rec-closed-only recruits, so
    // their hire this window gets a row of its own.
    req({ req_id: 'REQ-3', recruiter_id: 'rec-closed-only', status: RequisitionStatus.Closed, closed_at: BEFORE }),
  ];
  const users = [
    user('rec-active'),
    user('rec-departed', 'disabled'),
    user('rec-closed-only'),
    user('rec-no-reqs'),
  ];

  // One hire per bucket: the open-req owner, a recruiter whose only req is
  // closed, a departed recruiter, someone the ATS credited who owns no req at
  // all (a referring employee), and an outcome credited to nobody.
  const candidates = [
    hire('c-owner', 'REQ-1', 'rec-active'),
    hire('c-closed-owner', 'REQ-1', 'rec-closed-only'),
    hire('c-referrer', 'REQ-1', 'rec-no-reqs'),
    hire('c-departed', 'REQ-2', 'rec-departed'),
    hire('c-orphan', 'REQ-2', null),
  ];

  const config = DEFAULT_CONFIG;
  const events: Event[] = [];
  const normalizedEvents = normalizeEventStages(events, config.stageMapping);

  it('lists every req owner with an outcome, closed-req owners included', () => {
    const ids = collectRecruiterRowIds(requisitions, candidates, users, filters);
    expect(ids.sort()).toEqual(['rec-active', 'rec-closed-only']);
    // Departed ids, and anyone the ATS merely credited, get no display row.
    expect(ids).not.toContain('rec-departed');
    expect(ids).not.toContain('rec-no-reqs');
  });

  it('sums to the KPI: displayed rows plus an explicit Unattributed residual', () => {
    const summaries = calculateRecruiterSummaries(
      requisitions, candidates, events, normalizedEvents, users,
      filters, config, new Map(), new Map()
    );
    const kpi = calculateOutcomeMetrics(candidates, requisitions, filters);

    expect(kpi.hires).toBe(5);
    expect(summaries.reduce((n, s) => n + s.outcomes.hires, 0)).toBe(kpi.hires);
    expect(summaries.reduce((n, s) => n + s.outcomes.offersExtended, 0)).toBe(kpi.offersExtended);

    const byId = new Map(summaries.map(s => [s.recruiterId, s]));
    expect(byId.get('rec-active')!.outcomes.hires).toBe(1);
    // A hire credited to a recruiter whose reqs are all closed still lands on
    // their row — owning a req at any time is what makes someone a recruiter.
    expect(byId.get('rec-closed-only')!.outcomes.hires).toBe(1);
    // The referrer's, the departed recruiter's and the orphan hire are residual.
    const residual = byId.get(UNATTRIBUTED_RECRUITER_ID)!;
    expect(residual.outcomes.hires).toBe(3);
    // Nothing is invented for a row that owns no work.
    expect(residual.activeReqLoad).toBe(0);
    expect(residual.timeAttribution.recruiterControlledTime.leadToFirstAction).toBeNull();
  });

  it('omits the Unattributed row when every outcome has a home', () => {
    const clean = [hire('c1', 'REQ-1', 'rec-active')];
    const summaries = calculateRecruiterSummaries(
      requisitions, clean, events, normalizedEvents, users,
      filters, config, new Map(), new Map()
    );
    expect(summaries.map(s => s.recruiterId)).not.toContain(UNATTRIBUTED_RECRUITER_ID);
  });
});

describe('Leaderboard rows exclude people who are not recruiting staff', () => {
  // Greenhouse credits an application to whoever sourced it, and its backfill
  // mirrors every ATS user into gh-recruiter-<id> (Recruiter) and gh-hm-<id>
  // (HiringManager). A hiring manager who passed along a referral was
  // therefore appearing on the leaderboard under their recruiter-role alias.
  const requisitions = [
    req({ req_id: 'REQ-1', recruiter_id: 'gh-recruiter-1', hiring_manager_id: 'gh-hm-9' }),
  ];

  const users: User[] = [
    { user_id: 'gh-recruiter-1', name: 'Real Recruiter', role: 'Recruiter', team: null, recruiter_status: 'active' } as User,
    // One person, two rows: the HM and the recruiter alias the backfill made.
    // Neither owns a requisition.
    { user_id: 'gh-hm-9', name: 'Hiring Manager Beta', role: 'HiringManager', team: null, recruiter_status: 'active' } as User,
    { user_id: 'gh-recruiter-9', name: 'Hiring Manager Beta', role: 'Recruiter', team: null, recruiter_status: 'active' } as User,
  ];

  const candidates = [
    hire('c-owner', 'REQ-1', 'gh-recruiter-1'),
    // The hiring manager's referral, credited to their recruiter alias.
    hire('c-hm-referral', 'REQ-1', 'gh-recruiter-9'),
  ];

  const config = DEFAULT_CONFIG;
  const events: Event[] = [];
  const normalizedEvents = normalizeEventStages(events, config.stageMapping);

  it('keeps the hiring manager alias off the row list', () => {
    const ids = collectRecruiterRowIds(requisitions, candidates, users, filters);
    expect(ids).toContain('gh-recruiter-1');
    expect(ids).not.toContain('gh-recruiter-9');
    expect(ids).not.toContain('gh-hm-9');
  });

  it('moves the HM-credited hire to Unattributed and still sums to the KPI', () => {
    const summaries = calculateRecruiterSummaries(
      requisitions, candidates, events, normalizedEvents, users,
      filters, config, new Map(), new Map()
    );
    const kpi = calculateOutcomeMetrics(candidates, requisitions, filters);

    expect(summaries.map(s => s.recruiterId)).not.toContain('gh-recruiter-9');

    const byId = new Map(summaries.map(s => [s.recruiterId, s]));
    expect(byId.get('gh-recruiter-1')!.outcomes.hires).toBe(1);
    expect(byId.get(UNATTRIBUTED_RECRUITER_ID)!.outcomes.hires).toBe(1);

    expect(kpi.hires).toBe(2);
    expect(summaries.reduce((n, s) => n + s.outcomes.hires, 0)).toBe(kpi.hires);
    expect(summaries.reduce((n, s) => n + s.outcomes.offersExtended, 0)).toBe(kpi.offersExtended);
  });
});

describe('Execution volume when the ATS records no actor', () => {
  const requisitions = [req({ req_id: 'REQ-1', recruiter_id: 'rec-1' })];
  const config = DEFAULT_CONFIG;

  function ev(overrides: Partial<Event> & { event_id: string }): Event {
    return {
      candidate_id: 'c1',
      req_id: 'REQ-1',
      event_type: EventType.SCREEN_COMPLETED,
      event_at: IN_WINDOW,
      from_stage: null,
      to_stage: null,
      actor_user_id: 'rec-1',
      ...overrides,
    } as Event;
  }

  it('credits placeholder-actor events to the candidate\'s credited recruiter', () => {
    // A submittal: the candidate entered HM screen.
    const submittal = (event_id: string, actor_user_id: string) =>
      ev({ event_id, actor_user_id, event_type: EventType.STAGE_CHANGE, to_stage: CanonicalStage.HM_SCREEN, candidate_id: `c-${event_id}` });
    const events = [
      submittal('e1', 'rec-1'),
      // Greenhouse leaves the actor unknown on most rows; without the fallback
      // this submittal vanished from every recruiter's count.
      submittal('e2', 'gh-recruiter-unknown'),
    ];

    const withoutCredit = calculateExecutionVolumeMetrics(events, requisitions, 'rec-1', filters, config);
    expect(withoutCredit.submittalsToHM).toBe(1);

    const withCredit = calculateExecutionVolumeMetrics(
      events, requisitions, 'rec-1', filters, config, undefined, new Set(['c-e2'])
    );
    expect(withCredit.submittalsToHM).toBe(2);
  });

  it('does not hand a placeholder-actor event to a recruiter who is not credited', () => {
    const events = [ev({ event_id: 'e1', actor_user_id: 'gh-recruiter-unknown', event_type: EventType.STAGE_CHANGE, to_stage: CanonicalStage.HM_SCREEN })];
    const result = calculateExecutionVolumeMetrics(
      events, requisitions, 'rec-1', filters, config, undefined, new Set(['someone-else'])
    );
    expect(result.submittalsToHM).toBe(0);
  });

  it('never credits a screen nobody is recorded on to the candidate\'s credited recruiter', () => {
    // Screens follow the screen credit rule (interviewers, else the organizer);
    // with neither recorded the screen is nobody's.
    const events = [ev({ event_id: 'e1', actor_user_id: 'gh-recruiter-unknown' })];
    const result = calculateExecutionVolumeMetrics(
      events, requisitions, 'rec-1', filters, config, undefined, new Set(['c1'])
    );
    expect(result.screensCompleted).toBe(0);
  });
});

// Screens are credited to who sat them (CA3): every recorded interviewer, else
// the organizer. The old code read actor_user_id (the organizer) on the
// recruiter's own reqs only, so these cases credited the wrong person.
describe('Screens performed on the recruiter rows', () => {
  const requisitions = [
    req({ req_id: 'REQ-1', recruiter_id: 'rec-1' }),
    req({ req_id: 'REQ-2', recruiter_id: 'rec-2' }),
    req({ req_id: 'REQ-3', recruiter_id: 'gh-recruiter-7' }),
  ];
  const users = [user('rec-1'), user('rec-2'), user('gh-recruiter-7'), user('rec-gone', 'disabled')];
  const candidates = [cand({ candidate_id: 'c1', req_id: 'REQ-1', current_stage: CanonicalStage.SCREEN })];
  const screen = (event_id: string, organizer: string, interviewers: string[] | null, req_id = 'REQ-1'): Event => ({
    event_id,
    candidate_id: 'c1',
    req_id,
    event_type: EventType.SCREEN_COMPLETED,
    event_at: IN_WINDOW,
    from_stage: null,
    to_stage: CanonicalStage.SCREEN,
    actor_user_id: organizer,
    metadata_json: interviewers === null ? null : JSON.stringify({ interviewer_ids: interviewers }),
  } as Event);
  const rows = (events: Event[]) => {
    const summaries = calculateRecruiterSummaries(
      requisitions, candidates, events, normalizeEventStages(events, DEFAULT_CONFIG.stageMapping), users,
      filters, DEFAULT_CONFIG, new Map(), new Map()
    );
    return new Map(summaries.map(s => [s.recruiterId, s]));
  };

  it('credits the interviewer who sat a screen on another recruiter\'s req, not the organizer', () => {
    const byId = rows([screen('s1', 'rec-1', ['rec-2'])]);
    expect(byId.get('rec-1')!.executionVolume.screensCompleted).toBe(0);
    expect(byId.get('rec-2')!.executionVolume.screensCompleted).toBe(1);
    // Screen yield reads the same screens, and its rows name the rule.
    const y = byId.get('rec-2')!.executionVolume.screenYield!;
    expect(y.screens).toBe(1);
    const refs = [...(y.advancedScreens ?? []), ...(y.missedScreens ?? []), ...(y.pendingScreens ?? [])];
    expect(refs.map(r => r.reason)).toEqual(['Recorded interviewer · length unknown']);
  });

  it('credits the organizer when no interviewer is recorded, and names that rule', () => {
    const byId = rows([screen('s1', 'rec-1', null)]);
    expect(byId.get('rec-1')!.executionVolume.screensCompleted).toBe(1);
    const y = byId.get('rec-1')!.executionVolume.screenYield!;
    const refs = [...(y.advancedScreens ?? []), ...(y.missedScreens ?? []), ...(y.pendingScreens ?? [])];
    expect(refs.map(r => r.reason)).toEqual(['Organized, no interviewer recorded · length unknown']);
  });

  it('credits both recruiter interviewers, and the all-recruiters total counts the sitting once', () => {
    const byId = rows([screen('s1', 'rec-1', ['rec-1', 'rec-2'])]);
    expect(byId.get('rec-1')!.executionVolume.screensCompleted).toBe(1);
    expect(byId.get('rec-2')!.executionVolume.screensCompleted).toBe(1);
    const all = combineScreenYields([byId.get('rec-1')!.executionVolume.screenYield, byId.get('rec-2')!.executionVolume.screenYield]);
    expect(all!.screens).toBe(1);
  });

  it('credits nobody for a departed interviewer, and never the organizer in their place', () => {
    const byId = rows([screen('s1', 'rec-1', ['rec-gone'])]);
    expect(byId.get('rec-1')!.executionVolume.screensCompleted).toBe(0);
    expect(byId.has('rec-gone')).toBe(false);
  });

  it('reads a Greenhouse interviewer id (gh-hm-<n>) as the recruiter it is (gh-recruiter-<n>)', () => {
    const byId = rows([screen('s1', 'gh-recruiter-unknown', ['gh-hm-7'])]);
    expect(byId.get('gh-recruiter-7')!.executionVolume.screensCompleted).toBe(1);
  });
});
