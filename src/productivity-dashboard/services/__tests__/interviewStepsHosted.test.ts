/**
 * Hosted interview steps ("Not an interview (no scorecard)": a lunch, a meet
 * and greet, a walk-out). Their sittings stay on the calendar as the record
 * of who covered them, apart from every interview count: no owed card, no
 * held interview, no vote. A card filed on one stays with it. With no hosted
 * step, nothing changes.
 */
import { EventType, type Candidate, type Event } from '../../types';
import type { InterviewStepMap } from '../../types/config';
import {
  buildInterviewCalendar, classifyInterviewSittings, groupVisits, interviewStagesRecorded,
  isHeldStatus, isHostedStepEvent, isIgnoredStepEvent, isNoScorecardStepEvent, visitFlags,
} from '../interviewCalendarService';
import { classifyForFollowUps } from '../activityFollowUps';
import { buildEventIndex, calculateWeeklyTrends } from '../metricsEngine';
import { anyHostedStep, interviewStepsFingerprint, isHostedStep, sameInterviewSteps, stepExpectsScorecard } from '../interviewSteps';
import type { MetricFilters } from '../../types/metrics';

const NOW = new Date(2026, 8, 28, 12);
const at = (month: number, day: number, hour: number) => new Date(2026, month - 1, day, hour);
const decided = '2026-10-11T00:00:00.000Z';

let seq = 0;
function booking(opts: { candidate?: string; stage?: string | null; kit: string; start: Date; interviewers?: string[]; step?: number | null; type?: EventType }): Event {
  const end = new Date(opts.start.getTime() + 45 * 60000);
  return {
    event_id: `evt-${++seq}`,
    candidate_id: opts.candidate ?? 'cand-1',
    req_id: 'req-1',
    event_type: opts.type ?? EventType.INTERVIEW_COMPLETED,
    from_stage: null,
    to_stage: opts.stage === undefined ? 'ONSITE' : opts.stage,
    actor_user_id: null,
    event_at: end,
    metadata_json: JSON.stringify({
      interview_name: opts.kit,
      ...(opts.step === null ? {} : { gh_interview_id: opts.step ?? 77 }),
      interviewer_ids: opts.interviewers ?? ['gh-hm-1'],
      started_at: opts.start.toISOString(),
      ended_at: end.toISOString(),
      duration_min: 45,
    }),
  } as Event;
}

function card(opts: { candidate?: string; stage?: string | null; kit: string; interviewer: string; filed: Date; step?: number | null; rec?: string }): Event {
  return {
    event_id: `card-${++seq}`,
    candidate_id: opts.candidate ?? 'cand-1',
    req_id: 'req-1',
    event_type: EventType.FEEDBACK_SUBMITTED,
    from_stage: null,
    to_stage: opts.stage === undefined ? 'ONSITE' : opts.stage,
    actor_user_id: opts.interviewer,
    event_at: opts.filed,
    metadata_json: JSON.stringify({
      interviewer_id: opts.interviewer,
      ...(opts.step === null ? {} : { gh_interview_id: opts.step ?? 88 }),
      interview_name: opts.kit,
      overall_recommendation: opts.rec ?? 'yes',
    }),
  } as Event;
}

const candidates = [{ candidate_id: 'cand-1', req_id: 'req-1', disposition: 'Active' }] as unknown as Candidate[];
const byId = new Map(candidates.map(c => [c.candidate_id, c]));
const classify = (events: Event[], interviewSteps?: InterviewStepMap) =>
  classifyInterviewSittings(events, id => byId.get(id), NOW, undefined, { interviewSteps });

const HOSTED: InterviewStepMap = {
  'candidate lunch': { milestone: 'ONSITE', scorecard: false, label: 'Candidate Lunch', decidedAt: decided },
};
// The same answer without the flag: what the step counted as before.
const COUNTED: InterviewStepMap = {
  'candidate lunch': { milestone: 'ONSITE', label: 'Candidate Lunch', decidedAt: decided },
};

