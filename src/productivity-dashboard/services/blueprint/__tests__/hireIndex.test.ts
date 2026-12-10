import { buildHireIndex } from '../hireIndex';
import { buildPlanBenchmarks } from '../../forecastingService';
import { DEFAULT_CONFIG } from '../../../types/config';
import { CanonicalStage, EventType } from '../../../types/entities';
import type { Candidate, Event, Requisition } from '../../../types';

jest.mock('../../../workers/forecastingWorkerLoader', () => ({ getForecastingWorker: jest.fn(() => null) }));

const d = (day: number) => new Date(Date.UTC(2026, 0, 1) + day * 86_400_000);
const req = (id: string, opened: number | null): Requisition => ({
  req_id: id, function: 'Engineering', level: 'Senior', location_type: null, job_family: 'Exempt', status: 'Closed',
  opened_at: opened === null ? null : d(opened), closed_at: d(90), hiring_manager_id: 'hm-1',
} as unknown as Requisition);
const hire = (id: string, reqId: string, hiredDay: number, appliedDay = 12): Candidate => ({
  candidate_id: id, req_id: reqId, source: 'Referral', disposition: 'Hired', current_stage: 'HIRED', hired_at: d(hiredDay), applied_at: d(appliedDay),
} as unknown as Candidate);
const entry = (candidateId: string, reqId: string, stage: CanonicalStage, day: number): Event => ({
  event_id: `${candidateId}-${stage}`, candidate_id: candidateId, req_id: reqId, event_type: EventType.STAGE_CHANGE, from_stage: null, to_stage: stage, actor_user_id: null, event_at: d(day),
} as unknown as Event);

const reqs = [req('a', 0), req('b', 10), req('c', null)];
const cands = [hire('h1', 'a', 40), hire('h2', 'b', 60), hire('h3', 'c', 50)];
const events = [
  entry('h1', 'a', CanonicalStage.SCREEN, 20), entry('h1', 'a', CanonicalStage.HM_SCREEN, 25), entry('h1', 'a', CanonicalStage.OFFER, 38),
  // A screen before the opening opened is not a step on this clock.
  entry('h2', 'b', CanonicalStage.SCREEN, 8), entry('h2', 'b', CanonicalStage.ONSITE, 45),
];

describe('buildHireIndex', () => {
  test('one record per measurable hire, with days from the fill clock start to each step', () => {
    const index = buildHireIndex(reqs, cands, events, DEFAULT_CONFIG);
    expect(index.map(r => r.candidateId).sort()).toEqual(['h1', 'h2']);
    const h1 = index.find(r => r.candidateId === 'h1')!;
    expect(h1.fillDays).toBe(40);
    expect(h1.stepDays).toEqual({ SCREEN: 20, HM_SCREEN: 25, ONSITE: null, OFFER: 38 });
    const h2 = index.find(r => r.candidateId === 'h2')!;
    expect(h2.stepDays.SCREEN).toBeNull();
    expect(h2.stepDays.ONSITE).toBe(35);
  });

  test('counts the same hires the benchmarks measure', () => {
    const b = buildPlanBenchmarks(reqs, cands, events, [], [], DEFAULT_CONFIG);
    expect(b.hires).toHaveLength(b.global.ttfSampleSize!);
    expect(b.global.ttfNotMeasurable).toBe(1);
  });
});
