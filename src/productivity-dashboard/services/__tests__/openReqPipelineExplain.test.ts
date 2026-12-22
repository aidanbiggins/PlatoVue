import { buildOpenReqPipelineEvidence, peopleForGreen, pipelineStageSignal, type StageEvidence } from '../openReqPipelineEvidence';
import { estimateCohortLabel, gapExplanation, stageVolumeSentence, staleExplanation, transitionExplanation, upcomingInterviewExplanation } from '../openReqPipelineExplain';
import { buildOpenReqInventory } from '../openReqStatusService';
import { evidenceLookup } from '../evidenceRows';
import { pipelineNotAssessed } from '../openReqPipelineHealth';
import { buildSharedPipelineView } from '../sharedPipelineView';
import { DEFAULT_CONFIG } from '../../types/config';
import { openReqParityFixture, PARITY_CUTOFF } from './fixtures/openReqParityFixture';
import { CandidateDisposition, CanonicalStage, EventType, RequisitionStatus } from '../../types/entities';
import type { Candidate, Event, Requisition, User } from '../../types/entities';

const cutoff = new Date('2026-09-12T12:00:00Z');
const req = { req_id: 'role', req_title: 'Engineer', status: RequisitionStatus.Open, function: 'Engineering' } as Requisition;
const users = [{ user_id: 'u1', name: 'Ana Lee' }, { user_id: 'u2', name: 'J. Taylor' }, { user_id: 'u3', name: 'Sam Roe' }] as User[];
const candidate = (id: string, overrides: Partial<Candidate> = {}): Candidate => ({ candidate_id: id, req_id: req.req_id, disposition: CandidateDisposition.Active, current_stage: CanonicalStage.SCREEN, current_stage_entered_at: new Date('2026-09-01'), applied_at: new Date('2026-08-25'), ...overrides } as Candidate);
const event = (id: string, overrides: Partial<Event> = {}): Event => ({ event_id: id, candidate_id: 'one', req_id: req.req_id, event_type: EventType.STAGE_CHANGE, from_stage: 'APPLIED', to_stage: 'SCREEN', event_at: new Date('2026-09-01'), metadata_json: null, ...overrides } as Event);
function build(candidates: Candidate[], events: Event[] = [], reqs = [req]) {
  const row = buildOpenReqInventory(reqs, candidates, events, DEFAULT_CONFIG, cutoff).find(item => item.req.req_id === req.req_id)!;
  return buildOpenReqPipelineEvidence(reqs, candidates, events, DEFAULT_CONFIG, cutoff)(row);
}
const lookup = evidenceLookup([req], users);
const counts = (sections: { label: string; rows: unknown[] }[]) => sections.map(section => [section.label, section.rows.length]);

describe('staleExplanation', () => {
  // Thirty completed recruiter-screen stays of two days each: the usual time is 2 days.
  const history = Array.from({ length: 30 }, (_, index) => [
    event(`in-${index}`, { candidate_id: `historic-${index}`, event_at: new Date('2026-08-01') }),
    event(`out-${index}`, { candidate_id: `historic-${index}`, from_stage: 'SCREEN', to_stage: 'HM_SCREEN', event_at: new Date('2026-08-03') }),
  ]).flat();

  it('says each stale application\'s age, the usual time, its cohort and the line it crossed', () => {
    const booked = event('booked-slot', { candidate_id: 'booked', event_type: EventType.INTERVIEW_SCHEDULED, event_at: new Date('2026-09-15') });
    // Entered at noon UTC: Sep 1 on every clock from UTC-11 to UTC+11, so the age is 11 calendar days anywhere.
    const entered = new Date('2026-09-01T12:00:00Z');
    const evidence = build([candidate('waiting', { current_stage_entered_at: entered }), candidate('booked', { current_stage_entered_at: entered }), candidate('gh-app-9', { current_stage_entered_at: null })], [...history, booked]);
    const stage = evidence.stages[1];
    expect(evidence.staleRatio).toBe(1.5);
    expect(stage.stale.map(journey => journey.candidate.candidate_id)).toEqual(['waiting']);
    const explained = staleExplanation(stage, evidence, lookup, 'Engineer');
    expect(explained.title).toBe('Recruiter screen · 1 stale');
    expect(counts(explained.sections)).toEqual([['Stale', 1], ['Past the line, interview booked', 1], ['Cannot be judged: entry date not verified', 1]]);
    const [row] = explained.sections[0].rows;
    expect(row.reason).toBe('In Recruiter screen 11 days; usual 2 days (Engineering, 30 completed stays); flagged past 1.5× = 3 days');
    expect(row.measure).toEqual({ value: 11, text: '11 days' });
    expect(row.at?.toISOString()).toBe(entered.toISOString());
    expect(explained.sections[1].rows[0].reason).toMatch(/; not flagged: interview booked Sep 1[45]$/);
    expect(explained.description).toBe('1 of 3 applications in Recruiter screen for Engineer has waited longer than 1.5× the usual time for their recorded stage, with no future interview booked. 1 more is past that line but has an interview booked, so it is not flagged. 1 of 3 current applications cannot be judged: 1 without a verified stage-entry date.');
  });

  it('lists the applications with no usual time to compare with', () => {
    const evidence = build([candidate('waiting')]);
    const explained = staleExplanation(evidence.stages[1], evidence, lookup);
    expect(counts(explained.sections)).toEqual([['Stale', 0], ['Cannot be judged: no usual time', 1]]);
    expect(explained.description).toContain('1 without a usual time to compare with');
  });
});

