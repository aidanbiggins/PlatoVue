/**
 * A card filed for a held interview by someone off its booked panel (a
 * shadow or a swapped-in interviewer) is that interview's write-up. The HM
 * analytics leave it out (shadowRecordedOf); the Interviewers page must
 * too, or it counts a second, "recorded by scorecard only" interview with
 * an estimated hour that the weekly funnel never held.
 */
import { computeInterviewerLoad } from '../interviewerLoadService';
import { calculateWeeklyTrends } from '../metricsEngine';
import { EventType, type Candidate, type Event, type Requisition, type User } from '../../types/entities';

const NOW = new Date('2026-09-09T15:00:00Z');
const daysAgo = (n: number) => new Date(NOW.getTime() - n * 86400000);
const req = { req_id: 'REQ-1', req_title: 'Eng', function: 'Engineering', job_family: 'SW', level: 'IC3', location_type: 'Remote', location_region: 'AMER', opened_at: daysAgo(200), closed_at: null, status: 'Open', hiring_manager_id: 'gh-hm-1', recruiter_id: 'REC-1' } as unknown as Requisition;
const cand = { candidate_id: 'C1', req_id: 'REQ-1', source: 'Sourced', applied_at: daysAgo(60), current_stage: 'ONSITE', current_stage_entered_at: daysAgo(10), disposition: 'Active', hired_at: null } as unknown as Candidate;
const at = daysAgo(3);
const end = new Date(at.getTime() + 3600000);
const cardBy = (id: string, interviewer: string, filedAfterMs: number) => ({
  event_id: id, candidate_id: 'C1', req_id: 'REQ-1', event_type: EventType.FEEDBACK_SUBMITTED, from_stage: null, to_stage: 'ONSITE', actor_user_id: interviewer,
  event_at: new Date(end.getTime() + filedAfterMs),
  metadata_json: JSON.stringify({ gh_interview_id: 'step-1', interviewer_id: interviewer, overall_recommendation: 'yes', interview_name: 'Onsite Panel', interviewed_at: at.toISOString() }),
});
const events = [
  { event_id: 'int-1', candidate_id: 'C1', req_id: 'REQ-1', event_type: EventType.INTERVIEW_COMPLETED, from_stage: null, to_stage: 'ONSITE', actor_user_id: 'REC-1', event_at: end,
    metadata_json: JSON.stringify({ gh_interview_id: 'step-1', interview_name: 'Onsite Panel', interviewer_ids: ['gh-hm-2'], started_at: at.toISOString(), ended_at: end.toISOString(), duration_min: 60 }) },
  cardBy('fb-1', 'gh-hm-2', 3600000),
  // Off the booked panel, same step, same day.
  cardBy('fb-2', 'gh-hm-3', 7200000),
] as unknown as Event[];
const users = ['gh-hm-1', 'gh-hm-2', 'gh-hm-3'].map(id => ({ user_id: id, name: id, role: 'HiringManager', email: null })) as unknown as User[];

it('counts the held interview once, with its slot, as the weekly funnel does', () => {
  const load = computeInterviewerLoad({ requisitions: [req], candidates: [cand], events, users, now: NOW, config: { countScorecardOnlyInterviews: true } as never });
  expect(load.org.interviews.period).toBe(1);
  expect(load.org.recordedByScorecard.period).toBe(0);
  expect(load.org.hours.period).toBe(1);
  expect(load.org.hoursEstimated.period).toBe(0);
  expect(load.interviewers.find(r => r.interviewerId === 'gh-hm-3')?.volume.period.interviews ?? 0).toBe(0);

  const filters = { dateRange: { startDate: daysAgo(30), endDate: NOW }, useWeighted: false, normalizeByLoad: false };
  const trends = calculateWeeklyTrends([cand], events, [req], filters as never, undefined, undefined, { interviewStages: { SCREEN: false, HM_SCREEN: false, ONSITE: true }, now: NOW, countScorecardOnlyInterviews: true } as never);
  const onsitesHeld = trends.reduce((sum, w) => sum + ((w as { onsites?: number | null }).onsites ?? 0), 0);
  expect(onsitesHeld).toBe(load.org.interviews.period);
});
