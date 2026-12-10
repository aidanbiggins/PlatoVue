import { buildOpenReqPipelineEvidence, pipelineTransitionRate, stageMetricApplications, stageMetricValue, timingCoverage } from '../openReqPipelineEvidence';
import { buildOpenReqInventory } from '../openReqStatusService';
import { DEFAULT_CONFIG } from '../../types/config';
import { CandidateDisposition, CanonicalStage, EventType, RequisitionStatus } from '../../types/entities';
import type { Candidate, Event, Requisition } from '../../types/entities';
import type { InterviewStepMap } from '../../types/config';

const cutoff = new Date('2026-09-12T12:00:00Z');
const req = { req_id: 'role', req_title: 'Engineer', status: RequisitionStatus.Open, function: 'Engineering' } as Requisition;
const candidate = (id: string, overrides: Partial<Candidate> = {}): Candidate => ({ candidate_id: id, req_id: req.req_id, disposition: CandidateDisposition.Active, current_stage: CanonicalStage.SCREEN, current_stage_entered_at: new Date('2026-09-01'), applied_at: new Date('2026-08-25'), ...overrides } as Candidate);
const event = (id: string, overrides: Partial<Event> = {}): Event => ({ event_id: id, candidate_id: 'one', req_id: req.req_id, event_type: EventType.STAGE_CHANGE, from_stage: 'APPLIED', to_stage: 'SCREEN', event_at: new Date('2026-09-01'), metadata_json: null, ...overrides } as Event);
function build(candidates: Candidate[], events: Event[] = [], reqs = [req]) {
  const row = buildOpenReqInventory(reqs, candidates, events, DEFAULT_CONFIG, cutoff).find(item => item.req.req_id === req.req_id)!;
  return buildOpenReqPipelineEvidence(reqs, candidates, events, DEFAULT_CONFIG, cutoff)(row);
}

it('keeps tiny modeled rates distinct from observed zero and uses the adjacent-stage evidence', () => {
  const stage = build([candidate('one')]).stages[1];
  stage.transition = { destination: 'HM screen', observed: 0, resolved: 0, expected: { rate: 0.002, total: 500, passed: 0, cohort: 'Company', key: 'sample', feedback: false } };
  expect(pipelineTransitionRate(stage)).toEqual({ label: '<1%', expected: true });
  stage.transition.resolved = 1;
  expect(pipelineTransitionRate(stage)).toEqual({ label: '0%', expected: false });
});

it('reads workspace PTR targets without treating Interview-to-Offer as Interview-to-Final', () => {
  const config = { ...DEFAULT_CONFIG, pipelineBenchmarks: { ...DEFAULT_CONFIG.pipelineBenchmarks, stages: DEFAULT_CONFIG.pipelineBenchmarks.stages.map(item => ({ ...item, targetPassRate: 0.75, minPassRate: 0.55 })) } };
  const people = [candidate('one')];
  const row = buildOpenReqInventory([req], people, [], config, cutoff)[0];
  const evidence = buildOpenReqPipelineEvidence([req], people, [], config, cutoff)(row);
  expect(evidence.stages[1].transition?.benchmark).toEqual({ target: 0.75, minimum: 0.55 });
  expect(evidence.stages[3].transition?.destination).toBe('Final');
  expect(evidence.stages[3].transition?.benchmark).toBeNull();
  expect(evidence.stages[4].transition?.benchmark).toBeNull();
});

it('never trains stage predictions on feedback submitted after that historical stage was left', () => {
  const historical = { ...req, req_id: 'history', status: RequisitionStatus.Closed };
  const past = Array.from({ length: 40 }, (_, index) => candidate(`past-${index}`, {
    req_id: 'history', disposition: CandidateDisposition.Rejected, current_stage: 'HM_SCREEN',
    rejected_at: new Date('2026-09-09'), stage_timestamps: { screen_at: new Date('2026-09-01'), hm_screen_at: new Date('2026-09-03') },
  }));
  const feedback = past.map(person => event(`feedback-${person.candidate_id}`, { req_id: 'history', candidate_id: person.candidate_id, event_type: EventType.FEEDBACK_SUBMITTED, event_at: new Date('2026-09-05'), to_stage: 'SCREEN', metadata_json: '{"overall_recommendation":"yes"}' }));
  const result = build([...past, candidate('one')], [...feedback, event('current-feedback', { event_type: EventType.FEEDBACK_SUBMITTED, event_at: new Date('2026-09-10'), metadata_json: '{"overall_recommendation":"yes"}' })], [req, historical]);
  expect(result.projection).toMatchObject({ active: 1, modeled: 1, feedbackModeled: 0 });
  expect(result.projection!.expectedAcceptances).toBeCloseTo(1 / 42);
});

