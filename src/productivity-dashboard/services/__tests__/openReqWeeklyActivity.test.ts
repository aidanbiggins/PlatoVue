import { openReqWeeklyActivity } from '../openReqWeeklyActivity';
import { buildOpenReqPipelineEvidence } from '../openReqPipelineEvidence';
import { buildOpenReqInventory } from '../openReqStatusService';
import { DEFAULT_CONFIG } from '../../types/config';
import { CandidateDisposition, RequisitionStatus } from '../../types/entities';
import type { Candidate, Requisition } from '../../types/entities';

const cutoff = new Date('2026-09-12T12:00:00');
const req = { req_id: 'role', status: RequisitionStatus.Open } as Requisition;
const person = { candidate_id: 'one', req_id: 'role', disposition: CandidateDisposition.Active, current_stage: 'SCREEN', applied_at: new Date('2026-09-01T12:00:00'), stage_timestamps: { screen_at: new Date('2026-09-09T12:00:00') } } as Candidate;
function evidence(people: Candidate[]) {
  const row = buildOpenReqInventory([req], people, [], DEFAULT_CONFIG, cutoff)[0];
  return buildOpenReqPipelineEvidence([req], people, [], DEFAULT_CONFIG, cutoff)(row);
}

it('plots stage arrivals by recorded date, not the current-stage inventory or another requisition', () => {
  const result = openReqWeeklyActivity(evidence([person, { ...person, candidate_id: 'outside', req_id: 'another-role' }]), cutoff, 8, new Date('2026-01-01'));
  expect(result.rows).toHaveLength(8);
  expect(result.rows.find(row => row.key === '2026-08-31')?.counts.APPLIED).toBe(1);
  expect(result.rows.find(row => row.key === '2026-09-07')?.counts.SCREEN).toBe(1);
  expect(result.rows.at(-1)?.partial).toBe(true);
  expect(result.rows.filter(row => row.partial)).toHaveLength(1);
});

it('names the last day each week can account for, clamped to the cutoff on the partial week', () => {
  const result = openReqWeeklyActivity(evidence([person]), cutoff, 8, new Date('2026-01-01'));
  expect(result.rows.find(row => row.key === '2026-08-31')?.endLabel).toBe('Sep 6');
  expect(result.rows.at(-1)?.endLabel).toBe('Sep 12');
});

it('excludes unknown and future dates and counts accepted offers separately from starts', () => {
  const result = openReqWeeklyActivity(evidence([
    { ...person, applied_at: null, stage_timestamps: undefined },
    { ...person, candidate_id: 'accepted', offer_accepted_at: new Date('2026-09-10T12:00:00'), hired_at: new Date('2026-10-01'), disposition: CandidateDisposition.Hired },
    { ...person, candidate_id: 'future', applied_at: new Date('2026-09-13'), stage_timestamps: undefined },
  ]), cutoff, 8);
  expect(result.undated).toBeGreaterThan(0);
  expect(result.rows.reduce((sum, row) => sum + row.counts.accepted, 0)).toBe(1);
  expect(result.rows.reduce((sum, row) => sum + row.counts.APPLIED, 0)).toBe(1);
  expect(result.series.find(item => item.key === 'accepted')?.label).toBe('Accepted');
});

it('deduplicates applications and keeps drilldown records equal to plotted counts', () => {
  const source = evidence([person]);
  source.stages[1].ever.push(source.stages[1].ever[0]);
  const result = openReqWeeklyActivity(source, cutoff, 8, new Date('2026-09-01'));
  expect(result.rows).toHaveLength(2);
  for (const row of result.rows) for (const item of result.series) expect(row.people[item.key]).toHaveLength(row.counts[item.key]);
  expect(result.rows.reduce((sum, row) => sum + row.counts.SCREEN, 0)).toBe(1);
});

it('uses the shared visible stage layout and never creates an Unmapped time series', () => {
  const source = evidence([person]);
  source.visibleStageKeys = ['APPLIED', 'SCREEN', 'OFFER', 'Other'] as typeof source.visibleStageKeys;
  expect(openReqWeeklyActivity(source, cutoff, 12).series.map(item => item.key)).toEqual(['APPLIED', 'SCREEN', 'OFFER', 'accepted', 'declined', 'withdrew']);
});

it('keeps recorded activity before a later reported reopening date', () => {
  const result = openReqWeeklyActivity(evidence([person]), cutoff, 8, new Date('2026-09-10'));
  expect(result.rows.find(row => row.key === '2026-08-31')?.counts.APPLIED).toBe(1);
});
