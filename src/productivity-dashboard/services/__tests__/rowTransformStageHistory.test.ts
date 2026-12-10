import { transformRawData } from '../rowTransform';

describe('Greenhouse stage-entry hydration', () => {
  const candidate = { candidate_id: 'gh-app-20', req_id: 'gh-job-40', current_stage: 'SCREEN', current_stage_entered_at: '2026-09-11T00:00:00Z' };
  const event = {
    event_id: 'gh-history-10', candidate_id: 'gh-app-20', req_id: 'gh-job-40', event_type: 'STAGE_CHANGE',
    from_stage: null, to_stage: 'SCREEN', event_at: '2026-09-01T00:00:00Z',
    metadata: { source: 'greenhouse_application_stages', entered_at: '2026-09-01T00:00:00Z', exited_at: null, current: true },
  };
  beforeEach(() => { jest.useFakeTimers().setSystemTime(new Date('2026-09-12T00:00:00Z')); });
  afterEach(() => { jest.useRealTimers(); });

  it('replaces the old activity-derived timestamp with the genuine entry', () => {
    const result = transformRawData([], [candidate], [event], []);
    expect(result.candidates[0].current_stage_entered_at?.toISOString()).toBe('2026-09-01T00:00:00.000Z');
  });

  it('never keeps a legacy activity timestamp when stage history is missing or belongs to another requisition', () => {
    expect(transformRawData([], [candidate], [], []).candidates[0].current_stage_entered_at).toBeNull();
    expect(transformRawData([], [candidate], [{ ...event, req_id: 'gh-job-other' }], []).candidates[0].current_stage_entered_at).toBeNull();
  });

  it('preserves explicit non-Greenhouse entry dates', () => {
    expect(transformRawData([], [{ ...candidate, candidate_id: 'csv-20' }], [], []).candidates[0].current_stage_entered_at?.toISOString()).toBe('2026-09-11T00:00:00.000Z');
  });
});
