// The prior period, end to end: the Worker and the main thread build the same
// prior figures, over the right window, averaging the right people.
//
// Regressions, each visible in this fixture:
// - the prior window ended a whole day before the current one started, so a
//   hire 12 hours before the current window counted in neither;
// - a past window's req load counted every req open today, including reqs
//   opened after that window ended (rec-a's REQ-A2, rec-z's REQ-Z1);
// - the prior Productivity index averaged only current-board recruiters with a
//   prior row: rec-y (prior board only) was left out, rec-z (no prior load, no
//   outcome) was averaged in as 0, and rec-x (prior load, no outcome, req
//   since closed) read as unknown instead of a measured 0.

import { renderHook, act } from '@testing-library/react';
import { useMetricsCalculation } from '../useMetricsCalculation';
import { calculateAllComplexityScores, calculateHMFrictionMetrics, createHMWeightsMap } from '../../services/complexityScoring';
import { DEFAULT_CONFIG } from '../../types/config';
import {
  Candidate,
  CandidateDisposition,
  CanonicalStage,
  DashboardState,
  MetricFilters,
  Requisition,
  RequisitionStatus,
  User,
} from '../../types';
import type { DashboardAction } from '../useDashboardContext';

// No Worker in Jest — the hook takes its main-thread path.
jest.mock('../../workers/metricsWorkerLoader', () => ({
  getMetricsWorker: jest.fn(() => null),
  terminateMetricsWorker: jest.fn(),
}));

// The services barrel can't be loaded in Jest (import.meta.url in
// forecastingService), so assemble it from the real modules the hook uses.
// calculateRecruiterSummaries is wrapped (a plain function: CRA resets jest.fn
// implementations) so a test can read what each call was given.
const mockSummaryCalls: unknown[][] = [];
jest.mock('../../services', () => {
  const engine = jest.requireActual('../../services/metricsEngine');
  return {
    ...engine,
    ...jest.requireActual('../../services/stageNormalization'),
    ...jest.requireActual('../../services/complexityScoring'),
    ...jest.requireActual('../../services/qualityMetrics'),
    calculateRecruiterSummaries: (...args: unknown[]) => {
      mockSummaryCalls.push(args);
      return engine.calculateRecruiterSummaries(...args);
    },
  };
});

// The current window starts mid-morning, as the "last 90 days" preset does.
const START = new Date('2026-04-01T09:30:00Z');
const END = new Date('2026-06-30T23:59:59.999Z');
const FILTERS: MetricFilters = {
  dateRange: { startDate: START, endDate: END },
  useWeighted: false,
  normalizeByLoad: false,
};

const LONG_AGO = new Date('2025-06-01T00:00:00Z');
const IN_PRIOR = new Date('2026-02-15T00:00:00Z');
const GAP = new Date(START.getTime() - 12 * 60 * 60 * 1000);
const OPENED_IN_CURRENT = new Date('2026-04-10T00:00:00Z');
const IN_CURRENT = new Date('2026-05-15T00:00:00Z');

function req(overrides: Partial<Requisition> & { req_id: string; recruiter_id: string }): Requisition {
  return {
    req_title: 'Engineer',
    hiring_manager_id: 'hm-1',
    status: RequisitionStatus.Open,
    function: 'Engineering',
    job_family: 'Software',
    level: 'IC5',
    location_region: 'NA',
    location_type: 'Remote',
    opened_at: LONG_AGO,
    closed_at: null,
    ...overrides,
  } as Requisition;
}

function closed(at: Date): Partial<Requisition> {
  return { status: RequisitionStatus.Closed, inferred_status: 'closed', closed_at: at } as Partial<Requisition>;
}

const REQUISITIONS = [
  req({ req_id: 'REQ-A1', recruiter_id: 'rec-a' }),
  req({ req_id: 'REQ-A2', recruiter_id: 'rec-a', opened_at: OPENED_IN_CURRENT }),
  req({ req_id: 'REQ-X1', recruiter_id: 'rec-x', ...closed(new Date('2026-04-20T00:00:00Z')) }),
  req({ req_id: 'REQ-Y1', recruiter_id: 'rec-y', ...closed(new Date('2026-02-25T00:00:00Z')) }),
  req({ req_id: 'REQ-Z1', recruiter_id: 'rec-z', opened_at: OPENED_IN_CURRENT }),
];

/** A hire credited to `recruiter`, its offer extended the same day. */
function hire(id: string, reqId: string, recruiter: string, at: Date): Candidate {
  return {
    candidate_id: id,
    name: null,
    req_id: reqId,
    source: 'Referral',
    applied_at: LONG_AGO,
    first_contacted_at: null,
    current_stage: CanonicalStage.HIRED,
    current_stage_entered_at: null,
    attributed_recruiter_id: recruiter,
    disposition: CandidateDisposition.Hired,
    is_hire: true,
    hired_at: at,
    offer_extended_at: at,
    offer_accepted_at: at,
  } as unknown as Candidate;
}