it("reads Greenhouse's own verdict words: strong_yes is positive, definitely_not is negative, no_decision is no verdict", () => {
  const card = (id: string, recommendation: string, candidate_id = 'one') => event(id, { candidate_id, event_type: EventType.FEEDBACK_SUBMITTED, event_at: new Date('2026-09-03'), to_stage: 'SCREEN', metadata_json: JSON.stringify({ overall_recommendation: recommendation, interviewer_id: id }) });
  const journeyOf = (result: ReturnType<typeof build>, id: string) => result.stages.flatMap(stage => stage.current).find(journey => journey.candidate.candidate_id === id);
  const result = build(
    [candidate('one'), candidate('two'), candidate('three'), candidate('four')],
    [card('a', 'strong_yes'), card('b', 'definitely_not', 'two'), card('c', 'no_decision', 'three'), card('d', 'strong_yes', 'four'), card('e', 'no', 'four')],
  );
  expect(journeyOf(result, 'one')?.feedback).toBe('positive');
  expect(journeyOf(result, 'two')?.feedback).toBe('negative');
  expect(journeyOf(result, 'three')?.feedback).toBe('none');
  expect(journeyOf(result, 'four')?.feedback).toBe('mixed');
  // The same cards, counted: each reviewer's latest yes or no; no_decision is no vote.
  expect(journeyOf(result, 'one')?.votes).toEqual({ yes: 1, no: 0 });
  expect(journeyOf(result, 'two')?.votes).toEqual({ yes: 0, no: 1 });
  expect(journeyOf(result, 'three')?.votes).toEqual({ yes: 0, no: 0 });
  expect(journeyOf(result, 'four')?.votes).toEqual({ yes: 1, no: 1 });
});

it("gives each current application the history's chance of reaching an offer from where it is, once the history has 30 stays", () => {
  const historical = { ...req, req_id: 'historical', status: RequisitionStatus.Closed };
  const past = Array.from({ length: 40 }, (_, index) => candidate(`past-${index}`, {
    req_id: historical.req_id, disposition: CandidateDisposition.Rejected, rejected_at: new Date('2026-09-10'),
    stage_timestamps: { screen_at: new Date('2026-09-01') }, ...(index < 10 ? { offer_extended_at: new Date('2026-09-08') } : {}),
  }));
  const result = build([...past, candidate('one')], [], [req, historical]);
  const one = result.stages.flatMap(stage => stage.current).find(journey => journey.candidate.candidate_id === 'one');
  expect(one?.offerChance?.rate).toBeCloseTo(11 / 42);
  expect(one?.offerChance?.total).toBe(40);
  // Too little history: no chance is given, not a guess.
  const thin = build([...past.slice(0, 20), candidate('one')], [], [req, historical]);
  expect(thin.stages.flatMap(stage => stage.current).find(journey => journey.candidate.candidate_id === 'one')?.offerChance).toBeNull();
});

it('uses the Source Mix category in risk and next-stage estimates rather than raw ATS source labels', () => {
  const historical = { ...req, req_id: 'historical', status: RequisitionStatus.Closed };
  const people = ['Sourced', 'Applied (Career Site)'].flatMap((source, sourceIndex) => Array.from({ length: 40 }, (_, index) => candidate(`past-${sourceIndex}-${index}`, {
    req_id: historical.req_id, source: 'Raw ATS channel', normalized_source_category: source as Candidate['normalized_source_category'],
    disposition: CandidateDisposition.Rejected, rejected_at: new Date('2026-09-10'),
    stage_timestamps: { screen_at: new Date('2026-09-01'), ...(index < (sourceIndex === 0 ? 30 : 4) ? { hm_screen_at: new Date('2026-09-03') } : {}) },
  })));
  const current = candidate('current', { source: 'Raw ATS channel', normalized_source_category: 'Sourced' });
  const sourced = build([...people, current], [], [req, historical]);
  const inbound = build([...people, { ...current, normalized_source_category: 'Applied (Career Site)' }], [], [req, historical]);
  expect(sourced.projection?.sourceModeled).toBe(1);
  expect(sourced.stages[1].transition?.projection).toMatchObject({ sourceModeled: 1, total: 1, expected: 31 / 42 });
  expect(inbound.stages[1].transition?.projection?.expected).toBeCloseTo(5 / 42);
});

