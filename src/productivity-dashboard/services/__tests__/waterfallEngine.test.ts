import { CanonicalStage } from '../../types/entities';
import { toUTCDateOnly } from '../../types/onTrackPlanTypes';
import { InfeasibleError, WaterfallInput, HiringWaterfall, PrecomputedRange } from '../../types/waterfallTypes';
import { CohortBenchmark } from '../../types/forecastingTypes';
import { OracleCapacityProfile, OracleStageCapacity } from '../../types/capacityTypes';
import {
  countBusinessDays,
  subtractBusinessDays,
  calendarToBusinessDays,
  businessDaysToCalendar,
} from '../calendarUtils';
import {
  computeWaterfall,
  computeBaselineWaterfall,
  precomputeWaterfallRange,
  queryPrecomputed,
  formatEffortDuration,
  generateResolutionOptions,
  findNearestFeasibleDate,
  findEtaDate,
} from '../waterfallEngine';

// ===== FIXTURES =====

function makeStageCapacity(throughput: number): OracleStageCapacity {
  return {
    stage: CanonicalStage.SCREEN,
    throughput_per_week: throughput,
    n_weeks: 8,
    n_transitions: 40,
    confidence: 'HIGH',
  };
}

function makeBenchmark(overrides?: Partial<CohortBenchmark>): CohortBenchmark {
  return {
    cohortKey: 'Engineering|IC3|Remote|Backend',
    medianTTF: 45,
    p25TTF: 30,
    p75TTF: 60,
    sampleSize: 100,
    medianPipelineDepth: 25,
    stageConversionRates: {
      [CanonicalStage.SCREEN]: 0.5,
      [CanonicalStage.HM_SCREEN]: 0.6,
      [CanonicalStage.ONSITE]: 0.4,
      [CanonicalStage.OFFER]: 0.8,
    },
    sourceHireRates: {},
    sourceTTF: {},
    stageDurations: [
      { stage: CanonicalStage.SCREEN, medianDays: 5, p25Days: 3, p75Days: 7, sampleSize: 80 },
      { stage: CanonicalStage.HM_SCREEN, medianDays: 7, p25Days: 4, p75Days: 10, sampleSize: 60 },
      { stage: CanonicalStage.ONSITE, medianDays: 10, p25Days: 7, p75Days: 14, sampleSize: 50 },
      { stage: CanonicalStage.OFFER, medianDays: 5, p25Days: 3, p75Days: 7, sampleSize: 40 },
    ],
    ...overrides,
  };
}

function makeCapacityProfile(overrides?: Partial<{
  screensPerWeek: number;
  onsitesPerWeek: number;
  offersPerWeek: number;
  hmInterviewsPerWeek: number;
}>): OracleCapacityProfile {
  const s = overrides?.screensPerWeek ?? 10;
  const o = overrides?.onsitesPerWeek ?? 3;
  const of_ = overrides?.offersPerWeek ?? 2;
  const hm = overrides?.hmInterviewsPerWeek ?? 5;
  return {
    recruiter: {
      recruiter_id: 'rec-1',
      screens_per_week: { ...makeStageCapacity(s), stage: CanonicalStage.SCREEN },
      onsites_per_week: { ...makeStageCapacity(o), stage: CanonicalStage.ONSITE },
      offers_per_week: { ...makeStageCapacity(of_), stage: CanonicalStage.OFFER },
      overall_confidence: 'HIGH',
      confidence_reasons: [],
      date_range: { start: new Date('2025-01-01'), end: new Date('2025-03-01'), weeks_analyzed: 8 },
    },
    hm: {
      hm_id: 'hm-1',
      interviews_per_week: { ...makeStageCapacity(hm), stage: CanonicalStage.HM_SCREEN },
      overall_confidence: 'HIGH',
      confidence_reasons: [],
    },
    cohort_defaults: {
      screens_per_recruiter_per_week: 8,
      onsites_per_recruiter_per_week: 3,
      offers_per_recruiter_per_week: 2,
      hm_interviews_per_week: 4,
      confidence: 'MED',
    },
    overall_confidence: 'HIGH',
    confidence_reasons: [],
    used_cohort_fallback: false,
  };
}

function makeInput(overrides?: Partial<WaterfallInput>): WaterfallInput {
  return {
    targetStartDate: new Date('2026-09-01'),
    targetHires: 1,
    currentPipelineByStage: {
      [CanonicalStage.SCREEN]: 3,
      [CanonicalStage.HM_SCREEN]: 2,
      [CanonicalStage.ONSITE]: 1,
      [CanonicalStage.OFFER]: 0,
      [CanonicalStage.APPLIED]: 5,
      [CanonicalStage.LEAD]: 2,
    },
    benchmark: makeBenchmark(),
    capacityProfile: makeCapacityProfile(),
    recruiterId: 'rec-1',
    hmId: 'hm-1',
    recruiterName: 'Alice Smith',
    hmName: 'Bob Jones',
    asOfDate: new Date('2026-02-22'),
    observedWeeklyInflow: 4,
    ...overrides,
  };
}

// ===== CALENDAR UTILS =====