const CANDIDATES = [
  hire('a-prior', 'REQ-A1', 'rec-a', IN_PRIOR),
  hire('a-gap', 'REQ-A1', 'rec-a', GAP),
  hire('a-now', 'REQ-A1', 'rec-a', IN_CURRENT),
  hire('x-now', 'REQ-X1', 'rec-x', new Date('2026-04-15T00:00:00Z')),
  hire('y-prior', 'REQ-Y1', 'rec-y', IN_PRIOR),
  hire('z-now', 'REQ-Z1', 'rec-z', IN_CURRENT),
  // The data's first record, long before either window: with no admin data
  // window, a prior is offered only when it starts on or after this.
  hire('y-archive', 'REQ-Y1', 'rec-y', LONG_AGO),
];
/** The same rows with nothing recorded before the prior window starts. */
const CANDIDATES_FROM_IN_PRIOR = CANDIDATES.filter(c => c.candidate_id !== 'y-archive');

const USERS = ['rec-a', 'rec-x', 'rec-y', 'rec-z'].map(id =>
  ({ user_id: id, name: id, role: 'recruiter', team: null, recruiter_status: 'active' }) as User
);

function clone<T>(rows: T[]): T[] {
  return rows.map(r => ({ ...r })) as T[];
}

function createState(users: User[] = USERS, candidates: Candidate[] = CANDIDATES): DashboardState {
  return {
    dataStore: {
      requisitions: clone(REQUISITIONS),
      candidates: clone(candidates),
      events: [],
      users,
      config: DEFAULT_CONFIG,
      dataHealth: {
        candidatesMissingFirstContact: { count: 0, percentage: 0 },
        eventsMissingActor: { count: 0, percentage: 0 },
        reqsMissingLevel: { count: 0, percentage: 0 },
        reqsMissingJobFamily: { count: 0, percentage: 0 },
        unmappedStagesCount: 0,
        overallHealthScore: 100,
        lowConfidenceMetrics: [],
      },
      lastImportAt: IN_CURRENT,
      importSource: 'csv',
    },
    filters: FILTERS,
    overview: null,
    selectedRecruiterId: null,
    recruiterDetail: null,
    hmFriction: [],
    qualityMetrics: null,
    weeklyTrends: [],
    isLoading: false,
    loadingState: {} as any,
    loadingStatus: null,
    error: null,
    ccWorkerData: null,
    workerCCDone: false,
  } as unknown as DashboardState;
}

const delay = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

async function runMainThread(users: User[] = USERS, candidates: Candidate[] = CANDIDATES): Promise<any> {
  const dispatch = jest.fn();
  renderHook(() => useMetricsCalculation(createState(users, candidates), dispatch));
  await act(async () => { await delay(1500); });
  const overviews = dispatch.mock.calls
    .filter(([a]: [DashboardAction]) => a.type === 'SET_OVERVIEW')
    .map(([a]: [any]) => a.payload);
  return overviews[overviews.length - 1];
}

function runWorker(users: User[] = USERS, summaryCalls?: unknown[][], candidates: Candidate[] = CANDIDATES): any {
  let handler: ((e: any) => void) | null = null;
  const posted: any[] = [];
  Object.defineProperty(global, 'self', {
    configurable: true,
    writable: true,
    value: {
      addEventListener: (_type: string, h: (e: any) => void) => { handler = h; },
      removeEventListener: () => {},
      postMessage: (m: any) => posted.push(m),
    },
  });
  jest.isolateModules(() => {
    if (summaryCalls) {
      jest.doMock('../../services/metricsEngine', () => {
        const engine = jest.requireActual('../../services/metricsEngine');
        return {
          ...engine,
          calculateRecruiterSummaries: (...args: unknown[]) => {
            summaryCalls.push(args);
            return engine.calculateRecruiterSummaries(...args);
          },
        };
      });
    }
    require('../../workers/metrics.worker');
  });
  expect(handler).toBeTruthy();
  handler!({
    data: {
      type: 'calculate',
      id: 'prior-parity',
      datasetVersion: 'v1',
      requisitions: clone(REQUISITIONS),
      candidates: clone(candidates),
      events: [],
      users,
      config: DEFAULT_CONFIG,
      filters: { ...FILTERS, dateRange: { ...FILTERS.dateRange } },
      selectedRecruiterId: null,
    },
  });
  const complete = posted.find(m => m.type === 'overview-complete');
  expect(complete).toBeTruthy();
  return complete.data;
}

/** Every req here weighs the same: IC5, remote, one hiring manager. */
function reqWeight(): number {
  const reqs = clone(REQUISITIONS);
  const hmWeights = createHMWeightsMap(calculateHMFrictionMetrics(reqs, [], USERS, FILTERS, DEFAULT_CONFIG));
  return calculateAllComplexityScores(reqs, hmWeights, DEFAULT_CONFIG).get('REQ-A1')!;
}