describe('the hosted answer', () => {
  const steps: InterviewStepMap = {
    'candidate lunch': { milestone: 'ONSITE', scorecard: false, decidedAt: decided },
    'walk-out': { milestone: 'FINAL', like: 'candidate lunch', decidedAt: decided },
    'application review': { milestone: 'ignore', decidedAt: decided },
    'coffee': { milestone: 'SCREEN', scorecard: false, like: 'application review', decidedAt: decided },
    'onsite panel': { milestone: 'ONSITE', decidedAt: decided },
  };

  it('is the step\'s own: absent expects a scorecard, and a step like a hosted one still does', () => {
    expect(stepExpectsScorecard('  Candidate Lunch ', steps)).toBe(false);
    expect(stepExpectsScorecard('Onsite Panel', steps)).toBe(true);
    expect(stepExpectsScorecard('Walk-Out', steps)).toBe(true);
    expect(stepExpectsScorecard('Never Answered', steps)).toBe(true);
    expect(stepExpectsScorecard('Candidate Lunch', undefined)).toBe(true);
    expect(stepExpectsScorecard(null, steps)).toBe(true);
  });

  it('is ignored, not hosted, when the step resolves to ignore', () => {
    expect(isHostedStep('Coffee', steps)).toBe(false);
    const coffee = booking({ kit: 'Coffee', start: at(9, 20, 10) });
    expect(isIgnoredStepEvent(coffee, steps)).toBe(true);
    expect(isHostedStepEvent(coffee, steps)).toBe(false);
    expect(isNoScorecardStepEvent(coffee, steps)).toBe(true);
  });

  it('reads records: hosted, ignored, either, or neither', () => {
    const lunch = booking({ kit: 'Candidate Lunch', start: at(9, 20, 12) });
    const panel = booking({ kit: 'Onsite Panel', start: at(9, 20, 10) });
    const review = booking({ kit: 'Application Review', start: at(9, 20, 9) });
    expect(isHostedStepEvent(lunch, steps)).toBe(true);
    expect(isIgnoredStepEvent(lunch, steps)).toBe(false);
    expect(isNoScorecardStepEvent(lunch, steps)).toBe(true);
    expect(isHostedStepEvent(panel, steps)).toBe(false);
    expect(isNoScorecardStepEvent(panel, steps)).toBe(false);
    expect(isHostedStepEvent(review, steps)).toBe(false);
    expect(isNoScorecardStepEvent(review, steps)).toBe(true);
    expect(isHostedStepEvent(lunch, undefined)).toBe(false);
    expect(isHostedStepEvent(lunch, COUNTED)).toBe(false);
    expect(anyHostedStep(COUNTED)).toBe(false);
    expect(anyHostedStep(steps)).toBe(true);
  });

  it('moves the fingerprint when it flips, and leaves every other fingerprint as it was', () => {
    expect(interviewStepsFingerprint(COUNTED)).toBe('candidate lunch=ONSITE~');
    expect(interviewStepsFingerprint(HOSTED)).not.toBe(interviewStepsFingerprint(COUNTED));
    expect(sameInterviewSteps(HOSTED, COUNTED)).toBe(false);
    expect(sameInterviewSteps(HOSTED, { ...HOSTED })).toBe(true);
    // A free kit name in `like` cannot pass for the flag.
    const likeA: InterviewStepMap = { x: { milestone: 'ONSITE', like: 'a', scorecard: false, decidedAt: decided } };
    const likeOdd: InterviewStepMap = { x: { milestone: 'ONSITE', like: 'a~h', decidedAt: decided } };
    expect(interviewStepsFingerprint(likeA)).not.toBe(interviewStepsFingerprint(likeOdd));
  });
});