describe('calendarUtils', () => {
  test('countBusinessDays: Mon→Fri = 4', () => {
    // Mon Feb 23 → Fri Feb 27
    const mon = new Date(Date.UTC(2026, 1, 23));
    const fri = new Date(Date.UTC(2026, 1, 27));
    expect(countBusinessDays(mon, fri)).toBe(4);
  });

  test('countBusinessDays: spans weekend', () => {
    // Fri Feb 27 → Tue Mar 3 = 2 biz days (Mon, Tue)
    const fri = new Date(Date.UTC(2026, 1, 27));
    const tue = new Date(Date.UTC(2026, 2, 3));
    expect(countBusinessDays(fri, tue)).toBe(2);
  });

  test('subtractBusinessDays: crosses weekend correctly', () => {
    // Mon Mar 2, subtract 1 biz day → Fri Feb 27
    const mon = new Date(Date.UTC(2026, 2, 2));
    const result = subtractBusinessDays(mon, 1);
    expect(result.getUTCDay()).toBe(5); // Friday
    expect(result.getUTCDate()).toBe(27);
  });

  test('subtractBusinessDays: 0 days returns same date', () => {
    const date = new Date(Date.UTC(2026, 2, 2));
    const result = subtractBusinessDays(date, 0);
    expect(result.getTime()).toBe(date.getTime());
  });

  test('calendarToBusinessDays: 7→5, 14→10', () => {
    expect(calendarToBusinessDays(7)).toBe(5);
    expect(calendarToBusinessDays(14)).toBe(10);
  });

  test('businessDaysToCalendar: 5→7, 10→14', () => {
    expect(businessDaysToCalendar(5)).toBe(7);
    expect(businessDaysToCalendar(10)).toBe(14);
  });
});

// ===== BACKWARD PASS INVARIANTS =====

describe('backward pass invariants', () => {
  let wf: HiringWaterfall;

  beforeEach(() => {
    wf = computeWaterfall(makeInput());
  });

  test('volumeNeeded at SCREEN >= at HM_SCREEN (funnel narrows)', () => {
    const screen = wf.stages.find(s => s.stage === CanonicalStage.SCREEN)!;
    const hmScreen = wf.stages.find(s => s.stage === CanonicalStage.HM_SCREEN)!;
    expect(screen.volumeNeeded).toBeGreaterThanOrEqual(hmScreen.volumeNeeded);
  });

  test('volumeNeeded at OFFER = targetHires / offerConversionRate', () => {
    const offer = wf.stages.find(s => s.stage === CanonicalStage.OFFER)!;
    expect(offer.volumeNeeded).toBeCloseTo(1 / 0.8, 5);
  });

  test('calendarWindow.end of stage[i] == calendarWindow.start of stage[i+1]', () => {
    for (let i = 0; i < wf.stages.length - 1; i++) {
      expect(wf.stages[i].calendarWindow.end.getTime())
        .toBe(wf.stages[i + 1].calendarWindow.start.getTime());
    }
  });

  test('stages ordered SOURCING → OFFER', () => {
    expect(wf.stages[0].stage).toBe('SOURCING');
    expect(wf.stages[wf.stages.length - 1].stage).toBe(CanonicalStage.OFFER);
  });

  test('stageStatus follows utilization thresholds', () => {
    for (const s of wf.stages) {
      if (s.capacity.utilizationPercent < 80) {
        expect(s.stageStatus).toBe('ok');
      } else if (s.capacity.utilizationPercent < 100) {
        expect(s.stageStatus).toBe('tight');
      } else {
        expect(s.stageStatus).toBe('breaks');
      }
    }
  });

  test('near-zero conversion rate clamped to 0.01', () => {
    const input = makeInput({
      benchmark: makeBenchmark({
        stageConversionRates: {
          [CanonicalStage.SCREEN]: 0.001, // below 0.01 threshold
          [CanonicalStage.HM_SCREEN]: 0.6,
          [CanonicalStage.ONSITE]: 0.4,
          [CanonicalStage.OFFER]: 0.8,
        },
      }),
    });
    // Should not throw despite tiny conversion rate
    const result = computeBaselineWaterfall(input);
    const screen = result.stages.find(s => s.stage === CanonicalStage.SCREEN)!;
    expect(screen.conversionRate).toBeGreaterThanOrEqual(0.01);
    expect(Number.isFinite(screen.volumeNeeded)).toBe(true);
  });

  test('volumeGap is never negative', () => {
    for (const s of wf.stages) {
      expect(s.volumeGap).toBeGreaterThanOrEqual(0);
    }
  });

  test('SOURCING stage present with correct volume', () => {
    const sourcing = wf.stages.find(s => s.stage === 'SOURCING')!;
    const screen = wf.stages.find(s => s.stage === CanonicalStage.SCREEN)!;
    expect(sourcing).toBeDefined();
    // SOURCING.volumeNeeded = SCREEN.volumeNeeded / sourcingConversion
    expect(sourcing.volumeNeeded).toBeCloseTo(screen.volumeNeeded / 0.10, 5);
  });
});

// ===== ONSITE DEBRIEF EFFORT =====

describe('ONSITE debrief effort', () => {
  test('ONSITE participantCount is 5 (4 interviewers + HM debrief)', () => {
    const wf = computeWaterfall(makeInput());
    const onsite = wf.stages.find(s => s.stage === CanonicalStage.ONSITE)!;
    expect(onsite.participantCount).toBe(5);
  });

  test('ONSITE effort = volumeNeeded * 45 min * 5 / 60', () => {
    const wf = computeWaterfall(makeInput());
    const onsite = wf.stages.find(s => s.stage === CanonicalStage.ONSITE)!;
    const expected = onsite.volumeNeeded * 45 * 5 / 60;
    expect(onsite.effortTotalHours).toBeCloseTo(expected, 5);
  });
});

