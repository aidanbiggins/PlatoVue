// One open-req rule. The ATS (Greenhouse) says Open => the req is open, on
// every page. A req on hold (a Greenhouse draft) is not open. A req the ATS
// calls Open that enrichment thinks is finished (every opening hired, or long
// idle) is still counted open and is flagged "looks finished" instead of being
// dropped. Command Center, Open req status, Leader View, Data health, Capacity
// and the shared selectors must all report the same count on one fixture.

import { renderHook } from '@testing-library/react';
import { useCommandCenterData } from '../../hooks/useCommandCenterData';
import { buildOpenReqInventory } from '../openReqStatusService';
import { buildLeaderView } from '../leaderViewService';
import { calculateDataHygieneSummary } from '../reqHealthService';
import { computeRecruiterUtilization } from '../capacityRebalancerService';
import { getOpenReqs, isOpenReq, looksFinishedReason, looksFinishedLabel } from '../enrichment/selectors';
import type { DashboardState } from '../../types';
import type { Candidate, Requisition, User } from '../../types/entities';
import { CandidateDisposition, CanonicalStage, LocationRegion, LocationType, RequisitionStatus } from '../../types/entities';
import { DEFAULT_CONFIG } from '../../types/config';

const d = (iso: string) => new Date(iso);
const asOf = d('2026-09-16T12:00:00Z');
const range = { startDate: d('2026-01-01T00:00:00Z'), endDate: asOf };

function req(o: Partial<Requisition> & { req_id: string }): Requisition {
  return {
    req_title: 'Engineer', function: 'Engineering', job_family: 'Exempt', level: 'P3', location_type: LocationType.Onsite, location_region: LocationRegion.AMER, location_city: null,
    opened_at: d('2026-06-01T00:00:00Z'), closed_at: null, status: RequisitionStatus.Open, hiring_manager_id: 'hm-a', recruiter_id: 'rec-1', business_unit: 'BETA',
    headcount_type: null, priority: null, target_start_date: null, candidate_slate_required: false, ...o,
  } as Requisition;
}
function cand(o: Partial<Candidate> & { candidate_id: string; req_id: string }): Candidate {
  return {
    name: null, source: 'Other', applied_at: d('2026-07-01T00:00:00Z'), first_contacted_at: null, current_stage: CanonicalStage.SCREEN, current_stage_entered_at: d('2026-09-10T00:00:00Z'),
    disposition: CandidateDisposition.Active, hired_at: null, rejected_at: null, withdrawn_at: null, offer_extended_at: null, offer_accepted_at: null, ...o,
  } as Candidate;
}

const users = [
  { user_id: 'hm-a', name: 'Ada Manager', role: 'HiringManager' },
  { user_id: 'rec-1', name: 'Ann Recruiter', role: 'Recruiter' },
] as User[];

// Four reqs the ATS marks Open: a plain one, one that looks finished (all
// openings hired), one that looks idle (stale), and one with no opened date.
// One on hold, one closed, one canceled: none is open.
const requisitions = [
  req({ req_id: 'R-open' }),
  req({ req_id: 'R-filled', inferred_status: 'closed_filled' }),
  req({ req_id: 'R-idle', inferred_status: 'stale' }),
  req({ req_id: 'R-undated', opened_at: null }),
  req({ req_id: 'R-hold', status: RequisitionStatus.OnHold, inferred_status: 'hold' }),
  req({ req_id: 'R-closed', status: RequisitionStatus.Closed, closed_at: d('2026-08-01T00:00:00Z'), inferred_status: 'closed_filled' }),
  req({ req_id: 'R-canceled', status: RequisitionStatus.Canceled, closed_at: d('2026-08-01T00:00:00Z') }),
];
const candidates = [
  cand({ candidate_id: 'c-open', req_id: 'R-open' }),
  cand({ candidate_id: 'c-filled', req_id: 'R-filled', disposition: CandidateDisposition.Hired, hired_at: d('2026-09-01T00:00:00Z') }),
  cand({ candidate_id: 'c-hold', req_id: 'R-hold' }),
];
const OPEN_IDS = ['R-filled', 'R-idle', 'R-open', 'R-undated'];

const state = {
  dataStore: { requisitions, candidates, events: [], users, config: DEFAULT_CONFIG, lastImportAt: null, importSource: null },
  filters: { dateRange: range, useWeighted: false, normalizeByLoad: false },
  overview: null,
  hmFriction: [],
  ccWorkerData: null,
  workerCCDone: false,
} as unknown as DashboardState;