describe('transitionExplanation', () => {
  it('splits the resolved applications into reached, moved past and exited, and leaves the waiting out', () => {
    const people = [
      candidate('waiting'),
      candidate('passed', { current_stage: 'HM_SCREEN', stage_timestamps: { hm_screen_at: new Date('2026-09-05T12:00:00Z') } }),
      candidate('skipped', { current_stage: 'OFFER', offer_extended_at: new Date('2026-09-10T12:00:00Z') }),
      candidate('rejected', { disposition: CandidateDisposition.Rejected, rejected_at: new Date('2026-09-09T12:00:00Z'), rejection_reason: 'Not a fit' }),
    ];
    const events = people.map(person => event(`screen-${person.candidate_id}`, { candidate_id: person.candidate_id }));
    const stage = build(people, events).stages[1];
    // A skipped HM screen counts as reached (owner decision 2026-10-05).
    expect(stage.transition).toMatchObject({ observed: 2, resolved: 3, destination: 'HM screen' });
    const explained = transitionExplanation(stage, lookup, req, 'Engineer')!;
    expect(explained.title).toBe('Recruiter screen → HM screen · 67%');
    expect(counts(explained.sections)).toEqual([
      ['Reached HM screen', 1], ['Moved past HM screen (counted as reached)', 1], ['Exited before HM screen', 1],
      ['Still in Recruiter screen, not counted', 1], ['Chance of reaching HM screen', 1],
    ]);
    // The three counted sections add up to the denominator; the first two are the numerator.
    expect(explained.sections.slice(0, 3).reduce((sum, section) => sum + section.rows.length, 0)).toBe(stage.transition!.resolved);
    expect(explained.sections[0].rows[0].reason).toBe('Reached HM screen Sep 5');
    expect(explained.sections[1].rows[0].reason).toBe('Went on to Offer Sep 10 with no recorded HM screen visit');
    expect(explained.sections[2].rows[0].reason).toBe('Rejected Sep 9 (Not a fit)');
    expect(explained.sections[0].rows.length + explained.sections[1].rows.length).toBe(stage.transition!.observed);
    expect(explained.lines[0]).toBe('2 of 3 resolved applications that entered Recruiter screen reached HM screen or a later stage = 67%. This role\'s own history.');
    expect(explained.lines[1]).toBe('Moving past HM screen with no recorded visit there counts as reaching it: 1 did. 1 application exited first.');
    expect(explained.lines).toContain('Not counted: 1 application still in Recruiter screen with no outcome yet.');
    expect(explained.lines).toContain('Green: 67% is at or above the 50% target (pipeline benchmarks in Settings).');
    expect(explained.lines).toContain('No ≈ figure: 0 of 1 person here could be matched to enough history.');
  });

  it('names the target and the colour it earned', () => {
    const people = [candidate('passed', { current_stage: 'HM_SCREEN', stage_timestamps: { hm_screen_at: new Date('2026-09-05T12:00:00Z') } }), candidate('rejected', { disposition: CandidateDisposition.Rejected, rejected_at: new Date('2026-09-09') })];
    const stage = build(people, people.map(person => event(`screen-${person.candidate_id}`, { candidate_id: person.candidate_id }))).stages[1];
    stage.transition!.benchmark = { target: 0.6, minimum: 0.4 };
    expect(transitionExplanation(stage, lookup, req)!.lines).toContain('Amber: 50% is below the 60% target, at or above the 40% minimum (pipeline benchmarks in Settings).');
    stage.transition!.benchmark = { target: 0.5, minimum: 0.4 };
    expect(transitionExplanation(stage, lookup, req)!.lines).toContain('Green: 50% is at or above the 50% target (pipeline benchmarks in Settings).');
    stage.transition!.benchmark = { target: 0.8, minimum: 0.6 };
    expect(transitionExplanation(stage, lookup, req)!.lines).toContain('Red: 50% is below the 60% minimum (pipeline benchmarks in Settings).');
    stage.transition!.benchmark = null;
    expect(transitionExplanation(stage, lookup, req)!.lines).toContain('Not coloured: no pass-through target applies to this step.');
  });

  it('says an Exp rate is the average of the people here, each from other roles\' history', () => {
    const historical = { ...req, req_id: 'history', status: RequisitionStatus.Closed };
    const past = Array.from({ length: 30 }, (_, index) => candidate(`past-${index}`, { req_id: 'history', current_stage: 'REJECTED', disposition: CandidateDisposition.Rejected, rejected_at: new Date('2026-09-09') }));
    const events = past.map((person, index) => event(`past-event-${index}`, { candidate_id: person.candidate_id, req_id: 'history' }));
    const stage = build([candidate('new'), ...past], events, [req, historical]).stages[1];
    expect(stage.transition?.resolved).toBe(0);
    const explained = transitionExplanation(stage, lookup, req)!;
    expect(explained.title).toBe('Recruiter screen → HM screen · 3% expected');
    expect(explained.lines[0]).toBe('Exp: no application on this role has resolved from Recruiter screen yet, so 3% is an estimate from other roles\' history: the average of the 1 person in Recruiter screen now, each with their own historical chance of reaching HM screen (≈0.03 ÷ 1).');
    expect(explained.lines[1]).toBe('Their history: 1 from other roles with the same function (Engineering). Each chance is (passed + 1) ÷ (completed + 2) over at least 30 completed applications, this role excluded.');
    expect(explained.lines).toContain('Not coloured: an estimate is never graded against a target.');
    const chances = explained.sections.find(section => section.label === 'Chance of reaching HM screen')!;
    expect(chances.rows[0].measure).toEqual({ value: 1 / 32, text: '3%' });
    expect(chances.rows[0].reason).toBe('Other roles with the same function (Engineering), 0 of 30 completed applications');
  });
});