it('deduplicates application visits and counts recent entries once, not once per event', () => {
  const person = candidate('one');
  const entered = event('entered', { event_at: new Date('2026-09-10') });
  const repeated = event('completed', { event_type: EventType.SCREEN_COMPLETED, from_stage: null, event_at: new Date('2026-09-11') });
  const result = build([person, person], [entered, entered, repeated]).stages[1];
  expect(result.current).toHaveLength(1);
  expect(result.ever).toHaveLength(1);
  expect(result.recent).toHaveLength(1);
  expect(stageMetricValue(result, 'current')).toBe('1');
});

it('does not turn future or unconfirmed scheduled interviews into attained stages', () => {
  const result = build([candidate('one')], [
    event('future', { event_type: EventType.INTERVIEW_SCHEDULED, to_stage: 'HM_SCREEN', event_at: new Date('2026-09-15') }),
    event('past', { event_type: EventType.INTERVIEW_SCHEDULED, to_stage: 'ONSITE', event_at: new Date('2026-09-10') }),
    event('cancelled', { event_type: EventType.INTERVIEW_SCHEDULED, event_at: new Date('2026-09-13'), metadata_json: '{"status":"cancelled"}' }),
  ]);
  expect(result.stages[2].ever).toHaveLength(0);
  expect(result.stages[3].ever).toHaveLength(0);
  expect(result.stages[1].scheduled).toBe(1);
  expect(result.stages[1].current[0].nextInterview?.at).toEqual(new Date('2026-09-15'));
});

describe('steps marked "Not an interview"', () => {
  const kit = (name: string) => JSON.stringify({ interview_name: name });
  const card = (name: string, recommendation: string, interviewer: string) => JSON.stringify({ interview_name: name, overall_recommendation: recommendation, interviewer_id: interviewer });
  const records = [
    event('lunch', { event_type: EventType.INTERVIEW_SCHEDULED, event_at: new Date('2026-09-14'), metadata_json: kit('Candidate Lunch') }),
    event('screen', { event_type: EventType.INTERVIEW_SCHEDULED, event_at: new Date('2026-09-16'), metadata_json: kit('Recruiter Screen') }),
    event('lunch-card', { event_type: EventType.FEEDBACK_SUBMITTED, event_at: new Date('2026-09-05'), metadata_json: card('Candidate Lunch', 'strong_yes', 'chef') }),
    event('screen-card', { event_type: EventType.FEEDBACK_SUBMITTED, event_at: new Date('2026-09-06'), metadata_json: card('Recruiter Screen', 'no', 'recruiter') }),
  ];
  const withSteps = (interviewSteps: InterviewStepMap | undefined) => {
    const config = { ...DEFAULT_CONFIG, interviewSteps };
    const row = buildOpenReqInventory([req], [candidate('one')], records, config, cutoff)[0];
    return buildOpenReqPipelineEvidence([req], [candidate('one')], records, config, cutoff)(row);
  };

  it('a booked ignored step is not an upcoming interview and its scorecard is not a vote', () => {
    const result = withSteps({ 'candidate lunch': { milestone: 'ignore', decidedAt: '2026-11-14T00:00:00Z' } });
    expect(result.stages[1].scheduled).toBe(1);
    expect(result.stages[1].current[0].nextInterview).toMatchObject({ at: new Date('2026-09-16'), eventId: 'screen' });
    expect(result.stages[1].current[0].votes).toEqual({ yes: 0, no: 1 });
  });

  it('a booked hosted step (no scorecard expected) is not an upcoming interview and its scorecard is not a vote', () => {
    const result = withSteps({ 'candidate lunch': { milestone: 'SCREEN', scorecard: false, decidedAt: '2026-11-14T00:00:00Z' } });
    expect(result.stages[1].scheduled).toBe(1);
    expect(result.stages[1].current[0].nextInterview).toMatchObject({ at: new Date('2026-09-16'), eventId: 'screen' });
    expect(result.stages[1].current[0].votes).toEqual({ yes: 0, no: 1 });
    // The same step with a scorecard expected still counts.
    const kept = withSteps({ 'candidate lunch': { milestone: 'SCREEN', decidedAt: '2026-11-14T00:00:00Z' } });
    expect(kept.stages[1].current[0].nextInterview).toMatchObject({ eventId: 'lunch' });
    expect(kept.stages[1].current[0].votes).toEqual({ yes: 1, no: 1 });
  });

  it('a step mapped to anything else, or left unmapped, still counts', () => {
    const result = withSteps({ tour: { milestone: 'ignore', decidedAt: '2026-11-14T00:00:00Z' } });
    expect(result.stages[1].current[0].nextInterview).toMatchObject({ at: new Date('2026-09-14'), eventId: 'lunch' });
    expect(result.stages[1].current[0].votes).toEqual({ yes: 1, no: 1 });
  });

  it('no mapping gives the same evidence as before', () => {
    const before = withSteps(undefined);
    expect(withSteps({})).toEqual(before);
    expect(before.stages[1].current[0].nextInterview?.eventId).toBe('lunch');
  });
});

