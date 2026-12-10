/**
 * Diagnose group (HM Friction, Hiring Managers, Quality, Offers, Source Mix,
 * Data Health, Bottlenecks, Velocity) on a 390px phone.
 *
 * Three contracts, one per complaint the mobile audit raised:
 *
 *   1. KPI rows lay out two-up, never one card per screen.
 *   2. Secondary panels arrive folded, and their folded header still says
 *      something ("14 HMs", "82 reqs") so the reader can decide without
 *      opening them.
 *   3. Nothing forces the page sideways: jsdom has no layout, so this asserts
 *      the class/style contract instead — a fixed width over 360px is only
 *      allowed inside its own horizontal scroller, or behind `md:`.
 *
 * jsdom reports `window.innerWidth`, which is what `useIsMobile` reads, so
 * setting it to 390 before rendering puts every component on the phone path.
 */

import React from 'react';
import { render, screen } from '@testing-library/react';
import * as fs from 'fs';
import * as path from 'path';

import { HMFrictionTabV2 } from '../HMFrictionTabV2';
import { HMOverviewV2 } from '../HMOverviewV2';
import { HMActionQueueV2 } from '../HMActionQueueV2';
import { DataHealthTabV2 } from '../DataHealthTabV2';
import { DEFAULT_CONFIG } from '../../../types/config';
import { CandidateDisposition, RequisitionStatus, UserRole } from '../../../types';
import { HMActionType } from '../../../types/hmTypes';
import type { HMRollup, HMPendingAction } from '../../../types/hmTypes';
import type { MetricFilters } from '../../../types/metrics';

const PHONE_WIDTH = 390;
/** The audit's floor: below this a fixed width is small enough for any phone. */
const MAX_FIXED_WIDTH = 360;

jest.mock('../../../contexts/DataMaskingContext', () => ({
  useMask: () => ({ mask: (value: string) => value, isMasked: false }),
  useDataMasking: () => ({ isMasked: false, toggleMasking: () => {}, mask: (value: string) => value }),
}));

jest.mock('../../../hooks/useSoWhat', () => ({ useSoWhatRegister: () => {} }));

