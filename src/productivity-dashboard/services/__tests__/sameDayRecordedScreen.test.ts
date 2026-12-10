/**
 * A screen recorded by scorecard only, on a card that names today, is held
 * from midnight (the recorded pass's rule), though Greenhouse keeps the day
 * at a placeholder noon. Before noon every page must count it: the weekly
 * funnel's Screens held, the Recruiter page's team screens, Productivity's
 * period and this-week figures, and screen load's loops.
 */
import { measureRecruiterProductivity, productivityClassificationOf } from '../recruiterProductivityService';
import { buildEventIndex, calculateTeamScreenYield, calculateWeeklyTrends, screenYieldClockFor } from '../metricsEngine';
import { heldScreenLoops } from '../screenLoad';
import { interviewStagesRecorded } from '../interviewCalendarService';
import { evt, req, cand, CONFIG, USERS } from '../__fixtures__/productivityFixtures';
import { EventType } from '../../types/entities';
import type { MetricFilters } from '../../types/metrics';

const ASOF = new Date(2026, 9, 7, 11, 0); // Wed 7 Oct 2026, 11:00 local
const WEEK: MetricFilters = {
  dateRange: { startDate: new Date(2026, 9, 5), endDate: new Date(2026, 9, 11, 23, 59, 59, 999) },
  useWeighted: false,
  normalizeByLoad: false,
};
const requisitions = [req({ req_id: 'r1', recruiter_id: 'rec-1', opened_at: new Date(2026, 7, 1) })];
const candidates = [
  cand({ candidate_id: 'c1', req_id: 'r1', current_stage: 'SCREEN' as never, applied_at: new Date(2026, 8, 20) }),
  cand({ candidate_id: 'c2', req_id: 'r1', current_stage: 'SCREEN' as never, applied_at: new Date(2026, 8, 21) }),
];
const booked = new Date(2026, 9, 6, 10);
const events = [
  // Booked and marked done yesterday.
  evt({
    event_id: 'screen-1', candidate_id: 'c1', req_id: 'r1', event_type: EventType.SCREEN_COMPLETED, to_stage: 'SCREEN', event_at: new Date(booked.getTime() + 30 * 60000),
    actor_user_id: 'rec-1',
    metadata_json: JSON.stringify({ interview_name: 'Recruiter Screen', gh_interview_id: 1, interviewer_ids: ['rec-1'], started_at: booked.toISOString(), ended_at: new Date(booked.getTime() + 30 * 60000).toISOString(), duration_min: 30 }),
  }),
  // Never booked: the card names today (placeholder noon) and was filed at 10:30.
  evt({
    event_id: 'card-2', candidate_id: 'c2', req_id: 'r1', event_type: EventType.FEEDBACK_SUBMITTED, to_stage: 'SCREEN', event_at: new Date(2026, 9, 7, 10, 30),
    actor_user_id: 'rec-1',
    metadata_json: JSON.stringify({ scorecard_id: 2, interviewer_id: 'rec-1', gh_interview_id: 2, interview_name: 'Recruiter Screen', overall_recommendation: 'yes', interviewed_at: new Date(2026, 9, 7, 12).toISOString() }),
  }),
];
const interviewStages = interviewStagesRecorded(events);

describe('a card naming today, before its placeholder noon', () => {
  const trends = calculateWeeklyTrends(candidates, events, requisitions, WEEK, undefined, buildEventIndex(events), { interviewStages, now: ASOF });
  const funnel = trends.reduce((n, w) => n + (w.screens ?? 0), 0);

  it('is a screen held on the weekly funnel', () => {
    expect(funnel).toBe(2);
  });

  it('is in the Recruiter page\'s team screens held', () => {
    const team = calculateTeamScreenYield(screenYieldClockFor(events, candidates, CONFIG, ASOF), requisitions, WEEK, buildEventIndex(events), CONFIG);
    expect(team.screens).toBe(funnel);
  });

  it('is in Productivity\'s period and this week so far', () => {
    const r = measureRecruiterProductivity({ requisitions, candidates, events, users: USERS, config: CONFIG, filters: WEEK, complexityScores: new Map(), asOf: ASOF, interviewStages });
    expect(r.team.screens.count).toBe(funnel);
    expect(r.cadence?.thisWeek.held.screens.count).toBe(funnel);
  });

  it('is in screen load\'s loops', () => {
    const { sittings } = productivityClassificationOf(events, candidates, ASOF);
    expect(heldScreenLoops(sittings, ASOF)).toHaveLength(funnel);
  });
});