it('does not count another interview as an application newly entering its stage', () => {
  const result = build([candidate('one')], [event('first'), event('another', { event_type: EventType.SCREEN_COMPLETED, from_stage: null, event_at: new Date('2026-09-11') })]);
  expect(result.stages[1].ever).toHaveLength(1);
  expect(result.stages[1].recent).toHaveLength(0);
});

it('withholds stale zero when current stage age or historical intervals are unknown', () => {
  const result = build([candidate('gh-app-1')]).stages[1];
  expect(result.current[0].ageDays).toBeNull();
  expect(result.assessed).toBe(0);
  expect(stageMetricValue(result, 'stale')).toBe('—');
});

it('compares individual ages and excludes upcoming interviews from stale counts', () => {
  const history = Array.from({ length: 30 }, (_, index) => [
    event(`in-${index}`, { candidate_id: `historic-${index}`, event_at: new Date('2026-08-01') }),
    event(`out-${index}`, { candidate_id: `historic-${index}`, from_stage: 'SCREEN', to_stage: 'HM_SCREEN', event_at: new Date('2026-08-03') }),
  ]).flat();
  const upcoming = event('booked', { candidate_id: 'booked', event_type: EventType.INTERVIEW_SCHEDULED, event_at: new Date('2026-09-15') });
  const result = build([candidate('waiting'), candidate('booked')], [...history, upcoming]).stages[1];
  expect(result.assessed).toBe(2);
  expect(result.stale.map(item => item.candidate.candidate_id)).toEqual(['waiting']);
  expect(stageMetricValue(result, 'stale')).toBe('1');
});

it('does not count waiting candidates as failed conversions or invent skipped stage visits, and counts a skip as progress', () => {
  const people = [candidate('waiting'), candidate('progressed', { current_stage: 'OFFER', offer_extended_at: new Date('2026-09-10') }), candidate('rejected', { disposition: CandidateDisposition.Rejected, rejected_at: new Date('2026-09-09') })];
  const events = people.map(person => event(`screen-${person.candidate_id}`, { candidate_id: person.candidate_id }));
  const result = build(people, events);
  expect(result.stages[1].resolved).toHaveLength(2);
  expect(result.stages[1].passed).toBe(1);
  expect(stageMetricValue(result.stages[1], 'conversion')).toBe('50%');
  expect(result.stages[2].ever).toHaveLength(0);
  // Moving past HM screen to an offer counts as reaching it (owner decision 2026-10-05).
  expect(result.stages[1].transition).toMatchObject({ observed: 1, resolved: 2, destination: 'HM screen' });
});

it('counts a known exit with no exit date as not moving on, and lists it in the stage rows', () => {
  const people = [
    candidate('moved', { current_stage: 'OFFER', offer_extended_at: new Date('2026-09-10') }),
    candidate('rejected-undated', { disposition: CandidateDisposition.Rejected }),
    candidate('withdrew-undated', { disposition: CandidateDisposition.Withdrawn }),
    candidate('transferred-undated', { disposition: CandidateDisposition.Transferred }),
    candidate('waiting'),
  ];
  const events = people.map(person => event(`screen-${person.candidate_id}`, { candidate_id: person.candidate_id }));
  const result = build(people, events);
  // 1 moved on of 4 resolved (waiting is unresolved); no exit date was invented.
  expect(result.stages[1].transition).toMatchObject({ observed: 1, resolved: 4, destination: 'HM screen' });
});