jest.mock('../AnimatedEntry', () => ({
  AnimatedEntry: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  AnimatedCardRow: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

jest.mock('../../../services', () => ({ exportHMFrictionCSV: jest.fn() }));

jest.mock('../../../hooks/useDashboardContext', () => ({ useDashboard: jest.fn() }));

const { useDashboard } = require('../../../hooks/useDashboardContext');

class MockIntersectionObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}
Object.defineProperty(window, 'IntersectionObserver', { writable: true, value: MockIntersectionObserver });
Object.defineProperty(global, 'IntersectionObserver', { writable: true, value: MockIntersectionObserver });

function setViewport(width: number) {
  Object.defineProperty(window, 'innerWidth', { writable: true, configurable: true, value: width });
}

beforeEach(() => {
  setViewport(PHONE_WIDTH);
});

afterAll(() => {
  setViewport(1024);
});

// ── Assertions ─────────────────────────────────────────────────────────────

/** The KPI row lays out two-up below `md`. */
function expectTwoColumnKpis(container: HTMLElement) {
  const grid = container.querySelector('.grid.grid-cols-2');
  expect(grid).not.toBeNull();
}

/**
 * A folded section: its header is a real 44px control and it still informs.
 * A fold with a "?" on its title row (headerExtra) makes the row 44px and the
 * toggle's tap area (its ::after) covers the whole row.
 */
function expectCollapsedWithSummary(title: string, summaryFragment: string) {
  // The fold's toggle starts with its title; the panel's "?" is "About <title>".
  const header = screen.getByRole('button', { name: new RegExp(`^${title}`, 'i') });
  expect(header.getAttribute('aria-expanded')).toBe('false');
  const rowTarget = header.className.includes('after:inset-0') && (header.parentElement?.className ?? '').includes('min-h-[44px]');
  expect(header.className.includes('min-h-[44px]') || rowTarget).toBe(true);
  expect(header.textContent || '').toContain(summaryFragment);
}

/**
 * Nothing in the tree is pinned wider than a phone unless it owns a
 * horizontal scroller. `min-w-[…]` / `w-[…]` classes and the inline
 * `min-width` DataTableV2 sets are both checked.
 */
function expectNoHorizontalOverflow(container: HTMLElement) {
  const offenders: string[] = [];
  const scrolls = (el: Element) =>
    /overflow-x-auto|overflow-x-scroll|overflow-auto|overflow-scroll/.test(el.className.toString());

  for (const el of Array.from(container.querySelectorAll<HTMLElement>('*'))) {
    const widths: number[] = [];

    const classes = el.className.toString();
    // `md:w-[900px]` is a desktop rule and never applies at 390px.
    for (const match of Array.from(classes.matchAll(/(?:^|\s)(?:min-)?w-\[(\d+)px\]/g))) {
      widths.push(Number(match[1]));
    }
    const inlineMin = el.style.minWidth;
    if (inlineMin && inlineMin.endsWith('px')) widths.push(Number(inlineMin.replace('px', '')));

    const tooWide = widths.filter((w) => w > MAX_FIXED_WIDTH);
    if (tooWide.length === 0) continue;

    // Allowed when the element or an ancestor inside this tree scrolls sideways.
    let node: Element | null = el;
    let contained = false;
    while (node && node !== container) {
      if (scrolls(node)) { contained = true; break; }
      node = node.parentElement;
    }
    if (!contained) {
      offenders.push(`${el.tagName.toLowerCase()} ${tooWide.join(',')}px — ${classes.slice(0, 80)}`);
    }
  }

  expect(offenders).toEqual([]);
}

// ── Fixtures ───────────────────────────────────────────────────────────────

const DAY = 24 * 60 * 60 * 1000;
const NOW = new Date('2026-06-01T00:00:00Z');

const FILTERS: MetricFilters = {
  dateRange: { startDate: new Date(NOW.getTime() - 90 * DAY), endDate: NOW },
  useWeighted: false,
  normalizeByLoad: false,
};

function friction(id: string, name: string) {
  return {
    hmId: id,
    hmName: name,
    reqsInRange: 4,
    loopCount: 12,
    hmWeight: 1.1,
    feedbackLatencyMedian: 40,
    feedbackSampleSize: 8,
    decisionLatencyMedian: 90,
    decisionSampleSize: 6,
    offerAcceptanceRate: 0.7,
    missingFeedback: { count: 2, ofInterviews: 12, medianDaysOverdue: 3 },
    openDecisions: { count: 1, medianWaitDays: 5, maxWaitDays: 9 },
    composition: {
      totalLatencyHours: 130,
      activeTimeHours: 200,
      timeTaxPercent: 35,
      feedbackLatencyHours: 40,
      decisionLatencyHours: 90,
      stageBreakdown: {
        sourcingHours: 20, screeningHours: 30, hmReviewHours: 25,
        interviewHours: 35, feedbackHours: 40, decisionHours: 90,
      },
    },
  };
}

function hmRollup(id: string, name: string): HMRollup {
  return {
    hmUserId: id,
    hmName: name,
    team: 'Engineering',
    totalOpenReqs: 5,
    totalActiveCandidates: 40,
    pendingActionsCount: 3,
    feedbackDueCount: 2,
    reviewDueCount: 1,
    decisionDueCount: 0,
    reqsWithRiskFlags: 1,
    latencyMetrics: {
      feedbackLatency: { median: 2.5, p90: 6, sampleSize: 8 },
      reviewLatency: { median: 1.5, p90: 4, sampleSize: 8 },
      decisionLatency: { median: 3, p90: 7, sampleSize: 8 },
    },
  } as unknown as HMRollup;
}

function pendingAction(i: number): HMPendingAction {
  return {
    actionType: HMActionType.FEEDBACK_DUE,
    hmUserId: 'hm_1',
    hmName: 'HM One',
    reqId: `REQ-${i}`,
    reqNumber: `JR${i}`,
    reqTitle: `Role ${i}`,
    candidateId: `cand-${i}`,
    candidateName: `Candidate ${i}`,
    daysWaiting: 6,
    daysOverdue: 2,
    triggerDate: new Date(NOW.getTime() - 6 * DAY),
    suggestedAction: 'Submit the scorecard',
  } as unknown as HMPendingAction;
}

function makeReq(overrides: Record<string, unknown> = {}) {
  return {
    req_id: 'REQ-1',
    req_number: 'JR100',
    req_title: 'Help Desk Analyst I',
    recruiter_id: 'rec-1',
    hiring_manager_id: 'hm-1',
    status: RequisitionStatus.Open,
    function: 'Support',
    job_family: 'Customer Support',
    level: 'IC2',
    location_region: 'NA',
    opened_at: new Date('2026-01-10T00:00:00.000Z'),
    closed_at: null,
    ...overrides,
  };
}

function makeCandidate(overrides: Record<string, unknown> = {}) {
  return {
    candidate_id: 'cand-1',
    req_id: 'REQ-1',
    name: 'Jane Doe',
    current_stage: 'Screen',
    current_stage_entered_at: new Date('2026-02-15T00:00:00.000Z'),
    applied_at: new Date('2026-02-01T00:00:00.000Z'),
    hired_at: null,
    offer_extended_at: null,
    offer_accepted_at: null,
    first_contacted_at: null,
    source: 'Referral',
    disposition: CandidateDisposition.Active,
    ...overrides,
  };
}

function makeUser(overrides: Record<string, unknown> = {}) {
  return {
    user_id: 'rec-1',
    name: 'Recruiter Alpha',
    role: UserRole.Recruiter,
    team: null,
    manager_user_id: null,
    email: null,
    ...overrides,
  };
}

// ── HM Friction ────────────────────────────────────────────────────────────

describe('HM Friction on a 390px phone', () => {
  function renderTab() {
    useDashboard.mockReturnValue({
      state: {
        dataStore: {
          requisitions: [makeReq({ hiring_manager_id: 'hm_1' })],
          candidates: [],
          events: [],
          users: [],
          config: DEFAULT_CONFIG,
          lastImportAt: NOW,
        },
        filters: FILTERS,
        hmFriction: [friction('hm_1', 'HM One'), friction('hm_2', 'HM Two')],
      },
    });
    return render(<HMFrictionTabV2 />);
  }

  it('lays the four KPI tiles out two-up', () => {
    const { container } = renderTab();
    expectTwoColumnKpis(container);
  });

  it('folds the cycle chart and the latency heatmap away, with a summary', () => {
    renderTab();
    expectCollapsedWithSummary('Hiring cycle breakdown', 'HMs');
    expectCollapsedWithSummary('Stage latency heatmap', 'HMs');
  });

  it('pins nothing wider than the viewport outside a scroller', () => {
    const { container } = renderTab();
    expectNoHorizontalOverflow(container);
  });
});

// ── Hiring Managers ▸ Overview ─────────────────────────────────────────────

describe('HM Overview on a 390px phone', () => {
  const rollups = [hmRollup('hm_1', 'HM One'), hmRollup('hm_2', 'HM Two')];

  function renderOverview() {
    return render(
      <HMOverviewV2
        hmRollups={rollups}
        onToggleHM={jest.fn()}
        selectedHmUserIds={new Set<string>()}
        onClearSelection={jest.fn()}
      />
    );
  }

  it('lays the four KPI tiles out two-up', () => {
    const { container } = renderOverview();
    expectTwoColumnKpis(container);
  });

  it('folds Speed & Benchmarks away with its median on the header', () => {
    renderOverview();
    expectCollapsedWithSummary('Speed & benchmarks', 'median');
  });

  it('drops the per-row check boxes a finger cannot hit', () => {
    renderOverview();
    expect(screen.queryAllByRole('checkbox')).toHaveLength(0);
  });

  it('renders the leaderboard as cards, not a 900px table', () => {
    const { container } = renderOverview();
    expect(container.querySelector('table')).toBeNull();
    expectNoHorizontalOverflow(container);
  });
});

// ── Hiring Managers ▸ Pending actions ──────────────────────────────────────

describe('HM action queue on a 390px phone', () => {
  it('lays the KPI tiles out two-up and cards the queue', () => {
    const { container } = render(
      <HMActionQueueV2
        actions={[pendingAction(1), pendingAction(2)]}
        selectedHmUserIds={new Set<string>()}
      />
    );
    expectTwoColumnKpis(container);
    expect(container.querySelector('table')).toBeNull();
    expectNoHorizontalOverflow(container);
  });
});

// ── Data Health ────────────────────────────────────────────────────────────

describe('Data Health on a 390px phone', () => {
  function renderTab() {
    // The tab reads readiness from the dashboard context: a ready, non-empty org.
    useDashboard.mockReturnValue({
      state: {
        dataStore: { requisitions: [makeReq()], candidates: [makeCandidate()], events: [], users: [], config: DEFAULT_CONFIG, lastImportAt: NOW },
        filters: FILTERS,
        isLoading: false,
        workerCCDone: true,
      },
    });
    return render(
      <DataHealthTabV2
        requisitions={[makeReq()]}
        candidates={[makeCandidate()]}
        events={[]}
        users={[
          makeUser({ user_id: 'rec-1', name: 'Recruiter Alpha' }),
          makeUser({ user_id: 'hm-1', name: 'HM One', role: UserRole.HiringManager }),
        ]}
        filters={FILTERS}
        stageMapping={DEFAULT_CONFIG.stageMapping}
        excludedReqIds={new Set()}
        onToggleExclusion={jest.fn()}
      />
    );
  }

  it('lays the four health KPIs out two-up', () => {
    const { container } = renderTab();
    expectTwoColumnKpis(container);
  });

  it('folds the requisition health table away, with its req count', () => {
    renderTab();
    expectCollapsedWithSummary('Requisition health', 'reqs');
  });

  it('pins nothing wider than the viewport outside a scroller', () => {
    const { container } = renderTab();
    expectNoHorizontalOverflow(container);
  });
});

// ── Source contract across the whole group ─────────────────────────────────
//
// The render tests above cover the screens that mount cheaply. This reads the
// source of every screen in the group and applies the same width rule, so a
// future `min-w-[720px]` on the Source Mix or Velocity tab is caught without
// standing those tabs up in jsdom.

describe('no un-scrollable fixed width in the Diagnose group', () => {
  const V2 = path.join(__dirname, '..');
  const FILES = [
    'HMFrictionTabV2.tsx',
    'HiringManagersTabV2.tsx',
    'HMOverviewV2.tsx',
    'HMScorecardV2.tsx',
    'HMActionQueueV2.tsx',
    'hmShared.tsx',
    'QualityTabV2.tsx',
    'OffersTabV2.tsx',
    'SourceEffectivenessTabV2.tsx',
    'DataHealthTabV2.tsx',
    'MobileSection.tsx',
    path.join('bottlenecks', 'BottlenecksTabV2.tsx'),
    path.join('bottlenecks', 'BottleneckStagesPanelV2.tsx'),
    path.join('bottlenecks', 'BreachTableV2.tsx'),
    path.join('bottlenecks', 'OwnerLeaderboardV2.tsx'),
    path.join('bottlenecks', 'CoverageBannerV2.tsx'),
    path.join('velocity-insights', 'VelocityInsightsTabV2.tsx'),
    path.join('velocity-insights', 'MiniChartsV2.tsx'),
    path.join('velocity-insights', 'VelocityCopilotPanelV2.tsx'),
  ];

  it.each(FILES)('%s uses no bare w-[>360px] class', (file) => {
    const source = fs.readFileSync(path.join(V2, file), 'utf-8');
    const offenders: string[] = [];
    // A `md:`/`lg:`/`sm:`/`xl:` prefixed width is a desktop rule; a bare one
    // applies at 390px and would push the page sideways.
    for (const match of Array.from(source.matchAll(/(^|[\s"'`])(?:min-)?w-\[(\d+)px\]/g))) {
      if (Number(match[2]) > MAX_FIXED_WIDTH) offenders.push(match[0].trim());
    }
    expect(offenders).toEqual([]);
  });

  // A wide `minWidth` is only ever passed to DataTableV2, which puts it on the
  // <table> inside its own `overflow-x-auto`. A hand-rolled <table> would carry
  // the same width with nothing to scroll it.
  it.each(FILES)('%s hand-rolls no table', (file) => {
    const source = fs.readFileSync(path.join(V2, file), 'utf-8');
    expect(source).not.toMatch(/<table[\s>]/);
  });
});
