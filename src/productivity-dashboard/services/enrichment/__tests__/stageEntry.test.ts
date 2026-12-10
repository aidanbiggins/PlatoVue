// Stage entry from any event type. Greenhouse pulls record interviews,
// offers, hires, rejections and withdrawals as their own event types with
// the stage entered in to_stage, and never a STAGE_CHANGE for OFFER/HIRED.
import { collectStagesReached, groupStageEntries, stageDurationsFromEntries, stageEnteredBy, stageStaysFromEntries } from '../stageEntry';
import { normalizeStage } from '../../stageNormalization';
import { DEFAULT_CONFIG } from '../../../types/config';
import type { Candidate, Event } from '../../../types/entities';
import { CandidateDisposition, CanonicalStage, EventType } from '../../../types/entities';

const mapping = DEFAULT_CONFIG.stageMapping;
const d = (iso: string) => new Date(iso);

function cand(overrides: Partial<Candidate> & { candidate_id: string }): Candidate {
  return {
    req_id: 'R1', name: null, source: 'Other', applied_at: d('2026-01-01T00:00:00Z'), first_contacted_at: null,
    current_stage: CanonicalStage.APPLIED, current_stage_entered_at: null, disposition: CandidateDisposition.Active,
    hired_at: null, rejected_at: null, withdrawn_at: null, offer_extended_at: null, offer_accepted_at: null,
    ...overrides,
  } as Candidate;
}
function ev(overrides: Partial<Event> & { event_id: string; candidate_id: string; event_type: EventType; event_at: Date }): Event {
  return { req_id: 'R1', from_stage: null, to_stage: null, actor_user_id: 'u1', metadata_json: null, ...overrides } as Event;
}

// A Greenhouse-shaped stream: applied (STAGE_CHANGE), screen + onsite via
// interviews, offer via OFFER_EXTENDED, hire via OFFER_ACCEPTED.
const ghStream: Event[] = [
  ev({ event_id: 'e1', candidate_id: 'c1', event_type: EventType.STAGE_CHANGE, to_stage: 'APPLIED', event_at: d('2026-03-01T00:00:00Z') }),
  ev({ event_id: 'e2', candidate_id: 'c1', event_type: EventType.INTERVIEW_SCHEDULED, to_stage: 'SCREEN', event_at: d('2026-03-05T00:00:00Z') }),
  ev({ event_id: 'e3', candidate_id: 'c1', event_type: EventType.INTERVIEW_SCHEDULED, to_stage: 'ONSITE', event_at: d('2026-03-15T00:00:00Z') }),
  ev({ event_id: 'e4', candidate_id: 'c1', event_type: EventType.OFFER_EXTENDED, from_stage: 'ONSITE', to_stage: 'OFFER', event_at: d('2026-03-25T00:00:00Z') }),
  ev({ event_id: 'e5', candidate_id: 'c1', event_type: EventType.OFFER_ACCEPTED, from_stage: 'OFFER', to_stage: 'HIRED', event_at: d('2026-03-30T00:00:00Z') }),
  ev({ event_id: 'e6', candidate_id: 'c1', event_type: EventType.SCORECARD_SUBMITTED, event_at: d('2026-03-16T00:00:00Z') }),
];

describe('stageEnteredBy', () => {
  it('reads the destination stage from any event type and ignores events without one', () => {
    expect(stageEnteredBy(ghStream[3], mapping)).toBe(CanonicalStage.OFFER);
    expect(stageEnteredBy(ghStream[4], mapping)).toBe(CanonicalStage.HIRED);
    expect(stageEnteredBy(ghStream[5], mapping)).toBeNull();
  });
  it('treats the ATS spelling WITHDRAWN as the canonical WITHDREW', () => {
    expect(normalizeStage('WITHDRAWN', mapping)).toBe(CanonicalStage.WITHDREW);
    const e = ev({ event_id: 'w', candidate_id: 'c9', event_type: EventType.CANDIDATE_WITHDREW, to_stage: 'WITHDRAWN', event_at: d('2026-04-01T00:00:00Z') });
    expect(stageEnteredBy(e, mapping)).toBe(CanonicalStage.WITHDREW);
  });
});

describe('collectStagesReached', () => {
  it('marks OFFER and HIRED reached from a Greenhouse stream with no STAGE_CHANGE for them', () => {
    const reached = collectStagesReached([cand({ candidate_id: 'c1', current_stage: 'HIRED' })], ghStream, mapping);
    const s = reached.get('c1')!;
    expect(s.has(CanonicalStage.SCREEN)).toBe(true);
    expect(s.has(CanonicalStage.ONSITE)).toBe(true);
    expect(s.has(CanonicalStage.OFFER)).toBe(true);
    expect(s.has(CanonicalStage.HIRED)).toBe(true);
  });
  it('adds stages from candidate fields and terminal dispositions', () => {
    const reached = collectStagesReached([
      cand({ candidate_id: 'o', current_stage: 'ONSITE', offer_extended_at: d('2026-05-01T00:00:00Z') }),
      cand({ candidate_id: 'r', current_stage: 'SCREEN', disposition: CandidateDisposition.Rejected }),
      cand({ candidate_id: 'w', current_stage: 'SCREEN', disposition: CandidateDisposition.Withdrawn }),
    ], [], mapping);
    expect(reached.get('o')!.has(CanonicalStage.OFFER)).toBe(true);
    expect(reached.get('r')!.has(CanonicalStage.REJECTED)).toBe(true);
    expect(reached.get('w')!.has(CanonicalStage.WITHDREW)).toBe(true);
  });
});

