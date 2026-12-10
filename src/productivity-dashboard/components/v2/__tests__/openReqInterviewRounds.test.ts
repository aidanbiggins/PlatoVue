// Each application's interview rounds for a role's stage drawer: the rounds
// up to the drawer's stage, latest first, read by the calendar drawer's own
// panel rule (latest card per interviewer; owed until the application closes).

import { applicationKey, interviewRoundsByApplication } from '../openReqInterviewRounds';
import { evidenceLookup } from '../../../services/evidenceRows';
import { CandidateDisposition, CanonicalStage, EventType } from '../../../types/entities';
import type { Candidate, Event, User } from '../../../types/entities';
import type { ApplicationJourney } from '../../../services/openReqPipelineEvidence';

const NOW = new Date('2026-09-10T15:00:00Z');
const lookup = evidenceLookup([], [{ user_id: 'u1', name: 'Ana Lee' }, { user_id: 'u2', name: 'J. Taylor' }] as User[]);
const person = (o: Partial<Candidate> = {}) => ({ candidate_id: 'gh-app-1', req_id: 'one', disposition: CandidateDisposition.Active, ...o } as Candidate);
const journey = (candidate: Candidate) => ({ candidate } as ApplicationJourney);
const event = (id: string, type: EventType, stage: string, at: string, meta: Record<string, unknown>, candidateId = 'gh-app-1'): Event =>
  ({ event_id: id, candidate_id: candidateId, req_id: 'one', event_type: type, to_stage: stage, event_at: new Date(at), metadata_json: JSON.stringify(meta) } as Event);

const EVENTS = [
  event('screen', EventType.SCREEN_COMPLETED, 'SCREEN', '2026-09-01T15:00:00Z', { interviewer_ids: ['u2'] }),
  event('screen-card', EventType.FEEDBACK_SUBMITTED, 'SCREEN', '2026-09-01T16:00:00Z', { interviewer_id: 'u2', overall_recommendation: 'yes' }),
  event('hm', EventType.INTERVIEW_COMPLETED, 'HM_SCREEN', '2026-09-05T15:00:00Z', { interviewer_ids: ['u1'] }),
  // Someone else's interview never reaches this application's rounds.
  event('elsewhere', EventType.INTERVIEW_COMPLETED, 'HM_SCREEN', '2026-09-05T15:00:00Z', { interviewer_ids: ['u2'] }, 'gh-app-2'),
];

it('runs up to the drawer\'s stage, latest first, and owes a card until the application closes', () => {
  const rounds = interviewRoundsByApplication([journey(person())], CanonicalStage.ONSITE, EVENTS, lookup, NOW).get(applicationKey(person()));
  expect(rounds?.map(round => round.stage)).toEqual(['HM screen', 'Recruiter screen']);
  expect(rounds?.[0].panel).toEqual([{ interviewer: 'Ana Lee', state: 'owed', recommendation: null, owedHours: 120 }]);
  expect(rounds?.[1].panel).toEqual([{ interviewer: 'J. Taylor', state: 'vote', recommendation: 'yes', owedHours: null }]);
  expect(rounds?.[0].loops).toHaveLength(1);
  // A second HM screen on another day: two interviews in one round, latest first, the line counting both.
  const twice = [...EVENTS, event('hm-2', EventType.INTERVIEW_COMPLETED, 'HM_SCREEN', '2026-09-08T15:00:00Z', { interviewer_ids: ['u2'] })];
  const [hm] = interviewRoundsByApplication([journey(person())], CanonicalStage.ONSITE, twice, lookup, NOW).get(applicationKey(person())) ?? [];
  expect(hm.loops.map(loop => loop.heldAt.toISOString())).toEqual(['2026-09-08T15:00:00.000Z', '2026-09-05T15:00:00.000Z']);
  expect(hm.heldAt.toISOString()).toBe('2026-09-08T15:00:00.000Z');
  expect(hm.panel.map(seat => seat.interviewer)).toEqual(['J. Taylor', 'Ana Lee']);
  // The Recruiter screen drawer reads only its own round.
  expect(interviewRoundsByApplication([journey(person())], CanonicalStage.SCREEN, EVENTS, lookup, NOW).get(applicationKey(person()))?.map(round => round.stage)).toEqual(['Recruiter screen']);
  // Once rejected, a card not in is not filed, not owed.
  const rejected = person({ disposition: CandidateDisposition.Rejected });
  expect(interviewRoundsByApplication([journey(rejected)], CanonicalStage.ONSITE, EVENTS, lookup, NOW).get(applicationKey(rejected))?.[0].panel[0].state).toBe('closed');
});

it('reads no rounds for Review, and none for an application with nothing held', () => {
  expect(interviewRoundsByApplication([journey(person())], CanonicalStage.APPLIED, EVENTS, lookup, NOW).size).toBe(0);
  expect(interviewRoundsByApplication([journey(person({ candidate_id: 'gh-app-3' }))], CanonicalStage.OFFER, EVENTS, lookup, NOW).size).toBe(0);
  // Offer reads every interview stage.
  expect(interviewRoundsByApplication([journey(person())], CanonicalStage.OFFER, EVENTS, lookup, NOW).get(applicationKey(person()))).toHaveLength(2);
});

it('keeps the same interviewer\'s two interviews at one stage apart, as the calendar does: a vote on one never hides a card owed on the other', () => {
  const steps = [
    event('hm-a', EventType.INTERVIEW_COMPLETED, 'HM_SCREEN', '2026-09-01T15:00:00Z', { interviewer_ids: ['u1'], gh_interview_id: 11 }),
    event('hm-a-card', EventType.FEEDBACK_SUBMITTED, 'HM_SCREEN', '2026-09-01T17:00:00Z', { interviewer_id: 'u1', overall_recommendation: 'no', gh_interview_id: 11 }),
    event('hm-b', EventType.INTERVIEW_COMPLETED, 'HM_SCREEN', '2026-09-08T15:00:00Z', { interviewer_ids: ['u1'], gh_interview_id: 12 }),
  ];
  const [hm] = interviewRoundsByApplication([journey(person())], CanonicalStage.ONSITE, steps, lookup, NOW).get(applicationKey(person())) ?? [];
  expect(hm.loops.map(loop => loop.panel.map(seat => `${seat.interviewer}:${seat.state}:${seat.recommendation ?? ''}`))).toEqual([['Ana Lee:owed:'], ['Ana Lee:vote:no']]);
  expect(hm.panel.map(seat => seat.state)).toEqual(['owed', 'vote']);
  // One step split over two days is still one interview.
  const split = [steps[0], steps[1], event('hm-a-2', EventType.INTERVIEW_COMPLETED, 'HM_SCREEN', '2026-09-03T15:00:00Z', { interviewer_ids: ['u2'], gh_interview_id: 11 })];
  const [one] = interviewRoundsByApplication([journey(person())], CanonicalStage.ONSITE, split, lookup, NOW).get(applicationKey(person())) ?? [];
  expect(one.loops).toHaveLength(1);
  expect(one.loops[0].firstHeldAt?.toISOString()).toBe('2026-09-01T15:00:00.000Z');
});