describe('the explanations add up to the marks they explain, on a realistic fixture', () => {
  it('splits every pass-through denominator exactly, and lists exactly the stale and upcoming counts', () => {
    const fixture = openReqParityFixture();
    const inventory = buildOpenReqInventory(fixture.requisitions, fixture.candidates, fixture.events, fixture.config, PARITY_CUTOFF);
    const evidenceFor = buildOpenReqPipelineEvidence(fixture.requisitions, fixture.candidates, fixture.events, fixture.config, PARITY_CUTOFF);
    const fixtureLookup = evidenceLookup(fixture.requisitions, fixture.users);
    let checked = 0;
    for (const row of inventory) {
      const evidence = evidenceFor(row);
      for (const stage of evidence.stages) {
        if (stage.transition) {
          const explained = transitionExplanation(stage, fixtureLookup, row.req)!;
          const size = (key: string) => explained.sections.find(section => section.key === key)?.rows.length ?? 0;
          expect(size('reached')).toBe(stage.transition.observed);
          expect(size('reached') + size('skipped') + size('exited')).toBe(stage.transition.resolved);
          if (stage.transition.resolved) checked++;
        }
        if (stage.stale.length) expect(staleExplanation(stage, evidence, fixtureLookup).sections[0].rows).toHaveLength(stage.stale.length);
        if (stage.scheduled) expect(upcomingInterviewExplanation(stage, fixtureLookup, fixture.events, PARITY_CUTOFF).sections[0].rows).toHaveLength(stage.scheduled);
      }
    }
    expect(checked).toBeGreaterThan(20);
  });
});

