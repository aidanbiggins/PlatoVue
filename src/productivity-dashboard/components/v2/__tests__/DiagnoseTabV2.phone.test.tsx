/**
 * The Hiring managers page on a phone while a view is still loading: the
 * fold draws no switch of its own above the page (phonePicker), so the view
 * picker sits above the placeholder, and a phone can always leave the view.
 */
import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

import { DiagnoseTabV2 } from '../DiagnoseTabV2';
import { DEFAULT_CONFIG } from '../../../types/config';
import { createInitialLoadingState } from '../../../types/loadingTypes';

jest.mock('../../../hooks/useIsMobile', () => ({ useIsMobile: () => true, default: () => true }));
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

const { useDashboard } = jest.requireMock('../../../hooks/useDashboardContext') as { useDashboard: jest.Mock };

beforeAll(() => {
  (Element.prototype as unknown as { scrollIntoView: () => void }).scrollIntoView = () => {};
});

it('draws the view picker above a loading view, on both views of the fold', () => {
  useDashboard.mockReturnValue({
    state: {
      dataStore: { requisitions: [], candidates: [], events: [], users: [], config: DEFAULT_CONFIG, lastImportAt: new Date('2026-06-01T00:00:00Z') },
      filters: { dateRange: { startDate: new Date('2026-03-01T00:00:00Z'), endDate: new Date('2026-06-01T00:00:00Z') }, useWeighted: false, normalizeByLoad: false },
      overview: null,
      hmFriction: [],
      loadingState: createInitialLoadingState(),
      loadingStatus: null,
      isLoading: true,
    },
    selectRecruiter: jest.fn(),
    updateConfig: jest.fn(),
    aiConfig: {},
  });
  render(<MemoryRouter><DiagnoseTabV2 defaultSubView="hiring-managers" /></MemoryRouter>);

  expect(screen.queryByRole('group', { name: 'Hiring managers view' })).toBeNull();
  const picker = screen.getByRole('combobox', { name: 'View' });
  expect(picker.compareDocumentPosition(screen.getByRole('status')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

  fireEvent.click(picker);
  fireEvent.click(screen.getByRole('option', { name: 'HM friction' }));
  expect(screen.getByRole('combobox', { name: 'View' }).textContent).toContain('HM friction');
  expect(screen.getByRole('status').textContent).toMatch(/^Loading HM friction/);
});
