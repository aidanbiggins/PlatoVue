// Loading is not the same as empty — one rule, every screen.
//
// Regression cover for a bug seen in production on a 1,500-req org whose
// metrics Worker runs for 30–90s after the rows land. During that window
// several screens rendered a CLAIM ABOUT THE DATA next to peer panels that
// were correctly pulsing:
//
//   Command Center  "No bottlenecks detected — No stage, recruiter or
//                   requisition is holding the pipeline back in this period."
//   Plan → Capacity "Insufficient Data for Workload Analysis … Please load
//                   data to view workload analysis."
//   HM Friction     one KPI tile instead of four.
//
// Every screen below now gates on `useMetricsReadiness`: skeleton while
// `computing`, the empty state only once `ready`.

import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

import { BottleneckPanelV2 } from '../BottleneckPanelV2';
import { PipelineFunnelV2 } from '../PipelineFunnelV2';
import { HiresTrendV2 } from '../HiresTrendV2';
import { buildHiringOutcomes } from '../../../services/hiringOutcomesService';
import { HMFrictionTabV2 } from '../HMFrictionTabV2';
import { QualityTabV2 } from '../QualityTabV2';
import { HiringManagersTabV2 } from '../HiringManagersTabV2';
import { ScenarioLibraryTabV2 } from '../scenarios/ScenarioLibraryTabV2';
import { CapacityTabV2 } from '../capacity/CapacityTabV2';
import { DEFAULT_CONFIG } from '../../../types/config';
import type { MetricFilters } from '../../../types/metrics';

const DAY = 24 * 60 * 60 * 1000;
const NOW = new Date('2026-06-01T00:00:00Z');

const FILTERS: MetricFilters = {
  dateRange: { startDate: new Date(NOW.getTime() - 90 * DAY), endDate: NOW },
  useWeighted: false,
  normalizeByLoad: false,
};

