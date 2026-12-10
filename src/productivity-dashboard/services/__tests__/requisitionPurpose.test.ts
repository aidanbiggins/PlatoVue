import { hiringRequisitions, isReviewQueue, reviewQueueIds, withoutReviewQueues } from '../requisitionPurpose';
import { makeMetricsVersion } from '../dataVersion';
import { buildOpenReqPipelineEvidence } from '../openReqPipelineEvidence';
import { buildOpenReqInventory } from '../openReqStatusService';
import { openReqStageVisibility } from '../openReqStageVisibility';
import { buildForecastingBenchmarks } from '../forecastingService';
import { DEFAULT_CONFIG } from '../../types/config';
import { CandidateDisposition, RequisitionStatus } from '../../types/entities';
import type { Candidate, Event, Requisition } from '../../types/entities';
import type { SnapshotEvent } from '../../types/snapshotTypes';
jest.mock('../forecastingWorkerClient', () => ({ runForecasts: jest.fn() }));

const cutoff = new Date('2026-09-12');
const role = { req_id: 'role', req_title: 'Review Engineer', function: 'Engineering', status: RequisitionStatus.Open } as Requisition;
const queue = { ...role, req_id: 'queue', req_title: 'Director Review Pool', status: RequisitionStatus.Closed, opened_at: new Date('2026-01-01'), closed_at: new Date('2026-09-01') };
const config = { ...DEFAULT_CONFIG, requisitionPurposes: { queue: 'review_queue' as const } };
const candidate = { candidate_id: 'live', req_id: 'role', disposition: CandidateDisposition.Active, current_stage: 'FINAL', stage_timestamps: { final_at: new Date('2026-09-01') } } as Candidate;
const queueCandidates = Array.from({ length: 40 }, (_, index) => ({ ...candidate, candidate_id: `queue-${index}`, req_id: 'queue', disposition: CandidateDisposition.Rejected, stage_timestamps: { final_at: new Date('2026-08-01') }, rejected_at: new Date('2026-08-10') }));

it('requires explicit classification by requisition ID, never by title or unusual stages', () => {
  expect(isReviewQueue(queue.req_id, DEFAULT_CONFIG)).toBe(false);
  expect(isReviewQueue(role.req_id, config)).toBe(false);
  expect(hiringRequisitions([role, queue], config)).toEqual([role]);
  expect(hiringRequisitions([role, queue], { ...config, requisitionPurposes: { queue: 'hiring' } })).toEqual([role, queue]);
  expect(isReviewQueue('toString', DEFAULT_CONFIG)).toBe(false);
});

it('does not let queues introduce Unmapped or otherwise unused hiring columns', () => {
  const people = [{ ...candidate, req_id: 'queue', current_stage: 'Odd custom step' }];
  expect(openReqStageVisibility([role, queue], people, [], config, cutoff).find(stage => stage.key === 'Other')?.visible).toBe(false);
  expect(openReqStageVisibility([role, queue], people, [], DEFAULT_CONFIG, cutoff).find(stage => stage.key === 'Other')?.visible).toBe(true);
});

it('excludes queue history from PTR and source/feedback model training', () => {
  const people = [candidate, ...queueCandidates];
  const row = buildOpenReqInventory([role, queue], people, [], config, cutoff)[0];
  const withQueues = buildOpenReqPipelineEvidence([role, queue], people, [], DEFAULT_CONFIG, cutoff)(row);
  const withoutQueues = buildOpenReqPipelineEvidence([role, queue], people, [], config, cutoff)(row);
  expect(withQueues.stages.find(stage => stage.key === 'FINAL')?.transition?.expected?.total).toBe(40);
  expect(withoutQueues.stages.find(stage => stage.key === 'FINAL')?.transition?.expected).toBeNull();
  expect(withoutQueues.projection).toEqual(buildOpenReqPipelineEvidence([role], [candidate], [], DEFAULT_CONFIG, cutoff)(row).projection);
});

it('keeps queue candidates inspectable without assigning a hiring forecast', () => {
  const openQueue = { ...queue, status: RequisitionStatus.Open };
  const people = [{ ...candidate, req_id: 'queue', current_stage: 'Custom review' }];
  const row = buildOpenReqInventory([openQueue], people, [], config, cutoff)[0];
  const evidence = buildOpenReqPipelineEvidence([openQueue], people, [], config, cutoff)(row);
  expect(evidence.stages.find(stage => stage.key === 'Other')?.current).toHaveLength(1);
  expect(evidence.projection).toBeUndefined();
  expect(evidence.stages.every(stage => stage.transition === undefined)).toBe(true);
});