it('uses comparable history for an expected rate, without using the role to grade itself', () => {
  const historical = { ...req, req_id: 'history', status: RequisitionStatus.Closed };
  const people = Array.from({ length: 30 }, (_, index) => candidate(`past-${index}`, { req_id: 'history', current_stage: 'REJECTED', disposition: CandidateDisposition.Rejected, rejected_at: new Date('2026-09-09') }));
  const events = people.map((person, index) => event(`past-event-${index}`, { candidate_id: person.candidate_id, req_id: 'history' }));
  const result = build([candidate('new'), ...people], events, [req, historical]).stages[1];
  expect(result.expected).toEqual({ rate: 0, sample: 30, cohort: 'Engineering history' });
  expect(result.resolved).toHaveLength(0);
  expect(stageMetricValue(result, 'conversion')).toBe('0%');
  expect(stageMetricApplications(result, 'conversion')).toHaveLength(0);
  const sameReq = build(people.map(person => ({ ...person, req_id: req.req_id })), events.map(item => ({ ...item, req_id: req.req_id }))).stages[1];
  expect(sameReq.expected).toBeNull();
});

it('separates accepted offers, explicit planned starts and ambiguous hired_at', () => {
  const acceptedAt = new Date('2026-09-10');
  const accepted = candidate('accepted', { offer_accepted_at: acceptedAt, hired_at: new Date('2026-10-01'), offer_extended_at: new Date('2026-09-01') });
  expect(build([accepted]).upcomingStarts).toHaveLength(0);
  const result = build([accepted], [event('acceptance', { candidate_id: 'accepted', event_type: EventType.OFFER_ACCEPTED, event_at: acceptedAt, to_stage: 'HIRED', metadata_json: '{"planned_start_at":"2026-10-01","actual_start_verified":false}' })]);
  expect(result.accepted).toHaveLength(1);
  expect(result.upcomingStarts).toHaveLength(1);
  expect(result.stages.reduce((sum, stage) => sum + stage.current.length, 0)).toBe(0);
});

it('keeps unknown current stages visible and does not fabricate their historical progression', () => {
  const result = build([candidate('one', { current_stage: 'Unmapped review' })]);
  expect(result.stages[6].current).toHaveLength(1);
  expect(result.stages[6].expected).toBeNull();
});

it('uses recorded terminal events when candidate terminal timestamps are absent', () => {
  const result = build([candidate('one', { disposition: CandidateDisposition.Rejected })], [event('entry'), event('reject', { event_type: EventType.REJECTION_SENT, event_at: new Date('2026-09-10'), to_stage: 'REJECTED' })]);
  expect(result.stages[1].resolved).toHaveLength(1);
  expect(result.stages[1].passed).toBe(0);
});

it('reuses indexed evidence for repeated views with a large retained history', () => {
  const historical = { ...req, req_id: 'history', status: RequisitionStatus.Closed };
  const people = Array.from({ length: 10000 }, (_, index) => candidate(`historical-${index}`, { req_id: 'history', disposition: CandidateDisposition.Rejected, rejected_at: new Date('2026-09-09'), stage_timestamps: { screen_at: new Date('2026-09-01') } }));
  const row = buildOpenReqInventory([req], [candidate('one')], [], DEFAULT_CONFIG, cutoff)[0];
  const lookup = buildOpenReqPipelineEvidence([req, historical], [candidate('one'), ...people], [], DEFAULT_CONFIG, cutoff);
  const first = lookup(row);
  expect(first.stages[1].expected?.sample).toBe(10000);
  expect(first.stages[1].current).toHaveLength(1);
  for (let iteration = 0; iteration < 1000; iteration++) expect(lookup(row)).toBe(first);
});

it('prefers the same function and level before pooling the wider function', () => {
  const role = { ...req, level: 'Senior' };
  const historical = { ...role, req_id: 'history', status: RequisitionStatus.Closed };
  const people = Array.from({ length: 30 }, (_, index) => candidate(`past-${index}`, { req_id: 'history', disposition: CandidateDisposition.Rejected, rejected_at: new Date('2026-09-09'), stage_timestamps: { screen_at: new Date('2026-09-01') } }));
  const row = buildOpenReqInventory([role], [], [], DEFAULT_CONFIG, cutoff)[0];
  const result = buildOpenReqPipelineEvidence([role, historical], people, [], DEFAULT_CONFIG, cutoff)(row);
  expect(result.stages[1].expected).toEqual({ rate: 0, sample: 30, cohort: 'Engineering · Senior history' });
});

