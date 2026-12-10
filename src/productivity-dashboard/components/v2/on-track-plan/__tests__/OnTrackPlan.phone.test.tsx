/**
 * On-track plan on a phone. The header is the question, the help and one ⋯
 * menu (Show your work, once the plan is on screen, then the related
 * pages). With a req open, the switcher is the page's own full-width row
 * under the header.
 */
import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

import OnTrackPlanTabV2 from '../../on-track-plan';
import { __resetForecastingBenchmarks } from '../../../../hooks/useForecastingBenchmarks';

jest.mock('../../../../hooks/useIsMobile', () => ({ useIsMobile: () => true, default: () => true }));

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


const REQ = {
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
  target_start_date: null,
  opened_at: null,
};

const more = () => screen.getByRole('button', { name: 'More for this page' });
const openMenu = () => {
  fireEvent.keyDown(more(), { key: 'ArrowDown' });
  return screen.getByRole('menu');
};

describe('On-track plan on a phone', () => {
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


  async function openPlan() {
    mockFeatureFlags = { onTrackPlanV1: true };
    mockRequisitions = [REQ];
    render(<MemoryRouter><OnTrackPlanTabV2 /></MemoryRouter>);
    await waitFor(() => expect(screen.queryByTestId('on-track-plan-building')).toBeNull());
  }

  test('the switcher is its own full-width row under the header, naming the open req in full', async () => {
    await openPlan();
    const name = screen.getByRole('button', { name: 'Switch requisition. Open now: Test Req' });
    expect(name.textContent).toBe('Test Req');
    expect(name.closest('[data-req-combobox]')?.className).toBe('w-full');
    // The search waits behind the name, out of reach until it is asked for.
    expect(screen.queryByRole('combobox', { name: 'Search requisitions' })).toBeNull();
    // The plan's own title is for screen readers only: the switcher names the req.
    expect(document.querySelector('[title="Test Req"]')?.className).toContain('sr-only');
  });

  test('a tap on the name opens the search, focused; Escape gives the name back, focused', async () => {
    await openPlan();
    fireEvent.click(screen.getByRole('button', { name: /^Switch requisition\. Open now:/ }));
    const combobox = screen.getByRole('combobox', { name: 'Search requisitions' });
    expect(document.activeElement).toBe(combobox);
    expect(combobox.getAttribute('aria-expanded')).toBe('true');
    fireEvent.keyDown(combobox, { key: 'Escape' });
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: /^Switch requisition\. Open now:/ })));
  });

  test('the name\'s X clears the req and goes back to the list', async () => {
    await openPlan();
    fireEvent.click(screen.getByRole('button', { name: 'Clear selection' }));
    expect(screen.getByRole('textbox', { name: 'Search open requisitions' })).toBeTruthy();
  });

  test('a failed targets load is one warning line with Retry, in this page\'s words', async () => {
    mockOrgId = 'org-1';
    mockShared = { values: new Map(), ready: false, error: 'boom' };
    try {
      await openPlan();
      const warning = screen.getByTestId('shared-targets-error');
      expect(warning.textContent).toContain('Shared target dates did not load.');
      expect(warning.textContent).not.toContain('Target not loaded');
      expect(within(warning).getByRole('button', { name: 'Retry' })).toBeTruthy();
    } finally {
      mockOrgId = undefined;
      mockShared = { values: new Map(), ready: false, error: null };
    }
  });

  test('Show your work is a ⋯ item, not a link at the bottom, and opens its drawer', async () => {
    await openPlan();
    expect(screen.queryByRole('button', { name: /show your work/i })).toBeNull();
    const items = within(openMenu()).getAllByRole('menuitem').map(item => item.textContent);
    expect(items[0]).toBe('Show your work');
    expect(items).toEqual(expect.arrayContaining(['Open req status', 'Leader View']));
    fireEvent.click(within(screen.getByRole('menu')).getByRole('menuitem', { name: 'Show your work' }));
    await waitFor(() => expect(screen.getByRole('dialog', { name: 'Show your work' })).toBeTruthy());
  });

  test('while the plan is still being built, ⋯ offers no Show your work', () => {
    mockFeatureFlags = { onTrackPlanV1: true };
    mockRequisitions = [REQ];
    render(<MemoryRouter><OnTrackPlanTabV2 /></MemoryRouter>);
    expect(screen.getByTestId('on-track-plan-building')).toBeTruthy();
    expect(within(openMenu()).queryByRole('menuitem', { name: 'Show your work' })).toBeNull();
  });
});
