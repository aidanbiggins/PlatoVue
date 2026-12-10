// The Hires tile's fallback subtitle, when the range holds no hire: it counts
// the loaded rows, not every hire on record. Under an admin data window it
// says so, with where the window starts; with no window it keeps saying
// "total", because then the loaded rows are every hire on record. With hires
// in range the tile is Command Center's count (useHireTotals: every hire on
// record), so it no longer says "loaded data only".

import React from 'react';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

import { OverviewTabV2 } from '../OverviewTabV2';
import { formatDateRange } from '../format';
import { DEFAULT_CONFIG } from '../../../types/config';
import type { MetricFilters } from '../../../types/metrics';

const DAY = 24 * 60 * 60 * 1000;
const NOW = new Date();

const FILTERS: MetricFilters = {
  dateRange: { startDate: new Date(NOW.getTime() - 30 * DAY), endDate: NOW },
  useWeighted: false,
  normalizeByLoad: false,
};

jest.mock('../../../contexts/DataMaskingContext', () => ({
  useMask: () => ({ mask: (value: string) => value, isMasked: false }),
  useDataMasking: () => ({ isMasked: false, toggleMasking: () => {}, mask: (value: string) => value }),
}));

jest.mock('../../../hooks/useSoWhat', () => ({ useSoWhatRegister: () => {} }));

jest.mock('@tanstack/react-virtual', () => ({
  useVirtualizer: ({ count, estimateSize }: any) => ({
    getTotalSize: () => count * estimateSize(),
    getVirtualItems: () => Array.from({ length: count }, (_unused, index) => ({
      index,
      key: index,
      start: index * estimateSize(),
      end: (index + 1) * estimateSize(),
      size: estimateSize(),
    })),
    measureElement: () => {},
  }),
}));

jest.mock('../AnimatedEntry', () => ({
  AnimatedEntry: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  AnimatedCardRow: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

jest.mock('../../../services', () => ({
  exportRecruiterSummaryCSV: jest.fn(),
  calculatePipelineHealth: jest.fn(() => null),
  generateHistoricalBenchmarks: jest.fn(() => null),
}));

jest.mock('../../../hooks/useMetricConfidence', () => ({
  useMetricConfidence: () => new Map(),
  useMetricConfidenceCaveats: () => new Map(),
}));

jest.mock('../../../hooks/useDashboardContext', () => ({ useDashboard: jest.fn() }));

let mockHires = 0;
let mockLedger = 'ready';
jest.mock('../../../hooks/useHireTotals', () => ({
  useHireTotals: () => ({ hiringOutcomes: { total: mockHires, comparison: null, completeness: { ledger: mockLedger } }, hiresCandidates: [], scopedCandidates: [] }),
}));

const { useDashboard } = require('../../../hooks/useDashboardContext');

function renderOverview(dataWindowDays: number | null, totalHires = 0, ledger = 'ready') {
  mockHires = totalHires;
  mockLedger = ledger;
  useDashboard.mockReturnValue({
    state: {
      dataStore: {
        requisitions: [],
        candidates: [],
        events: [],
        users: [],
        config: { ...DEFAULT_CONFIG, dataWindowDays },
        lastImportAt: NOW,
      },
      filters: FILTERS,
      hmFriction: [],
      weeklyTrends: [],
      overview: {
        totalHires,
        totalWeightedHires: 0,
        totalOffers: 0,
        totalOfferAcceptanceRate: null,
        medianTTF: null,
        medianHMDecisionLatency: null,
        stalledReqCount: 0,
        recruiterSummaries: [],
        dataDateRange: {
          earliestHire: new Date(2025, 9, 6), latestHire: new Date(2026, 2, 10), earliestOffer: null,
          latestOffer: null, allTimeHires: 12, allTimeOffers: 0,
        },
      },
    },
    updateConfig: jest.fn(),
  });
  return render(<MemoryRouter><OverviewTabV2 /></MemoryRouter>);
}

describe('OverviewTabV2 Hires tile, no hires in range', () => {
  it('names the loaded rows and where the admin data window starts, never "total" or "since" for what it counts', () => {
    renderOverview(400);
    const since = new Date(Date.now() - 400 * DAY).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
    // The count has no date bound (a role still open keeps older hires), so
    // it claims only to be the loaded data.
    expect(screen.getAllByText(`12 hires in the loaded data (window since ${since}) (latest Mar 2026)`).length).toBeGreaterThan(0);
    expect(screen.queryByText(/hires total/)).toBeNull();
  });

  it('keeps "total" when there is no data window, since every hire on record is loaded', () => {
    renderOverview(null);
    expect(screen.getAllByText('12 hires total (latest Mar 2026)').length).toBeGreaterThan(0);
    expect(screen.queryByText(/in the loaded data/)).toBeNull();
  });
});

describe('OverviewTabV2 Hires tile, hires in range', () => {
  it('names the selected period the count was taken in, as the drawer does, never "the loaded data window"', () => {
    renderOverview(400, 69);
    expect(screen.getByText(`Hire date in ${formatDateRange(FILTERS.dateRange.startDate, FILTERS.dateRange.endDate)}`)).toBeTruthy();
    expect(screen.queryByText(/loaded data window/)).toBeNull();
  });

  it('counts every hire on record when the range reaches before the admin data window, so it adds no loaded-data note', () => {
    // A 10-day window under a 30-day range: the count is Command Center's, from the complete hire history.
    renderOverview(10, 69);
    expect(screen.getByText(`Hire date in ${formatDateRange(FILTERS.dateRange.startDate, FILTERS.dateRange.endDate)}`)).toBeTruthy();
    expect(screen.queryByText(/loaded data only/)).toBeNull();
    expect(screen.getAllByText('69').length).toBeGreaterThan(0);
  });

  it('says only loaded rows are counted while the hire history is still being read, or could not be', () => {
    for (const ledger of ['loading', 'error']) {
      const { unmount } = renderOverview(10, 69, ledger);
      const since = new Date(Date.now() - 10 * DAY).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
      expect(screen.getByText(`Hire date in ${formatDateRange(FILTERS.dateRange.startDate, FILTERS.dateRange.endDate)} · loaded data only (window since ${since})`)).toBeTruthy();
      unmount();
    }
  });
});
