/**
 * Factories for the Productivity report tests (recruiterProductivityService,
 * activityFollowUps, the parity and perf suites). Every date is local time,
 * so weeks run Monday to Sunday as the app's week start says.
 *
 * The clock is Wednesday 9 September 2026, noon: this week is Mon 7 – Sun 13
 * September, next week Mon 14 – Sun 20.
 */

import { DEFAULT_CONFIG } from '../../types/config';
import {
  CandidateDisposition,
  CandidateSource,
  CanonicalStage,
  EventType,
  Function as ReqFunction,
  HeadcountType,
  LocationRegion,
  LocationType,
  RequisitionStatus,
  UserRole,
  type Candidate,
  type Event,
  type Requisition,
  type User,
} from '../../types/entities';
import type { MetricFilters } from '../../types/metrics';
import type { NormalizedSourceCategory } from '../../types/enrichmentTypes';

export const CONFIG = DEFAULT_CONFIG;
export const MAPPING = DEFAULT_CONFIG.stageMapping;
export const ASOF = new Date(2026, 8, 9, 12, 0, 0);
export const DAY = 86_400_000;

/** A local instant in September 2026 (month 8 = September). */
export const sep = (day: number, hour = 10, minute = 0) => new Date(2026, 8, day, hour, minute);
/** A local instant in August 2026. */
export const aug = (day: number, hour = 10) => new Date(2026, 7, day, hour);
export const ago = (days: number, hours = 0) => new Date(ASOF.getTime() - days * DAY - hours * 3_600_000);

export function req(overrides: Partial<Requisition> & { req_id: string; recruiter_id: string }): Requisition {
  return {
    req_number: overrides.req_id.toUpperCase(),
    req_title: 'Engineer',
    function: ReqFunction.Engineering,
    job_family: 'Backend',
    level: 'IC3',
    location_type: LocationType.Remote,
    location_region: LocationRegion.AMER,
    location_city: null,
    comp_band_min: null,
    comp_band_max: null,
    opened_at: aug(1),
    closed_at: null,
    status: RequisitionStatus.Open,
    hiring_manager_id: 'hm-1',
    business_unit: 'BU',
    headcount_type: HeadcountType.New,
    priority: null,
    target_start_date: null,
    candidate_slate_required: false,
    search_firm_used: false,
    ...overrides,
  } as Requisition;
}

export function cand(overrides: Partial<Candidate> & { candidate_id: string; req_id: string }): Candidate {
  return {
    name: null,
    source: CandidateSource.Inbound,
    applied_at: aug(20),
    first_contacted_at: null,
    current_stage: CanonicalStage.APPLIED,
    current_stage_entered_at: aug(20),
    disposition: CandidateDisposition.Active,
    hired_at: null,
    offer_extended_at: null,
    offer_accepted_at: null,
    ...overrides,
  } as Candidate;
}

export function evt(overrides: Partial<Event> & { event_id: string; candidate_id: string; req_id: string; event_type: EventType }): Event {
  return {
    from_stage: null,
    to_stage: null,
    actor_user_id: 'rec-1',
    event_at: sep(1),
    metadata_json: null,
    ...overrides,
  } as Event;
}

/**
 * An interview record at a stage. `interviewers` goes into the metadata the
 * sync writes; null writes none (the organizer, `actor`, is then all that is
 * recorded).
 */
export function interview(
  id: string,
  candidateId: string,
  reqId: string,
  stage: 'SCREEN' | 'HM_SCREEN' | 'ONSITE' | 'FINAL',
  at: Date,
  opts: { interviewers?: string[] | null; actor?: string; type?: EventType; step?: number | null; endedAt?: Date } = {},
): Event {
  const type = opts.type ?? (stage === 'SCREEN' ? EventType.SCREEN_COMPLETED : EventType.INTERVIEW_COMPLETED);
  const interviewers = opts.interviewers === undefined ? null : opts.interviewers;
  const meta: Record<string, unknown> = { started_at: at.toISOString() };
  if (opts.endedAt) meta.ended_at = opts.endedAt.toISOString();
  if (interviewers) meta.interviewer_ids = interviewers;
  if (opts.step !== undefined && opts.step !== null) meta.gh_interview_id = opts.step;
  return evt({
    event_id: id,
    candidate_id: candidateId,
    req_id: reqId,
    event_type: type,
    to_stage: stage,
    event_at: at,
    actor_user_id: opts.actor ?? 'coord-1',
    metadata_json: interviewers || opts.step != null || opts.endedAt ? JSON.stringify(meta) : null,
  });
}

/** A scorecard; `interviewer` null writes one that names nobody. */
export function card(id: string, candidateId: string, reqId: string, at: Date, interviewer: string | null, step: number | null = null): Event {
  return evt({
    event_id: id,
    candidate_id: candidateId,
    req_id: reqId,
    event_type: EventType.FEEDBACK_SUBMITTED,
    event_at: at,
    metadata_json: JSON.stringify({ ...(step !== null ? { gh_interview_id: step } : {}), ...(interviewer ? { interviewer_id: interviewer } : {}) }),
  });
}