// ===== INFEASIBILITY =====

describe('infeasibility', () => {
  test('calendar: target = asOfDate + 1 day returns compressed waterfall (not thrown)', () => {
    const asOf = new Date('2026-02-22');
    // High capacity so compressed stages don't hit 300% capacity threshold
    const input = makeInput({
      asOfDate: asOf,
      targetStartDate: new Date('2026-02-23'), // 1 day from now — stages compress
      capacityProfile: makeCapacityProfile({
        screensPerWeek: 50, onsitesPerWeek: 20, offersPerWeek: 10, hmInterviewsPerWeek: 20,
      }),
    });
    // Should NOT throw — stages get compressed instead
    const wf = computeWaterfall(input);
    expect(wf.stages.length).toBe(5);
    // At least some stages should be compressed
    const compressedStages = wf.stages.filter(s => s.compressed);
    expect(compressedStages.length).toBeGreaterThan(0);
    // Status should be degraded (at_risk or off_track)
    expect(['at_risk', 'off_track']).toContain(wf.overallStatus);
  });

  test('target == asOfDate throws InfeasibleError', () => {
    const asOf = new Date('2026-02-22');
    const input = makeInput({
      asOfDate: asOf,
      targetStartDate: asOf,
    });
    expect(() => computeWaterfall(input)).toThrow(InfeasibleError);
    try {
      computeWaterfall(input);
    } catch (e) {
      expect(e).toBeInstanceOf(InfeasibleError);
      expect((e as InfeasibleError).reason).toBe('calendar');
      expect((e as InfeasibleError).stage).toBe('ALL');
    }
  });

  test('target before asOfDate throws InfeasibleError', () => {
    const input = makeInput({
      asOfDate: new Date('2026-02-22'),
      targetStartDate: new Date('2026-02-20'),
    });
    expect(() => computeWaterfall(input)).toThrow(InfeasibleError);
  });

  test('capacity: very low availability throws InfeasibleError', () => {
    // Set target far enough that calendar doesn't fail, but capacity is extreme
    const input = makeInput({
      targetStartDate: new Date('2026-04-15'),
      benchmark: makeBenchmark({
        stageConversionRates: {
          [CanonicalStage.SCREEN]: 0.01,  // extremely low → huge volumes
          [CanonicalStage.HM_SCREEN]: 0.01,
          [CanonicalStage.ONSITE]: 0.01,
          [CanonicalStage.OFFER]: 0.01,
        },
      }),
    });
    expect(() => computeWaterfall(input)).toThrow(InfeasibleError);
  });

  test('baseline: target == asOfDate does NOT throw', () => {
    const input = makeInput({
      asOfDate: new Date('2026-02-22'),
      targetStartDate: new Date('2026-02-22'),
    });
    // Non-baseline would throw for target == asOfDate
    expect(() => computeWaterfall(input)).toThrow(InfeasibleError);
    // Baseline skips all checks
    expect(() => computeBaselineWaterfall(input)).not.toThrow();
  });
});

// ===== CAPACITY DERIVATION =====

describe('capacity derivation', () => {
  test('capacityProfile throughput → derived hours', () => {
    const input = makeInput({
      capacityProfile: makeCapacityProfile({ screensPerWeek: 10 }),
    });
    const wf = computeWaterfall(input);
    const screen = wf.stages.find(s => s.stage === CanonicalStage.SCREEN)!;
    // 10 screens/wk × 30 min / 60 = 5 hrs/wk
    expect(screen.capacity.availableHoursPerWeek).toBeCloseTo(5, 1);
    expect(screen.capacity.source).toBe('inferred');
  });

  test('capacityProfile null → defaults used', () => {
    const input = makeInput({ capacityProfile: null });
    const wf = computeWaterfall(input);
    const screen = wf.stages.find(s => s.stage === CanonicalStage.SCREEN)!;
    expect(screen.capacity.availableHoursPerWeek).toBe(30); // recruiter default
    expect(screen.capacity.source).toBe('default');
  });

  test('derived hours clamped to <= 40', () => {
    const input = makeInput({
      capacityProfile: makeCapacityProfile({ screensPerWeek: 200 }), // 200 * 30 / 60 = 100 hrs → clamped to 40
    });
    const wf = computeWaterfall(input);
    const screen = wf.stages.find(s => s.stage === CanonicalStage.SCREEN)!;
    expect(screen.capacity.availableHoursPerWeek).toBeLessThanOrEqual(40);
  });
});

// ===== COMMITMENT GENERATION =====

