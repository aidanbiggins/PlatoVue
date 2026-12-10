// One-shot perf benchmark — NOT part of the default test suite.
//
// Gated behind RUN_BENCH=1. CRA Jest's default discovery picks up everything
// under __tests__/, so we can't simply rename the file out of the suite.
// Instead the `describe` below switches to `describe.skip` when the env var
// is absent, so the 500/10k/50k fixture is never allocated and no wall-clock
// budget is asserted during normal CI runs. CI stays deterministic.
//
// Run on demand: `npm run bench:req-health`

import {
  assessAllReqHealth,
  detectGhostCandidates,
  calculateDataHygieneSummary,
} from '../reqHealthService';
import {
  Requisition,
  Candidate,
  Event,
  User,
  RequisitionStatus,
  CandidateDisposition,
  LocationType,
  LocationRegion,
  HeadcountType,
  CandidateSource,
  EventType,
  UserRole,
  Function,
} from '../../types/entities';

const R = 500;
const C = 10_000;
const E = 50_000;
const NOW = new Date('2026-04-21');

function buildFixture() {
  const reqs: Requisition[] = Array.from({ length: R }, (_, i) => ({
    req_id: `REQ-${i}`,
    req_title: `Role ${i}`,
    function: Function.Engineering,
    job_family: 'Backend',
    level: 'L4',
    location_type: LocationType.Remote,
    location_region: LocationRegion.AMER,
    location_city: null,
    comp_band_min: null,
    comp_band_max: null,
    opened_at: new Date(NOW.getTime() - (i + 1) * 86_400_000),
    closed_at: i % 4 === 0 ? new Date(NOW.getTime() - i * 43_200_000) : null,
    status: i % 4 === 0 ? RequisitionStatus.Closed : RequisitionStatus.Open,
    hiring_manager_id: `HM-${i % 50}`,
    recruiter_id: `REC-${i % 20}`,
    business_unit: 'Eng',
    headcount_type: HeadcountType.New,
    priority: null,
    target_start_date: null,
    candidate_slate_required: false,
    search_firm_used: false,
  }));

  const cands: Candidate[] = Array.from({ length: C }, (_, i) => {
    const reqIdx = i % R;
    return {
      candidate_id: `CAN-${i}`,
      name: `Cand ${i}`,
      req_id: `REQ-${reqIdx}`,
      source: CandidateSource.Inbound,
      applied_at: new Date(NOW.getTime() - (i % 90) * 86_400_000),
      first_contacted_at: null,
      current_stage: 'SCREEN',
      current_stage_entered_at: new Date(NOW.getTime() - (i % 45) * 86_400_000),
      disposition: i % 5 === 0 ? CandidateDisposition.Hired : CandidateDisposition.Active,
      hired_at: i % 5 === 0 ? new Date(NOW.getTime() - (i % 60) * 86_400_000) : null,
      offer_extended_at: null,
      offer_accepted_at: null,
    };
  });

  const events: Event[] = Array.from({ length: E }, (_, i) => {
    const candIdx = i % C;
    const reqIdx = candIdx % R;
    return {
      event_id: `EVT-${i}`,
      candidate_id: `CAN-${candIdx}`,
      req_id: `REQ-${reqIdx}`,
      event_type: EventType.STAGE_CHANGE,
      from_stage: 'APPLIED',
      to_stage: 'SCREEN',
      actor_user_id: `REC-${reqIdx % 20}`,
      event_at: new Date(NOW.getTime() - (i % 120) * 86_400_000),
      metadata_json: null,
    };
  });

  const users: User[] = Array.from({ length: 70 }, (_, i) => ({
    user_id: i < 50 ? `HM-${i}` : `REC-${i - 50}`,
    name: `User ${i}`,
    role: i < 50 ? UserRole.HiringManager : UserRole.Recruiter,
    team: null,
    manager_user_id: null,
    email: null,
  }));

  return { reqs, cands, events, users };
}

function measure(label: string, fn: () => unknown): number {
  // Warm-up
  fn();
  const start = performance.now();
  for (let i = 0; i < 3; i++) fn();
  const elapsed = (performance.now() - start) / 3;
  // eslint-disable-next-line no-console
  console.log(`[bench] ${label}: ${elapsed.toFixed(1)}ms (avg of 3)`);
  return elapsed;
}

// Gate: only run when explicitly invoked via `npm run bench:req-health`.
// Default test runs see this file as `describe.skip` — zero wall-clock work.
const describeBench = process.env.RUN_BENCH === '1' ? describe : describe.skip;

describeBench('reqHealthService perf (500 reqs / 10k cands / 50k events)', () => {
  it('benchmarks the hot paths', () => {
    const { reqs, cands, events, users } = buildFixture();

    const assessTime = measure('assessAllReqHealth', () =>
      assessAllReqHealth(reqs, cands, events, undefined, NOW)
    );
    const ghostTime = measure('detectGhostCandidates', () =>
      detectGhostCandidates(cands, reqs, events, users, undefined, NOW)
    );
    const summaryTime = measure('calculateDataHygieneSummary', () =>
      calculateDataHygieneSummary(reqs, cands, events, users)
    );

    // Loose budgets — only blow up on catastrophic regression. Tighten later once W2 is settled.
    expect(assessTime).toBeLessThan(2000);
    expect(ghostTime).toBeLessThan(2000);
    expect(summaryTime).toBeLessThan(3000);
  });
});
