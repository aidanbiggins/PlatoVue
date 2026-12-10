import { buildOpenReqInventory, businessDaysSince, currentOperationalStageEntry, openReqManagerIds, retainedOpenings } from '../openReqStatusService';
import { CandidateDisposition, EventType, RequisitionStatus } from '../../types/entities';
import type { Candidate, Event, Requisition } from '../../types/entities';
import { DEFAULT_CONFIG } from '../../types/config';

const cutoff = new Date('2026-09-12T12:00:00Z');
const req = { req_id: 'gh-job-1', req_title: 'Example Engineer', status: RequisitionStatus.Open, hiring_manager_id: 'gh-hm-1', opened_at: new Date('2025-01-01'), raw_data: { hiring_manager_ids: ['gh-hm-1', 'gh-hm-2'], openings: [
  { id: 1, status: 'open', opened_at: '2026-08-01', application_id: null },
  { id: 2, status: 'open', opened_at: '2026-08-01', application_id: null },
  { id: 3, status: 'closed', opened_at: '2026-08-01', application_id: 9 },
] } } as unknown as Requisition;
const candidate = { candidate_id: 'gh-app-8', req_id: req.req_id, disposition: CandidateDisposition.Active, current_stage: 'SCREEN', current_stage_entered_at: new Date('2026-09-01'), applied_at: new Date('2026-08-20') } as Candidate;
const build = (requisitions = [req], candidates = [candidate], events: Event[] = []) => buildOpenReqInventory(requisitions, candidates, events, DEFAULT_CONFIG, cutoff);

