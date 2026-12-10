// On-Track Plan Routing + Feature Flag Tests
// R1-R4: pure route mapping. R5-R7: runtime render with flag on/off.

import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import {
  getTabFromPath,
  getPathFromTab,
  ROUTE_CONFIG,
} from '../../../../routes/routes';

import OnTrackPlanTabV2 from '../../on-track-plan';
import { __resetForecastingBenchmarks } from '../../../../hooks/useForecastingBenchmarks';

// ─── Mocks for rendering OnTrackPlanTabV2 ───

let mockFeatureFlags: Record<string, boolean | undefined> = {};
let mockRequisitions: any[] = [];
let mockFilters: any = {};

// Person names on this screen go through the masking provider; these tests
// assert on the real names, so masking is a pass-through here.
jest.mock('../../../../contexts/DataMaskingContext', () => ({
  useMask: () => ({ mask: (value: string) => value, isMasked: false }),
  useDataMasking: () => ({ isMasked: false, toggleMasking: () => {}, mask: (value: string) => value }),
}));

jest.mock('../../../../hooks/useDashboardContext', () => ({
  useDashboard: () => ({
    state: {
      dataStore: {
        requisitions: mockRequisitions,
        candidates: [],
        events: [],
        users: [],
        config: {
          featureFlags: mockFeatureFlags,
          stageMapping: { mappings: [], unmappedStages: [], isComplete: false },
          pipelineBenchmarks: { targetTotalTTF: 45, stages: [], lastUpdated: null, source: 'default' as const },
        },
        lastImportAt: null,
      },
      filters: mockFilters,
      hmFriction: [],
      // The shared benchmark pass waits for the metrics pass (hmFriction is one
      // of its outputs); these tests start from a settled one.
      isLoading: false,
      workerCCDone: true,
    },
  }),
}));

let mockOrgId: string | undefined;
let mockShared: { values: Map<string, any>; ready: boolean; error: string | null } = { values: new Map(), ready: false, error: null };
jest.mock('../../../../../contexts/AuthContext', () => ({
  useAuth: () => ({ currentOrg: mockOrgId ? { id: mockOrgId } : null }),
}));
jest.mock('../../../../hooks/useOpenReqTargets', () => ({
  useOpenReqTargets: () => ({ ...mockShared, reload: jest.fn(), save: jest.fn() }),
}));

jest.mock('../../../../services/forecastingService', () => ({
  buildPlanBenchmarks: jest.fn().mockReturnValue({
    byFunction: {}, byLevel: {}, byLocationType: {},
    byJobFamily: {}, byCohort: {}, byHM: {},
    global: {
      cohortKey: 'global', medianTTF: 45, p25TTF: 30, p75TTF: 60,
      sampleSize: 50, medianPipelineDepth: 10,
      stageConversionRates: {}, sourceHireRates: {}, sourceTTF: {},
      stageDurations: [],
    },
  }),
  getCohortBenchmark: jest.fn().mockReturnValue({
    benchmark: {
      cohortKey: 'global', medianTTF: 45, p25TTF: 30, p75TTF: 60,
      sampleSize: 50, medianPipelineDepth: 10,
      stageConversionRates: {}, sourceHireRates: {}, sourceTTF: {},
      stageDurations: [],
    },
    cohortDescription: 'global',
  }),
  predictTimeToFill: jest.fn().mockReturnValue({
    medianDays: 45, p25Days: 30, p75Days: 60,
    confidenceLevel: 'high', sampleSize: 50,
    cohortDescription: 'test', isFallback: false,
  }),
  calculatePipelineRequirements: jest.fn().mockReturnValue({
    totalCandidatesNeeded: 10, byStage: [], assumptions: [],
  }),
  generateMilestoneTimeline: jest.fn().mockReturnValue({
    milestones: [], totalDays: 45, criticalPathDays: 40,
  }),
}));

jest.mock('../../../../services/capacityInferenceService', () => ({
  inferCapacity: jest.fn().mockReturnValue(null),
}));

