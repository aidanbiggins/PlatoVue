// eventGeneration — allowSynthesis flag
//
// Default (allowSynthesis false): a candidate gets only the events its
// source dates support. Terminal events (HIRED) use their own real dates
// even when there is no application date; a lone current-stage date yields
// one STAGE_CHANGE and no invented intermediate stages.
//
// allowSynthesis true (demo data only): intermediate stages, interview and
// feedback times, and offer dates are invented from the anchor date.

import { generateEventsFromCandidates } from '../eventGeneration';
import {
  Candidate,
  EventType,
  CanonicalStage,
  CandidateDisposition,
  CandidateSource,
} from '../../types/entities';

function createCandidate(overrides: Partial<Candidate> = {}): Candidate {
  return {
    candidate_id: 'CAN-001',
    name: 'Jane Doe',
    req_id: 'REQ-001',
    source: CandidateSource.Inbound,
    applied_at: null,
    first_contacted_at: null,
    current_stage: CanonicalStage.SCREEN,
    current_stage_entered_at: null,
    disposition: CandidateDisposition.Active,
    hired_at: null,
    offer_extended_at: null,
    offer_accepted_at: null,
    ...overrides,
  };
}

/** Hired, with a hire date but no application date and no stage date. */
const hiredNoApplied = () =>
  createCandidate({
    candidate_id: 'CAN-HIRED',
    current_stage: CanonicalStage.HIRED,
    disposition: CandidateDisposition.Hired,
    hired_at: new Date('2024-03-15'),
  });

/** Active at ONSITE with only the stage-entered date. */
const onsiteOnly = () =>
  createCandidate({
    candidate_id: 'CAN-ONSITE',
    current_stage: CanonicalStage.ONSITE,
    current_stage_entered_at: new Date('2024-02-10'),
  });

describe('generateEventsFromCandidates — allowSynthesis false (default)', () => {
  test('hired candidate with no applied_at still yields the HIRED event and nothing else', async () => {
    const result = await generateEventsFromCandidates([hiredNoApplied()]);

    expect(result.events).toHaveLength(1);
    const [hired] = result.events;
    expect(hired.event_type).toBe(EventType.STAGE_CHANGE);
    expect(hired.to_stage).toBe(CanonicalStage.HIRED);
    expect(hired.from_stage).toBe(CanonicalStage.OFFER);
    expect(hired.event_at).toEqual(new Date('2024-03-15'));
    expect(hired.candidate_id).toBe('CAN-HIRED');

    expect(result.stats.hiredEvents).toBe(1);
    expect(result.stats.appliedEvents).toBe(0);
    expect(result.stats.offerEvents).toBe(0);
    expect(result.stats.skippedCandidates).toBe(0);
  });

  test('hired candidate does not get inferred OFFER_EXTENDED / OFFER_ACCEPTED', async () => {
    const result = await generateEventsFromCandidates([hiredNoApplied()]);
    const types = result.events.map((e) => e.event_type);
    expect(types).not.toContain(EventType.OFFER_EXTENDED);
    expect(types).not.toContain(EventType.OFFER_ACCEPTED);
  });

  test('candidate with only current_stage_entered_at at ONSITE yields exactly one STAGE_CHANGE to ONSITE', async () => {
    const result = await generateEventsFromCandidates([onsiteOnly()]);

    expect(result.events).toHaveLength(1);
    const [entry] = result.events;
    expect(entry.event_type).toBe(EventType.STAGE_CHANGE);
    expect(entry.to_stage).toBe(CanonicalStage.ONSITE);
    expect(entry.from_stage).toBeNull();
    expect(entry.event_at).toEqual(new Date('2024-02-10'));

    expect(result.stats.stageChangeEvents).toBe(1);
    expect(result.stats.interviewCompletedEvents).toBe(0);
    expect(result.stats.feedbackSubmittedEvents).toBe(0);
    expect(result.stats.skippedCandidates).toBe(0);
  });

  test('no intermediate stages (APPLIED / SCREEN / HM_SCREEN) are invented', async () => {
    const result = await generateEventsFromCandidates([onsiteOnly()]);
    const stages = result.events.map((e) => e.to_stage);
    expect(stages).not.toContain(CanonicalStage.APPLIED);
    expect(stages).not.toContain(CanonicalStage.SCREEN);
    expect(stages).not.toContain(CanonicalStage.HM_SCREEN);
  });

  test('explicit `{ allowSynthesis: false }` behaves the same as the default', async () => {
    const a = await generateEventsFromCandidates([hiredNoApplied(), onsiteOnly()]);
    const b = await generateEventsFromCandidates([hiredNoApplied(), onsiteOnly()], undefined, undefined, { allowSynthesis: false });
    expect(b.events.map((e) => [e.event_type, e.to_stage, e.event_at.getTime()]))
      .toEqual(a.events.map((e) => [e.event_type, e.to_stage, e.event_at.getTime()]));
  });

  test('with applied_at and a later current stage, only those two stage entries are recorded', async () => {
    const c = createCandidate({
      candidate_id: 'CAN-TWO',
      applied_at: new Date('2024-01-01'),
      current_stage: CanonicalStage.ONSITE,
      current_stage_entered_at: new Date('2024-02-01'),
    });
    const result = await generateEventsFromCandidates([c]);
    const stageChanges = result.events.filter((e) => e.event_type === EventType.STAGE_CHANGE);
    expect(stageChanges.map((e) => e.to_stage)).toEqual([CanonicalStage.APPLIED, CanonicalStage.ONSITE]);
    expect(stageChanges[1].from_stage).toBe(CanonicalStage.APPLIED);
  });
});