describe('one open-req count on every page', () => {
  it('the selectors: the ATS status Open, whatever enrichment infers', () => {
    expect(requisitions.filter(isOpenReq).map(r => r.req_id).sort()).toEqual(OPEN_IDS);
    expect(getOpenReqs(requisitions).map(r => r.req_id).sort()).toEqual(OPEN_IDS);
    // inferred_status can neither remove an Open req nor add a closed one.
    expect(isOpenReq(req({ req_id: 'x', inferred_status: 'open', status: RequisitionStatus.Closed }))).toBe(false);
    expect(isOpenReq(req({ req_id: 'y', inferred_status: 'closed_unfilled' }))).toBe(true);
  });

  it('Command Center counts the same reqs, and names the ones that look finished', () => {
    const { result } = renderHook(() => useCommandCenterData(state, 0));
    expect(result.current.openReqsToday.map(r => r.req_id).sort()).toEqual(OPEN_IDS);
    expect(result.current.openReqsCount).toBe(OPEN_IDS.length);
    expect(result.current.looksFinishedReqs.map(r => r.req_id).sort()).toEqual(['R-filled', 'R-idle']);
    // On hold is named, never counted as open.
    expect(result.current.onHoldReqCount).toBe(1);
  });

  it('Open req status lists the same open roles (on hold is Paused)', () => {
    const rows = buildOpenReqInventory(requisitions, candidates, [], DEFAULT_CONFIG, asOf);
    expect(rows.filter(row => row.condition !== 'Paused').map(row => row.req.req_id).sort()).toEqual(OPEN_IDS);
    expect(rows.filter(row => row.condition === 'Paused').map(row => row.req.req_id)).toEqual(['R-hold']);
  });

  it('Leader View counts the same open roles, and keeps the on-hold one apart', () => {
    const pack = buildLeaderView({ requisitions, candidates, events: [], users, config: DEFAULT_CONFIG, filters: { dateRange: range }, structure: null, rootId: null, depth: 'all', asOf });
    expect(pack.summary.openRoles).toBe(OPEN_IDS.length);
    expect(pack.ids.openReqIds.slice().sort()).toEqual(OPEN_IDS);
    expect(pack.summary.paused).toBe(1);
    // The table still lists the on-hold role, as Paused.
    expect(pack.roles.filter(role => role.status === 'Paused').map(role => role.reqId)).toEqual(['R-hold']);
  });

  it('Data health assesses the same open reqs', () => {
    const summary = calculateDataHygieneSummary(requisitions, candidates, [], users);
    expect(summary.activeReqCount + summary.stalledReqCount + summary.zombieReqCount + summary.atRiskReqCount).toBe(OPEN_IDS.length);
  });

  it('Capacity counts the same open reqs per recruiter', () => {
    const result = computeRecruiterUtilization({
      candidates, requisitions, events: [], users,
      dateRange: { start: range.startDate, end: range.endDate },
      stageMapping: DEFAULT_CONFIG.stageMapping,
    } as never);
    expect(result.rows.reduce((sum, row) => sum + row.reqCount, 0)).toBe(OPEN_IDS.length);
  });
});

describe('looks finished', () => {
  it('flags an ATS-Open req with every opening hired, or no activity for a long time; never a closed or on-hold one', () => {
    expect(looksFinishedReason(req({ req_id: 'a', inferred_status: 'closed_filled' }))).toBe('all_hired');
    expect(looksFinishedReason(req({ req_id: 'b', inferred_status: 'stale' }))).toBe('idle');
    expect(looksFinishedReason(req({ req_id: 'c', inferred_status: 'open' }))).toBeNull();
    expect(looksFinishedReason(req({ req_id: 'd' }))).toBeNull();
    expect(looksFinishedReason(req({ req_id: 'e', status: RequisitionStatus.Closed, inferred_status: 'closed_filled' }))).toBeNull();
    expect(looksFinishedReason(req({ req_id: 'f', status: RequisitionStatus.OnHold, inferred_status: 'stale' }))).toBeNull();
  });

  it('words the flag with the days the row itself knows, and never invents a number', () => {
    expect(looksFinishedLabel('all_hired')).toBe('Looks finished: all openings hired');
    expect(looksFinishedLabel('idle', 212)).toBe('Looks finished: no activity in 212 days');
    expect(looksFinishedLabel('idle', 1)).toBe('Looks finished: no activity in 1 day');
    expect(looksFinishedLabel('idle', null)).toBe('Looks finished: no recent activity');
  });
});
