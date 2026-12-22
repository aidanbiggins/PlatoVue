/**
 * Mobile density — Command Center, Overview, Recruiter, Ask at 390×844.
 *
 * The complaint these lock down: "It's really hard to get from screen to
 * screen on mobile… too much information density." Each screen must lead with
 * one KPI grid two tiles wide, keep exactly one panel open, fold the rest
 * behind a header that still reports a number while closed, and put nothing on
 * the page that is wider than the phone.
 *
 * jsdom has no layout, so width is asserted as a class contract: no
 * `w-[Npx]`/`min-w-[Npx]` over 360 without a breakpoint prefix, and no inline
 * `minWidth` over 360 outside a horizontal scroller.
 */

import React from 'react';
import { MemoryRouter } from 'react-router-dom';
import { act, fireEvent, render, screen, within, waitFor } from '@testing-library/react';

import { OverviewTabV2 } from '../OverviewTabV2';
import { RecruiterDetailTabV2 } from '../RecruiterDetailTabV2';
import { AssistantCanvas } from '../assistant/AssistantCanvas';
import { HealthKPIsSection } from '../HealthKPIsSection';
import { OffersOutPanelV2 } from '../offers-out/OffersOutPanelV2';
import { ActionsPanelSection } from '../ActionsPanelSection';
import { MobileSection } from '../MobileSection';
import { DEFAULT_CONFIG } from '../../../types/config';
import type { MetricFilters, RecruiterSummary, WeeklyTrend } from '../../../types/metrics';
import type { ActionItem } from '../../../types/actionTypes';
import type { KPIMetric } from '../types';

// ── Shared mocks ──────────────────────────────────────────────────────

jest.mock('../../../contexts/DataMaskingContext', () => ({
  useMask: () => ({ mask: (value: string) => value, isMasked: false }),
  useDataMasking: () => ({ isMasked: false, toggleMasking: () => {}, mask: (value: string) => value }),
}));

let mockAssistant: Record<string, any>;
jest.mock('../../../hooks/useSoWhat', () => ({
  useSoWhatRegister: () => {},
  useAssistantRegister: () => {},
  useAssistant: () => mockAssistant,
}));

jest.mock('../../../hooks/useMetricConfidence', () => ({
  useMetricConfidence: () => new Map(),
  useMetricConfidenceCaveats: () => new Map(),
}));

