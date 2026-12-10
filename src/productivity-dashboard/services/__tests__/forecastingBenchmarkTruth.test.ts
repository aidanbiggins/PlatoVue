// Forecasting benchmark truth tests
//
// Locks in three fixes to buildForecastingBenchmarks:
//   1. Hires are counted with the enrichment-aware selectors (is_hire /
//      is_recruited_hire), not `disposition === 'Hired'`.
//   2. Source hire rate is hires / everyone from that source. It used to be
//      handed only the hires, so every source reported ~100%.
//   3. A stage with no candidates in it has NO observed conversion — the prior
//      applies. It must never become a 100% pass rate via a floored denominator,
//      and an observed 0 must never be overwritten by the prior.
//   4. medianTTF is time to FILL, measured on hires with the shared fill clock
//      (services/fillClock.ts). It used to be `closed_at - opened_at` over
//      closed reqs — time to CLOSE — with a `: 0` fallback that fed fabricated
//      instant fills into the forecast.
//
// The worker loader is mocked because it carries `import.meta.url`, which the
// CJS Jest environment cannot parse.

import { buildForecastingBenchmarks, predictTimeToFill, prepareSimulationParameters, calculateActiveRoleHealth } from '../forecastingService';
import type { CohortBenchmarkWithStageSamples } from '../forecastingService';
import { DEFAULT_CONFIG } from '../../types/config';
import {
  CandidateDisposition,
  CanonicalStage,
  EventType,
  Function as ReqFunction,
  HeadcountType,
  LocationRegion,
  LocationType,
  RequisitionStatus,
} from '../../types/entities';
import type { Candidate, Event, Requisition } from '../../types/entities';

// jest.mock is hoisted above the imports by babel-plugin-jest-hoist.
jest.mock('../../workers/forecastingWorkerLoader', () => ({
  getForecastingWorker: jest.fn(() => null),
}));

// ── Factories ────────────────────────────────────────────────

function makeReq(overrides: Partial<Requisition> = {}): Requisition {
  return {
    req_id: 'REQ-1',
    req_title: 'Software Engineer',
    function: ReqFunction.Engineering,
    job_family: 'Backend',
    level: 'L4',
    location_type: LocationType.Remote,
    location_region: LocationRegion.AMER,
    location_city: null,
    comp_band_min: null,
    comp_band_max: null,
    opened_at: new Date('2024-01-01'),
    closed_at: new Date('2024-02-15'),
    status: RequisitionStatus.Closed,
    hiring_manager_id: 'HM-1',
    recruiter_id: 'REC-1',
    business_unit: 'Product',
    headcount_type: HeadcountType.New,
    priority: null,
    target_start_date: null,
    candidate_slate_required: false,
    search_firm_used: false,
    ...overrides,
  };
}

let candSeq = 0;
function makeCandidate(overrides: Partial<Candidate> = {}): Candidate {
  candSeq += 1;
  return {
    candidate_id: `CAND-${candSeq}`,
    name: null,
    req_id: 'REQ-1',
    source: 'Referral',
    applied_at: new Date('2024-01-05'),
    first_contacted_at: null,
    current_stage: 'Screen',
    current_stage_entered_at: new Date('2024-01-10'),
    disposition: CandidateDisposition.Active,
    hired_at: null,
    offer_extended_at: null,
    offer_accepted_at: null,
    ...overrides,
  };
}

let eventSeq = 0;
function makeEvent(overrides: Partial<Event> = {}): Event {
  eventSeq += 1;
  return {
    event_id: `EV-${eventSeq}`,
    candidate_id: 'CAND-1',
    req_id: 'REQ-1',
    event_type: EventType.STAGE_CHANGE,
    from_stage: null,
    to_stage: CanonicalStage.SCREEN,
    actor_user_id: 'REC-1',
    event_at: new Date('2024-01-10'),
    ...overrides,
  } as Event;
}

const build = (reqs: Requisition[], cands: Candidate[], events: Event[]) =>
  buildForecastingBenchmarks(reqs, cands, events, [], [], DEFAULT_CONFIG);

// ── 1. Hire counting ─────────────────────────────────────────

