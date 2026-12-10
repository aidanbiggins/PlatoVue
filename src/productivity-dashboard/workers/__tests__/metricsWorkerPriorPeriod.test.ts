// The Worker skips the prior period when it would start before the admin data
// window: nothing before the window was loaded, so a comparison there would
// read missing rows as a quiet period. The main thread sends the window's
// first whole day with the message; with none, the prior period is kept.

import { DEFAULT_CONFIG } from '../../types/config';
import {
  Candidate,
  CandidateDisposition,
  CanonicalStage,
  MetricFilters,
  Requisition,
  RequisitionStatus,
  User,
} from '../../types';

// Current range: 1 April to 30 June 2026. Its prior period runs from
// 31 December 2025 to 31 March 2026.
const RANGE_START = new Date(2026, 3, 1);
const RANGE_END = new Date(2026, 5, 30, 23, 59, 59, 999);
const IN_RANGE = new Date(2026, 4, 15);
const IN_PRIOR = new Date(2026, 1, 15);

const FILTERS: MetricFilters = {
  dateRange: { startDate: RANGE_START, endDate: RANGE_END },
  useWeighted: false,
  normalizeByLoad: false,
};

const REQUISITIONS = [{
  req_id: 'REQ-1',
  req_title: 'Engineer',
  recruiter_id: 'rec-1',
  hiring_manager_id: 'hm-1',
  status: RequisitionStatus.Open,
  function: 'Engineering',
  job_family: 'Software',
  level: 'IC3',
  location_region: 'NA',
  location_type: 'Remote',
  opened_at: new Date(2025, 10, 1),
  closed_at: null,
} as unknown as Requisition];

function hire(id: string, at: Date): Candidate {
  return {
    candidate_id: id,
    name: null,
    req_id: 'REQ-1',
    source: 'Referral',
    applied_at: new Date(2025, 11, 1),
    first_contacted_at: null,
    current_stage: CanonicalStage.HIRED,
    current_stage_entered_at: null,
    attributed_recruiter_id: 'rec-1',
    disposition: CandidateDisposition.Hired,
    is_hire: true,
    hired_at: at,
    offer_extended_at: at,
    offer_accepted_at: at,
  } as unknown as Candidate;
}

// The data's first record, before the prior period starts: with no admin
// window, the prior is kept only when it starts on or after this.
const BEFORE_PRIOR = new Date(2025, 10, 15);
const CANDIDATES = [hire('c-now', IN_RANGE), hire('c-prior', IN_PRIOR), hire('c-archive', BEFORE_PRIOR)];
const USERS = [{ user_id: 'rec-1', name: 'rec-1', role: 'recruiter', team: null, recruiter_status: 'active' } as User];

/** Drive the real Worker module and return its 'overview-complete' payload. */
function runWorker(dataWindowStart: number | null | undefined, candidates: Candidate[] = CANDIDATES): any {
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

  jest.isolateModules(() => { require('../metrics.worker'); });
  expect(handler).toBeTruthy();

  handler!({
    data: {
      type: 'calculate',
      id: 'prior',
      datasetVersion: 'v1',
      requisitions: REQUISITIONS.map(r => ({ ...r })),
      candidates: candidates.map(c => ({ ...c })),
      events: [],
      users: USERS,
      config: DEFAULT_CONFIG,
      filters: { ...FILTERS, dateRange: { ...FILTERS.dateRange } },
      selectedRecruiterId: null,
      ...(dataWindowStart === undefined ? {} : { dataWindowStart }),
    },
  });

  const complete = posted.find(m => m.type === 'overview-complete');
  expect(complete).toBeTruthy();
  return complete.data;
}

describe('metrics Worker: prior period and the admin data window', () => {
  it('skips the prior period when it would start before the window', () => {
    const overview = runWorker(new Date(2026, 2, 1).getTime());
    expect(overview.priorPeriod).toBeUndefined();
    expect(overview.recruiterPriorPeriods).toBeUndefined();
  });

  it('keeps the prior period when it starts inside the window', () => {
    const overview = runWorker(new Date(2025, 11, 1).getTime());
    expect(overview.priorPeriod).toBeDefined();
    expect(overview.priorPeriod.hires).toBe(1);
  });

  it('keeps the prior period with no window', () => {
    expect(runWorker(null).priorPeriod).toBeDefined();
    expect(runWorker(undefined).priorPeriod).toBeDefined();
  });

  it('with no window, skips a prior that starts before the data\'s first hire or offer', () => {
    const fromPrior = CANDIDATES.filter(c => c.candidate_id !== 'c-archive');
    expect(runWorker(null, fromPrior).priorPeriod).toBeUndefined();
    // An admin window decides on its own.
    expect(runWorker(new Date(2025, 11, 1).getTime(), fromPrior).priorPeriod).toBeDefined();
  });
});