jest.mock('../AnimatedEntry', () => ({
  AnimatedEntry: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  AnimatedCardRow: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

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

// Recharts measures the DOM; jsdom reports zero size and renders nothing.
jest.mock('recharts', () => ({
  ResponsiveContainer: ({ children, height }: any) => (
    <div data-testid="chart-container" data-height={String(height)}>{children}</div>
  ),
  ComposedChart: ({ children }: any) => <div>{children}</div>,
  BarChart: ({ children }: any) => <div>{children}</div>,
  LineChart: ({ children }: any) => <div>{children}</div>,
  Area: ({ dataKey }: any) => <div data-testid={`area-${dataKey}`} />,
  Line: ({ dataKey }: any) => <div data-testid={`line-${dataKey}`} />,
  Bar: ({ dataKey, children }: any) => <div data-testid={`bar-${dataKey}`}>{children}</div>,
  Cell: () => null,
  CartesianGrid: () => null,
  XAxis: () => null,
  YAxis: () => null,
  Tooltip: () => null,
  Legend: () => null,
}));

// CRA sets `resetMocks: true`, which clears every implementation before each
// test — so the factories are bare and the behaviour is re-established below.
jest.mock('../../../services', () => ({
  exportRecruiterSummaryCSV: jest.fn(),
  exportReqListCSV: jest.fn(),
  calculatePipelineHealth: jest.fn(),
  generateHistoricalBenchmarks: jest.fn(),
}));

jest.mock('../../../hooks/useDashboardContext', () => ({ useDashboard: jest.fn() }));

const { useDashboard } = require('../../../hooks/useDashboardContext');
const services = require('../../../services');

// ── Viewport ──────────────────────────────────────────────────────────

const PHONE_WIDTH = 390;
/** Widest an element may be on a 360px viewport, the narrow phone we support. */
const PHONE_LIMIT = 360;
const ORIGINAL_WIDTH = window.innerWidth;

function setViewport(width: number) {
  (window as any).innerWidth = width;
}

beforeEach(() => {
  setViewport(PHONE_WIDTH);
  try { window.localStorage.clear(); } catch { /* ignore */ }
  services.calculatePipelineHealth.mockReturnValue(null);
  services.generateHistoricalBenchmarks.mockReturnValue(null);
});

afterEach(() => setViewport(ORIGINAL_WIDTH));

const BREAKPOINT_PREFIX = /^(sm|md|lg|xl|2xl):/;

/**
 * Nothing in the rendered tree may be pinned wider than the phone unless a
 * breakpoint prefix scopes it to a larger screen, or it lives inside a
 * horizontal scroller that owns the overflow.
 */
function assertNothingWiderThanPhone(container: HTMLElement) {
  const offenders: string[] = [];

  container.querySelectorAll<HTMLElement>('*').forEach((el) => {
    const classes = (el.getAttribute('class') || '').split(/\s+/).filter(Boolean);
    for (const token of classes) {
      if (BREAKPOINT_PREFIX.test(token)) continue;
      const match = /^(min-w|w)-\[(\d+)px\]$/.exec(token);
      if (match && Number(match[2]) > PHONE_LIMIT) {
        offenders.push(`${token} on <${el.tagName.toLowerCase()}>`);
      }
    }

    // Inline minWidth is how the tables pin their column sum; it is only
    // legal when an ancestor scrolls sideways.
    const inlineMin = el.style.minWidth;
    const px = /^(\d+)px$/.exec(inlineMin || '');
    if (px && Number(px[1]) > PHONE_LIMIT && !el.closest('.overflow-x-auto')) {
      offenders.push(`style.minWidth ${inlineMin} on <${el.tagName.toLowerCase()}> with no scroller`);
    }
  });

  expect(offenders).toEqual([]);
}

/** The KPI grid a phone gets: two columns, most of the tiles behind a toggle. */
function assertTwoColumnKpiGrid(container: HTMLElement) {
  const grids = Array.from(container.querySelectorAll<HTMLElement>('.grid-cols-2'));
  expect(grids.length).toBeGreaterThan(0);
  // MobileKpiGrid never emits a bare grid-cols-N above 2 below `md`.
  grids.forEach((grid) => {
    const classes = grid.getAttribute('class') || '';
    expect(classes).not.toMatch(/(?:^|\s)grid-cols-[3-9]/);
  });
}

/** A folded section: a 44px header, closed, whose summary still says something. */
function collapsedSection(name: RegExp): HTMLElement {
  const header = screen.getByRole('button', { name });
  expect(header.getAttribute('aria-expanded')).toBe('false');
  expect(header.className).toContain('min-h-[44px]');
  return header;
}

// ── Fixtures ──────────────────────────────────────────────────────────

const DAY = 24 * 60 * 60 * 1000;
const NOW = new Date('2026-06-01T00:00:00Z');

const FILTERS: MetricFilters = {
  dateRange: { startDate: new Date(NOW.getTime() - 90 * DAY), endDate: NOW },
  useWeighted: false,
  normalizeByLoad: false,
};

function trend(weekStart: string): WeeklyTrend {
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
  } as WeeklyTrend;
}

const SUMMARY = {
  recruiterId: 'rec-1',
  recruiterName: 'Ada Lovelace',
  team: 'EMEA',
  outcomes: {
    hires: 3, offersExtended: 4, offersAccepted: 3,
    offerAcceptanceRate: 0.75, timeToFillMedian: 40,
  },
  executionVolume: {
    outreachSent: null, screensCompleted: 12, submittalsToHM: 7,
    interviewLoopsScheduled: 5, followUpVelocityMedian: null,
  },
  funnelConversion: {
    screenToHmScreen: { rate: null, numerator: 0, denominator: 0 },
    hmScreenToOnsite: { rate: null, numerator: 0, denominator: 0 },
    onsiteToOffer: { rate: null, numerator: 0, denominator: 0 },
    offerToHired: { rate: null, numerator: 0, denominator: 0 },
  },
  weighted: { weightedHires: 3, weightedOffers: 4, offerMultiplier: 0.5, complexityScores: [] },
  aging: { openReqCount: 6, agingBuckets: [], stalledReqs: { count: 1, threshold: 14, reqIds: ['r1'] } },
  timeAttribution: {
    recruiterControlledTime: { leadToFirstAction: null, screenToSubmittal: null },
    hmControlledTime: { feedbackLatency: null, decisionLatency: null },
    opsControlledTime: { offerApprovalLatency: null, available: false },
  },
  productivityIndex: 0.42,
  activeReqLoad: 6,
} as unknown as RecruiterSummary;


function kpi(id: string, label: string): KPIMetric {
  return { id, label, value: 12, subtitle: 'In selected period', status: 'good' } as KPIMetric;
}

function action(id: string): ActionItem {
  return {
    action_id: id,
    owner_type: 'HIRING_MANAGER',
    owner_id: 'hm_1',
    owner_name: 'HM One',
    req_id: 'R1',
    req_title: 'Process Engineer',
    action_type: 'CHASE_FEEDBACK',
    title: `Chase interview feedback ${id}`,
    priority: 'P0',
    due_in_days: -2,
    due_date: new Date('2026-09-01'),
    evidence: { kpi_key: 'hm_latency', explain_provider_key: 'hm_friction', short_reason: '2d overdue' },
    recommended_steps: [],
    created_at: new Date('2026-09-01'),
    status: 'OPEN',
  } as unknown as ActionItem;
}

// ══════════════════════════════════════════════════════════════════════
// Command Center
// ══════════════════════════════════════════════════════════════════════

describe('Command Center on a phone', () => {
  it('lays the five health KPIs two-up and folds the fifth behind a toggle', () => {
    const metrics = ['ttf', 'offers', 'accept-rate', 'stalled', 'pipeline']
      .map((id) => kpi(id, id));
    const { container } = render(
      <HealthKPIsSection kpiMetrics={metrics} onKpiClick={jest.fn()} onViewDetails={jest.fn()} />
    );

    assertTwoColumnKpiGrid(container);
    const toggle = screen.getByRole('button', { name: /show all 5 metrics/i });
    expect(toggle.className).toContain('min-h-[44px]');
    assertNothingWiderThanPhone(container);
  });

  it('lays the offers-out tiles two-up, not one per row', () => {
    const { container } = render(
      <OffersOutPanelV2
        offers={{ pending: [], rows: [], odds: new Map(), open: jest.fn(), preparing: [], openPreparing: jest.fn() }}
        expectedHires={2.5}
        evidence={{ pending: 4, scored: 4, specific: 4, general: 0, unestimated: 0, overallSampleSize: 40 }}
        onEvidenceClick={jest.fn()}
        onViewOffers={jest.fn()}
      />
    );

    assertTwoColumnKpiGrid(container);
    // Exactly four tiles: nothing is hidden, so no toggle.
    expect(screen.queryByRole('button', { name: /show all/i })).toBeNull();
    assertNothingWiderThanPhone(container);
  });

  it('drops the actions panel inner scroller and offers a way to the full list', () => {
    const actions = ['a1', 'a2', 'a3', 'a4', 'a5'].map(action);
    const onViewAll = jest.fn();
    const { container } = render(
      <ActionsPanelSection
        openActions={actions}
        actionCount={9}
        onViewAll={onViewAll}
        onMarkDone={jest.fn()}
        onSelectAction={jest.fn()}
      />
    );

    // A 400px scroll box inside a scrolling page steals the page scroll, and
    // five rows never needed one at any width.
    expect(container.innerHTML).not.toContain('max-h-[400px]');
    expect(screen.getByRole('button', { name: /view all 9 actions/i })).toBeTruthy();
    assertNothingWiderThanPhone(container);
  });

  it('folds a secondary panel behind a 44px header that still reports a number', () => {
    render(
      <MobileSection id="cc-actions" title="Actions" summary="9 open">
        <p>panel body</p>
      </MobileSection>
    );

    const header = collapsedSection(/Actions/);
    expect(within(header).getByText('9 open')).toBeTruthy();
    // `lazy` keeps the body unmounted until the reader opens it.
    expect(screen.queryByText('panel body')).toBeNull();
  });

  it('leaves the desktop layout alone — no header, no fold', () => {
    setViewport(1280);
    render(
      <MobileSection id="cc-actions" title="Actions" summary="9 open">
        <p>panel body</p>
      </MobileSection>
    );

    expect(screen.queryByRole('button', { name: /Actions/ })).toBeNull();
    expect(screen.getByText('panel body')).toBeTruthy();
  });
});

// ══════════════════════════════════════════════════════════════════════
// Diagnose ▸ Overview
// ══════════════════════════════════════════════════════════════════════

function renderOverview() {
  useDashboard.mockReturnValue({
    state: {
      dataStore: {
        requisitions: [], candidates: [], events: [], users: [],
        config: DEFAULT_CONFIG, lastImportAt: NOW,
      },
      filters: FILTERS,
      hmFriction: [],
      weeklyTrends: [trend('2026-05-03T00:00:00Z'), trend('2026-05-10T00:00:00Z')],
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

describe('Overview on a phone', () => {
  it('shows four of the seven KPIs, two-up, with the rest behind a toggle', () => {
    const { container } = renderOverview();

    assertTwoColumnKpiGrid(container);
    expect(screen.getByRole('button', { name: /show all 7 metrics/i })).toBeTruthy();
    // The four the screen leads with are on the face…
    expect(screen.getByText('Median time to fill (TTF)')).toBeTruthy();
    // …and the trailing three are not rendered until the reader asks.
    expect(screen.queryByText('Weighted hires')).toBeNull();
    expect(screen.queryByText('Stalled reqs')).toBeNull();
  });

  it('folds the two trend panels, each with a one-line summary', () => {
    renderOverview();

    collapsedSection(/Weighted hires per open req, by week/i);
    const funnel = collapsedSection(/Weekly funnel activity/i);
    expect(within(funnel).getByText('2 of 9 series')).toBeTruthy();

    // Lazy: the folded charts never mount on a phone.
    expect(screen.queryByTestId('area-offers')).toBeNull();
  });

  it('renders the leaderboard as cards, not a 1390px table', () => {
    const { container } = renderOverview();

    expect(container.querySelector('table')).toBeNull();
    const cards = container.querySelectorAll('li');
    expect(cards.length).toBeGreaterThan(0);
    expect(within(cards[0] as HTMLElement).getByText('Ada Lovelace')).toBeTruthy();
    // The four numbers a leaderboard is read for are on the card face.
    expect(within(cards[0] as HTMLElement).getByText('Hires')).toBeTruthy();
    expect(within(cards[0] as HTMLElement).getByText('Offer accept rate')).toBeTruthy();
    expect(within(cards[0] as HTMLElement).getByRole('button', { name: /all metrics/i })).toBeTruthy();
  });

  it('keeps every element inside the phone', () => {
    const { container } = renderOverview();
    assertNothingWiderThanPhone(container);
  });

  it('keeps the columns table on a laptop, as wide as the columns it shows', () => {
    setViewport(1280);
    const { container } = renderOverview();

    const table = container.querySelector('table');
    expect(table).not.toBeNull();
    // Outreach, Screens and HM screens are unknown for everyone here, so they
    // are not drawn: 1384px of columns less their 280px.
    expect((table as HTMLTableElement).style.minWidth).toBe('1104px');
  });
});

// ══════════════════════════════════════════════════════════════════════
// Diagnose ▸ Recruiter
// ══════════════════════════════════════════════════════════════════════

function renderRecruiter() {
  useDashboard.mockReturnValue({
    state: {
      dataStore: {
        requisitions: [], candidates: [], events: [], users: [],
        config: DEFAULT_CONFIG, lastImportAt: NOW,
      },
      // One recruiter picked, so the screen renders that recruiter's detail
      // rather than the "no recruiters match" state.
      filters: { ...FILTERS, recruiterIds: ['rec-1'] },
      overview: { recruiterSummaries: [SUMMARY] },
      selectedRecruiterId: null,
    },
  });
  return render(<MemoryRouter><RecruiterDetailTabV2 /></MemoryRouter>);
}

describe('Recruiter detail on a phone', () => {
  it('shows four of the eight KPIs, two-up, with the rest behind a toggle', async () => {
    const { container } = renderRecruiter();

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /show all 8 metrics/i })).toBeTruthy();
    });
    assertTwoColumnKpiGrid(container);
    expect(screen.queryByText('Open reqs')).toBeNull();
    expect(screen.queryByText('Stalled')).toBeNull();
  });

  it('keeps Weekly Activity Volume open and folds the other three chart panels', async () => {
    renderRecruiter();

    await waitFor(() => {
      expect(screen.getByText('Weekly activity volume')).toBeTruthy();
    });
    collapsedSection(/Weighted hires per open req, by week/i);
    collapsedSection(/Funnel and req aging/i);
    collapsedSection(/Where time is going/i);
  });

  it('keeps every element inside the phone', async () => {
    const { container } = renderRecruiter();
    await waitFor(() => {
      expect(screen.getByText('Weekly activity volume')).toBeTruthy();
    });
    assertNothingWiderThanPhone(container);
  });
});

// ══════════════════════════════════════════════════════════════════════
// Ask PlatoVue
// ══════════════════════════════════════════════════════════════════════

const ASK_PACK = {
  meta: {
    sample_sizes: { total_reqs: 12, total_candidates: 340 },
    data_window: { days: 90 },
    data_health_score: 82,
  },
} as any;

/** A question on the thread; `pending` is the moment it was just asked. */
function askedTurn(status: 'pending' | 'error') {
  return {
    id: 'turn-1',
    mode: 'question',
    lane: 'quick',
    question: 'How many offers are out?',
    answer: null,
    status,
    error: status === 'error' ? 'The assistant could not finish this answer.' : undefined,
    scope_id: 'workspace',
    asked_at: '2026-09-13T10:00:00.000Z',
  };
}

function renderAsk(overrides: Record<string, any> = {}) {
  mockAssistant = {
    thread: [],
    pending: false,
    pageLabel: null,
    scope: { kind: 'workspace' },
    ask: jest.fn(),
    regenerate: jest.fn(),
    clearThread: jest.fn(),
    setWorkspacePack: jest.fn(),
    evidenceFor: () => ({ forValue: () => ({ kind: 'none', reason: 'test' }), forRow: () => ({ kind: 'none', reason: 'test' }) }),
    hasKey: true,
    ...overrides,
  };
  return render(<AssistantCanvas pack={ASK_PACK} />);
}

describe('Ask PlatoVue on a phone', () => {
  // The phone canvas is a chat screen: the empty thread is the starters,
  // above the fold, and the composer is docked on the tab bar from the start.
  it('leads an empty thread with one starter from each group, the rest one tap away', () => {
    renderAsk();

    const thread = screen.getByText('Start with one of these, or ask your own below.').parentElement as HTMLElement;
    const starters = within(thread).getAllByRole('button').filter((button) => button.hasAttribute('data-starter'));
    expect(starters.map((button) => button.textContent)).toEqual([
      "What needs attention this week?",
      'What actions should I take today?',
      'What is our median time to fill?',
      'Which reqs are stalled?',
      'How is my pipeline velocity?',
      'How is recruiter capacity looking?',
    ]);
    // No rail to scroll past on the way: it waits for a conversation.
    expect(screen.queryByRole('button', { name: 'Start here' })).toBeNull();

    const more = within(thread).getByRole('button', { name: 'More questions' });
    expect(screen.queryByRole('button', { name: 'What are my top risks?' })).toBeNull();
    fireEvent.click(more);
    expect(screen.getByRole('button', { name: 'What are my top risks?' })).toBeTruthy();

    fireEvent.click(starters[3]);
    expect(mockAssistant.ask).toHaveBeenCalledWith('Which reqs are stalled?', 'quick');
  });

  it('docks the composer on the tab bar before there is a thread, one row tall', () => {
    renderAsk();
    const composer = screen.getByLabelText('Ask a question') as HTMLTextAreaElement;
    const dock = composer.closest('.fixed') as HTMLElement;
    expect(dock).not.toBeNull();
    expect(dock.className).toContain('bottom-[calc(57px');
    expect(composer.rows).toBe(1);
    // Dig deeper and send sit beside the question, not on a second row.
    expect(screen.getByRole('button', { name: /Dig deeper/ }).getAttribute('aria-pressed')).toBe('false');
    expect(within(dock).getByRole('button', { name: 'Send question' })).toBeTruthy();
  });

  it('lifts the composer over the tab bar while it has focus', () => {
    renderAsk({ thread: [askedTurn('error')] });
    const composer = screen.getByLabelText('Ask a question');
    const dock = composer.closest('.fixed') as HTMLElement;
    const restingZ = Number(dock.style.zIndex);

    fireEvent.focus(composer);
    expect(Number(dock.style.zIndex)).toBeGreaterThan(restingZ);
    expect(dock.style.bottom).toBe('0px');

    fireEvent.blur(composer);
    expect(Number(dock.style.zIndex)).toBe(restingZ);
    expect(dock.style.bottom).toBe('');
    expect(dock.className).toContain('bottom-[calc(57px');
  });

  describe('while the reader scrolls down an answer', () => {
    // The page is 3000px tall and the viewport 660px: plenty of room to read.
    const originalHeight = window.innerHeight;
    const scrollTo = (top: number) => {
      Object.defineProperty(window, 'scrollY', { configurable: true, writable: true, value: top });
      act(() => { window.dispatchEvent(new Event('scroll')); });
    };
    beforeEach(() => {
      Object.defineProperty(window, 'scrollY', { configurable: true, writable: true, value: 0 });
      Object.defineProperty(document.documentElement, 'scrollHeight', { configurable: true, value: 3000 });
      (window as any).innerHeight = 660;
    });
    afterEach(() => {
      Object.defineProperty(window, 'scrollY', { configurable: true, writable: true, value: 0 });
      delete (document.documentElement as any).scrollHeight;
      (window as any).innerHeight = originalHeight;
    });

    it('slides the composer behind the tab bar, and brings it back on the way up', () => {
      renderAsk({ thread: [askedTurn('error')] });
      const dock = (screen.getByLabelText('Ask a question').closest('.fixed') as HTMLElement);

      scrollTo(600);
      expect(dock.className).toContain('translate-y-full');
      expect(dock.className).toContain('pointer-events-none');
      // Out of reach while it is away: not focusable, not read out.
      expect(dock.hasAttribute('inert')).toBe(true);

      scrollTo(500);
      expect(dock.className).not.toContain('translate-y-full');
      expect(dock.hasAttribute('inert')).toBe(false);
    });

    it('is back at the end of the thread, where the next question starts', () => {
      renderAsk({ thread: [askedTurn('error')] });
      const dock = (screen.getByLabelText('Ask a question').closest('.fixed') as HTMLElement);
      scrollTo(600);
      expect(dock.className).toContain('translate-y-full');
      scrollTo(3000 - 660);
      expect(dock.className).not.toContain('translate-y-full');
    });

    it('stays put on an empty thread, where the starters and the composer are the screen', () => {
      renderAsk();
      const dock = (screen.getByLabelText('Ask a question').closest('.fixed') as HTMLElement);
      scrollTo(600);
      expect(dock.className).not.toContain('translate-y-full');
    });

    it('does not read the page\'s own scroll to a new turn as the reader moving on', () => {
      const original = Element.prototype.scrollIntoView;
      Element.prototype.scrollIntoView = jest.fn();
      try {
        const { rerender } = renderAsk({ thread: [askedTurn('error')] });
        mockAssistant = { ...mockAssistant, pending: true, thread: [askedTurn('error'), { ...askedTurn('pending'), id: 'next' }] };
        rerender(<AssistantCanvas pack={ASK_PACK} />);
        scrollTo(900);
        const dock = (screen.getByLabelText('Ask a question').closest('.fixed') as HTMLElement);
        expect(dock.className).not.toContain('translate-y-full');
      } finally {
        Element.prototype.scrollIntoView = original;
      }
    });
  });

  it('writes a newline on a touch keyboard\'s return, and sends from the button', () => {
    const original = window.matchMedia;
    (window as any).matchMedia = (query: string) => ({
      matches: query.includes('pointer: coarse'),
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    });
    try {
      renderAsk();
      const composer = screen.getByLabelText('Ask a question');
      fireEvent.change(composer, { target: { value: 'Which reqs are stalled?' } });
      fireEvent.keyDown(composer, { key: 'Enter' });
      expect(mockAssistant.ask).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole('button', { name: 'Send question' }));
      expect(mockAssistant.ask).toHaveBeenCalledWith('Which reqs are stalled?', 'quick');
    } finally {
      (window as any).matchMedia = original;
    }
  });

  it('keeps "More questions" folded under a thread, and one tap opens every starter', () => {
    renderAsk({ thread: [askedTurn('error')] });

    const more = screen.getByRole('button', { name: 'More questions' });
    expect(more.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByRole('button', { name: "What needs attention this week?" })).toBeNull();

    fireEvent.click(more);
    expect(more.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByRole('button', { name: "What needs attention this week?" })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'What are my top risks?' })).toBeTruthy();
  });

  it('keeps "More questions" folded under a conversation carried in from a page', () => {
    renderAsk({
      carried: {
        label: 'Command Center',
        turns: [{
          ...askedTurn('error'),
          status: 'done',
          error: undefined,
          answer: {
            headline: 'Two reqs are stalled',
            blocks: [{ type: 'markdown', text: 'Two reqs have had no activity this month.' }],
            citations: [],
            suggested_questions: [],
            usage: null,
            used_fallback: true,
            dropped: [],
            generated_at: '2026-09-13T10:00:00.000Z',
          },
        }],
      },
      clearCarried: jest.fn(),
    });

    expect(screen.getByText('Continuing from Command Center')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'More questions' }).getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByRole('button', { name: "What needs attention this week?" })).toBeNull();
  });

  it('moves focus to "More questions" when a starter starts the thread', () => {
    const { rerender } = renderAsk();
    const starter = screen.getByRole('button', { name: "What needs attention this week?" });

    starter.focus();
    fireEvent.click(starter);
    expect(mockAssistant.ask).toHaveBeenCalledWith("What needs attention this week?", 'quick');

    // The provider answers the click with a pending turn.
    mockAssistant = { ...mockAssistant, thread: [askedTurn('pending')], pending: true };
    rerender(<AssistantCanvas pack={ASK_PACK} />);

    const more = screen.getByRole('button', { name: 'More questions' });
    expect(more.getAttribute('aria-expanded')).toBe('false');
    // The starter that was pressed is gone; focus did not fall to the page.
    expect(document.activeElement).toBe(more);
  });

  it('shows the starters again when the thread is cleared', () => {
    const { rerender } = renderAsk({ thread: [askedTurn('error')] });
    expect(screen.queryByRole('button', { name: "What needs attention this week?" })).toBeNull();

    mockAssistant = { ...mockAssistant, thread: [] };
    rerender(<AssistantCanvas pack={ASK_PACK} />);
    expect(screen.getByRole('button', { name: "What needs attention this week?" })).toBeTruthy();
  });

  it('keeps the composer at 16px so iOS does not zoom the page on focus', () => {
    renderAsk();

    const composer = screen.getByLabelText('Ask a question');
    expect(composer.className).toContain('text-base');
    expect(composer.className).toContain('md:text-sm');
  });

  it('measures its height against the small viewport, not 100vh', () => {
    const { container } = renderAsk();
    expect(container.innerHTML).toContain('100dvh');
    expect(container.innerHTML).not.toContain('100vh');
  });

  it('keeps every element inside the phone', () => {
    const { container } = renderAsk();
    assertNothingWiderThanPhone(container);
  });
});