jest.mock('../../../hooks/useSoWhat', () => ({
  useSoWhatRegister: () => {},
  SoWhatProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
// The Scenarios tab reaches forecastingService (Worker loader uses import.meta.url) and the benchmark hook.
jest.mock('../../../workers/forecastingWorkerLoader', () => ({ getForecastingWorker: jest.fn(() => null) }));
jest.mock('../../../hooks/useForecastingBenchmarks', () => ({
  useForecastingBenchmarks: () => ({ benchmarks: null, status: 'idle' }),
}));
jest.mock('../../../hooks/useIsMobile', () => ({ useIsMobile: () => false }));
jest.mock('../AnimatedEntry', () => ({
  AnimatedEntry: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  AnimatedCardRow: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
jest.mock('../../../services', () => ({
  exportHMFrictionCSV: jest.fn(),
  calculateSourceEffectiveness: jest.fn(() => []),
  normalizeEventStages: jest.fn((e: unknown) => e),
}));
jest.mock('../../../contexts/DataMaskingContext', () => ({
  useDataMasking: () => ({ isMasked: false, maskName: (n: string) => n }),
  useMask: () => ({ mask: (n: string) => n, isMasked: false }),
}));
jest.mock('../../../hooks/useDashboardContext', () => ({ useDashboard: jest.fn() }));

const { useDashboard } = require('../../../hooks/useDashboardContext');

/**
 * `computing` true  → rows are in the store, the metrics pass has not landed.
 * `computing` false → the pass has landed and the org is genuinely empty.
 *
 * Both cases produce the same empty derived arrays; only the flags differ.
 * That is exactly the distinction the screens got wrong.
 */
function mockState({ computing, reqCount = 0 }: { computing: boolean; reqCount?: number }) {
  useDashboard.mockReturnValue({
    state: {
      dataStore: {
        requisitions: Array.from({ length: reqCount }, (_, i) => ({
          req_id: `R${i}`,
          recruiter_id: null,
          status: 'OPEN',
          opened_at: new Date(NOW.getTime() - 30 * DAY),
          closed_at: null,
        })),
        candidates: [],
        events: [],
        users: [],
        config: DEFAULT_CONFIG,
        dataHealth: { overallHealthScore: 100 },
        lastImportAt: NOW,
      },
      filters: FILTERS,
      overview: null,
      hmFriction: [],
      qualityMetrics: null,
      weeklyTrends: [],
      loadingState: { hasOverviewMetrics: false, hasHMMetrics: false },
      loadingStatus: null,
      isLoading: computing,
      workerCCDone: !computing,
      ccWorkerData: null,
    },
    updateConfig: jest.fn(),
    selectRecruiter: jest.fn(),
    regenerateDemoSnapshots: jest.fn(),
    aiConfig: null,
    isAiEnabled: false,
  });
}

const inRouter = (ui: React.ReactElement) => render(<MemoryRouter>{ui}</MemoryRouter>);

// ── Presentational panels (Command Center) ────────────────────────

describe('BottleneckPanelV2', () => {
  it('pulses instead of claiming "No bottlenecks detected" while computing', () => {
    const { container } = render(<BottleneckPanelV2 bottlenecks={[]} computing />);
    expect(container.querySelector('.animate-pulse')).toBeTruthy();
    expect(screen.queryByText(/No bottlenecks detected/i)).toBeNull();
    expect(screen.queryByText(/holding the pipeline back/i)).toBeNull();
  });

  it('states the finding once the pass has landed and there is nothing to flag', () => {
    const { container } = render(<BottleneckPanelV2 bottlenecks={[]} />);
    expect(screen.getByText(/No bottlenecks detected/i)).toBeTruthy();
    expect(container.querySelector('.animate-pulse')).toBeNull();
  });
});

describe('PipelineFunnelV2', () => {
  it('pulses rather than claiming an empty funnel while computing', () => {
    const { container } = render(<PipelineFunnelV2 stages={[]} computing />);
    expect(container.querySelector('.animate-pulse')).toBeTruthy();
    expect(screen.queryByText(/No pipeline stages in range/i)).toBeNull();
  });

  it('shows the empty state once ready', () => {
    render(<PipelineFunnelV2 stages={[]} />);
    expect(screen.getByText(/No pipeline stages in range/i)).toBeTruthy();
  });
});

describe('HiresTrendV2', () => {
  const outcomes = buildHiringOutcomes({
    candidates: [], historicalCandidates: [], perOffer: [], dateRange: FILTERS.dateRange, requestedPeriod: 'week', basis: 'accepted', ledgerStatus: 'ready', today: NOW,
  });
  const props = { outcomes, requestedPeriod: 'week' as const, onPeriodChange: jest.fn() };

  it('pulses rather than claiming "No hires in this range" while computing', () => {
    const { container } = render(<HiresTrendV2 {...props} computing />);
    expect(container.querySelector('.animate-pulse')).toBeTruthy();
    expect(screen.queryByText(/No hires in this range/i)).toBeNull();
  });

  it('pulses rather than claiming an empty range while the hire history is still loading', () => {
    const { container } = render(<HiresTrendV2 {...props} historyStatus="loading" />);
    expect(container.querySelector('.animate-pulse')).toBeTruthy();
    expect(screen.queryByText(/No hires in this range/i)).toBeNull();
    expect(screen.getByText(/Loading hires from before the data window/i)).toBeTruthy();
  });

  it('says the history could not be loaded, and offers a retry, instead of claiming an empty range', () => {
    const onRetryHistory = jest.fn();
    render(<HiresTrendV2 {...props} historyStatus="error" onRetryHistory={onRetryHistory} />);
    expect(screen.queryByText(/No hires in this range/i)).toBeNull();
    expect(screen.getByText(/could not be loaded/i)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /retry/i }));
    expect(onRetryHistory).toHaveBeenCalled();
  });

  it('shows the empty state once ready', () => {
    render(<HiresTrendV2 {...props} />);
    expect(screen.getByText(/No hires in this range/i)).toBeTruthy();
  });
});

// ── Screens that read the dashboard context ───────────────────────

describe('HM Friction', () => {
  it('pulses four tiles rather than claiming no hiring managers, while computing', () => {
    mockState({ computing: true, reqCount: 40 });
    const { container } = render(<HMFrictionTabV2 />);
    expect(container.querySelectorAll('.animate-pulse').length).toBeGreaterThanOrEqual(4);
    expect(screen.queryByText(/No hiring managers in scope/i)).toBeNull();
  });

  it('renders all four KPI tiles once ready', () => {
    mockState({ computing: false, reqCount: 40 });
    render(<HMFrictionTabV2 />);
    expect(screen.getByText('Total hiring managers')).toBeTruthy();
    expect(screen.getByText('Avg time tax')).toBeTruthy();
    expect(screen.getByText('Median wait')).toBeTruthy();
    expect(screen.getByText('Fast HMs')).toBeTruthy();
  });
});

describe('Capacity', () => {
  it('pulses instead of asking the user to load data they already loaded', () => {
    mockState({ computing: true, reqCount: 400 });
    const { container } = inRouter(<CapacityTabV2 />);
    expect(container.querySelector('.animate-pulse')).toBeTruthy();
    expect(screen.queryByText(/Insufficient Data for Workload Analysis/i)).toBeNull();
    expect(screen.queryByText(/Please load data/i)).toBeNull();
  });

  it('says what is missing, in one sentence, once ready', () => {
    mockState({ computing: false, reqCount: 400 });
    inRouter(<CapacityTabV2 />);
    expect(screen.getByText('No workload to analyze')).toBeTruthy();
    expect(
      screen.getByText('No open requisition has a recruiter assigned in this period.')
    ).toBeTruthy();
    // The old copy told a loaded org to load data, under a saturated warning tile.
    expect(screen.queryByText(/Please load data/i)).toBeNull();
    expect(screen.queryByText(/At least 1 recruiter with req assignments/i)).toBeNull();
  });
});

describe('Quality', () => {
  it('pulses instead of prompting for an import while computing', () => {
    mockState({ computing: true, reqCount: 0 });
    const { container } = render(<QualityTabV2 />);
    expect(container.querySelector('.animate-pulse')).toBeTruthy();
    expect(screen.queryByText(/Import data to view quality guardrails/i)).toBeNull();
  });

  it('shows the empty state once ready', () => {
    mockState({ computing: false, reqCount: 0 });
    render(<QualityTabV2 />);
    expect(screen.getByText(/Import data to view quality guardrails/i)).toBeTruthy();
  });
});

describe('Hiring managers', () => {
  it('pulses instead of claiming there are no hiring managers while computing', () => {
    mockState({ computing: true, reqCount: 40 });
    const { container } = inRouter(<HiringManagersTabV2 />);
    expect(container.querySelector('.animate-pulse')).toBeTruthy();
    expect(screen.queryByText(/No hiring managers found/i)).toBeNull();
  });

  it('shows the empty state once ready', () => {
    mockState({ computing: false, reqCount: 40 });
    inRouter(<HiringManagersTabV2 />);
    expect(screen.getByText(/No hiring managers found/i)).toBeTruthy();
  });
});

describe('Scenarios', () => {
  it('recovers to the library from an unknown scenario URL instead of crashing', () => {
    mockState({ computing: false, reqCount: 40 });
    render(<MemoryRouter initialEntries={['/plan/scenarios?scenario=not-a-scenario']}><ScenarioLibraryTabV2 /></MemoryRouter>);
    expect(screen.getByRole('button', { name: /Spin up a team/ })).toBeTruthy();
  });
  it('pulses instead of prompting for an import while computing', () => {
    mockState({ computing: true, reqCount: 0 });
    const { container } = inRouter(<ScenarioLibraryTabV2 />);
    expect(container.querySelector('.animate-pulse')).toBeTruthy();
    expect(screen.queryByText(/No Data Available/i)).toBeNull();
  });

  it('shows the empty state once ready', () => {
    mockState({ computing: false, reqCount: 0 });
    inRouter(<ScenarioLibraryTabV2 />);
    expect(screen.getByText(/No Data Available/i)).toBeTruthy();
  });
});
