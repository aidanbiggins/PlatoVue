// A seeded workspace for the Open Req parity tests: enough history in every
// cohort for projections and stage baselines to fire, and every shape the
// builders branch on (Greenhouse stage history, scorecards, scheduled and
// cancelled interviews, accepted offers with start dates, terminal events,
// duplicate rows, review queues, openings records, on-hold and draft reqs).

import { DEFAULT_CONFIG } from '../../../types/config';
import type { DashboardConfig } from '../../../types/config';
import { CandidateDisposition, EventType, RequisitionStatus } from '../../../types/entities';
import type { Candidate, Event, Requisition, User } from '../../../types/entities';

export const PARITY_CUTOFF = new Date('2026-09-30T12:00:00Z');
const DAY = 86400000;

function rng(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

const STAGES = ['APPLIED', 'SCREEN', 'HM_SCREEN', 'ONSITE', 'FINAL', 'OFFER'] as const;

export function openReqParityFixture(seed = 7, size: { reqs: number; candidates: number } = { reqs: 90, candidates: 3200 }) {
  const random = rng(seed);
  const pick = <T,>(items: readonly T[]): T => items[Math.floor(random() * items.length)];
  const now = PARITY_CUTOFF.getTime();
  const daysAgo = (days: number) => new Date(now - days * DAY);
  const users: User[] = [
    ...Array.from({ length: 6 }, (_, index) => ({ user_id: `rec-${index}`, name: `Recruiter ${index}`, role: 'Recruiter' } as User)),
    ...Array.from({ length: 10 }, (_, index) => ({ user_id: index < 5 ? `gh-hm-${index}` : `hm-${index}`, name: `Manager ${index}`, role: 'HiringManager' } as User)),
  ];
  const requisitions: Requisition[] = Array.from({ length: size.reqs }, (_, index) => {
    const greenhouse = index % 4 === 0;
    const status = index % 9 === 0 ? RequisitionStatus.OnHold : index % 3 === 2 ? RequisitionStatus.Closed : RequisitionStatus.Open;
    const openings = index % 5 === 0 ? undefined : Array.from({ length: 1 + (index % 3) }, (_, opening) => ({
      id: index % 17 === 0 && opening === 1 ? `op-${index}-0` : `op-${index}-${opening}`,
      status: opening === 0 && index % 2 ? 'closed' : 'open',
      application_id: opening === 0 && index % 2 ? `app-${index}` : null,
      opened_at: daysAgo(40 + index).toISOString(),
    }));
    return {
      req_id: greenhouse ? `gh-job-${index}` : `REQ-${index}`,
      req_number: `R${1000 + index}`,
      req_title: `${pick(['Engineer', 'Account Executive', 'Designer', 'Analyst'])} ${index % 7}`,
      function: index % 11 === 0 ? null : pick(['Engineering', 'Sales', 'Product']),
      job_family: pick(['Software', 'Hardware', 'Field']),
      level: pick(['IC2', 'IC3', 'M1']),
      location_type: pick(['Remote', 'Hybrid', 'Onsite']),
      location_region: pick(['AMER', 'EMEA']),
      location_city: pick(['Eugene', 'London', null]),
      opened_at: index % 13 === 0 ? null : daysAgo(30 + ((index * 7) % 300)),
      closed_at: status === RequisitionStatus.Closed ? daysAgo(5 + (index % 20)) : null,
      status,
      raw_status: index === 4 ? 'Draft' : undefined,
      hiring_manager_id: `${index % 2 ? 'gh-hm' : 'hm'}-${index % 2 ? index % 5 : 5 + (index % 5)}`,
      recruiter_id: `rec-${index % 6}`,
      business_unit: index % 10 === 0 ? null : pick(['Platform', 'Revenue', 'Design']),
      openings_count: openings ? openings.length : null,
      raw_data: {
        ...(openings ? { openings, openings_observed: true } : {}),
        ...(greenhouse ? { hiring_manager_ids: [`gh-hm-${index % 5}`, `gh-hm-${(index + 1) % 5}`] } : {}),
      },
      posting_checked_at: index % 3 ? daysAgo(2) : null,
      posted_external_at: index % 6 === 1 ? daysAgo(20) : null,
    } as unknown as Requisition;
  });
  const config: DashboardConfig = {
    ...DEFAULT_CONFIG,
    requisitionPurposes: { [requisitions[7].req_id]: 'review_queue' },
  } as DashboardConfig;
  const candidates: Candidate[] = [];
  const events: Event[] = [];
  let eventSeq = 0;
  const addEvent = (event: Partial<Event>) => {
    const created = { event_id: `ev-${eventSeq++}`, from_stage: null, to_stage: null, actor_user_id: 'rec-0', metadata_json: null, ...event } as Event;
    events.push(created);
    return created;
  };
  for (let index = 0; index < size.candidates; index++) {
    const req = requisitions[Math.floor(random() * requisitions.length)];
    const greenhouse = req.req_id.startsWith('gh-job-');
    const candidateId = greenhouse && index % 2 ? `gh-app-${index}` : `CAN-${index}`;
    const reached = 1 + Math.floor(random() * STAGES.length);
    const applied = 3 + Math.floor(random() * 360);
    const stepDays = 1 + Math.floor(random() * 9);
    const entered = (step: number) => daysAgo(Math.max(0.5, applied - step * stepDays));
    const roll = random();
    const accepted = reached === STAGES.length && roll < 0.5;
    const disposition = accepted ? (roll < 0.35 ? CandidateDisposition.Hired : CandidateDisposition.Active)
      : roll < 0.45 ? CandidateDisposition.Active : roll < 0.75 ? CandidateDisposition.Rejected : roll < 0.9 ? CandidateDisposition.Withdrawn : CandidateDisposition.Rejected;
    const last = entered(reached - 1);
    const terminalAt = new Date(last.getTime() + 2 * DAY);
    const current = index % 41 === 0 ? 'Reference Check' : STAGES[reached - 1];
    const source = pick(['Referral', 'Sourced', 'Applied (Career Site)', 'Unknown', 'Agency', 'LinkedIn']);
    const candidate = {
      candidate_id: candidateId,
      name: `Candidate ${index}`,
      req_id: req.req_id,
      source,
      raw_source: source === 'LinkedIn' ? 'LinkedIn (Prospecting)' : source === 'Applied (Career Site)' ? pick(['Indeed', 'LinkedIn', 'Careers page']) : source,
      normalized_source_category: index % 3 === 0 ? undefined : source,
      applied_at: daysAgo(applied),
      current_stage: current,
      current_stage_entered_at: index % 5 === 0 ? null : last,
      disposition,
      stage_timestamps: {
        screen_at: reached > 1 ? entered(1) : undefined,
        hm_screen_at: reached > 2 ? entered(2) : undefined,
        onsite_at: reached > 3 ? entered(3) : undefined,
        final_at: reached > 4 && index % 4 ? entered(4) : undefined,
      },
      offer_extended_at: reached === STAGES.length ? last : null,
      offer_accepted_at: accepted ? new Date(last.getTime() + DAY) : null,
      offer_declined_at: reached === STAGES.length && !accepted && roll > 0.8 ? terminalAt : null,
      hired_at: disposition === CandidateDisposition.Hired ? new Date(last.getTime() + 20 * DAY) : null,
      planned_start_at: accepted && index % 3 === 0 ? new Date(now + 15 * DAY) : null,
      rejected_at: disposition === CandidateDisposition.Rejected && index % 3 ? terminalAt : null,
      withdrawn_at: disposition === CandidateDisposition.Withdrawn ? terminalAt : null,
    } as unknown as Candidate;
    candidates.push(candidate);
    if (index % 97 === 0) candidates.push({ ...candidate });
    const base = { candidate_id: candidateId, req_id: req.req_id };
    for (let step = 1; step < reached; step++) {
      if (greenhouse && candidateId.startsWith('gh-app-')) {
        const isCurrent = step === reached - 1 && disposition === CandidateDisposition.Active;
        const exitedAt = isCurrent ? null : entered(step + 1);
        addEvent({ ...base, event_id: `gh-history-${index}-${step}`, event_type: EventType.STAGE_CHANGE, from_stage: STAGES[step - 1], to_stage: STAGES[step], event_at: entered(step),
          metadata_json: JSON.stringify({ source: 'greenhouse_application_stages', current: isCurrent, entered_at: entered(step).toISOString(), exited_at: exitedAt && exitedAt <= PARITY_CUTOFF ? exitedAt.toISOString() : null }) });
      } else {
        addEvent({ ...base, event_type: EventType.STAGE_CHANGE, from_stage: STAGES[step - 1], to_stage: STAGES[step], event_at: entered(step) });
      }
      if (STAGES[step] === 'SCREEN') addEvent({ ...base, event_type: EventType.SCREEN_COMPLETED, to_stage: 'SCREEN', event_at: entered(step) });
      if (STAGES[step] === 'ONSITE') addEvent({ ...base, event_type: EventType.INTERVIEW_COMPLETED, to_stage: 'ONSITE', event_at: entered(step) });
      if (step >= 2 && random() < 0.7) {
        for (let reviewer = 0; reviewer < 1 + Math.floor(random() * 3); reviewer++) {
          addEvent({ ...base, event_type: EventType.FEEDBACK_SUBMITTED, to_stage: STAGES[step - 1], actor_user_id: `hm-${reviewer}`, event_at: new Date(entered(step).getTime() - DAY / 2),
            metadata_json: JSON.stringify({ overall_recommendation: pick(['yes', 'strong_yes', 'no', 'definitely_not', 'no_decision']), ...(reviewer % 2 ? { interviewer_id: `int-${reviewer}` } : {}) }) });
        }
      }
    }
    if (reached === STAGES.length) addEvent({ ...base, event_type: EventType.OFFER_EXTENDED, to_stage: 'OFFER', event_at: last });
    if (accepted) addEvent({ ...base, event_type: EventType.OFFER_ACCEPTED, to_stage: 'OFFER', event_at: new Date(last.getTime() + DAY), metadata_json: index % 2 ? JSON.stringify({ planned_start_at: '2026-10-20' }) : null });
    if (disposition === CandidateDisposition.Rejected && random() < 0.6) addEvent({ ...base, event_type: EventType.REJECTION_SENT, to_stage: current, event_at: terminalAt });
    if (disposition === CandidateDisposition.Withdrawn && random() < 0.5) addEvent({ ...base, event_type: EventType.CANDIDATE_WITHDREW, to_stage: current, event_at: terminalAt });
    if (candidate.offer_declined_at) addEvent({ ...base, event_type: EventType.OFFER_DECLINED, to_stage: 'OFFER', event_at: terminalAt });
    if (disposition === CandidateDisposition.Active && random() < 0.3) {
      addEvent({ ...base, event_type: EventType.INTERVIEW_SCHEDULED, to_stage: pick(STAGES), event_at: new Date(now + (1 + Math.floor(random() * 10)) * DAY), metadata_json: random() < 0.2 ? JSON.stringify({ status: 'cancelled' }) : null });
    }
    if (random() < 0.2) addEvent({ ...base, event_type: EventType.NOTE_ADDED, from_stage: 'Reference Check', to_stage: 'Reference Check', event_at: daysAgo(1) });
  }
  // A duplicated event id, and one with no usable date.
  events.push({ ...events[10] });
  events.push({ ...events[11], event_id: 'ev-bad-date', event_at: new Date(Number.NaN) });
  return { requisitions, candidates, events, users, config };
}

// Jest runs every file under __tests__; this one is a helper for openReqBuildParity.test.ts.
test('module loads', () => {});
