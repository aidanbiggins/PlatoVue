/**
 * Which rows each panel of one hiring manager's page reads: the master
 * Hiring managers filter never, every other filter as the mirrored page
 * reads it, and the member's lock always.
 */
import {
  departmentsOf,
  frictionOutsideLock,
  frictionScopeReqs,
  hiringRoleRows,
  outcomeScopeReqs,
  reqsManagedBy,
  reqsWithCreditedCandidates,
  scorecardsOwedBy,
  splitOnHold,
  waitingScopeReqs,
  withoutHiringManagerFilter,
} from '../hmPageScope';
import { DEFAULT_CONFIG } from '../../../../types/config';
import { NO_TEAM } from '../../../../services/leaderViewService';
import { RequisitionStatus, type Candidate, type Requisition } from '../../../../types/entities';
import type { MetricFilters } from '../../../../types/metrics';
import type { OpenReqRow } from '../../../../services/openReqStatusService';
import type { ScorecardChaseRow } from '../../../../types/recruiterProductivityTypes';

const HM = 'gh-hm-8';
const RANGE = { startDate: new Date('2026-08-01T00:00:00'), endDate: new Date('2026-11-01T23:59:59') };
const base: MetricFilters = { dateRange: RANGE, useWeighted: false, normalizeByLoad: false };

function req(id: string, overrides: Partial<Requisition> = {}): Requisition {
  return {
    req_id: id, req_title: `Role ${id}`, status: RequisitionStatus.Open, recruiter_id: 'rec-1', hiring_manager_id: HM,
    business_unit: 'Sales', opened_at: new Date('2026-07-01'), closed_at: null, ...overrides,
  } as Requisition;
}
const row = (r: Requisition): OpenReqRow => ({ req: r, openings: [], remaining: 1, capacityKnown: true, applications: [], stages: [], lastMovement: null, lastActivity: null, movementBusinessDays: null, signals: [], condition: 'No detected issues', managerIds: [HM], ownershipVerified: true });
const ids = (reqs: Requisition[]) => reqs.map(r => r.req_id);

describe('reqsManagedBy', () => {
  it('takes every role they manage, listed first or among several, any status', () => {
    const reqs = [
      req('first'),
      req('co', { hiring_manager_id: 'gh-hm-2', raw_data: { hiring_manager_ids: ['gh-hm-2', HM] } }),
      req('closed', { status: RequisitionStatus.Closed, closed_at: new Date('2026-09-01') }),
      req('other', { hiring_manager_id: 'gh-hm-2' }),
    ];
    expect(ids(reqsManagedBy(reqs, HM))).toEqual(['first', 'co', 'closed']);
  });
});

describe('outcomeScopeReqs', () => {
  const reqs = [req('sales'), req('eng', { business_unit: 'Eng' }), req('closed', { status: RequisitionStatus.Closed, closed_at: new Date('2026-09-01') })];

  it('never reads the Hiring managers filter, even one naming someone else', () => {
    const otherHm = { ...base, hiringManagerIds: ['gh-hm-2'] };
    expect(ids(outcomeScopeReqs(reqs, otherHm, null))).toEqual(['sales', 'eng', 'closed']);
    expect(withoutHiringManagerFilter(otherHm).hiringManagerIds).toBeUndefined();
  });

  it('keeps the other dimension filters, closed roles included', () => {
    expect(ids(outcomeScopeReqs(reqs, { ...base, businessUnits: ['Sales'] }, null))).toEqual(['sales', 'closed']);
  });

  it('keeps a lock, a lock on Hiring managers included', () => {
    expect(ids(outcomeScopeReqs(reqs, base, { businessUnits: ['Eng'] }))).toEqual(['eng']);
    expect(ids(outcomeScopeReqs(reqs, { ...base, hiringManagerIds: ['gh-hm-2'] }, { hiringManagerIds: ['gh-hm-2'] }))).toEqual([]);
  });
});

