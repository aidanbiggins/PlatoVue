/**
 * Interview steps (docs/interview-steps-2026-10-11.md): the resolver, the
 * fingerprint, and the classifier placing what the matching found by the
 * admin's mapping, with an empty mapping changing nothing.
 */
import { EventType, type Candidate, type Event } from '../../types';
import type { InterviewStepMap } from '../../types/config';
import { classifyInterviewSittings, finalInterviewsRecorded, interviewStagesRecorded, isIgnoredStepEvent } from '../interviewCalendarService';
import { classifyForFollowUps } from '../activityFollowUps';
import { productivityClassificationOf } from '../recruiterProductivityService';
import { interviewStepsFingerprint, normalizeKitName, sameInterviewSteps, sittingRuleOptionsOf, stepMilestoneOf } from '../interviewSteps';

const NOW = new Date(2026, 8, 28, 12);
const at = (month: number, day: number, hour: number) => new Date(2026, month - 1, day, hour);
const decided = '2026-10-11T00:00:00.000Z';

let seq = 0;
function booking(opts: { candidate?: string; stage?: string | null; kit: string; start: Date; interviewers?: string[]; step?: number; type?: EventType }): Event {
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
      gh_interview_id: opts.step ?? 77,
      interviewer_ids: opts.interviewers ?? ['gh-hm-1'],
      started_at: opts.start.toISOString(),
      ended_at: end.toISOString(),
      duration_min: 45,
    }),
  } as Event;
}

function card(opts: { candidate?: string; stage?: string | null; kit: string; interviewer: string; filed: Date; step?: number; interviewed?: Date }): Event {
  return {
    event_id: `card-${++seq}`,
    candidate_id: opts.candidate ?? 'cand-1',
    req_id: 'req-1',
    event_type: EventType.FEEDBACK_SUBMITTED,
    from_stage: null,
    to_stage: opts.stage === undefined ? 'HM_SCREEN' : opts.stage,
    actor_user_id: opts.interviewer,
    event_at: opts.filed,
    metadata_json: JSON.stringify({
      interviewer_id: opts.interviewer,
      gh_interview_id: opts.step ?? 88,
      interview_name: opts.kit,
      overall_recommendation: 'yes',
      ...(opts.interviewed ? { interviewed_at: opts.interviewed.toISOString() } : {}),
    }),
  } as Event;
}

const candidates = [{ candidate_id: 'cand-1', req_id: 'req-1', disposition: 'Active' }, { candidate_id: 'cand-2', req_id: 'req-1', disposition: 'Active' }] as unknown as Candidate[];
const byId = new Map(candidates.map(c => [c.candidate_id, c]));
const classify = (events: Event[], interviewSteps?: InterviewStepMap) =>
  classifyInterviewSittings(events, id => byId.get(id), NOW, undefined, { interviewSteps });
const stagesOf = (events: Event[], interviewSteps?: InterviewStepMap) =>
  classify(events, interviewSteps).sittings.map(s => `${s.kit}:${s.stage}:${s.status}`).sort();

describe('stepMilestoneOf', () => {
  const steps: InterviewStepMap = {
    'application review': { milestone: 'ignore', decidedAt: decided },
    'video interview': { milestone: 'ONSITE', decidedAt: decided },
    'panel debrief': { milestone: 'FINAL', like: 'video interview', decidedAt: decided },
    'second look': { milestone: 'SCREEN', like: 'panel debrief', decidedAt: decided },
    'loop a': { milestone: 'SCREEN', like: 'loop b', decidedAt: decided },
    'loop b': { milestone: 'HM_SCREEN', like: 'loop a', decidedAt: decided },
    'self': { milestone: 'FINAL', like: 'self', decidedAt: decided },
    'orphan': { milestone: 'FINAL', like: 'nobody', decidedAt: decided },
  };

  it('matches kit names trimmed and case-folded', () => {
    expect(normalizeKitName('  Video Interview ')).toBe('video interview');
    expect(stepMilestoneOf(' VIDEO interview', steps)).toBe('ONSITE');
    expect(normalizeKitName('   ')).toBeNull();
  });

  it('says nothing for a step with no answer, or with no mapping at all', () => {
    expect(stepMilestoneOf('Recruiter Screen', steps)).toBeNull();
    expect(stepMilestoneOf('Video Interview', undefined)).toBeNull();
    expect(stepMilestoneOf(null, steps)).toBeNull();
  });

  it('ignores a step mapped to ignore', () => {
    expect(stepMilestoneOf('Application Review', steps)).toBe('ignore');
  });

  it('follows "like" one hop to the target\'s own milestone', () => {
    expect(stepMilestoneOf('Panel Debrief', steps)).toBe('ONSITE');
    // The target is itself "like" another step: its stored milestone, no second hop.
    expect(stepMilestoneOf('Second Look', steps)).toBe('FINAL');
    expect(stepMilestoneOf('Loop A', steps)).toBe('HM_SCREEN');
  });

  it('says nothing for a step like itself; a step like one with no answer keeps the milestone saved with it', () => {
    expect(stepMilestoneOf('self', steps)).toBeNull();
    expect(stepMilestoneOf('orphan', steps)).toBe('FINAL');
  });

  it('fingerprints what moves a number and nothing else', () => {
    const a: InterviewStepMap = { 'video interview': { milestone: 'ONSITE', decidedAt: decided, label: 'Video Interview' } };
    const b: InterviewStepMap = { 'video interview': { milestone: 'ONSITE', decidedAt: '2026-10-12T00:00:00.000Z', decidedBy: 'someone' } };
    expect(interviewStepsFingerprint(undefined)).toBe('');
    expect(interviewStepsFingerprint({})).toBe('');
    expect(sameInterviewSteps(a, b)).toBe(true);
    expect(sameInterviewSteps(a, { 'video interview': { milestone: 'FINAL', decidedAt: decided } })).toBe(false);
    expect(sameInterviewSteps(undefined, {})).toBe(true);
  });

  it('builds the sitting rule options from config, an empty mapping as none', () => {
    expect(sittingRuleOptionsOf({})).toEqual({ countScorecardOnly: true, timezone: undefined, interviewSteps: undefined });
    expect(sittingRuleOptionsOf({ countScorecardOnlyInterviews: false, timezone: 'America/Los_Angeles', interviewSteps: {} }).interviewSteps).toBeUndefined();
    const kits = new Set(['x']);
    expect(sittingRuleOptionsOf({ interviewSteps: steps }, kits)).toEqual({ countScorecardOnly: true, timezone: undefined, interviewSteps: steps, bookedKits: kits });
  });
});

