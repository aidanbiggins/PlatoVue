/**
 * The per-HM offer accept rate is the app-wide rule: accepted / (accepted +
 * declined) among offers extended in the window, candidate by candidate
 * (offerOutcomeOf), a hire counted as accepted. It was OFFER_ACCEPTED events
 * over OFFER_EXTENDED events, which read 0% for every HM on an ATS that never
 * writes an acceptance event.
 */
import { calculateHMFrictionMetrics } from '../complexityScoring';
import type { Candidate, Requisition, User } from '../../types';
import type { MetricFilters } from '../../types/metrics';
import { DEFAULT_CONFIG } from '../../types/config';

const req = (id: string, hm: string) => ({
  req_id: id, req_title: id, recruiter_id: 'rec-1', hiring_manager_id: hm, status: 'Open', level: 'L4', function: 'Engineering',
  job_family: 'Software', business_unit: 'Product', location_region: 'US', location_type: 'Remote', opened_at: new Date('2025-01-01'), closed_at: null,
}) as unknown as Requisition;

const cand = (id: string, reqId: string, extra: Partial<Candidate>) => ({
  candidate_id: id, req_id: reqId, offer_extended_at: new Date('2025-03-10'), ...extra,
}) as unknown as Candidate;

const FILTERS = { dateRange: { startDate: new Date('2025-03-01'), endDate: new Date('2025-03-31') } } as unknown as MetricFilters;
const users: User[] = [];

describe('HM friction offer accept rate', () => {
  const reqs = [req('r1', 'hm-1'), req('r2', 'hm-2')];
  const candidates = [
    cand('a', 'r1', { offer_accepted_at: new Date('2025-03-12') }),
    cand('b', 'r1', { hired_at: new Date('2025-03-20'), is_hire: true }),
    cand('c', 'r1', { offer_declined_at: new Date('2025-03-15') }),
    cand('d', 'r1', {}), // still open: not a decision
    cand('e', 'r2', {}), // the only offer is still open
    cand('f', 'r1', { offer_extended_at: new Date('2025-01-10'), offer_declined_at: new Date('2025-01-12') }), // outside the window
  ];
  const rows = calculateHMFrictionMetrics(reqs, [], users, FILTERS, DEFAULT_CONFIG, candidates);
  const by = (id: string) => rows.find(r => r.hmId === id)!;

  it('divides accepted (a hire counts) by accepted plus declined, leaving open offers out', () => {
    expect(by('hm-1').offerAcceptanceRate).toBeCloseTo(2 / 3, 10);
  });

  it('is null, not 0, when no offer on the manager\'s reqs has been decided', () => {
    expect(by('hm-2').offerAcceptanceRate).toBeNull();
  });

  it('is null when no candidates were passed to read offers from', () => {
    const none = calculateHMFrictionMetrics(reqs, [], users, FILTERS, DEFAULT_CONFIG);
    expect(none.every(r => r.offerAcceptanceRate === null)).toBe(true);
  });
});
