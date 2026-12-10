// Tab-level cover for the Business Unit filter.
//
// The head of OMEGA should be able to narrow the whole app to their org. Every
// V2 tab that hand-filters requisitions has to honour `filters.businessUnits`
// the same way it honours `filters.functions`; HM Friction stands in for that
// family here, since its HM list is derived straight from the filtered reqs.

import React from 'react';
import { render, screen } from '@testing-library/react';

import { HMFrictionTabV2 } from '../HMFrictionTabV2';
import { DEFAULT_CONFIG } from '../../../types/config';
import type { HiringManagerFriction, MetricFilters } from '../../../types/metrics';
import { UNSPECIFIED_FILTER_VALUE } from '../../../types/metrics';
import type { Requisition } from '../../../types/entities';

const DAY = 24 * 60 * 60 * 1000;
const NOW = new Date('2026-06-01T00:00:00Z');

// Person names on this screen go through the masking provider; these tests
// assert on the real names, so masking is a pass-through here.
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

function makeReq(overrides: Partial<Requisition>): Requisition {
  return {
    req_id: 'R1',
    req_title: 'Process Engineer',
    function: 'Engineering',
    job_family: 'Software',
    level: 'L4',
    location_type: 'Onsite' as Requisition['location_type'],
    location_region: 'Americas',
    location_city: null,
    comp_band_min: null,
    comp_band_max: null,
    opened_at: new Date(NOW.getTime() - 30 * DAY),
    closed_at: null,
    status: 'Open' as Requisition['status'],
    hiring_manager_id: 'hm_alpha',
    recruiter_id: 'rec_1',
    business_unit: 'ALPHA',
    headcount_type: null,
    priority: null,
    target_start_date: null,
    candidate_slate_required: false,
    search_firm_used: false,
    ...overrides,
  };
}

function makeFriction(hmId: string, hmName: string): HiringManagerFriction {
  return {
    hmId,
    hmName,
    reqsInRange: 1,
    feedbackLatencyMedian: 24,
    decisionLatencyMedian: 48,
    decisionSampleSize: 2,
    feedbackSampleSize: 2,
    openDecisions: { count: 0, medianWaitDays: null, maxWaitDays: null },
    missingFeedback: { count: 0, ofInterviews: 2, medianDaysOverdue: null },
    offerAcceptanceRate: 0.5,
    hmWeight: 1,
    loopCount: 4,
    composition: {
      activeTimeHours: 100,
      feedbackLatencyHours: 24,
      decisionLatencyHours: 48,
      totalLatencyHours: 72,
      timeTaxPercent: 42,
      stageBreakdown: {
        sourcingHours: 10,
        screeningHours: 10,
        hmReviewHours: 10,
        interviewHours: 10,
        feedbackHours: 24,
        decisionHours: 48,
      },
    },
    evidence: { feedbackWaits: [], decisionWaits: [], openDecisions: [], missingFeedback: [] },
  };
}

const requisitions: Requisition[] = [
  makeReq({ req_id: 'R-ALPHA', business_unit: 'ALPHA', hiring_manager_id: 'hm_alpha' }),
  makeReq({ req_id: 'R-BETA', business_unit: 'BETA', hiring_manager_id: 'hm_beta' }),
  makeReq({ req_id: 'R-NONE', business_unit: null, hiring_manager_id: 'hm_none' }),
];

const friction: HiringManagerFriction[] = [
  makeFriction('hm_alpha', 'Dana Carver'),
  makeFriction('hm_beta', 'Sam Stone'),
  makeFriction('hm_none', 'Pat Unassigned'),
];

function renderWithFilters(overrides: Partial<MetricFilters>) {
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
      filters: {
        dateRange: { startDate: new Date(NOW.getTime() - 90 * DAY), endDate: NOW },
        useWeighted: false,
        normalizeByLoad: false,
        ...overrides,
      } as MetricFilters,
      hmFriction: friction,
    },
  });
  return render(<HMFrictionTabV2 />);
}

describe('HM Friction — businessUnits filter narrows the reqs', () => {
  it('shows every hiring manager when no business unit is selected', () => {
    renderWithFilters({});
    expect(screen.getAllByText('Dana Carver').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Sam Stone').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Pat Unassigned').length).toBeGreaterThan(0);
  });

  it('keeps only the managers whose reqs sit in the selected unit', () => {
    renderWithFilters({ businessUnits: ['BETA'] });
    expect(screen.getAllByText('Sam Stone').length).toBeGreaterThan(0);
    expect(screen.queryByText('Dana Carver')).toBeNull();
    expect(screen.queryByText('Pat Unassigned')).toBeNull();
  });

  it('selects reqs with no business unit under Unspecified', () => {
    renderWithFilters({ businessUnits: [UNSPECIFIED_FILTER_VALUE] });
    expect(screen.getAllByText('Pat Unassigned').length).toBeGreaterThan(0);
    expect(screen.queryByText('Dana Carver')).toBeNull();
    expect(screen.queryByText('Sam Stone')).toBeNull();
  });

  it('intersects with the function filter rather than replacing it', () => {
    renderWithFilters({ businessUnits: ['BETA'], functions: ['Sales'] });
    expect(screen.queryByText('Sam Stone')).toBeNull();
  });
});
