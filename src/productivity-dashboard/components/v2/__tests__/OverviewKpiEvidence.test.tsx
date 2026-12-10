// The Overview's KPI tiles open the shared evidence drawer over the ids the
// overview counted. They used to open a legacy record modal that re-filtered
// the store itself: a fixed seven-column table a phone could not read, whose
// rows were not always the tile's (an offer outside the window, a stalled req
// taken from the leaderboard rows rather than the tile's own count).

import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

import { OverviewTabV2 } from '../OverviewTabV2';
import { EvidenceProvider } from '../evidence';
import { DEFAULT_CONFIG } from '../../../types/config';
import type { MetricFilters, OverviewMetrics } from '../../../types/metrics';
import type { Candidate, Requisition } from '../../../types/entities';

import { subDays } from 'date-fns';

const DAY = 24 * 60 * 60 * 1000;
// A fixed clock: 11:40 local on Nov 1, 2026, the morning the clocks went back
// in US time zones. The stalled req's last move is 20 local days back (same
// clock time), so it reads 20 days in any zone; now minus 20 x 24 hours would
// land at 12:40 on Oct 12 there and read 19.
const NOW = new Date(2026, 10, 1, 11, 40);

// The Overview's stalled drawer reads the clock itself.
beforeEach(() => { jest.useFakeTimers('modern'); jest.setSystemTime(NOW); });
afterEach(() => { jest.useRealTimers(); });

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
      index, key: index, start: index * estimateSize(), end: (index + 1) * estimateSize(), size: estimateSize(),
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

const { useDashboard } = require('../../../hooks/useDashboardContext');

const reqs = [
  { req_id: 'r1', req_number: 'JR1', req_title: 'Staff Engineer', recruiter_id: 'u1', hiring_manager_id: 'u2', status: 'Open', opened_at: new Date(NOW.getTime() - 90 * DAY), closed_at: null },
  { req_id: 'r2', req_number: 'JR2', req_title: 'Designer', recruiter_id: 'u1', hiring_manager_id: 'u2', status: 'Open', opened_at: new Date(NOW.getTime() - 60 * DAY), closed_at: null },
] as unknown as Requisition[];

const cand = (id: string, offerDaysAgo: number): Candidate => ({
  candidate_id: id, req_id: 'r1', current_stage: 'OFFER', disposition: 'Active',
  offer_extended_at: new Date(NOW.getTime() - offerDaysAgo * DAY),
} as unknown as Candidate);

// Two offers in the window, and one from last year that the tile never counted.
// On the stalled req, one candidate whose last move was 20 days ago.
const candidates = [
  cand('o1', 5), cand('o2', 12), cand('old', 400),
  { candidate_id: 's1', req_id: 'r2', current_stage: 'SCREEN', disposition: 'Active', current_stage_entered_at: subDays(NOW, 20) } as unknown as Candidate,
];

const overview = {
  totalHires: 0,
  totalWeightedHires: 0,
  totalOffers: 2,
  totalOfferAcceptanceRate: null,
  medianTTF: null,
  medianHMDecisionLatency: null,
  stalledReqCount: 1,
  stalledReqIds: ['r2'],
  recruiterSummaries: [],
  outcomeIds: {
    hireIds: [], offerIds: ['o1', 'o2'], acceptedOfferIds: [], declinedOfferIds: [],
    timeToFillMeasuredIds: [], timeToFillExcludedIds: [],
  },
} as unknown as OverviewMetrics;

function renderOverview() {
  useDashboard.mockReturnValue({
    state: {
      dataStore: { requisitions: reqs, candidates, events: [], users: [], config: DEFAULT_CONFIG, lastImportAt: NOW },
      filters: FILTERS,
      hmFriction: [],
      weeklyTrends: [],
      overview,
    },
    updateConfig: jest.fn(),
  });
  return render(<MemoryRouter><EvidenceProvider><OverviewTabV2 /></EvidenceProvider></MemoryRouter>);
}

it('opens the offers the tile counted in the shared drawer, and none from outside the window', () => {
  renderOverview();
  fireEvent.click(screen.getByRole('button', { name: 'Offers: 2' }));
  const drawer = screen.getByRole('dialog', { name: 'Offers' });
  expect(within(drawer).getByText('Offers extended (2)')).toBeTruthy();
  expect(within(drawer).queryByText('Application old')).toBeNull();
  // No legacy record modal: one dialog, the shared drawer.
  expect(screen.getAllByRole('dialog')).toHaveLength(1);
});

it('opens the stalled reqs the tile counted, with the days since activity the Command Center drawer lists', () => {
  renderOverview();
  fireEvent.click(screen.getByRole('button', { name: 'Stalled reqs: 1' }));
  const drawer = screen.getByRole('dialog', { name: 'Stalled reqs' });
  expect(within(drawer).getByText('Stalled reqs (1)')).toBeTruthy();
  expect(within(drawer).getByText(/JR2 · Designer/)).toBeTruthy();
  expect(within(drawer).queryByText(/JR1 · Staff Engineer/)).toBeNull();
  // The same measure column as Command Center's drawer for the same number:
  // the days since the req's last candidate activity, from the stalled rule's
  // own assessment, not a bare list of names.
  expect(within(drawer).getByText('Days since activity')).toBeTruthy();
  expect(within(drawer).getByText('20 days')).toBeTruthy();
  expect(within(drawer).getByText(/with the days since their last activity/)).toBeTruthy();
});