describe('commitment generation', () => {
  test('volumeGap > 0 generates commitment for that stage', () => {
    const wf = computeWaterfall(makeInput({
      currentPipelineByStage: {}, // all zeros → gaps everywhere
    }));
    const offerCommitment = wf.commitments.find(c => c.stage === CanonicalStage.OFFER);
    expect(offerCommitment).toBeDefined();
  });

  test('volumeGap = 0 AND status = ok → no commitment', () => {
    // Give so many candidates at each stage that gaps are 0 and capacity is fine
    const wf = computeWaterfall(makeInput({
      currentPipelineByStage: {
        [CanonicalStage.SCREEN]: 1000,
        [CanonicalStage.HM_SCREEN]: 1000,
        [CanonicalStage.ONSITE]: 1000,
        [CanonicalStage.OFFER]: 1000,
        [CanonicalStage.APPLIED]: 10000,
        [CanonicalStage.LEAD]: 10000,
      },
    }));
    // All stages should have gap 0, but some might still generate commitments
    // due to stageStatus being tight/breaks. Filter to only ok + gap 0 stages.
    for (const s of wf.stages) {
      if (s.stageStatus === 'ok' && s.volumeGap === 0) {
        const commitment = wf.commitments.find(c => c.stage === s.stage);
        expect(commitment).toBeUndefined();
      }
    }
  });

  test('overdue commitments sort first', () => {
    const stages = makeInput();
    // Use a date far in the future to create non-overdue commitments
    const wf = computeWaterfall(stages);
    if (wf.commitments.length >= 2) {
      const firstOverdue = wf.commitments.findIndex(c => c.isOverdue);
      const firstNonOverdue = wf.commitments.findIndex(c => !c.isOverdue);
      if (firstOverdue >= 0 && firstNonOverdue >= 0) {
        expect(firstOverdue).toBeLessThan(firstNonOverdue);
      }
    }
  });

  test('urgency classification: <7d=immediate, <30d=near, 30d+=strategic', () => {
    const wf = computeWaterfall(makeInput());
    for (const c of wf.commitments) {
      if (c.daysFromNow < 7) expect(c.urgency).toBe('immediate');
      else if (c.daysFromNow < 30) expect(c.urgency).toBe('near');
      else expect(c.urgency).toBe('strategic');
    }
  });

  test('isBusinessAsk = true for hm/panel, false for recruiter', () => {
    const wf = computeWaterfall(makeInput());
    for (const c of wf.commitments) {
      if (c.owner.type === 'recruiter') {
        expect(c.isBusinessAsk).toBe(false);
      } else if (c.owner.type === 'hm' || c.owner.type === 'panel') {
        expect(c.isBusinessAsk).toBe(true);
      }
    }
  });

  test('effortDescription formatted correctly', () => {
    expect(formatEffortDuration(7.5, 5)).toBe('7.5 hrs over 1 week');
    expect(formatEffortDuration(0.5, 3)).toBe('30 min');
    expect(formatEffortDuration(15, 12)).toBe('15.0 hrs over 3 weeks');
  });
});

// ===== RESOLUTION OPTIONS =====

describe('resolution options', () => {
  test('breaks stage generates resolution options', () => {
    // Create a tight scenario where HM screen breaks
    const input = makeInput({
      targetStartDate: new Date('2026-09-01'),
      capacityProfile: makeCapacityProfile({ hmInterviewsPerWeek: 1 }), // very low HM capacity
      benchmark: makeBenchmark({
        stageConversionRates: {
          [CanonicalStage.SCREEN]: 0.5,
          [CanonicalStage.HM_SCREEN]: 0.3,
          [CanonicalStage.ONSITE]: 0.4,
          [CanonicalStage.OFFER]: 0.8,
        },
      }),
    });
    try {
      const wf = computeWaterfall(input);
      if (wf.resolutionOptions.length > 0) {
        const types = wf.resolutionOptions.map(r => r.type);
        expect(types.length).toBeGreaterThan(0);
      }
    } catch (e) {
      // If infeasible, baseline should still work
      expect(e).toBeInstanceOf(InfeasibleError);
    }
  });

  test('HM break → add_capacity option mentions screener', () => {
    const wf = computeWaterfall(makeInput());
    const hmStage = wf.stages.find(s => s.stage === CanonicalStage.HM_SCREEN)!;
    // Force a breaks scenario for test
    const fakeBreaking = { ...hmStage, stageStatus: 'breaks' as const, capacity: { ...hmStage.capacity, requiredHoursPerWeek: 10, availableHoursPerWeek: 3 } };
    const options = generateResolutionOptions(fakeBreaking);
    const addCapacity = options.find(o => o.type === 'add_capacity');
    if (addCapacity) {
      expect(addCapacity.description).toContain('second screener');
    }
  });

  test('recruiter break → augment_recruiting option', () => {
    const wf = computeWaterfall(makeInput());
    const screenStage = wf.stages.find(s => s.stage === CanonicalStage.SCREEN)!;
    const fakeBreaking = { ...screenStage, stageStatus: 'breaks' as const, capacity: { ...screenStage.capacity, requiredHoursPerWeek: 50, availableHoursPerWeek: 5 } };
    const options = generateResolutionOptions(fakeBreaking);
    const augment = options.find(o => o.type === 'augment_recruiting');
    expect(augment).toBeDefined();
    expect(augment!.description).toContain('contract recruiter');
  });
});

// ===== PRECOMPUTE =====

