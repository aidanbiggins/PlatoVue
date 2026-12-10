/**
 * The live Leader view link is the one share that recomputes from rows, and
 * those rows pass the share policy (sanitizeLiveLeaderData), which nulls the
 * metadata of every booking: no interview_name, gh_interview_id,
 * interviewer_ids, started_at, duration_min or cancelled_at. The held rule
 * (classifyInterviewSittings, bookedKitsOf's never-booked kits) reads all of
 * them, and the rows cover only the leader's requisitions, not the store. So
 * the live pack must never run it: a held count added to the Leader view
 * would read fewer interviews on the link than in the app. This fails the
 * day one does; carry the app's count in the payload instead (as the Funnel
 * report and weekly hiring update links do), or widen the policy for it.
 */
import { buildLiveLeaderPack, type LiveLeaderData } from '../liveLeaderView';
import { buildPipelineReviewWeeks } from '../pipelineReviewService';
import { sanitizeLiveLeaderData } from '../../../shared/reportSharePolicy';
import { normalizeSourceRows } from '../../../shared/sourceCategory';

jest.mock('../interviewCalendarService', () => {
  const actual = jest.requireActual('../interviewCalendarService');
  const mocked: Record<string, unknown> = { ...actual };
  for (const [name, value] of Object.entries(actual)) if (typeof value === 'function') mocked[name] = jest.fn();
  return mocked;
});

// CRA resets mock implementations before each test: put the real ones back.
const actual = jest.requireActual('../interviewCalendarService') as Record<string, unknown>;
const mocked = jest.requireMock('../interviewCalendarService') as Record<string, unknown>;
const spies = Object.keys(actual).filter(name => typeof actual[name] === 'function') as string[];
beforeEach(() => {
  for (const name of spies) (mocked[name] as jest.Mock).mockImplementation(actual[name] as (...args: unknown[]) => unknown);
});
// Checking a record's step against the "Not an interview" or hosted mapping reads its
// name, not a sitting: it is no classification.
const NOT_CLASSIFYING = new Set(['isIgnoredStepEvent', 'isHostedStepEvent', 'isNoScorecardStepEvent']);
const called = () => spies.filter(name => !NOT_CLASSIFYING.has(name) && (mocked[name] as jest.Mock).mock.calls.length > 0);

const asOf = '2026-09-17T12:00:00.000Z';
const live: LiveLeaderData = {
  asOf, windowMonths: 13, structure: null, config: null,
  scope: { rootId: null, depth: 'all', hiringManagerIds: ['hm-a'], filters: null },
  requisitions: [
    { req_id: 'R1', req_number: 'JR1', req_title: 'Product Engineer', recruiter_id: 'rec-1', hiring_manager_id: 'hm-a', status: 'Open', opened_at: '2026-07-01T00:00:00Z', closed_at: null, raw_data: null },
  ],
  candidates: [
    { candidate_id: 'c1', req_id: 'R1', current_stage: 'HM_SCREEN', disposition: 'Active', applied_at: '2026-09-01T00:00:00Z', raw_source: 'LinkedIn' },
    { candidate_id: 'c2', req_id: 'R1', current_stage: 'SCREEN', disposition: 'Active', applied_at: '2026-09-02T00:00:00Z', raw_source: 'LinkedIn' },
  ],
  events: [
    { event_id: 'e1', candidate_id: 'c1', req_id: 'R1', event_type: 'STAGE_CHANGE', from_stage: 'APPLIED', to_stage: 'SCREEN', event_at: '2026-09-03T15:00:00Z', metadata: null },
    { event_id: 'e2', candidate_id: 'c1', req_id: 'R1', event_type: 'SCREEN_COMPLETED', from_stage: null, to_stage: 'SCREEN', event_at: '2026-09-04T15:30:00Z', metadata: { interview_name: 'Recruiter Screen', gh_interview_id: 7, interviewer_ids: ['rec-1'], started_at: '2026-09-04T15:00:00Z', ended_at: '2026-09-04T15:30:00Z', duration_min: 30 } },
    { event_id: 'e3', candidate_id: 'c1', req_id: 'R1', event_type: 'STAGE_CHANGE', from_stage: 'SCREEN', to_stage: 'HM_SCREEN', event_at: '2026-09-08T15:00:00Z', metadata: null },
    { event_id: 'e4', candidate_id: 'c1', req_id: 'R1', event_type: 'INTERVIEW_SCHEDULED', from_stage: null, to_stage: 'HM_SCREEN', event_at: '2026-09-21T15:00:00Z', metadata: { interview_name: 'HM Interview', gh_interview_id: 8, interviewer_ids: ['hm-a'], started_at: '2026-09-21T15:00:00Z', ended_at: '2026-09-21T15:45:00Z', duration_min: 45 } },
    // A screen recorded by scorecard alone, and a review step.
    { event_id: 'e5', candidate_id: 'c2', req_id: 'R1', event_type: 'FEEDBACK_SUBMITTED', from_stage: null, to_stage: 'SCREEN', event_at: '2026-09-10T18:00:00Z', metadata: { interviewer_id: 'rec-1', gh_interview_id: 7, interview_name: 'Recruiter Screen', interviewed_at: '2026-09-10T12:00:00Z', overall_recommendation: 'yes' } },
    { event_id: 'e6', candidate_id: 'c2', req_id: 'R1', event_type: 'FEEDBACK_SUBMITTED', from_stage: null, to_stage: 'APPLIED', event_at: '2026-09-09T18:00:00Z', metadata: { interviewer_id: 'rec-1', gh_interview_id: 9, interview_name: 'Application Review', interviewed_at: '2026-09-09T12:00:00Z', overall_recommendation: 'yes' } },
  ],
  users: [
    { user_id: 'hm-a', name: 'Ada Manager', role: 'HiringManager' },
    { user_id: 'rec-1', name: 'Rae Recruiter', role: 'Recruiter' },
  ],
};

describe('live Leader view link and the held rule', () => {
  it('watches the held rule where another module calls it', () => {
    buildPipelineReviewWeeks(new Set(['R1']), [], [], [], new Date(asOf));
    expect(called()).toEqual(expect.arrayContaining(['bookedKitsOf', 'interviewStagesRecorded']));
  });

  it('builds the pack from the policy-filtered rows without classifying a sitting', () => {
    const served = sanitizeLiveLeaderData(live, live.scope, false, normalizeSourceRows, false) as unknown as LiveLeaderData;
    // The policy strips booking metadata: the rule could not run faithfully on these rows.
    expect((served.events as Array<{ event_type: string; metadata: unknown }>).filter(e => e.event_type !== 'FEEDBACK_SUBMITTED' && e.metadata !== null)).toEqual([]);
    const pack = buildLiveLeaderPack(served);
    expect(pack.summary.active).toBe(2);
    expect(called()).toEqual([]);
  });
});
