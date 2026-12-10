// stagesReachedFromEntries must give the same answer as collectStagesReached
// for a mixed Greenhouse-style event stream. The grouped path exists only to
// save a second pass over the events; it is not allowed to change the result.

import { collectStagesReached, groupStageEntries, stagesReachedFromEntries } from '../stageEntry';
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

// Greenhouse-shaped stream across three candidates:
//   c1 — applied → screen → onsite → offer → hired (no STAGE_CHANGE for OFFER / HIRED)
//   c2 — applied → screen → withdrew (ATS spelling WITHDRAWN)
//   c3 — only a scorecard with no destination stage
const stream: Event[] = [
  ev({ event_id: 'e1', candidate_id: 'c1', event_type: EventType.STAGE_CHANGE, to_stage: 'APPLIED', event_at: d('2026-03-01T00:00:00Z') }),
  ev({ event_id: 'e2', candidate_id: 'c1', event_type: EventType.INTERVIEW_SCHEDULED, to_stage: 'SCREEN', event_at: d('2026-03-05T00:00:00Z') }),
  ev({ event_id: 'e3', candidate_id: 'c1', event_type: EventType.INTERVIEW_SCHEDULED, to_stage: 'ONSITE', event_at: d('2026-03-15T00:00:00Z') }),
  ev({ event_id: 'e4', candidate_id: 'c1', event_type: EventType.OFFER_EXTENDED, from_stage: 'ONSITE', to_stage: 'OFFER', event_at: d('2026-03-25T00:00:00Z') }),
  ev({ event_id: 'e5', candidate_id: 'c1', event_type: EventType.OFFER_ACCEPTED, from_stage: 'OFFER', to_stage: 'HIRED', event_at: d('2026-03-30T00:00:00Z') }),
  ev({ event_id: 'e6', candidate_id: 'c1', event_type: EventType.SCORECARD_SUBMITTED, event_at: d('2026-03-16T00:00:00Z') }),
  ev({ event_id: 'e7', candidate_id: 'c2', event_type: EventType.STAGE_CHANGE, to_stage: 'APPLIED', event_at: d('2026-03-02T00:00:00Z') }),
  ev({ event_id: 'e8', candidate_id: 'c2', event_type: EventType.INTERVIEW_SCHEDULED, to_stage: 'SCREEN', event_at: d('2026-03-06T00:00:00Z') }),
  ev({ event_id: 'e9', candidate_id: 'c2', event_type: EventType.CANDIDATE_WITHDREW, from_stage: 'SCREEN', to_stage: 'WITHDRAWN', event_at: d('2026-03-10T00:00:00Z') }),
  ev({ event_id: 'e10', candidate_id: 'c3', event_type: EventType.SCORECARD_SUBMITTED, event_at: d('2026-03-11T00:00:00Z') }),
];

const candidates: Candidate[] = [
  cand({ candidate_id: 'c1', current_stage: 'HIRED', hired_at: d('2026-03-30T00:00:00Z'), disposition: CandidateDisposition.Hired }),
  cand({ candidate_id: 'c2', current_stage: 'SCREEN', disposition: CandidateDisposition.Withdrawn }),
  cand({ candidate_id: 'c3', current_stage: 'HM_SCREEN' }),
  // No events at all; reached only via candidate fields
  cand({ candidate_id: 'c4', current_stage: 'ONSITE', offer_extended_at: d('2026-04-01T00:00:00Z') }),
  cand({ candidate_id: 'c5', current_stage: 'SCREEN', disposition: CandidateDisposition.Rejected }),
];

function toPlain(m: Map<string, Set<CanonicalStage>>): Record<string, CanonicalStage[]> {
  const out: Record<string, CanonicalStage[]> = {};
  for (const [id, set] of m) out[id] = Array.from(set).sort();
  return out;
}

describe('stagesReachedFromEntries ≡ collectStagesReached', () => {
  it('produces identical stage sets for every candidate', () => {
    const direct = collectStagesReached(candidates, stream, mapping);
    const grouped = stagesReachedFromEntries(groupStageEntries(stream, mapping), candidates, mapping);

    expect(toPlain(grouped)).toEqual(toPlain(direct));
    expect(grouped.size).toBe(direct.size);
  });

  it('both see OFFER and HIRED for c1 without any STAGE_CHANGE into them', () => {
    const direct = collectStagesReached(candidates, stream, mapping).get('c1')!;
    const grouped = stagesReachedFromEntries(groupStageEntries(stream, mapping), candidates, mapping).get('c1')!;
    for (const s of [direct, grouped]) {
      expect(s.has(CanonicalStage.APPLIED)).toBe(true);
      expect(s.has(CanonicalStage.SCREEN)).toBe(true);
      expect(s.has(CanonicalStage.ONSITE)).toBe(true);
      expect(s.has(CanonicalStage.OFFER)).toBe(true);
      expect(s.has(CanonicalStage.HIRED)).toBe(true);
    }
  });

  it('both map the ATS spelling WITHDRAWN to WITHDREW for c2', () => {
    const direct = collectStagesReached(candidates, stream, mapping).get('c2')!;
    const grouped = stagesReachedFromEntries(groupStageEntries(stream, mapping), candidates, mapping).get('c2')!;
    expect(direct.has(CanonicalStage.WITHDREW)).toBe(true);
    expect(grouped.has(CanonicalStage.WITHDREW)).toBe(true);
  });

  it('both ignore the event with no to_stage and fall back to the candidate stage for c3', () => {
    const direct = collectStagesReached(candidates, stream, mapping).get('c3')!;
    const grouped = stagesReachedFromEntries(groupStageEntries(stream, mapping), candidates, mapping).get('c3')!;
    expect(Array.from(direct)).toEqual([CanonicalStage.HM_SCREEN]);
    expect(Array.from(grouped)).toEqual([CanonicalStage.HM_SCREEN]);
  });

  it('both include candidate-field stages for candidates with no events', () => {
    const direct = collectStagesReached(candidates, stream, mapping);
    const grouped = stagesReachedFromEntries(groupStageEntries(stream, mapping), candidates, mapping);
    expect(grouped.get('c4')!.has(CanonicalStage.OFFER)).toBe(true);
    expect(grouped.get('c5')!.has(CanonicalStage.REJECTED)).toBe(true);
    expect(toPlain(grouped).c4).toEqual(toPlain(direct).c4);
    expect(toPlain(grouped).c5).toEqual(toPlain(direct).c5);
  });

  it('stays equivalent when the grouped entries were filtered by req', () => {
    const reqIds = new Set(['R1']);
    const direct = collectStagesReached(candidates, stream.filter((e) => reqIds.has(e.req_id)), mapping);
    const grouped = stagesReachedFromEntries(groupStageEntries(stream, mapping, { reqIds }), candidates, mapping);
    expect(toPlain(grouped)).toEqual(toPlain(direct));
  });

  it('stays equivalent with events in shuffled order', () => {
    const shuffled = [...stream].reverse();
    const direct = collectStagesReached(candidates, shuffled, mapping);
    const grouped = stagesReachedFromEntries(groupStageEntries(shuffled, mapping), candidates, mapping);
    expect(toPlain(grouped)).toEqual(toPlain(direct));
  });
});