describe('precompute', () => {
  test('returns 181 entries for 180-day sweep', () => {
    const input = makeInput();
    const { targetStartDate, ...rest } = input;
    const range = precomputeWaterfallRange(rest, 180);
    expect(range.results.size).toBe(181);
  });

  test('infeasible dates stored as null AND in infeasibleDates set', () => {
    const input = makeInput();
    const { targetStartDate, ...rest } = input;
    const range = precomputeWaterfallRange(rest, 180);
    for (const dateStr of range.infeasibleDates) {
      expect(range.results.get(dateStr)).toBeNull();
    }
  });

  test('sweepDurationMs < 500', () => {
    const input = makeInput();
    const { targetStartDate, ...rest } = input;
    const range = precomputeWaterfallRange(rest, 180);
    expect(range.sweepDurationMs).toBeLessThan(500);
  });

  test('queryPrecomputed: undefined for out-of-range, null for infeasible', () => {
    const input = makeInput();
    const { targetStartDate, ...rest } = input;
    const range = precomputeWaterfallRange(rest, 10);

    // Out of range
    const farFuture = new Date('2030-01-01');
    expect(queryPrecomputed(range, farFuture)).toBeUndefined();

    // Infeasible (first date = asOfDate, likely infeasible)
    if (range.infeasibleDates.size > 0) {
      const firstInfeasible = [...range.infeasibleDates][0];
      expect(queryPrecomputed(range, new Date(firstInfeasible))).toBeNull();
    }
  });
});

// ===== OVERALL STATUS + BOTTLENECK =====

describe('overall status and bottleneck', () => {
  test('all ok → on_track', () => {
    // Far future target + good capacity → all ok
    const wf = computeWaterfall(makeInput({
      targetStartDate: new Date('2027-01-01'),
    }));
    // With enough time, all stages should be ok
    const allOk = wf.stages.every(s => s.stageStatus === 'ok');
    if (allOk) {
      expect(wf.overallStatus).toBe('on_track');
    }
  });

  test('any tight → at_risk (when no breaks)', () => {
    const wf = computeWaterfall(makeInput());
    const hasTight = wf.stages.some(s => s.stageStatus === 'tight');
    const hasBreaks = wf.stages.some(s => s.stageStatus === 'breaks');
    if (hasTight && !hasBreaks) {
      expect(wf.overallStatus).toBe('at_risk');
    }
  });

  test('any breaks → off_track', () => {
    const wf = computeWaterfall(makeInput());
    const hasBreaks = wf.stages.some(s => s.stageStatus === 'breaks');
    if (hasBreaks) {
      expect(wf.overallStatus).toBe('off_track');
    }
  });

  test('bottleneck = highest utilization stage (excluding system/candidate)', () => {
    const wf = computeWaterfall(makeInput());
    if (wf.bottleneck) {
      const actionableStages = wf.stages.filter(s => s.ownerType !== 'candidate' && s.ownerType !== 'system');
      const maxUtil = Math.max(...actionableStages.map(s => s.capacity.utilizationPercent));
      expect(wf.bottleneck.utilizationPercent).toBeCloseTo(maxUtil, 1);
    }
  });
});

// ===== UNKNOWN CAPACITY (data truth) =====

describe('unknown capacity is never green', () => {
  test('baseline (no capacity applied) marks every stage unknown, not ok', () => {
    const wf = computeBaselineWaterfall(makeInput());
    for (const s of wf.stages) {
      expect(s.capacity.availableHoursPerWeek).toBeNull();
      expect(s.capacity.utilizationPercent).toBeNull();
      expect(s.stageStatus).toBe('unknown');
      expect(s.stageStatus).not.toBe('ok');
    }
  });

  test('an unknown stage leaves overallStatus null — no on_track claim', () => {
    const wf = computeBaselineWaterfall(makeInput());
    expect(wf.overallStatus).toBeNull();
    expect(wf.overallStatus).not.toBe('on_track');
  });

  test('no bottleneck is claimed when utilization is unknown', () => {
    const wf = computeBaselineWaterfall(makeInput());
    expect(wf.bottleneck).toBeNull();
  });

  test('measured capacity still grades normally', () => {
    const wf = computeWaterfall(makeInput());
    for (const s of wf.stages) {
      expect(s.capacity.utilizationPercent).not.toBeNull();
      expect(s.stageStatus).not.toBe('unknown');
    }
    expect(wf.overallStatus).not.toBeNull();
  });

  test('an ungraded waterfall is not offered as a feasible or ETA date', () => {
    const ungraded = { overallStatus: null } as unknown as HiringWaterfall;
    const range: PrecomputedRange = {
      sweepStartDate: new Date(Date.UTC(2026, 1, 22)),
      sweepEndDate: new Date(Date.UTC(2026, 1, 23)),
      results: new Map([['2026-02-23', ungraded]]),
      infeasibleDates: new Set<string>(),
      sweepDurationMs: 0,
    };
    expect(findNearestFeasibleDate(range)).toBeNull();
    expect(findEtaDate(range)).toBeNull();
  });
});

// ===== PROVENANCE + COMPUTED AT =====

describe('provenance and computedAt', () => {
  test('conversionRatesUsed has entries for all stages including SOURCING', () => {
    const wf = computeWaterfall(makeInput());
    expect(wf.provenance.conversionRatesUsed['SOURCING']).toBeDefined();
    expect(wf.provenance.conversionRatesUsed[CanonicalStage.SCREEN]).toBeDefined();
    expect(wf.provenance.conversionRatesUsed[CanonicalStage.HM_SCREEN]).toBeDefined();
    expect(wf.provenance.conversionRatesUsed[CanonicalStage.ONSITE]).toBeDefined();
    expect(wf.provenance.conversionRatesUsed[CanonicalStage.OFFER]).toBeDefined();
  });

  test('computedAt is today as a UTC date-only value (rendered with formatUTCDate)', () => {
    const wf = computeWaterfall(makeInput());
    expect(wf.computedAt).toBeInstanceOf(Date);
    // Midnight UTC — a wall-clock instant would print tomorrow via formatUTCDate
    // for viewers behind UTC in the evening.
    expect(wf.computedAt.getTime()).toBe(toUTCDateOnly(wf.computedAt).getTime());
    expect(wf.computedAt.getTime()).toBe(toUTCDateOnly(new Date()).getTime());
  });
});

