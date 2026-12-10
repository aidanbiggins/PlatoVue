// The two Overview trend charts.
//
// Weekly Funnel Activity: withdrawals and offer declines ship as chips that
// are OFF by default (the chart opens on Offers + Hires). Toggling a chip adds
// or removes exactly one series, and the labels the user reads are
// "Withdrawals" and "Offer declines" — never "rejected" or "declined by the
// company".
//
// Productivity Trend: a least-squares fit over the weeks that have a
// productivity index, reported in the header as one signal sentence
// (direction + magnitude + window). A week with no index is unknown, not
// zero, so it must not bend the line.

import React from 'react';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

import { OverviewTabV2 } from '../OverviewTabV2';
import { OVERVIEW_PANEL_HELP, overviewPageHelp } from '../../../help/pageHelp';
import { DEFAULT_CONFIG } from '../../../types/config';
import type { MetricFilters, RecruiterSummary, WeeklyTrend } from '../../../types/metrics';

const DAY = 24 * 60 * 60 * 1000;
const NOW = new Date('2026-06-01T00:00:00Z');

const FILTERS: MetricFilters = {
  dateRange: { startDate: new Date(NOW.getTime() - 90 * DAY), endDate: NOW },
  useWeighted: false,
  normalizeByLoad: false,
};

// Person names on this screen go through the masking provider; these tests
// assert on the real names, so masking is a pass-through here.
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

// Rows handed to the most recently rendered chart, so the mocked Tooltip can
// drive the real tooltip body with a real row.
const mockChartRows: { current: any[] } = { current: [] };

