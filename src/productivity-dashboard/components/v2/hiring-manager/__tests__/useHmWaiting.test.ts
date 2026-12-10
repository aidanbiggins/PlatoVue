/**
 * What is waiting on one hiring manager: the Hiring managers page's rollup
 * for this person, built over their rows only, whoever the master Hiring
 * managers filter names; and their HM friction row, shown to a locked member
 * only when every role it covers is inside the lock.
 */
import { renderHook } from '@testing-library/react';
import { useHmWaiting } from '../useHmWaiting';
import { DEFAULT_CONFIG } from '../../../../types/config';
import { CandidateDisposition, EventType, RequisitionStatus, type Candidate, type Event, type Requisition, type User } from '../../../../types/entities';
import type { HiringManagerFriction, MetricFilters } from '../../../../types/metrics';
import { interviewRowsKey } from '../../../../services/dataVersion';

jest.mock('../../../../hooks/useDashboardContext', () => ({ useDashboard: jest.fn() }));
jest.mock('../../../../hooks/dashboardContextObject', () => ({ useMemberAccess: jest.fn() }));

const { useDashboard } = jest.requireMock('../../../../hooks/useDashboardContext') as { useDashboard: jest.Mock };
const { useMemberAccess } = jest.requireMock('../../../../hooks/dashboardContextObject') as { useMemberAccess: jest.Mock };

const HM = 'gh-hm-8';
const AS_OF = new Date('2026-10-31T12:00:00');
const RANGE = { startDate: new Date('2026-08-01T00:00:00'), endDate: new Date('2026-10-31T23:59:59') };
const daysAgo = (n: number) => new Date(AS_OF.getTime() - n * 86400000);

const req = (id: string, overrides: Partial<Requisition> = {}): Requisition => ({
  req_id: id, req_title: `Role ${id}`, status: RequisitionStatus.Open, recruiter_id: 'rec-1', hiring_manager_id: HM,
  business_unit: 'Sales', opened_at: new Date('2026-07-01'), closed_at: null, ...overrides,
} as Requisition);
const candidate = (id: string, reqId: string, stage: string): Candidate => ({
  candidate_id: id, req_id: reqId, disposition: CandidateDisposition.Active, current_stage: stage, applied_at: new Date('2026-08-05'), recruiter_id: 'rec-1',
} as Candidate);
const move = (id: string, c: Candidate, to: string, at: Date): Event => ({
  event_id: id, candidate_id: c.candidate_id, req_id: c.req_id, event_type: EventType.STAGE_CHANGE, from_stage: 'SCREEN', to_stage: to, actor_user_id: 'rec-1', event_at: at, metadata_json: null,
} as Event);

// In HM review 10 days with no screen held: a review is due on each role.
const reviewSales = candidate('c-sales', 'sales', 'HM_SCREEN');
const reviewEng = candidate('c-eng', 'eng', 'HM_SCREEN');
const requisitions = [req('sales'), req('eng', { business_unit: 'Eng' }), req('co', { hiring_manager_id: 'gh-hm-2', raw_data: { hiring_manager_ids: ['gh-hm-2', HM] } })];
const reviewCo = candidate('c-co', 'co', 'HM_SCREEN');
const candidates = [reviewSales, reviewEng, reviewCo];
const events = [move('e1', reviewSales, 'HM_SCREEN', daysAgo(10)), move('e2', reviewEng, 'HM_SCREEN', daysAgo(10)), move('e3', reviewCo, 'HM_SCREEN', daysAgo(10))];
const users = [{ user_id: HM, name: 'Hank Manager' }, { user_id: 'gh-hm-2', name: 'Other Manager' }] as User[];
const friction = { hmId: HM, hmName: 'Hank Manager', feedbackLatencyMedian: 30, decisionLatencyMedian: 50 } as HiringManagerFriction;

function setup(filters: Partial<MetricFilters> = {}, lock: unknown = null) {
  useMemberAccess.mockReturnValue(lock ? { pages: null, lockedFilters: lock, hideOfferPay: false } : null);
  const store = { requisitions, candidates, events, users, config: DEFAULT_CONFIG, lastImportAt: AS_OF, dataVersion: 'v1' };
  useDashboard.mockReturnValue({
    state: { dataStore: store, filters: { dateRange: RANGE, useWeighted: false, normalizeByLoad: false, ...filters }, hmFriction: [friction], ccWorkerData: null, workerCCDone: true, isLoading: false },
    hiringDataStore: store,
    bookedKits: undefined,
  });
  return renderHook(() => useHmWaiting(HM)).result.current;
}

describe('useHmWaiting', () => {
  it('builds their rollup over the roles where they are listed first, as the Hiring managers page counts them', () => {
    const waiting = setup();
    expect(waiting.ready).toBe(true);
    expect(waiting.scopeRoleCount).toBe(2);
    expect(waiting.rollup?.hmUserId).toBe(HM);
    expect(waiting.rollup?.reviewDueCount).toBe(2);
    expect(waiting.rollup?.pendingActions.map(a => a.candidateId).sort()).toEqual(['c-eng', 'c-sales']);
  });

  it('is the same whoever the Hiring managers filter names', () => {
    expect(setup({ hiringManagerIds: ['gh-hm-2'] }).rollup?.reviewDueCount).toBe(2);
  });

  it('keeps the other filters and the lock', () => {
    expect(setup({ businessUnits: ['Eng'] }).rollup?.pendingActions.map(a => a.candidateId)).toEqual(['c-eng']);
    expect(setup({}, { businessUnits: ['Sales'] }).rollup?.pendingActions.map(a => a.candidateId)).toEqual(['c-sales']);
  });

  it('has no rollup, and says there is no role, when none in scope lists them first', () => {
    const waiting = setup({ businessUnits: ['Support'] });
    expect(waiting.ready).toBe(true);
    expect(waiting.rollup).toBeNull();
    expect(waiting.scopeRoleCount).toBe(0);
  });

  it('reads their friction row from the metrics run, and hides it from a member locked out of a role it covers', () => {
    expect(setup().friction).toBe(friction);
    expect(setup().frictionMeasuring).toBe(false);
    const locked = setup({}, { businessUnits: ['Sales'] });
    expect(locked.friction).toBeNull();
    expect(locked.frictionHidden).toBe(true);
    expect(setup({}, { businessUnits: ['Sales', 'Eng'] }).friction).toBe(friction);
  });

  it('waits for the Worker\'s digest of these rows while a run brings it, and reads one that is for these rows', () => {
    const store = { requisitions, candidates, events, users, config: DEFAULT_CONFIG, lastImportAt: AS_OF, dataVersion: 'v1' };
    const digest = { stageInterviews: [], hmHeld: [] };
    const render = (key: string, isLoading: boolean) => {
      useMemberAccess.mockReturnValue(null);
      useDashboard.mockReturnValue({
        state: { dataStore: store, filters: { dateRange: RANGE, useWeighted: false, normalizeByLoad: false }, hmFriction: [], ccWorkerData: { hmInterviews: digest, hmInterviewsKey: key, hmInterviewsUntil: null }, workerCCDone: true, isLoading },
        hiringDataStore: store,
      });
      return renderHook(() => useHmWaiting(HM)).result.current;
    };
    expect(render('rows-of-another-run', true).ready).toBe(false);
    const current = render(interviewRowsKey(store, undefined), false);
    expect(current.ready).toBe(true);
    expect(current.rollup?.reviewDueCount).toBe(2);
  });

  it('indexes the applications on every role they manage for the drawers', () => {
    expect([...setup().candidateById.keys()].sort()).toEqual(['c-co', 'c-eng', 'c-sales']);
  });
});