describe('waitingScopeReqs (the Hiring managers page\'s rows for this person)', () => {
  it('takes the roles where they are listed first, open in the range or with no open date', () => {
    const reqs = [
      req('in'),
      req('no-date', { opened_at: null }),
      req('closed-before', { status: RequisitionStatus.Closed, closed_at: new Date('2026-07-15') }),
      req('opened-after', { opened_at: new Date('2026-11-20') }),
      req('co', { hiring_manager_id: 'gh-hm-2', raw_data: { hiring_manager_ids: ['gh-hm-2', HM] } }),
    ];
    expect(ids(waitingScopeReqs(reqs, HM, { ...base, hiringManagerIds: ['gh-hm-2'] }, null, null))).toEqual(['in', 'no-date']);
  });

  it('reads the Recruiters filter by owner or by a credited candidate', () => {
    const reqs = [req('owned', { recruiter_id: 'rec-2' }), req('credited', { recruiter_id: 'rec-1' }), req('neither')];
    const candidates = [{ candidate_id: 'c1', req_id: 'credited', recruiter_id: 'rec-2', attributed_recruiter_id: 'rec-2' }] as unknown as Candidate[];
    const credited = reqsWithCreditedCandidates(candidates, reqs, ['rec-2']);
    expect(credited && [...credited]).toEqual(['credited']);
    expect(ids(waitingScopeReqs(reqs, HM, { ...base, recruiterIds: ['rec-2'] }, credited, null))).toEqual(['owned', 'credited']);
    expect(reqsWithCreditedCandidates(candidates, reqs, undefined)).toBeNull();
  });

  it('keeps the dimension filters and the lock', () => {
    const reqs = [req('sales'), req('eng', { business_unit: 'Eng' })];
    expect(ids(waitingScopeReqs(reqs, HM, { ...base, businessUnits: ['Eng'] }, null, null))).toEqual(['eng']);
    expect(ids(waitingScopeReqs(reqs, HM, base, null, { businessUnits: ['Sales'] }))).toEqual(['sales']);
  });
});

describe('the friction readings under a lock', () => {
  const reqs = [req('sales'), req('eng', { business_unit: 'Eng' }), req('old', { business_unit: 'Eng', status: RequisitionStatus.Closed, closed_at: new Date('2026-06-01') })];

  it('covers the roles where they are listed first that were open in the range, whatever the filters', () => {
    expect(ids(frictionScopeReqs(reqs, HM, RANGE))).toEqual(['sales', 'eng']);
  });

  it('is shown to a member only when every role it covers is inside the lock', () => {
    expect(frictionOutsideLock(reqs, HM, RANGE, null)).toBe(false);
    expect(frictionOutsideLock(reqs, HM, RANGE, { businessUnits: ['Sales'] })).toBe(true);
    expect(frictionOutsideLock(reqs, HM, RANGE, { businessUnits: ['Sales', 'Eng'] })).toBe(false);
    // A role outside the range is not in the readings, so it does not hide them.
    expect(frictionOutsideLock([reqs[0], reqs[2]], HM, RANGE, { businessUnits: ['Sales'] })).toBe(false);
  });
});

describe('their open roles', () => {
  it('leaves review queues out, as Open Req Status lists hiring roles', () => {
    const config = { ...DEFAULT_CONFIG, requisitionPurposes: { queue: 'review_queue' as const } };
    expect(hiringRoleRows([row(req('role')), row(req('queue'))], config).map(r => r.req.req_id)).toEqual(['role']);
  });

  it('counts a role on hold apart, as Open Req Status and Leader View do: listed, not counted as open', () => {
    const rows = [row(req('open')), { ...row(req('paused', { status: RequisitionStatus.OnHold })), condition: 'Paused' as const }, row(req('other'))];
    const { open, onHold } = splitOnHold(rows);
    expect(open.map(r => r.req.req_id)).toEqual(['open', 'other']);
    expect(onHold.map(r => r.req.req_id)).toEqual(['paused']);
  });

  it('names their departments as Leader View groups them: trimmed, A to Z, none recorded last', () => {
    const rows = [req('a', { business_unit: ' Sales ' }), req('b', { business_unit: 'Eng' }), req('c', { business_unit: null }), req('d', { business_unit: 'Sales' }), req('e', { business_unit: '  ' })].map(row);
    expect(departmentsOf(rows)).toEqual(['Eng', 'Sales', NO_TEAM]);
  });
});

describe('scorecardsOwedBy', () => {
  const card = (candidateId: string, reqId: string, interviewerId: string | null): ScorecardChaseRow => ({ candidateId, reqId, eventId: `e-${candidateId}`, stage: 'ONSITE', interviewAt: 0, daysWaiting: 3, interviewerId, interviewName: null, chaserId: 'rec-1' });
  const reqById = new Map([['sales', req('sales')], ['eng', req('eng', { business_unit: 'Eng' })]]);
  const owed = [card('c1', 'sales', HM), card('c2', 'eng', HM), card('c3', 'sales', 'gh-hm-2'), card('c4', 'sales', null)];

  it('keeps their own cards, on any role', () => {
    expect(scorecardsOwedBy(owed, HM, reqById, null).map(c => c.candidateId)).toEqual(['c1', 'c2']);
  });

  it('keeps only roles inside a lock', () => {
    expect(scorecardsOwedBy(owed, HM, reqById, { businessUnits: ['Eng'] }).map(c => c.candidateId)).toEqual(['c2']);
  });
});
