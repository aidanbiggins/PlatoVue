/**
 * The interview steps an org's data holds and which need an admin's answer
 * (docs/interview-steps-2026-10-11.md, S2), and the one choice per step the
 * Settings page and the in-app question both save.
 */
import { EventType, type Event } from '../../types';
import type { InterviewStepMap } from '../../types/config';
import { interviewStepInventory, stepsNeedingAnswer } from '../interviewStepInventory';
import { choiceOf, choiceOptions, decisionOf } from '../../components/v2/interview-steps/stepChoice';

let seq = 0;
function ev(type: EventType, kit: string, opts: { stage?: string | null; at?: Date; candidate?: string } = {}): Event {
  return {
    event_id: `e-${++seq}`,
    candidate_id: opts.candidate ?? `cand-${seq}`,
    req_id: 'req-1',
    event_type: type,
    from_stage: null,
    to_stage: opts.stage === undefined ? 'HM_SCREEN' : opts.stage,
    actor_user_id: null,
    event_at: opts.at ?? new Date(2026, 8, 1),
    metadata_json: JSON.stringify({ interview_name: kit }),
  } as Event;
}

const events: Event[] = [
  // Booked and carded: clean.
  ev(EventType.INTERVIEW_COMPLETED, 'Hiring Manager Screen'),
  ev(EventType.FEEDBACK_SUBMITTED, 'Hiring Manager Screen'),
  // Never booked: needs an answer.
  ev(EventType.FEEDBACK_SUBMITTED, 'Application Review', { at: new Date(2026, 8, 3), candidate: 'c-a' }),
  ev(EventType.FEEDBACK_SUBMITTED, 'application review ', { at: new Date(2026, 8, 5), candidate: 'c-a' }),
  ev(EventType.FEEDBACK_SUBMITTED, 'Application Review', { candidate: 'c-b' }),
  // Booked, but most cards with no stage: needs an answer.
  ev(EventType.INTERVIEW_COMPLETED, 'Video Interview', { stage: 'ONSITE' }),
  ev(EventType.FEEDBACK_SUBMITTED, 'Video Interview', { stage: null }),
  // Booked, one stray card with no stage of three: no question.
  ev(EventType.INTERVIEW_COMPLETED, 'Panel', { stage: 'ONSITE' }),
  ev(EventType.FEEDBACK_SUBMITTED, 'Panel', { stage: null }),
  ev(EventType.FEEDBACK_SUBMITTED, 'Panel', { stage: 'ONSITE' }),
  ev(EventType.FEEDBACK_SUBMITTED, 'Panel', { stage: 'ONSITE' }),
  // Recruiter screen recorded as SCREEN_COMPLETED with no stage: Greenhouse's stage is SCREEN.
  ev(EventType.SCREEN_COMPLETED, 'Recruiter Phone Screen', { stage: null }),
];

describe('interviewStepInventory', () => {
  it('lists each step once by its key, with its counts and Greenhouse stage', () => {
    const rows = interviewStepInventory(events, undefined);
    const review = rows.find(r => r.kit === 'application review');
    expect(review).toMatchObject({ label: 'Application Review', cards: 3, bookings: 0, greenhouseStage: 'HM_SCREEN', countsAt: 'HM_SCREEN', needsAnswer: true });
    expect(review?.lastSeen).toEqual(new Date(2026, 8, 5));
    expect([...review!.cardCandidates.keys()].sort()).toEqual(['c-a', 'c-b']);
    expect(rows.find(r => r.kit === 'recruiter phone screen')).toMatchObject({ greenhouseStage: 'SCREEN', needsAnswer: false });
    expect(rows.map(r => r.kit).slice(0, 2)).toEqual(['panel', 'application review']);
  });

  it('asks about steps never booked or with most cards unplaced, never about answered ones', () => {
    expect(stepsNeedingAnswer(events, undefined).map(r => r.kit).sort()).toEqual(['application review', 'video interview']);
    const steps: InterviewStepMap = { 'application review': { milestone: 'ignore', decidedAt: '2026-10-11T00:00:00Z' } };
    expect(stepsNeedingAnswer(events, steps).map(r => r.kit)).toEqual(['video interview']);
    expect(interviewStepInventory(events, steps).find(r => r.kit === 'application review')?.countsAt).toBe('ignore');
  });

  it('keeps a mapped step listed after its records leave the data', () => {
    const steps: InterviewStepMap = { 'old loop': { milestone: 'FINAL', label: 'Old Loop', decidedAt: '2026-10-11T00:00:00Z' } };
    expect(interviewStepInventory(events, steps).find(r => r.kit === 'old loop')).toMatchObject({ label: 'Old Loop', cards: 0, countsAt: 'FINAL', needsAnswer: false });
  });
});

describe('step choice', () => {
  const rows = interviewStepInventory(events, undefined);
  const review = rows.find(r => r.kit === 'application review')!;
  const now = new Date('2026-10-11T12:00:00Z');

  it('saves the owner\'s three choices and clears back to Greenhouse\'s stage', () => {
    expect(decisionOf('m:ONSITE', review, rows, 'u1', now)).toEqual({ milestone: 'ONSITE', label: 'Application Review', decidedAt: now.toISOString(), decidedBy: 'u1' });
    expect(decisionOf('ignore', review, rows, undefined, now)).toEqual({ milestone: 'ignore', label: 'Application Review', decidedAt: now.toISOString() });
    // Like another step: keeps where that step counts now.
    expect(decisionOf('like:recruiter phone screen', review, rows, 'u1', now)).toMatchObject({ milestone: 'SCREEN', like: 'recruiter phone screen' });
    expect(decisionOf('gh', review, rows, 'u1', now)).toBeNull();
  });

  it('reads a saved answer back as its choice', () => {
    expect(choiceOf(null)).toBe('gh');
    expect(choiceOf({ milestone: 'FINAL', decidedAt: '' })).toBe('m:FINAL');
    expect(choiceOf({ milestone: 'ignore', decidedAt: '' })).toBe('ignore');
    expect(choiceOf({ milestone: 'SCREEN', like: 'x', decidedAt: '' })).toBe('like:x');
  });

  it('offers milestones, other steps and ignore; Greenhouse\'s stage only in Settings', () => {
    const asked = choiceOptions(review, rows, { greenhouse: false }).map(o => o.value);
    expect(asked).toEqual(['m:SCREEN', 'm:HM_SCREEN', 'm:ONSITE', 'm:FINAL', 'like:panel', 'like:hiring manager screen', 'like:video interview', 'like:recruiter phone screen', 'ignore']);
    expect(choiceOptions(review, rows, { greenhouse: true })[0]).toMatchObject({ value: 'gh', label: 'Greenhouse: HM screen' });
    expect(asked).not.toContain('like:application review');
  });
});