describe('buildForecastingBenchmarks — hires counted via the hire selectors', () => {
  it('counts a hire the ATS flagged via is_hire even when disposition is not Hired', () => {
    const req = makeReq();
    const candidates = [
      // Enrichment says hire; disposition still reads Active (ATS never wrote it).
      makeCandidate({ source: 'Referral', is_hire: true, hired_at: new Date('2024-02-10') }),
      makeCandidate({ source: 'Referral', disposition: CandidateDisposition.Rejected }),
    ];

    const benchmarks = build([req], candidates, []);

    // 1 hire out of 2 Referral candidates.
    expect(benchmarks.global.sourceHireRates['Referral']).toBeCloseTo(0.5, 5);
  });

  it('does not count a candidate whose enrichment flag says they are not a hire', () => {
    const req = makeReq();
    const candidates = [
      // disposition says Hired, enrichment corrected it (e.g. erroneous hire date).
      makeCandidate({
        source: 'Referral',
        disposition: CandidateDisposition.Hired,
        hired_at: new Date('2024-02-10'),
        is_hire: false,
        is_recruited_hire: false,
      }),
      makeCandidate({ source: 'Referral', disposition: CandidateDisposition.Rejected }),
    ];

    const benchmarks = build([req], candidates, []);

    expect(benchmarks.global.sourceHireRates['Referral']).toBe(0);
  });

  it('counts a hire with no hired_at timestamp as a hire (it only contributes no TTF)', () => {
    const req = makeReq();
    const candidates = [
      makeCandidate({ source: 'Referral', disposition: CandidateDisposition.Hired, hired_at: null }),
      makeCandidate({ source: 'Referral', disposition: CandidateDisposition.Rejected }),
    ];

    const benchmarks = build([req], candidates, []);

    expect(benchmarks.global.sourceHireRates['Referral']).toBeCloseTo(0.5, 5);
    expect(benchmarks.global.sourceTTF['Referral']).toBeUndefined();
  });
});

// ── 2. Source hire rate cohort ───────────────────────────────

describe('buildForecastingBenchmarks — source hire rate uses the full population', () => {
  it('divides hires by everyone from that source, not by the hires alone', () => {
    const req = makeReq();
    const candidates = [
      makeCandidate({
        source: 'Job Board',
        disposition: CandidateDisposition.Hired,
        applied_at: new Date('2024-01-05'),
        hired_at: new Date('2024-02-04'),
      }),
      ...Array.from({ length: 9 }, () =>
        makeCandidate({ source: 'Job Board', disposition: CandidateDisposition.Rejected })
      ),
    ];

    const benchmarks = build([req], candidates, []);

    // 1 hire / 10 applicants = 10%. The old code passed only hires, giving 100%.
    expect(benchmarks.global.sourceHireRates['Job Board']).toBeCloseTo(0.1, 5);
    expect(benchmarks.global.sourceHireRates['Job Board']).toBeLessThan(1);
    expect(benchmarks.global.sourceSampleSizes['Job Board']).toBe(10);
  });

  it('reports 0% for a source that has produced no hires', () => {
    const req = makeReq();
    const candidates = [
      makeCandidate({ source: 'Agency', disposition: CandidateDisposition.Rejected }),
      makeCandidate({ source: 'Agency', disposition: CandidateDisposition.Rejected }),
      makeCandidate({
        source: 'Referral',
        disposition: CandidateDisposition.Hired,
        hired_at: new Date('2024-02-04'),
      }),
    ];

    const benchmarks = build([req], candidates, []);

    expect(benchmarks.global.sourceHireRates['Agency']).toBe(0);
    expect(benchmarks.global.sourceHireRates['Referral']).toBe(1);
  });

  it('keeps every source hire rate at or below 100%', () => {
    const req = makeReq();
    const candidates = [
      makeCandidate({ source: 'Referral', disposition: CandidateDisposition.Hired, hired_at: new Date('2024-02-04') }),
      makeCandidate({ source: 'Job Board', disposition: CandidateDisposition.Active }),
      makeCandidate({ source: 'Agency', disposition: CandidateDisposition.Rejected }),
    ];

    const benchmarks = build([req], candidates, []);

    for (const rate of Object.values(benchmarks.global.sourceHireRates)) {
      expect(rate).toBeGreaterThanOrEqual(0);
      expect(rate).toBeLessThanOrEqual(1);
    }
  });
});

// ── 3. Stage conversion: unknown vs observed zero ────────────

