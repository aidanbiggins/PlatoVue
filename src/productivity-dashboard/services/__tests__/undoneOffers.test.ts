import { DEFAULT_CONFIG } from '../../types/config';
import { CandidateDisposition, CanonicalStage, EventType } from '../../types/entities';
import type { Candidate, Event } from '../../types/entities';
import { collectStagesReached, groupStageEntries } from '../enrichment/stageEntry';
import { buildCandidateTimeline } from '../candidateStoryService';
import { isUndoneOffer, withoutUndoneOffers } from '../undoneOffers';

const d = (iso: string) => new Date(iso);
const mapping = DEFAULT_CONFIG.stageMapping;
const app = (over: Partial<Candidate> = {}): Candidate => ({
  candidate_id: 'gh-app-1', req_id: 'gh-job-1', source: 'Applied', applied_at: d('2026-03-02T09:00:00Z'), current_stage: 'APPLIED',
  disposition: CandidateDisposition.Active, hired_at: null, offer_extended_at: null, offer_accepted_at: null, ...over,
} as Candidate);
const visit = (id: number, stage: string, at: string, over: Partial<Event> = {}): Event => ({
  event_id: `gh-history-${id}`, candidate_id: 'gh-app-1', req_id: 'gh-job-1', event_type: EventType.STAGE_CHANGE, from_stage: null, to_stage: stage,
  actor_user_id: 'x', event_at: d(at), metadata_json: null, ...over,
});
// Applied, put in Offer by mistake, moved back later.
const moves = [
  visit(0, 'APPLIED', '2026-03-02T09:00:00Z', { event_id: 'gh-evt-1-applied' }),
  visit(9, 'OFFER', '2026-03-02T11:00:00Z'),
  visit(3, 'APPLIED', '2026-03-03T15:00:00Z'),
];
const reachedOffer = (candidate: Candidate, events: Event[]) => {
  const out = withoutUndoneOffers({ candidates: [candidate], events });
  return collectStagesReached(out.candidates, out.events, mapping).get(candidate.candidate_id)!.has(CanonicalStage.OFFER);
};

describe('withoutUndoneOffers', () => {
  it('a move into Offer, moved back with no offer sent, reaches no stage; every other record is untouched', () => {
    const out = withoutUndoneOffers({ candidates: [app()], events: moves });
    expect(reachedOffer(app(), moves)).toBe(false);
    expect(out.events).toHaveLength(3);
    expect(out.events[0]).toBe(moves[0]);
    expect(out.events[2]).toBe(moves[2]);
    expect(isUndoneOffer(out.events[1])).toBe(true);
    expect(groupStageEntries(out.events, mapping).get('gh-app-1')!.map(e => e.stage)).toEqual(['APPLIED', 'APPLIED']);
    // Later closed from the stage they went back to: still never at Offer.
    expect(reachedOffer(app({ disposition: CandidateDisposition.Rejected, rejected_at: d('2026-04-01') }), moves)).toBe(false);
    // The order the rows arrive in does not matter.
    expect(reachedOffer(app(), [...moves].reverse())).toBe(false);
  });

  it('an offer on record, sent, accepted, declined or hired, keeps the stage', () => {
    for (const over of [{ offer_extended_at: d('2026-03-03') }, { offer_accepted_at: d('2026-03-03') }, { offer_declined_at: d('2026-03-03') }, { hired_at: d('2026-03-03') }]) {
      expect(reachedOffer(app(over), moves)).toBe(true);
    }
    expect(reachedOffer(app(), [...moves, visit(0, 'OFFER', '2026-03-03T00:00:00Z', { event_id: 'gh-evt-1-offer_extended', event_type: EventType.OFFER_EXTENDED })])).toBe(true);
  });

  it('still at Offer, back at Offer, or closed from Offer keeps the stage: nothing was undone', () => {
    expect(reachedOffer(app({ current_stage: 'OFFER' }), moves.slice(0, 2))).toBe(true);
    expect(reachedOffer(app({ current_stage: 'OFFER' }), [...moves, visit(12, 'OFFER', '2026-03-08T00:00:00Z')])).toBe(true);
    expect(reachedOffer(app({ disposition: CandidateDisposition.Rejected, current_stage: 'REJECTED' }), moves.slice(0, 2))).toBe(true);
  });

  it('reads Greenhouse stage history only, and hands back the same object when nothing was undone', () => {
    const csv = moves.map((e, i) => ({ ...e, event_id: `csv-${i}` }));
    const store = { candidates: [app()], events: csv };
    expect(withoutUndoneOffers(store)).toBe(store);
    // The application is not in the rows: no telling whether an offer was sent.
    const orphan = { candidates: [], events: moves };
    expect(withoutUndoneOffers(orphan)).toBe(orphan);
  });

  it('the application\'s own timeline still shows the move, marked', () => {
    const { events } = withoutUndoneOffers({ candidates: [app()], events: moves });
    const { steps } = buildCandidateTimeline({ candidate: app(), req: null, events, mapping, cutoff: d('2026-12-21T12:00:00Z') });
    expect(steps.map(s => [s.stage, !!s.undone])).toEqual([['APPLIED', false], ['OFFER', true], ['APPLIED', false]]);
  });
});