describe('classifyInterviewSittings with a step mapping', () => {
  const events = [
    booking({ kit: 'Video Interview', stage: 'HM_SCREEN', start: at(9, 20, 9), step: 1 }),
    card({ kit: 'Video Interview', stage: 'HM_SCREEN', interviewer: 'gh-hm-1', filed: at(9, 20, 11), step: 1 }),
    booking({ kit: 'Onsite Loop', stage: 'ONSITE', start: at(9, 21, 9), step: 2 }),
    // Never booked: a card is the only record of it.
    card({ kit: 'Application Review', stage: 'HM_SCREEN', interviewer: 'gh-hm-2', filed: at(9, 22, 10), step: 3, interviewed: at(9, 22, 12) }),
    // No stage Greenhouse can place: counts only once mapped.
    booking({ kit: 'Debrief', stage: null, start: at(9, 23, 9), step: 4 }),
    card({ kit: 'Take Home', stage: null, interviewer: 'gh-hm-1', filed: at(9, 24, 10), step: 5, candidate: 'cand-2' }),
  ];

  it('changes nothing when the mapping is empty or absent', () => {
    const none = classify(events);
    const empty = classify(events, {});
    expect(empty.unplaced).toBe(none.unplaced);
    expect(stagesOf(events, {})).toEqual(stagesOf(events));
    expect(interviewStagesRecorded(events, { interviewSteps: {} })).toEqual(interviewStagesRecorded(events));
    expect(stagesOf(events)).toEqual([
      'Application Review:HM_SCREEN:recorded',
      'Onsite Loop:ONSITE:completed',
      'Video Interview:HM_SCREEN:completed',
    ]);
    expect(none.unplaced).toBe(1);
  });

  it('counts a mapped step at its milestone, an ignored one nowhere, an unmapped one at Greenhouse\'s stage', () => {
    const steps: InterviewStepMap = {
      'video interview': { milestone: 'ONSITE', decidedAt: decided },
      'application review': { milestone: 'ignore', decidedAt: decided },
    };
    expect(stagesOf(events, steps)).toEqual([
      'Onsite Loop:ONSITE:completed',
      'Video Interview:ONSITE:completed',
    ]);
  });

  it('keeps a card with its ignored sitting rather than freeing it as a recorded interview', () => {
    const steps: InterviewStepMap = { 'video interview': { milestone: 'ignore', decidedAt: decided } };
    const out = classify(events, steps).sittings;
    expect(out.some(s => s.kit === 'Video Interview')).toBe(false);
    expect(out.filter(s => s.status === 'recorded').map(s => s.kit)).toEqual(['Application Review']);
  });

  it('places a record or card with no stage once its step is mapped', () => {
    const steps: InterviewStepMap = {
      debrief: { milestone: 'FINAL', decidedAt: decided },
      'take home': { milestone: 'ONSITE', decidedAt: decided },
    };
    const result = classify(events, steps);
    expect(result.unplaced).toBe(0);
    expect(stagesOf(events, steps)).toEqual(expect.arrayContaining(['Debrief:FINAL:completed', 'Take Home:ONSITE:recorded']));
    expect(finalInterviewsRecorded(events)).toBe(false);
    expect(finalInterviewsRecorded(events, { interviewSteps: steps })).toBe(true);
  });

  it('keeps an ignored step\'s held booking as a stage entry', () => {
    const slot = booking({ kit: 'Panel', stage: 'ONSITE', start: at(9, 25, 9), step: 9, type: EventType.INTERVIEW_SCHEDULED });
    const rows = [slot, card({ kit: 'Panel', stage: 'ONSITE', interviewer: 'gh-hm-1', filed: at(9, 25, 11), step: 9 })];
    const steps: InterviewStepMap = { panel: { milestone: 'ignore', decidedAt: decided } };
    const result = classify(rows, steps);
    expect(result.sittings).toHaveLength(0);
    expect([...result.heldBookings]).toEqual([slot]);
    expect([...classify(rows).heldBookings]).toEqual([slot]);
  });

  it('never lists an ignored step\'s records as unplaced', () => {
    const steps: InterviewStepMap = { 'onsite loop': { milestone: 'ignore', decidedAt: decided } };
    const onsite = events.find(e => e.metadata_json?.includes('Onsite Loop'))!;
    const debrief = events.find(e => e.metadata_json?.includes('Debrief'))!;
    const followUps = classifyForFollowUps(events, candidates, NOW, { interviewSteps: steps });
    expect(followUps.unplacedEvents).not.toContain(onsite);
    // A record with no stage and no answer is still unplaced.
    expect(followUps.unplacedEvents).toContain(debrief);
    const productivity = productivityClassificationOf([...events], candidates, NOW, { interviewSteps: steps });
    expect(productivity.unplacedEvents).not.toContain(onsite);
    expect(productivity.sittings.some(s => s.event === onsite)).toBe(false);
  });

  it('moves the stages the data records interviews at', () => {
    const steps: InterviewStepMap = {
      'video interview': { milestone: 'ONSITE', decidedAt: decided },
      'application review': { milestone: 'ignore', decidedAt: decided },
    };
    expect(interviewStagesRecorded(events)).toEqual({ SCREEN: false, HM_SCREEN: true, ONSITE: true });
    // Video Interview's HM_SCREEN records now count at onsite; the Application Review card is ignored.
    expect(interviewStagesRecorded(events, { interviewSteps: steps }).HM_SCREEN).toBe(false);
  });
});