describe('upcomingInterviewExplanation', () => {
  it('lists exactly the counted applications with the booked slot and the earlier interviews\' scorecards', () => {
    const slot = { started_at: '2026-09-15T16:00:00Z', ended_at: '2026-09-15T16:45:00Z' };
    const events = [
      event('booked-slot', { candidate_id: 'booked', event_type: EventType.INTERVIEW_SCHEDULED, to_stage: 'HM_SCREEN', event_at: new Date('2026-09-15T16:00:00Z'), metadata_json: JSON.stringify({ interview_name: 'Hiring manager chat', interviewer_ids: ['u1'], ...slot }) }),
      event('screened', { candidate_id: 'booked', event_type: EventType.SCREEN_COMPLETED, to_stage: 'SCREEN', event_at: new Date('2026-09-03T15:00:00Z'), metadata_json: JSON.stringify({ interview_name: 'Recruiter screen', interviewer_ids: ['u2'] }) }),
      event('card', { candidate_id: 'booked', event_type: EventType.FEEDBACK_SUBMITTED, to_stage: 'SCREEN', event_at: new Date('2026-09-03T17:00:00Z'), metadata_json: JSON.stringify({ interviewer_id: 'u2', overall_recommendation: 'yes' }) }),
      event('tech', { candidate_id: 'booked', event_type: EventType.INTERVIEW_COMPLETED, to_stage: 'SCREEN', event_at: new Date('2026-09-05T15:00:00Z'), metadata_json: JSON.stringify({ interview_name: 'Tech screen', interviewer_ids: ['u3'] }) }),
    ];
    const stage = build([candidate('booked'), candidate('quiet')], events).stages[1];
    expect(stage.scheduled).toBe(1);
    const explained = upcomingInterviewExplanation(stage, lookup, events, cutoff, 'Engineer');
    expect(explained.title).toBe('Recruiter screen · 1 upcoming interview');
    expect(explained.sections).toHaveLength(1);
    expect(explained.sections[0].shape).toBe('upcomingInterview');
    const [row] = explained.sections[0].rows;
    expect(explained.sections[0].rows).toHaveLength(stage.scheduled);
    expect(row.candidateId).toBe('booked');
    expect(row.at?.toISOString()).toBe('2026-09-15T16:00:00.000Z');
    expect(row.interview).toEqual({ stage: 'HM screen', kits: ['Hiring manager chat'], interviewers: ['Ana Lee'], endsAt: new Date('2026-09-15T16:45:00Z'), status: 'Booked' });
    expect(row.earlierInterviews?.map(item => [item.name, item.scorecards])).toEqual([
      ['Recruiter screen', [{ interviewer: 'J. Taylor', filed: true, recommendation: 'yes' }]],
      ['Tech screen', [{ interviewer: 'Sam Roe', filed: false, recommendation: null }]],
    ]);
    // Both were booked or completed in the ATS: neither is a day-only record.
    expect(row.earlierInterviews?.map(item => item.recorded)).toEqual([false, false]);
  });

  it('marks an earlier interview recorded by scorecard alone, under the org switch, so the drawer prints its day without a clock', () => {
    const events = [
      event('booked-slot', { candidate_id: 'booked', event_type: EventType.INTERVIEW_SCHEDULED, to_stage: 'HM_SCREEN', event_at: new Date('2026-09-15T16:00:00Z'), metadata_json: JSON.stringify({ interview_name: 'Hiring manager chat', interviewer_ids: ['u1'], started_at: '2026-09-15T16:00:00Z', ended_at: '2026-09-15T16:45:00Z' }) }),
      // A scorecard with no booking or completion it could answer: the only record the screen happened, dated by the day it names.
      event('card-only', { candidate_id: 'booked', event_type: EventType.FEEDBACK_SUBMITTED, to_stage: 'SCREEN', event_at: new Date('2026-09-04T17:00:00Z'), metadata_json: JSON.stringify({ interviewer_id: 'u2', overall_recommendation: 'yes', interviewed_at: '2026-09-04T12:00:00Z' }) }),
    ];
    const stage = build([candidate('booked')], events).stages[1];
    expect(stage.scheduled).toBe(1);
    const [row] = upcomingInterviewExplanation(stage, lookup, events, cutoff, 'Engineer', { countScorecardOnly: true }).sections[0].rows;
    expect(row.earlierInterviews?.map(item => [item.name, item.recorded, item.scorecards])).toEqual([
      ['Recruiter screen', true, [{ interviewer: 'J. Taylor', filed: true, recommendation: 'yes' }]],
    ]);
    // Switch off: the card stands for no interview, so nothing earlier is listed.
    const [off] = upcomingInterviewExplanation(stage, lookup, events, cutoff, 'Engineer', { countScorecardOnly: false }).sections[0].rows;
    expect(off.earlierInterviews).toEqual([]);
  });
});