describe('open requisition operational evidence', () => {
  it('counts three openings with one assignment as two remaining, not three', () => {
    const result = build()[0];
    expect(result.remaining).toBe(2);
    expect(result.openings.filter(opening => opening.state === 'assigned')).toHaveLength(1);
  });
  it('does not treat reported capacity as outstanding demand', () => {
    expect(build([{ ...req, raw_data: undefined, openings_count: 4 }])[0].remaining).toBeNull();
  });
  it('does not interpret legacy empty Greenhouse arrays as verified zero demand', () => {
    for (const openings_count of [undefined, null, 2]) {
      expect(build([{ ...req, openings_count, raw_data: { openings: [] } }])[0].remaining).toBeNull();
    }
  });
  it('accepts a confirmed empty source collection without confusing it with a missing one', () => {
    expect(build([{ ...req, openings_count: 0, raw_data: { openings: [] } }])[0].remaining).toBe(0);
    expect(build([{ ...req, raw_data: { openings: [], openings_observed: true } }])[0].remaining).toBe(0);
    expect(build([{ ...req, openings_count: 0, raw_data: { openings: [], openings_observed: false } }])[0].remaining).toBeNull();
  });
  it('retains conflicting opening evidence but withholds an understated total', () => {
    const result = build([{ ...req, openings_count: 5 }])[0];
    expect(result.openings).toHaveLength(3);
    expect(result.remaining).toBeNull();
    expect(result.signals.find(signal => signal.id === 'capacity-unresolved')?.detail).toContain('inconsistent');
  });
  it('does not require a new observation marker for complete legacy opening records', () => {
    expect(build()[0].remaining).toBe(2);
    expect(build([{ ...req, openings_count: 3 }])[0].remaining).toBe(2);
  });
  it('marks duplicate opening IDs unresolved rather than inflating capacity', () => {
    const bad = { ...req, raw_data: { openings: [{ id: 1, status: 'open' }, { id: 1, status: 'open' }] } };
    expect(build([bad])[0].remaining).toBeNull();
  });
  it('keeps repeated requisition and application joins from inflating counts', () => {
    const result = build([req, req], [candidate, candidate]);
    expect(result).toHaveLength(1);
    expect(result[0].applications).toHaveLength(1);
  });
  it('excludes accepted and terminal applications from the active pipeline', () => {
    const result = build([req], [candidate, { ...candidate, candidate_id: 'accepted', offer_accepted_at: new Date('2026-09-01') }, { ...candidate, candidate_id: 'rejected', disposition: CandidateDisposition.Rejected }])[0];
    expect(result.applications).toHaveLength(1);
  });
  it('separates recent applications from stage movement', () => {
    const result = build([{ ...req, req_id: 'csv-req' }], [{ ...candidate, req_id: 'csv-req', applied_at: new Date('2026-09-11') }])[0];
    expect(result.condition).toBe('Needs attention');
    expect(result.lastActivity?.label).toBe('Application received');
    expect(result.lastMovement).toBeNull();
  });
  it('does not turn incomplete Greenhouse movement history into a stalled-work alarm', () => {
    const result = build()[0];
    expect(result.condition).toBe('Unable to assess');
    expect(result.signals.some(signal => signal.id === 'no-movement')).toBe(false);
    expect(result.signals.some(signal => signal.id === 'movement-history-partial')).toBe(true);
  });
  it('does not treat a future acceptance timestamp as a completed acceptance', () => {
    expect(build([req], [{ ...candidate, offer_accepted_at: new Date('2027-01-01') }])[0].applications).toHaveLength(1);
  });
  it('ignores future and same-stage transition events for movement', () => {
    const events = [
      { event_id: 'same', req_id: req.req_id, event_type: EventType.STAGE_CHANGE, event_at: new Date('2026-09-11'), from_stage: 'SCREEN', to_stage: 'SCREEN' },
      { event_id: 'future', req_id: req.req_id, event_type: EventType.STAGE_CHANGE, event_at: new Date('2027-01-01'), from_stage: 'SCREEN', to_stage: 'ONSITE' },
    ] as Event[];
    expect(build([req], [candidate], events)[0].lastMovement).toBeNull();
  });
  it('does not treat application receipt as an existing application moving stages', () => {
    const event = { event_id: 'received', req_id: req.req_id, candidate_id: candidate.candidate_id, event_type: EventType.STAGE_CHANGE, event_at: new Date('2026-09-11'), from_stage: null, to_stage: 'APPLIED' } as Event;
    expect(build([req], [candidate], [event])[0].lastMovement).toBeNull();
  });
  it('does not reuse Greenhouse last-activity timestamps as verified stage entry', () => {
    expect(currentOperationalStageEntry(candidate, [], cutoff)).toBeNull();
    const event = { event_id: 'transition', req_id: req.req_id, candidate_id: candidate.candidate_id, event_type: EventType.STAGE_CHANGE, event_at: new Date('2026-09-03'), from_stage: 'APPLIED', to_stage: 'SCREEN' } as Event;
    expect(currentOperationalStageEntry(candidate, [event], cutoff)).toEqual(event.event_at);
    expect(currentOperationalStageEntry(candidate, [{ ...event, to_stage: 'ONSITE' }], cutoff)).toBeNull();
  });
  it('uses Greenhouse stage-history entry dates and rejects conflicting current visits', () => {
    const event = { event_id: 'gh-history-1', req_id: req.req_id, candidate_id: candidate.candidate_id, event_type: EventType.STAGE_CHANGE, event_at: new Date('2026-09-03T12:00:00Z'), from_stage: null, to_stage: 'SCREEN', metadata_json: JSON.stringify({ source: 'greenhouse_application_stages', entered_at: '2026-09-03T12:00:00Z', exited_at: null, current: true }) } as Event;
    expect(currentOperationalStageEntry(candidate, [event, event], cutoff)).toEqual(event.event_at);
    expect(build([req], [candidate], [event])[0].stages[0]).toMatchObject({ knownAgeCount: 1, medianAge: 9 });
    expect(currentOperationalStageEntry(candidate, [event, { ...event, event_id: 'gh-history-2' }], cutoff)).toBeNull();
    expect(currentOperationalStageEntry(candidate, [{ ...event, to_stage: 'ONSITE' }], cutoff)).toBeNull();
    expect(currentOperationalStageEntry(candidate, [{ ...event, metadata_json: JSON.stringify({ source: 'greenhouse_application_stages', entered_at: '2026-09-03T12:00:00Z', exited_at: '2026-09-04T12:00:00Z', current: false }) }], cutoff)).toBeNull();
    expect(currentOperationalStageEntry(candidate, [{ ...event, metadata_json: JSON.stringify({ source: 'greenhouse_application_stages', entered_at: '2026-09-02', exited_at: null, current: true }) }], cutoff)).toBeNull();
  });
  it('does not label missing or future stage-entry time as zero days', () => {
    expect(build([req], [{ ...candidate, current_stage_entered_at: null }])[0].stages[0].medianAge).toBeNull();
    expect(build([req], [{ ...candidate, current_stage_entered_at: new Date('2027-01-01') }])[0].stages[0].medianAge).toBeNull();
  });
  it('preserves unmapped applications in totals', () => {
    const result = build([req], [{ ...candidate, current_stage: 'Unapproved native stage' }])[0];
    expect(result.stages[0].canonical).toBe('Unmapped');
    expect(result.applications).toHaveLength(1);
  });
  it('does not infer verified hierarchy from legacy recruiter fallback', () => {
    expect(openReqManagerIds({ ...req, raw_data: undefined }).verified).toBe(false);
    expect(openReqManagerIds(req).ids).toEqual(['gh-hm-1', 'gh-hm-2']);
  });
  it('excludes drafts and does not blame paused requisitions for inactivity', () => {
    expect(build([{ ...req, raw_status: 'draft', status: RequisitionStatus.OnHold }])).toEqual([]);
    expect(build([{ ...req, status: RequisitionStatus.OnHold }])[0].signals.some(signal => signal.id === 'no-movement')).toBe(false);
  });
  it('counts UTC weekdays with an explicit no-holidays calendar', () => {
    expect(businessDaysSince(new Date('2026-09-04'), new Date('2026-09-07'))).toBe(1);
    expect(businessDaysSince(cutoff, new Date('2026-09-01'))).toBe(0);
  });
  it('preserves missing opening dates instead of substituting the mutable job date', () => {
    expect(retainedOpenings({ ...req, raw_data: { openings: [{ id: 1, status: 'open' }] } }, cutoff)?.[0].openedAt).toBeNull();
  });
  it('keeps each opening\'s own number and close date, leaving the record id and the state rule as they were', () => {
    const [named, unnamed] = retainedOpenings({ ...req, raw_data: { openings: [
      { id: 7, opening_id: ' JR900004 ', status: 'closed', opened_at: '2026-07-01T00:00:00Z', closed_at: '2026-08-01T00:00:00Z', application_id: 9 },
      { id: 8, opening_id: null, status: 'closed', opened_at: '2026-07-01T00:00:00Z', closed_at: '2099-01-01T00:00:00Z', application_id: null },
    ] } }, cutoff)!;
    expect(named).toMatchObject({ id: '7', openingId: 'JR900004', state: 'assigned', applicationId: '9', closedAt: new Date('2026-08-01T00:00:00Z') });
    // No number stays null; a close date after the assessment is not one yet.
    expect(unnamed).toMatchObject({ id: '8', openingId: null, state: 'closed', closedAt: null });
  });
});