describe('isIgnoredStepEvent', () => {
  const ignoreLunch = (): InterviewStepMap => ({ 'candidate lunch': { milestone: 'ignore', decidedAt: decided } });
  const lunch = booking({ kit: 'Candidate Lunch', start: at(9, 1, 12) });

  it('is true for a booking and a scorecard of an ignored step', () => {
    const steps = ignoreLunch();
    expect(isIgnoredStepEvent(lunch, steps)).toBe(true);
    expect(isIgnoredStepEvent(card({ kit: 'Candidate Lunch', interviewer: 'gh-hm-1', filed: at(9, 1, 15) }), steps)).toBe(true);
    expect(isIgnoredStepEvent(booking({ kit: 'Candidate Lunch', start: at(9, 1, 12), type: EventType.INTERVIEW_SCHEDULED }), steps)).toBe(true);
  });

  it('is false for an unmapped step, with no mapping, or with nothing ignored', () => {
    expect(isIgnoredStepEvent(booking({ kit: 'Onsite Loop', start: at(9, 1, 12) }), ignoreLunch())).toBe(false);
    expect(isIgnoredStepEvent(lunch, undefined)).toBe(false);
    expect(isIgnoredStepEvent(lunch, {})).toBe(false);
    expect(isIgnoredStepEvent(lunch, { 'candidate lunch': { milestone: 'SCREEN', decidedAt: decided } })).toBe(false);
    expect(isIgnoredStepEvent({ ...lunch, metadata_json: null } as unknown as Event, ignoreLunch())).toBe(false);
  });

  it('follows a step answered like an ignored step', () => {
    const steps: InterviewStepMap = {
      'candidate lunch': { milestone: 'ignore', decidedAt: decided },
      // Its own stored milestone is a screen: only following the "like" makes it ignored.
      tour: { milestone: 'SCREEN', like: 'candidate lunch', decidedAt: decided },
    };
    expect(isIgnoredStepEvent(booking({ kit: 'Tour', start: at(9, 1, 12) }), steps)).toBe(true);
  });

  it('matches kit names with case and outer spaces ignored', () => {
    expect(isIgnoredStepEvent(booking({ kit: '  CANDIDATE lunch ', start: at(9, 1, 12) }), ignoreLunch())).toBe(true);
  });

  it('reads escaped characters in the interview name', () => {
    const quoted = booking({ kit: 'The "Walk-Out"', start: at(9, 1, 12) });
    expect(quoted.metadata_json).toContain('\\"');
    expect(isIgnoredStepEvent(quoted, { 'the "walk-out"': { milestone: 'ignore', decidedAt: decided } })).toBe(true);
    const greet: InterviewStepMap = { 'candidate meet & greet': { milestone: 'ignore', decidedAt: decided } };
    expect(isIgnoredStepEvent({ ...lunch, metadata_json: '{"interview_name":"Candidate Meet \\u0026 Greet"}' }, greet)).toBe(true);
    expect(isIgnoredStepEvent({ ...lunch, metadata_json: '{"interview_name":"Candidate Meet \\u00zz Greet"}' }, greet)).toBe(false);
  });
});
