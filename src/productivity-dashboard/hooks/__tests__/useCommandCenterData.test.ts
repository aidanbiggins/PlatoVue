import { renderHook, waitFor } from '@testing-library/react';
import { useCommandCenterData } from '../useCommandCenterData';
import { useAccountActionStates } from '../useAccountActionStates';
import { generateActionId } from '../../types/actionTypes';
import { setActionStateBackend } from '../../services/actionStateStore';
import { setActionStateScope } from '../../services/actionStateCache';
import type { DashboardState } from '../../types';
import {
  Candidate,
  CandidateDisposition,
  CanonicalStage,
  Requisition,
  RequisitionStatus,
} from '../../types';
import { DEFAULT_CONFIG } from '../../types/config';

// Signed out by default (the old per-dataset store); one test signs in.
let mockAuth: { currentOrg: { id: string } | null; user: { id: string } | null } = { currentOrg: null, user: null };
jest.mock('../../../contexts/AuthContext', () => ({ useAuth: () => mockAuth }));

const WINDOW_START = new Date('2026-01-01T00:00:00Z');
const WINDOW_END = new Date('2026-03-31T23:59:59Z');
const BEFORE_WINDOW = new Date('2025-06-01T00:00:00Z');
const IN_WINDOW = new Date('2026-02-01T00:00:00Z');

function req(overrides: Partial<Requisition> & { req_id: string }): Requisition {
  return {
    req_title: 'Engineer',
    recruiter_id: 'rec-1',
    hiring_manager_id: 'hm-1',
    status: RequisitionStatus.Open,
    function: 'Engineering',
    job_family: 'Software',
    level: 'IC3',
    location_region: 'NA',
    opened_at: BEFORE_WINDOW,
    closed_at: null,
    ...overrides,
  } as Requisition;
}

function cand(overrides: Partial<Candidate> & { candidate_id: string }): Candidate {
  return {
    name: null,
    req_id: 'REQ-1',
    source: 'Referral',
    applied_at: IN_WINDOW,
    first_contacted_at: null,
    current_stage: CanonicalStage.APPLIED,
    current_stage_entered_at: null,
    disposition: CandidateDisposition.Active,
    hired_at: null,
    offer_extended_at: null,
    offer_accepted_at: null,
    ...overrides,
  } as Candidate;
}

function makeState(
  requisitions: Requisition[],
  candidates: Candidate[],
  filterOverrides: Partial<DashboardState['filters']> = {}
): DashboardState {
  return {
    dataStore: {
      requisitions,
      candidates,
      events: [],
      users: [],
      config: DEFAULT_CONFIG,
      lastImportAt: null,
      importSource: null,
    },
    filters: {
      dateRange: { startDate: WINDOW_START, endDate: WINDOW_END },
      useWeighted: false,
      normalizeByLoad: false,
      ...filterOverrides,
    },
    overview: null,
    hmFriction: [],
    ccWorkerData: null,
    workerCCDone: false,
  } as unknown as DashboardState;
}

describe('useCommandCenterData — pending offers', () => {
  it('counts an offer as active only while the candidate has not decided', () => {
    const state = makeState(
      [req({ req_id: 'REQ-1' })],
      [
        cand({ candidate_id: 'c1', offer_extended_at: IN_WINDOW }),                                              // still out
        cand({ candidate_id: 'c2', offer_extended_at: IN_WINDOW, offer_declined_at: IN_WINDOW }),                // candidate declined
        cand({ candidate_id: 'c3', offer_extended_at: IN_WINDOW, withdrawn_at: IN_WINDOW, disposition: CandidateDisposition.Withdrawn }), // withdrew after the offer
        cand({ candidate_id: 'c4', offer_extended_at: IN_WINDOW, offer_accepted_at: IN_WINDOW, hired_at: IN_WINDOW, disposition: CandidateDisposition.Hired }),
        // The company rejected the application with the offer still out:
        // closed without a decision. Nobody is awaiting one; the tile used to count it.
        cand({ candidate_id: 'c5', offer_extended_at: IN_WINDOW, rejected_at: IN_WINDOW, disposition: CandidateDisposition.Rejected }),
      ]
    );
    const { result } = renderHook(() => useCommandCenterData(state, 0));
    expect(result.current.activeOffersCount).toBe(1);
    // The forecast scores the same offer, and only that offer.
    expect(result.current.expectedHiresResult.perOffer.map(p => p.candidateId)).toEqual(['c1']);
  });

  it('scores a filtered recruiter\'s pending offer on history that sits on other recruiters\' reqs', () => {
    // Five decided offers for hm-1 on rec-2's req; the pending offer is on
    // rec-1's req with the same hiring manager. Filtering to rec-1 used to
    // hand only rec-1's req to the model, which then found no history.
    const history = Array.from({ length: 5 }, (_, i) => cand({
      candidate_id: `h${i}`, req_id: 'REQ-2', offer_extended_at: BEFORE_WINDOW, offer_accepted_at: BEFORE_WINDOW, hired_at: BEFORE_WINDOW, disposition: CandidateDisposition.Hired,
    }));
    const state = makeState(
      [req({ req_id: 'REQ-1', recruiter_id: 'rec-1' }), req({ req_id: 'REQ-2', recruiter_id: 'rec-2' })],
      [...history, cand({ candidate_id: 'p', req_id: 'REQ-1', offer_extended_at: IN_WINDOW })],
      { recruiterIds: ['rec-1'] }
    );
    const { result } = renderHook(() => useCommandCenterData(state, 0));
    expect(result.current.expectedHiresResult.perOffer).toEqual([expect.objectContaining({ candidateId: 'p', dimension: 'hm_level', rate: 1, sampleSize: 5 })]);
  });
});

