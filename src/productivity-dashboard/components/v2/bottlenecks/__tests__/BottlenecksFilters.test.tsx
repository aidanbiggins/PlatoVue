/**
 * The Bottlenecks page narrows by the master filters as every other page
 * does (metricsEngine.reqMatchesMetricFilters): a hiring manager picked from
 * the filter bar matches a req where they are any assigned manager, not only
 * the first, and a location type (from a link) narrows it too.
 */
import React from 'react';
import { render } from '@testing-library/react';
import { BottlenecksTabV2 } from '../BottlenecksTabV2';
import { DEFAULT_CONFIG } from '../../../../types/config';

jest.mock('../../../../hooks/useDashboardContext', () => ({ useDashboard: jest.fn() }));
jest.mock('../../../../../contexts/AuthContext', () => ({ useAuth: () => ({ currentOrg: null }) }));
jest.mock('../../../../hooks/useMetricsReadiness', () => ({ useMetricsReadiness: () => ({ computing: false }) }));
jest.mock('../../../../hooks/useSoWhat', () => ({ useSoWhatRegister: () => {} }));
jest.mock('../../evidence', () => ({ useEvidence: () => ({ openEvidence: jest.fn(), closeEvidence: jest.fn() }) }));
jest.mock('../../AnimatedEntry', () => ({
  AnimatedEntry: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  AnimatedCardRow: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
jest.mock('../../../../services/bottleneckDwell', () => ({ measureBottleneckDwell: jest.fn() }));

const { useDashboard } = jest.requireMock('../../../../hooks/useDashboardContext') as { useDashboard: jest.Mock };
const { measureBottleneckDwell } = jest.requireMock('../../../../services/bottleneckDwell') as { measureBottleneckDwell: jest.Mock };

const window = { startDate: new Date('2026-09-10T00:00:00Z'), endDate: new Date('2026-10-10T00:00:00Z') };
const base = { status: 'Open', opened_at: new Date('2026-09-01T00:00:00Z'), closed_at: null, recruiter_id: 'u1', req_title: 'Role' };
const reqs = [
  // Two assigned managers; the second is the one picked.
  { ...base, req_id: 'gh-job-1', hiring_manager_id: 'gh-hm-1', location_type: 'Remote', raw_data: { hiring_manager_ids: ['gh-hm-1', 'gh-hm-2'] } },
  { ...base, req_id: 'gh-job-2', hiring_manager_id: 'gh-hm-3', location_type: 'Onsite', raw_data: { hiring_manager_ids: ['gh-hm-3'] } },
];

function reqIdsFor(filters: Record<string, unknown>): string[] {
  measureBottleneckDwell.mockReset();
  measureBottleneckDwell.mockReturnValue({ coverage: { is_sufficient: false, insufficiency_reasons: [], snapshot_count: 0, day_span: 0, coverage_percent: 0 }, source: 'events', dwell: [], summary: null });
  useDashboard.mockReturnValue({
    regenerateDemoSnapshots: jest.fn(),
    state: {
      isLoading: false,
      filters: { dateRange: window, ...filters },
      dataStore: { requisitions: reqs, candidates: [], events: [], users: [], snapshots: [], snapshotEvents: [], importSource: 'greenhouse', config: DEFAULT_CONFIG },
    },
  });
  render(<BottlenecksTabV2 onNavigate={jest.fn()} />);
  return [...(measureBottleneckDwell.mock.calls.at(-1)?.[0].reqIds ?? [])].sort();
}

it('keeps a req whose second assigned hiring manager is the one picked', () => {
  expect(reqIdsFor({ hiringManagerIds: ['gh-hm-2'] })).toEqual(['gh-job-1']);
});

it('narrows by location type', () => {
  expect(reqIdsFor({ locationTypes: ['Onsite'] })).toEqual(['gh-job-2']);
});