/** A stage entry that is not an interview (the ATS moved the candidate). */
export function moved(id: string, candidateId: string, reqId: string, to: string, at: Date): Event {
  return evt({ event_id: id, candidate_id: candidateId, req_id: reqId, event_type: EventType.STAGE_CHANGE, to_stage: to, event_at: at });
}

export const USERS: User[] = [
  { user_id: 'rec-1', name: 'Ana Recruiter', role: UserRole.Recruiter, team: 'TA', manager_user_id: null, email: null },
  { user_id: 'rec-2', name: 'Ben Recruiter', role: UserRole.Recruiter, team: 'TA', manager_user_id: null, email: null },
  { user_id: 'hm-1', name: 'Hana Manager', role: UserRole.HiringManager, team: 'Eng', manager_user_id: null, email: null },
  { user_id: 'src-1', name: 'Sam Sourcer', role: UserRole.Recruiter, team: 'TA', manager_user_id: null, email: null },
  { user_id: 'ref-1', name: 'Rita Referrer', role: UserRole.HiringManager, team: 'Eng', manager_user_id: null, email: null },
  { user_id: 'departed', name: 'Gone Recruiter', role: UserRole.Recruiter, team: 'TA', manager_user_id: null, email: null, recruiter_status: 'disabled' },
] as User[];

/** Monday 31 August to Sunday 13 September: two weeks, the clock inside the second. */
export const RANGE_NOW: MetricFilters = {
  dateRange: { startDate: new Date(2026, 7, 31), endDate: new Date(2026, 8, 13, 23, 59, 59, 999) },
  useWeighted: false,
  normalizeByLoad: false,
};

/** Monday 17 to Sunday 30 August: two whole weeks before the clock. */
export const RANGE_PAST: MetricFilters = {
  dateRange: { startDate: new Date(2026, 7, 17), endDate: new Date(2026, 7, 30, 23, 59, 59, 999) },
  useWeighted: false,
  normalizeByLoad: false,
};

/**
 * A deterministic dataset with every kind of record the report reads:
 * screens (interviewer, organizer, nobody), HM screens, onsites, finals,
 * bookings held by a scorecard, lapsed and ahead, stage moves, offers, hires
 * and source credits on three channels. `days` of applications end at the
 * clock. Used by the parity and perf suites.
 */