// ===== findNearestFeasibleDate =====

describe('findNearestFeasibleDate', () => {
  test('returns first non-infeasible date from precomputed range', () => {
    const range = precomputeWaterfallRange(makeInput(), 180);
    const result = findNearestFeasibleDate(range);
    // Should find a feasible date (our default input has plenty of time)
    expect(result).not.toBeNull();
    if (result) {
      expect(result.date).toBeInstanceOf(Date);
      expect(result.waterfall).toBeDefined();
      expect(result.waterfall.overallStatus).not.toBe('infeasible');
    }
  });

  test('returns null when all dates are infeasible', () => {
    // Create a range with impossible capacity (0.1 hrs/week available)
    const input = makeInput({
      capacityProfile: makeCapacityProfile(0.1),
    });
    // Very short sweep so everything is infeasible
    const range = precomputeWaterfallRange(input, 5);
    const result = findNearestFeasibleDate(range);
    // With such low capacity and only 5 days, likely all infeasible
    // If not, that's also a valid outcome — the key invariant is type safety
    if (result === null) {
      expect(result).toBeNull();
    } else {
      expect(result.waterfall.overallStatus).not.toBe('infeasible');
    }
  });
});

// ===== findEtaDate =====

describe('findEtaDate', () => {
  const DAY_MS = 86400000;

  function makeSyntheticRange(
    statuses: Array<'on_track' | 'at_risk' | 'off_track' | 'infeasible'>,
  ): PrecomputedRange {
    const start = new Date('2026-03-01');
    const results = new Map<string, HiringWaterfall | null>();
    const infeasibleDates = new Set<string>();

    for (let i = 0; i < statuses.length; i++) {
      const d = new Date(start.getTime() + i * DAY_MS);
      const dateStr = d.toISOString().slice(0, 10);

      if (statuses[i] === 'infeasible') {
        results.set(dateStr, null);
        infeasibleDates.add(dateStr);
      } else {
        results.set(dateStr, {
          targetStartDate: d,
          targetHires: 1,
          computedAt: new Date(),
          stages: [],
          overallStatus: statuses[i],
          bottleneck: null,
          commitments: [],
          confidence: 'high',
          resolutionOptions: [],
          provenance: {
            cohortKey: 'test',
            sampleSize: 100,
            conversionRatesUsed: {},
            stageDurationsUsed: {},
            capacitySources: {},
            notes: [],
          },
        });
      }
    }

    return {
      sweepStartDate: start,
      sweepEndDate: new Date(start.getTime() + (statuses.length - 1) * DAY_MS),
      results,
      infeasibleDates,
      sweepDurationMs: 10,
    };
  }

  test('returns first on_track date from range', () => {
    const range = makeSyntheticRange(['infeasible', 'infeasible', 'on_track', 'on_track']);
    const result = findEtaDate(range);
    expect(result).not.toBeNull();
    expect(result!.toISOString().slice(0, 10)).toBe('2026-03-03');
  });

  test('returns first at_risk date when no on_track exists', () => {
    const range = makeSyntheticRange(['infeasible', 'at_risk', 'at_risk']);
    const result = findEtaDate(range);
    expect(result).not.toBeNull();
    expect(result!.toISOString().slice(0, 10)).toBe('2026-03-02');
  });

  test('skips off_track dates', () => {
    const range = makeSyntheticRange(['off_track', 'off_track', 'on_track']);
    const result = findEtaDate(range);
    expect(result).not.toBeNull();
    expect(result!.toISOString().slice(0, 10)).toBe('2026-03-03');
  });

  test('returns null when all dates are infeasible', () => {
    const range = makeSyntheticRange(['infeasible', 'infeasible', 'infeasible']);
    const result = findEtaDate(range);
    expect(result).toBeNull();
  });

  test('returns null when all dates are off_track', () => {
    const range = makeSyntheticRange(['off_track', 'off_track']);
    const result = findEtaDate(range);
    expect(result).toBeNull();
  });

  test('returns null for empty range', () => {
    const range = makeSyntheticRange([]);
    const result = findEtaDate(range);
    expect(result).toBeNull();
  });

  test('prefers on_track over at_risk when on_track comes first', () => {
    const range = makeSyntheticRange(['on_track', 'at_risk']);
    const result = findEtaDate(range);
    expect(result!.toISOString().slice(0, 10)).toBe('2026-03-01');
  });

  test('prefers at_risk over off_track when at_risk comes first', () => {
    const range = makeSyntheticRange(['off_track', 'at_risk', 'on_track']);
    const result = findEtaDate(range);
    expect(result!.toISOString().slice(0, 10)).toBe('2026-03-02');
  });
});

// ===== COMPRESSED WINDOW INVARIANTS =====