describe('groupStageEntries + stageDurationsFromEntries', () => {
  it('closes ONSITE at the offer and OFFER at the hire', () => {
    const entries = groupStageEntries(ghStream, mapping);
    expect(entries.get('c1')!.map((e) => e.stage)).toEqual([
      CanonicalStage.APPLIED, CanonicalStage.SCREEN, CanonicalStage.ONSITE, CanonicalStage.OFFER, CanonicalStage.HIRED,
    ]);
    const durations = stageDurationsFromEntries(entries);
    expect(durations.get(CanonicalStage.ONSITE)).toEqual([10]);
    expect(durations.get(CanonicalStage.OFFER)).toEqual([5]);
    expect(durations.get(CanonicalStage.HIRED)).toBeUndefined(); // still open
  });
  it('anchors a stage on its first entry when same-stage events follow (CSV interview / feedback synthesis)', () => {
    const csv: Event[] = [
      ev({ event_id: 's1', candidate_id: 'c2', event_type: EventType.STAGE_CHANGE, to_stage: 'SCREEN', event_at: d('2026-03-10T00:00:00Z') }),
      ev({ event_id: 's2', candidate_id: 'c2', event_type: EventType.INTERVIEW_COMPLETED, to_stage: 'SCREEN', event_at: d('2026-03-11T12:00:00Z') }),
      ev({ event_id: 's3', candidate_id: 'c2', event_type: EventType.FEEDBACK_SUBMITTED, to_stage: 'SCREEN', event_at: d('2026-03-13T06:00:00Z') }),
      ev({ event_id: 's4', candidate_id: 'c2', event_type: EventType.STAGE_CHANGE, to_stage: 'HM_SCREEN', event_at: d('2026-03-15T00:00:00Z') }),
    ];
    const durations = stageDurationsFromEntries(groupStageEntries(csv, mapping));
    expect(durations.get(CanonicalStage.SCREEN)).toEqual([5]);
  });
  it('filters by req when asked', () => {
    const entries = groupStageEntries(ghStream, mapping, { reqIds: new Set(['R2']) });
    expect(entries.size).toBe(0);
  });
  it('keeps each stay\'s exact length beside its whole days, so a same-day stay is not 0', () => {
    const sameDay: Event[] = [
      ev({ event_id: 'm1', candidate_id: 'c3', event_type: EventType.STAGE_CHANGE, to_stage: 'APPLIED', event_at: d('2026-03-10T09:00:00Z') }),
      ev({ event_id: 'm2', candidate_id: 'c3', event_type: EventType.STAGE_CHANGE, to_stage: 'REJECTED', event_at: d('2026-03-10T11:00:00Z') }),
    ];
    const [stay] = stageStaysFromEntries(groupStageEntries(sameDay, mapping)).get(CanonicalStage.APPLIED)!;
    expect(stay.days).toBe(0);
    expect(stay.ms).toBe(2 * 60 * 60 * 1000);
  });
});

describe('actionable people filters', () => {
  const { makeActionableRecruiterFilter, makeActionableHMFilter } = require('../selectors');
  const users = [
    { user_id: 'active', recruiter_status: 'active' },
    { user_id: 'quiet', recruiter_status: 'inactive' },
    { user_id: 'gone', recruiter_status: 'disabled' },
    { user_id: 'ph', recruiter_status: 'placeholder' },
  ];
  it('recruiters: excludes placeholders and disabled; keeps inactive and unknown ids', () => {
    const f = makeActionableRecruiterFilter(users);
    expect(f('active')).toBe(true);
    expect(f('quiet')).toBe(true); // quiet 90 days is still a recruiter
    expect(f('gone')).toBe(false);
    expect(f('ph')).toBe(false);
    expect(f('gh-recruiter-unknown')).toBe(false);
    expect(f('rec-unknown')).toBe(false);
    expect(f(null)).toBe(false);
    expect(f('csv-only-id')).toBe(true);
  });
  it('hiring managers: keeps inactive (activity heuristic), drops departed and placeholder', () => {
    const f = makeActionableHMFilter(users);
    expect(f('active')).toBe(true);
    expect(f('quiet')).toBe(true);
    expect(f('gone')).toBe(false);
    expect(f('ph')).toBe(false);
    expect(f(null)).toBe(false);
  });
});
