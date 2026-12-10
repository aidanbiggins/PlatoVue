/**
 * Forecasting's header on a phone: the question, the help and ⋯. The Plan a
 * new role button goes (the answer's Next line and the strip both open the
 * Hiring blueprint), the long grey line goes (the Plan tab says the scope,
 * the answer the as-of date and track record), and a failed targets load is
 * one warning line with Retry, in this page's own words.
 */
import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

import { ForecastingTabV2 } from '../ForecastingTabV2';

jest.mock('../../../../hooks/useIsMobile', () => ({ useIsMobile: () => true, default: () => true }));
jest.mock('../../../../hooks/useForecastingBenchmarks', () => ({
  useForecastingBenchmarks: () => ({
    benchmarks: { global: {}, byFunction: {}, byLevel: {}, byJobFamily: {}, byLocationType: {}, byCohort: {}, byHM: {} },
    reqForecasts: {}, reqForecastStatus: 'ready', status: 'ready',
    calibrationMetrics: { sampleSize: 75, p75Coverage: 0.51 },
  }),
}));
jest.mock('../../../../hooks/useDashboardContext', () => ({
  useDashboard: () => ({
    state: {
      dataStore: { requisitions: [], candidates: [], events: [], users: [], config: {}, lastImportAt: new Date('2026-10-31T12:00:00Z') },
      isLoading: false,
      workerCCDone: true,
    },
  }),
}));
jest.mock('../../../../../contexts/AuthContext', () => ({ useAuth: () => ({ currentOrg: { id: 'org-1' } }) }));
const mockTargets = { error: null as string | null, reload: jest.fn() };
jest.mock('../../../../hooks/useOpenReqTargets', () => ({
  useOpenReqTargets: () => ({ values: new Map(), ready: !mockTargets.error, error: mockTargets.error, reload: mockTargets.reload, save: jest.fn() }),
}));
jest.mock('../../../../services/forecastingService', () => ({ calculateActiveRoleHealth: jest.fn(), riskTTFBenchmarks: () => ({ byReq: new Map(), fallbackTTF: null }) }));
jest.mock('../../../../services/preMortemService', () => ({ runPreMortemBatch: jest.fn() }));
jest.mock('../RoleHealthDashboard', () => ({ RoleHealthDashboard: ({ trust }: { trust?: string }) => <div data-testid="role-health">{trust}</div> }));

const REQS = [{
  req_id: 'r1', req_title: 'Process Engineer', status: 'Open', function: 'Engineering', level: 'IC3',
  location_type: 'Onsite', job_family: 'Operations', hiring_manager_id: 'hm1', recruiter_id: 'rec1',
  opened_at: new Date(Date.UTC(2026, 2, 1)), closed_at: null, target_start_date: null,
}] as any[];

function renderTab() {
  return render(
    <MemoryRouter>
      <ForecastingTabV2 requisitions={REQS} candidates={[]} events={[]} users={[]} hmFriction={[]} config={{} as any} onPlanNewRole={jest.fn()} />
    </MemoryRouter>,
  );
}

beforeEach(() => {
  require('../../../../services/forecastingService').calculateActiveRoleHealth.mockReturnValue([]);
  require('../../../../services/preMortemService').runPreMortemBatch.mockReturnValue([]);
  mockTargets.error = null;
  mockTargets.reload = jest.fn();
});

describe('Forecasting header on a phone', () => {
  it('has no Plan a new role button and no notice line when the targets loaded', () => {
    renderTab();
    expect(screen.queryByRole('button', { name: /Plan a new role/ })).toBeNull();
    expect(screen.queryByText(/master filters don't apply/)).toBeNull();
    expect(screen.queryByText(/as of Oct/)).toBeNull();
    // The track record is said once, in the answer.
    expect(screen.getAllByText(/Our 75% date held on 51% of 75 closed reqs\./)).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'More for this page' })).toBeTruthy();
  });

  it('a failed targets load is one warning line with Retry, saying what this page uses meanwhile', () => {
    mockTargets.error = 'boom';
    renderTab();
    expect(screen.getByText('Shared target dates did not load.')).toBeTruthy();
    expect(screen.getByText(/Using Greenhouse targets and the time-to-fill goal until they do\./)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(mockTargets.reload).toHaveBeenCalledTimes(1);
  });
});