// Recharts measures the DOM; jsdom reports zero size and renders nothing.
// Stand the chart pieces up as plain markup so the rendered series are visible.
jest.mock('recharts', () => ({
  ResponsiveContainer: ({ children }: any) => <div>{children}</div>,
  ComposedChart: ({ children, data, style }: any) => {
    mockChartRows.current = data ?? [];
    return <div data-testid="funnel-chart" data-cursor={style?.cursor}>{children}</div>;
  },
  // The dot renderer is called for every row, so a test can see which weeks it marks.
  Area: ({ dataKey, name, dot }: any) => (
    <div data-testid={`area-${dataKey}`}>
      {name}
      {typeof dot === 'function' && <svg>{mockChartRows.current.map((_: unknown, index: number) => dot({ cx: 1, cy: 1, index }))}</svg>}
    </div>
  ),
  Line: ({ dataKey, name }: any) => <div data-testid={`line-${dataKey}`}>{name}</div>,
  CartesianGrid: () => null,
  XAxis: () => null,
  YAxis: ({ scale, label }: any) => (
    <div data-testid={`yaxis-${scale ?? 'linear'}`}>{label?.value ?? ''}</div>
  ),
  Tooltip: ({ content }: any) => {
    // Only the funnel chart passes a rendered body; the productivity chart
    // uses a formatter and has nothing to stand up here.
    const react = require('react');
    if (!content || !react.isValidElement(content)) return null;
    const row = mockChartRows.current[mockChartRows.current.length - 1];
    if (!row) return null;
    return (
      <div data-testid="funnel-tooltip">
        {react.cloneElement(content, {
          active: true,
          label: row.week,
          payload: [{ payload: row }],
        })}
      </div>
    );
  },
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
  outcomes: {
    hires: 3, offersExtended: 4, offersAccepted: 3,
    offerAcceptanceRate: 0.75, timeToFillMedian: 40,
  },
  executionVolume: {
    outreachSent: null, screensCompleted: 12, submittalsToHM: 7,
    interviewLoopsScheduled: 5, followUpVelocityMedian: null,
  },
  weighted: { weightedHires: 3, weightedOffers: 4, offerMultiplier: 0.5, complexityScores: [] },
  aging: { openReqCount: 6, agingBuckets: [], stalledReqs: { count: 1, threshold: 14, reqIds: ['r1'] } },
  productivityIndex: 0.42,
  activeReqLoad: 6,
} as unknown as RecruiterSummary;

const DEFAULT_TRENDS = [trend('2026-05-03T00:00:00Z'), trend('2026-05-10T00:00:00Z')];

/** A run of weeks whose productivity index follows `values` (null = unknown). */
function weeksWithProductivity(values: (number | null)[]): WeeklyTrend[] {
  return values.map((productivityIndex, index) =>
    trend(new Date(Date.UTC(2026, 0, 4 + index * 7)).toISOString(), { productivityIndex }));
}

/** A run of weeks whose per-series counts follow `overrides` week by week. */
function weeksWithCounts(overrides: Partial<WeeklyTrend>[]): WeeklyTrend[] {
  return overrides.map((weekOverrides, index) =>
    trend(new Date(Date.UTC(2026, 0, 4 + index * 7)).toISOString(), weekOverrides));
}

// Trend and scale are per-viewer conveniences kept in localStorage; each test
// starts from the shipped defaults (trend off, linear axis).
beforeEach(() => {
  try { window.localStorage.clear(); } catch { /* ignore */ }
});

function renderOverview(weeklyTrends: WeeklyTrend[] = DEFAULT_TRENDS) {
  useDashboard.mockReturnValue({
    state: {
      dataStore: {
        requisitions: [],
        candidates: [],
        events: [],
        users: [],
        config: DEFAULT_CONFIG,
        lastImportAt: NOW,
      },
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
        dataDateRange: {
          earliestHire: null, latestHire: null, earliestOffer: null,
          latestOffer: null, allTimeHires: 5, allTimeOffers: 6,
        },
      },
    },
    updateConfig: jest.fn(),
  });
  return render(<MemoryRouter><OverviewTabV2 /></MemoryRouter>);
}

describe('Weekly Funnel Activity — the weeks it covers and how to open one', () => {
  it('names the weeks from the first week start to the last week END, once, beside the funnel title', () => {
    renderOverview();
    // Two weeks: the range runs to the second week's END, not its start.
    const { format } = require('date-fns');
    const first = format(DEFAULT_TRENDS[0].weekStart, 'MMM d');
    const lastEnd = format(DEFAULT_TRENDS[1].weekEnd, 'MMM d, yyyy');
    const lastStart = format(DEFAULT_TRENDS[1].weekStart, 'MMM d, yyyy');
    // The weighted-hires chart below shares the weeks and does not repeat them.
    expect(screen.getAllByText(new RegExp(`Weeks of ${first} – ${lastEnd}`)).length).toBe(1);
    expect(screen.queryByText(new RegExp(`${first} – ${lastStart}`))).toBeNull();
  });

  it('says in the help that a week opens its people, and shows a pointer over the chart', () => {
    renderOverview();
    // How to open a week is the page's help, not a line on the panel.
    expect(screen.queryByText(/a week to open its people/)).toBeNull();
    expect(overviewPageHelp(14).howItWorks).toMatch(/click or tap a week to open its people/);
    // The same sentence, one constant, behind the panel's "?".
    expect(overviewPageHelp(14).howItWorks).toContain(OVERVIEW_PANEL_HELP.weeklyFunnel);
    expect(screen.getByRole('button', { name: 'About Weekly funnel activity' })).toBeTruthy();
    // Recharts sets cursor:default inline on its wrapper; the chart's own
    // style prop is what wins there.
    const funnel = screen.getAllByTestId('funnel-chart')[0];
    expect(funnel.getAttribute('data-cursor')).toBe('pointer');
  });

  it('says when the first or last week reaches past the date range', () => {
    // The filter starts Mar 3; a week starting Mar 1 is counted whole.
    renderOverview([trend('2026-03-01T00:00:00Z'), trend('2026-03-08T00:00:00Z')]);
    // One legend line for the open dots; why weeks are whole is in the help.
    expect(screen.getAllByText(/^An open dot marks the first week, which reaches past the date range \(/)).toHaveLength(1);
    expect(overviewPageHelp(14).howItWorks).toMatch(/Weeks are counted whole/);
  });

  it('marks the cut-short week on the chart with an open dot, and only that week', () => {
    renderOverview([trend('2026-03-01T00:00:00Z'), trend('2026-03-08T00:00:00Z')]);
    // The funnel's own series (the weighted-hires chart below is not marked).
    const areas = Array.from(screen.getAllByTestId('funnel-chart')[0].querySelectorAll('[data-testid^="area-"]'));
    expect(areas.length).toBeGreaterThan(0);
    // Two weeks: the first (cut short) gets the dot, the second does not.
    for (const area of areas) {
      expect(area.querySelectorAll('[data-testid="cut-short-week-dot"]').length).toBe(1);
    }
  });

  it('draws no open dot when every week sits inside the range', () => {
    renderOverview();
    expect(screen.queryAllByTestId('cut-short-week-dot')).toHaveLength(0);
  });

  it('says nothing about cut weeks when every week sits inside the range', () => {
    renderOverview();
    expect(screen.queryByText(/past the date range/)).toBeNull();
  });
});

describe('Weekly Funnel Activity — withdrawal and offer decline series', () => {
  it('offers both chips, off by default', () => {
    renderOverview();

    expect(screen.getByRole('button', { name: 'Withdrawals' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Offer declines' })).toBeTruthy();

    // Default selection is unchanged: Offers + Hires only.
    expect(screen.getByTestId('area-offers')).toBeTruthy();
    expect(screen.getByTestId('area-hires')).toBeTruthy();
    expect(screen.queryByTestId('area-withdrawals')).toBeNull();
    expect(screen.queryByTestId('area-offerDeclines')).toBeNull();
  });

  it('toggles the withdrawals series on and back off', () => {
    renderOverview();
    const chip = screen.getByRole('button', { name: 'Withdrawals' });

    fireEvent.click(chip);
    expect(screen.getByTestId('area-withdrawals').textContent).toBe('Withdrawals');
    // Toggling one series must not disturb the others.
    expect(screen.getByTestId('area-offers')).toBeTruthy();
    expect(screen.queryByTestId('area-offerDeclines')).toBeNull();

    fireEvent.click(chip);
    expect(screen.queryByTestId('area-withdrawals')).toBeNull();
  });

  it('toggles the offer declines series on and back off', () => {
    renderOverview();
    const chip = screen.getByRole('button', { name: 'Offer declines' });

    fireEvent.click(chip);
    expect(screen.getByTestId('area-offerDeclines').textContent).toBe('Offer declines');
    expect(screen.queryByTestId('area-withdrawals')).toBeNull();

    fireEvent.click(chip);
    expect(screen.queryByTestId('area-offerDeclines')).toBeNull();
  });

  it('shows both loss series alongside the funnel stages', () => {
    renderOverview();

    fireEvent.click(screen.getByRole('button', { name: 'Withdrawals' }));
    fireEvent.click(screen.getByRole('button', { name: 'Offer declines' }));

    expect(screen.getByTestId('area-withdrawals')).toBeTruthy();
    expect(screen.getByTestId('area-offerDeclines')).toBeTruthy();
    expect(screen.getByTestId('area-offers')).toBeTruthy();
    expect(screen.getByTestId('area-hires')).toBeTruthy();
  });
});

describe('Productivity Trend — direction', () => {
  it('reports the slope and window for an ascending series', () => {
    renderOverview(weeksWithProductivity([0.1, 0.2, 0.3, 0.4]));

    expect(screen.getByText('Trending up: +0.100 per week over 4 weeks')).toBeTruthy();
    expect(screen.getByTestId('line-productivityFit')).toBeTruthy();
  });

  it('reports a descending series as trending down', () => {
    renderOverview(weeksWithProductivity([0.4, 0.3, 0.2, 0.1]));

    expect(screen.getByText('Trending down: −0.100 per week over 4 weeks')).toBeTruthy();
  });

  it('calls a series inside the dead band flat', () => {
    renderOverview(weeksWithProductivity([0.25, 0.25, 0.25, 0.25]));

    expect(screen.getByText('Flat over 4 weeks')).toBeTruthy();
  });

  it('leaves unknown weeks out of the fit rather than reading them as zero', () => {
    // Treating the gap as 0 would report +0.120 per week.
    renderOverview(weeksWithProductivity([0.1, null, 0.3, 0.4]));

    expect(screen.getByText('Trending up: +0.100 per week over 4 weeks')).toBeTruthy();
  });

  it('says nothing, and draws no line, when there are fewer than three points', () => {
    renderOverview(weeksWithProductivity([0.1, 0.4]));

    expect(screen.queryByText(/Trending|Flat over/)).toBeNull();
    expect(screen.queryByTestId('line-productivityFit')).toBeNull();
  });
});

describe('Weekly Funnel Activity — trend overlay', () => {
  const ASCENDING_HIRES = weeksWithCounts([
    { hires: 1, offers: 2, applicants: 100 },
    { hires: 2, offers: 2, applicants: 100 },
    { hires: 3, offers: 2, applicants: 100 },
    { hires: 4, offers: 2, applicants: 100 },
  ]);

  it('keeps Trend and axis scale together above the separate series picker', () => {
    renderOverview(ASCENDING_HIRES);

    const displayControls = screen.getByRole('group', { name: 'Funnel chart display' });
    const seriesControls = screen.getByRole('group', { name: 'Visible funnel series' });
    const trendToggle = within(displayControls).getByRole('button', { name: 'Trend' });

    expect(within(displayControls).getByRole('group', { name: 'Axis scale' })).toBeTruthy();
    expect(displayControls.classList.contains('flex-wrap')).toBe(false);
    expect(trendToggle.classList.contains('whitespace-nowrap')).toBe(true);
    expect(within(seriesControls).queryByRole('button', { name: 'Trend' })).toBeNull();
    expect(displayControls.compareDocumentPosition(seriesControls) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('ships off: no dashed line and no signal line', () => {
    renderOverview(ASCENDING_HIRES);

    const toggle = screen.getByRole('button', { name: 'Trend' });
    expect(toggle.getAttribute('aria-pressed')).toBe('false');
    expect(screen.queryByTestId('line-hiresTrend')).toBeNull();
    expect(screen.queryByText(/trending up/)).toBeNull();
  });

  it('adds one dashed line per visible series and reports each direction', () => {
    renderOverview(ASCENDING_HIRES);
    fireEvent.click(screen.getByRole('button', { name: 'Trend' }));

    // Default selection is Offers + Hires — one fit each, and nothing for the
    // series the user has not asked to see.
    expect(screen.getByTestId('line-hiresTrend')).toBeTruthy();
    expect(screen.getByTestId('line-offersTrend')).toBeTruthy();
    expect(screen.queryByTestId('line-applicantsTrend')).toBeNull();

    expect(screen.getByText('Hires trending up +1.0/wk')).toBeTruthy();
    // Flat offers sit inside the 5%-of-mean dead band, so they get no direction.
    expect(screen.getByText('Offers flat')).toBeTruthy();
  });

  it('follows the chips: turning a series on adds its fit and its signal', () => {
    renderOverview(weeksWithCounts([
      { applicants: 100 }, { applicants: 80 }, { applicants: 60 }, { applicants: 40 },
    ]));
    fireEvent.click(screen.getByRole('button', { name: 'Trend' }));
    fireEvent.click(screen.getByRole('button', { name: 'Applicants' }));

    expect(screen.getByTestId('line-applicantsTrend')).toBeTruthy();
    // Slopes of 10 or more are whole counts per week, not decimals.
    expect(screen.getByText('Applicants trending down −20/wk')).toBeTruthy();
  });

  it('draws nothing for a series with fewer than three weeks', () => {
    renderOverview(DEFAULT_TRENDS);
    fireEvent.click(screen.getByRole('button', { name: 'Trend' }));

    expect(screen.queryByTestId('line-hiresTrend')).toBeNull();
    expect(screen.queryByText(/^(Offers|Hires) (trending (up|down) [+−][\d.]+\/wk|flat)$/)).toBeNull();
  });

  it('toggles back off', () => {
    renderOverview(ASCENDING_HIRES);
    const toggle = screen.getByRole('button', { name: 'Trend' });

    fireEvent.click(toggle);
    expect(screen.getByTestId('line-hiresTrend')).toBeTruthy();
    fireEvent.click(toggle);
    expect(screen.queryByTestId('line-hiresTrend')).toBeNull();
  });
});

describe('Weekly Funnel Activity — log scale', () => {
  const WIDE_RANGE = weeksWithCounts([
    { applicants: 1000, hires: 1 },
    { applicants: 1200, hires: 0 },
    { applicants: 900, hires: 2 },
  ]);

  it('ships linear', () => {
    renderOverview(WIDE_RANGE);

    expect(screen.queryByTestId('yaxis-log')).toBeNull();
    expect(screen.getByTestId('area-hires')).toBeTruthy();
  });

  it('switches the axis to log and says how zero is drawn', () => {
    renderOverview(WIDE_RANGE);
    fireEvent.click(screen.getByRole('button', { name: 'Log' }));

    expect(screen.getByTestId('yaxis-log')).toBeTruthy();
    expect(screen.getByText('log scale (0 shown as 1)')).toBeTruthy();
    // Series switch to the clamped keys the log axis can actually draw.
    expect(screen.getByTestId('area-hiresLog')).toBeTruthy();
    expect(screen.queryByTestId('area-hires')).toBeNull();
  });

  it('plots the fit on the same clamped axis as its series', () => {
    renderOverview(WIDE_RANGE);
    fireEvent.click(screen.getByRole('button', { name: 'Log' }));
    fireEvent.click(screen.getByRole('button', { name: 'Trend' }));

    expect(screen.getByTestId('line-hiresTrendLog')).toBeTruthy();
    expect(screen.queryByTestId('line-hiresTrend')).toBeNull();
  });

  it('goes back to linear', () => {
    renderOverview(WIDE_RANGE);
    fireEvent.click(screen.getByRole('button', { name: 'Log' }));
    fireEvent.click(screen.getByRole('button', { name: 'Linear' }));

    expect(screen.queryByTestId('yaxis-log')).toBeNull();
    expect(screen.getByTestId('area-hires')).toBeTruthy();
  });
});

describe('Weekly Funnel Activity — tooltip ignores the fitted keys', () => {
  it('keeps pass-through rates on the raw weekly counts', () => {
    renderOverview(weeksWithCounts([
      { applicants: 100, hires: 1 },
      { applicants: 100, hires: 2 },
      { applicants: 100, hires: 3 },
      { applicants: 100, hires: 4 },
    ]));
    fireEvent.click(screen.getByRole('button', { name: 'Applicants' }));
    fireEvent.click(screen.getByRole('button', { name: 'Offers' }));
    fireEvent.click(screen.getByRole('button', { name: 'Trend' }));

    const tooltip = within(screen.getByTestId('funnel-tooltip'));
    // Applicants → Hires on the last week: 4 / 100. A fitted key leaking into
    // the step list would insert an extra row and change this number.
    expect(tooltip.getByText('Applicants → Hires')).toBeTruthy();
    expect(tooltip.getByText('4.0%')).toBeTruthy();
    expect(tooltip.queryByText(/trend/i)).toBeNull();
  });
});
