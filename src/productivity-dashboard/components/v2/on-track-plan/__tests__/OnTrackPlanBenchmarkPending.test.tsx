// On-Track Plan: selecting a req must answer immediately.
//
// The user report: "I typed in Tilda and then selected the first req. And now
// the app feels like it's hanging... the dropdown does not even close." The
// panel was building the forecasting benchmarks and running a 50-req backtest
// synchronously inside the commit that mounted it. Nothing painted until it
// finished — including the combobox close.
//
// The screen now renders the selected req and a shaped skeleton with a sentence
// that names the req, and only swaps in the plan once the shared benchmark pass
// is ready.

import React from 'react';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

import OnTrackPlanTabV2 from '../../on-track-plan';

let mockBenchmarksState: any = {
  benchmarks: null,
  calibrationMetrics: undefined,
  status: 'computing',
  elapsedMs: null,
  error: null,
  epoch: 'e1',
};

const mockReq = {
  req_id: 'JR900011',
  req_number: 'JR900011',
  req_title: 'Senior Process Engineer',
  status: 'Open',
  function: 'Engineering',
  level: 'IC3',
  location_type: 'Onsite',
  location_region: 'US',
  job_family: 'Operations',
  hiring_manager_id: 'hm1',
  recruiter_id: 'rec1',
  target_start_date: null,
  opened_at: new Date(Date.UTC(2026, 2, 1)),
};

jest.mock('../../../../hooks/useForecastingBenchmarks', () => ({
  useForecastingBenchmarks: () => mockBenchmarksState,
}));

jest.mock('../../../../contexts/DataMaskingContext', () => ({
  useMask: () => ({ mask: (value: string) => value, isMasked: false }),
  useDataMasking: () => ({ isMasked: false, toggleMasking: () => {}, mask: (value: string) => value }),
}));

jest.mock('../../../../hooks/useDashboardContext', () => ({
  useDashboard: () => ({
    state: {
      dataStore: {
        requisitions: [mockReq],
        candidates: [],
        events: [],
        users: [],
        config: {
          featureFlags: { onTrackPlanV1: true },
          stageMapping: { mappings: [], unmappedStages: [], isComplete: false },
          pipelineBenchmarks: { targetTotalTTF: 45, stages: [], lastUpdated: null, source: 'default' as const },
        },
        lastImportAt: null,
      },
      filters: {},
      hmFriction: [],
      isLoading: false,
      workerCCDone: true,
    },
  }),
}));

jest.mock('../../../../services/forecastingService', () => ({
  getCohortBenchmark: jest.fn().mockReturnValue({
    benchmark: {
      cohortKey: 'global', medianTTF: 45, p25TTF: 30, p75TTF: 60,
      sampleSize: 50, medianPipelineDepth: 10,
      stageConversionRates: {}, sourceHireRates: {}, sourceTTF: {}, stageDurations: [],
    },
    cohortDescription: 'global',
  }),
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
      status: 'no-target-date', confidence: 'low',
      etaP50: null, etaP75: null, etaDaysP50: null, etaDaysP75: null,
      primaryConstraint: null, constraints: [], milestones: [],
      primaryRecommendation: null, alternativeRecommendations: [],
      showYourWork: { segment: '', sampleSizes: {}, priorsUsed: [], priorContribution: 0, conversionRates: {}, stageDurations: {}, formulas: [], notes: [] },
    },
    feasibility: null,
  }),
}));
jest.mock('../../../../services/capacityInferenceService', () => ({
  inferCapacity: jest.fn().mockReturnValue(null),
}));
jest.mock('../../../../services/waterfallEngine', () => ({
  computeWaterfall: jest.fn().mockReturnValue(null),
  precomputeWaterfallRange: jest.fn().mockReturnValue(null),
  queryPrecomputed: jest.fn().mockReturnValue(undefined),
  findNearestFeasibleDate: jest.fn().mockReturnValue(null),
  findEtaDate: jest.fn().mockReturnValue(null),
}));
jest.mock('../../../../services/pipelineSimulator', () => ({
  computeObservedInflow: jest.fn().mockReturnValue(0),
}));

