/**
 * hiringRunway — demand, pace, yield, lag, in-flight and the projection that
 * joins them. Every number must be traceable to the fixture; nothing may be
 * defaulted when its input is missing.
 */
import { computeHiringRunway, openOpeningsOf } from '../hiringRunwayService';
import { calculateWeeklyTrends } from '../metricsEngine';
import type { MetricFilters } from '../../types/metrics';
import { DEFAULT_CONFIG } from '../../types/config';
import {
  Candidate,
  CandidateDisposition,
  CandidateSource,
  CanonicalStage,
  Event,
  EventType,
  HeadcountType,
  LocationRegion,
  LocationType,
  Requisition,
  RequisitionStatus,
  User,
  UserRole,
} from '../../types';

// A Wednesday; the three full weeks before it are Aug 16 – Sep 5.
const NOW = new Date('2026-09-09T15:00:00Z');
const day = (n: number) => new Date(NOW.getTime() - n * 24 * 60 * 60 * 1000);

function req(overrides: Partial<Requisition> = {}): Requisition {
  return {
    req_id: 'REQ-1', req_title: 'Engineer', function: 'Engineering', job_family: 'Software', level: 'IC3',
    location_type: LocationType.Remote, location_region: LocationRegion.AMER, location_city: null,
    comp_band_min: null, comp_band_max: null, opened_at: day(200), closed_at: null,
    status: RequisitionStatus.Open, hiring_manager_id: 'HM-1', recruiter_id: 'REC-1', business_unit: null,
    headcount_type: HeadcountType.New, priority: null, target_start_date: null,
    candidate_slate_required: false, search_firm_used: false,
    raw_data: { openings: [{ status: 'open' }, { status: 'open' }, { status: 'closed' }] },
    ...overrides,
  } as Requisition;
}

function cand(id: string, overrides: Partial<Candidate> = {}): Candidate {
  return {
    candidate_id: id, name: null, req_id: 'REQ-1', source: CandidateSource.Sourced, applied_at: day(150),
    first_contacted_at: null, current_stage: CanonicalStage.APPLIED, current_stage_entered_at: day(150),
    disposition: CandidateDisposition.Active, hired_at: null, offer_extended_at: null, offer_accepted_at: null,
    ...overrides,
  } as Candidate;
}

let seq = 0;
function ev(type: EventType, candidateId: string, at: Date, toStage: string | null, overrides: Partial<Event> = {}): Event {
  seq += 1;
  return {
    event_id: `E-${seq}`, candidate_id: candidateId, req_id: 'REQ-1', event_type: type, from_stage: null,
    to_stage: toStage, actor_user_id: 'REC-1', event_at: at, metadata_json: null, ...overrides,
  };
}
const screen = (c: string, at: Date, actor = 'REC-1') => ev(EventType.SCREEN_COMPLETED, c, at, CanonicalStage.SCREEN, { actor_user_id: actor });
const reach = (c: string, at: Date, stage: CanonicalStage) => ev(EventType.STAGE_CHANGE, c, at, stage);

const USERS: User[] = [
  { user_id: 'REC-1', name: 'Rec One', role: UserRole.Recruiter, team: null, manager_user_id: null, email: null },
  { user_id: 'REC-2', name: 'Rec Two', role: UserRole.Recruiter, team: null, manager_user_id: null, email: null },
];

/**
 * A history: 40 screens 60–150 days ago; 4 of those candidates were hired
 * ~35 days after their screen (lag 35 → cohort ends 70 days ago, so every
 * one of the 40 is judged). Recent pace: 10, 12, 14 screens in the last three
 * full weeks.
 */
function history() {
  const events: Event[] = [];
  const candidates: Candidate[] = [];
  for (let i = 0; i < 40; i++) {
    const id = `H-${i}`;
    const at = day(150 - i * 2); // 150 … 72 days ago
    events.push(screen(id, at));
    const hired = i < 4;
    if (hired) {
      events.push(reach(id, new Date(at.getTime() + 10 * 86400000), CanonicalStage.HM_SCREEN));
      events.push(reach(id, new Date(at.getTime() + 20 * 86400000), CanonicalStage.ONSITE));
      candidates.push(cand(id, { disposition: CandidateDisposition.Hired, hired_at: new Date(at.getTime() + 35 * 86400000), current_stage: 'Hired' }));
    } else if (i < 12) {
      events.push(reach(id, new Date(at.getTime() + 10 * 86400000), CanonicalStage.HM_SCREEN));
      candidates.push(cand(id, { disposition: CandidateDisposition.Rejected }));
    } else {
      candidates.push(cand(id, { disposition: CandidateDisposition.Rejected }));
    }
  }
  // pace: 10 / 12 / 14 in the three full weeks (Aug 16–22, 23–29, Aug 30–Sep 5)
  const weekStarts = [new Date('2026-08-17T17:00:00Z'), new Date('2026-08-24T17:00:00Z'), new Date('2026-08-31T17:00:00Z')];
  [10, 12, 14].forEach((n, w) => {
    for (let i = 0; i < n; i++) {
      const id = `P-${w}-${i}`;
      const at = new Date(weekStarts[w].getTime() + i * 3600000);
      events.push(screen(id, at, i % 2 ? 'REC-2' : 'REC-1'));
      candidates.push(cand(id, { current_stage: CanonicalStage.SCREEN, current_stage_entered_at: at }));
    }
  });
  return { events, candidates };
}

