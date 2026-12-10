/**
 * Selecting a requisition on On-Track Plan must stay interactive.
 *
 * The regression this guards: the panel used to run
 * `buildForecastingBenchmarks` (one full walk of every candidate and event per
 * cohort) and `runCalibrationBacktest` (up to 50 closed reqs replayed against
 * as-of snapshots) synchronously inside the commit that mounted it. On the
 * Contoso tenant that was minutes of blocked main thread — the combobox could
 * not even close.
 *
 * Both now run once per dataset, off the render path
 * (hooks/useForecastingBenchmarks). What is left on the click is the per-req
 * kernel, and the panel already declares its budget: 150ms, warned about in
 * components/v2/on-track-plan/index.tsx. This test holds that budget on a
 * 50K-candidate fixture.
 *
 * `RUN_BENCH=1` additionally prints what the old on-select path cost on the
 * same fixture, for before/after comparison. It is opt-in because it is the
 * multi-second pass this change exists to move off the click.
 */

import {
  Requisition,
  Candidate,
  Event,
  User,
  RequisitionStatus,
  CandidateDisposition,
  CandidateSource,
  EventType,
  CanonicalStage,
  Function as ReqFunction,
  LocationType,
  LocationRegion,
  HeadcountType,
  UserRole,
} from '../../types/entities';
import { DEFAULT_CONFIG } from '../../types/config';
import { buildForecastingBenchmarks } from '../forecastingService';
import { computeOnTrackPlanScenario } from '../onTrackPlanService';

// forecastingService reaches a Worker loader whose `import.meta.url` cannot be
// parsed in Jest's CJS environment. The Worker is never started here.
jest.mock('../../workers/forecastingWorkerLoader', () => ({
  getForecastingWorker: () => null,
}));

// ── Fixture: 500 reqs / 50,000 candidates / 100,000 events ──────────

const REQ_COUNT = 500;
const CANDIDATE_COUNT = 50_000;
const EVENT_COUNT = 100_000;
const RECRUITER_COUNT = 40;
const HM_COUNT = 60;

const FUNCTIONS = [
  ReqFunction.Engineering, ReqFunction.Sales, ReqFunction.Marketing,
  ReqFunction.Product, ReqFunction.Operations,
];
const LEVELS = ['IC1', 'IC2', 'IC3', 'IC4', 'M1', 'M2'];
const JOB_FAMILIES = ['Backend', 'Frontend', 'Data', 'Platform', 'Field', 'Support'];
const LOCATION_TYPES = [LocationType.Remote, LocationType.Hybrid, LocationType.Onsite];
const STAGES = [
  CanonicalStage.APPLIED, CanonicalStage.SCREEN, CanonicalStage.HM_SCREEN,
  CanonicalStage.ONSITE, CanonicalStage.OFFER,
];

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 8, 1);

function makeUsers(): User[] {
  const users: User[] = [];
  for (let i = 0; i < RECRUITER_COUNT; i++) {
    users.push({
      user_id: `rec-${i}`, name: `Recruiter ${i}`, role: UserRole.Recruiter,
      team: `Team ${i % 5}`, manager_user_id: null, email: `rec${i}@example.com`,
    });
  }
  for (let i = 0; i < HM_COUNT; i++) {
    users.push({
      user_id: `hm-${i}`, name: `Hiring Manager ${i}`, role: UserRole.HiringManager,
      team: `Team ${i % 5}`, manager_user_id: null, email: `hm${i}@example.com`,
    });
  }
  return users;
}

function makeReqs(): Requisition[] {
  const reqs: Requisition[] = [];
  for (let i = 0; i < REQ_COUNT; i++) {
    // Two thirds closed so the benchmark cohorts have real TTF samples.
    const closed = i % 3 !== 0;
    const openedAt = new Date(NOW - (200 - (i % 150)) * DAY);
    reqs.push({
      req_id: `req-${i}`,
      req_title: `Role ${i}`,
      status: closed ? RequisitionStatus.Closed : RequisitionStatus.Open,
      function: FUNCTIONS[i % FUNCTIONS.length],
      level: LEVELS[i % LEVELS.length],
      job_family: JOB_FAMILIES[i % JOB_FAMILIES.length],
      location_type: LOCATION_TYPES[i % LOCATION_TYPES.length],
      location_region: LocationRegion.NA,
      headcount_type: HeadcountType.New,
      recruiter_id: `rec-${i % RECRUITER_COUNT}`,
      hiring_manager_id: `hm-${i % HM_COUNT}`,
      opened_at: openedAt,
      closed_at: closed ? new Date(openedAt.getTime() + (30 + (i % 60)) * DAY) : null,
      target_start_date: null,
      priority: null,
      req_url: null,
    } as Requisition);
  }
  return reqs;
}

