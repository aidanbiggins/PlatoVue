import { makeRowsAsOf } from '../asOfRows';
import { CandidateDisposition, EventType, RequisitionStatus } from '../../types/entities';

const D = (s: string) => new Date(`${s}T12:00:00Z`);
let seq = 0;
const ev = (candidate: string, to: string, at: string, type = EventType.STAGE_CHANGE) => ({ event_id: `E${++seq}`, candidate_id: candidate, req_id: 'R1', event_type: type, from_stage: null, to_stage: to, event_at: D(at), actor_user_id: null, metadata: {} });
const base = { req_id: 'R1', applied_at: D('2026-01-05'), offer_accepted_at: null, hired_at: null, rejected_at: null, withdrawn_at: null, transferred_at: null, offer_declined_at: null, offer_extended_at: null };

describe('makeRowsAsOf', () => {
  const requisitions = [
    { req_id: 'R1', status: RequisitionStatus.Closed, opened_at: D('2026-01-01'), closed_at: D('2026-04-01'), raw_data: { openings: [
      { id: '1', status: 'closed', opened_at: '2026-01-01', closed_at: '2026-03-20', application_id: '200' },
      { id: '2', status: 'closed', opened_at: '2026-02-15', closed_at: '2026-04-01', application_id: null },
    ] } },
    { req_id: 'R2', status: RequisitionStatus.Open, opened_at: D('2026-05-01'), closed_at: null, raw_data: null },
  ] as any[];
  const candidates = [
    { ...base, candidate_id: 'app-100', current_stage: 'ONSITE', disposition: CandidateDisposition.Rejected, rejected_at: D('2026-03-10') },
    { ...base, candidate_id: 'app-200', current_stage: 'HIRED', disposition: CandidateDisposition.Hired, offer_accepted_at: D('2026-03-18'), hired_at: D('2026-03-18'), offer_extended_at: D('2026-03-15') },
    { ...base, candidate_id: 'app-300', applied_at: D('2026-03-01'), current_stage: 'SCREEN', disposition: CandidateDisposition.Active },
  ] as any[];
  const events = [ev('app-100', 'SCREEN', '2026-01-20'), ev('app-100', 'ONSITE', '2026-03-01'), ev('app-200', 'SCREEN', '2026-02-01'), ev('app-200', 'INTERVIEW', '2026-04-10', EventType.INTERVIEW_SCHEDULED)] as any[];
  const rowsAsOf = makeRowsAsOf({ requisitions, candidates, events, users: [] });

  test('an application stands as it did: a later move rolls back, a later outcome makes it active again', () => {
    const rows = rowsAsOf(D('2026-02-10'), { strict: true });
    const byId = new Map(rows.candidates.map(c => [c.candidate_id, c]));
    expect(byId.get('app-100')).toMatchObject({ current_stage: 'SCREEN', disposition: CandidateDisposition.Active, rejected_at: null });
    expect(byId.get('app-200')).toMatchObject({ disposition: CandidateDisposition.Active, hired_at: null, offer_accepted_at: null, offer_extended_at: null });
    // Not yet applied: not there at all.
    expect(byId.has('app-300')).toBe(false);
    // Only events on or before the day.
    expect(rows.events.every(e => e.event_at <= D('2026-02-10'))).toBe(true);
  });

  test('a booked interview after the day is not a stage move, and today is unchanged', () => {
    const today = rowsAsOf(D('2026-06-01'));
    expect(today.candidates.find(c => c.candidate_id === 'app-200')).toBe(candidates[1]);
  });

  test('a req is open between its open and close dates, with its openings as they stood', () => {
    const rows = rowsAsOf(D('2026-03-01'));
    const r1 = rows.requisitions.find(r => r.req_id === 'R1')!;
    expect(r1.status).toBe(RequisitionStatus.Open);
    expect(r1.closed_at).toBeNull();
    // Opening 1 was still open and nobody had accepted it yet; opening 2 existed and was open.
    expect((r1.raw_data as any).openings.map((o: any) => [o.id, o.status, o.application_id])).toEqual([['1', 'open', null], ['2', 'open', null]]);
    // R2 had not opened.
    expect(rows.requisitions.some(r => r.req_id === 'R2')).toBe(false);
    // On Mar 19 the hire had accepted: opening 1 is assigned to them.
    expect((rowsAsOf(D('2026-03-19')).requisitions[0].raw_data as any).openings[0]).toMatchObject({ status: 'open', application_id: '200' });
  });
});