describe('openOpeningsOf', () => {
  it('counts open opening records, falls back to the openings count, then assumes one', () => {
    expect(openOpeningsOf(req())).toEqual({ count: 2, source: 'records' });
    expect(openOpeningsOf(req({ raw_data: null, openings_count: 3 }))).toEqual({ count: 3, source: 'count' });
    expect(openOpeningsOf(req({ raw_data: null, openings_count: null }))).toEqual({ count: 1, source: 'assumed' });
  });
});

describe('computeHiringRunway', () => {
  it('measures demand, pace, lag and cohort yield from the data', () => {
    const { events, candidates } = history();
    const r = computeHiringRunway({ requisitions: [req()], candidates, events, users: USERS, config: DEFAULT_CONFIG, horizonWeeks: 8, now: NOW });

    expect(r.demand).toMatchObject({ openReqs: 1, openings: 2, fromOpeningRecords: 2, fromOpeningsCount: 0, assumedOnePerReq: 0, unassignedOpenings: 0 });
    expect(r.supply.weeklyCounts).toEqual([10, 12, 14]);
    expect(r.supply.screensPerWeek).toBe(12);
    expect(r.lag.medianDays).toBe(35);
    expect(r.lag.sample).toBe(4);
    expect(r.lag).toMatchObject({ hiresInWindow: 4, hiresWithScreen: 4, hiresWithoutScreen: 0 });
    // Cohort: screens between 250 and 70 days ago → all 40 historical screens, 4 hires.
    expect(r.yield.cohortScreens).toBe(40);
    expect(r.yield.cohortHires).toBe(4);
    expect(r.yield.screensPerHire).toBe(10);
    // Reach: 12 reached HM Screen (4 hired), 4 reached Onsite (4 hired).
    const hm = r.yield.reach.find(x => x.stage === CanonicalStage.HM_SCREEN)!;
    expect(hm).toMatchObject({ reached: 12, hired: 4 });
    expect(hm.hireRate).toBeCloseTo(1 / 3, 5);
    const onsite = r.yield.reach.find(x => x.stage === CanonicalStage.ONSITE)!;
    expect(onsite).toMatchObject({ reached: 4, hired: 4, hireRate: 1 });
  });

  it('projects hires within the horizon and the screens needed to close the gap', () => {
    const { events, candidates } = history();
    const r = computeHiringRunway({ requisitions: [req({ raw_data: { openings: new Array(20).fill({ status: 'open' }) } })], candidates, events, users: USERS, config: DEFAULT_CONFIG, horizonWeeks: 8, now: NOW });
    const p = r.projection;
    expect(p.lagWeeks).toBe(5);
    expect(p.producingWeeks).toBe(3);
    // 12 screens/wk × 3 weeks ÷ 10 screens per hire = 3.6
    expect(p.hiresFromNewScreens).toBeCloseTo(3.6, 5);
    // In flight: the 36 pace candidates sit at Screen; P(hire | screened) = 4/40.
    expect(r.inFlight.candidates).toBe(36);
    expect(p.hiresInFlight).toBeCloseTo(3.6, 5);
    expect(p.hiresWithoutScreens).toBe(0);
    expect(p.expectedHires).toBeCloseTo(7.2, 5);
    expect(p.demand).toBe(20);
    expect(p.gap).toBeCloseTo(12.8, 5);
    expect(p.coverage).toBeCloseTo(0.36, 5);
    // (20 − 3.6) × 10 ÷ 3 producing weeks = 54.67 screens/wk → 42.67 more than today
    expect(p.requiredScreensPerWeek).toBeCloseTo(54.667, 2);
    expect(p.additionalScreensPerWeek).toBeCloseTo(42.667, 2);
    // lag + (20 − 3.6) × 10 ÷ 12 = 5 + 13.67 weeks
    expect(p.weeksToClearAtPace).toBeCloseTo(18.667, 2);
    expect(p.headroomScreensPerWeek).toBeNull();
    expect(p.fitsInHeadroom).toBeNull();
  });

  it('uses supplied headroom to say whether the extra screens fit', () => {
    const { events, candidates } = history();
    const headroom = new Map<string, number | null>([['REC-1', 30], ['REC-2', 20]]);
    const r = computeHiringRunway({ requisitions: [req({ raw_data: { openings: new Array(20).fill({ status: 'open' }) } })], candidates, events, users: USERS, config: DEFAULT_CONFIG, horizonWeeks: 8, now: NOW, headroom });
    expect(r.projection.headroomScreensPerWeek).toBe(50);
    expect(r.projection.fitsInHeadroom).toBe(true);
    expect(r.recruiters.find(x => x.recruiterId === 'REC-1')?.headroomScreens).toBe(30);
  });

  it('a horizon shorter than the lag produces nothing from new screens and says so', () => {
    const { events, candidates } = history();
    const r = computeHiringRunway({ requisitions: [req()], candidates, events, users: USERS, config: DEFAULT_CONFIG, horizonWeeks: 4, now: NOW });
    expect(r.projection.producingWeeks).toBe(0);
    expect(r.projection.hiresFromNewScreens).toBe(0);
    expect(r.projection.requiredScreensPerWeek).toBeNull();
    expect(r.caveats.some(c => c.includes('shorter than the median screen-to-hire lag'))).toBe(true);
  });

  it('with no hire behind any screen, lag and yield are null and the projection carries only what it can', () => {
    const { events, candidates } = history();
    const noHires = candidates.map(c => c.disposition === CandidateDisposition.Hired ? { ...c, disposition: CandidateDisposition.Rejected, hired_at: null } : c);
    const r = computeHiringRunway({ requisitions: [req()], candidates: noHires, events, users: USERS, config: DEFAULT_CONFIG, horizonWeeks: 8, now: NOW });
    expect(r.lag.medianDays).toBeNull();
    expect(r.yield.screensPerHire).toBeNull();
    expect(r.inFlight.expectedHires).toBeNull();
    expect(r.projection.expectedHires).toBeNull();
    expect(r.projection.hiresWithoutScreens).toBe(0);
    expect(r.projection.gap).toBeNull();
    expect(r.projection.requiredScreensPerWeek).toBeNull();
    expect(r.caveats.some(c => c.includes('cannot be measured'))).toBe(true);
    // Pace is still real.
    expect(r.supply.screensPerWeek).toBe(12);
  });

  it('with no screens in the window there is no pace, and the assumption is not hidden', () => {
    const { events, candidates } = history();
    const old = events.filter(e => e.event_at < new Date('2026-08-01'));
    const r = computeHiringRunway({ requisitions: [req()], candidates, events: old, users: USERS, config: DEFAULT_CONFIG, horizonWeeks: 8, now: NOW });
    expect(r.supply.available).toBe(false);
    expect(r.supply.screensPerWeek).toBeNull();
    expect(r.projection.hiresFromNewScreens).toBeNull();
    expect(r.caveats.some(c => c.includes('no pace'))).toBe(true);
  });

  it('flags openings on reqs with no active recruiter and openings that were assumed', () => {
    const { events, candidates } = history();
    const reqs = [
      req(),
      req({ req_id: 'REQ-2', recruiter_id: 'rec-unknown', raw_data: null, openings_count: null }),
    ];
    const r = computeHiringRunway({ requisitions: reqs, candidates, events, users: USERS, config: DEFAULT_CONFIG, horizonWeeks: 8, now: NOW });
    expect(r.demand.openings).toBe(3);
    expect(r.demand.assumedOnePerReq).toBe(1);
    expect(r.demand.unassignedOpenings).toBe(1);
    expect(r.caveats.some(c => c.includes('assumed (one per req)'))).toBe(true);
    expect(r.caveats.some(c => c.includes('no active recruiter'))).toBe(true);
  });

  it('per-recruiter rows carry openings owned, pace and in-flight expectation', () => {
    const { events, candidates } = history();
    const r = computeHiringRunway({ requisitions: [req()], candidates, events, users: USERS, config: DEFAULT_CONFIG, horizonWeeks: 8, now: NOW });
    const rec1 = r.recruiters.find(x => x.recruiterId === 'REC-1')!;
    const rec2 = r.recruiters.find(x => x.recruiterId === 'REC-2')!;
    expect(rec1.openings).toBe(2);
    expect(rec2.openings).toBe(0);
    // even-indexed pace screens went to REC-1: 5, 6, 7 → median 6; odd to REC-2: 5, 6, 7 → 6
    expect(rec1.screensPerWeek).toBe(6);
    expect(rec2.screensPerWeek).toBe(6);
    // All 36 in-flight candidates are on REQ-1, owned by REC-1: 3.6 expected
    // hires, but REQ-1 has 2 open seats, so it counts for 2.
    expect(rec1.expectedInFlight).toBeCloseTo(2, 5);
    expect(rec2.expectedInFlight).toBe(0);
  });

  it('a req never counts for more in-flight hires than its open seats, in the total and inside the horizon', () => {
    const { events, candidates } = history();
    const r = computeHiringRunway({ requisitions: [req()], candidates, events, users: USERS, config: DEFAULT_CONFIG, horizonWeeks: 8, now: NOW });
    expect(r.inFlight.seatsByReq['REQ-1']).toBe(2);
    expect(r.inFlight.expectedHires).toBeCloseTo(2, 5);
    expect(r.inFlight.aboveSeats).toBeCloseTo(1.6, 5);
    expect(r.inFlight.reqsAboveSeats).toBe(1);
    expect((r.projection.hiresInFlight ?? 0) + (r.projection.hiresInFlightBeyond ?? 0)).toBeCloseTo(2, 5);
    expect(r.caveats.some(c => c.includes('more hires than the req has open seats'))).toBe(true);
  });

  it('leaves parked candidates out of in flight, using the ghost detector\'s abandoned rule', () => {
    const { events, candidates } = history();
    const parked = cand('PARKED', { current_stage: CanonicalStage.HM_SCREEN, current_stage_entered_at: day(45) });
    const live = cand('LIVE', { current_stage: CanonicalStage.HM_SCREEN, current_stage_entered_at: day(5) });
    // No stage-entry date: the last recorded activity is the age. Greenhouse
    // approval stages rarely leave a verified stage visit, and counting every
    // such candidate as fresh once promised hundreds of hires from parked offers.
    const ageless = cand('AGELESS', { current_stage: CanonicalStage.ONSITE, current_stage_entered_at: null });
    const agelessActive = cand('AGELESS-ACTIVE', { current_stage: CanonicalStage.OFFER, current_stage_entered_at: null });
    const agelessParked = cand('AGELESS-PARKED', { current_stage: CanonicalStage.OFFER, current_stage_entered_at: null });
    const activity = [
      ev(EventType.NOTE_ADDED, 'AGELESS-ACTIVE', day(3), null),
      ev(EventType.NOTE_ADDED, 'AGELESS-PARKED', day(90), null),
    ];
    const r = computeHiringRunway({ requisitions: [req()], candidates: [...candidates, parked, live, ageless, agelessActive, agelessParked], events: [...events, ...activity], users: USERS, config: DEFAULT_CONFIG, horizonWeeks: 8, now: NOW });
    expect(r.inFlight.abandonedExcluded).toBe(2);
    expect(r.inFlight.unknownAge).toBe(1);
    expect(r.inFlight.candidates).toBe(38);
    expect(r.inFlight.byStage.find(s => s.stage === CanonicalStage.HM_SCREEN)?.candidates).toBe(1);
    expect(r.inFlight.byStage.find(s => s.stage === CanonicalStage.OFFER)?.candidates).toBe(1);
    expect(r.caveats.some(c => c.includes('sat 30+ days'))).toBe(true);
    expect(r.caveats.some(c => c.includes('neither a stage-entry date nor any recorded activity'))).toBe(true);
  });

  it('leaves a review-queue req out of demand and out of the pipeline today', () => {
    // An offer-approval queue holds hundreds of "approved" applications in a
    // stage the workspace maps to Offer. It is not a hiring role: it fills
    // no opening, and its rows are not candidates at Offer. The workspace
    // marks it in requisition purposes, and the Leader View and Open Req
    // Status already leave it out; the funnel read it as the whole Offer row.
    const { events, candidates } = history();
    const queue = req({ req_id: 'REQ-QUEUE', req_title: "Approver's Review Queue" });
    const parkedInQueue = ['Q-1', 'Q-2', 'Q-3'].map(id => cand(id, { req_id: 'REQ-QUEUE', current_stage: CanonicalStage.OFFER, current_stage_entered_at: day(90) }));
    const realOffer = cand('REAL-OFFER', { current_stage: CanonicalStage.OFFER, current_stage_entered_at: day(5) });
    const config = { ...DEFAULT_CONFIG, requisitionPurposes: { 'REQ-QUEUE': 'review_queue' as const } };

    const r = computeHiringRunway({ requisitions: [req(), queue], candidates: [...candidates, ...parkedInQueue, realOffer], events, users: USERS, config, horizonWeeks: 8, now: NOW });

    const offer = r.inFlight.today.find(s => s.stage === CanonicalStage.OFFER)!;
    expect(offer.active).toBe(1);
    expect(offer.parked).toBe(0);
    expect(offer.candidateIds).toEqual(['REAL-OFFER']);
    expect(r.demand.openReqIds).toEqual(['REQ-1']);
    expect(r.demand.openReqCandidateIds).not.toEqual(expect.arrayContaining(['Q-1']));

    // Without the purpose the same rows are counted, so the exclusion is the setting, not the title.
    const unmarked = computeHiringRunway({ requisitions: [req(), queue], candidates: [...candidates, ...parkedInQueue, realOffer], events, users: USERS, config: DEFAULT_CONFIG, horizonWeeks: 8, now: NOW });
    expect(unmarked.inFlight.today.find(s => s.stage === CanonicalStage.OFFER)!.parked).toBe(3);
  });

  it('projects hires that arrive with no screen on record at the rate they did, as their own line', () => {
    const { events, candidates } = history();
    const referral = cand('REF-1', { disposition: CandidateDisposition.Hired, hired_at: day(100), current_stage: 'Hired' });
    const r = computeHiringRunway({ requisitions: [req({ raw_data: { openings: new Array(20).fill({ status: 'open' }) } })], candidates: [...candidates, referral], events, users: USERS, config: DEFAULT_CONFIG, horizonWeeks: 8, now: NOW });
    expect(r.lag).toMatchObject({ hiresInWindow: 5, hiresWithScreen: 4, hiresWithoutScreen: 1 });
    // 1 hire ÷ (180/7) weeks = 0.0389/wk × 8 weeks
    expect(r.projection.noScreenHiresPerWeek).toBeCloseTo(7 / 180, 5);
    expect(r.projection.hiresWithoutScreens).toBeCloseTo(56 / 180, 5);
    expect(r.projection.expectedHires).toBeCloseTo(7.2 + 56 / 180, 5);
    // The period ratio counts only hires that had a screen: 76 screens in the window ÷ 4
    expect(r.yield.flowHires).toBe(4);
    expect(r.caveats.some(c => c.includes('had no screen on record'))).toBe(true);
    expect(r.steps.map(s => s.label)).toContain('Hires with no screen on record');
  });

  it('every provenance step names its source and the projection steps are present', () => {
    const { events, candidates } = history();
    const r = computeHiringRunway({ requisitions: [req()], candidates, events, users: USERS, config: DEFAULT_CONFIG, horizonWeeks: 8, now: NOW });
    const labels = r.steps.map(s => s.label);
    expect(labels).toEqual([
      'Openings to fill', 'Screens per week', 'Screen to hire', 'Screens per hire', 'Hires already in flight',
      'Hires from new screens within 8 weeks', 'In flight, due inside 8 weeks', 'Hires with no screen on record', 'Expected hires within horizon', 'Screens per week to close the gap',
    ]);
    for (const s of r.steps) expect(['observed', 'inferred', 'config']).toContain(s.source);
  });

  it('carries the candidates behind every count, so a screen can open them without recomputing', () => {
    const { events, candidates } = history();
    const parked = cand('PARKED', { current_stage: CanonicalStage.HM_SCREEN, current_stage_entered_at: day(45) });
    const referral = cand('REF-1', { disposition: CandidateDisposition.Hired, hired_at: day(100), current_stage: 'Hired' });
    const r = computeHiringRunway({ requisitions: [req()], candidates: [...candidates, parked, referral], events, users: USERS, config: DEFAULT_CONFIG, horizonWeeks: 8, now: NOW });
    // Pace: one ref per screen event in the window, each dated by the screen.
    expect(r.supply.screens).toHaveLength(36);
    expect(r.supply.screens.every(s => s.at instanceof Date && s.at >= r.supply.windowStart && s.at < r.supply.windowEnd)).toBe(true);
    // Yield: one ref per cohort candidate, and the hires among them.
    expect(r.yield.cohortScreened).toHaveLength(r.yield.cohortCandidates);
    expect(r.yield.cohortHireIds.sort()).toEqual(['H-0', 'H-1', 'H-2', 'H-3']);
    // Lag: the hires split exactly as the counts say.
    expect(r.lag.hiresWithScreenIds).toHaveLength(r.lag.hiresWithScreen);
    expect(r.lag.hiresWithoutScreenIds).toEqual(['REF-1']);
    // In flight: counted ids equal the count; the parked one is named, not counted.
    expect(r.inFlight.candidateIds).toHaveLength(r.inFlight.candidates);
    expect(r.inFlight.byStage.reduce((n, s) => n + s.candidateIds.length, 0)).toBe(r.inFlight.candidates);
    expect(r.inFlight.abandonedCandidateIds).toEqual(['PARKED']);
    // Demand: the open reqs and the active candidates on them.
    expect(r.demand.openReqIds).toEqual(['REQ-1']);
    expect(r.demand.openReqCandidateIds).toContain('PARKED');
    expect(r.demand.openReqCandidateIds).not.toContain('H-0');
    // Recruiter rows: REC-1 owns REQ-1, so every in-flight candidate is theirs; screens split by actor.
    const rec1 = r.recruiters.find(x => x.recruiterId === 'REC-1')!;
    const rec2 = r.recruiters.find(x => x.recruiterId === 'REC-2')!;
    expect(rec1.inFlightCandidateIds).toHaveLength(r.inFlight.candidates);
    expect(rec2.inFlightCandidateIds).toEqual([]);
    expect(rec1.screens.length + rec2.screens.length).toBe(36);
    expect(rec1.openReqCandidateIds.length).toBe(r.demand.openReqCandidateIds.length);
  });
});