describe('generateEventsFromCandidates — allowSynthesis true', () => {
  test('ONSITE-only candidate gets synthesized intermediate stages', async () => {
    const result = await generateEventsFromCandidates([onsiteOnly()], undefined, undefined, { allowSynthesis: true });

    const stageChanges = result.events.filter((e) => e.event_type === EventType.STAGE_CHANGE);
    expect(stageChanges.map((e) => e.to_stage)).toEqual([
      CanonicalStage.APPLIED,
      CanonicalStage.SCREEN,
      CanonicalStage.HM_SCREEN,
      CanonicalStage.ONSITE,
    ]);
    // Synthesized interview activity appears for the interview stages that end
    expect(result.stats.interviewCompletedEvents).toBeGreaterThan(0);
    expect(result.events.length).toBeGreaterThan(4);
  });

  test('synthesized timeline is anchored on the only real date', async () => {
    const result = await generateEventsFromCandidates([onsiteOnly()], undefined, undefined, { allowSynthesis: true });
    const first = result.events
      .filter((e) => e.event_type === EventType.STAGE_CHANGE)
      .sort((a, b) => a.event_at.getTime() - b.event_at.getTime())[0];
    expect(first.to_stage).toBe(CanonicalStage.APPLIED);
    expect(first.event_at).toEqual(new Date('2024-02-10'));
  });

  test('hired candidate with a stage date gets synthesized stages plus inferred offer events', async () => {
    const c = createCandidate({
      candidate_id: 'CAN-HIRED-ANCHOR',
      current_stage: CanonicalStage.HIRED,
      disposition: CandidateDisposition.Hired,
      hired_at: new Date('2024-03-15'),
      current_stage_entered_at: new Date('2024-03-15'),
    });
    const result = await generateEventsFromCandidates([c], undefined, undefined, { allowSynthesis: true });

    const types = result.events.map((e) => e.event_type);
    expect(types).toContain(EventType.OFFER_EXTENDED);
    expect(types).toContain(EventType.OFFER_ACCEPTED);

    const stages = result.events.filter((e) => e.event_type === EventType.STAGE_CHANGE).map((e) => e.to_stage);
    expect(stages).toContain(CanonicalStage.APPLIED);
    expect(stages).toContain(CanonicalStage.SCREEN);
    expect(stages).toContain(CanonicalStage.OFFER);
    expect(stages).toContain(CanonicalStage.HIRED);

    // Inferred offer dates sit before the hire date
    const offer = result.events.find((e) => e.event_type === EventType.OFFER_EXTENDED)!;
    const accepted = result.events.find((e) => e.event_type === EventType.OFFER_ACCEPTED)!;
    expect(offer.event_at.getTime()).toBeLessThan(c.hired_at!.getTime());
    expect(accepted.event_at.getTime()).toBeLessThan(c.hired_at!.getTime());
    expect(result.stats.offerEvents).toBe(1);
    expect(result.stats.hiredEvents).toBe(1);
  });

  test('hired candidate with no anchor date (no applied_at, no stage date) is skipped rather than fabricated', async () => {
    // Actual behavior: synthesis needs applied_at or current_stage_entered_at
    // as an anchor. hired_at alone is not used as an anchor, so the candidate
    // is skipped entirely under synthesis (it still yields a HIRED event on
    // the default path, tested above).
    const result = await generateEventsFromCandidates([hiredNoApplied()], undefined, undefined, { allowSynthesis: true });
    expect(result.events).toHaveLength(0);
    expect(result.stats.skippedCandidates).toBe(1);
  });
});