jest.mock('../../../../services/onTrackPlanService', () => ({
  activePipelineByStage: (candidates: any[], reqId: string) => {
    const counts: Record<string, number> = {};
    const idsByStage: Record<string, string[]> = {};
    for (const c of candidates) {
      if (c.req_id !== reqId || c.disposition !== 'Active') continue;
      const stage = c.current_stage || 'APPLIED';
      counts[stage] = (counts[stage] ?? 0) + 1;
      (idsByStage[stage] ??= []).push(c.candidate_id);
    }
    return { counts, idsByStage };
  },
  computeOnTrackPlanScenario: jest.fn().mockReturnValue({
    plan: {
      status: 'on-track', confidence: 'medium',
      etaP50: null, etaP75: null, etaDaysP50: null, etaDaysP75: null,
      primaryConstraint: null, constraints: [], milestones: [],
      primaryRecommendation: null, alternativeRecommendations: [],
      showYourWork: { segmentUsed: '', sampleSizes: {}, priorsUsed: [], formulasUsed: [], overridesApplied: [], priorContributionPct: {} },
    },
    feasibility: null,
  }),
}));

jest.mock('../../../../services/onTrackCalibrationService', () => ({
  runCalibrationBacktest: jest.fn().mockReturnValue({ metrics: undefined }),
}));

jest.mock('../../../../services/waterfallEngine', () => ({
  computeWaterfall: jest.fn().mockReturnValue(null),
  computeBaselineWaterfall: jest.fn().mockReturnValue(null),
  precomputeWaterfallRange: jest.fn().mockReturnValue(null),
  queryPrecomputed: jest.fn().mockReturnValue(undefined),
  findNearestFeasibleDate: jest.fn().mockReturnValue(null),
  findEtaDate: jest.fn().mockReturnValue(null),
}));

jest.mock('../../../../services/pipelineSimulator', () => ({
  computeObservedInflow: jest.fn().mockReturnValue(0),
}));

// ─── R1–R4: Pure route mapping ───

describe('On-Track Plan routing', () => {
  test('R1: getTabFromPath maps /plan/on-track to on-track-plan tab', () => {
    expect(getTabFromPath('/plan/on-track')).toBe('on-track-plan');
  });

  test('R2: getPathFromTab maps on-track-plan tab to /plan/on-track', () => {
    expect(getPathFromTab('on-track-plan')).toBe('/plan/on-track');
  });

  test('R3: ROUTE_CONFIG includes on-track-plan in the plan bucket', () => {
    const route = ROUTE_CONFIG.find(r => r.tab === 'on-track-plan');
    expect(route).toBeDefined();
    expect(route!.path).toBe('/plan/on-track');
    expect(route!.bucket).toBe('plan');
  });

  test('R4: on-track-plan is a valid TabType value', () => {
    expect(getPathFromTab('on-track-plan')).not.toBe('/');
  });
});

// ─── R5–R7: Feature flag runtime behavior ───

