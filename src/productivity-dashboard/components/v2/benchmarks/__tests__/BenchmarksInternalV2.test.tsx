/**
 * The super-admin comparison: the empty gate, the table, the role guard and
 * the audit notice. Rendered with mocked service data (no signed-in session
 * is available for a screenshot).
 */

import React from 'react';
import { render, screen, waitFor, within, fireEvent } from '@testing-library/react';
import { BenchmarksInternalV2 } from '../BenchmarksInternalV2';

let mockRole: string | null = 'super_admin';
jest.mock('../../../../../contexts/AuthContext', () => ({
  useAuth: () => ({ userRole: mockRole }),
}));

const mockList = jest.fn();
jest.mock('../../../../services/benchmarksService', () => ({
  listInternalBenchmarkRows: (...a: any[]) => mockList(...a),
}));

const row = (org: string, name: string, metric: string, value: number | null, n: number, period = 'trailing_90d') => ({
  organization_id: org, organization_name: name, metric_key: metric, period, value, sample_size: n, computed_at: new Date(Date.now() - 3 * 3600_000).toISOString(),
});

const TWO_ORGS = [
  row('a', 'Alpha Co', 'ttf_days', 41.25, 8),
  row('a', 'Alpha Co', 'offer_accept_rate', 0.8, 10),
  row('a', 'Alpha Co', 'days_to_first_screen', null, 2),
  row('a', 'Alpha Co', 'scorecard_latency_hours', 12.34, 30),
  row('b', 'Beta Inc', 'ttf_days', 30, 5),
  row('b', 'Beta Inc', 'offer_accept_rate', 0.5, 4),
  row('b', 'Beta Inc', 'ttf_days', 99, 50, 'trailing_365d'),
];

beforeEach(() => { mockRole = 'super_admin'; mockList.mockReset(); });

it('shows only the empty state below two organizations', async () => {
  mockList.mockResolvedValue([row('a', 'Alpha Co', 'ttf_days', 41, 8)]);
  render(<BenchmarksInternalV2 />);
  expect(await screen.findByText('Benchmarks appear once at least 2 organizations have data')).toBeTruthy();
  expect(screen.queryByRole('table')).toBeNull();
  // The audit row is written even for the empty answer, so the page says so here too.
  expect(screen.getByText('Every view of this page is logged.')).toBeTruthy();
  expect(screen.queryByText('Alpha Co')).toBeNull();
});

it('does not count an organization whose rows are all null toward the gate', async () => {
  mockList.mockResolvedValue([row('a', 'Alpha Co', 'ttf_days', 41, 8), row('b', 'Beta Co', 'ttf_days', null, 0), row('b', 'Beta Co', 'offer_accept_rate', null, 0)]);
  render(<BenchmarksInternalV2 />);
  expect(await screen.findByText(/Benchmarks appear once at least 2 organizations have data/)).toBeTruthy();
  expect(screen.queryByRole('table')).toBeNull();
  expect(screen.queryByText('Beta Co')).toBeNull();
});

it('renders a row per organization with value and sample, and the audit notice', async () => {
  mockList.mockResolvedValue(TWO_ORGS);
  render(<BenchmarksInternalV2 />);
  expect(await screen.findByText('Alpha Co')).toBeTruthy();
  expect(screen.getByText('Every view of this page is logged.')).toBeTruthy();
  const alpha = screen.getAllByText('Alpha Co')[0].closest('tr')!;
  expect(within(alpha).getByText('41.3d')).toBeTruthy(); // 41.25 -> 1 decimal
  expect(within(alpha).getByText('80%')).toBeTruthy();
  expect(within(alpha).getByText('12.3h')).toBeTruthy();
  expect(within(alpha).getByText(/n=8/)).toBeTruthy();
  // null keeps its sample size and shows as a dash, never 0
  expect(within(alpha).getByText(/n=2/)).toBeTruthy();
  expect(within(alpha).getAllByText('–').length).toBeGreaterThan(0);
  expect(within(alpha).getByText('3 h ago')).toBeTruthy();
  for (const header of ['Organization', 'Time to fill', 'Offer accept rate', 'Days to first screen', 'Scorecard turnaround', 'Computed']) {
    expect(screen.getAllByText(header).length).toBeGreaterThan(0);
  }
});

it('switches the period', async () => {
  mockList.mockResolvedValue(TWO_ORGS);
  render(<BenchmarksInternalV2 />);
  await screen.findByText('Alpha Co');
  fireEvent.click(screen.getByRole('button', { name: /365 days/ }));
  await waitFor(() => expect(screen.getAllByText('99.0d').length).toBeGreaterThan(0));
});

it('does not read or show anything for a non-super-admin', () => {
  mockRole = 'admin';
  render(<BenchmarksInternalV2 />);
  expect(screen.getByText('This page is for PlatoVue staff.')).toBeTruthy();
  expect(mockList).not.toHaveBeenCalled();
});

it('never renders requisition titles or candidate ids from the rows', async () => {
  mockList.mockResolvedValue(TWO_ORGS);
  const { container } = render(<BenchmarksInternalV2 />);
  await screen.findByText('Alpha Co');
  expect(container.textContent).not.toMatch(/req_|cand_|candidate_id|requisition/i);
});

it('keeps the page header above the empty state, with a count of organizations that share data', async () => {
  mockList.mockResolvedValue([row('a', 'Alpha Co', 'ttf_days', 41, 8)]);
  render(<BenchmarksInternalV2 />);
  await screen.findByText('Benchmarks appear once at least 2 organizations have data');
  expect(screen.getByRole('heading', { name: 'Benchmarks' })).toBeTruthy();
  expect(screen.getByText('1 organization has shared data so far. Benchmarks are recomputed nightly.')).toBeTruthy();
});

it('keeps the page header above the loading state', () => {
  mockList.mockReturnValue(new Promise(() => undefined));
  render(<BenchmarksInternalV2 />);
  expect(screen.getByRole('heading', { name: 'Benchmarks' })).toBeTruthy();
  expect(screen.getByText('Every view of this page is logged.')).toBeTruthy();
});