describe('pipelineStageSignal (the stage gap rule, owner decision 2026-10-05)', () => {
  const stageAt = (key: StageEvidence['key'], label: string, current: number, expected: number | null, next?: string, stale = 0): StageEvidence => ({
    key, label, current: Array(current).fill({}), ever: [], recent: [], stale: Array(stale).fill({}), assessed: 0, scheduled: 0, resolved: [], passed: 0, expected: null,
    transition: next ? { destination: next, observed: 0, resolved: 0, expected: null, projection: { expected, modeled: current, total: current, sourceModeled: 0, feedbackModeled: 0 } } : undefined,
  } as unknown as StageEvidence);

  it('is red when the stage is empty and fewer than 1 is expected from the stage before', () => {
    const stages = [stageAt('APPLIED', 'Review', 3, 0.9, 'Recruiter screen'), stageAt('SCREEN', 'Recruiter screen', 0, 0, 'HM screen')];
    expect(pipelineStageSignal(stages, 1)).toMatchObject({ tone: 'danger', gap: { expected: 0.9 } });
  });
  it('is neutral when 1 or more is expected, or the expected figure is unknown', () => {
    expect(pipelineStageSignal([stageAt('APPLIED', 'Review', 3, 1, 'Recruiter screen'), stageAt('SCREEN', 'Recruiter screen', 0, 0, 'HM screen')], 1)).toEqual({ tone: 'neutral' });
    expect(pipelineStageSignal([stageAt('APPLIED', 'Review', 3, null, 'Recruiter screen'), stageAt('SCREEN', 'Recruiter screen', 0, 0, 'HM screen')], 1)).toEqual({ tone: 'neutral' });
  });
  it('never makes the first stage or Unmapped a gap', () => {
    expect(pipelineStageSignal([stageAt('APPLIED', 'Review', 0, 0, 'Recruiter screen')], 0)).toEqual({ tone: 'neutral' });
    expect(pipelineStageSignal([stageAt('OFFER', 'Offer', 0, 0, 'Accepted'), stageAt('Other', 'Unmapped', 0, null)], 1)).toEqual({ tone: 'neutral' });
  });

  // Volume (owner decision 2026-10-05): a box is the coverage model over its own
  // people; a later green stage covers the stages before it.
  const withVolume = (stage: StageEvidence, tone: 'success' | 'warning' | 'danger' | 'neutral', fill = 0.9) => ({
    ...stage,
    volume: { projection: { active: stage.current.length, modeled: stage.current.length, feedbackModeled: 0, expectedAcceptances: 1.2, fillProbability: fill, arrivals: [] }, health: { tone, label: '', detail: 'needs evidence' }, needed: 1, perPerson: 0.1, greenAt: 15 },
  }) as StageEvidence;
  it('colours a stage with people by its own volume, never by a stale applicant', () => {
    const stage = stageAt('SCREEN', 'Recruiter screen', 2, 0, 'HM screen', 1);
    expect(pipelineStageSignal([withVolume(stage, 'warning', 0.6)], 0).tone).toBe('warning');
    expect(pipelineStageSignal([withVolume(stage, 'danger', 0.1)], 0).tone).toBe('danger');
    expect(pipelineStageSignal([withVolume(stage, 'success')], 0).tone).toBe('success');
    expect(pipelineStageSignal([stage], 0)).toEqual({ tone: 'neutral' });
    // Not assessed (paused, nothing to fill): no colour at all.
    expect(pipelineStageSignal([withVolume(stage, 'success')], 0, false)).toEqual({ tone: 'neutral' });
  });
  it('covers every stage before a green one, empty or not', () => {
    const stages = [
      withVolume(stageAt('APPLIED', 'Review', 1, 0.1, 'Recruiter screen'), 'danger', 0.01),
      stageAt('SCREEN', 'Recruiter screen', 0, 0.1, 'HM screen'),
      withVolume(stageAt('HM_SCREEN', 'HM screen', 3, 1, 'Interview'), 'warning', 0.6),
      withVolume(stageAt('ONSITE', 'Interview', 10, 2, 'Final'), 'success', 0.96),
      stageAt('FINAL', 'Final', 0, 2, 'Offer'),
    ];
    const signals = stages.map((_, index) => pipelineStageSignal(stages, index));
    expect(signals.slice(0, 3).map(signal => signal.covered?.label)).toEqual(['Interview', 'Interview', 'Interview']);
    expect(signals.slice(0, 3).every(signal => signal.tone === 'success')).toBe(true);
    expect(signals[3]).toMatchObject({ tone: 'success' });
    expect(signals[3].covered).toBeUndefined();
    expect(stageVolumeSentence(stages[0], signals[0])).toBe('Covered: the 10 people in Interview alone look like enough to fill 1 opening (96% modelled chance, about 1.2 expected accepted offers) if rates hold. Keep sourcing until an offer is accepted.');
  });
  it('explains a short stage with how many people would turn it green', () => {
    const stage = withVolume(stageAt('APPLIED', 'Review', 1, 0.1, 'Recruiter screen'), 'danger', 0.01);
    expect(stageVolumeSentence(stage, pipelineStageSignal([stage], 0))).toMatch(/^Review: 1 person here, .* Red: not enough volume here yet\. About 15 people here would turn it green, at about 10% each\.$/);
  });
  it('makes an empty first stage the red box, and leaves the empty stages after it grey', () => {
    // A role with no one in it at all (owner report 2026-10-05: Recruiter screen was the red box).
    const review = { ...withVolume(stageAt('APPLIED', 'Review', 0, 0, 'Recruiter screen'), 'danger', 0), volume: { ...withVolume(stageAt('APPLIED', 'Review', 0, 0, 'Recruiter screen'), 'danger', 0).volume!, projection: { active: 0, modeled: 0, feedbackModeled: 0, expectedAcceptances: 0, fillProbability: 0, arrivals: [] }, perPerson: 0.01, greenAt: 161 } } as StageEvidence;
    const stages = [review, stageAt('SCREEN', 'Recruiter screen', 0, 0, 'HM screen'), stageAt('HM_SCREEN', 'HM screen', 0, 0, 'Interview')];
    expect(stages.map((_, index) => pipelineStageSignal(stages, index).tone)).toEqual(['danger', 'neutral', 'neutral']);
    expect(pipelineStageSignal(stages, 1).gap).toBeUndefined();
    expect(stageVolumeSentence(review, pipelineStageSignal(stages, 0))).toBe('Review: no one here yet, with 1 opening still to fill. Red: not enough volume here yet. About 161 people here would turn it green, at about 1% each.');
  });
  it('estimates the people a stage needs for green', () => {
    expect(peopleForGreen(0.5, 1)).toBe(3);
    expect(peopleForGreen(null, 1)).toBeNull();
    expect(peopleForGreen(0, 1)).toBeNull();
    expect(peopleForGreen(0.1, null)).toBeNull();
  });

  // First gap only (owner decision 2026-10-05).
  const tones = (stages: StageEvidence[], assessGaps = true) => stages.map((_, index) => pipelineStageSignal(stages, index, assessGaps).tone);
  const run = () => [
    stageAt('APPLIED', 'Review', 3, 0.5, 'Recruiter screen'),
    stageAt('SCREEN', 'Recruiter screen', 0, 0, 'HM screen'),
    stageAt('HM_SCREEN', 'HM screen', 0, 0, 'Interview'),
    stageAt('ONSITE', 'Interview', 0, 0, 'Final'),
    stageAt('FINAL', 'Final', 2, 0.3, 'Offer'),
    stageAt('OFFER', 'Offer', 0, 0, 'Accepted'),
  ];
  it('marks only the first stage of a run of empty stages red', () => {
    expect(tones(run()).slice(0, 4)).toEqual(['neutral', 'danger', 'neutral', 'neutral']);
  });
  it('starts a new gap after a stage with someone in it', () => {
    expect(tones(run())).toEqual(['neutral', 'danger', 'neutral', 'neutral', 'neutral', 'danger']);
  });
  it('counts a run from its first empty stage even when that stage is not short', () => {
    // Recruiter screen is empty but 1.5 are expected there: not a gap, so HM screen is the run's first gap.
    const stages = run();
    stages[0] = stageAt('APPLIED', 'Review', 3, 1.5, 'Recruiter screen');
    expect(tones(stages).slice(0, 4)).toEqual(['neutral', 'neutral', 'danger', 'neutral']);
  });
  it('marks no gaps on a paused role or one with nothing left to fill, the cases coverage does not assess', () => {
    expect(pipelineNotAssessed(2, true)?.label).toBe('Paused');
    expect(pipelineNotAssessed(0)?.label).toBe('No openings to fill');
    expect(pipelineNotAssessed(2)).toBeNull();
    expect(tones(run(), !pipelineNotAssessed(2, true))).not.toContain('danger');
    expect(tones(run(), !pipelineNotAssessed(0))).not.toContain('danger');
    expect(tones(run(), !pipelineNotAssessed(null))).toContain('danger');
  });
});