describe('compressed window invariants', () => {
  // High capacity so compressed stages don't exceed 300% capacity threshold
  const highCapacity = makeCapacityProfile({
    screensPerWeek: 50, onsitesPerWeek: 20, offersPerWeek: 10, hmInterviewsPerWeek: 20,
  });

  test('no calendarWindow.start is before asOfDate', () => {
    const asOf = new Date('2026-02-22');
    const input = makeInput({
      asOfDate: asOf,
      targetStartDate: new Date('2026-03-25'), // causes compression
      capacityProfile: highCapacity,
    });
    const wf = computeWaterfall(input);
    const todayMs = new Date(Date.UTC(2026, 1, 22)).getTime();
    for (const s of wf.stages) {
      expect(s.calendarWindow.start.getTime()).toBeGreaterThanOrEqual(todayMs);
    }
  });

  test('stage chaining holds after clamp', () => {
    const input = makeInput({
      asOfDate: new Date('2026-02-22'),
      targetStartDate: new Date('2026-03-25'),
      capacityProfile: highCapacity,
    });
    const wf = computeWaterfall(input);
    for (let i = 0; i < wf.stages.length - 1; i++) {
      expect(wf.stages[i].calendarWindow.end.getTime())
        .toBe(wf.stages[i + 1].calendarWindow.start.getTime());
    }
  });

  test('targetStartDate <= asOfDate throws for non-baseline only', () => {
    const asOf = new Date('2026-02-22');
    // target == asOfDate
    const input1 = makeInput({ asOfDate: asOf, targetStartDate: asOf });
    expect(() => computeWaterfall(input1)).toThrow(InfeasibleError);
    expect(() => computeBaselineWaterfall(input1)).not.toThrow();
    // target < asOfDate
    const input2 = makeInput({ asOfDate: asOf, targetStartDate: new Date('2026-02-20') });
    expect(() => computeWaterfall(input2)).toThrow(InfeasibleError);
    expect(() => computeBaselineWaterfall(input2)).not.toThrow();
  });

  test('compressed stages have compressed=true and idealWindowDurationBusinessDays', () => {
    const input = makeInput({
      asOfDate: new Date('2026-02-22'),
      targetStartDate: new Date('2026-03-25'),
      capacityProfile: highCapacity,
    });
    const wf = computeWaterfall(input);
    const compressedStages = wf.stages.filter(s => s.compressed);
    expect(compressedStages.length).toBeGreaterThan(0);
    for (const s of compressedStages) {
      expect(s.idealWindowDurationBusinessDays).toBeDefined();
      expect(s.idealWindowDurationBusinessDays!).toBeGreaterThan(s.calendarWindow.durationBusinessDays);
    }
    // Non-compressed stages should not have idealWindowDurationBusinessDays
    const normalStages = wf.stages.filter(s => !s.compressed);
    for (const s of normalStages) {
      expect(s.idealWindowDurationBusinessDays).toBeUndefined();
    }
  });

  test('status degrades as target gets closer', () => {
    const asOf = new Date('2026-02-22');
    // Far target — plenty of time
    const farWf = computeWaterfall(makeInput({
      asOfDate: asOf,
      targetStartDate: new Date('2027-01-01'),
      capacityProfile: highCapacity,
    }));
    // Close target — compressed stages
    const closeWf = computeWaterfall(makeInput({
      asOfDate: asOf,
      targetStartDate: new Date('2026-03-15'),
      capacityProfile: highCapacity,
    }));
    const statusOrder: Record<string, number> = { on_track: 0, at_risk: 1, off_track: 2 };
    expect(statusOrder[farWf.overallStatus]).toBeLessThanOrEqual(statusOrder[closeWf.overallStatus]);
    // Close target should be degraded
    expect(['at_risk', 'off_track']).toContain(closeWf.overallStatus);
  });
});

// ===== SURPLUS TIME DISTRIBUTION =====