describe('buildForecastingBenchmarks — stage conversion rates', () => {
  it('falls back to the prior (not 100%) when no candidate ever entered the stage', () => {
    const req = makeReq();
    // Three candidates reach OFFER without any ONSITE record — the old code
    // floored the ONSITE denominator at 1 and reported a 100% ONSITE pass rate.
    const candidates = [
      makeCandidate({ candidate_id: 'C1', current_stage: 'Offer' }),
      makeCandidate({ candidate_id: 'C2', current_stage: 'Offer' }),
      makeCandidate({ candidate_id: 'C3', current_stage: 'Offer' }),
    ];
    const events = candidates.map(c =>
      makeEvent({ candidate_id: c.candidate_id, to_stage: CanonicalStage.OFFER })
    );

    const benchmarks = build([req], candidates, events);

    // An unobserved stage has no rate at all: not 100%, and no 0.4 prior.
    expect(benchmarks.global.stageConversionRates[CanonicalStage.ONSITE]).toBeUndefined();
  });

  it('keeps an observed conversion of 0 instead of replacing it with the prior', () => {
    const req = makeReq();
    // Four candidates reached SCREEN, none reached HM_SCREEN → observed 0%.
    const candidates = Array.from({ length: 4 }, (_, i) =>
      makeCandidate({ candidate_id: `S${i}`, current_stage: 'Screen' })
    );
    const events = candidates.map(c =>
      makeEvent({ candidate_id: c.candidate_id, to_stage: CanonicalStage.SCREEN })
    );

    const benchmarks = build([req], candidates, events);

    // SCREEN prior is 0.4; the measured value is 0 and must survive.
    expect(benchmarks.global.stageConversionRates[CanonicalStage.SCREEN]).toBe(0);
  });

  it('reports the observed rate when both stages have candidates', () => {
    const req = makeReq();
    const candidates = [
      makeCandidate({ candidate_id: 'A1' }),
      makeCandidate({ candidate_id: 'A2' }),
      makeCandidate({ candidate_id: 'A3' }),
      makeCandidate({ candidate_id: 'A4' }),
    ];
    const events = [
      ...candidates.map(c => makeEvent({ candidate_id: c.candidate_id, to_stage: CanonicalStage.SCREEN })),
      makeEvent({ candidate_id: 'A1', to_stage: CanonicalStage.HM_SCREEN, event_at: new Date('2024-01-15') }),
    ];

    const benchmarks = build([req], candidates, events);

    // 1 of 4 SCREEN candidates reached HM_SCREEN.
    expect(benchmarks.global.stageConversionRates[CanonicalStage.SCREEN]).toBeCloseTo(0.25, 5);
  });
});

// ── 4. Time to fill: the fill clock, not the req's open→close span ──