describe('timingCoverage', () => {
  it('counts current applications against the ones whose stage entry is verified', () => {
    const evidence = build([candidate('one'), candidate('two', { current_stage: CanonicalStage.ONSITE })]);
    expect(evidence.stages.reduce((sum, stage) => sum + stage.current.length, 0)).toBe(2);
    // No historical median exists in this dataset, so nothing is assessed.
    expect(timingCoverage([evidence])).toEqual({ current: 2, assessed: 0 });
    evidence.stages[1].assessed = 1;
    expect(timingCoverage([evidence])).toEqual({ current: 2, assessed: 1 });
  });

  it('adds up across requisitions and ignores stages the reader cannot see', () => {
    const other = { ...req, req_id: 'second' } as Requisition;
    const people = [candidate('one'), candidate('two', { req_id: other.req_id })];
    const lookup = buildOpenReqPipelineEvidence([req, other], people, [], DEFAULT_CONFIG, cutoff);
    const rows = buildOpenReqInventory([req, other], people, [], DEFAULT_CONFIG, cutoff);
    const first = lookup(rows[0]);
    expect(timingCoverage(rows.map(lookup))).toEqual({ current: 2, assessed: 0 });
    const hidden = { ...first, visibleStageKeys: first.stages.filter(stage => stage.key !== CanonicalStage.SCREEN).map(stage => stage.key) };
    expect(timingCoverage([hidden])).toEqual({ current: 0, assessed: 0 });
  });

  it('reports complete coverage as equal numbers so a caller can stay quiet', () => {
    const evidence = build([candidate('one')]);
    evidence.stages[1].assessed = evidence.stages[1].current.length;
    const coverage = timingCoverage([evidence]);
    expect(coverage).toEqual({ current: 1, assessed: 1 });
    expect(coverage.assessed < coverage.current).toBe(false);
    expect(timingCoverage([])).toEqual({ current: 0, assessed: 0 });
  });
});

describe('candidate outcomes on the journey', () => {
  it('dates a decline and a withdrawal apart, and leaves a company rejection in neither', () => {
    const declined = candidate('declined', { disposition: CandidateDisposition.Withdrawn, offer_extended_at: new Date('2026-09-08'), offer_declined_at: new Date('2026-09-10'), withdrawn_at: new Date('2026-09-10') });
    const withdrew = candidate('withdrew', { disposition: CandidateDisposition.Withdrawn, withdrawn_at: new Date('2026-09-03') });
    const viaEvent = candidate('event', { disposition: CandidateDisposition.Withdrawn });
    const viaDeclineEvent = candidate('declineEvent', { disposition: CandidateDisposition.Withdrawn });
    const rejected = candidate('rejected', { disposition: CandidateDisposition.Rejected, rejected_at: new Date('2026-09-04'), offer_extended_at: new Date('2026-09-02'), offer_declined_at: new Date('2026-09-04'), withdrawn_at: new Date('2026-09-04') });
    const evidence = build([declined, withdrew, viaEvent, viaDeclineEvent, rejected, candidate('active')], [
      event('w', { candidate_id: 'event', event_type: EventType.CANDIDATE_WITHDREW, to_stage: 'WITHDREW', event_at: new Date('2026-09-11') }),
      event('d', { candidate_id: 'declineEvent', event_type: EventType.OFFER_DECLINED, to_stage: 'WITHDREW', event_at: new Date('2026-09-09') }),
    ]);
    expect(evidence.declined!.map(item => item.candidate.candidate_id).sort()).toEqual(['declineEvent', 'declined']);
    expect(evidence.declined!.find(item => item.candidate.candidate_id === 'declined')!.declinedAt!.toISOString()).toBe('2026-09-10T00:00:00.000Z');
    expect(evidence.withdrew!.map(item => item.candidate.candidate_id).sort()).toEqual(['event', 'withdrew']);
    expect(evidence.withdrew!.find(item => item.candidate.candidate_id === 'event')!.withdrewAt!.toISOString()).toBe('2026-09-11T00:00:00.000Z');
  });
});