describe('On-Track Plan feature flag behavior', () => {
  beforeEach(() => {
    // The benchmark pass is shared at module level and runs once per dataset
    // epoch — reset it so each test starts from a cold cache.
    __resetForecastingBenchmarks();
    mockFeatureFlags = {};
    mockRequisitions = [];
    mockFilters = {};
    const forecasting = require('../../../../services/forecastingService');
    const baseBenchmark = {
      cohortKey: 'global',
      medianTTF: 45,
      p25TTF: 30,
      p75TTF: 60,
      sampleSize: 50,
      medianPipelineDepth: 10,
      stageConversionRates: { SCREEN: 0.5, HM_SCREEN: 0.4, ONSITE: 0.3, OFFER: 0.8 },
      sourceHireRates: {},
      sourceTTF: {},
      stageDurations: [
        { stage: 'SCREEN', medianDays: 7, p25Days: 4, p75Days: 14, sampleSize: 10 },
        { stage: 'HM_SCREEN', medianDays: 7, p25Days: 4, p75Days: 14, sampleSize: 10 },
        { stage: 'ONSITE', medianDays: 10, p25Days: 6, p75Days: 18, sampleSize: 10 },
        { stage: 'OFFER', medianDays: 5, p25Days: 3, p75Days: 10, sampleSize: 10 },
      ],
    };
    forecasting.buildPlanBenchmarks.mockReturnValue({
      byFunction: {}, byLevel: {}, byLocationType: {},
      byJobFamily: {}, byCohort: {}, byHM: {},
      global: baseBenchmark,
    });
    forecasting.getCohortBenchmark.mockReturnValue({
      benchmark: baseBenchmark,
      cohortDescription: 'global',
    });
    forecasting.predictTimeToFill.mockReturnValue({
      medianDays: 45, p25Days: 30, p75Days: 60,
      confidenceLevel: 'high', sampleSize: 50,
      cohortDescription: 'global', isFallback: false,
    });
    forecasting.calculatePipelineRequirements.mockReturnValue({
      totalCandidatesNeeded: 20,
      byStage: [
        { stage: 'Screen', candidatesNeeded: 10, conversionRateUsed: 0.5, confidenceLevel: 'high' },
        { stage: 'HM Screen', candidatesNeeded: 5, conversionRateUsed: 0.4, confidenceLevel: 'high' },
        { stage: 'Onsite', candidatesNeeded: 3, conversionRateUsed: 0.3, confidenceLevel: 'high' },
        { stage: 'Offer', candidatesNeeded: 1, conversionRateUsed: 0.8, confidenceLevel: 'high' },
      ],
      assumptions: [],
    });
    forecasting.generateMilestoneTimeline.mockReturnValue({
      milestones: [],
      totalDays: 45,
      criticalPathDays: 40,
    });
    const capacity = require('../../../../services/capacityInferenceService');
    capacity.inferCapacity.mockReturnValue(null);

    const otp = require('../../../../services/onTrackPlanService');
    otp.computeOnTrackPlanScenario.mockReturnValue({
      plan: {
        status: 'no-target-date', confidence: 'medium',
        etaP50: new Date(Date.UTC(2026, 3, 20)), etaP75: new Date(Date.UTC(2026, 4, 4)),
        etaDaysP50: 50, etaDaysP75: 64,
        primaryConstraint: 'hm-responsiveness',
        constraints: [{
          constraintType: 'hm-responsiveness', gapRatio: 0.6,
          required: 5, available: 2, stage: 'HM_SCREEN',
        }],
        milestones: [
          { stage: 'Screen', requiredP50: 10, requiredP75: 12, milestoneDateP50: null, milestoneDateP75: null, current: 3, gap: -7 },
        ],
        primaryRecommendation: null, alternativeRecommendations: [],
        showYourWork: {
          segment: 'Engineering', sampleSizes: {}, priorsUsed: [], priorContribution: 0,
          conversionRates: {}, stageDurations: { HM_SCREEN: { p50: 7, p75: 14 } },
          formulas: [], notes: [],
        },
      },
      feasibility: null,
    });

    const waterfall = require('../../../../services/waterfallEngine');
    waterfall.computeWaterfall.mockReturnValue(null);
    waterfall.computeBaselineWaterfall.mockReturnValue(null);
    waterfall.precomputeWaterfallRange.mockReturnValue(null);
    waterfall.queryPrecomputed.mockReturnValue(undefined);
    waterfall.findNearestFeasibleDate.mockReturnValue(null);
    waterfall.findEtaDate.mockReturnValue(null);

    const sim = require('../../../../services/pipelineSimulator');
    sim.computeObservedInflow.mockReturnValue(0);

    const calib = require('../../../../services/onTrackCalibrationService');
    calib.runCalibrationBacktest.mockReturnValue({ metrics: undefined });
  });

  test('R5: renders disabled message when onTrackPlanV1 flag is false', () => {
    mockFeatureFlags = { onTrackPlanV1: false };
    mockRequisitions = [{ req_id: 'r1', req_title: 'Test', status: 'Open' }];
    render(<MemoryRouter><OnTrackPlanTabV2 /></MemoryRouter>);
    expect(screen.getByText('This feature is not yet enabled.')).toBeTruthy();
    expect(screen.queryByRole('combobox', { name: 'Search requisitions' })).toBeNull();
  });

  test('R6: renders req selector when onTrackPlanV1 flag is true', () => {
    mockFeatureFlags = { onTrackPlanV1: true };
    mockRequisitions = [{ req_id: 'r1', req_title: 'Test', status: 'Open' }];
    render(<MemoryRouter><OnTrackPlanTabV2 /></MemoryRouter>);
    // The one open req is auto-selected; the header carries the req switcher.
    expect(screen.getByRole('combobox', { name: 'Search requisitions' })).toBeTruthy();
    expect(screen.queryByText('This feature is not yet enabled.')).toBeNull();
  });

  test('R7: renders disabled message when featureFlags is undefined (default)', () => {
    mockFeatureFlags = {};
    mockRequisitions = [{ req_id: 'r1', req_title: 'Test', status: 'Open' }];
    render(<MemoryRouter><OnTrackPlanTabV2 /></MemoryRouter>);
    expect(screen.getByText('This feature is not yet enabled.')).toBeTruthy();
  });

  test('R8: selecting a req renders controls including assumption override inputs', async () => {
    mockFeatureFlags = { onTrackPlanV1: true };
    const forecasting = require('../../../../services/forecastingService');
    forecasting.getCohortBenchmark.mockReturnValue({
      benchmark: {
        cohortKey: 'global',
        medianTTF: 45,
        p25TTF: 30,
        p75TTF: 60,
        sampleSize: 50,
        medianPipelineDepth: 10,
        stageConversionRates: { SCREEN: 0.5, HM_SCREEN: 0.4, ONSITE: 0.3, OFFER: 0.8 },
        sourceHireRates: {},
        sourceTTF: {},
        stageDurations: [
          { stage: 'SCREEN', medianDays: 7, p25Days: 4, p75Days: 14, sampleSize: 10 },
          { stage: 'HM_SCREEN', medianDays: 7, p25Days: 4, p75Days: 14, sampleSize: 10 },
          { stage: 'ONSITE', medianDays: 10, p25Days: 6, p75Days: 18, sampleSize: 10 },
          { stage: 'OFFER', medianDays: 5, p25Days: 3, p75Days: 10, sampleSize: 10 },
        ],
      },
      cohortDescription: 'global',
    });
    forecasting.predictTimeToFill.mockReturnValue({
      medianDays: 45,
      p25Days: 30,
      p75Days: 60,
      confidenceLevel: 'high',
      sampleSize: 50,
      cohortDescription: 'global',
      isFallback: false,
    });
    forecasting.calculatePipelineRequirements.mockReturnValue({
      totalCandidatesNeeded: 20,
      byStage: [
        { stage: 'Screen', candidatesNeeded: 10, conversionRateUsed: 0.5, confidenceLevel: 'high' },
        { stage: 'HM Screen', candidatesNeeded: 5, conversionRateUsed: 0.4, confidenceLevel: 'high' },
        { stage: 'Onsite', candidatesNeeded: 3, conversionRateUsed: 0.3, confidenceLevel: 'high' },
        { stage: 'Offer', candidatesNeeded: 1, conversionRateUsed: 0.8, confidenceLevel: 'high' },
      ],
      assumptions: [],
    });
    forecasting.generateMilestoneTimeline.mockReturnValue({
      milestones: [],
      totalDays: 45,
      criticalPathDays: 40,
    });

    mockRequisitions = [{
      req_id: 'r1',
      req_title: 'Test Req',
      status: 'Open',
      function: 'Engineering',
      level: 'IC3',
      location_type: 'Remote',
      location_region: 'US',
      job_family: 'Backend',
      hiring_manager_id: 'hm1',
      recruiter_id: 'rec1',
      target_start_date: new Date(Date.UTC(2026, 5, 1)),
      opened_at: new Date(Date.UTC(2026, 2, 1)),
    }];

    render(<MemoryRouter><OnTrackPlanTabV2 /></MemoryRouter>);

    // With only 1 open req, it auto-selects. The benchmarks it plans against
    // are computed off the render path now, so the panel arrives one tick
    // later — behind the "Building the plan" skeleton in the meantime.
    expect(screen.getByTestId('on-track-plan-building')).toBeTruthy();
    await waitFor(() => expect(screen.getByText('Adjust assumptions')).toBeTruthy());
    expect(screen.getByText('Show your work')).toBeTruthy();
  });

  // ── Data truth: a req with no target start date never gets an invented one ──

  async function selectSingleReqWithTargetDate(targetStartDate: Date | null, openedAt: Date | null = new Date(Date.UTC(2026, 2, 1))) {
    mockFeatureFlags = { onTrackPlanV1: true };
    mockRequisitions = [{
      req_id: 'r1',
      req_title: 'Test Req',
      status: 'Open',
      function: 'Engineering',
      level: 'IC3',
      location_type: 'Remote',
      location_region: 'US',
      job_family: 'Backend',
      hiring_manager_id: 'hm1',
      recruiter_id: 'rec1',
      target_start_date: targetStartDate,
      opened_at: openedAt,
    }];
    render(<MemoryRouter><OnTrackPlanTabV2 /></MemoryRouter>);
    // Wait for the off-render-path benchmark pass to land.
    await waitFor(() =>
      expect(screen.queryByTestId('on-track-plan-building')).toBeNull()
    );
  }

  test('R9: a req with no target and no opened date passes null to the plan kernel', async () => {
    await selectSingleReqWithTargetDate(null, null);

    const otp = require('../../../../services/onTrackPlanService');
    expect(otp.computeOnTrackPlanScenario).toHaveBeenCalled();
    const [scenarioInput] = otp.computeOnTrackPlanScenario.mock.calls[0];
    // No ATS target and nothing to count the time-to-fill goal from: null stays null.
    expect(scenarioInput.plan.targetStartDate).toBeNull();
  });

  test('R10: a req with no target start date leads with the forward plan, not an empty box', async () => {
    await selectSingleReqWithTargetDate(null, null);

    const card = screen.getByTestId('forward-plan-card');
    // Projection first: the P50 date, with the P75 date as the confident one.
    expect(card.textContent).toContain('Apr 20, 2026');
    expect(card.textContent).toContain('75% confidence by May 4, 2026');
    // Then the constraint that sets the pace, with its numbers.
    expect(card.textContent).toContain('HM screen is the constraint: 2 in stage against 5 needed');
    // And the one action that turns the projection into a target.
    expect(screen.getByRole('button', { name: /Use the 75% confidence date, May 4, 2026/ })).toBeTruthy();
  });

  test('R10a: adopting the projection sets the target-date override', async () => {
    await selectSingleReqWithTargetDate(null, null);
    const otp = require('../../../../services/onTrackPlanService');
    const callsBefore = otp.computeOnTrackPlanScenario.mock.calls.length;

    fireEvent.click(screen.getByRole('button', { name: /Use the 75% confidence date, May 4, 2026/ }));

    const calls = otp.computeOnTrackPlanScenario.mock.calls;
    expect(calls.length).toBeGreaterThan(callsBefore);
    const [, overrides] = calls[calls.length - 1];
    expect(overrides.targetStartDate.getTime()).toBe(new Date(Date.UTC(2026, 4, 4)).getTime());
  });

  test('R10b: the header states the projection when there is no target date', async () => {
    await selectSingleReqWithTargetDate(null, null);
    // The same P50 date the forward-plan card leads with, never a second projection.
    expect(screen.getByTestId('plan-status-line').textContent)
      .toBe('No target date \u00b7 projected Apr 20, 2026');
  });

  test('R10b2: the answer card leads the plan with the kernel verdict', async () => {
    await selectSingleReqWithTargetDate(null, null);
    const answer = screen.getByRole('region', { name: 'Answer' });
    expect(answer.textContent).toContain('No target date');
    expect(answer.textContent).toContain('Likely hire Apr 20, 2026; 75% chance by May 4, 2026.');
    expect(answer.textContent).toContain('Medium confidence');
    // Above the plan's own title row, so the answer is read first.
    const title = screen.getByTestId('plan-status-line');
    expect(answer.compareDocumentPosition(title) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  test('R10c: the one stage table shows now, need (75% plan) and the gap for this req', async () => {
    await selectSingleReqWithTargetDate(null, null);

    expect(screen.getByText('Stage plan')).toBeTruthy();
    expect(screen.getAllByTestId('stage-plan-table')).toHaveLength(1);
    for (const header of ['Stage', 'Now', 'Need (75% plan)', 'Gap', 'Need-by', 'Owner', 'Status']) {
      expect(screen.getByRole('columnheader', { name: new RegExp(header.replace(/[()]/g, '\\$&')) })).toBeTruthy();
    }
    // Screen: 3 now against 12 at the 75% plan.
    expect(screen.getByText('-9')).toBeTruthy();
    expect(screen.getByText('Short by 9')).toBeTruthy();
    // The old overlapping tables are gone.
    expect(screen.queryByText('Pipeline vs. need')).toBeNull();
    expect(screen.queryByText('Full hiring plan')).toBeNull();
  });

  test('R10d: no lever that moves the date renders a sentence, never a "+0d" card', async () => {
    await selectSingleReqWithTargetDate(null, null);

    expect(screen.getByTestId('no-mover-note').textContent)
      .toBe('No single lever moves the 75% confidence date; the pace is set by HM screen.');
    expect(document.body.textContent).not.toContain('+0d');
  });

  test('R10e: the card offers the target the slider marks, not a second date', async () => {
    // The sweep's earliest achievable target (May 20) is later than the plan's
    // 75% date (May 4). Offering May 4 set a target the slider then called
    // behind, one line under a marker reading "Earliest target · May 20".
    const waterfall = require('../../../../services/waterfallEngine');
    waterfall.precomputeWaterfallRange.mockReturnValue({
      sweepStartDate: new Date(Date.UTC(2026, 3, 1)),
      sweepEndDate: new Date(Date.UTC(2026, 8, 28)),
      results: new Map(),
      infeasibleDates: new Set(),
      sweepDurationMs: 1,
    });
    waterfall.findEtaDate.mockReturnValue(new Date(Date.UTC(2026, 4, 20)));

    await selectSingleReqWithTargetDate(null, null);

    expect(screen.getByTestId('eta-marker-label').textContent).toContain('Earliest target · May 20');
    expect(screen.queryByRole('button', { name: /May 4, 2026/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Use the earliest achievable target, May 20, 2026/ }));

    const otp = require('../../../../services/onTrackPlanService');
    const calls = otp.computeOnTrackPlanScenario.mock.calls;
    const [, overrides] = calls[calls.length - 1];
    expect(overrides.targetStartDate.getTime()).toBe(new Date(Date.UTC(2026, 4, 20)).getTime());
  });

  test('R10f: with no achievable target in the sweep the marker is named as the 75% date', async () => {
    const waterfall = require('../../../../services/waterfallEngine');
    waterfall.precomputeWaterfallRange.mockReturnValue({
      sweepStartDate: new Date(Date.UTC(2026, 3, 1)),
      sweepEndDate: new Date(Date.UTC(2026, 8, 28)),
      results: new Map(),
      infeasibleDates: new Set(),
      sweepDurationMs: 1,
    });

    await selectSingleReqWithTargetDate(null, null);

    const label = screen.getByTestId('eta-marker-label').textContent ?? '';
    expect(label).toContain('75% confidence · May 4');
    expect(label).not.toContain('Earliest');
    expect(screen.getByRole('button', { name: /Use the 75% confidence date, May 4, 2026/ })).toBeTruthy();
  });

  test('R10g: when the sweep graded every date and none can be met, no target is offered', async () => {
    // Offering the 75% date here would set a target the slider then grades
    // off track; the card keeps the projection and offers nothing.
    const waterfall = require('../../../../services/waterfallEngine');
    waterfall.precomputeWaterfallRange.mockReturnValue({
      sweepStartDate: new Date(Date.UTC(2026, 3, 1)),
      sweepEndDate: new Date(Date.UTC(2026, 8, 28)),
      results: new Map([['2026-05-04', { overallStatus: 'off_track' }], ['2026-06-01', { overallStatus: 'infeasible' }]]),
      infeasibleDates: new Set(),
      sweepDurationMs: 1,
    });
    waterfall.findEtaDate.mockReturnValue(null);

    await selectSingleReqWithTargetDate(null, null);

    expect(screen.getByTestId('forward-plan-card').textContent).toContain('75% confidence by May 4, 2026');
    expect(screen.queryByRole('button', { name: /^Use / })).toBeNull();
  });

  // ── One target source: the Open Req Status target ──

  test('R9b: no ATS target falls back to the time-to-fill goal, labelled as such', async () => {
    // Opened Mar 1 + the 45-day goal in the mocked config = Apr 14.
    await selectSingleReqWithTargetDate(null);

    const otp = require('../../../../services/onTrackPlanService');
    const [scenarioInput] = otp.computeOnTrackPlanScenario.mock.calls[0];
    expect(scenarioInput.plan.targetStartDate.toISOString().slice(0, 10)).toBe('2026-04-14');
    const answer = screen.getByRole('region', { name: 'Answer' });
    expect(answer.textContent).toContain('Target Apr 14, 2026 \u00b7 time-to-fill goal.');
  });

  test('R9c: an ATS target wins over the goal and is labelled from ATS', async () => {
    await selectSingleReqWithTargetDate(new Date(Date.UTC(2026, 5, 1)));

    const answer = screen.getByRole('region', { name: 'Answer' });
    expect(answer.textContent).toContain('Target Jun 1, 2026 \u00b7 from ATS.');
  });

  test('R9d: the kernel is given the data date as "today"', async () => {
    await selectSingleReqWithTargetDate(null);
    const otp = require('../../../../services/onTrackPlanService');
    const [scenarioInput] = otp.computeOnTrackPlanScenario.mock.calls[0];
    // lastImportAt is null in this store: no date is invented.
    expect(scenarioInput.asOfDate).toBeUndefined();
  });

  describe('shared team targets', () => {
    const teamTarget = { req_id: 'r1', revision: 2, target_date: '2026-07-15', updated_at: '2026-05-01T00:00:00Z', updated_by: 'u1' };
    afterEach(() => { mockOrgId = undefined; mockShared = { values: new Map(), ready: false, error: null }; });

    test('a team override beats the ATS target and is labelled set by your team', async () => {
      mockOrgId = 'org-1';
      mockShared = { values: new Map([['r1', teamTarget]]), ready: true, error: null };
      await selectSingleReqWithTargetDate(new Date(Date.UTC(2026, 5, 1)));

      const otp = require('../../../../services/onTrackPlanService');
      const [scenarioInput] = otp.computeOnTrackPlanScenario.mock.calls[0];
      expect(scenarioInput.plan.targetStartDate.toISOString().slice(0, 10)).toBe('2026-07-15');
      expect(screen.getByRole('region', { name: 'Answer' }).textContent).toContain('Target Jul 15, 2026 \u00b7 set by your team.');
    });

    test('ready shared targets with no override fall through to the ATS target', async () => {
      mockOrgId = 'org-1';
      mockShared = { values: new Map(), ready: true, error: null };
      await selectSingleReqWithTargetDate(new Date(Date.UTC(2026, 5, 1)));
      expect(screen.getByRole('region', { name: 'Answer' }).textContent).toContain('Target Jun 1, 2026 \u00b7 from ATS.');
    });

    test('while shared targets load no verdict is built on a target that may change', async () => {
      mockOrgId = 'org-1';
      mockShared = { values: new Map(), ready: false, error: null };
      mockFeatureFlags = { onTrackPlanV1: true };
      mockRequisitions = [{
        req_id: 'r1', req_title: 'Test Req', status: 'Open', function: 'Engineering', level: 'IC3',
        location_type: 'Remote', location_region: 'US', job_family: 'Backend',
        hiring_manager_id: 'hm1', recruiter_id: 'rec1', target_start_date: null, opened_at: new Date(Date.UTC(2026, 2, 1)),
      }];
      render(<MemoryRouter><OnTrackPlanTabV2 /></MemoryRouter>);
      await waitFor(() => expect(screen.getByTestId('on-track-plan-building')).toBeTruthy());
      // Give the benchmark pass time to land: still pending on the targets.
      await new Promise(resolve => setTimeout(resolve, 50));
      expect(screen.getByTestId('on-track-plan-building')).toBeTruthy();
      expect(screen.queryByRole('region', { name: 'Answer' })).toBeNull();
      const otp = require('../../../../services/onTrackPlanService');
      expect(otp.computeOnTrackPlanScenario).not.toHaveBeenCalled();
    });

    test('if shared targets cannot load, the ATS / goal target is used and the page says so', async () => {
      mockOrgId = 'org-1';
      mockShared = { values: new Map(), ready: false, error: 'Shared targets could not be verified.' };
      await selectSingleReqWithTargetDate(null);

      expect(screen.getByTestId('shared-targets-error').textContent).toContain('Shared targets could not be loaded.');
      expect(screen.getByTestId('shared-targets-error').textContent).toContain('time-to-fill goal');
      expect(screen.getByRole('region', { name: 'Answer' }).textContent).toContain('Target Apr 14, 2026 \u00b7 time-to-fill goal.');
    });
  });

  test('R11: a req with a committed target start date passes it through unchanged', async () => {
    const target = new Date(Date.UTC(2026, 5, 1));
    await selectSingleReqWithTargetDate(target);

    const otp = require('../../../../services/onTrackPlanService');
    const [scenarioInput] = otp.computeOnTrackPlanScenario.mock.calls[0];
    expect(scenarioInput.plan.targetStartDate.getTime()).toBe(target.getTime());
    // With a target the summary keeps its verdict badge — no forward-plan card,
    // no projection line in the header.
    expect(screen.queryByTestId('forward-plan-card')).toBeNull();
    expect(screen.queryByTestId('plan-status-line')).toBeNull();
  });
});
