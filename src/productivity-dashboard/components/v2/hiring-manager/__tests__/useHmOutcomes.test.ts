/**
 * Results on one hiring manager's roles: the Command Center's hires rule and
 * the metrics engine's offers, scoped to every role they manage (open or
 * closed, listed first or among several), never through the master Hiring
 * managers filter, always inside the member's lock.
 */
import { renderHook } from '@testing-library/react';
import { useHmOutcomes } from '../useHmOutcomes';
import { DEFAULT_CONFIG } from '../../../../types/config';
import { CandidateDisposition, RequisitionStatus, type Candidate, type Requisition, type User } from '../../../../types/entities';
import type { MetricFilters } from '../../../../types/metrics';

jest.mock('../../../../hooks/useDashboardContext', () => ({ useDashboard: jest.fn() }));
jest.mock('../../../../hooks/dashboardContextObject', () => ({ useMemberAccess: jest.fn() }));
jest.mock('../../../../hooks/useHiresLedger', () => ({ useHiresLedger: jest.fn() }));
jest.mock('../../../../../contexts/AuthContext', () => ({ useAuth: jest.fn() }));

const { useDashboard } = jest.requireMock('../../../../hooks/useDashboardContext') as { useDashboard: jest.Mock };
const { useMemberAccess } = jest.requireMock('../../../../hooks/dashboardContextObject') as { useMemberAccess: jest.Mock };
const { useHiresLedger } = jest.requireMock('../../../../hooks/useHiresLedger') as { useHiresLedger: jest.Mock };
const { useAuth } = jest.requireMock('../../../../../contexts/AuthContext') as { useAuth: jest.Mock };

const HM = 'gh-hm-8';
const RANGE = { startDate: new Date('2026-08-01T00:00:00'), endDate: new Date('2026-11-01T23:59:59') };

const req = (id: string, overrides: Partial<Requisition> = {}): Requisition => ({
  req_id: id, req_title: `Role ${id}`, status: RequisitionStatus.Open, recruiter_id: 'rec-1', hiring_manager_id: HM,
  business_unit: 'Sales', opened_at: new Date('2026-05-01'), closed_at: null, ...overrides,
} as Requisition);
const hire = (id: string, reqId: string, at: string, extra: Partial<Candidate> = {}): Candidate => ({
  candidate_id: id, req_id: reqId, disposition: CandidateDisposition.Hired, is_hire: true, hired_at: new Date(at),
  offer_extended_at: new Date(at), offer_accepted_at: new Date(at), applied_at: new Date('2026-06-01'), recruiter_id: 'rec-1', ...extra,
} as Candidate);
const offer = (id: string, reqId: string, at: string, extra: Partial<Candidate> = {}): Candidate => ({
  candidate_id: id, req_id: reqId, disposition: CandidateDisposition.Active, offer_extended_at: new Date(at), applied_at: new Date('2026-06-01'), recruiter_id: 'rec-1', ...extra,
} as Candidate);

const requisitions = [
  req('open'),
  req('closed', { status: RequisitionStatus.Closed, closed_at: new Date('2026-09-15') }),
  req('co', { hiring_manager_id: 'gh-hm-2', raw_data: { hiring_manager_ids: ['gh-hm-2', HM] } }),
  req('eng', { business_unit: 'Eng' }),
  req('theirs-not', { hiring_manager_id: 'gh-hm-2' }),
];
const candidates = [
  hire('h-open', 'open', '2026-09-01'),
  hire('h-closed', 'closed', '2026-09-10'),
  hire('h-co', 'co', '2026-10-01'),
  hire('h-eng', 'eng', '2026-10-02'),
  hire('h-other', 'theirs-not', '2026-10-03'),
  hire('h-before', 'open', '2026-06-01'),
  offer('o-declined', 'open', '2026-09-20', { offer_declined_at: new Date('2026-09-25'), disposition: CandidateDisposition.Rejected }),
  offer('o-pending', 'co', '2026-10-20'),
];
const users = [{ user_id: HM, name: 'Hank Manager' }] as User[];

function setup(filters: Partial<MetricFilters> = {}, options: { lock?: unknown; ledger?: Candidate[] } = {}) {
  useAuth.mockReturnValue({ currentOrg: { id: 'org-1' } });
  useMemberAccess.mockReturnValue(options.lock ? { pages: null, lockedFilters: options.lock, hideOfferPay: false } : null);
  useHiresLedger.mockReturnValue({ rows: options.ledger ?? [], status: 'ready', retry: jest.fn() });
  useDashboard.mockReturnValue({
    state: {
      dataStore: { requisitions, candidates, events: [], users, config: DEFAULT_CONFIG, dataVersion: 'v1' },
      filters: { dateRange: RANGE, useWeighted: false, normalizeByLoad: false, ...filters },
    },
  });
  return renderHook(() => useHmOutcomes(HM)).result.current;
}

describe('useHmOutcomes', () => {
  it('counts hires and offers on every role they manage, open or closed, listed first or among several', () => {
    const { hires, outcomes, reqs } = setup();
    expect(reqs.map(r => r.req_id)).toEqual(['open', 'closed', 'co', 'eng']);
    expect(hires?.hiredIds.sort()).toEqual(['h-closed', 'h-co', 'h-eng', 'h-open']);
    expect(outcomes?.offersExtended).toBe(6);
    expect(outcomes?.ids?.offerIds.sort()).toEqual(['h-closed', 'h-co', 'h-eng', 'h-open', 'o-declined', 'o-pending']);
    // 4 accepted (the hires) of 5 decided (one declined); the pending offer is in neither half.
    expect(outcomes?.offerAcceptanceRate).toBeCloseTo(4 / 5);
  });

  it('is the same whoever the Hiring managers filter names', () => {
    const plain = setup();
    const other = setup({ hiringManagerIds: ['gh-hm-2'] });
    expect(other.hires?.total).toBe(plain.hires?.total);
    expect(other.outcomes?.offersExtended).toBe(plain.outcomes?.offersExtended);
  });

  it('keeps the other dimension filters, and credits hires to the recruiters in the filter', () => {
    expect(setup({ businessUnits: ['Eng'] }).hires?.hiredIds).toEqual(['h-eng']);
    expect(setup({ recruiterIds: ['rec-9'] }).hires?.total).toBe(0);
  });

  it('keeps a member inside their lock', () => {
    const { hires, reqs } = setup({}, { lock: { businessUnits: ['Eng'] } });
    expect(reqs.map(r => r.req_id)).toEqual(['eng']);
    expect(hires?.hiredIds).toEqual(['h-eng']);
  });

  it('counts a hire on record only in the hire history, on their roles only', () => {
    const ledger = [hire('h-ledger', 'closed', '2026-08-15'), hire('h-ledger-other', 'theirs-not', '2026-08-15')];
    const { hires, hiresCandidates } = setup({}, { ledger });
    expect(hires?.hiredIds).toContain('h-ledger');
    expect(hires?.hiredIds).not.toContain('h-ledger-other');
    expect(hiresCandidates.some(c => c.candidate_id === 'h-ledger')).toBe(true);
  });

  it('has no results without a date range', () => {
    const { hires, outcomes } = setup({ dateRange: undefined as unknown as MetricFilters['dateRange'] });
    expect(hires).toBeNull();
    expect(outcomes).toBeNull();
  });
});
