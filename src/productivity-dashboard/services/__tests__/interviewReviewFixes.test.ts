/**
 * External review, 2026-10-11 (findings 2B, 3, 4): a stepless card answers
 * only a stepless sitting of its own stage; an ignored step with no Greenhouse stage is
 * ignored, not unplaced; and the step mapping's fingerprint moves with every
 * field that can move a number.
 */
import { classifyInterviewSittings } from '../interviewCalendarService';
import { productivityClassificationOf } from '../recruiterProductivityService';
import { buildActivityFollowUps } from '../activityFollowUps';
import { sameInterviewSteps } from '../interviewSteps';
import type { Candidate, Event } from '../../types';
import type { InterviewStepMap } from '../../types/config';

const now = new Date('2026-10-11T20:00:00Z');
const candidates = [{ candidate_id: 'app-1', req_id: 'req-1', disposition: 'Active' }] as unknown as Candidate[];
const candidateOf = (id: string) => candidates.find(c => c.candidate_id === id);
const booking = (id: string, stage: string | null, at: string, extra: Record<string, unknown> = {}) => ({
  event_id: id, candidate_id: 'app-1', req_id: 'req-1', event_type: 'INTERVIEW_COMPLETED', from_stage: null, to_stage: stage, actor_user_id: null, event_at: new Date(at),
  metadata_json: JSON.stringify({ interview_name: 'Technical', interviewer_ids: ['gh-hm-1'], started_at: at, ended_at: new Date(new Date(at).getTime() + 3600000).toISOString(), duration_min: 60, ...extra }),
}) as unknown as Event;
const card = (id: string, stage: string | null, filed: string, extra: Record<string, unknown> = {}) => ({
  event_id: id, candidate_id: 'app-1', req_id: 'req-1', event_type: 'FEEDBACK_SUBMITTED', from_stage: null, to_stage: stage, actor_user_id: 'gh-hm-1', event_at: new Date(filed),
  metadata_json: JSON.stringify({ interviewer_id: 'gh-hm-1', interview_name: 'Technical', overall_recommendation: 'yes', ...extra }),
}) as unknown as Event;

describe('scorecard matching (finding 2)', () => {
  // Finding 2A (a card naming an earlier day went to a later repeat) is not
  // changed: Greenhouse's interview day is often the filing day, so it cannot
  // decide ownership without splitting real interviews; the owner chose to
  // leave matching as it is (2026-10-11).

  it('a card with no step answers a sitting of its own stage only', () => {
    const screen = booking('screen', 'SCREEN', '2026-10-02T10:00:00Z');
    const hm = card('hm-card', 'HM_SCREEN', '2026-10-02T11:00:00Z', { interview_name: 'Hiring manager interview' });
    const result = classifyInterviewSittings([screen, hm], candidateOf, now);
    expect(result.sittings.find(s => s.event === screen)?.scorecards?.get('gh-hm-1')).toBeNull();
    expect(result.sittings.filter(s => s.stage === 'HM_SCREEN' && s.status === 'recorded')).toHaveLength(1);
  });
});

describe('ignored steps (finding 3)', () => {
  it('an ignored record with no Greenhouse stage is not unplaced and reaches no follow-up count', () => {
    const events = [booking('unknown', null, '2026-10-02T10:00:00Z')];
    const interviewSteps: InterviewStepMap = { technical: { milestone: 'ignore', decidedAt: now.toISOString() } };
    const result = productivityClassificationOf(events, candidates, now, { interviewSteps });
    expect(result.unplacedEvents).toHaveLength(0);
    const followUps = buildActivityFollowUps({
      requisitions: [{ req_id: 'req-1', status: 'Open', recruiter_id: 'r1' }] as never, candidates: [], events,
      filters: { dateRange: { startDate: new Date('2026-10-01T00:00:00Z'), endDate: now } } as never, asOf: now,
      range: { start: new Date('2026-10-01T00:00:00Z').getTime(), end: now.getTime() },
      stageMapping: {} as never, interviewSteps,
    });
    expect(followUps.scorecards.sittingsHeld).toBe(0);
    expect(followUps.scorecards.unchecked).toBe(0);
    // Unmapped, the same record is still unplaced.
    expect(productivityClassificationOf([booking('unknown2', null, '2026-10-02T10:00:00Z')], candidates, now).unplacedEvents).toHaveLength(1);
  });
});

describe('mapping fingerprint (finding 4)', () => {
  it('a change to a "like" step\'s own milestone is a change, and the cache follows it', () => {
    const before: InterviewStepMap = { technical: { milestone: 'HM_SCREEN', like: 'unanswered target', decidedAt: now.toISOString() } };
    const after: InterviewStepMap = { technical: { milestone: 'ONSITE', like: 'unanswered target', decidedAt: now.toISOString() } };
    expect(sameInterviewSteps(before, after)).toBe(false);
    const events = [booking('screen', 'SCREEN', '2026-10-02T10:00:00Z')];
    productivityClassificationOf(events, candidates, now, { interviewSteps: before });
    const cached = productivityClassificationOf(events, candidates, now, { interviewSteps: after });
    const fresh = classifyInterviewSittings(events, candidateOf, now, undefined, { interviewSteps: after });
    expect(cached.sittings[0].stage).toBe(fresh.sittings[0].stage);
    expect(fresh.sittings[0].stage).toBe('ONSITE');
  });
});
