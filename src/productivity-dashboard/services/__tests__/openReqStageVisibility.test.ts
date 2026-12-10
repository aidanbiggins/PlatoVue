import { openReqStageVisibility, PIPELINE_STAGES, pipelineStage } from '../openReqStageVisibility';
import { buildOpenReqPipelineEvidence } from '../openReqPipelineEvidence';
import { buildOpenReqInventory } from '../openReqStatusService';
import { DEFAULT_CONFIG } from '../../types/config';
import type { DashboardConfig } from '../../types/config';
import { CandidateDisposition, CanonicalStage, EventType, RequisitionStatus } from '../../types/entities';
import type { Candidate, Event, Requisition } from '../../types/entities';

const cutoff = new Date('2026-09-12T12:00:00Z');
const req = { req_id: 'role', status: RequisitionStatus.Open, req_title: 'Engineer' } as Requisition;
const config: DashboardConfig = { ...DEFAULT_CONFIG, stageMapping: { mappings: PIPELINE_STAGES.filter(stage => stage.key !== CanonicalStage.ONSITE).map(stage => ({ atsStage: stage.key, canonicalStage: stage.key })), isComplete: false, unmappedStages: [] } };
const candidate = (overrides: Partial<Candidate> = {}) => ({ candidate_id: 'one', req_id: 'role', disposition: CandidateDisposition.Active, current_stage: CanonicalStage.HM_SCREEN, applied_at: new Date('2026-08-01'), ...overrides } as Candidate);
const visible = (people: Candidate[] = [], events: Event[] = [], settings = config) => openReqStageVisibility([req], people, events, settings, cutoff).filter(stage => stage.visible).map(stage => stage.key);

it('hides unused Interview and Unmapped but keeps configured empty stages', () => {
  expect(visible()).toEqual(['APPLIED', 'SCREEN', 'HM_SCREEN', 'FINAL', 'OFFER']);
});

it('keeps the full canonical layout until mappings are configured', () => {
  expect(visible([], [], DEFAULT_CONFIG)).toEqual(PIPELINE_STAGES.map(stage => stage.key));
});

it('lets companies show their Interview stage even with no current pipeline', () => {
  expect(visible([], [], { ...config, openReqStageVisibility: { ONSITE: 'show', Other: 'show' } })).toEqual([...PIPELINE_STAGES.map(stage => stage.key), 'Other']);
});

it('allows hiding mapped unused stages without hiding active or historical usage', () => {
  const settings: DashboardConfig = { ...config, openReqStageVisibility: { SCREEN: 'hide', ONSITE: 'hide' } };
  expect(visible([], [], settings)).not.toContain('SCREEN');
  expect(visible([candidate({ current_stage: CanonicalStage.ONSITE })], [], settings)).toContain('ONSITE');
  expect(visible([candidate({ disposition: CandidateDisposition.Rejected, stage_timestamps: { onsite_at: new Date('2026-08-12') } })], [], settings)).toContain('ONSITE');
});

it('keeps observed transitions and upcoming interview stages visible', () => {
  const event = { event_id: 'visit', req_id: 'role', event_type: EventType.STAGE_CHANGE, from_stage: 'ONSITE', to_stage: 'FINAL', event_at: new Date('2026-09-01') } as Event;
  expect(visible([], [event])).toContain('ONSITE');
  expect(visible([], [{ ...event, event_type: EventType.INTERVIEW_SCHEDULED, from_stage: null, to_stage: 'ONSITE', event_at: new Date('2026-09-20') }])).toContain('ONSITE');
  expect(visible([], [{ ...event, req_id: 'not-authorized' }])).not.toContain('ONSITE');
});

it('surfaces unmapped active stages on Auto but honors an explicit Hide column choice', () => {
  for (const raw of ['', 'Custom assessment']) {
    expect(visible([candidate({ current_stage: raw })])).toContain('Other');
    expect(visible([candidate({ current_stage: raw })], [], { ...config, openReqStageVisibility: { Other: 'hide' } })).not.toContain('Other');
  }
  expect(visible([candidate({ current_stage: 'Unknown', disposition: CandidateDisposition.Rejected })])).not.toContain('Other');
  expect(visible([candidate({ current_stage: 'Unknown', offer_accepted_at: new Date('2026-09-01') })])).not.toContain('Other');
});

