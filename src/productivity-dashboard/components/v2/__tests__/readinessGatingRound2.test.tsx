// Loading is not the same as empty — the five screens the first readiness
// pass (commit 6f57d1f) missed.
//
// Each of these still printed a CLAIM ABOUT THE DATA while the metrics Worker
// was running on a 1,500-req tenant:
//
//   Data Health   "No ghost candidates" / "No requisitions"
//   HM Overview   "No hiring managers found"
//   Recruiter     "No recruiters match the current filters"
//   On-Track Plan "No Data Loaded — Import your recruiting data"
//                 (covered in on-track-plan/__tests__/OnTrackPlanReadiness)
//   Velocity      "No offer data" / "No requisition data"
//
// The rule is the same one every other screen gates on: skeleton while
// `computing`, the empty state only once `ready` (hooks/useMetricsReadiness).

import React from 'react';
import { MemoryRouter } from 'react-router-dom';
import { render, screen } from '@testing-library/react';

import { DataHealthTabV2 } from '../DataHealthTabV2';
import { HMOverviewV2 } from '../HMOverviewV2';
import { RecruiterDetailTabV2 } from '../RecruiterDetailTabV2';
import { DEFAULT_CONFIG } from '../../../types/config';
import type { MetricFilters } from '../../../types/metrics';

const DAY = 24 * 60 * 60 * 1000;
const NOW = new Date('2026-06-01T00:00:00Z');

const FILTERS: MetricFilters = {
  dateRange: { startDate: new Date(NOW.getTime() - 90 * DAY), endDate: NOW },
  useWeighted: false,
  normalizeByLoad: false,
};

jest.mock('../../../contexts/DataMaskingContext', () => ({
  useMask: () => ({ mask: (value: string) => value, isMasked: false }),
  useDataMasking: () => ({ isMasked: false, toggleMasking: () => {}, mask: (value: string) => value }),
}));
jest.mock('../../../hooks/useSoWhat', () => ({
  useSoWhatRegister: () => {},
  SoWhatProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
jest.mock('../../../hooks/useIsMobile', () => ({ useIsMobile: () => false }));
jest.mock('../AnimatedEntry', () => ({
  AnimatedEntry: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  AnimatedCardRow: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
jest.mock('../../../services', () => ({
  exportReqListCSV: jest.fn(),
  normalizeEventStages: jest.fn((e: unknown) => e),
}));
jest.mock('../../../hooks/useDashboardContext', () => ({ useDashboard: jest.fn() }));

const { useDashboard } = require('../../../hooks/useDashboardContext');

class MockIntersectionObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}
Object.defineProperty(window, 'IntersectionObserver', { writable: true, value: MockIntersectionObserver });
Object.defineProperty(global, 'IntersectionObserver', { writable: true, value: MockIntersectionObserver });

/**
 * `computing` true  → rows are in flight; every derived array is empty for a
 *                     reason that has nothing to do with the tenant.
 * `computing` false → the pass landed and the org is genuinely empty.
 */
function mockState({ computing, reqCount = 0 }: { computing: boolean; reqCount?: number }) {
  const requisitions = Array.from({ length: reqCount }, (_, i) => ({
    req_id: `R${i}`,
    req_title: `Role ${i}`,
    recruiter_id: null,
    hiring_manager_id: null,
    status: 'Open',
    opened_at: new Date(NOW.getTime() - 30 * DAY),
    closed_at: null,
  }));
  useDashboard.mockReturnValue({
    state: {
      dataStore: {
        requisitions,
        candidates: [],
        events: [],
        users: [],
        config: DEFAULT_CONFIG,
        lastImportAt: NOW,
      },
      filters: FILTERS,
      overview: { recruiterSummaries: [] },
      hmFriction: [],
      selectedRecruiterId: null,
      isLoading: computing,
      workerCCDone: !computing,
    },
    updateConfig: jest.fn(),
    selectRecruiter: jest.fn(),
    aiConfig: null,
    isAiEnabled: false,
  });
}

// ── Data Health ───────────────────────────────────────────────────

describe('Data Health', () => {
  const props = {
    requisitions: [],
    candidates: [],
    events: [],
    users: [],
    filters: FILTERS,
    stageMapping: DEFAULT_CONFIG.stageMapping,
    excludedReqIds: new Set<string>(),
    onToggleExclusion: () => {},
  };

  it('pulses instead of claiming "No requisitions" while computing', () => {
    mockState({ computing: true, reqCount: 40 });
    const { container } = render(<DataHealthTabV2 {...props} />);
    expect(container.querySelector('.animate-pulse')).toBeTruthy();
    expect(screen.queryByText('No requisitions')).toBeNull();
  });

  it('states the finding once the pass has landed', () => {
    mockState({ computing: false });
    render(<DataHealthTabV2 {...props} />);
    expect(screen.getByText('No requisitions')).toBeTruthy();
  });
});

// ── HM Overview ───────────────────────────────────────────────────

describe('HM Overview', () => {
  const props = {
    hmRollups: [],
    onToggleHM: () => {},
    selectedHmUserIds: new Set<string>(),
    onClearSelection: () => {},
  };

  it('pulses instead of claiming there are no hiring managers while computing', () => {
    const { container } = render(<HMOverviewV2 {...props} computing />);
    expect(container.querySelector('.animate-pulse')).toBeTruthy();
    expect(screen.queryByText(/No hiring managers found/i)).toBeNull();
  });

  it('shows the empty state once ready', () => {
    render(<HMOverviewV2 {...props} />);
    expect(screen.getByText(/No hiring managers found/i)).toBeTruthy();
  });
});

// ── Recruiter Detail ──────────────────────────────────────────────

describe('Recruiter Detail', () => {
  it('pulses instead of claiming no recruiters match while computing', () => {
    mockState({ computing: true, reqCount: 40 });
    const { container } = render(<MemoryRouter><RecruiterDetailTabV2 /></MemoryRouter>);
    expect(container.querySelector('.animate-pulse')).toBeTruthy();
    expect(screen.queryByText(/No recruiters match the current filters/i)).toBeNull();
  });

  it('shows the empty state once ready', () => {
    mockState({ computing: false, reqCount: 40 });
    render(<MemoryRouter><RecruiterDetailTabV2 /></MemoryRouter>);
    expect(screen.getByText(/No recruiters match the current filters/i)).toBeTruthy();
  });
});
