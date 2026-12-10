// On-Track Plan: loading is not the same as empty.
//
// The screen printed "No Data Loaded — Import your recruiting data to use
// On-Track Planning" whenever `requisitions` was empty, including the whole
// window in which the rows were still being fetched. That is a claim about the
// tenant's data made before the data has landed. It now pulses while
// `hooks/useMetricsReadiness` reports `computing`.

import React from 'react';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

import OnTrackPlanTabV2 from '../../on-track-plan';

let mockIsLoading = false;
let mockWorkerCCDone = true;

jest.mock('../../../../contexts/DataMaskingContext', () => ({
  useMask: () => ({ mask: (value: string) => value, isMasked: false }),
  useDataMasking: () => ({ isMasked: false, toggleMasking: () => {}, mask: (value: string) => value }),
}));

jest.mock('../../../../hooks/useDashboardContext', () => ({
  useDashboard: () => ({
    state: {
      dataStore: {
        requisitions: [],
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
      isLoading: mockIsLoading,
      workerCCDone: mockWorkerCCDone,
    },
  }),
}));

// forecastingService pulls in a Worker loader that cannot be parsed under Jest;
// this screen never reaches it with an empty store, so a stub is enough.
jest.mock('../../../../services/forecastingService', () => ({
  buildForecastingBenchmarks: jest.fn(),
  getCohortBenchmark: jest.fn(),
}));
jest.mock('../../../../services/onTrackPlanService', () => ({
  computeOnTrackPlanScenario: jest.fn(),
}));
jest.mock('../../../../services/onTrackCalibrationService', () => ({
  runCalibrationBacktest: jest.fn().mockReturnValue({ metrics: undefined }),
}));
jest.mock('../../../../services/capacityInferenceService', () => ({
  inferCapacity: jest.fn().mockReturnValue(null),
}));
jest.mock('../../../../services/waterfallEngine', () => ({
  computeWaterfall: jest.fn(),
  precomputeWaterfallRange: jest.fn(),
  queryPrecomputed: jest.fn(),
  findNearestFeasibleDate: jest.fn(),
  findEtaDate: jest.fn(),
}));
jest.mock('../../../../services/pipelineSimulator', () => ({
  computeObservedInflow: jest.fn().mockReturnValue(0),
}));

const renderTab = () => render(<MemoryRouter><OnTrackPlanTabV2 /></MemoryRouter>);

describe('On-Track Plan readiness gating', () => {
  it('pulses instead of asking for an import while rows are still loading', () => {
    mockIsLoading = true;
    mockWorkerCCDone = false;
    const { container } = renderTab();
    expect(container.querySelector('.animate-pulse')).toBeTruthy();
    expect(screen.queryByText(/Import your recruiting data/i)).toBeNull();
  });

  it('asks for an import once ready and the org really is empty', () => {
    mockIsLoading = false;
    mockWorkerCCDone = true;
    renderTab();
    expect(screen.getByText(/Import your recruiting data/i)).toBeTruthy();
  });
});