describe('useCommandCenterData — recruiter attribution', () => {
  it('selects candidates by credited recruiter, not by who owns the req now', () => {
    // REQ-1 was reassigned to rec-2, but rec-1 is still the credited
    // recruiter on c1's application.
    const state = makeState(
      [req({ req_id: 'REQ-1', recruiter_id: 'rec-2' })],
      [
        cand({ candidate_id: 'c1', attributed_recruiter_id: 'rec-1', offer_extended_at: IN_WINDOW, offer_accepted_at: IN_WINDOW }),
        cand({ candidate_id: 'c2', attributed_recruiter_id: 'rec-2', offer_extended_at: IN_WINDOW }),
      ],
      { recruiterIds: ['rec-1'] }
    );

    const { result } = renderHook(() => useCommandCenterData(state, 0));
    expect(result.current.filteredCandidates.map(c => c.candidate_id)).toEqual(['c1']);
    // rec-1's own offer cohort: c1 accepted, so nothing is pending; c2's open
    // offer belongs to rec-2 and is out of scope.
    expect(result.current.activeOffersCount).toBe(0);
    expect(result.current.expectedHiresResult.pendingOfferCount).toBe(0);
  });
});

describe('useCommandCenterData — master filters scope actions and bottlenecks', () => {
  const pending = (reqId: string, hm: string) => ({
    actionType: 'FEEDBACK_DUE', hmUserId: hm, hmName: hm, reqId, reqTitle: reqId, candidateId: `c-${reqId}`, candidateName: '',
    triggerDate: IN_WINDOW, daysWaiting: 10, daysOverdue: 8, suggestedAction: 'Chase',
  });
  const friction = (hmId: string) => ({
    hmId, hmName: hmId, feedbackLatencyMedian: 96, decisionLatencyMedian: 24, hmWeight: 1.3,
    composition: { totalLatencyHours: 120, activeTimeHours: 10, timeTaxPercent: 50, stageBreakdown: { sourcingHours: 0, screeningHours: 0, hmReviewHours: 0, interviewHours: 0, feedbackHours: 96, decisionHours: 24 } },
  });

  it('shows only actions and hiring managers on reqs the filters keep', () => {
    const state = makeState(
      [
        req({ req_id: 'REQ-BETA', business_unit: 'BETA', hiring_manager_id: 'hm-beta' }),
        req({ req_id: 'REQ-OTHER', business_unit: 'Shared Services', hiring_manager_id: 'hm-other' }),
      ],
      [],
      { businessUnits: ['BETA'] }
    );
    (state as any).ccWorkerData = { pendingActions: [pending('REQ-BETA', 'hm-beta'), pending('REQ-OTHER', 'hm-other')] };
    (state as any).hmFriction = [friction('hm-beta'), friction('hm-other')];

    const { result } = renderHook(() => useCommandCenterData(state, 0));
    expect(result.current.openActions.map(a => a.req_id)).toEqual(['REQ-BETA']);
    const named = result.current.bottlenecks.filter(b => b.id.startsWith('hm-slow')).map(b => b.name);
    expect(named).toContain('Slow HM feedback · hm-beta');
    expect(named).not.toContain('Slow HM feedback · hm-other');
  });

  it('keeps every action and hiring manager when no dimension filter is set', () => {
    const state = makeState(
      [req({ req_id: 'REQ-BETA', business_unit: 'BETA', hiring_manager_id: 'hm-beta' }), req({ req_id: 'REQ-OTHER', business_unit: 'Shared Services', hiring_manager_id: 'hm-other' })],
      []
    );
    (state as any).ccWorkerData = { pendingActions: [pending('REQ-BETA', 'hm-beta'), pending('REQ-OTHER', 'hm-other')] };
    (state as any).hmFriction = [friction('hm-beta'), friction('hm-other')];
    const { result } = renderHook(() => useCommandCenterData(state, 0));
    expect(result.current.openActions.map(a => a.req_id).sort()).toEqual(['REQ-BETA', 'REQ-OTHER']);
  });
});