describe('prior period: Worker vs main thread', () => {
  it('builds the same prior figures on both paths', async () => {
    const main = await runMainThread();
    const worker = runWorker();
    expect(main.priorPeriod).toBeDefined();
    expect(main.priorPeriod).toEqual(worker.priorPeriod);
    expect(main.recruiterPriorPeriods).toEqual(worker.recruiterPriorPeriods);
  });

  it('offers no prior on either path when the data starts inside the prior window', async () => {
    // The first hire (Feb 15) is after the prior quarter starts (early Jan):
    // the prior would compare against weeks the data does not cover.
    const main = await runMainThread(USERS, CANDIDATES_FROM_IN_PRIOR);
    const worker = runWorker(USERS, undefined, CANDIDATES_FROM_IN_PRIOR);
    expect(main.priorPeriod).toBeUndefined();
    expect(worker.priorPeriod).toBeUndefined();
  });
});

describe('prior period: window, load and population', () => {
  const c = reqWeight();
  const m = DEFAULT_CONFIG.thresholds.offerMultiplier;
  // Index = (weighted hires + half the weighted offers) / (active load + 1),
  // each offer already weighed by the offer multiplier.
  const index = (hires: number, offers: number, load: number) => (hires * c + 0.5 * offers * c * m) / (load + 1);

  it('counts the hire 12 hours before the current window in the prior period', () => {
    const overview = runWorker();
    // a-prior, a-gap and y-prior.
    expect(overview.priorPeriod.hires).toBe(3);
    expect(overview.recruiterPriorPeriods['rec-a'].hires).toBe(2);
  });

  it('divides by the reqs active in the prior window, not every req open today', () => {
    const overview = runWorker();
    // rec-a: REQ-A1 only; REQ-A2 opened after the prior window ended.
    expect(overview.recruiterPriorPeriods['rec-a'].avgProductivity).toBeCloseTo(index(2, 2, 1), 10);
  });

  it('averages the prior window\'s own board: rec-a and rec-y', () => {
    const overview = runWorker();
    // The current board is rec-a, rec-x and rec-z; rec-y is on the prior board only.
    expect(overview.recruiterSummaries.map((s: any) => s.recruiterId).sort()).toEqual(['rec-a', 'rec-x', 'rec-z']);
    expect(overview.priorPeriod.avgProductivity).toBeCloseTo((index(2, 2, 1) + index(1, 1, 1)) / 2, 10);
  });

  it('scores rec-x a measured 0 and leaves rec-z unmeasured', () => {
    const overview = runWorker();
    // rec-x: REQ-X1 was active in the prior window (closed since), no outcome there.
    expect(overview.recruiterPriorPeriods['rec-x'].avgProductivity).toBe(0);
    // rec-z: its only req opened after the prior window; no load, no outcome.
    expect(overview.recruiterPriorPeriods['rec-z'].avgProductivity).toBeNull();
  });

  it('leaves the current tile\'s rows as they were: a current window ends today', () => {
    const overview = runWorker();
    const byId = new Map<string, any>(overview.recruiterSummaries.map((s: any) => [s.recruiterId, s]));
    expect(byId.get('rec-a').activeReqLoad).toBe(2);
    expect(byId.get('rec-x').activeReqLoad).toBe(1);
    expect(byId.get('rec-z').activeReqLoad).toBe(1);
  });
});

// Req load is read from today's owner, so a recruiter who took a req over
// after the prior window scored a measured 0 there. One the ATS did not have
// until after that window (users.ats_created_at) has no prior index instead.
describe('prior period: a recruiter who joined the ATS after the prior window', () => {
  const joinedLate = USERS.map(u => (u.user_id === 'rec-x' ? { ...u, ats_created_at: new Date('2026-04-05T00:00:00Z') } : u));

  it('reads no prior index for them, on both paths', async () => {
    const main = await runMainThread(joinedLate);
    const worker = runWorker(joinedLate);
    expect(worker.recruiterPriorPeriods['rec-x'].avgProductivity).toBeNull();
    expect(main.recruiterPriorPeriods).toEqual(worker.recruiterPriorPeriods);
    // Nothing else moves: the team prior averages the prior board as before.
    expect(worker.priorPeriod).toEqual(runWorker().priorPeriod);
  });
});

// The stages the dataset records anyone reaching do not depend on the window,
// so the prior rows reuse the set the current rows were built with instead of
// scanning every candidate and event again.
describe('prior period: the recorded stages are asked once per run', () => {
  const recordedArg = (call: unknown[]) => call[10];

  it('passes the current run\'s set to the prior rows on the main thread', async () => {
    mockSummaryCalls.length = 0;
    await runMainThread();
    expect(mockSummaryCalls).toHaveLength(2);
    expect(recordedArg(mockSummaryCalls[0])).toBeInstanceOf(Set);
    expect(recordedArg(mockSummaryCalls[1])).toBe(recordedArg(mockSummaryCalls[0]));
  });

  it('passes the current run\'s set to the prior rows in the Worker', () => {
    const calls: unknown[][] = [];
    runWorker(USERS, calls);
    expect(calls).toHaveLength(2);
    expect(recordedArg(calls[0])).toBeInstanceOf(Set);
    expect(recordedArg(calls[1])).toBe(recordedArg(calls[0]));
  });
});