describe('buildForecastingBenchmarks — medianTTF measures fills, not closes', () => {
  it('ignores a closed requisition that produced no hire', () => {
    // Req opened 2024-01-01, closed 2024-02-15 with everyone rejected. The old
    // formula (closed_at - opened_at) reported this as a 45-day "fill".
    const req = makeReq();
    const candidates = [
      makeCandidate({ disposition: CandidateDisposition.Rejected }),
      makeCandidate({ disposition: CandidateDisposition.Rejected }),
    ];

    const benchmarks = build([req], candidates, []);

    // No hire → no observed fill time → no number (no 45-day prior), and an honest n.
    expect(benchmarks.global.ttfSampleSize).toBe(0);
    expect(benchmarks.global.medianTTF).toBeNull();
    // The closed req is still a closed req for the depth/cohort sample.
    expect(benchmarks.global.sampleSize).toBe(1);
  });

  it('measures from the opening the hire filled, not the job-level open date', () => {
    // Job open date says 2024-01-01; the opening this application filled opened
    // 2024-06-01. Greenhouse's own report — and ours — starts at the opening.
    const req = makeReq({
      req_id: 'REQ-OPEN',
      opened_at: new Date('2024-01-01'),
      closed_at: new Date('2024-07-01'),
      first_opening_opened_at: new Date('2024-06-01'),
      raw_data: { openings: [{ opened_at: '2024-06-01T00:00:00Z', application_id: 555 }] },
    } as Partial<Requisition>);
    const candidates = [
      makeCandidate({
        candidate_id: 'gh-app-555',
        req_id: 'REQ-OPEN',
        disposition: CandidateDisposition.Hired,
        applied_at: new Date('2024-06-05'),
        hired_at: new Date('2024-07-01'),
      }),
    ];

    const benchmarks = build([req], candidates, []);

    // 2024-06-01 → 2024-07-01 = 30 days. From the job open date it would be 182.
    expect(benchmarks.global.medianTTF).toBe(30);
    expect(benchmarks.global.ttfSampleSize).toBe(1);
    expect(benchmarks.global.ttfNotMeasurable).toBe(0);
  });

  it('EXCLUDES a hire with no measurable start instead of counting it as 0 days', () => {
    // No opening records and no job open date: the ATS never said when this
    // search started. The old code fell back to `: 0` — a fabricated instant
    // fill that dragged every forecast down.
    const req = makeReq({ opened_at: null });
    const candidates = [
      makeCandidate({
        disposition: CandidateDisposition.Hired,
        applied_at: new Date('2024-01-05'),
        hired_at: new Date('2024-02-10'),
      }),
    ];

    const benchmarks = build([req], candidates, []);

    expect(benchmarks.global.ttfSampleSize).toBe(0);
    expect(benchmarks.global.ttfNotMeasurable).toBe(1);
    // Never 0: an unmeasurable hire contributes nothing, so there is no fill time.
    expect(benchmarks.global.medianTTF).toBeNull();
    expect(benchmarks.global.p25TTF).toBeNull();
    expect(benchmarks.global.p75TTF).toBeNull();
  });

  it('excludes a hire whose dates run backwards rather than reporting 0', () => {
    // hired_at before the requisition opened — a data fault, not a fast fill.
    const req = makeReq({ opened_at: new Date('2024-03-01') });
    const candidates = [
      makeCandidate({
        disposition: CandidateDisposition.Hired,
        applied_at: new Date('2024-03-05'),
        hired_at: new Date('2024-02-01'),
      }),
    ];

    const benchmarks = build([req], candidates, []);

    expect(benchmarks.global.ttfSampleSize).toBe(0);
    expect(benchmarks.global.ttfNotMeasurable).toBe(1);
    expect(benchmarks.global.medianTTF).toBeNull();
  });

  it('keeps an observed 0-day fill as 0', () => {
    // Same-day fill. The old `.filter(d => d > 0)` deleted this observation
    // along with the fabricated zeros it was written to hide.
    const req = makeReq({ opened_at: new Date('2024-01-01'), closed_at: new Date('2024-01-01') });
    const candidates = [
      makeCandidate({
        disposition: CandidateDisposition.Hired,
        applied_at: new Date('2024-01-01'),
        hired_at: new Date('2024-01-01'),
      }),
    ];

    const benchmarks = build([req], candidates, []);

    expect(benchmarks.global.ttfSampleSize).toBe(1);
    expect(benchmarks.global.medianTTF).toBe(0);
  });

  it('counts a hire on a still-open requisition — a fill is a fill', () => {
    const req = makeReq({
      req_id: 'REQ-LIVE',
      status: RequisitionStatus.Open,
      opened_at: new Date('2024-01-01'),
      closed_at: null,
    });
    const candidates = [
      makeCandidate({
        req_id: 'REQ-LIVE',
        disposition: CandidateDisposition.Hired,
        applied_at: new Date('2024-01-05'),
        hired_at: new Date('2024-02-10'),
      }),
    ];

    const benchmarks = build([req], candidates, []);

    // 2024-01-01 → 2024-02-10 = 40 days, on a req that has closed nothing.
    expect(benchmarks.global.medianTTF).toBe(40);
    expect(benchmarks.global.ttfSampleSize).toBe(1);
    expect(benchmarks.global.sampleSize).toBe(0);
  });
});

// ── 5. The prediction reports the sample it was actually built from ──

describe('predictTimeToFill — sample size is the measured hires', () => {
  const roleProfile = {
    function: ReqFunction.Engineering,
    level: 'L4',
    locationType: LocationType.Remote,
    jobFamily: 'Backend',
    hiringManagerId: 'HM-1',
  };

  it('reports the hires behind the median, not the cohort of closed reqs', () => {
    // 12 closed reqs, but only 2 of them ever produced a measurable hire.
    const reqs = Array.from({ length: 12 }, (_, i) =>
      makeReq({ req_id: `R-${i}`, opened_at: new Date('2024-01-01'), closed_at: new Date('2024-02-15') })
    );
    const candidates = [
      makeCandidate({ req_id: 'R-0', disposition: CandidateDisposition.Hired, hired_at: new Date('2024-02-10') }),
      makeCandidate({ req_id: 'R-1', disposition: CandidateDisposition.Hired, hired_at: new Date('2024-02-10') }),
    ];

    const benchmarks = build(reqs, candidates, []);
    const prediction = predictTimeToFill(roleProfile as any, benchmarks, [], DEFAULT_CONFIG);

    expect(benchmarks.global.sampleSize).toBe(12);
    expect(prediction.sampleSize).toBe(2);
    // 2 measured hires is a low-confidence, prior-adjacent benchmark — reporting
    // n=12 described a cohort that no longer feeds the number.
    expect(prediction.confidenceLevel).toBe('low');
    expect(prediction.isFallback).toBe(true);
  });
});

// ── 6. Evidence: every sample size carries the rows it counted ──

