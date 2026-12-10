// Cross-tab parity: the Hiring Managers tab and the HM Friction tab must name
// the same hiring managers for the same filters.
//
// Regression cover. calculateHMFrictionMetrics (complexityScoring.ts) required
// r.opened_at before a req entered scope, while HiringManagersTabV2 keeps reqs
// that cannot be placed in time. That dropped every req with no open date, so
// some hiring managers existed on one tab and not the other.

import React from 'react';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

import { HiringManagersTabV2 } from '../HiringManagersTabV2';
import { calculateHMFrictionMetrics } from '../../../services/complexityScoring';
import { DEFAULT_CONFIG } from '../../../types/config';
import {
  Requisition,
  User,
  UserRole,
  RequisitionStatus,
} from '../../../types/entities';
import { UNSPECIFIED_FILTER_VALUE, type MetricFilters } from '../../../types/metrics';

const DAY = 24 * 60 * 60 * 1000;
const NOW = new Date('2026-06-01T00:00:00Z');

const FILTERS: MetricFilters = {
  dateRange: { startDate: new Date(NOW.getTime() - 90 * DAY), endDate: NOW },
  useWeighted: false,
  normalizeByLoad: false,
};

function req(overrides: Partial<Requisition>): Requisition {
  return {
    req_id: 'R',
    req_number: 'R',
    req_title: 'Role',
    recruiter_id: 'rec_1',
    hiring_manager_id: 'hm',
    status: RequisitionStatus.Open,
    opened_at: new Date(NOW.getTime() - 200 * DAY),
    closed_at: null,
    ...overrides,
  } as Requisition;
}

const REQUISITIONS: Requisition[] = [
  // Ordinary open req, opened before the window and still running.
  req({ req_id: 'R_dated', hiring_manager_id: 'hm_dated' }),
  // The req the ATS gave us with no open date. It cannot be placed in time,
  // so both tabs keep it — and its HM must appear on both.
  req({ req_id: 'R_null_opened', hiring_manager_id: 'hm_null_opened', opened_at: null }),
  // Closed long before the window: out of scope on both tabs.
  req({
    req_id: 'R_ancient',
    hiring_manager_id: 'hm_ancient',
    status: RequisitionStatus.Closed,
    opened_at: new Date(NOW.getTime() - 800 * DAY),
    closed_at: new Date(NOW.getTime() - 700 * DAY),
  }),
];

const USERS: User[] = [
  { user_id: 'rec_1', name: 'Rec One', role: UserRole.Recruiter, team: 'TA', manager_user_id: null, email: null },
  { user_id: 'hm_dated', name: 'Dated HM', role: UserRole.HiringManager, team: 'Eng', manager_user_id: null, email: null },
  { user_id: 'hm_null_opened', name: 'Null Opened HM', role: UserRole.HiringManager, team: 'Eng', manager_user_id: null, email: null },
  { user_id: 'hm_ancient', name: 'Ancient HM', role: UserRole.HiringManager, team: 'Eng', manager_user_id: null, email: null },
];

// Person names on this screen go through the masking provider; these tests
// assert on the real names, so masking is a pass-through here.
jest.mock('../../../contexts/DataMaskingContext', () => ({
  useMask: () => ({ mask: (value: string) => value, isMasked: false }),
  useDataMasking: () => ({ isMasked: false, toggleMasking: () => {}, mask: (value: string) => value }),
}));

jest.mock('../../../hooks/useSoWhat', () => ({
  useSoWhatRegister: () => {},
}));