describe('useCommandCenterData — Mark done saved to the account', () => {
  const pending = (reqId: string, hm: string) => ({
    actionType: 'FEEDBACK_DUE', hmUserId: hm, hmName: hm, reqId, reqTitle: reqId, candidateId: `c-${reqId}`, candidateName: '',
    triggerDate: IN_WINDOW, daysWaiting: 10, daysOverdue: 8, suggestedAction: 'Chase',
  });
  afterEach(() => {
    mockAuth = { currentOrg: null, user: null };
    setActionStateScope(null);
    setActionStateBackend(null);
    localStorage.clear();
  });

  it('hides an action the account holds as done once the account answers', async () => {
    const doneId = generateActionId('HIRING_MANAGER', 'hm-beta', 'REQ-BETA', 'FEEDBACK_DUE');
    setActionStateBackend({
      fetch: async () => ({ ok: true, value: [{ action_id: doneId, status: 'DONE', updated_at: '2026-12-20T00:00:00.000Z' }] }),
      upsert: async () => ({ ok: true, value: undefined }),
    });
    mockAuth = { currentOrg: { id: 'org-1' }, user: { id: 'user-1' } };
    const state = makeState(
      [req({ req_id: 'REQ-BETA', hiring_manager_id: 'hm-beta' }), req({ req_id: 'REQ-OTHER', hiring_manager_id: 'hm-other' })],
      []
    );
    (state as any).ccWorkerData = { pendingActions: [pending('REQ-BETA', 'hm-beta'), pending('REQ-OTHER', 'hm-other')] };
    // The shell sets the member and reads the account (AppLayoutV2); Command Center reads the result.
    const { result } = renderHook(() => {
      useAccountActionStates('dataset_test');
      return useCommandCenterData(state, 0);
    });
    await waitFor(() => expect(result.current.openActions.map(a => a.req_id)).toEqual(['REQ-OTHER']));
  });
});

describe('hiring-manager filter scope', () => {
  it('keeps a requisition whose selected manager is a secondary assignee, as every other boundary does', () => {
    const shared = req({ req_id: 'R-SHARED', hiring_manager_id: 'gh-hm-1', raw_data: { hiring_manager_ids: ['gh-hm-1', 'gh-hm-2'] } } as Partial<Requisition> & { req_id: string });
    const other = req({ req_id: 'R-OTHER', hiring_manager_id: 'gh-hm-9', raw_data: { hiring_manager_ids: ['gh-hm-9'] } } as Partial<Requisition> & { req_id: string });
    const state = makeState([shared, other], [cand({ candidate_id: 'c1', req_id: 'R-SHARED' })], { hiringManagerIds: ['gh-hm-2'] });
    const { result } = renderHook(() => useCommandCenterData(state, 0));
    expect(result.current.filteredRequisitions.map(r => r.req_id)).toEqual(['R-SHARED']);
    expect(result.current.filteredCandidates.map(c => c.candidate_id)).toEqual(['c1']);
  });
});

// With no workload model the capacity panel falls back to the recruiter rows
// and prints "N open reqs". activeReqLoad is the Productivity index divisor,
// the reqs active in the window: with a past range it leaves out reqs opened
// after the range, and it counts reqs closed inside it. The panel means open
// today, as the workload path counts it.
describe('team capacity fallback: open reqs are open today', () => {
  it('reads each recruiter\'s open-today count, not the window\'s req load', () => {
    const state = makeState([], []);
    (state as any).overview = {
      recruiterSummaries: [
        { recruiterId: 'rec-1', recruiterName: 'Rec One', team: 'Core', activeReqLoad: 3, aging: { openReqCount: 1 } },
        { recruiterId: 'rec-2', recruiterName: 'Rec Two', team: 'Core', activeReqLoad: 0, aging: { openReqCount: 4 } },
      ],
    };
    const { result } = renderHook(() => useCommandCenterData(state, 0));
    expect(result.current.teamCapacity).toEqual([expect.objectContaining({ team: 'Core', headcount: 2, openReqs: 5 })]);
    expect(result.current.recruiterDetails.map(r => [r.recruiterId, r.openReqs])).toEqual([['rec-1', 1], ['rec-2', 4]]);
  });
});
