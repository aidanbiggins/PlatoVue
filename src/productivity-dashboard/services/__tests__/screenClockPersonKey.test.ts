/**
 * The screen clock's own fallback (no interview context passed) keys the
 * booked-length medians as the run's context does: with the users, so an
 * email alias is one person and gets one estimate whichever path built it.
 */
import { screenYieldClockFor } from '../metricsEngine';
import { interviewContextOf } from '../interviewContext';
import { EventType, UserRole, type Candidate, type Event, type User } from '../../types/entities';
import { DEFAULT_CONFIG } from '../../types/config';

const user = (user_id: string, email: string): User => ({ user_id, name: user_id, role: UserRole.Recruiter, team: null, manager_user_id: null, email }) as User;
// One person, two Greenhouse records joined only by email.
const USERS = [user('gh-recruiter-5', 'sam@x.com'), user('gh-recruiter-9', 'sam@x.com')];
const ASOF = new Date(2026, 9, 7, 12);
const candidates = [1, 2, 3].map(n => ({ candidate_id: `c${n}`, req_id: 'r1', disposition: 'Active' })) as unknown as Candidate[];
const events = [1, 2, 3].map(n => {
  const start = new Date(2026, 9, n, 10);
  const end = new Date(start.getTime() + 15 * 60000);
  return {
    event_id: `s${n}`, candidate_id: `c${n}`, req_id: 'r1', event_type: EventType.SCREEN_COMPLETED, from_stage: null, to_stage: 'SCREEN',
    actor_user_id: 'gh-recruiter-9', event_at: end,
    metadata_json: JSON.stringify({ interview_name: 'Recruiter Screen', gh_interview_id: n, interviewer_ids: ['gh-recruiter-9'], started_at: start.toISOString(), ended_at: end.toISOString(), duration_min: 15 }),
  };
}) as unknown as Event[];

it('keys the medians by person, aliases joined, as the interview context does', () => {
  const fallback = screenYieldClockFor(events, candidates, DEFAULT_CONFIG, ASOF, undefined, USERS).lengthMedians!;
  const context = interviewContextOf(events, candidates, ASOF, { users: USERS }).lengthMedians!;
  expect(fallback.keyOf('gh-recruiter-5')).toBe(fallback.keyOf('gh-recruiter-9'));
  expect(fallback.keyOf('gh-recruiter-5')).toBe(context.keyOf('gh-recruiter-5'));
  expect([...fallback.byPerson.keys()]).toEqual([...context.byPerson.keys()]);
});