export function syntheticDataset(opts: { reqs: number; candidates: number; recruiters: number; days: number; seed?: number }): {
  requisitions: Requisition[];
  candidates: Candidate[];
  events: Event[];
  users: User[];
} {
  let s = opts.seed ?? 42;
  const rand = () => {
    s = (s * 1664525 + 1013904223) % 4294967296;
    return s / 4294967296;
  };
  const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)];
  const recruiters = Array.from({ length: opts.recruiters }, (_, i) => `rec-${i}`);
  const sourcers = ['src-0', 'src-1', 'src-2'];
  const users: User[] = [
    ...recruiters.map(id => ({ user_id: id, name: `Recruiter ${id}`, role: UserRole.Recruiter, team: 'TA', manager_user_id: null, email: null }) as User),
    ...sourcers.map(id => ({ user_id: id, name: `Sourcer ${id}`, role: UserRole.Recruiter, team: 'TA', manager_user_id: null, email: null }) as User),
    { user_id: 'hm-0', name: 'Manager 0', role: UserRole.HiringManager, team: 'Eng', manager_user_id: null, email: null } as User,
  ];
  const levels = ['IC2', 'IC3', 'IC4', 'M1'];
  const families = ['Backend', 'Frontend', 'Data', 'Sales'];
  const requisitions = Array.from({ length: opts.reqs }, (_, i) => req({
    req_id: `r-${i}`,
    recruiter_id: recruiters[i % recruiters.length],
    level: pick(levels),
    job_family: pick(families),
    status: i % 17 === 0 ? RequisitionStatus.Closed : RequisitionStatus.Open,
  }));
  const candidates: Candidate[] = [];
  const events: Event[] = [];
  const startMs = ASOF.getTime() - opts.days * DAY;
  const at = (ms: number) => new Date(Math.round(ms / 60_000) * 60_000);
  let eid = 0;
  const push = (e: Omit<Event, 'event_id'>) => { events.push({ ...e, event_id: `e${eid++}` } as Event); };
  const meta = (start: Date, interviewers: string[] | null, step: number) =>
    JSON.stringify({ started_at: start.toISOString(), ended_at: new Date(start.getTime() + 3_600_000).toISOString(), gh_interview_id: step, ...(interviewers ? { interviewer_ids: interviewers } : {}) });
  const stages: Array<{ stage: 'SCREEN' | 'HM_SCREEN' | 'ONSITE' | 'FINAL'; p: number; step: number }> = [
    { stage: 'SCREEN', p: 0.7, step: 100 },
    { stage: 'HM_SCREEN', p: 0.55, step: 200 },
    { stage: 'ONSITE', p: 0.5, step: 300 },
    { stage: 'FINAL', p: 0.4, step: 400 },
  ];

  for (let j = 0; j < opts.candidates; j++) {
    const r = requisitions[Math.floor(rand() * requisitions.length)];
    const id = `c-${j}`;
    const applied = at(startMs + rand() * opts.days * DAY);
    const channel = rand();
    const sourcedBy = channel < 0.25 ? pick([...sourcers, ...recruiters]) : channel < 0.33 ? `ref-${j % 7}` : null;
    const category: NormalizedSourceCategory = channel < 0.3 ? 'Sourced' : channel < 0.33 ? 'Referral' : 'Applied (Job Board)';
    const creditRoll = rand();
    const credit: Partial<Candidate> = creditRoll < 0.1 ? { credited_to_id: pick(recruiters) } : creditRoll < 0.15 ? { attributed_recruiter_id: null } : {};
    const c = cand({
      candidate_id: id,
      req_id: r.req_id,
      applied_at: rand() < 0.02 ? null : applied,
      current_stage_entered_at: applied,
      sourced_by_id: sourcedBy,
      normalized_source_category: category,
      // A sourced add needs the ATS to have named the channel (owner's rule, 2026-10-10).
      ...(category === 'Sourced' ? { source_type: 'Prospecting' } : {}),
      ...credit,
    });
    candidates.push(c);
    let t = applied.getTime();
    let stage: string = CanonicalStage.APPLIED;
    let advancedAll = true;
    for (const st of stages) {
      if (rand() > st.p) { advancedAll = false; break; }
      t += (1 + rand() * 6) * DAY;
      const start = at(t);
      push({ candidate_id: id, req_id: r.req_id, event_type: EventType.STAGE_CHANGE, from_stage: stage, to_stage: st.stage, actor_user_id: 'gh-recruiter-unknown', event_at: start, metadata_json: null });
      stage = st.stage;
      const who = rand();
      const interviewers = st.stage === 'SCREEN'
        ? (who < 0.6 ? [pick(recruiters)] : who < 0.7 ? [pick(recruiters), pick(recruiters)] : who < 0.8 ? ['hm-0'] : null)
        : ['hm-0', pick(recruiters)];
      const actor = who < 0.9 ? pick(recruiters) : 'gh-recruiter-unknown';
      const kind = rand();
      if (start.getTime() > ASOF.getTime() || kind < 0.15) {
        // Still on the calendar, or a booking a scorecard shows was held.
        push({ candidate_id: id, req_id: r.req_id, event_type: EventType.INTERVIEW_SCHEDULED, from_stage: null, to_stage: st.stage, actor_user_id: actor, event_at: start, metadata_json: meta(start, interviewers, st.step) });
        if (start.getTime() < ASOF.getTime() && interviewers && kind < 0.08) {
          push({ candidate_id: id, req_id: r.req_id, event_type: EventType.FEEDBACK_SUBMITTED, from_stage: null, to_stage: null, actor_user_id: interviewers[0], event_at: at(start.getTime() + 5 * 3_600_000), metadata_json: JSON.stringify({ gh_interview_id: st.step, interviewer_id: interviewers[0] }) });
        }
      } else {
        push({ candidate_id: id, req_id: r.req_id, event_type: st.stage === 'SCREEN' ? EventType.SCREEN_COMPLETED : EventType.INTERVIEW_COMPLETED, from_stage: null, to_stage: st.stage, actor_user_id: actor, event_at: start, metadata_json: meta(start, interviewers, st.step) });
        if (interviewers && rand() < 0.7) {
          push({ candidate_id: id, req_id: r.req_id, event_type: EventType.FEEDBACK_SUBMITTED, from_stage: null, to_stage: null, actor_user_id: interviewers[0], event_at: at(start.getTime() + rand() * 4 * DAY), metadata_json: JSON.stringify({ gh_interview_id: st.step, interviewer_id: interviewers[0] }) });
        }
      }
    }
    c.current_stage = stage;
    c.current_stage_entered_at = at(Math.min(t, ASOF.getTime()));
    if (advancedAll && rand() < 0.7) {
      t += (1 + rand() * 4) * DAY;
      const offerAt = at(t);
      if (offerAt.getTime() <= ASOF.getTime()) {
        c.offer_extended_at = offerAt;
        c.current_stage = CanonicalStage.OFFER;
        const outcome = rand();
        if (outcome < 0.6) {
          const hireAt = at(t + (1 + rand() * 5) * DAY);
          if (hireAt.getTime() <= ASOF.getTime()) {
            c.offer_accepted_at = hireAt;
            c.hired_at = hireAt;
            c.is_hire = true;
            c.disposition = CandidateDisposition.Hired;
            c.current_stage = CanonicalStage.HIRED;
          }
        } else if (outcome < 0.75) {
          c.offer_declined_at = at(t + 2 * DAY);
          c.disposition = CandidateDisposition.Withdrawn;
        }
      }
    } else if (!advancedAll && rand() < 0.5) {
      c.disposition = CandidateDisposition.Rejected;
      c.rejected_at = at(Math.min(t + DAY, ASOF.getTime()));
    }
  }
  return { requisitions, candidates, events, users };
}