function makeCandidates(): Candidate[] {
  const candidates: Candidate[] = [];
  for (let i = 0; i < CANDIDATE_COUNT; i++) {
    const reqIdx = i % REQ_COUNT;
    const appliedAt = new Date(NOW - (150 - (i % 120)) * DAY);
    const hired = i % 97 === 0;
    const rejected = !hired && i % 3 === 0;
    candidates.push({
      candidate_id: `cand-${i}`,
      req_id: `req-${reqIdx}`,
      current_stage: STAGES[i % STAGES.length],
      disposition: hired
        ? CandidateDisposition.Hired
        : rejected ? CandidateDisposition.Rejected : CandidateDisposition.Active,
      source: i % 2 === 0 ? CandidateSource.Inbound : CandidateSource.Outbound,
      applied_at: appliedAt,
      first_contacted_at: null,
      current_stage_entered_at: new Date(appliedAt.getTime() + 5 * DAY),
      hired_at: hired ? new Date(appliedAt.getTime() + 40 * DAY) : null,
      offer_extended_at: null,
      offer_accepted_at: null,
      rejected_at: rejected ? new Date(appliedAt.getTime() + 20 * DAY) : null,
      withdrawn_at: null,
      offer_declined_at: null,
    } as unknown as Candidate);
  }
  return candidates;
}

function makeEvents(): Event[] {
  const events: Event[] = [];
  for (let i = 0; i < EVENT_COUNT; i++) {
    const candIdx = i % CANDIDATE_COUNT;
    const stage = STAGES[(i + 1) % STAGES.length];
    events.push({
      event_id: `evt-${i}`,
      candidate_id: `cand-${candIdx}`,
      req_id: `req-${candIdx % REQ_COUNT}`,
      event_type: EventType.STAGE_CHANGE,
      event_at: new Date(NOW - (120 - (i % 110)) * DAY),
      from_stage: null,
      to_stage: stage,
      actor_user_id: `rec-${candIdx % RECRUITER_COUNT}`,
    } as unknown as Event);
  }
  return events;
}

// ── The test ────────────────────────────────────────────────────────

describe('On-Track Plan: cost of selecting a requisition', () => {
  const users = makeUsers();
  const requisitions = makeReqs();
  const candidates = makeCandidates();
  const events = makeEvents();

  // Built ONCE, exactly as the shared pass now does it for the whole dataset.
  const benchmarks = buildForecastingBenchmarks(
    requisitions, candidates, events, users, [], DEFAULT_CONFIG
  );

  const openReq = requisitions.find(r => r.status === RequisitionStatus.Open)!;

  function scenarioInput() {
    const pipeline: Record<string, number> = {};
    for (const c of candidates) {
      if (c.req_id !== openReq.req_id) continue;
      if (c.disposition !== CandidateDisposition.Active) continue;
      pipeline[c.current_stage] = (pipeline[c.current_stage] ?? 0) + 1;
    }
    return {
      plan: {
        reqId: openReq.req_id,
        targetStartDate: openReq.target_start_date ?? null,
        roleProfile: {
          function: openReq.function ?? 'Unspecified',
          level: openReq.level ?? 'Unspecified',
          locationType: openReq.location_type,
          jobFamily: openReq.job_family ?? 'Unspecified',
          hiringManagerId: openReq.hiring_manager_id,
        },
        currentPipelineByStage: pipeline,
        openedAt: openReq.opened_at,
        recruiterId: openReq.recruiter_id,
        hmId: openReq.hiring_manager_id,
      },
      benchmarks,
      hmFriction: [],
      config: DEFAULT_CONFIG,
      events,
      candidates,
      requisitions,
      users,
      calibrationMetrics: undefined,
    };
  }

  it('the per-req kernel stays inside the panel\'s 150ms budget with benchmarks cached', () => {
    const input = scenarioInput();
    // Warm once — the first call pays for lazily-built lookups the panel would
    // have paid for on mount either way.
    computeOnTrackPlanScenario(input, {});

    const t0 = performance.now();
    const result = computeOnTrackPlanScenario(input, {});
    const elapsed = performance.now() - t0;

    // eslint-disable-next-line no-console
    console.log(`[perf] computeOnTrackPlanScenario (50K candidates, benchmarks cached): ${elapsed.toFixed(1)}ms`);

    expect(result.plan).toBeDefined();
    expect(elapsed).toBeLessThan(150);
  });

  const benchIt = process.env.RUN_BENCH ? it : it.skip;

  benchIt('RUN_BENCH: reports what the old on-select path cost', () => {
    const t0 = performance.now();
    buildForecastingBenchmarks(requisitions, candidates, events, users, [], DEFAULT_CONFIG);
    const benchMs = performance.now() - t0;

    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { runCalibrationBacktest } = require('../onTrackCalibrationService');
    const t1 = performance.now();
    runCalibrationBacktest({
      requisitions, candidates, events, users, hmFriction: [],
      config: DEFAULT_CONFIG, lookbackDays: 180, maxReqs: 50,
    });
    const calibMs = performance.now() - t1;

    // eslint-disable-next-line no-console
    console.log(
      `[perf] OLD on-select path (50K candidates): buildForecastingBenchmarks ` +
      `${benchMs.toFixed(0)}ms + runCalibrationBacktest ${calibMs.toFixed(0)}ms ` +
      `= ${(benchMs + calibMs).toFixed(0)}ms of blocked main thread`
    );
    expect(benchMs + calibMs).toBeGreaterThan(0);
  });
});