describe('classifying a hosted step', () => {
  it('keeps its sittings apart, flagged, at the milestone, owing nothing and never unplaced', () => {
    const lunch = booking({ kit: 'Candidate Lunch', stage: null, start: at(9, 20, 12), interviewers: ['host-1'], step: 90 });
    const result = classify([lunch], HOSTED);
    expect(result.sittings).toHaveLength(0);
    expect(result.hostedSittings).toHaveLength(1);
    const [s] = result.hostedSittings;
    expect(s).toMatchObject({ hosted: true, stage: 'ONSITE', status: 'completed', interviewerIds: ['host-1'], scorecards: null });
    expect(result.unplaced).toBe(0);
    expect(result.ignoredEvents.has(lunch)).toBe(true);
    expect(classifyForFollowUps([lunch], candidates, NOW, { interviewSteps: HOSTED }).unplacedEvents).toHaveLength(0);
    // Counted as before without the flag.
    expect(classify([lunch], COUNTED).sittings.map(x => x.status)).toEqual(['completed']);
  });

  it('keeps a card filed on a hosted step with it: held, never a recorded sitting', () => {
    const lunch = booking({ kit: 'Candidate Lunch', start: at(9, 20, 12), interviewers: ['host-1'], step: 90, type: EventType.INTERVIEW_SCHEDULED });
    const note = card({ kit: 'Candidate Lunch', interviewer: 'host-1', filed: at(9, 20, 15), step: 90 });
    const result = classify([lunch, note], HOSTED);
    expect(result.sittings).toHaveLength(0);
    expect(result.hostedSittings).toHaveLength(1);
    expect(result.hostedSittings[0].status).toBe('held');
    expect([...(result.hostedSittings[0].scorecards?.values() ?? [])].map(c => c?.eventId)).toEqual([note.event_id]);
  });

  it('never turns a hosted step\'s card with no sitting into a recorded interview', () => {
    const note = card({ kit: 'Candidate Lunch', interviewer: 'host-1', filed: at(9, 20, 15), step: 90 });
    expect(classify([note], COUNTED).sittings.map(s => s.status)).toEqual(['recorded']);
    const hosted = classify([note], HOSTED);
    expect(hosted.sittings).toHaveLength(0);
    expect(hosted.hostedSittings).toHaveLength(0);
  });

  it('lets neither card answer the other\'s sitting: the onsite card stays on the onsite, the lunch card on the lunch', () => {
    // No Greenhouse step on any record, one interviewer on both panels.
    const onsite = booking({ kit: 'Onsite Panel', start: at(9, 20, 10), interviewers: ['pat'], step: null });
    const lunch = booking({ kit: 'Candidate Lunch', start: at(9, 20, 12), interviewers: ['pat'], step: null });
    const onsiteCard = card({ kit: 'Onsite Panel', interviewer: 'pat', filed: at(9, 20, 15), step: null });
    const events = [onsite, lunch, onsiteCard];
    // Without the flag, the latest sitting before the card (the lunch) takes it.
    const before = classify(events, COUNTED).sittings;
    expect(before.find(s => s.event === lunch)?.scorecards?.get('pat')?.eventId).toBe(onsiteCard.event_id);
    expect(before.find(s => s.event === onsite)?.scorecards?.get('pat')).toBeNull();

    const result = classify(events, HOSTED);
    expect(result.sittings.find(s => s.event === onsite)?.scorecards?.get('pat')?.eventId).toBe(onsiteCard.event_id);
    expect(result.hostedSittings[0].scorecards).toBeNull();

    const lunchCard = card({ kit: 'Candidate Lunch', interviewer: 'pat', filed: at(9, 20, 16), step: null });
    const both = classify([onsite, lunch, lunchCard], HOSTED);
    expect(both.sittings.find(s => s.event === onsite)?.scorecards?.get('pat')).toBeNull();
    expect(both.hostedSittings[0].scorecards?.get('pat')?.eventId).toBe(lunchCard.event_id);
  });

  it('does not let a hosted sitting swallow an interview\'s card: it stands as the interview it records', () => {
    const lunch = booking({ kit: 'Candidate Lunch', start: at(9, 20, 12), interviewers: ['pat'], step: null });
    const onsiteCard = card({ kit: 'Onsite Panel', interviewer: 'pat', filed: at(9, 20, 15), step: null });
    expect(classify([lunch, onsiteCard], COUNTED).sittings.filter(s => s.status === 'recorded')).toHaveLength(0);
    const result = classify([lunch, onsiteCard], HOSTED);
    expect(result.sittings.map(s => `${s.kit}:${s.status}`)).toEqual(['Onsite Panel:recorded']);
  });

  it('changes nothing with no mapping or no hosted step', () => {
    const events = [
      booking({ kit: 'Onsite Panel', start: at(9, 20, 10), interviewers: ['pat'], step: null }),
      booking({ kit: 'Candidate Lunch', start: at(9, 20, 12), interviewers: ['pat'], step: null }),
      card({ kit: 'Onsite Panel', interviewer: 'pat', filed: at(9, 20, 15), step: null }),
      card({ kit: 'Candidate Lunch', interviewer: 'pat', filed: at(9, 21, 9), step: 90 }),
    ];
    const none = classify(events);
    expect(classify(events, {})).toEqual(none);
    expect(none.hostedSittings).toEqual([]);
    const counted = classify(events, COUNTED);
    expect(counted.hostedSittings).toEqual([]);
    expect(counted.sittings.some(s => 'hosted' in s)).toBe(false);
  });
});

