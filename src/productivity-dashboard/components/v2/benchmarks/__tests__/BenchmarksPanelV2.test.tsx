/**
 * "How you compare" on the Overview: suppressed versus shown subtitles, and a
 * missing number as a dash. Rendered with mocked service data (no signed-in
 * session is available for a screenshot).
 */

import React from 'react';
import { render, screen, waitFor, within } from '@testing-library/react';
import { BenchmarksPanelV2 } from '../BenchmarksPanelV2';

jest.mock('../../../../../contexts/AuthContext', () => ({
  useAuth: () => ({ currentOrg: { id: 'org-1', name: 'Contoso' } }),
}));

const mockOwn = jest.fn();
const mockCohort = jest.fn();
jest.mock('../../../../services/benchmarksService', () => ({
  getOwnBenchmarkRows: (...a: any[]) => mockOwn(...a),
  getBenchmarkCohort: (...a: any[]) => mockCohort(...a),
}));

const own = (metric: string, value: number | null, n: number) => ({
  organization_id: 'org-1', metric_key: metric, period: 'trailing_90d', value, sample_size: n, computed_at: new Date().toISOString(),
});
const cohort = (metric: string, extra: Record<string, unknown>) => ({
  metric_key: metric, period: 'trailing_90d', organizations: 6, median: null, p25: null, p75: null, suppressed: true, reason: 'too_few_organizations', as_of: null, ...extra,
});

beforeEach(() => { mockOwn.mockReset(); mockCohort.mockReset(); });

it('shows the customers median when the cohort is shown', async () => {
  mockOwn.mockResolvedValue([own('ttf_days', 41, 9)]);
  mockCohort.mockImplementation(async (metric: string) => metric === 'ttf_days'
    ? cohort(metric, { suppressed: false, reason: null, median: 33, organizations: 7 })
    : cohort(metric, {}));
  render(<BenchmarksPanelV2 />);
  expect(await screen.findByText('Customers’ median: 33.0d (7 organizations)')).toBeTruthy();
  expect(screen.getByText('41.0d')).toBeTruthy();
  expect(screen.getByText('How you compare')).toBeTruthy();
});

it('hides the whole panel while every cohort is suppressed (phase 2 waits for the floor)', async () => {
  mockOwn.mockResolvedValue([own('ttf_days', 41, 9), own('offer_accept_rate', 0.7, 12)]);
  mockCohort.mockImplementation(async (metric: string) => cohort(metric, {}));
  const { container } = render(<BenchmarksPanelV2 />);
  await waitFor(() => expect(mockCohort).toHaveBeenCalled());
  await waitFor(() => expect(container.textContent).toBe(''));
  expect(screen.queryByText('How you compare')).toBeNull();
});

it('says why one suppressed cohort is hidden when another is shown', async () => {
  mockOwn.mockResolvedValue([own('ttf_days', 41, 9), own('offer_accept_rate', 0.7, 12), own('days_to_first_screen', 6, 4)]);
  mockCohort.mockImplementation(async (metric: string) => metric === 'offer_accept_rate'
    ? cohort(metric, { reason: 'one_organization_dominates' })
    : metric === 'ttf_days' ? cohort(metric, { suppressed: false, reason: null, median: 33, organizations: 7 }) : cohort(metric, {}));
  render(<BenchmarksPanelV2 />);
  expect(await screen.findByText('Not shown: one organization would dominate the sample')).toBeTruthy();
  expect(screen.getAllByText('Benchmarks appear once at least 5 organizations share anonymous data').length).toBeGreaterThan(0);
  expect(screen.getByText('Customers’ median: 33.0d (7 organizations)')).toBeTruthy();
});

it('shows a dash and "Computed nightly" when the organization has no row yet, and a dash for a null value', async () => {
  mockOwn.mockResolvedValue([own('days_to_first_screen', null, 2)]);
  // One cohort shown, so the panel exists; the tiles without a row say so.
  mockCohort.mockImplementation(async (metric: string) => metric === 'ttf_days' ? cohort(metric, { suppressed: false, reason: null, median: 33, organizations: 7 }) : cohort(metric, {}));
  render(<BenchmarksPanelV2 />);
  const first = (await screen.findAllByText('Computed nightly'))[0];
  expect(first).toBeTruthy();
  expect(screen.getAllByText('Computed nightly')).toHaveLength(3); // three metrics with no row
  const nullTile = screen.getByText('Days to first screen').closest('div')!.parentElement!;
  expect(within(nullTile).getByText('–')).toBeTruthy();
  expect(within(nullTile).queryByText(/^0/)).toBeNull();
});
