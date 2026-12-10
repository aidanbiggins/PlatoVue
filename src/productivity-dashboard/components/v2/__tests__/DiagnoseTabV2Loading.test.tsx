// Diagnose tab placeholders: loading is not the same as empty.
//
// Regression cover. Every Diagnose sub-view rendered one EmptyState — "Import
// data to view … analytics" — for both "no data" and "not computed yet", so a
// user with a fully loaded org saw an import prompt on every tab for the whole
// first metrics pass. The placeholder now reads the loading state and shows a
// spinner until the first load settles.

import React from 'react';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

import { DiagnoseTabV2 } from '../DiagnoseTabV2';
import { DEFAULT_CONFIG } from '../../../types/config';
import { createInitialLoadingState } from '../../../types/loadingTypes';
import type { MetricFilters } from '../../../types/metrics';

const DAY = 24 * 60 * 60 * 1000;
const NOW = new Date('2026-06-01T00:00:00Z');

const FILTERS: MetricFilters = {
  dateRange: { startDate: new Date(NOW.getTime() - 90 * DAY), endDate: NOW },
  useWeighted: false,
  normalizeByLoad: false,
};

// The sub-views are irrelevant here: every assertion is about the placeholder
// shown in their place.
jest.mock('../bottlenecks', () => ({ BottlenecksTabV2: () => <div>bottlenecks</div> }));
jest.mock('../QualityTabV2', () => ({ QualityTabV2: () => <div>quality</div> }));
jest.mock('../SourceEffectivenessTabV2', () => ({ SourceEffectivenessTabV2: () => <div>source</div> }));
jest.mock('../OffersTabV2', () => ({ OffersTabV2: () => <div>offers</div> }));
jest.mock('../velocity-insights', () => ({ VelocityInsightsTabV2: () => <div>velocity</div> }));
jest.mock('../OverviewTabV2', () => ({ OverviewTabV2: () => <div>overview</div> }));
jest.mock('../RecruiterDetailTabV2', () => ({ RecruiterDetailTabV2: () => <div>recruiter</div> }));
jest.mock('../HiringManagersTabV2', () => ({ HiringManagersTabV2: () => <div>hiring managers</div> }));
jest.mock('../HMFrictionTabV2', () => ({ HMFrictionTabV2: () => <div>hm friction</div> }));
jest.mock('../DataHealthTabV2', () => ({ DataHealthTabV2: () => <div>data health</div> }));
jest.mock('../../../services', () => ({
  calculateSourceEffectiveness: jest.fn(() => []),
  calculateVelocityMetrics: jest.fn(() => null),
  normalizeEventStages: jest.fn((e: unknown) => e),
}));

jest.mock('../../../hooks/useDashboardContext', () => ({ useDashboard: jest.fn() }));

const { useDashboard } = require('../../../hooks/useDashboardContext');

type StateOverrides = {
  isLoading?: boolean;
  requisitionCount?: number;
  isFullyReady?: boolean;
  loadingStatus?: string | null;
  subView?: 'overview' | 'hiring-managers';
};

function renderDiagnose(overrides: StateOverrides = {}) {
  const {
    isLoading = false,
    requisitionCount = 0,
    isFullyReady = false,
    loadingStatus = null,
    subView = 'hiring-managers',
  } = overrides;

  useDashboard.mockReturnValue({
    state: {
      dataStore: {
        requisitions: Array.from({ length: requisitionCount }, (_, i) => ({ req_id: `R${i}` })),
        candidates: [],
        events: [],
        users: [],
        config: DEFAULT_CONFIG,
        lastImportAt: NOW,
      },
      filters: FILTERS,
      overview: null,
      hmFriction: [],
      loadingState: { ...createInitialLoadingState(), isFullyReady },
      loadingStatus,
      isLoading,
    },
    selectRecruiter: jest.fn(),
    updateConfig: jest.fn(),
    aiConfig: {},
  });

  return render(
    <MemoryRouter>
      <DiagnoseTabV2 defaultSubView={subView} />
    </MemoryRouter>
  );
}

describe('Diagnose placeholders while data is still loading', () => {
  it('shows the loading state, not the import prompt, while isLoading', () => {
    renderDiagnose({ isLoading: true, loadingStatus: 'Loading your Greenhouse data…' });

    expect(screen.getByRole('status')).toBeTruthy();
    expect(screen.getByText('Loading your Greenhouse data…')).toBeTruthy();
    expect(screen.queryByText(/Import data to view/i)).toBeNull();
  });

  it('falls back to a generic loading line when there is no status text', () => {
    renderDiagnose({ isLoading: true });

    expect(screen.getByRole('status').textContent).toMatch(/^Loading /);
    expect(screen.queryByText(/Import data to view/i)).toBeNull();
  });

  it('keeps showing the loading state while metrics settle after base data lands', () => {
    // Base data is in and no fetch is in flight, but the metrics pipeline has
    // not finished, so Overview has nothing to draw. The org is plainly
    // loaded — an import prompt here tells the user the opposite of the truth.
    renderDiagnose({ isLoading: false, requisitionCount: 12, isFullyReady: false, subView: 'overview' });

    expect(screen.getByRole('status')).toBeTruthy();
    expect(screen.queryByText(/Import data to view/i)).toBeNull();
  });

  it('shows the import prompt only when the load has settled with no data', () => {
    renderDiagnose({ isLoading: false, requisitionCount: 0, isFullyReady: true });

    expect(screen.getByText(/Import data to view hiring managers analytics/i)).toBeTruthy();
    expect(screen.queryByRole('status')).toBeNull();
  });
});