// Report the HM ids the tab actually rolled up.
jest.mock('../HMOverviewV2', () => ({
  HMOverviewV2: ({ hmRollups }: { hmRollups: { hmUserId: string }[] }) => (
    <div data-testid="hm-ids">{hmRollups.map(h => h.hmUserId).sort().join(',')}</div>
  ),
}));
jest.mock('../HMScorecardV2', () => ({ HMScorecardV2: () => null }));
// AnimatedEntry uses IntersectionObserver, which jsdom does not implement.
jest.mock('../AnimatedEntry', () => ({
  AnimatedEntry: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  AnimatedCardRow: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
jest.mock('../HMActionQueueV2', () => ({ HMActionQueueV2: () => null }));

jest.mock('../../../hooks/useDashboardContext', () => ({
  useDashboard: jest.fn(),
}));

const { useDashboard } = require('../../../hooks/useDashboardContext');

beforeEach(() => {
  useDashboard.mockReturnValue({
    state: {
      dataStore: {
        requisitions: REQUISITIONS,
        candidates: [],
        events: [],
        users: USERS,
        config: DEFAULT_CONFIG,
        lastImportAt: NOW,
      },
      filters: FILTERS,
    },
  });
});

it('leaves refresh status to the shared application shell', () => {
  render(<MemoryRouter><HiringManagersTabV2 /></MemoryRouter>);

  expect(screen.getByRole('group', { name: 'Hiring manager views' })).not.toBeNull();
  expect(screen.queryByText('Data refresh', { exact: true })).toBeNull();
});

function hmIdsFromHiringManagersTab(): string[] {
  render(
    <MemoryRouter>
      <HiringManagersTabV2 />
    </MemoryRouter>
  );
  const text = screen.getByTestId('hm-ids').textContent || '';
  return text ? text.split(',') : [];
}

function hmIdsFromFrictionTab(): string[] {
  return calculateHMFrictionMetrics(REQUISITIONS, [], USERS, FILTERS, DEFAULT_CONFIG)
    .map(f => f.hmId)
    .sort();
}

describe('Hiring Managers and HM Friction agree on the HM population', () => {
  it('both include the HM whose only req has no opened_at', () => {
    expect(hmIdsFromFrictionTab()).toContain('hm_null_opened');
    expect(hmIdsFromHiringManagersTab()).toContain('hm_null_opened');
  });

  it('both name the same HM set', () => {
    const friction = hmIdsFromFrictionTab();
    const hiringManagers = hmIdsFromHiringManagersTab();

    expect(hiringManagers).toEqual(friction);
    expect(friction).toEqual(['hm_dated', 'hm_null_opened']);
  });

  it('both drop the HM whose only req closed before the window', () => {
    expect(hmIdsFromFrictionTab()).not.toContain('hm_ancient');
    expect(hmIdsFromHiringManagersTab()).not.toContain('hm_ancient');
  });
});

describe('the master dimension filters narrow the Hiring Managers tab', () => {
  const withFilters = (extra: Partial<MetricFilters>) => useDashboard.mockReturnValue({
    state: {
      dataStore: {
        requisitions: [
          req({ req_id: 'R_sales', hiring_manager_id: 'hm_dated', business_unit: 'Sales', cost_center: 'CC1' }),
          req({ req_id: 'R_eng', hiring_manager_id: 'hm_null_opened', business_unit: 'Eng', cost_center: 'CC2' }),
          req({ req_id: 'R_none', hiring_manager_id: 'hm_ancient', business_unit: null, cost_center: null }),
        ],
        candidates: [], events: [], users: USERS, config: DEFAULT_CONFIG, lastImportAt: NOW,
      },
      filters: { ...FILTERS, ...extra },
    },
  });

  it('keeps only the picked business unit', () => {
    withFilters({ businessUnits: ['Sales'] });
    expect(hmIdsFromHiringManagersTab()).toEqual(['hm_dated']);
  });

  it('keeps only the picked cost center', () => {
    withFilters({ costCenters: ['CC2'] });
    expect(hmIdsFromHiringManagersTab()).toEqual(['hm_null_opened']);
  });

  it('reads Unspecified as reqs with no value, as every other page does', () => {
    withFilters({ businessUnits: [UNSPECIFIED_FILTER_VALUE] });
    expect(hmIdsFromHiringManagersTab()).toEqual(['hm_ancient']);
  });
});
