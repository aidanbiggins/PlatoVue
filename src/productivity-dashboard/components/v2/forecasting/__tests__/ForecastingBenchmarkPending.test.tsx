// Forecast tab: never a frozen tab while the benchmarks are being built.
//
// This tab used to call `buildForecastingBenchmarks` in a render-path `useMemo`
// — a second full copy of the same pass the On-Track Plan panel was running,
// walking every candidate and event once per cohort with nothing on screen.
// It now reads the one shared pass and pulses until it lands.
//
// The distinction that matters: "still computing" is not "no requisitions
// loaded". Printing the empty state early would be a claim about the tenant's
// data made before the data has been measured.

import React from 'react';
import { render, screen } from '@testing-library/react';

import { ForecastingTabV2 } from '../ForecastingTabV2';

let mockBenchmarksState: any;

jest.mock('../../../../hooks/useForecastingBenchmarks', () => ({
  useForecastingBenchmarks: () => mockBenchmarksState,
}));

jest.mock('../../../../hooks/useDashboardContext', () => ({
  useDashboard: () => ({
    state: {
      dataStore: { requisitions: [], candidates: [], events: [], users: [], config: {}, lastImportAt: null },
      isLoading: false,
      workerCCDone: true,
    },
  }),
}));

const mockRiskTTF = { byReq: new Map([['r1', 30]]), fallbackTTF: 40 };
jest.mock('../../../../services/forecastingService', () => ({
  calculateActiveRoleHealth: jest.fn(),
  riskTTFBenchmarks: () => mockRiskTTF,
}));
jest.mock('../../../../services/preMortemService', () => ({
  runPreMortemBatch: jest.fn(),
}));
jest.mock('../RoleHealthDashboard', () => ({
  RoleHealthDashboard: () => <div data-testid="role-health" />,
}));

const READY_BENCHMARKS = {
  global: {}, byFunction: {}, byLevel: {}, byJobFamily: {},
  byLocationType: {}, byCohort: {}, byHM: {},
};

const REQS = [{
  req_id: 'r1', req_title: 'Process Engineer', status: 'Open',
  function: 'Engineering', level: 'IC3', location_type: 'Onsite',
  job_family: 'Operations', hiring_manager_id: 'hm1', recruiter_id: 'rec1',
  opened_at: new Date(Date.UTC(2026, 2, 1)), closed_at: null, target_start_date: null,
}] as any[];

function renderTab(reqs: any[] = REQS) {
  return render(
    <ForecastingTabV2
      requisitions={reqs}
      candidates={[]}
      events={[]}
      users={[]}
      hmFriction={[]}
      config={{} as any}
    />
  );
}

describe('ForecastingTabV2 — while the shared benchmark pass runs', () => {
  beforeEach(() => {
    require('../../../../services/forecastingService').calculateActiveRoleHealth.mockReturnValue([]);
    require('../../../../services/preMortemService').runPreMortemBatch.mockReturnValue([]);
    mockBenchmarksState = {
      benchmarks: null, calibrationMetrics: undefined,
      status: 'computing', elapsedMs: null, error: null, epoch: 'e1',
    };
  });

  it('pulses and says what it is waiting for instead of freezing', () => {
    const { container } = renderTab();

    expect(screen.getByRole('heading', { name: 'Forecasting' })).toBeTruthy();
    expect(
      screen.getByText(/Building the hiring benchmarks — usually a few seconds on large orgs\./)
    ).toBeTruthy();
    expect(container.querySelector('.animate-pulse')).toBeTruthy();

    // No forecast is claimed from benchmarks that do not exist yet.
    expect(screen.queryByTestId('role-health')).toBeNull();
    // And "still computing" is not "nothing to forecast".
    expect(screen.queryByText(/No requisitions loaded/i)).toBeNull();
  });

  it('renders the forecast once the benchmarks are ready', () => {
    mockBenchmarksState = { ...mockBenchmarksState, status: 'ready', benchmarks: READY_BENCHMARKS };
    renderTab();

    expect(screen.queryByText(/Building the hiring benchmarks/)).toBeNull();
    expect(screen.getByTestId('role-health')).toBeTruthy();
    // The risk model holds roles to the same benchmark Command Center does, never the Overview's date-range median.
    const [, , , , byReq, , , options] = require('../../../../services/preMortemService').runPreMortemBatch.mock.calls[0];
    expect(byReq).toBe(mockRiskTTF.byReq);
    expect(options).toMatchObject({ fallbackTTF: 40 });
  });

  it('still shows the empty state for an org with no reqs, not a skeleton', () => {
    renderTab([]);

    expect(screen.getByRole('heading', { name: /no requisitions loaded/i })).toBeTruthy();
    expect(screen.queryByText(/Building the hiring benchmarks/)).toBeNull();
  });
});