describe('buildForecastingBenchmarks — evidence beside each count', () => {
  it('carries the candidates behind each stage conversion denominator, matching the sample size', () => {
    const req = makeReq();
    const candidates = [
      makeCandidate({ candidate_id: 'A1' }),
      makeCandidate({ candidate_id: 'A2' }),
      makeCandidate({ candidate_id: 'A3' }),
    ];
    const events = [
      ...candidates.map(c => makeEvent({ candidate_id: c.candidate_id, to_stage: CanonicalStage.SCREEN })),
      makeEvent({ candidate_id: 'A1', to_stage: CanonicalStage.HM_SCREEN, event_at: new Date('2024-01-15') }),
    ];

    const global = build([req], candidates, events).global as CohortBenchmarkWithStageSamples;

    for (const stage of [CanonicalStage.SCREEN, CanonicalStage.HM_SCREEN, CanonicalStage.ONSITE, CanonicalStage.OFFER]) {
      expect(global.stageConversionSampleIds[stage]).toHaveLength(global.stageConversionSampleSizes[stage]);
    }
    expect(new Set(global.stageConversionSampleIds[CanonicalStage.SCREEN])).toEqual(new Set(['A1', 'A2', 'A3']));
    expect(global.stageConversionSampleIds[CanonicalStage.HM_SCREEN]).toEqual(['A1']);
    expect(global.stageConversionSampleIds[CanonicalStage.ONSITE]).toEqual([]);
  });

  it('carries one ref per measured stay behind each stage duration, with the stay\'s entry date', () => {
    const req = makeReq();
    const candidates = [makeCandidate({ candidate_id: 'A1' }), makeCandidate({ candidate_id: 'A2' })];
    const events = [
      makeEvent({ candidate_id: 'A1', to_stage: CanonicalStage.SCREEN, event_at: new Date('2024-01-10') }),
      makeEvent({ candidate_id: 'A1', to_stage: CanonicalStage.HM_SCREEN, event_at: new Date('2024-01-17') }),
      makeEvent({ candidate_id: 'A2', to_stage: CanonicalStage.SCREEN, event_at: new Date('2024-01-12') }),
      makeEvent({ candidate_id: 'A2', to_stage: CanonicalStage.ONSITE, event_at: new Date('2024-01-20') }),
    ];

    const screen = build([req], candidates, events).global.stageDurations.find(d => d.stage === CanonicalStage.SCREEN)!;

    expect(screen.sampleSize).toBe(2);
    expect(screen.sampleRefs).toHaveLength(2);
    expect(screen.sampleRefs!.map(r => r.candidateId).sort()).toEqual(['A1', 'A2']);
    expect(screen.sampleRefs!.find(r => r.candidateId === 'A1')!.at).toEqual(new Date('2024-01-10'));
  });

  it('hands the ids and refs to the simulation parameters under the sample-size keys', () => {
    const req = makeReq();
    const candidates = [makeCandidate({ candidate_id: 'A1' }), makeCandidate({ candidate_id: 'A2' })];
    const events = [
      makeEvent({ candidate_id: 'A1', to_stage: CanonicalStage.SCREEN, event_at: new Date('2024-01-10') }),
      makeEvent({ candidate_id: 'A1', to_stage: CanonicalStage.HM_SCREEN, event_at: new Date('2024-01-17') }),
      makeEvent({ candidate_id: 'A2', to_stage: CanonicalStage.SCREEN, event_at: new Date('2024-01-12') }),
    ];
    const benchmarks = build([req], candidates, events);
    const params = prepareSimulationParameters(
      { function: 'Nope', level: 'Nope', locationType: 'Nope', jobFamily: 'Nope' },
      benchmarks,
      DEFAULT_CONFIG
    );

    expect(params.sampleCandidateIds![`${CanonicalStage.SCREEN}_rate`]).toHaveLength(params.sampleSizes[`${CanonicalStage.SCREEN}_rate`]);
    expect(params.sampleRefs![`${CanonicalStage.SCREEN}_duration`]).toHaveLength(params.sampleSizes[`${CanonicalStage.SCREEN}_duration`]);
  });

  it('carries the active candidates a req\'s pipeline depth counted', () => {
    const req = makeReq({ status: RequisitionStatus.Open, closed_at: null });
    const candidates = [
      makeCandidate({ candidate_id: 'A1' }),
      makeCandidate({ candidate_id: 'A2' }),
      makeCandidate({ candidate_id: 'A3', disposition: CandidateDisposition.Rejected }),
    ];

    const [health] = calculateActiveRoleHealth([req], candidates, [], [], [], DEFAULT_CONFIG);

    expect(health.currentPipelineDepth).toBe(2);
    expect(health.pipelineCandidateIds).toEqual(['A1', 'A2']);
  });
});