describe('in-flight timing and openings without pipeline', () => {
  // The cohort hires reached HM Screen 10 days after their screen and were
  // hired 35 days after it, so the cohort's stage-to-hire time is 35 days
  // from Screen and 25 from HM Screen.
  it('counts an in-flight candidate inside a horizon only when the cohort\'s stage-to-hire time, less time already in the stage, fits', () => {
    const { events, candidates } = history();
    const atScreenToday = cand('S-TODAY', { current_stage: CanonicalStage.SCREEN, current_stage_entered_at: day(0) });   // 35 days to go
    const atHmRecent = cand('HM-RECENT', { current_stage: CanonicalStage.HM_SCREEN, current_stage_entered_at: day(2) }); // 23 days to go
    const all = [...candidates, atScreenToday, atHmRecent];
    const r4 = computeHiringRunway({ requisitions: [req()], candidates: all, events, users: USERS, config: DEFAULT_CONFIG, horizonWeeks: 4, now: NOW });
    const r8 = computeHiringRunway({ requisitions: [req()], candidates: all, events, users: USERS, config: DEFAULT_CONFIG, horizonWeeks: 8, now: NOW });

    expect(r4.inFlight.stageToHireMedianDays[CanonicalStage.SCREEN]).toBe(35);
    expect(r4.inFlight.stageToHireMedianDays[CanonicalStage.HM_SCREEN]).toBe(25);
    expect(r4.projection.inFlightBeyondIds).toContain('S-TODAY');
    expect(r4.projection.inFlightWithinIds).toContain('HM-RECENT');
    expect(r8.projection.inFlightBeyondIds).not.toContain('S-TODAY');
    expect(r4.projection.hiresInFlight!).toBeLessThan(r8.projection.hiresInFlight!);
    // Within plus beyond is the eventual expectation the panel measures.
    expect(r4.projection.hiresInFlight! + r4.projection.hiresInFlightBeyond!).toBeCloseTo(r4.inFlight.expectedHires!, 6);
    expect(r4.caveats.some(c => c.includes('not due inside 4 weeks'))).toBe(true);
    expect(r4.steps.some(s => s.label === 'In flight, due inside 4 weeks')).toBe(true);
  });

  it('names openings on open reqs with nobody past the screen, whatever aggregate coverage says', () => {
    const { events, candidates } = history();
    const empty = req({ req_id: 'REQ-2', raw_data: { openings: [{ status: 'open' }, { status: 'open' }, { status: 'open' }] } });
    const r = computeHiringRunway({ requisitions: [req(), empty], candidates, events, users: USERS, config: DEFAULT_CONFIG, horizonWeeks: 8, now: NOW });
    expect(r.demand.reqsWithoutPipelineIds).toEqual(['REQ-2']);
    expect(r.demand.openingsWithoutPipeline).toBe(3);
    expect(r.caveats.some(c => c.includes('3 openings on 1 open reqs have nobody past the screen'))).toBe(true);
  });
});

