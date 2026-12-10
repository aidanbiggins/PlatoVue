// The Worker and the main thread must build the SAME leaderboard rows.
//
// Both used to build the row list from `reqsByRecruiter.keys()`, so a hire
// credited to a recruiter who owns no open req never reached the UI and the
// leaderboard summed to less than the hires KPI above it. Both now call
// calculateRecruiterSummaries, which adds those recruiters and an explicit
// "Unattributed" residual row. This test drives the real Worker module and the
// real main-thread pipeline over one fixture and compares the rows.
//
// It also covers the outreach column: Greenhouse never syncs OUTREACH_SENT, so
// a dataset with no outreach event at all reports null (unknown), not 0.

import { renderHook, act } from '@testing-library/react';
import { useMetricsCalculation } from '../useMetricsCalculation';
import {
  UNATTRIBUTED_RECRUITER_ID,
  buildEventIndex,
  calculateRecruiterSummary,
  datasetRecordsOutreach,
} from '../../services/metricsEngine';
import { normalizeEventStages } from '../../services/stageNormalization';
import { calculateAllComplexityScores, calculateHMFrictionMetrics, createHMWeightsMap } from '../../services/complexityScoring';
import { DEFAULT_CONFIG } from '../../types/config';
import {
  Candidate,
  CandidateDisposition,
  CanonicalStage,
  DashboardState,
  Event,
  EventType,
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
jest.mock('../../services', () => ({
  ...jest.requireActual('../../services/metricsEngine'),
  ...jest.requireActual('../../services/stageNormalization'),
  ...jest.requireActual('../../services/complexityScoring'),
  ...jest.requireActual('../../services/qualityMetrics'),
}));

const WINDOW_START = new Date('2026-01-01T00:00:00Z');
const WINDOW_END = new Date('2026-03-31T23:59:59Z');
const IN_WINDOW = new Date('2026-02-01T00:00:00Z');
const BEFORE = new Date('2025-06-01T00:00:00Z');

const FILTERS: MetricFilters = {
  dateRange: { startDate: WINDOW_START, endDate: WINDOW_END },
  useWeighted: false,
  normalizeByLoad: false,
};

function req(overrides: Partial<Requisition> & { req_id: string }): Requisition {
  return {
    req_title: 'Engineer',
    recruiter_id: 'rec-owner',
    hiring_manager_id: 'hm-1',
    status: RequisitionStatus.Open,
    function: 'Engineering',
    job_family: 'Software',
    level: 'IC3',
    location_region: 'NA',
    location_type: 'Remote',
    opened_at: BEFORE,
    closed_at: null,
    ...overrides,
  } as Requisition;
}

function hire(id: string, reqId: string, credited: string | null): Candidate {
  return {
    candidate_id: id,
    name: null,
    req_id: reqId,
    source: 'Referral',
    applied_at: BEFORE,
    first_contacted_at: null,
    current_stage: CanonicalStage.HIRED,
    current_stage_entered_at: null,
    attributed_recruiter_id: credited,
    disposition: CandidateDisposition.Hired,
    is_hire: true,
    hired_at: IN_WINDOW,
    offer_extended_at: IN_WINDOW,
    offer_accepted_at: IN_WINDOW,
  } as unknown as Candidate;
}

function user(id: string, status: User['recruiter_status'] = 'active'): User {
  return { user_id: id, name: id, role: 'recruiter', team: null, recruiter_status: status } as User;
}

const REQUISITIONS = [
  req({ req_id: 'REQ-1', recruiter_id: 'rec-active' }),
  req({ req_id: 'REQ-2', recruiter_id: 'rec-active' }),
  // Owned by a recruiter with no open req and no outcome in the window: the
  // only way onto the detail pane is the fallback path, not a leaderboard row.
  req({
    req_id: 'REQ-3',
    recruiter_id: 'rec-quiet',
    status: RequisitionStatus.Closed,
    inferred_status: 'closed',
    closed_at: new Date('2025-09-01T00:00:00Z'),
  }),
  // Owned by a recruiter whose reqs are all closed. Owning a req at any time
  // is what makes someone recruiting staff, so their credited hire gets a row.
  req({
    req_id: 'REQ-4',
    recruiter_id: 'rec-closed-reqs',
    status: RequisitionStatus.Closed,
    inferred_status: 'closed',
    closed_at: new Date('2025-09-01T00:00:00Z'),
  }),
];
const USERS = [user('rec-active'), user('rec-departed', 'disabled'), user('rec-closed-reqs'), user('rec-quiet')];
// One hire per bucket: the open-req owner, a recruiter whose own reqs are all
// closed credited on someone else's req, a departed recruiter, and an outcome
// the ATS credited to nobody.
const CANDIDATES = [
  hire('c-owner', 'REQ-1', 'rec-active'),
  hire('c-credited', 'REQ-1', 'rec-closed-reqs'),
  hire('c-departed', 'REQ-2', 'rec-departed'),
  hire('c-orphan', 'REQ-2', null),
  screened('c-quiet', 'REQ-3', 'rec-quiet'),
];

/** A candidate with work but no outcome — nothing to put on the leaderboard. */
function screened(id: string, reqId: string, credited: string): Candidate {
  return {
    candidate_id: id,
    name: null,
    req_id: reqId,
    source: 'Referral',
    applied_at: BEFORE,
    first_contacted_at: null,
    current_stage: CanonicalStage.SCREEN,
    current_stage_entered_at: IN_WINDOW,
    attributed_recruiter_id: credited,
    disposition: CandidateDisposition.Rejected,
    is_hire: false,
    hired_at: null,
    offer_extended_at: null,
    offer_accepted_at: null,
  } as unknown as Candidate;
}

/**
 * A screen rec-quiet sat on someone else's req (rec-active's REQ-1), booked by
 * an organizer the ATS did not record. It is rec-quiet's screen by the screen
 * credit rule, so the count survives only if the detail fallback — which
 * slices events by req owner — is handed the screens they performed.
 */
function screenSatElsewhereEvent(): Event {
  return {
    event_id: 'e-screen',
    candidate_id: 'c-owner',
    req_id: 'REQ-1',
    event_type: EventType.SCREEN_COMPLETED,
    event_at: IN_WINDOW,
    from_stage: null,
    to_stage: CanonicalStage.SCREEN,
    actor_user_id: 'gh-recruiter-unknown',
    metadata_json: JSON.stringify({ interviewer_ids: ['rec-quiet'] }),
  } as unknown as Event;
}

function outreachEvent(): Event {
  return {
    event_id: 'e-outreach',
    candidate_id: 'c-owner',
    req_id: 'REQ-1',
    event_type: EventType.OUTREACH_SENT,
    event_at: IN_WINDOW,
    from_stage: null,
    to_stage: null,
    actor_user_id: 'rec-active',
  } as unknown as Event;
}

/** Fresh copies so the Worker's in-place date rehydration can't leak. */
function clone<T>(rows: T[]): T[] {
  return rows.map(r => ({ ...r })) as T[];
}

function createState(events: Event[], selectedRecruiterId: string | null = null): DashboardState {
  return {
    dataStore: {
      requisitions: clone(REQUISITIONS),
      candidates: clone(CANDIDATES),
      events: clone(events),
      users: USERS,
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
      lastImportAt: IN_WINDOW,
      importSource: 'csv',
    },
    filters: FILTERS,
    overview: null,
    selectedRecruiterId,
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

/** Run the hook's main-thread pipeline and return the final overview. */
async function runMainThread(events: Event[]): Promise<any> {
  const dispatch = jest.fn();
  const state = createState(events);
  renderHook(() => useMetricsCalculation(state, dispatch));
  await act(async () => { await delay(1500); });
  const overviews = dispatch.mock.calls
    .filter(([a]: [DashboardAction]) => a.type === 'SET_OVERVIEW')
    .map(([a]: [any]) => a.payload);
  return overviews[overviews.length - 1];
}

/** Drive the real Worker module and return its 'overview-complete' payload. */
async function runWorker(events: Event[]): Promise<any> {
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

  jest.isolateModules(() => { require('../../workers/metrics.worker'); });
  expect(handler).toBeTruthy();

  handler!({
    data: {
      type: 'calculate',
      id: 'parity',
      datasetVersion: 'v1',
      requisitions: clone(REQUISITIONS),
      candidates: clone(CANDIDATES),
      events: clone(events),
      users: USERS,
      config: DEFAULT_CONFIG,
      filters: { ...FILTERS, dateRange: { ...FILTERS.dateRange } },
      selectedRecruiterId: null,
    },
  });

  const complete = posted.find(m => m.type === 'overview-complete');
  expect(complete).toBeTruthy();
  return complete.data;
}

describe('leaderboard rows: Worker vs main thread', () => {
  it('produces identical rows, including the Unattributed residual', async () => {
    const events: Event[] = [];
    const [mainOverview, workerOverview] = [await runMainThread(events), await runWorker(events)];

    const ids = (o: any) => o.recruiterSummaries.map((s: any) => s.recruiterId);
    expect(ids(mainOverview)).toEqual(ids(workerOverview));
    expect(ids(mainOverview)).toContain(UNATTRIBUTED_RECRUITER_ID);
    // A hire credited to a recruiter with no OPEN req still gets a row.
    expect(ids(mainOverview)).toContain('rec-closed-reqs');

    expect(JSON.stringify(mainOverview.recruiterSummaries))
      .toEqual(JSON.stringify(workerOverview.recruiterSummaries));
    expect(mainOverview.recruiterPriorPeriods).toEqual(workerOverview.recruiterPriorPeriods);
  });

  it('sums the leaderboard hires to the hires KPI when a hire is credited elsewhere', async () => {
    const overview = await runMainThread([]);
    const rowHires = overview.recruiterSummaries.reduce((n: number, s: any) => n + s.outcomes.hires, 0);
    expect(overview.totalHires).toBe(4);
    expect(rowHires).toBe(overview.totalHires);

    const residual = overview.recruiterSummaries.find(
      (s: any) => s.recruiterId === UNATTRIBUTED_RECRUITER_ID
    );
    // The departed recruiter's hire and the orphan hire.
    expect(residual.outcomes.hires).toBe(2);
    expect(residual.recruiterName).toBe('Unattributed');
    // Nothing is invented for a row that owns no work.
    expect(residual.activeReqLoad).toBe(0);
    expect(residual.executionVolume.outreachSent).toBeNull();
  });
});

describe('outreach volume', () => {
  it('is null for every row when the dataset records no outreach at all', async () => {
    const overview = await runMainThread([]);
    const rows = overview.recruiterSummaries;
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) {
      expect(row.executionVolume.outreachSent).toBeNull();
    }
  });

  it('counts outreach (0 included) once the dataset records any', async () => {
    const overview = await runMainThread([outreachEvent()]);
    const byId = new Map<string, any>(
      overview.recruiterSummaries.map((s: any) => [s.recruiterId, s])
    );
    expect(byId.get('rec-active').executionVolume.outreachSent).toBe(1);
    // A recruiter with none now scores a real 0, not "unknown".
    expect(byId.get('rec-closed-reqs').executionVolume.outreachSent).toBe(0);
  });
});

// ── Recruiter detail: the fallback pane ──────────────────────────────
//
// A recruiter with no leaderboard row (no open req in scope, no outcome in the
// window) still gets a detail pane, computed from the per-recruiter groupings.
// That path used to drop two dataset-wide inputs — whether the ATS records
// outreach at all, and the candidates credited to the recruiter — so the pane
// printed "Outreach 0" for an org that logs no outreach, and lost the
// placeholder-actor rescue that Submittals depend on. Screens are the
// recruiter's own wherever they sat them, so the pane also needs the screens
// they performed on reqs outside their slice.

/** The detail the hook's main-thread pipeline produces for a recruiter. */
async function runMainThreadDetail(events: Event[], rid: string): Promise<any> {
  const dispatch = jest.fn();
  const state = createState(events, rid);
  renderHook(() => useMetricsCalculation(state, dispatch));
  await act(async () => { await delay(1500); });
  const details = dispatch.mock.calls
    .filter(([a]: [DashboardAction]) => a.type === 'SET_RECRUITER_DETAIL')
    .map(([a]: [any]) => a.payload);
  return details[details.length - 1];
}

/** The detail the real Worker module produces for a recruiter. */
function runWorkerDetail(events: Event[], rid: string): any {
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

  jest.isolateModules(() => { require('../../workers/metrics.worker'); });
  expect(handler).toBeTruthy();

  handler!({
    data: {
      type: 'calculate',
      id: 'detail',
      datasetVersion: 'v-detail',
      requisitions: clone(REQUISITIONS),
      candidates: clone(CANDIDATES),
      events: clone(events),
      users: USERS,
      config: DEFAULT_CONFIG,
      filters: { ...FILTERS, dateRange: { ...FILTERS.dateRange } },
      selectedRecruiterId: rid,
    },
  });

  const detail = posted.filter(m => m.type === 'recruiter-detail').pop();
  expect(detail).toBeTruthy();
  return detail.data;
}

/** What the engine itself says, given the whole dataset. */
function engineSummary(events: Event[], rid: string): any {
  const requisitions = clone(REQUISITIONS);
  const candidates = clone(CANDIDATES);
  const evts = clone(events);
  const hmFriction = calculateHMFrictionMetrics(requisitions, evts, USERS, FILTERS, DEFAULT_CONFIG);
  const hmWeights = createHMWeightsMap(hmFriction);
  const complexityScores = calculateAllComplexityScores(requisitions, hmWeights, DEFAULT_CONFIG);
  return calculateRecruiterSummary(
    rid, requisitions, candidates, evts,
    normalizeEventStages(evts, DEFAULT_CONFIG.stageMapping),
    USERS, FILTERS, DEFAULT_CONFIG, complexityScores, hmWeights,
    buildEventIndex(evts), datasetRecordsOutreach(evts),
  );
}

describe('recruiter detail fallback (no leaderboard row)', () => {
  it('reports outreach as unknown, not zero, when the dataset records none', async () => {
    const events = [screenSatElsewhereEvent()];
    const overview = await runMainThread(events);
    // Precondition: this recruiter really has no row to serve.
    expect(overview.recruiterSummaries.map((s: any) => s.recruiterId)).not.toContain('rec-quiet');

    const detail = await runMainThreadDetail(events, 'rec-quiet');
    expect(detail.recruiterId).toBe('rec-quiet');
    expect(detail.executionVolume.outreachSent).toBeNull();
  });

  it('keeps the screens a recruiter sat on someone else\'s req, so screens match the engine', async () => {
    const events = [screenSatElsewhereEvent()];
    const expected = engineSummary(events, 'rec-quiet');
    // The screen is rec-quiet's as its recorded interviewer, on a req they do not own.
    expect(expected.executionVolume.screensCompleted).toBe(1);

    const detail = await runMainThreadDetail(events, 'rec-quiet');
    expect(detail.executionVolume.screensCompleted).toBe(expected.executionVolume.screensCompleted);
    expect(detail.executionVolume.outreachSent).toBe(expected.executionVolume.outreachSent);
  });

  it('agrees with the Worker', async () => {
    const events = [screenSatElsewhereEvent()];
    const main = await runMainThreadDetail(events, 'rec-quiet');
    const worker = runWorkerDetail(events, 'rec-quiet');
    expect(JSON.stringify(worker)).toEqual(JSON.stringify(main));
  });
});

// The detail fallback judges screens as the rows do. It was handed no
// maturity window, so every screen in a quiet recruiter's pane stayed pending
// while the leaderboard judged the same screen; and its event index held only
// their own reqs' events, so a screen they sat on someone else's req could
// never be seen to advance.
describe('recruiter detail fallback: screen yield', () => {
  const FEB = (day: number) => new Date(Date.UTC(2026, 1, day));
  /** A screen rec-quiet and rec-active sat together on rec-active's REQ-1. */
  const coScreen = (id: string, candidateId: string): Event => ({
    event_id: id, candidate_id: candidateId, req_id: 'REQ-1', event_type: EventType.SCREEN_COMPLETED,
    event_at: FEB(1), from_stage: null, to_stage: CanonicalStage.SCREEN, actor_user_id: 'gh-recruiter-unknown',
    metadata_json: JSON.stringify({ interviewer_ids: ['rec-quiet', 'rec-active'] }),
  } as unknown as Event);
  // c-owner reaches HM screen two days after the screen: the window is 4 days.
  // c-credited never does, so their screen is a miss once judged.
  const screenEvents = (): Event[] => [
    coScreen('e-co-1', 'c-owner'),
    coScreen('e-co-2', 'c-credited'),
    {
      event_id: 'e-owner-hm', candidate_id: 'c-owner', req_id: 'REQ-1', event_type: EventType.STAGE_CHANGE,
      event_at: FEB(3), from_stage: null, to_stage: CanonicalStage.HM_SCREEN, actor_user_id: 'rec-active', metadata_json: null,
    } as unknown as Event,
  ];
  const JUDGED = { maturityDays: 4, matured: 2, advanced: 1, missed: 1, pending: 0 };
  const tally = (y: any) => ({ maturityDays: y.maturityDays, matured: y.matured, advanced: y.advanced, missed: y.missedScreens.length, pending: y.pending });
  const ids = (refs: any[]) => refs.map(r => r.eventId);

  /** The Worker's fast path: a full pass, then a recruiter-detail message against its cache. */
  function runWorkerFastPathDetail(events: Event[], rid: string): { rows: any[]; detail: any } {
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
    jest.isolateModules(() => { require('../../workers/metrics.worker'); });
    handler!({
      data: {
        type: 'calculate', id: 'full', datasetVersion: 'v-fast',
        requisitions: clone(REQUISITIONS), candidates: clone(CANDIDATES), events: clone(events),
        users: USERS, config: DEFAULT_CONFIG, filters: { ...FILTERS, dateRange: { ...FILTERS.dateRange } },
        selectedRecruiterId: null,
      },
    });
    const rows = posted.find(m => m.type === 'overview-complete').data.recruiterSummaries;
    handler!({ data: { type: 'recruiter-detail', id: 'fast', datasetVersion: 'v-fast', selectedRecruiterId: rid } });
    const detail = posted.find(m => m.id === 'fast' && m.type === 'recruiter-detail');
    expect(detail).toBeTruthy();
    return { rows, detail: detail.data };
  }

  it('judges a quiet recruiter\'s screens with the leaderboard\'s window and outcome', async () => {
    const events = screenEvents();
    const overview = await runMainThread(events);
    // Precondition: rec-quiet has no row; rec-active has one, with the same two screens.
    expect(overview.recruiterSummaries.map((s: any) => s.recruiterId)).not.toContain('rec-quiet');
    const row = overview.recruiterSummaries.find((s: any) => s.recruiterId === 'rec-active').executionVolume.screenYield;
    expect(tally(row)).toEqual(JUDGED);

    const detail = (await runMainThreadDetail(events, 'rec-quiet')).executionVolume.screenYield;
    expect(tally(detail)).toEqual(JUDGED);
    expect(ids(detail.advancedScreens)).toEqual(ids(row.advancedScreens));
    expect(ids(detail.missedScreens)).toEqual(ids(row.missedScreens));
  });

  it('is the same from the Worker\'s Phase 8 and its fast path, and matches the main thread', async () => {
    const events = screenEvents();
    const main = await runMainThreadDetail(events, 'rec-quiet');
    const phase8 = runWorkerDetail(events, 'rec-quiet');
    const { rows, detail: fast } = runWorkerFastPathDetail(events, 'rec-quiet');
    const row = rows.find((s: any) => s.recruiterId === 'rec-active').executionVolume.screenYield;
    for (const detail of [phase8, fast]) {
      expect(tally(detail.executionVolume.screenYield)).toEqual(tally(row));
      expect(ids(detail.executionVolume.screenYield.advancedScreens)).toEqual(ids(row.advancedScreens));
    }
    expect(JSON.stringify(fast)).toEqual(JSON.stringify(phase8));
    expect(JSON.stringify(phase8)).toEqual(JSON.stringify(main));
  });
});

// The team funnel (Recruiter page "All recruiters", Pipeline targets "Actual")
// is computed once over every req in the filters. Adding up the leaderboard
// rows dropped REQ-3, whose owner has no row, and scored c-owner's hire, which
// is recorded only as a hire date, as a loss at Offer → Hired.
describe('team funnel: Worker vs main thread', () => {
  const funnelEvents = (): Event[] => [
    screenSatElsewhereEvent(), // c-owner enters Screen on REQ-1
    {
      event_id: 'e-quiet-screen', candidate_id: 'c-quiet', req_id: 'REQ-3', event_type: EventType.STAGE_CHANGE,
      event_at: IN_WINDOW, from_stage: null, to_stage: CanonicalStage.SCREEN, actor_user_id: 'rec-quiet', metadata_json: null,
    } as unknown as Event,
    {
      event_id: 'e-owner-offer', candidate_id: 'c-owner', req_id: 'REQ-1', event_type: EventType.OFFER_EXTENDED,
      event_at: IN_WINDOW, from_stage: null, to_stage: CanonicalStage.OFFER, actor_user_id: 'rec-active', metadata_json: null,
    } as unknown as Event,
  ];

  it('counts the reqs whose owner has no row, and hires recorded only as a date, the same on both paths', async () => {
    const [main, worker] = [await runMainThread(funnelEvents()), await runWorker(funnelEvents())];
    for (const overview of [main, worker]) {
      expect(overview.recruiterSummaries.map((s: any) => s.recruiterId)).not.toContain('rec-quiet');
      const pooled = overview.recruiterSummaries.reduce((n: number, s: any) => n + s.funnelConversion.screenToHmScreen.entered, 0);
      expect(pooled).toBe(1);
      expect(overview.funnelConversion.screenToHmScreen.entered).toBe(2);
      // Nobody in this dataset is recorded reaching HM screen: no rate, not 0%.
      expect(overview.funnelConversion.screenToHmScreen.rate).toBeNull();
      expect(overview.funnelConversion.screenToHmScreen.destinationRecorded).toBe(false);
      expect(overview.funnelConversion.offerToHired).toMatchObject({ entered: 1, converted: 1, rate: 1 });
    }
    expect(JSON.stringify(worker.funnelConversion)).toEqual(JSON.stringify(main.funnelConversion));
  });
});