describe('shared links use the same gap rule', () => {
  it('colours only the first gap, and none on a paused role or one with nothing to fill', () => {
    const people = [candidate('one', { current_stage: CanonicalStage.APPLIED })];
    const row = buildOpenReqInventory([req], people, [], DEFAULT_CONFIG, cutoff)[0];
    const evidenceFor = buildOpenReqPipelineEvidence([req], people, [], DEFAULT_CONFIG, cutoff);
    const tonesFor = (overrides: Partial<typeof row>) => buildSharedPipelineView([{ ...row, ...overrides }], evidenceFor)[req.req_id].stages.map(stage => stage.tone);
    const open = tonesFor({ remaining: 1, condition: 'Unable to assess' });
    expect(open.filter(tone => tone === 'danger')).toHaveLength(1);
    expect(tonesFor({ remaining: 1, condition: 'Paused' })).not.toContain('danger');
    expect(tonesFor({ remaining: 0, condition: 'Unable to assess' })).not.toContain('danger');
  });
});

describe('gapExplanation and estimateCohortLabel', () => {
  it('says how many are expected from the stage before and lists them with their chance', () => {
    const evidence = build([candidate('one'), candidate('two')]);
    const [review, screen, hm] = evidence.stages;
    expect(review.current).toHaveLength(0);
    screen.transition!.projection = { expected: 0.5, modeled: 2, total: 2, sourceModeled: 0, feedbackModeled: 0,
      estimates: [{ rate: 0.25, passed: 9, total: 38, cohort: 'company', feedback: false, key: JSON.stringify(['company', 'SCREEN', 'HM_SCREEN', 'all', '']) }, null] };
    const explained = gapExplanation(hm, screen, lookup, req, 'Engineer');
    expect(explained.title).toBe('HM screen · gap');
    expect(explained.description).toBe('HM screen for Engineer is empty, and about 0.5 of the 2 people in Recruiter screen are expected to reach it. Fewer than 1 expected arrival makes an empty stage a gap.');
    expect(explained.sections[0].rows.map(row => [row.candidateId, row.measure?.text, row.reason])).toEqual([
      ['one', '25%', 'All other roles in the workspace, 9 of 38 completed applications'],
      ['two', '—', 'Not enough history to estimate a chance of reaching HM screen'],
    ]);
    expect(explained.note).toContain('Gap rule: a stage is red');
    expect(explained.note).not.toMatch(/owner decision/i);
    expect(gapExplanation(screen, review, lookup).description).toBe('Recruiter screen is empty, and so is Review, so no one is expected to reach it from there.');
  });

  it('names a cohort from the role\'s own values, with its source and feedback matches', () => {
    const role = { ...req, function: 'Engineering', level: 'L3' } as Requisition;
    const estimate = { rate: 0.34, passed: 41, total: 120, cohort: 'role', feedback: true, source: true, key: JSON.stringify(['role:["engineering","l3"]', 'SCREEN', 'HM_SCREEN', 'positive', 'referral']) };
    expect(estimateCohortLabel(estimate, role)).toBe('Other roles with the same function and level (Engineering · L3), source-matched (referral), feedback-matched (positive feedback), 41 of 120 completed applications');
    expect(estimateCohortLabel(estimate)).toBe('Other roles with the same function and level (engineering · l3), source-matched (referral), feedback-matched (positive feedback), 41 of 120 completed applications');
  });
});