const renderTab = () => render(<MemoryRouter><OnTrackPlanTabV2 /></MemoryRouter>);

describe('On-Track Plan — while the shared benchmark pass runs', () => {
  // CRA sets resetMocks:true, so implementations have to be re-established.
  beforeEach(() => {
    require('../../../../services/forecastingService').getCohortBenchmark.mockReturnValue({
      benchmark: {
        cohortKey: 'global', medianTTF: 45, p25TTF: 30, p75TTF: 60,
        sampleSize: 50, medianPipelineDepth: 10,
        stageConversionRates: {}, sourceHireRates: {}, sourceTTF: {}, stageDurations: [],
      },
      cohortDescription: 'global',
    });
    require('../../../../services/onTrackPlanService').computeOnTrackPlanScenario.mockReturnValue({
      plan: {
        status: 'no-target-date', confidence: 'low',
        etaP50: null, etaP75: null, etaDaysP50: null, etaDaysP75: null,
        primaryConstraint: null, constraints: [], milestones: [],
        primaryRecommendation: null, alternativeRecommendations: [],
        showYourWork: { segment: '', sampleSizes: {}, priorsUsed: [], priorContribution: 0, conversionRates: {}, stageDurations: {}, formulas: [], notes: [] },
      },
      feasibility: null,
    });
    require('../../../../services/capacityInferenceService').inferCapacity.mockReturnValue(null);
    const waterfall = require('../../../../services/waterfallEngine');
    waterfall.computeWaterfall.mockReturnValue(null);
    waterfall.precomputeWaterfallRange.mockReturnValue(null);
    waterfall.queryPrecomputed.mockReturnValue(undefined);
    waterfall.findNearestFeasibleDate.mockReturnValue(null);
    waterfall.findEtaDate.mockReturnValue(null);
    require('../../../../services/pipelineSimulator').computeObservedInflow.mockReturnValue(0);
  });

  it('shows the selected req and a named skeleton instead of a frozen tab', () => {
    mockBenchmarksState = { ...mockBenchmarksState, status: 'computing', benchmarks: null };
    const { container } = renderTab();

    // The req the user picked is on screen immediately.
    expect(screen.getAllByText(/Senior Process Engineer/).length).toBeGreaterThan(0);

    // And a shaped, pulsing placeholder that says what it is waiting for.
    expect(screen.getByTestId('on-track-plan-building')).toBeTruthy();
    expect(container.querySelector('.animate-pulse')).toBeTruthy();
    expect(
      screen.getByText(/Building the plan for JR900011 — usually a few seconds on large orgs\./)
    ).toBeTruthy();

    // No plan claim is made from benchmarks that do not exist yet.
    expect(screen.queryByText('Show your work')).toBeNull();
  });

  it('renders the plan once the benchmarks are ready', () => {
    mockBenchmarksState = {
      benchmarks: { global: {}, byFunction: {}, byLevel: {}, byJobFamily: {}, byLocationType: {}, byCohort: {}, byHM: {} },
      calibrationMetrics: undefined,
      status: 'ready',
      elapsedMs: 1200,
      error: null,
      epoch: 'e1',
    };
    renderTab();

    expect(screen.queryByTestId('on-track-plan-building')).toBeNull();
    expect(screen.getByText('Show your work')).toBeTruthy();
  });

  it('says the plan could not be built rather than showing an empty one', () => {
    mockBenchmarksState = {
      benchmarks: null, calibrationMetrics: undefined,
      status: 'error', elapsedMs: null, error: 'bad data', epoch: 'e1',
    };
    renderTab();

    expect(screen.getByText(/The plan could not be built/)).toBeTruthy();
    expect(screen.queryByTestId('on-track-plan-building')).toBeNull();
  });
});