it('honors explicit ATS mappings, including overrides of canonical-looking raw names', () => {
  expect(pipelineStage('ONSITE', { ...config, stageMapping: { ...config.stageMapping, mappings: [{ atsStage: 'ONSITE', canonicalStage: CanonicalStage.FINAL }] } })).toBe('FINAL');
});

it('retains unmapped candidate evidence and forecasts when its column is hidden', () => {
  const people = [candidate(), candidate({ candidate_id: 'unmapped', current_stage: 'Custom' })];
  const row = buildOpenReqInventory([req], people, [], config, cutoff)[0];
  const automatic = buildOpenReqPipelineEvidence([req], people, [], config, cutoff)(row);
  const hidden = buildOpenReqPipelineEvidence([req], people, [], { ...config, openReqStageVisibility: { Other: 'hide' } }, cutoff)(row);
  expect(hidden.visibleStageKeys).not.toContain('Other');
  expect(hidden.stages.find(stage => stage.key === 'Other')?.current.map(journey => journey.candidate.candidate_id)).toEqual(['unmapped']);
  expect(hidden.stages).toEqual(automatic.stages);
  expect(hidden.projection).toEqual(automatic.projection);
});

it('keeps the same layout for every role regardless of which rows are filtered or paginated', () => {
  const second = { ...req, req_id: 'second' };
  const people = [candidate(), candidate({ candidate_id: 'two', req_id: 'second', current_stage: 'Custom' })];
  const rows = buildOpenReqInventory([req, second], people, [], config, cutoff);
  const evidence = buildOpenReqPipelineEvidence([req, second], people, [], config, cutoff);
  expect(evidence(rows[0]).visibleStageKeys).toEqual(evidence(rows[1]).visibleStageKeys);
  expect(evidence(rows[0]).visibleStageKeys).toContain('Other');
});

it('recalculates HM-to-Final observed PTR and modeled yield rather than relabeling HM-to-Interview', () => {
  const historical = { ...req, req_id: 'history', status: RequisitionStatus.Closed };
  const past = Array.from({ length: 40 }, (_, index) => candidate({
    candidate_id: `past-${index}`, req_id: 'history', disposition: CandidateDisposition.Rejected,
    rejected_at: new Date('2026-09-10'),
    stage_timestamps: { hm_screen_at: new Date('2026-08-03'), ...(index < 20 ? { final_at: new Date('2026-08-07') } : {}) },
  }));
  const people = [...past, candidate({ stage_timestamps: { hm_screen_at: new Date('2026-08-03') } }), candidate({ candidate_id: 'progressed', current_stage: 'FINAL', stage_timestamps: { hm_screen_at: new Date('2026-08-03'), final_at: new Date('2026-08-07') } })];
  const rows = buildOpenReqInventory([req, historical], people, [], config, cutoff);
  const evidence = buildOpenReqPipelineEvidence([req, historical], people, [], config, cutoff)(rows[0]);
  const transition = evidence.stages.find(stage => stage.key === 'HM_SCREEN')!.transition!;
  expect(transition).toMatchObject({ destination: 'Final', observed: 1, resolved: 1, benchmark: null });
  expect(transition.expected).toMatchObject({ passed: 20, total: 40 });
  expect(transition.projection?.expected).toBeCloseTo(0.5);
  const expanded = buildOpenReqPipelineEvidence([req, historical], people, [], { ...config, openReqStageVisibility: { ONSITE: 'show' } }, cutoff)(rows[0]);
  expect(expanded.stages.find(stage => stage.key === 'HM_SCREEN')!.transition).toMatchObject({ destination: 'Onsite', observed: 1, resolved: 1 }); // a skipped Onsite counts as reached
  expect(expanded.projection).toEqual(evidence.projection);
});