// ── Screens held (docs/unbooked-interviews-2026-10-11.md, R1/R2) ──────────
// A screen counts when Greenhouse marked it done, when a scorecard was filed
// against its booking (held), or when a scorecard is its only record
// (recorded, while scorecard-only interviews count), one per loop.
describe('measureHiringRunway: screens held, the weekly funnel\'s rule', () => {
  let n = 0;
  const KIT = 'Recruiter Screen';
  const meta = (o: Record<string, unknown>) => JSON.stringify({ interview_name: KIT, ...o });
  /** A booked screen: completed (marked done) or still INTERVIEW_SCHEDULED. */
  function booked(c: string, start: Date, completed: boolean, interviewer = 'REC-1'): Event {
    n += 1;
    return ev(completed ? EventType.SCREEN_COMPLETED : EventType.INTERVIEW_SCHEDULED, c, start, CanonicalStage.SCREEN, {
      actor_user_id: 'COORD',
      metadata_json: meta({ gh_interview_id: 7000 + n, interviewer_ids: [interviewer], started_at: start.toISOString(), ended_at: new Date(start.getTime() + 30 * 60000).toISOString(), duration_min: 30 }),
    });
  }
  /** A screen scorecard by `interviewer`, for step `step`, naming the day it was held. */
  function card(c: string, interviewer: string, held: Date, step: number, filed = held): Event {
    return ev(EventType.FEEDBACK_SUBMITTED, c, filed, CanonicalStage.SCREEN, {
      actor_user_id: interviewer,
      metadata_json: meta({ interviewer_id: interviewer, gh_interview_id: step, overall_recommendation: 'yes', interviewed_at: held.toISOString() }),
    });
  }
  /** A booking never marked done, with its interviewer's card filed two hours after it started. */
  function heldBooking(c: string, start: Date): Event[] {
    const b = booked(c, start, false);
    const step = JSON.parse(b.metadata_json as string).gh_interview_id as number;
    return [b, card(c, 'REC-1', start, step, new Date(start.getTime() + 2 * 3600000))];
  }
  // Tuesdays inside the three full weeks before NOW (Mon Aug 17, Aug 24, Aug 31).
  const W = [new Date('2026-08-18T15:00:00Z'), new Date('2026-08-25T15:00:00Z'), new Date('2026-09-01T15:00:00Z')];
  const plus = (d: Date, h: number) => new Date(d.getTime() + h * 3600000);

  function fixture() {
    const events: Event[] = [
      // Week 1: two marked done, one recorded by scorecard only.
      booked('A1', W[0], true), booked('A2', plus(W[0], 1), true),
      card('A3', 'REC-2', W[0], 8101),
      // Week 2: one marked done, one held, two recorded — one carded by two interviewers (one screen).
      booked('B1', W[1], true),
      ...heldBooking('B2', plus(W[1], 1)),
      card('B3', 'REC-2', W[1], 8201),
      card('B4', 'REC-1', W[1], 8202), card('B4', 'REC-2', W[1], 8202),
      // Week 3: three marked done.
      booked('C1', W[2], true), booked('C2', plus(W[2], 1), true), booked('C3', plus(W[2], 2), true),
    ];
    const ids = ['A1', 'A2', 'A3', 'B1', 'B2', 'B3', 'B4', 'C1', 'C2', 'C3'];
    const candidates = ids.map(id => cand(id, { current_stage: CanonicalStage.SCREEN, current_stage_entered_at: day(20) }));
    return { events, candidates };
  }
  const run = (events: Event[], candidates: Candidate[], config = DEFAULT_CONFIG) =>
    computeHiringRunway({ requisitions: [req()], candidates, events, users: USERS, config, horizonWeeks: 8, now: NOW });

  it('counts held and recorded screens in the pace, one per screen, and says how each was held', () => {
    const { events, candidates } = fixture();
    const r = run(events, candidates);
    expect(r.supply.weeklyCounts).toEqual([3, 4, 3]);
    expect(r.supply.screensPerWeek).toBe(3);
    expect(r.supply.byStatus).toEqual({ completed: 6, held: 1, recorded: 3 });
    expect(r.supply.screens).toHaveLength(10);
    expect(r.supply.screens.find(s => s.candidateId === 'B2')?.reason).toBe('Held · not marked complete in Greenhouse');
    expect(r.supply.screens.find(s => s.candidateId === 'A3')?.reason).toBe('Recorded by scorecard, not scheduled in Greenhouse');
    expect(r.supply.screens.find(s => s.candidateId === 'A1')?.reason).toBe('Completed');
    expect(r.steps.find(s => s.label === 'Screens per week')?.sourceDetail)
      .toBe('Screens held, every recruiter, from the ATS: 6 marked done in Greenhouse, 1 held against a booking, 3 recorded by scorecard only');
  });

  it('drops screens recorded by scorecard only when the switch is off; held bookings still count', () => {
    const { events, candidates } = fixture();
    const r = run(events, candidates, { ...DEFAULT_CONFIG, countScorecardOnlyInterviews: false });
    expect(r.supply.weeklyCounts).toEqual([2, 2, 3]);
    expect(r.supply.byStatus).toEqual({ completed: 6, held: 1, recorded: 0 });
  });

  it('credits a recorded screen to the card\'s interviewer on their recruiter row, with its estimated length', () => {
    const { events, candidates } = fixture();
    const r = run(events, candidates);
    const rec2 = r.recruiters.find(x => x.recruiterId === 'REC-2')!;
    // A3, B3 and B4 (B4 carded by REC-1 too: one screen, each credited once).
    expect(rec2.screens.map(s => s.candidateId).sort()).toEqual(['A3', 'B3', 'B4']);
    expect(rec2.screens.find(s => s.candidateId === 'A3')?.reason)
      .toBe('Recorded interviewer · Recorded by scorecard, not scheduled in Greenhouse · est. 30 min, org median of 7 booked screens');
    const rec1 = r.recruiters.find(x => x.recruiterId === 'REC-1')!;
    expect(rec1.screens.map(s => s.candidateId)).toContain('B4');
  });

  it('puts a hire whose only screen was recorded by scorecard among hires with a screen', () => {
    const { events, candidates } = fixture();
    const hires = [
      cand('X-REC', { disposition: CandidateDisposition.Hired, hired_at: day(10), current_stage: 'Hired' }),
      cand('X-NONE', { disposition: CandidateDisposition.Hired, hired_at: day(10), current_stage: 'Hired' }),
    ];
    const r = run([...events, card('X-REC', 'REC-2', day(40), 9001)], [...candidates, ...hires]);
    expect(r.lag.hiresWithScreenIds).toContain('X-REC');
    expect(r.lag.hiresWithoutScreenIds).toEqual(['X-NONE']);
  });

  it('times a screen recorded by scorecard from the start of the day it names, not Greenhouse\'s placeholder noon', () => {
    const { events, candidates } = fixture();
    // The card names Aug 10; the candidate moved to HM screen at 10:00 that
    // morning and was hired at 09:00 a day later (local times).
    const held = new Date(2026, 7, 10, 12);
    const hmAt = new Date(2026, 7, 10, 10);
    const hire = cand('X-DAY', { disposition: CandidateDisposition.Hired, hired_at: new Date(2026, 7, 10, 11), current_stage: 'Hired' });
    const r = run(
      [...events, card('X-DAY', 'REC-2', held, 9002), reach('X-DAY', hmAt, CanonicalStage.HM_SCREEN)],
      [...candidates, hire],
    );
    // Hired at 11:00 on the screen's day: a hire with a screen, lag 0 days.
    expect(r.lag.hiresWithScreenIds).toContain('X-DAY');
    expect(r.lag.medianDays).toBe(0);
    // The 10:00 move to HM screen comes after the screen, so it times the hire.
    expect(r.inFlight.stageToHireSamples[CanonicalStage.HM_SCREEN]).toBe(1);
    // The cohort times the screen from the start of that day.
    expect(r.yield.cohortScreened.find(s => s.candidateId === 'X-DAY')?.at).toEqual(new Date(2026, 7, 10));
  });

  it('times a screen whose card names no day from the start of its filing day, as the Recruiter page and Productivity judge it', () => {
    const { events, candidates } = fixture();
    // The card names no interview day; it was filed at 15:00 on Aug 10, after
    // a 10:00 move to HM screen and an 12:00 hire that day.
    const filed = new Date(2026, 7, 10, 15);
    const undated = ev(EventType.FEEDBACK_SUBMITTED, 'X-SUB', filed, CanonicalStage.SCREEN, {
      actor_user_id: 'REC-2',
      metadata_json: meta({ interviewer_id: 'REC-2', gh_interview_id: 9003, overall_recommendation: 'yes' }),
    });
    const hire = cand('X-SUB', { disposition: CandidateDisposition.Hired, hired_at: new Date(2026, 7, 10, 12), current_stage: 'Hired' });
    const r = run([...events, undated, reach('X-SUB', new Date(2026, 7, 10, 10), CanonicalStage.HM_SCREEN)], [...candidates, hire]);
    expect(r.lag.hiresWithScreenIds).toContain('X-SUB');
    expect(r.inFlight.stageToHireSamples[CanonicalStage.HM_SCREEN]).toBe(1);
  });

  it('counts a scorecard for a kit nobody ever booked at Greenhouse\'s stage (until an admin maps the step)', () => {
    const { events, candidates } = fixture();
    const review = ev(EventType.FEEDBACK_SUBMITTED, 'C9', W[2], CanonicalStage.SCREEN, {
      metadata_json: JSON.stringify({ interviewer_id: 'REC-2', interview_name: 'Application Review', gh_interview_id: 9900, interviewed_at: W[2].toISOString() }),
    });
    const r = run([...events, review], [...candidates, cand('C9')]);
    expect(r.supply.weeklyCounts).toEqual([3, 4, 4]);
  });

  it('runs at the weekly funnel\'s pace: the median of the same three full weeks of Screens held', () => {
    const { events, candidates } = fixture();
    const r = run(events, candidates);
    const filter: MetricFilters = { dateRange: { startDate: r.supply.windowStart, endDate: NOW }, useWeighted: false, normalizeByLoad: false };
    const weeks = calculateWeeklyTrends(candidates, events, [req()], filter, undefined, undefined, { now: NOW });
    const inWindow = weeks.filter(w => w.weekStart >= r.supply.windowStart && w.weekStart < r.supply.windowEnd);
    expect(inWindow).toHaveLength(3);
    expect(inWindow.map(w => w.screens)).toEqual(r.supply.weeklyCounts);
    const funnelMedian = inWindow.map(w => w.screens as number).sort((a, b) => a - b)[1];
    expect(funnelMedian).toBe(r.supply.screensPerWeek);
  });
});