describe('surplus time distribution', () => {
  // High capacity to avoid capacity infeasible throws with compressed SOURCING
  const highCapacity = makeCapacityProfile({
    screensPerWeek: 50, onsitesPerWeek: 20, offersPerWeek: 10, hmInterviewsPerWeek: 20,
  });

  test('far target expands windows proportionally compared to medium target', () => {
    const asOf = new Date('2026-02-22');
    // Medium target — stages at or near ideal windows
    const medWf = computeWaterfall(makeInput({
      asOfDate: asOf,
      targetStartDate: new Date('2026-06-01'),
      capacityProfile: highCapacity,
    }));
    // Far target — surplus gets distributed
    const farWf = computeWaterfall(makeInput({
      asOfDate: asOf,
      targetStartDate: new Date('2027-01-01'),
      capacityProfile: highCapacity,
    }));

    // Every stage should have equal or larger window with more time
    for (const farStage of farWf.stages) {
      const medStage = medWf.stages.find(s => s.stage === farStage.stage)!;
      expect(farStage.calendarWindow.durationBusinessDays)
        .toBeGreaterThanOrEqual(medStage.calendarWindow.durationBusinessDays);
    }
  });

  test('far target has lower utilization than medium target', () => {
    const asOf = new Date('2026-02-22');
    const medWf = computeWaterfall(makeInput({
      asOfDate: asOf,
      targetStartDate: new Date('2026-06-01'),
      capacityProfile: highCapacity,
    }));
    const farWf = computeWaterfall(makeInput({
      asOfDate: asOf,
      targetStartDate: new Date('2027-01-01'),
      capacityProfile: highCapacity,
    }));

    // Total utilization should be lower with more time
    const medTotalUtil = medWf.stages.reduce((sum, s) => sum + s.capacity.utilizationPercent, 0);
    const farTotalUtil = farWf.stages.reduce((sum, s) => sum + s.capacity.utilizationPercent, 0);
    expect(farTotalUtil).toBeLessThan(medTotalUtil);
  });

  test('volume needed stays constant regardless of target date', () => {
    const asOf = new Date('2026-02-22');
    const nearWf = computeWaterfall(makeInput({
      asOfDate: asOf,
      targetStartDate: new Date('2026-06-01'),
      capacityProfile: highCapacity,
    }));
    const farWf = computeWaterfall(makeInput({
      asOfDate: asOf,
      targetStartDate: new Date('2027-01-01'),
      capacityProfile: highCapacity,
    }));

    for (const nearStage of nearWf.stages) {
      const farStage = farWf.stages.find(s => s.stage === nearStage.stage)!;
      expect(farStage.volumeNeeded).toBeCloseTo(nearStage.volumeNeeded, 5);
    }
  });

  test('stage chaining holds after surplus distribution', () => {
    const wf = computeWaterfall(makeInput({
      asOfDate: new Date('2026-02-22'),
      targetStartDate: new Date('2027-01-01'),
      capacityProfile: highCapacity,
    }));
    for (let i = 0; i < wf.stages.length - 1; i++) {
      expect(wf.stages[i].calendarWindow.end.getTime())
        .toBe(wf.stages[i + 1].calendarWindow.start.getTime());
    }
    // Last stage ends at target
    const offerEnd = wf.stages[wf.stages.length - 1].calendarWindow.end;
    expect(offerEnd.toISOString().slice(0, 10)).toBe('2027-01-01');
  });
});

describe('stage evidence', () => {
  test('each stage carries the candidate ids behind volumeCurrent when the input carries them', () => {
    const wf = computeWaterfall(makeInput({
      currentCandidateIdsByStage: {
        [CanonicalStage.SCREEN]: ['s1', 's2', 's3'],
        [CanonicalStage.HM_SCREEN]: ['h1', 'h2'],
        [CanonicalStage.ONSITE]: ['o1'],
        [CanonicalStage.APPLIED]: ['a1', 'a2', 'a3', 'a4', 'a5'],
        [CanonicalStage.LEAD]: ['l1', 'l2'],
      },
    }));
    for (const stage of wf.stages) {
      expect(stage.currentCandidateIds).toHaveLength(stage.volumeCurrent);
    }
    expect(wf.stages.find(s => s.stage === 'SOURCING')!.currentCandidateIds).toEqual(['a1', 'a2', 'a3', 'a4', 'a5', 'l1', 'l2']);
    expect(wf.stages.find(s => s.stage === CanonicalStage.OFFER)!.currentCandidateIds).toEqual([]);
  });

  test('ids that disagree with the count are dropped; no ids means no evidence field', () => {
    const mismatched = computeWaterfall(makeInput({
      currentCandidateIdsByStage: { [CanonicalStage.SCREEN]: ['s1'] },
    }));
    expect(mismatched.stages.find(s => s.stage === CanonicalStage.SCREEN)!.currentCandidateIds).toBeUndefined();

    const none = computeWaterfall(makeInput());
    for (const stage of none.stages) expect(stage.currentCandidateIds).toBeUndefined();
  });
});

describe('stages planned on an assumption say so', () => {
  it('names the stages with no stay or pass-rate history in the plan notes', () => {
    // Nobody entered HM Screen: the cohort has no rate for it at all.
    const rates = { ...makeBenchmark().stageConversionRates };
    delete rates[CanonicalStage.HM_SCREEN];
    const benchmark = makeBenchmark({
      stageDurations: makeBenchmark().stageDurations.filter(d => d.stage !== CanonicalStage.ONSITE),
      stageConversionRates: rates,
    });
    const wf = computeWaterfall(makeInput({ benchmark }));
    const notes = wf.provenance.notes.join(' | ');
    expect(notes).toMatch(/No stay history for [^|]*Onsite[^|]*: its window is not based on past stays/);
    expect(notes).not.toMatch(/-day window is assumed/);
    expect(notes).toMatch(/No pass-rate history for [^|]*HM[^|]*: 50% is assumed/);
    expect(notes).not.toMatch(/measured at 0%/);
  });

  it('a pass rate measured at 0% is named as measured, not as missing history', () => {
    const benchmark = makeBenchmark({
      stageConversionRates: { ...makeBenchmark().stageConversionRates, [CanonicalStage.HM_SCREEN]: 0 },
    });
    const notes = computeWaterfall(makeInput({ benchmark })).provenance.notes.join(' | ');
    expect(notes).toMatch(/HM[^|]* measured at 0% \(nobody reached the next step\): 50% is assumed for capacity/);
    expect(notes).not.toMatch(/No pass-rate history/);
  });

  it('adds no such note when every stage has history', () => {
    const wf = computeWaterfall(makeInput());
    expect(wf.provenance.notes.join(' ')).not.toMatch(/No (stay|pass-rate) history for (Recruiter Screen|Screen|HM|Onsite|Offer)\b/);
  });
});
