// The Hiring Managers tab windows its events to the master date range, but
// matches scorecards on every event (final verification, 2026-09-30). Two
// ONSITE sittings of step 300 with hm-1 (Mar 30 and Apr 3) and one hm-1 card
// for 300 (Apr 4): the card fits both, so one of them is owed. With the range
// starting Apr 1, the tab used to lose the Mar 30 sitting, let the card
// answer Apr 3, and owe nothing with a 0-day feedback median.

import React from 'react';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

import { HiringManagersTabV2 } from '../HiringManagersTabV2';
import { req, cand, interview, card, CONFIG, USERS, ASOF } from '../../../services/__fixtures__/productivityFixtures';
import type { MetricFilters } from '../../../types/metrics';

const day = (month: number, date: number, hour = 10) => new Date(2026, month - 1, date, hour);
const FILTERS: MetricFilters = {
  dateRange: { startDate: day(4, 1, 0), endDate: new Date(2026, 5, 30, 23, 59, 59, 999) },
  useWeighted: false,
  normalizeByLoad: false,
};

jest.mock('../../../contexts/DataMaskingContext', () => ({
  useMask: () => ({ mask: (value: string) => value, isMasked: false }),
  useDataMasking: () => ({ isMasked: false, toggleMasking: () => {}, mask: (value: string) => value }),
}));
jest.mock('../../../hooks/useSoWhat', () => ({ useSoWhatRegister: () => {} }));
// Report what the tab rolled up for each hiring manager.
jest.mock('../HMOverviewV2', () => ({
  HMOverviewV2: ({ hmRollups }: { hmRollups: { hmUserId: string; pendingActionsCount: number; latencyMetrics: { feedbackLatency: { median: number | null; openItems: number } } | null }[] }) => (
    <div data-testid="rollups">{JSON.stringify(hmRollups.map(h => ({
      hm: h.hmUserId,
      pending: h.pendingActionsCount,
      median: h.latencyMetrics?.feedbackLatency.median ?? null,
      open: h.latencyMetrics?.feedbackLatency.openItems ?? null,
    })))}</div>
  ),
}));
jest.mock('../HMScorecardV2', () => ({ HMScorecardV2: () => null }));
jest.mock('../HMActionQueueV2', () => ({ HMActionQueueV2: () => null }));
jest.mock('../AnimatedEntry', () => ({
  AnimatedEntry: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  AnimatedCardRow: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
jest.mock('../../../hooks/useDashboardContext', () => ({ useDashboard: jest.fn() }));

const { useDashboard } = require('../../../hooks/useDashboardContext');

const r1 = req({ req_id: 'r1', recruiter_id: 'rec-1', opened_at: day(3, 1) });
const c1 = cand({ candidate_id: 'c1', req_id: 'r1', current_stage: 'ONSITE', applied_at: day(3, 10) });
const EVENTS = [
  interview('A', 'c1', 'r1', 'ONSITE', day(3, 30), { step: 300, interviewers: ['hm-1'] }),
  interview('B', 'c1', 'r1', 'ONSITE', day(4, 3), { step: 300, interviewers: ['hm-1'] }),
  card('card', 'c1', 'r1', day(4, 4, 9), 'hm-1', 300),
];

// One stable state object: the tab memoizes on its arrays.
const STATE = {
  state: {
    dataStore: { requisitions: [r1], candidates: [c1], events: EVENTS, users: USERS, config: CONFIG, lastImportAt: ASOF },
    filters: FILTERS,
  },
};

beforeEach(() => {
  useDashboard.mockReturnValue(STATE);
});

it('owes the in-range sitting a card and measures no wait for it', () => {
  render(<MemoryRouter><HiringManagersTabV2 /></MemoryRouter>);
  const rollups = JSON.parse(screen.getByTestId('rollups').textContent || '[]');
  expect(rollups).toEqual([{ hm: 'hm-1', pending: 1, median: null, open: 1 }]);
  expect(screen.getByRole('button', { name: /Pending actions/ }).textContent).toContain('1');
});