it('builds forecasting benchmarks as if queue requisitions and their records were absent', () => {
  expect(buildForecastingBenchmarks([role, queue], [candidate, ...queueCandidates], [], [], [], config))
    .toEqual(buildForecastingBenchmarks([role], [candidate], [], [], [], config));
});

describe('withoutReviewQueues (the data boundary)', () => {
  const event = (event_id: string, candidate_id: string, req_id: string) => ({ event_id, candidate_id, req_id }) as Event;
  const queueApps = [{ ...candidate, candidate_id: 'parked-1', req_id: 'queue' }, { ...candidate, candidate_id: 'parked-2', req_id: 'queue' }];
  const store = () => ({
    requisitions: [role, queue],
    candidates: [candidate, ...queueApps],
    events: [event('e-role', 'live', 'role'), event('e-queue', 'parked-1', 'queue'), event('e-orphan', 'parked-2', ''), event('e-req', '', 'queue')],
    snapshotEvents: [{ id: 's-role', req_id: 'role', candidate_id: 'live' }, { id: 's-queue', req_id: 'queue', candidate_id: 'parked-1' }] as unknown as SnapshotEvent[],
    users: [],
    config,
  });

  it('drops the queue requisition, every application on it and every event on them', () => {
    const before = store();
    const after = withoutReviewQueues(before, reviewQueueIds(config));
    expect(after.requisitions).toEqual([role]);
    expect(after.candidates).toEqual([candidate]);
    expect(after.events.map(e => e.event_id)).toEqual(['e-role']);
    expect(after.snapshotEvents?.map(e => e.id)).toEqual(['s-role']);
    expect(after.users).toBe(before.users);
    expect(after.config).toBe(before.config);
    // The input is not touched.
    expect(before.candidates).toHaveLength(3);
  });

  it('leaves the other requisitions and their rows as they were, keeping each untouched array', () => {
    const before = { ...store(), candidates: [candidate], events: [event('e-role', 'live', 'role')], snapshotEvents: undefined };
    const after = withoutReviewQueues(before, ['queue']);
    expect(after.requisitions).toEqual([role]);
    expect(after.candidates).toBe(before.candidates);
    expect(after.events).toBe(before.events);
  });

  it('keeps an event with no requisition whose application id is also an application on a hiring role', () => {
    const shared = { ...candidate, candidate_id: 'person', req_id: 'queue' };
    const after = withoutReviewQueues({ requisitions: [role, queue], candidates: [{ ...candidate, candidate_id: 'person' }, shared], events: [event('e-person', 'person', '')] }, ['queue']);
    expect(after.candidates).toHaveLength(1);
    expect(after.events.map(e => e.event_id)).toEqual(['e-person']);
  });

  it('hands back the same object when nothing is marked or nothing marked is loaded', () => {
    const before = store();
    expect(withoutReviewQueues(before, reviewQueueIds(DEFAULT_CONFIG))).toBe(before);
    expect(withoutReviewQueues(before, [])).toBe(before);
    expect(withoutReviewQueues(before, ['not-loaded'])).toBe(before);
  });

  it("keeps a requisition marked 'hiring' (a restored queue)", () => {
    const restored = { ...config, requisitionPurposes: { queue: 'hiring' as const } };
    expect(reviewQueueIds(restored)).toEqual([]);
    const before = store();
    expect(withoutReviewQueues(before, reviewQueueIds(restored))).toBe(before);
  });

  it('lists the marked ids sorted, so equal marks key the same', () => {
    expect(reviewQueueIds({ requisitionPurposes: { b: 'review_queue', a: 'review_queue', c: 'hiring' } })).toEqual(['a', 'b']);
    expect(reviewQueueIds(null)).toEqual([]);
  });
});

describe('the metrics key follows the review queues', () => {
  const filters = { dateRange: { startDate: new Date('2026-06-01'), endDate: new Date('2026-09-01') } };

  it('is unchanged with nothing marked, so existing snapshots still paint', () => {
    expect(makeMetricsVersion('mark|cfg|build', filters, DEFAULT_CONFIG)).toBe(makeMetricsVersion('mark|cfg|build', filters));
    expect(makeMetricsVersion('mark|cfg|build', filters, { ...DEFAULT_CONFIG, requisitionPurposes: { queue: 'hiring' } })).toBe(makeMetricsVersion('mark|cfg|build', filters));
  });

  it('changes when a requisition is marked, so numbers computed before the mark are never painted after it', () => {
    const marked = makeMetricsVersion('mark|cfg|build', filters, config);
    expect(marked).not.toBe(makeMetricsVersion('mark|cfg|build', filters));
    expect(marked.endsWith('|rq:queue')).toBe(true);
    expect(makeMetricsVersion('mark|cfg|build', filters, { ...config })).toBe(marked);
  });
});
