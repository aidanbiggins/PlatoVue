/**
 * The Overview on a phone (below 768px): the header is the question, the
 * help and one ⋯ menu, and the leaderboard's export lives in that menu.
 */

import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

import { OverviewTabV2 } from '../OverviewTabV2';
import { overviewPageHelp } from '../../../help/pageHelp';
import { DEFAULT_CONFIG } from '../../../types/config';
import type { MetricFilters, RecruiterSummary, WeeklyTrend } from '../../../types/metrics';

const DAY = 24 * 60 * 60 * 1000;
const NOW = new Date('2026-06-01T00:00:00Z');

const FILTERS: MetricFilters = {
  dateRange: { startDate: new Date(NOW.getTime() - 90 * DAY), endDate: NOW },
  useWeighted: false,
  normalizeByLoad: false,
};

jest.mock('../../../hooks/useIsMobile', () => ({ useIsMobile: () => true, default: () => true }));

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

// Recharts measures the DOM; jsdom reports zero size and renders nothing.
jest.mock('recharts', () => ({
  ResponsiveContainer: ({ children }: any) => <div data-testid="chart-container">{children}</div>,
  ComposedChart: ({ children }: any) => <div data-testid="funnel-chart">{children}</div>,
  Area: ({ dataKey, name }: any) => <div data-testid={`area-${dataKey}`}>{name}</div>,
  Line: ({ dataKey, name }: any) => <div data-testid={`line-${dataKey}`}>{name}</div>,
  CartesianGrid: () => null,
  XAxis: () => null,
  YAxis: () => null,
  Tooltip: () => null,
  Legend: () => null,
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
const { exportRecruiterSummaryCSV } = require('../../../services');

function trend(weekStart: string, overrides: Partial<WeeklyTrend> = {}): WeeklyTrend {
  const start = new Date(weekStart);
  return {
    weekStart: start,
    weekEnd: new Date(start.getTime() + 6 * DAY),
    hires: 1,
    offers: 2,
    hmLatencyMedian: null,
    outreachSent: 0,
    screens: 4,
    submissions: 3,
    stageChanges: 5,
    applicants: 10,
    onsites: 2,
    withdrawals: 3,
    offerDeclines: 1,
    weightedHires: 1,
    openReqCount: 4,
    productivityIndex: 0.25,
    ...overrides,
  };
}

const SUMMARY = {
  recruiterId: 'rec-1',
  recruiterName: 'Ada Lovelace',
  team: null,
  outcomes: { hires: 3, offersExtended: 4, offersAccepted: 3, offerAcceptanceRate: 0.75, timeToFillMedian: 40 },
  executionVolume: { outreachSent: null, screensCompleted: 12, submittalsToHM: 7, interviewLoopsScheduled: 5, followUpVelocityMedian: null },
  weighted: { weightedHires: 3, weightedOffers: 4, offerMultiplier: 0.5, complexityScores: [] },
  aging: { openReqCount: 6, agingBuckets: [], stalledReqs: { count: 1, threshold: 14, reqIds: ['r1'] } },
  productivityIndex: 0.42,
  activeReqLoad: 6,
} as unknown as RecruiterSummary;

/** Four weeks inside the 90-day range, so no week is cut short. */
const WEEKS = [0, 1, 2, 3].map(i => trend(new Date(NOW.getTime() - (60 - i * 7) * DAY).toISOString()));

beforeEach(() => {
  try { window.localStorage.clear(); } catch { /* ignore */ }
  exportRecruiterSummaryCSV.mockReset();
});

function renderOverview(weeklyTrends: WeeklyTrend[] = WEEKS) {
  useDashboard.mockReturnValue({
    state: {
      dataStore: { requisitions: [], candidates: [], events: [], users: [], config: DEFAULT_CONFIG, lastImportAt: NOW },
      filters: FILTERS,
      hmFriction: [],
      weeklyTrends,
      overview: {
        totalHires: 5,
        totalWeightedHires: 5,
        totalOffers: 6,
        totalOfferAcceptanceRate: 0.8,
        medianTTF: 40,
        medianHMDecisionLatency: null,
        stalledReqCount: 1,
        recruiterSummaries: [SUMMARY],
        dataDateRange: { earliestHire: null, latestHire: null, earliestOffer: null, latestOffer: null, allTimeHires: 5, allTimeOffers: 6 },
      },
    },
    updateConfig: jest.fn(),
  });
  return render(<MemoryRouter><OverviewTabV2 /></MemoryRouter>);
}

const openMore = () => {
  fireEvent.keyDown(screen.getByRole('button', { name: 'More for this page' }), { key: 'ArrowDown' });
  return screen.getByRole('menu');
};

const openFunnel = () => fireEvent.click(screen.getByRole('button', { name: /^Weekly funnel activity/ }));
/** The funnel's key line: the state line under the chart's controls. */
const keyLine = () => screen.getByRole('button', { name: /^View options: / }).closest('.glass-panel')!.querySelector('p.min-h-\\[2\\.25rem\\]') as HTMLElement;
const follows = (later: Node, earlier: Node) => !!(earlier.compareDocumentPosition(later) & Node.DOCUMENT_POSITION_FOLLOWING);

describe('Weekly funnel activity on a phone', () => {
  it('puts the series in a sheet behind View, beside Trend and the axis, with a key line naming what is drawn', async () => {
    renderOverview();
    openFunnel();
    // No chip strip that scrolls sideways, and no swipe hint.
    expect(screen.queryByRole('group', { name: 'Visible funnel series' })).toBeNull();
    expect(screen.queryByText('Swipe for more series')).toBeNull();
    const controls = screen.getByRole('group', { name: 'Funnel chart display' });
    expect(within(controls).getByRole('button', { name: 'View options: Offers, Hires' })).toBeTruthy();
    expect(within(controls).getByRole('button', { name: /Trend/ })).toBeTruthy();
    expect(within(controls).getByRole('group', { name: 'Axis scale' })).toBeTruthy();
    expect(keyLine().textContent).toBe('Offers Hires ');

    fireEvent.click(within(controls).getByRole('button', { name: /^View options/ }));
    const sheet = await screen.findByRole('dialog', { name: 'Chart series' });
    const chips = within(sheet).getByRole('group', { name: 'Visible funnel series' });
    fireEvent.click(within(chips).getByRole('button', { name: 'Applicants' }));
    fireEvent.click(within(chips).getByRole('button', { name: 'Screens' }));
    fireEvent.click(within(chips).getByRole('button', { name: 'HM screens' }));
    // Five picked, four drawn: the key says so, and names what the interview stages count.
    expect(keyLine().textContent).toBe('Applicants Screens HM screens Offers · held solid, entered dotted · 4 of 5 drawn');
    // Entered / Held / Both sits with the series.
    fireEvent.click(within(sheet).getByRole('button', { name: 'Held' }));
    expect(keyLine().textContent).toBe('Applicants Screens HM screens Offers · held · 4 of 5 drawn');
  });

  it('fits Trend, the axis and View in one row at 360px: Trend shows its state without an On/Off word, View at the right end', () => {
    renderOverview();
    openFunnel();
    const controls = screen.getByRole('group', { name: 'Funnel chart display' });
    expect(controls.className).toContain('w-full');
    // View sits at the row's right end.
    const view = within(controls).getByRole('button', { name: /^View options/ });
    expect(controls.lastElementChild).toBe(view);
    expect(view.className).toContain('ml-auto');
    const trend = within(controls).getByRole('button', { name: /Trend/ });
    expect(trend.textContent).toBe('Trend');
    expect(trend.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(trend);
    expect(trend.getAttribute('aria-pressed')).toBe('true');
    expect(trend.textContent).toBe('Trend');
  });

  it('says what the trend does under the chart; how to open a week is in the help', () => {
    renderOverview();
    openFunnel();
    const chart = screen.getByTestId('funnel-chart');
    expect(screen.queryByText(/a week to open its people/)).toBeNull();
    expect(overviewPageHelp(14).howItWorks).toMatch(/click or tap a week to open its people/);
    fireEvent.click(screen.getByRole('button', { name: /Trend/ }));
    const readout = screen.getByText('Offers flat');
    expect(follows(readout, chart)).toBe(true);
  });

  it('says who is on the leaderboard in the help, not on the screen', () => {
    renderOverview();
    expect(screen.queryByText(/Credited with a hire or offer in range/)).toBeNull();
    expect(overviewPageHelp(14).howItWorks).toMatch(/leaderboard lists recruiters credited with a hire or offer in the range, and recruiters who own an open req with req load or outreach in the range/);
  });
});

describe('Overview header on a phone', () => {
  it('moves the leaderboard export into ⋯, run inside the tap', () => {
    renderOverview();
    expect(screen.queryByRole('button', { name: /Export CSV/ })).toBeNull();
    const menu = openMore();
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Export leaderboard (CSV)' }));
    // Immediate: the download starts inside the tap, before the menu closes.
    expect(exportRecruiterSummaryCSV).toHaveBeenCalledTimes(1);
  });
});