describe('what a hosted step records', () => {
  const steps = HOSTED;
  it('keeps a stage recorded by a hosted booking or a hosted card alone (a true 0, never unknown)', () => {
    const lunch = booking({ kit: 'Candidate Lunch', start: at(9, 20, 12), interviewers: ['host-1'] });
    expect(interviewStagesRecorded([lunch], { interviewSteps: steps }).ONSITE).toBe(true);
    const note = card({ kit: 'Candidate Lunch', interviewer: 'host-1', filed: at(9, 20, 15) });
    expect(interviewStagesRecorded([note], { interviewSteps: COUNTED }).ONSITE).toBe(true);
    // Marking the step hosted does not flip the stage from recorded to unknown.
    expect(interviewStagesRecorded([note], { interviewSteps: steps }).ONSITE).toBe(true);
    // A card records nothing while scorecard-only interviews are off, hosted or not.
    expect(interviewStagesRecorded([note], { interviewSteps: COUNTED, countScorecardOnly: false }).ONSITE).toBe(false);
    expect(interviewStagesRecorded([note], { interviewSteps: steps, countScorecardOnly: false }).ONSITE).toBe(false);
  });

  it('leaves onsites held unchanged by a lunch on its own day', () => {
    const filter: MetricFilters = {
      dateRange: { startDate: new Date(2026, 8, 13), endDate: new Date(2026, 8, 26, 23, 59) },
      useWeighted: false,
      normalizeByLoad: false,
    };
    const requisitions = [{ req_id: 'req-1', recruiter_id: 'rec-1', opened_at: new Date(2026, 6, 1), status: 'Open' }] as never;
    const people = [{ candidate_id: 'cand-1', req_id: 'req-1', disposition: 'Active', applied_at: new Date(2026, 8, 1), current_stage: 'ONSITE' }] as unknown as Candidate[];
    const onsite = booking({ kit: 'Onsite Panel', start: at(9, 15, 10), interviewers: ['pat'], step: 77 });
    const lunch = booking({ kit: 'Candidate Lunch', start: at(9, 17, 12), interviewers: ['host-1'], step: 90 });
    const held = (events: Event[], interviewSteps?: InterviewStepMap) => calculateWeeklyTrends(people, events, requisitions, filter, undefined, buildEventIndex(events), {
      interviewStages: interviewStagesRecorded(events, { interviewSteps }), now: NOW, interviewSteps,
    }).reduce((n, w) => n + (w.onsites ?? 0), 0);
    expect(held([onsite])).toBe(1);
    expect(held([onsite, lunch], COUNTED)).toBe(2);
    expect(held([onsite, lunch], steps)).toBe(1);
  });
});

describe('a hosted sitting on the calendar', () => {
  const lunch = booking({ kit: 'Candidate Lunch', start: at(9, 20, 12), interviewers: ['host-1'], step: 90 });
  const onsite = booking({ kit: 'Onsite Panel', start: at(9, 20, 10), interviewers: ['pat'], step: 77 });
  const later = booking({ kit: 'Candidate Lunch', candidate: 'cand-1', start: at(9, 25, 12), interviewers: ['host-1'], step: 90 });
  const build = (interviewSteps?: InterviewStepMap) => buildInterviewCalendar({
    requisitions: [{ req_id: 'req-1', req_title: 'Engineer' }] as never,
    candidates,
    events: [lunch, onsite, later],
    users: [],
    now: NOW,
    config: { interviewSteps },
  });

  it('is listed, flagged, with no card owed and no flag raised however long ago it was', () => {
    const data = build(HOSTED);
    const listed = data.interviews.filter(iv => iv.kit === 'Candidate Lunch');
    expect(listed).toHaveLength(2);
    expect(listed.every(iv => iv.hosted === true && iv.stage === 'ONSITE' && isHeldStatus(iv.status))).toBe(true);
    expect(listed[0].interviewers.map(p => p.scorecard)).toEqual([null]);
    expect(data.interviews.find(iv => iv.kit === 'Onsite Panel')?.hosted).toBeUndefined();
    const visit = groupVisits(listed.slice(0, 1))[0];
    expect(visitFlags(visit, NOW, data.config)).toEqual({ inexperienced: 0, declined: 0, awaitingReply: 0, overdueScorecards: 0, lapsed: 0, rescheduled: 0, noInterviewers: 0 });
  });

  it('is no experience: the host\'s earlier lunch does not count toward the later one', () => {
    const counted = build(COUNTED).interviews.find(iv => iv.eventId === later.event_id);
    expect(counted?.interviewers[0].windowCount).toBe(1);
    const hosted = build(HOSTED).interviews.find(iv => iv.eventId === later.event_id);
    expect(hosted?.interviewers[0].windowCount).toBe(0);
  });

  it('is unchanged with no hosted step', () => {
    expect(build(COUNTED).interviews.some(iv => 'hosted' in iv)).toBe(false);
  });
});
